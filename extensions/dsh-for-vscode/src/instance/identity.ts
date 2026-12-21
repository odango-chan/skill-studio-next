/**
 * Instance identity, ownership verification, verified stops and the adoption /
 * janitor decisions.
 *
 * A PID or a port alone is not an identity: both are reused by the OS, and a port
 * can be taken by any process. An owned instance is therefore described by a
 * record that carries several independent facts, and it counts as owned only when
 * all of them still agree:
 *
 *  - the record was written by this extension (`owner`);
 *  - the process is alive and its **creation time** matches the recorded one, so a
 *    recycled PID cannot pass;
 *  - the executable path matches;
 *  - the command fingerprint (launcher + argument list) matches;
 *  - the recorded loopback authority is the one the process still serves;
 *  - the per-start launch token, stored only in SecretStorage, still redeems at
 *    that authority. That is the strongest proof: the token is printed once by the
 *    child this process started and is bound to that exact authority.
 *
 * ## Stopping is always identity-verified
 *
 * The registry lives on disk and survives an extension-host reload, so a PID in a
 * record may be hours old by the time a later activation reads it. Every stop goes
 * through {@link stopVerified}: re-probe PID, creation time, executable path and
 * the instance-specific command line first; only a **verified** identity may be
 * killed; a **gone** process just loses its meaningless record/token; a
 * **mismatch** or an **unknown** probe is never killed.
 *
 * ## Windows and cross-window ownership
 *
 * A record also carries the id of the VS Code window that wrote it (`windowId`) and
 * that window's extension-host process id. The janitor and adoption only ever touch
 * a record this window owns, or a foreign record whose owning window process is
 * **provably dead**; a live other window's instance is never killed or stolen. Any
 * uncertainty about liveness means "do nothing".
 */

import { createHash, randomBytes } from "node:crypto";
import type {
  DshCompatibility,
  InstanceRecord,
  InstanceState,
  ListenerProbeAnswer,
  LogSink,
  Platform,
  ProcessFacts,
  ProcessIdentityStatus,
  ProcessProbeAnswer,
  RedeemedHost,
  StopAction,
  StopResult,
  VerifyInstanceResult,
} from "./contracts.js";
import {
  INSTANCE_STATE,
  OWNER_ID,
  PROCESS_IDENTITY,
  RECORD_SCHEMA,
  STALE_HEARTBEAT_MS,
  STOP_ACTION,
  SUPPORTED_DSH_SERIES,
} from "./contracts.js";
import type {
  CommandLineProbeOptions,
  KillResult,
  ListenerProbeFn,
  ProbeOptions,
} from "./probes.js";
import {
  commandLineMentionsPath,
  isProbeFailed,
  killProcessTree,
  normalizeKillResult,
  normalizePathText,
  probeWindowsListener,
  probeWindowsProcess,
  withCommandLine,
} from "./probes.js";

export type ProcessProbeFn = (
  pid: number,
  options?: CommandLineProbeOptions,
) => Promise<ProcessProbeAnswer>;

export interface IdentityDecision {
  action: StopAction;
  status: ProcessIdentityStatus;
  reason: string;
  process?: ProcessFacts;
}

/**
 * Whether the probe proves the *recorded* process is gone.
 *
 * Only two cases are proof:
 *  - GONE: the PID no longer exists; or
 *  - MISMATCH with reason `creation-time-mismatch`: the PID now belongs to a
 *    different process (the OS recycled it), so the process this record describes
 *    no longer exists at that PID.
 *
 * An executable/command-line mismatch means the live process is not provably the
 * one we started, **not** that the original one has exited. It could be a corrupt
 * record, a path-format issue, or the service running under a changed command
 * line; cleaning its identity or tombstone would lose recovery material. UNKNOWN
 * is never proof. Keeping this predicate in one place keeps cleanup, voting and
 * stop paths from drifting back to "all MISMATCH means gone".
 */
export function identityProvesProcessGone(identity: {
  status: ProcessIdentityStatus;
  reason?: string;
}): boolean {
  return (
    identity.status === PROCESS_IDENTITY.GONE ||
    (identity.status === PROCESS_IDENTITY.MISMATCH && identity.reason === "creation-time-mismatch")
  );
}

/** Token used to name a launch-token SecretStorage entry. */
export function launchSecretKey(instanceId: string): string {
  return `skillStudio.dshInstance.${instanceId}.launchToken`;
}

/** Unique instance id, lowercase hex. */
export function createInstanceId(): string {
  return randomBytes(12).toString("hex");
}

/** Stable hash of the exact command this extension asked DSH to run. */
export function commandFingerprint(command: { launcher: string; args: readonly string[] }): string {
  const text = JSON.stringify({
    launcher: String(command.launcher ?? ""),
    args: (command.args ?? []).map(String),
  });
  return createHash("sha256").update(text).digest("hex");
}

/** Stable workspace identity for one VS Code window. */
export function workspaceKey(folders: readonly string[]): string {
  const list = (folders ?? []).map(String).slice().sort();
  if (list.length === 0) return "no-workspace";
  return createHash("sha256").update(list.join("\n")).digest("hex").slice(0, 24);
}

let cachedKey: Buffer | null = null;
function randomKey(): Buffer {
  cachedKey ??= randomBytes(32);
  return cachedKey;
}

/** Timing-safe comparison for two short ASCII secrets (used by tests and C2). */
export function timingSafeEqualText(left: string, right: string): boolean {
  const leftBuffer = Buffer.from(left, "utf8");
  const rightBuffer = Buffer.from(right, "utf8");
  if (leftBuffer.length !== rightBuffer.length) return false;
  // Fixed-size comparison keeps both the length and the content constant-time.
  return Buffer.compare(sha256(leftBuffer, randomKey()), sha256(rightBuffer, randomKey())) === 0;
}

function sha256(value: Buffer, key: Buffer): Buffer {
  return createHash("sha256").update(key).update(value).digest();
}

function nonEmptyText(value: unknown): value is string {
  return typeof value === "string" && value.trim() !== "";
}

/** The service identity stored in a record, or null when absent. */
export function recordedService(record: InstanceRecord | null): InstanceRecord["service"] {
  const service = record?.service;
  if (!service || !Number.isInteger(service.pid) || service.pid <= 0) return null;
  return service;
}

/**
 * Whether a schema-v2 record carries *every* identity fact a stop needs.
 *
 * A v2 record's identity is: service PID + creation time + executable path + the
 * instance-specific command line + that directory. A stop must never silently skip
 * one of them: a record with a missing field is UNKNOWN, not "verified with fewer
 * checks". Legacy schema-1 records are deliberately not supported by this build.
 */
export function missingServiceIdentity(record: InstanceRecord | null): string | null {
  if (!record || typeof record !== "object") return "no-record";
  if (!Number.isInteger(record.pid) || record.pid <= 0) return "pid";
  if (!nonEmptyText(record.processCreationTime)) return "processCreationTime";
  if (!nonEmptyText(record.executablePath)) return "executablePath";
  if (!nonEmptyText(record.serviceCommandLine)) return "serviceCommandLine";
  if (!nonEmptyText(record.instanceDirectory)) return "instanceDirectory";
  return null;
}

/**
 * Whether the full schema-v2 identity is required for this record.
 *
 * Everything this build writes is schema v2, so a record without a schema number
 * is a test/legacy record and keeps the narrower historical policy (creation time +
 * executable path) only when a caller explicitly opts out.
 */
export function requiresFullIdentity(
  record: InstanceRecord | null,
  options: { requireFullIdentity?: boolean } = {},
): boolean {
  if (typeof options.requireFullIdentity === "boolean") return options.requireFullIdentity;
  return Number(record?.schema) >= RECORD_SCHEMA;
}

/** Build the v2 record identity for the real service process. */
export function serviceRecordFields(
  listener: ProcessFacts,
  extra: { port: number; authority: string; instanceDirectory: string },
): Partial<InstanceRecord> {
  const service = {
    pid: listener.pid,
    creationTime: listener.creationTime ?? null,
    executablePath: listener.executablePath ?? null,
    commandLine: listener.commandLine ?? null,
    port: extra.port,
    authority: extra.authority,
  };
  return {
    schema: RECORD_SCHEMA,
    pid: service.pid,
    processCreationTime: service.creationTime,
    executablePath: service.executablePath,
    serviceCommandLine: service.commandLine,
    instanceDirectory: extra.instanceDirectory,
    port: extra.port,
    authority: extra.authority,
    service,
  };
}

/**
 * Classify what currently serves a recorded loopback authority.
 *
 * - `match`: a listener exists and its command line embeds our instance directory;
 * - `foreign`: something else owns the port (never kill or adopt it);
 * - `none`: nothing is listening (the service is definitely gone);
 * - `unknown`: the probe failed, so no decision may be made.
 */
export async function inspectAuthority(
  record: Pick<InstanceRecord, "port" | "instanceDirectory"> | null,
  options: { probeListener?: ListenerProbeFn; platform?: Platform } = {},
): Promise<{
  status: "match" | "foreign" | "none" | "unknown";
  process?: ProcessFacts;
  reason?: string;
}> {
  const probeListener = options.probeListener ?? probeWindowsListener;
  if (!record || !Number.isInteger(record.port) || record.port <= 0) return { status: "none" };
  let listener: ListenerProbeAnswer;
  try {
    listener = await probeListener(record.port, options);
  } catch {
    return { status: "unknown" };
  }
  if (isProbeFailed(listener)) return { status: "unknown" };
  if (!listener) return { status: "none" };
  // A record without the per-instance directory cannot prove that this listener is
  // ours. Treat it as unknown, never as a match: this result authorizes kills.
  if (!record.instanceDirectory) {
    return { status: "unknown", process: listener, reason: "no-instance-directory" };
  }
  if (!commandLineMentionsPath(listener.commandLine, record.instanceDirectory)) {
    return { status: "foreign", process: listener };
  }
  return { status: "match", process: listener };
}

/**
 * Re-probe one record's process and classify the identity.
 *
 * The record is only VERIFIED when the live process's creation time matches the
 * recorded one (a recycled PID cannot pass) and the executable path agrees. With
 * the full identity (schema v2) the executable path, the recorded
 * instance-specific command line and the unique instance directory are mandatory:
 * a missing field, an unreadable command line or a command line that does not
 * embed the instance directory is UNKNOWN/MISMATCH. The check is never skipped
 * because a field is absent.
 */
export async function probeRecordIdentity(
  record: InstanceRecord | null,
  options: {
    probeProcess?: ProcessProbeFn;
    platform?: Platform;
    timeoutMs?: number;
    requireFullIdentity?: boolean;
  } = {},
): Promise<{ status: ProcessIdentityStatus; reason: string; process?: ProcessFacts }> {
  if (!record || !Number.isInteger(record.pid) || record.pid <= 0) {
    return { status: PROCESS_IDENTITY.UNKNOWN, reason: "no-recorded-pid" };
  }
  const full = requiresFullIdentity(record, options);
  if (full) {
    const missing = missingServiceIdentity(record);
    if (missing === "processCreationTime") {
      return { status: PROCESS_IDENTITY.UNKNOWN, reason: "no-recorded-creation-time" };
    }
    if (missing === "executablePath") {
      return { status: PROCESS_IDENTITY.UNKNOWN, reason: "no-recorded-executable-path" };
    }
    if (missing === "serviceCommandLine") {
      return { status: PROCESS_IDENTITY.UNKNOWN, reason: "no-recorded-service-command-line" };
    }
    if (missing === "instanceDirectory") {
      return { status: PROCESS_IDENTITY.UNKNOWN, reason: "no-recorded-instance-directory" };
    }
  }
  const probe = full
    ? withCommandLine(options.probeProcess ?? probeWindowsProcess)
    : (options.probeProcess ?? probeWindowsProcess);
  let current: ProcessProbeAnswer;
  try {
    current = await probe(record.pid, options);
  } catch {
    return { status: PROCESS_IDENTITY.UNKNOWN, reason: "probe-error" };
  }
  // A failed probe is unknown, never "gone": cleanup/stop decisions must not act
  // on it, or a transient PowerShell failure would drop a live instance's record.
  if (isProbeFailed(current)) {
    return { status: PROCESS_IDENTITY.UNKNOWN, reason: "probe-error" };
  }
  if (!current) return { status: PROCESS_IDENTITY.GONE, reason: "process-gone" };
  if (!record.processCreationTime) {
    return {
      status: PROCESS_IDENTITY.UNKNOWN,
      reason: "no-recorded-creation-time",
      process: current,
    };
  }
  if (current.creationTime !== record.processCreationTime) {
    return {
      status: PROCESS_IDENTITY.MISMATCH,
      reason: "creation-time-mismatch",
      process: current,
    };
  }
  const recordedExecutable = record.executablePath;
  if (recordedExecutable && !current.executablePath) {
    // The recorded executable is part of the identity; if the probe cannot read
    // the live path the process cannot be proven, so it must not be killed.
    return { status: PROCESS_IDENTITY.UNKNOWN, reason: "executable-unknown", process: current };
  }
  if (
    recordedExecutable &&
    current.executablePath &&
    normalizePathText(recordedExecutable) !== normalizePathText(current.executablePath)
  ) {
    return { status: PROCESS_IDENTITY.MISMATCH, reason: "executable-mismatch", process: current };
  }
  if (full) {
    // The probe is wrapped to include the command line; absence of it means the
    // live identity cannot be proven, which is UNKNOWN (fail-closed).
    if (typeof current.commandLine !== "string" || current.commandLine === "") {
      return { status: PROCESS_IDENTITY.UNKNOWN, reason: "command-line-unknown", process: current };
    }
    if (!commandLineMentionsPath(current.commandLine, record.instanceDirectory)) {
      return {
        status: PROCESS_IDENTITY.MISMATCH,
        reason: "command-line-mismatch",
        process: current,
      };
    }
  }
  return { status: PROCESS_IDENTITY.VERIFIED, reason: "verified", process: current };
}

/** Allow `decideStop(record, probe)` as well as `decideStop(record, options)`. */
function normalizeStopOptions(options: StopVerifiedOptions | ProcessProbeFn): StopVerifiedOptions {
  return typeof options === "function" ? { probeProcess: options } : (options ?? {});
}

/**
 * Decide what may be done to a recorded process. Pure apart from the injected
 * probe, so the whole security policy is unit-testable without an OS or `vscode`.
 */
export async function decideStop(
  record: InstanceRecord | null,
  options: StopVerifiedOptions | ProcessProbeFn = {},
): Promise<IdentityDecision> {
  const resolved = normalizeStopOptions(options);
  const identity = await probeRecordIdentity(record, {
    ...resolved,
    requireFullIdentity: requiresFullIdentity(record, resolved),
  });
  if (identity.status === PROCESS_IDENTITY.VERIFIED) {
    return { action: STOP_ACTION.KILL, ...identity };
  }
  if (identity.status === PROCESS_IDENTITY.GONE) {
    return { action: STOP_ACTION.CLEANUP, ...identity };
  }
  // A recycled PID or an unreadable probe must never authorise a kill.
  return { action: STOP_ACTION.LEAVE, ...identity };
}

/** Poll until the verified process is gone (or its PID is provably recycled). */
export async function waitForProcessGone(
  record: InstanceRecord,
  options: {
    probeProcess?: ProcessProbeFn;
    goneTimeoutMs?: number;
    gonePollMs?: number;
    platform?: Platform;
  } = {},
): Promise<boolean> {
  const probe = options.probeProcess ?? probeWindowsProcess;
  const deadline = Date.now() + (options.goneTimeoutMs ?? 5000);
  const intervalMs = options.gonePollMs ?? 150;
  for (;;) {
    let current: ProcessProbeAnswer;
    try {
      current = await probe(record.pid, options);
    } catch {
      return false;
    }
    if (isProbeFailed(current)) return false;
    if (!current) return true;
    if (record.processCreationTime && current.creationTime !== record.processCreationTime)
      return true;
    if (Date.now() >= deadline) return false;
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
}

/** Options accepted by {@link stopVerified}. */
export interface StopVerifiedOptions {
  probeProcess?: ProcessProbeFn;
  killTree?: (pid: number) => Promise<unknown>;
  waitForGone?: (record: InstanceRecord, options: StopVerifiedOptions) => Promise<boolean>;
  removeRecord?: (record: InstanceRecord) => unknown;
  forgetSecret?: (instanceId: string) => unknown;
  markStale?: (record: InstanceRecord, decision: IdentityDecision) => unknown;
  markCleanupPending?: (record: InstanceRecord, decision: IdentityDecision) => unknown;
  assertClaim?: () => boolean | Promise<boolean>;
  log?: LogSink;
  platform?: Platform;
  goneTimeoutMs?: number;
  gonePollMs?: number;
  requireFullIdentity?: boolean;
}

/**
 * Stop one recorded process under the verified identity policy.
 *
 * The record and its SecretStorage entry are only removed once the process is
 * proven gone (either because it already was, or after a verified kill and a
 * wait). A recycled PID is marked stale instead of killed; an unreadable probe
 * leaves the record untouched, so no unrelated process can ever be force-killed.
 *
 * A `taskkill` exit code is not proof that the service exited: after the kill the
 * recorded identity is re-probed, and only a proven-gone process authorises the
 * record/token cleanup. A failed kill, or a successful kill whose exit cannot be
 * confirmed, persists `cleanup-pending` and keeps both the record and the token.
 */
export async function stopVerified(
  record: InstanceRecord | null,
  options: StopVerifiedOptions | ProcessProbeFn = {},
): Promise<StopResult> {
  const resolved = normalizeStopOptions(options);
  const log = typeof resolved.log === "function" ? resolved.log : () => {};
  const decision = await decideStop(record, resolved);
  const result: StopResult = {
    instanceId: record && typeof record.instanceId === "string" ? record.instanceId : null,
    pid: record && Number.isInteger(record.pid) ? record.pid : null,
    action: decision.action,
    status: decision.status,
    reason: decision.reason,
    killed: false,
    cleaned: false,
    exitConfirmed: false,
    killExitCode: null,
  };
  const markCleanupPending = async (reason: string): Promise<void> => {
    if (record && typeof resolved.markCleanupPending === "function") {
      try {
        await resolved.markCleanupPending(record, { ...decision, reason });
      } catch (error) {
        log("instance.stop.mark-pending-failed", { error: String(error) });
      }
    }
  };
  /**
   * Clean the registry record and the launch token after the process was proven
   * gone. `exitConfirmed` and `cleaned` are independent: the process proof is set
   * even when a Registry/SecretStorage write fails, while `cleaned` stays false
   * and the record is kept for a later retry.
   */
  const cleanup = async (): Promise<void> => {
    let metadataCleaned = true;
    // Forget the secret first. If it fails, the record must stay so a later
    // activation can retry instead of leaving an unreachable orphan secret.
    if (typeof resolved.forgetSecret === "function" && result.instanceId) {
      try {
        await resolved.forgetSecret(result.instanceId);
      } catch (error) {
        metadataCleaned = false;
        log("instance.stop.secret-forget-failed", { error: String(error) });
      }
    }
    if (metadataCleaned && record && typeof resolved.removeRecord === "function") {
      try {
        await resolved.removeRecord(record);
      } catch (error) {
        metadataCleaned = false;
        log("instance.stop.record-remove-failed", { error: String(error) });
      }
    }
    // Proven absent (already gone, or a verified kill whose exit was confirmed).
    result.exitConfirmed = true;
    result.cleaned = metadataCleaned;
    if (!metadataCleaned) await markCleanupPending("metadata-cleanup-failed");
  };

  if (decision.action === STOP_ACTION.CLEANUP) {
    log("instance.stop.cleanup", { instanceId: result.instanceId, reason: decision.reason });
    await cleanup();
    return result;
  }

  if (decision.action === STOP_ACTION.LEAVE) {
    // Never kill on mismatch/unknown. A recycled PID is marked stale so it can
    // never be mistaken for a live owned instance again; an UNKNOWN probe, a
    // missing identity field or an unreadable command line is persisted as
    // cleanup-pending: the record, its identity and the launch token are kept so a
    // later retry (or an authenticated adoption) can still recover the instance.
    if (record) {
      if (
        decision.status === PROCESS_IDENTITY.MISMATCH &&
        decision.reason === "creation-time-mismatch" &&
        typeof resolved.markStale === "function"
      ) {
        try {
          await resolved.markStale(record, decision);
        } catch (error) {
          log("instance.stop.mark-stale-failed", { error: String(error) });
        }
      }
      // An executable/command-line mismatch is not a recycled PID and not a
      // process-exit proof. Keep the record recoverable instead of retiring it as
      // STALE; UNKNOWN already had the same fail-closed treatment.
      if (
        decision.status === PROCESS_IDENTITY.UNKNOWN ||
        (decision.status === PROCESS_IDENTITY.MISMATCH &&
          decision.reason !== "creation-time-mismatch")
      ) {
        await markCleanupPending(decision.reason);
      }
    }
    log("instance.stop.refused", {
      instanceId: result.instanceId,
      reason: decision.reason,
      status: decision.status,
    });
    return result;
  }

  // VERIFIED: the record still describes this exact process, so the kill is safe.
  // Fencing: the caller may still own the cross-process claim; if it was lost
  // (helper/reaper crash), no destructive step is allowed.
  if (typeof resolved.assertClaim === "function") {
    let held = false;
    try {
      held = (await resolved.assertClaim()) === true;
    } catch {
      held = false;
    }
    if (!held) {
      log("instance.stop.claim-lost", { instanceId: result.instanceId });
      await markCleanupPending("claim-lost");
      return result;
    }
  }
  const killTree = typeof resolved.killTree === "function" ? resolved.killTree : killProcessTree;
  const waitForGone =
    typeof resolved.waitForGone === "function" ? resolved.waitForGone : waitForProcessGone;
  const killPid = result.pid;
  if (killPid === null) {
    await markCleanupPending("no-recorded-pid");
    return result;
  }
  let kill: KillResult;
  try {
    kill = normalizeKillResult(await killTree(killPid));
  } catch (error) {
    log("instance.stop.kill-failed", { instanceId: result.instanceId, error: String(error) });
    await markCleanupPending("taskkill-error");
    return result;
  }
  result.killExitCode = kill.exitCode;
  if (!kill.ok) {
    // taskkill returned a failure exit code. The service may still be alive; keep
    // the record, the identity and the launch token.
    log("instance.stop.kill-failed", {
      instanceId: result.instanceId,
      exitCode: kill.exitCode,
      error: "taskkill failed",
    });
    await markCleanupPending("taskkill-failed");
    return result;
  }
  result.killed = true;
  const gone = record ? await waitForGone(record, resolved) : true;
  if (!gone) {
    // taskkill exit 0 is NOT proof that the service is gone. Keep the record so
    // the next attempt re-verifies the same identity instead of assuming success.
    log("instance.stop.still-running", { instanceId: result.instanceId, exitCode: kill.exitCode });
    await markCleanupPending("process-still-alive");
    return result;
  }
  await cleanup();
  log("instance.stop.killed", {
    instanceId: result.instanceId,
    pid: result.pid,
    exitCode: kill.exitCode,
  });
  return result;
}

/**
 * Resolve the process a verified stop may act on, or refuse.
 *
 * - A verified recorded service PID is the target.
 * - Otherwise the listening socket is inspected. A listener whose command line
 *   embeds this instance's directory is the same service under a repaired PID and
 *   becomes the target; a foreign listener or an unreadable probe blocks the stop.
 * - When nothing listens, the original record is returned so `stopVerified` can
 *   either kill a still-proven process or clean up a provably gone one.
 *
 * This is intentionally separate from `stopVerified` (which never probes the
 * socket) so the "may I touch this authority?" decision is testable and so a
 * foreign process can never be killed just because a stale record names its port.
 */
export async function resolveStopTarget(
  record: InstanceRecord | null,
  options: {
    probeProcess?: ProcessProbeFn;
    probeListener?: ListenerProbeFn;
    platform?: Platform;
    requireFullIdentity?: boolean;
  } = {},
): Promise<{ record?: InstanceRecord; blocked?: string; cleanupOnly?: boolean }> {
  if (!record) return { blocked: "no-record" };
  const strict = requiresFullIdentity(record, options);
  if (strict) {
    // Schema v2: never fall back to a listener "repair" when the record itself
    // lacks an identity fact. A stop must fail closed and keep the record/token.
    const missing = missingServiceIdentity(record);
    if (missing) return { blocked: `record-identity-incomplete:${missing}` };
  }
  const service = recordedService(record);
  let identity: { status: ProcessIdentityStatus; reason: string; process?: ProcessFacts };
  if (service) {
    identity = await probeRecordIdentity(
      {
        ...record,
        pid: service.pid,
        processCreationTime: service.creationTime,
        executablePath: service.executablePath,
      },
      { ...options, requireFullIdentity: strict },
    );
    if (identity.status === PROCESS_IDENTITY.VERIFIED) return { record };
  } else {
    identity = await probeRecordIdentity(record, { ...options, requireFullIdentity: strict });
  }
  // An UNKNOWN recorded identity is never "repaired" into a killable target: the
  // recorded process cannot be identified, so a stop must fail closed and keep the
  // record and the launch token for a later verified attempt.
  if (strict && identity.status === PROCESS_IDENTITY.UNKNOWN) {
    return { blocked: `identity-unknown:${identity.reason}` };
  }
  const authority = await inspectAuthority(record, options);
  if (authority.status === "match" && authority.process) {
    return {
      record: {
        ...record,
        ...serviceRecordFields(authority.process, {
          port: record.port,
          authority: stringOrEmpty(record.authority),
          instanceDirectory: record.instanceDirectory ?? "",
        }),
      },
    };
  }
  if (authority.status === "foreign") {
    // The recorded process is provably gone; the old port now belongs to an
    // unrelated process. The record/token are meaningless and may be forgotten,
    // but the foreign process itself must never be touched.
    //
    // Only the *process* facts may prove "gone". A MISMATCH caused by a corrupt or
    // unreadable command-line/executable field does not prove the recorded service
    // disappeared, so it must never authorise cleanup while the service could be
    // alive: that would delete a live instance's identity and launch token.
    const provenGone = identityProvesProcessGone(identity);
    if (provenGone) return { record, cleanupOnly: true };
    return { blocked: "authority-foreign" };
  }
  if (authority.status === "unknown") return { blocked: "listener-unknown" };
  return { record };
}

function stringOrEmpty(value: string | null | undefined): string {
  return typeof value === "string" ? value : "";
}

/**
 * Delete a `stopped` tombstone (and its launch token) once its service is proven
 * gone.
 *
 * The detached reaper cannot read SecretStorage, so after it proved a service gone
 * it leaves a tombstone instead of deleting the record. The next activation calls
 * this: the identity is re-probed, and only a proven-gone (GONE) or provably
 * recycled (MISMATCH) service authorises deleting the record and the token.
 * Anything UNKNOWN keeps the tombstone so no recovery material is lost.
 */
export async function cleanupStoppedRecord(
  record: InstanceRecord | null,
  options: {
    probeProcess?: ProcessProbeFn;
    platform?: Platform;
    removeRecord?: (record: InstanceRecord) => unknown;
    forgetSecret?: (instanceId: string) => unknown;
    log?: LogSink;
  } = {},
): Promise<{ cleaned: boolean; status: string; reason: string; instanceId: string | null }> {
  const log = typeof options.log === "function" ? options.log : () => {};
  const instanceId = record && typeof record.instanceId === "string" ? record.instanceId : null;
  if (!record || record.state !== INSTANCE_STATE.STOPPED) {
    return { cleaned: false, status: "not-stopped", reason: "not-stopped", instanceId };
  }
  const identity = await probeRecordIdentity(record, {
    ...options,
    requireFullIdentity: requiresFullIdentity(record),
  });
  if (identityProvesProcessGone(identity)) {
    try {
      // Forget the token first: if it fails, the tombstone (and identity) must stay
      // so a later activation can retry. Removing the record first would leave an
      // unreachable secret on a failed cleanup.
      if (typeof options.forgetSecret === "function" && instanceId)
        await options.forgetSecret(instanceId);
      if (typeof options.removeRecord === "function") await options.removeRecord(record);
    } catch (error) {
      log("instance.cleanup.failed", { instanceId, error: String(error) });
      return {
        cleaned: false,
        status: identity.status,
        reason: "cleanup-callback-failed",
        instanceId,
      };
    }
    log("instance.cleanup.removed", {
      instanceId,
      status: identity.status,
      reason: identity.reason,
    });
    return { cleaned: true, status: identity.status, reason: identity.reason, instanceId };
  }
  log("instance.cleanup.kept", { instanceId, status: identity.status, reason: identity.reason });
  return { cleaned: false, status: identity.status, reason: identity.reason, instanceId };
}

/**
 * Whether a registry record (and its launch-token secret) may be forgotten after a
 * stop attempt.
 *
 * A record may only be dropped once the process it describes is proven gone:
 *  - `liveChild: true` — this extension host owns the `ChildProcess` handle it just
 *    stopped/exited, so the handle itself is the proof; or
 *  - the `stopVerified` result reports `cleaned: true`, i.e. the process was
 *    already gone or a verified kill was followed by a confirmed exit.
 *
 * A verified kill whose wait timed out keeps the record: dropping it would leave a
 * still-running process with no identity left to re-verify or stop later (an
 * orphan). A launcher child handle is not proof of the DSH service exit, and a
 * `cleaned` bit is metadata cleanup, not process-exit proof: both `exitConfirmed`
 * and `cleaned` must be true for the record to be safely forgotten.
 */
export function recordSafeToForget(
  options: {
    liveChild?: boolean;
    stop?: { cleaned?: boolean; exitConfirmed?: boolean } | null;
  } = {},
): boolean {
  return options.stop?.exitConfirmed === true && options.stop?.cleaned === true;
}

/**
 * Verify that a registry record still describes a live DSH host this extension
 * started. Returns the authentication material to talk to it, or a reason.
 *
 * ## Why the token is the primary service proof
 *
 * The launch token is printed once by the child this extension spawned, is stored
 * only in SecretStorage, and is bound to one authority. If it still redeems at the
 * recorded authority, a service is alive there and it is ours. That remains true
 * when the recorded **PID** does not: the OS may have recycled the PID, or the
 * recorded process may have been the `cmd.exe` wrapper while the server is a
 * different descendant. The process table is therefore used to pick a safe **kill
 * target** and to repair the record, not to decide whether the instance itself
 * still exists.
 *
 * ## Result states (what the caller may do)
 *
 * - `ok: true`, `state: "alive"` — adopt. `recordPatch` carries the service
 *   identity to repair a recycled PID.
 * - `state: "gone"` — the service is definitely not running; cleanup the record
 *   and it is safe to start a new instance.
 * - `state: "unverified"` — an unreadable probe, a recycled PID with no token
 *   proof, a rejected/transport-failed launch token, or an authority owned by
 *   something we cannot identify. The caller must **not** start a second instance
 *   and must not kill the live-but-unauthenticated process. Only an explicit user
 *   Stop may stop it.
 */
export async function verifyInstance(
  record: InstanceRecord | null,
  options: {
    probeProcess?: ProcessProbeFn;
    probeListener?: ListenerProbeFn;
    redeem?: (authority: string) => Promise<RedeemedHost | null>;
    platform?: Platform;
    allowReidentify?: boolean;
  } = {},
): Promise<VerifyInstanceResult> {
  if (!record || record.owner !== OWNER_ID) {
    return { ok: false, state: "unverified", reason: "not-ours" };
  }
  const service = recordedService(record);
  const target: InstanceRecord = service
    ? {
        ...record,
        pid: service.pid,
        processCreationTime: service.creationTime,
        executablePath: service.executablePath,
      }
    : record;

  // Adoption's proof is the launch token bound to this authority, not the process
  // table: the recorded PID may legitimately be the vanished `cmd.exe` wrapper, or
  // have been recycled. The full schema-v2 process identity is therefore required
  // by the STOP path only (a kill needs the strongest possible target proof), never
  // silently imposed here.
  const identity = await probeRecordIdentity(target, { ...options, requireFullIdentity: false });
  if (identity.status === PROCESS_IDENTITY.UNKNOWN) {
    return { ok: false, state: "unverified", reason: "process-unknown", process: identity.process };
  }
  if (!record.authority || !record.port) {
    return { ok: false, state: "unverified", reason: "no-authority" };
  }
  const redeem = options.redeem;
  if (typeof redeem !== "function") {
    return { ok: false, state: "unverified", reason: "no-redeemer" };
  }

  const canInspectAuthority =
    typeof options.probeListener === "function" &&
    (options.platform ?? process.platform) === "win32";
  const authority = canInspectAuthority ? await inspectAuthority(record, options) : null;
  const authorityDead =
    authority !== null && (authority.status === "none" || authority.status === "foreign");

  let host = null;
  let redeemError: unknown = null;
  try {
    host = await redeem(record.authority);
  } catch (error) {
    redeemError = error;
  }
  if (redeemError) {
    // A transport failure on a provably gone process/listener is the ordinary "the
    // service died" case: the caller may clean the record and start a new instance.
    // If the listener is still ours (or its state is unknown), the failure says
    // nothing and must stay fail-closed.
    if (identityProvesProcessGone(identity) && authorityDead) {
      return { ok: false, state: "gone", reason: "process-gone", process: identity.process };
    }
    const message = redeemError instanceof Error ? redeemError.message : String(redeemError);
    return {
      ok: false,
      state: "unverified",
      reason: `redeem-failed: ${message}`,
      process: identity.process,
    };
  }
  if (!host) {
    // An explicit token rejection. It is not, by itself, evidence that the instance
    // is dead: a transient HTTP/protocol problem is the caller's to distinguish, and
    // even a real rejection means "cannot authenticate", not "kill the live
    // session". Only a proven-gone process with no live listener may be cleaned up.
    if (identityProvesProcessGone(identity) && authorityDead) {
      return { ok: false, state: "gone", reason: "process-gone", process: identity.process };
    }
    return {
      ok: false,
      state: "unverified",
      reason: "launch-token-rejected",
      process: identity.process,
    };
  }
  if (Number(host.port) !== Number(record.port) || host.authority !== record.authority) {
    return {
      ok: false,
      state: "unverified",
      reason: "authority-mismatch",
      process: identity.process,
    };
  }

  // The token proves the service at this authority. Resolve the process that
  // actually owns the socket so the record can be repaired and so a later stop has
  // a verified target. Tests that do not inject a listener probe keep the
  // historical behaviour; a non-Windows host has no `cmd.exe` wrapper to resolve.
  if (!canInspectAuthority || !authority) {
    return { ok: true, state: "alive", reason: "verified", process: identity.process, host };
  }
  if (authority.status === "unknown") {
    return {
      ok: false,
      state: "unverified",
      reason: "listener-unknown",
      process: identity.process,
    };
  }
  if (authority.status === "none") {
    return {
      ok: false,
      state: "unverified",
      reason: "service-listener-missing",
      process: identity.process,
    };
  }
  if (authority.status === "foreign") {
    return {
      ok: false,
      state: "unverified",
      reason: "service-authority-foreign",
      process: identity.process,
    };
  }
  const listener = authority.process;
  if (!listener) {
    return {
      ok: false,
      state: "unverified",
      reason: "listener-unknown",
      process: identity.process,
    };
  }
  const recordPatch = serviceRecordFields(listener, {
    port: record.port,
    authority: record.authority,
    instanceDirectory: record.instanceDirectory ?? "",
  });
  const sameProcess = identity.status === PROCESS_IDENTITY.VERIFIED && listener.pid === target.pid;
  return {
    ok: true,
    state: "alive",
    reason: sameProcess ? "verified" : "service-reidentified",
    process: listener,
    host,
    recordPatch,
  };
}

/**
 * Classify an instance record against the DSH series this build was verified
 * against. Pure so the restore path can re-validate a persisted version.
 */
export function dshCompatibility(
  version: string | null | undefined,
  options: { supportedSeries?: string; source?: string } = {},
): DshCompatibility {
  const dshVersion = typeof version === "string" && version.trim() !== "" ? version.trim() : null;
  const supportedSeries = options.supportedSeries ?? SUPPORTED_DSH_SERIES;
  const supported = dshVersion?.startsWith(supportedSeries) === true;
  return {
    ok: supported,
    reason: supported
      ? "supported"
      : dshVersion === null
        ? "dsh-version-unknown"
        : `unsupported-dsh:${dshVersion}`,
    dshVersion,
    supportedSeries,
    source: options.source ?? "probe",
  };
}

/** A record whose owning window may still exist (or whose liveness is unknown). */
function isRetiredState(record: InstanceRecord): boolean {
  return record.state === INSTANCE_STATE.STOPPED || record.state === INSTANCE_STATE.STALE;
}

/**
 * Whether this window may adopt a registry record.
 *
 * Only two cases are allowed:
 *  (a) a record this same window wrote (a Chat reopen, or the previous extension
 *      host after a reload — `windowId` survives an extension-host reload);
 *  (b) a foreign record whose owning window process is **provably dead** (a
 *      crashed window), which would otherwise leak its orphaned instance.
 *
 * A live other window's instance is never adopted, and unknown liveness counts as
 * live.
 */
export function canAdopt(
  record: InstanceRecord | null,
  options: {
    windowId?: string;
    windowAlive?: boolean | null;
    now?: number;
    staleMs?: number;
  } = {},
): boolean {
  if (!record || record.owner !== OWNER_ID) return false;
  if (typeof record.instanceId !== "string") return false;
  if (isRetiredState(record)) return false;
  if (options.windowId && record.windowId === options.windowId) return true;
  if (options.windowAlive !== false) return false;
  // A foreign record's dead extension-host PID is not enough during a reload: the
  // old host is dead but the new one is about to adopt this record. Require the
  // heartbeat to be stale too, so another window cannot steal a reloading window's
  // live instance and rewrite its owner mid-reload.
  const heartbeat = Date.parse(String(record.heartbeatAt ?? record.startedAt ?? ""));
  const now = options.now ?? Date.now();
  const staleMs = options.staleMs ?? STALE_HEARTBEAT_MS;
  return !Number.isFinite(heartbeat) || now - heartbeat > staleMs;
}

/**
 * Pick the record this window should try to restore.
 *
 * Candidates are the current workspace's records plus the same window's records
 * across a VS Code workspace-folder change, then filtered by {@link canAdopt}
 * (no foreign live window is ever stolen) and ranked: this window's own record
 * first, then the most recently heartbeated one (the previous extension host of
 * this same window after a reload). Ownership is still re-verified before use.
 */
export function chooseRestorable(
  records: readonly InstanceRecord[],
  options: {
    workspaceKey: string;
    windowId?: string;
    windowAlive?: (record: InstanceRecord) => boolean | null;
    now?: number;
    staleMs?: number;
  },
): InstanceRecord | null {
  const windowId = options.windowId;
  const windowAliveFor =
    typeof options.windowAlive === "function" ? options.windowAlive : () => null;
  const candidates = (records ?? [])
    .filter((record) => record && record.owner === OWNER_ID)
    .filter(
      (record) =>
        record.workspaceKey === options.workspaceKey ||
        // Adding/removing a workspace folder changes workspaceKey, and VS Code
        // may restart the Extension Host while the same VS Code window remains.
        // The window id is the stable ownership fact across that reload.
        (windowId !== undefined && record.windowId === windowId),
    )
    .filter((record) => typeof record.instanceId === "string")
    .filter((record) =>
      canAdopt(record, {
        windowId,
        windowAlive: windowAliveFor(record),
        now: options.now,
        staleMs: options.staleMs,
      }),
    );
  if (candidates.length === 0) return null;
  candidates.sort((left, right) => {
    const ownLeft = windowId && left.windowId === windowId ? 1 : 0;
    const ownRight = windowId && right.windowId === windowId ? 1 : 0;
    if (ownLeft !== ownRight) return ownRight - ownLeft;
    const l = Date.parse(String(left.heartbeatAt ?? left.startedAt ?? "")) || 0;
    const r = Date.parse(String(right.heartbeatAt ?? right.startedAt ?? "")) || 0;
    return r - l;
  });
  return candidates[0] ?? null;
}

/**
 * Decide whether the stale-heartbeat janitor may act on one record.
 *
 * The janitor may only touch a record this window owns, or a foreign record whose
 * owning window process is provably dead. A live other window's record — or one
 * whose liveness cannot be established — is never touched. The returned action
 * only authorises a **verified** stop; the process identity is re-probed inside
 * {@link stopVerified}, so even a stale own record cannot be killed by PID alone.
 */
export function janitorDecision(
  record: InstanceRecord | null,
  options: {
    windowId?: string;
    windowAlive?: boolean | null;
    now?: number;
    staleMs?: number;
  } = {},
): "stop" | "skip" {
  if (!record || record.owner !== OWNER_ID) return "skip";
  if (typeof record.instanceId !== "string" || isRetiredState(record)) return "skip";
  const now = options.now ?? Date.now();
  const staleMs = options.staleMs ?? STALE_HEARTBEAT_MS;
  const heartbeat = Date.parse(String(record.heartbeatAt ?? record.startedAt ?? ""));
  const stale = !Number.isFinite(heartbeat) || now - heartbeat > staleMs;
  if (!stale) return "skip";
  const own = typeof options.windowId === "string" && record.windowId === options.windowId;
  if (!own && options.windowAlive !== false) return "skip";
  return "stop";
}

export type { InstanceState, ProbeOptions };
// Re-exported for callers that keep the platform-specific probe imports in one
// place (the extension wires the real ones; tests inject fakes).
export { probeWindowsListener, probeWindowsProcess };

/**
 * Cross-process, per-instance claim shared by the Extension Host and the detached
 * PowerShell reaper.
 *
 * ## Why a kernel mutex and not a heartbeat/lock-file
 *
 * The reaper and the Extension Host are different processes with no shared memory
 * and no resident supervisor, yet they must never both act on one instance (adopt
 * vs. stop). A heartbeat in the record only says "some owner was alive recently";
 * it cannot stop the reaper from deciding on a stale snapshot. A plain lock file
 * also cannot be made safe without a compare-and-swap: every stale-takeover scheme
 * has an unlink-vs-create window in which a fresh holder's lock can be removed by a
 * slow contender.
 *
 * The claim is therefore a **Windows named mutex**,
 * `Local\skill-studio-instance-claim-<instanceId>`:
 *
 *  - acquiring is `Mutex.WaitOne(timeout)` — the kernel serialises it;
 *  - the owner is identified by the kernel, not by a heartbeat;
 *  - **crash recovery is automatic**: when the owner process dies, Windows marks
 *    the mutex *abandoned* and the next waiter acquires it;
 *  - it cannot be "stolen" while held.
 *
 * Node cannot create a Windows named mutex directly, so the Extension Host holds it
 * through a short-lived PowerShell helper (`resources/claim-instance.ps1`) whose
 * lifetime is exactly the critical section. The detached reaper acquires the same
 * named mutex directly in PowerShell.
 *
 * ## Re-entrancy
 *
 * Re-entrancy is **explicit**: a nested acquisition must present the already-held
 * claim handle (through `nestedIn`). The handle proves that the caller is inside
 * the same critical section; merely being in the same process (or even the same
 * instance id) is not enough. Two independent async tasks in one Extension Host
 * therefore contend for the real claim exactly like two processes do, and the
 * helper is spawned once per outer acquisition and only released on the outermost
 * release.
 *
 * ## Non-Windows fallback
 *
 * The detached reaper only exists on Windows. On other platforms this module uses a
 * bounded lease file so a reload cannot run two adoptions concurrently; it is a
 * fallback, not the authoritative primitive. While a lease is held its expiry is
 * renewed (and can be refreshed explicitly) so a lifecycle operation can outlive
 * the nominal 120 s lease; a lost/expired lease fences `claimHeld` off.
 */

import type { ChildProcess } from "node:child_process";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { LogSink } from "./contracts.js";

/** Holder kinds. The reaper must use `reaper`; extension-host operations use `host`. */
export const CLAIM_KINDS = Object.freeze({
  EXTENSION_HOST: "host",
  REAPER: "reaper",
} as const);

export type ClaimKind = (typeof CLAIM_KINDS)[keyof typeof CLAIM_KINDS];

/** Default acquisition wait for an Extension Host operation. */
export const DEFAULT_WAIT_MS = 15_000;
/** Lease used only by the non-Windows fallback. */
export const DEFAULT_LEASE_MS = 120_000;
/** Prefix of the kernel mutex name; both Node and the reaper must use it verbatim. */
export const MUTEX_PREFIX = "Local\\skill-studio-instance-claim-";

export interface ClaimOptions {
  directory: string;
  instanceId: string;
  kind?: ClaimKind;
  waitMs?: number;
  pollMs?: number;
  leaseMs?: number;
  helperScript?: string;
  log?: LogSink;
  /**
   * An already-held claim for the same instance, passed by a nested operation
   * that runs inside the outer critical section. This is the only way to acquire
   * re-entrantly: an absent/stale/foreign handle falls through to a real claim
   * acquisition and therefore waits (or is refused) instead of sharing the
   * critical section.
   */
  nestedIn?: InstanceClaim;
}

export interface InstanceClaim {
  backend: "win32-mutex" | "lease";
  instanceId: string;
  directory: string;
  kind: ClaimKind;
  name: string;
  claimId: string;
  file?: string;
  releaseFile?: string;
  child?: ChildProcess;
  held: boolean;
  acquiredAfterMs?: number;
  /** Lease backend: current expiry and renewal timer (never used by the mutex). */
  leaseMs?: number;
  leaseUntil?: number;
  renewTimer?: NodeJS.Timeout;
}

export type AcquireClaimResult =
  | { ok: true; claim: InstanceClaim; reentrant: boolean; abandoned?: boolean }
  | {
      ok: false;
      reason:
        | "claim-busy"
        | "claim-unknown"
        | "claim-unavailable"
        | "claim-io-error"
        | "no-instance-id";
    };

const heldByThisProcess = new Map<string, { claim: InstanceClaim; count: number }>();

function claimKey(directory: string, instanceId: string): string {
  return `${path.resolve(directory)}|${instanceId}`;
}

/** Kernel mutex name for one instance. */
export function mutexName(instanceId: string): string {
  return `${MUTEX_PREFIX}${instanceId}`;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Read one line from a child's stdout, or null on timeout/exit/error.
 */
function readFirstLine(
  child: ChildProcess,
  timeoutMs: number,
): Promise<{ line: string | null; exited: boolean }> {
  return new Promise((resolve) => {
    let buffer = "";
    let settled = false;
    const finish = (line: string | null, exited: boolean): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ line, exited });
    };
    const timer = setTimeout(() => finish(null, false), timeoutMs);
    child.stdout?.setEncoding("utf8");
    child.stdout?.on("data", (chunk: string) => {
      buffer += chunk;
      const newline = buffer.indexOf("\n");
      if (newline >= 0) finish(buffer.slice(0, newline).trim(), false);
    });
    child.on("error", () => finish(null, true));
    child.on("exit", () => finish(null, true));
  });
}

function spawnMutexHelper(options: {
  instanceId: string;
  releaseFile: string;
  waitMs: number;
  scriptPath: string;
}): ChildProcess | null {
  if (!options.scriptPath || !fs.existsSync(options.scriptPath)) return null;
  const args = [
    "-NoProfile",
    "-NonInteractive",
    "-ExecutionPolicy",
    "Bypass",
    "-File",
    options.scriptPath,
    "-Name",
    mutexName(options.instanceId),
    "-ReleaseFile",
    options.releaseFile,
    "-ParentPid",
    String(process.pid),
    "-WaitSeconds",
    String(Math.max(1, Math.ceil(options.waitMs / 1000))),
  ];
  return spawn("powershell.exe", args, { windowsHide: true, stdio: ["ignore", "pipe", "ignore"] });
}

async function acquireWindowsClaim(options: ClaimOptions): Promise<AcquireClaimResult> {
  const instanceId = options.instanceId;
  const kind =
    options.kind === CLAIM_KINDS.REAPER ? CLAIM_KINDS.REAPER : CLAIM_KINDS.EXTENSION_HOST;
  const waitMs = Number.isFinite(options.waitMs)
    ? Math.max(0, options.waitMs ?? 0)
    : DEFAULT_WAIT_MS;
  try {
    fs.mkdirSync(options.directory, { recursive: true });
  } catch {
    return { ok: false, reason: "claim-io-error" };
  }
  const startedAt = Date.now();
  const nonce = randomBytes(6).toString("hex");
  const releaseFile = path.join(
    options.directory,
    `.claim-release.${instanceId}.${process.pid}.${nonce}`,
  );
  const scriptPath = options.helperScript ?? "";
  const child = spawnMutexHelper({ instanceId, releaseFile, waitMs, scriptPath });
  if (!child) return { ok: false, reason: "claim-unavailable" };
  const answer = await readFirstLine(child, waitMs + 30_000);
  const acquiredLine = answer.line === "ACQUIRED" || answer.line === "ACQUIRED-ABANDONED";
  if (!acquiredLine) {
    if (child.exitCode === null) {
      try {
        child.kill();
      } catch {
        // already gone
      }
    }
    return { ok: false, reason: answer.line === "TIMEOUT" ? "claim-busy" : "claim-unavailable" };
  }
  const claim: InstanceClaim = {
    backend: "win32-mutex",
    instanceId,
    directory: options.directory,
    kind,
    name: mutexName(instanceId),
    claimId: `${mutexName(instanceId)}:${nonce}`,
    releaseFile,
    child,
    held: true,
    acquiredAfterMs: Date.now() - startedAt,
  };
  return { ok: true, claim, reentrant: false, abandoned: answer.line === "ACQUIRED-ABANDONED" };
}

/** Whether the helper owning a Windows claim is still alive. */
function windowsClaimHeld(claim: InstanceClaim): boolean {
  if (claim?.held !== true) return false;
  const child = claim.child;
  if (!child) return false;
  if (child.killed === true) return false;
  if (child.exitCode !== null || child.signalCode !== null) return false;
  return true;
}

/** Wait for a helper process to exit, bounded by `timeoutMs`. */
function waitForChildExit(child: ChildProcess, timeoutMs: number): Promise<boolean> {
  return new Promise((resolve) => {
    if (!child || child.exitCode !== null) {
      resolve(true);
      return;
    }
    const timer = setTimeout(() => resolve(false), timeoutMs);
    child.once("exit", () => {
      clearTimeout(timer);
      resolve(true);
    });
  });
}

async function releaseWindowsClaim(
  claim: InstanceClaim,
  options: { releaseTimeoutMs?: number; log?: LogSink } = {},
): Promise<{ released: boolean; graceful?: boolean }> {
  const log = typeof options.log === "function" ? options.log : () => {};
  if (claim?.held !== true) return { released: false };
  claim.held = false;
  if (claim.releaseFile) {
    try {
      fs.writeFileSync(claim.releaseFile, "release\n", "utf8");
    } catch {
      // The helper also exits when the parent disappears; below is the fast path.
    }
  }
  // Prefer a clean ReleaseMutex (not an abandonment): the next contender then
  // acquires normally. Killing is only a timeout fallback.
  const child = claim.child;
  const graceful = child ? await waitForChildExit(child, options.releaseTimeoutMs ?? 5000) : true;
  if (child && !graceful) {
    try {
      child.kill();
    } catch {
      // already gone
    }
  }
  try {
    child?.stdout?.destroy();
  } catch {
    // already closed
  }
  if (claim.releaseFile) {
    try {
      fs.rmSync(claim.releaseFile, { force: true });
    } catch {
      // best effort
    }
  }
  log("instance.claim.released", { instanceId: claim.instanceId, graceful });
  return { released: true, graceful };
}

// ------------------------------------------------------- non-Windows fallback

function leaseFileName(instanceId: string): string {
  return `${instanceId}.claim`;
}

function readLeaseClaim(
  directory: string,
  instanceId: string,
): { claimId: string; leaseUntil: number } | null {
  try {
    const parsed = JSON.parse(
      fs.readFileSync(path.join(directory, leaseFileName(instanceId)), "utf8"),
    ) as {
      claimId?: unknown;
      leaseUntil?: unknown;
    };
    if (!parsed || typeof parsed.claimId !== "string") return null;
    return { claimId: parsed.claimId, leaseUntil: Number(parsed.leaseUntil) };
  } catch {
    return null;
  }
}

/** Rewrite the lease only while this exact claim id still owns the file. */
function renewLeaseClaim(claim: InstanceClaim, log: LogSink = () => {}): boolean {
  if (claim?.backend !== "lease" || claim?.held !== true) return false;
  const file = claim.file;
  if (!file) return false;
  const leaseMs = Number.isFinite(claim.leaseMs) ? (claim.leaseMs as number) : DEFAULT_LEASE_MS;
  try {
    const current = readLeaseClaim(claim.directory, claim.instanceId);
    if (!current || current.claimId !== claim.claimId) {
      claim.held = false;
      log("instance.claim.lease-lost", { instanceId: claim.instanceId, claimId: claim.claimId });
      return false;
    }
    const leaseUntil = Date.now() + leaseMs;
    const temp = `${file}.${process.pid}.renew`;
    fs.writeFileSync(
      temp,
      `${JSON.stringify({
        instanceId: claim.instanceId,
        kind: claim.kind,
        claimId: claim.claimId,
        pid: process.pid,
        leaseUntil,
        createdAt: new Date().toISOString(),
        renewedAt: new Date().toISOString(),
      })}\n`,
      "utf8",
    );
    // The claim file stays the single lease authority; the rename is atomic so a
    // contender never observes a half-written lease.
    fs.renameSync(temp, file);
    claim.leaseUntil = leaseUntil;
    return true;
  } catch {
    try {
      if (claim.file) fs.rmSync(`${claim.file}.${process.pid}.renew`, { force: true });
    } catch {
      // best effort
    }
    log("instance.claim.lease-renew-failed", { instanceId: claim.instanceId });
    return false;
  }
}

/**
 * Explicitly refresh a non-Windows lease. The acquire path also schedules an
 * automatic renewal timer, but long operations can call this at safe boundaries
 * (for example before a spawn or commit) to make the hold observable.
 */
export function renewInstanceClaim(
  handle: InstanceClaim | null | undefined,
  options: { log?: LogSink } = {},
): boolean {
  if (!handle) return false;
  return renewLeaseClaim(handle, typeof options.log === "function" ? options.log : () => {});
}

async function acquireLeaseClaim(options: ClaimOptions): Promise<AcquireClaimResult> {
  const instanceId = options.instanceId;
  const waitMs = Number.isFinite(options.waitMs)
    ? Math.max(0, options.waitMs ?? 0)
    : DEFAULT_WAIT_MS;
  const leaseMs = Number.isFinite(options.leaseMs) ? (options.leaseMs as number) : DEFAULT_LEASE_MS;
  const pollMs = Math.max(10, Number.isFinite(options.pollMs) ? (options.pollMs as number) : 100);
  const log = typeof options.log === "function" ? options.log : () => {};
  try {
    fs.mkdirSync(options.directory, { recursive: true });
  } catch {
    return { ok: false, reason: "claim-io-error" };
  }
  const claimFile = path.join(options.directory, leaseFileName(instanceId));
  const deadline = Date.now() + waitMs;
  for (;;) {
    const claimId = `${instanceId}:${process.pid}:${randomBytes(4).toString("hex")}`;
    const claim = {
      instanceId,
      kind: options.kind === CLAIM_KINDS.REAPER ? CLAIM_KINDS.REAPER : CLAIM_KINDS.EXTENSION_HOST,
      claimId,
      pid: process.pid,
      leaseUntil: Date.now() + leaseMs,
      createdAt: new Date().toISOString(),
    };
    try {
      fs.writeFileSync(claimFile, `${JSON.stringify(claim)}\n`, { encoding: "utf8", flag: "wx" });
      const acquired: InstanceClaim = {
        backend: "lease",
        ...claim,
        pid: undefined,
        directory: options.directory,
        file: claimFile,
        name: claimFile,
        held: true,
        leaseMs,
        leaseUntil: Number(claim.leaseUntil),
      } as unknown as InstanceClaim;
      // A Start/Stop critical section is serialised by this claim and can outlive
      // the 120 s fallback lease (a slow launcher/plugin probe or a user prompt).
      // Renew while the handle is held; if renewal fails the handle is fenced off
      // (claimHeld returns false), so no later destructive step may trust it.
      const renewEveryMs = Math.max(10, Math.min(30_000, Math.floor(leaseMs / 3)));
      acquired.renewTimer = setInterval(() => {
        if (acquired.held !== true) return;
        if (!renewLeaseClaim(acquired, log)) {
          if (acquired.renewTimer) clearInterval(acquired.renewTimer);
          acquired.renewTimer = undefined;
        }
      }, renewEveryMs);
      acquired.renewTimer.unref?.();
      return {
        ok: true,
        claim: acquired,
        reentrant: false,
      };
    } catch (error) {
      if (!error || (error as { code?: string }).code !== "EEXIST")
        return { ok: false, reason: "claim-io-error" };
    }
    const current = readLeaseClaim(options.directory, instanceId);
    const now = Date.now();
    if (!current || now < Number(current.leaseUntil)) {
      if (now >= deadline) return { ok: false, reason: current ? "claim-busy" : "claim-unknown" };
      await sleep(pollMs);
      continue;
    }
    // Lease expired. This fallback has no process-identity proof, which is exactly
    // why it is only used on non-Windows hosts where no detached reaper exists.
    log("instance.claim.lease-stale-recovered", { instanceId, previousClaim: current.claimId });
    try {
      fs.rmSync(claimFile, { force: true });
    } catch {
      // best effort; the retry will observe the state again
    }
  }
}

function releaseLeaseClaim(
  claim: InstanceClaim,
  options: { log?: LogSink } = {},
): { released: boolean } {
  const log = typeof options.log === "function" ? options.log : () => {};
  if (claim?.held !== true) return { released: false };
  claim.held = false;
  if (claim.renewTimer) {
    clearInterval(claim.renewTimer);
    claim.renewTimer = undefined;
  }
  try {
    const current = readLeaseClaim(claim.directory, claim.instanceId);
    if (current && current.claimId === claim.claimId && claim.file)
      fs.rmSync(claim.file, { force: true });
  } catch {
    // best effort
  }
  log("instance.claim.released", { instanceId: claim.instanceId });
  return { released: true };
}

// ------------------------------------------------------------------- public API

/**
 * Acquire the per-instance cross-process claim.
 *
 * Re-entrant only through an explicit `nestedIn` handle (for example an adoption
 * that then stops the same instance, or a stop that also coordinates the launcher
 * child). The kernel mutex (Windows) or the lease file (fallback) is only released
 * on the outermost release. Without a valid nested handle, every acquisition —
 * including another independent task in this same process — waits on the real
 * backend.
 */
export async function acquireInstanceClaim(options: ClaimOptions): Promise<AcquireClaimResult> {
  const instanceId = options && typeof options.instanceId === "string" ? options.instanceId : "";
  if (instanceId === "") return { ok: false, reason: "no-instance-id" };
  const directory = options.directory;
  const log = typeof options.log === "function" ? options.log : () => {};
  const key = claimKey(directory, instanceId);
  const nested = heldByThisProcess.get(key);
  // Only an explicit, currently-held handle owned by this process makes an
  // acquisition re-entrant. Independent async tasks never share the claim just
  // because they run in the same process.
  if (options.nestedIn) {
    if (!nested || nested.claim !== options.nestedIn || !claimHeld(options.nestedIn)) {
      log("instance.claim.refused", {
        instanceId,
        kind: options.kind ?? CLAIM_KINDS.EXTENSION_HOST,
        reason: "claim-unknown",
      });
      return { ok: false, reason: "claim-unknown" };
    }
    nested.count += 1;
    log("instance.claim.reentrant", { instanceId, depth: nested.count });
    return { ok: true, claim: nested.claim, reentrant: true };
  }
  const result =
    process.platform === "win32"
      ? await acquireWindowsClaim(options)
      : await acquireLeaseClaim(options);
  if (!result.ok) {
    log("instance.claim.refused", {
      instanceId,
      kind: options.kind ?? CLAIM_KINDS.EXTENSION_HOST,
      reason: result.reason,
    });
    return result;
  }
  heldByThisProcess.set(key, { claim: result.claim, count: 1 });
  log("instance.claim.acquired", {
    instanceId,
    kind: result.claim.kind,
    backend: result.claim.backend,
    abandoned: result.abandoned === true,
  });
  return result;
}

/** Whether this handle still owns the claim (fencing before a destructive step). */
export function claimHeld(handle: InstanceClaim | null | undefined): boolean {
  if (handle?.held !== true) return false;
  if (handle.backend === "win32-mutex") return windowsClaimHeld(handle);
  try {
    const current = readLeaseClaim(handle.directory, handle.instanceId);
    return Boolean(
      current && current.claimId === handle.claimId && Date.now() < Number(current.leaseUntil),
    );
  } catch {
    return false;
  }
}

/** Release one acquisition; nested acquisitions release one level. */
export async function releaseInstanceClaim(
  handle: InstanceClaim | null,
  options: { releaseTimeoutMs?: number; log?: LogSink } = {},
): Promise<{ released: boolean; nested?: boolean; graceful?: boolean }> {
  if (!handle) return { released: false };
  const key = claimKey(handle.directory, handle.instanceId);
  const nested = heldByThisProcess.get(key);
  if (nested && nested.claim === handle) {
    nested.count -= 1;
    if (nested.count > 0) return { released: false, nested: true };
    heldByThisProcess.delete(key);
  }
  return handle.backend === "win32-mutex"
    ? await releaseWindowsClaim(handle, options)
    : releaseLeaseClaim(handle, options);
}

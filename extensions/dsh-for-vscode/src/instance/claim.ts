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
import { createHash, randomBytes } from "node:crypto";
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
  /**
   * Deterministic lease-interleaving hooks. Production never supplies them; the
   * lease race tests use them to pause exactly between the read, quarantine and
   * commit steps instead of relying on timing.
   */
  leaseHooks?: LeaseTestHooks;
  /**
   * Extra protection for the non-Windows lease backend: a lease whose recorded
   * holder process is still alive (PID liveness, plus the process start token when
   * available) is never taken over merely because its expiry passed. The launch
   * guard and per-window lifecycle lock enable this so a live but stalled Extension
   * Host cannot have its launch/spawn coordination stolen by another process. The
   * ordinary per-instance claim keeps the historical expiry-recovery behaviour.
   */
  protectLiveHolder?: boolean;
}

export interface LeaseTestHooks {
  beforeTakeoverQuarantine?: (context: {
    instanceId: string;
    canonical: string;
    observedClaimId: string | null;
  }) => void | Promise<void>;
  afterTakeoverQuarantine?: (context: {
    instanceId: string;
    canonical: string;
    quarantine: string;
  }) => void | Promise<void>;
  beforeTakeoverCommit?: (context: {
    instanceId: string;
    canonical: string;
    newClaimId: string;
  }) => void | Promise<void>;
  beforeRenewWrite?: (context: {
    instanceId: string;
    canonical: string;
    claimId: string;
  }) => void | Promise<void>;
  afterRenewWrite?: (context: {
    instanceId: string;
    canonical: string;
    claimId: string;
  }) => void | Promise<void>;
  beforeReleaseQuarantine?: (context: {
    instanceId: string;
    canonical: string;
    claimId: string;
  }) => void | Promise<void>;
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
  /** Hard-linked owner file whose inode the canonical lease name also links. */
  ownerFile?: string;
  leaseHooks?: LeaseTestHooks;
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

/**
 * Lease protocol (non-Windows only)
 *
 * The canonical `<instance>.claim` is a hard link to a per-acquisition owner
 * file. Ownership is changed only with atomic filesystem primitives:
 *
 *  - acquire: `link(ownerFile, canonical)` fails with EEXIST if anyone owns it;
 *  - renew: the owner rewrites its own inode in place (canonical sees the update)
 *    and then verifies it is still the canonical target;
 *  - takeover: `rename(canonical, quarantine)` atomically removes whichever
 *    entry is there. The contender inspects the quarantined entry (and the old
 *    owner file, which may have been renewed after the rename) and either
 *    restores the still-valid owner with `link(...)` or installs its own owner
 *    with a fresh `link(...)`. It never removes a name it did not first move;
 *  - release: the same quarantine-and-inspect step is used, so a stale handle
 *    cannot unlink a newer owner's lease.
 *
 * This closes the old `read -> check -> rename-over-file` and
 * `read -> check -> unlink -> create` windows: renewal updates the inode without
 * replacing the canonical name, and takeover never unlinks the canonical name
 * blindly. An unreadable/unparseable lease is treated as busy (never expired),
 * so corruption cannot authorise stealing.
 */

function leaseFileName(instanceId: string): string {
  return `${instanceId}.claim`;
}

function readLeaseClaim(
  directory: string,
  instanceId: string,
): { claimId: string; leaseUntil: number } | null {
  return readLeaseFile(path.join(directory, leaseFileName(instanceId)));
}

interface LeaseDocument {
  claimId: string;
  leaseUntil: number;
  pid?: number;
  pidStart?: string | null;
}

function readLeaseFile(file: string): LeaseDocument | null {
  try {
    const parsed = JSON.parse(fs.readFileSync(file, "utf8")) as {
      claimId?: unknown;
      leaseUntil?: unknown;
      pid?: unknown;
      pidStart?: unknown;
    };
    if (!parsed || typeof parsed.claimId !== "string") return null;
    const leaseUntil = Number(parsed.leaseUntil);
    if (!Number.isFinite(leaseUntil)) return null;
    return {
      claimId: parsed.claimId,
      leaseUntil,
      ...(typeof parsed.pid === "number" && Number.isInteger(parsed.pid) && parsed.pid > 0
        ? { pid: parsed.pid }
        : {}),
      ...(typeof parsed.pidStart === "string" && parsed.pidStart !== ""
        ? { pidStart: parsed.pidStart }
        : {}),
    };
  } catch {
    return null;
  }
}

/**
 * A stable per-process start token used to distinguish a live holder from a
 * recycled PID. Only the non-Windows lease backend uses this; on Linux it is the
 * `/proc/<pid>/stat` start time. A missing token falls back to plain liveness.
 */
function processStartToken(pid: number): string | null {
  try {
    const text = fs.readFileSync(`/proc/${pid}/stat`, "utf8");
    const closing = text.lastIndexOf(")");
    if (closing < 0) return null;
    // Field 3 (state) follows the comm; starttime is field 22.
    const rest = text
      .slice(closing + 2)
      .trim()
      .split(/\s+/u);
    const starttime = rest[19];
    return typeof starttime === "string" && starttime !== "" ? starttime : null;
  } catch {
    return null;
  }
}

/** Three-state process liveness (true alive, false definitely absent, null unknown). */
function processAlive(pid: number): boolean | null {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    const code = (error as { code?: unknown } | null)?.code;
    if (code === "ESRCH") return false;
    if (code === "EPERM") return true;
    return null;
  }
}

/**
 * Whether an expired lease still names a demonstrably live holder process.
 *
 * A start token that does not match the live process means the PID was recycled,
 * so the old holder is gone and normal expiry recovery may proceed. Without a
 * token, a live PID is treated as a live holder (the conservative choice). When
 * the token cannot be read, takeover is refused rather than guessing.
 */
function liveHolderBlocksTakeover(document: LeaseDocument): boolean {
  if (typeof document.pid !== "number" || document.pid <= 0) return false;
  const alive = processAlive(document.pid);
  if (alive !== true) return false;
  if (!document.pidStart) return true;
  const currentStart = processStartToken(document.pid);
  if (currentStart === null) return true;
  return currentStart === document.pidStart;
}

const LEASE_TEXT_BYTES = 4096;

function paddedLeaseJson(value: unknown): string {
  const json = JSON.stringify(value);
  if (Buffer.byteLength(json, "utf8") > LEASE_TEXT_BYTES) {
    throw new Error("the lease document exceeds the fixed in-place update size");
  }
  return `${json}${" ".repeat(LEASE_TEXT_BYTES - Buffer.byteLength(json, "utf8"))}`;
}

function ownerFileFor(canonical: string, claimId: string): string {
  const digest = createHash("sha256").update(claimId).digest("hex").slice(0, 24);
  return `${canonical}.owner-${digest}`;
}

function removeFileQuietly(file: string | null | undefined): void {
  if (!file) return;
  try {
    fs.rmSync(file, { force: true });
  } catch {
    // best effort cleanup
  }
}

function leaseContent(input: {
  instanceId: string;
  kind: ClaimKind;
  claimId: string;
  leaseUntil: number;
  createdAt: string;
}): Record<string, unknown> {
  const at = new Date().toISOString();
  return {
    instanceId: input.instanceId,
    kind: input.kind,
    claimId: input.claimId,
    pid: process.pid,
    pidStart: processStartToken(process.pid),
    leaseUntil: input.leaseUntil,
    createdAt: input.createdAt,
    renewedAt: at,
  };
}

async function hook<T>(
  fn: ((context: T) => void | Promise<void>) | undefined,
  context: T,
): Promise<void> {
  if (typeof fn === "function") await fn(context);
}

/**
 * Try to take over an expired lease. Returns true only after the new owner file
 * became the canonical lease name. A renewed/valid lease that the contender
 * happened to quarantine is restored with an atomic link.
 */
async function tryTakeoverLease(input: {
  instanceId: string;
  canonical: string;
  newOwnerFile: string;
  newClaimId: string;
  hooks?: LeaseTestHooks;
  log?: LogSink;
  protectLiveHolder?: boolean;
}): Promise<boolean> {
  const { canonical, instanceId, newOwnerFile, newClaimId } = input;
  const log = input.log ?? (() => {});
  const quarantine = `${canonical}.takeover-${process.pid}-${randomBytes(5).toString("hex")}`;
  const before = readLeaseFile(canonical);
  await hook(input.hooks?.beforeTakeoverQuarantine, {
    instanceId,
    canonical,
    observedClaimId: before?.claimId ?? null,
  });
  try {
    fs.renameSync(canonical, quarantine);
  } catch (error) {
    if ((error as { code?: unknown }).code !== "ENOENT") {
      log("instance.claim.lease-takeover-error", { instanceId, error: String(error) });
    }
    return false;
  }
  await hook(input.hooks?.afterTakeoverQuarantine, {
    instanceId,
    canonical,
    quarantine,
  });
  const moved = readLeaseFile(quarantine);
  const movedOwnerFile = moved ? ownerFileFor(canonical, moved.claimId) : null;
  const latestOwner = movedOwnerFile ? readLeaseFile(movedOwnerFile) : null;
  const ownerLatest =
    moved && latestOwner && latestOwner.claimId === moved.claimId ? latestOwner : null;
  const effective = ownerLatest ?? moved;
  const now = Date.now();

  if (!moved) {
    // An unreadable lease is never evidence of expiry. Put it back if the name
    // is still free; otherwise leave the current canonical owner untouched.
    try {
      fs.linkSync(quarantine, canonical);
    } catch {
      // canonical was restored/claimed by someone else
    }
    removeFileQuietly(quarantine);
    return false;
  }
  if (effective && now < effective.leaseUntil) {
    // The old owner renewed (or another contender just won) between the read and
    // the quarantine. Restore the newest valid hard link; never delete it.
    const source =
      ownerLatest && now < ownerLatest.leaseUntil && movedOwnerFile ? movedOwnerFile : quarantine;
    try {
      fs.linkSync(source, canonical);
    } catch {
      // canonical is already the restored/new owner; nothing to overwrite
    }
    removeFileQuietly(quarantine);
    log("instance.claim.lease-takeover-aborted", {
      instanceId,
      previousClaim: moved.claimId,
      remainingMs: effective.leaseUntil - now,
    });
    return false;
  }
  if (input.protectLiveHolder && effective && liveHolderBlocksTakeover(effective)) {
    // The lease is expired but its holder process is still alive. For the launch
    // guard and per-window lifecycle lock this is an explicit extra barrier: a live
    // (possibly stalled) coordinator is never displaced merely by elapsed time.
    // Restore the still-current lease and make the contender wait; only a provably
    // gone or recycled holder permits the historical expired-lease takeover.
    const source = ownerLatest && movedOwnerFile ? movedOwnerFile : quarantine;
    try {
      fs.linkSync(source, canonical);
    } catch {
      // canonical is already restored/claimed by someone else
    }
    removeFileQuietly(quarantine);
    log("instance.claim.lease-takeover-live-holder", {
      instanceId,
      previousClaim: effective.claimId,
      holderPid: effective.pid ?? null,
    });
    return false;
  }
  await hook(input.hooks?.beforeTakeoverCommit, {
    instanceId,
    canonical,
    newClaimId,
  });
  try {
    fs.linkSync(newOwnerFile, canonical);
  } catch (error) {
    removeFileQuietly(quarantine);
    if ((error as { code?: unknown }).code === "EEXIST") {
      // Another contender installed a lease first; the next loop iteration
      // re-reads it instead of overwriting it.
      return false;
    }
    log("instance.claim.lease-takeover-error", { instanceId, error: String(error) });
    return false;
  }
  // The expired owner's private hard link is no longer authoritative. Removing
  // it fences its in-place renewal off; the canonical link belongs to us.
  removeFileQuietly(quarantine);
  if (movedOwnerFile && movedOwnerFile !== newOwnerFile) removeFileQuietly(movedOwnerFile);
  log("instance.claim.lease-stale-recovered", {
    instanceId,
    previousClaim: moved.claimId,
    newClaim: newClaimId,
  });
  return true;
}

/**
 * Refresh a non-Windows lease without replacing the canonical name. The owner
 * file is rewritten in place (fixed-size JSON so readers observe either the old
 * or the new complete document), then the canonical name is re-read to prove
 * this handle still owns it. If the canonical name was transiently quarantined
 * by a contender the owner re-links itself; if another owner won, the handle is
 * fenced off.
 */
async function renewLeaseClaim(
  claim: InstanceClaim,
  options: { log?: LogSink; hooks?: LeaseTestHooks } = {},
): Promise<boolean> {
  const log = typeof options.log === "function" ? options.log : () => {};
  if (claim?.backend !== "lease" || claim?.held !== true) return false;
  const canonical = claim.file;
  if (!canonical) return false;
  const leaseMs = Number.isFinite(claim.leaseMs) ? (claim.leaseMs as number) : DEFAULT_LEASE_MS;
  const hooks = options.hooks ?? claim.leaseHooks;
  const ownerFile = claim.ownerFile;
  const current = readLeaseFile(canonical);
  if (!current) {
    // The canonical name can be missing while a contender inspects it in its
    // quarantine. Re-link our own still-existing owner file before declaring a
    // loss; if someone else already claimed the name, the next read fences us.
    if (ownerFile && fs.existsSync(ownerFile)) {
      try {
        fs.linkSync(ownerFile, canonical);
      } catch {
        // EEXIST: inspect the current canonical owner below
      }
    }
  }
  const owned = readLeaseFile(canonical);
  if (!owned || owned.claimId !== claim.claimId) {
    claim.held = false;
    log("instance.claim.lease-lost", { instanceId: claim.instanceId, claimId: claim.claimId });
    return false;
  }
  if (!ownerFile) {
    claim.held = false;
    log("instance.claim.lease-renew-failed", {
      instanceId: claim.instanceId,
      reason: "owner-file-missing",
    });
    return false;
  }
  await hook(hooks?.beforeRenewWrite, {
    instanceId: claim.instanceId,
    canonical,
    claimId: claim.claimId,
  });
  const leaseUntil = Date.now() + leaseMs;
  try {
    const document = paddedLeaseJson(
      leaseContent({
        instanceId: claim.instanceId,
        kind: claim.kind,
        claimId: claim.claimId,
        leaseUntil,
        createdAt: new Date().toISOString(),
      }),
    );
    const fd = fs.openSync(ownerFile, "r+");
    try {
      fs.writeSync(fd, Buffer.from(document, "utf8"), 0, LEASE_TEXT_BYTES, 0);
    } finally {
      fs.closeSync(fd);
    }
  } catch (error) {
    log("instance.claim.lease-renew-failed", {
      instanceId: claim.instanceId,
      error: String(error),
    });
    return false;
  }
  await hook(hooks?.afterRenewWrite, {
    instanceId: claim.instanceId,
    canonical,
    claimId: claim.claimId,
  });
  let verified = readLeaseFile(canonical);
  if (!verified) {
    try {
      fs.linkSync(ownerFile, canonical);
    } catch {
      // another contender restored/claimed the name
    }
    verified = readLeaseFile(canonical);
  }
  if (!verified || verified.claimId !== claim.claimId || Date.now() >= verified.leaseUntil) {
    claim.held = false;
    log("instance.claim.lease-lost", {
      instanceId: claim.instanceId,
      claimId: claim.claimId,
      reason: "renewal-not-visible",
    });
    return false;
  }
  claim.leaseUntil = verified.leaseUntil;
  return true;
}

export async function renewInstanceClaim(
  handle: InstanceClaim | null | undefined,
  options: { log?: LogSink; leaseHooks?: LeaseTestHooks } = {},
): Promise<boolean> {
  if (!handle) return false;
  return await renewLeaseClaim(handle, {
    log: typeof options.log === "function" ? options.log : () => {},
    hooks: options.leaseHooks,
  });
}

async function acquireLeaseClaim(options: ClaimOptions): Promise<AcquireClaimResult> {
  const instanceId = options.instanceId;
  const waitMs = Number.isFinite(options.waitMs)
    ? Math.max(0, options.waitMs ?? 0)
    : DEFAULT_WAIT_MS;
  const leaseMs = Number.isFinite(options.leaseMs) ? (options.leaseMs as number) : DEFAULT_LEASE_MS;
  const pollMs = Math.max(10, Number.isFinite(options.pollMs) ? (options.pollMs as number) : 100);
  const log = typeof options.log === "function" ? options.log : () => {};
  const hooks = options.leaseHooks;
  try {
    fs.mkdirSync(options.directory, { recursive: true });
  } catch {
    return { ok: false, reason: "claim-io-error" };
  }
  const claimFile = path.join(options.directory, leaseFileName(instanceId));
  const deadline = Date.now() + waitMs;
  for (;;) {
    const claimId = `${instanceId}:${process.pid}:${randomBytes(4).toString("hex")}`;
    const leaseUntil = Date.now() + leaseMs;
    const claim = {
      instanceId,
      kind: options.kind === CLAIM_KINDS.REAPER ? CLAIM_KINDS.REAPER : CLAIM_KINDS.EXTENSION_HOST,
      claimId,
      pid: process.pid,
      leaseUntil,
      createdAt: new Date().toISOString(),
    };
    const ownerFile = ownerFileFor(claimFile, claimId);
    try {
      fs.writeFileSync(ownerFile, paddedLeaseJson(claim), { encoding: "utf8", flag: "wx" });
    } catch (error) {
      if ((error as { code?: unknown }).code !== "EEXIST") {
        return { ok: false, reason: "claim-io-error" };
      }
      // A collision is practically impossible (the claim id embeds random
      // bytes), but never share an owner file if it happens.
      continue;
    }
    let acquired = false;
    try {
      fs.linkSync(ownerFile, claimFile);
      acquired = true;
    } catch (error) {
      if ((error as { code?: unknown }).code !== "EEXIST") {
        removeFileQuietly(ownerFile);
        return { ok: false, reason: "claim-io-error" };
      }
    }
    if (!acquired) {
      const current = readLeaseFile(claimFile);
      const now = Date.now();
      if (current && now < current.leaseUntil) {
        removeFileQuietly(ownerFile);
        if (now >= deadline) return { ok: false, reason: "claim-busy" };
        await sleep(pollMs);
        continue;
      }
      if (current) {
        const taken = await tryTakeoverLease({
          instanceId,
          canonical: claimFile,
          newOwnerFile: ownerFile,
          newClaimId: claimId,
          hooks,
          log,
          protectLiveHolder: options.protectLiveHolder === true,
        });
        if (!taken) {
          removeFileQuietly(ownerFile);
          if (Date.now() >= deadline) return { ok: false, reason: "claim-busy" };
          await sleep(pollMs);
          continue;
        }
        acquired = true;
      } else {
        // Canonical name vanished between link and read (a concurrent release or
        // takeover is in progress). Retry the atomic link; never assume absence
        // means the previous lease was abandoned.
        removeFileQuietly(ownerFile);
        if (Date.now() >= deadline) return { ok: false, reason: "claim-busy" };
        await sleep(pollMs);
        continue;
      }
    }
    if (acquired) {
      const leaseClaim: InstanceClaim = {
        backend: "lease",
        ...claim,
        pid: undefined,
        directory: options.directory,
        file: claimFile,
        ownerFile,
        name: claimFile,
        held: true,
        leaseMs,
        leaseUntil: Number(claim.leaseUntil),
        leaseHooks: hooks,
      } as unknown as InstanceClaim;
      const renewEveryMs = Math.max(10, Math.min(30_000, Math.floor(leaseMs / 3)));
      let renewInFlight = false;
      leaseClaim.renewTimer = setInterval(() => {
        if (leaseClaim.held !== true || renewInFlight) return;
        renewInFlight = true;
        void renewLeaseClaim(leaseClaim, { log })
          .then((renewed) => {
            if (!renewed) {
              if (leaseClaim.renewTimer) clearInterval(leaseClaim.renewTimer);
              leaseClaim.renewTimer = undefined;
            }
          })
          .catch(() => {
            leaseClaim.held = false;
            if (leaseClaim.renewTimer) clearInterval(leaseClaim.renewTimer);
            leaseClaim.renewTimer = undefined;
          })
          .finally(() => {
            renewInFlight = false;
          });
      }, renewEveryMs);
      leaseClaim.renewTimer.unref?.();
      return {
        ok: true,
        claim: leaseClaim,
        reentrant: false,
      };
    }
  }
}

async function releaseLeaseClaim(
  claim: InstanceClaim,
  options: { log?: LogSink; leaseHooks?: LeaseTestHooks } = {},
): Promise<{ released: boolean }> {
  const log = typeof options.log === "function" ? options.log : () => {};
  if (claim?.held !== true) return { released: false };
  claim.held = false;
  if (claim.renewTimer) {
    clearInterval(claim.renewTimer);
    claim.renewTimer = undefined;
  }
  const canonical = claim.file;
  if (!canonical) {
    log("instance.claim.released", { instanceId: claim.instanceId });
    return { released: true };
  }
  const hooks = options.leaseHooks ?? claim.leaseHooks;
  const current = readLeaseFile(canonical);
  try {
    if (!current) {
      // This handle no longer owns the canonical name. Never remove an owner file
      // that a contender may still restore from.
      log("instance.claim.released", { instanceId: claim.instanceId, reason: "not-canonical" });
      return { released: true };
    }
    if (current.claimId !== claim.claimId) {
      // A newer owner already replaced us; an old handle must not touch its lease.
      log("instance.claim.release-skipped", {
        instanceId: claim.instanceId,
        currentClaim: current.claimId,
      });
      return { released: true };
    }
    await hook(hooks?.beforeReleaseQuarantine, {
      instanceId: claim.instanceId,
      canonical,
      claimId: claim.claimId,
    });
    const quarantine = `${canonical}.release-${process.pid}-${randomBytes(5).toString("hex")}`;
    fs.renameSync(canonical, quarantine);
    const moved = readLeaseFile(quarantine);
    if (moved && moved.claimId === claim.claimId) {
      removeFileQuietly(quarantine);
      removeFileQuietly(claim.ownerFile);
    } else {
      // A newer owner replaced the name between our check and rename. Restore it
      // (or leave the current canonical owner if another contender already did).
      try {
        fs.linkSync(quarantine, canonical);
      } catch {
        // canonical already exists; do not overwrite it
      }
      removeFileQuietly(quarantine);
      log("instance.claim.release-restored-newer-owner", {
        instanceId: claim.instanceId,
        currentClaim: moved?.claimId ?? null,
      });
    }
  } catch {
    // The canonical name disappeared during a concurrent transfer. It is not
    // ours to delete; the other coordinator owns the outcome.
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
    elapsedMs: result.claim.acquiredAfterMs ?? 0,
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
  options: {
    releaseTimeoutMs?: number;
    log?: LogSink;
    leaseHooks?: LeaseTestHooks;
  } = {},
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

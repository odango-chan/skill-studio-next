/**
 * Shared contract types and constants for the managed DSH instance subsystem.
 *
 * The product rule this subsystem enforces: **this extension only ever reuses,
 * themes or stops a DSH process it started for this VS Code window.** Everything
 * here exists so that rule can be proved with independent process facts instead
 * of a PID or a port, both of which the OS reuses.
 */

/** Error code for "an instance exists but could not be verified" (never a duplicate start). */
export const INSTANCE_UNVERIFIED = "INSTANCE_UNVERIFIED";

/** Raised when a live instance exists but its ownership cannot be proven. */
export class InstanceUnverifiedError extends Error {
  readonly code = INSTANCE_UNVERIFIED;
  constructor(message: string) {
    super(message);
    this.name = "InstanceUnverifiedError";
  }
}

export type Platform = NodeJS.Platform;

/** Structured log sink; consumed by the extension's output channel. */
export type LogSink = (event: string, data?: Record<string, unknown>) => void;

/** Marker env var that identifies a DSH host this extension started. */
export const OWNER_ENV = "DSH_SKILL_STUDIO_OWNER";
/** Version of the owner marker value, so a stale marker is not trusted. */
export const OWNER_VALUE = "skill-studio-vscode";
/** Env var that binds a child to the exact managed instance that started it. */
export const INSTANCE_ENV = "DSH_SKILL_STUDIO_INSTANCE";
/** This extension's id, recorded as the instance owner. */
export const OWNER_ID = "odango-chan.skill-studio-dsh";
/**
 * A DSH Session id as observed through the validated workspace bridge. Session
 * ids are used to address DSH's own persisted selection, so an id is accepted
 * only as a bounded, path-safe segment. This is not an instance-identity field.
 */
export const SESSION_ID_PATTERN = /^[A-Za-z0-9._:-]{1,128}$/u;

/** Whether a value is safe to carry as a DSH Session id. */
export function isSafeSessionId(value: unknown): value is string {
  return (
    typeof value === "string" && value !== "." && value !== ".." && SESSION_ID_PATTERN.test(value)
  );
}
/** Current persisted instance-record schema. Legacy records are not migrated. */
export const RECORD_SCHEMA = 2;
/** Name of the DSH profile created inside every managed instance home. */
export const MANAGED_PROFILE = "skillstudio";
/** Profile used as the template when a managed home has no profile yet. */
export const MANAGED_PROFILE_TEMPLATE = "web";
/** Minimum supported CLI. Both real-host CI jobs install this exact version. */
export const MINIMUM_DSH_VERSION = "0.4.0-rc.1";
export const SUPPORTED_DSH_SERIES = `>=${MINIMUM_DSH_VERSION}`;
/** A heartbeat older than this means the owning window is gone (default 90 s). */
export const STALE_HEARTBEAT_MS = 90_000;
/** How often a live owner refreshes its heartbeat. */
export const HEARTBEAT_INTERVAL_MS = 15_000;
/**
 * Grace period (seconds) before the detached reaper may stop a dormant instance.
 *
 * Must be comfortably longer than a real VS Code extension-host reload: the reload
 * has to start the new extension host, restore the Chat view and adopt the record
 * (which rewrites its state and heartbeat and cancels the reaper). 20 s was shorter
 * than a slow reload under load, so the reaper killed the instance before adoption
 * and the DSH session was lost.
 */
export const REAPER_GRACE_SECONDS = 120;
/**
 * How long the detached reaper waits for the Extension Host's per-instance claim
 * before giving up. Adoption is the only long holder; the reaper must not kill
 * while that claim is held, and after the wait it simply exits (a live owner
 * exists).
 */
export const REAPER_CLAIM_WAIT_SECONDS = 30;

/** Persisted lifecycle states of a managed instance record. */
export const INSTANCE_STATE = Object.freeze({
  /**
   * A start was requested and its intent is persisted before the DSH process is
   * spawned. This is explicitly **not** a usable instance: the service identity
   * may still be unknown. A reload that finds it must either prove the service
   * gone and clean up, or retain it and refuse to start a second instance.
   */
  STARTING: "starting",
  RUNNING: "running",
  DORMANT: "dormant",
  /**
   * A Stop/Restart was durably requested for this instance. A concurrent Start
   * must observe this state before spawning (and before committing RUNNING), and
   * must never overwrite it with `running`. The state is recoverable: a later
   * activation retries the identity-verified stop / cleanup like
   * `cleanup-pending`.
   */
  STOPPING: "stopping",
  /**
   * A stop was attempted but the process/identity could not be proven gone. The
   * record, its identity and the launch token are retained so a later verified
   * stop or adoption can still act. This is explicitly **not** `stopped`.
   */
  CLEANUP_PENDING: "cleanup-pending",
  /**
   * The detached reaper proved the service gone. The record is a tombstone so the
   * next activation can delete the record *and* the SecretStorage launch token.
   */
  STOPPED: "stopped",
  /** A recycled PID: the record describes no process that may be acted on. */
  STALE: "stale",
  /**
   * The launcher wrapper was observed to exit. This is not proof that the DSH
   * service exited (the wrapper can die while the service keeps serving), so the
   * full identity is kept for a later identity-verified stop/cleanup.
   */
  EXITED: "exited",
} as const);

export type InstanceState = (typeof INSTANCE_STATE)[keyof typeof INSTANCE_STATE];

/** Identity states a stop/adoption decision is based on. */
export const PROCESS_IDENTITY = Object.freeze({
  VERIFIED: "verified",
  GONE: "gone",
  MISMATCH: "mismatch",
  UNKNOWN: "unknown",
} as const);

export type ProcessIdentityStatus = (typeof PROCESS_IDENTITY)[keyof typeof PROCESS_IDENTITY];

/** Actions a verified-stop decision may take. `kill` is only ever returned for VERIFIED. */
export const STOP_ACTION = Object.freeze({
  KILL: "kill",
  CLEANUP: "cleanup",
  LEAVE: "leave",
} as const);

export type StopAction = (typeof STOP_ACTION)[keyof typeof STOP_ACTION];

/** Result of one managed-instance stop decision. */
export interface StopResult {
  instanceId: string | null;
  pid: number | null;
  action: StopAction;
  status: ProcessIdentityStatus;
  reason: string;
  /**
   * A termination request was issued and the OS accepted it. This says nothing
   * about whether the DSH service actually exited.
   */
  killed: boolean;
  /**
   * The managed record and its launch token were cleaned up. This is metadata
   * cleanup completion, **not** proof that the target service exited: a process
   * can be proven gone (`exitConfirmed`) while a Registry or SecretStorage
   * cleanup failed (`cleaned: false`).
   */
  cleaned: boolean;
  /**
   * The **only** field that authorises "DSH stopped" / idle decisions. A
   * confirmed kill request, a `cleaned: true` record or a finished Registry
   * cleanup never substitutes for it.
   *
   * True when the service is proven not to be running:
   *  - a recorded instance was proven gone/cleaned (`cleaned: true`), or
   *  - a startup-failure cleanup with no record proved the launcher wrapper
   *    exited **and** the launch authority has no listener.
   *
   * `killed: true, cleaned: false, exitConfirmed: false` is an UNCONFIRMED stop:
   * the record, launch token, host info and Chat connection must be retained so
   * the stop can be retried, and the user must not be told the instance stopped.
   */
  exitConfirmed: boolean;
  killExitCode: number | null;
}

/**
 * Sentinel returned by process probes when the probe itself failed.
 *
 * Deliberately not `null`: `null` means "the process does not exist", which
 * legitimately decides cleanup/stop, while a failed probe must be UNKNOWN so a
 * transient PowerShell error can never delete a live record or authorise a kill.
 */
export interface ProbeFailed {
  readonly probeFailed: true;
}

export const PROBE_FAILED: ProbeFailed = Object.freeze({ probeFailed: true });

/** Minimal process identity facts read from the OS. */
export interface ProcessFacts {
  pid: number;
  creationTime: string;
  executablePath: string;
  commandLine?: string;
}

/** Facts about the process that owns a loopback listening port. */
export interface ListenerFacts {
  pid: number;
  creationTime: string;
  executablePath: string;
  commandLine: string;
}

export type ProcessProbeAnswer = ProcessFacts | null | ProbeFailed;
export type ListenerProbeAnswer = ListenerFacts | null | ProbeFailed;

/** The recorded service (listening socket owner) identity. */
export interface InstanceService {
  pid: number;
  creationTime: string | null;
  executablePath: string | null;
  commandLine: string | null;
  port: number;
  authority: string;
}

/** The host information an adopted/started instance authenticates with. */
export interface RedeemedHost {
  port: number;
  authority: string;
  cookie: string;
  source?: string;
}

/**
 * Redeem a launch URL for the browser-session cookie it mints.
 *
 * C1 defines the contract and test doubles; the real DSH launch-token handshake
 * lands in the C2 transport module (`dsh-auth.ts`) so the instance subsystem stays
 * free of transport policy. The manager passes the SecretStorage launch URL (the
 * credential) and the recorded authority, and validates that the redeemed
 * authority is exactly the launch URL's authority.
 */
export type RedeemLaunchToken = (
  launchUrl: string,
  authority: string,
) => Promise<RedeemedHost | null>;

/** Minimal SecretStorage surface used for launch tokens; never written to disk. */
export interface SecretStore {
  get(key: string): Promise<string | undefined>;
  store(key: string, value: string): Promise<void>;
  delete(key: string): Promise<void>;
}

/** One persisted record of a DSH instance this extension started. */
export interface InstanceRecord {
  schema: number;
  instanceId: string;
  owner: string;
  ownerMarker: string;
  /**
   * Stable logical VS Code window identity. It is derived from the window's
   * VS Code log directory and survives a window reload / workspace-folder switch.
   * Older records stored `vscode.env.sessionId` here; the manager migrates those
   * only while the current renderer session still proves that value.
   */
  windowId: string;
  /** The current VS Code renderer session id (diagnostic; changes on reload). */
  windowSessionId?: string | null;
  /**
   * How `windowId` was derived (`vscode-log-uri` only with a reliable
   * main-process run marker, otherwise the non-reload-stable fallback
   * `vscode-session-id`).
   */
  windowIdentitySource?: string | null;
  windowProcessId: number;
  workspaceKey: string;
  workspaceFolders: string[];
  /** Actual working directory of the managed DSH process. */
  workspaceCwd?: string | null;
  /** Whether that cwd follows the bound active root or the managed neutral dir. */
  workspaceCwdSource?: "active-root" | "managed-neutral" | null;
  pid: number;
  processCreationTime: string | null;
  executablePath: string | null;
  serviceCommandLine?: string | null;
  instanceDirectory?: string | null;
  service?: InstanceService | null;
  authority: string | null;
  port: number;
  launcherPid?: number | null;
  launcherCreationTime?: string | null;
  launcherExecutablePath?: string | null;
  launcherCommandLine?: string | null;
  launcher?: string;
  commandFingerprint?: string;
  args?: string[];
  dshHome: string;
  profile: string;
  fromDefaultProfile?: string | null;
  patchPaths?: string[];
  adapterPort?: number;
  /**
   * The last DSH main-view Session id reported by the validated B workspace
   * bridge. DSH's own UI selection is persisted in the webview origin's
   * localStorage; this record is the authoritative, reload-safe source used to
   * restore that selection after the webview is rebuilt.
   */
  activeSessionId?: string | null;
  startedAt: string;
  heartbeatAt: string;
  state: string;
  extensionVersion: string;
  dshVersion: string | null;
  cleanupReason?: string | null;
  cleanupAt?: string | null;
  stopRequestedAt?: string | null;
  stopRequestedReason?: string | null;
  /**
   * Set, under the per-instance claim, immediately before the launch guard
   * decision that may create the OS child. A STARTING record without this field
   * has never been authorised to spawn; a record with it needs full identity
   * recovery (or a verified no-child proof) after a reload.
   */
  launchRequestedAt?: string | null;
  /**
   * Unique identifier of one Start attempt. It is created with the STARTING
   * intent, copied into the durable launch-decision and cancel markers, and never
   * reused. A late identity handoff is only allowed while the record still names
   * this exact attempt (and the same lifecycle epoch); a newer coordinator's
   * attempt can therefore never be overwritten with the old attempt's facts.
   */
  launchAttemptId?: string | null;
  /**
   * Monotonic per-window lifecycle fencing token. Every lifecycle operation
   * stamps the marker it acquired; a write carrying a token older than the
   * record's token is stale and must not overwrite a newer coordinator.
   */
  lifecycleEpoch?: number;
  staleReason?: string | null;
  staleAt?: string | null;
  stoppedAt?: string | null;
  stopVerifiedAt?: string | null;
  stopProof?: Record<string, unknown> | null;
  lastStopAttempt?: Record<string, unknown> | null;
  exitCode?: number | null;
  exitSignal?: string | null;
  [extra: string]: unknown;
}

/** Mutable patch union accepted by the registry when refreshing a record. */
export type InstanceRecordPatch = Partial<InstanceRecord> & Record<string, unknown>;

/** Result of verifying whether a persisted record still describes a live instance. */
export interface VerifyInstanceResult {
  ok: boolean;
  state: "alive" | "gone" | "unverified";
  reason: string;
  host?: RedeemedHost;
  process?: ProcessFacts;
  recordPatch?: Partial<InstanceRecord>;
}

/** Classification of a DSH version against the minimum supported version. */
export interface DshCompatibility {
  ok: boolean;
  reason: string;
  dshVersion: string | null;
  supportedSeries: string;
  source: string;
}

/** How that classification is applied in the Chat/theme path (C2/C4 consume it). */
export interface DshVersionProbeResult {
  version: string | null;
  compatibility: DshCompatibility;
}

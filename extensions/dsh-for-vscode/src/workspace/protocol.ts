/**
 * Workspace binding bridge contract (C side, `vscode`-free).
 *
 * C owns the VS Code workspace facts and serves them over the existing loopback
 * adapter. The B `ca-mode` client fetches one revision, asks its Host half to
 * move the current DSH Session with the native `ctx.workingDirectory.set(...)`
 * API, and posts the observed DSH state back as an acknowledgement.
 *
 * The ack is deliberately not "the request was sent". C accepts `SYNCED` only
 * for an ack for the exact instance/revision/ackToken that carries the DSH
 * side's observed working directory and Session id.
 */

/** Version of the C↔B workspace wire contract. */
export const WORKSPACE_BRIDGE_PROTOCOL_VERSION = "1.0";
/** Source marker carried by C's state. */
export const WORKSPACE_BRIDGE_SOURCE = "skill-studio-vscode";
/** Source marker B echoes in an acknowledgement. */
export const WORKSPACE_ACK_SOURCE = "ca-mode";
/** Path (relative to the adapter prefix) serving the current state. */
export const WORKSPACE_STATE_PATH = "__skill-studio/workspace-state";
/** Path (relative to the adapter prefix) receiving the acknowledgement. */
export const WORKSPACE_ACK_PATH = "__skill-studio/workspace-state/ack";
/** Path receiving an early DSH main-view Session observation, independent of Workspace ACK. */
export const WORKSPACE_SESSION_OBSERVED_PATH = "__skill-studio/workspace-session-observed";

/** Stable C-facing states; a mode and a sync result are both represented. */
export const WORKSPACE_SYNC_STATE = Object.freeze({
  UNBOUND: "UNBOUND",
  UNBOUND_MULTI_ROOT: "UNBOUND_MULTI_ROOT",
  FOLLOW: "FOLLOW",
  MANUAL: "MANUAL",
  SYNCING: "SYNCING",
  SYNCED: "SYNCED",
  SYNC_FAILED: "SYNC_FAILED",
  UNSUPPORTED_WORKSPACE: "UNSUPPORTED_WORKSPACE",
} as const);

export type WorkspaceSyncState = (typeof WORKSPACE_SYNC_STATE)[keyof typeof WORKSPACE_SYNC_STATE];

/** One complete revision C serves to the B client. */
export interface WorkspaceBridgeState {
  readonly protocolVersion: typeof WORKSPACE_BRIDGE_PROTOCOL_VERSION;
  readonly source: typeof WORKSPACE_BRIDGE_SOURCE;
  readonly instanceId: string;
  /** Identity of one C WorkspaceSync lifetime; an Extension Host reload gets a new value. */
  readonly bridgeGeneration: string;
  readonly revision: number;
  /** C-issued ordering ticket for this revision (milliseconds, monotonic per generation). */
  readonly revisionIssuedAt: number;
  /** Per-revision capability B must echo in its acknowledgement. */
  readonly ackToken: string;
  /** Monotonic counter bumped by an explicit user "follow again" action. */
  readonly resumeEpoch: number;
  /** Whether B should move the current Session to {@link targetPath}. */
  readonly apply: boolean;
  readonly targetPath: string | null;
  /** Current WorkspaceBinding mode (FOLLOW / MANUAL / UNBOUND / UNBOUND_MULTI_ROOT). */
  readonly bindingState: string;
  /** Diagnostic state (one of WORKSPACE_SYNC_STATE). */
  readonly state: WorkspaceSyncState;
  /** True while a user DSH-side workspace choice blocks automatic following. */
  readonly manual: boolean;
  readonly reason: string;
}

/** Acknowledgement statuses the B side can report. */
export const WORKSPACE_ACK_STATUS = [
  "applied",
  "already-matched",
  "observed",
  "manual",
  "unsupported",
  "failed",
  "no-session",
] as const;

export type WorkspaceAckStatus = (typeof WORKSPACE_ACK_STATUS)[number];

/** The observed DSH-side change that differs from the last bridge target. */
export interface WorkspaceAckExternal {
  readonly cwd: string;
  readonly at: number;
}

/** One B-side acknowledgement. */
export interface WorkspaceAck {
  readonly protocolVersion: typeof WORKSPACE_BRIDGE_PROTOCOL_VERSION;
  readonly source: typeof WORKSPACE_ACK_SOURCE;
  readonly instanceId: string;
  readonly revision: number;
  readonly ackToken: string;
  readonly status: WorkspaceAckStatus;
  readonly sessionId: string | null;
  readonly cwd: string | null;
  /** The target C served for this revision, echoed for a stale-target check. */
  readonly targetPath: string | null;
  readonly external: WorkspaceAckExternal | null;
  /** True only when the Host read the Session directory back after setting it. */
  readonly verified: boolean;
  /** Stable machine-readable detail (e.g. `external-cwd-change`, `session-switched`). */
  readonly reason: string | null;
  readonly error: string | null;
  readonly pluginVersion: string;
}

export type ParseWorkspaceAckResult =
  | { readonly ok: true; readonly ack: WorkspaceAck }
  | { readonly ok: false; readonly reason: string };

const ACK_KEYS: ReadonlySet<string> = new Set([
  "protocolVersion",
  "source",
  "instanceId",
  "revision",
  "ackToken",
  "status",
  "sessionId",
  "cwd",
  "targetPath",
  "external",
  "verified",
  "reason",
  "error",
  "pluginVersion",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function boundedText(value: unknown, max: number): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= max;
}

function optionalBoundedText(value: unknown, max: number): string | null | undefined {
  if (value === null) return null;
  if (typeof value === "string" && value.length <= max) return value;
  return undefined;
}

/**
 * Validate one acknowledgement against the revision C currently serves.
 *
 * A stale revision, a foreign instance, an unknown status or an unverified
 * `applied` is refused, so C can never display `SYNCED` without the DSH side's
 * read-back.
 */
export function parseWorkspaceAck(
  raw: unknown,
  expected: { instanceId: string; revision: number; ackToken: string },
): ParseWorkspaceAckResult {
  if (!isRecord(raw)) return { ok: false, reason: "not-an-object" };
  for (const key of Object.keys(raw)) {
    if (!ACK_KEYS.has(key)) return { ok: false, reason: "unknown-field" };
  }
  if (raw.protocolVersion !== WORKSPACE_BRIDGE_PROTOCOL_VERSION) {
    return { ok: false, reason: "protocol-version" };
  }
  if (raw.source !== WORKSPACE_ACK_SOURCE) return { ok: false, reason: "source" };
  if (raw.instanceId !== expected.instanceId) return { ok: false, reason: "instance-mismatch" };
  if (raw.revision !== expected.revision) return { ok: false, reason: "stale-revision" };
  if (!boundedText(raw.ackToken, 128) || raw.ackToken !== expected.ackToken) {
    return { ok: false, reason: "ack-token" };
  }
  if (
    typeof raw.status !== "string" ||
    !(WORKSPACE_ACK_STATUS as readonly string[]).includes(raw.status)
  ) {
    return { ok: false, reason: "status" };
  }
  const status = raw.status as WorkspaceAckStatus;
  const sessionId = optionalBoundedText(raw.sessionId, 128);
  const cwd = optionalBoundedText(raw.cwd, 4096);
  const targetPath = optionalBoundedText(raw.targetPath, 4096);
  const reason = optionalBoundedText(raw.reason, 256);
  const error = optionalBoundedText(raw.error, 512);
  if (sessionId === undefined) return { ok: false, reason: "session-id" };
  if (cwd === undefined) return { ok: false, reason: "cwd" };
  if (targetPath === undefined) return { ok: false, reason: "target-path" };
  if (reason === undefined) return { ok: false, reason: "reason" };
  if (error === undefined) return { ok: false, reason: "error" };
  if (typeof raw.verified !== "boolean") return { ok: false, reason: "verified" };
  const external = raw.external;
  let normalizedExternal: WorkspaceAckExternal | null = null;
  if (external !== null) {
    if (
      !isRecord(external) ||
      !boundedText(external.cwd, 4096) ||
      typeof external.at !== "number" ||
      !Number.isFinite(external.at)
    ) {
      return { ok: false, reason: "external" };
    }
    normalizedExternal = { cwd: external.cwd, at: external.at };
  }
  if (!boundedText(raw.pluginVersion, 64)) {
    return { ok: false, reason: "plugin-version" };
  }
  if (status === "applied" || status === "already-matched") {
    // A success ack is only meaningful with the observed DSH Session and cwd.
    if (raw.verified !== true) return { ok: false, reason: "unverified" };
    if (sessionId === null || sessionId === "") return { ok: false, reason: "session-id" };
    if (cwd === null || cwd === "") return { ok: false, reason: "cwd" };
    if (targetPath === null || targetPath === "") return { ok: false, reason: "target-path" };
  }
  return {
    ok: true,
    ack: {
      protocolVersion: WORKSPACE_BRIDGE_PROTOCOL_VERSION,
      source: WORKSPACE_ACK_SOURCE,
      instanceId: raw.instanceId,
      revision: raw.revision,
      ackToken: raw.ackToken,
      status,
      sessionId,
      cwd,
      targetPath,
      external: normalizedExternal,
      verified: raw.verified,
      reason,
      error,
      pluginVersion: raw.pluginVersion,
    },
  };
}

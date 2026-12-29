/**
 * SKILL Studio CA Mode workspace bridge contract (B side, pure).
 *
 * The C-line VS Code extension serves one workspace revision through its
 * existing loopback adapter. This browser-side runtime reads that state, asks
 * the Host half to move the current DSH Session with the native
 * `ctx.workingDirectory.set(agent, path)` API, and acknowledges the observed
 * Session directory back to C.
 *
 * This package deliberately owns only the C3 workspace binding bridge. It does
 * not implement an editor hook, a theme, a Session manager or a second port.
 */

/** Version of the C↔B workspace wire contract. */
export const WORKSPACE_BRIDGE_PROTOCOL_VERSION = "1.0";
/** Source marker carried by C's state. */
export const WORKSPACE_BRIDGE_SOURCE = "skill-studio-vscode";
/** Source marker this plugin echoes in an acknowledgement. */
export const WORKSPACE_ACK_SOURCE = "ca-mode";
/** Client plugin version reported to C. */
export const CLIENT_PLUGIN_VERSION = "0.1.0";

/** Paths relative to the adapter prefix. */
export const WORKSPACE_STATE_PATH = "__skill-studio/workspace-state";
export const WORKSPACE_ACK_PATH = "__skill-studio/workspace-state/ack";
/** Session observation is separate from the Workspace read-back acknowledgement. */
export const WORKSPACE_SESSION_OBSERVED_PATH = "__skill-studio/workspace-session-observed";
/** Host routes; the adapter strips its `/dsh-<token>` prefix before proxying. */
export const WORKSPACE_HOST_SET_PATH = "/__skill-studio/ca/workspace/set";
export const WORKSPACE_HOST_STATUS_PATH = "/__skill-studio/ca/workspace/status";
/**
 * Host route that advances the Session's latest C revision without moving the
 * directory. It is the fence for states that intentionally have no target
 * (`apply=false`, manual, unsupported, no Session) and must invalidate an older
 * in-flight set.
 */
export const WORKSPACE_HOST_FENCE_PATH = "/__skill-studio/ca/workspace/fence";

/**
 * Internal, opt-in graceful-stop route for the Skill Studio shared Host.
 *
 * The route exists only when the shared-host supervisor injects a random token
 * into the Host environment. It is authenticated by both the normal DSH Host
 * session and that process-lifetime token; ordinary per-window DSH Hosts never
 * register it. It calls DSH's official `appExit` service, so the Host disposes its
 * own runtime instead of being force-killed.
 */
export const SHARED_HOST_SHUTDOWN_PATH = "/__skill-studio/shared-host/shutdown/v1";
export const SHARED_HOST_SHUTDOWN_HEADER = "x-skill-studio-shared-shutdown";
export const SHARED_HOST_SHUTDOWN_ENV = "DSH_SKILL_STUDIO_SHARED_SHUTDOWN_TOKEN";

/** One workspace state revision served by C. */
export interface WorkspaceState {
  readonly protocolVersion: typeof WORKSPACE_BRIDGE_PROTOCOL_VERSION;
  readonly source: typeof WORKSPACE_BRIDGE_SOURCE;
  readonly instanceId: string;
  /** Identity of one C WorkspaceSync lifetime; a reload gets a new value. */
  readonly bridgeGeneration: string;
  readonly revision: number;
  /** C-issued ordering ticket for this revision (milliseconds, monotonic per generation). */
  readonly revisionIssuedAt: number;
  readonly ackToken: string;
  readonly resumeEpoch: number;
  readonly apply: boolean;
  readonly targetPath: string | null;
  readonly bindingState: string;
  readonly state: string;
  readonly manual: boolean;
  readonly reason: string;
}

export type ParseWorkspaceStateResult =
  | { readonly ok: true; readonly state: WorkspaceState }
  | { readonly ok: false; readonly reason: string };

export type WorkspaceAckStatus =
  "applied" | "already-matched" | "observed" | "manual" | "unsupported" | "failed" | "no-session";

export interface WorkspaceExternal {
  readonly cwd: string;
  readonly at: number;
}

export interface WorkspaceSetRequest {
  readonly protocolVersion: typeof WORKSPACE_BRIDGE_PROTOCOL_VERSION;
  readonly source: typeof WORKSPACE_ACK_SOURCE;
  readonly instanceId: string;
  readonly bridgeGeneration: string;
  readonly revision: number;
  readonly revisionIssuedAt: number;
  readonly ackToken: string;
  readonly resumeEpoch: number;
  readonly sessionId: string;
  readonly path: string;
}

/** A revision-only request: it fences old work and preserves the current cwd. */
export interface WorkspaceFenceRequest {
  readonly protocolVersion: typeof WORKSPACE_BRIDGE_PROTOCOL_VERSION;
  readonly source: typeof WORKSPACE_ACK_SOURCE;
  readonly instanceId: string;
  readonly bridgeGeneration: string;
  readonly revision: number;
  readonly revisionIssuedAt: number;
  readonly ackToken: string;
  readonly resumeEpoch: number;
  readonly sessionId: string;
  /**
   * `session-switch` marks the fence sent while leaving a Session. At the same
   * C revision the Host lets it cancel that Session's queued/executing set and
   * lets the state use the set route again when the user returns.
   */
  readonly purpose?: WorkspaceFencePurpose;
}

export type WorkspaceFencePurpose = "state" | "session-switch";

/** The Host stamp echoed on a fence conflict so the client can verify it. */
export interface HostFenceStamp {
  readonly instanceId: string;
  readonly bridgeGeneration: string;
  readonly revision: number;
  readonly revisionIssuedAt: number;
  readonly ackToken: string;
  readonly kind: "set" | "fence";
  readonly fenceScope: WorkspaceFencePurpose | null;
}

/** Parsed Host fence response (accepted, conflict, or error). */
export interface HostFenceResponse {
  readonly ok: boolean;
  readonly supported: boolean;
  /**
   * True only when the Host explicitly proved that this fence is safely
   * settled. An unsupported fence (HTTP 501) is accepted only with this flag
   * and a complete matching identity.
   */
  readonly settled: boolean;
  readonly sessionId: string | null;
  readonly cwd: string | null;
  readonly revision: number | null;
  readonly revisionIssuedAt: number | null;
  readonly ackToken: string | null;
  readonly instanceId: string | null;
  readonly bridgeGeneration: string | null;
  readonly error: string | null;
  readonly reason: string | null;
  readonly external: WorkspaceExternal | null;
  readonly latest: HostFenceStamp | null;
}

export interface HostStatus {
  readonly supported: boolean;
  readonly live: boolean;
  readonly sessionId: string;
  readonly cwd: string | null;
  readonly external: WorkspaceExternal | null;
}

export interface HostSetResult {
  readonly ok: boolean;
  readonly supported: boolean;
  readonly sessionId: string;
  readonly cwd: string | null;
  readonly changed: boolean;
  readonly verified: boolean;
  readonly error: string | null;
  readonly reason: string | null;
  readonly external: WorkspaceExternal | null;
}

export interface WorkspaceAckPayload {
  readonly protocolVersion: typeof WORKSPACE_BRIDGE_PROTOCOL_VERSION;
  readonly source: typeof WORKSPACE_ACK_SOURCE;
  readonly instanceId: string;
  readonly revision: number;
  readonly ackToken: string;
  readonly status: WorkspaceAckStatus;
  readonly sessionId: string | null;
  readonly cwd: string | null;
  readonly targetPath: string | null;
  readonly external: WorkspaceExternal | null;
  readonly verified: boolean;
  readonly reason: string | null;
  readonly error: string | null;
  readonly pluginVersion: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function boundedText(value: unknown, max: number): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= max;
}

function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

/** Validate one state revision. Unknown extra diagnostic fields are tolerated. */
export function parseWorkspaceState(raw: unknown): ParseWorkspaceStateResult {
  if (!isRecord(raw)) return { ok: false, reason: "not-an-object" };
  if (raw.protocolVersion !== WORKSPACE_BRIDGE_PROTOCOL_VERSION) {
    return { ok: false, reason: "protocol-version" };
  }
  if (raw.source !== WORKSPACE_BRIDGE_SOURCE) return { ok: false, reason: "source" };
  if (!boundedText(raw.instanceId, 128)) return { ok: false, reason: "instance-id" };
  if (!boundedText(raw.bridgeGeneration, 128)) return { ok: false, reason: "bridge-generation" };
  if (!isNonNegativeInteger(raw.revision)) return { ok: false, reason: "revision" };
  if (!isNonNegativeInteger(raw.revisionIssuedAt)) {
    return { ok: false, reason: "revision-issued-at" };
  }
  if (!boundedText(raw.ackToken, 128)) return { ok: false, reason: "ack-token" };
  if (!isNonNegativeInteger(raw.resumeEpoch)) return { ok: false, reason: "resume-epoch" };
  if (typeof raw.apply !== "boolean") return { ok: false, reason: "apply" };
  const targetPath = raw.targetPath;
  if (targetPath !== null && !boundedText(targetPath, 4096)) {
    return { ok: false, reason: "target-path" };
  }
  if (!boundedText(raw.bindingState, 64)) return { ok: false, reason: "binding-state" };
  if (!boundedText(raw.state, 64)) return { ok: false, reason: "state" };
  if (typeof raw.manual !== "boolean") return { ok: false, reason: "manual" };
  if (!boundedText(raw.reason, 256)) return { ok: false, reason: "reason" };
  return {
    ok: true,
    state: {
      protocolVersion: WORKSPACE_BRIDGE_PROTOCOL_VERSION,
      source: WORKSPACE_BRIDGE_SOURCE,
      instanceId: raw.instanceId,
      bridgeGeneration: raw.bridgeGeneration,
      revision: raw.revision,
      revisionIssuedAt: raw.revisionIssuedAt,
      ackToken: raw.ackToken,
      resumeEpoch: raw.resumeEpoch,
      apply: raw.apply,
      targetPath,
      bindingState: raw.bindingState,
      state: raw.state,
      manual: raw.manual,
      reason: raw.reason,
    },
  };
}

/** Parse the Host status route. */
export function parseHostStatus(raw: unknown): HostStatus | null {
  if (!isRecord(raw)) return null;
  if (typeof raw.supported !== "boolean" || typeof raw.live !== "boolean") return null;
  if (!boundedText(raw.sessionId, 128)) return null;
  const cwd = raw.cwd;
  if (cwd !== null && !boundedText(cwd, 4096)) return null;
  const external = parseExternal(raw.external);
  if (external === undefined) return null;
  return {
    supported: raw.supported,
    live: raw.live,
    sessionId: raw.sessionId,
    cwd,
    external,
  };
}

/** Parse the Host set route. */
export function parseHostSetResult(raw: unknown): HostSetResult | null {
  if (!isRecord(raw)) return null;
  if (
    typeof raw.ok !== "boolean" ||
    typeof raw.supported !== "boolean" ||
    typeof raw.changed !== "boolean" ||
    typeof raw.verified !== "boolean"
  ) {
    return null;
  }
  if (!boundedText(raw.sessionId, 128)) return null;
  const cwd = raw.cwd;
  if (cwd !== null && !boundedText(cwd, 4096)) return null;
  const external = parseExternal(raw.external);
  if (external === undefined) return null;
  const error = raw.error;
  if (error !== null && !boundedText(error, 512)) return null;
  const reason = raw.reason;
  if (reason !== null && !boundedText(reason, 256)) return null;
  return {
    ok: raw.ok,
    supported: raw.supported,
    sessionId: raw.sessionId,
    cwd,
    changed: raw.changed,
    verified: raw.verified,
    error,
    reason,
    external,
  };
}

function optionalBoundedText(value: unknown, max: number): string | null | undefined {
  if (value === null || value === undefined) return null;
  if (typeof value === "string" && value.length <= max) return value;
  return undefined;
}

function optionalNonNegativeInteger(value: unknown): number | null | undefined {
  if (value === null || value === undefined) return null;
  if (isNonNegativeInteger(value)) return value;
  return undefined;
}

function optionalExternal(value: unknown): WorkspaceExternal | null | undefined {
  if (value === undefined) return null;
  return parseExternal(value);
}

function parseHostFenceStamp(value: unknown): HostFenceStamp | null {
  if (!isRecord(value)) return null;
  if (!boundedText(value.instanceId, 128)) return null;
  if (!boundedText(value.bridgeGeneration, 128)) return null;
  if (!isNonNegativeInteger(value.revision)) return null;
  if (!isNonNegativeInteger(value.revisionIssuedAt)) return null;
  if (!boundedText(value.ackToken, 128)) return null;
  if (value.kind !== "set" && value.kind !== "fence") return null;
  const fenceScope =
    value.fenceScope === undefined || value.fenceScope === null
      ? null
      : value.fenceScope === "state" || value.fenceScope === "session-switch"
        ? value.fenceScope
        : undefined;
  if (fenceScope === undefined) return null;
  return {
    instanceId: value.instanceId,
    bridgeGeneration: value.bridgeGeneration,
    revision: value.revision,
    revisionIssuedAt: value.revisionIssuedAt,
    ackToken: value.ackToken,
    kind: value.kind,
    fenceScope,
  };
}

/** Parse the Host fence route without treating a malformed body as accepted. */
export function parseHostFenceResponse(raw: unknown): HostFenceResponse | null {
  if (!isRecord(raw)) return null;
  if (typeof raw.ok !== "boolean" || typeof raw.supported !== "boolean") return null;
  const settled = raw.settled === undefined ? false : raw.settled;
  if (typeof settled !== "boolean") return null;
  const sessionId = optionalBoundedText(raw.sessionId, 128);
  const cwd = optionalBoundedText(raw.cwd, 4096);
  const revision = optionalNonNegativeInteger(raw.revision);
  const revisionIssuedAt = optionalNonNegativeInteger(raw.revisionIssuedAt);
  const ackToken = optionalBoundedText(raw.ackToken, 128);
  const instanceId = optionalBoundedText(raw.instanceId, 128);
  const bridgeGeneration = optionalBoundedText(raw.bridgeGeneration, 128);
  const error = optionalBoundedText(raw.error, 512);
  const reason = optionalBoundedText(raw.reason, 256);
  const external = optionalExternal(raw.external);
  if (
    sessionId === undefined ||
    cwd === undefined ||
    revision === undefined ||
    revisionIssuedAt === undefined ||
    ackToken === undefined ||
    instanceId === undefined ||
    bridgeGeneration === undefined ||
    error === undefined ||
    reason === undefined ||
    external === undefined
  ) {
    return null;
  }
  let latest: HostFenceStamp | null = null;
  if (raw.latest !== undefined && raw.latest !== null) {
    const parsed = parseHostFenceStamp(raw.latest);
    if (parsed === null) return null;
    latest = parsed;
  }
  return {
    ok: raw.ok,
    supported: raw.supported,
    settled,
    sessionId,
    cwd,
    revision,
    revisionIssuedAt,
    ackToken,
    instanceId,
    bridgeGeneration,
    error,
    reason,
    external,
    latest,
  };
}

function parseExternal(value: unknown): WorkspaceExternal | null | undefined {
  if (value === null) return null;
  if (!isRecord(value)) return undefined;
  if (!boundedText(value.cwd, 4096)) return undefined;
  if (typeof value.at !== "number" || !Number.isFinite(value.at)) return undefined;
  return { cwd: value.cwd, at: value.at };
}

/** Build one ack with the exact wire field set C validates. */
export function buildAck(input: {
  state: WorkspaceState;
  status: WorkspaceAckStatus;
  sessionId: string | null;
  cwd: string | null;
  targetPath: string | null;
  external: WorkspaceExternal | null;
  verified: boolean;
  reason: string | null;
  error: string | null;
}): WorkspaceAckPayload {
  return {
    protocolVersion: WORKSPACE_BRIDGE_PROTOCOL_VERSION,
    source: WORKSPACE_ACK_SOURCE,
    instanceId: input.state.instanceId,
    revision: input.state.revision,
    ackToken: input.state.ackToken,
    status: input.status,
    sessionId: input.sessionId,
    cwd: input.cwd,
    targetPath: input.targetPath,
    external: input.external,
    verified: input.verified,
    reason: input.reason,
    error: input.error,
    pluginVersion: CLIENT_PLUGIN_VERSION,
  };
}

/** Resolve the bridge endpoints from the framed page path. */
export function bridgeUrls(pathname: string): {
  stateUrl: string;
  ackUrl: string;
  hostSetUrl: string;
  hostStatusUrl: string;
  hostFenceUrl: string;
  sessionObservedUrl: string;
} | null {
  const match = /^\/(dsh-[A-Za-z0-9-]{8,64})(?:\/|$)/u.exec(pathname);
  if (match === null) return null;
  const prefix = `/${match[1] ?? ""}`;
  return {
    stateUrl: `${prefix}/${WORKSPACE_STATE_PATH}`,
    ackUrl: `${prefix}/${WORKSPACE_ACK_PATH}`,
    hostSetUrl: `${prefix}${WORKSPACE_HOST_SET_PATH}`,
    hostStatusUrl: `${prefix}${WORKSPACE_HOST_STATUS_PATH}`,
    hostFenceUrl: `${prefix}${WORKSPACE_HOST_FENCE_PATH}`,
    sessionObservedUrl: `${prefix}/${WORKSPACE_SESSION_OBSERVED_PATH}`,
  };
}

/**
 * WorkspaceSync: the C-side owner of dynamic DSH workspace following.
 *
 * This is the C3 successor to the old "workspace changed, restart DSH" flow.
 * It keeps the VS Code binding facts, serves one revisioned state through the
 * existing loopback adapter, and records the B side's observed DSH Session
 * working directory. It is `vscode`-free; the extension supplies the binding and
 * the current instance id.
 *
 * Non-negotiables:
 *
 *  - a VS Code workspace change never restarts DSH, reloads the Chat or creates
 *    a second Session;
 *  - a DSH-side manual workspace change enters `MANUAL` and is never silently
 *    overwritten by a later VS Code change;
 *  - `SYNCED` requires an ack for the exact instance/revision/ackToken carrying
 *    the DSH Host's read-back of the current Session directory;
 *  - no target means no command: UNBOUND, UNBOUND_MULTI_ROOT, an invalid root or
 *    an unsupported root scheme never falls back to home or another root.
 */

import { randomBytes } from "node:crypto";
import type { WorkspaceRootInspection } from "../instance/config-overlay.js";
import { inspectActiveWorkspaceRoot } from "../instance/config-overlay.js";
import { isSafeSessionId } from "../instance/contracts.js";
import type {
  WorkspaceAck,
  WorkspaceAckStatus,
  WorkspaceBridgeState,
  WorkspaceSyncState,
} from "./protocol.js";
import {
  parseWorkspaceAck,
  WORKSPACE_ACK_SOURCE,
  WORKSPACE_BRIDGE_PROTOCOL_VERSION,
  WORKSPACE_BRIDGE_SOURCE,
  WORKSPACE_SYNC_STATE,
} from "./protocol.js";
import type { WorkspaceBinding, WorkspaceBindingSnapshot } from "./workspace-binding.js";

/**
 * How long C waits for the DSH-side ack before reporting SYNC_FAILED.
 *
 * A VS Code Webview may be hidden or occluded; Chromium then throttles its
 * timers (the ThemeSync B client uses the same hidden-Webview tolerance). A
 * 120 s window lets a 1/min throttled B poll still answer before a healthy
 * bridge is reported as failed.
 */
export const WORKSPACE_ACK_TIMEOUT_MS = 120_000;

/** The bridge answer for one state request. */
export interface WorkspaceStateAnswer {
  readonly status: number;
  readonly body: unknown;
}

/** The bridge answer for one acknowledgement post. */
export interface WorkspaceAckAnswer {
  readonly status: number;
  readonly body: unknown;
}

/** Diagnostics C exposes without leaking credentials or paths in logs. */
export interface WorkspaceSyncDiagnostics {
  /** One of WORKSPACE_SYNC_STATE. */
  readonly state: WorkspaceSyncState;
  /** Current WorkspaceBinding mode (FOLLOW / MANUAL / UNBOUND / UNBOUND_MULTI_ROOT). */
  readonly bindingState: string;
  readonly mode: string;
  readonly reason: string;
  /** Whether the bridge is currently allowed to move the Session to targetPath. */
  readonly apply: boolean;
  readonly targetPath: string | null;
  readonly manual: boolean;
  readonly manualSource: "vscode" | "dsh" | null;
  readonly manualReason: string | null;
  readonly manualDetection: {
    readonly supported: boolean;
    readonly mechanism: string;
    readonly limitation: string;
  };
  /** null until an ack observed the capability. */
  readonly supported: boolean | null;
  readonly revision: number;
  readonly resumeEpoch: number;
  readonly bridge: { readonly connected: boolean; readonly instanceId: string | null };
  readonly vsCodeWorkspace: WorkspaceBindingSnapshot;
  readonly dshWorkspace: {
    readonly path: string | null;
    readonly sessionId: string | null;
    readonly verified: boolean;
    readonly at: number | null;
  };
  readonly session: {
    readonly id: string | null;
    readonly originalId: string | null;
    readonly changed: boolean;
    readonly preserved: boolean | null;
  };
  readonly lastSyncAt: number | null;
  readonly lastAckElapsedMs: number | null;
  readonly sessionObservation: { readonly sessionId: string; readonly receivedAt: number } | null;
  readonly lastResult: string | null;
  readonly lastError: string | null;
  readonly lastAck: {
    readonly status: WorkspaceAckStatus;
    readonly revision: number;
    readonly receivedAt: number;
    readonly sessionId: string | null;
    readonly cwd: string | null;
    readonly targetPath: string | null;
    readonly verified: boolean;
    readonly reason: string | null;
    readonly error: string | null;
    readonly pluginVersion: string;
  } | null;
  readonly root: {
    readonly state: string;
    readonly reason: string | null;
  } | null;
}

export interface WorkspaceSyncDeps {
  binding: WorkspaceBinding;
  /** Injectable root inspection for tests; defaults to the real filesystem. */
  inspectRoot?: (root: string) => WorkspaceRootInspection;
  now?: () => number;
  log?: (event: string, data?: Record<string, unknown>) => void;
}

interface ResolvedState {
  binding: WorkspaceBindingSnapshot;
  bindingState: string;
  rootInspection: WorkspaceRootInspection | null;
  targetPath: string | null;
  apply: boolean;
  state: WorkspaceSyncState;
  reason: string;
  manual: boolean;
}

interface ObservedAck {
  ack: WorkspaceAck;
  receivedAt: number;
}

function newAckToken(): string {
  return randomBytes(16).toString("hex");
}

/** The per-window dynamic workspace state machine. */
export class WorkspaceSync {
  private readonly deps: WorkspaceSyncDeps;
  private readonly now: () => number;
  private readonly inspectRoot: (root: string) => WorkspaceRootInspection;
  private readonly ackTimeoutMs: number;
  /** One C WorkspaceSync lifetime. B and Host use it to rebase after a reload. */
  private readonly bridgeGeneration = randomBytes(8).toString("hex");
  private bridgeConnected = false;
  private instanceId: string | null = null;
  private revision = 1;
  private revisionIssuedAt = 0;
  private ackToken = newAckToken();
  private resumeEpoch = 0;
  private lastAck: ObservedAck | null = null;
  private lastAckElapsedMs: number | null = null;
  private observedSessionId: string | null = null;
  private observedSessionAt: number | null = null;
  private pendingSince: number | null = null;
  private lastSyncAt: number | null = null;
  private lastResult: string | null = null;
  private lastError: string | null = null;
  private dshManual = false;
  private manualReason: string | null = null;
  private capabilityUnsupported = false;
  private unsupportedReason: string | null = null;
  private dshCwd: string | null = null;
  private dshSessionId: string | null = null;
  private originalSessionId: string | null = null;
  private sessionChanged = false;
  private lastServedFingerprint: string | null = null;
  private disposed = false;

  constructor(deps: WorkspaceSyncDeps) {
    this.deps = deps;
    this.now = deps.now ?? (() => Date.now());
    this.inspectRoot = deps.inspectRoot ?? ((root) => inspectActiveWorkspaceRoot(root));
    this.ackTimeoutMs = WORKSPACE_ACK_TIMEOUT_MS;
    this.revisionIssuedAt = this.now();
    this.lastServedFingerprint = this.desiredFingerprint();
  }

  /** Record whether the Local Bridge is up and which instance it fronts. */
  setBridge(connected: boolean, instanceId: string | null): void {
    if (this.disposed) return;
    if (!connected) {
      const changed = this.bridgeConnected || this.instanceId !== null;
      this.bridgeConnected = false;
      this.lastAck = null;
      this.observedSessionId = null;
      this.observedSessionAt = null;
      this.pendingSince = null;
      if (changed)
        this.log("workspaceSync.bridge", { connected: false, instanceId: this.instanceId });
      return;
    }
    const previousConnected = this.bridgeConnected;
    const previousInstance = this.instanceId;
    const instanceChanged = previousInstance !== instanceId;
    this.bridgeConnected = true;
    this.instanceId = instanceId;
    if (previousConnected && !instanceChanged) return;
    this.observedSessionId = null;
    this.observedSessionAt = null;
    if (instanceChanged) {
      // A new controlled DSH instance is a new Session world: a manual choice
      // made in the old instance must not leak into the new one.
      this.dshManual = false;
      this.manualReason = null;
      this.capabilityUnsupported = false;
      this.unsupportedReason = null;
      this.dshCwd = null;
      this.dshSessionId = null;
      this.originalSessionId = null;
      this.sessionChanged = false;
      this.lastSyncAt = null;
      this.lastResult = null;
      this.lastError = null;
      // The B client must forget any previous-instance manual block.
      this.resumeEpoch += 1;
    } else {
      // Same instance reconnected: retry the capability and force a fresh ack so
      // the bridge cannot claim SYNCED from a stale revision.
      this.capabilityUnsupported = false;
      this.unsupportedReason = null;
    }
    this.lastAck = null;
    this.pendingSince = this.now();
    this.invalidateRevision("bridge-connected");
    this.log("workspaceSync.bridge", { connected: true, instanceId });
  }

  /**
   * Recompute the desired state. When the binding, target or manual mode changed,
   * the served revision is invalidated so a stale ack can never become SYNCED.
   */
  refresh(reason: string): WorkspaceSyncDiagnostics {
    if (!this.disposed) {
      const before = this.revision;
      this.syncRevision();
      if (this.revision !== before)
        this.log("workspaceSync.revision", { reason, revision: this.revision });
    }
    return this.diagnostics();
  }

  /** True while a DSH-side manual choice blocks automatic following. */
  isManual(): boolean {
    return this.dshManual;
  }

  /** True when the bridge reported that DSH cannot provide the native API. */
  isUnsupported(): boolean {
    return this.capabilityUnsupported;
  }

  /** The path C would like DSH to use, or null when nothing may be applied. */
  desiredTargetPath(): string | null {
    return this.resolve().targetPath;
  }

  /**
   * Explicit user action: follow the current VS Code workspace again.
   *
   * This clears a DSH-side manual choice and increments the resume epoch. It
   * never touches the DSH process or Session.
   */
  resumeFollowing(reason = "resume-follow"): void {
    if (this.disposed) return;
    this.resumeEpoch += 1;
    this.dshManual = false;
    this.manualReason = null;
    this.capabilityUnsupported = false;
    this.unsupportedReason = null;
    this.lastAck = null;
    this.pendingSince = this.now();
    this.invalidateRevision(reason);
    this.log("workspaceSync.resume", { reason, resumeEpoch: this.resumeEpoch });
  }

  /** The state the Local Bridge serves to the B client. */
  state(): WorkspaceStateAnswer {
    this.syncRevision();
    const instanceId = this.instanceId;
    if (!this.bridgeConnected || instanceId === null) {
      return { status: 503, body: { status: "no-instance" } };
    }
    const resolved = this.resolve();
    const body: WorkspaceBridgeState = {
      protocolVersion: WORKSPACE_BRIDGE_PROTOCOL_VERSION,
      source: WORKSPACE_BRIDGE_SOURCE,
      instanceId,
      bridgeGeneration: this.bridgeGeneration,
      revision: this.revision,
      revisionIssuedAt: this.revisionIssuedAt,
      ackToken: this.ackToken,
      resumeEpoch: this.resumeEpoch,
      apply: resolved.apply,
      targetPath: resolved.targetPath,
      bindingState: resolved.bindingState,
      state: resolved.state,
      manual: this.dshManual,
      reason: resolved.reason,
    };
    return { status: 200, body };
  }

  /** Validate and record one acknowledgement from B. */
  acceptAck(raw: unknown): WorkspaceAckAnswer {
    const instanceId = this.instanceId;
    if (!this.bridgeConnected || instanceId === null) {
      return { status: 409, body: { error: "no-instance" } };
    }
    this.syncRevision();
    const parsed = parseWorkspaceAck(raw, {
      instanceId,
      revision: this.revision,
      ackToken: this.ackToken,
    });
    if (!parsed.ok) {
      this.log("workspaceSync.ack.refused", { reason: parsed.reason });
      const stale = parsed.reason === "stale-revision" || parsed.reason === "instance-mismatch";
      return { status: stale ? 409 : 400, body: { error: parsed.reason } };
    }
    const ack = parsed.ack;
    const ackReceivedAt = this.now();
    const revisionElapsedMs = Math.max(0, ackReceivedAt - this.revisionIssuedAt);
    const pendingElapsedMs =
      this.pendingSince === null ? null : Math.max(0, ackReceivedAt - this.pendingSince);
    if (ack.source !== WORKSPACE_ACK_SOURCE) {
      return { status: 400, body: { error: "source" } };
    }
    this.lastAck = { ack, receivedAt: ackReceivedAt };
    this.lastAckElapsedMs = revisionElapsedMs;
    this.observeAck(ack);
    switch (ack.status) {
      case "applied":
      case "already-matched": {
        this.lastSyncAt = this.now();
        this.lastResult = "synced";
        this.lastError = null;
        this.pendingSince = null;
        this.log("workspaceSync.ack", {
          status: ack.status,
          revision: ack.revision,
          sessionId: ack.sessionId,
          revisionElapsedMs,
          pendingElapsedMs,
        });
        break;
      }
      case "manual": {
        this.lastResult = "manual";
        this.lastError = null;
        this.pendingSince = null;
        if (!this.dshManual) {
          this.dshManual = true;
          this.manualReason =
            ack.reason ?? (ack.external !== null ? "external-cwd-change" : "dsh-manual-override");
          this.log("workspaceSync.manual", { reason: this.manualReason, sessionId: ack.sessionId });
        }
        this.syncRevision();
        break;
      }
      case "unsupported": {
        this.lastResult = "unsupported";
        this.lastError = ack.error ?? ack.reason ?? "dsh-working-directory-unsupported";
        this.pendingSince = null;
        if (!this.capabilityUnsupported) {
          this.capabilityUnsupported = true;
          this.unsupportedReason = this.lastError;
          this.log("workspaceSync.unsupported", { reason: this.lastError });
        }
        this.syncRevision();
        break;
      }
      case "failed": {
        this.lastResult = "failed";
        this.lastError = ack.error ?? ack.reason ?? "sync-failed";
        this.pendingSince = null;
        this.log("workspaceSync.failed", { reason: this.lastError });
        if (this.lastError === "revision-conflict" || this.lastError === "stale-revision") {
          // A Host restart can race an in-flight old-Session/state fence with
          // the first restored-window ack. The Host rejected the stale stamp;
          // invalidate our revision so the next bridge poll gets a fresh
          // ackToken and retries instead of remaining SYNC_FAILED forever.
          this.invalidateRevision("ack-conflict-retry");
          this.log("workspaceSync.conflict-retry", { reason: this.lastError });
        }
        break;
      }
      case "no-session": {
        this.lastResult = "no-session";
        this.lastError = ack.reason ?? "no-active-session";
        this.pendingSince = null;
        break;
      }
      case "observed": {
        this.lastResult = "observed";
        // An observed report is not a completed sync; while apply is true the
        // pending timer remains so a silent B side cannot look SYNCING forever.
        break;
      }
    }
    return { status: 204, body: null };
  }

  /** Accept an early DSH Session observation without waiting for Workspace ACK. */
  acceptSessionObserved(raw: unknown): WorkspaceAckAnswer {
    if (this.disposed || !this.bridgeConnected || this.instanceId === null) {
      return { status: 503, body: { error: "workspace-bridge-not-ready" } };
    }
    const value =
      typeof raw === "object" && raw !== null && !Array.isArray(raw)
        ? (raw as Record<string, unknown>)
        : null;
    if (
      value === null ||
      value.source !== WORKSPACE_ACK_SOURCE ||
      typeof value.sessionId !== "string" ||
      !isSafeSessionId(value.sessionId)
    ) {
      return { status: 400, body: { error: "invalid-session-observation" } };
    }
    this.observedSessionId = value.sessionId;
    this.observedSessionAt = this.now();
    this.log("workspaceSync.session-observed", { accepted: true });
    return { status: 204, body: null };
  }

  lastObservedSessionId(): string | null {
    return this.observedSessionId;
  }

  /** Full diagnostics for `workspaceBindingStatus`, diagnostics and tests. */
  diagnostics(): WorkspaceSyncDiagnostics {
    this.syncRevision();
    const resolved = this.resolve();
    const originalId = this.originalSessionId;
    return {
      state: resolved.state,
      bindingState: resolved.bindingState,
      mode: resolved.bindingState,
      reason: resolved.reason,
      apply: resolved.apply,
      targetPath: resolved.targetPath,
      manual: this.dshManual,
      manualSource: this.dshManual ? "dsh" : resolved.bindingState === "MANUAL" ? "vscode" : null,
      manualReason: this.dshManual ? this.manualReason : null,
      manualDetection: {
        supported: this.bridgeConnected,
        mechanism: "native workingDirectory read-back and non-bridge cwd/Session changes",
        limitation:
          "DSH has no dedicated user-gesture event for changing the current Session directory; " +
          "any non-bridge cwd change or Session switch to a different directory is treated as MANUAL.",
      },
      supported: this.capabilityUnsupported ? false : this.lastAck === null ? null : true,
      revision: this.revision,
      resumeEpoch: this.resumeEpoch,
      bridge: { connected: this.bridgeConnected, instanceId: this.instanceId },
      vsCodeWorkspace: resolved.binding,
      dshWorkspace: {
        path: this.dshCwd,
        sessionId: this.dshSessionId,
        verified: this.lastAck?.ack.verified ?? false,
        at: this.lastSyncAt,
      },
      session: {
        id: this.dshSessionId,
        originalId,
        changed: this.sessionChanged,
        preserved: originalId === null ? null : !this.sessionChanged,
      },
      lastSyncAt: this.lastSyncAt,
      lastAckElapsedMs: this.lastAckElapsedMs,
      sessionObservation:
        this.observedSessionId === null || this.observedSessionAt === null
          ? null
          : { sessionId: this.observedSessionId, receivedAt: this.observedSessionAt },
      lastResult: this.lastResult,
      lastError: this.lastError,
      lastAck:
        this.lastAck === null
          ? null
          : {
              status: this.lastAck.ack.status,
              revision: this.lastAck.ack.revision,
              receivedAt: this.lastAck.receivedAt,
              sessionId: this.lastAck.ack.sessionId,
              cwd: this.lastAck.ack.cwd,
              targetPath: this.lastAck.ack.targetPath,
              verified: this.lastAck.ack.verified,
              reason: this.lastAck.ack.reason,
              error: this.lastAck.ack.error,
              pluginVersion: this.lastAck.ack.pluginVersion,
            },
      root:
        resolved.rootInspection === null
          ? null
          : {
              state: resolved.rootInspection.state,
              reason: resolved.rootInspection.reason,
            },
    };
  }

  /**
   * Session id carried by the most recently accepted ack, or null when that ack
   * had none. Unlike the diagnostic last-known id this never carries an older
   * Session through a `no-session` ack, so the restore confirmation can rely on
   * it; it is side-effect free.
   */
  /** Stop accepting bridge requests and drop the ack conversation. */
  dispose(): void {
    this.disposed = true;
    this.bridgeConnected = false;
    this.lastAck = null;
    this.lastAckElapsedMs = null;
    this.observedSessionId = null;
    this.observedSessionAt = null;
    this.pendingSince = null;
  }

  private observeAck(ack: WorkspaceAck): void {
    if (ack.cwd !== null) this.dshCwd = ack.cwd;
    if (ack.sessionId !== null) {
      this.dshSessionId = ack.sessionId;
      if (this.originalSessionId === null) {
        this.originalSessionId = ack.sessionId;
        this.sessionChanged = false;
      } else if (this.originalSessionId !== ack.sessionId) {
        this.sessionChanged = true;
      }
    }
  }

  /** Compute the desired binding/sync facts from the current inputs. */
  private resolve(): ResolvedState {
    const binding = this.deps.binding.snapshot();
    const bindingState = binding.state;
    const activeRoot = binding.activeRoot;
    const isFileRoot = activeRoot !== null && activeRoot.scheme === "file";
    let rootInspection: WorkspaceRootInspection | null = null;
    if (isFileRoot && activeRoot !== null) {
      rootInspection = this.inspectRoot(activeRoot.fsPath);
    }
    const rootInvalid =
      rootInspection !== null &&
      (rootInspection.state === "ACTIVE_ROOT_INVALID" ||
        rootInspection.state === "ACTIVE_ROOT_INACCESSIBLE");
    const unsupportedRootScheme =
      (bindingState === "UNBOUND" && binding.reason === "unsupported-root-scheme") ||
      (activeRoot !== null && activeRoot.scheme !== "file");
    const validTarget =
      isFileRoot && rootInspection?.state === "ACTIVE_ROOT_VALID"
        ? (activeRoot?.fsPath ?? null)
        : null;
    const targetPath = validTarget;
    const apply =
      this.bridgeConnected &&
      this.instanceId !== null &&
      !this.dshManual &&
      !this.capabilityUnsupported &&
      targetPath !== null &&
      (bindingState === "FOLLOW" || bindingState === "MANUAL");

    let state: WorkspaceSyncState;
    let reason: string;
    if (bindingState === "UNBOUND") {
      state = unsupportedRootScheme
        ? WORKSPACE_SYNC_STATE.UNSUPPORTED_WORKSPACE
        : WORKSPACE_SYNC_STATE.UNBOUND;
      reason = unsupportedRootScheme ? "unsupported-root-scheme" : binding.reason;
    } else if (bindingState === "UNBOUND_MULTI_ROOT") {
      state = WORKSPACE_SYNC_STATE.UNBOUND_MULTI_ROOT;
      reason = binding.reason;
    } else {
      if (this.dshManual) {
        state = WORKSPACE_SYNC_STATE.MANUAL;
        reason = this.manualReason ?? "dsh-manual-override";
      } else if (unsupportedRootScheme) {
        state = WORKSPACE_SYNC_STATE.UNSUPPORTED_WORKSPACE;
        reason = "unsupported-root-scheme";
      } else if (rootInvalid) {
        state = WORKSPACE_SYNC_STATE.SYNC_FAILED;
        reason = rootInspection?.reason ?? "root-invalid";
      } else if (this.capabilityUnsupported) {
        state = WORKSPACE_SYNC_STATE.UNSUPPORTED_WORKSPACE;
        reason = this.unsupportedReason ?? "dsh-working-directory-unsupported";
      } else if (!this.bridgeConnected || this.instanceId === null) {
        state = bindingState as WorkspaceSyncState;
        reason = this.instanceId === null ? "dsh-not-connected" : "bridge-disconnected";
      } else {
        const currentAck = this.currentAck();
        if (
          currentAck !== null &&
          (currentAck.status === "applied" || currentAck.status === "already-matched") &&
          currentAck.verified &&
          targetPath !== null &&
          currentAck.targetPath === targetPath
        ) {
          state = WORKSPACE_SYNC_STATE.SYNCED;
          reason = "synced";
        } else if (currentAck !== null && currentAck.status === "failed") {
          state = WORKSPACE_SYNC_STATE.SYNC_FAILED;
          reason = currentAck.error ?? currentAck.reason ?? "sync-failed";
        } else if (this.timedOut()) {
          state = WORKSPACE_SYNC_STATE.SYNC_FAILED;
          reason = "ack-timeout";
        } else {
          state = WORKSPACE_SYNC_STATE.SYNCING;
          reason =
            currentAck?.status === "no-session"
              ? (currentAck.reason ?? "no-active-session")
              : "awaiting-dsh-ack";
        }
      }
    }
    return {
      binding,
      bindingState,
      rootInspection,
      targetPath: apply ? targetPath : null,
      apply,
      state,
      reason,
      manual: this.dshManual,
    };
  }

  /** The ack for the currently served revision, or null. */
  private currentAck(): WorkspaceAck | null {
    if (this.lastAck === null) return null;
    return this.lastAck.ack.revision === this.revision ? this.lastAck.ack : null;
  }

  private timedOut(): boolean {
    return (
      this.pendingSince !== null &&
      this.now() - this.pendingSince > this.ackTimeoutMs &&
      this.bridgeConnected
    );
  }

  /**
   * A revision is invalidated whenever the wire-relevant desired inputs change.
   * Sync-result transitions alone never bump the revision.
   */
  private syncRevision(): void {
    if (this.disposed) return;
    const fingerprint = this.desiredFingerprint();
    if (this.lastServedFingerprint === null) {
      this.lastServedFingerprint = fingerprint;
      return;
    }
    if (fingerprint === this.lastServedFingerprint) return;
    this.lastServedFingerprint = fingerprint;
    this.invalidateRevision("desired-state-changed");
  }

  private desiredFingerprint(): string {
    const resolved = this.resolve();
    return JSON.stringify({
      bridgeConnected: this.bridgeConnected,
      instanceId: this.instanceId,
      bindingState: resolved.bindingState,
      targetPath: resolved.targetPath,
      apply: resolved.apply,
      manual: this.dshManual,
      capabilityUnsupported: this.capabilityUnsupported,
    });
  }

  private invalidateRevision(reason: string): void {
    this.revision += 1;
    // Date.now() is shared by the C extension and the DSH Host. Keep it strictly
    // increasing within this generation even when tests inject a frozen clock.
    this.revisionIssuedAt = Math.max(this.now(), this.revisionIssuedAt + 1);
    this.ackToken = newAckToken();
    this.lastAck = null;
    this.lastAckElapsedMs = null;
    if (this.pendingSince === null) this.pendingSince = this.now();
    this.lastServedFingerprint = this.desiredFingerprint();
    this.log("workspaceSync.revision", { reason, revision: this.revision });
  }

  private log(event: string, data?: Record<string, unknown>): void {
    this.deps.log?.(event, data);
  }
}

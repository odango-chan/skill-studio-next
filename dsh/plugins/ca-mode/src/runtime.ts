/**
 * Browser-side CA Mode workspace runtime.
 *
 * It is deliberately environment-injected: the real client plugin supplies
 * fetch, timers and the current DSH Session id, while tests supply fakes. It
 * never touches the DOM, never manages Sessions and never opens a port.
 *
 * Every poll reads C's desired revision, reads the Host's observed Session
 * directory, and only then applies the target through the Host's native
 * `workingDirectory.set` route. Success is acknowledged only with the Host's
 * read-back. A manual DSH-side directory choice is reported as `manual` and is
 * never overwritten until C publishes a new `resumeEpoch`.
 */

import {
  buildAck,
  type HostSetResult,
  type HostStatus,
  parseHostSetResult,
  parseHostStatus,
  parseWorkspaceState,
  WORKSPACE_ACK_SOURCE,
  type WorkspaceAckPayload,
  type WorkspaceAckStatus,
  type WorkspaceState,
} from "./contract.js";

/** Default poll interval; one same-origin state read. */
export const WORKSPACE_POLL_INTERVAL_MS = 1200;
/** A request taking longer than this is abandoned; the next poll retries. */
export const WORKSPACE_REQUEST_TIMEOUT_MS = 4000;
/** Consecutive transport failures before reporting a disconnected link. */
export const WORKSPACE_FAILURE_THRESHOLD = 3;
/** Slower retry interval after the bridge route disappeared. */
export const WORKSPACE_REDISCOVERY_INTERVAL_MS = 5000;

interface FetchResponseLike {
  readonly ok: boolean;
  readonly status: number;
  json(): Promise<unknown>;
}

interface FetchInitLike {
  readonly method?: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly body?: string;
  readonly signal?: AbortSignal;
}

export interface WorkspaceRuntimeEnvironment {
  readonly stateUrl: string;
  readonly ackUrl: string;
  readonly hostSetUrl: string;
  readonly hostStatusUrl: string;
  readonly hostFenceUrl: string;
  readonly fetch: (url: string, init?: FetchInitLike) => Promise<FetchResponseLike>;
  /** The current DSH main-view Session id, or null when no Session is selected. */
  getCurrentSessionId(): string | null;
  readonly now?: () => number;
  readonly setInterval?: (callback: () => void, ms: number) => unknown;
  readonly clearInterval?: (handle: unknown) => void;
  readonly setTimeout?: (callback: () => void, ms: number) => unknown;
  readonly clearTimeout?: (handle: unknown) => void;
  readonly log?: (event: string, data?: Record<string, unknown>) => void;
}

export type WorkspaceLink = "unmanaged" | "managed" | "reconnecting" | "disconnected";

export interface WorkspaceRuntimeDiagnostics {
  readonly link: WorkspaceLink;
  readonly revision: number | null;
  readonly instanceId: string | null;
  readonly lastAck: WorkspaceAckStatus | null;
  readonly lastError: string | null;
  readonly manualBlocked: boolean;
  readonly manualReason: string | null;
  readonly sessionId: string | null;
}

type HttpResult = { readonly ok: boolean; readonly status: number; readonly body: unknown };

export class WorkspaceRuntime {
  private readonly env: WorkspaceRuntimeEnvironment;
  private readonly now: () => number;
  private timer: unknown = null;
  private pollDelay = WORKSPACE_POLL_INTERVAL_MS;
  private stopped = false;
  private readonly activeControllers = new Set<AbortController>();
  private failures = 0;
  private lastState: WorkspaceState | null = null;
  /**
   * The newest state this runtime observed. Older responses can arrive after
   * newer ones because a Host set may be blocked; they must not win.
   */
  private observedState: WorkspaceState | null = null;
  private readonly inFlightApplyKeys = new Set<string>();
  private readonly inFlightFenceKeys = new Set<string>();
  private readonly fencedStateKeys = new Set<string>();
  private lastSentSignature: string | null = null;
  private previousSessionId: string | null = null;
  private manualBlocked = false;
  private manualReason: string | null = null;
  private manualBlockEpoch: number | null = null;
  private lastResumeEpoch: number | null = null;
  private lastInstanceId: string | null = null;
  private lastBridgeGeneration: string | null = null;
  private lastError: string | null = null;
  private lastAckStatus: WorkspaceAckStatus | null = null;
  private link: WorkspaceLink = "unmanaged";

  constructor(environment: WorkspaceRuntimeEnvironment) {
    this.env = environment;
    this.now = environment.now ?? (() => Date.now());
  }

  /** Begin managed discovery. Returns an idempotent disposer. */
  start(): () => void {
    if (this.stopped || this.env.stateUrl === "") return () => {};
    this.schedulePoll(WORKSPACE_POLL_INTERVAL_MS);
    void this.poll();
    return () => this.dispose();
  }

  /** Stop polling and abandon in-flight work. */
  dispose(): void {
    if (this.stopped) return;
    this.stopped = true;
    this.stopPoll();
    for (const controller of this.activeControllers) controller.abort();
    this.activeControllers.clear();
  }

  /** Diagnostics for tests and the optional debug channel. */
  diagnostics(): WorkspaceRuntimeDiagnostics {
    return {
      link: this.link,
      revision: this.lastState?.revision ?? null,
      instanceId: this.lastState?.instanceId ?? null,
      lastAck: this.lastAckStatus,
      lastError: this.lastError,
      manualBlocked: this.manualBlocked,
      manualReason: this.manualReason,
      sessionId: this.previousSessionId,
    };
  }

  /** Fetch, reconcile and acknowledge once. Never throws. */
  async poll(): Promise<void> {
    if (this.stopped) return;
    try {
      await this.pollInner();
    } catch (error) {
      this.noteFailure(error instanceof Error ? error.message : String(error));
    }
  }

  private async pollInner(): Promise<void> {
    const state = await this.readState();
    if (this.stopped || state === null) return;
    if (state === "absent") {
      this.link = this.link === "managed" ? "reconnecting" : "unmanaged";
      this.setPollInterval(WORKSPACE_REDISCOVERY_INTERVAL_MS);
      return;
    }
    if (state === "no-instance") {
      this.link = "reconnecting";
      this.setPollInterval(WORKSPACE_POLL_INTERVAL_MS);
      return;
    }
    this.link = "managed";
    this.failures = 0;
    this.lastError = null;
    if (!this.observeState(state)) return;
    this.lastState = state;
    this.resetForState(state);

    const sessionId = this.env.getCurrentSessionId();
    if (sessionId === null) {
      // No Session is selected now. Still fence the Session the runtime was
      // following so an old in-flight set cannot commit after this state.
      if (this.previousSessionId !== null) {
        await this.fenceHost(state, this.previousSessionId);
        if (this.stopped || !this.isStateCurrent(state)) return;
      }
      await this.sendAck(
        buildAck({
          state,
          status: "no-session",
          sessionId: null,
          cwd: null,
          targetPath: state.apply ? state.targetPath : null,
          external: null,
          verified: false,
          reason: "no-active-session",
          error: null,
        }),
      );
      return;
    }
    if (!state.apply || state.targetPath === null) {
      // A state with no target cannot use the set route. Fence immediately so
      // an older Host set still in flight cannot commit after this state.
      await this.fenceHost(state, sessionId);
      if (this.stopped || !this.isStateCurrent(state)) return;
    }

    const status = await this.readHostStatus(sessionId);
    if (this.stopped || !this.isStateCurrent(state)) return;
    if (status === "unavailable") {
      await this.sendAck(
        buildAck({
          state,
          status: "unsupported",
          sessionId,
          cwd: null,
          targetPath: state.apply ? state.targetPath : null,
          external: null,
          verified: false,
          reason: "workspace-bridge-route-missing",
          error: "workspace-bridge-route-missing",
        }),
      );
      return;
    }
    if (status === "failure") {
      await this.sendAck(
        buildAck({
          state,
          status: "failed",
          sessionId,
          cwd: null,
          targetPath: state.apply ? state.targetPath : null,
          external: null,
          verified: false,
          reason: "host-status-failed",
          error: this.lastError ?? "host-status-failed",
        }),
      );
      return;
    }
    if (!status.supported) {
      await this.sendAck(
        buildAck({
          state,
          status: "unsupported",
          sessionId,
          cwd: status.cwd,
          targetPath: state.apply ? state.targetPath : null,
          external: status.external,
          verified: false,
          reason: "dsh-working-directory-unsupported",
          error: "dsh-working-directory-unsupported",
        }),
      );
      return;
    }
    if (!status.live) {
      await this.sendAck(
        buildAck({
          state,
          status: "no-session",
          sessionId,
          cwd: null,
          targetPath: state.apply ? state.targetPath : null,
          external: null,
          verified: false,
          reason: "session-not-live",
          error: null,
        }),
      );
      return;
    }
    const previousSessionId = this.previousSessionId;
    if (previousSessionId === null) {
      this.previousSessionId = sessionId;
    } else if (previousSessionId !== sessionId) {
      this.previousSessionId = sessionId;
      if (
        !state.manual &&
        state.apply &&
        state.targetPath !== null &&
        !samePathText(status.cwd, state.targetPath)
      ) {
        // The user opened a different DSH Session whose directory is not the
        // VS Code workspace. Treat that as a manual workspace choice.
        this.manualBlocked = true;
        this.manualReason = "session-switched";
      }
    }
    if (state.manual) {
      await this.sendAck(
        buildAck({
          state,
          status: "manual",
          sessionId,
          cwd: status.cwd,
          targetPath: state.apply ? state.targetPath : null,
          external: status.external,
          verified: false,
          reason: "dsh-manual-override",
          error: null,
        }),
      );
      return;
    }
    if (status.external === null) {
      this.manualBlockEpoch = null;
    } else if (state.apply) {
      if (this.manualBlockEpoch === null) this.manualBlockEpoch = state.resumeEpoch;
      if (state.resumeEpoch <= this.manualBlockEpoch) {
        this.manualBlocked = true;
        this.manualReason = "external-cwd-change";
      } else {
        // C published a new resume epoch after the manual choice: the user asked
        // to follow again, so the Host set route may clear its external marker.
        this.manualBlocked = false;
        this.manualReason = null;
      }
    }
    if (this.manualBlocked) {
      await this.sendAck(
        buildAck({
          state,
          status: "manual",
          sessionId,
          cwd: status.cwd,
          targetPath: state.targetPath,
          external: status.external ?? { cwd: status.cwd ?? "", at: this.now() },
          verified: false,
          reason: this.manualReason ?? "dsh-manual-override",
          error: null,
        }),
      );
      return;
    }
    const targetPath = state.targetPath;
    if (!state.apply || targetPath === null) {
      await this.sendAck(
        buildAck({
          state,
          status: "observed",
          sessionId,
          cwd: status.cwd,
          targetPath: null,
          external: status.external,
          verified: false,
          reason: state.reason,
          error: null,
        }),
      );
      return;
    }
    const applyKey = this.stateKey(state);
    if (this.inFlightApplyKeys.has(applyKey)) return;
    this.inFlightApplyKeys.add(applyKey);
    try {
      const applied = await this.applyTarget(state, sessionId, targetPath);
      if (this.stopped) return;
      await this.acknowledgeApplyResult(state, status, sessionId, targetPath, applied);
    } finally {
      this.inFlightApplyKeys.delete(applyKey);
    }
  }

  private async acknowledgeApplyResult(
    state: WorkspaceState,
    status: HostStatus,
    sessionId: string,
    targetPath: string,
    applied: HostSetResult | "unavailable" | "failure",
  ): Promise<void> {
    if (applied === "unavailable") {
      await this.sendAck(
        buildAck({
          state,
          status: "unsupported",
          sessionId,
          cwd: status.cwd,
          targetPath,
          external: status.external,
          verified: false,
          reason: "workspace-bridge-route-missing",
          error: "workspace-bridge-route-missing",
        }),
      );
      return;
    }
    if (applied === "failure") {
      await this.sendAck(
        buildAck({
          state,
          status: "failed",
          sessionId,
          cwd: status.cwd,
          targetPath,
          external: status.external,
          verified: false,
          reason: "host-set-failed",
          error: this.lastError ?? "host-set-failed",
        }),
      );
      return;
    }
    if (!applied.supported) {
      await this.sendAck(
        buildAck({
          state,
          status: "unsupported",
          sessionId,
          cwd: status.cwd,
          targetPath,
          external: status.external,
          verified: false,
          reason: applied.error ?? "dsh-working-directory-unsupported",
          error: applied.error ?? "dsh-working-directory-unsupported",
        }),
      );
      return;
    }
    if (!applied.ok) {
      const manualHostResult =
        applied.error === "manual-override" ||
        applied.error === "external-change-during-set" ||
        (applied.external !== null &&
          (applied.reason === "external-cwd-change" ||
            applied.error === "external-change-during-set"));
      if (manualHostResult) {
        await this.sendAck(
          buildAck({
            state,
            status: "manual",
            sessionId,
            cwd: applied.cwd ?? status.cwd,
            targetPath: state.targetPath,
            external: applied.external,
            verified: false,
            reason: applied.error ?? "external-cwd-change",
            error: null,
          }),
        );
        return;
      }
      await this.sendAck(
        buildAck({
          state,
          status: applied.error === "session-not-live" ? "no-session" : "failed",
          sessionId,
          cwd: status.cwd,
          targetPath: state.targetPath,
          external: status.external,
          verified: false,
          reason: applied.error ?? applied.reason ?? "set-failed",
          error: applied.error ?? null,
        }),
      );
      return;
    }
    if (!applied.verified || applied.cwd === null) {
      await this.sendAck(
        buildAck({
          state,
          status: "failed",
          sessionId,
          cwd: applied.cwd,
          targetPath: state.targetPath,
          external: null,
          verified: false,
          reason: "not-verified",
          error: "not-verified",
        }),
      );
      return;
    }
    await this.sendAck(
      buildAck({
        state,
        status: applied.changed ? "applied" : "already-matched",
        sessionId,
        cwd: applied.cwd,
        targetPath,
        external: null,
        verified: true,
        reason: null,
        error: null,
      }),
    );
    if (this.isStateCurrent(state)) this.manualBlockEpoch = null;
  }

  private resetForState(state: WorkspaceState): void {
    if (this.lastInstanceId !== state.instanceId) {
      this.lastInstanceId = state.instanceId;
      this.lastBridgeGeneration = state.bridgeGeneration;
      this.previousSessionId = null;
      this.manualBlocked = false;
      this.manualReason = null;
      this.manualBlockEpoch = null;
      this.lastResumeEpoch = state.resumeEpoch;
      this.lastSentSignature = null;
      this.lastAckStatus = null;
      return;
    }
    if (this.lastBridgeGeneration !== state.bridgeGeneration) {
      // The C Extension Host reloaded. Its resume counter restarted while the
      // DSH page kept the user's manual choice: keep the block, rebase the
      // counter, and make the next real "follow again" action able to clear it.
      this.lastBridgeGeneration = state.bridgeGeneration;
      if (this.manualBlockEpoch !== null) {
        this.manualBlockEpoch = Math.min(this.manualBlockEpoch, state.resumeEpoch);
      }
      this.lastResumeEpoch = state.resumeEpoch;
      this.lastSentSignature = null;
      this.lastAckStatus = null;
      return;
    }
    if (this.lastResumeEpoch === null) {
      this.lastResumeEpoch = state.resumeEpoch;
    } else if (state.resumeEpoch > this.lastResumeEpoch) {
      // Explicit user "follow again": clear the manual block and allow the
      // current Session to be moved to C's current target.
      this.lastResumeEpoch = state.resumeEpoch;
      this.manualBlocked = false;
      this.manualReason = null;
      this.previousSessionId = null;
    } else if (state.resumeEpoch < this.lastResumeEpoch) {
      // C's state owner restarted (for example an Extension Host reload) and
      // its in-memory counter starts at zero. Do not mistake that reset for an
      // explicit resume: keep the manual block until the user actually resumes.
      this.lastResumeEpoch = state.resumeEpoch;
      if (this.manualBlockEpoch !== null) {
        this.manualBlockEpoch = Math.min(this.manualBlockEpoch, state.resumeEpoch);
      }
    }
  }

  private stateKey(state: WorkspaceState): string {
    return JSON.stringify([
      state.instanceId,
      state.bridgeGeneration,
      state.revision,
      state.revisionIssuedAt,
      state.ackToken,
      state.resumeEpoch,
      state.apply,
      state.targetPath,
      state.manual,
    ]);
  }

  /**
   * Accept a state observation only when it is not older than the newest one
   * already seen. Concurrent polls are intentional: a newer revision must be
   * able to fence an older blocked set.
   */
  private observeState(incoming: WorkspaceState): boolean {
    const current = this.observedState;
    if (current === null) {
      this.observedState = incoming;
      return true;
    }
    const sameLifetime =
      current.instanceId === incoming.instanceId &&
      current.bridgeGeneration === incoming.bridgeGeneration;
    if (sameLifetime) {
      if (incoming.revision < current.revision) return false;
      if (
        incoming.revision === current.revision &&
        incoming.revisionIssuedAt < current.revisionIssuedAt
      ) {
        return false;
      }
    } else if (incoming.revisionIssuedAt < current.revisionIssuedAt) {
      return false;
    }
    this.observedState = incoming;
    return true;
  }

  private isStateCurrent(state: WorkspaceState): boolean {
    const current = this.observedState;
    return current !== null && this.stateKey(current) === this.stateKey(state);
  }

  private isAckCurrent(ack: WorkspaceAckPayload): boolean {
    const current = this.observedState;
    return (
      current !== null &&
      current.instanceId === ack.instanceId &&
      current.revision === ack.revision &&
      current.ackToken === ack.ackToken
    );
  }

  /**
   * Advance Host's revision fence for a state that will not use the set route.
   * This is the apply=false/manual/unsupported protection: it cancels an older
   * in-flight native set before it can commit.
   */
  private async fenceHost(state: WorkspaceState | null, sessionId: string): Promise<void> {
    if (this.stopped || state === null) return;
    const key = `${sessionId}:${this.stateKey(state)}`;
    if (this.fencedStateKeys.has(key) || this.inFlightFenceKeys.has(key)) return;
    this.inFlightFenceKeys.add(key);
    try {
      const result = await this.http(this.env.hostFenceUrl, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          protocolVersion: state.protocolVersion,
          source: WORKSPACE_ACK_SOURCE,
          instanceId: state.instanceId,
          bridgeGeneration: state.bridgeGeneration,
          revision: state.revision,
          revisionIssuedAt: state.revisionIssuedAt,
          ackToken: state.ackToken,
          resumeEpoch: state.resumeEpoch,
          sessionId,
        }),
      });
      // 2xx is an accepted fence; 4xx means the Host already has a newer
      // revision (or this older Host lacks the route). 5xx remains retryable.
      if (result.ok || (result.status >= 400 && result.status < 500)) {
        this.fencedStateKeys.add(key);
      }
    } catch (error) {
      this.log("caMode.workspace.fence-failed", {
        reason: error instanceof Error ? error.message : String(error),
      });
    } finally {
      this.inFlightFenceKeys.delete(key);
    }
  }

  private async readState(): Promise<WorkspaceState | "absent" | "no-instance" | null> {
    const result = await this.http(this.env.stateUrl, { method: "GET" });
    if (result.status === 404) return "absent";
    if (result.status === 503) return "no-instance";
    if (!result.ok) {
      this.noteFailure(`state-http-${result.status}`);
      return null;
    }
    const parsed = parseWorkspaceState(result.body);
    if (!parsed.ok) {
      this.noteFailure(`state-${parsed.reason}`);
      return null;
    }
    return parsed.state;
  }

  private async readHostStatus(sessionId: string): Promise<HostStatus | "unavailable" | "failure"> {
    const url = `${this.env.hostStatusUrl}?sessionId=${encodeURIComponent(sessionId)}`;
    const result = await this.http(url, { method: "GET" });
    if (result.status === 404) return "unavailable";
    if (!result.ok) {
      this.lastError = `host-status-http-${result.status}`;
      return "failure";
    }
    const status = parseHostStatus(result.body);
    if (status === null) {
      this.lastError = "host-status-invalid";
      return "failure";
    }
    return status;
  }

  private async applyTarget(
    state: WorkspaceState,
    sessionId: string,
    targetPath: string,
  ): Promise<HostSetResult | "unavailable" | "failure"> {
    const result = await this.http(this.env.hostSetUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        protocolVersion: state.protocolVersion,
        source: "ca-mode",
        instanceId: state.instanceId,
        bridgeGeneration: state.bridgeGeneration,
        revision: state.revision,
        revisionIssuedAt: state.revisionIssuedAt,
        ackToken: state.ackToken,
        resumeEpoch: state.resumeEpoch,
        sessionId,
        path: targetPath,
      }),
    });
    if (result.status === 404) return "unavailable";
    const parsed = parseHostSetResult(result.body);
    if (parsed === null) {
      this.lastError = result.ok ? "host-set-invalid" : `host-set-http-${result.status}`;
      return "failure";
    }
    return parsed;
  }

  private async sendAck(ack: WorkspaceAckPayload): Promise<void> {
    // Never let an older poll acknowledge a revision that a newer poll (or a
    // bridge reconnect) has already superseded. `ack` carries the revision it
    // was built from, so its identity is enough to reject it here.
    if (this.link !== "managed" || !this.isAckCurrent(ack)) return;
    if (ack.status !== "applied" && ack.status !== "already-matched" && ack.sessionId !== null) {
      // Every C state that does not apply through the set route still advances
      // Host's revision fence so an older native set cannot commit after it.
      await this.fenceHost(this.observedState, ack.sessionId);
    }
    if (this.link !== "managed" || !this.isAckCurrent(ack)) return;
    const signature = JSON.stringify(ack);
    if (signature === this.lastSentSignature) return;
    const result = await this.http(this.env.ackUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(ack),
    });
    // 2xx means accepted. A 4xx is terminal for this revision: C has already
    // moved to another revision or rejected a malformed/foreign ack, so retrying
    // the same payload would loop forever.
    if (result.ok || (result.status >= 400 && result.status < 500)) {
      this.lastSentSignature = signature;
      this.lastAckStatus = ack.status;
      this.lastError = result.ok ? null : `ack-http-${result.status}`;
    } else {
      this.lastError = `ack-http-${result.status}`;
    }
  }

  private async http(url: string, init: FetchInitLike): Promise<HttpResult> {
    const controller = new AbortController();
    this.activeControllers.add(controller);
    const timer = (this.env.setTimeout ?? globalThis.setTimeout)(
      () => controller.abort(),
      WORKSPACE_REQUEST_TIMEOUT_MS,
    );
    try {
      const response = await this.env.fetch(url, { ...init, signal: controller.signal });
      let body: unknown;
      try {
        body = await response.json();
      } catch {
        body = null;
      }
      return { ok: response.ok, status: response.status, body };
    } finally {
      (this.env.clearTimeout ?? globalThis.clearTimeout)(timer as ReturnType<typeof setTimeout>);
      this.activeControllers.delete(controller);
    }
  }

  private noteFailure(reason: string): void {
    this.failures += 1;
    this.lastError = reason;
    if (this.failures >= WORKSPACE_FAILURE_THRESHOLD) {
      this.link = "disconnected";
      this.log("caMode.workspace.transport-failures", { failures: this.failures, reason });
    }
  }

  private schedulePoll(delay: number): void {
    if (this.stopped) return;
    this.stopPoll();
    this.pollDelay = delay;
    const setIntervalFn =
      this.env.setInterval ?? ((callback: () => void, ms: number) => setInterval(callback, ms));
    this.timer = setIntervalFn(() => {
      void this.poll();
    }, delay);
  }

  private stopPoll(): void {
    if (this.timer !== null) {
      (
        this.env.clearInterval ??
        ((handle: unknown) => clearInterval(handle as ReturnType<typeof setInterval>))
      )(this.timer);
    }
    this.timer = null;
  }

  private setPollInterval(delay: number): void {
    if (this.pollDelay === delay) return;
    this.schedulePoll(delay);
  }

  private log(event: string, data?: Record<string, unknown>): void {
    this.env.log?.(event, data);
  }
}

/** Compare two paths well enough to detect an unchanged directory across hosts. */
function samePathText(left: string | null, right: string): boolean {
  if (left === null) return false;
  const normalize = (value: string): string => value.replaceAll("\\", "/").replace(/\/+$/u, "");
  const a = normalize(left);
  const b = normalize(right);
  if (a === b) return true;
  const windowsPath = /^[A-Za-z]:\//u.test(a) || /^[A-Za-z]:\//u.test(b);
  return windowsPath && a.toLowerCase() === b.toLowerCase();
}

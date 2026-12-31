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
  type HostFenceResponse,
  type HostFenceStamp,
  type HostSetResult,
  type HostStatus,
  parseHostFenceResponse,
  parseHostSetResult,
  parseHostStatus,
  parseWorkspaceState,
  WORKSPACE_ACK_SOURCE,
  type WorkspaceAckPayload,
  type WorkspaceAckStatus,
  type WorkspaceFencePurpose,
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
  readonly sessionObservedUrl?: string;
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
  readonly lastFence: WorkspaceFenceResult | null;
}

type HttpResult = { readonly ok: boolean; readonly status: number; readonly body: unknown };

export type WorkspaceFenceOutcome =
  "ACCEPTED" | "SUPERSEDED_BY_NEWER" | "UNSUPPORTED" | "CONFLICT" | "RETRYABLE_FAILURE";

export interface WorkspaceFenceResult {
  readonly outcome: WorkspaceFenceOutcome;
  readonly sessionId: string;
  readonly revision: number | null;
  readonly reason: string | null;
  readonly retryable: boolean;
}

interface SessionManualState {
  manualBlocked: boolean;
  manualReason: string | null;
  manualBlockEpoch: number | null;
}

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
  private readonly inFlightFences = new Map<string, Promise<WorkspaceFenceResult>>();
  private readonly settledFenceKeys = new Set<string>();
  private readonly fenceFailureCounts = new Map<string, number>();
  private readonly sessionManualStates = new Map<string, SessionManualState>();
  private lastSentSignature: string | null = null;
  private previousSessionId: string | null = null;
  private lastReportedSessionId: string | null = null;
  private readonly inFlightSessionReports = new Set<string>();
  private lastResumeEpoch: number | null = null;
  private lastInstanceId: string | null = null;
  private lastBridgeGeneration: string | null = null;
  private lastError: string | null = null;
  private lastAckStatus: WorkspaceAckStatus | null = null;
  private lastFence: WorkspaceFenceResult | null = null;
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
      manualBlocked: this.diagnosticsManualBlocked(),
      manualReason: this.diagnosticsManualReason(),
      sessionId: this.previousSessionId,
      lastFence: this.lastFence,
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
    // Session observation is independent of the Workspace state endpoint. Send
    // it before the state read so a missing/slow Workspace route cannot delay
    // confirmation of the DSH Session selected by the resume URL.
    let currentSessionId = this.observeCurrentSession();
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
    currentSessionId = this.observeCurrentSession();
    this.resetForState(state, currentSessionId);

    // Leaving a Session must fence it before touching the new Session. The
    // old identity stays in previousSessionId until that fence is settled;
    // failures are retried on later polls and suppress every ACK meanwhile.
    let switched = false;
    if (this.previousSessionId !== null && this.previousSessionId !== currentSessionId) {
      const fence = await this.fenceHost(state, this.previousSessionId, "session-switch");
      if (this.stopped || !this.isStateCurrent(state)) return;
      if (!isSettledFence(fence)) return;
      if (currentSessionId !== null) {
        this.previousSessionId = currentSessionId;
        switched = true;
      }
    } else if (this.previousSessionId === null && currentSessionId !== null) {
      this.previousSessionId = currentSessionId;
    }

    if (currentSessionId === null) {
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
      const fence = await this.fenceHost(state, currentSessionId);
      if (this.stopped || !this.isStateCurrent(state)) return;
      if (!isSettledFence(fence)) return;
    }

    const status = await this.readHostStatus(currentSessionId);
    if (this.stopped || !this.isStateCurrent(state) || !this.isSessionCurrent(currentSessionId)) {
      return;
    }
    if (status === "unavailable") {
      await this.sendAck(
        buildAck({
          state,
          status: "unsupported",
          sessionId: currentSessionId,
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
          sessionId: currentSessionId,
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
          sessionId: currentSessionId,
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
          sessionId: currentSessionId,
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
    const manualState = this.manualStateFor(currentSessionId);
    if (
      switched &&
      !state.manual &&
      state.apply &&
      state.targetPath !== null &&
      !samePathText(status.cwd, state.targetPath)
    ) {
      // The user opened a different DSH Session whose directory is not the
      // VS Code workspace. Treat that as a manual workspace choice.
      manualState.manualBlocked = true;
      manualState.manualReason = "session-switched";
    }
    if (state.manual) {
      await this.sendAck(
        buildAck({
          state,
          status: "manual",
          sessionId: currentSessionId,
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
      manualState.manualBlockEpoch = null;
    } else if (state.apply) {
      if (manualState.manualBlockEpoch === null) manualState.manualBlockEpoch = state.resumeEpoch;
      if (state.resumeEpoch <= manualState.manualBlockEpoch) {
        manualState.manualBlocked = true;
        manualState.manualReason = "external-cwd-change";
      } else {
        // C published a new resume epoch after the manual choice: the user asked
        // to follow again, so the Host set route may clear its external marker.
        manualState.manualBlocked = false;
        manualState.manualReason = null;
      }
    }
    if (manualState.manualBlocked) {
      await this.sendAck(
        buildAck({
          state,
          status: "manual",
          sessionId: currentSessionId,
          cwd: status.cwd,
          targetPath: state.targetPath,
          external: status.external ?? { cwd: status.cwd ?? "", at: this.now() },
          verified: false,
          reason: manualState.manualReason ?? "dsh-manual-override",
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
          sessionId: currentSessionId,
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
    const applyKey = `${currentSessionId}:${this.stateKey(state)}`;
    if (this.inFlightApplyKeys.has(applyKey)) return;
    this.inFlightApplyKeys.add(applyKey);
    try {
      const applied = await this.applyTarget(state, currentSessionId, targetPath);
      if (this.stopped) return;
      await this.acknowledgeApplyResult(state, status, currentSessionId, targetPath, applied);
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
    if (this.isStateCurrent(state) && this.isSessionCurrent(sessionId)) {
      const manualState = this.sessionManualStates.get(sessionId);
      if (manualState !== undefined) manualState.manualBlockEpoch = null;
    }
  }

  private resetForState(state: WorkspaceState, sessionId: string | null): void {
    if (this.lastInstanceId !== state.instanceId) {
      this.lastInstanceId = state.instanceId;
      this.lastBridgeGeneration = state.bridgeGeneration;
      this.previousSessionId = null;
      this.sessionManualStates.clear();
      this.lastResumeEpoch = state.resumeEpoch;
      this.lastSentSignature = null;
      this.lastAckStatus = null;
      return;
    }
    const manualSessionId = sessionId ?? this.previousSessionId;
    const manualState =
      manualSessionId === null ? undefined : this.sessionManualStates.get(manualSessionId);
    if (this.lastBridgeGeneration !== state.bridgeGeneration) {
      // The C Extension Host reloaded. Its resume counter restarted while the
      // DSH page kept the user's manual choice: keep the block, rebase the
      // counter, and make the next real "follow again" action able to clear it.
      this.lastBridgeGeneration = state.bridgeGeneration;
      if (manualState !== undefined && manualState.manualBlockEpoch !== null) {
        manualState.manualBlockEpoch = Math.min(manualState.manualBlockEpoch, state.resumeEpoch);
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
      if (manualState !== undefined) {
        manualState.manualBlocked = false;
        manualState.manualReason = null;
      }
      // Do not clear previousSessionId here: an unresolved switch fence must
      // keep protecting the old Session across a C state update.
    } else if (state.resumeEpoch < this.lastResumeEpoch) {
      // C's state owner restarted (for example an Extension Host reload) and
      // its in-memory counter starts at zero. Do not mistake that reset for an
      // explicit resume: keep the manual block until the user actually resumes.
      this.lastResumeEpoch = state.resumeEpoch;
      if (manualState !== undefined && manualState.manualBlockEpoch !== null) {
        manualState.manualBlockEpoch = Math.min(manualState.manualBlockEpoch, state.resumeEpoch);
      }
    }
  }

  private manualStateFor(sessionId: string): SessionManualState {
    const existing = this.sessionManualStates.get(sessionId);
    if (existing !== undefined) return existing;
    const created: SessionManualState = {
      manualBlocked: false,
      manualReason: null,
      manualBlockEpoch: null,
    };
    this.sessionManualStates.set(sessionId, created);
    return created;
  }

  private diagnosticsManualBlocked(): boolean {
    const sessionId = this.env.getCurrentSessionId() ?? this.previousSessionId;
    if (sessionId === null) return false;
    return this.sessionManualStates.get(sessionId)?.manualBlocked ?? false;
  }

  private diagnosticsManualReason(): string | null {
    const sessionId = this.env.getCurrentSessionId() ?? this.previousSessionId;
    if (sessionId === null) return null;
    return this.sessionManualStates.get(sessionId)?.manualReason ?? null;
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

  private isSessionCurrent(sessionId: string | null): boolean {
    return this.env.getCurrentSessionId() === sessionId;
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
   * in-flight native set before it can commit. A failure is never cached: the
   * next poll retries it and callers withhold ACKs until the fence is settled.
   */
  private async fenceHost(
    state: WorkspaceState | null,
    sessionId: string,
    purpose: WorkspaceFencePurpose = "state",
  ): Promise<WorkspaceFenceResult> {
    if (this.stopped || state === null) {
      return {
        outcome: "RETRYABLE_FAILURE",
        sessionId,
        revision: state?.revision ?? null,
        reason: this.stopped ? "stopped" : "no-state",
        retryable: !this.stopped,
      };
    }
    const key = `${sessionId}:${purpose}:${this.stateKey(state)}`;
    if (this.settledFenceKeys.has(key)) {
      return {
        outcome: "ACCEPTED",
        sessionId,
        revision: state.revision,
        reason: "already-settled",
        retryable: false,
      };
    }
    const existing = this.inFlightFences.get(key);
    if (existing !== undefined) return existing;
    const promise = this.performFence(state, sessionId, purpose, key);
    this.inFlightFences.set(key, promise);
    try {
      return await promise;
    } finally {
      if (this.inFlightFences.get(key) === promise) this.inFlightFences.delete(key);
    }
  }

  private async performFence(
    state: WorkspaceState,
    sessionId: string,
    purpose: WorkspaceFencePurpose,
    key: string,
  ): Promise<WorkspaceFenceResult> {
    let result: WorkspaceFenceResult;
    try {
      const response = await this.http(this.env.hostFenceUrl, {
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
          purpose,
        }),
      });
      result = this.classifyFenceResponse(response, state, sessionId);
    } catch (error) {
      result = {
        outcome: "RETRYABLE_FAILURE",
        sessionId,
        revision: state.revision,
        reason: error instanceof Error ? error.message : String(error),
        retryable: true,
      };
    }
    const previousFailures = this.fenceFailureCounts.get(key) ?? 0;
    if (isSettledFence(result)) {
      this.settledFenceKeys.add(key);
      this.fenceFailureCounts.delete(key);
      if (this.lastError?.startsWith("fence-") === true) this.lastError = null;
      this.log("caMode.workspace.fence-confirmed", {
        sessionId,
        revision: state.revision,
        purpose,
        outcome: result.outcome,
        reason: result.reason,
        retried: previousFailures > 0,
        attempts: previousFailures + 1,
      });
    } else {
      const attempts = previousFailures + 1;
      this.fenceFailureCounts.set(key, attempts);
      this.lastError = `fence-${result.outcome.toLowerCase()}:${result.reason ?? "unknown"}`;
      this.log("caMode.workspace.fence-failed", {
        sessionId,
        revision: state.revision,
        purpose,
        outcome: result.outcome,
        reason: result.reason,
        retryable: result.retryable,
        attempts,
      });
    }
    this.lastFence = result;
    return result;
  }

  private classifyFenceResponse(
    response: HttpResult,
    state: WorkspaceState,
    sessionId: string,
  ): WorkspaceFenceResult {
    const failed = (
      outcome: WorkspaceFenceOutcome,
      reason: string,
      retryable = true,
    ): WorkspaceFenceResult => ({
      outcome,
      sessionId,
      revision: state.revision,
      reason,
      retryable,
    });
    const matchesIdentity = (parsed: HostFenceResponse): boolean =>
      parsed.sessionId === sessionId &&
      parsed.instanceId === state.instanceId &&
      parsed.bridgeGeneration === state.bridgeGeneration &&
      parsed.revision === state.revision &&
      parsed.revisionIssuedAt === state.revisionIssuedAt &&
      parsed.ackToken === state.ackToken;
    if (response.ok) {
      const parsed = parseHostFenceResponse(response.body);
      if (parsed === null) return failed("CONFLICT", "fence-response-invalid");
      if (parsed.ok && parsed.supported && matchesIdentity(parsed)) {
        return {
          outcome: "ACCEPTED",
          sessionId,
          revision: state.revision,
          reason: "host-accepted",
          retryable: false,
        };
      }
      return failed("CONFLICT", "fence-response-mismatch");
    }
    const parsed = parseHostFenceResponse(response.body);
    if (response.status === 404) {
      return failed("UNSUPPORTED", "host-fence-route-missing");
    }
    if (response.status === 400) {
      return failed("CONFLICT", parsed?.error ?? "bad-request");
    }
    if (response.status === 409) {
      const error = parsed?.error ?? null;
      if (error === "stale-revision") {
        const latest = parsed?.latest ?? null;
        if (latest !== null && fenceStampSupersedes(latest, state)) {
          return {
            outcome: "SUPERSEDED_BY_NEWER",
            sessionId,
            revision: state.revision,
            reason: "stale-revision",
            retryable: false,
          };
        }
        return failed("CONFLICT", "stale-revision-unverified");
      }
      return failed("CONFLICT", error ?? "revision-conflict");
    }
    if (response.status === 501) {
      if (parsed === null) return failed("CONFLICT", "fence-response-invalid");
      if (
        parsed.ok === false &&
        parsed.supported === false &&
        parsed.settled === true &&
        matchesIdentity(parsed)
      ) {
        // The Host has no native working-directory service, but it advanced
        // this Session's request state and confirmed that no older operation
        // is outstanding. That explicit proof is the only way UNSUPPORTED may
        // settle the fence; a generic 404/4xx or a foreign 501 must not.
        return {
          outcome: "UNSUPPORTED",
          sessionId,
          revision: state.revision,
          reason: parsed.reason ?? parsed.error ?? "dsh-working-directory-unsupported",
          retryable: false,
        };
      }
      return failed(
        "CONFLICT",
        parsed.settled ? "fence-response-mismatch" : "fence-unsupported-unsettled",
      );
    }
    if (response.status === 503 || response.status >= 500) {
      return failed("RETRYABLE_FAILURE", `host-fence-http-${response.status}`);
    }
    return failed("CONFLICT", parsed?.error ?? `host-fence-http-${response.status}`);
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

  /**
   * Report the DSH main-view Session as soon as its store exposes it. This is
   * deliberately fire-and-forget: Session restore confirmation must not wait
   * for workingDirectory.set or the Workspace read-back ACK.
   */
  private observeCurrentSession(): string | null {
    const sessionId = this.env.getCurrentSessionId();
    if (sessionId === null) this.lastReportedSessionId = null;
    else this.notifySessionObserved(sessionId);
    return sessionId;
  }

  private notifySessionObserved(sessionId: string): void {
    const url = this.env.sessionObservedUrl;
    if (
      url === undefined ||
      url === "" ||
      this.stopped ||
      this.lastReportedSessionId === sessionId ||
      this.inFlightSessionReports.has(sessionId)
    ) {
      return;
    }
    this.inFlightSessionReports.add(sessionId);
    void this.http(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ source: WORKSPACE_ACK_SOURCE, sessionId }),
    })
      .then((result) => {
        if (result.ok && this.env.getCurrentSessionId() === sessionId) {
          this.lastReportedSessionId = sessionId;
          this.log("caMode.session.observed", { status: result.status });
        } else if (!result.ok) {
          this.log("caMode.session.observe-failed", { status: result.status });
        }
      })
      .catch((error: unknown) => {
        this.log("caMode.session.observe-failed", {
          reason: error instanceof Error ? error.message : String(error),
        });
      })
      .finally(() => this.inFlightSessionReports.delete(sessionId));
  }

  private async sendAck(ack: WorkspaceAckPayload): Promise<void> {
    // Never let an older poll acknowledge a revision that a newer poll (or a
    // bridge reconnect) has already superseded. `ack` carries the revision it
    // was built from, so its identity is enough to reject it here.
    if (this.link !== "managed" || !this.isAckCurrent(ack)) return;
    // An old Session's result must never acknowledge on behalf of the Session
    // the user has switched to (or while no Session is selected).
    if (!this.isSessionCurrent(ack.sessionId)) return;
    if (ack.status !== "applied" && ack.status !== "already-matched" && ack.sessionId !== null) {
      // Every C state that does not apply through the set route still advances
      // Host's revision fence so an older native set cannot commit after it.
      const state = this.observedState;
      if (state === null) return;
      const fence = await this.fenceHost(state, ack.sessionId);
      if (!isSettledFence(fence)) return;
    }
    if (
      this.link !== "managed" ||
      !this.isAckCurrent(ack) ||
      !this.isSessionCurrent(ack.sessionId)
    ) {
      return;
    }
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

function isSettledFence(result: WorkspaceFenceResult): boolean {
  return (
    result.outcome === "ACCEPTED" ||
    result.outcome === "SUPERSEDED_BY_NEWER" ||
    (result.outcome === "UNSUPPORTED" && !result.retryable)
  );
}

/**
 * Verify the Host's reported latest stamp really supersedes this state before
 * accepting a 409 stale response. This mirrors the Host's revision ordering
 * across C lifetimes instead of treating every conflict as success.
 */
function fenceStampSupersedes(latest: HostFenceStamp, state: WorkspaceState): boolean {
  const sameLifetime =
    latest.instanceId === state.instanceId && latest.bridgeGeneration === state.bridgeGeneration;
  if (sameLifetime) {
    if (latest.revision > state.revision) return true;
    if (latest.revision < state.revision) {
      return latest.revisionIssuedAt >= state.revisionIssuedAt;
    }
    return false;
  }
  return latest.revisionIssuedAt >= state.revisionIssuedAt;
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

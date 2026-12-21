/**
 * Browser-side managed runtime.
 *
 * The runtime is deliberately environment-injected: the real client plugin passes
 * the DSH theme service, `document.body.style`, `fetch` and timers, while tests
 * pass fakes. It never touches the DOM directly, so every lifecycle rule below is
 * unit-testable without a browser.
 *
 * Lifecycle rules:
 *
 *  1. **Standalone is the default.** Activation applies the brand layer before
 *     any network call. A page that is not framed by the C-line bridge never
 *     becomes managed.
 *  2. **Managed is discovered, not configured.** A 200 from the bridge state
 *     route enters managed mode; 503 means the bridge is alive but C has no
 *     captured appearance yet. A 404 is retried with a slower discovery interval
 *     instead of disabling synchronisation until reload, so a bridge restart
 *     recovers. Standalone pages (no bridge prefix) never poll.
 *  3. **One layer, replace not stack.** Every managed revision replaces B's own
 *     override layer, so repeated pushes cannot pile up partial palettes.
 *  4. **Revisions are idempotent and ordered.** A revision at or below the last
 *     applied one is ignored, except that an unacknowledged revision re-posts
 *     the exact acknowledgement that was built when it was applied.
 *  5. **Owned writes are restored.** Typography variables and the colour-scheme
 *     preference are snapshotted before the first write and restored when the
 *     role/preference is no longer managed or the plugin disposes. A property
 *     whose inline value no longer equals B's last write has been taken over by
 *     the presenter or the user; B releases it without overwriting that value.
 *  6. **Manual choices win.** A user change to the DSH preference or to DSH's
 *     durable font settings marks that aspect `overridden`; automatic following
 *     stops for it until C publishes a new `resumeEpoch`.
 *  7. **Only observed results are acknowledged.** `applied` requires the DSH
 *     preference read-back to match the requested scheme; a missing or no-op
 *     `setTheme` is reported as a partial application, never as applied.
 */

import type { TokenMap } from "./contract.js";
import {
  buildAck,
  type FontClamp,
  MANAGED_LAYER_SOURCE,
  MANAGED_STATUS,
  type ManagedAck,
  type ManagedState,
  type ManagedStatus,
  parseManagedState,
  planTypography,
  preferenceFor,
  resolvedStandaloneTokens,
  resolveManagedTokens,
  type TypographyReport,
} from "./managed.js";

/** Default poll interval; one cheap same-origin JSON request. */
export const MANAGED_POLL_INTERVAL_MS = 1200;
/** A request that takes longer than this is abandoned; the next poll retries. */
export const MANAGED_REQUEST_TIMEOUT_MS = 4000;
/** An acknowledgement that takes longer than this is abandoned. */
export const MANAGED_ACK_TIMEOUT_MS = 3000;
/** Consecutive failures before the runtime reports a disconnected state. */
export const MANAGED_FAILURE_THRESHOLD = 3;
/** Consecutive 404s before a bridge-prefixed page falls back to standalone. */
export const MANAGED_ABSENT_THRESHOLD = 3;
/** Slow re-discovery interval after the bridge route disappeared. */
export const MANAGED_REDISCOVERY_INTERVAL_MS = 5000;

/** The subset of `ThemeSnapshot` this runtime reads. */
export interface ThemeSnapshotLike {
  readonly preference?: string;
  readonly fontSizes?: Readonly<Record<string, number>>;
  readonly fontFamilies?: Readonly<Record<string, string>>;
}

/** The subset of the official DSH theme service this runtime uses. */
export interface ManagedThemeService {
  overrideTokens(source: string, tokens: TokenMap): () => void;
  getTheme(): ThemeSnapshotLike;
  setTheme?(id: string): void;
}

/** Inline custom-property storage of one document element (`body.style`). */
export interface ManagedStyle {
  getPropertyValue(name: string): string;
  getPropertyPriority(name: string): string;
  setProperty(name: string, value: string, priority?: string): void;
  removeProperty(name: string): void;
}

/** One HTTP response, narrowed to what the runtime consumes. */
export interface ManagedFetchResponse {
  readonly ok: boolean;
  readonly status: number;
  json(): Promise<unknown>;
}

export interface ManagedRuntimeEnvironment {
  readonly theme: ManagedThemeService;
  readonly bodyStyle: ManagedStyle | null;
  /**
   * Same-origin bridge state route. Empty means "not served through the C-line
   * bridge", so no managed discovery is attempted.
   */
  readonly stateUrl: string;
  readonly ackUrl: string;
  readonly fetch: (url: string, init: Record<string, unknown>) => Promise<ManagedFetchResponse>;
  readonly now?: () => number;
  readonly setTimeout?: (callback: () => void, ms: number) => unknown;
  readonly clearTimeout?: (handle: unknown) => void;
  readonly setInterval?: (callback: () => void, ms: number) => unknown;
  readonly clearInterval?: (handle: unknown) => void;
  readonly log?: (event: string, data?: Record<string, unknown>) => void;
  readonly pluginVersion: string;
  /** Subscribe to `theme/change`; returns an unsubscribe function when supported. */
  readonly onThemeChange?: (listener: () => void) => (() => void) | undefined;
}

/** Snapshot of one owned inline property. */
interface OwnedProperty {
  existed: boolean;
  value: string;
  priority: string;
}

/** The observed result of one applied revision, reused by every ack retry. */
interface AppliedEvidence {
  state: ManagedState;
  status: ManagedStatus;
  tokenCount: number;
  dropped: readonly string[];
  typography: TypographyReport;
  errors: readonly string[];
}

/** Link state: standalone pages, healthy managed sync, retrying and given-up. */
export type ManagedLink = "standalone" | "managed" | "reconnecting" | "disconnected";

/** Runtime diagnostics exposed to tests and the optional debug marker. */
export interface ManagedRuntimeStatus {
  mode: "standalone" | "managed";
  link: ManagedLink;
  enabled: boolean;
  revision: number;
  instanceId: string | null;
  lastStatus: ManagedStatus | null;
  lastError: string | null;
  transportFailures: number;
  absentResponses: number;
  preferenceOverridden: boolean;
  typographyOverridden: boolean;
  ownedVariables: number;
  clamped: readonly FontClamp[];
  tokensApplied: number;
}

/** One state request outcome; the body is read inside the timeout window. */
type StateOutcome =
  | { kind: "state"; status: number; payload: unknown }
  | { kind: "status"; status: number }
  | { kind: "failure"; reason: string };

/** The browser-half managed controller. */
export class ManagedRuntime {
  private readonly env: ManagedRuntimeEnvironment;
  private layerDispose: (() => void) | null = null;
  private owned = new Map<string, OwnedProperty>();
  private lastWritten = new Map<string, string>();
  private pollTimer: unknown = null;
  private pollDelay = MANAGED_POLL_INTERVAL_MS;
  private unsubscribeTheme: (() => void) | null = null;
  private stopped = false;
  private managed = false;
  private link: ManagedLink = "standalone";
  private enabled = true;
  private revision = 0;
  private instanceId: string | null = null;
  private resumeEpoch = -1;
  private lastStatus: ManagedStatus | null = null;
  private lastError: string | null = null;
  private transportFailures = 0;
  private absentStreak = 0;
  private preferenceOverridden = false;
  private typographyOverridden = false;
  private preferenceBaseline: string | null = null;
  private preferenceBaselineCaptured = false;
  private appliedPreference: string | null = null;
  private fontBaseline: {
    fontSizes: Readonly<Record<string, number>> | null;
    fontFamilies: Readonly<Record<string, string>> | null;
  } | null = null;
  private writingPreference = false;
  private clamped: readonly FontClamp[] = [];
  private tokensApplied = 0;
  private lastState: ManagedState | null = null;
  private appliedEvidence: AppliedEvidence | null = null;
  private lastAckPayload: ManagedAck | null = null;
  private ackDelivered = false;
  private inFlight = false;
  private inFlightController: AbortController | null = null;
  private ackInFlight = false;
  private queuedAck: ManagedAck | null = null;
  private ackController: AbortController | null = null;

  constructor(environment: ManagedRuntimeEnvironment) {
    this.env = environment;
  }

  /** Apply the standalone layer and begin managed discovery. */
  start(): () => void {
    this.applyStandaloneLayer();
    this.unsubscribeTheme = this.env.onThemeChange?.(() => this.handleThemeChange()) ?? null;
    if (this.env.stateUrl !== "") {
      this.schedulePoll(MANAGED_POLL_INTERVAL_MS);
      void this.poll();
    }
    return () => this.dispose();
  }

  /** Stop polling, restore owned writes and remove B's layer. */
  dispose(): void {
    if (this.stopped) return;
    this.stopped = true;
    this.stopPoll();
    try {
      this.unsubscribeTheme?.();
    } catch {
      // listener disposal is best effort
    }
    this.unsubscribeTheme = null;
    // Stop an in-flight state/ack request; the post-await `stopped` checks then
    // discard whatever it would have installed.
    try {
      this.inFlightController?.abort();
    } catch {
      // Abort is best effort.
    }
    try {
      this.ackController?.abort();
    } catch {
      // Abort is best effort.
    }
    this.inFlightController = null;
    this.ackController = null;
    this.queuedAck = null;
    this.clearManagedWrites();
    this.clearLayer();
    this.managed = false;
    this.link = "standalone";
    this.appliedEvidence = null;
    this.lastAckPayload = null;
  }

  /** Current diagnostics (no credentials, no raw colours). */
  status(): ManagedRuntimeStatus {
    return {
      mode: this.managed ? "managed" : "standalone",
      link: this.link,
      enabled: this.enabled,
      revision: this.revision,
      instanceId: this.instanceId,
      lastStatus: this.lastStatus,
      lastError: this.lastError,
      transportFailures: this.transportFailures,
      absentResponses: this.absentStreak,
      preferenceOverridden: this.preferenceOverridden,
      typographyOverridden: this.typographyOverridden,
      ownedVariables: this.owned.size,
      clamped: this.clamped,
      tokensApplied: this.tokensApplied,
    };
  }

  // ------------------------------------------------------------------ network

  private schedulePoll(delay: number): void {
    const setIntervalFn = this.env.setInterval;
    if (setIntervalFn === undefined || this.stopped) return;
    this.stopPoll();
    this.pollDelay = delay;
    this.pollTimer = setIntervalFn(() => {
      void this.poll();
    }, delay);
  }

  private stopPoll(): void {
    if (this.pollTimer !== null && this.env.clearInterval !== undefined) {
      this.env.clearInterval(this.pollTimer);
    }
    this.pollTimer = null;
  }

  /** Change the discovery cadence; a no-op when the interval already matches. */
  private setPollInterval(delay: number): void {
    if (this.pollDelay === delay) return;
    this.schedulePoll(delay);
  }

  /** Fetch and apply the current managed revision once. Never throws. */
  async poll(): Promise<void> {
    if (this.stopped || this.env.stateUrl === "" || this.inFlight) return;
    this.inFlight = true;
    try {
      // The in-flight guard covers the full cycle: request, body read and apply.
      // A new poll can therefore never overlap a slow JSON body with an apply.
      const outcome = await this.fetchState();
      if (this.stopped) return;
      if (outcome.kind === "failure") {
        this.noteTransportFailure(outcome.reason);
        return;
      }
      if (outcome.status === 404) {
        this.noteAbsent();
        return;
      }
      if (outcome.status === 503) {
        // The bridge is alive but C has no captured VS Code appearance yet.
        this.noteReachable();
        return;
      }
      if (outcome.kind !== "state") {
        this.noteTransportFailure(`http-${outcome.status}`);
        return;
      }
      this.noteReachable();
      this.lastError = null;
      const parsed = parseManagedState(outcome.payload);
      if (!parsed.ok) {
        // Fail closed: an invalid revision must not touch the applied theme.
        this.lastError = `invalid-state:${parsed.reason}`;
        this.log("managed.state.invalid", { reason: parsed.reason });
        return;
      }
      this.applyState(parsed.state);
    } finally {
      this.inFlight = false;
    }
  }

  /**
   * Fetch one state response, reading the JSON body inside the timeout window.
   *
   * The in-flight guard plus this timeout bound managed discovery to one request
   * at a time, so a wedged bridge cannot stack requests or leave a half-read
   * response racing the next revision.
   */
  private async fetchState(): Promise<StateOutcome> {
    const timeout = this.beginTimeout(MANAGED_REQUEST_TIMEOUT_MS);
    this.inFlightController = timeout.controller;
    try {
      const response = await this.env.fetch(this.env.stateUrl, {
        method: "GET",
        cache: "no-store",
        credentials: "same-origin",
        headers: { accept: "application/json" },
        ...(timeout.controller === null ? {} : { signal: timeout.controller.signal }),
      });
      if (!response.ok) return { kind: "status", status: response.status };
      const payload = await response.json();
      return { kind: "state", status: response.status, payload };
    } catch (error) {
      return {
        kind: "failure",
        reason: timeout.timedOut() ? "request-timeout" : errorText(error),
      };
    } finally {
      timeout.finish();
      this.inFlightController = null;
    }
  }

  /**
   * Arm the per-request abort timer.
   *
   * A runtime without `AbortController`/timer support keeps the historical
   * unbounded request, but the in-flight guard still prevents overlap.
   */
  private beginTimeout(ms: number): {
    controller: AbortController | null;
    timedOut: () => boolean;
    finish: () => void;
  } {
    const Abort =
      typeof globalThis.AbortController === "function" ? globalThis.AbortController : null;
    if (Abort === null || this.env.setTimeout === undefined) {
      return { controller: null, timedOut: () => false, finish: () => {} };
    }
    const controller = new Abort();
    let timedOut = false;
    const timer = this.env.setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, ms);
    return {
      controller,
      timedOut: () => timedOut,
      finish: () => {
        if (this.env.clearTimeout !== undefined) this.env.clearTimeout(timer);
      },
    };
  }

  private noteReachable(): void {
    this.transportFailures = 0;
    this.absentStreak = 0;
    this.link = this.managed ? "managed" : "reconnecting";
    this.setPollInterval(MANAGED_POLL_INTERVAL_MS);
  }

  private noteAbsent(): void {
    this.absentStreak += 1;
    this.lastError = "http-404";
    if (!this.managed) {
      // A bridge-prefixed page whose route is missing is not managed. Keep a slow
      // discovery poll so a bridge that starts later is picked up without reload.
      this.link = "standalone";
      if (this.absentStreak >= MANAGED_ABSENT_THRESHOLD) {
        this.log("managed.state.absent", { managed: false, attempts: this.absentStreak });
        // Leave managed writes once; later 404s stay in the slow discovery loop
        // without re-creating the standalone layer on every attempt.
        if (this.absentStreak === MANAGED_ABSENT_THRESHOLD) this.enterStandalone();
        this.setPollInterval(MANAGED_REDISCOVERY_INTERVAL_MS);
      }
      return;
    }
    this.link = this.absentStreak >= MANAGED_ABSENT_THRESHOLD ? "disconnected" : "reconnecting";
    if (this.absentStreak === MANAGED_ABSENT_THRESHOLD) {
      this.log("managed.state.absent", { managed: true, attempts: this.absentStreak });
      this.setPollInterval(MANAGED_REDISCOVERY_INTERVAL_MS);
    }
  }

  private noteTransportFailure(reason: string): void {
    this.transportFailures += 1;
    this.lastError = reason;
    this.link =
      this.transportFailures >= MANAGED_FAILURE_THRESHOLD ? "disconnected" : "reconnecting";
    if (this.transportFailures === MANAGED_FAILURE_THRESHOLD) {
      this.log("managed.transport.failing", { failures: this.transportFailures, reason });
    }
  }

  /**
   * Post one acknowledgement with a timeout and a single in-flight request.
   *
   * Acks are diagnostic: a failed post must not break the Chat or block a newer
   * revision. Only the newest queued ack is sent, so retries can never reorder or
   * pile up. The full payload (token, typography, dropped tokens, errors and
   * override flags) is reused verbatim by retries.
   */
  private queueAck(ack: ManagedAck): void {
    this.lastAckPayload = ack;
    this.queuedAck = ack;
    void this.flushAcks();
  }

  private async flushAcks(): Promise<void> {
    if (this.ackInFlight) return;
    this.ackInFlight = true;
    try {
      while (this.queuedAck !== null && !this.stopped) {
        const ack = this.queuedAck;
        this.queuedAck = null;
        const delivered = await this.postAck(ack);
        // Only the newest payload may mark delivery: an older in-flight ack that
        // lands after an override was queued must not suppress the retry of the
        // newer evidence.
        if (
          delivered &&
          !this.stopped &&
          this.revision === ack.revision &&
          this.lastAckPayload === ack
        ) {
          this.ackDelivered = true;
        }
      }
    } finally {
      this.ackInFlight = false;
      // The queued ack may have arrived after the loop condition was checked.
      if (this.queuedAck !== null && !this.stopped) void this.flushAcks();
    }
  }

  private async postAck(ack: ManagedAck): Promise<boolean> {
    if (this.env.ackUrl === "") return false;
    const timeout = this.beginTimeout(MANAGED_ACK_TIMEOUT_MS);
    this.ackController = timeout.controller;
    try {
      const response = await this.env.fetch(this.env.ackUrl, {
        method: "POST",
        cache: "no-store",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(ack),
        ...(timeout.controller === null ? {} : { signal: timeout.controller.signal }),
      });
      if (!response.ok) {
        this.log("managed.ack.refused", { status: response.status });
        return false;
      }
      return true;
    } catch (error) {
      // The ack is diagnostic; a failed post must not break the Chat.
      this.log("managed.ack.failed", {
        error: timeout.timedOut() ? "request-timeout" : errorText(error),
      });
      return false;
    } finally {
      timeout.finish();
      if (this.ackController === timeout.controller) this.ackController = null;
    }
  }

  // ------------------------------------------------------------------- apply

  /** Apply one validated managed revision. */
  applyState(state: ManagedState): void {
    if (this.stopped) return;
    if (state.revision < this.revision) return;
    if (state.revision === this.revision) {
      // Already applied. If the bridge never accepted the ack, re-post the exact
      // recorded payload on this poll instead of re-applying the appearance.
      if (!this.ackDelivered) this.repostAck();
      return;
    }
    this.managed = true;
    this.link = "managed";
    this.enabled = state.enabled;
    this.instanceId = state.instanceId;
    this.revision = state.revision;
    this.lastState = state;

    if (!state.enabled) {
      this.clearManagedWrites();
      this.applyStandaloneLayer();
      // Still a managed context: C owns the channel, sync is just off. Keeping
      // `managed` set makes the link state and later polls consistent.
      this.managed = true;
      this.link = "managed";
      this.lastStatus = MANAGED_STATUS.DISABLED;
      this.ackDelivered = false;
      const evidence: AppliedEvidence = {
        state,
        status: MANAGED_STATUS.DISABLED,
        tokenCount: 0,
        dropped: [],
        typography: { applied: { sizes: [], families: [] }, restored: [], clamped: [] },
        errors: [],
      };
      this.appliedEvidence = evidence;
      this.queueAck(this.buildAckFor(evidence));
      return;
    }

    if (state.resumeEpoch > this.resumeEpoch) {
      this.resumeEpoch = state.resumeEpoch;
      this.preferenceOverridden = false;
      this.typographyOverridden = false;
      // Force the preference back onto the VS Code choice even though the
      // previous desired value may still be recorded.
      this.appliedPreference = null;
      // A resume starts a fresh baseline so only changes after it count.
      this.fontBaseline = null;
      this.captureFontBaseline();
    } else if (this.resumeEpoch < 0) {
      this.resumeEpoch = state.resumeEpoch;
    }
    this.captureBaseline();

    const failures: string[] = [];
    const preferenceErrors: string[] = [];
    let tokensApplied = 0;
    let dropped: readonly string[] = [];
    try {
      const resolution = resolveManagedTokens(state);
      dropped = resolution.dropped;
      const tokens = resolution.tokens;
      // Build the new layer before disposing the previous one so a synchronous
      // rejection leaves the last good appearance in place.
      const disposeNew = this.env.theme.overrideTokens(MANAGED_LAYER_SOURCE, tokens);
      this.clearLayer();
      this.layerDispose = disposeNew;
      tokensApplied = Object.keys(tokens).length;
    } catch (error) {
      failures.push(`tokens:${errorText(error)}`);
    }

    if (!this.preferenceOverridden) {
      const preference = this.applyPreference(state);
      if (!preference.ok) preferenceErrors.push(`preference:${preference.reason}`);
    }
    const typography = this.applyTypography(state, failures);

    this.tokensApplied = tokensApplied;
    this.clamped = typography.clamped;
    const status = this.statusFor(state, failures, preferenceErrors, dropped, typography);
    this.lastStatus = status;
    this.ackDelivered = false;
    this.lastError = failures[0] ?? preferenceErrors[0] ?? null;

    const evidence: AppliedEvidence = {
      state,
      status,
      tokenCount: tokensApplied,
      dropped,
      typography,
      errors: [...failures, ...preferenceErrors],
    };
    this.appliedEvidence = evidence;
    this.queueAck(this.buildAckFor(evidence));

    this.log("managed.applied", {
      revision: state.revision,
      status,
      tokens: tokensApplied,
      typography: {
        sizes: typography.applied.sizes.length,
        families: typography.applied.families.length,
      },
      preferenceErrors: preferenceErrors.length,
    });
  }

  private buildAckFor(evidence: AppliedEvidence): ManagedAck {
    return buildAck({
      state: evidence.state,
      status: evidence.status,
      tokenCount: evidence.tokenCount,
      dropped: evidence.dropped,
      typography: evidence.typography,
      overridden: {
        preference: this.preferenceOverridden,
        typography: this.typographyOverridden,
      },
      errors: evidence.errors,
      pluginVersion: this.env.pluginVersion,
    });
  }

  private statusFor(
    state: ManagedState,
    failures: readonly string[],
    preferenceErrors: readonly string[],
    dropped: readonly string[],
    typography: TypographyReport,
  ): ManagedStatus {
    if (failures.length > 0) return MANAGED_STATUS.FAILED;
    if (this.preferenceOverridden || this.typographyOverridden) {
      return MANAGED_STATUS.OVERRIDDEN;
    }
    // Tokens and typography may be correct while the DSH scheme did not follow
    // (missing API, a refused theme id or a no-op implementation). That is a
    // partial result, never `applied`.
    if (preferenceErrors.length > 0) return MANAGED_STATUS.PARTIAL;
    if (dropped.length > 0 || typography.clamped.length > 0) return MANAGED_STATUS.PARTIAL;
    if (state.theme.colors["editor.background"] === undefined) return MANAGED_STATUS.PARTIAL;
    return MANAGED_STATUS.APPLIED;
  }

  private applyPreference(state: ManagedState): { ok: true } | { ok: false; reason: string } {
    const setTheme = this.env.theme.setTheme;
    if (setTheme === undefined) {
      this.log("managed.preference.unavailable");
      return { ok: false, reason: "unavailable" };
    }
    const desired = preferenceFor(state);
    if (this.appliedPreference === desired) return { ok: true };
    try {
      this.writingPreference = true;
      setTheme.call(this.env.theme, desired);
    } catch (error) {
      this.log("managed.preference.failed", { error: errorText(error) });
      return { ok: false, reason: errorText(error) };
    } finally {
      this.writingPreference = false;
    }
    // Verify the service really switched. A missing/no-op/async implementation
    // must not be reported as applied.
    let current: string | null = null;
    try {
      const snapshot = this.env.theme.getTheme();
      current = typeof snapshot.preference === "string" ? snapshot.preference : null;
    } catch {
      current = null;
    }
    if (current !== desired) {
      this.log("managed.preference.not-effective", { desired, current });
      return { ok: false, reason: "not-effective" };
    }
    this.appliedPreference = desired;
    return { ok: true };
  }

  /** Snapshot the user's preference and durable font settings before first write. */
  private captureBaseline(): void {
    if (!this.preferenceBaselineCaptured) {
      try {
        const snapshot = this.env.theme.getTheme();
        if (typeof snapshot.preference === "string" && snapshot.preference !== "") {
          this.preferenceBaseline = snapshot.preference;
        }
      } catch {
        // Diagnostics only.
      }
      this.preferenceBaselineCaptured = true;
    }
    if (this.fontBaseline === null) this.captureFontBaseline();
  }

  private captureFontBaseline(): void {
    try {
      const snapshot = this.env.theme.getTheme();
      this.fontBaseline = {
        fontSizes: snapshot.fontSizes === undefined ? null : { ...snapshot.fontSizes },
        fontFamilies: snapshot.fontFamilies === undefined ? null : { ...snapshot.fontFamilies },
      };
    } catch {
      this.fontBaseline = null;
    }
  }

  private applyTypography(state: ManagedState, errors: string[]): TypographyReport {
    const report = { sizes: [] as string[], families: [] as string[] };
    const restored: string[] = [];
    const style = this.env.bodyStyle;
    if (style === null) {
      return { applied: report, restored, clamped: [] };
    }
    let plan = planTypography(state);
    if (this.typographyOverridden) {
      plan = { variables: new Map(), clamped: [], roles: [] };
    }
    const desired = plan.variables;
    // Restore owned properties no longer planned.
    for (const variable of [...this.owned.keys()]) {
      if (desired.has(variable)) continue;
      if (this.restoreOwned(style, variable)) restored.push(variable);
    }
    for (const [variable, value] of desired) {
      try {
        if (!this.owned.has(variable)) {
          this.owned.set(variable, {
            existed: style.getPropertyValue(variable) !== "",
            value: style.getPropertyValue(variable),
            priority: style.getPropertyPriority(variable),
          });
        }
        style.setProperty(variable, value);
        this.lastWritten.set(variable, value);
        if (variable.includes("font-family")) report.families.push(variable);
        else report.sizes.push(variable);
      } catch (error) {
        errors.push(`typography:${errorText(error)}`);
      }
    }
    return { applied: report, restored, clamped: plan.clamped };
  }

  /**
   * Restore one snapshot only while the inline value is still B's own write.
   *
   * If the presenter or the user changed the property after B wrote it, the
   * property has been handed over: release ownership and leave the newer value
   * untouched. This is what keeps a dispose from clobbering DSH Presenter or a
   * later user adjustment.
   */
  private restoreOwned(style: ManagedStyle, variable: string): boolean {
    const original = this.owned.get(variable);
    if (original === undefined) return false;
    const written = this.lastWritten.get(variable);
    let current: string | null = null;
    try {
      current = style.getPropertyValue(variable);
    } catch {
      current = null;
    }
    if (written !== undefined && current !== null && current !== written) {
      this.owned.delete(variable);
      this.lastWritten.delete(variable);
      this.log("managed.typography.released", { variable });
      return false;
    }
    try {
      if (original.existed) style.setProperty(variable, original.value, original.priority);
      else style.removeProperty(variable);
    } catch {
      // Restoring is best effort; the snapshot must still be released.
    }
    this.owned.delete(variable);
    this.lastWritten.delete(variable);
    return true;
  }

  // -------------------------------------------------------------- lifecycle

  private clearManagedWrites(): void {
    const style = this.env.bodyStyle;
    if (style !== null) {
      for (const variable of [...this.owned.keys()]) this.restoreOwned(style, variable);
    }
    this.restorePreference();
    this.managed = false;
  }

  private restorePreference(): void {
    const setTheme = this.env.theme.setTheme;
    const baseline = this.preferenceBaseline;
    const applied = this.appliedPreference;
    this.preferenceBaseline = null;
    this.appliedPreference = null;
    this.preferenceBaselineCaptured = false;
    if (setTheme === undefined || baseline === null) return;
    // Never overwrite a preference the user chose after B took over: a newer
    // manual choice wins over B's snapshot.
    let current: string | null = null;
    try {
      const snapshot = this.env.theme.getTheme();
      current = typeof snapshot.preference === "string" ? snapshot.preference : null;
    } catch {
      current = null;
    }
    if (current !== null && applied !== null && current !== applied) {
      this.log("managed.preference.user-kept", { current });
      return;
    }
    try {
      this.writingPreference = true;
      setTheme.call(this.env.theme, baseline);
    } catch (error) {
      this.log("managed.preference.restore-failed", { error: errorText(error) });
    } finally {
      this.writingPreference = false;
    }
  }

  private enterStandalone(): void {
    if (this.stopped) return;
    this.clearManagedWrites();
    this.applyStandaloneLayer();
    this.lastStatus = null;
    this.ackDelivered = false;
    this.revision = 0;
    this.enabled = true;
    this.link = "standalone";
    this.appliedEvidence = null;
    this.lastAckPayload = null;
    this.queuedAck = null;
  }

  private applyStandaloneLayer(): void {
    if (this.stopped) return;
    try {
      const tokens = resolvedStandaloneTokens();
      const disposeNew = this.env.theme.overrideTokens(MANAGED_LAYER_SOURCE, tokens);
      this.clearLayer();
      this.layerDispose = disposeNew;
      this.tokensApplied = Object.keys(tokens).length;
    } catch (error) {
      this.lastError = `standalone:${errorText(error)}`;
      this.log("managed.standalone.failed", { error: errorText(error) });
    }
  }

  private clearLayer(): void {
    if (this.layerDispose === null) return;
    try {
      this.layerDispose();
    } catch {
      // Disposal is best effort; the layer is released by the service.
    }
    this.layerDispose = null;
  }

  // ---------------------------------------------------------- manual override

  private handleThemeChange(): void {
    if (this.stopped || !this.managed || !this.enabled || this.writingPreference) return;
    let snapshot: ThemeSnapshotLike;
    try {
      snapshot = this.env.theme.getTheme();
    } catch {
      return;
    }
    // A preference change that B did not make is the user's own choice. Stop
    // forcing the scheme; it is restored only by a resume or disposal.
    if (
      !this.preferenceOverridden &&
      this.appliedPreference !== null &&
      typeof snapshot.preference === "string" &&
      snapshot.preference !== this.appliedPreference
    ) {
      this.preferenceOverridden = true;
      this.lastStatus = MANAGED_STATUS.OVERRIDDEN;
      this.log("managed.override.preference");
      this.ackCurrent();
    }
    // DSH's durable font settings change only when the user edits Appearance.
    // Managed typography lives on inline body variables, so a settings change is
    // an unambiguous manual override of that role set.
    if (!this.typographyOverridden && this.fontBaseline !== null) {
      const sizesChanged =
        this.fontBaseline.fontSizes !== null &&
        snapshot.fontSizes !== undefined &&
        !sameNumberRecord(this.fontBaseline.fontSizes, snapshot.fontSizes);
      const familiesChanged =
        this.fontBaseline.fontFamilies !== null &&
        snapshot.fontFamilies !== undefined &&
        !sameStringRecord(this.fontBaseline.fontFamilies, snapshot.fontFamilies);
      if (sizesChanged || familiesChanged) {
        this.typographyOverridden = true;
        this.lastStatus = MANAGED_STATUS.OVERRIDDEN;
        const style = this.env.bodyStyle;
        if (style !== null) {
          for (const variable of [...this.owned.keys()]) this.restoreOwned(style, variable);
        }
        this.log("managed.override.typography");
        this.ackCurrent();
      }
    }
  }

  /** Re-send the ack for the current revision (override/status change). */
  private ackCurrent(): void {
    if (this.appliedEvidence === null || this.stopped) return;
    this.ackDelivered = false;
    const evidence: AppliedEvidence = {
      ...this.appliedEvidence,
      status: this.lastStatus ?? this.appliedEvidence.status,
    };
    this.queueAck(this.buildAckFor(evidence));
  }

  /** Re-post the recorded ack byte-for-byte for a retry of the same revision. */
  private repostAck(): void {
    if (this.lastAckPayload === null) {
      this.ackCurrent();
      return;
    }
    this.queueAck(this.lastAckPayload);
  }

  private log(event: string, data?: Record<string, unknown>): void {
    this.env.log?.(event, data);
  }
}

/** Human-readable error text with a stable fallback. */
function errorText(value: unknown): string {
  if (value instanceof Error && value.message !== "") return value.message;
  if (typeof value === "string" && value !== "") return value;
  return "unknown";
}

function sameNumberRecord(
  left: Readonly<Record<string, number>>,
  right: Readonly<Record<string, number>>,
): boolean {
  const keys = new Set([...Object.keys(left), ...Object.keys(right)]);
  for (const key of keys) {
    if (left[key] !== right[key]) return false;
  }
  return true;
}

function sameStringRecord(
  left: Readonly<Record<string, string>>,
  right: Readonly<Record<string, string>>,
): boolean {
  const keys = new Set([...Object.keys(left), ...Object.keys(right)]);
  for (const key of keys) {
    if (left[key] !== right[key]) return false;
  }
  return true;
}

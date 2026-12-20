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
 *     route enters managed mode; 404 means "not managed" and permanently returns
 *     to standalone polling only being stopped. A transient failure keeps the
 *     last applied layer (the page itself is usually reloading).
 *  3. **One layer, replace not stack.** Every managed revision replaces B's own
 *     override layer, so repeated pushes cannot pile up partial palettes.
 *  4. **Revisions are idempotent and ordered.** A revision at or below the last
 *     applied one is ignored, except that an unacknowledged revision is retried.
 *  5. **Owned writes are restored.** Typography variables and the colour-scheme
 *     preference are snapshotted before the first write and restored when the
 *     role/preference is no longer managed or the plugin disposes.
 *  6. **Manual choices win.** A user change to the DSH preference or to DSH's
 *     durable font settings marks that aspect `overridden`; automatic following
 *     stops for it until C publishes a new `resumeEpoch`.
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
/** Consecutive transport failures before the runtime reports a disconnected state. */
export const MANAGED_FAILURE_THRESHOLD = 3;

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

/** Runtime diagnostics exposed to tests and the optional debug marker. */
export interface ManagedRuntimeStatus {
  mode: "standalone" | "managed";
  enabled: boolean;
  revision: number;
  instanceId: string | null;
  lastStatus: ManagedStatus | null;
  lastError: string | null;
  transportFailures: number;
  preferenceOverridden: boolean;
  typographyOverridden: boolean;
  ownedVariables: number;
  clamped: readonly FontClamp[];
  tokensApplied: number;
}

/** The browser-half managed controller. */
export class ManagedRuntime {
  private readonly env: ManagedRuntimeEnvironment;
  private layerDispose: (() => void) | null = null;
  private owned = new Map<string, OwnedProperty>();
  private lastWritten = new Map<string, string>();
  private pollTimer: unknown = null;
  private unsubscribeTheme: (() => void) | null = null;
  private stopped = false;
  private managed = false;
  private enabled = true;
  private revision = 0;
  private instanceId: string | null = null;
  private resumeEpoch = -1;
  private lastStatus: ManagedStatus | null = null;
  private lastError: string | null = null;
  private transportFailures = 0;
  /** Set once the bridge route answered 404: this page is plain DSH. */
  private standaloneSettled = false;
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
  private ackDelivered = false;
  private inFlight = false;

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
    this.clearManagedWrites();
    this.clearLayer();
  }

  /** Current diagnostics (no credentials, no raw colours). */
  status(): ManagedRuntimeStatus {
    return {
      mode: this.managed ? "managed" : "standalone",
      enabled: this.enabled,
      revision: this.revision,
      instanceId: this.instanceId,
      lastStatus: this.lastStatus,
      lastError: this.lastError,
      transportFailures: this.transportFailures,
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

  /** Fetch and apply the current managed revision once. Never throws. */
  async poll(): Promise<void> {
    if (this.stopped || this.standaloneSettled || this.env.stateUrl === "" || this.inFlight) {
      return;
    }
    this.inFlight = true;
    let response: ManagedFetchResponse;
    try {
      response = await this.fetchWithTimeout(this.env.stateUrl, {
        method: "GET",
        cache: "no-store",
        credentials: "same-origin",
        headers: { accept: "application/json" },
      });
    } catch (error) {
      this.noteTransportFailure(errorText(error));
      return;
    } finally {
      this.inFlight = false;
    }
    if (this.stopped) return;
    if (response.status === 404) {
      // Not served through the C-line bridge: plain DSH, now and until reload.
      this.log("managed.state.absent");
      this.standaloneSettled = true;
      this.enterStandalone();
      this.stopPoll();
      return;
    }
    if (response.status === 503) {
      // The bridge is alive but C has no captured VS Code appearance yet.
      this.transportFailures = 0;
      return;
    }
    if (!response.ok) {
      this.noteTransportFailure(`http-${response.status}`);
      return;
    }
    let payload: unknown;
    try {
      payload = await response.json();
    } catch (error) {
      this.noteTransportFailure(`json:${errorText(error)}`);
      return;
    }
    if (this.stopped) return;
    this.transportFailures = 0;
    const parsed = parseManagedState(payload);
    if (!parsed.ok) {
      // Fail closed: an invalid revision must not touch the applied theme.
      this.lastError = `invalid-state:${parsed.reason}`;
      this.log("managed.state.invalid", { reason: parsed.reason });
      return;
    }
    this.applyState(parsed.state);
  }

  /**
   * Fetch with the declared timeout and an abort signal.
   *
   * The in-flight guard plus this timeout bound managed discovery to one request
   * at a time, so a wedged bridge cannot stack requests.
   */
  private async fetchWithTimeout(
    url: string,
    init: Record<string, unknown>,
  ): Promise<ManagedFetchResponse> {
    const Abort =
      typeof globalThis.AbortController === "function" ? globalThis.AbortController : null;
    if (Abort === null || this.env.setTimeout === undefined) {
      return await this.env.fetch(url, init);
    }
    const controller = new Abort();
    let timedOut = false;
    const timer = this.env.setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, MANAGED_REQUEST_TIMEOUT_MS);
    try {
      return await this.env.fetch(url, { ...init, signal: controller.signal });
    } catch (error) {
      if (timedOut) throw new Error("request-timeout");
      throw error;
    } finally {
      if (this.env.clearTimeout !== undefined) this.env.clearTimeout(timer);
    }
  }

  private noteTransportFailure(reason: string): void {
    this.transportFailures += 1;
    this.lastError = reason;
    if (this.transportFailures === MANAGED_FAILURE_THRESHOLD) {
      this.log("managed.transport.failing", { failures: this.transportFailures, reason });
    }
  }

  private async postAck(ack: ManagedAck): Promise<boolean> {
    if (this.env.ackUrl === "") return false;
    try {
      const response = await this.env.fetch(this.env.ackUrl, {
        method: "POST",
        cache: "no-store",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(ack),
      });
      if (!response.ok) {
        this.log("managed.ack.refused", { status: response.status });
        return false;
      }
      return true;
    } catch (error) {
      // The ack is diagnostic; a failed post must not break the Chat.
      this.log("managed.ack.failed", { error: errorText(error) });
      return false;
    }
  }

  /** Post one ack and record delivery only after the bridge accepted it. */
  private async deliverAck(ack: ManagedAck, revision: number): Promise<void> {
    const delivered = await this.postAck(ack);
    if (delivered && this.revision === revision && !this.stopped) {
      this.ackDelivered = true;
    }
  }

  // ------------------------------------------------------------------- apply

  /** Apply one validated managed revision. */
  applyState(state: ManagedState): void {
    if (this.stopped) return;
    if (state.revision < this.revision) return;
    if (state.revision === this.revision) {
      // Already applied. If the bridge never accepted the ack, re-post it on this
      // poll instead of re-applying the appearance.
      if (!this.ackDelivered) this.ackCurrent();
      return;
    }
    this.managed = true;
    this.enabled = state.enabled;
    this.instanceId = state.instanceId;
    this.revision = state.revision;
    this.lastState = state;

    if (!state.enabled) {
      this.clearManagedWrites();
      this.applyStandaloneLayer();
      this.lastStatus = MANAGED_STATUS.DISABLED;
      this.ackDelivered = false;
      void this.deliverAck(
        buildAck({
          state,
          status: MANAGED_STATUS.DISABLED,
          tokenCount: 0,
          pluginVersion: this.env.pluginVersion,
        }),
        state.revision,
      );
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

    const errors: string[] = [];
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
      errors.push(`tokens:${errorText(error)}`);
    }

    if (!this.preferenceOverridden) this.applyPreference(state);
    const typography = this.applyTypography(state, errors);

    this.tokensApplied = tokensApplied;
    this.clamped = typography.clamped;
    const status = this.statusFor(state, errors, dropped, typography);
    this.lastStatus = status;
    this.ackDelivered = false;
    this.lastError = errors.length > 0 ? (errors[0] ?? null) : null;
    void this.deliverAck(
      buildAck({
        state,
        status,
        tokenCount: tokensApplied,
        dropped,
        typography,
        overridden: {
          preference: this.preferenceOverridden,
          typography: this.typographyOverridden,
        },
        errors,
        pluginVersion: this.env.pluginVersion,
      }),
      state.revision,
    );
    this.log("managed.applied", {
      revision: state.revision,
      status,
      tokens: tokensApplied,
      typography: {
        sizes: typography.applied.sizes.length,
        families: typography.applied.families.length,
      },
    });
  }

  private statusFor(
    state: ManagedState,
    errors: readonly string[],
    dropped: readonly string[],
    typography: TypographyReport,
  ): ManagedStatus {
    if (errors.length > 0) return MANAGED_STATUS.FAILED;
    if (this.preferenceOverridden || this.typographyOverridden) {
      return MANAGED_STATUS.OVERRIDDEN;
    }
    if (dropped.length > 0 || typography.clamped.length > 0) return MANAGED_STATUS.PARTIAL;
    if (state.theme.colors["editor.background"] === undefined) return MANAGED_STATUS.PARTIAL;
    return MANAGED_STATUS.APPLIED;
  }

  private applyPreference(state: ManagedState): void {
    const setTheme = this.env.theme.setTheme;
    if (setTheme === undefined) return;
    const desired = preferenceFor(state);
    if (this.appliedPreference === desired) return;
    try {
      this.writingPreference = true;
      setTheme.call(this.env.theme, desired);
      this.appliedPreference = desired;
    } catch (error) {
      this.lastError = `preference:${errorText(error)}`;
    } finally {
      this.writingPreference = false;
    }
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

  private restoreOwned(style: ManagedStyle, variable: string): boolean {
    const original = this.owned.get(variable);
    if (original === undefined) return false;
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
    if (this.stopped || !this.managed || this.writingPreference) return;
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
    if (this.lastState === null) return;
    this.ackDelivered = false;
    void this.deliverAck(
      buildAck({
        state: this.lastState,
        status: this.lastStatus ?? MANAGED_STATUS.OVERRIDDEN,
        tokenCount: this.tokensApplied,
        overridden: {
          preference: this.preferenceOverridden,
          typography: this.typographyOverridden,
        },
        pluginVersion: this.env.pluginVersion,
      }),
      this.lastState.revision,
    );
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

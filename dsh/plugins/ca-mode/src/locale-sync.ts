/**
 * Browser-side managed-locale sync.
 *
 * In a managed DSH instance, C serves the VS Code display language on the
 * existing same-origin bridge. This runtime reads that state, calls DSH's
 * official `ctx.locale.setLocale()` only when the active locale differs, and
 * posts the observed result back. A standalone DSH answers 404 on the bridge
 * path; this runtime then stays inert and the plugin follows DSH's own stored
 * locale. It never restarts DSH, recreates the iframe or touches Sessions.
 */

/** Version of the C↔B locale wire contract. */
export const LOCALE_BRIDGE_PROTOCOL_VERSION = "1.0";
/** Source marker carried by C's state. */
export const LOCALE_BRIDGE_SOURCE = "skill-studio-vscode";
/** Source marker this plugin echoes in an acknowledgement. */
export const LOCALE_ACK_SOURCE = "ca-mode";
/** Paths relative to the adapter prefix. */
export const LOCALE_STATE_PATH = "__skill-studio/locale-state";
export const LOCALE_ACK_PATH = "__skill-studio/locale-state/ack";
/** Client plugin version reported to C. */
export const PLUGIN_VERSION = "0.1.0";
/** Poll interval for the same-origin C state route. */
export const LOCALE_POLL_INTERVAL_MS = 2000;

export type CaModeLocaleId = "zh" | "en";

export interface ManagedLocaleState {
  readonly protocolVersion: typeof LOCALE_BRIDGE_PROTOCOL_VERSION;
  readonly source: typeof LOCALE_BRIDGE_SOURCE;
  readonly instanceId: string;
  readonly bridgeGeneration: string;
  readonly revision: number;
  readonly ackToken: string;
  readonly vscodeLanguage: string;
  readonly locale: CaModeLocaleId;
  readonly supported: boolean;
  readonly fallback: boolean;
}

export type ParseManagedLocaleStateResult =
  | { readonly ok: true; readonly state: ManagedLocaleState }
  | { readonly ok: false; readonly reason: string };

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

export interface DshLocaleServiceLike {
  getLocale(): { readonly active: string };
  setLocale(id: string): void;
}

export interface LocaleSyncEnvironment {
  readonly stateUrl: string;
  readonly ackUrl: string;
  readonly fetch: (url: string, init?: FetchInitLike) => Promise<FetchResponseLike>;
  /** The official DSH locale service. */
  readonly locale: DshLocaleServiceLike;
  readonly pluginVersion?: string;
  readonly now?: () => number;
  readonly setInterval?: (callback: () => void, ms: number) => unknown;
  readonly clearInterval?: (handle: unknown) => void;
  readonly log?: (event: string, data?: Record<string, unknown>) => void;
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

function isLocale(value: unknown): value is CaModeLocaleId {
  return value === "zh" || value === "en";
}

/** Validate one managed locale state revision. Extra fields are tolerated. */
export function parseManagedLocaleState(raw: unknown): ParseManagedLocaleStateResult {
  if (!isRecord(raw)) return { ok: false, reason: "not-an-object" };
  if (raw.protocolVersion !== LOCALE_BRIDGE_PROTOCOL_VERSION) {
    return { ok: false, reason: "protocol-version" };
  }
  if (raw.source !== LOCALE_BRIDGE_SOURCE) return { ok: false, reason: "source" };
  if (!boundedText(raw.instanceId, 128)) return { ok: false, reason: "instance-id" };
  if (!boundedText(raw.bridgeGeneration, 128)) {
    return { ok: false, reason: "bridge-generation" };
  }
  if (!isNonNegativeInteger(raw.revision)) return { ok: false, reason: "revision" };
  if (!boundedText(raw.ackToken, 128)) return { ok: false, reason: "ack-token" };
  if (typeof raw.vscodeLanguage !== "string" || raw.vscodeLanguage.length > 128) {
    return { ok: false, reason: "vscode-language" };
  }
  if (!isLocale(raw.locale)) return { ok: false, reason: "locale" };
  if (typeof raw.supported !== "boolean") return { ok: false, reason: "supported" };
  if (typeof raw.fallback !== "boolean") return { ok: false, reason: "fallback" };
  return {
    ok: true,
    state: {
      protocolVersion: LOCALE_BRIDGE_PROTOCOL_VERSION,
      source: LOCALE_BRIDGE_SOURCE,
      instanceId: raw.instanceId,
      bridgeGeneration: raw.bridgeGeneration,
      revision: raw.revision,
      ackToken: raw.ackToken,
      vscodeLanguage: raw.vscodeLanguage,
      locale: raw.locale,
      supported: raw.supported,
      fallback: raw.fallback,
    },
  };
}

/** Locale bridge endpoints for a managed page path. */
export function localeBridgeUrls(pathname: string): {
  stateUrl: string;
  ackUrl: string;
} | null {
  const match = /^\/(dsh-[A-Za-z0-9-]{8,64})(?:\/|$)/u.exec(pathname);
  if (match === null) return null;
  const prefix = `/${match[1] ?? ""}`;
  return {
    stateUrl: `${prefix}/${LOCALE_STATE_PATH}`,
    ackUrl: `${prefix}/${LOCALE_ACK_PATH}`,
  };
}

/**
 * Poll C's managed locale state and converge DSH on it.
 *
 * The runtime is deliberately inert when the route is absent: a 404 or a
 * non-200 answer never calls `setLocale`, so a standalone DSH keeps its own
 * preference. A write happens only when the observed active locale differs.
 */
export class LocaleSyncRuntime {
  private readonly environment: LocaleSyncEnvironment;
  private readonly pluginVersion: string;
  private timer: unknown = null;
  private clearIntervalFn: ((handle: unknown) => void) | null = null;
  private running = false;
  /** Every start (and stop) advances this; a poll may only write for its own generation. */
  private generation = 0;
  /** Generations with a poll still awaiting a network/JSON response. */
  private readonly inFlightGenerations = new Set<number>();
  private readonly controllers = new Map<number, AbortController>();
  private lastAckSignature: string | null = null;
  private lastError: string | null = null;
  private lastApplied: { revision: number; active: string; applied: boolean } | null = null;

  constructor(environment: LocaleSyncEnvironment) {
    this.environment = environment;
    this.pluginVersion = environment.pluginVersion ?? PLUGIN_VERSION;
  }

  start(): () => void {
    if (this.running) return this.disposerFor(this.generation);
    this.running = true;
    const generation = ++this.generation;
    const setIntervalFn =
      this.environment.setInterval ??
      ((callback: () => void, ms: number) => setInterval(callback, ms));
    const clearIntervalFn =
      this.environment.clearInterval ??
      ((handle: unknown) => clearInterval(handle as ReturnType<typeof setInterval>));
    this.clearIntervalFn = clearIntervalFn;
    this.timer = setIntervalFn(() => {
      if (!this.isCurrent(generation)) return;
      void this.poll(generation);
    }, LOCALE_POLL_INTERVAL_MS);
    void this.poll(generation);
    return this.disposerFor(generation);
  }

  stop(): void {
    if (!this.running) {
      this.clearTimer();
      return;
    }
    this.running = false;
    this.generation += 1;
    // Abort outstanding requests, but keep their generation records until
    // their polls settle: clearing an in-flight marker would hide a request
    // that is still running and let a stop/start pair lose track of it.
    for (const controller of this.controllers.values()) controller.abort();
    this.controllers.clear();
    this.clearTimer();
  }

  diagnostics(): Record<string, unknown> {
    return {
      link: this.lastError === null ? "managed-or-standalone" : "error",
      active: this.environment.locale.getLocale().active,
      lastAck: this.lastAckSignature,
      lastApplied: this.lastApplied,
      lastError: this.lastError,
    };
  }

  private disposerFor(generation: number): () => void {
    return () => {
      if (this.running && this.generation === generation) this.stop();
    };
  }

  private clearTimer(): void {
    if (this.timer === null) return;
    const timer = this.timer;
    this.timer = null;
    this.clearIntervalFn?.(timer);
  }

  private isCurrent(generation: number): boolean {
    return this.running && this.generation === generation;
  }

  private async poll(generation: number): Promise<void> {
    if (!this.isCurrent(generation) || this.inFlightGenerations.has(generation)) return;
    this.inFlightGenerations.add(generation);
    const controller = new AbortController();
    this.controllers.set(generation, controller);
    try {
      const response = await this.environment.fetch(this.environment.stateUrl, {
        method: "GET",
        headers: { accept: "application/json" },
        signal: controller.signal,
      });
      if (!this.isCurrent(generation)) return;
      if (response.status !== 200) {
        // 404 is the expected standalone answer; 503 means C has no live
        // instance yet. Neither may change the native DSH preference.
        return;
      }
      let raw: unknown;
      try {
        raw = await response.json();
      } catch {
        if (this.isCurrent(generation)) this.lastError = "state-json";
        return;
      }
      if (!this.isCurrent(generation)) return;
      const parsed = parseManagedLocaleState(raw);
      if (!parsed.ok) {
        this.lastError = parsed.reason;
        return;
      }
      const state = parsed.state;
      let applied = true;
      let error: string | null = null;
      try {
        if (this.environment.locale.getLocale().active !== state.locale) {
          this.environment.locale.setLocale(state.locale);
        }
      } catch (caught) {
        applied = false;
        error = caught instanceof Error ? caught.message : String(caught);
      }
      if (!this.isCurrent(generation)) return;
      const active = this.environment.locale.getLocale().active;
      if (active !== state.locale) applied = false;
      this.lastApplied = { revision: state.revision, active, applied };
      this.lastError = error;
      const signature = `${state.instanceId}:${state.bridgeGeneration}:${state.revision}:${state.ackToken}:${state.locale}:${active}`;
      if (this.lastAckSignature === signature && applied) return;
      if (!this.isCurrent(generation)) return;
      const ackResponse = await this.environment.fetch(this.environment.ackUrl, {
        method: "POST",
        headers: {
          accept: "application/json",
          "content-type": "application/json",
        },
        body: JSON.stringify({
          protocolVersion: LOCALE_BRIDGE_PROTOCOL_VERSION,
          source: LOCALE_ACK_SOURCE,
          instanceId: state.instanceId,
          bridgeGeneration: state.bridgeGeneration,
          revision: state.revision,
          ackToken: state.ackToken,
          requested: state.locale,
          active,
          applied,
          pluginVersion: this.pluginVersion,
          error,
        }),
        signal: controller.signal,
      });
      if (!this.isCurrent(generation)) return;
      if (ackResponse.status === 204) {
        this.lastAckSignature = signature;
        this.lastError = applied ? null : error;
        this.environment.log?.("ca-mode.locale.sync", {
          revision: state.revision,
          requested: state.locale,
          active,
          applied,
        });
      }
    } catch (caught) {
      if (!this.isCurrent(generation)) return;
      this.lastError = caught instanceof Error ? caught.message : String(caught);
    } finally {
      this.inFlightGenerations.delete(generation);
      if (this.controllers.get(generation) === controller) this.controllers.delete(generation);
    }
  }
}

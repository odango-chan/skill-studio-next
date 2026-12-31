/**
 * LocaleSync: the C-side owner of the VS Code display-language fact.
 *
 * VS Code exposes one display language per window through `vscode.env.language`
 * and applies a change after a window reload. C therefore reads the fact when
 * the Extension Host activates and serves it through the existing loopback
 * adapter; it never starts a second process, restarts DSH or recreates the
 * Webview/iframe. The B plugin applies the locale and returns an ack that names
 * the exact instance/generation/revision it observed.
 */

import { randomBytes } from "node:crypto";
import type {
  CaModeLocale,
  LocaleAck,
  LocaleBridgeState,
  MappedVsCodeLanguage,
} from "./protocol.js";
import {
  CA_MODE_FALLBACK_LOCALE,
  LOCALE_BRIDGE_PROTOCOL_VERSION,
  LOCALE_BRIDGE_SOURCE,
  mapVsCodeLanguage,
  parseLocaleAck,
} from "./protocol.js";

export interface LocaleSyncAnswer {
  readonly status: number;
  readonly body: unknown;
}

export interface LocaleSyncDeps {
  /** `vscode.env.language` */
  getVsCodeLanguage(): string;
  /** The controlled instance id, or null before an instance exists. */
  getInstanceId(): string | null;
  now?(): number;
  log?(event: string, data?: Record<string, unknown>): void;
}

export interface LocaleSyncDiagnostics {
  readonly status: "disconnected" | "waiting" | "applied" | "failed";
  readonly bridgeConnected: boolean;
  readonly instanceId: string | null;
  readonly bridgeGeneration: string;
  readonly revision: number;
  readonly language: MappedVsCodeLanguage;
  readonly lastAck: {
    readonly active: string;
    readonly applied: boolean;
    readonly receivedAt: number;
    readonly pluginVersion: string;
    readonly error: string | null;
  } | null;
}

const MAX_ACK_NOTE = 512;

/** Per-window C state. It is `vscode`-free and fully injectable. */
export class LocaleSync {
  private readonly deps: LocaleSyncDeps;
  private readonly now: () => number;
  private readonly bridgeGeneration = randomBytes(8).toString("hex");
  private bridgeConnected = false;
  private instanceId: string | null = null;
  private revision = 1;
  private ackToken = newAckToken();
  private language: MappedVsCodeLanguage;
  private lastAck: { ack: LocaleAck; receivedAt: number } | null = null;
  private lastError: string | null = null;
  private disposed = false;

  constructor(deps: LocaleSyncDeps) {
    this.deps = deps;
    this.now = deps.now ?? (() => Date.now());
    this.language = mapVsCodeLanguage(deps.getVsCodeLanguage());
  }

  /** Record whether the Local Bridge is up and which instance it fronts. */
  setBridge(connected: boolean, instanceId: string | null): void {
    if (this.disposed) return;
    if (!connected) {
      const changed = this.bridgeConnected || this.instanceId !== null;
      this.bridgeConnected = false;
      this.lastError = null;
      if (changed) {
        this.log("localeSync.bridge", { connected: false, instanceId: this.instanceId });
      }
      return;
    }
    const previousConnected = this.bridgeConnected;
    const previousInstance = this.instanceId;
    this.bridgeConnected = true;
    this.instanceId = instanceId;
    if (!previousConnected || previousInstance !== instanceId) {
      this.log("localeSync.bridge", { connected: true, instanceId });
    }
  }

  /**
   * Re-read the VS Code language. There is no VS Code runtime event for this;
   * a display-language change reloads the window and activates a new LocaleSync.
   * The method exists for explicit host tests and future callers.
   */
  refresh(reason = "refresh"): void {
    if (this.disposed) return;
    const next = mapVsCodeLanguage(this.deps.getVsCodeLanguage());
    if (
      next.vscodeLanguage === this.language.vscodeLanguage &&
      next.locale === this.language.locale &&
      next.supported === this.language.supported &&
      next.fallback === this.language.fallback
    ) {
      return;
    }
    this.language = next;
    this.revision += 1;
    this.ackToken = newAckToken();
    this.lastAck = null;
    this.lastError = null;
    this.log("localeSync.language", {
      reason,
      vscodeLanguage: next.vscodeLanguage,
      locale: next.locale,
      fallback: next.fallback,
    });
  }

  /** The current state answer served over the existing loopback adapter. */
  state(): LocaleSyncAnswer {
    if (this.disposed) return { status: 503, body: { error: "locale-sync-disposed" } };
    if (!this.bridgeConnected || this.instanceId === null) {
      return { status: 503, body: { status: "no-instance" } };
    }
    const body: LocaleBridgeState = {
      protocolVersion: LOCALE_BRIDGE_PROTOCOL_VERSION,
      source: LOCALE_BRIDGE_SOURCE,
      instanceId: this.instanceId,
      bridgeGeneration: this.bridgeGeneration,
      revision: this.revision,
      ackToken: this.ackToken,
      vscodeLanguage: this.language.vscodeLanguage,
      locale: this.language.locale,
      supported: this.language.supported,
      fallback: this.language.fallback,
    };
    return { status: 200, body };
  }

  /** Validate and record one acknowledgement for exactly this revision. */
  acceptAck(raw: unknown): LocaleSyncAnswer {
    if (this.disposed) return { status: 409, body: { error: "locale-sync-disposed" } };
    if (!this.bridgeConnected || this.instanceId === null) {
      return { status: 409, body: { error: "no-instance" } };
    }
    const parsed = parseLocaleAck(raw);
    if (!parsed.ok) return { status: 400, body: { error: "invalid-ack", reason: parsed.reason } };
    const ack = parsed.ack;
    if (
      ack.instanceId !== this.instanceId ||
      ack.bridgeGeneration !== this.bridgeGeneration ||
      ack.ackToken !== this.ackToken ||
      ack.revision !== this.revision
    ) {
      return { status: 409, body: { error: "stale-revision" } };
    }
    if (ack.requested !== this.language.locale) {
      return { status: 409, body: { error: "locale-mismatch" } };
    }
    this.lastAck = { ack, receivedAt: this.now() };
    this.lastError = ack.error === null ? null : ack.error.slice(0, MAX_ACK_NOTE);
    this.log("localeSync.ack", {
      revision: ack.revision,
      active: ack.active,
      applied: ack.applied,
      error: ack.error,
      pluginVersion: ack.pluginVersion,
    });
    return { status: 204, body: null };
  }

  /** The last locale handed to the bridge and the observed DSH locale. */
  appliedLocale(): CaModeLocale {
    return this.language.locale;
  }

  diagnostics(): LocaleSyncDiagnostics {
    const observed = this.lastAck;
    const ack = observed?.ack;
    return {
      status:
        ack === undefined
          ? this.bridgeConnected
            ? "waiting"
            : "disconnected"
          : ack.error !== null || !ack.applied
            ? "failed"
            : "applied",
      bridgeConnected: this.bridgeConnected,
      instanceId: this.instanceId,
      bridgeGeneration: this.bridgeGeneration,
      revision: this.revision,
      language: this.language,
      lastAck:
        ack === undefined || observed === null || observed === undefined
          ? null
          : {
              active: ack.active,
              applied: ack.applied,
              receivedAt: observed.receivedAt,
              pluginVersion: ack.pluginVersion,
              error: ack.error,
            },
    };
  }

  /** Last diagnostic error, for callers that keep one human-readable reason. */
  lastErrorReason(): string | null {
    return this.lastError;
  }

  dispose(): void {
    this.disposed = true;
    this.bridgeConnected = false;
    this.instanceId = null;
    this.lastAck = null;
  }

  private log(event: string, data?: Record<string, unknown>): void {
    this.deps.log?.(event, data);
  }
}

function newAckToken(): string {
  return randomBytes(16).toString("hex");
}

export { CA_MODE_FALLBACK_LOCALE };

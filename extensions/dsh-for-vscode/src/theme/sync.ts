/**
 * ThemeSync: the C-side owner of VS Code theme/font state for one window.
 *
 * Responsibilities:
 *  - observe the active theme kind and the real VS Code settings;
 *  - merge the colours/font metrics measured by the Webview shell;
 *  - build one revisioned wire state for the B plugin;
 *  - record the application acknowledgement B posts back.
 *
 * Non-responsibilities (deliberate):
 *  - no SKILL Studio palette, DSH token name or resolution rule (B owns them);
 *  - no message bus, no separate theme server, no persisted user settings;
 *  - no assumption that a served payload was applied. `applied` requires an ack
 *    for the exact revision and instance.
 *
 * This module is `vscode`-free; the extension passes real API accessors in.
 */

import { randomBytes } from "node:crypto";
import type {
  ThemeAck,
  ThemeAckStatus,
  ThemeKind,
  ThemeMetrics,
  ThemeSyncState,
} from "./protocol.js";
import {
  isDarkKind,
  isHighContrastKind,
  parseThemeAck,
  THEME_BRIDGE_PROTOCOL_VERSION,
  THEME_BRIDGE_SOURCE,
  themeKindFor,
} from "./protocol.js";

/** How long C waits for B's ack for the current revision. */
export const ACK_TIMEOUT_MS = 8000;
/**
 * How long B may stay silent on the state route before C stops trusting the
 * last ack. B polls every 1.2 s while visible; the generous thresholds tolerate
 * Chromium's timer throttling for a hidden Webview (about one poll per minute)
 * while still bounding a stale `applied`.
 */
export const B_SILENCE_RECONNECT_MS = 90_000;
/** Upper bound after which the managed side is reported disconnected. */
export const B_SILENCE_DISCONNECTED_MS = 300_000;

/** VS Code's default workbench body font size; `window.zoomLevel` scales it. */
const WORKBENCH_BODY_PX = 13;
/** VS Code's zoom step. */
const ZOOM_STEP = 1.2;

/** The configuration surface this module reads. */
export interface ThemeSyncConfiguration {
  get<T>(key: string, fallback?: T): T;
}

export interface ThemeSyncDeps {
  /** `vscode.window.activeColorTheme.kind`. */
  getThemeKind(): number;
  getConfiguration(section: string): ThemeSyncConfiguration;
  /** The controlled instance bound to this window, or null. */
  getInstanceId(): string | null;
  now?(): number;
  log?(event: string, data?: Record<string, unknown>): void;
}

/** Stable status names C reports (and the acceptance matrix quotes). */
export const THEME_SYNC_STATUS = Object.freeze({
  DISABLED: "disabled",
  DISCONNECTED: "disconnected",
  RECONNECTING: "reconnecting",
  WAITING: "waiting",
  FOLLOWING: "following",
  APPLIED: "applied",
  PARTIAL: "partial",
  OVERRIDDEN: "overridden",
  FAILED: "failed",
} as const);

export type ThemeSyncStatus = (typeof THEME_SYNC_STATUS)[keyof typeof THEME_SYNC_STATUS];

/** The answer the local bridge serves for one state request. */
export interface ThemeStateAnswer {
  readonly status: number;
  readonly body: unknown;
}

/** The answer the local bridge returns for one ack post. */
export interface ThemeAckAnswer {
  readonly status: number;
  readonly body: unknown;
}

/** Font facts captured from the real settings (not from the shell). */
interface FontSettings {
  editorFamily: string;
  editorSize: number | null;
  terminalFamily: string;
  terminalSize: number | null;
  zoomLevel: number;
}

/** Diagnostics C exposes without leaking colours or credentials. */
export interface ThemeSyncDiagnostics {
  readonly status: ThemeSyncStatus;
  readonly reason: string | null;
  readonly enabled: boolean;
  readonly followFonts: boolean;
  readonly revision: number;
  readonly resumeEpoch: number;
  readonly themeKind: ThemeKind;
  readonly dark: boolean;
  readonly highContrast: boolean;
  readonly instanceId: string | null;
  readonly bridgeConnected: boolean;
  readonly colorsCaptured: number;
  readonly uiFontFamilyMeasured: boolean;
  readonly uiFontSizeSource: "measured" | "zoom-scaling" | "unavailable";
  readonly lastAck: {
    readonly status: ThemeAckStatus;
    readonly revision: number;
    readonly receivedAt: number;
    readonly pluginVersion: string;
    readonly tokens: number;
    readonly typography: { readonly sizes: number; readonly families: number };
    readonly overridden: { readonly preference: boolean; readonly typography: boolean };
    readonly errors: readonly string[];
  } | null;
  readonly lastServed: { readonly revision: number; readonly at: number } | null;
}

function stringValue(value: unknown, fallback: string): string {
  return typeof value === "string" ? value : fallback;
}

function numberValue(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/** The per-window theme/font state machine. */
export class ThemeSync {
  private readonly deps: ThemeSyncDeps;
  private readonly now: () => number;
  private kind: ThemeKind;
  private metrics: ThemeMetrics | null = null;
  private fonts: FontSettings;
  private enabled = true;
  private followFonts = true;
  private bridgeConnected = false;
  private instanceId: string | null = null;
  private revision = 1;
  private ackToken = newAckToken();
  private resumeEpoch = 0;
  private lastAck: { ack: ThemeAck; receivedAt: number } | null = null;
  private lastServed: { revision: number; at: number } | null = null;
  /** Set while a reconnected bridge has not yet served/acked the new revision. */
  private reconnecting = false;
  private reconnectingSince: number | null = null;
  private hadConnection = false;
  private disposed = false;

  constructor(deps: ThemeSyncDeps) {
    this.deps = deps;
    this.now = deps.now ?? (() => Date.now());
    this.kind = themeKindFor(deps.getThemeKind());
    this.fonts = this.readFontSettings();
    this.refreshConfiguration();
  }

  /** Re-read the contributed settings; bumps the revision when they changed. */
  refreshConfiguration(): void {
    const chat = this.deps.getConfiguration("skillStudio.dshChat");
    const enabled = chat.get<boolean>("themeSync", true) !== false;
    const followFonts = chat.get<boolean>("themeFollowFonts", true) !== false;
    const fonts = this.readFontSettings();
    const fontsChanged =
      fonts.editorFamily !== this.fonts.editorFamily ||
      fonts.editorSize !== this.fonts.editorSize ||
      fonts.terminalFamily !== this.fonts.terminalFamily ||
      fonts.terminalSize !== this.fonts.terminalSize ||
      fonts.zoomLevel !== this.fonts.zoomLevel;
    const togglesChanged = enabled !== this.enabled || followFonts !== this.followFonts;
    this.enabled = enabled;
    this.followFonts = followFonts;
    this.fonts = fonts;
    if (togglesChanged || fontsChanged) {
      this.bump(togglesChanged ? "settings" : "fonts");
    }
  }

  private readFontSettings(): FontSettings {
    const editor = this.deps.getConfiguration("editor");
    const terminal = this.deps.getConfiguration("terminal.integrated");
    const windowConfig = this.deps.getConfiguration("window");
    return {
      editorFamily: stringValue(editor.get<string>("fontFamily", ""), ""),
      editorSize: numberValue(editor.get<number>("fontSize", 14)),
      terminalFamily: stringValue(terminal.get<string>("fontFamily", ""), ""),
      terminalSize: numberValue(terminal.get<number>("fontSize", 13)),
      zoomLevel: numberValue(windowConfig.get<number>("zoomLevel", 0)) ?? 0,
    };
  }

  /** Record a VS Code theme change. */
  setThemeKind(kind: number): void {
    const next = themeKindFor(kind);
    if (next === this.kind) return;
    this.kind = next;
    this.bump("theme-kind");
  }

  /** Record the Webview shell's measured colours and UI font. */
  setMetrics(metrics: ThemeMetrics): void {
    const previous = this.metrics;
    this.metrics = metrics;
    const changed =
      previous === null ||
      JSON.stringify(previous.colors) !== JSON.stringify(metrics.colors) ||
      previous.uiFontFamily !== metrics.uiFontFamily ||
      previous.uiFontSizePx !== metrics.uiFontSizePx;
    if (changed) this.bump("metrics");
  }

  /** Record whether the local bridge is up and which instance it fronts. */
  setBridge(connected: boolean, instanceId: string | null): void {
    const wasConnected = this.bridgeConnected;
    const hadConnection = this.hadConnection;
    const instanceChanged = instanceId !== this.instanceId;
    const connectionChanged = connected !== this.bridgeConnected;
    this.bridgeConnected = connected;
    this.instanceId = instanceId;
    if (instanceChanged) {
      // A new instance starts a new ack conversation. The revision stays
      // monotonic for this window so a stale ack can never match a new state.
      this.lastAck = null;
      this.lastServed = null;
      this.reconnecting = connected && !wasConnected && hadConnection;
      this.reconnectingSince = this.reconnecting ? this.now() : null;
      this.bump("instance");
      if (connected) this.hadConnection = true;
      return;
    }
    if (connectionChanged) {
      if (!connected) {
        this.reconnecting = false;
        this.reconnectingSince = null;
      } else if (!wasConnected && hadConnection) {
        // The same window reconnected: do not trust the old ack until the new
        // revision is actually served/acknowledged by B.
        this.reconnecting = true;
        this.reconnectingSince = this.now();
      }
      this.log("themeSync.bridge", { connected, instanceId });
    }
    if (connected) this.hadConnection = true;
  }

  /** Explicit user action: re-apply the current VS Code appearance to B. */
  resumeFollowing(): number {
    this.resumeEpoch += 1;
    this.lastAck = null;
    this.lastServed = null;
    this.bump("resume");
    this.log("themeSync.resume", { resumeEpoch: this.resumeEpoch });
    return this.resumeEpoch;
  }

  /** The current wire revision. */
  currentRevision(): number {
    return this.revision;
  }

  /**
   * Build the answer for a bridge state request.
   *
   * 503 means "not ready, keep your current appearance": the bridge is down, no
   * instance is bound, or C has not measured the workbench yet. C does not serve
   * a guessed palette.
   */
  state(): ThemeStateAnswer {
    const instanceId = this.deps.getInstanceId();
    if (!this.bridgeConnected || instanceId === null) {
      return { status: 503, body: { status: "no-instance" } };
    }
    if (this.enabled && this.metrics === null) {
      return { status: 503, body: { status: "waiting", reason: "no-theme-metrics" } };
    }
    const colors = this.metrics?.colors ?? {};
    const dark = isDarkKind(this.kind);
    const body: ThemeSyncState = {
      protocolVersion: THEME_BRIDGE_PROTOCOL_VERSION,
      source: THEME_BRIDGE_SOURCE,
      instanceId,
      revision: this.revision,
      ackToken: this.ackToken,
      enabled: this.enabled,
      resumeEpoch: this.resumeEpoch,
      followFonts: this.followFonts,
      theme: {
        kind: this.kind,
        dark,
        highContrast: isHighContrastKind(this.kind),
        colors,
      },
      fonts: this.enabled && this.followFonts ? this.buildFonts() : null,
    };
    return { status: 200, body };
  }

  /** Record that the bridge served `revision` (used for the ack timeout). */
  noteServed(revision: number): void {
    // Refresh the timestamp even for an unchanged revision: this is also the
    // liveness signal that lets C detect B going away and recover afterwards.
    this.lastServed = { revision, at: this.now() };
    this.reconnecting = false;
    this.reconnectingSince = null;
  }

  /** Validate and record one acknowledgement. */
  acceptAck(raw: unknown): ThemeAckAnswer {
    const instanceId = this.deps.getInstanceId();
    if (instanceId === null) return { status: 409, body: { error: "no-instance" } };
    const parsed = parseThemeAck(raw, {
      instanceId,
      revision: this.revision,
      ackToken: this.ackToken,
    });
    if (!parsed.ok) {
      this.log("themeSync.ack.refused", { reason: parsed.reason });
      const stale = parsed.reason === "stale-revision" || parsed.reason === "instance-mismatch";
      return { status: stale ? 409 : 400, body: { error: parsed.reason } };
    }
    this.lastAck = { ack: parsed.ack, receivedAt: this.now() };
    this.reconnecting = false;
    this.reconnectingSince = null;
    this.log("themeSync.ack", {
      status: parsed.ack.status,
      revision: parsed.ack.revision,
      tokens: parsed.ack.tokens.applied,
    });
    return { status: 204, body: null };
  }

  /** Current status, derived only from observed facts. */
  status(): ThemeSyncStatus {
    if (!this.enabled) return THEME_SYNC_STATUS.DISABLED;
    if (!this.bridgeConnected || this.deps.getInstanceId() === null) {
      return THEME_SYNC_STATUS.DISCONNECTED;
    }
    if (this.metrics === null) return THEME_SYNC_STATUS.WAITING;
    if (this.lastAck !== null && this.lastAck.ack.revision === this.revision) {
      const silence = this.servedSilence();
      if (silence !== null) {
        if (silence > B_SILENCE_DISCONNECTED_MS) return THEME_SYNC_STATUS.DISCONNECTED;
        if (silence > B_SILENCE_RECONNECT_MS) return THEME_SYNC_STATUS.RECONNECTING;
      }
      return mapAckStatus(this.lastAck.ack.status);
    }
    if (this.reconnecting) {
      const silence = this.reconnectingSince === null ? 0 : this.now() - this.reconnectingSince;
      if (silence > B_SILENCE_DISCONNECTED_MS) return THEME_SYNC_STATUS.DISCONNECTED;
      return THEME_SYNC_STATUS.RECONNECTING;
    }
    if (
      this.lastServed !== null &&
      this.lastServed.revision === this.revision &&
      this.now() - this.lastServed.at > ACK_TIMEOUT_MS
    ) {
      return THEME_SYNC_STATUS.FAILED;
    }
    return THEME_SYNC_STATUS.FOLLOWING;
  }

  /** Milliseconds since B last fetched the current revision, when known. */
  private servedSilence(): number | null {
    if (this.lastServed === null || this.lastServed.revision !== this.revision) return null;
    return this.now() - this.lastServed.at;
  }

  /** One status reason for diagnostics, or null. */
  private reason(): string | null {
    if (!this.enabled) return "theme-sync-disabled";
    if (!this.bridgeConnected) return "bridge-disconnected";
    if (this.deps.getInstanceId() === null) return "no-instance";
    if (this.metrics === null) return "no-theme-metrics";
    if (this.lastAck !== null && this.lastAck.ack.revision === this.revision) {
      const silence = this.servedSilence();
      if (silence !== null && silence > B_SILENCE_RECONNECT_MS) return "b-silent";
      if (this.lastAck.ack.errors.length > 0) return this.lastAck.ack.errors[0] ?? "apply-error";
      if (this.lastAck.ack.status === "overridden") return "manual-override";
      if (this.lastAck.ack.status === "partial") return "partial-mapping";
      if (this.lastAck.ack.status === "failed") return "apply-failed";
    }
    if (this.reconnecting) return "reconnecting";
    if (this.status() === THEME_SYNC_STATUS.FAILED) return "ack-timeout";
    return null;
  }

  /** Full diagnostics; no colour values and no credentials. */
  diagnostics(): ThemeSyncDiagnostics {
    const metrics = this.metrics;
    return {
      status: this.status(),
      reason: this.reason(),
      enabled: this.enabled,
      followFonts: this.followFonts,
      revision: this.revision,
      resumeEpoch: this.resumeEpoch,
      themeKind: this.kind,
      dark: isDarkKind(this.kind),
      highContrast: isHighContrastKind(this.kind),
      instanceId: this.deps.getInstanceId(),
      bridgeConnected: this.bridgeConnected,
      colorsCaptured: metrics === null ? 0 : Object.keys(metrics.colors).length,
      uiFontFamilyMeasured: metrics !== null && metrics.uiFontFamily.trim() !== "",
      uiFontSizeSource:
        typeof metrics?.uiFontSizePx === "number"
          ? "measured"
          : this.derivedUiSize() === null
            ? "unavailable"
            : "zoom-scaling",
      lastAck:
        this.lastAck === null
          ? null
          : {
              status: this.lastAck.ack.status,
              revision: this.lastAck.ack.revision,
              receivedAt: this.lastAck.receivedAt,
              pluginVersion: this.lastAck.ack.pluginVersion,
              tokens: this.lastAck.ack.tokens.applied,
              typography: {
                sizes: this.lastAck.ack.typography.applied.sizes.length,
                families: this.lastAck.ack.typography.applied.families.length,
              },
              overridden: this.lastAck.ack.overridden,
              errors: [...this.lastAck.ack.errors],
            },
      lastServed: this.lastServed === null ? null : { ...this.lastServed },
    };
  }

  /** Stop accepting requests and drop the ack conversation. */
  dispose(): void {
    this.disposed = true;
    this.bridgeConnected = false;
    this.lastAck = null;
    this.lastServed = null;
    this.reconnecting = false;
    this.reconnectingSince = null;
  }

  private buildFonts(): {
    ui: { family: string; size: number | null };
    code: { family: string; size: number | null };
    terminal: { family: string; size: number | null };
  } {
    const metrics = this.metrics;
    return {
      ui: {
        family: metrics?.uiFontFamily ?? "",
        size: metrics?.uiFontSizePx ?? this.derivedUiSize(),
      },
      code: { family: this.fonts.editorFamily, size: this.fonts.editorSize },
      terminal: { family: this.fonts.terminalFamily, size: this.fonts.terminalSize },
    };
  }

  /** Derive the workbench body size from the VS Code zoom level, as a fallback. */
  private derivedUiSize(): number | null {
    if (!Number.isFinite(this.fonts.zoomLevel)) return null;
    const px = WORKBENCH_BODY_PX * ZOOM_STEP ** this.fonts.zoomLevel;
    return Number.isFinite(px) && px > 0 ? Math.round(px * 100) / 100 : null;
  }

  private bump(reason: string): void {
    if (this.disposed) return;
    this.revision += 1;
    this.ackToken = newAckToken();
    // A superseded revision's ack is no longer the current truth.
    this.lastAck = null;
    this.lastServed = null;
    this.log("themeSync.revision", { revision: this.revision, reason });
  }

  private log(event: string, data?: Record<string, unknown>): void {
    this.deps.log?.(event, data);
  }
}

/** Mint one per-revision ack capability. */
function newAckToken(): string {
  return randomBytes(16).toString("hex");
}

/** Map B's application status onto C's public status. */
function mapAckStatus(status: ThemeAckStatus): ThemeSyncStatus {
  switch (status) {
    case "applied":
      return THEME_SYNC_STATUS.APPLIED;
    case "partial":
      return THEME_SYNC_STATUS.PARTIAL;
    case "overridden":
      return THEME_SYNC_STATUS.OVERRIDDEN;
    case "failed":
      return THEME_SYNC_STATUS.FAILED;
    case "disabled":
      return THEME_SYNC_STATUS.DISABLED;
  }
}

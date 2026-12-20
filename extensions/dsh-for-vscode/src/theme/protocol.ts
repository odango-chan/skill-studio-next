/**
 * ThemeSync wire contract (C side, `vscode`-free).
 *
 * C collects VS Code appearance facts and serves them through the **existing
 * local bridge** to the B `dsh-theme` client. This module owns that wire format
 * and its validation; it never defines a DSH token, palette or rule — B resolves
 * those from the facts.
 *
 * Two directions:
 *
 *  - `GET  <adapter-prefix>/__skill-studio/theme-state` → one `ThemeSyncState`
 *    (or 503 while C has no captured workbench colours).
 *  - `POST <adapter-prefix>/__skill-studio/theme-state/ack` → one `ThemeAck`
 *    returned by B after it applied (or refused) that exact revision.
 *
 * The ack is what lets C report `applied`: C never infers that B applied
 * anything from the mere fact that it served a payload.
 */

/** Version of the C↔B theme wire contract. */
export const THEME_BRIDGE_PROTOCOL_VERSION = "1.0";

/** Source marker carried by the C state. */
export const THEME_BRIDGE_SOURCE = "skill-studio-vscode";

/** Source marker B echoes in an acknowledgement. */
export const THEME_ACK_SOURCE = "dsh-theme";

/** Path (relative to the adapter prefix) serving the current state. */
export const THEME_STATE_PATH = "__skill-studio/theme-state";

/** Path (relative to the adapter prefix) receiving the acknowledgement. */
export const THEME_ACK_PATH = "__skill-studio/theme-state/ack";

/** Webview shell → extension host: measured appearance facts. */
export const THEME_METRICS_MESSAGE = "theme-metrics";

/** Extension host → webview shell: re-read and post the appearance facts. */
export const THEME_METRICS_REQUEST = "theme-metrics-request";

/** VS Code `ColorThemeKind` values, mirrored so this module stays `vscode`-free. */
export const COLOR_THEME_KIND = Object.freeze({
  LIGHT: 1,
  DARK: 2,
  HIGH_CONTRAST: 3,
  HIGH_CONTRAST_LIGHT: 4,
} as const);

/** Theme kinds the wire contract accepts. */
export const THEME_KINDS = ["light", "dark", "high-contrast", "high-contrast-light"] as const;

export type ThemeKind = (typeof THEME_KINDS)[number];

/**
 * VS Code colour ids C probes from its own rendered Webview.
 *
 * The list is the union of the semantic ids the B contract consumes plus a few
 * diagnostic ids. It is intentionally defined here (C's mapping responsibility)
 * and never imported from B, so the two sides cannot drift into a shared palette.
 */
export const VSCODE_COLOR_IDS: readonly string[] = [
  "activityBarBadge.background",
  "button.background",
  "button.foreground",
  "button.hoverBackground",
  "button.secondaryBackground",
  "contrastActiveBorder",
  "contrastBorder",
  "contrastForeground",
  "descriptionForeground",
  "disabledForeground",
  "dropdown.background",
  "editor.background",
  "editor.foreground",
  "editor.selectionBackground",
  "editorError.foreground",
  "editorGroup.border",
  "editorGroupHeader.tabsBackground",
  "editorHoverWidget.background",
  "editorHoverWidget.foreground",
  "editorInfo.foreground",
  "editorLink.activeForeground",
  "editorWarning.foreground",
  "editorWidget.background",
  "editorWidget.border",
  "errorForeground",
  "focusBorder",
  "foreground",
  "gitDecoration.addedResourceForeground",
  "input.background",
  "list.activeSelectionBackground",
  "list.hoverBackground",
  "list.inactiveSelectionBackground",
  "list.warningForeground",
  "menu.background",
  "menu.foreground",
  "notifications.background",
  "panel.border",
  "scrollbarSlider.background",
  "scrollbarSlider.hoverBackground",
  "sideBar.background",
  "sideBar.border",
  "terminal.ansiGreen",
  "textBlockQuote.background",
  "textCodeBlock.background",
  "textLink.foreground",
  "toolbar.hoverBackground",
] as const;

const COLOR_ID_SET: ReadonlySet<string> = new Set(VSCODE_COLOR_IDS);

/** A bounded, injection-safe CSS colour literal. */
const COLOR_PATTERN =
  /^(?:#[0-9a-f]{3,8}|(?:rgb|rgba|hsl|hsla)\(\s*[-+0-9.%,\s/]+\)|transparent)$/iu;
const UNSAFE_COLOR_CHARS = /[;{}<>"'\\]/u;

/** Whether a value is a safe CSS colour for the wire. */
export function isCssColor(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  if (trimmed === "" || trimmed.length > 96) return false;
  if (UNSAFE_COLOR_CHARS.test(trimmed) || hasControlCharacter(trimmed)) return false;
  return COLOR_PATTERN.test(trimmed);
}

function hasControlCharacter(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The appearance facts the Webview shell reports. */
export interface ThemeMetrics {
  /** VS Code colour id → resolved CSS colour. */
  readonly colors: Readonly<Record<string, string>>;
  /** Measured workbench UI font family (`--vscode-font-family`). */
  readonly uiFontFamily: string;
  /** Measured workbench UI font size (`--vscode-font-size`), or null. */
  readonly uiFontSizePx: number | null;
  /** Shell-side high-contrast hint (diagnostics only; the API kind wins). */
  readonly highContrastHint: boolean;
}

export type ParseThemeMetricsResult =
  | { readonly ok: true; readonly metrics: ThemeMetrics }
  | { readonly ok: false; readonly reason: string };

/**
 * Validate one shell metrics message.
 *
 * Unknown colour keys are ignored (the shell list is generated from
 * {@link VSCODE_COLOR_IDS}); invalid values are ignored rather than trusted. A
 * message with no usable colour is refused so C keeps `waiting` instead of
 * publishing an empty palette.
 */
export function parseThemeMetrics(raw: unknown): ParseThemeMetricsResult {
  if (!isRecord(raw)) return { ok: false, reason: "not-an-object" };
  const colorsRaw = raw.colors;
  if (!isRecord(colorsRaw)) return { ok: false, reason: "colors" };
  const colors: Record<string, string> = {};
  for (const [id, value] of Object.entries(colorsRaw)) {
    if (!COLOR_ID_SET.has(id)) continue;
    if (!isCssColor(value)) continue;
    colors[id] = value.trim();
  }
  if (Object.keys(colors).length === 0) return { ok: false, reason: "no-colors" };

  const family = raw.uiFontFamily;
  if (typeof family !== "string" || family.length > 512 || hasControlCharacter(family)) {
    return { ok: false, reason: "ui-font-family" };
  }
  const size = raw.uiFontSizePx;
  if (size !== null && (typeof size !== "number" || !Number.isFinite(size) || size <= 0)) {
    return { ok: false, reason: "ui-font-size" };
  }
  const highContrastHint = raw.highContrastHint;
  if (typeof highContrastHint !== "boolean") return { ok: false, reason: "high-contrast" };
  return {
    ok: true,
    metrics: {
      colors,
      uiFontFamily: family,
      uiFontSizePx: size === null ? null : Math.round(size * 100) / 100,
      highContrastHint,
    },
  };
}

/** One font role on the wire. */
export interface ThemeFontRole {
  readonly family: string;
  readonly size: number | null;
}

/** The complete managed state C serves for one revision. */
export interface ThemeSyncState {
  readonly protocolVersion: typeof THEME_BRIDGE_PROTOCOL_VERSION;
  readonly source: typeof THEME_BRIDGE_SOURCE;
  readonly instanceId: string;
  readonly revision: number;
  /** Per-revision capability B must echo in its acknowledgement. */
  readonly ackToken: string;
  readonly enabled: boolean;
  readonly resumeEpoch: number;
  readonly followFonts: boolean;
  readonly theme: {
    readonly kind: ThemeKind;
    readonly dark: boolean;
    readonly highContrast: boolean;
    readonly colors: Readonly<Record<string, string>>;
  };
  readonly fonts: {
    readonly ui: ThemeFontRole;
    readonly code: ThemeFontRole;
    readonly terminal: ThemeFontRole;
  } | null;
}

/** Map a `ColorThemeKind` value to the wire kind. */
export function themeKindFor(kind: number): ThemeKind {
  switch (kind) {
    case COLOR_THEME_KIND.DARK:
      return "dark";
    case COLOR_THEME_KIND.HIGH_CONTRAST:
      return "high-contrast";
    case COLOR_THEME_KIND.HIGH_CONTRAST_LIGHT:
      return "high-contrast-light";
    default:
      return "light";
  }
}

/** Whether a kind renders a dark canvas. */
export function isDarkKind(kind: ThemeKind): boolean {
  return kind === "dark" || kind === "high-contrast";
}

/** Whether a kind is a high-contrast variant. */
export function isHighContrastKind(kind: ThemeKind): boolean {
  return kind === "high-contrast" || kind === "high-contrast-light";
}

/** Application status B reports. */
export const THEME_ACK_STATUS = ["applied", "partial", "overridden", "failed", "disabled"] as const;

export type ThemeAckStatus = (typeof THEME_ACK_STATUS)[number];

/** One application acknowledgement from B. */
export interface ThemeAck {
  readonly protocolVersion: typeof THEME_BRIDGE_PROTOCOL_VERSION;
  readonly source: typeof THEME_ACK_SOURCE;
  readonly instanceId: string;
  readonly revision: number;
  readonly ackToken: string;
  readonly status: ThemeAckStatus;
  readonly mode: "managed";
  readonly tokens: { readonly applied: number; readonly dropped: readonly string[] };
  readonly typography: {
    readonly applied: { readonly sizes: readonly string[]; readonly families: readonly string[] };
    readonly restored: readonly string[];
    readonly clamped: readonly {
      readonly role: string;
      readonly requested: number;
      readonly applied: number;
    }[];
  };
  readonly overridden: { readonly preference: boolean; readonly typography: boolean };
  readonly errors: readonly string[];
  readonly pluginVersion: string;
}

export type ParseThemeAckResult =
  { readonly ok: true; readonly ack: ThemeAck } | { readonly ok: false; readonly reason: string };

const ACK_KEYS: ReadonlySet<string> = new Set([
  "protocolVersion",
  "source",
  "instanceId",
  "revision",
  "ackToken",
  "status",
  "mode",
  "tokens",
  "typography",
  "overridden",
  "errors",
  "pluginVersion",
]);

function stringArray(value: unknown, max: number): value is readonly string[] {
  return (
    Array.isArray(value) &&
    value.length <= max &&
    value.every((entry) => typeof entry === "string" && entry.length <= 256)
  );
}

/**
 * Validate one acknowledgement against the revision C currently serves.
 *
 * A stale revision, a foreign instance and an unknown status are refused, so C
 * can never display `applied` for a payload B did not accept.
 */
export function parseThemeAck(
  raw: unknown,
  expected: { instanceId: string; revision: number; ackToken: string },
): ParseThemeAckResult {
  if (!isRecord(raw)) return { ok: false, reason: "not-an-object" };
  for (const key of Object.keys(raw)) {
    if (!ACK_KEYS.has(key)) return { ok: false, reason: "unknown-field" };
  }
  if (raw.protocolVersion !== THEME_BRIDGE_PROTOCOL_VERSION) {
    return { ok: false, reason: "protocol-version" };
  }
  if (raw.source !== THEME_ACK_SOURCE) return { ok: false, reason: "source" };
  if (raw.instanceId !== expected.instanceId) return { ok: false, reason: "instance-mismatch" };
  if (raw.revision !== expected.revision) return { ok: false, reason: "stale-revision" };
  if (typeof raw.ackToken !== "string" || raw.ackToken !== expected.ackToken) {
    return { ok: false, reason: "ack-token" };
  }
  if (
    typeof raw.status !== "string" ||
    !(THEME_ACK_STATUS as readonly string[]).includes(raw.status)
  ) {
    return { ok: false, reason: "status" };
  }
  if (raw.mode !== "managed") return { ok: false, reason: "mode" };
  const tokens = raw.tokens;
  if (!isRecord(tokens)) return { ok: false, reason: "tokens" };
  if (
    typeof tokens.applied !== "number" ||
    !Number.isInteger(tokens.applied) ||
    tokens.applied < 0 ||
    tokens.applied > 1000
  ) {
    return { ok: false, reason: "tokens" };
  }
  if (!stringArray(tokens.dropped, 200)) return { ok: false, reason: "tokens" };

  const typography = raw.typography;
  if (!isRecord(typography) || !isRecord(typography.applied)) {
    return { ok: false, reason: "typography" };
  }
  if (
    !stringArray(typography.applied.sizes, 16) ||
    !stringArray(typography.applied.families, 16) ||
    !stringArray(typography.restored, 16)
  ) {
    return { ok: false, reason: "typography" };
  }
  if (!Array.isArray(typography.clamped) || typography.clamped.length > 16) {
    return { ok: false, reason: "typography" };
  }
  const clamped: Array<{ role: string; requested: number; applied: number }> = [];
  for (const entry of typography.clamped) {
    if (
      !isRecord(entry) ||
      typeof entry.role !== "string" ||
      entry.role.length > 32 ||
      typeof entry.requested !== "number" ||
      typeof entry.applied !== "number"
    ) {
      return { ok: false, reason: "typography" };
    }
    clamped.push({ role: entry.role, requested: entry.requested, applied: entry.applied });
  }
  const overridden = raw.overridden;
  if (
    !isRecord(overridden) ||
    typeof overridden.preference !== "boolean" ||
    typeof overridden.typography !== "boolean"
  ) {
    return { ok: false, reason: "overridden" };
  }
  if (!stringArray(raw.errors, 20)) return { ok: false, reason: "errors" };
  if (typeof raw.pluginVersion !== "string" || raw.pluginVersion.length > 64) {
    return { ok: false, reason: "plugin-version" };
  }
  return {
    ok: true,
    ack: {
      protocolVersion: THEME_BRIDGE_PROTOCOL_VERSION,
      source: THEME_ACK_SOURCE,
      instanceId: raw.instanceId,
      revision: raw.revision,
      ackToken: raw.ackToken,
      status: raw.status as ThemeAckStatus,
      mode: "managed",
      tokens: { applied: tokens.applied, dropped: [...tokens.dropped] },
      typography: {
        applied: {
          sizes: [...typography.applied.sizes],
          families: [...typography.applied.families],
        },
        restored: [...typography.restored],
        clamped,
      },
      overridden: {
        preference: overridden.preference,
        typography: overridden.typography,
      },
      errors: [...raw.errors],
      pluginVersion: raw.pluginVersion,
    },
  };
}

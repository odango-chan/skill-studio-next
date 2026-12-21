/**
 * Managed-mode contract for the SKILL Studio DSH theme.
 *
 * This module is pure TypeScript: no DOM, no Node built-ins, no side effects. It
 * owns the managed wire format, validation, token resolution and typography plan
 * so the browser runtime and the tests use exactly the same rules.
 *
 * ## Where managed state comes from
 *
 * The C-line VS Code integration (SKILL Studio for VS Code) serves the state from
 * the **existing local bridge** it already runs in front of the managed DSH host.
 * The DSH page is same-origin with that bridge, so this plugin fetches
 * `<adapter-prefix>/__skill-studio/theme-state` with no new port, no global
 * profile write and no companion plugin. When the route does not exist the page
 * is not managed by C and the plugin stays in standalone mode.
 *
 * ## Ownership
 *
 *  - C sends VS Code facts only (theme kind, resolved `--vscode-*` colours and
 *    the measured/configured fonts). It never sends SKILL Studio brand values or
 *    DSH token names; the rules below stay the single source.
 *  - B resolves the override layer with the verified contract rules and applies
 *    it through the official `ctx.theme.overrideTokens` API.
 *  - Typography is applied to the verified DSH body custom properties, with the
 *    previous inline value snapshotted before the first write and restored when
 *    the role is no longer managed. B never calls the durable `setFontSize` /
 *    `setFontFamily` settings writers from managed mode.
 *  - The colour-scheme preference follows VS Code through the official
 *    `ctx.theme.setTheme` entry (snapshotted and restored), never by writing
 *    presenter attributes or CSS on the DSH document element.
 */

import type { TokenMap } from "./contract.js";
import {
  BRAND_PALETTE,
  isCssColor,
  resolveOverrides,
  standaloneOverrides,
  THEME_LAYER_SOURCE,
} from "./contract.js";

/** Version of the managed wire contract. */
export const MANAGED_PROTOCOL_VERSION = "1.0";

/** Source marker the C-line state must carry. */
export const MANAGED_SOURCE = "skill-studio-vscode";

/** Source marker this plugin echoes in an acknowledgement. */
export const MANAGED_ACK_SOURCE = "dsh-theme";

/** Path (relative to the adapter prefix) that serves the managed state. */
export const MANAGED_STATE_PATH = "__skill-studio/theme-state";

/** Path (relative to the adapter prefix) that receives the application ack. */
export const MANAGED_ACK_PATH = "__skill-studio/theme-state/ack";

/** Theme kinds the wire contract accepts. */
export const MANAGED_THEME_KINDS = [
  "light",
  "dark",
  "high-contrast",
  "high-contrast-light",
] as const;

export type ManagedThemeKind = (typeof MANAGED_THEME_KINDS)[number];

/** One font role in the managed state. */
export interface ManagedFontRole {
  /** Comma-separated CSS family list; `''` keeps the DSH built-in stack. */
  readonly family: string;
  /** Requested size in px, or null when VS Code does not expose one. */
  readonly size: number | null;
}

/** The three typography roles C can map. */
export interface ManagedFonts {
  readonly ui: ManagedFontRole;
  readonly code: ManagedFontRole;
  readonly terminal: ManagedFontRole;
}

/** The VS Code appearance facts carried by one managed revision. */
export interface ManagedTheme {
  readonly kind: ManagedThemeKind;
  readonly dark: boolean;
  readonly highContrast: boolean;
  /** VS Code colour id → resolved CSS colour. */
  readonly colors: Readonly<Record<string, string>>;
}

/** One complete managed revision. */
export interface ManagedState {
  readonly protocolVersion: typeof MANAGED_PROTOCOL_VERSION;
  readonly source: typeof MANAGED_SOURCE;
  readonly instanceId: string;
  readonly revision: number;
  readonly enabled: boolean;
  /** Per-revision capability echoed in the acknowledgement. */
  readonly ackToken: string;
  /** Monotonic counter that clears a user's manual override when it changes. */
  readonly resumeEpoch: number;
  readonly followFonts: boolean;
  readonly theme: ManagedTheme;
  readonly fonts: ManagedFonts | null;
}

/** Stable rejection reasons for a malformed managed state. */
export type ManagedStateReason =
  | "not-an-object"
  | "ack-token"
  | "unknown-field"
  | "protocol-version"
  | "source"
  | "instance-id"
  | "revision"
  | "enabled"
  | "resume-epoch"
  | "follow-fonts"
  | "theme"
  | "theme-kind"
  | "theme-scheme"
  | "colors"
  | "fonts"
  | "font-family"
  | "font-size";

export type ParseManagedStateResult =
  | { readonly ok: true; readonly state: ManagedState }
  | { readonly ok: false; readonly reason: ManagedStateReason };

/** Exact top-level keys; an unknown key is a protocol mismatch, not data. */
const STATE_KEYS: ReadonlySet<string> = new Set([
  "protocolVersion",
  "source",
  "instanceId",
  "revision",
  "enabled",
  "ackToken",
  "resumeEpoch",
  "followFonts",
  "theme",
  "fonts",
]);

const THEME_KEYS: ReadonlySet<string> = new Set(["kind", "dark", "highContrast", "colors"]);
const FONT_ROLE_KEYS: ReadonlySet<string> = new Set(["family", "size"]);
const FONTS_KEYS: ReadonlySet<string> = new Set(["ui", "code", "terminal"]);

/** A bounded, log-safe instance id. */
const INSTANCE_ID_PATTERN = /^[A-Za-z0-9._:-]{1,128}$/u;
/** A per-revision ack capability. */
const ACK_TOKEN_PATTERN = /^[A-Za-z0-9_-]{8,128}$/u;
/** A VS Code colour id (dotted identifier), bounded. */
const COLOR_ID_PATTERN = /^[A-Za-z][A-Za-z0-9.]{0,80}$/u;
/** At most this many colour probes are accepted in one revision. */
const MAX_COLORS = 200;
/** A font-family list is bounded; anything longer is refused, not truncated. */
const MAX_FAMILY_LENGTH = 512;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasOnlyKeys(value: Record<string, unknown>, allowed: ReadonlySet<string>): boolean {
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) return false;
  }
  return true;
}

function isIntegerAtLeast(value: unknown, minimum: number): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= minimum;
}

/** Whether a value contains an ASCII control character. */
function hasControlCharacter(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
}

/** Validate one colour map: known-shape ids, safe CSS colours, bounded size. */
function parseColors(raw: unknown): Record<string, string> | null {
  if (!isRecord(raw)) return null;
  const entries = Object.entries(raw);
  if (entries.length === 0 || entries.length > MAX_COLORS) return null;
  const colors: Record<string, string> = {};
  for (const [id, value] of entries) {
    if (!COLOR_ID_PATTERN.test(id)) return null;
    if (!isCssColor(value)) return null;
    colors[id] = value.trim();
  }
  return colors;
}

/** Validate one font role. */
function parseFontRole(raw: unknown): ManagedFontRole | null {
  if (!isRecord(raw) || !hasOnlyKeys(raw, FONT_ROLE_KEYS)) return null;
  const family = raw.family;
  if (typeof family !== "string" || family.length > MAX_FAMILY_LENGTH) return null;
  if (hasControlCharacter(family)) return null;
  const size = raw.size;
  if (size !== null && (typeof size !== "number" || !Number.isFinite(size))) return null;
  return {
    family,
    size: typeof size === "number" ? size : null,
  };
}

/** Validate the fonts block; `null` means "do not manage typography". */
function parseFonts(raw: unknown): ManagedFonts | null | undefined {
  if (raw === null || raw === undefined) return null;
  if (!isRecord(raw) || !hasOnlyKeys(raw, FONTS_KEYS)) return undefined;
  const ui = parseFontRole(raw.ui);
  const code = parseFontRole(raw.code);
  const terminal = parseFontRole(raw.terminal);
  if (ui === null || code === null || terminal === null) return undefined;
  return { ui, code, terminal };
}

/**
 * Validate one raw managed state.
 *
 * Validation is fail-closed and ordered: envelope, identity, revision, control
 * flags, theme, fonts. A rejected revision never touches the theme.
 */
export function parseManagedState(raw: unknown): ParseManagedStateResult {
  if (!isRecord(raw)) return { ok: false, reason: "not-an-object" };
  if (!hasOnlyKeys(raw, STATE_KEYS)) return { ok: false, reason: "unknown-field" };
  if (raw.protocolVersion !== MANAGED_PROTOCOL_VERSION) {
    return { ok: false, reason: "protocol-version" };
  }
  if (raw.source !== MANAGED_SOURCE) return { ok: false, reason: "source" };
  if (typeof raw.instanceId !== "string" || !INSTANCE_ID_PATTERN.test(raw.instanceId)) {
    return { ok: false, reason: "instance-id" };
  }
  if (!isIntegerAtLeast(raw.revision, 1)) return { ok: false, reason: "revision" };
  if (typeof raw.enabled !== "boolean") return { ok: false, reason: "enabled" };
  if (typeof raw.ackToken !== "string" || !ACK_TOKEN_PATTERN.test(raw.ackToken)) {
    return { ok: false, reason: "ack-token" };
  }
  if (!isIntegerAtLeast(raw.resumeEpoch, 0)) return { ok: false, reason: "resume-epoch" };
  if (typeof raw.followFonts !== "boolean") return { ok: false, reason: "follow-fonts" };

  const theme = raw.theme;
  if (!isRecord(theme) || !hasOnlyKeys(theme, THEME_KEYS)) return { ok: false, reason: "theme" };
  const kind = theme.kind;
  if (typeof kind !== "string" || !(MANAGED_THEME_KINDS as readonly string[]).includes(kind)) {
    return { ok: false, reason: "theme-kind" };
  }
  if (typeof theme.dark !== "boolean" || typeof theme.highContrast !== "boolean") {
    return { ok: false, reason: "theme-scheme" };
  }
  // The flags must agree with the kind; a mismatch would fold tokens onto the
  // wrong DSH slot.
  const expectedDark = kind === "dark" || kind === "high-contrast";
  const expectedHighContrast = kind === "high-contrast" || kind === "high-contrast-light";
  if (theme.dark !== expectedDark || theme.highContrast !== expectedHighContrast) {
    return { ok: false, reason: "theme-scheme" };
  }
  let colors = parseColors(theme.colors);
  if (colors === null) {
    // A disabled state may legitimately carry no workbench colours yet; it only
    // tells B to return to standalone. An enabled state must carry a real set.
    if (!raw.enabled && isRecord(theme.colors) && Object.keys(theme.colors).length === 0) {
      colors = {};
    } else {
      return { ok: false, reason: "colors" };
    }
  }
  const fonts = parseFonts(raw.fonts);
  if (fonts === undefined) return { ok: false, reason: "fonts" };

  return {
    ok: true,
    state: {
      protocolVersion: MANAGED_PROTOCOL_VERSION,
      source: MANAGED_SOURCE,
      instanceId: raw.instanceId,
      revision: raw.revision,
      enabled: raw.enabled,
      ackToken: raw.ackToken,
      resumeEpoch: raw.resumeEpoch,
      followFonts: raw.followFonts,
      theme: {
        kind: kind as ManagedThemeKind,
        dark: theme.dark,
        highContrast: theme.highContrast,
        colors,
      },
      fonts,
    },
  };
}

/** Diagnostics from one managed token resolution. */
export interface ManagedTokenResolution {
  /** The folded override layer; both slots carry the VS Code-resolved value. */
  readonly tokens: TokenMap;
  /** Why a token was not applied, when it was refused. */
  readonly dropped: readonly string[];
  /** High-contrast fallback diagnostics (null outside high contrast). */
  readonly highContrast: ReturnType<typeof resolveOverrides>["highContrast"];
}

/**
 * Resolve the managed override layer with the verified contract.
 *
 * `resolveOverrides` is the single owner of the brand/neutral/context rules and
 * of high-contrast precedence. The resulting pairs are folded onto the scheme VS
 * Code actually renders, because DSH picks the slot for its own preference and
 * the managed frame must match VS Code even if that preference is `system`.
 */
export function resolveManagedTokens(state: ManagedState): ManagedTokenResolution {
  const resolved = resolveOverrides({
    highContrast: state.theme.highContrast,
    dark: state.theme.dark,
    colors: state.theme.colors,
  });
  const scheme = state.theme.dark ? "dark" : "light";
  const tokens: TokenMap = {};
  const dropped: string[] = [];
  for (const [name, pair] of Object.entries(resolved.tokens)) {
    const value = pair[scheme];
    if (!isCssColor(value)) {
      dropped.push(name);
      continue;
    }
    tokens[name] = { light: value, dark: value };
  }
  return {
    tokens,
    dropped,
    highContrast: resolved.highContrast,
  };
}

/** The standalone brand layer, re-exported so the runtime has one entry. */
export function resolvedStandaloneTokens(): TokenMap {
  return standaloneOverrides();
}

/** Override-layer source used for both standalone and managed layers. */
export const MANAGED_LAYER_SOURCE = THEME_LAYER_SOURCE;

/** Fixed brand accents used only for display diagnostics, never applied alone. */
export function brandAccent(dark: boolean): string {
  return dark ? BRAND_PALETTE.dark.accent : BRAND_PALETTE.light.accent;
}

/** CSS generic families that must stay unquoted. */
const GENERIC_FAMILIES = new Set([
  "serif",
  "sans-serif",
  "monospace",
  "cursive",
  "fantasy",
  "system-ui",
  "ui-serif",
  "ui-sans-serif",
  "ui-monospace",
  "ui-rounded",
  "emoji",
  "math",
  "fangsong",
  "-apple-system",
  "blinkmacsystemfont",
]);

/**
 * Normalize a font list exactly like `@deepseek-ai/dsh-client-ui-theme`.
 *
 * Quotes, backslashes, angle brackets and control characters are dropped, every
 * non-generic name is double quoted, and an empty result means "built-in stack".
 */
export function normalizeFontFamily(value: string): string {
  return value
    .split(",")
    .map((name) => stripUnsafeFamilyCharacters(name).replace(/\s+/gu, " ").trim())
    .filter((name) => name !== "")
    .map((name) => (GENERIC_FAMILIES.has(name.toLowerCase()) ? name : `"${name}"`))
    .join(", ");
}

/** Drop CSS-unsafe characters from one family name (quotes, angles, controls). */
function stripUnsafeFamilyCharacters(value: string): string {
  let result = "";
  for (const character of value) {
    if (
      character === '"' ||
      character === "'" ||
      character === "\\" ||
      character === "<" ||
      character === ">"
    ) {
      continue;
    }
    const code = character.codePointAt(0) ?? 0;
    if (code < 0x20 || code === 0x7f) continue;
    result += character;
  }
  return result;
}

/** One managed font role: its DSH body variables and accepted px range. */
export interface FontRoleSpec {
  readonly sizeVariable: string;
  readonly familyVariable: string;
  readonly min: number;
  readonly max: number;
}

/**
 * The verified DSH 0.2.2-rc.5 typography consumer variables.
 *
 * These are the same properties DSH's own presenter writes on `<body>`; managed
 * mode writes the same names and restores the previous inline value.
 */
export const FONT_ROLE_SPECS: Readonly<Record<"text" | "code" | "terminal", FontRoleSpec>> =
  Object.freeze({
    text: {
      sizeVariable: "--dsh-content-font-size",
      familyVariable: "--dsh-font-family-text",
      min: 10,
      max: 22,
    },
    code: {
      sizeVariable: "--dsh-code-font-size",
      familyVariable: "--dsh-font-family-code",
      min: 10,
      max: 16,
    },
    terminal: {
      sizeVariable: "--dsh-terminal-font-size",
      familyVariable: "--dsh-font-family-terminal",
      min: 10,
      max: 20,
    },
  });

/** One clamped font size, reported so C can show `partial` instead of guessing. */
export interface FontClamp {
  readonly role: "text" | "code" | "terminal";
  readonly requested: number;
  readonly applied: number;
}

/** The typography variables one managed revision wants to own. */
export interface TypographyPlan {
  readonly variables: ReadonlyMap<string, string>;
  readonly clamped: readonly FontClamp[];
  /** Roles whose size or family is actually managed. */
  readonly roles: readonly ("text" | "code" | "terminal")[];
}

/** Clamp one requested size into a role's accepted range. */
export function clampFontSize(
  role: "text" | "code" | "terminal",
  size: number,
): { value: number; clamped: boolean } {
  const spec = FONT_ROLE_SPECS[role];
  const rounded = Math.round(size);
  const value = Math.max(spec.min, Math.min(spec.max, rounded));
  return { value, clamped: value !== rounded };
}

/**
 * Build the typography plan for one state.
 *
 * `followFonts: false`, a null `fonts` block or a role with neither a usable
 * size nor a usable family contributes no variable, which makes the runtime
 * restore that role to DSH's own value.
 */
export function planTypography(state: ManagedState): TypographyPlan {
  const variables = new Map<string, string>();
  const clamped: FontClamp[] = [];
  const roles: ("text" | "code" | "terminal")[] = [];
  if (!state.enabled || !state.followFonts || state.fonts === null) {
    return { variables, clamped, roles };
  }
  const mapping: Array<{
    role: "text" | "code" | "terminal";
    source: ManagedFontRole;
  }> = [
    { role: "text", source: state.fonts.ui },
    { role: "code", source: state.fonts.code },
    { role: "terminal", source: state.fonts.terminal },
  ];
  for (const { role, source } of mapping) {
    const spec = FONT_ROLE_SPECS[role];
    let used = false;
    if (typeof source.size === "number" && Number.isFinite(source.size)) {
      const { value, clamped: wasClamped } = clampFontSize(role, source.size);
      variables.set(spec.sizeVariable, `${value}px`);
      if (wasClamped) {
        clamped.push({ role, requested: source.size, applied: value });
      }
      used = true;
    }
    const family = normalizeFontFamily(source.family);
    if (family !== "") {
      variables.set(spec.familyVariable, family);
      used = true;
    }
    if (used) roles.push(role);
  }
  return { variables, clamped, roles };
}

/** The DSH colour-scheme preference that follows one VS Code theme kind. */
export function preferenceFor(state: ManagedState): "light" | "dark" {
  return state.theme.dark ? "dark" : "light";
}

/** Stable application status reported in the acknowledgement. */
export const MANAGED_STATUS = Object.freeze({
  APPLIED: "applied",
  PARTIAL: "partial",
  OVERRIDDEN: "overridden",
  FAILED: "failed",
  DISABLED: "disabled",
} as const);

export type ManagedStatus = (typeof MANAGED_STATUS)[keyof typeof MANAGED_STATUS];

/** Typography facts reported back to C. */
export interface TypographyReport {
  readonly applied: { readonly sizes: readonly string[]; readonly families: readonly string[] };
  readonly restored: readonly string[];
  readonly clamped: readonly FontClamp[];
}

/** One application acknowledgement posted back through the local bridge. */
export interface ManagedAck {
  readonly protocolVersion: typeof MANAGED_PROTOCOL_VERSION;
  readonly source: typeof MANAGED_ACK_SOURCE;
  readonly instanceId: string;
  readonly revision: number;
  readonly ackToken: string;
  readonly status: ManagedStatus;
  readonly mode: "managed";
  readonly tokens: { readonly applied: number; readonly dropped: readonly string[] };
  readonly typography: TypographyReport;
  readonly overridden: { readonly preference: boolean; readonly typography: boolean };
  readonly errors: readonly string[];
  readonly pluginVersion: string;
}

/** Build the ack object; callers JSON-encode it unchanged. */
export function buildAck(input: {
  state: ManagedState;
  status: ManagedStatus;
  tokenCount: number;
  dropped?: readonly string[];
  typography?: TypographyReport;
  overridden?: { preference: boolean; typography: boolean };
  errors?: readonly string[];
  pluginVersion: string;
}): ManagedAck {
  return {
    protocolVersion: MANAGED_PROTOCOL_VERSION,
    source: MANAGED_ACK_SOURCE,
    instanceId: input.state.instanceId,
    revision: input.state.revision,
    ackToken: input.state.ackToken,
    status: input.status,
    mode: "managed",
    tokens: { applied: input.tokenCount, dropped: [...(input.dropped ?? [])] },
    typography: input.typography ?? {
      applied: { sizes: [], families: [] },
      restored: [],
      clamped: [],
    },
    overridden: input.overridden ?? { preference: false, typography: false },
    errors: [...(input.errors ?? [])],
    pluginVersion: input.pluginVersion,
  };
}

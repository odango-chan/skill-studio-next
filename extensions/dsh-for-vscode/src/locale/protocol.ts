/**
 * Locale bridge contract (C side, `vscode`-free).
 *
 * C owns the VS Code display language fact and serves it through the existing
 * loopback adapter. The B `ca-mode` client follows that fact in a managed
 * instance and acknowledges the observed DSH locale. Standalone DSH never sees
 * this route, so it keeps following its own persisted locale.
 */

/** Version of the C↔B locale wire contract. */
export const LOCALE_BRIDGE_PROTOCOL_VERSION = "1.0";
/** Source marker carried by C's state. */
export const LOCALE_BRIDGE_SOURCE = "skill-studio-vscode";
/** Source marker B echoes in an acknowledgement. */
export const LOCALE_ACK_SOURCE = "ca-mode";

/** Paths relative to the adapter prefix. */
export const LOCALE_STATE_PATH = "__skill-studio/locale-state";
export const LOCALE_ACK_PATH = "__skill-studio/locale-state/ack";

/** Locales this phase can render. Unsupported languages fall back to English. */
export const CA_MODE_LOCALES = ["zh", "en"] as const;
export type CaModeLocale = (typeof CA_MODE_LOCALES)[number];
export const CA_MODE_FALLBACK_LOCALE: CaModeLocale = "en";

/** The VS Code language mapped to one CA Mode locale. */
export interface MappedVsCodeLanguage {
  readonly vscodeLanguage: string;
  readonly locale: CaModeLocale;
  /** True when the primary VS Code language tag is one this phase supports. */
  readonly supported: boolean;
  /** True when the unsupported language fell back to English. */
  readonly fallback: boolean;
}

/**
 * Map a VS Code display-language tag to a CA Mode locale.
 *
 * VS Code reports the language selected in its locale UI (`vscode.env.language`),
 * for example `zh-cn` or `en`. Only a supported primary tag is honoured; every
 * other value uses the English fallback. This never consults the OS region,
 * browser language or an Agent conversation.
 */
export function mapVsCodeLanguage(language: unknown): MappedVsCodeLanguage {
  const raw = typeof language === "string" ? language.trim() : "";
  const normalized = raw.toLowerCase().replaceAll("_", "-");
  const primary = normalized.split("-")[0] ?? "";
  if (primary === "zh" || primary === "en") {
    return {
      vscodeLanguage: raw,
      locale: primary,
      supported: true,
      fallback: false,
    };
  }
  return {
    vscodeLanguage: raw,
    locale: CA_MODE_FALLBACK_LOCALE,
    supported: false,
    fallback: true,
  };
}

/** One complete C locale revision served to the B client. */
export interface LocaleBridgeState {
  readonly protocolVersion: typeof LOCALE_BRIDGE_PROTOCOL_VERSION;
  readonly source: typeof LOCALE_BRIDGE_SOURCE;
  readonly instanceId: string;
  /** Identity of one C LocaleSync lifetime; an Extension Host reload gets a new value. */
  readonly bridgeGeneration: string;
  readonly revision: number;
  /** Per-revision capability B must echo in its acknowledgement. */
  readonly ackToken: string;
  /** The raw `vscode.env.language` value, for diagnostics. */
  readonly vscodeLanguage: string;
  /** The locale the B plugin should make active in this managed DSH instance. */
  readonly locale: CaModeLocale;
  /** True when the VS Code primary language is supported. */
  readonly supported: boolean;
  /** True when an unsupported VS Code language was mapped to English. */
  readonly fallback: boolean;
}

/** One B-side acknowledgement of the observed DSH locale. */
export interface LocaleAck {
  readonly protocolVersion: typeof LOCALE_BRIDGE_PROTOCOL_VERSION;
  readonly source: typeof LOCALE_ACK_SOURCE;
  readonly instanceId: string;
  readonly bridgeGeneration: string;
  readonly revision: number;
  readonly ackToken: string;
  /** The locale C requested in this revision. */
  readonly requested: CaModeLocale;
  /** The DSH locale observed after B applied or reused it. */
  readonly active: string;
  readonly applied: boolean;
  readonly pluginVersion: string;
  readonly error: string | null;
}

export type ParseLocaleAckResult =
  { readonly ok: true; readonly ack: LocaleAck } | { readonly ok: false; readonly reason: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function boundedText(value: unknown, max: number): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= max;
}

function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

function isLocale(value: unknown): value is CaModeLocale {
  return value === "zh" || value === "en";
}

/** Validate one B-side acknowledgement. Extra diagnostic fields are tolerated. */
export function parseLocaleAck(raw: unknown): ParseLocaleAckResult {
  if (!isRecord(raw)) return { ok: false, reason: "not-an-object" };
  if (raw.protocolVersion !== LOCALE_BRIDGE_PROTOCOL_VERSION) {
    return { ok: false, reason: "protocol-version" };
  }
  if (raw.source !== LOCALE_ACK_SOURCE) return { ok: false, reason: "source" };
  if (!boundedText(raw.instanceId, 128)) return { ok: false, reason: "instance-id" };
  if (!boundedText(raw.bridgeGeneration, 128)) {
    return { ok: false, reason: "bridge-generation" };
  }
  if (!isNonNegativeInteger(raw.revision)) return { ok: false, reason: "revision" };
  if (!boundedText(raw.ackToken, 128)) return { ok: false, reason: "ack-token" };
  if (!isLocale(raw.requested)) return { ok: false, reason: "requested" };
  if (!boundedText(raw.active, 32)) return { ok: false, reason: "active" };
  if (typeof raw.applied !== "boolean") return { ok: false, reason: "applied" };
  if (!boundedText(raw.pluginVersion, 64)) return { ok: false, reason: "plugin-version" };
  if (raw.error !== null && !(typeof raw.error === "string" && raw.error.length <= 512)) {
    return { ok: false, reason: "error" };
  }
  return {
    ok: true,
    ack: {
      protocolVersion: LOCALE_BRIDGE_PROTOCOL_VERSION,
      source: LOCALE_ACK_SOURCE,
      instanceId: raw.instanceId,
      bridgeGeneration: raw.bridgeGeneration,
      revision: raw.revision,
      ackToken: raw.ackToken,
      requested: raw.requested,
      active: raw.active,
      applied: raw.applied,
      pluginVersion: raw.pluginVersion,
      error: raw.error,
    },
  };
}

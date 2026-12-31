import { describe, expect, it } from "vitest";
import {
  isDarkKind,
  isHighContrastKind,
  parseThemeAck,
  parseThemeMetrics,
  THEME_ACK_SOURCE,
  THEME_BRIDGE_PROTOCOL_VERSION,
  themeKindFor,
  VSCODE_COLOR_IDS,
} from "../../src/theme/protocol.js";

describe("theme metrics validation", () => {
  const metrics = {
    colors: {
      "editor.background": "#ffffff",
      foreground: "#1f1f1f",
      "button.background": "rgba(12, 142, 123, 0.8)",
    },
    uiFontFamily: "Inter, system-ui",
    uiFontSizePx: 13,
    highContrastHint: false,
  };

  it("accepts known ids and resolved CSS colours", () => {
    const parsed = parseThemeMetrics(metrics);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.metrics.colors["editor.background"]).toBe("#ffffff");
    expect(parsed.metrics.uiFontSizePx).toBe(13);
  });

  it("ignores unknown ids and unsafe values rather than trusting them", () => {
    const parsed = parseThemeMetrics({
      ...metrics,
      colors: {
        "editor.background": "#ffffff",
        unknown: "#123456",
        foreground: "#fff;}",
      },
    });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.metrics.colors).toEqual({ "editor.background": "#ffffff" });
  });

  it("refuses a message with no usable colour", () => {
    expect(parseThemeMetrics({ ...metrics, colors: {} })).toEqual({
      ok: false,
      reason: "no-colors",
    });
    expect(parseThemeMetrics({ ...metrics, colors: { unknown: "#123456" } })).toEqual({
      ok: false,
      reason: "no-colors",
    });
  });

  it("refuses a malformed UI font or size", () => {
    expect(parseThemeMetrics({ ...metrics, uiFontFamily: 7 })).toEqual({
      ok: false,
      reason: "ui-font-family",
    });
    expect(parseThemeMetrics({ ...metrics, uiFontSizePx: 0 })).toEqual({
      ok: false,
      reason: "ui-font-size",
    });
    expect(parseThemeMetrics({ ...metrics, uiFontSizePx: "13" })).toEqual({
      ok: false,
      reason: "ui-font-size",
    });
  });

  it("maps VS Code kinds without guessing", () => {
    expect(themeKindFor(1)).toBe("light");
    expect(themeKindFor(2)).toBe("dark");
    expect(themeKindFor(3)).toBe("high-contrast");
    expect(themeKindFor(4)).toBe("high-contrast-light");
    expect(isDarkKind("high-contrast")).toBe(true);
    expect(isDarkKind("high-contrast-light")).toBe(false);
    expect(isHighContrastKind("high-contrast-light")).toBe(true);
    expect(isHighContrastKind("light")).toBe(false);
  });

  it("probes the same editor.background the token contract consumes", () => {
    expect(VSCODE_COLOR_IDS).toContain("editor.background");
    expect(VSCODE_COLOR_IDS).toContain("focusBorder");
    expect(new Set(VSCODE_COLOR_IDS).size).toBe(VSCODE_COLOR_IDS.length);
  });
});

function ack(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    protocolVersion: THEME_BRIDGE_PROTOCOL_VERSION,
    source: THEME_ACK_SOURCE,
    instanceId: "instance-01",
    revision: 5,
    ackToken: "ack-token-0001",
    status: "applied",
    mode: "managed",
    tokens: { applied: 88, dropped: [] },
    typography: {
      applied: { sizes: ["--dsh-content-font-size"], families: ["--dsh-font-family-text"] },
      restored: [],
      clamped: [],
    },
    overridden: { preference: false, typography: false },
    errors: [],
    pluginVersion: "0.2.0",
    ...overrides,
  };
}

describe("theme acknowledgement validation", () => {
  const expected = { instanceId: "instance-01", revision: 5, ackToken: "ack-token-0001" };

  it("accepts the exact revision and instance", () => {
    const parsed = parseThemeAck(ack(), expected);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.ack.status).toBe("applied");
    expect(parsed.ack.tokens.applied).toBe(88);
  });

  it("refuses a stale revision and a foreign instance", () => {
    expect(parseThemeAck(ack({ revision: 4 }), expected)).toEqual({
      ok: false,
      reason: "stale-revision",
    });
    expect(parseThemeAck(ack({ instanceId: "other" }), expected)).toEqual({
      ok: false,
      reason: "instance-mismatch",
    });
  });

  it("refuses an unknown field, status or plugin identity", () => {
    expect(parseThemeAck(ack({ extra: true }), expected)).toEqual({
      ok: false,
      reason: "unknown-field",
    });
    expect(parseThemeAck(ack({ status: "maybe" }), expected)).toEqual({
      ok: false,
      reason: "status",
    });
    expect(parseThemeAck(ack({ source: "other" }), expected)).toEqual({
      ok: false,
      reason: "source",
    });
  });

  it("refuses a malformed token or typography report", () => {
    expect(parseThemeAck(ack({ tokens: { applied: -1, dropped: [] } }), expected)).toEqual({
      ok: false,
      reason: "tokens",
    });
    expect(
      parseThemeAck(
        ack({ typography: { applied: { sizes: "x", families: [] }, restored: [], clamped: [] } }),
        expected,
      ),
    ).toEqual({ ok: false, reason: "typography" });
  });

  it("refuses oversized arrays instead of logging arbitrary input", () => {
    expect(parseThemeAck(ack({ errors: Array.from({ length: 21 }, () => "e") }), expected)).toEqual(
      { ok: false, reason: "errors" },
    );
  });

  it("carries the explicit overridden flags", () => {
    const parsed = parseThemeAck(
      ack({ status: "overridden", overridden: { preference: true, typography: false } }),
      expected,
    );
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.ack.overridden).toEqual({ preference: true, typography: false });
  });
});

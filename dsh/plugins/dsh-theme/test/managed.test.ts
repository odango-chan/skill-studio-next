import { describe, expect, it } from "vitest";
import { CONTRACT_VERSION, DSH_TOKEN_NAMES, THEME_LAYER_SOURCE } from "../src/contract.js";
import {
  buildAck,
  clampFontSize,
  FONT_ROLE_SPECS,
  MANAGED_PROTOCOL_VERSION,
  MANAGED_SOURCE,
  type ManagedState,
  normalizeFontFamily,
  parseManagedState,
  planTypography,
  preferenceFor,
  resolveManagedTokens,
} from "../src/managed.js";

/** A complete, valid managed state; individual tests override one field. */
function validState(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    protocolVersion: MANAGED_PROTOCOL_VERSION,
    source: MANAGED_SOURCE,
    instanceId: "instance-01",
    revision: 3,
    enabled: true,
    ackToken: "ack-token-0001",
    resumeEpoch: 0,
    followFonts: true,
    theme: {
      kind: "dark",
      dark: true,
      highContrast: false,
      colors: {
        "editor.background": "#15171b",
        "sideBar.background": "#1b1e24",
        foreground: "#e6ebf2",
        "button.background": "#087e72",
        focusBorder: "#2fb39c",
      },
    },
    fonts: {
      ui: { family: "Inter, system-ui", size: 13 },
      code: { family: "Fira Code, monospace", size: 15 },
      terminal: { family: "Menlo, monospace", size: 13 },
    },
    ...overrides,
  };
}

function parse(raw: Record<string, unknown>): ManagedState {
  const result = parseManagedState(raw);
  if (!result.ok) throw new Error(`expected valid state, got ${result.reason}`);
  return result.state;
}

describe("managed state contract", () => {
  it("accepts the complete wire state and freezes the mapped facts", () => {
    const state = parse(validState());
    expect(state.instanceId).toBe("instance-01");
    expect(state.revision).toBe(3);
    expect(state.theme.colors["editor.background"]).toBe("#15171b");
    expect(state.fonts?.code).toEqual({ family: "Fira Code, monospace", size: 15 });
  });

  it("refuses unknown fields instead of silently ignoring a protocol drift", () => {
    expect(parseManagedState(validState({ extra: true }))).toEqual({
      ok: false,
      reason: "unknown-field",
    });
    expect(
      parseManagedState(
        validState({
          theme: { kind: "light", dark: false, highContrast: false, colors: {}, extra: 1 },
        }),
      ),
    ).toEqual({ ok: false, reason: "theme" });
  });

  it("refuses a protocol version, source, instance id or revision it does not speak", () => {
    expect(parseManagedState(validState({ protocolVersion: "2.0" }))).toEqual({
      ok: false,
      reason: "protocol-version",
    });
    expect(parseManagedState(validState({ source: "other" }))).toEqual({
      ok: false,
      reason: "source",
    });
    expect(parseManagedState(validState({ instanceId: "" }))).toEqual({
      ok: false,
      reason: "instance-id",
    });
    expect(parseManagedState(validState({ revision: 0 }))).toEqual({
      ok: false,
      reason: "revision",
    });
  });

  it("refuses a kind whose scheme flags disagree", () => {
    expect(
      parseManagedState(
        validState({
          theme: {
            kind: "high-contrast",
            dark: false,
            highContrast: true,
            colors: { "editor.background": "#000000" },
          },
        }),
      ),
    ).toEqual({ ok: false, reason: "theme-scheme" });
  });

  it("refuses an unsafe or malformed colour probe", () => {
    for (const value of ["red;}", "url(x)", "#12", "", 42]) {
      expect(
        parseManagedState(
          validState({
            theme: {
              kind: "light",
              dark: false,
              highContrast: false,
              colors: { "editor.background": value },
            },
          }),
        ),
      ).toEqual({ ok: false, reason: "colors" });
    }
  });

  it("allows an empty colour map only for a disabled state", () => {
    const empty = {
      kind: "light",
      dark: false,
      highContrast: false,
      colors: {},
    };
    expect(parseManagedState(validState({ enabled: false, theme: empty })).ok).toBe(true);
    expect(parseManagedState(validState({ enabled: true, theme: empty }))).toEqual({
      ok: false,
      reason: "colors",
    });
  });

  it("refuses a malformed fonts block", () => {
    expect(parseManagedState(validState({ fonts: { ui: { family: 1, size: 13 } } }))).toEqual({
      ok: false,
      reason: "fonts",
    });
    expect(
      parseManagedState(
        validState({ fonts: { ui: { family: "x", size: "13" }, code: null, terminal: null } }),
      ),
    ).toEqual({ ok: false, reason: "fonts" });
  });
});

describe("managed token resolution", () => {
  it("uses the verified contract rules and the DSH allow-list", () => {
    const state = parse(validState());
    const resolved = resolveManagedTokens(state);
    const names = Object.keys(resolved.tokens);
    expect(names.length).toBeGreaterThan(40);
    for (const name of names) expect(DSH_TOKEN_NAMES).toContain(name);
    expect(resolved.dropped).toEqual([]);
    // Managed state follows the host: the dark editor background is the DSH
    // base surface, not the standalone brand value.
    expect(resolved.tokens["--dsw-alias-bg-base"]).toEqual({
      light: "#15171b",
      dark: "#15171b",
    });
  });

  it("folds both slots onto the VS Code scheme", () => {
    const state = parse(validState());
    const resolved = resolveManagedTokens(state);
    for (const [name, pair] of Object.entries(resolved.tokens)) {
      expect(pair.light, name).toBe(pair.dark);
    }
  });

  it("defers every rule to the host in high contrast and reports the fallback", () => {
    const state = parse(
      validState({
        theme: {
          kind: "high-contrast-light",
          dark: false,
          highContrast: true,
          colors: {
            "editor.background": "#ffffff",
            foreground: "#000000",
            contrastBorder: "#000000",
            focusBorder: "#000000",
          },
        },
      }),
    );
    const resolved = resolveManagedTokens(state);
    expect(resolved.highContrast).not.toBeNull();
    expect(resolved.tokens["--dsw-alias-brand-primary"]).toEqual({
      light: "#000000",
      dark: "#000000",
    });
  });

  it("reports the VS Code rule preference per scheme", () => {
    expect(preferenceFor(parse(validState()))).toBe("dark");
    expect(
      preferenceFor(
        parse(
          validState({
            theme: {
              kind: "light",
              dark: false,
              highContrast: false,
              colors: { "editor.background": "#fff" },
            },
          }),
        ),
      ),
    ).toBe("light");
  });
});

describe("typography plan", () => {
  it("normalizes families exactly like the DSH font settings writer", () => {
    expect(normalizeFontFamily('Inter, "Fira Code", system-ui')).toBe(
      '"Inter", "Fira Code", system-ui',
    );
    expect(normalizeFontFamily("A\\B, <script>,  ")).toBe('"AB", "script"');
    expect(normalizeFontFamily("")).toBe("");
  });

  it("clamps each role into the verified DSH range", () => {
    expect(clampFontSize("code", 9)).toEqual({ value: 10, clamped: true });
    expect(clampFontSize("code", 15)).toEqual({ value: 15, clamped: false });
    expect(clampFontSize("text", 40)).toEqual({ value: 22, clamped: true });
    expect(clampFontSize("terminal", 10.4)).toEqual({ value: 10, clamped: false });
  });

  it("maps UI and code fonts independently and reports clamping", () => {
    const state = parse(validState());
    const plan = planTypography(state);
    expect(plan.variables.get(FONT_ROLE_SPECS.text.sizeVariable)).toBe("13px");
    expect(plan.variables.get(FONT_ROLE_SPECS.code.sizeVariable)).toBe("15px");
    expect(plan.variables.get(FONT_ROLE_SPECS.text.familyVariable)).toBe('"Inter", system-ui');
    expect(plan.variables.get(FONT_ROLE_SPECS.code.familyVariable)).toBe('"Fira Code", monospace');
    expect(plan.clamped).toEqual([]);
    expect(plan.roles).toEqual(["text", "code", "terminal"]);
  });

  it("plans nothing when following is off or fonts are null", () => {
    const noFonts = parse(validState({ fonts: null }));
    expect(planTypography(noFonts).variables.size).toBe(0);
    const notFollowing = parse(validState({ followFonts: false }));
    expect(planTypography(notFollowing).variables.size).toBe(0);
  });

  it("reports clamped values so C can show partial instead of guessing", () => {
    const state = parse(
      validState({
        fonts: {
          ui: { family: "", size: 40 },
          code: { family: "", size: 8 },
          terminal: { family: "", size: null },
        },
      }),
    );
    const plan = planTypography(state);
    expect(plan.clamped).toEqual([
      { role: "text", requested: 40, applied: 22 },
      { role: "code", requested: 8, applied: 10 },
    ]);
  });
});

describe("acknowledgement contract", () => {
  it("carries the exact identity and version of the applied revision", () => {
    const state = parse(validState());
    const ack = buildAck({
      state,
      status: "applied",
      tokenCount: 88,
      pluginVersion: "0.2.0",
    });
    expect(ack.instanceId).toBe("instance-01");
    expect(ack.revision).toBe(3);
    expect(ack.protocolVersion).toBe(MANAGED_PROTOCOL_VERSION);
    expect(ack.mode).toBe("managed");
    expect(ack.tokens.applied).toBe(88);
    expect(ack.typography.applied.sizes).toEqual([]);
    expect(ack.overridden).toEqual({ preference: false, typography: false });
  });

  it("keeps the layer source and contract version single-sourced", () => {
    expect(THEME_LAYER_SOURCE).toBe("@skill-studio-next/dsh-theme");
    expect(CONTRACT_VERSION).toBe("2.0");
  });
});

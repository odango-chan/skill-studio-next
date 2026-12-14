import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import {
  BRAND_PALETTE,
  BRAND_RULES,
  CONTEXT_RULES,
  CONTRACT_VERSION,
  type ColorPair,
  DSH_TOKEN_NAMES,
  describe as describeContract,
  type ExtraTokensInput,
  FALLBACK_COLORS,
  type FallbackColors,
  HC_MANAGED_TOKENS,
  isCssColor,
  MAPPED_TOKEN_NAMES,
  NEUTRAL_RULES,
  resolveOverrides,
  sanitizeExtraTokens,
  standaloneOverrides,
  THEME_LAYER_SOURCE,
  TOKEN_RULES,
  type TokenRule,
  VERIFIED_DSH_VERSION,
} from "../src/contract.js";

const here = dirname(fileURLToPath(import.meta.url));

function readFixture<T>(name: string): T {
  return JSON.parse(readFileSync(resolve(here, "fixtures", name), "utf8")) as T;
}

interface LegacyMeta {
  contractVersion: string;
  verifiedDshVersion: string;
  legacyLayerSource: string;
  brandRuleCount: number;
  neutralRuleCount: number;
  contextRuleCount: number;
  tokenRuleCount: number;
  allowedTokenCount: number;
  standaloneTokenCount: number;
}

interface ResolveCase {
  name: string;
  input: {
    highContrast?: boolean;
    dark?: boolean;
    colors?: Record<string, string | undefined>;
    extraTokens?: ExtraTokensInput;
  };
  output: ReturnType<typeof resolveOverrides>;
}

const legacyMeta = readFixture<LegacyMeta>("legacy-contract-meta.json");
const legacyRules = readFixture<TokenRule[]>("legacy-token-rules.json");
const legacyPalette = readFixture<typeof BRAND_PALETTE>("legacy-brand-palette.json");
const legacyFallbacks = readFixture<{ light: FallbackColors; dark: FallbackColors }>(
  "legacy-fallback-colors.json",
);
const legacyTokenNames = readFixture<string[]>("legacy-dsh-token-names.json");
const legacyStandalone = readFixture<Record<string, ColorPair>>("legacy-standalone-tokens.json");
const legacyResolveCases = readFixture<ResolveCase[]>("legacy-resolve-cases.json");

describe("contract identity", () => {
  it("keeps the verified contract version and DSH baseline", () => {
    expect(CONTRACT_VERSION).toBe("2.0");
    expect(VERIFIED_DSH_VERSION).toBe("0.2.2-rc.5");
    expect(CONTRACT_VERSION).toBe(legacyMeta.contractVersion);
    expect(VERIFIED_DSH_VERSION).toBe(legacyMeta.verifiedDshVersion);
  });

  it("uses the new package identity as the override layer source", () => {
    expect(THEME_LAYER_SOURCE).toBe("@skill-studio-next/dsh-theme");
    expect(THEME_LAYER_SOURCE).not.toBe(legacyMeta.legacyLayerSource);
  });

  it("keeps the legacy rule and token counts", () => {
    expect(BRAND_RULES.length).toBe(legacyMeta.brandRuleCount);
    expect(NEUTRAL_RULES.length).toBe(legacyMeta.neutralRuleCount);
    expect(CONTEXT_RULES.length).toBe(legacyMeta.contextRuleCount);
    expect(TOKEN_RULES.length).toBe(legacyMeta.tokenRuleCount);
    expect(DSH_TOKEN_NAMES.length).toBe(legacyMeta.allowedTokenCount);
    expect(Object.keys(standaloneOverrides()).length).toBe(legacyMeta.standaloneTokenCount);
  });
});

describe("legacy parity", () => {
  it("preserves every token rule byte-for-byte (order, probes, fallbacks)", () => {
    expect(TOKEN_RULES).toEqual(legacyRules);
  });

  it("preserves the Light/Dark brand palette", () => {
    expect(BRAND_PALETTE).toEqual(legacyPalette);
    expect(Object.keys(BRAND_PALETTE.light)).toHaveLength(Object.keys(BRAND_PALETTE.dark).length);
    expect(BRAND_PALETTE.light.primary).toBe("#087E72");
    expect(BRAND_PALETTE.dark.primary).toBe("#2FB39C");
    expect(BRAND_PALETTE.light.bubble).toBe("#F0F6F4");
    expect(BRAND_PALETTE.dark.bubble).toBe("#1F3A35");
  });

  it("preserves the fallback tones", () => {
    expect(FALLBACK_COLORS).toEqual(legacyFallbacks);
  });

  it("preserves the verified DSH token allow-list", () => {
    expect(DSH_TOKEN_NAMES).toEqual(legacyTokenNames);
    expect(DSH_TOKEN_NAMES.every((name) => !name.startsWith("--dsw-static-"))).toBe(true);
    expect(DSH_TOKEN_NAMES).toContain("--dsw-alias-scrollbar-bg-l1");
    expect(DSH_TOKEN_NAMES).not.toContain("--dsw-alias-scrollbar-thumb-l1");
  });

  it("keeps the standalone layer identical to the legacy brand+neutral layer", () => {
    expect(standaloneOverrides()).toEqual(legacyStandalone);
    expect(Object.keys(standaloneOverrides())).toHaveLength(45);
    expect(standaloneOverrides()["--dsw-alias-brand-primary"]).toEqual({
      light: "#087E72",
      dark: "#2FB39C",
    });
    expect(standaloneOverrides()["--dsw-specific-bubble"]).toEqual({
      light: "#F0F6F4",
      dark: "#1F3A35",
    });
    // Standalone must not take over host-owned context tokens.
    expect(standaloneOverrides()["--dsw-alias-bg-base"]).toBeUndefined();
    expect(standaloneOverrides()["--dsw-alias-label-primary"]).toBeUndefined();
    expect(standaloneOverrides()["--dsw-alias-state-error-primary"]).toBeUndefined();
  });

  it("resolves managed overrides identically to the legacy contract", () => {
    expect(legacyResolveCases.length).toBeGreaterThanOrEqual(10);
    for (const entry of legacyResolveCases) {
      expect(resolveOverrides(entry.input), entry.name).toEqual(entry.output);
    }
  });

  it("marks every mapped token as high-contrast managed", () => {
    expect(MAPPED_TOKEN_NAMES).toHaveLength(88);
    for (const name of MAPPED_TOKEN_NAMES) expect(HC_MANAGED_TOKENS.has(name)).toBe(true);
  });
});

describe("override value safety", () => {
  it("accepts the CSS colour literals the palette uses", () => {
    for (const pair of Object.values(legacyStandalone)) {
      expect(isCssColor(pair.light), pair.light).toBe(true);
      expect(isCssColor(pair.dark), pair.dark).toBe(true);
    }
    expect(isCssColor("#abc")).toBe(true);
    expect(isCssColor("rgba(12, 142, 123, 0.08)")).toBe(true);
    expect(isCssColor("hsl(170, 84%, 30%)")).toBe(true);
    expect(isCssColor("transparent")).toBe(true);
  });

  it("refuses values that could escape a CSS declaration", () => {
    expect(isCssColor("red; background: url(x)")).toBe(false);
    expect(isCssColor("url(https://example.test/x)")).toBe(false);
    expect(isCssColor('"quoted"')).toBe(false);
    expect(isCssColor("#fff}")).toBe(false);
    expect(isCssColor("")).toBe(false);
    expect(isCssColor(42)).toBe(false);
  });

  it("validates user extra tokens and reports refusals", () => {
    const accepted = sanitizeExtraTokens({
      "--dsw-alias-label-primary": { light: "#123456", dark: "#ABCDEF" },
    });
    expect(accepted.tokens).toEqual({
      "--dsw-alias-label-primary": { light: "#123456", dark: "#ABCDEF" },
    });
    expect(accepted.rejected).toEqual([]);

    const refused = sanitizeExtraTokens({
      "--dsw-alias-custom": { light: "#123456", dark: "#abcdef" },
      bogus: { light: "#123456", dark: "#abcdef" },
      "--dsw-alias-label-primary": { light: "url(x)", dark: "#abcdef" },
    });
    expect(refused.tokens).toEqual({});
    expect(refused.rejected).toHaveLength(3);
    expect(refused.unknown).toEqual(["--dsw-alias-custom"]);
  });
});

describe("contract description", () => {
  it("is JSON-safe and reports the migrated definition", () => {
    const described = describeContract();
    expect(JSON.parse(JSON.stringify(described))).toEqual(described);
    expect(described.contractVersion).toBe("2.0");
    expect(described.verifiedDshVersion).toBe("0.2.2-rc.5");
    expect(described.layerSource).toBe("@skill-studio-next/dsh-theme");
    expect(described.tokenMap).toHaveLength(88);
    expect(described.allowedTokens).toHaveLength(155);
    expect(described.mappedTokens).toHaveLength(88);
  });
});

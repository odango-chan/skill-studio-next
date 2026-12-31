import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { ThemeClientContext, ThemeService } from "../src/client.js";
import plugin, { CLIENT_PLUGIN_VERSION } from "../src/client.js";
import { standaloneOverrides, THEME_LAYER_SOURCE, type TokenMap } from "../src/contract.js";

const here = dirname(fileURLToPath(import.meta.url));

function readFixture<T>(name: string): T {
  return JSON.parse(readFileSync(resolve(here, "fixtures", name), "utf8")) as T;
}

interface Harness {
  ctx: ThemeClientContext;
  layers: Map<string, TokenMap>;
  cleanups: Array<{ label: string; run: () => void }>;
  calls: { overrideTokens: number; getTheme: number; exportInspectTokens: number };
}

/** A fake Cordis client context with an `overrideTokens` spy. */
function createHarness(): Harness {
  const layers = new Map<string, TokenMap>();
  const cleanups: Array<{ label: string; run: () => void }> = [];
  const calls = { overrideTokens: 0, getTheme: 0, exportInspectTokens: 0 };
  const theme: ThemeService = {
    overrideTokens(source, tokens) {
      calls.overrideTokens += 1;
      layers.set(source, tokens);
      return () => {
        layers.delete(source);
      };
    },
    getTheme() {
      calls.getTheme += 1;
      return {};
    },
    exportInspectTokens() {
      calls.exportInspectTokens += 1;
      return [];
    },
  };
  const ctx: ThemeClientContext = {
    theme,
    effect(fn, label) {
      const cleanup = fn();
      cleanups.push({ label, run: typeof cleanup === "function" ? cleanup : () => {} });
    },
  };
  return { ctx, layers, cleanups, calls };
}

describe("standalone theme plugin", () => {
  it("reports the same version the package ships", () => {
    const manifest = JSON.parse(readFileSync(resolve(here, "..", "package.json"), "utf8")) as {
      version: string;
    };
    expect(CLIENT_PLUGIN_VERSION).toBe(manifest.version);
  });

  it("declares the official theme service dependency", () => {
    expect(plugin.name).toBe("skill-studio-theme");
    expect(plugin.inject).toEqual(["theme"]);
  });

  it("applies one brand layer through ctx.theme.overrideTokens on activation", () => {
    const harness = createHarness();
    plugin.apply(harness.ctx);

    expect(harness.calls.overrideTokens).toBe(1);
    expect(harness.layers.size).toBe(1);
    expect(harness.layers.has(THEME_LAYER_SOURCE)).toBe(true);
    expect(harness.layers.get(THEME_LAYER_SOURCE)).toEqual(
      readFixture<Record<string, { light: string; dark: string }>>("legacy-standalone-tokens.json"),
    );
    expect(harness.layers.get(THEME_LAYER_SOURCE)).toEqual(standaloneOverrides());
    // Diagnostics-only reads are not needed to apply the theme.
    expect(harness.calls.getTheme).toBe(0);
    expect(harness.calls.exportInspectTokens).toBe(0);
  });

  it("carries both palette slots so DSH's own light/dark switch keeps working", () => {
    const harness = createHarness();
    plugin.apply(harness.ctx);
    const tokens = harness.layers.get(THEME_LAYER_SOURCE);
    expect(tokens).toBeDefined();
    for (const [name, pair] of Object.entries(tokens ?? {})) {
      expect(typeof pair.light, name).toBe("string");
      expect(typeof pair.dark, name).toBe("string");
    }
    expect(tokens?.["--dsw-alias-brand-primary"]).toEqual({ light: "#087E72", dark: "#2FB39C" });
  });

  it("registers exactly one effect and removes the layer on disposal", () => {
    const harness = createHarness();
    plugin.apply(harness.ctx);
    expect(harness.cleanups).toHaveLength(1);
    expect(harness.cleanups[0]?.label).toContain("override layer");

    harness.cleanups[0]?.run();
    expect(harness.layers.size).toBe(0);

    // Disposal is idempotent: a second cleanup must not throw or re-add a layer.
    expect(() => harness.cleanups[0]?.run()).not.toThrow();
    expect(harness.layers.size).toBe(0);
  });

  it("never touches presenter attributes, fonts or DOM state", () => {
    // The test environment has no `document`; any DOM access in the plugin
    // would throw here. The plugin only talks to the official theme service.
    const harness = createHarness();
    expect(() => plugin.apply(harness.ctx)).not.toThrow();
    expect(harness.cleanups[0]?.run).toBeTypeOf("function");
  });
});

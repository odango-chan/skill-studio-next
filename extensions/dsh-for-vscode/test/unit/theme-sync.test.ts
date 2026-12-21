import { describe, expect, it } from "vitest";
import { THEME_ACK_SOURCE, THEME_BRIDGE_PROTOCOL_VERSION } from "../../src/theme/protocol.js";
import {
  ACK_TIMEOUT_MS,
  B_SILENCE_DISCONNECTED_MS,
  B_SILENCE_RECONNECT_MS,
  ThemeSync,
} from "../../src/theme/sync.js";

interface FakeConfig {
  values: Record<string, unknown>;
  get<T>(key: string, fallback?: T): T;
}

interface Harness {
  sync: ThemeSync;
  state: {
    kind: number;
    instanceId: string | null;
    now: number;
    config: Record<string, Record<string, unknown>>;
  };
}

function harness(overrides: { instanceId?: string | null } = {}): Harness {
  const state: Harness["state"] = {
    kind: 1,
    instanceId: overrides.instanceId === undefined ? "instance-01" : overrides.instanceId,
    now: 1_000,
    config: {
      "skillStudio.dshChat": { themeSync: true, themeFollowFonts: true },
      editor: { fontFamily: "Fira Code, monospace", fontSize: 15 },
      "terminal.integrated": { fontFamily: "Menlo, monospace", fontSize: 13 },
      window: { zoomLevel: 0 },
    },
  };
  const configuration = (section: string): FakeConfig => ({
    values: state.config[section] ?? {},
    get<T>(key: string, fallback?: T): T {
      const value = this.values[key];
      return (value === undefined ? fallback : value) as T;
    },
  });
  const sync = new ThemeSync({
    getThemeKind: () => state.kind,
    getConfiguration: configuration,
    getInstanceId: () => state.instanceId,
    now: () => state.now,
  });
  return { sync, state };
}

interface WireBody {
  source: string;
  instanceId: string;
  enabled: boolean;
  theme: {
    kind: string;
    dark: boolean;
    highContrast: boolean;
    colors: Record<string, string>;
  };
  fonts: {
    ui: { family: string; size: number | null };
    code: { family: string; size: number | null };
    terminal: { family: string; size: number | null };
  } | null;
}

function wire(harnessValue: Harness): WireBody {
  const answer = harnessValue.sync.state();
  expect(answer.status).toBe(200);
  return answer.body as WireBody;
}

function connect(harnessValue: Harness): void {
  harnessValue.sync.setBridge(true, harnessValue.state.instanceId);
  harnessValue.sync.setMetrics({
    colors: {
      "editor.background": "#ffffff",
      foreground: "#1f1f1f",
      "button.background": "#087e72",
    },
    uiFontFamily: "Inter, system-ui",
    uiFontSizePx: 13,
    highContrastHint: false,
  });
}

function ack(harnessValue: Harness, status = "applied"): Record<string, unknown> {
  return {
    protocolVersion: THEME_BRIDGE_PROTOCOL_VERSION,
    source: THEME_ACK_SOURCE,
    instanceId: harnessValue.state.instanceId,
    revision: harnessValue.sync.currentRevision(),
    ackToken: (harnessValue.sync.state().body as { ackToken?: string })?.ackToken ?? "",
    status,
    mode: "managed",
    tokens: { applied: 88, dropped: [] },
    typography: { applied: { sizes: [], families: [] }, restored: [], clamped: [] },
    overridden: { preference: false, typography: false },
    errors: [],
    pluginVersion: "0.2.0",
  };
}

describe("C ThemeSync", () => {
  it("waits for real workbench metrics instead of serving a guessed palette", () => {
    const test = harness();
    expect(test.sync.status()).toBe("disconnected");
    test.sync.setBridge(true, "instance-01");
    expect(test.sync.status()).toBe("waiting");
    expect(test.sync.state().status).toBe(503);
  });

  it("serves the captured VS Code facts in one revision", () => {
    const test = harness();
    connect(test);
    const body = wire(test);
    expect(body.source).toBe("skill-studio-vscode");
    expect(body.instanceId).toBe("instance-01");
    expect(body.theme).toMatchObject({
      kind: "light",
      dark: false,
      highContrast: false,
    });
    expect(body.theme.colors["editor.background"]).toBe("#ffffff");
    expect(body.fonts?.ui).toEqual({ family: "Inter, system-ui", size: 13 });
    expect(body.fonts?.code).toEqual({ family: "Fira Code, monospace", size: 15 });
    expect(test.sync.status()).toBe("following");
  });

  it("maps Dark and both High Contrast kinds", () => {
    const test = harness();
    connect(test);
    test.state.kind = 2;
    test.sync.setThemeKind(2);
    expect(wire(test).theme).toMatchObject({ kind: "dark", dark: true, highContrast: false });
    test.state.kind = 3;
    test.sync.setThemeKind(3);
    expect(wire(test).theme).toMatchObject({
      kind: "high-contrast",
      dark: true,
      highContrast: true,
    });
    test.state.kind = 4;
    test.sync.setThemeKind(4);
    expect(wire(test).theme).toMatchObject({
      kind: "high-contrast-light",
      dark: false,
      highContrast: true,
    });
  });

  it("bumps the revision when the theme kind, metrics or fonts change", () => {
    const test = harness();
    connect(test);
    const first = test.sync.currentRevision();
    test.sync.setThemeKind(2);
    expect(test.sync.currentRevision()).toBeGreaterThan(first);
    const afterKind = test.sync.currentRevision();
    test.sync.setMetrics({
      colors: { "editor.background": "#000000", foreground: "#ffffff" },
      uiFontFamily: "Inter",
      uiFontSizePx: 13,
      highContrastHint: false,
    });
    expect(test.sync.currentRevision()).toBeGreaterThan(afterKind);
    const afterMetrics = test.sync.currentRevision();
    test.state.config.editor = { fontFamily: "Iosevka", fontSize: 16 };
    test.sync.refreshConfiguration();
    expect(test.sync.currentRevision()).toBeGreaterThan(afterMetrics);
  });

  it("turns following off without inventing a state B cannot validate", () => {
    const test = harness();
    connect(test);
    test.state.config["skillStudio.dshChat"] = {
      themeSync: false,
      themeFollowFonts: true,
    };
    test.sync.refreshConfiguration();
    const body = wire(test);
    expect(body.enabled).toBe(false);
    expect(body.fonts).toBeNull();
    expect(test.sync.status()).toBe("disabled");
  });

  it("drops typography but keeps theme following when fonts are off", () => {
    const test = harness();
    connect(test);
    test.state.config["skillStudio.dshChat"] = {
      themeSync: true,
      themeFollowFonts: false,
    };
    test.sync.refreshConfiguration();
    expect(wire(test).fonts).toBeNull();
  });

  it("keeps UI, code and terminal font facts independent", () => {
    const test = harness();
    connect(test);
    const body = wire(test);
    expect(body.fonts?.ui.family).toBe("Inter, system-ui");
    expect(body.fonts?.code.family).toBe("Fira Code, monospace");
    expect(body.fonts?.terminal.family).toBe("Menlo, monospace");
    expect(body.fonts?.ui.size).toBe(13);
    expect(body.fonts?.code.size).toBe(15);
    expect(body.fonts?.terminal.size).toBe(13);
  });

  it("derives the UI size from zoom only when the shell cannot measure it", () => {
    const test = harness();
    test.sync.setBridge(true, "instance-01");
    test.state.config.window = { zoomLevel: 1 };
    test.sync.refreshConfiguration();
    test.sync.setMetrics({
      colors: { "editor.background": "#ffffff" },
      uiFontFamily: "Inter",
      uiFontSizePx: null,
      highContrastHint: false,
    });
    expect(wire(test).fonts?.ui.size).toBe(15.6);
    expect(test.sync.diagnostics().uiFontSizeSource).toBe("zoom-scaling");
  });

  it("reports applied only after B acknowledges the exact revision", () => {
    const test = harness();
    connect(test);
    test.sync.noteServed(test.sync.currentRevision());
    expect(test.sync.status()).toBe("following");
    expect(test.sync.acceptAck(ack(test))).toEqual({ status: 204, body: null });
    expect(test.sync.status()).toBe("applied");
  });

  it("maps partial, overridden and failed acknowledgements", () => {
    for (const [reported, expected] of [
      ["partial", "partial"],
      ["overridden", "overridden"],
      ["failed", "failed"],
    ] as const) {
      const test = harness();
      connect(test);
      test.sync.acceptAck(ack(test, reported));
      expect(test.sync.status()).toBe(expected);
    }
  });

  it("refuses a stale or foreign acknowledgement and stays following", () => {
    const test = harness();
    connect(test);
    const stale = { ...ack(test), revision: test.sync.currentRevision() - 1 };
    expect(test.sync.acceptAck(stale).status).toBe(409);
    const foreign = { ...ack(test), instanceId: "other" };
    expect(test.sync.acceptAck(foreign).status).toBe(409);
    expect(test.sync.status()).toBe("following");
  });

  it("reports failed when no ack arrives within the timeout", () => {
    const test = harness();
    connect(test);
    test.sync.noteServed(test.sync.currentRevision());
    test.state.now += ACK_TIMEOUT_MS + 1;
    expect(test.sync.status()).toBe("failed");
    expect(test.sync.diagnostics().reason).toBe("ack-timeout");
  });

  it("clears the manual override and acknowledges a new resume epoch", () => {
    const test = harness();
    connect(test);
    test.sync.acceptAck(ack(test, "overridden"));
    expect(test.sync.status()).toBe("overridden");
    const before = test.sync.currentRevision();
    expect(test.sync.resumeFollowing()).toBe(1);
    expect(test.sync.currentRevision()).toBeGreaterThan(before);
    expect(test.sync.status()).toBe("following");
  });

  it("drops the ack conversation when the bound instance changes", () => {
    const test = harness();
    connect(test);
    test.sync.acceptAck(ack(test));
    test.state.instanceId = "instance-02";
    test.sync.setBridge(true, "instance-02");
    expect(test.sync.status()).toBe("following");
    expect(test.sync.diagnostics().lastAck).toBeNull();
  });

  it("never exposes colour values in diagnostics", () => {
    const test = harness();
    connect(test);
    const diagnostics = JSON.stringify(test.sync.diagnostics());
    expect(diagnostics).not.toContain("#ffffff");
    expect(diagnostics).toContain('"colorsCaptured":3');
  });

  it("serves disabled state even before metrics exist", () => {
    const test = harness();
    test.sync.setBridge(true, "instance-01");
    test.state.config["skillStudio.dshChat"] = {
      themeSync: false,
      themeFollowFonts: true,
    };
    test.sync.refreshConfiguration();
    const body = wire(test);
    expect(body.enabled).toBe(false);
    expect(body.theme.colors).toEqual({});
    expect(body.fonts).toBeNull();
  });

  it("refreshes the liveness timestamp when B re-fetches the same revision", () => {
    const test = harness();
    connect(test);
    const revision = test.sync.currentRevision();
    test.sync.noteServed(revision);
    const firstAt = test.sync.diagnostics().lastServed?.at ?? 0;
    test.state.now += 5_000;
    test.sync.noteServed(revision);
    expect(test.sync.diagnostics().lastServed).toEqual({ revision, at: firstAt + 5_000 });
    expect(test.sync.status()).toBe("following");
  });

  it("reports reconnecting across a bridge reconnect until B serves and acks", () => {
    const test = harness();
    connect(test);
    test.sync.noteServed(test.sync.currentRevision());
    test.sync.acceptAck(ack(test));
    expect(test.sync.status()).toBe("applied");

    test.sync.setBridge(false, null);
    expect(test.sync.status()).toBe("disconnected");
    test.sync.setBridge(true, "instance-01");
    expect(test.sync.status()).toBe("reconnecting");
    expect(test.sync.diagnostics().reason).toBe("reconnecting");

    test.sync.noteServed(test.sync.currentRevision());
    expect(test.sync.status()).toBe("following");
    test.sync.acceptAck(ack(test));
    expect(test.sync.status()).toBe("applied");
  });

  it("stops reporting applied when B stops polling, then recovers when it returns", () => {
    const test = harness();
    connect(test);
    test.sync.noteServed(test.sync.currentRevision());
    test.sync.acceptAck(ack(test));
    expect(test.sync.status()).toBe("applied");

    test.state.now += B_SILENCE_RECONNECT_MS + 1;
    expect(test.sync.status()).toBe("reconnecting");
    expect(test.sync.diagnostics().reason).toBe("b-silent");

    test.state.now += B_SILENCE_DISCONNECTED_MS;
    expect(test.sync.status()).toBe("disconnected");

    test.sync.noteServed(test.sync.currentRevision());
    expect(test.sync.status()).toBe("applied");
  });
});

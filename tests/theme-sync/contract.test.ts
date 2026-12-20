/**
 * Cross-package wire-contract test (C proof + B parser).
 *
 * The two halves live in separate TypeScript projects and have no runtime
 * import of each other, so a constant drift would otherwise pass every unit
 * suite while the real page silently stayed standalone. This test feeds C's
 * actual `ThemeSync.state()` into B's actual `parseManagedState`, feeds B's
 * actual `buildAck` back into C's actual `parseThemeAck`, and checks the colour
 * probe superset.
 */

import { describe, expect, it } from "vitest";
import {
  COLOR_THEME_KIND,
  parseThemeAck,
  THEME_ACK_SOURCE,
  THEME_ACK_PATH,
  THEME_BRIDGE_PROTOCOL_VERSION,
  THEME_BRIDGE_SOURCE,
  THEME_STATE_PATH,
  themeKindFor,
  VSCODE_COLOR_IDS,
} from "../../extensions/dsh-for-vscode/src/theme/protocol.js";
import { ThemeSync } from "../../extensions/dsh-for-vscode/src/theme/sync.js";
import { TOKEN_RULES } from "../../dsh/plugins/dsh-theme/src/contract.js";
import {
  buildAck,
  MANAGED_ACK_PATH,
  MANAGED_ACK_SOURCE,
  MANAGED_PROTOCOL_VERSION,
  MANAGED_SOURCE,
  MANAGED_STATE_PATH,
  parseManagedState,
} from "../../dsh/plugins/dsh-theme/src/managed.js";

function makeSync(overrides: { instanceId?: string; enabled?: boolean } = {}): ThemeSync {
  const config: Record<string, Record<string, unknown>> = {
    "skillStudio.dshChat": {
      themeSync: overrides.enabled ?? true,
      themeFollowFonts: true,
    },
    editor: { fontFamily: "Fira Code, monospace", fontSize: 15 },
    "terminal.integrated": { fontFamily: "Menlo, monospace", fontSize: 13 },
    window: { zoomLevel: 0 },
  };
  const instanceId = overrides.instanceId ?? "instance-contract";
  const sync = new ThemeSync({
    getThemeKind: () => COLOR_THEME_KIND.DARK,
    getConfiguration: (section) => ({
      get: <T>(key: string, fallback?: T): T =>
        (config[section]?.[key] === undefined ? fallback : config[section][key]) as T,
    }),
    getInstanceId: () => instanceId,
    now: () => 1_000,
  });
  sync.setBridge(true, instanceId);
  sync.setMetrics({
    colors: {
      "editor.background": "#15171b",
      "sideBar.background": "#1b1e24",
      foreground: "#e6ebf2",
      "button.background": "#2fb39c",
      focusBorder: "#2fb39c",
    },
    uiFontFamily: "Inter, system-ui",
    uiFontSizePx: 13,
    highContrastHint: false,
  });
  return sync;
}

describe("C↔B theme wire contract", () => {
  it("shares the protocol, source and path constants", () => {
    expect(THEME_BRIDGE_PROTOCOL_VERSION).toBe(MANAGED_PROTOCOL_VERSION);
    expect(THEME_BRIDGE_SOURCE).toBe(MANAGED_SOURCE);
    expect(THEME_ACK_SOURCE).toBe(MANAGED_ACK_SOURCE);
    expect(THEME_STATE_PATH).toBe(MANAGED_STATE_PATH);
    expect(THEME_ACK_PATH).toBe(MANAGED_ACK_PATH);
  });

  it("C's real state parses in B and B's real ack parses in C", () => {
    const sync = makeSync();
    const answer = sync.state();
    expect(answer.status).toBe(200);
    const body = answer.body as Record<string, unknown>;
    const parsed = parseManagedState(body);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.state.instanceId).toBe("instance-contract");
    expect(parsed.state.theme.kind).toBe(themeKindFor(COLOR_THEME_KIND.DARK));
    expect(parsed.state.fonts?.code.size).toBe(15);

    const ack = buildAck({
      state: parsed.state,
      status: "applied",
      tokenCount: 88,
      pluginVersion: "0.1.0",
    });
    const cAck = parseThemeAck(ack, {
      instanceId: parsed.state.instanceId,
      revision: parsed.state.revision,
      ackToken: parsed.state.ackToken,
    });
    expect(cAck.ok).toBe(true);
    expect(sync.acceptAck(ack)).toEqual({ status: 204, body: null });
    expect(sync.status()).toBe("applied");
  });

  it("rejects an ack minted for a different revision token", () => {
    const sync = makeSync();
    const parsed = parseManagedState(sync.state().body);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const ack = buildAck({
      state: parsed.state,
      status: "applied",
      tokenCount: 88,
      pluginVersion: "0.1.0",
    });
    const forged = { ...ack, ackToken: "wrong-token-0001" };
    expect(parseThemeAck(forged, {
      instanceId: parsed.state.instanceId,
      revision: parsed.state.revision,
      ackToken: parsed.state.ackToken,
    })).toEqual({ ok: false, reason: "ack-token" });
    expect(sync.acceptAck(forged).status).toBe(400);
  });

  it("C probes every VS Code colour id the B contract consumes", () => {
    const required = new Set<string>();
    for (const rule of TOKEN_RULES) {
      for (const id of [...rule.ids, ...rule.hc]) required.add(id);
    }
    const probed = new Set(VSCODE_COLOR_IDS);
    const missing = [...required].filter((id) => !probed.has(id)).sort();
    expect(missing).toEqual([]);
  });
});

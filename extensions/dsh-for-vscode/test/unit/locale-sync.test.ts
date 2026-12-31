import { describe, expect, it } from "vitest";
import {
  LOCALE_ACK_SOURCE,
  LOCALE_BRIDGE_PROTOCOL_VERSION,
  mapVsCodeLanguage,
  parseLocaleAck,
} from "../../src/locale/protocol.js";
import { LocaleSync } from "../../src/locale/sync.js";

function ackFor(
  state: {
    locale: "zh" | "en";
    instanceId: string;
    bridgeGeneration: string;
    revision: number;
    ackToken: string;
  },
  overrides: Record<string, unknown> = {},
) {
  return {
    protocolVersion: LOCALE_BRIDGE_PROTOCOL_VERSION,
    source: LOCALE_ACK_SOURCE,
    instanceId: state.instanceId,
    bridgeGeneration: state.bridgeGeneration,
    revision: state.revision,
    ackToken: state.ackToken,
    requested: state.locale,
    active: state.locale,
    applied: true,
    pluginVersion: "0.2.0",
    error: null,
    ...overrides,
  };
}

describe("VS Code display-language mapping", () => {
  it("maps supported primary tags and their regional variants", () => {
    expect(mapVsCodeLanguage("zh-cn")).toMatchObject({
      locale: "zh",
      supported: true,
      fallback: false,
    });
    expect(mapVsCodeLanguage("zh-Hans")).toMatchObject({ locale: "zh", supported: true });
    expect(mapVsCodeLanguage("en-US")).toMatchObject({
      locale: "en",
      supported: true,
      fallback: false,
    });
  });

  it("falls back to English for unsupported, empty and non-string values", () => {
    for (const value of ["ja", "de-DE", "", "  ", null, undefined, 42]) {
      expect(mapVsCodeLanguage(value)).toMatchObject({
        locale: "en",
        supported: false,
        fallback: true,
      });
    }
  });
});

describe("LocaleSync", () => {
  it("serves the VS Code fact only while the bridge is connected", () => {
    const sync = new LocaleSync({
      getVsCodeLanguage: () => "zh-cn",
      getInstanceId: () => "instance-1",
    });
    expect(sync.state().status).toBe(503);
    sync.setBridge(true, "instance-1");
    const state = sync.state();
    expect(state.status).toBe(200);
    expect(state.body).toMatchObject({
      protocolVersion: LOCALE_BRIDGE_PROTOCOL_VERSION,
      instanceId: "instance-1",
      locale: "zh",
      vscodeLanguage: "zh-cn",
      supported: true,
      fallback: false,
    });
    sync.setBridge(false, null);
    expect(sync.state().status).toBe(503);
  });

  it("acknowledges exactly the served generation, revision and requested locale", () => {
    const sync = new LocaleSync({
      getVsCodeLanguage: () => "zh-cn",
      getInstanceId: () => "instance-1",
      now: () => 1234,
    });
    sync.setBridge(true, "instance-1");
    const state = sync.state().body as {
      locale: "zh";
      instanceId: string;
      bridgeGeneration: string;
      revision: number;
      ackToken: string;
    };
    expect(sync.acceptAck(ackFor(state))).toEqual({ status: 204, body: null });
    expect(sync.diagnostics()).toMatchObject({
      status: "applied",
      lastAck: { active: "zh", applied: true, receivedAt: 1234 },
    });
    expect(parseLocaleAck(ackFor(state)).ok).toBe(true);
  });

  it("refuses malformed, stale and mismatched acknowledgements", () => {
    const sync = new LocaleSync({
      getVsCodeLanguage: () => "zh-cn",
      getInstanceId: () => "instance-1",
    });
    sync.setBridge(true, "instance-1");
    const state = sync.state().body as {
      locale: "zh";
      instanceId: string;
      bridgeGeneration: string;
      revision: number;
      ackToken: string;
    };
    expect(sync.acceptAck({}).status).toBe(400);
    expect(sync.acceptAck(ackFor(state, { ackToken: "wrong" })).status).toBe(409);
    expect(sync.acceptAck(ackFor(state, { revision: state.revision + 1 })).status).toBe(409);
    expect(sync.acceptAck(ackFor(state, { requested: "en" })).status).toBe(409);
    expect(sync.diagnostics().status).toBe("waiting");
  });

  it("refuses an acknowledgement before the bridge exists", () => {
    const sync = new LocaleSync({
      getVsCodeLanguage: () => "zh-cn",
      getInstanceId: () => null,
    });
    expect(sync.acceptAck({})).toEqual({ status: 409, body: { error: "no-instance" } });
  });

  it("bumps the revision when the host language actually changes", () => {
    let language = "zh-cn";
    const sync = new LocaleSync({
      getVsCodeLanguage: () => language,
      getInstanceId: () => "instance-1",
    });
    sync.setBridge(true, "instance-1");
    const before = sync.state().body as { revision: number; ackToken: string };
    sync.refresh("same");
    expect((sync.state().body as { revision: number }).revision).toBe(before.revision);
    language = "ja";
    sync.refresh("language-change");
    expect(sync.state().body).toMatchObject({
      revision: before.revision + 1,
      locale: "en",
      fallback: true,
    });
    expect((sync.state().body as { ackToken: string }).ackToken).not.toBe(before.ackToken);
  });
});

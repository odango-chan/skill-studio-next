import { describe, expect, it, vi } from "vitest";
import {
  LOCALE_BRIDGE_PROTOCOL_VERSION,
  LOCALE_BRIDGE_SOURCE,
  LocaleSyncRuntime,
  localeBridgeUrls,
  parseManagedLocaleState,
} from "../src/locale-sync.js";

function state(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    protocolVersion: LOCALE_BRIDGE_PROTOCOL_VERSION,
    source: LOCALE_BRIDGE_SOURCE,
    instanceId: "instance-1",
    bridgeGeneration: "generation-1",
    revision: 1,
    ackToken: "token-1",
    vscodeLanguage: "zh-cn",
    locale: "zh",
    supported: true,
    fallback: false,
    ...overrides,
  };
}

function jsonResponse(status: number, body: unknown) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  };
}

describe("managed locale state", () => {
  it("resolves the locale bridge endpoints from a managed page path", () => {
    expect(localeBridgeUrls("/dsh-abcdefgh1234/")).toEqual({
      stateUrl: "/dsh-abcdefgh1234/__skill-studio/locale-state",
      ackUrl: "/dsh-abcdefgh1234/__skill-studio/locale-state/ack",
    });
    expect(localeBridgeUrls("/")).toBeNull();
    expect(localeBridgeUrls("/dsh-short/")).toBeNull();
  });

  it("parses a valid state and tolerates diagnostic extras", () => {
    const parsed = parseManagedLocaleState(state({ extra: "ignored" }));
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.state).toMatchObject({
        instanceId: "instance-1",
        locale: "zh",
        vscodeLanguage: "zh-cn",
        fallback: false,
      });
    }
  });

  it("rejects malformed states", () => {
    expect(parseManagedLocaleState(null).ok).toBe(false);
    expect(parseManagedLocaleState(state({ protocolVersion: "2.0" })).ok).toBe(false);
    expect(parseManagedLocaleState(state({ source: "other" })).ok).toBe(false);
    expect(parseManagedLocaleState(state({ locale: "ja" })).ok).toBe(false);
    expect(parseManagedLocaleState(state({ revision: -1 })).ok).toBe(false);
  });
});

describe("LocaleSyncRuntime", () => {
  it("applies the managed locale through the native locale service and acknowledges it", async () => {
    let active = "en";
    const setLocale = vi.fn((id: string) => {
      active = id;
    });
    const ack = vi.fn(async () => jsonResponse(204, null));
    let ackBody: Record<string, unknown> | null = null;
    const runtime = new LocaleSyncRuntime({
      stateUrl: "/dsh-abcdefgh1234/__skill-studio/locale-state",
      ackUrl: "/dsh-abcdefgh1234/__skill-studio/locale-state/ack",
      fetch: async (url, init) => {
        if (url.endsWith("/ack")) {
          ack();
          ackBody = JSON.parse(init?.body ?? "{}") as Record<string, unknown>;
          return jsonResponse(204, null);
        }
        return jsonResponse(200, state());
      },
      locale: {
        getLocale: () => ({ active }),
        setLocale,
      },
      setInterval: () => 1,
      clearInterval: () => {},
    });
    runtime.start();
    await vi.waitFor(() => {
      expect(setLocale).toHaveBeenCalledWith("zh");
      expect(ack).toHaveBeenCalledTimes(1);
    });
    expect(ackBody).toMatchObject({
      source: "ca-mode",
      instanceId: "instance-1",
      revision: 1,
      requested: "zh",
      active: "zh",
      applied: true,
      error: null,
    });
  });

  it("stays inert on a standalone page with no bridge route", async () => {
    const setLocale = vi.fn();
    const fetch = vi.fn(async () => jsonResponse(404, { error: "not-found" }));
    const runtime = new LocaleSyncRuntime({
      stateUrl: "/__skill-studio/locale-state",
      ackUrl: "/__skill-studio/locale-state/ack",
      fetch,
      locale: {
        getLocale: () => ({ active: "zh" }),
        setLocale,
      },
      setInterval: () => 1,
      clearInterval: () => {},
    });
    runtime.start();
    await vi.waitFor(() => expect(fetch).toHaveBeenCalled());
    expect(setLocale).not.toHaveBeenCalled();
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("does not write the same active locale again but still acknowledges the revision", async () => {
    const setLocale = vi.fn();
    const ack = vi.fn(async () => jsonResponse(204, null));
    const runtime = new LocaleSyncRuntime({
      stateUrl: "/dsh-abcdefgh1234/__skill-studio/locale-state",
      ackUrl: "/dsh-abcdefgh1234/__skill-studio/locale-state/ack",
      fetch: async (url) => (url.endsWith("/ack") ? await ack() : jsonResponse(200, state())),
      locale: {
        getLocale: () => ({ active: "zh" }),
        setLocale,
      },
      setInterval: () => 1,
      clearInterval: () => {},
    });
    runtime.start();
    await vi.waitFor(() => expect(ack).toHaveBeenCalledTimes(1));
    expect(setLocale).not.toHaveBeenCalled();
  });

  it("follows the English fallback for an unsupported VS Code display language", async () => {
    let active = "zh";
    const setLocale = vi.fn((id: string) => {
      active = id;
    });
    const runtime = new LocaleSyncRuntime({
      stateUrl: "/dsh-abcdefgh1234/__skill-studio/locale-state",
      ackUrl: "/dsh-abcdefgh1234/__skill-studio/locale-state/ack",
      fetch: async (url) =>
        url.endsWith("/ack")
          ? jsonResponse(204, null)
          : jsonResponse(
              200,
              state({
                vscodeLanguage: "ja",
                locale: "en",
                supported: false,
                fallback: true,
              }),
            ),
      locale: {
        getLocale: () => ({ active }),
        setLocale,
      },
      setInterval: () => 1,
      clearInterval: () => {},
    });
    runtime.start();
    await vi.waitFor(() => expect(setLocale).toHaveBeenCalledWith("en"));
  });
});

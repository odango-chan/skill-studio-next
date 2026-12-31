import { describe, expect, it, vi } from "vitest";
import {
  LOCALE_BRIDGE_PROTOCOL_VERSION,
  LOCALE_BRIDGE_SOURCE,
  LocaleSyncRuntime,
  localeBridgeUrls,
  parseManagedLocaleState,
} from "../src/locale-sync.js";

interface ResponseLike {
  readonly ok: boolean;
  readonly status: number;
  json(): Promise<unknown>;
}

interface Deferred<T> {
  readonly promise: Promise<T>;
  resolve(value: T): void;
  reject(error?: unknown): void;
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (error?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

function timerHarness() {
  let next = 1;
  let setCount = 0;
  let clearCount = 0;
  const active = new Map<number, () => void>();
  return {
    setInterval(callback: () => void): unknown {
      setCount += 1;
      const handle = next;
      next += 1;
      active.set(handle, callback);
      return handle;
    },
    clearInterval(handle: unknown): void {
      clearCount += 1;
      active.delete(handle as number);
    },
    activeCount: () => active.size,
    setCount: () => setCount,
    clearCount: () => clearCount,
    tick: () => {
      for (const callback of [...active.values()]) callback();
    },
  };
}

async function flushAsync(): Promise<void> {
  await Promise.resolve();
  await new Promise<void>((resolve) => setImmediate(resolve));
}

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

describe("LocaleSyncRuntime lifecycle generations", () => {
  it("does not write the locale when stop happens during the state fetch", async () => {
    const gate = deferred<ResponseLike>();
    const timers = timerHarness();
    const setLocale = vi.fn();
    let signal: AbortSignal | undefined;
    const fetch = vi.fn(async (_url: string, init?: { signal?: AbortSignal }) => {
      signal = init?.signal;
      return await gate.promise;
    });
    const runtime = new LocaleSyncRuntime({
      stateUrl: "/dsh-abcdefgh1234/__skill-studio/locale-state",
      ackUrl: "/dsh-abcdefgh1234/__skill-studio/locale-state/ack",
      fetch,
      locale: {
        getLocale: () => ({ active: "en" }),
        setLocale,
      },
      setInterval: timers.setInterval,
      clearInterval: timers.clearInterval,
    });

    runtime.start();
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(signal).toBeDefined();
    runtime.stop();
    expect(signal?.aborted).toBe(true);
    gate.resolve(jsonResponse(200, state({ locale: "zh" })));
    await flushAsync();

    expect(setLocale).not.toHaveBeenCalled();
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(runtime.diagnostics().lastAck).toBeNull();
    expect(timers.activeCount()).toBe(0);
  });

  it("does not write the locale when stop happens while the JSON response is pending", async () => {
    const gate = deferred<unknown>();
    const timers = timerHarness();
    const setLocale = vi.fn();
    let jsonCalled = false;
    const runtime = new LocaleSyncRuntime({
      stateUrl: "/dsh-abcdefgh1234/__skill-studio/locale-state",
      ackUrl: "/dsh-abcdefgh1234/__skill-studio/locale-state/ack",
      fetch: async () => ({
        ok: true,
        status: 200,
        json: () => {
          jsonCalled = true;
          return gate.promise;
        },
      }),
      locale: {
        getLocale: () => ({ active: "en" }),
        setLocale,
      },
      setInterval: timers.setInterval,
      clearInterval: timers.clearInterval,
    });

    runtime.start();
    await flushAsync();
    expect(jsonCalled).toBe(true);
    runtime.stop();
    gate.resolve(state({ locale: "zh" }));
    await flushAsync();

    expect(setLocale).not.toHaveBeenCalled();
    expect(runtime.diagnostics().lastAck).toBeNull();
  });

  it("does not write the locale when stop happens immediately before setLocale", async () => {
    const gate = deferred<unknown>();
    const timers = timerHarness();
    const setLocale = vi.fn();
    const runtime = new LocaleSyncRuntime({
      stateUrl: "/dsh-abcdefgh1234/__skill-studio/locale-state",
      ackUrl: "/dsh-abcdefgh1234/__skill-studio/locale-state/ack",
      fetch: async () => ({
        ok: true,
        status: 200,
        json: () => gate.promise,
      }),
      locale: {
        getLocale: () => ({ active: "en" }),
        setLocale,
      },
      setInterval: timers.setInterval,
      clearInterval: timers.clearInterval,
    });

    runtime.start();
    await flushAsync();
    gate.resolve(state({ locale: "zh" }));
    runtime.stop();
    await flushAsync();

    expect(setLocale).not.toHaveBeenCalled();
    expect(runtime.diagnostics().lastAck).toBeNull();
  });

  it("does not send or record a later acknowledgement when stop happens during the ACK", async () => {
    const gate = deferred<ResponseLike>();
    const timers = timerHarness();
    let ackCalls = 0;
    const fetch = vi.fn(async (url: string) => {
      if (url.endsWith("/ack")) {
        ackCalls += 1;
        return await gate.promise;
      }
      return jsonResponse(200, state({ locale: "zh" }));
    });
    const runtime = new LocaleSyncRuntime({
      stateUrl: "/dsh-abcdefgh1234/__skill-studio/locale-state",
      ackUrl: "/dsh-abcdefgh1234/__skill-studio/locale-state/ack",
      fetch,
      locale: {
        getLocale: () => ({ active: "zh" }),
        setLocale: vi.fn(),
      },
      setInterval: timers.setInterval,
      clearInterval: timers.clearInterval,
    });

    runtime.start();
    await vi.waitFor(() => expect(ackCalls).toBe(1));
    runtime.stop();
    gate.resolve(jsonResponse(204, null));
    await flushAsync();

    expect(runtime.diagnostics().lastAck).toBeNull();
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(timers.activeCount()).toBe(0);
  });

  it("runs the new generation after stop and start", async () => {
    const firstGate = deferred<ResponseLike>();
    const timers = timerHarness();
    let stateCalls = 0;
    let ackCalls = 0;
    let active = "en";
    const setLocale = vi.fn((id: string) => {
      active = id;
    });
    const fetch = vi.fn(async (url: string) => {
      if (url.endsWith("/ack")) {
        ackCalls += 1;
        return jsonResponse(204, null);
      }
      stateCalls += 1;
      if (stateCalls === 1) return await firstGate.promise;
      return jsonResponse(200, state({ revision: 5, locale: "zh" }));
    });
    const runtime = new LocaleSyncRuntime({
      stateUrl: "/dsh-abcdefgh1234/__skill-studio/locale-state",
      ackUrl: "/dsh-abcdefgh1234/__skill-studio/locale-state/ack",
      fetch,
      locale: {
        getLocale: () => ({ active }),
        setLocale,
      },
      setInterval: timers.setInterval,
      clearInterval: timers.clearInterval,
    });

    runtime.start();
    runtime.stop();
    runtime.start();
    await vi.waitFor(() => {
      expect(setLocale).toHaveBeenCalledWith("zh");
      expect(ackCalls).toBe(1);
    });

    expect(setLocale).toHaveBeenCalledTimes(1);
    expect(runtime.diagnostics().lastApplied).toMatchObject({
      revision: 5,
      active: "zh",
      applied: true,
    });
  });

  it("ignores an old-generation response that returns after the new generation", async () => {
    const oldGate = deferred<ResponseLike>();
    const timers = timerHarness();
    let stateCalls = 0;
    let ackCalls = 0;
    let active = "en";
    const setLocale = vi.fn((id: string) => {
      active = id;
    });
    const fetch = vi.fn(async (url: string) => {
      if (url.endsWith("/ack")) {
        ackCalls += 1;
        return jsonResponse(204, null);
      }
      stateCalls += 1;
      if (stateCalls === 1) return await oldGate.promise;
      return jsonResponse(200, state({ revision: 9, locale: "zh" }));
    });
    const runtime = new LocaleSyncRuntime({
      stateUrl: "/dsh-abcdefgh1234/__skill-studio/locale-state",
      ackUrl: "/dsh-abcdefgh1234/__skill-studio/locale-state/ack",
      fetch,
      locale: {
        getLocale: () => ({ active }),
        setLocale,
      },
      setInterval: timers.setInterval,
      clearInterval: timers.clearInterval,
    });

    runtime.start();
    runtime.stop();
    runtime.start();
    await vi.waitFor(() => {
      expect(setLocale).toHaveBeenCalledWith("zh");
      expect(ackCalls).toBe(1);
    });
    oldGate.resolve(jsonResponse(200, state({ revision: 1, locale: "en" })));
    await flushAsync();

    expect(setLocale).toHaveBeenCalledTimes(1);
    expect(setLocale).toHaveBeenCalledWith("zh");
    expect(ackCalls).toBe(1);
    expect(runtime.diagnostics().lastApplied).toMatchObject({
      revision: 9,
      active: "zh",
      applied: true,
    });
  });

  it("does not create duplicate pollers across repeated stop and start", async () => {
    const timers = timerHarness();
    let stateCalls = 0;
    const fetch = vi.fn(async (url: string) => {
      if (url.endsWith("/ack")) return jsonResponse(204, null);
      stateCalls += 1;
      return jsonResponse(200, state({ locale: "zh" }));
    });
    const runtime = new LocaleSyncRuntime({
      stateUrl: "/dsh-abcdefgh1234/__skill-studio/locale-state",
      ackUrl: "/dsh-abcdefgh1234/__skill-studio/locale-state/ack",
      fetch,
      locale: {
        getLocale: () => ({ active: "zh" }),
        setLocale: vi.fn(),
      },
      setInterval: timers.setInterval,
      clearInterval: timers.clearInterval,
    });

    const disposeFirst = runtime.start();
    runtime.stop();
    const disposeSecond = runtime.start();
    runtime.stop();
    const disposeThird = runtime.start();
    await flushAsync();

    expect(timers.setCount()).toBe(3);
    expect(timers.clearCount()).toBe(2);
    expect(timers.activeCount()).toBe(1);
    const beforeTick = stateCalls;
    timers.tick();
    await flushAsync();
    expect(stateCalls).toBe(beforeTick + 1);
    expect(timers.activeCount()).toBe(1);

    disposeFirst();
    disposeSecond();
    expect(timers.activeCount()).toBe(1);
    disposeThird();
    expect(timers.activeCount()).toBe(0);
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

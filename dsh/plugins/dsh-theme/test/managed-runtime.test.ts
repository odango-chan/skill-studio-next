import { describe, expect, it } from "vitest";
import type { TokenMap } from "../src/contract.js";
import { standaloneOverrides, THEME_LAYER_SOURCE } from "../src/contract.js";
import { MANAGED_PROTOCOL_VERSION, MANAGED_SOURCE, type ManagedState } from "../src/managed.js";
import {
  type ManagedFetchResponse,
  ManagedRuntime,
  type ManagedRuntimeEnvironment,
  type ManagedStyle,
  type ManagedThemeService,
  type ThemeSnapshotLike,
} from "../src/managed-runtime.js";

function state(overrides: Partial<Record<string, unknown>> = {}): ManagedState {
  return {
    protocolVersion: MANAGED_PROTOCOL_VERSION,
    source: MANAGED_SOURCE,
    instanceId: "instance-01",
    revision: 2,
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
    ...(overrides as Partial<ManagedState>),
  };
}

class FakeTheme implements ManagedThemeService {
  layers = new Map<string, TokenMap>();
  /** Current layer identity per source, matching DSH's replace-not-stack rule. */
  private current = new Map<string, object>();
  calls = { override: 0, setTheme: [] as string[] };
  listeners = new Set<() => void>();
  snapshot: ThemeSnapshotLike = {
    preference: "system",
    fontSizes: { text: 14, code: 11, terminal: 13 },
    fontFamilies: { text: "", code: "", terminal: "" },
  };

  overrideTokens(source: string, tokens: TokenMap): () => void {
    this.calls.override += 1;
    this.layers.set(source, tokens);
    const layer = {};
    this.current.set(source, layer);
    return () => {
      if (this.current.get(source) !== layer) return;
      this.current.delete(source);
      this.layers.delete(source);
    };
  }

  getTheme(): ThemeSnapshotLike {
    return this.snapshot;
  }

  setTheme(id: string): void {
    this.calls.setTheme.push(id);
    this.snapshot = { ...this.snapshot, preference: id };
    this.emit();
  }

  /** Simulate a user action in DSH Appearance. */
  userSetTheme(id: string): void {
    this.snapshot = { ...this.snapshot, preference: id };
    this.emit();
  }

  userSetFonts(fontSizes: Record<string, number>): void {
    this.snapshot = { ...this.snapshot, fontSizes };
    this.emit();
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(): void {
    for (const listener of [...this.listeners]) listener();
  }
}

class FakeStyle implements ManagedStyle {
  values = new Map<string, { value: string; priority: string }>();
  getPropertyValue(name: string): string {
    return this.values.get(name)?.value ?? "";
  }
  getPropertyPriority(name: string): string {
    return this.values.get(name)?.priority ?? "";
  }
  setProperty(name: string, value: string, priority = ""): void {
    this.values.set(name, { value, priority });
  }
  removeProperty(name: string): void {
    this.values.delete(name);
  }
}

interface Harness {
  runtime: ManagedRuntime;
  theme: FakeTheme;
  style: FakeStyle;
  requests: Array<{ url: string; init: Record<string, unknown> }>;
  acks: Array<Record<string, unknown>>;
  queue: Array<ManagedFetchResponse | (() => Promise<ManagedFetchResponse>)>;
  failNextPost: () => void;
  dispose: () => void;
}

function response(status: number, body: unknown): ManagedFetchResponse {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  };
}

function harness(options: { stateUrl?: string } = {}): Harness {
  const theme = new FakeTheme();
  const style = new FakeStyle();
  const requests: Array<{ url: string; init: Record<string, unknown> }> = [];
  const acks: Array<Record<string, unknown>> = [];
  let failPost = false;
  const queue: Array<ManagedFetchResponse | (() => Promise<ManagedFetchResponse>)> = [];
  const environment: ManagedRuntimeEnvironment = {
    theme,
    bodyStyle: style,
    stateUrl: options.stateUrl ?? "",
    ackUrl: "http://127.0.0.1:1/dsh-abcdefgh/__skill-studio/theme-state/ack",
    pluginVersion: "0.2.0-test",
    fetch: async (url, init) => {
      requests.push({ url, init });
      if (init.method === "POST") {
        acks.push(JSON.parse(String(init.body)) as Record<string, unknown>);
        if (failPost) {
          failPost = false;
          return response(500, { error: "test" });
        }
        return response(204, null);
      }
      const next = queue.shift();
      if (next === undefined) return response(503, { status: "waiting" });
      return typeof next === "function" ? next() : next;
    },
    onThemeChange: (listener) => theme.subscribe(listener),
    setInterval: () =>
      // The tests drive poll() explicitly; a real interval is not needed.
      0,
    clearInterval: () => {},
  };
  const runtime = new ManagedRuntime(environment);
  const dispose = runtime.start();
  return {
    runtime,
    theme,
    style,
    requests,
    acks,
    queue,
    failNextPost: () => {
      failPost = true;
    },
    dispose,
  };
}

/** Let queued promise callbacks run. */
async function flush(): Promise<void> {
  for (let index = 0; index < 8; index += 1) await Promise.resolve();
}

describe("managed runtime lifecycle", () => {
  it("applies the standalone brand layer before any managed state", () => {
    const test = harness();
    expect(test.theme.layers.get(THEME_LAYER_SOURCE)).toEqual(standaloneOverrides());
    test.dispose();
    expect(test.theme.layers.size).toBe(0);
  });

  it("replaces the standalone layer with the managed context layer", () => {
    const test = harness();
    test.runtime.applyState(state());
    const layer = test.theme.layers.get(THEME_LAYER_SOURCE);
    expect(layer?.["--dsw-alias-bg-base"]).toEqual({ light: "#15171b", dark: "#15171b" });
    expect(layer?.["--dsw-alias-brand-primary"]).toBeDefined();
    expect(test.acks.at(-1)?.["status"]).toBe("applied");
    expect(test.acks.at(-1)?.["tokens"]).toMatchObject({ applied: expect.any(Number) });
    test.dispose();
  });

  it("is idempotent for a repeated revision and ignores a stale one", () => {
    const test = harness();
    test.runtime.applyState(state({ revision: 2 }));
    const overridesAfterFirst = test.theme.calls.override;
    test.runtime.applyState(state({ revision: 2 }));
    expect(test.theme.calls.override).toBe(overridesAfterFirst);
    test.runtime.applyState(state({ revision: 1 }));
    expect(test.theme.calls.override).toBe(overridesAfterFirst);
    test.dispose();
  });

  it("applies UI and code typography independently with owned inline values", () => {
    const test = harness();
    test.style.setProperty("--dsh-content-font-size", "15px", "important");
    test.runtime.applyState(state());
    expect(test.style.getPropertyValue("--dsh-content-font-size")).toBe("13px");
    expect(test.style.getPropertyValue("--dsh-code-font-size")).toBe("15px");
    expect(test.style.getPropertyValue("--dsh-font-family-text")).toBe('"Inter", system-ui');
    expect(test.style.getPropertyValue("--dsh-font-family-code")).toBe('"Fira Code", monospace');
    test.dispose();
    // The pre-existing value comes back, including its priority.
    expect(test.style.getPropertyValue("--dsh-content-font-size")).toBe("15px");
    expect(test.style.getPropertyPriority("--dsh-content-font-size")).toBe("important");
    // A variable B created is removed, not left behind.
    expect(test.style.getPropertyValue("--dsh-code-font-size")).toBe("");
  });

  it("follows the scheme through setTheme and restores the user preference", () => {
    const test = harness();
    test.runtime.applyState(state());
    expect(test.theme.calls.setTheme).toEqual(["dark"]);
    test.dispose();
    expect(test.theme.calls.setTheme).toEqual(["dark", "system"]);
  });

  it("restores the preference across a sync-off/on cycle and dispose", () => {
    const test = harness();
    test.runtime.applyState(state({ revision: 2 }));
    test.runtime.applyState(
      state({ revision: 3, enabled: false, followFonts: false, fonts: null }),
    );
    test.runtime.applyState(state({ revision: 4 }));
    test.dispose();
    expect(test.theme.calls.setTheme).toEqual(["dark", "system", "dark", "system"]);
    expect(test.theme.snapshot.preference).toBe("system");
  });

  it("keeps a user preference chosen after B took over", () => {
    const test = harness();
    test.runtime.applyState(state({ revision: 2 }));
    test.theme.userSetTheme("light");
    test.dispose();
    expect(test.theme.calls.setTheme).toEqual(["dark"]);
    expect(test.theme.snapshot.preference).toBe("light");
  });

  it("re-acks the same revision when the bridge rejected the first ack", async () => {
    const test = harness();
    test.failNextPost();
    test.runtime.applyState(state({ revision: 2 }));
    await flush();
    test.runtime.applyState(state({ revision: 2 }));
    await flush();
    expect(test.acks).toHaveLength(2);
    expect(test.acks[0]?.["revision"]).toBe(2);
    expect(test.acks[1]?.["revision"]).toBe(2);
    expect(test.acks[0]?.["ackToken"]).toBe("ack-token-0001");
    test.dispose();
  });

  it("never overlaps two polls", async () => {
    const test = harness({
      stateUrl: "http://127.0.0.1:1/dsh-abcdefgh/__skill-studio/theme-state",
    });
    await flush();
    const deferred: { resolve: (value: ManagedFetchResponse) => void } = {
      resolve: () => {},
    };
    test.queue.push(
      () =>
        new Promise<ManagedFetchResponse>((done) => {
          deferred.resolve = done;
        }),
    );
    const before = test.requests.filter((entry) => entry.init.method === "GET").length;
    const first = test.runtime.poll();
    const second = test.runtime.poll();
    await flush();
    expect(test.requests.filter((entry) => entry.init.method === "GET")).toHaveLength(before + 1);
    deferred.resolve(response(503, { status: "waiting" }));
    await Promise.all([first, second]);
    test.dispose();
  });

  it("does not install a layer when a poll resolves after dispose", async () => {
    const test = harness({
      stateUrl: "http://127.0.0.1:1/dsh-abcdefgh/__skill-studio/theme-state",
    });
    await flush();
    const deferred: { resolve: (value: ManagedFetchResponse) => void } = {
      resolve: () => {},
    };
    test.queue.push(
      () =>
        new Promise<ManagedFetchResponse>((done) => {
          deferred.resolve = done;
        }),
    );
    const pending = test.runtime.poll();
    await flush();
    test.dispose();
    deferred.resolve(response(404, null));
    await pending;
    expect(test.theme.layers.size).toBe(0);
  });

  it("restores every write on a disabled revision", () => {
    const test = harness();
    test.runtime.applyState(state());
    test.runtime.applyState(
      state({ revision: 3, enabled: false, followFonts: false, fonts: null }),
    );
    expect(test.theme.layers.get(THEME_LAYER_SOURCE)).toEqual(standaloneOverrides());
    expect(test.style.getPropertyValue("--dsh-content-font-size")).toBe("");
    expect(test.theme.snapshot.preference).toBe("system");
    expect(test.acks.at(-1)?.["status"]).toBe("disabled");
    test.dispose();
  });

  it("stops forcing the preference when the user changes it", () => {
    const test = harness();
    test.runtime.applyState(state());
    test.theme.userSetTheme("light");
    expect(test.runtime.status().preferenceOverridden).toBe(true);
    expect(test.acks.at(-1)?.["status"]).toBe("overridden");
    // A later managed revision must not steal the choice back.
    test.runtime.applyState(state({ revision: 4 }));
    expect(test.theme.snapshot.preference).toBe("light");
    test.dispose();
  });

  it("re-claims the preference and typography on an explicit resume", () => {
    const test = harness();
    test.runtime.applyState(state());
    test.theme.userSetFonts({ text: 18, code: 13, terminal: 13 });
    expect(test.runtime.status().typographyOverridden).toBe(true);
    expect(test.style.getPropertyValue("--dsh-content-font-size")).toBe("");
    test.runtime.applyState(state({ revision: 5, resumeEpoch: 1 }));
    expect(test.runtime.status().typographyOverridden).toBe(false);
    expect(test.style.getPropertyValue("--dsh-content-font-size")).toBe("13px");
    expect(test.theme.snapshot.preference).toBe("dark");
    test.dispose();
  });

  it("returns to standalone when the bridge route is absent", async () => {
    const test = harness({
      stateUrl: "http://127.0.0.1:1/dsh-abcdefgh/__skill-studio/theme-state",
    });
    await flush();
    test.queue.push(response(404, null));
    await test.runtime.poll();
    expect(test.runtime.status().mode).toBe("standalone");
    expect(test.theme.layers.get(THEME_LAYER_SOURCE)).toEqual(standaloneOverrides());
    // A 404 settles standalone: later polls are not sent.
    const before = test.requests.length;
    await test.runtime.poll();
    expect(test.requests.length).toBe(before);
    test.dispose();
  });

  it("enters managed mode from a real 200 poll and acks through the bridge", async () => {
    const test = harness({
      stateUrl: "http://127.0.0.1:1/dsh-abcdefgh/__skill-studio/theme-state",
    });
    await flush();
    test.queue.push(response(200, state({ revision: 7 })));
    await test.runtime.poll();
    await flush();
    expect(test.runtime.status().mode).toBe("managed");
    expect(test.runtime.status().revision).toBe(7);
    expect(test.acks.at(-1)?.["revision"]).toBe(7);
    expect(test.acks.at(-1)?.["source"]).toBe("dsh-theme");
    test.dispose();
  });

  it("fails closed on an invalid state without touching the applied layer", async () => {
    const test = harness({
      stateUrl: "http://127.0.0.1:1/dsh-abcdefgh/__skill-studio/theme-state",
    });
    await flush();
    const invalid = { ...state({ revision: 8 }), unexpected: true };
    test.queue.push(response(200, invalid));
    await test.runtime.poll();
    expect(test.runtime.status().mode).toBe("standalone");
    expect(test.runtime.status().lastError).toBe("invalid-state:unknown-field");
    expect(test.theme.layers.get(THEME_LAYER_SOURCE)).toEqual(standaloneOverrides());
    test.dispose();
  });

  it("keeps the applied layer through a transient transport failure", async () => {
    const test = harness({
      stateUrl: "http://127.0.0.1:1/dsh-abcdefgh/__skill-studio/theme-state",
    });
    await flush();
    test.queue.push(response(200, state({ revision: 9 })));
    await test.runtime.poll();
    test.queue.push(async () => {
      throw new Error("ECONNREFUSED");
    });
    await test.runtime.poll();
    expect(test.runtime.status().mode).toBe("managed");
    expect(test.runtime.status().transportFailures).toBe(1);
    expect(test.theme.layers.get(THEME_LAYER_SOURCE)?.["--dsw-alias-bg-base"]).toBeDefined();
    test.dispose();
  });

  it("does not poll when the page has no bridge prefix", () => {
    const test = harness();
    expect(test.runtime.status().mode).toBe("standalone");
    expect(test.requests).toEqual([]);
    test.dispose();
  });
});

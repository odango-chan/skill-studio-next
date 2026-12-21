import { describe, expect, it } from "vitest";
import type { TokenMap } from "../src/contract.js";
import { standaloneOverrides, THEME_LAYER_SOURCE } from "../src/contract.js";
import { MANAGED_PROTOCOL_VERSION, MANAGED_SOURCE, type ManagedState } from "../src/managed.js";
import {
  MANAGED_ABSENT_THRESHOLD,
  MANAGED_ACK_TIMEOUT_MS,
  MANAGED_FAILURE_THRESHOLD,
  MANAGED_REQUEST_TIMEOUT_MS,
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
  /** How the real preference write behaves; the default matches DSH. */
  behavior: "working" | "throw" | "noop" = "working";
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
    if (this.behavior === "throw") throw new Error('theme "dark" is not registered');
    if (this.behavior === "noop") return;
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

type QueueEntry =
  ManagedFetchResponse | ((init: Record<string, unknown>) => Promise<ManagedFetchResponse>);

interface HarnessOptions {
  stateUrl?: string;
  timers?: boolean;
  missingSetTheme?: boolean;
}

interface Harness {
  runtime: ManagedRuntime;
  theme: FakeTheme;
  style: FakeStyle;
  requests: Array<{ url: string; init: Record<string, unknown> }>;
  acks: Array<Record<string, unknown>>;
  queue: QueueEntry[];
  postCalls: number;
  failNextPost: () => void;
  setPost: (
    handler:
      | ((
          body: Record<string, unknown>,
          init: Record<string, unknown>,
        ) => Promise<ManagedFetchResponse>)
      | null,
  ) => void;
  runTimers: () => void;
  pendingTimers: () => number;
  dispose: () => void;
}

function response(status: number, body: unknown): ManagedFetchResponse {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  };
}

function harness(options: HarnessOptions = {}): Harness {
  const theme = new FakeTheme();
  const style = new FakeStyle();
  const requests: Array<{ url: string; init: Record<string, unknown> }> = [];
  const acks: Array<Record<string, unknown>> = [];
  let failPost = false;
  let postHandler:
    | ((
        body: Record<string, unknown>,
        init: Record<string, unknown>,
      ) => Promise<ManagedFetchResponse>)
    | null = null;
  let postCalls = 0;
  const queue: QueueEntry[] = [];
  const timers = new Map<number, () => void>();
  let timerId = 0;
  const themeService: ManagedThemeService = options.missingSetTheme
    ? {
        overrideTokens: (source, tokens) => theme.overrideTokens(source, tokens),
        getTheme: () => theme.getTheme(),
      }
    : theme;
  const environment: ManagedRuntimeEnvironment = {
    theme: themeService,
    bodyStyle: style,
    stateUrl: options.stateUrl ?? "",
    ackUrl: "http://127.0.0.1:1/dsh-abcdefgh/__skill-studio/theme-state/ack",
    pluginVersion: "0.2.0-test",
    fetch: async (url, init) => {
      requests.push({ url, init });
      if (init.method === "POST") {
        postCalls += 1;
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        acks.push(body);
        if (postHandler !== null) return await postHandler(body, init);
        if (failPost) {
          failPost = false;
          return response(500, { error: "test" });
        }
        return response(204, null);
      }
      const next = queue.shift();
      if (next === undefined) return response(503, { status: "waiting" });
      return typeof next === "function" ? await next(init) : next;
    },
    onThemeChange: (listener) => theme.subscribe(listener),
    setInterval: () =>
      // The tests drive poll() explicitly; a real interval is not needed.
      0,
    clearInterval: () => {},
    ...(options.timers
      ? {
          setTimeout: (callback: () => void, _ms: number) => {
            timerId += 1;
            timers.set(timerId, callback);
            return timerId;
          },
          clearTimeout: (handle: unknown) => {
            timers.delete(handle as number);
          },
        }
      : {}),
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
    get postCalls() {
      return postCalls;
    },
    failNextPost: () => {
      failPost = true;
    },
    setPost: (handler) => {
      postHandler = handler;
    },
    runTimers: () => {
      const callbacks = [...timers.values()];
      timers.clear();
      for (const callback of callbacks) callback();
    },
    pendingTimers: () => timers.size,
    dispose,
  };
}

/** Let queued promise callbacks run. */
async function flush(): Promise<void> {
  for (let index = 0; index < 20; index += 1) await Promise.resolve();
}

const STATE_URL = "http://127.0.0.1:1/dsh-abcdefgh/__skill-studio/theme-state";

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
    const test = harness({ stateUrl: STATE_URL });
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
    const test = harness({ stateUrl: STATE_URL });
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

  it("restores every write on a disabled revision", async () => {
    const test = harness();
    test.runtime.applyState(state());
    test.runtime.applyState(
      state({ revision: 3, enabled: false, followFonts: false, fonts: null }),
    );
    await flush();
    expect(test.theme.layers.get(THEME_LAYER_SOURCE)).toEqual(standaloneOverrides());
    expect(test.style.getPropertyValue("--dsh-content-font-size")).toBe("");
    expect(test.theme.snapshot.preference).toBe("system");
    expect(test.acks.at(-1)?.["status"]).toBe("disabled");
    test.dispose();
  });

  it("stops forcing the preference when the user changes it", async () => {
    const test = harness();
    test.runtime.applyState(state());
    test.theme.userSetTheme("light");
    await flush();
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

  it("enters managed mode from a real 200 poll and acks through the bridge", async () => {
    const test = harness({ stateUrl: STATE_URL });
    await flush();
    test.queue.push(response(200, state({ revision: 7 })));
    await test.runtime.poll();
    await flush();
    expect(test.runtime.status().mode).toBe("managed");
    expect(test.runtime.status().link).toBe("managed");
    expect(test.runtime.status().revision).toBe(7);
    expect(test.acks.at(-1)?.["revision"]).toBe(7);
    expect(test.acks.at(-1)?.["source"]).toBe("dsh-theme");
    test.dispose();
  });

  it("fails closed on an invalid state without touching the applied layer", async () => {
    const test = harness({ stateUrl: STATE_URL });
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
    const test = harness({ stateUrl: STATE_URL });
    await flush();
    test.queue.push(response(200, state({ revision: 9 })));
    await test.runtime.poll();
    test.queue.push(async () => {
      throw new Error("ECONNREFUSED");
    });
    await test.runtime.poll();
    expect(test.runtime.status().mode).toBe("managed");
    expect(test.runtime.status().link).toBe("reconnecting");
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

describe("IR-01: acknowledgement reflects the real preference result", () => {
  it("does not report applied when the theme service has no setTheme", () => {
    const test = harness({ missingSetTheme: true });
    test.runtime.applyState(state());
    expect(test.runtime.status().lastStatus).toBe("partial");
    expect(test.runtime.status().lastError).toBe("preference:unavailable");
    expect(test.acks.at(-1)?.["status"]).toBe("partial");
    expect(test.acks.at(-1)?.["errors"]).toEqual(["preference:unavailable"]);
    expect(test.theme.layers.get(THEME_LAYER_SOURCE)).toBeDefined();
    test.dispose();
  });

  it("does not report applied when setTheme throws", () => {
    const test = harness();
    test.theme.behavior = "throw";
    test.runtime.applyState(state());
    expect(test.runtime.status().lastStatus).toBe("partial");
    expect(test.runtime.status().lastError).toBe('preference:theme "dark" is not registered');
    expect(test.acks.at(-1)?.["status"]).toBe("partial");
    expect(test.acks.at(-1)?.["errors"]).toEqual(['preference:theme "dark" is not registered']);
    test.dispose();
  });

  it("verifies the actual preference and retries when the write was a no-op", () => {
    const test = harness();
    test.theme.behavior = "noop";
    test.runtime.applyState(state({ revision: 2 }));
    expect(test.runtime.status().lastStatus).toBe("partial");
    expect(test.runtime.status().lastError).toBe("preference:not-effective");
    expect(test.runtime.status().preferenceOverridden).toBe(false);
    // The next revision retries instead of assuming the previous no-op stuck.
    test.runtime.applyState(state({ revision: 3 }));
    expect(test.theme.calls.setTheme).toEqual(["dark", "dark"]);
    test.dispose();
  });
});

describe("IR-02: typography ownership transfer", () => {
  it("does not restore a value the presenter or user overwrote", () => {
    const test = harness();
    test.style.setProperty("--dsh-content-font-size", "15px", "important");
    test.runtime.applyState(state());
    // A later presenter/user write takes the property over.
    test.style.setProperty("--dsh-content-font-size", "18px");
    test.dispose();
    expect(test.style.getPropertyValue("--dsh-content-font-size")).toBe("18px");
    expect(test.style.getPropertyPriority("--dsh-content-font-size")).toBe("");
  });

  it("restores unchanged owned roles and releases only the changed one", () => {
    const test = harness();
    test.style.setProperty("--dsh-content-font-size", "15px", "important");
    test.runtime.applyState(state({ revision: 2 }));
    test.style.setProperty("--dsh-code-font-size", "17px");
    test.runtime.applyState(state({ revision: 3, fonts: null }));
    expect(test.style.getPropertyValue("--dsh-content-font-size")).toBe("15px");
    expect(test.style.getPropertyPriority("--dsh-content-font-size")).toBe("important");
    expect(test.style.getPropertyValue("--dsh-code-font-size")).toBe("17px");
    test.dispose();
  });
});

describe("IR-03: full request-cycle lifecycle", () => {
  it("keeps the in-flight guard while the response body is being read", async () => {
    const test = harness({ stateUrl: STATE_URL, timers: true });
    await flush();
    const deferred: { resolve: ((value: unknown) => void) | null } = { resolve: null };
    test.queue.push({
      ok: true,
      status: 200,
      json: () =>
        new Promise<unknown>((done) => {
          deferred.resolve = done;
        }),
    });
    const before = test.requests.filter((entry) => entry.init.method === "GET").length;
    const first = test.runtime.poll();
    await flush();
    const second = test.runtime.poll();
    await flush();
    expect(test.requests.filter((entry) => entry.init.method === "GET")).toHaveLength(before + 1);
    if (deferred.resolve === null) throw new Error("response body was not requested");
    deferred.resolve(state({ revision: 2 }));
    await Promise.all([first, second]);
    expect(test.runtime.status().mode).toBe("managed");
    test.dispose();
  });

  it("times out a state response whose body never resolves", async () => {
    const test = harness({ stateUrl: STATE_URL, timers: true });
    await flush();
    let aborted = false;
    test.queue.push(
      (init) =>
        new Promise<ManagedFetchResponse>((_resolve, reject) => {
          const signal = init.signal as AbortSignal;
          signal.addEventListener("abort", () => {
            aborted = true;
            reject(new Error("aborted"));
          });
        }),
    );
    const pending = test.runtime.poll();
    await flush();
    test.runTimers();
    await pending;
    expect(aborted).toBe(true);
    expect(test.runtime.status().transportFailures).toBe(1);
    expect(test.runtime.status().lastError).toBe("request-timeout");
    test.dispose();
  });

  it("aborts an in-flight state request on dispose", async () => {
    const test = harness({ stateUrl: STATE_URL, timers: true });
    await flush();
    let aborted = false;
    test.queue.push(
      (init) =>
        new Promise<ManagedFetchResponse>((_resolve, reject) => {
          const signal = init.signal as AbortSignal;
          signal.addEventListener("abort", () => {
            aborted = true;
            reject(new Error("aborted"));
          });
        }),
    );
    const pending = test.runtime.poll();
    await flush();
    test.dispose();
    await pending;
    expect(aborted).toBe(true);
    expect(test.theme.layers.size).toBe(0);
    expect(test.runtime.status().link).toBe("standalone");
  });

  it("abandons an ack that never answers and allows a later retry", async () => {
    const test = harness({ timers: true });
    test.setPost(
      (_body, init) =>
        new Promise<ManagedFetchResponse>((_resolve, reject) => {
          (init.signal as AbortSignal).addEventListener("abort", () => {
            reject(new Error("aborted"));
          });
        }),
    );
    test.runtime.applyState(state({ revision: 2 }));
    await flush();
    expect(test.postCalls).toBe(1);
    test.runTimers();
    await flush();
    // The timed-out ack must not pin the queue: a retry is still possible.
    test.setPost(null);
    test.runtime.applyState(state({ revision: 2 }));
    await flush();
    expect(test.postCalls).toBe(2);
    test.dispose();
  });

  it("serializes acks and sends only the newest queued revision", async () => {
    const test = harness({ timers: true });
    const deferred: { release: (() => void) | null } = { release: null };
    test.setPost(
      () =>
        new Promise<ManagedFetchResponse>((resolve) => {
          deferred.release = () => resolve(response(204, null));
        }),
    );
    test.runtime.applyState(state({ revision: 2 }));
    await flush();
    expect(test.postCalls).toBe(1);
    test.runtime.applyState(state({ revision: 3, ackToken: "ack-token-0003" }));
    await flush();
    // The second ack waits for the first request to finish.
    expect(test.postCalls).toBe(1);
    if (deferred.release === null) throw new Error("first ack was not posted");
    deferred.release();
    await flush();
    expect(test.postCalls).toBe(2);
    expect(test.acks.at(-1)?.["revision"]).toBe(3);
    expect(test.acks.at(-1)?.["ackToken"]).toBe("ack-token-0003");
    test.dispose();
  });

  it("exposes the ack timeout as a bounded request budget", () => {
    expect(MANAGED_ACK_TIMEOUT_MS).toBeGreaterThan(0);
    expect(MANAGED_ACK_TIMEOUT_MS).toBeLessThanOrEqual(MANAGED_REQUEST_TIMEOUT_MS);
  });
});

describe("IR-04: disconnect and recovery", () => {
  it("does not stop polling on a single 404 and recovers on the next 200", async () => {
    const test = harness({ stateUrl: STATE_URL });
    await flush();
    test.queue.push(response(404, null));
    await test.runtime.poll();
    expect(test.runtime.status().mode).toBe("standalone");
    expect(test.runtime.status().link).toBe("standalone");
    test.queue.push(response(200, state({ revision: 2 })));
    await test.runtime.poll();
    expect(test.runtime.status().mode).toBe("managed");
    expect(test.runtime.status().link).toBe("managed");
    expect(test.acks.at(-1)?.["revision"]).toBe(2);
    test.dispose();
  });

  it("keeps rediscovering after the 404 threshold instead of disabling sync", async () => {
    const test = harness({ stateUrl: STATE_URL });
    await flush();
    for (let attempt = 0; attempt < MANAGED_ABSENT_THRESHOLD; attempt += 1) {
      test.queue.push(response(404, null));
      await test.runtime.poll();
    }
    expect(test.runtime.status().mode).toBe("standalone");
    expect(test.runtime.status().link).toBe("standalone");
    expect(test.runtime.status().absentResponses).toBe(MANAGED_ABSENT_THRESHOLD);
    const before = test.requests.filter((entry) => entry.init.method === "GET").length;
    test.queue.push(response(200, state({ revision: 4 })));
    await test.runtime.poll();
    expect(test.requests.filter((entry) => entry.init.method === "GET")).toHaveLength(before + 1);
    expect(test.runtime.status().mode).toBe("managed");
    expect(test.acks.at(-1)?.["revision"]).toBe(4);
    test.dispose();
  });

  it("marks a managed page reconnecting, then disconnected, then recovers", async () => {
    const test = harness({ stateUrl: STATE_URL });
    await flush();
    test.queue.push(response(200, state({ revision: 2 })));
    await test.runtime.poll();
    for (let attempt = 1; attempt < MANAGED_FAILURE_THRESHOLD; attempt += 1) {
      test.queue.push(async () => {
        throw new Error("ECONNREFUSED");
      });
      await test.runtime.poll();
      expect(test.runtime.status().link).toBe("reconnecting");
      expect(test.runtime.status().mode).toBe("managed");
    }
    test.queue.push(async () => {
      throw new Error("ECONNREFUSED");
    });
    await test.runtime.poll();
    expect(test.runtime.status().link).toBe("disconnected");
    // The last good appearance is retained while the bridge is away.
    expect(test.theme.layers.get(THEME_LAYER_SOURCE)?.["--dsw-alias-bg-base"]).toBeDefined();
    test.queue.push(response(200, state({ revision: 3 })));
    await test.runtime.poll();
    expect(test.runtime.status().link).toBe("managed");
    expect(test.runtime.status().transportFailures).toBe(0);
    test.dispose();
  });

  it("keeps the managed layer through repeated 404s and recovers", async () => {
    const test = harness({ stateUrl: STATE_URL });
    await flush();
    test.queue.push(response(200, state({ revision: 2 })));
    await test.runtime.poll();
    test.queue.push(response(404, null));
    await test.runtime.poll();
    expect(test.runtime.status().link).toBe("reconnecting");
    expect(test.runtime.status().mode).toBe("managed");
    test.queue.push(response(404, null));
    await test.runtime.poll();
    test.queue.push(response(404, null));
    await test.runtime.poll();
    expect(test.runtime.status().link).toBe("disconnected");
    expect(test.theme.layers.get(THEME_LAYER_SOURCE)?.["--dsw-alias-bg-base"]).toBeDefined();
    test.queue.push(response(200, state({ revision: 3 })));
    await test.runtime.poll();
    expect(test.runtime.status().link).toBe("managed");
    expect(test.runtime.status().absentResponses).toBe(0);
    test.dispose();
  });

  it("keeps the managed link across a disabled revision", async () => {
    const test = harness({ stateUrl: STATE_URL });
    await flush();
    test.queue.push(response(200, state({ revision: 2 })));
    await test.runtime.poll();
    const disabled = state({
      revision: 3,
      enabled: false,
      followFonts: false,
      fonts: null,
    });
    test.queue.push(response(200, disabled));
    await test.runtime.poll();
    await flush();
    expect(test.runtime.status().enabled).toBe(false);
    expect(test.runtime.status().mode).toBe("managed");
    expect(test.runtime.status().link).toBe("managed");
    test.queue.push(response(200, disabled));
    await test.runtime.poll();
    expect(test.runtime.status().link).toBe("managed");
    test.dispose();
  });
});

describe("IR-05: acknowledgement integrity", () => {
  it("re-posts the exact original ack, including typography and clamping", async () => {
    const test = harness();
    test.failNextPost();
    const applied = state({
      revision: 2,
      fonts: {
        ui: { family: "Inter, system-ui", size: 40 },
        code: { family: "Fira Code, monospace", size: 15 },
        terminal: { family: "Menlo, monospace", size: 13 },
      },
    });
    test.runtime.applyState(applied);
    await flush();
    const first = test.acks[0];
    expect(first?.status).toBe("partial");
    const typography = first?.typography as { clamped: unknown[] } | undefined;
    expect(typography?.clamped).toHaveLength(1);
    test.runtime.applyState(applied);
    await flush();
    expect(test.acks).toHaveLength(2);
    expect(test.acks[1]).toEqual(first);
    test.dispose();
  });

  it("preserves the application errors when a retry re-sends the ack", async () => {
    const test = harness({ missingSetTheme: true });
    test.failNextPost();
    test.runtime.applyState(state({ revision: 2 }));
    await flush();
    const first = test.acks[0];
    test.runtime.applyState(state({ revision: 2 }));
    await flush();
    expect(first?.["status"]).toBe("partial");
    expect(first?.["errors"]).toEqual(["preference:unavailable"]);
    expect(test.acks[1]).toEqual(first);
    test.dispose();
  });

  it("keeps the applied evidence when an override forces a new ack", async () => {
    const test = harness();
    test.runtime.applyState(
      state({
        revision: 2,
        fonts: {
          ui: { family: "Inter, system-ui", size: 40 },
          code: { family: "Fira Code, monospace", size: 15 },
          terminal: { family: "Menlo, monospace", size: 13 },
        },
      }),
    );
    await flush();
    const applied = test.acks.at(-1);
    test.theme.userSetTheme("light");
    await flush();
    const overridden = test.acks.at(-1);
    expect(overridden?.["status"]).toBe("overridden");
    expect(overridden?.["overridden"]).toEqual({ preference: true, typography: false });
    expect(overridden?.["tokens"]).toEqual(applied?.["tokens"]);
    expect(overridden?.["typography"]).toEqual(applied?.["typography"]);
    expect(overridden?.["errors"]).toEqual(applied?.["errors"]);
    test.dispose();
  });

  it("does not mark an older in-flight ack as delivered after a newer one is queued", async () => {
    const test = harness();
    const deferred: { release: (() => void) | null } = { release: null };
    let call = 0;
    test.setPost(() => {
      call += 1;
      if (call === 1) {
        return new Promise<ManagedFetchResponse>((resolve) => {
          deferred.release = () => resolve(response(204, null));
        });
      }
      if (call === 2) return Promise.resolve(response(500, { error: "test" }));
      return Promise.resolve(response(204, null));
    });
    test.runtime.applyState(state({ revision: 2 }));
    await flush();
    expect(call).toBe(1);
    test.theme.userSetTheme("light");
    await flush();
    // The override ack is now the newest evidence; the older applied ack lands.
    if (deferred.release === null) throw new Error("first ack was not posted");
    deferred.release();
    await flush();
    expect(call).toBe(2);
    expect(test.acks.at(-1)?.["status"]).toBe("overridden");
    // The override ack failed, so a same-revision poll must retry it even though
    // the older applied ack was accepted by the bridge.
    test.runtime.applyState(state({ revision: 2 }));
    await flush();
    expect(call).toBe(3);
    expect(test.acks.at(-1)?.["status"]).toBe("overridden");
    test.dispose();
  });
});

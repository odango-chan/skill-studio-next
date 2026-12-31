/**
 * SLC-12: ChatView Connect / Reconnect vs Stop isolation.
 *
 * The real DshChatView state machine is used with a deferred Manager.ensureInstance
 * and a mocked loopback adapter factory; the test is about the view generation
 * fence, not about the adapter's own HTTP behavior.
 */

import { describe, expect, it, vi } from "vitest";

vi.mock("vscode", () => ({
  version: "1.0.0",
  ExtensionMode: { Production: 1, Development: 2, Test: 3 },
}));
vi.mock("../../src/transport/local-adapter.js", () => ({
  startLocalAdapter: vi.fn(),
}));

import { DshChatView } from "../../src/chat/chat-view.js";
import type { ManagerHostInfo } from "../../src/instance/manager.js";
import type { AuthenticatedHost } from "../../src/transport/dsh-auth.js";
import { startLocalAdapter } from "../../src/transport/local-adapter.js";

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T | PromiseLike<T>) => void;
}

function deferred<T>(): Deferred<T> {
  let resolve!: Deferred<T>["resolve"];
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

describe("SLC-12 ChatView Connect / Reconnect vs Stop", () => {
  it("starts connection timing before awaiting activation adoption and reports phase durations", async () => {
    const adoption = deferred<void>();
    const events: Array<{ event: string; data?: Record<string, unknown> }> = [];
    const manager = {
      ensureInstance: vi.fn(async () => {
        throw new Error("expected test stop after adoption");
      }),
      record: null,
      ownsHost: false,
    };
    const view = new DshChatView({
      context: {
        extension: { packageJSON: { version: "0.1.0" } },
      } as never,
      manager: manager as never,
      binding: { snapshot: () => ({}) } as never,
      log: (event, data) => events.push({ event, data }),
      output: { appendLine: () => {} } as never,
      authenticate: async () => null,
      activationAdoption: adoption.promise,
    });

    const connecting = view.connect({ reason: "activation-timing-test" });
    expect(events.some((entry) => entry.event === "dshChat.connect.started")).toBe(true);
    expect(manager.ensureInstance).not.toHaveBeenCalled();

    adoption.resolve();
    const result = await connecting;
    expect(result.error).toContain("expected test stop after adoption");
    const settled = events.find((entry) => entry.event === "dshChat.connect.adoption-settled");
    expect(typeof settled?.data?.elapsedMs).toBe("number");
    const failed = events.find((entry) => entry.event === "dshChat.connect.instance-failed");
    expect(typeof failed?.data?.elapsedMs).toBe("number");
    expect(typeof failed?.data?.totalElapsedMs).toBe("number");
    expect(manager.ensureInstance).toHaveBeenCalledTimes(1);
  });

  it("does not let an in-flight Connect or Reconnect install an adapter after Stop", async () => {
    const ensureCalled = deferred<void>();
    const ensureResult = deferred<ManagerHostInfo>();
    const manager = {
      initialize: vi.fn(async () => {}),
      ensureInstance: vi.fn(async () => {
        ensureCalled.resolve();
        return await ensureResult.promise;
      }),
      stop: vi.fn(async () => ({
        instanceId: "chat-slc-12",
        pid: 4242,
        action: "cleanup" as const,
        status: "gone" as const,
        reason: "process-gone",
        killed: false,
        cleaned: true,
        exitConfirmed: true,
        killExitCode: null,
      })),
      restorableSession: vi.fn(() => ({ sessionId: null, reason: "no-observed-session" })),
      rememberSession: vi.fn(async () => {}),
      touchRecord: vi.fn(async () => null),
      record: null,
      ownsHost: false,
    };
    const view = new DshChatView({
      context: {
        extension: { packageJSON: { version: "0.1.0" } },
      } as never,
      manager: manager as never,
      binding: {
        snapshot: () => ({}),
      } as never,
      log: () => {},
      output: { appendLine: () => {} } as never,
      authenticate: async (): Promise<AuthenticatedHost | null> => ({
        port: 12345,
        authority: "127.0.0.1:12345",
        cookie: "dsh-auth=1",
        source: "test",
      }),
    });

    const connectPromise = view.connect({ reason: "slc-12" });
    await ensureCalled.promise;
    // Reconnect while Connect is in flight is coalesced onto the same generation.
    const reconnectPromise = view.reconnect();
    const stop = await view.stopManagedHost();
    expect(stop.confirmed).toBe(true);
    expect(manager.stop).toHaveBeenCalledTimes(1);

    ensureResult.resolve({
      instanceId: "chat-slc-12",
      authority: "127.0.0.1:12345",
      port: 12345,
      started: true,
    });
    const [connect, reconnect] = await Promise.all([connectPromise, reconnectPromise]);
    expect(connect.error).toBe("connection-superseded");
    expect(reconnect.error).toBe("connection-superseded");
    expect(startLocalAdapter).not.toHaveBeenCalled();
    expect(view.adapter).toBeNull();
    expect(view.hostInfo).toBeNull();
    expect(view.isConnected()).toBe(false);
    // The Stop must not cause a second ensure/start attempt for the stale call.
    expect(manager.ensureInstance).toHaveBeenCalledTimes(1);
  });

  function probeFixture(status: number) {
    const manager = {
      ensureInstance: vi.fn(async () => ({ instanceId: "replacement", started: false })),
      record: { instanceId: "replacement" },
      ownsHost: true,
      diagnostics: async () => ({}),
      restorableSession: () => ({ sessionId: null, reason: "no-observed-session" }),
      touchRecord: async () => null,
    };
    const adapter = {
      port: 42000,
      baseUrl: "http://127.0.0.1:42000",
      frameUrl: "http://127.0.0.1:42000/chat",
      health: vi.fn(async (options?: { fresh?: boolean }) => {
        return options?.fresh ? { ok: true, status: 200 } : { ok: false, status };
      }),
      dispose: vi.fn(),
    };
    vi.mocked(startLocalAdapter).mockResolvedValueOnce(adapter as never);
    const view = new DshChatView({
      context: { extension: { packageJSON: { version: "0.1.0" } } } as never,
      manager: manager as never,
      binding: { snapshot: () => ({}) } as never,
      log: () => {},
      output: { appendLine: () => {} } as never,
      authenticate: async () => ({
        port: 12345,
        authority: "127.0.0.1:12345",
        cookie: "dsh-session=1",
        source: "dsh-native",
      }),
    });
    view.frameLoaded = true;
    return { manager, adapter, view };
  }

  it("recovers a transient startup probe without another Host start", async () => {
    const { manager, adapter, view } = probeFixture(503);
    const result = await view.reconnect();
    expect(result.error).toBeUndefined();
    expect(view.isConnected()).toBe(true);
    expect(view.frameLoaded).toBe(false);
    expect(manager.ensureInstance).toHaveBeenCalledTimes(1);
    expect(adapter.health).toHaveBeenCalledTimes(2);
    expect(adapter.health).toHaveBeenLastCalledWith({ fresh: true });
    view.dispose();
  });

  it("discards the outgoing frame and failed adapter on access denial", async () => {
    const { adapter, view } = probeFixture(403);
    Object.assign(view, { lastSessionRestoreStatus: "confirmed" });
    expect((await view.reconnect()).error).toBe("HTTP 403");
    expect(adapter.health).toHaveBeenCalledTimes(1);
    expect(adapter.dispose).toHaveBeenCalledTimes(1);
    expect(await view.diagnostics()).toMatchObject({
      connected: false,
      frameLoaded: false,
      lastSessionRestoreStatus: null,
    });
    view.dispose();
  });

  it("does not wait for the optional adapter-port registry write before connecting Chat", async () => {
    const persist = deferred<null>();
    const manager = {
      initialize: vi.fn(async () => {}),
      ensureInstance: vi.fn(async () => ({
        instanceId: "adapter-port-fast-path",
        authority: "127.0.0.1:12345",
        port: 12345,
        started: false,
      })),
      record: { instanceId: "adapter-port-fast-path" },
      ownsHost: true,
      restorableSession: vi.fn(() => ({ sessionId: null, reason: "no-observed-session" })),
      touchRecord: vi.fn(() => persist.promise),
    };
    const adapter = {
      baseUrl: "http://127.0.0.1:42000",
      frameUrl: "http://127.0.0.1:42000/chat",
      port: 42000,
      health: vi.fn(async () => ({ ok: true, status: 200 })),
      dispose: vi.fn(),
    };
    vi.mocked(startLocalAdapter).mockResolvedValue(adapter as never);
    const view = new DshChatView({
      context: {
        extension: { packageJSON: { version: "0.1.0" } },
      } as never,
      manager: manager as never,
      binding: { snapshot: () => ({}) } as never,
      log: () => {},
      output: { appendLine: () => {} } as never,
      authenticate: async () => ({
        port: 12345,
        authority: "127.0.0.1:12345",
        cookie: "dsh-session=1",
        source: "dsh-native",
      }),
    });

    const assignHtml = vi.fn();
    const postMessage = vi.fn(async (_message: unknown) => true);
    view.webview = {
      cspSource: "",
      postMessage,
      set html(value: string) {
        assignHtml(value);
      },
    } as never;
    view.rendered = true;
    const result = await view.connect({ reason: "adapter-port-fast-path" });
    expect(assignHtml).not.toHaveBeenCalled();
    expect(postMessage).toHaveBeenCalledWith(
      expect.objectContaining({ status: "connected", url: adapter.frameUrl }),
    );
    expect(result.error).toBeUndefined();
    expect(view.isConnected()).toBe(true);
    expect(manager.touchRecord).toHaveBeenCalledWith({ adapterPort: 42000 });

    // An explicit Open during automatic navigation must not hide first paint.
    postMessage.mockClear();
    const replay = await view.connect({ reason: "command-open" });
    expect(replay.reused).toBe(true);
    expect(postMessage).not.toHaveBeenCalledWith(expect.objectContaining({ status: "connecting" }));
    expect(postMessage).toHaveBeenCalledWith(
      expect.objectContaining({ status: "connected", url: adapter.frameUrl }),
    );
    expect(assignHtml).not.toHaveBeenCalled();
    expect(manager.ensureInstance).toHaveBeenCalledTimes(1);

    persist.resolve(null);
    await Promise.resolve();
    view.dispose();
  });

  it("measures each shell document once and ignores stale or duplicate ready messages", async () => {
    const manager = {
      record: null,
      ownsHost: false,
      plugins: [],
      diagnostics: vi.fn(async () => ({})),
    };
    const view = new DshChatView({
      context: { extension: { packageJSON: { version: "0.1.0" } } } as never,
      manager: manager as never,
      binding: { snapshot: () => ({}) } as never,
      log: () => {},
      output: { appendLine: () => {} } as never,
      authenticate: async () => null,
    });
    const renderedHtml: string[] = [];
    view.webview = {
      cspSource: "",
      postMessage: vi.fn(async () => true),
      set html(value: string) {
        renderedHtml.push(value);
      },
    } as never;

    const rerender = (view as unknown as { rerenderShell: () => void }).rerenderShell.bind(view);
    const currentRenderId = () =>
      (view as unknown as { shellRenderId: string | null }).shellRenderId;
    rerender();
    const firstRenderId = currentRenderId();
    expect(firstRenderId).toBeTruthy();
    await view.handleMessage({ type: "shell-ready", renderId: firstRenderId });
    const firstReady = await view.diagnostics();
    expect(typeof firstReady.lastShellReadyMs).toBe("number");
    expect(typeof firstReady.lastShellReadyAt).toBe("number");

    await view.handleMessage({ type: "shell-ready", renderId: firstRenderId });
    expect((await view.diagnostics()).lastShellReadyMs).toBe(firstReady.lastShellReadyMs);

    rerender();
    const secondRenderId = currentRenderId();
    expect(secondRenderId).not.toBe(firstRenderId);
    await view.handleMessage({ type: "shell-ready", renderId: firstRenderId });
    expect((await view.diagnostics()).lastShellReadyAt).toBeNull();

    await view.handleMessage({ type: "shell-ready", renderId: secondRenderId });
    expect(typeof (await view.diagnostics()).lastShellReadyMs).toBe("number");
    expect(renderedHtml).toHaveLength(2);
    view.dispose();
  });

  it("measures Session restore after iframe load while retaining total resume latency", async () => {
    const manager = {
      record: null,
      ownsHost: false,
      plugins: [],
      diagnostics: vi.fn(async () => ({})),
      rememberSession: vi.fn(async () => {}),
    };
    const view = new DshChatView({
      context: { extension: { packageJSON: { version: "0.1.0" } } } as never,
      manager: manager as never,
      binding: { snapshot: () => ({}) } as never,
      log: () => {},
      output: { appendLine: () => {} } as never,
      authenticate: async () => null,
    });
    const timer = setTimeout(() => {}, 60_000);
    timer.unref?.();
    const requestedAt = Date.now() - 3_500;
    (
      view as unknown as {
        sessionRestore: {
          sessionId: string;
          requestedAt: number;
          frameLoadedAt: number | null;
          observedAt: number | null;
          timer: NodeJS.Timeout;
        } | null;
      }
    ).sessionRestore = {
      sessionId: "restored-session",
      requestedAt,
      frameLoadedAt: Date.now() - 500,
      observedAt: null,
      timer,
    };

    (
      view as unknown as { handleObservedSession: (sessionId: string) => void }
    ).handleObservedSession("restored-session");
    const diagnostics = await view.diagnostics();
    expect(diagnostics.lastSessionRestoreStatus).toBe("confirmed");
    expect(diagnostics.lastSessionRestoreMs).toBeGreaterThanOrEqual(450);
    expect(diagnostics.lastSessionRestoreMs).toBeLessThan(1_000);
    expect(diagnostics.lastSessionRestoreTotalMs).toBeGreaterThanOrEqual(3_000);
    view.dispose();
  });
});

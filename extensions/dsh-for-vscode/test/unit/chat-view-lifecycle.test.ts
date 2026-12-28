/**
 * SLC-12: ChatView Connect / Reconnect vs Stop isolation.
 *
 * The real DshChatView state machine is used with a deferred Manager.ensureInstance
 * and a mocked loopback adapter factory; the test is about the view generation
 * fence, not about the adapter's own HTTP behavior.
 */

import { describe, expect, it, vi } from "vitest";

vi.mock("vscode", () => ({}));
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
  it("reuses the recently authenticated activation adoption without calling ensureInstance again", async () => {
    const host: ManagerHostInfo = {
      instanceId: "warm-adoption",
      authority: "127.0.0.1:12345",
      port: 12345,
      started: false,
    };
    const manager = {
      initialize: vi.fn(async () => {}),
      getRecentlyAuthenticatedInstance: vi.fn(() => host),
      ensureInstance: vi.fn(async () => {
        throw new Error("warm adoption should not call ensureInstance");
      }),
      restorableSession: vi.fn(() => ({ sessionId: null, reason: "no-observed-session" })),
      touchRecord: vi.fn(async () => null),
      record: { instanceId: host.instanceId },
      ownsHost: true,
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
        port: host.port,
        authority: host.authority,
        cookie: "dsh-auth=1",
        source: "dsh-native",
      }),
    });

    const result = await view.connect({ reason: "warm-adoption" });
    expect(result.error).toBeUndefined();
    expect(manager.getRecentlyAuthenticatedInstance).toHaveBeenCalledTimes(1);
    expect(manager.ensureInstance).not.toHaveBeenCalled();
    expect(view.isConnected()).toBe(true);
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
});

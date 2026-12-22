import { describe, expect, it } from "vitest";
import {
  WORKSPACE_ACK_PATH,
  WORKSPACE_BRIDGE_PROTOCOL_VERSION,
  WORKSPACE_BRIDGE_SOURCE,
  WORKSPACE_HOST_FENCE_PATH,
  WORKSPACE_HOST_SET_PATH,
  WORKSPACE_HOST_STATUS_PATH,
  WORKSPACE_STATE_PATH,
} from "../src/contract.js";
import { WorkspaceRuntime, type WorkspaceRuntimeEnvironment } from "../src/runtime.js";

interface RequestRecord {
  url: string;
  method: string;
  body: unknown;
}

interface FakeWorld {
  state: Record<string, unknown>;
  stateStatus?: number;
  hostStatus: Record<string, unknown>;
  hostSet: Record<string, unknown>;
  hostFence: Record<string, unknown>;
  sessionId: string | null;
  requests: RequestRecord[];
  ackReplies: number[];
  failHostStatus?: number;
  failHostSet?: number;
  failHostFence?: number;
  hostSetStatus?: number;
  hostFenceStatus?: number;
  hostSetGate?: {
    revision: number;
    entered: () => void;
    release: Promise<void>;
    used?: boolean;
  };
}

function state(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    protocolVersion: WORKSPACE_BRIDGE_PROTOCOL_VERSION,
    source: WORKSPACE_BRIDGE_SOURCE,
    instanceId: "instance-1",
    bridgeGeneration: "generation-1",
    revision: 1,
    revisionIssuedAt: 1_700_000_000_000,
    ackToken: "token-1",
    resumeEpoch: 0,
    apply: true,
    targetPath: "/work/b",
    bindingState: "FOLLOW",
    state: "SYNCING",
    manual: false,
    reason: "awaiting-dsh-ack",
    ...overrides,
  };
}

function hostStatus(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    supported: true,
    live: true,
    sessionId: "session-1",
    cwd: "/work/a",
    external: null,
    ...overrides,
  };
}

function hostSet(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    ok: true,
    supported: true,
    sessionId: "session-1",
    cwd: "/work/b",
    changed: true,
    verified: true,
    error: null,
    reason: null,
    external: null,
    ...overrides,
  };
}

function environment(world: FakeWorld): WorkspaceRuntimeEnvironment {
  const urls = {
    stateUrl: `/dsh-abcdefgh1234/${WORKSPACE_STATE_PATH}`,
    ackUrl: `/dsh-abcdefgh1234/${WORKSPACE_ACK_PATH}`,
    hostSetUrl: `/dsh-abcdefgh1234${WORKSPACE_HOST_SET_PATH}`,
    hostStatusUrl: `/dsh-abcdefgh1234${WORKSPACE_HOST_STATUS_PATH}`,
    hostFenceUrl: `/dsh-abcdefgh1234${WORKSPACE_HOST_FENCE_PATH}`,
  };
  return {
    ...urls,
    fetch: async (url, init) => {
      const method = init?.method ?? "GET";
      const body = init?.body === undefined ? null : (JSON.parse(init.body) as unknown);
      world.requests.push({ url, method, body });
      const json = (value: unknown, status = 200, ok = status >= 200 && status < 300) => ({
        ok,
        status,
        json: async () => value,
      });
      if (url === urls.stateUrl) {
        const status = world.stateStatus ?? 200;
        return json(world.state, status, status >= 200 && status < 300);
      }
      if (url === urls.ackUrl) {
        const reply = world.ackReplies.shift() ?? 204;
        return json(null, reply, reply >= 200 && reply < 300);
      }
      if (url.startsWith(urls.hostStatusUrl)) {
        if (world.failHostStatus !== undefined) {
          return json({ error: "failed" }, world.failHostStatus, false);
        }
        return json(world.hostStatus);
      }
      if (url === urls.hostSetUrl) {
        const requestRevision = (body as { revision?: unknown } | null)?.revision;
        if (
          world.hostSetGate !== undefined &&
          world.hostSetGate.used !== true &&
          requestRevision === world.hostSetGate.revision
        ) {
          world.hostSetGate.used = true;
          world.hostSetGate.entered();
          await world.hostSetGate.release;
        }
        if (world.failHostSet !== undefined) {
          return json({ error: "failed" }, world.failHostSet, false);
        }
        const status = world.hostSetStatus ?? 200;
        return json(world.hostSet, status, status >= 200 && status < 300);
      }
      if (url === urls.hostFenceUrl) {
        if (world.failHostFence !== undefined) {
          return json({ error: "failed" }, world.failHostFence, false);
        }
        const status = world.hostFenceStatus ?? 200;
        return json(world.hostFence, status, status >= 200 && status < 300);
      }
      return json({ error: "not-found" }, 404, false);
    },
    getCurrentSessionId: () => world.sessionId,
    now: () => 1000,
    log: () => {},
  };
}

function world(overrides: Partial<FakeWorld> = {}): FakeWorld {
  return {
    state: state(),
    hostStatus: hostStatus(),
    hostSet: hostSet(),
    hostFence: { ok: true, supported: true, sessionId: "session-1", cwd: "/work/a" },
    sessionId: "session-1",
    requests: [],
    ackReplies: [],
    ...overrides,
  };
}

function acks(world: FakeWorld): Array<Record<string, unknown>> {
  return world.requests
    .filter((request) => request.url.endsWith(WORKSPACE_ACK_PATH))
    .map((request) => request.body as Record<string, unknown>);
}

function sets(world: FakeWorld): Array<Record<string, unknown>> {
  return world.requests
    .filter((request) => request.url.endsWith(WORKSPACE_HOST_SET_PATH))
    .map((request) => request.body as Record<string, unknown>);
}

function fences(world: FakeWorld): Array<Record<string, unknown>> {
  return world.requests
    .filter((request) => request.url.endsWith(WORKSPACE_HOST_FENCE_PATH))
    .map((request) => request.body as Record<string, unknown>);
}

function deferred<T = void>(): {
  readonly promise: Promise<T>;
  resolve(value: T | PromiseLike<T>): void;
  reject(reason?: unknown): void;
} {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

describe("ca-mode WorkspaceRuntime", () => {
  it("applies through the Host set route and acks the observed read-back", async () => {
    const w = world();
    const runtime = new WorkspaceRuntime(environment(w));
    await runtime.poll();
    expect(sets(w)).toHaveLength(1);
    expect(sets(w)[0]).toMatchObject({
      sessionId: "session-1",
      path: "/work/b",
      revision: 1,
      ackToken: "token-1",
    });
    expect(acks(w)).toHaveLength(1);
    expect(acks(w)[0]).toMatchObject({
      status: "applied",
      source: "ca-mode",
      instanceId: "instance-1",
      revision: 1,
      sessionId: "session-1",
      cwd: "/work/b",
      targetPath: "/work/b",
      verified: true,
    });
  });

  it("reports already-matched without claiming a change", async () => {
    const w = world({ hostSet: hostSet({ changed: false, cwd: "/work/b" }) });
    const runtime = new WorkspaceRuntime(environment(w));
    await runtime.poll();
    expect(acks(w)[0]).toMatchObject({ status: "already-matched", verified: true, cwd: "/work/b" });
  });

  it("does not report success when the Host did not verify its read-back", async () => {
    const w = world({ hostSet: hostSet({ verified: false }) });
    const runtime = new WorkspaceRuntime(environment(w));
    await runtime.poll();
    expect(acks(w)[0]).toMatchObject({ status: "failed", verified: false, reason: "not-verified" });
  });

  it("reports a Host set error as failed and preserves the observed cwd", async () => {
    const w = world({
      hostSet: hostSet({
        ok: false,
        changed: false,
        verified: false,
        error: "not-found",
        reason: "WORKING_DIRECTORY_NOT_FOUND",
      }),
    });
    const runtime = new WorkspaceRuntime(environment(w));
    await runtime.poll();
    expect(acks(w)[0]).toMatchObject({
      status: "failed",
      error: "not-found",
      reason: "not-found",
      verified: false,
    });
  });

  it("maps a Host manual conflict (4xx) to a manual ack, not a generic failure", async () => {
    const w = world({
      hostSetStatus: 409,
      hostSet: hostSet({
        ok: false,
        changed: false,
        verified: false,
        cwd: "/work/other",
        error: "manual-override",
        reason: "manual-follow-required",
        external: { cwd: "/work/other", at: 11 },
      }),
    });
    const runtime = new WorkspaceRuntime(environment(w));
    await runtime.poll();
    expect(acks(w)[0]).toMatchObject({
      status: "manual",
      cwd: "/work/other",
      external: { cwd: "/work/other", at: 11 },
      reason: "manual-override",
      verified: false,
    });
  });

  it("enters MANUAL on an external DSH directory change and applies again only after a resume epoch", async () => {
    const w = world({
      hostStatus: hostStatus({ external: { cwd: "/work/a", at: 10 } }),
    });
    const runtime = new WorkspaceRuntime(environment(w));
    await runtime.poll();
    expect(sets(w)).toHaveLength(0);
    expect(fences(w)).toHaveLength(1);
    expect(acks(w)[0]).toMatchObject({
      status: "manual",
      reason: "external-cwd-change",
      verified: false,
    });

    w.state = state({
      revision: 2,
      ackToken: "token-2",
      manual: true,
      apply: false,
      state: "MANUAL",
    });
    await runtime.poll();
    expect(sets(w)).toHaveLength(0);
    expect(acks(w).at(-1)).toMatchObject({ status: "manual", reason: "dsh-manual-override" });

    w.state = state({
      revision: 3,
      ackToken: "token-3",
      resumeEpoch: 1,
      manual: false,
      apply: true,
      state: "SYNCING",
    });
    await runtime.poll();
    expect(sets(w)).toHaveLength(1);
    expect(acks(w).at(-1)).toMatchObject({ status: "applied", revision: 3 });
  });

  it("treats a user Session switch to a different directory as MANUAL", async () => {
    const w = world({ hostSet: hostSet({ changed: false, cwd: "/work/b" }) });
    const runtime = new WorkspaceRuntime(environment(w));
    await runtime.poll();
    expect(acks(w).at(-1)).toMatchObject({ status: "already-matched" });

    w.sessionId = "session-2";
    w.hostStatus = hostStatus({ sessionId: "session-2", cwd: "/work/other" });
    await runtime.poll();
    expect(sets(w)).toHaveLength(1);
    expect(acks(w).at(-1)).toMatchObject({
      status: "manual",
      reason: "session-switched",
      sessionId: "session-2",
      cwd: "/work/other",
    });
  });

  it("reports unsupported when the Host has no workingDirectory service", async () => {
    const w = world({ hostStatus: hostStatus({ supported: false, live: false }) });
    const runtime = new WorkspaceRuntime(environment(w));
    await runtime.poll();
    expect(sets(w)).toHaveLength(0);
    expect(acks(w)[0]).toMatchObject({
      status: "unsupported",
      reason: "dsh-working-directory-unsupported",
    });
  });

  it("reports unsupported when the Host route is missing", async () => {
    const w = world({ failHostStatus: 404 });
    const runtime = new WorkspaceRuntime(environment(w));
    await runtime.poll();
    expect(acks(w)[0]).toMatchObject({
      status: "unsupported",
      reason: "workspace-bridge-route-missing",
    });
  });

  it("reports no-session without touching the Host when no Session is selected", async () => {
    const w = world({ sessionId: null });
    const runtime = new WorkspaceRuntime(environment(w));
    await runtime.poll();
    expect(sets(w)).toHaveLength(0);
    expect(acks(w)[0]).toMatchObject({ status: "no-session", reason: "no-active-session" });
  });

  it("reports observed without applying when C says apply=false", async () => {
    const w = world({
      state: state({ apply: false, targetPath: null, bindingState: "UNBOUND", state: "UNBOUND" }),
      hostStatus: hostStatus({ cwd: "/work/a" }),
    });
    const runtime = new WorkspaceRuntime(environment(w));
    await runtime.poll();
    expect(sets(w)).toHaveLength(0);
    expect(fences(w)).toHaveLength(1);
    expect(fences(w)[0]).toMatchObject({
      revision: 1,
      ackToken: "token-1",
      sessionId: "session-1",
    });
    expect(acks(w)[0]).toMatchObject({
      status: "observed",
      cwd: "/work/a",
      targetPath: null,
    });
  });

  it("keeps a manual block when C's resume epoch resets after an Extension Host reload", async () => {
    const w = world({
      state: state({ resumeEpoch: 2 }),
      hostStatus: hostStatus({ external: { cwd: "/work/a", at: 10 } }),
    });
    const runtime = new WorkspaceRuntime(environment(w));
    await runtime.poll();
    expect(sets(w)).toHaveLength(0);
    expect(acks(w).at(-1)).toMatchObject({
      status: "manual",
      reason: "external-cwd-change",
    });

    // C restarted its WorkspaceSync and its counter is back at zero, but the
    // DSH page kept the manual choice in memory.
    w.state = state({ revision: 2, ackToken: "token-2", resumeEpoch: 0 });
    await runtime.poll();
    expect(sets(w)).toHaveLength(0);
    expect(acks(w).at(-1)).toMatchObject({
      status: "manual",
      reason: "external-cwd-change",
    });
  });

  it("keeps MANUAL across a Bridge generation reset but follows after an explicit resume", async () => {
    const w = world({
      state: state({ bridgeGeneration: "generation-1", resumeEpoch: 2 }),
      hostStatus: hostStatus({ external: { cwd: "/work/a", at: 10 } }),
    });
    const runtime = new WorkspaceRuntime(environment(w));
    await runtime.poll();
    expect(acks(w).at(-1)).toMatchObject({ status: "manual" });

    // Extension Host reload: new C generation, revision and resume counter reset.
    w.state = state({
      bridgeGeneration: "generation-2",
      revision: 1,
      revisionIssuedAt: 1_700_000_000_100,
      ackToken: "token-generation-2",
      resumeEpoch: 0,
    });
    await runtime.poll();
    expect(sets(w)).toHaveLength(0);
    expect(acks(w).at(-1)).toMatchObject({ status: "manual" });

    // The user explicitly resumes following. The new generation's epoch 1
    // must be able to clear the preserved manual block.
    w.state = state({
      bridgeGeneration: "generation-2",
      revision: 2,
      revisionIssuedAt: 1_700_000_000_101,
      ackToken: "token-generation-2-resume",
      resumeEpoch: 1,
    });
    await runtime.poll();
    expect(sets(w)).toHaveLength(1);
    expect(acks(w).at(-1)).toMatchObject({ status: "applied", revision: 2 });
  });

  it("does not duplicate the same ack across polls", async () => {
    const w = world();
    const runtime = new WorkspaceRuntime(environment(w));
    await runtime.poll();
    await runtime.poll();
    expect(acks(w)).toHaveLength(1);
  });

  it("survives a transport failure and retries on the next poll", async () => {
    const w = world({ failHostSet: 503 });
    const runtime = new WorkspaceRuntime(environment(w));
    await runtime.poll();
    expect(runtime.diagnostics().lastAck).toBe("failed");
    w.failHostSet = undefined;
    await runtime.poll();
    expect(runtime.diagnostics().lastAck).toBe("applied");
  });

  it.each([
    { bindingState: "UNBOUND", reason: "no-workspace" },
    { bindingState: "UNBOUND_MULTI_ROOT", reason: "multiple-root-folders" },
  ])("fences a blocked set when C becomes $bindingState", async ({ bindingState, reason }) => {
    const entered = deferred();
    const release = deferred();
    const w = world({
      hostSetGate: {
        revision: 1,
        entered: () => entered.resolve(),
        release: release.promise,
      },
    });
    const runtime = new WorkspaceRuntime(environment(w));
    const oldPoll = runtime.poll();
    await entered.promise;

    w.state = state({
      revision: 2,
      revisionIssuedAt: 1_700_000_000_001,
      ackToken: "token-2",
      apply: false,
      targetPath: null,
      bindingState,
      state: bindingState,
      reason,
    });
    await runtime.poll();
    expect(fences(w)).toContainEqual(
      expect.objectContaining({
        revision: 2,
        ackToken: "token-2",
        sessionId: "session-1",
      }),
    );
    expect(acks(w).some((ack) => ack.revision === 1 && ack.status === "applied")).toBe(false);

    release.resolve();
    await oldPoll;
    expect(sets(w)).toHaveLength(1);
    expect(acks(w).some((ack) => ack.status === "applied")).toBe(false);
    expect(acks(w).at(-1)).toMatchObject({
      status: "observed",
      revision: 2,
      targetPath: null,
    });
  });

  it("does not let a delayed older set success overwrite a newer revision", async () => {
    const entered = deferred();
    const release = deferred();
    const w = world({
      hostSetGate: {
        revision: 1,
        entered: () => entered.resolve(),
        release: release.promise,
      },
    });
    const runtime = new WorkspaceRuntime(environment(w));
    const oldPoll = runtime.poll();
    await entered.promise;

    w.hostSet = hostSet({ cwd: "/work/c" });
    w.state = state({
      revision: 2,
      revisionIssuedAt: 1_700_000_000_001,
      ackToken: "token-2",
      targetPath: "/work/c",
    });
    await runtime.poll();
    release.resolve();
    await oldPoll;

    expect(sets(w).map((body) => body.revision)).toEqual([1, 2]);
    expect(acks(w).some((ack) => ack.revision === 1)).toBe(false);
    expect(acks(w).at(-1)).toMatchObject({
      status: "applied",
      revision: 2,
      cwd: "/work/c",
      targetPath: "/work/c",
    });
  });

  it("fences the old set after the bridge disconnects and reconnects with a new revision", async () => {
    const entered = deferred();
    const release = deferred();
    const w = world({
      hostSetGate: {
        revision: 1,
        entered: () => entered.resolve(),
        release: release.promise,
      },
    });
    const runtime = new WorkspaceRuntime(environment(w));
    const oldPoll = runtime.poll();
    await entered.promise;

    w.stateStatus = 503;
    await runtime.poll();
    expect(runtime.diagnostics().link).toBe("reconnecting");

    w.stateStatus = undefined;
    w.state = state({
      revision: 2,
      revisionIssuedAt: 1_700_000_000_001,
      ackToken: "token-2",
      apply: false,
      targetPath: null,
      bindingState: "UNBOUND",
      state: "UNBOUND",
      reason: "no-workspace",
    });
    await runtime.poll();
    expect(fences(w)).toContainEqual(expect.objectContaining({ revision: 2 }));

    release.resolve();
    await oldPoll;
    expect(acks(w).some((ack) => ack.revision === 1)).toBe(false);
  });
});

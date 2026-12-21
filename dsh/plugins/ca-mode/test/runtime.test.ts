import { describe, expect, it } from "vitest";
import {
  WORKSPACE_ACK_PATH,
  WORKSPACE_BRIDGE_PROTOCOL_VERSION,
  WORKSPACE_BRIDGE_SOURCE,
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
  hostStatus: Record<string, unknown>;
  hostSet: Record<string, unknown>;
  sessionId: string | null;
  requests: RequestRecord[];
  ackReplies: number[];
  failHostStatus?: number;
  failHostSet?: number;
  hostSetStatus?: number;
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
      if (url === urls.stateUrl) return json(world.state);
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
        if (world.failHostSet !== undefined) {
          return json({ error: "failed" }, world.failHostSet, false);
        }
        const status = world.hostSetStatus ?? 200;
        return json(world.hostSet, status, status >= 200 && status < 300);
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
});

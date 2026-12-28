import { describe, expect, it } from "vitest";
import {
  WORKSPACE_ACK_PATH,
  WORKSPACE_BRIDGE_PROTOCOL_VERSION,
  WORKSPACE_BRIDGE_SOURCE,
  WORKSPACE_HOST_FENCE_PATH,
  WORKSPACE_HOST_SET_PATH,
  WORKSPACE_HOST_STATUS_PATH,
  WORKSPACE_SESSION_OBSERVED_PATH,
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
  hostStatusBySession?: Record<string, Record<string, unknown>>;
  hostSet: Record<string, unknown>;
  hostSetBySession?: Record<string, Record<string, unknown>>;
  hostFence: Record<string, unknown>;
  sessionId: string | null;
  requests: RequestRecord[];
  ackReplies: number[];
  logs: Array<{ event: string; data?: Record<string, unknown> }>;
  failHostStatus?: number;
  failHostSet?: number;
  failHostSetBySession?: Record<string, number>;
  failHostFence?: number;
  hostSetStatus?: number;
  hostFenceStatus?: number;
  hostFenceNetworkError?: boolean;
  hostSetGate?: RequestGate;
  hostSetResponseGate?: RequestGate;
  hostFenceGate?: RequestGate;
  closedSessions?: Set<string>;
}

interface RequestGate {
  readonly revision?: number;
  readonly sessionId?: string;
  readonly entered: () => void;
  readonly release: Promise<void>;
  used?: boolean;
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
    sessionObservedUrl: `/dsh-abcdefgh1234/${WORKSPACE_SESSION_OBSERVED_PATH}`,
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
      if (url === urls.sessionObservedUrl) return json(null, 204);
      if (url.startsWith(urls.hostStatusUrl)) {
        const sessionId =
          new URL(url, "http://ca-mode.invalid").searchParams.get("sessionId") ?? "";
        if (world.failHostStatus !== undefined) {
          return json({ error: "failed" }, world.failHostStatus, false);
        }
        if (world.closedSessions?.has(sessionId) === true) {
          return json({
            supported: true,
            live: false,
            sessionId,
            cwd: null,
            external: null,
          });
        }
        return json(world.hostStatusBySession?.[sessionId] ?? world.hostStatus);
      }
      if (url === urls.hostSetUrl) {
        const request = (body ?? {}) as Record<string, unknown>;
        const requestRevision = request.revision;
        const requestSessionId = request.sessionId;
        if (
          world.hostSetGate !== undefined &&
          world.hostSetGate.used !== true &&
          requestRevision === world.hostSetGate.revision &&
          (world.hostSetGate.sessionId === undefined ||
            world.hostSetGate.sessionId === requestSessionId)
        ) {
          world.hostSetGate.used = true;
          world.hostSetGate.entered();
          await world.hostSetGate.release;
        }
        const sessionFailure =
          typeof requestSessionId === "string"
            ? world.failHostSetBySession?.[requestSessionId]
            : undefined;
        const failureStatus = sessionFailure ?? world.failHostSet;
        if (failureStatus !== undefined) {
          return json({ error: "failed" }, failureStatus, false);
        }
        const status = world.hostSetStatus ?? 200;
        const sessionBody =
          typeof requestSessionId === "string"
            ? world.hostSetBySession?.[requestSessionId]
            : undefined;
        const responseBody = sessionBody ?? world.hostSet;
        if (
          world.hostSetResponseGate !== undefined &&
          world.hostSetResponseGate.used !== true &&
          (world.hostSetResponseGate.sessionId === undefined ||
            world.hostSetResponseGate.sessionId === requestSessionId) &&
          (world.hostSetResponseGate.revision === undefined ||
            world.hostSetResponseGate.revision === requestRevision)
        ) {
          world.hostSetResponseGate.used = true;
          world.hostSetResponseGate.entered();
          await world.hostSetResponseGate.release;
        }
        return json(responseBody, status, status >= 200 && status < 300);
      }
      if (url === urls.hostFenceUrl) {
        const request = (body ?? {}) as Record<string, unknown>;
        const closed =
          typeof request.sessionId === "string" &&
          world.closedSessions?.has(request.sessionId) === true;
        if (world.hostFenceNetworkError === true) {
          throw new Error("network disconnected");
        }
        if (
          world.hostFenceGate !== undefined &&
          world.hostFenceGate.used !== true &&
          (world.hostFenceGate.sessionId === undefined ||
            world.hostFenceGate.sessionId === request.sessionId) &&
          (world.hostFenceGate.revision === undefined ||
            world.hostFenceGate.revision === request.revision)
        ) {
          world.hostFenceGate.used = true;
          world.hostFenceGate.entered();
          await world.hostFenceGate.release;
        }
        if (world.failHostFence !== undefined) {
          return json({ error: "failed" }, world.failHostFence, false);
        }
        const status = world.hostFenceStatus ?? 200;
        return json(
          {
            ok: true,
            supported: true,
            settled: closed,
            sessionId: typeof request.sessionId === "string" ? request.sessionId : null,
            cwd: closed ? null : "/work/a",
            instanceId: typeof request.instanceId === "string" ? request.instanceId : null,
            bridgeGeneration:
              typeof request.bridgeGeneration === "string" ? request.bridgeGeneration : null,
            revision: typeof request.revision === "number" ? request.revision : null,
            revisionIssuedAt:
              typeof request.revisionIssuedAt === "number" ? request.revisionIssuedAt : null,
            ackToken: typeof request.ackToken === "string" ? request.ackToken : null,
            error: null,
            reason: null,
            external: null,
            ...world.hostFence,
          },
          status,
          status >= 200 && status < 300,
        );
      }
      return json({ error: "not-found" }, 404, false);
    },
    getCurrentSessionId: () => world.sessionId,
    now: () => 1000,
    log: (event, data) => {
      world.logs.push({ event, data });
    },
  };
}

function world(overrides: Partial<FakeWorld> = {}): FakeWorld {
  return {
    state: state(),
    hostStatus: hostStatus(),
    hostSet: hostSet(),
    hostFence: { ok: true, supported: true },
    sessionId: "session-1",
    requests: [],
    ackReplies: [],
    logs: [],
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

function fenceStamp(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    instanceId: "instance-1",
    bridgeGeneration: "generation-1",
    revision: 2,
    revisionIssuedAt: 1_700_000_000_001,
    ackToken: "token-2",
    kind: "fence",
    fenceScope: "state",
    ...overrides,
  };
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

  it("reports the active Session independently before the Workspace read-back ACK", async () => {
    const w = world();
    const runtime = new WorkspaceRuntime(environment(w));
    await runtime.poll();
    const observedIndex = w.requests.findIndex((request) =>
      request.url.endsWith(WORKSPACE_SESSION_OBSERVED_PATH),
    );
    const ackIndex = w.requests.findIndex((request) =>
      request.url.endsWith(WORKSPACE_ACK_PATH),
    );
    expect(observedIndex).toBeGreaterThanOrEqual(0);
    expect(observedIndex).toBeLessThan(ackIndex);
    expect(w.requests[observedIndex]).toMatchObject({
      method: "POST",
      body: { source: "ca-mode", sessionId: "session-1" },
    });
  });

  it("reports the active Session even when Workspace state is unavailable", async () => {
    const w = world({ stateStatus: 404 });
    const runtime = new WorkspaceRuntime(environment(w));
    await runtime.poll();
    expect(
      w.requests.some((request) => request.url.endsWith(WORKSPACE_SESSION_OBSERVED_PATH)),
    ).toBe(true);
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

  describe("F06 fence failure handling", () => {
    const unboundState = (): Record<string, unknown> =>
      state({
        apply: false,
        targetPath: null,
        bindingState: "UNBOUND",
        state: "UNBOUND",
        reason: "no-workspace",
      });

    it("treats a 404 fence as unsupported, withholds ACKs and retries after the route appears", async () => {
      const w = world({ state: unboundState(), failHostFence: 404 });
      const runtime = new WorkspaceRuntime(environment(w));
      await runtime.poll();

      expect(acks(w)).toHaveLength(0);
      expect(runtime.diagnostics().lastFence).toMatchObject({
        outcome: "UNSUPPORTED",
        sessionId: "session-1",
        revision: 1,
        retryable: true,
      });
      expect(w.logs).toContainEqual(
        expect.objectContaining({
          event: "caMode.workspace.fence-failed",
          data: expect.objectContaining({
            sessionId: "session-1",
            revision: 1,
            outcome: "UNSUPPORTED",
            attempts: 1,
          }),
        }),
      );

      w.failHostFence = undefined;
      await runtime.poll();
      expect(fences(w)).toHaveLength(2);
      expect(acks(w).at(-1)).toMatchObject({ status: "observed", revision: 1 });
      expect(runtime.diagnostics().lastFence).toMatchObject({ outcome: "ACCEPTED" });
      expect(w.logs).toContainEqual(
        expect.objectContaining({
          event: "caMode.workspace.fence-confirmed",
          data: expect.objectContaining({
            sessionId: "session-1",
            revision: 1,
            retried: true,
            attempts: 2,
          }),
        }),
      );
    });

    it("does not treat a 400 fence as success", async () => {
      const w = world({
        state: unboundState(),
        hostFenceStatus: 400,
        hostFence: { ok: false, supported: true, error: "invalid-request", reason: null },
      });
      const runtime = new WorkspaceRuntime(environment(w));
      await runtime.poll();

      expect(acks(w)).toHaveLength(0);
      expect(runtime.diagnostics().lastFence).toMatchObject({
        outcome: "CONFLICT",
        reason: "invalid-request",
        retryable: true,
      });

      w.hostFenceStatus = undefined;
      w.hostFence = { ok: true, supported: true };
      await runtime.poll();
      expect(acks(w).at(-1)).toMatchObject({ status: "observed" });
    });

    it("accepts a verified 409 stale-revision as superseded by the newer Host stamp", async () => {
      const w = world({
        state: unboundState(),
        hostFenceStatus: 409,
        hostFence: {
          ok: false,
          supported: true,
          error: "stale-revision",
          reason: "stale-revision",
          latest: fenceStamp({
            revision: 2,
            revisionIssuedAt: 1_700_000_000_001,
            ackToken: "token-2",
          }),
        },
      });
      const runtime = new WorkspaceRuntime(environment(w));
      await runtime.poll();

      expect(runtime.diagnostics().lastFence).toMatchObject({
        outcome: "SUPERSEDED_BY_NEWER",
        retryable: false,
      });
      expect(acks(w).at(-1)).toMatchObject({ status: "observed", revision: 1 });
    });

    it("does not accept an unverified 409 stale-revision or a 409 revision-conflict", async () => {
      const unverified = world({
        state: unboundState(),
        hostFenceStatus: 409,
        hostFence: {
          ok: false,
          supported: true,
          error: "stale-revision",
          reason: "stale-revision",
        },
      });
      const first = new WorkspaceRuntime(environment(unverified));
      await first.poll();
      expect(acks(unverified)).toHaveLength(0);
      expect(first.diagnostics().lastFence).toMatchObject({
        outcome: "CONFLICT",
        reason: "stale-revision-unverified",
      });

      const conflict = world({
        state: unboundState(),
        hostFenceStatus: 409,
        hostFence: {
          ok: false,
          supported: true,
          error: "revision-conflict",
          reason: "revision-conflict",
        },
      });
      const second = new WorkspaceRuntime(environment(conflict));
      await second.poll();
      expect(acks(conflict)).toHaveLength(0);
      expect(second.diagnostics().lastFence).toMatchObject({
        outcome: "CONFLICT",
        reason: "revision-conflict",
      });
    });

    it("treats a 503 fence as retryable and completes after the Host recovers", async () => {
      const w = world({ state: unboundState(), failHostFence: 503 });
      const runtime = new WorkspaceRuntime(environment(w));
      await runtime.poll();
      expect(acks(w)).toHaveLength(0);
      expect(runtime.diagnostics().lastFence).toMatchObject({
        outcome: "RETRYABLE_FAILURE",
        retryable: true,
      });

      w.failHostFence = undefined;
      await runtime.poll();
      expect(acks(w).at(-1)).toMatchObject({ status: "observed" });
      expect(runtime.diagnostics().lastFence).toMatchObject({ outcome: "ACCEPTED" });
      expect(w.logs).toContainEqual(
        expect.objectContaining({
          event: "caMode.workspace.fence-confirmed",
          data: expect.objectContaining({ retried: true, attempts: 2 }),
        }),
      );
    });

    it("retries a fence after a network disconnect and only then acknowledges", async () => {
      const w = world({ state: unboundState(), hostFenceNetworkError: true });
      const runtime = new WorkspaceRuntime(environment(w));
      await runtime.poll();
      expect(acks(w)).toHaveLength(0);
      expect(runtime.diagnostics().lastFence).toMatchObject({
        outcome: "RETRYABLE_FAILURE",
        reason: "network disconnected",
        retryable: true,
      });

      w.hostFenceNetworkError = false;
      await runtime.poll();
      expect(acks(w).at(-1)).toMatchObject({ status: "observed" });
      expect(w.logs).toContainEqual(
        expect.objectContaining({
          event: "caMode.workspace.fence-confirmed",
          data: expect.objectContaining({ retried: true, attempts: 2 }),
        }),
      );
    });

    it("does not accept a 2xx fence whose response identity does not match the request", async () => {
      const w = world({
        state: unboundState(),
        hostFence: { ok: true, supported: true, revision: 99, ackToken: "wrong-token" },
      });
      const runtime = new WorkspaceRuntime(environment(w));
      await runtime.poll();
      expect(acks(w)).toHaveLength(0);
      expect(runtime.diagnostics().lastFence).toMatchObject({
        outcome: "CONFLICT",
        reason: "fence-response-mismatch",
      });

      w.hostFence = { ok: true, supported: true };
      await runtime.poll();
      expect(acks(w).at(-1)).toMatchObject({ status: "observed" });
    });

    it("does not let a delayed older fence overwrite the newer revision acknowledgement", async () => {
      const fenceEntered = deferred();
      const fenceRelease = deferred();
      const w = world({
        state: unboundState(),
        hostFenceGate: {
          sessionId: "session-1",
          revision: 1,
          entered: () => fenceEntered.resolve(),
          release: fenceRelease.promise,
        },
      });
      const runtime = new WorkspaceRuntime(environment(w));
      const oldPoll = runtime.poll();
      await fenceEntered.promise;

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
      fenceRelease.resolve();
      await oldPoll;

      expect(acks(w).some((ack) => ack.revision === 1)).toBe(false);
      expect(acks(w).at(-1)).toMatchObject({ status: "observed", revision: 2 });
      expect(runtime.diagnostics().revision).toBe(2);
    });
  });

  describe("F07 Session switch protection", () => {
    function twoSessionWorld(extra: Partial<FakeWorld> = {}): FakeWorld {
      return world({
        sessionId: "session-a",
        hostStatus: hostStatus({ sessionId: "session-a", cwd: "/work/a" }),
        hostStatusBySession: {
          "session-b": hostStatus({ sessionId: "session-b", cwd: "/work/b" }),
        },
        hostSet: hostSet({ sessionId: "session-a", cwd: "/work/b" }),
        hostSetBySession: {
          "session-b": hostSet({ sessionId: "session-b", cwd: "/work/b", changed: false }),
        },
        ...extra,
      });
    }

    it("fences Session A before touching Session B while A's set is still executing", async () => {
      const setEntered = deferred();
      const setRelease = deferred();
      const fenceEntered = deferred();
      const fenceRelease = deferred();
      const w = twoSessionWorld({
        hostSetGate: {
          sessionId: "session-a",
          revision: 1,
          entered: () => setEntered.resolve(),
          release: setRelease.promise,
        },
        hostFenceGate: {
          sessionId: "session-a",
          revision: 1,
          entered: () => fenceEntered.resolve(),
          release: fenceRelease.promise,
        },
      });
      const runtime = new WorkspaceRuntime(environment(w));
      const oldPoll = runtime.poll();
      await setEntered.promise;

      w.sessionId = "session-b";
      const newPoll = runtime.poll();
      await fenceEntered.promise;
      expect(sets(w).filter((set) => set.sessionId === "session-b")).toHaveLength(0);
      expect(acks(w).filter((ack) => ack.sessionId === "session-b")).toHaveLength(0);
      expect(runtime.diagnostics().sessionId).toBe("session-a");

      fenceRelease.resolve();
      await newPoll;
      expect(fences(w)).toContainEqual(
        expect.objectContaining({
          sessionId: "session-a",
          revision: 1,
          purpose: "session-switch",
        }),
      );
      expect(sets(w).filter((set) => set.sessionId === "session-b")).toHaveLength(1);
      expect(acks(w).filter((ack) => ack.sessionId === "session-b")).toHaveLength(1);
      expect(acks(w).filter((ack) => ack.sessionId === "session-a")).toHaveLength(0);

      setRelease.resolve();
      await oldPoll;
      expect(acks(w).filter((ack) => ack.sessionId === "session-a")).toHaveLength(0);
      expect(runtime.diagnostics().sessionId).toBe("session-b");
    });

    it("suppresses A's ACK when A committed but the response arrives after switching to B", async () => {
      const responseEntered = deferred();
      const responseRelease = deferred();
      const w = twoSessionWorld({
        hostSetResponseGate: {
          sessionId: "session-a",
          revision: 1,
          entered: () => responseEntered.resolve(),
          release: responseRelease.promise,
        },
      });
      const runtime = new WorkspaceRuntime(environment(w));
      const oldPoll = runtime.poll();
      await responseEntered.promise;

      w.sessionId = "session-b";
      await runtime.poll();
      expect(acks(w).filter((ack) => ack.sessionId === "session-b")).toHaveLength(1);
      expect(acks(w).filter((ack) => ack.sessionId === "session-a")).toHaveLength(0);

      responseRelease.resolve();
      await oldPoll;
      expect(acks(w).filter((ack) => ack.sessionId === "session-a")).toHaveLength(0);
      expect(runtime.diagnostics().sessionId).toBe("session-b");
    });

    it("keeps the switch pending and retries when Session A's fence returns 404", async () => {
      const w = twoSessionWorld();
      const runtime = new WorkspaceRuntime(environment(w));
      await runtime.poll();
      expect(acks(w).at(-1)).toMatchObject({ sessionId: "session-a", status: "applied" });

      w.sessionId = "session-b";
      w.failHostFence = 404;
      await runtime.poll();
      expect(sets(w).filter((set) => set.sessionId === "session-b")).toHaveLength(0);
      expect(acks(w).filter((ack) => ack.sessionId === "session-b")).toHaveLength(0);
      expect(runtime.diagnostics().sessionId).toBe("session-a");
      expect(runtime.diagnostics().lastFence).toMatchObject({
        outcome: "UNSUPPORTED",
        sessionId: "session-a",
        revision: 1,
      });
      expect(fences(w)).toContainEqual(
        expect.objectContaining({
          sessionId: "session-a",
          revision: 1,
          purpose: "session-switch",
        }),
      );

      w.failHostFence = undefined;
      await runtime.poll();
      expect(sets(w).filter((set) => set.sessionId === "session-b")).toHaveLength(1);
      expect(acks(w).filter((ack) => ack.sessionId === "session-b")).toHaveLength(1);
      expect(runtime.diagnostics().sessionId).toBe("session-b");
    });

    it("keeps the switch pending on a 503 fence and completes after the Host recovers", async () => {
      const w = twoSessionWorld();
      const runtime = new WorkspaceRuntime(environment(w));
      await runtime.poll();

      w.sessionId = "session-b";
      w.failHostFence = 503;
      await runtime.poll();
      expect(sets(w).filter((set) => set.sessionId === "session-b")).toHaveLength(0);
      expect(acks(w).filter((ack) => ack.sessionId === "session-b")).toHaveLength(0);
      expect(runtime.diagnostics().lastFence).toMatchObject({
        outcome: "RETRYABLE_FAILURE",
        sessionId: "session-a",
      });

      w.failHostFence = undefined;
      await runtime.poll();
      expect(sets(w).filter((set) => set.sessionId === "session-b")).toHaveLength(1);
      expect(acks(w).filter((ack) => ack.sessionId === "session-b")).toHaveLength(1);
      expect(runtime.diagnostics().sessionId).toBe("session-b");
    });

    it("retries Session A's fence after a network failure and then processes Session B", async () => {
      const w = twoSessionWorld();
      const runtime = new WorkspaceRuntime(environment(w));
      await runtime.poll();

      w.sessionId = "session-b";
      w.hostFenceNetworkError = true;
      await runtime.poll();
      expect(sets(w).filter((set) => set.sessionId === "session-b")).toHaveLength(0);
      expect(acks(w).filter((ack) => ack.sessionId === "session-b")).toHaveLength(0);
      expect(runtime.diagnostics().sessionId).toBe("session-a");

      w.hostFenceNetworkError = false;
      await runtime.poll();
      expect(sets(w).filter((set) => set.sessionId === "session-b")).toHaveLength(1);
      expect(acks(w).filter((ack) => ack.sessionId === "session-b")).toHaveLength(1);
      expect(runtime.diagnostics().sessionId).toBe("session-b");
    });

    it("keeps B's FOLLOW independent from A's MANUAL state across A -> B -> A", async () => {
      const w = world({
        sessionId: "session-a",
        hostStatus: hostStatus({
          sessionId: "session-a",
          cwd: "/work/a",
          external: { cwd: "/work/a", at: 10 },
        }),
        hostStatusBySession: {
          "session-b": hostStatus({ sessionId: "session-b", cwd: "/work/b" }),
        },
        hostSetBySession: {
          "session-b": hostSet({ sessionId: "session-b", cwd: "/work/b", changed: false }),
        },
      });
      const runtime = new WorkspaceRuntime(environment(w));
      await runtime.poll();
      expect(acks(w).at(-1)).toMatchObject({
        sessionId: "session-a",
        status: "manual",
        reason: "external-cwd-change",
      });
      expect(sets(w)).toHaveLength(0);

      w.sessionId = "session-b";
      await runtime.poll();
      expect(acks(w).at(-1)).toMatchObject({ sessionId: "session-b", status: "already-matched" });
      expect(sets(w).filter((set) => set.sessionId === "session-b")).toHaveLength(1);

      w.sessionId = "session-a";
      await runtime.poll();
      expect(acks(w).at(-1)).toMatchObject({ sessionId: "session-a", status: "manual" });
      expect(sets(w).filter((set) => set.sessionId === "session-a")).toHaveLength(0);
    });

    it("gives B its own MANUAL state and returns A to FOLLOW", async () => {
      const w = world({
        sessionId: "session-a",
        hostStatus: hostStatus({ sessionId: "session-a", cwd: "/work/a" }),
        hostStatusBySession: {
          "session-b": hostStatus({
            sessionId: "session-b",
            cwd: "/work/other",
            external: { cwd: "/work/other", at: 5 },
          }),
        },
      });
      const runtime = new WorkspaceRuntime(environment(w));
      await runtime.poll();
      expect(acks(w).at(-1)).toMatchObject({ sessionId: "session-a", status: "applied" });

      w.hostStatus = hostStatus({ sessionId: "session-a", cwd: "/work/b" });
      w.hostSet = hostSet({ sessionId: "session-a", cwd: "/work/b", changed: false });

      w.sessionId = "session-b";
      await runtime.poll();
      expect(acks(w).at(-1)).toMatchObject({
        sessionId: "session-b",
        status: "manual",
        reason: "external-cwd-change",
      });
      expect(sets(w).filter((set) => set.sessionId === "session-b")).toHaveLength(0);

      w.sessionId = "session-a";
      await runtime.poll();
      expect(acks(w).at(-1)).toMatchObject({
        sessionId: "session-a",
        status: "already-matched",
      });
      expect(runtime.diagnostics().manualBlocked).toBe(false);
    });
  });

  describe("F08 closed Session fencing", () => {
    function twoSessionWorld(extra: Partial<FakeWorld> = {}): FakeWorld {
      return world({
        sessionId: "session-a",
        hostStatus: hostStatus({ sessionId: "session-a", cwd: "/work/a" }),
        hostStatusBySession: {
          "session-b": hostStatus({ sessionId: "session-b", cwd: "/work/b" }),
        },
        hostSet: hostSet({ sessionId: "session-a", cwd: "/work/b" }),
        hostSetBySession: {
          "session-b": hostSet({ sessionId: "session-b", cwd: "/work/b", changed: false }),
        },
        ...extra,
      });
    }

    it("accepts a closed A fence with full identity and null cwd, then syncs B", async () => {
      const w = twoSessionWorld();
      const runtime = new WorkspaceRuntime(environment(w));
      await runtime.poll();
      expect(acks(w).at(-1)).toMatchObject({ sessionId: "session-a", status: "applied" });

      w.closedSessions = new Set(["session-a"]);
      w.sessionId = "session-b";
      await runtime.poll();
      expect(fences(w)).toContainEqual(
        expect.objectContaining({
          sessionId: "session-a",
          revision: 1,
          purpose: "session-switch",
        }),
      );
      expect(sets(w).filter((set) => set.sessionId === "session-b")).toHaveLength(1);
      expect(acks(w).filter((ack) => ack.sessionId === "session-b")).toHaveLength(1);
      expect(acks(w).filter((ack) => ack.sessionId === "session-a")).toHaveLength(1);
      expect(sets(w).filter((set) => set.sessionId === "session-a")).toHaveLength(1);
      expect(runtime.diagnostics().sessionId).toBe("session-b");
    });

    it("waits for closed A's executing set and never acknowledges A after switching", async () => {
      const setEntered = deferred();
      const setRelease = deferred();
      const fenceEntered = deferred();
      const fenceRelease = deferred();
      const w = twoSessionWorld({
        hostSetGate: {
          sessionId: "session-a",
          revision: 1,
          entered: () => setEntered.resolve(),
          release: setRelease.promise,
        },
        hostFenceGate: {
          sessionId: "session-a",
          revision: 1,
          entered: () => fenceEntered.resolve(),
          release: fenceRelease.promise,
        },
      });
      const runtime = new WorkspaceRuntime(environment(w));
      const oldPoll = runtime.poll();
      await setEntered.promise;
      w.closedSessions = new Set(["session-a"]);
      w.sessionId = "session-b";
      const newPoll = runtime.poll();
      await fenceEntered.promise;
      expect(sets(w).filter((set) => set.sessionId === "session-b")).toHaveLength(0);
      expect(acks(w).filter((ack) => ack.sessionId === "session-b")).toHaveLength(0);

      setRelease.resolve();
      await oldPoll;
      expect(acks(w).filter((ack) => ack.sessionId === "session-a")).toHaveLength(0);
      expect(sets(w).filter((set) => set.sessionId === "session-b")).toHaveLength(0);

      fenceRelease.resolve();
      await newPoll;
      expect(sets(w).filter((set) => set.sessionId === "session-b")).toHaveLength(1);
      expect(acks(w).filter((ack) => ack.sessionId === "session-b")).toHaveLength(1);
      expect(sets(w).filter((set) => set.sessionId === "session-a")).toHaveLength(1);
      expect(runtime.diagnostics().sessionId).toBe("session-b");
    });

    it("suppresses A's delayed committed response after B already synced", async () => {
      const responseEntered = deferred();
      const responseRelease = deferred();
      const w = twoSessionWorld({
        hostSetResponseGate: {
          sessionId: "session-a",
          revision: 1,
          entered: () => responseEntered.resolve(),
          release: responseRelease.promise,
        },
      });
      const runtime = new WorkspaceRuntime(environment(w));
      const oldPoll = runtime.poll();
      await responseEntered.promise;
      w.closedSessions = new Set(["session-a"]);
      w.sessionId = "session-b";
      await runtime.poll();
      expect(sets(w).filter((set) => set.sessionId === "session-b")).toHaveLength(1);
      expect(acks(w).filter((ack) => ack.sessionId === "session-b")).toHaveLength(1);
      expect(acks(w).filter((ack) => ack.sessionId === "session-a")).toHaveLength(0);

      responseRelease.resolve();
      await oldPoll;
      expect(acks(w).filter((ack) => ack.sessionId === "session-a")).toHaveLength(0);
      expect(sets(w).filter((set) => set.sessionId === "session-a")).toHaveLength(1);
      expect(sets(w).filter((set) => set.sessionId === "session-b")).toHaveLength(1);
      expect(runtime.diagnostics().sessionId).toBe("session-b");
    });
  });

  describe("F09 unsupported fence settlement", () => {
    const unsupportedStatus = () => hostStatus({ supported: false, live: false, cwd: null });
    const unsupportedFence = (): Record<string, unknown> => ({
      ok: false,
      supported: false,
      settled: true,
      cwd: null,
      error: "working-directory-service-missing",
      reason: "dsh-working-directory-unsupported",
    });
    const unboundState = (): Record<string, unknown> =>
      state({
        apply: false,
        targetPath: null,
        bindingState: "UNBOUND",
        state: "UNBOUND",
        reason: "no-workspace",
      });

    it("settles a fully matched 501 unsupported fence and delivers the unsupported ACK", async () => {
      const w = world({
        hostStatus: unsupportedStatus(),
        hostFenceStatus: 501,
        hostFence: unsupportedFence(),
      });
      const runtime = new WorkspaceRuntime(environment(w));
      await runtime.poll();
      expect(sets(w)).toHaveLength(0);
      expect(fences(w)).toHaveLength(1);
      expect(acks(w)).toHaveLength(1);
      expect(acks(w)[0]).toMatchObject({
        status: "unsupported",
        revision: 1,
        sessionId: "session-1",
        cwd: null,
        error: "dsh-working-directory-unsupported",
        reason: "dsh-working-directory-unsupported",
      });
      expect(runtime.diagnostics().lastFence).toMatchObject({
        outcome: "UNSUPPORTED",
        sessionId: "session-1",
        revision: 1,
        retryable: false,
      });
      expect(w.logs).toContainEqual(
        expect.objectContaining({
          event: "caMode.workspace.fence-confirmed",
          data: expect.objectContaining({ outcome: "UNSUPPORTED" }),
        }),
      );

      // C reacts to the unsupported ACK by serving a new apply=false revision.
      w.state = state({
        revision: 2,
        revisionIssuedAt: 1_700_000_000_001,
        ackToken: "token-2",
        apply: false,
        targetPath: null,
        bindingState: "UNBOUND",
        state: "UNSUPPORTED_WORKSPACE",
        reason: "dsh-working-directory-unsupported",
      });
      await runtime.poll();
      expect(acks(w)).toHaveLength(2);
      expect(acks(w).at(-1)).toMatchObject({
        status: "unsupported",
        revision: 2,
        ackToken: "token-2",
      });
      expect(sets(w)).toHaveLength(0);
      await runtime.poll();
      expect(acks(w)).toHaveLength(2);
    });

    it.each([
      ["sessionId", "session-other"],
      ["instanceId", "instance-other"],
      ["bridgeGeneration", "generation-other"],
      ["revision", 99],
      ["revisionIssuedAt", 99],
      ["ackToken", "token-other"],
    ])("does not accept a 501 whose %s does not match the request", async (field, value) => {
      const w = world({
        hostStatus: unsupportedStatus(),
        hostFenceStatus: 501,
        hostFence: { ...unsupportedFence(), [field]: value },
      });
      const runtime = new WorkspaceRuntime(environment(w));
      await runtime.poll();
      expect(acks(w)).toHaveLength(0);
      expect(runtime.diagnostics().lastFence).toMatchObject({ outcome: "CONFLICT" });

      w.hostFence = unsupportedFence();
      await runtime.poll();
      expect(acks(w).at(-1)).toMatchObject({ status: "unsupported" });
      expect(runtime.diagnostics().lastFence).toMatchObject({
        outcome: "UNSUPPORTED",
        retryable: false,
      });
    });

    it("does not treat an ordinary 404 or 400 fence as an unsupported settlement", async () => {
      const missing = world({
        state: unboundState(),
        hostFenceStatus: 404,
        hostFence: { ok: false, supported: true, error: "not-found" },
      });
      const missingRuntime = new WorkspaceRuntime(environment(missing));
      await missingRuntime.poll();
      expect(acks(missing)).toHaveLength(0);
      expect(missingRuntime.diagnostics().lastFence).toMatchObject({
        outcome: "UNSUPPORTED",
        retryable: true,
      });

      const bad = world({
        state: unboundState(),
        hostFenceStatus: 400,
        hostFence: { ok: false, supported: true, error: "invalid-request", reason: null },
      });
      const badRuntime = new WorkspaceRuntime(environment(bad));
      await badRuntime.poll();
      expect(acks(bad)).toHaveLength(0);
      expect(badRuntime.diagnostics().lastFence).toMatchObject({
        outcome: "CONFLICT",
        retryable: true,
      });
    });

    it("never applies a target when the Host is unsupported and C reports manual", async () => {
      const w = world({
        state: state({
          apply: false,
          targetPath: null,
          bindingState: "MANUAL",
          state: "MANUAL",
          manual: true,
          reason: "dsh-manual-override",
        }),
        hostStatus: unsupportedStatus(),
        hostFenceStatus: 501,
        hostFence: unsupportedFence(),
      });
      const runtime = new WorkspaceRuntime(environment(w));
      await runtime.poll();
      expect(sets(w)).toHaveLength(0);
      expect(acks(w).at(-1)).toMatchObject({
        status: "unsupported",
        sessionId: "session-1",
      });
    });
  });
});

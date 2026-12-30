import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DshChatView } from "../../src/chat/chat-view.js";
import type { InstanceRecord, StopResult } from "../../src/instance/contracts.js";
import type { ManagerHostInfo } from "../../src/instance/manager.js";
import {
  type BrokerTarget,
  handleBrokerHttp,
  PluginScripts,
} from "../../src/shared-host/broker.js";
import { SharedHostClient } from "../../src/shared-host/client.js";
import {
  SHARED_HOST_AUTH_HEADER,
  SHARED_HOST_RPC_PATH,
  SHARED_HOST_SCHEMA,
  type SharedHostRegistration,
  type SharedHostRpcResult,
  type SharedHostState,
  type SharedHostSupervisorConfig,
  type SharedHostSupervisorStatus,
} from "../../src/shared-host/protocol.js";
import { readSharedHostState, sharedHostStateFile } from "../../src/shared-host/storage.js";
import type { SharedHostHostBackend } from "../../src/shared-host/supervisor.js";
import { SharedHostSupervisor } from "../../src/shared-host/supervisor.js";

import { SharedHostWindowManager } from "../../src/shared-host/window-manager.js";
import { startLocalAdapter } from "../../src/transport/local-adapter.js";

vi.mock("vscode", () => ({
  version: "1.0.0",
  ExtensionMode: { Production: 1, Development: 2, Test: 3 },
}));
const tempRoots: string[] = [];
const supervisors: SharedHostSupervisor[] = [];
const servers: http.Server[] = [];

afterEach(async () => {
  for (const supervisor of supervisors.splice(0)) {
    await supervisor.stopFromSignal().catch(() => {});
    await Promise.race([supervisor.waitForStop(), delay(3_000)]);
  }
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
  for (const root of tempRoots.splice(0)) {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitFor<T>(
  check: () => T | null | undefined | false | Promise<T | null | undefined | false>,
  timeoutMs = 8_000,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() >= deadline) throw new Error("condition timed out");
    await delay(25);
  }
}

interface FakeBackendState {
  backend: SharedHostHostBackend & {
    ensureCalls: number;
    authCalls: number;
    stopCalls: number;
    markDead(): void;
    failNextHealthChecks(count: number): void;
    setPaused(value: boolean): void;
    realCookie: string;
    requests: Array<{ url?: string; cookie?: string; host?: string }>;
    healthy: boolean;
  };
  authority: string;
  port: number;
  close(): Promise<void>;
}

async function makeFakeBackend(
  dshHome: string,
  beforeScript?: () => Promise<void>,
  beforeWorkspace?: () => Promise<void>,
): Promise<FakeBackendState> {
  const requests: Array<{ url?: string; cookie?: string; host?: string }> = [];
  let healthy = true;
  let transientHealthFailures = 0;
  let paused = false;
  let pausedRelease: (() => void) | null = null;
  let record: InstanceRecord | null = null;
  let idCounter = 0;
  const realCookie = "dsh-auth-supervisor-test=real-dsh-cookie-never-for-window";
  const server = http.createServer(async (request, response) => {
    requests.push({
      url: request.url,
      cookie: request.headers.cookie,
      host: request.headers.host,
    });
    if (transientHealthFailures > 0) {
      transientHealthFailures -= 1;
      response.writeHead(503, { "content-type": "text/plain" });
      response.end("transiently busy");
      return;
    }
    if (!healthy || record === null) {
      response.writeHead(503, { "content-type": "text/plain" });
      response.end("down");
      return;
    }
    if (request.url === "/api/workspace/create" || request.url === "/api/session/create") {
      const workspace = request.url === "/api/workspace/create";
      if (workspace) await beforeWorkspace?.();
      const value = workspace
        ? { workspace: { workspaceId: "workspace-A" } }
        : { sessionId: "session-A" };
      response.end(JSON.stringify({ result: { ok: true, value } }));
      return;
    }
    if (request.url?.startsWith("/plugins/")) {
      await beforeScript?.();
      const privateScript = request.url.includes("private");
      response.writeHead(200, {
        "content-type": "text/javascript; charset=utf-8",
        "cache-control": privateScript ? "private" : "public, max-age=31536000, immutable",
        "content-encoding": "gzip",
        vary: "Accept-Encoding",
      });
      response.write(gzipSync("/* test plugin */"));
      response.end();
      return;
    }
    response.writeHead(200, { "content-type": "text/html" });
    response.end("<html><script>window.__DSH_BOOT__={}</script></html>");
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("fake server did not bind");
  const port = address.port;
  const authority = `127.0.0.1:${port}`;

  const backend = {
    ensureCalls: 0,
    authCalls: 0,
    stopCalls: 0,
    realCookie,
    requests,
    get healthy(): boolean {
      return healthy;
    },
    get record(): InstanceRecord | null {
      return record;
    },
    markDead(): void {
      healthy = false;
      if (record !== null) record = { ...record, state: "exited" };
    },
    failNextHealthChecks(count: number): void {
      transientHealthFailures += count;
    },
    setPaused(value: boolean): void {
      paused = value;
      if (!value) pausedRelease?.();
    },
    async ensureInstance(): Promise<ManagerHostInfo> {
      backend.ensureCalls += 1;
      if (paused) {
        await new Promise<void>((resolve) => {
          pausedRelease = resolve;
          if (!paused) resolve();
        });
        pausedRelease = null;
      }
      if (record === null || record.state === "exited") {
        idCounter += 1;
        healthy = true;
        const now = new Date().toISOString();
        record = {
          schema: SHARED_HOST_SCHEMA,
          instanceId: `fake-host-${idCounter}`,
          owner: "odango-chan.skill-studio-dsh",
          ownerMarker: "fake",
          windowId: "shared-host-supervisor",
          windowProcessId: 1,
          workspaceKey: "fake",
          workspaceFolders: [],
          pid: 5000 + idCounter,
          processCreationTime: null,
          executablePath: null,
          service: {
            pid: 5000 + idCounter,
            creationTime: null,
            executablePath: null,
            commandLine: null,
            port,
            authority,
          },
          authority,
          port,
          dshHome,
          profile: "skillstudio",
          startedAt: now,
          heartbeatAt: now,
          state: "running",
          extensionVersion: "0.1.0",
          dshVersion: "0.4.0-rc.1",
        };
      }
      return {
        instanceId: record.instanceId,
        authority,
        port,
        started: idCounter === 1 && backend.ensureCalls === 1,
      };
    },
    async authenticate() {
      backend.authCalls += 1;
      return { port, authority, cookie: realCookie, source: "fake" };
    },
    async stop(): Promise<StopResult> {
      backend.stopCalls += 1;
      healthy = false;
      const stopped = record;
      record = null;
      return {
        instanceId: stopped?.instanceId ?? null,
        pid: stopped?.pid ?? null,
        action: "kill",
        status: "gone",
        reason: "fake-stopped",
        killed: true,
        cleaned: true,
        exitConfirmed: true,
        killExitCode: 0,
      };
    },
    async dispose(): Promise<void> {},
    async pluginStatuses() {
      return [];
    },
    async installBPlugins() {
      return { statuses: [], chatUsable: true, summary: "fake", restartRequired: false };
    },
    async managePlugin() {
      return {
        status: {
          id: "fake",
          packageName: "fake",
          displayName: "fake",
          state: "failed" as const,
          installed: false,
          bundleSelected: false,
          dependencySpec: null,
          loaderRowPresent: null,
          loadedInBoot: null,
          lastOperation: "install",
          error: "not implemented in fake",
          reason: "fake",
        },
        restartRequired: false,
      };
    },
  };
  return {
    backend,
    authority,
    port,
    async close(): Promise<void> {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

function configFor(
  root: string,
  overrides: Partial<SharedHostSupervisorConfig> = {},
): SharedHostSupervisorConfig {
  return {
    schema: SHARED_HOST_SCHEMA,
    extensionPath: path.resolve("extensions/dsh-for-vscode"),
    globalStoragePath: root,
    extensionVersion: "0.1.0",
    pluginDefinitions: [],
    pluginSourceMode: "production",
    autoStartCommand: "",
    autoStartTimeoutMs: 45_000,
    leaseTtlMs: 5_000,
    renewIntervalMs: 500,
    healthIntervalMs: 75,
    stopGraceMs: 30,
    maxBackoffMs: 200,
    ...overrides,
  };
}

async function startSupervisor(
  root: string,
  fake: FakeBackendState,
  overrides: Partial<SharedHostSupervisorConfig> = {},
  now?: () => number,
): Promise<SharedHostSupervisor> {
  const supervisor = new SharedHostSupervisor({
    config: configFor(root, overrides),
    log: () => {},
    createBackend: () => fake.backend,
    ...(now === undefined ? {} : { now }),
  });
  supervisors.push(supervisor);
  expect(await supervisor.start()).toBe(true);
  return supervisor;
}

function stateFor(root: string): SharedHostState {
  const result = readSharedHostState(root);
  if (result.status !== "ok" || result.value === undefined) {
    throw new Error(`shared-host state is unavailable: ${result.reason ?? result.status}`);
  }
  return result.value;
}

async function rpc(
  root: string,
  method: string,
  options: { leaseId?: string; params?: Record<string, unknown> } = {},
): Promise<unknown> {
  const state = stateFor(root);
  const response = await fetch(`http://127.0.0.1:${state.rpcPort}${SHARED_HOST_RPC_PATH}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      [SHARED_HOST_AUTH_HEADER]: state.rpcToken,
    },
    body: JSON.stringify({ method, ...options }),
  });
  const parsed = (await response.json()) as SharedHostRpcResult;
  if (!parsed.ok) {
    throw Object.assign(new Error(parsed.message), { code: parsed.code });
  }
  return parsed.value;
}

async function register(root: string, windowId = "test-window"): Promise<SharedHostRegistration> {
  return (await rpc(root, "register", {
    params: { windowId, windowProcessId: process.pid, extensionVersion: "0.1.0" },
  })) as SharedHostRegistration;
}

function barrier() {
  let open = () => {};
  const ready = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { ready, open };
}

describe("Shared Host handoff and transport", () => {
  it("settles the shutdown promise when signalled without a lease", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "ssn-stop-"));
    tempRoots.push(root);
    const supervisor = await startSupervisor(root, await makeFakeBackend(path.join(root, "home")));
    const stopped = supervisor.waitForStop();
    await supervisor.stopFromSignal();
    await stopped;
    expect(stateFor(root).lifecycle).toBe("stopped");
  }, 10_000);

  it.each(["lease", "host", "params"])(
    "isolates in-flight Session requests across %s changes",
    async (change) => {
      const root = fs.mkdtempSync(path.join(os.tmpdir(), "ssn-attach-"));
      tempRoots.push(root);
      const home = path.join(root, "host-home");
      const dir = path.join(home, "sessions", "project", "session-B");
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, "session.jsonl"), '{"type":"session"}\n');
      const blocked = barrier();
      const resume = barrier();
      const fake = await makeFakeBackend(home, undefined, async () => {
        blocked.open();
        await resume.ready;
      });
      await startSupervisor(root, fake, { healthIntervalMs: 60_000 });
      let { leaseId } = await register(root);
      const first = rpc(root, "ensure-window", { leaseId, params: { workspacePath: root } }).catch(
        (error) => error,
      );
      try {
        await blocked.ready;
        if (change === "lease") ({ leaseId } = await register(root));
        if (change === "host") await rpc(root, "restart-host", { leaseId });
        const second = await rpc(root, "ensure-window", {
          leaseId,
          params: { workspacePath: home, preferredSessionId: "session-B" },
        });
        expect(second).toMatchObject({
          host: { generation: change === "host" ? 2 : 1 },
          session: { sessionId: "session-B", created: false },
        });
      } finally {
        resume.open();
      }
      if (change === "params") {
        expect(await first).toMatchObject({ session: { sessionId: "session-A" } });
      } else {
        expect(await first).toMatchObject({
          code: change === "lease" ? "LEASE_LOST" : "HOST_NOT_READY",
        });
        expect(fake.backend.requests.some((r) => r.url === "/api/session/create")).toBe(false);
      }
    },
  );

  it("does not register a closed client after its supervisor finishes spawning", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "ssn-late-spawn-"));
    tempRoots.push(root);
    const client = new SharedHostClient({ ...configFor(root), windowId: "same-window" });
    const started = barrier();
    const resume = barrier();
    const hooks = client as unknown as { ensureSupervisorProcess(): Promise<void> };
    hooks.ensureSupervisorProcess = async () => {
      started.open();
      await resume.ready;
    };
    const pending = client.ensureRegistered();
    await started.ready;
    await client.dispose();
    await startSupervisor(root, await makeFakeBackend(path.join(root, "home")));
    const current = await register(root, "same-window");
    resume.open();
    await expect(pending).rejects.toMatchObject({ code: "CLOSED" });
    expect(client.debugLease()).toBeNull();
    expect(stateFor(root).leases.map((l) => l.leaseId)).toEqual([current.leaseId]);
  });

  it("rejects a delayed register sent before another lease took ownership", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "ssn-delayed-register-"));
    tempRoots.push(root);
    await startSupervisor(root, await makeFakeBackend(path.join(root, "home")));
    const previous = await register(root);
    const current = await register(root);
    for (const observedLeaseId of [null, previous.leaseId]) {
      await expect(
        rpc(root, "register", {
          params: {
            windowId: "test-window",
            windowProcessId: process.pid,
            extensionVersion: "0.1.0",
            observedLeaseId,
          },
        }),
      ).rejects.toMatchObject({ code: "LEASE_CHANGED" });
    }
    expect(stateFor(root).leases.map((lease) => lease.leaseId)).toEqual([current.leaseId]);
  });

  it.each([true, false])(
    "releases late registration with the requested reload policy (%s)",
    async (allowReload) => {
      const root = fs.mkdtempSync(path.join(os.tmpdir(), "ssn-late-reply-"));
      tempRoots.push(root);
      await startSupervisor(root, await makeFakeBackend(path.join(root, "home")));
      const client = new SharedHostClient({
        ...configFor(root),
        windowId: "late",
        env: { VSCODE_PID: String(process.pid) },
      });
      if (allowReload) await client.ensureHost();
      const other = allowReload ? null : await register(root, "other");
      const hooks = client as unknown as {
        callRegister(state: SharedHostState): Promise<SharedHostRegistration>;
        scheduleRecovery(): Promise<void>;
      };
      const send = hooks.callRegister.bind(client);
      const received = barrier();
      const resume = barrier();
      hooks.callRegister = async (state) => {
        const response = await send(state);
        received.open();
        await resume.ready;
        return response;
      };
      const pending = allowReload ? hooks.scheduleRecovery() : client.ensureRegistered();
      await received.ready;
      await client.release({ allowReload });
      resume.open();
      if (other) {
        await expect(pending).rejects.toMatchObject({ code: "CLOSED" });
        expect(stateFor(root).leases.map((l) => l.leaseId)).toEqual([other.leaseId]);
      } else {
        await pending;
        expect(stateFor(root).leases).toHaveLength(0);
        expect((await register(root, "late")).status.host?.instanceId).toBe("fake-host-1");
      }
      expect(client.debugLease()).toBeNull();
    },
  );

  it.each(["host", "lease", "workspace"])(
    "discards an old success after a %s handoff",
    async (change) => {
      const root = fs.mkdtempSync(path.join(os.tmpdir(), "ssn-context-"));
      tempRoots.push(root);
      await startSupervisor(root, await makeFakeBackend(path.join(root, "home")), {
        renewIntervalMs: 60_000,
      });
      const client = new SharedHostClient({ ...configFor(root), windowId: "context" });
      let folder = root;
      const manager = new SharedHostWindowManager({
        ...configFor(root),
        windowId: "context",
        client,
        workspaceFolders: [root],
        getActiveWorkspaceRoot: () => folder,
      });
      const received = barrier();
      const resume = barrier();
      const hooks = client as unknown as {
        callRpc(state: SharedHostState, method: string, ...args: unknown[]): Promise<unknown>;
        scheduleRecovery(): Promise<void>;
      };
      const send = hooks.callRpc.bind(client);
      let first = true;
      hooks.callRpc = async (state, method, ...args) => {
        const reply = await send(state, method, ...args);
        if (first && method === "ensure-window") {
          first = false;
          received.open();
          await resume.ready;
        }
        return reply;
      };
      try {
        const pending = manager.ensureInstance();
        await received.ready;
        if (change === "host") await client.restartHost();
        if (change === "lease") await hooks.scheduleRecovery();
        if (change === "workspace") {
          folder = path.join(root, "next");
          fs.mkdirSync(folder);
          await manager.ensureInstance();
        }
        resume.open();
        await expect(pending).rejects.toThrow(/superseded|no longer current|lease changed/);
        expect(client.statusSnapshot()?.host?.generation).toBe(stateFor(root).hostGeneration);
        expect(client.statusSnapshot()?.leases[0]?.leaseId).toBe(client.debugLease()?.leaseId);
        if (change === "workspace") expect(manager.record?.workspaceCwd).toBe(folder);
        else expect(manager.record).toBeNull();
      } finally {
        resume.open();
        await client.dispose();
      }
    },
  );

  it("settles truncated health probes and falls back after a truncated shutdown reply", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "ssn-health-"));
    tempRoots.push(root);
    const fake = await makeFakeBackend(path.join(root, "home"));
    const supervisor = await startSupervisor(root, fake, { healthIntervalMs: 60_000 });
    const { leaseId } = await register(root);
    await rpc(root, "ensure-host", { leaseId });
    let shutdownRequests = 0;
    const server = http.createServer((req, res) => {
      if (req.method === "POST") shutdownRequests++;
      res.writeHead(req.method === "POST" ? 202 : 200, { "content-length": 100 });
      res.write("partial", () => setImmediate(() => res.destroy()));
    });
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("no test port");
    const hooks = supervisor as unknown as {
      hostAuth: { port: number; authority: string; cookie: string };
      nextHealthAt: number;
      tick(): Promise<void>;
      tickBusy: boolean;
    };
    hooks.hostAuth = {
      ...hooks.hostAuth,
      port: address.port,
      authority: `127.0.0.1:${address.port}`,
    };
    const adapter = await startLocalAdapter({ host: hooks.hostAuth, token: "health-test" });
    try {
      expect((await adapter.health({ fresh: true })).ok).toBe(false);
      hooks.nextHealthAt = 0;
      await hooks.tick();
      expect(hooks.tickBusy).toBe(false);
      await expect(rpc(root, "stop-host", { leaseId })).resolves.toMatchObject({
        result: { exitConfirmed: true },
      });
      expect(shutdownRequests).toBe(1);
      expect(fake.backend.stopCalls).toBe(1);
    } finally {
      adapter.dispose();
    }
  }, 10_000);

  it.each(["renew", "restart-host", "status"])(
    "handles interrupted %s without replaying mutations",
    async (method) => {
      const root = fs.mkdtempSync(path.join(os.tmpdir(), "ssn-interrupted-"));
      tempRoots.push(root);
      const fake = await makeFakeBackend(path.join(root, "home"));
      await startSupervisor(root, fake, { renewIntervalMs: 60_000 });
      const client = new SharedHostClient({ ...configFor(root), windowId: "interrupted" });
      const calls: string[] = [];
      const server = http.createServer(async (req, res) => {
        let body = "";
        for await (const chunk of req) body += chunk;
        calls.push(JSON.parse(body).method);
        if (method !== "restart-host") {
          res.writeHead(200, { "content-length": 100 });
          res.write('{"ok":', () => setImmediate(() => res.destroy()));
        } else {
          res.destroy();
        }
      });
      servers.push(server);
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
      const address = server.address();
      if (!address || typeof address === "string") throw new Error("no test port");
      const manager = new SharedHostWindowManager({
        ...configFor(root),
        client,
        windowId: "interrupted",
        workspaceFolders: [root],
        getActiveWorkspaceRoot: () => root,
      });
      const view = new DshChatView({
        context: { extension: { packageJSON: { version: "0.1.0" } } } as never,
        manager,
        binding: { snapshot: () => ({}) } as never,
        output: { appendLine: () => {} } as never,
        log: () => {},
        authenticate: () => manager.authenticate(),
      });
      try {
        if (method === "restart-host") await client.ensureRegistered();
        else expect(await view.connect()).toHaveProperty("baseUrl");
        const adapter = view.adapter;
        const before = client.debugLease()?.leaseId;
        const hooks = client as unknown as {
          lease: { broker: { port: number } };
          renewOnce(): Promise<void>;
        };
        hooks.lease.broker.port = address.port;
        if (method === "restart-host") {
          await expect(client.restartHost()).rejects.toMatchObject({ code: "TRANSPORT" });
          expect(client.debugLease()?.leaseId).toBe(before);
          expect(fake.backend.ensureCalls).toBe(0);
        } else {
          if (method === "renew") {
            await hooks.renewOnce();
            await hooks.renewOnce();
          }
          expect((await client.getStatus()).leases).toHaveLength(1);
          expect(client.debugLease()?.leaseId).not.toBe(before);
          expect(view.adapter).toBe(adapter);
          expect(await adapter?.health({ fresh: true })).toMatchObject({ ok: true, status: 200 });
          expect(fake.backend.ensureCalls).toBe(1);
        }
        expect(calls).toEqual([method]);
      } finally {
        view.dispose();
        await client.dispose();
      }
    },
    10_000,
  );
});

describe("SharedHostSupervisor production ownership", () => {
  it("revokes the last lease but allows the only window to reload before drain", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "ssn-single-reload-"));
    tempRoots.push(root);
    const fake = await makeFakeBackend(path.join(root, "host-home"));
    let now = Date.now();
    const supervisor = await startSupervisor(root, fake, {}, () => now);
    const first = await register(root);
    await rpc(root, "ensure-host", { leaseId: first.leaseId });
    const release = (leaseId: string) =>
      rpc(root, "release", { leaseId, params: { allowReload: true, mainPid: process.pid } });
    await release(first.leaseId);
    expect(stateFor(root).leases).toHaveLength(0);
    await expect(rpc(root, "renew", { leaseId: first.leaseId })).rejects.toMatchObject({
      code: "LEASE_LOST",
    });
    now += 17_000;
    await delay(400);
    expect(fake.backend.stopCalls).toBe(0);
    const second = await register(root);
    expect(second.leaseId).not.toBe(first.leaseId);
    expect(second.broker.cookie).not.toBe(first.broker.cookie);
    expect(second.status.host?.instanceId).toBe("fake-host-1");
    await release(second.leaseId);
    now += 20_001;
    await Promise.race([supervisor.waitForStop(), delay(5_000)]);
    expect(stateFor(root).lifecycle).toBe("stopped");
    expect(fake.backend.stopCalls).toBe(1);
  });

  it("shares one registration and releases only the calling window's lease", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "ssn-local-rpc-"));
    tempRoots.push(root);
    const fake = await makeFakeBackend(path.join(root, "host-home"));
    await startSupervisor(root, fake);
    const other = await register(root, "window-b");
    const client = new SharedHostClient({ ...configFor(root), windowId: "window-a" });
    try {
      await Promise.all([client.ensureRegistered(), client.ensureRegistered()]);
      const status = await client.getStatus();
      expect(status.counts.leaseRegistrations).toBe(2);
      expect(status.leases).toHaveLength(2);
      expect(client.debugLease()?.registrationTiming).toMatchObject({
        path: "existing",
        requestToLeaseMs: expect.any(Number),
      });
    } finally {
      await client.dispose();
    }
    expect(stateFor(root).leases.map((lease) => lease.leaseId)).toEqual([other.leaseId]);
    expect(fake.backend.ensureCalls).toBe(0);
  });

  it("rejects unversioned and incompatible windows before creating a lease", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "ssn-upgrade-"));
    tempRoots.push(root);
    const fake = await makeFakeBackend(path.join(root, "host-home"));
    await startSupervisor(root, fake);
    for (const extensionVersion of [undefined, "0.1.1"]) {
      await expect(
        rpc(root, "register", {
          params: { windowId: "other", windowProcessId: process.pid, extensionVersion },
        }),
      ).rejects.toMatchObject({ code: "VERSION_MISMATCH" });
    }
    expect(fake.backend.ensureCalls).toBe(0);
  });

  it("single-flights host starts across concurrent window requests", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "ssn-shared-supervisor-"));
    tempRoots.push(root);
    const fake = await makeFakeBackend(path.join(root, "host-home"));
    await startSupervisor(root, fake);
    const a = await register(root, "window-a");
    const b = await register(root, "window-b");
    fake.backend.setPaused(true);
    const callsBefore = fake.backend.ensureCalls;
    let values: Array<{
      host: { instanceId: string; generation: number };
      status: SharedHostSupervisorStatus;
    }>;
    try {
      const first = rpc(root, "ensure-host", { leaseId: a.leaseId });
      await waitFor(() => fake.backend.ensureCalls > callsBefore);
      const second = rpc(root, "ensure-host", { leaseId: b.leaseId });
      const third = rpc(root, "ensure-host", { leaseId: a.leaseId });
      await delay(100);
      fake.backend.setPaused(false);
      values = (await Promise.all([first, second, third])) as typeof values;
    } finally {
      fake.backend.setPaused(false);
    }

    expect(fake.backend.ensureCalls).toBe(callsBefore + 1);
    expect(values[0]?.host.instanceId).toBe("fake-host-1");
    expect(new Set(values.map((value) => value.host.instanceId)).size).toBe(1);
    expect(fake.backend.authCalls).toBe(1);
    expect(values[2]?.status.counts.hostStarts).toBe(1);
    expect(new Set(values[0]?.status.leases.map((lease) => lease.windowId))).toEqual(
      new Set(["window-a", "window-b"]),
    );
  });

  it("returns Host and the existing per-window Session in one RPC and reuses a healthy Host", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "ssn-window-context-"));
    tempRoots.push(root);
    const dshHome = path.join(root, "host-home");
    const sessionId = "session-warm";
    const sessionDirectory = path.join(dshHome, "sessions", "project", sessionId);
    fs.mkdirSync(sessionDirectory, { recursive: true });
    fs.writeFileSync(path.join(sessionDirectory, "session.jsonl"), '{"type":"session"}\n', "utf8");

    const fake = await makeFakeBackend(dshHome);
    await startSupervisor(root, fake, { healthIntervalMs: 60_000 });
    const registration = await register(root, "window-a");

    const first = (await rpc(root, "ensure-window", {
      leaseId: registration.leaseId,
      params: { preferredSessionId: sessionId },
    })) as {
      host: { instanceId: string; generation: number };
      session: { sessionId: string; created: boolean };
      status: SharedHostSupervisorStatus;
    };
    expect(first.host).toMatchObject({ instanceId: "fake-host-1", generation: 1 });
    expect(first.session).toEqual({ sessionId, workspaceId: null, created: false });
    expect(first.status.host?.generation).toBe(1);
    expect(fake.backend.ensureCalls).toBe(1);
    expect(fake.backend.authCalls).toBe(1);

    const second = (await rpc(root, "ensure-window", {
      leaseId: registration.leaseId,
      params: { preferredSessionId: sessionId },
    })) as typeof first;
    expect(second.host.generation).toBe(1);
    expect(second.session).toEqual(first.session);
    // The Supervisor's recent health proof is reused; the expensive DSH manager
    // ensure/identity path is not repeated for this warm window attach.
    expect(fake.backend.ensureCalls).toBe(1);
    expect(fake.backend.authCalls).toBe(1);
  });

  it("reuses a published Host for window attach after the health deadline and keeps probing independently", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "ssn-window-context-expired-health-"));
    tempRoots.push(root);
    let nowMs = Date.now();
    const dshHome = path.join(root, "host-home");
    const sessionId = "session-health-expired";
    const sessionDirectory = path.join(dshHome, "sessions", "project", sessionId);
    fs.mkdirSync(sessionDirectory, { recursive: true });
    fs.writeFileSync(path.join(sessionDirectory, "session.jsonl"), '{"type":"session"}\\n', "utf8");
    const fake = await makeFakeBackend(dshHome);
    await startSupervisor(root, fake, { leaseTtlMs: 120_000, healthIntervalMs: 20 }, () => nowMs);
    const registration = await register(root, "window-a");
    const first = (await rpc(root, "ensure-host", { leaseId: registration.leaseId })) as {
      host: { instanceId: string; generation: number };
    };
    expect(first.host).toMatchObject({ instanceId: "fake-host-1", generation: 1 });
    expect(fake.backend.ensureCalls).toBe(1);

    const healthRequestsBefore = fake.backend.requests.length;
    nowMs += 21;
    const attached = (await rpc(root, "ensure-window", {
      leaseId: registration.leaseId,
      params: { preferredSessionId: sessionId },
    })) as {
      host: { instanceId: string; generation: number };
      session: { sessionId: string; created: boolean };
    };

    expect(attached.host).toMatchObject({ instanceId: "fake-host-1", generation: 1 });
    expect(attached.session).toMatchObject({ sessionId, created: false });
    expect(fake.backend.ensureCalls).toBe(1);
    expect(fake.backend.authCalls).toBe(1);

    await waitFor(() => fake.backend.requests.length > healthRequestsBefore);
    expect(fake.backend.requests.at(-1)?.url).toBe("/");
    expect(fake.backend.ensureCalls).toBe(1);
  });

  it("brokers only a per-lease capability and keeps the real DSH cookie inside the supervisor", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "ssn-shared-broker-"));
    tempRoots.push(root);
    const fake = await makeFakeBackend(path.join(root, "host-home"));
    await startSupervisor(root, fake);
    const registration = await register(root);
    await rpc(root, "ensure-host", { leaseId: registration.leaseId });
    expect(registration.broker.cookie).not.toContain(fake.backend.realCookie);
    expect(registration.broker.cookie).toContain("ssn-shared-host-lease=");

    const boot = await fetch(`http://${registration.broker.authority}/`, {
      headers: { cookie: registration.broker.cookie },
    });
    expect(boot.status).toBe(200);
    expect(await boot.text()).toContain("__DSH_BOOT__");
    const upstreamRequest = fake.backend.requests.at(-1);
    expect(upstreamRequest?.cookie).toBe(fake.backend.realCookie);
    expect(upstreamRequest?.host).toBe(fake.authority);

    const refused = await fetch(`http://${registration.broker.authority}/`);
    expect(refused.status).toBe(503);
    expect(fake.backend.requests).toHaveLength(1);

    const persisted = fs.readFileSync(sharedHostStateFile(root), "utf8");
    expect(persisted).not.toContain(fake.backend.realCookie);
    expect(
      JSON.stringify(await rpc(root, "status", { leaseId: registration.leaseId })),
    ).not.toContain(fake.backend.realCookie);
  });

  it("recovers three interrupted plugin GETs without replaying writes or revoked requests", async () => {
    const calls = new Map<string, number>();
    const errors: unknown[] = [];
    const listen = async (server: http.Server) => {
      servers.push(server);
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
      const bound = server.address();
      if (!bound || typeof bound === "string") throw new Error("no broker test listener");
      return bound.port;
    };
    let active: BrokerTarget | null = null;
    const port = await listen(
      http.createServer((req, res) => {
        const url = req.url ?? "";
        const count = (calls.get(url) ?? 0) + 1;
        calls.set(url, count);
        if (url === "/plugins/denied") {
          res.writeHead(403).end();
          return;
        }
        if (url === "/plugins/partial") {
          res.writeHead(200, { "content-length": 100 });
          res.write("incomplete", () => res.destroy());
          return;
        }
        if (url === "/plugins/rotated" && active) active = { ...active, cookie: "test=rotated" };
        if (url === "/plugins/replaced" && active)
          active = { ...active, scripts: new PluginScripts() };
        if (url === "/plugins/revoked") active = null;
        if (count === 1 || url === "/plugins/down") {
          req.socket.destroy();
          return;
        }
        res.end("ok");
      }),
    );
    active = {
      authority: `127.0.0.1:${port}`,
      port,
      cookie: "test=fixture",
      scripts: new PluginScripts(),
    };
    const front = await listen(
      http.createServer((req, res) => {
        handleBrokerHttp(
          req,
          res,
          () => active,
          (_event, data) => errors.push(data),
        );
      }),
    );
    const request = async (url: string, method = "GET") => {
      const res = await fetch(`http://127.0.0.1:${front}${url}`, { method });
      await res.text();
      return res.status;
    };
    const plugins = ["/plugins/one.js", "/plugins/two.js", "/plugins/three.js"];
    expect(await Promise.all(plugins.map((url) => request(url)))).toEqual([200, 200, 200]);
    expect(plugins.map((url) => calls.get(url))).toEqual([2, 2, 2]);
    expect(errors).toHaveLength(3);
    expect(JSON.stringify(errors)).not.toContain("/plugins/");
    expect(await request("/assets/app.js")).toBe(200);
    expect(await request("/api/update", "POST")).toBe(502);
    expect(await request("/plugins/write", "POST")).toBe(502);
    expect(await request("/plugins/denied")).toBe(403);
    expect(await request("/plugins/down")).toBe(502);
    expect(calls.get("/plugins/down")).toBe(2);
    expect(await request("/api/status")).toBe(502);
    const range = await fetch(`http://127.0.0.1:${front}/assets/range`, {
      headers: { range: "bytes=0-5" },
    });
    expect(range.status).toBe(502);
    await range.text();
    await expect(request("/plugins/partial")).rejects.toThrow();
    expect(await request("/plugins/rotated")).toBe(503);
    expect(await request("/plugins/replaced")).toBe(503);
    expect(await request("/plugins/revoked")).toBe(503);
    for (const key of [
      "/api/update",
      "/api/status",
      "/assets/range",
      "/plugins/partial",
      "/plugins/rotated",
      "/plugins/write",
      "/plugins/denied",
      "/plugins/replaced",
      "/plugins/revoked",
    ]) {
      expect(calls.get(key)).toBe(1);
    }
  });

  it("rechecks live plugin access and isolates revisions, policy and plugin changes", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "ssn-script-reuse-"));
    tempRoots.push(root);
    let beforeScript = async () => {};
    const fake = await makeFakeBackend(path.join(root, "host-home"), () => beforeScript());
    await startSupervisor(root, fake);
    const { leaseId, broker } = await register(root);
    await rpc(root, "ensure-host", { leaseId });
    const script = async (rev: string, cookie = broker.cookie, status = 200) => {
      const result = await fetch(`http://${broker.authority}/plugins/??a/client.js&rev=${rev}`, {
        headers: { cookie, "accept-encoding": "gzip" },
      });
      expect(result.status).toBe(status);
      const body = await result.text();
      if (status === 200) expect(body).toBe("/* test plugin */");
      return result.headers.get("x-ssn-script-reuse");
    };
    expect(await script("1")).toBe("miss");
    expect(await script("1")).toBe("hit");
    expect(await script("1", "invalid=1", 503)).toBeNull();
    fake.backend.failNextHealthChecks(1);
    expect(await script("1", broker.cookie, 503)).toBeNull();
    expect(await script("2")).toBe("miss");
    expect(await script("private")).toBeNull();
    expect(await script("private")).toBeNull();
    await rpc(root, "install-plugins", { leaseId });
    expect(await script("2")).toBe("miss");
    // Revoke the generation between admission and the upstream response.
    beforeScript = async () => {
      await rpc(root, "manage-plugin", {
        leaseId,
        params: { pluginId: "fake", action: "disable" },
      });
    };
    expect(await script("2", broker.cookie, 503)).toBeNull();
  });

  it("detects a dead host, single-flight recovers a new generation, and never restores without a lease", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "ssn-shared-recovery-"));
    tempRoots.push(root);
    const fake = await makeFakeBackend(path.join(root, "host-home"));
    await startSupervisor(root, fake, { leaseTtlMs: 1_200, healthIntervalMs: 75 });
    const registration = await register(root);
    const first = (await rpc(root, "ensure-host", { leaseId: registration.leaseId })) as {
      host: { instanceId: string; generation: number };
    };
    expect(first.host).toMatchObject({ instanceId: "fake-host-1", generation: 1 });
    const ensureCallsBeforeCrash = fake.backend.ensureCalls;
    fake.backend.markDead();

    const recovered = await waitFor(async () => {
      const value = (await rpc(root, "status", { leaseId: registration.leaseId })) as
        | SharedHostSupervisorStatus
        | undefined;
      return value?.host?.instanceId === "fake-host-2" ? value : null;
    });
    expect(recovered.host?.generation).toBe(2);
    expect(fake.backend.ensureCalls).toBe(ensureCallsBeforeCrash + 1);
    expect(recovered.counts.hostRestarts).toBe(1);

    // Let the only lease expire. The supervisor must stop its Host and exit; it
    // must not auto-start a replacement just because recovery previously ran.
    const state = await waitFor(() => {
      const current = readSharedHostState(root);
      return current.status === "ok" && current.value?.lifecycle === "stopped"
        ? current.value
        : null;
    });
    expect(state.leases).toHaveLength(0);
    expect(state.host?.lifecycle).toBe("stopped");
    expect(state.lifecycle).toBe("stopped");
    expect(fake.backend.ensureCalls).toBe(ensureCallsBeforeCrash + 1);
  });

  it("does not declare the Host crashed after one failed health probe", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "ssn-shared-health-blipped-"));
    tempRoots.push(root);
    const fake = await makeFakeBackend(path.join(root, "host-home"));
    await startSupervisor(root, fake, { healthIntervalMs: 75 });
    const registration = await register(root);
    const first = (await rpc(root, "ensure-host", { leaseId: registration.leaseId })) as {
      host: { instanceId: string; generation: number };
    };
    expect(first.host).toMatchObject({ instanceId: "fake-host-1", generation: 1 });

    fake.backend.failNextHealthChecks(1);
    await delay(300);

    const status = (await rpc(root, "status", { leaseId: registration.leaseId })) as {
      host?: { instanceId: string; generation: number; lifecycle: string };
      counts: { hostCrashes: number };
    };
    expect(status.host).toMatchObject({
      instanceId: "fake-host-1",
      generation: 1,
      lifecycle: "running",
    });
    expect(status.counts.hostCrashes).toBe(0);
    expect(fake.backend.ensureCalls).toBe(1);
  });

  it("keeps the host alive on one release, stops it after the last, and does not restart on a later tick", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "ssn-shared-last-window-"));
    tempRoots.push(root);
    const fake = await makeFakeBackend(path.join(root, "host-home"));
    const supervisor = await startSupervisor(root, fake, { leaseTtlMs: 5_000 });
    const a = await register(root, "window-a");
    const b = await register(root, "window-b");
    await rpc(root, "ensure-host", { leaseId: a.leaseId });
    expect(stateFor(root).leases).toHaveLength(2);

    await rpc(root, "release", { leaseId: a.leaseId });
    await delay(400);
    expect(stateFor(root).lifecycle).toBe("running");
    expect(stateFor(root).leases).toHaveLength(1);
    expect(fake.backend.stopCalls).toBe(0);
    expect(fake.backend.ensureCalls).toBe(1);

    await rpc(root, "release", { leaseId: b.leaseId });
    await Promise.race([supervisor.waitForStop(), delay(5_000)]);
    expect(stateFor(root).lifecycle).toBe("stopped");
    expect(fake.backend.stopCalls).toBe(1);
    expect(fake.backend.ensureCalls).toBe(1);
    await delay(400);
    expect(fake.backend.ensureCalls).toBe(1);
  });

  it("explicit Stop is confirmed and remains manual until a new ensure request", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "ssn-shared-stop-"));
    tempRoots.push(root);
    const fake = await makeFakeBackend(path.join(root, "host-home"));
    await startSupervisor(root, fake, { leaseTtlMs: 5_000 });
    const registration = await register(root);
    await rpc(root, "ensure-host", { leaseId: registration.leaseId });
    const stopped = (await rpc(root, "stop-host", { leaseId: registration.leaseId })) as {
      result: StopResult;
      status: SharedHostSupervisorStatus;
    };
    expect(stopped.result.exitConfirmed).toBe(true);
    expect(stopped.status.host?.lifecycle).toBe("stopped");
    expect(stopped.status.host?.manualStop).toBe(true);
    expect(stopped.status.lifecycle).toBe("running");
    await delay(500);
    expect(fake.backend.ensureCalls).toBe(1);
    expect(fake.backend.stopCalls).toBe(1);
    const restarted = (await rpc(root, "ensure-host", { leaseId: registration.leaseId })) as {
      host: { instanceId: string };
    };
    expect(restarted.host.instanceId).toBe("fake-host-2");
    expect(fake.backend.ensureCalls).toBe(2);
  });
});

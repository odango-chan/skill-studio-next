import { randomUUID } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { InstanceRecord, StopResult } from "../../src/instance/contracts.js";
import type { ManagerHostInfo } from "../../src/instance/manager.js";
import { SharedHostClient } from "../../src/shared-host/client.js";
import {
  SHARED_HOST_AUTH_HEADER,
  SHARED_HOST_PROTOCOL_VERSION,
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

async function makeFakeBackend(dshHome: string): Promise<FakeBackendState> {
  const requests: Array<{ url?: string; cookie?: string; host?: string }> = [];
  let healthy = true;
  let transientHealthFailures = 0;
  let paused = false;
  let pausedRelease: (() => void) | null = null;
  let record: InstanceRecord | null = null;
  let idCounter = 0;
  const realCookie = "dsh-auth-supervisor-test=real-dsh-cookie-never-for-window";
  const server = http.createServer((request, response) => {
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
          dshVersion: "0.2.2-rc.5",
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
): Promise<SharedHostSupervisor> {
  const supervisor = new SharedHostSupervisor({
    config: configFor(root, overrides),
    log: () => {},
    createBackend: () => fake.backend,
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

describe("SharedHostSupervisor production ownership", () => {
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
  it("compares real Supervisor lifecycle dispatch over HTTP and local IPC", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "ssn-shared-http-ipc-ab-"));
    tempRoots.push(root);
    const hostHome = path.join(root, "host-home");
    const fake = await makeFakeBackend(hostHome);
    const supervisor = await startSupervisor(root, fake);
    const state = stateFor(root);
    const dispatch = (
      supervisor as unknown as {
        dispatchRpc(
          method: string,
          leaseId: string | undefined,
          params: Record<string, unknown>,
        ): Promise<unknown>;
      }
    ).dispatchRpc.bind(supervisor);

    const socketPath =
      process.platform === "win32"
        ? `\\\\.\\pipe\\ssn-shared-host-ab-${process.pid}-${randomUUID()}`
        : path.join(root, "rpc.sock");
    const ipcServer = net.createServer((socket) => {
      socket.setEncoding("utf8");
      let buffered = "";
      socket.on("data", (chunk) => {
        buffered += chunk;
        if (Buffer.byteLength(buffered) > 64 * 1024 && !buffered.includes("\n")) {
          return socket.destroy();
        }
        for (;;) {
          const index = buffered.indexOf("\n");
          if (index < 0) break;
          const line = buffered.slice(0, index);
          buffered = buffered.slice(index + 1);
          if (Buffer.byteLength(line) > 64 * 1024) return socket.destroy();
          void (async () => {
            let id = "";
            try {
              const message = JSON.parse(line) as {
                id?: string;
                protocolVersion?: number;
                capability?: string;
                method?: string;
                leaseId?: string;
                params?: Record<string, unknown>;
              };
              id = message.id ?? "";
              if (
                message.protocolVersion !== SHARED_HOST_PROTOCOL_VERSION ||
                message.capability !== state.rpcToken ||
                !id ||
                typeof message.method !== "string"
              ) {
                throw Object.assign(new Error("unauthorized IPC request"), {
                  code: "UNAUTHORIZED",
                });
              }
              const value = await dispatch(message.method, message.leaseId, message.params ?? {});
              socket.write(`${JSON.stringify({ id, ok: true, value })}\n`);
            } catch (error) {
              socket.write(
                `${JSON.stringify({
                  id,
                  ok: false,
                  code: (error as { code?: string }).code ?? "INTERNAL",
                  message: error instanceof Error ? error.message : String(error),
                })}\n`,
              );
            }
          })();
        }
      });
    });
    await new Promise<void>((resolve, reject) => {
      ipcServer.once("error", reject);
      ipcServer.listen(socketPath, resolve);
    });

    const agent = new http.Agent({ keepAlive: true, maxSockets: 1 });
    const socket = await new Promise<net.Socket>((resolve, reject) => {
      const client = net.createConnection(socketPath);
      client.once("connect", () => resolve(client));
      client.once("error", reject);
    });
    socket.setEncoding("utf8");
    let ipcBuffer = "";
    const pending = new Map<
      string,
      { resolve(value: unknown): void; reject(error: Error): void }
    >();
    socket.on("data", (chunk) => {
      ipcBuffer += chunk;
      for (;;) {
        const index = ipcBuffer.indexOf("\n");
        if (index < 0) break;
        const line = ipcBuffer.slice(0, index);
        ipcBuffer = ipcBuffer.slice(index + 1);
        const response = JSON.parse(line) as {
          id: string;
          ok: boolean;
          value?: unknown;
          code?: string;
          message?: string;
        };
        const waiter = pending.get(response.id);
        if (!waiter) continue;
        pending.delete(response.id);
        if (response.ok) waiter.resolve(response.value);
        else waiter.reject(Object.assign(new Error(response.message), { code: response.code }));
      }
    });

    const httpRpc = (method: string, leaseId?: string, params: Record<string, unknown> = {}) =>
      new Promise<unknown>((resolve, reject) => {
        const body = JSON.stringify({ method, leaseId, params });
        const request = http.request(
          {
            host: "127.0.0.1",
            port: state.rpcPort,
            path: SHARED_HOST_RPC_PATH,
            method: "POST",
            agent,
            headers: {
              "content-type": "application/json",
              "content-length": Buffer.byteLength(body),
              [SHARED_HOST_AUTH_HEADER]: state.rpcToken,
            },
          },
          (response) => {
            let data = "";
            response.setEncoding("utf8");
            response.on("data", (chunk) => (data += chunk));
            response.on("end", () => {
              try {
                const parsed = JSON.parse(data) as SharedHostRpcResult;
                if (parsed.ok) resolve(parsed.value);
                else reject(Object.assign(new Error(parsed.message), { code: parsed.code }));
              } catch (error) {
                reject(error);
              }
            });
          },
        );
        request.once("error", reject);
        request.end(body);
      });

    const ipcRpc = (method: string, leaseId?: string, params: Record<string, unknown> = {}) => {
      const id = randomUUID();
      return new Promise<unknown>((resolve, reject) => {
        pending.set(id, { resolve, reject });
        socket.write(
          `${JSON.stringify({
            id,
            protocolVersion: SHARED_HOST_PROTOCOL_VERSION,
            capability: state.rpcToken,
            method,
            leaseId,
            params,
          })}\n`,
        );
      });
    };

    const metrics = {
      http: {
        register: [] as number[],
        ensureWindow: [] as number[],
        renew: [] as number[],
        status: [] as number[],
        release: [] as number[],
        total: [] as number[],
      },
      ipc: {
        register: [] as number[],
        ensureWindow: [] as number[],
        renew: [] as number[],
        status: [] as number[],
        release: [] as number[],
        total: [] as number[],
      },
    };
    const timed = async <T>(list: number[], fn: () => Promise<T>): Promise<T> => {
      const start = process.hrtime.bigint();
      const result = await fn();
      list.push(Number(process.hrtime.bigint() - start) / 1_000_000);
      return result;
    };
    const summarize = (values: number[]) => {
      const sorted = [...values].sort((a, b) => a - b);
      const pct = (p: number) =>
        sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * p) - 1)];
      return {
        samples: values.length,
        p50Ms: Number((pct(0.5) ?? 0).toFixed(3)),
        p95Ms: Number((pct(0.95) ?? 0).toFixed(3)),
        maxMs: Number(Math.max(...values).toFixed(3)),
      };
    };

    try {
      // Seed a real existing Session so ensure-window exercises the warm attach
      // path. Without this, the fake backend's HTML fallback is mistaken for a
      // DSH workspace/create response and the test measures an unrelated path.
      const preferredSessionId = "session-http-ipc-ab";
      const sessionDirectory = path.join(hostHome, "sessions", "project", preferredSessionId);
      fs.mkdirSync(sessionDirectory, { recursive: true });
      fs.writeFileSync(
        path.join(sessionDirectory, "session.jsonl"),
        '{"type":"session"}\n',
        "utf8",
      );
      const anchor = (await httpRpc("register", undefined, {
        windowId: "ab-anchor",
        windowProcessId: process.pid,
        extensionVersion: "0.1.0",
      })) as SharedHostRegistration;
      await httpRpc("ensure-window", anchor.leaseId, { preferredSessionId });

      // Warm both transports before collecting samples. This excludes the
      // one-time TCP/named-pipe connection setup and first-use runtime costs.
      for (let warmup = 0; warmup < 5; warmup += 1) {
        const order =
          warmup % 2 === 0 ? (["http", "ipc"] as const) : (["ipc", "http"] as const);
        for (const transport of order) {
          const call = transport === "http" ? httpRpc : ipcRpc;
          const registration = (await call("register", undefined, {
            windowId: `ab-warmup-${transport}-${warmup}`,
            windowProcessId: process.pid,
            extensionVersion: "0.1.0",
          })) as SharedHostRegistration;
          await call("ensure-window", registration.leaseId, { preferredSessionId });
          await call("renew", registration.leaseId);
          await call("status", registration.leaseId);
          await call("release", registration.leaseId);
        }
      }

      for (let round = 0; round < 100; round += 1) {
        const order = round % 2 === 0 ? (["http", "ipc"] as const) : (["ipc", "http"] as const);
        for (const transport of order) {
          const call = transport === "http" ? httpRpc : ipcRpc;
          const target = metrics[transport];
          const started = process.hrtime.bigint();
          const registration = (await timed(target.register, () =>
            call("register", undefined, {
              windowId: `ab-${transport}-${round}`,
              windowProcessId: process.pid,
              extensionVersion: "0.1.0",
            }),
          )) as SharedHostRegistration;
          await timed(target.ensureWindow, () =>
            call("ensure-window", registration.leaseId, { preferredSessionId }),
          );
          await timed(target.renew, () => call("renew", registration.leaseId));
          await timed(target.status, () => call("status", registration.leaseId));
          await timed(target.release, () => call("release", registration.leaseId));
          target.total.push(Number(process.hrtime.bigint() - started) / 1_000_000);
        }
      }

      const report = {
        platform: `${process.platform}-${process.arch}`,
        node: process.version,
        roundsPerTransport: 100,
        sameSupervisorInstance: true,
        sameDispatch: "SharedHostSupervisor.dispatchRpc",
        hostBackend: "existing integration-test FakeBackend",
        http: Object.fromEntries(
          Object.entries(metrics.http).map(([key, values]) => [key, summarize(values)]),
        ),
        ipc: Object.fromEntries(
          Object.entries(metrics.ipc).map(([key, values]) => [key, summarize(values)]),
        ),
      };
      console.log(`SHARED_HOST_HTTP_IPC_AB ${JSON.stringify(report)}`);
      expect(metrics.http.total).toHaveLength(100);
      expect(metrics.ipc.total).toHaveLength(100);
    } finally {
      agent.destroy();
      socket.destroy();
      await new Promise<void>((resolve) => ipcServer.close(() => resolve()));
      if (process.platform !== "win32" && fs.existsSync(socketPath)) fs.unlinkSync(socketPath);
    }
  }, 60_000);
});

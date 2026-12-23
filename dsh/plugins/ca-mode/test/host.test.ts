/**
 * Host-half tests for the ca-mode workspace bridge.
 *
 * A real loopback HTTP server dispatches into the two routes the plugin
 * registers. The workingDirectory service is a fake that records every native
 * `set` call, so these tests prove the bridge calls that API, reads the result
 * back, refuses missing directories and never creates a Session.
 */

import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  WORKSPACE_BRIDGE_PROTOCOL_VERSION,
  WORKSPACE_HOST_FENCE_PATH,
  WORKSPACE_HOST_SET_PATH,
  WORKSPACE_HOST_STATUS_PATH,
} from "../src/contract.js";
import { apply } from "../src/index.js";

interface FakeEvent {
  readonly type: string;
  readonly seq: number;
  readonly time: number;
  readonly data: { readonly cwd: string };
}

interface FakeSession {
  readonly id: string;
  readonly seq: number;
  eventAt(seq: number): FakeEvent | undefined;
  snapshotEvents(from?: number, to?: number): readonly FakeEvent[];
  readEvents(from?: number, to?: number): Promise<readonly FakeEvent[]>;
}

interface FakeAgent {
  readonly id: string;
  readonly session: FakeSession;
}

interface HostFixture {
  readonly base: string;
  readonly cwd: Map<string, string>;
  readonly setCalls: Array<{ readonly sessionId: string; readonly path: string }>;
  readonly agents: Map<string, FakeAgent>;
  readonly events: Map<string, FakeEvent[]>;
  readonly routes: Map<string, (req: http.IncomingMessage, res: http.ServerResponse) => unknown>;
  setWorkingDirectoryAvailable(available: boolean): void;
  emit(sessionId: string, cwd: string, type?: string, seq?: number): void;
  deliver(sessionId: string, cwd: string, seq: number, type?: string): void;
  deliverEvent(sessionId: string, event: FakeEvent): void;
  close(): Promise<void>;
}

interface SetContext {
  readonly sessionId: string;
  readonly path: string;
  readonly signal?: AbortSignal;
  readonly emit: (cwd: string) => void;
}

const cleanups: Array<() => Promise<void>> = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

function errorWithCode(message: string, code: string): Error & { code: string } {
  const error = new Error(message) as Error & { code: string };
  error.code = code;
  return error;
}

function samePath(left: string, right: string): boolean {
  return left.replaceAll("\\", "/") === right.replaceAll("\\", "/");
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

function abortableWait(signal: AbortSignal | undefined, gate: Promise<void>): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const aborted = (): void => reject(errorWithCode("aborted", "ABORT_ERR"));
    if (signal?.aborted === true) {
      aborted();
      return;
    }
    signal?.addEventListener("abort", aborted, { once: true });
    void gate.then(() => {
      signal?.removeEventListener("abort", aborted);
      resolve();
    });
  });
}

function isAborted(signal: AbortSignal | undefined): boolean {
  return signal?.aborted === true;
}

async function fixture(
  options: {
    withWorkingDirectory?: boolean;
    withAgent?: boolean;
    sessions?: ReadonlyArray<readonly [string, string]>;
    directories?: readonly string[];
    resolvePath?: (path: string) => string;
    beforeSetCommit?: (context: SetContext) => Promise<void>;
    deliverSetEvents?: (sessionId: string, path: string) => boolean;
  } = {},
): Promise<HostFixture> {
  const routes = new Map<
    string,
    (req: http.IncomingMessage, res: http.ServerResponse) => unknown
  >();
  const listeners = new Map<string, (...args: unknown[]) => void>();
  const seed = options.sessions ?? [["session-1", "/work/a"]];
  const cwd = new Map<string, string>(seed);
  const setCalls: Array<{ sessionId: string; path: string }> = [];
  const directories = new Set([
    "/work/a",
    "/work/b",
    "/work/c",
    "/work/other",
    ...(options.directories ?? []),
  ]);
  const agents = new Map<string, FakeAgent>();
  const events = new Map<string, FakeEvent[]>();
  if (options.withAgent !== false) {
    for (const [id] of seed) {
      const log: FakeEvent[] = [];
      const session: FakeSession = {
        id,
        get seq() {
          return log.length;
        },
        eventAt: (seq) => log[seq],
        snapshotEvents: (from = 0, to = log.length) => log.slice(from, to),
        readEvents: async (from = 0, to = log.length) => log.slice(from, to),
      };
      agents.set(id, { id, session });
      events.set(id, log);
    }
  }
  const emit = (
    sessionId: string,
    nextCwd: string,
    type = "workspace-root/change",
    seq?: number,
    deliverNow = true,
  ) => {
    const target = agents.get(sessionId);
    if (target === undefined) return;
    const log = events.get(sessionId);
    if (log === undefined) return;
    const next = seq ?? log.length;
    const event: FakeEvent = {
      type,
      seq: next,
      time: Date.now(),
      data: { cwd: nextCwd },
    };
    if (next === log.length) log.push(event);
    else log[next] = event;
    cwd.set(sessionId, nextCwd);
    if (deliverNow) listeners.get("session/event")?.(target.session, event);
  };
  const deliverEvent = (sessionId: string, event: FakeEvent) => {
    const target = agents.get(sessionId);
    if (target === undefined) return;
    listeners.get("session/event")?.(target.session, event);
  };
  const deliver = (
    sessionId: string,
    eventCwd: string,
    seq: number,
    type = "workspace-root/change",
  ) => {
    deliverEvent(sessionId, {
      type,
      seq,
      time: Date.now(),
      data: { cwd: eventCwd },
    });
  };
  let workingDirectoryAvailable = options.withWorkingDirectory !== false;
  const workingDirectory =
    options.withWorkingDirectory === false
      ? undefined
      : {
          get(session: { id: string }): string {
            const value = cwd.get(session.id);
            if (value === undefined)
              throw errorWithCode("missing", "WORKING_DIRECTORY_UNAVAILABLE");
            return value;
          },
          async set(target: FakeAgent, path: string, signal?: AbortSignal): Promise<string> {
            setCalls.push({ sessionId: target.id, path });
            if (path === "") throw errorWithCode("empty", "WORKING_DIRECTORY_INVALID");
            if (path === "/unavailable") {
              throw errorWithCode("unavailable", "WORKING_DIRECTORY_UNAVAILABLE");
            }
            const resolvedPath = options.resolvePath?.(path) ?? path;
            if (!directories.has(resolvedPath)) {
              throw errorWithCode("missing", "WORKING_DIRECTORY_NOT_FOUND");
            }
            if (isAborted(signal)) throw errorWithCode("aborted", "ABORT_ERR");
            if (options.beforeSetCommit !== undefined) {
              await options.beforeSetCommit({
                sessionId: target.id,
                path,
                signal,
                emit: (nextCwd) => emit(target.id, nextCwd),
              });
            }
            if (isAborted(signal)) throw errorWithCode("aborted", "ABORT_ERR");
            // Native DSH appends the cwd event only when the directory actually
            // changes; the projection and the returned cwd update together.
            if (!samePath(cwd.get(target.id) ?? "", resolvedPath)) {
              emit(
                target.id,
                resolvedPath,
                "workspace-root/change",
                undefined,
                options.deliverSetEvents?.(target.id, path) ?? true,
              );
            }
            cwd.set(target.id, resolvedPath);
            return resolvedPath;
          },
        };
  const webServer = {
    register(route: {
      readonly path: string;
      readonly handler: (req: http.IncomingMessage, res: http.ServerResponse) => unknown;
    }): () => void {
      routes.set(route.path, route.handler);
      return () => routes.delete(route.path);
    },
  };
  const ctx = {
    get<T>(name: string): T | undefined {
      if (name === "webServer") return webServer as T;
      if (name === "agents") return { get: (id: string) => agents.get(id) } as T;
      if (name === "workingDirectory") {
        return workingDirectoryAvailable ? (workingDirectory as T) : undefined;
      }
      return undefined;
    },
    effect(fn: () => (() => void) | undefined): () => void {
      const dispose = fn();
      return () => {
        dispose?.();
      };
    },
    on(event: string, listener: (...args: unknown[]) => void): () => void {
      listeners.set(event, listener);
      return () => listeners.delete(event);
    },
    logger: { warn() {} },
  };
  apply(ctx);

  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://ca-mode.invalid");
    const handler = routes.get(url.pathname);
    if (handler === undefined) {
      res.writeHead(404);
      res.end();
      return;
    }
    void Promise.resolve(handler(req, res)).catch(() => {
      if (!res.headersSent) res.writeHead(500);
      res.end();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  const close = async (): Promise<void> => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  };
  cleanups.push(close);
  return {
    base: `http://127.0.0.1:${port}`,
    cwd,
    setCalls,
    agents,
    events,
    routes,
    setWorkingDirectoryAvailable(available: boolean): void {
      workingDirectoryAvailable = available;
    },
    emit,
    deliver,
    deliverEvent,
    close,
  };
}

function request(
  url: string,
  options: { method?: string; body?: unknown } = {},
): Promise<{ status: number; body: Record<string, unknown> }> {
  return new Promise((resolve, reject) => {
    const payload = options.body === undefined ? undefined : JSON.stringify(options.body);
    const client = http.request(
      url,
      {
        method: options.method ?? "GET",
        headers:
          payload === undefined
            ? {}
            : { "content-type": "application/json", "content-length": Buffer.byteLength(payload) },
        agent: false,
      },
      (response) => {
        const chunks: Buffer[] = [];
        response.on("data", (chunk: Buffer) => chunks.push(chunk));
        response.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8");
          let body: Record<string, unknown> = {};
          try {
            body = text === "" ? {} : (JSON.parse(text) as Record<string, unknown>);
          } catch {
            body = {};
          }
          resolve({ status: response.statusCode ?? 0, body });
        });
      },
    );
    client.on("error", reject);
    client.end(payload);
  });
}

function setBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    protocolVersion: WORKSPACE_BRIDGE_PROTOCOL_VERSION,
    source: "ca-mode",
    instanceId: "instance-1",
    bridgeGeneration: "generation-1",
    revision: 1,
    revisionIssuedAt: 1_700_000_000_000,
    ackToken: "token-1",
    resumeEpoch: 0,
    sessionId: "session-1",
    path: "/work/b",
    ...overrides,
  };
}

function fenceBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    protocolVersion: WORKSPACE_BRIDGE_PROTOCOL_VERSION,
    source: "ca-mode",
    instanceId: "instance-1",
    bridgeGeneration: "generation-1",
    revision: 1,
    revisionIssuedAt: 1_700_000_000_000,
    ackToken: "token-1",
    resumeEpoch: 0,
    sessionId: "session-1",
    ...overrides,
  };
}

describe("ca-mode workspace Host routes", () => {
  it("reads the current Session directory and moves it through the native set API", async () => {
    const h = await fixture();
    const before = await request(`${h.base}${WORKSPACE_HOST_STATUS_PATH}?sessionId=session-1`);
    expect(before.status).toBe(200);
    expect(before.body).toMatchObject({
      supported: true,
      live: true,
      sessionId: "session-1",
      cwd: "/work/a",
      external: null,
    });

    const moved = await request(`${h.base}${WORKSPACE_HOST_SET_PATH}`, {
      method: "POST",
      body: setBody(),
    });
    expect(moved.status).toBe(200);
    expect(moved.body).toMatchObject({
      ok: true,
      supported: true,
      verified: true,
      sessionId: "session-1",
      cwd: "/work/b",
      changed: true,
      external: null,
    });
    expect(h.setCalls).toEqual([{ sessionId: "session-1", path: "/work/b" }]);
    expect(h.agents.get("session-1")).toBeDefined();
    expect(h.agents.size).toBe(1);

    const after = await request(`${h.base}${WORKSPACE_HOST_STATUS_PATH}?sessionId=session-1`);
    expect(after.body).toMatchObject({ cwd: "/work/b", external: null });
  });

  it("records an external cwd change and clears it on a later bridge move", async () => {
    const h = await fixture();
    await request(`${h.base}${WORKSPACE_HOST_SET_PATH}`, { method: "POST", body: setBody() });
    h.emit("session-1", "/work/other");
    const external = await request(`${h.base}${WORKSPACE_HOST_STATUS_PATH}?sessionId=session-1`);
    expect(external.body).toMatchObject({
      cwd: "/work/other",
      external: { cwd: "/work/other" },
    });

    const withoutResume = await request(`${h.base}${WORKSPACE_HOST_SET_PATH}`, {
      method: "POST",
      body: setBody({
        path: "/work/a",
        revision: 2,
        revisionIssuedAt: 1_700_000_000_001,
      }),
    });
    expect(withoutResume.status).toBe(409);
    expect(withoutResume.body).toMatchObject({ error: "manual-override" });
    expect(h.cwd.get("session-1")).toBe("/work/other");

    const moved = await request(`${h.base}${WORKSPACE_HOST_SET_PATH}`, {
      method: "POST",
      body: setBody({
        path: "/work/a",
        revision: 3,
        revisionIssuedAt: 1_700_000_000_002,
        resumeEpoch: 1,
      }),
    });
    expect(moved.status).toBe(200);
    const cleared = await request(`${h.base}${WORKSPACE_HOST_STATUS_PATH}?sessionId=session-1`);
    expect(cleared.body).toMatchObject({ cwd: "/work/a", external: null });
  });

  it("fails closed for a missing directory without changing the Session", async () => {
    const h = await fixture();
    await request(`${h.base}${WORKSPACE_HOST_SET_PATH}`, { method: "POST", body: setBody() });
    const missing = await request(`${h.base}${WORKSPACE_HOST_SET_PATH}`, {
      method: "POST",
      body: setBody({ path: "/work/missing", revision: 2, revisionIssuedAt: 1_700_000_000_001 }),
    });
    expect(missing.status).toBe(409);
    expect(missing.body).toMatchObject({
      ok: false,
      verified: false,
      error: "not-found",
      cwd: "/work/b",
    });
    expect(h.cwd.get("session-1")).toBe("/work/b");
  });

  it("reports unsupported when the native workingDirectory service is absent", async () => {
    const h = await fixture({ withWorkingDirectory: false });
    const status = await request(`${h.base}${WORKSPACE_HOST_STATUS_PATH}?sessionId=session-1`);
    expect(status.status).toBe(200);
    expect(status.body).toMatchObject({ supported: false, live: false });
    const moved = await request(`${h.base}${WORKSPACE_HOST_SET_PATH}`, {
      method: "POST",
      body: setBody(),
    });
    expect(moved.status).toBe(501);
    expect(moved.body).toMatchObject({
      ok: false,
      supported: false,
      error: "working-directory-service-missing",
    });
  });

  it("does not move a Session that is not live", async () => {
    const h = await fixture({ withAgent: false });
    const status = await request(`${h.base}${WORKSPACE_HOST_STATUS_PATH}?sessionId=session-1`);
    expect(status.body).toMatchObject({ supported: true, live: false, cwd: null });
    const moved = await request(`${h.base}${WORKSPACE_HOST_SET_PATH}`, {
      method: "POST",
      body: setBody(),
    });
    expect(moved.status).toBe(409);
    expect(moved.body).toMatchObject({ ok: false, error: "session-not-live" });
    expect(h.setCalls).toEqual([]);
  });

  it("rejects malformed set requests and wrong methods", async () => {
    const h = await fixture();
    const wrongMethod = await request(`${h.base}${WORKSPACE_HOST_SET_PATH}`, {
      method: "GET",
    });
    expect(wrongMethod.status).toBe(405);
    const relative = await request(`${h.base}${WORKSPACE_HOST_SET_PATH}`, {
      method: "POST",
      body: setBody({ path: "relative/path" }),
    });
    expect(relative.status).toBe(400);
    const badProtocol = await request(`${h.base}${WORKSPACE_HOST_SET_PATH}`, {
      method: "POST",
      body: setBody({ protocolVersion: "9.9" }),
    });
    expect(badProtocol.status).toBe(400);
    const badSession = await request(
      `${h.base}${WORKSPACE_HOST_STATUS_PATH}?sessionId=${encodeURIComponent("bad session")}`,
    );
    expect(badSession.status).toBe(400);
  });
});

describe("ca-mode workspace Host concurrency", () => {
  it("rejects a delayed older revision after the newer revision already won", async () => {
    const h = await fixture();
    const newer = await request(`${h.base}${WORKSPACE_HOST_SET_PATH}`, {
      method: "POST",
      body: setBody({
        path: "/work/b",
        revision: 2,
        revisionIssuedAt: 1_700_000_000_001,
        ackToken: "token-2",
      }),
    });
    expect(newer.status).toBe(200);

    const delayed = await request(`${h.base}${WORKSPACE_HOST_SET_PATH}`, {
      method: "POST",
      body: setBody({
        path: "/work/a",
        revision: 1,
        revisionIssuedAt: 1_700_000_000_000,
        ackToken: "token-1",
      }),
    });
    expect(delayed.status).toBe(409);
    expect(delayed.body).toMatchObject({
      ok: false,
      error: "stale-revision",
      cwd: "/work/b",
    });
    expect(h.setCalls.map((call) => call.path)).toEqual(["/work/b"]);
    expect(h.cwd.get("session-1")).toBe("/work/b");
  });

  it("aborts an executing set and lets the newer revision produce the final directory", async () => {
    const entered = deferred();
    const release = deferred();
    let first = true;
    const h = await fixture({
      beforeSetCommit: async ({ signal }) => {
        if (!first) return;
        first = false;
        entered.resolve();
        await abortableWait(signal, release.promise);
      },
    });
    const older = request(`${h.base}${WORKSPACE_HOST_SET_PATH}`, {
      method: "POST",
      body: setBody({
        path: "/work/b",
        revision: 1,
        revisionIssuedAt: 1_700_000_000_000,
        ackToken: "token-1",
      }),
    });
    await entered.promise;
    const newer = request(`${h.base}${WORKSPACE_HOST_SET_PATH}`, {
      method: "POST",
      body: setBody({
        path: "/work/c",
        revision: 2,
        revisionIssuedAt: 1_700_000_000_001,
        ackToken: "token-2",
      }),
    });
    const [olderResult, newerResult] = await Promise.all([older, newer]);
    expect(olderResult.status).toBe(409);
    expect(olderResult.body).toMatchObject({ error: "superseded" });
    expect(newerResult.status).toBe(200);
    expect(newerResult.body).toMatchObject({ cwd: "/work/c", verified: true });
    expect(h.setCalls.map((call) => call.path)).toEqual(["/work/b", "/work/c"]);
    expect(h.cwd.get("session-1")).toBe("/work/c");
  });

  it("keeps a committed-but-unacknowledged A from overwriting the later B", async () => {
    const committed = deferred();
    const release = deferred();
    const aborted = deferred();
    let first = true;
    const h = await fixture({
      beforeSetCommit: async ({ emit, path, signal }) => {
        if (!first) return;
        first = false;
        emit(path);
        signal?.addEventListener("abort", () => aborted.resolve(), { once: true });
        committed.resolve();
        await release.promise;
      },
    });
    const older = request(`${h.base}${WORKSPACE_HOST_SET_PATH}`, {
      method: "POST",
      body: setBody({
        path: "/work/b",
        revision: 1,
        revisionIssuedAt: 1_700_000_000_000,
      }),
    });
    await committed.promise;
    const newer = request(`${h.base}${WORKSPACE_HOST_SET_PATH}`, {
      method: "POST",
      body: setBody({
        path: "/work/c",
        revision: 2,
        revisionIssuedAt: 1_700_000_000_001,
        ackToken: "token-2",
      }),
    });
    await aborted.promise;
    release.resolve();
    const [olderResult, newerResult] = await Promise.all([older, newer]);
    expect(olderResult.status).toBe(409);
    expect(olderResult.body).toMatchObject({ error: "superseded" });
    expect(newerResult.status).toBe(200);
    expect(h.cwd.get("session-1")).toBe("/work/c");
  });

  it("keeps two Sessions independent while one is blocked in set", async () => {
    const entered = deferred();
    const release = deferred();
    const h = await fixture({
      sessions: [
        ["session-1", "/work/a"],
        ["session-2", "/work/a"],
      ],
      beforeSetCommit: async ({ sessionId, signal }) => {
        if (sessionId !== "session-1") return;
        entered.resolve();
        await abortableWait(signal, release.promise);
      },
    });
    const first = request(`${h.base}${WORKSPACE_HOST_SET_PATH}`, {
      method: "POST",
      body: setBody({ path: "/work/b" }),
    });
    await entered.promise;
    const second = await request(`${h.base}${WORKSPACE_HOST_SET_PATH}`, {
      method: "POST",
      body: setBody({
        sessionId: "session-2",
        path: "/work/c",
        ackToken: "token-2",
        revisionIssuedAt: 1_700_000_000_001,
      }),
    });
    expect(second.status).toBe(200);
    expect(h.cwd.get("session-2")).toBe("/work/c");
    expect(h.cwd.get("session-1")).toBe("/work/a");
    release.resolve();
    const firstResult = await first;
    expect(firstResult.status).toBe(200);
    expect(h.cwd.get("session-1")).toBe("/work/b");
  });

  it("reports MANUAL when a user change lands while the bridge set is executing", async () => {
    const h = await fixture({
      beforeSetCommit: async ({ emit }) => {
        emit("/work/c");
      },
    });
    const result = await request(`${h.base}${WORKSPACE_HOST_SET_PATH}`, {
      method: "POST",
      body: setBody(),
    });
    expect(result.status).toBe(409);
    expect(result.body).toMatchObject({
      ok: false,
      error: "manual-override",
      cwd: "/work/c",
      external: { cwd: "/work/c" },
    });
    expect(h.cwd.get("session-1")).toBe("/work/c");
    const status = await request(`${h.base}${WORKSPACE_HOST_STATUS_PATH}?sessionId=session-1`);
    expect(status.body).toMatchObject({
      cwd: "/work/c",
      external: { cwd: "/work/c" },
    });
  });

  it("ignores duplicate and out-of-order cwd events without losing a manual change", async () => {
    const h = await fixture();
    const moved = await request(`${h.base}${WORKSPACE_HOST_SET_PATH}`, {
      method: "POST",
      body: setBody(),
    });
    expect(moved.status).toBe(200);

    h.deliver("session-1", "/work/b", 0);
    let status = await request(`${h.base}${WORKSPACE_HOST_STATUS_PATH}?sessionId=session-1`);
    expect(status.body).toMatchObject({ cwd: "/work/b", external: null });

    h.emit("session-1", "/work/a");
    status = await request(`${h.base}${WORKSPACE_HOST_STATUS_PATH}?sessionId=session-1`);
    const manualAt = (status.body.external as { at: number }).at;
    expect(status.body).toMatchObject({ cwd: "/work/a", external: { cwd: "/work/a" } });

    h.deliver("session-1", "/work/a", 1);
    h.deliver("session-1", "/work/b", 0);
    const afterStale = await request(`${h.base}${WORKSPACE_HOST_STATUS_PATH}?sessionId=session-1`);
    expect(afterStale.body).toMatchObject({
      cwd: "/work/a",
      external: { cwd: "/work/a", at: manualAt },
    });
  });

  it("does not ignore a delayed lower-sequence user event after a program event", async () => {
    const h = await fixture();
    // Native log seq 0 exists before the bridge has a target (initial cwd).
    h.emit("session-1", "/work/a");
    const moved = await request(`${h.base}${WORKSPACE_HOST_SET_PATH}`, {
      method: "POST",
      body: setBody(),
    });
    expect(moved.status).toBe(200);

    // The user's event committed before the bridge move (seq 0) but arrives
    // after it. It still represents a manual choice and must not be dropped.
    h.deliver("session-1", "/work/a", 0);
    const status = await request(`${h.base}${WORKSPACE_HOST_STATUS_PATH}?sessionId=session-1`);
    expect(status.body).toMatchObject({
      cwd: "/work/b",
      external: { cwd: "/work/a" },
    });
  });

  it("does not let an old C lifetime restore its target after bridge reload", async () => {
    const h = await fixture();
    const firstLifetime = await request(`${h.base}${WORKSPACE_HOST_SET_PATH}`, {
      method: "POST",
      body: setBody({
        bridgeGeneration: "generation-1",
        path: "/work/b",
        revision: 5,
        revisionIssuedAt: 1_700_000_000_100,
      }),
    });
    expect(firstLifetime.status).toBe(200);

    const reloaded = await request(`${h.base}${WORKSPACE_HOST_SET_PATH}`, {
      method: "POST",
      body: setBody({
        bridgeGeneration: "generation-2",
        path: "/work/c",
        revision: 1,
        revisionIssuedAt: 1_700_000_000_200,
        ackToken: "token-reloaded",
      }),
    });
    expect(reloaded.status).toBe(200);
    expect(reloaded.body).toMatchObject({ cwd: "/work/c" });

    const oldDelivery = await request(`${h.base}${WORKSPACE_HOST_SET_PATH}`, {
      method: "POST",
      body: setBody({
        bridgeGeneration: "generation-1",
        path: "/work/a",
        revision: 6,
        revisionIssuedAt: 1_700_000_000_150,
        ackToken: "token-old",
      }),
    });
    expect(oldDelivery.status).toBe(409);
    expect(oldDelivery.body).toMatchObject({ error: "stale-revision" });
    expect(h.cwd.get("session-1")).toBe("/work/c");
    expect(h.setCalls.map((call) => call.path)).toEqual(["/work/b", "/work/c"]);
  });

  it("preserves MANUAL across a C lifetime reset and requires an explicit follow epoch", async () => {
    const h = await fixture();
    await request(`${h.base}${WORKSPACE_HOST_SET_PATH}`, {
      method: "POST",
      body: setBody({ bridgeGeneration: "generation-1" }),
    });
    h.emit("session-1", "/work/other");

    const automaticRetry = await request(`${h.base}${WORKSPACE_HOST_SET_PATH}`, {
      method: "POST",
      body: setBody({
        bridgeGeneration: "generation-2",
        path: "/work/b",
        revision: 1,
        revisionIssuedAt: 1_700_000_000_200,
        ackToken: "token-reloaded",
        resumeEpoch: 0,
      }),
    });
    expect(automaticRetry.status).toBe(409);
    expect(automaticRetry.body).toMatchObject({
      error: "manual-override",
      cwd: "/work/other",
    });
    expect(h.cwd.get("session-1")).toBe("/work/other");

    const explicitFollow = await request(`${h.base}${WORKSPACE_HOST_SET_PATH}`, {
      method: "POST",
      body: setBody({
        bridgeGeneration: "generation-2",
        path: "/work/b",
        revision: 2,
        revisionIssuedAt: 1_700_000_000_201,
        ackToken: "token-follow",
        resumeEpoch: 1,
      }),
    });
    expect(explicitFollow.status).toBe(200);
    expect(explicitFollow.body).toMatchObject({ cwd: "/work/b", external: null });
    expect(h.cwd.get("session-1")).toBe("/work/b");
  });

  it.skipIf(process.platform !== "win32")(
    "attributes a native event to the bridge when C sends a junction alias",
    async () => {
      const tempRoot = mkdtempSync(path.join(os.tmpdir(), "ca-mode-alias-"));
      const real = path.join(tempRoot, "real");
      const alias = path.join(tempRoot, "alias");
      mkdirSync(real, { recursive: true });
      symlinkSync(real, alias, "junction");
      cleanups.push(async () => {
        rmSync(tempRoot, { recursive: true, force: true });
      });
      const h = await fixture({
        sessions: [["session-1", real]],
        directories: [real],
        resolvePath: (value) => (value === alias ? real : value),
      });
      const moved = await request(`${h.base}${WORKSPACE_HOST_SET_PATH}`, {
        method: "POST",
        body: setBody({
          path: alias,
          revisionIssuedAt: 1_700_000_000_001,
        }),
      });
      expect(moved.status).toBe(200);
      expect(moved.body).toMatchObject({
        ok: true,
        cwd: real,
        external: null,
      });
      const status = await request(`${h.base}${WORKSPACE_HOST_STATUS_PATH}?sessionId=session-1`);
      expect(status.body).toMatchObject({ cwd: real, external: null });
    },
  );
});

describe("ca-mode workspace Host revision fencing", () => {
  it("fences an executing set when C becomes UNBOUND", async () => {
    const entered = deferred();
    const release = deferred();
    const h = await fixture({
      beforeSetCommit: async ({ path, signal }) => {
        if (path !== "/work/b") return;
        entered.resolve();
        await abortableWait(signal, release.promise);
      },
    });
    const older = request(`${h.base}${WORKSPACE_HOST_SET_PATH}`, {
      method: "POST",
      body: setBody({
        path: "/work/b",
        revision: 1,
        revisionIssuedAt: 1_700_000_000_000,
        ackToken: "token-1",
      }),
    });
    await entered.promise;

    const fence = await request(`${h.base}${WORKSPACE_HOST_FENCE_PATH}`, {
      method: "POST",
      body: fenceBody({
        revision: 2,
        revisionIssuedAt: 1_700_000_000_001,
        ackToken: "token-2",
      }),
    });
    expect(fence.status).toBe(200);
    release.resolve();
    const olderResult = await older;
    expect(olderResult.status).toBe(409);
    expect(olderResult.body).toMatchObject({ ok: false, error: "superseded" });
    expect(h.cwd.get("session-1")).toBe("/work/a");
    expect(h.setCalls.map((call) => call.path)).toEqual(["/work/b"]);
    const status = await request(`${h.base}${WORKSPACE_HOST_STATUS_PATH}?sessionId=session-1`);
    expect(status.body).toMatchObject({ cwd: "/work/a", external: null });
  });

  it("restores the pre-set directory if a fenced set already committed", async () => {
    const committed = deferred();
    const release = deferred();
    let first = true;
    const h = await fixture({
      beforeSetCommit: async ({ path, emit }) => {
        if (path !== "/work/b" || !first) return;
        first = false;
        emit(path);
        committed.resolve();
        await release.promise;
      },
    });
    const older = request(`${h.base}${WORKSPACE_HOST_SET_PATH}`, {
      method: "POST",
      body: setBody({
        path: "/work/b",
        revision: 1,
        revisionIssuedAt: 1_700_000_000_000,
        ackToken: "token-1",
      }),
    });
    await committed.promise;
    expect(h.cwd.get("session-1")).toBe("/work/b");

    const fence = await request(`${h.base}${WORKSPACE_HOST_FENCE_PATH}`, {
      method: "POST",
      body: fenceBody({
        revision: 2,
        revisionIssuedAt: 1_700_000_000_001,
        ackToken: "token-2",
      }),
    });
    expect(fence.status).toBe(200);
    release.resolve();
    const olderResult = await older;
    expect(olderResult.status).toBe(409);
    expect(olderResult.body).toMatchObject({ ok: false, error: "superseded" });
    expect(h.cwd.get("session-1")).toBe("/work/a");
    expect(h.setCalls.map((call) => call.path)).toEqual(["/work/b", "/work/a"]);
    const status = await request(`${h.base}${WORKSPACE_HOST_STATUS_PATH}?sessionId=session-1`);
    expect(status.body).toMatchObject({ cwd: "/work/a", external: null });
  });

  it("preserves the current directory when a fence arrives after the set completed", async () => {
    const h = await fixture();
    const moved = await request(`${h.base}${WORKSPACE_HOST_SET_PATH}`, {
      method: "POST",
      body: setBody({ path: "/work/b" }),
    });
    expect(moved.status).toBe(200);

    const fence = await request(`${h.base}${WORKSPACE_HOST_FENCE_PATH}`, {
      method: "POST",
      body: fenceBody({
        revision: 2,
        revisionIssuedAt: 1_700_000_000_001,
        ackToken: "token-2",
      }),
    });
    expect(fence.status).toBe(200);
    expect(h.cwd.get("session-1")).toBe("/work/b");
    expect(h.setCalls.map((call) => call.path)).toEqual(["/work/b"]);
  });

  it("rejects an old fence after a newer revision already won", async () => {
    const h = await fixture();
    const moved = await request(`${h.base}${WORKSPACE_HOST_SET_PATH}`, {
      method: "POST",
      body: setBody({
        path: "/work/c",
        revision: 2,
        revisionIssuedAt: 1_700_000_000_001,
        ackToken: "token-2",
      }),
    });
    expect(moved.status).toBe(200);
    const staleFence = await request(`${h.base}${WORKSPACE_HOST_FENCE_PATH}`, {
      method: "POST",
      body: fenceBody(),
    });
    expect(staleFence.status).toBe(409);
    expect(staleFence.body).toMatchObject({
      ok: false,
      error: "stale-revision",
      latest: {
        instanceId: "instance-1",
        bridgeGeneration: "generation-1",
        revision: 2,
        revisionIssuedAt: 1_700_000_000_001,
        ackToken: "token-2",
        kind: "set",
        fenceScope: null,
      },
    });
    expect(h.cwd.get("session-1")).toBe("/work/c");
  });

  it("lets a session-switch fence cancel a same-revision set and apply again on return", async () => {
    const entered = deferred();
    const release = deferred();
    const aborted = deferred();
    const h = await fixture({
      beforeSetCommit: async ({ path, signal }) => {
        if (path !== "/work/b") return;
        signal?.addEventListener("abort", () => aborted.resolve(), { once: true });
        entered.resolve();
        await abortableWait(signal, release.promise);
      },
    });
    const older = request(`${h.base}${WORKSPACE_HOST_SET_PATH}`, {
      method: "POST",
      body: setBody({ path: "/work/b" }),
    });
    await entered.promise;

    const pendingFence = request(`${h.base}${WORKSPACE_HOST_FENCE_PATH}`, {
      method: "POST",
      body: fenceBody({ purpose: "session-switch" }),
    });
    await aborted.promise;
    release.resolve();
    const [fence, olderResult] = await Promise.all([pendingFence, older]);
    expect(fence.status).toBe(200);
    expect(fence.body).toMatchObject({
      ok: true,
      supported: true,
      sessionId: "session-1",
      instanceId: "instance-1",
      bridgeGeneration: "generation-1",
      revision: 1,
      revisionIssuedAt: 1_700_000_000_000,
      ackToken: "token-1",
    });
    expect(olderResult.status).toBe(409);
    expect(olderResult.body).toMatchObject({ ok: false, error: "superseded" });
    expect(h.cwd.get("session-1")).toBe("/work/a");
    expect(h.setCalls.map((call) => call.path)).toEqual(["/work/b"]);

    const again = await request(`${h.base}${WORKSPACE_HOST_SET_PATH}`, {
      method: "POST",
      body: setBody({ path: "/work/b" }),
    });
    expect(again.status).toBe(200);
    expect(h.cwd.get("session-1")).toBe("/work/b");
    expect(h.setCalls.map((call) => call.path)).toEqual(["/work/b", "/work/b"]);
  });

  it("lets a same-revision state fence cancel an executing set", async () => {
    const entered = deferred();
    const release = deferred();
    const h = await fixture({
      beforeSetCommit: async ({ path, signal }) => {
        if (path !== "/work/b") return;
        entered.resolve();
        await abortableWait(signal, release.promise);
      },
    });
    const pending = request(`${h.base}${WORKSPACE_HOST_SET_PATH}`, {
      method: "POST",
      body: setBody({ path: "/work/b" }),
    });
    await entered.promise;

    const fence = await request(`${h.base}${WORKSPACE_HOST_FENCE_PATH}`, {
      method: "POST",
      body: fenceBody(),
    });
    expect(fence.status).toBe(200);
    expect(fence.body).toMatchObject({
      ok: true,
      supported: true,
      sessionId: "session-1",
      revision: 1,
      ackToken: "token-1",
    });
    release.resolve();
    const result = await pending;
    expect(result.status).toBe(409);
    expect(result.body).toMatchObject({ ok: false, error: "superseded" });
    expect(h.cwd.get("session-1")).toBe("/work/a");
    expect(h.setCalls.map((call) => call.path)).toEqual(["/work/b"]);
  });

  it("lets a same-revision state fence settle a manual change and reject a stale set retry", async () => {
    const h = await fixture();
    const moved = await request(`${h.base}${WORKSPACE_HOST_SET_PATH}`, {
      method: "POST",
      body: setBody({ path: "/work/b" }),
    });
    expect(moved.status).toBe(200);
    expect(h.cwd.get("session-1")).toBe("/work/b");

    h.emit("session-1", "/work/a");
    const fence = await request(`${h.base}${WORKSPACE_HOST_FENCE_PATH}`, {
      method: "POST",
      body: fenceBody(),
    });
    expect(fence.status).toBe(200);
    expect(fence.body).toMatchObject({
      ok: true,
      sessionId: "session-1",
      revision: 1,
      ackToken: "token-1",
    });
    expect(h.cwd.get("session-1")).toBe("/work/a");

    const staleRetry = await request(`${h.base}${WORKSPACE_HOST_SET_PATH}`, {
      method: "POST",
      body: setBody({ path: "/work/b" }),
    });
    expect(staleRetry.status).toBe(409);
    expect(staleRetry.body).toMatchObject({ ok: false, error: "revision-conflict" });
    expect(h.cwd.get("session-1")).toBe("/work/a");

    const resumed = await request(`${h.base}${WORKSPACE_HOST_SET_PATH}`, {
      method: "POST",
      body: setBody({
        path: "/work/b",
        revision: 2,
        revisionIssuedAt: 1_700_000_000_001,
        ackToken: "token-2",
        resumeEpoch: 1,
      }),
    });
    expect(resumed.status).toBe(200);
    expect(h.cwd.get("session-1")).toBe("/work/b");
  });
});

describe("ca-mode workspace Host program-event attribution", () => {
  it("ignores a delayed old bridge-owned event while a newer set is executing", async () => {
    const entered = deferred();
    const release = deferred();
    const h = await fixture({
      deliverSetEvents: (_sessionId, path) => path !== "/work/b",
      beforeSetCommit: async ({ path, signal }) => {
        if (path !== "/work/c") return;
        entered.resolve();
        await abortableWait(signal, release.promise);
      },
    });
    const first = await request(`${h.base}${WORKSPACE_HOST_SET_PATH}`, {
      method: "POST",
      body: setBody({
        path: "/work/b",
        revision: 1,
        revisionIssuedAt: 1_700_000_000_000,
        ackToken: "token-1",
      }),
    });
    expect(first.status).toBe(200);
    const oldEvent = h.events.get("session-1")?.find((event) => event.data.cwd === "/work/b");
    expect(oldEvent).toBeDefined();

    const second = request(`${h.base}${WORKSPACE_HOST_SET_PATH}`, {
      method: "POST",
      body: setBody({
        path: "/work/c",
        revision: 2,
        revisionIssuedAt: 1_700_000_000_001,
        ackToken: "token-2",
      }),
    });
    await entered.promise;
    h.deliverEvent("session-1", oldEvent as FakeEvent);
    h.deliverEvent("session-1", oldEvent as FakeEvent);
    release.resolve();
    const secondResult = await second;
    expect(secondResult.status).toBe(200);
    expect(secondResult.body).toMatchObject({ ok: true, cwd: "/work/c", verified: true });
    const status = await request(`${h.base}${WORKSPACE_HOST_STATUS_PATH}?sessionId=session-1`);
    expect(status.body).toMatchObject({ cwd: "/work/c", external: null });
  });

  it("still reports a real external event to a path used by an earlier bridge set", async () => {
    const h = await fixture();
    const first = await request(`${h.base}${WORKSPACE_HOST_SET_PATH}`, {
      method: "POST",
      body: setBody({
        path: "/work/b",
        revision: 1,
        revisionIssuedAt: 1_700_000_000_000,
        ackToken: "token-1",
      }),
    });
    expect(first.status).toBe(200);
    const second = await request(`${h.base}${WORKSPACE_HOST_SET_PATH}`, {
      method: "POST",
      body: setBody({
        path: "/work/c",
        revision: 2,
        revisionIssuedAt: 1_700_000_000_001,
        ackToken: "token-2",
      }),
    });
    expect(second.status).toBe(200);

    // The user returns to B after the bridge has moved on to C. This is a new
    // event with a new seq, so the old B bridge sequence must not hide it.
    h.emit("session-1", "/work/b");
    const status = await request(`${h.base}${WORKSPACE_HOST_STATUS_PATH}?sessionId=session-1`);
    expect(status.body).toMatchObject({
      cwd: "/work/b",
      external: { cwd: "/work/b" },
    });
  });

  it("ignores a delayed program event but keeps a concurrent user switch as MANUAL", async () => {
    const entered = deferred();
    const release = deferred();
    const h = await fixture({
      deliverSetEvents: (_sessionId, path) => path !== "/work/b",
      beforeSetCommit: async ({ path, signal }) => {
        if (path !== "/work/c") return;
        entered.resolve();
        await abortableWait(signal, release.promise);
      },
    });
    const first = await request(`${h.base}${WORKSPACE_HOST_SET_PATH}`, {
      method: "POST",
      body: setBody({
        path: "/work/b",
        revision: 1,
        revisionIssuedAt: 1_700_000_000_000,
        ackToken: "token-1",
      }),
    });
    expect(first.status).toBe(200);
    const oldEvent = h.events.get("session-1")?.find((event) => event.data.cwd === "/work/b");
    const second = request(`${h.base}${WORKSPACE_HOST_SET_PATH}`, {
      method: "POST",
      body: setBody({
        path: "/work/c",
        revision: 2,
        revisionIssuedAt: 1_700_000_000_001,
        ackToken: "token-2",
      }),
    });
    await entered.promise;
    h.deliverEvent("session-1", oldEvent as FakeEvent);
    h.emit("session-1", "/work/other");
    release.resolve();
    const secondResult = await second;
    expect(secondResult.status).toBe(409);
    expect(secondResult.body).toMatchObject({
      ok: false,
      error: "manual-override",
      cwd: "/work/other",
      external: { cwd: "/work/other" },
    });
    expect(h.cwd.get("session-1")).toBe("/work/other");
  });
});

describe("F08 closed Session fencing", () => {
  const sessions: ReadonlyArray<readonly [string, string]> = [
    ["session-a", "/work/a"],
    ["session-b", "/work/a"],
  ];
  const setFor = (sessionId: string, overrides: Record<string, unknown> = {}) =>
    setBody({ sessionId, ...overrides });
  const fenceFor = (sessionId: string, overrides: Record<string, unknown> = {}) =>
    fenceBody({ sessionId, purpose: "session-switch", ...overrides });

  it("fences a live A before switching and keeps its directory while B syncs", async () => {
    const h = await fixture({ sessions });
    const moved = await request(`${h.base}${WORKSPACE_HOST_SET_PATH}`, {
      method: "POST",
      body: setFor("session-a", { path: "/work/b" }),
    });
    expect(moved.status).toBe(200);

    const fence = await request(`${h.base}${WORKSPACE_HOST_FENCE_PATH}`, {
      method: "POST",
      body: fenceFor("session-a", {
        revision: 2,
        revisionIssuedAt: 1_700_000_000_001,
        ackToken: "token-2",
      }),
    });
    expect(fence.status).toBe(200);
    expect(fence.body).toMatchObject({
      ok: true,
      supported: true,
      sessionId: "session-a",
      instanceId: "instance-1",
      bridgeGeneration: "generation-1",
      revision: 2,
      revisionIssuedAt: 1_700_000_000_001,
      ackToken: "token-2",
    });

    const b = await request(`${h.base}${WORKSPACE_HOST_SET_PATH}`, {
      method: "POST",
      body: setFor("session-b", {
        path: "/work/c",
        revision: 2,
        revisionIssuedAt: 1_700_000_000_002,
        ackToken: "token-2",
      }),
    });
    expect(b.status).toBe(200);
    expect(h.cwd.get("session-a")).toBe("/work/b");
    expect(h.cwd.get("session-b")).toBe("/work/c");
  });

  it("drains a live A's executing set before confirming the session-switch fence", async () => {
    const entered = deferred();
    const release = deferred();
    const aborted = deferred();
    const h = await fixture({
      sessions,
      beforeSetCommit: async ({ sessionId, path, signal }) => {
        if (sessionId !== "session-a" || path !== "/work/b") return;
        signal?.addEventListener("abort", () => aborted.resolve(), { once: true });
        entered.resolve();
        await release.promise;
      },
    });
    const pendingSet = request(`${h.base}${WORKSPACE_HOST_SET_PATH}`, {
      method: "POST",
      body: setFor("session-a", { path: "/work/b" }),
    });
    await entered.promise;
    const pendingFence = request(`${h.base}${WORKSPACE_HOST_FENCE_PATH}`, {
      method: "POST",
      body: fenceFor("session-a", {
        revision: 2,
        revisionIssuedAt: 1_700_000_000_001,
        ackToken: "token-2",
      }),
    });
    await aborted.promise;
    release.resolve();
    const first = await Promise.race([
      pendingSet.then(() => "set"),
      pendingFence.then(() => "fence"),
    ]);
    expect(first).toBe("set");
    const [setResult, fenceResult] = await Promise.all([pendingSet, pendingFence]);
    expect(setResult.status).toBe(409);
    expect(setResult.body).toMatchObject({ ok: false, error: "superseded" });
    expect(fenceResult.status).toBe(200);
    expect(fenceResult.body).toMatchObject({
      ok: true,
      supported: true,
      sessionId: "session-a",
      revision: 2,
      ackToken: "token-2",
    });
    expect(h.cwd.get("session-a")).toBe("/work/a");
    expect(h.setCalls).toEqual([{ sessionId: "session-a", path: "/work/b" }]);
  });

  it("settles a closed Session fence with full identity when no set is active", async () => {
    const h = await fixture({ sessions });
    const moved = await request(`${h.base}${WORKSPACE_HOST_SET_PATH}`, {
      method: "POST",
      body: setFor("session-a", { path: "/work/b" }),
    });
    expect(moved.status).toBe(200);
    h.agents.delete("session-a");

    const fence = await request(`${h.base}${WORKSPACE_HOST_FENCE_PATH}`, {
      method: "POST",
      body: fenceFor("session-a", {
        revision: 2,
        revisionIssuedAt: 1_700_000_000_001,
        ackToken: "token-2",
      }),
    });
    expect(fence.status).toBe(200);
    expect(fence.body).toMatchObject({
      ok: true,
      supported: true,
      settled: true,
      sessionId: "session-a",
      cwd: null,
      instanceId: "instance-1",
      bridgeGeneration: "generation-1",
      revision: 2,
      revisionIssuedAt: 1_700_000_000_001,
      ackToken: "token-2",
    });
    expect(h.cwd.get("session-a")).toBe("/work/b");

    const stale = await request(`${h.base}${WORKSPACE_HOST_FENCE_PATH}`, {
      method: "POST",
      body: fenceFor("session-a", { revision: 1, ackToken: "token-1" }),
    });
    expect(stale.status).toBe(409);
    expect(stale.body).toMatchObject({
      ok: false,
      error: "stale-revision",
      latest: {
        revision: 2,
        revisionIssuedAt: 1_700_000_000_001,
        ackToken: "token-2",
        kind: "fence",
        fenceScope: "session-switch",
      },
    });

    const b = await request(`${h.base}${WORKSPACE_HOST_SET_PATH}`, {
      method: "POST",
      body: setFor("session-b", {
        path: "/work/c",
        revision: 2,
        revisionIssuedAt: 1_700_000_000_002,
        ackToken: "token-2",
      }),
    });
    expect(b.status).toBe(200);
    expect(h.cwd.get("session-a")).toBe("/work/b");
    expect(h.cwd.get("session-b")).toBe("/work/c");
  });

  it("aborts and drains an executing set before settling a closed Session fence", async () => {
    const entered = deferred();
    const release = deferred();
    const aborted = deferred();
    const h = await fixture({
      sessions,
      beforeSetCommit: async ({ sessionId, path, signal }) => {
        if (sessionId !== "session-a" || path !== "/work/b") return;
        signal?.addEventListener("abort", () => aborted.resolve(), { once: true });
        entered.resolve();
        // Deliberately do not observe the abort: the fence must wait for the
        // native call itself to finish before it can claim a safe settlement.
        await release.promise;
      },
    });
    const pendingSet = request(`${h.base}${WORKSPACE_HOST_SET_PATH}`, {
      method: "POST",
      body: setFor("session-a", { path: "/work/b" }),
    });
    await entered.promise;
    h.agents.delete("session-a");

    const pendingFence = request(`${h.base}${WORKSPACE_HOST_FENCE_PATH}`, {
      method: "POST",
      body: fenceFor("session-a", {
        revision: 2,
        revisionIssuedAt: 1_700_000_000_001,
        ackToken: "token-2",
      }),
    });
    await aborted.promise;
    release.resolve();
    const first = await Promise.race([
      pendingSet.then(() => "set"),
      pendingFence.then(() => "fence"),
    ]);
    expect(first).toBe("set");
    const [setResult, fenceResult] = await Promise.all([pendingSet, pendingFence]);
    expect(setResult.status).toBe(409);
    expect(setResult.body).toMatchObject({ ok: false, error: "superseded" });
    expect(fenceResult.status).toBe(200);
    expect(fenceResult.body).toMatchObject({
      ok: true,
      supported: true,
      settled: true,
      sessionId: "session-a",
      revision: 2,
      ackToken: "token-2",
    });
    expect(h.cwd.get("session-a")).toBe("/work/a");
    expect(h.setCalls).toEqual([{ sessionId: "session-a", path: "/work/b" }]);
  });

  it("restores a committed set after a closed Session is fenced before B syncs", async () => {
    const committed = deferred();
    const release = deferred();
    const aborted = deferred();
    let firstSet = true;
    const h = await fixture({
      sessions,
      beforeSetCommit: async ({ sessionId, path, emit, signal }) => {
        if (sessionId !== "session-a" || path !== "/work/b" || !firstSet) return;
        firstSet = false;
        signal?.addEventListener("abort", () => aborted.resolve(), { once: true });
        emit(path);
        committed.resolve();
        // The response is still blocked after the native commit.
        await release.promise;
      },
    });
    const pendingSet = request(`${h.base}${WORKSPACE_HOST_SET_PATH}`, {
      method: "POST",
      body: setFor("session-a", { path: "/work/b" }),
    });
    await committed.promise;
    expect(h.cwd.get("session-a")).toBe("/work/b");
    h.agents.delete("session-a");

    const pendingFence = request(`${h.base}${WORKSPACE_HOST_FENCE_PATH}`, {
      method: "POST",
      body: fenceFor("session-a", {
        revision: 2,
        revisionIssuedAt: 1_700_000_000_001,
        ackToken: "token-2",
      }),
    });
    await aborted.promise;
    release.resolve();
    const first = await Promise.race([
      pendingSet.then(() => "set"),
      pendingFence.then(() => "fence"),
    ]);
    expect(first).toBe("set");
    const [setResult, fenceResult] = await Promise.all([pendingSet, pendingFence]);
    expect(setResult.status).toBe(409);
    expect(setResult.body).toMatchObject({ ok: false, error: "superseded" });
    expect(fenceResult.status).toBe(200);
    expect(fenceResult.body).toMatchObject({
      ok: true,
      supported: true,
      settled: true,
      sessionId: "session-a",
      revision: 2,
      ackToken: "token-2",
    });
    expect(h.cwd.get("session-a")).toBe("/work/a");

    const b = await request(`${h.base}${WORKSPACE_HOST_SET_PATH}`, {
      method: "POST",
      body: setFor("session-b", {
        path: "/work/c",
        revision: 2,
        revisionIssuedAt: 1_700_000_000_002,
        ackToken: "token-2",
      }),
    });
    expect(b.status).toBe(200);
    expect(h.cwd.get("session-b")).toBe("/work/c");

    // A closed Session cannot modify its directory again through a late retry.
    const lateRetry = await request(`${h.base}${WORKSPACE_HOST_SET_PATH}`, {
      method: "POST",
      body: setFor("session-a", {
        path: "/work/c",
        revision: 3,
        revisionIssuedAt: 1_700_000_000_003,
        ackToken: "token-3",
      }),
    });
    expect(lateRetry.status).toBe(409);
    expect(lateRetry.body).toMatchObject({ ok: false, error: "session-not-live" });
    expect(h.cwd.get("session-a")).toBe("/work/a");
    expect(h.setCalls).toEqual([
      { sessionId: "session-a", path: "/work/b" },
      { sessionId: "session-a", path: "/work/a" },
      { sessionId: "session-b", path: "/work/c" },
    ]);
  });
});

describe("F09 Host unsupported fence settlement", () => {
  it("returns a settled 501 with full identity and advances the fence without the native service", async () => {
    const h = await fixture({ withWorkingDirectory: false });
    const fence = await request(`${h.base}${WORKSPACE_HOST_FENCE_PATH}`, {
      method: "POST",
      body: fenceBody({
        revision: 2,
        revisionIssuedAt: 1_700_000_000_001,
        ackToken: "token-2",
      }),
    });
    expect(fence.status).toBe(501);
    expect(fence.body).toMatchObject({
      ok: false,
      supported: false,
      settled: true,
      sessionId: "session-1",
      cwd: null,
      instanceId: "instance-1",
      bridgeGeneration: "generation-1",
      revision: 2,
      revisionIssuedAt: 1_700_000_000_001,
      ackToken: "token-2",
      error: "working-directory-service-missing",
      reason: "dsh-working-directory-unsupported",
    });
    expect(h.setCalls).toEqual([]);

    const stale = await request(`${h.base}${WORKSPACE_HOST_FENCE_PATH}`, {
      method: "POST",
      body: fenceBody({ revision: 1, ackToken: "token-1" }),
    });
    expect(stale.status).toBe(409);
    expect(stale.body).toMatchObject({
      ok: false,
      error: "stale-revision",
      latest: {
        revision: 2,
        revisionIssuedAt: 1_700_000_000_001,
        ackToken: "token-2",
        kind: "fence",
        fenceScope: "state",
      },
    });
  });

  it("drains an outstanding set before answering an unsupported fence", async () => {
    const entered = deferred();
    const release = deferred();
    const aborted = deferred();
    const h = await fixture({
      beforeSetCommit: async ({ sessionId, path, signal }) => {
        if (sessionId !== "session-1" || path !== "/work/b") return;
        signal?.addEventListener("abort", () => aborted.resolve(), { once: true });
        entered.resolve();
        // This native call ignores the abort: the fence may not claim that no
        // old operation remains until the call has actually finished.
        await release.promise;
      },
    });
    const pendingSet = request(`${h.base}${WORKSPACE_HOST_SET_PATH}`, {
      method: "POST",
      body: setBody(),
    });
    await entered.promise;
    h.setWorkingDirectoryAvailable(false);

    const pendingFence = request(`${h.base}${WORKSPACE_HOST_FENCE_PATH}`, {
      method: "POST",
      body: fenceBody({
        revision: 2,
        revisionIssuedAt: 1_700_000_000_001,
        ackToken: "token-2",
      }),
    });
    await aborted.promise;
    release.resolve();
    const first = await Promise.race([
      pendingSet.then(() => "set"),
      pendingFence.then(() => "fence"),
    ]);
    expect(first).toBe("set");
    const [setResult, fenceResult] = await Promise.all([pendingSet, pendingFence]);
    expect(setResult.status).toBe(409);
    expect(setResult.body).toMatchObject({ ok: false, error: "superseded" });
    expect(fenceResult.status).toBe(501);
    expect(fenceResult.body).toMatchObject({
      ok: false,
      supported: false,
      settled: true,
      sessionId: "session-1",
      revision: 2,
      ackToken: "token-2",
    });
    expect(h.cwd.get("session-1")).toBe("/work/a");
  });
});

describe("ca-mode acceptance-only native cwd seam", () => {
  const pathName = "/__skill-studio/ca/acceptance/native-working-directory";

  it("is absent unless the explicit environment flag is set", async () => {
    const previous = process.env.SSN_C3_ACCEPTANCE_NATIVE_CWD;
    delete process.env.SSN_C3_ACCEPTANCE_NATIVE_CWD;
    try {
      const h = await fixture();
      expect(h.routes.has(pathName)).toBe(false);
    } finally {
      if (previous === undefined) delete process.env.SSN_C3_ACCEPTANCE_NATIVE_CWD;
      else process.env.SSN_C3_ACCEPTANCE_NATIVE_CWD = previous;
    }
  });

  it("calls the native service outside the bridge and is detected as MANUAL", async () => {
    const previous = process.env.SSN_C3_ACCEPTANCE_NATIVE_CWD;
    process.env.SSN_C3_ACCEPTANCE_NATIVE_CWD = "1";
    let h: HostFixture;
    try {
      h = await fixture();
    } finally {
      if (previous === undefined) delete process.env.SSN_C3_ACCEPTANCE_NATIVE_CWD;
      else process.env.SSN_C3_ACCEPTANCE_NATIVE_CWD = previous;
    }
    expect(h.routes.has(pathName)).toBe(true);
    await request(`${h.base}${WORKSPACE_HOST_SET_PATH}`, {
      method: "POST",
      body: setBody({ path: "/work/b" }),
    });
    const native = await request(`${h.base}${pathName}`, {
      method: "POST",
      body: { sessionId: "session-1", path: "/work/c" },
    });
    expect(native.status).toBe(200);
    expect(native.body).toMatchObject({ ok: true, sessionId: "session-1", cwd: "/work/c" });
    expect(h.setCalls.map((call) => call.path)).toEqual(["/work/b", "/work/c"]);
    const status = await request(`${h.base}${WORKSPACE_HOST_STATUS_PATH}?sessionId=session-1`);
    expect(status.body).toMatchObject({
      cwd: "/work/c",
      external: { cwd: "/work/c" },
    });
  });
});

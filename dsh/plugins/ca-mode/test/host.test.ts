/**
 * Host-half tests for the ca-mode workspace bridge.
 *
 * A real loopback HTTP server dispatches into the two routes the plugin
 * registers. The workingDirectory service is a fake that records every native
 * `set` call, so these tests prove the bridge calls that API, reads the result
 * back, refuses missing directories and never creates a Session.
 */

import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import {
  WORKSPACE_BRIDGE_PROTOCOL_VERSION,
  WORKSPACE_HOST_SET_PATH,
  WORKSPACE_HOST_STATUS_PATH,
} from "../src/contract.js";
import { apply } from "../src/index.js";

interface FakeAgent {
  readonly id: string;
  readonly session: { readonly id: string };
}

interface HostFixture {
  readonly base: string;
  readonly cwd: Map<string, string>;
  readonly setCalls: Array<{ readonly sessionId: string; readonly path: string }>;
  readonly agents: Map<string, FakeAgent>;
  readonly routes: Map<string, (req: http.IncomingMessage, res: http.ServerResponse) => unknown>;
  emit(sessionId: string, cwd: string, type?: string): void;
  close(): Promise<void>;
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

async function fixture(
  options: { withWorkingDirectory?: boolean; withAgent?: boolean } = {},
): Promise<HostFixture> {
  const routes = new Map<
    string,
    (req: http.IncomingMessage, res: http.ServerResponse) => unknown
  >();
  const listeners = new Map<string, (...args: unknown[]) => void>();
  const cwd = new Map<string, string>([["session-1", "/work/a"]]);
  const setCalls: Array<{ sessionId: string; path: string }> = [];
  const directories = new Set(["/work/a", "/work/b"]);
  const agent: FakeAgent = { id: "session-1", session: { id: "session-1" } };
  const agents = new Map<string, FakeAgent>(
    options.withAgent === false ? [] : [["session-1", agent]],
  );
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
          async set(target: FakeAgent, path: string, _signal?: AbortSignal): Promise<string> {
            setCalls.push({ sessionId: target.id, path });
            // Emit the same session event a real DSH set would append, while the
            // bridge still marks this Session as its own pending move.
            listeners.get("session/event")?.(target.session, {
              type: "workspace-root/change",
              data: { cwd: path },
            });
            if (path === "") throw errorWithCode("empty", "WORKING_DIRECTORY_INVALID");
            if (path === "/unavailable") {
              throw errorWithCode("unavailable", "WORKING_DIRECTORY_UNAVAILABLE");
            }
            if (!directories.has(path)) {
              throw errorWithCode("missing", "WORKING_DIRECTORY_NOT_FOUND");
            }
            cwd.set(target.id, path);
            return path;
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
      if (name === "workingDirectory") return workingDirectory as T;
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
    routes,
    emit(sessionId: string, nextCwd: string, type = "workspace-root/change") {
      const target = agents.get(sessionId);
      if (target === undefined) return;
      cwd.set(sessionId, nextCwd);
      listeners.get("session/event")?.(target.session, { type, data: { cwd: nextCwd } });
    },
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
    revision: 1,
    ackToken: "token-1",
    resumeEpoch: 0,
    sessionId: "session-1",
    path: "/work/b",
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

    const moved = await request(`${h.base}${WORKSPACE_HOST_SET_PATH}`, {
      method: "POST",
      body: setBody({ path: "/work/a" }),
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
      body: setBody({ path: "/work/missing" }),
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

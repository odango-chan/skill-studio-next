import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  SHARED_HOST_SHUTDOWN_ENV,
  SHARED_HOST_SHUTDOWN_HEADER,
  SHARED_HOST_SHUTDOWN_PATH,
} from "../src/contract.js";
import { apply } from "../src/index.js";

const originalToken = process.env[SHARED_HOST_SHUTDOWN_ENV];
const cleanups: Array<() => Promise<void> | void> = [];

afterEach(async () => {
  if (originalToken === undefined) delete process.env[SHARED_HOST_SHUTDOWN_ENV];
  else process.env[SHARED_HOST_SHUTDOWN_ENV] = originalToken;
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

interface ShutdownFixture {
  base: string;
  appExit: ReturnType<typeof vi.fn>;
  routes: Map<string, (req: http.IncomingMessage, res: http.ServerResponse) => unknown>;
  guards: Array<(execution: unknown) => string | undefined>;
  close(): Promise<void>;
}

async function makeFixture(
  options: { withAppExit?: boolean; cwd?: string } = {},
): Promise<ShutdownFixture> {
  const routes = new Map<
    string,
    (req: http.IncomingMessage, res: http.ServerResponse) => unknown
  >();
  const appExit = vi.fn();
  const guards: Array<(execution: unknown) => string | undefined> = [];
  const webServer = {
    register(route: {
      path: string;
      handler: (req: http.IncomingMessage, res: http.ServerResponse) => unknown;
    }): () => void {
      routes.set(route.path, route.handler);
      return () => routes.delete(route.path);
    },
  };
  const ctx = {
    get<T>(name: string): T | undefined {
      if (name === "webServer") return webServer as T;
      if (name === "appExit" && options.withAppExit !== false) return appExit as T;
      if (name === "tools") {
        return {
          guard(guard: (execution: unknown) => string | undefined): () => void {
            guards.push(guard);
            return () => {
              const index = guards.indexOf(guard);
              if (index >= 0) guards.splice(index, 1);
            };
          },
        } as T;
      }
      if (name === "workingDirectory" && options.cwd !== undefined) {
        return { get: () => options.cwd } as T;
      }
      return undefined;
    },
    effect(fn: () => (() => void) | undefined): () => void {
      return fn() ?? (() => {});
    },
  };
  apply(ctx as never);
  const server = http.createServer((req, res) => {
    const pathname = new URL(req.url ?? "/", "http://ca-mode.invalid").pathname;
    const handler = routes.get(pathname);
    if (handler === undefined) {
      res.writeHead(404);
      res.end();
      return;
    }
    void Promise.resolve(handler(req, res));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const close = async (): Promise<void> => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  };
  cleanups.push(close);
  return {
    base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    appExit,
    routes,
    guards,
    close,
  };
}

describe("CA Mode shared-host graceful shutdown route", () => {
  it("is absent unless the supervisor token was injected", async () => {
    delete process.env[SHARED_HOST_SHUTDOWN_ENV];
    const fixture = await makeFixture();
    expect(fixture.routes.has(SHARED_HOST_SHUTDOWN_PATH)).toBe(false);
  });

  it("requires POST, the normal Host session, and the process-lifetime token", async () => {
    const token = "a".repeat(64);
    process.env[SHARED_HOST_SHUTDOWN_ENV] = token;
    const fixture = await makeFixture();
    expect(fixture.routes.has(SHARED_HOST_SHUTDOWN_PATH)).toBe(true);

    const get = await fetch(`${fixture.base}${SHARED_HOST_SHUTDOWN_PATH}`, {
      method: "GET",
      headers: { [SHARED_HOST_SHUTDOWN_HEADER]: token },
    });
    expect(get.status).toBe(405);

    const missing = await fetch(`${fixture.base}${SHARED_HOST_SHUTDOWN_PATH}`, {
      method: "POST",
    });
    expect(missing.status).toBe(403);
    expect(fixture.appExit).not.toHaveBeenCalled();

    const wrong = await fetch(`${fixture.base}${SHARED_HOST_SHUTDOWN_PATH}`, {
      method: "POST",
      headers: { [SHARED_HOST_SHUTDOWN_HEADER]: "b".repeat(64) },
    });
    expect(wrong.status).toBe(403);
    expect(fixture.appExit).not.toHaveBeenCalled();

    const accepted = await fetch(`${fixture.base}${SHARED_HOST_SHUTDOWN_PATH}`, {
      method: "POST",
      headers: { [SHARED_HOST_SHUTDOWN_HEADER]: token },
    });
    expect(accepted.status).toBe(202);
    expect(await accepted.json()).toEqual({ ok: true, accepted: true });
    await new Promise((resolve) => setTimeout(resolve, 80));
    expect(fixture.appExit).toHaveBeenCalledTimes(1);
    expect(fixture.appExit).toHaveBeenCalledWith(0);
  });

  it("does not register when the Host exposes no appExit service", async () => {
    process.env[SHARED_HOST_SHUTDOWN_ENV] = "c".repeat(64);
    const fixture = await makeFixture({ withAppExit: false });
    expect(fixture.routes.has(SHARED_HOST_SHUTDOWN_PATH)).toBe(false);
  });

  it("guards file-tool reads and writes to the calling Session's Workspace", async () => {
    process.env[SHARED_HOST_SHUTDOWN_ENV] = "d".repeat(64);
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "ssn-ca-mode-guard-"));
    cleanups.push(() => fs.rmSync(root, { recursive: true, force: true }));
    const workspace = path.join(root, "workspace");
    const outside = path.join(root, "outside");
    fs.mkdirSync(workspace, { recursive: true });
    fs.mkdirSync(outside, { recursive: true });
    fs.writeFileSync(path.join(workspace, "inside.txt"), "inside\n");
    fs.writeFileSync(path.join(outside, "outside.txt"), "outside\n");
    const fixture = await makeFixture({ cwd: workspace });
    const guard = fixture.guards[0];
    expect(guard).toBeTypeOf("function");
    const agent = { session: { id: "session-1" } };

    expect(
      guard?.({ name: "read", arguments: { file_path: "inside.txt" }, agent }),
    ).toBeUndefined();
    expect(
      guard?.({
        name: "read",
        arguments: { file_path: path.join(outside, "outside.txt") },
        agent,
      }),
    ).toContain("Shared Host file isolation");
    expect(
      guard?.({
        name: "write",
        arguments: { file_path: "../outside/written.txt", content: "must not write" },
        agent,
      }),
    ).toContain("Shared Host file isolation");
    expect(
      guard?.({
        name: "apply_patch",
        arguments: {
          input: "*** Begin Patch\n*** Add File: inside-new.txt\n+ok\n*** End Patch",
        },
        agent,
      }),
    ).toBeUndefined();
    expect(
      guard?.({
        name: "apply_patch",
        arguments: {
          input: `*** Begin Patch\n*** Delete File: ${path.join(outside, "outside.txt")}\n*** End Patch`,
        },
        agent,
      }),
    ).toContain("Shared Host file isolation");
    expect(
      guard?.({
        name: "glob",
        arguments: { pattern: "**/*.txt", path: outside },
        agent,
      }),
    ).toContain("Shared Host file isolation");
    expect(
      guard?.({
        name: "grep",
        arguments: { pattern: "outside", path: "inside.txt" },
        agent,
      }),
    ).toBeUndefined();
    expect(
      guard?.({ name: "bash", arguments: { command: "echo ignored" }, agent }),
    ).toBeUndefined();
  });
});

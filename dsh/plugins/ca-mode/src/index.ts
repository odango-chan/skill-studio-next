/**
 * Host half of the SKILL Studio CA Mode workspace bridge.
 *
 * It owns the DSH-side half of C3: two authenticated same-origin routes let the
 * packaged browser half (loaded by `dsh.client`) read the current Session's
 * working directory and move it with the native `ctx.workingDirectory.set`
 * API. The native API is the only implementation of a directory move here; this
 * plugin never edits the Session log, creates a Session, copies files or opens a
 * second port.
 *
 * `ctx.workingDirectory` and `ctx.agents` are read optionally so a DSH build
 * without the native service still mounts this row and can answer the bridge
 * with an explicit `unsupported` result instead of silently disappearing.
 */

import { isAbsolute } from "node:path";
import {
  WORKSPACE_BRIDGE_PROTOCOL_VERSION,
  WORKSPACE_HOST_SET_PATH,
  WORKSPACE_HOST_STATUS_PATH,
} from "./contract.js";

/** Cordis waits for the Host web server so both routes can be registered. */
export const inject = ["webServer"];

interface IncomingRequest {
  readonly method?: string;
  readonly url?: string;
  on(event: string, listener: (...args: unknown[]) => void): unknown;
  destroy?(): void;
}

interface OutgoingResponse {
  writeHead(status: number, headers?: Record<string, string>): unknown;
  end(body?: string): unknown;
  readonly writableEnded?: boolean;
  on(event: string, listener: (...args: unknown[]) => void): unknown;
  off?(event: string, listener: (...args: unknown[]) => void): unknown;
  once?(event: string, listener: (...args: unknown[]) => void): unknown;
}

interface WebRoute {
  readonly kind: "exact" | "prefix";
  readonly path: string;
  readonly handler: (
    req: IncomingRequest,
    res: OutgoingResponse,
    peer?: unknown,
  ) => void | Promise<void>;
  readonly auth?: "anonymous" | "required" | "deny";
}

interface WebServerService {
  register(route: WebRoute): () => void;
}

interface AgentLike {
  readonly id: string;
  readonly session: unknown;
}

interface AgentsService {
  get(id: string): AgentLike | undefined;
}

interface WorkingDirectoryService {
  get(session: unknown): string;
  set(agent: AgentLike, path: string, signal?: AbortSignal): Promise<string>;
}

interface HostContext {
  get?<T>(name: string): T | undefined;
  effect(fn: () => (() => void) | undefined, label: string): void;
  on?(event: string, listener: (...args: unknown[]) => void): unknown;
  logger?: { warn?(...args: unknown[]): void };
}

interface HostSetRequest {
  readonly protocolVersion?: unknown;
  readonly source?: unknown;
  readonly instanceId?: unknown;
  readonly revision?: unknown;
  readonly ackToken?: unknown;
  readonly resumeEpoch?: unknown;
  readonly sessionId?: unknown;
  readonly path?: unknown;
}

/** A per-Session bridge target and the last non-bridge change observed. */
interface BridgeTarget {
  readonly cwd: string;
  readonly revision: number | null;
}

interface ExternalChange {
  readonly cwd: string;
  readonly at: number;
}

const MAX_BODY_BYTES = 64 * 1024;

function hasControlCharacter(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
}

/** Mount both routes and the cwd-change observation. */
export function apply(ctx: HostContext): void {
  const get = <T>(name: string): T | undefined =>
    typeof ctx.get === "function" ? ctx.get<T>(name) : undefined;
  const webServer = get<WebServerService>("webServer");
  if (webServer === undefined) return;
  const targets = new Map<string, BridgeTarget>();
  const external = new Map<string, ExternalChange>();
  const pending = new Set<string>();

  const onSessionEvent = (session: unknown, event: unknown): void => {
    if (typeof session !== "object" || session === null) return;
    const id = (session as { id?: unknown }).id;
    if (typeof id !== "string" || id === "") return;
    if (typeof event !== "object" || event === null) return;
    const candidate = event as { type?: unknown; data?: { cwd?: unknown } };
    if (
      candidate.type !== "workspace-root/change" &&
      candidate.type !== "working-directory/change"
    ) {
      return;
    }
    const cwd = candidate.data?.cwd;
    if (typeof cwd !== "string" || cwd === "") return;
    // A workingDirectory.set performed by this bridge is not a manual change.
    if (pending.has(id)) return;
    const target = targets.get(id);
    if (target !== undefined && !samePath(target.cwd, cwd)) {
      external.set(id, { cwd, at: Date.now() });
    }
  };

  ctx.effect(() => {
    if (typeof ctx.on !== "function") return () => {};
    const off = ctx.on("session/event", onSessionEvent);
    return () => {
      if (typeof off === "function") off();
    };
  }, "ca-mode: workspace cwd-change observation");

  const services = (): {
    agents: AgentsService | undefined;
    workingDirectory: WorkingDirectoryService | undefined;
  } => ({
    agents: get<AgentsService>("agents"),
    workingDirectory: get<WorkingDirectoryService>("workingDirectory"),
  });

  const statusHandler = (req: IncomingRequest, res: OutgoingResponse): void => {
    const sessionId = queryParameter(req.url, "sessionId");
    if (!isSessionId(sessionId)) {
      writeJson(res, 400, {
        supported: true,
        live: false,
        sessionId: typeof sessionId === "string" ? sessionId : "",
        cwd: null,
        external: null,
        error: "invalid-session-id",
      });
      return;
    }
    const { agents, workingDirectory } = services();
    if (agents === undefined || workingDirectory === undefined) {
      writeJson(res, 200, {
        supported: false,
        live: false,
        sessionId,
        cwd: null,
        external: null,
      });
      return;
    }
    const agent = agents.get(sessionId);
    if (agent === undefined) {
      writeJson(res, 200, {
        supported: true,
        live: false,
        sessionId,
        cwd: null,
        external: null,
      });
      return;
    }
    let cwd: string;
    try {
      cwd = workingDirectory.get(agent.session);
    } catch {
      writeJson(res, 500, {
        supported: true,
        live: true,
        sessionId,
        cwd: null,
        external: null,
        error: "working-directory-read-failed",
      });
      return;
    }
    const target = targets.get(sessionId);
    let observed = external.get(sessionId) ?? null;
    if (target !== undefined && !samePath(target.cwd, cwd)) {
      if (observed === null || !samePath(observed.cwd, cwd)) {
        observed = { cwd, at: Date.now() };
        external.set(sessionId, observed);
      }
    } else if (target !== undefined) {
      // The Session is back on the bridge target; no manual mismatch remains.
      observed = null;
      external.delete(sessionId);
    }
    writeJson(res, 200, {
      supported: true,
      live: true,
      sessionId,
      cwd,
      external: observed,
    });
  };

  const setHandler = async (req: IncomingRequest, res: OutgoingResponse): Promise<void> => {
    if (req.method !== "POST") {
      writeJson(res, 405, {
        ok: false,
        supported: true,
        sessionId: "",
        cwd: null,
        changed: false,
        verified: false,
        error: "method-not-allowed",
        reason: null,
        external: null,
      });
      return;
    }
    const body = await readJsonBody(req);
    if (!body.ok) {
      writeJson(res, body.status, {
        ok: false,
        supported: true,
        sessionId: "",
        cwd: null,
        changed: false,
        verified: false,
        error: body.error,
        reason: null,
        external: null,
      });
      return;
    }
    if (body.value === null || typeof body.value !== "object" || Array.isArray(body.value)) {
      writeJson(res, 400, {
        ok: false,
        supported: true,
        sessionId: "",
        cwd: null,
        changed: false,
        verified: false,
        error: "invalid-body",
        reason: null,
        external: null,
      });
      return;
    }
    const request = body.value as HostSetRequest;
    if (request.protocolVersion !== WORKSPACE_BRIDGE_PROTOCOL_VERSION) {
      writeJson(res, 400, {
        ok: false,
        supported: true,
        sessionId: typeof request.sessionId === "string" ? request.sessionId : "",
        cwd: null,
        changed: false,
        verified: false,
        error: "unsupported-protocol",
        reason: null,
        external: null,
      });
      return;
    }
    const sessionId = request.sessionId;
    const path = request.path;
    if (!isSessionId(sessionId) || !isSafeAbsolutePath(path)) {
      writeJson(res, 400, {
        ok: false,
        supported: true,
        sessionId: typeof sessionId === "string" ? sessionId : "",
        cwd: null,
        changed: false,
        verified: false,
        error: "invalid-request",
        reason: null,
        external: null,
      });
      return;
    }
    const revision = typeof request.revision === "number" ? request.revision : null;
    const { agents, workingDirectory } = services();
    if (agents === undefined || workingDirectory === undefined) {
      writeJson(res, 501, {
        ok: false,
        supported: false,
        sessionId,
        cwd: null,
        changed: false,
        verified: false,
        error: "working-directory-service-missing",
        reason: "dsh-working-directory-unsupported",
        external: null,
      });
      return;
    }
    const agent = agents.get(sessionId);
    if (agent === undefined) {
      writeJson(res, 409, {
        ok: false,
        supported: true,
        sessionId,
        cwd: null,
        changed: false,
        verified: false,
        error: "session-not-live",
        reason: "session-not-live",
        external: null,
      });
      return;
    }
    const abort = new AbortController();
    const onClose = (): void => {
      if (!res.writableEnded) abort.abort();
    };
    res.on("close", onClose);
    pending.add(sessionId);
    let before: string | null = null;
    try {
      before = workingDirectory.get(agent.session);
      const cwd = await workingDirectory.set(agent, path, abort.signal);
      const observed = workingDirectory.get(agent.session);
      if (typeof observed !== "string" || observed === "" || observed !== cwd) {
        writeJson(res, 500, {
          ok: false,
          supported: true,
          sessionId,
          cwd: typeof observed === "string" ? observed : null,
          changed: false,
          verified: false,
          error: "read-back-mismatch",
          reason: "read-back-mismatch",
          external: external.get(sessionId) ?? null,
        });
        return;
      }
      targets.set(sessionId, { cwd, revision });
      external.delete(sessionId);
      writeJson(res, 200, {
        ok: true,
        supported: true,
        sessionId,
        cwd,
        changed: before === null || !samePath(before, cwd),
        verified: true,
        error: null,
        reason: null,
        external: null,
      });
    } catch (error) {
      const code =
        typeof error === "object" && error !== null && "code" in error
          ? String((error as { code?: unknown }).code)
          : "";
      const mapped = mapWorkingDirectoryError(code);
      let current: string | null = null;
      try {
        current = workingDirectory.get(agent.session);
      } catch {
        current = null;
      }
      ctx.logger?.warn?.("ca-mode: workspace set failed", mapped.error, sessionId);
      writeJson(res, mapped.status, {
        ok: false,
        supported: mapped.supported,
        sessionId,
        cwd: current,
        changed: false,
        verified: false,
        error: mapped.error,
        reason: code === "" ? null : code,
        external: external.get(sessionId) ?? null,
      });
    } finally {
      pending.delete(sessionId);
      if (typeof res.off === "function") res.off("close", onClose);
    }
  };

  ctx.effect(() => {
    const disposeStatus = webServer.register({
      kind: "exact",
      path: WORKSPACE_HOST_STATUS_PATH,
      handler: statusHandler,
      auth: "required",
    });
    const disposeSet = webServer.register({
      kind: "exact",
      path: WORKSPACE_HOST_SET_PATH,
      handler: setHandler,
      auth: "required",
    });
    return () => {
      disposeStatus();
      disposeSet();
    };
  }, "ca-mode: workspace routes");
}

function mapWorkingDirectoryError(code: string): {
  readonly status: number;
  readonly supported: boolean;
  readonly error: string;
} {
  if (code === "WORKING_DIRECTORY_NOT_FOUND") {
    return { status: 409, supported: true, error: "not-found" };
  }
  if (code === "WORKING_DIRECTORY_INVALID") {
    return { status: 400, supported: true, error: "invalid-path" };
  }
  if (code === "WORKING_DIRECTORY_UNAVAILABLE") {
    return { status: 503, supported: true, error: "working-directory-unavailable" };
  }
  return { status: 500, supported: true, error: "set-failed" };
}

function isSessionId(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= 128 &&
    !/\s/u.test(value) &&
    !hasControlCharacter(value)
  );
}

function isSafeAbsolutePath(value: unknown): value is string {
  if (typeof value !== "string" || value === "" || value.length > 4096) return false;
  if (hasControlCharacter(value)) return false;
  return isAbsolute(value);
}

function samePath(left: string, right: string): boolean {
  const normalize = (value: string): string => value.replaceAll("\\", "/").replace(/\/+$/u, "");
  const a = normalize(left);
  const b = normalize(right);
  if (a === b) return true;
  const windowsPath = /^[A-Za-z]:\//u.test(a) || /^[A-Za-z]:\//u.test(b);
  return windowsPath && a.toLowerCase() === b.toLowerCase();
}

function queryParameter(rawUrl: string | undefined, name: string): string | null {
  try {
    return new URL(rawUrl ?? "/", "http://ca-mode.invalid").searchParams.get(name);
  } catch {
    return null;
  }
}

function writeJson(res: OutgoingResponse, status: number, body: unknown): void {
  if (res.writableEnded) return;
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  res.end(JSON.stringify(body));
}

type ReadBodyResult =
  | { readonly ok: true; readonly value: unknown }
  | { readonly ok: false; readonly status: number; readonly error: string };

function readJsonBody(req: IncomingRequest): Promise<ReadBodyResult> {
  return new Promise((resolve) => {
    const chunks: string[] = [];
    let size = 0;
    let settled = false;
    const finish = (result: ReadBodyResult): void => {
      if (settled) return;
      settled = true;
      resolve(result);
    };
    req.on("data", (chunk: unknown) => {
      if (settled) return;
      const text =
        typeof chunk === "string" ? chunk : Buffer.from(chunk as Uint8Array).toString("utf8");
      size += Buffer.byteLength(text, "utf8");
      if (size > MAX_BODY_BYTES) {
        finish({ ok: false, status: 413, error: "body-too-large" });
        try {
          req.destroy?.();
        } catch {
          // already closed
        }
        return;
      }
      chunks.push(text);
    });
    req.on("end", () => {
      if (settled) return;
      try {
        finish({ ok: true, value: JSON.parse(chunks.join("")) as unknown });
      } catch {
        finish({ ok: false, status: 400, error: "invalid-json" });
      }
    });
    req.on("error", () => {
      if (!settled) finish({ ok: false, status: 400, error: "read-failed" });
    });
  });
}

export default { inject, apply };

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
import { WORKSPACE_BRIDGE_PROTOCOL_VERSION, WORKSPACE_HOST_SET_PATH, WORKSPACE_HOST_STATUS_PATH, } from "./contract.js";
/** Cordis waits for the Host web server so both routes can be registered. */
export const inject = ["webServer"];
const MAX_BODY_BYTES = 64 * 1024;
function hasControlCharacter(value) {
    for (let index = 0; index < value.length; index += 1) {
        const code = value.charCodeAt(index);
        if (code < 0x20 || code === 0x7f)
            return true;
    }
    return false;
}
/** Mount both routes and the cwd-change observation. */
export function apply(ctx) {
    const get = (name) => typeof ctx.get === "function" ? ctx.get(name) : undefined;
    const webServer = get("webServer");
    if (webServer === undefined)
        return;
    const targets = new Map();
    const external = new Map();
    const pending = new Set();
    const onSessionEvent = (session, event) => {
        if (typeof session !== "object" || session === null)
            return;
        const id = session.id;
        if (typeof id !== "string" || id === "")
            return;
        if (typeof event !== "object" || event === null)
            return;
        const candidate = event;
        if (candidate.type !== "workspace-root/change" &&
            candidate.type !== "working-directory/change") {
            return;
        }
        const cwd = candidate.data?.cwd;
        if (typeof cwd !== "string" || cwd === "")
            return;
        // A workingDirectory.set performed by this bridge is not a manual change.
        if (pending.has(id))
            return;
        const target = targets.get(id);
        if (target !== undefined && !samePath(target.cwd, cwd)) {
            external.set(id, { cwd, at: Date.now() });
        }
    };
    ctx.effect(() => {
        if (typeof ctx.on !== "function")
            return () => { };
        const off = ctx.on("session/event", onSessionEvent);
        return () => {
            if (typeof off === "function")
                off();
        };
    }, "ca-mode: workspace cwd-change observation");
    const services = () => ({
        agents: get("agents"),
        workingDirectory: get("workingDirectory"),
    });
    const statusHandler = (req, res) => {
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
        let cwd;
        try {
            cwd = workingDirectory.get(agent.session);
        }
        catch {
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
        }
        else if (target !== undefined) {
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
    const setHandler = async (req, res) => {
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
        const request = body.value;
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
        const onClose = () => {
            if (!res.writableEnded)
                abort.abort();
        };
        res.on("close", onClose);
        pending.add(sessionId);
        let before = null;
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
        }
        catch (error) {
            const code = typeof error === "object" && error !== null && "code" in error
                ? String(error.code)
                : "";
            const mapped = mapWorkingDirectoryError(code);
            let current = null;
            try {
                current = workingDirectory.get(agent.session);
            }
            catch {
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
        }
        finally {
            pending.delete(sessionId);
            if (typeof res.off === "function")
                res.off("close", onClose);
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
function mapWorkingDirectoryError(code) {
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
function isSessionId(value) {
    return (typeof value === "string" &&
        value.length > 0 &&
        value.length <= 128 &&
        !/\s/u.test(value) &&
        !hasControlCharacter(value));
}
function isSafeAbsolutePath(value) {
    if (typeof value !== "string" || value === "" || value.length > 4096)
        return false;
    if (hasControlCharacter(value))
        return false;
    return isAbsolute(value);
}
function samePath(left, right) {
    const normalize = (value) => value.replaceAll("\\", "/").replace(/\/+$/u, "");
    const a = normalize(left);
    const b = normalize(right);
    if (a === b)
        return true;
    const windowsPath = /^[A-Za-z]:\//u.test(a) || /^[A-Za-z]:\//u.test(b);
    return windowsPath && a.toLowerCase() === b.toLowerCase();
}
function queryParameter(rawUrl, name) {
    try {
        return new URL(rawUrl ?? "/", "http://ca-mode.invalid").searchParams.get(name);
    }
    catch {
        return null;
    }
}
function writeJson(res, status, body) {
    if (res.writableEnded)
        return;
    res.writeHead(status, {
        "content-type": "application/json; charset=utf-8",
        "cache-control": "no-store",
    });
    res.end(JSON.stringify(body));
}
function readJsonBody(req) {
    return new Promise((resolve) => {
        const chunks = [];
        let size = 0;
        let settled = false;
        const finish = (result) => {
            if (settled)
                return;
            settled = true;
            resolve(result);
        };
        req.on("data", (chunk) => {
            if (settled)
                return;
            const text = typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8");
            size += Buffer.byteLength(text, "utf8");
            if (size > MAX_BODY_BYTES) {
                finish({ ok: false, status: 413, error: "body-too-large" });
                try {
                    req.destroy?.();
                }
                catch {
                    // already closed
                }
                return;
            }
            chunks.push(text);
        });
        req.on("end", () => {
            if (settled)
                return;
            try {
                finish({ ok: true, value: JSON.parse(chunks.join("")) });
            }
            catch {
                finish({ ok: false, status: 400, error: "invalid-json" });
            }
        });
        req.on("error", () => {
            if (!settled)
                finish({ ok: false, status: 400, error: "read-failed" });
        });
    });
}
export default { inject, apply };

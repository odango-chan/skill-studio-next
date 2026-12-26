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

import { timingSafeEqual } from "node:crypto";
import { realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, relative, resolve, sep } from "node:path";
import {
  type HostFenceStamp,
  SHARED_HOST_SHUTDOWN_ENV,
  SHARED_HOST_SHUTDOWN_HEADER,
  SHARED_HOST_SHUTDOWN_PATH,
  WORKSPACE_ACK_SOURCE,
  WORKSPACE_BRIDGE_PROTOCOL_VERSION,
  WORKSPACE_HOST_FENCE_PATH,
  WORKSPACE_HOST_SET_PATH,
  WORKSPACE_HOST_STATUS_PATH,
  type WorkspaceFencePurpose,
} from "./contract.js";

/**
 * The Host web server serves the routes; the tools registry is needed for the
 * shared-Host monotonic file-tool guard. Both are present in the shipped Web
 * composition this bundle targets.
 */
export const inject = ["webServer", "tools"];

interface IncomingRequest {
  readonly method?: string;
  readonly url?: string;
  readonly headers?: Record<string, string | string[] | undefined>;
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
  list?(): readonly AgentLike[];
}

interface WorkingDirectoryService {
  get(session: unknown): string;
  set(agent: AgentLike, path: string, signal?: AbortSignal): Promise<string>;
}

interface ToolExecutionLike {
  readonly name?: unknown;
  readonly arguments?: unknown;
  readonly agent?: { readonly session?: unknown };
}

interface ToolsService {
  guard(guard: (execution: ToolExecutionLike) => string | undefined): () => void;
}

const SHARED_HOST_FILE_TOOLS = new Set([
  "read",
  "read_image",
  "write",
  "edit",
  "apply_patch",
  "glob",
  "grep",
]);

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
  readonly bridgeGeneration?: unknown;
  readonly revision?: unknown;
  readonly revisionIssuedAt?: unknown;
  readonly ackToken?: unknown;
  readonly resumeEpoch?: unknown;
  readonly sessionId?: unknown;
  readonly path?: unknown;
}

interface HostFenceRequest {
  readonly protocolVersion?: unknown;
  readonly source?: unknown;
  readonly instanceId?: unknown;
  readonly bridgeGeneration?: unknown;
  readonly revision?: unknown;
  readonly revisionIssuedAt?: unknown;
  readonly ackToken?: unknown;
  readonly resumeEpoch?: unknown;
  readonly sessionId?: unknown;
  readonly purpose?: unknown;
}

/** A per-Session bridge target and the last non-bridge change observed. */
interface BridgeTarget {
  readonly cwd: string;
  readonly revision: number | null;
}

interface ExternalChange {
  readonly cwd: string;
  readonly at: number;
  readonly seq: number | null;
  readonly bridgeGeneration: string | null;
  readonly revisionIssuedAt: number;
  readonly resumeEpoch: number;
}

interface RequestStamp {
  readonly bridgeGeneration: string;
  readonly instanceId: string;
  readonly revision: number;
  readonly revisionIssuedAt: number;
  readonly ackToken: string;
  readonly resumeEpoch: number;
  /** `set` asks for a directory; `fence` only invalidates older work. */
  readonly kind: "set" | "fence";
  /**
   * A session-switch fence may cancel a set issued for the same C revision.
   * It does not let arbitrary fences/sets bypass the revision ordering.
   */
  readonly fenceScope: WorkspaceFencePurpose | null;
  readonly path: string | null;
}

interface ActiveProgramChange {
  readonly stamp: RequestStamp;
  readonly target: string;
  readonly controller: AbortController;
  readonly externalBefore: ExternalChange | null;
  /** Directory before this set; a fence may need to restore it. */
  readonly before: string | null;
  /** Set while a compensating restore is being written. */
  restoreTarget: string | null;
  abortReason: "superseded" | "fenced" | "manual" | "client-closed" | null;
}

interface SessionState {
  target: BridgeTarget | null;
  external: ExternalChange | null;
  latest: RequestStamp | null;
  lastEventSeq: number | null;
  active: ActiveProgramChange | null;
  /** Exact Session event seqs appended by the bridge's own native sets. */
  readonly programEventSeqs: Set<number>;
  /** Highest C resume epoch at which a manual change was observed. */
  manualEpoch: number;
  /** Serializes every workingDirectory.set for this Session. */
  tail: Promise<void>;
}

const MAX_BODY_BYTES = 64 * 1024;
/**
 * Acceptance-only seam enabled by the explicit environment flag. It calls the
 * native workingDirectory service outside the bridge's request coordination,
 * so the real DSH event/read-back path can be exercised as an external move.
 * The normal product route is never registered without the flag.
 */
const ACCEPTANCE_NATIVE_CWD_PATH = "/__skill-studio/ca/acceptance/native-working-directory";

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
  const sessions = new Map<string, SessionState>();

  const sessionState = (id: string): SessionState => {
    const existing = sessions.get(id);
    if (existing !== undefined) return existing;
    const created: SessionState = {
      target: null,
      external: null,
      latest: null,
      lastEventSeq: null,
      active: null,
      programEventSeqs: new Set<number>(),
      manualEpoch: 0,
      tail: Promise.resolve(),
    };
    sessions.set(id, created);
    return created;
  };

  const publicExternal = (
    change: ExternalChange | null,
  ): {
    readonly cwd: string;
    readonly at: number;
  } | null => (change === null ? null : { cwd: change.cwd, at: change.at });

  const rememberExternal = (
    state: SessionState,
    cwd: string,
    seq: number | null,
    at: number,
  ): ExternalChange => {
    const previous = state.external;
    if (seq === null && previous !== null && samePath(previous.cwd, cwd)) return previous;
    const epoch = Math.max(
      state.manualEpoch,
      state.latest?.resumeEpoch ?? 0,
      state.active?.stamp.resumeEpoch ?? 0,
    );
    state.manualEpoch = epoch;
    const next: ExternalChange = {
      cwd,
      at,
      seq,
      bridgeGeneration:
        state.latest?.bridgeGeneration ?? state.active?.stamp.bridgeGeneration ?? null,
      revisionIssuedAt: state.latest?.revisionIssuedAt ?? state.active?.stamp.revisionIssuedAt ?? 0,
      resumeEpoch: epoch,
    };
    state.external = next;
    return next;
  };

  const abortActive = (state: SessionState, reason: ActiveProgramChange["abortReason"]): void => {
    const active = state.active;
    if (active === null || active.controller.signal.aborted) return;
    active.abortReason = reason;
    active.controller.abort();
  };

  const activeOwns = (active: ActiveProgramChange | null, cwd: string): boolean => {
    if (active === null) return false;
    if (samePath(active.target, cwd)) return true;
    return active.restoreTarget !== null && samePath(active.restoreTarget, cwd);
  };

  /**
   * Associate the Session event appended by our own `workingDirectory.set` with
   * that RequestStamp. The Session log is the durable record: DSH's
   * `session/event` is a post-commit notification, but a notification can be
   * observed after a later request has already started (or duplicated), so the
   * exact `seq` is recorded from the log rather than inferred from the cwd.
   */
  const recordProgramEvents = async (
    session: unknown,
    state: SessionState,
    expectedCwd: string,
    fromSeq: number | null,
  ): Promise<void> => {
    if (fromSeq === null) return;
    const toSeq = sessionSeq(session);
    if (toSeq === null || toSeq <= fromSeq) return;
    const events = await readSessionEvents(session, fromSeq, toSeq);
    for (const event of events) {
      if (!isCwdEvent(event)) continue;
      if (typeof event.seq !== "number" || !samePath(event.data.cwd, expectedCwd)) continue;
      state.programEventSeqs.add(event.seq);
    }
  };

  /**
   * A fence means the current C revision intentionally has no target. If the
   * older set committed before it noticed the fence, restore the directory that
   * existed before that set. Never overwrite a real manual change.
   */
  const restoreAfterFence = async (
    state: SessionState,
    agent: AgentLike,
    workingDirectory: WorkingDirectoryService,
    active: ActiveProgramChange,
  ): Promise<"restored" | "preserved" | "manual" | "failed"> => {
    if (state.latest?.kind !== "fence") return "preserved";
    if (active.before === null) return "preserved";
    const current = currentCwd(workingDirectory, agent);
    if (current === null) return "failed";
    if (samePath(current, active.before)) return "preserved";
    if (state.external !== active.externalBefore) return "manual";
    if (!samePath(current, active.target)) {
      // Something other than our stale set owns the directory; do not restore.
      return "manual";
    }
    const restoreSeq = sessionSeq(agent.session);
    active.restoreTarget = active.before;
    try {
      await workingDirectory.set(agent, active.before);
      await recordProgramEvents(agent.session, state, active.before, restoreSeq);
      const restored = currentCwd(workingDirectory, agent);
      if (restored !== null && samePath(restored, active.before)) return "restored";
      ctx.logger?.warn?.("ca-mode: workspace fence restore read-back mismatch", agent.id);
      return "failed";
    } catch {
      ctx.logger?.warn?.("ca-mode: workspace fence restore failed", agent.id);
      return "failed";
    } finally {
      active.restoreTarget = null;
    }
  };

  const enqueue = <T>(state: SessionState, task: () => Promise<T>): Promise<T> => {
    const run = state.tail.then(task, task);
    state.tail = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  };

  const isCurrent = (state: SessionState, stamp: RequestStamp): boolean =>
    state.latest !== null && sameRequest(state.latest, stamp);

  const currentCwd = (
    workingDirectory: WorkingDirectoryService,
    agent: AgentLike,
  ): string | null => {
    try {
      return workingDirectory.get(agent.session);
    } catch {
      return null;
    }
  };

  const onSessionEvent = (session: unknown, event: unknown): void => {
    if (typeof session !== "object" || session === null) return;
    const id = (session as { id?: unknown }).id;
    if (typeof id !== "string" || id === "") return;
    if (typeof event !== "object" || event === null) return;
    const candidate = event as {
      type?: unknown;
      data?: { cwd?: unknown };
      seq?: unknown;
      time?: unknown;
    };
    if (
      candidate.type !== "workspace-root/change" &&
      candidate.type !== "working-directory/change"
    ) {
      return;
    }
    const cwd = candidate.data?.cwd;
    if (typeof cwd !== "string" || cwd === "") return;
    const state = sessionState(id);
    const seq =
      typeof candidate.seq === "number" && Number.isInteger(candidate.seq) && candidate.seq >= 0
        ? candidate.seq
        : null;
    if (seq !== null) {
      // Session event seq is the native log position. A duplicate of the same
      // event is ignored. A delayed older event is still classified: it can
      // reveal a user change that occurred before a later bridge event and was
      // overwritten by it, which must become MANUAL rather than a false SYNCED.
      if (state.lastEventSeq !== null && seq === state.lastEventSeq) return;
      if (state.lastEventSeq === null || seq > state.lastEventSeq) {
        state.lastEventSeq = seq;
      }
      if (state.programEventSeqs.has(seq)) return;
    }
    const at =
      typeof candidate.time === "number" && Number.isFinite(candidate.time)
        ? candidate.time
        : Date.now();
    const active = state.active;
    if (active !== null && activeOwns(active, cwd)) {
      // This is the event appended by our own workingDirectory.set.
      if (seq !== null) state.programEventSeqs.add(seq);
      return;
    }
    if (active !== null) {
      // A directory the bridge did not ask for landed while its set was in
      // flight. It is a user choice (or an unattributable concurrent change):
      // record it and abort the queued native set before it can overwrite it.
      rememberExternal(state, cwd, seq, at);
      abortActive(state, "manual");
      return;
    }
    const target = state.target;
    if (target !== null && !samePath(target.cwd, cwd)) {
      rememberExternal(state, cwd, seq, at);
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
    const cwd = currentCwd(workingDirectory, agent);
    if (cwd === null) {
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
    const state = sessionState(sessionId);
    const target = state.target;
    const active = state.active;
    if (target !== null && !samePath(target.cwd, cwd) && !activeOwns(active, cwd)) {
      if (state.external === null || !samePath(state.external.cwd, cwd)) {
        rememberExternal(state, cwd, null, Date.now());
      }
      if (active !== null) abortActive(state, "manual");
    }
    writeJson(res, 200, {
      supported: true,
      live: true,
      sessionId,
      cwd,
      external: publicExternal(state.external),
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
    const instanceId = request.instanceId;
    const bridgeGeneration = request.bridgeGeneration;
    const revision = request.revision;
    const revisionIssuedAt = request.revisionIssuedAt;
    const ackToken = request.ackToken;
    const resumeEpoch = request.resumeEpoch;
    if (
      !isSessionId(sessionId) ||
      !isSafeAbsolutePath(path) ||
      request.source !== WORKSPACE_ACK_SOURCE ||
      !isBoundedText(instanceId, 128) ||
      !isBoundedText(bridgeGeneration, 128) ||
      !isNonNegativeInteger(revision) ||
      !isNonNegativeInteger(revisionIssuedAt) ||
      !isBoundedText(ackToken, 128) ||
      !isNonNegativeInteger(resumeEpoch)
    ) {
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
    const state = sessionState(sessionId);
    const stamp: RequestStamp = {
      bridgeGeneration,
      instanceId,
      revision,
      revisionIssuedAt,
      ackToken,
      resumeEpoch,
      kind: "set",
      fenceScope: null,
      path,
    };
    const order = classifyRequest(state.latest, stamp);
    const staleResponse = (error: string, detail: string | null = null): void => {
      const observed = currentCwd(workingDirectory, agent);
      writeJson(res, 409, {
        ok: false,
        supported: true,
        sessionId,
        cwd: observed,
        changed: false,
        verified: false,
        error,
        reason: detail,
        external: publicExternal(state.external),
      });
    };
    if (order === "stale") {
      staleResponse("stale-revision", "stale-revision");
      return;
    }
    if (order === "conflict") {
      staleResponse("revision-conflict", "revision-conflict");
      return;
    }
    if (order === "newer") {
      const lifecycleChanged =
        state.latest !== null &&
        (state.latest.bridgeGeneration !== stamp.bridgeGeneration ||
          state.latest.instanceId !== stamp.instanceId);
      state.latest = stamp;
      if (lifecycleChanged) {
        // A new C lifetime restarts resumeEpoch at zero. Keep the user's
        // manual choice, but rebase the follow-again threshold so an explicit
        // resume (epoch 1) can clear it while an automatic retry (epoch 0)
        // cannot.
        state.manualEpoch = 0;
      }
      abortActive(state, "superseded");
    }

    const controller = new AbortController();
    const onClose = (): void => {
      if (res.writableEnded) return;
      controller.abort();
      if (state.active?.controller === controller && state.active.abortReason === null) {
        state.active.abortReason = "client-closed";
      }
    };
    res.on("close", onClose);
    try {
      await enqueue(state, async () => {
        if (controller.signal.aborted) return;
        if (!isCurrent(state, stamp)) {
          staleResponse("superseded", "superseded");
          return;
        }
        const externalBefore = state.external;
        if (externalBefore !== null && stamp.resumeEpoch <= state.manualEpoch) {
          writeJson(res, 409, {
            ok: false,
            supported: true,
            sessionId,
            cwd: currentCwd(workingDirectory, agent),
            changed: false,
            verified: false,
            error: "manual-override",
            reason: "manual-follow-required",
            external: publicExternal(externalBefore),
          });
          return;
        }
        let before: string | null = null;
        let active: ActiveProgramChange | null = null;
        try {
          before = workingDirectory.get(agent.session);
          const beforeSeq = sessionSeq(agent.session);
          active = {
            stamp,
            target: path,
            controller,
            externalBefore,
            before,
            restoreTarget: null,
            abortReason: null,
          };
          state.active = active;
          const cwd = await workingDirectory.set(agent, path, controller.signal);
          if (before === null || !samePath(before, cwd)) {
            await recordProgramEvents(agent.session, state, path, beforeSeq);
          }
          const observed = workingDirectory.get(agent.session);
          if (state.latest?.kind === "fence") {
            // The C revision that issued this set was fenced while the native
            // set was executing. If the native call still committed, put the
            // pre-set directory back; the old revision is never a success.
            await restoreAfterFence(state, agent, workingDirectory, active);
            staleResponse("superseded", "fenced");
            return;
          }
          if (!isCurrent(state, stamp)) {
            staleResponse("superseded", "superseded");
            return;
          }
          if (state.external !== active.externalBefore) {
            writeJson(res, 409, {
              ok: false,
              supported: true,
              sessionId,
              cwd: typeof observed === "string" ? observed : null,
              changed: false,
              verified: false,
              error: "external-change-during-set",
              reason: "external-cwd-change",
              external: publicExternal(state.external),
            });
            return;
          }
          if (controller.signal.aborted) {
            if (active.abortReason === "superseded" || !isCurrent(state, stamp)) {
              staleResponse("superseded", "superseded");
            } else if (active.abortReason === "manual") {
              writeJson(res, 409, {
                ok: false,
                supported: true,
                sessionId,
                cwd: typeof observed === "string" ? observed : null,
                changed: false,
                verified: false,
                error: "manual-override",
                reason: "manual-follow-required",
                external: publicExternal(state.external),
              });
            }
            return;
          }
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
              external: publicExternal(state.external),
            });
            return;
          }
          state.target = { cwd, revision: stamp.revision };
          state.external = null;
          state.manualEpoch = 0;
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
          if (state.latest?.kind === "fence" && active !== null) {
            // A native set can throw after it already committed (for example
            // an abort observed on the way out). Reconcile before reporting.
            await restoreAfterFence(state, agent, workingDirectory, active);
            staleResponse("superseded", "fenced");
            return;
          }
          if (!isCurrent(state, stamp)) {
            staleResponse("superseded", "superseded");
            return;
          }
          if (state.external !== externalBefore) {
            writeJson(res, 409, {
              ok: false,
              supported: true,
              sessionId,
              cwd: currentCwd(workingDirectory, agent),
              changed: false,
              verified: false,
              error:
                active?.abortReason === "manual" ? "manual-override" : "external-change-during-set",
              reason: "external-cwd-change",
              external: publicExternal(state.external),
            });
            return;
          }
          if (controller.signal.aborted) {
            if (active?.abortReason === "client-closed") return;
            staleResponse(
              active?.abortReason === "manual" ? "manual-override" : "superseded",
              active?.abortReason === "manual" ? "manual-follow-required" : "superseded",
            );
            return;
          }
          const code =
            typeof error === "object" && error !== null && "code" in error
              ? String((error as { code?: unknown }).code)
              : "";
          const mapped = mapWorkingDirectoryError(code);
          ctx.logger?.warn?.("ca-mode: workspace set failed", mapped.error, sessionId);
          writeJson(res, mapped.status, {
            ok: false,
            supported: mapped.supported,
            sessionId,
            cwd: currentCwd(workingDirectory, agent),
            changed: false,
            verified: false,
            error: mapped.error,
            reason: code === "" ? null : code,
            external: publicExternal(state.external),
          });
        } finally {
          if (active !== null && state.active === active) state.active = null;
        }
      });
    } finally {
      if (typeof res.off === "function") res.off("close", onClose);
    }
  };

  const fenceHandler = async (req: IncomingRequest, res: OutgoingResponse): Promise<void> => {
    if (req.method !== "POST") {
      writeJson(res, 405, {
        ok: false,
        supported: true,
        sessionId: "",
        cwd: null,
        error: "method-not-allowed",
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
        error: body.error,
      });
      return;
    }
    if (body.value === null || typeof body.value !== "object" || Array.isArray(body.value)) {
      writeJson(res, 400, {
        ok: false,
        supported: true,
        sessionId: "",
        cwd: null,
        error: "invalid-body",
      });
      return;
    }
    const request = body.value as HostFenceRequest;
    if (request.protocolVersion !== WORKSPACE_BRIDGE_PROTOCOL_VERSION) {
      writeJson(res, 400, {
        ok: false,
        supported: true,
        sessionId: typeof request.sessionId === "string" ? request.sessionId : "",
        cwd: null,
        error: "unsupported-protocol",
      });
      return;
    }
    const sessionId = request.sessionId;
    const instanceId = request.instanceId;
    const bridgeGeneration = request.bridgeGeneration;
    const revision = request.revision;
    const revisionIssuedAt = request.revisionIssuedAt;
    const ackToken = request.ackToken;
    const resumeEpoch = request.resumeEpoch;
    const purpose = request.purpose;
    if (
      !isSessionId(sessionId) ||
      request.source !== WORKSPACE_ACK_SOURCE ||
      !isBoundedText(instanceId, 128) ||
      !isBoundedText(bridgeGeneration, 128) ||
      !isNonNegativeInteger(revision) ||
      !isNonNegativeInteger(revisionIssuedAt) ||
      !isBoundedText(ackToken, 128) ||
      !isNonNegativeInteger(resumeEpoch) ||
      (purpose !== undefined && purpose !== "state" && purpose !== "session-switch")
    ) {
      writeJson(res, 400, {
        ok: false,
        supported: true,
        sessionId: typeof sessionId === "string" ? sessionId : "",
        cwd: null,
        error: "invalid-request",
      });
      return;
    }
    const fenceScope: WorkspaceFencePurpose =
      purpose === "session-switch" ? "session-switch" : "state";
    const { agents, workingDirectory } = services();
    const state = sessionState(sessionId);
    const stamp: RequestStamp = {
      bridgeGeneration,
      instanceId,
      revision,
      revisionIssuedAt,
      ackToken,
      resumeEpoch,
      kind: "fence",
      fenceScope,
      path: null,
    };
    const order = classifyRequest(state.latest, stamp);
    const liveAgent = agents?.get(sessionId);
    const reportCwd = (): string | null =>
      workingDirectory !== undefined && liveAgent !== undefined
        ? currentCwd(workingDirectory, liveAgent)
        : null;
    if (order === "stale" || order === "conflict") {
      writeJson(res, 409, {
        ok: false,
        supported: agents !== undefined && workingDirectory !== undefined,
        sessionId,
        cwd: reportCwd(),
        error: order === "stale" ? "stale-revision" : "revision-conflict",
        reason: order === "stale" ? "stale-revision" : "revision-conflict",
        external: publicExternal(state.external),
        latest: latestFenceStamp(state),
      });
      return;
    }
    if (order === "newer") {
      const lifecycleChanged =
        state.latest !== null &&
        (state.latest.bridgeGeneration !== stamp.bridgeGeneration ||
          state.latest.instanceId !== stamp.instanceId);
      state.latest = stamp;
      if (lifecycleChanged) state.manualEpoch = 0;
    }
    // Fencing is the cancellation point for any older in-flight set. A closed
    // Session still has to fence its old request state before it can settle.
    abortActive(state, "fenced");
    // A closed Session (or a Host without the native service) has no later set
    // that would serialize behind the cancelled work. Wait until every set that
    // was already queued or executing has finished its abort/restore before
    // reporting the fence as settled; otherwise a late native commit could
    // still land after the caller believed the old Session was safely fenced.
    const drainPendingSets = async (): Promise<void> => {
      await state.tail;
    };
    const fenceWasSuperseded = (): boolean => !isCurrent(state, stamp);
    const reportSupersededAfterDrain = (): void => {
      writeJson(res, 409, {
        ok: false,
        supported: agents !== undefined && workingDirectory !== undefined,
        sessionId,
        cwd: reportCwd(),
        error: "stale-revision",
        reason: "stale-revision",
        external: publicExternal(state.external),
        latest: latestFenceStamp(state),
      });
    };
    const identity = {
      instanceId: stamp.instanceId,
      bridgeGeneration: stamp.bridgeGeneration,
      revision: stamp.revision,
      revisionIssuedAt: stamp.revisionIssuedAt,
      ackToken: stamp.ackToken,
    };
    if (workingDirectory === undefined || agents === undefined) {
      // No native working-directory service: advance the Session's request
      // state, confirm no older operation is outstanding, and explicitly prove
      // the unsupported fence is settled with the complete request identity.
      await drainPendingSets();
      if (fenceWasSuperseded()) {
        reportSupersededAfterDrain();
        return;
      }
      writeJson(res, 501, {
        ok: false,
        supported: false,
        settled: true,
        sessionId,
        cwd: null,
        ...identity,
        error: "working-directory-service-missing",
        reason: "dsh-working-directory-unsupported",
      });
      return;
    }
    if (liveAgent === undefined) {
      // A -> B closes A before the switch fence. The Session is no longer in
      // DSH's agents set, but its request version, cancellation and drain still
      // belong to this Session. Settle only after that drain and only when this
      // fence is still the latest request.
      await drainPendingSets();
      if (fenceWasSuperseded()) {
        reportSupersededAfterDrain();
        return;
      }
      writeJson(res, 200, {
        ok: true,
        supported: true,
        settled: true,
        sessionId,
        cwd: null,
        ...identity,
        error: null,
        reason: null,
        external: publicExternal(state.external),
      });
      return;
    }
    if (fenceScope === "session-switch") {
      // Switching away from a live Session must not hand B a fence ACK while a
      // queued/executing set can still append its (or its compensating restore)
      // directory change. Wait for the cancellation/restore path to finish.
      await drainPendingSets();
      if (fenceWasSuperseded()) {
        reportSupersededAfterDrain();
        return;
      }
    }
    writeJson(res, 200, {
      ok: true,
      supported: true,
      sessionId,
      cwd: currentCwd(workingDirectory, liveAgent),
      instanceId: stamp.instanceId,
      bridgeGeneration: stamp.bridgeGeneration,
      revision: stamp.revision,
      revisionIssuedAt: stamp.revisionIssuedAt,
      ackToken: stamp.ackToken,
      error: null,
      reason: null,
      external: publicExternal(state.external),
    });
  };

  const acceptanceNativeCwdHandler = async (
    req: IncomingRequest,
    res: OutgoingResponse,
  ): Promise<void> => {
    if (req.method !== "POST") {
      writeJson(res, 405, { ok: false, error: "method-not-allowed" });
      return;
    }
    const body = await readJsonBody(req);
    if (
      !body.ok ||
      body.value === null ||
      typeof body.value !== "object" ||
      Array.isArray(body.value)
    ) {
      writeJson(res, body.ok ? 400 : body.status, {
        ok: false,
        error: body.ok ? "invalid-body" : body.error,
      });
      return;
    }
    const request = body.value as { readonly sessionId?: unknown; readonly path?: unknown };
    const path = request.path;
    if (!isSafeAbsolutePath(path)) {
      writeJson(res, 400, { ok: false, error: "invalid-request" });
      return;
    }
    const { agents, workingDirectory } = services();
    if (agents === undefined || workingDirectory === undefined) {
      writeJson(res, 501, { ok: false, error: "working-directory-service-missing" });
      return;
    }
    let agent: AgentLike | undefined;
    let liveAgentCount = 0;
    if (typeof request.sessionId === "string" && isSessionId(request.sessionId)) {
      agent = agents.get(request.sessionId);
    } else if (typeof agents.list === "function") {
      const live = agents.list();
      liveAgentCount = live.length;
      if (live.length === 1) agent = live[0];
    }
    if (agent === undefined) {
      writeJson(res, 409, {
        ok: false,
        error: "no-unique-live-agent",
        sessionId: typeof request.sessionId === "string" ? request.sessionId : null,
        liveAgentCount,
      });
      return;
    }
    try {
      const committed = await workingDirectory.set(agent, path);
      const observed = workingDirectory.get(agent.session);
      writeJson(res, 200, {
        ok: true,
        sessionId: agent.id,
        cwd: observed,
        committed,
        liveAgentCount,
      });
    } catch (error) {
      const code =
        typeof error === "object" && error !== null && "code" in error
          ? String((error as { code?: unknown }).code)
          : "";
      const mapped = mapWorkingDirectoryError(code);
      writeJson(res, mapped.status, {
        ok: false,
        error: mapped.error,
        reason: code === "" ? null : code,
      });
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
    const disposeFence = webServer.register({
      kind: "exact",
      path: WORKSPACE_HOST_FENCE_PATH,
      handler: fenceHandler,
      auth: "required",
    });
    const disposeAcceptanceNativeCwd =
      process.env.SSN_C3_ACCEPTANCE_NATIVE_CWD === "1"
        ? webServer.register({
            kind: "exact",
            path: ACCEPTANCE_NATIVE_CWD_PATH,
            handler: acceptanceNativeCwdHandler,
            auth: "required",
          })
        : () => {};
    const shutdownToken = process.env[SHARED_HOST_SHUTDOWN_ENV];
    const appExit = get<(code: number) => void>("appExit");
    const tools = get<ToolsService>("tools");
    const disposeSharedHostToolGuard =
      typeof shutdownToken === "string" &&
      shutdownToken.length >= 24 &&
      tools !== undefined &&
      typeof tools.guard === "function"
        ? tools.guard((execution) => guardSharedHostFileTool(execution, services()))
        : () => {};
    const disposeSharedHostShutdown =
      typeof shutdownToken === "string" &&
      shutdownToken.length >= 24 &&
      typeof appExit === "function"
        ? webServer.register({
            kind: "exact",
            path: SHARED_HOST_SHUTDOWN_PATH,
            auth: "required",
            handler: (req, res) => {
              if (req.method !== "POST") {
                res.writeHead(405, {
                  allow: "POST",
                  "content-type": "application/json; charset=utf-8",
                });
                res.end(JSON.stringify({ ok: false, error: "method-not-allowed" }));
                return;
              }
              const raw = req.headers?.[SHARED_HOST_SHUTDOWN_HEADER];
              const presented = Array.isArray(raw) ? (raw[0] ?? "") : (raw ?? "");
              const left = Buffer.from(presented, "utf8");
              const right = Buffer.from(shutdownToken, "utf8");
              if (left.length !== right.length || !timingSafeEqual(left, right)) {
                writeJson(res, 403, { ok: false, error: "forbidden" });
                return;
              }
              writeJson(res, 202, { ok: true, accepted: true });
              // Flush the acknowledgement before DSH's own bounded shutdown
              // controller disposes the root runtime.
              setTimeout(() => {
                try {
                  appExit(0);
                } catch {
                  // DSH may already be shutting down from another request.
                }
              }, 25);
            },
          })
        : () => {};
    return () => {
      disposeStatus();
      disposeSet();
      disposeFence();
      disposeAcceptanceNativeCwd();
      disposeSharedHostShutdown();
      disposeSharedHostToolGuard();
    };
  }, "ca-mode: workspace routes");
}

/**
 * Shared-Host-only file-tool boundary.
 *
 * DSH's native filesystem sandbox fences mutations but intentionally allows
 * reads everywhere. In a shared Host that would let a Session read another
 * window's Workspace. This monotonic guard keeps the native read/read_image/
 * write/edit/apply_patch/glob/grep tools, but requires every path they touch to
 * resolve under the calling Session's current working directory.
 */
function guardSharedHostFileTool(
  execution: ToolExecutionLike,
  services: {
    agents: AgentsService | undefined;
    workingDirectory: WorkingDirectoryService | undefined;
  },
): string | undefined {
  const name = typeof execution.name === "string" ? execution.name : "";
  if (!SHARED_HOST_FILE_TOOLS.has(name)) return undefined;
  const args =
    typeof execution.arguments === "object" &&
    execution.arguments !== null &&
    !Array.isArray(execution.arguments)
      ? (execution.arguments as Record<string, unknown>)
      : {};
  let paths: string[] = [];
  if (name === "apply_patch") {
    if (typeof args.input !== "string") return sharedHostIsolationMessage("<invalid patch>");
    paths = patchPaths(args.input);
    if (paths.length === 0) return sharedHostIsolationMessage("<unparsed patch>");
  } else {
    const filePath = name === "glob" || name === "grep" ? args.path : args.file_path;
    if (typeof filePath !== "string" || filePath === "") return undefined;
    paths = [filePath];
  }
  const session = execution.agent?.session;
  let cwd: string | null = null;
  try {
    cwd = session === undefined ? null : (services.workingDirectory?.get(session) ?? null);
  } catch {
    cwd = null;
  }
  if (typeof cwd !== "string" || cwd === "" || !isAbsolute(cwd)) {
    return sharedHostIsolationMessage(paths[0] ?? "<path>");
  }
  const canonicalCwd = canonicalGuardPath(cwd);
  for (const pathValue of paths) {
    const canonicalTarget = canonicalGuardPath(resolve(cwd, pathValue));
    if (!guardPathInside(canonicalCwd, canonicalTarget)) {
      return sharedHostIsolationMessage(pathValue);
    }
  }
  return undefined;
}

function sharedHostIsolationMessage(pathValue: string): string {
  return `Shared Host file isolation: ${pathValue} is outside this Session's Workspace. Use only paths inside the current Workspace.`;
}

function patchPaths(input: string): string[] {
  const paths: string[] = [];
  for (const match of input.matchAll(
    /^\*\*\* (?:Add File|Update File|Delete File|Move to): (.+?)\s*$/gmu,
  )) {
    if (typeof match[1] === "string" && match[1] !== "") paths.push(match[1]);
  }
  return paths;
}

function canonicalGuardPath(value: string): string {
  const absolute = resolve(value);
  let cursor = absolute;
  const missing: string[] = [];
  for (let depth = 0; depth < 128; depth += 1) {
    try {
      const real = realpathSync.native(cursor);
      return missing.length === 0 ? real : resolve(real, ...missing.reverse());
    } catch (error) {
      const code = (error as NodeJS.ErrnoException | null)?.code;
      if (code !== "ENOENT" && code !== "ENOTDIR") return absolute;
      const parent = dirname(cursor);
      if (parent === cursor) return absolute;
      missing.push(basename(cursor));
      cursor = parent;
    }
  }
  return absolute;
}

function guardPathInside(cwd: string, target: string): boolean {
  const from = process.platform === "win32" ? cwd.toLowerCase() : cwd;
  const to = process.platform === "win32" ? target.toLowerCase() : target;
  const rel = relative(from, to);
  if (rel === "") return true;
  if (isAbsolute(rel)) return false;
  return rel !== ".." && !rel.startsWith(`..${sep}`) && !rel.startsWith("../");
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
  if (windowsPath && a.toLowerCase() === b.toLowerCase()) return true;
  if (!windowsPath) return false;
  // C can send a VS Code 8.3/short path while DSH reports the canonical long
  // path. Resolve existing paths so our own set event is not mistaken for a
  // concurrent manual change.
  try {
    const resolvedA = normalize(realpathSync.native(left));
    const resolvedB = normalize(realpathSync.native(right));
    return resolvedA.toLowerCase() === resolvedB.toLowerCase();
  } catch {
    return false;
  }
}

function sameStampPath(left: string | null, right: string | null): boolean {
  if (left === null || right === null) return left === right;
  return samePath(left, right);
}

interface SessionLike {
  readonly seq?: unknown;
  eventAt?(seq: number): unknown;
  snapshotEvents?(from?: number, to?: number): readonly unknown[];
  readEvents?(from?: number, to?: number): Promise<readonly unknown[]>;
}

interface CwdEventLike {
  readonly type: string;
  readonly seq: number;
  readonly data: { readonly cwd: string };
}

function isCwdEvent(value: unknown): value is CwdEventLike {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as {
    type?: unknown;
    seq?: unknown;
    data?: { cwd?: unknown };
  };
  return (
    (candidate.type === "workspace-root/change" || candidate.type === "working-directory/change") &&
    typeof candidate.seq === "number" &&
    Number.isInteger(candidate.seq) &&
    candidate.seq >= 0 &&
    typeof candidate.data?.cwd === "string" &&
    candidate.data.cwd !== ""
  );
}

function sessionSeq(session: unknown): number | null {
  if (typeof session !== "object" || session === null) return null;
  const value = (session as SessionLike).seq;
  return typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : null;
}

/**
 * Read just the Session events in a sequence range. DSH's documented
 * `session/event` feed is post-commit, and newer releases expose `readEvents`;
 * older supported releases expose `snapshotEvents`/`eventAt`. The seq is the
 * durable identity used to attribute bridge-owned changes even if the
 * notification arrives late or out of order.
 */
async function readSessionEvents(
  session: unknown,
  from: number,
  to: number,
): Promise<readonly unknown[]> {
  if (typeof session !== "object" || session === null) return [];
  const candidate = session as SessionLike;
  if (typeof candidate.readEvents === "function") {
    try {
      return await candidate.readEvents(from, to);
    } catch {
      // fall through to the older read surface
    }
  }
  if (typeof candidate.snapshotEvents === "function") {
    try {
      return candidate.snapshotEvents(from, to) ?? [];
    } catch {
      // fall through to eventAt
    }
  }
  if (typeof candidate.eventAt === "function") {
    const events: unknown[] = [];
    for (let seq = from; seq < to; seq += 1) {
      const event = candidate.eventAt(seq);
      if (event !== undefined) events.push(event);
    }
    return events;
  }
  return [];
}

/**
 * Order two requests for the same Session.
 *
 * Within one C lifetime revision is authoritative. Across a C lifetime (an
 * Extension Host reload resets revision) the C-issued ordering ticket decides,
 * so a delayed request from the old lifetime can never supersede the new one.
 */
function classifyRequest(
  latest: RequestStamp | null,
  incoming: RequestStamp,
): "newer" | "same" | "stale" | "conflict" {
  if (latest === null) return "newer";
  const lifecycleChanged =
    latest.bridgeGeneration !== incoming.bridgeGeneration ||
    latest.instanceId !== incoming.instanceId;
  if (lifecycleChanged) {
    return incoming.revisionIssuedAt <= latest.revisionIssuedAt ? "stale" : "newer";
  }
  if (incoming.revision > latest.revision) {
    return incoming.revisionIssuedAt < latest.revisionIssuedAt ? "stale" : "newer";
  }
  if (incoming.revision < latest.revision) return "stale";
  if (sameRevisionIdentity(latest, incoming)) {
    if (incoming.kind === "fence" && latest.kind === "fence") {
      // A session-switch barrier and a state barrier for the same C revision
      // can replace each other; the latest scope decides whether the state may
      // use the set route again when the user returns to the Session.
      return incoming.fenceScope === latest.fenceScope ? "same" : "newer";
    }
    if (incoming.kind === "fence" && latest.kind === "set") {
      // A state that no longer uses the set route (manual/unsupported/apply=false)
      // or a Session switch must be able to cancel a queued/executing set issued
      // for the still-current C revision before it can change the directory.
      return "newer";
    }
    if (
      incoming.kind === "set" &&
      latest.kind === "fence" &&
      latest.fenceScope === "session-switch"
    ) {
      // Returning to that Session re-applies the same still-current state.
      return "newer";
    }
  }
  if (
    incoming.ackToken !== latest.ackToken ||
    incoming.kind !== latest.kind ||
    !sameStampPath(incoming.path, latest.path)
  ) {
    return "conflict";
  }
  return "same";
}

function sameRevisionIdentity(left: RequestStamp, right: RequestStamp): boolean {
  return (
    left.bridgeGeneration === right.bridgeGeneration &&
    left.instanceId === right.instanceId &&
    left.revision === right.revision &&
    left.revisionIssuedAt === right.revisionIssuedAt &&
    left.ackToken === right.ackToken &&
    left.resumeEpoch === right.resumeEpoch
  );
}

function sameRequest(left: RequestStamp, right: RequestStamp): boolean {
  return (
    left.bridgeGeneration === right.bridgeGeneration &&
    left.instanceId === right.instanceId &&
    left.revision === right.revision &&
    left.revisionIssuedAt === right.revisionIssuedAt &&
    left.ackToken === right.ackToken &&
    left.resumeEpoch === right.resumeEpoch &&
    left.kind === right.kind &&
    left.fenceScope === right.fenceScope &&
    left.path === right.path
  );
}

/** The public fence stamp for the newest request of one Session. */
function latestFenceStamp(state: SessionState): HostFenceStamp | null {
  const latest = state.latest;
  if (latest === null) return null;
  return {
    instanceId: latest.instanceId,
    bridgeGeneration: latest.bridgeGeneration,
    revision: latest.revision,
    revisionIssuedAt: latest.revisionIssuedAt,
    ackToken: latest.ackToken,
    kind: latest.kind,
    fenceScope: latest.fenceScope,
  };
}

function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

function isBoundedText(value: unknown, max: number): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= max;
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

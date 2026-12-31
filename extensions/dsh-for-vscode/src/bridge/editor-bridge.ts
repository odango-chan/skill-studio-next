/**
 * Editor bridge: turn a validated Chat request into one central-editor open (C3 core).
 *
 * This module is the security boundary for "the controlled DSH Chat wants to open a
 * file in the editor". It is `vscode`-free and dependency-injected; the extension
 * entry point supplies the real context, workspace binding and editor open. The
 * algorithm is intentionally deny-by-default:
 *
 *  1. only the current window's controlled DSH instance may ask (a missing context
 *     rejects everything);
 *  2. {@link parseEditorOpenRequest} validates identity, nonce, source, frame origin
 *     and target shape;
 *  3. a workspace root must be bound and be `file:`;
 *  4. the target must be an absolute `file:` URL lexically inside the active root;
 *  5. the **real** paths (symlinks/junctions resolved) must still be inside the
 *     active root, so a link cannot escape the workspace;
 *  6. the real path must be an existing regular file — nothing is ever created;
 *  7. the injected editor opener opens that real path.
 *
 * Nothing is ever copied, written or read here. Logs carry only the request id, the
 * rejection reason and the line/column — never the target path.
 */

import path from "node:path";
import type { WorkspaceBinding, WorkspaceBindingSnapshot } from "../workspace/workspace-binding.js";
import type { EditorBridgeContext, EditorOpenResponse } from "./protocol.js";
import {
  describeEditorOpenError,
  EDITOR_BRIDGE_PROTOCOL_VERSION,
  EDITOR_OPEN_RESULT_MESSAGE,
  isPathWithin,
  parseEditorOpenRequest,
} from "./protocol.js";

/** A bounded correlation id; anything else is never echoed into logs. */
const REQUEST_ID_PATTERN = /^[A-Za-z0-9._:-]{1,128}$/u;

/** The validated file the editor should open and reveal. */
export interface EditorOpenDocumentRequest {
  fsPath: string;
  uri: string;
  line: number;
  column: number;
}

/** Result of one editor open attempt. */
export interface EditorOpenDocumentResult {
  ok: boolean;
  error?: string;
}

/** Everything the bridge needs from the extension host, injected for testability. */
export interface EditorBridgeDeps {
  getContext(): EditorBridgeContext | null;
  getBinding(): WorkspaceBinding;
  realpath(path: string): Promise<string>;
  statFile?(path: string): Promise<{ isFile(): boolean } | null>;
  openDocument(request: EditorOpenDocumentRequest): Promise<EditorOpenDocumentResult>;
  log?: (event: string, data?: Record<string, unknown>) => void;
  platform?: NodeJS.Platform;
}

/** Platform-correct path API: a win32 path must be parsed as win32 even on POSIX. */
function pathApiFor(platform: NodeJS.Platform): typeof path.win32 {
  return platform === "win32" ? path.win32 : path.posix;
}

/** Extract a log-safe correlation id from a raw request (never a path/secret). */
function rawRequestId(raw: unknown): string {
  if (typeof raw !== "object" || raw === null) return "";
  const value = (raw as { requestId?: unknown }).requestId;
  return typeof value === "string" && REQUEST_ID_PATTERN.test(value) ? value : "";
}

/** A printable failure detail with no empty/`undefined` text. */
function errorText(value: unknown): string {
  if (value instanceof Error && value.message !== "") return value.message;
  if (typeof value === "string" && value !== "") return value;
  return "unknown";
}

/**
 * The editor bridge: one instance per controlled DSH Chat window.
 *
 * `handle` never throws; every failure becomes an `ok: false` response with a
 * stable reason in `error`.
 */
export class EditorBridge {
  private readonly deps: EditorBridgeDeps;
  private contextState = "no-controlled-instance";

  constructor(deps: EditorBridgeDeps) {
    this.deps = deps;
  }

  /** Diagnostics: whether the last handled request had a controlled instance. */
  lastContextState(): string {
    return this.contextState;
  }

  /** Validate and execute one raw Chat message. */
  async handle(raw: unknown): Promise<EditorOpenResponse> {
    const context = this.deps.getContext() ?? null;
    this.contextState = context === null ? "no-controlled-instance" : "ready";
    if (context === null) {
      // Only the current window's controlled DSH may ask the editor to open files.
      return this.reject(rawRequestId(raw), null, "no-controlled-instance");
    }
    const platformForParse = this.deps.platform ?? process.platform;
    const parsed = parseEditorOpenRequest(raw, context, { platform: platformForParse });
    if (!parsed.ok) {
      return this.reject(parsed.requestId ?? rawRequestId(raw), context.instanceId, parsed.reason);
    }
    const request = parsed.request;
    const requestId = request.requestId;
    const instanceId = request.instanceId;
    const platform = this.deps.platform ?? process.platform;
    const binding = this.deps.getBinding();
    const snapshot: WorkspaceBindingSnapshot = binding.snapshot();
    // The legal target set is every root this window DECLARES, not only the active
    // root: a legal multi-root workspace may open a file in any declared root. The
    // active root still decides the workspace-follow / DSH cwd choice.
    if (snapshot.rootCount === 0) {
      return this.reject(requestId, instanceId, "workspace-UNBOUND");
    }
    const declaredRoots = binding.fileRoots();
    if (declaredRoots.length === 0) {
      return this.reject(requestId, instanceId, "unsupported-root-scheme");
    }
    const fsPath = request.target.fsPath;
    if (fsPath === "" || !pathApiFor(platform).isAbsolute(fsPath)) {
      return this.reject(requestId, instanceId, "invalid-target-uri");
    }
    // Lexical fast reject against the declared root set: a traversal or a
    // prefix-sharing sibling root is refused before the filesystem is touched.
    const declaredRoot = binding.declaredRootFor(fsPath, { platform });
    if (declaredRoot === null) {
      return this.reject(requestId, instanceId, "outside-workspace");
    }
    // Resolve the real candidate first: a missing/unreadable target is unresolvable,
    // and a symlink/junction must be resolved before containment is trusted.
    let realPath: string;
    try {
      realPath = await this.deps.realpath(fsPath);
    } catch {
      return this.reject(requestId, instanceId, "path-unresolvable");
    }
    if (typeof realPath !== "string" || realPath === "") {
      return this.reject(requestId, instanceId, "path-unresolvable");
    }
    // The lexical check above cannot see a link that leaves the workspace; the real
    // path can. The real candidate must stay inside the real path of at least one
    // declared root. A root that no longer resolves is skipped, and a root set that
    // resolves nowhere is refused instead of trusted.
    const realRoots: string[] = [];
    for (const root of declaredRoots) {
      try {
        realRoots.push(await this.deps.realpath(root.fsPath));
      } catch {
        // a missing root cannot authorise anything
      }
    }
    if (realRoots.length === 0) {
      return this.reject(requestId, instanceId, "root-unresolvable");
    }
    if (!realRoots.some((realRoot) => isPathWithin(realRoot, realPath, { platform }))) {
      return this.reject(requestId, instanceId, "outside-workspace-realpath");
    }
    const statFile = this.deps.statFile;
    if (typeof statFile === "function") {
      let isFile = false;
      try {
        const stat = await statFile(realPath);
        isFile = stat !== null && stat.isFile() === true;
      } catch {
        // A failed stat means "not a readable regular file"; never create anything.
        isFile = false;
      }
      if (!isFile) {
        return this.reject(requestId, instanceId, "not-a-file");
      }
    }
    let opened: EditorOpenDocumentResult;
    try {
      opened = await this.deps.openDocument({
        // Open the resolved path so the editor never re-traverses a link, and keep
        // the original file URI for the response/diagnostics.
        fsPath: realPath,
        uri: request.target.uri,
        line: request.target.line,
        column: request.target.column,
      });
    } catch (error) {
      return this.reject(requestId, instanceId, `open-failed:${errorText(error)}`);
    }
    if (opened?.ok !== true) {
      return this.reject(requestId, instanceId, `open-failed:${errorText(opened?.error)}`);
    }
    this.deps.log?.("editor.open.opened", {
      requestId,
      line: request.target.line,
      column: request.target.column,
    });
    return {
      type: EDITOR_OPEN_RESULT_MESSAGE,
      protocolVersion: EDITOR_BRIDGE_PROTOCOL_VERSION,
      requestId,
      instanceId,
      ok: true,
      opened: {
        uri: request.target.uri,
        line: request.target.line,
        column: request.target.column,
      },
    };
  }

  /** Build one deterministic rejection response and log only reason/id facts. */
  private reject(requestId: string, instanceId: string | null, reason: string): EditorOpenResponse {
    this.deps.log?.("editor.open.rejected", {
      requestId: REQUEST_ID_PATTERN.test(requestId) ? requestId : "",
      reason,
    });
    return {
      type: EDITOR_OPEN_RESULT_MESSAGE,
      protocolVersion: EDITOR_BRIDGE_PROTOCOL_VERSION,
      requestId,
      instanceId,
      ok: false,
      error: reason,
      message: describeEditorOpenError(reason),
    };
  }
}

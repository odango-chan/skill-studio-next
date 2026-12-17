/**
 * Editor bridge message protocol (C3 core, `vscode`-free).
 *
 * The controlled DSH Chat (the B-side client, source `ca-mode`) asks the extension
 * host to open a workspace file in the **central** editor. The request arrives over
 * the authenticated Chat bridge, so it is untrusted input and every fact is
 * validated here:
 *
 *  - it must be a `ca/editor.open` message for protocol `1.0`;
 *  - the correlation id must be a bounded safe token;
 *  - the instance id, the per-session nonce, the source and the frame origin must
 *    all equal the context of the controlled instance for this window;
 *  - the target must be an absolute `file:` URL without userinfo, query or
 *    fragment, and line/column must be non-negative integers.
 *
 * Validation is fail-closed: it never throws and every failure returns a stable
 * reason string, so the caller can answer with a deterministic rejection instead of
 * crashing the extension host.
 */

import { createHash, timingSafeEqual } from "node:crypto";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

/** Protocol version this build speaks. */
export const EDITOR_BRIDGE_PROTOCOL_VERSION = "1.0";
/** Chat-to-editor request message type. */
export const EDITOR_OPEN_MESSAGE = "ca/editor.open";
/** Editor-to-chat response message type. */
export const EDITOR_OPEN_RESULT_MESSAGE = "ca/editor.open.result";
/** The only accepted B-side client source. */
export const EDITOR_BRIDGE_SOURCE = "ca-mode";

/** Bounded, log-safe correlation id format. */
const REQUEST_ID_PATTERN = /^[A-Za-z0-9._:-]{1,128}$/u;
/** The only accepted target URL protocol. */
const TARGET_PROTOCOL = "file:";
/** Stable error code for a `ca/*` message the bridge does not implement. */
export const UNSUPPORTED_OPERATION_REASON = "unsupported-operation";

/** Identity of the controlled instance this window may accept editor requests from. */
export interface EditorBridgeContext {
  instanceId: string;
  nonce: string;
  source: string;
  frameOrigin: string;
}

/** The file position the Chat asks the central editor to reveal. */
export interface EditorOpenTarget {
  /** Absolute file URL of the target (normalised from `uri` or `path`). */
  uri: string;
  /** Absolute filesystem path of the target (the original file, never a copy). */
  fsPath: string;
  line: number;
  column: number;
}

/** A validated editor-open request. */
export interface EditorOpenRequest {
  type: typeof EDITOR_OPEN_MESSAGE;
  protocolVersion: string;
  requestId: string;
  instanceId: string;
  nonce: string;
  source: string;
  frameOrigin: string;
  target: EditorOpenTarget;
}

/** The editor's answer to one open request. */
export interface EditorOpenResponse {
  type: typeof EDITOR_OPEN_RESULT_MESSAGE;
  protocolVersion: string;
  requestId: string;
  instanceId: string | null;
  ok: boolean;
  /** Stable machine-readable failure code (absent when `ok` is true). */
  error?: string;
  /** Human-readable explanation of `error` (absent when `ok` is true). */
  message?: string;
  opened?: { uri: string; line: number; column: number };
}

/**
 * Human-readable text for one stable bridge error code.
 *
 * The `error` field stays the machine contract; `message` is what the DSH client
 * (or a diagnostic log reader) can show without knowing the code table.
 */
export function describeEditorOpenError(reason: string): string {
  if (reason.startsWith("open-failed:")) {
    const detail = reason.slice("open-failed:".length).trim();
    return detail === "" || detail === "unknown"
      ? "VS Code could not open the file."
      : `VS Code could not open the file: ${detail}`;
  }
  const messages: Record<string, string> = {
    "no-controlled-instance": "No controlled DSH instance is bound to this window.",
    "unsupported-message": "The message is not a supported ca/editor.open request.",
    "unsupported-protocol": "The editor bridge protocol version is not supported.",
    "invalid-request-id": "requestId is missing or malformed.",
    unauthenticated: "The request is not bound to the controlled DSH instance.",
    "instance-mismatch": "The request names a different DSH instance than this window.",
    unauthorized: "The request does not match this window's controlled instance.",
    "unsupported-source": "The request source is not the supported ca-mode client.",
    "frame-origin-mismatch": "The request did not originate from the framed DSH origin.",
    "invalid-target-uri": "The target must be an absolute file: URL or an absolute path.",
    "invalid-target-position": "line and column must be non-negative integers.",
    "workspace-UNBOUND": "No workspace folder is open, so no workspace file can be opened.",
    "unsupported-root-scheme": "The workspace has no local file: root to open files in.",
    "outside-workspace": "The target is outside every workspace root declared by this window.",
    "outside-workspace-realpath":
      "The target resolves outside the workspace roots (symbolic link or junction).",
    "path-unresolvable": "The target does not exist or cannot be resolved.",
    "root-unresolvable": "The workspace root cannot be resolved on disk.",
    "not-a-file": "The target is not a regular file.",
    [UNSUPPORTED_OPERATION_REASON]: "This operation is not supported by the editor bridge.",
  };
  return messages[reason] ?? `The editor open request was refused (${reason}).`;
}

/** Result of validating one raw request. */
export type ParseEditorOpenResult =
  { ok: true; request: EditorOpenRequest } | { ok: false; reason: string; requestId?: string };

/** Whether a raw value is a non-array object. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Constant-time comparison of two text secrets.
 *
 * Both values are hashed to a fixed-size digest first, so neither the length nor
 * the content of the expected nonce can be learned from the comparison time.
 */
function constantTimeEqualText(left: string, right: string): boolean {
  const leftDigest = createHash("sha256").update(left, "utf8").digest();
  const rightDigest = createHash("sha256").update(right, "utf8").digest();
  return timingSafeEqual(leftDigest, rightDigest);
}

/** A target position defaults to 0 when absent; anything else must be a whole >= 0. */
function normalizePosition(value: unknown): number | null {
  if (value === undefined) return 0;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0) return null;
  return value;
}

/**
 * Validate one raw editor-open request against the controlled instance context.
 *
 * The check order is deliberate (message, protocol, correlation id, instance,
 * nonce, source, frame origin, target, position) so a failure is attributed to the
 * first failing fact and no downstream check can be reached with unvalidated input.
 */
export function parseEditorOpenRequest(
  raw: unknown,
  context: EditorBridgeContext,
  options: { platform?: NodeJS.Platform } = {},
): ParseEditorOpenResult {
  if (!isRecord(raw) || raw.type !== EDITOR_OPEN_MESSAGE) {
    return { ok: false, reason: "unsupported-message" };
  }
  if (raw.protocolVersion !== EDITOR_BRIDGE_PROTOCOL_VERSION) {
    return { ok: false, reason: "unsupported-protocol" };
  }
  const requestId = raw.requestId;
  if (typeof requestId !== "string" || !REQUEST_ID_PATTERN.test(requestId)) {
    // Echo the offending id only when it at least was a string, so the caller can
    // correlate the rejection; it is never trusted for anything else.
    return typeof requestId === "string"
      ? { ok: false, reason: "invalid-request-id", requestId }
      : { ok: false, reason: "invalid-request-id" };
  }
  const contextInstanceId = context.instanceId;
  if (typeof contextInstanceId !== "string" || contextInstanceId === "") {
    // A context without a controlled instance can never authenticate a request.
    return { ok: false, reason: "unauthenticated", requestId };
  }
  const instanceId = raw.instanceId;
  if (typeof instanceId !== "string" || instanceId === "") {
    return { ok: false, reason: "unauthenticated", requestId };
  }
  if (instanceId !== contextInstanceId) {
    return { ok: false, reason: "instance-mismatch", requestId };
  }
  const nonce = raw.nonce;
  if (
    typeof context.nonce !== "string" ||
    context.nonce === "" ||
    typeof nonce !== "string" ||
    nonce === "" ||
    !constantTimeEqualText(nonce, context.nonce)
  ) {
    return { ok: false, reason: "unauthorized", requestId };
  }
  const source = raw.source;
  if (context.source !== EDITOR_BRIDGE_SOURCE) {
    // Only the ca-mode client may ask the editor to open anything.
    return { ok: false, reason: "unsupported-source", requestId };
  }
  if (typeof source !== "string" || source !== context.source) {
    return { ok: false, reason: "unsupported-source", requestId };
  }
  const frameOrigin = raw.frameOrigin;
  if (typeof frameOrigin !== "string" || frameOrigin !== context.frameOrigin) {
    return { ok: false, reason: "frame-origin-mismatch", requestId };
  }
  const target = raw.target;
  if (!isRecord(target)) {
    return { ok: false, reason: "invalid-target-uri", requestId };
  }
  // Accept either the canonical absolute `file:` URI or an absolute fs path (the
  // candidate message shape a DSH client hook can produce without URL encoding).
  const platform = options.platform ?? process.platform;
  const pathApi = platform === "win32" ? path.win32 : path.posix;
  let fsPath: string | null = null;
  if (typeof target.uri === "string" && target.uri !== "") {
    let url: URL;
    try {
      url = new URL(target.uri);
    } catch {
      return { ok: false, reason: "invalid-target-uri", requestId };
    }
    if (
      url.protocol !== TARGET_PROTOCOL ||
      url.username !== "" ||
      url.password !== "" ||
      url.search !== "" ||
      url.hash !== ""
    ) {
      return { ok: false, reason: "invalid-target-uri", requestId };
    }
    try {
      fsPath = fileURLToPath(url);
    } catch {
      return { ok: false, reason: "invalid-target-uri", requestId };
    }
  } else if (typeof target.path === "string" && target.path !== "") {
    fsPath = target.path;
  } else {
    return { ok: false, reason: "invalid-target-uri", requestId };
  }
  if (fsPath === null || !pathApi.isAbsolute(fsPath)) {
    return { ok: false, reason: "invalid-target-uri", requestId };
  }
  let normalizedUri: string;
  try {
    normalizedUri = pathToFileURL(fsPath).href;
  } catch {
    return { ok: false, reason: "invalid-target-uri", requestId };
  }
  const line = normalizePosition(target.line);
  const column = normalizePosition(target.column);
  if (line === null || column === null) {
    return { ok: false, reason: "invalid-target-position", requestId };
  }
  const request: EditorOpenRequest = {
    type: EDITOR_OPEN_MESSAGE,
    protocolVersion: EDITOR_BRIDGE_PROTOCOL_VERSION,
    requestId,
    instanceId,
    nonce,
    source,
    frameOrigin,
    target: Object.freeze({ uri: normalizedUri, fsPath, line, column }),
  };
  return { ok: true, request: Object.freeze(request) };
}

/** Platform-correct path API: a win32 path must be parsed as win32 even on POSIX. */
function pathApiFor(platform: NodeJS.Platform): typeof path.win32 {
  return platform === "win32" ? path.win32 : path.posix;
}

/** Normalize a path with the chosen platform and case-fold it on win32. */
function normalizeForPlatform(value: string, platform: NodeJS.Platform): string {
  const pathApi = pathApiFor(platform);
  const normalized = pathApi.normalize(value);
  return platform === "win32" ? normalized.toLowerCase() : normalized;
}

/** Drop a trailing separator while keeping the platform root (`C:\`, `/`). */
function trimTrailingSeparators(value: string, pathApi: typeof path.win32): string {
  const root = pathApi.parse(value).root;
  let result = value;
  while (result.length > root.length && result.endsWith(pathApi.sep)) {
    result = result.slice(0, -1);
  }
  return result;
}

/**
 * Whether `candidatePath` is lexically inside `rootPath`.
 *
 * Absolute-only, normalised, case-folded on win32, and separator-boundary aware:
 * `C:\w` does not contain `C:\workspace2\x`, and `/w` does not contain `/w2/x`.
 * A lexical match is not proof about symlinks or junctions; the editor bridge
 * additionally re-checks the resolved real paths.
 */
export function isPathWithin(
  rootPath: string,
  candidatePath: string,
  options: { platform?: NodeJS.Platform } = {},
): boolean {
  if (typeof rootPath !== "string" || rootPath === "") return false;
  if (typeof candidatePath !== "string" || candidatePath === "") return false;
  const platform = options.platform ?? process.platform;
  const pathApi = pathApiFor(platform);
  if (!pathApi.isAbsolute(rootPath) || !pathApi.isAbsolute(candidatePath)) return false;
  const root = trimTrailingSeparators(normalizeForPlatform(rootPath, platform), pathApi);
  const candidate = normalizeForPlatform(candidatePath, platform);
  if (root === "") return false;
  if (candidate === root) return true;
  const prefix = root.endsWith(pathApi.sep) ? root : `${root}${pathApi.sep}`;
  return candidate.startsWith(prefix);
}

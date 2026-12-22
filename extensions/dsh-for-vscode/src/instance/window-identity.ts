/**
 * Stable logical VS Code window identity.
 *
 * `vscode.env.sessionId` identifies one renderer/extension-host session, not the
 * window: it changes on every window reload. The extension host process id has
 * the same problem (it dies on reload), and a workspace key belongs to the
 * workspace rather than the window (two windows can open the same folders).
 *
 * VS Code gives every BrowserWindow its own log directory:
 *
 *   <user-data>/logs/<main-run>/window<N>/exthost/<extension-id>
 *
 * That directory is created once for the lifetime of the window, survives a
 * `Developer: Reload Window` and a reused-window native Open Folder, and is
 * distinct for two windows in the same main process. `context.logUri` is the
 * supported extension API that exposes it. The main-process run marker
 * (`VSCODE_IPC_HOOK` carries a per-run GUID) keeps the identity from being
 * reused after a full VS Code restart, when the log directory name can collide
 * at second resolution and `VSCODE_PID` can be reused by the OS.
 *
 * If VS Code does not expose both that shape and a reliable main-process run
 * marker, the identity falls back to the renderer session id. A PID, the same
 * log-run directory name, or the same window number is not proof of a
 * cross-restart identity: that fallback deliberately does not claim one, so a
 * previous reload's record cannot be adopted by guessing (fail closed).
 */

import { createHash } from "node:crypto";

/** How a logical window identity was derived. */
export type WindowIdentitySource = "vscode-log-uri" | "vscode-session-id";

/** Stable identity of one logical VS Code window. */
export interface WindowIdentity {
  /** Stable logical window id persisted on instance records. */
  id: string;
  /** Whether the id has a reload-stable source or only the renderer session id. */
  source: WindowIdentitySource;
  /** The current `vscode.env.sessionId` (never used as the stable identity). */
  sessionId: string;
  /**
   * The previous record format's window id, accepted only while the current
   * renderer session still equals it. This migrates an existing record once.
   */
  legacyWindowId: string | null;
  /** The VS Code log-run directory name, when parsed. */
  logSession: string | null;
  /** The per-window log directory name (`window1`), when parsed. */
  logWindow: string | null;
  /** Opaque main-process run marker; null when no reliable marker is available. */
  mainRun: string | null;
  /** Main-process pid for diagnostics only; never proof of a logical window. */
  mainPid: string | null;
  /** True only when a per-run main-process marker proves reload stability. */
  reloadStable: boolean;
}

export interface WindowIdentityInput {
  /** `context.logUri.fsPath`, or null when VS Code supplies no log path. */
  logUriPath?: string | null;
  /** `vscode.env.sessionId`. */
  sessionId?: string | null;
  /** `process.env.VSCODE_IPC_HOOK` (contains the main-process run GUID). */
  ipcHook?: string | null;
  /**
   * `process.env.VSCODE_PID`. Kept for diagnostics and regression tests only:
   * the OS reuses pids, so it never proves a cross-restart identity.
   */
  mainPid?: string | number | null;
}

/** Parse `<logs>/<run>/window<N>/exthost/...` into its two window segments. */
export function parseVscodeWindowLogPath(
  logUriPath: string | null | undefined,
): { logSession: string; logWindow: string } | null {
  if (typeof logUriPath !== "string" || logUriPath.trim() === "") return null;
  const segments = logUriPath
    .split(/[\\/]+/u)
    .map((segment) => segment.trim())
    .filter((segment) => segment !== "");
  for (let index = segments.length - 2; index >= 1; index -= 1) {
    if (
      /^window\d+$/iu.test(segments[index] ?? "") &&
      (segments[index + 1] ?? "").toLowerCase() === "exthost"
    ) {
      const logSession = segments[index - 1] ?? "";
      if (logSession !== "") {
        return { logSession, logWindow: segments[index] as string };
      }
    }
  }
  return null;
}

function stableHash(parts: readonly string[]): string {
  return createHash("sha256").update(parts.join("\u001f")).digest("hex").slice(0, 24);
}

/**
 * Derive the stable logical window identity from VS Code's own window-scoped
 * data. The result is deterministic for the same window and unchanged by a
 * renderer reload; a different window, log run or main process run yields a
 * different id.
 */
export function deriveWindowIdentity(input: WindowIdentityInput): WindowIdentity {
  const sessionId = typeof input.sessionId === "string" ? input.sessionId.trim() : "";
  const parsed = parseVscodeWindowLogPath(input.logUriPath);
  const ipcHook = typeof input.ipcHook === "string" ? input.ipcHook.trim() : "";
  const mainPid =
    input.mainPid === null || input.mainPid === undefined ? "" : String(input.mainPid).trim();

  if (parsed !== null && ipcHook !== "") {
    const mainRun = `hook-${stableHash([`vscode-ipc-hook:${ipcHook}`])}`;
    return {
      id: `vw-${stableHash(["window-identity-v1", mainRun, parsed.logSession, parsed.logWindow])}`,
      source: "vscode-log-uri",
      sessionId,
      legacyWindowId: sessionId === "" ? null : sessionId,
      logSession: parsed.logSession,
      logWindow: parsed.logWindow,
      mainRun,
      mainPid: mainPid === "" ? null : mainPid,
      reloadStable: true,
    };
  }

  // Without a reliable main-process run marker, a log directory name (timestamp
  // at second resolution), its window number, or a PID cannot prove that this
  // is the same logical window after a restart. Fall back to the renderer
  // session id so a pre-reload record is never adopted by a guess.
  return {
    id: sessionId === "" ? "vscode-session-id-unavailable" : sessionId,
    source: "vscode-session-id",
    sessionId,
    legacyWindowId: null,
    logSession: parsed?.logSession ?? null,
    logWindow: parsed?.logWindow ?? null,
    mainRun: null,
    mainPid: mainPid === "" ? null : mainPid,
    reloadStable: false,
  };
}

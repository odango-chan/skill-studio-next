/**
 * Read-only check that a DSH Session really exists in one managed instance.
 *
 * DSH persists a Session as
 *   <DSH_HOME>/sessions/<project-dir>/<encoded-session-id>/session.v<N>.jsonl[.zstd]
 * with a few older/file-shaped layouts. The extension must never point the Web
 * UI at a Session it cannot prove exists: doing so would let DSH fall back to
 * creating a fresh Session while a restore is reported as successful.
 *
 * The scan is bounded and only reads directory names. It never creates, opens,
 * migrates or edits a Session log.
 */

import fs from "node:fs";
import path from "node:path";
import { isSafeSessionId } from "./contracts.js";

export interface SessionStoreCheck {
  exists: boolean;
  reason: string;
}

export interface SessionStoreCheckOptions {
  /** Maximum directory levels below `sessions/` (default 3). */
  maxDepth?: number;
  /** Maximum directory entries inspected (default 10_000). */
  maxEntries?: number;
}

/**
 * The same path-segment encoding DSH's JSONL session store uses. Kept local so
 * the extension does not depend on a DSH runtime package being resolvable.
 */
export function encodeSessionIdSegment(raw: string): string {
  if (raw.length === 0) throw new Error("cannot encode an empty session id");
  if (raw === ".") return "~002E";
  if (raw === "..") return "~002E~002E";
  let encoded = "";
  for (let index = 0; index < raw.length; index += 1) {
    const code = raw.charCodeAt(index);
    const character = String.fromCharCode(code);
    if (character !== "~" && /^[A-Za-z0-9._-]$/u.test(character)) {
      encoded += character;
    } else {
      encoded += `~${code.toString(16).toUpperCase().padStart(4, "0")}`;
    }
  }
  return encoded;
}

const KNOWN_LOG_SUFFIXES = [".jsonl", ".jsonl.zstd", ".jsonl.gz", ".json"] as const;

function errorCode(error: unknown): string | undefined {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === "string" ? code : undefined;
}

/**
 * Whether `sessionId` has a durable Session under `dshHome/sessions`.
 *
 * A missing store, an unreadable directory, an unexpected layout or a bounded
 * scan that did not finish are all reported as "not restorable" with a concrete
 * reason. The caller must fail closed and never substitute a new Session.
 */
export function sessionStoreContains(
  dshHome: string,
  sessionId: string,
  options: SessionStoreCheckOptions = {},
): SessionStoreCheck {
  if (!isSafeSessionId(sessionId)) {
    return { exists: false, reason: "invalid-session-id" };
  }
  if (typeof dshHome !== "string" || dshHome.trim() === "") {
    return { exists: false, reason: "missing-dsh-home" };
  }
  const root = path.join(dshHome, "sessions");
  let encodedId: string;
  try {
    encodedId = encodeSessionIdSegment(sessionId);
  } catch {
    return { exists: false, reason: "invalid-session-id" };
  }
  const maxDepth = Math.max(0, options.maxDepth ?? 3);
  const maxEntries = Math.max(1, options.maxEntries ?? 10_000);
  let entriesSeen = 0;
  const queue: Array<{ directory: string; depth: number }> = [{ directory: root, depth: 0 }];
  while (queue.length > 0) {
    const current = queue.shift() as { directory: string; depth: number };
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(current.directory, { withFileTypes: true });
    } catch (error) {
      if (errorCode(error) === "ENOENT") {
        return {
          exists: false,
          reason: current.depth === 0 ? "session-store-missing" : "session-store-entry-missing",
        };
      }
      return { exists: false, reason: "session-store-unreadable" };
    }
    for (const entry of entries) {
      entriesSeen += 1;
      if (entriesSeen > maxEntries) {
        return { exists: false, reason: "session-store-scan-limit" };
      }
      // Do not follow symlinks or special files: only real DSH-owned entries
      // count as proof that the recorded Session exists.
      if (entry.isDirectory()) {
        if (entry.name === encodedId) return { exists: true, reason: "found-session-directory" };
        if (current.depth < maxDepth) {
          queue.push({
            directory: path.join(current.directory, entry.name),
            depth: current.depth + 1,
          });
        }
        continue;
      }
      if (!entry.isFile()) continue;
      if (entry.name === encodedId) return { exists: true, reason: "found-session-file" };
      if (KNOWN_LOG_SUFFIXES.some((suffix) => entry.name === `${encodedId}${suffix}`)) {
        return { exists: true, reason: "found-session-log" };
      }
    }
  }
  return { exists: false, reason: "session-not-found" };
}

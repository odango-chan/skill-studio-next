/**
 * Read-only check that a DSH Session really exists in one managed instance.
 *
 * DSH persists a Session as
 *   <DSH_HOME>/sessions/<project-dir>/<encoded-session-id>/session.v<N>.jsonl[.zstd]
 * with a few older/file-shaped layouts. The extension must never point the Web
 * UI at a Session it cannot prove exists: doing so would let DSH fall back to
 * creating a fresh Session while a restore is reported as successful.
 *
 * The scan is bounded and only reads directory entries and metadata. A matching
 * directory is not enough: the durable canonical Session log must exist inside
 * it as a non-empty regular file. It never creates, opens, migrates or edits a
 * Session log.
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

/**
 * A committed Session log inside a Session directory. DSH writes
 * `session.jsonl[.zstd]` for version 0 and `session.vN.jsonl[.zstd]` for every
 * later generation; temporary/partial names are not proof of a durable Session.
 */
const CANONICAL_SESSION_LOG_FILENAME = /^session(?:\.v[1-9][0-9]*)?\.jsonl(?:\.zstd)?$/u;

interface ScanState {
  entriesSeen: number;
  maxEntries: number;
}

class ScanLimitExceeded extends Error {}

function countEntry(state: ScanState): void {
  state.entriesSeen += 1;
  if (state.entriesSeen > state.maxEntries) throw new ScanLimitExceeded();
}

function errorCode(error: unknown): string | undefined {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === "string" ? code : undefined;
}

/** Check file metadata only; lstat rejects symlinks and size rejects empty files. */
function isNonEmptyRegularFile(filePath: string): boolean {
  try {
    const metadata = fs.lstatSync(filePath);
    return metadata.isFile() && metadata.size > 0;
  } catch {
    return false;
  }
}

/**
 * Inspect one directory that was named like the requested Session id.
 *
 * The directory name alone proves nothing. Return "valid" only for a non-empty
 * canonical Session log that is a regular file. Non-regular or zero-length
 * canonical paths are reported as an incomplete Session directory, and a
 * directory with no canonical log name is reported as missing its log.
 */
function inspectSessionDirectory(
  directory: string,
  state: ScanState,
): { exists: boolean; reason: string } {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(directory, { withFileTypes: true });
  } catch (error) {
    if (errorCode(error) === "ENOENT") {
      return { exists: false, reason: "session-directory-missing" };
    }
    return { exists: false, reason: "session-directory-unreadable" };
  }
  if (entries.length === 0) {
    return { exists: false, reason: "session-directory-empty" };
  }
  let sawCanonicalName = false;
  for (const entry of entries) {
    countEntry(state);
    if (!CANONICAL_SESSION_LOG_FILENAME.test(entry.name)) continue;
    sawCanonicalName = true;
    // lstat checks metadata only and rejects symlinks without opening the log.
    if (!isNonEmptyRegularFile(path.join(directory, entry.name))) continue;
    return { exists: true, reason: "found-session-log-in-directory" };
  }
  return sawCanonicalName
    ? { exists: false, reason: "session-directory-incomplete" }
    : { exists: false, reason: "session-log-missing" };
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
  const scan: ScanState = { entriesSeen: 0, maxEntries };
  const queue: Array<{ directory: string; depth: number }> = [{ directory: root, depth: 0 }];
  let matchingDirectoryReason: string | null = null;
  try {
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
        countEntry(scan);
        // Do not follow symlinks or special files: only real DSH-owned entries
        // count as proof that the recorded Session exists.
        if (entry.isDirectory()) {
          if (entry.name === encodedId) {
            const check = inspectSessionDirectory(path.join(current.directory, entry.name), scan);
            if (check.exists) return check;
            matchingDirectoryReason ??= check.reason;
            continue;
          }
          if (current.depth < maxDepth) {
            queue.push({
              directory: path.join(current.directory, entry.name),
              depth: current.depth + 1,
            });
          }
          continue;
        }
        if (!entry.isFile()) continue;
        const isLegacySessionFile =
          entry.name === encodedId ||
          KNOWN_LOG_SUFFIXES.some((suffix) => entry.name === `${encodedId}${suffix}`);
        if (!isLegacySessionFile) continue;
        if (!isNonEmptyRegularFile(path.join(current.directory, entry.name))) continue;
        return {
          exists: true,
          reason: entry.name === encodedId ? "found-session-file" : "found-session-log",
        };
      }
    }
  } catch (error) {
    if (error instanceof ScanLimitExceeded) {
      return { exists: false, reason: "session-store-scan-limit" };
    }
    throw error;
  }
  return {
    exists: false,
    reason: matchingDirectoryReason ?? "session-not-found",
  };
}

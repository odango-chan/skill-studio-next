/**
 * Path safety primitives.
 *
 * Every filesystem decision of the Package Explorer goes through this module:
 *
 * - the boundary is the *physical* root of the opened workspace folder
 *   (`realpath`), never a string prefix of a `Uri`;
 * - membership is decided with `path.relative`, so `..` escapes, sibling
 *   prefixes and case differences cannot be smuggled in;
 * - `lstat` is used for every entry, so symbolic links and NTFS junctions are
 *   visible and are never followed, read through or recursed into.
 *
 * This module has no `vscode` dependency so it is unit testable directly.
 */

import { constants as fsConstants, realpathSync } from "node:fs";
import type { FileHandle } from "node:fs/promises";
import { lstat, open } from "node:fs/promises";
import path from "node:path";

/** Directory names that are never enumerated, compared case-insensitively. */
export const EXCLUDED_DIRECTORY_NAMES: ReadonlySet<string> = new Set([
  ".git",
  "node_modules",
  ".venv",
  "dist",
  "build",
  ".skill-studio",
]);

/** Maximum accepted length of the configured `skillsRoot` value. */
export const MAX_CONFIG_ROOT_LENGTH = 240;

/** Result of `lstat`-based classification of one path. */
export type PathKind = "file" | "directory" | "link" | "other" | "missing" | "unreadable";

/** Discriminated result of configured-root validation. */
export type ConfigRootValidation =
  { readonly ok: true; readonly value: string } | { readonly ok: false; readonly reason: string };

/** How a link target relates to the workspace boundary. */
export type LinkTargetClass = "internal" | "outside" | "unverifiable";

/** Result of walking a workspace-controlled path one component at a time. */
export interface ControlledPathResult {
  /** True only when every visited component was a real, non-link entry. */
  readonly ok: boolean;
  readonly path: string;
  readonly kind: PathKind | "invalid";
  readonly message?: string;
}

const WINDOWS_DRIVE_PREFIX = /^[A-Za-z]:/;
const FORBIDDEN_SEGMENT_CHARACTERS = '<>:"|?*';

/** Windows cannot represent these characters in a path segment. */
function hasForbiddenSegmentCharacter(segment: string): boolean {
  for (const character of segment) {
    const code = character.codePointAt(0) ?? 0;
    if (code < 0x20 || code === 0x7f) return true;
    if (FORBIDDEN_SEGMENT_CHARACTERS.includes(character)) return true;
  }
  return false;
}

/** Normalize a message out of an unknown thrown value. */
export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

/** Convert a platform path into the POSIX form used by the contract. */
export function toPosixPath(value: string): string {
  return value.split("\\").join("/");
}

/**
 * POSIX path of `candidatePath` relative to `basePath`.
 * Returns an empty string when both are the same path.
 */
export function toRelativePosix(basePath: string, candidatePath: string): string {
  return toPosixPath(path.relative(basePath, candidatePath));
}

/**
 * Boundary check that does not use string prefixes.
 *
 * `path.relative` on Windows is case-insensitive, so casing differences do not
 * produce false negatives, and a sibling such as `C:\ws-evil` is correctly
 * rejected for the boundary `C:\ws`.
 */
export function isPathInside(basePath: string, candidatePath: string): boolean {
  const relative = path.relative(basePath, candidatePath);
  if (relative === "") return true;
  if (path.isAbsolute(relative)) return false;
  const firstSegment = relative.split(path.sep)[0];
  return firstSegment !== "..";
}

/** Path equality after `path.resolve` (Windows path semantics are case-insensitive). */
export function samePath(left: string, right: string): boolean {
  return toRelativePosix(path.resolve(left), path.resolve(right)) === "";
}

/**
 * Validate an explicitly configured `skillsRoot`.
 *
 * The value must stay workspace-folder relative. Absolute paths, drive
 * letters, UNC prefixes, `.`/`..`, separators producing empty segments and
 * Windows-reserved characters are rejected so a bad configuration is reported
 * as `PROJECT_CONFIG_INVALID` instead of silently falling back.
 */
export function validateConfiguredRoot(raw: unknown): ConfigRootValidation {
  if (typeof raw !== "string") return { ok: false, reason: "skillsRoot must be a string" };
  const value = raw.trim();
  if (value === "") return { ok: false, reason: "skillsRoot must not be empty" };
  if (value.length > MAX_CONFIG_ROOT_LENGTH) {
    return { ok: false, reason: `skillsRoot must be at most ${MAX_CONFIG_ROOT_LENGTH} characters` };
  }
  if (value.includes("\u0000")) return { ok: false, reason: "skillsRoot must not contain NUL" };
  if (WINDOWS_DRIVE_PREFIX.test(value)) {
    return { ok: false, reason: "skillsRoot must be workspace-relative, not a drive path" };
  }
  if (value.startsWith("/") || value.startsWith("\\")) {
    return { ok: false, reason: "skillsRoot must be workspace-relative, not an absolute path" };
  }
  if (value.startsWith("~")) {
    return { ok: false, reason: "skillsRoot must not use home-directory expansion" };
  }
  const segments = value.split(/[\\/]/);
  for (const segment of segments) {
    if (segment === "") {
      return { ok: false, reason: "skillsRoot must not contain empty path segments" };
    }
    if (segment === "." || segment === "..") {
      return { ok: false, reason: "skillsRoot must not contain '.' or '..' segments" };
    }
    if (hasForbiddenSegmentCharacter(segment)) {
      return { ok: false, reason: `skillsRoot segment "${segment}" contains an invalid character` };
    }
    if (segment.endsWith(".") || segment.endsWith(" ")) {
      return {
        ok: false,
        reason: `skillsRoot segment "${segment}" must not end with a space or dot`,
      };
    }
  }
  return { ok: true, value: segments.join("/") };
}

/** `lstat`-based classification. Links are reported as `link`, never followed. */
export async function readPathKind(targetPath: string): Promise<PathKind> {
  try {
    const stats = await lstat(targetPath);
    if (stats.isSymbolicLink()) return "link";
    if (stats.isFile()) return "file";
    if (stats.isDirectory()) return "directory";
    return "other";
  } catch (error) {
    const code = (error as { code?: unknown }).code;
    if (code === "ENOENT") return "missing";
    return "unreadable";
  }
}

/**
 * Walk a path below `rootPhysicalPath` component by component.
 *
 * Every component is checked with `lstat` before it is traversed. A symbolic
 * link or NTFS junction at any position — intermediate or final — fails the
 * walk immediately. The final lstat alone is never trusted as a substitute for
 * checking every component: an internal link that aliases a perfectly valid
 * resource must still be refused.
 *
 * `rootPhysicalPath` is the canonical physical workspace root obtained by
 * `resolvePhysicalRoot`; links above the workspace boundary are not re-walked.
 */
export async function walkControlledPath(
  rootPhysicalPath: string,
  relativeSegments: readonly string[],
  options: {
    readonly expect?: "file" | "directory" | "any";
    readonly allowMissingFinal?: boolean;
  } = {},
): Promise<ControlledPathResult> {
  const expect = options.expect ?? "any";
  const allowMissingFinal = options.allowMissingFinal === true;
  const rootKind = await readPathKind(rootPhysicalPath);
  if (rootKind !== "directory") {
    return {
      ok: false,
      path: rootPhysicalPath,
      kind: rootKind === "missing" ? "missing" : rootKind === "link" ? "link" : "invalid",
      message: "The workspace root is not a real, non-link directory",
    };
  }

  let current = rootPhysicalPath;
  if (relativeSegments.length === 0) {
    const ok = expect === "directory" || expect === "any";
    return {
      ok,
      path: current,
      kind: "directory",
      ...(ok ? {} : { message: "The path is a directory, not a file" }),
    };
  }

  for (let index = 0; index < relativeSegments.length; index += 1) {
    const segment = relativeSegments[index] ?? "";
    const isFinal = index === relativeSegments.length - 1;
    if (
      segment === "" ||
      segment === "." ||
      segment === ".." ||
      segment.includes("/") ||
      segment.includes("\\") ||
      segment.includes("\u0000") ||
      segment.includes(":")
    ) {
      return {
        ok: false,
        path: current,
        kind: "invalid",
        message: `Invalid controlled path segment "${segment}"`,
      };
    }
    current = path.join(current, segment);
    const kind = await readPathKind(current);
    if (kind === "link") {
      return {
        ok: false,
        path: current,
        kind: "link",
        message: `Path component "${segment}" is a symbolic link or junction and was not traversed`,
      };
    }
    if (!isFinal) {
      if (kind === "missing") {
        return {
          ok: false,
          path: current,
          kind: "missing",
          message: `Intermediate directory "${segment}" is missing`,
        };
      }
      if (kind !== "directory") {
        return {
          ok: false,
          path: current,
          kind,
          message: `Intermediate component "${segment}" is not a directory`,
        };
      }
      continue;
    }
    if (kind === "missing") {
      if (allowMissingFinal) return { ok: true, path: current, kind };
      return {
        ok: false,
        path: current,
        kind,
        message: `Path component "${segment}" is missing`,
      };
    }
    if (expect === "any") return { ok: true, path: current, kind };
    if (kind !== expect) {
      return {
        ok: false,
        path: current,
        kind,
        message: `Path component "${segment}" is a ${kind}, expected a ${expect}`,
      };
    }
    return { ok: true, path: current, kind };
  }

  return { ok: false, path: current, kind: "invalid", message: "Controlled path was not resolved" };
}

/**
 * Canonical physical path.
 *
 * The native implementation is required on Windows: the plain `realpath`
 * preserves an 8.3 short name such as `C:\Users\Z00587~1\...`, so a workspace
 * opened through a short path would never compare equal to the long-form paths
 * produced by a scan, and every ownership check would fail. `realpath.native`
 * expands the short name.
 */
export function canonicalPath(targetPath: string): string | undefined {
  try {
    return realpathSync.native(targetPath);
  } catch {
    return undefined;
  }
}

/**
 * Resolve the physical root of a directory.
 * Returns `undefined` when the path is not an existing physical directory.
 */
export async function resolvePhysicalRoot(targetPath: string): Promise<string | undefined> {
  const resolved = canonicalPath(targetPath);
  if (resolved === undefined) return undefined;
  try {
    const stats = await lstat(resolved);
    if (!stats.isDirectory()) return undefined;
    return resolved;
  } catch {
    return undefined;
  }
}

/**
 * Classify the target of a link without ever reading through it.
 *
 * `realpath` only resolves the link metadata; no target content is read and the
 * link is never enumerated or recursed into.
 */
export async function classifyLinkTarget(
  rootPhysicalPath: string,
  linkPath: string,
): Promise<LinkTargetClass> {
  const resolved = canonicalPath(linkPath);
  if (resolved === undefined) return "unverifiable";
  return isPathInside(rootPhysicalPath, resolved) ? "internal" : "outside";
}

/** Result of opening one controlled regular file. */
export type ControlledOpenResult =
  | { readonly ok: true; readonly handle: FileHandle }
  | {
      readonly ok: false;
      readonly reason: "missing" | "unreadable" | "link";
      readonly message: string;
    };

/**
 * Open a regular file without following a final-component link where the
 * platform supports it, then re-verify the opened path against its controlled
 * physical identity.
 *
 * Guarantee boundary (P2-03): the component walk before this call, plus the
 * `fstat`/`lstat`/`realpath` checks after `open`, reject a link that is present
 * when those checks run. On Windows Node has no `O_NOFOLLOW` (the constant is
 * undefined) and `fs.open` follows a reparse point, so a hostile replacement
 * that is swapped in and back out strictly between `open()` and the post-open
 * checks cannot be made atomic by this runtime alone. The residual risk is
 * recorded in the evidence log; the code does not claim full TOCTOU removal.
 */
export async function openControlledRead(filePath: string): Promise<ControlledOpenResult> {
  const noFollow = fsConstants.O_NOFOLLOW as number | undefined;
  const flags =
    process.platform === "win32" ? fsConstants.O_RDONLY : fsConstants.O_RDONLY | (noFollow ?? 0);
  let handle: FileHandle;
  try {
    handle = await open(filePath, flags);
  } catch (error) {
    const code = (error as { code?: unknown }).code;
    if (code === "ENOENT") {
      return { ok: false, reason: "missing", message: "the file is missing" };
    }
    if (code === "ELOOP") {
      return {
        ok: false,
        reason: "link",
        message: "the final path component is a symbolic link and was not opened",
      };
    }
    return {
      ok: false,
      reason: "unreadable",
      message: `the file could not be opened: ${errorMessage(error)}`,
    };
  }

  const close = async (): Promise<void> => {
    await handle.close().catch(() => undefined);
  };
  try {
    const stats = await handle.stat();
    if (!stats.isFile()) {
      await close();
      return { ok: false, reason: "unreadable", message: "the path is not a regular file" };
    }
    const linkStats = await lstat(filePath);
    if (linkStats.isSymbolicLink()) {
      await close();
      return {
        ok: false,
        reason: "link",
        message: "the path became a symbolic link or junction before it could be verified",
      };
    }
    const canonical = canonicalPath(filePath);
    if (canonical === undefined || !samePath(canonical, filePath)) {
      await close();
      return {
        ok: false,
        reason: "link",
        message: "the opened path is not the expected controlled physical file",
      };
    }
    return { ok: true, handle };
  } catch (error) {
    await close();
    return {
      ok: false,
      reason: "unreadable",
      message: `the file could not be verified: ${errorMessage(error)}`,
    };
  }
}

/**
 * Re-verify a directory after listing it: it must still be a real non-link
 * directory whose canonical path equals the controlled physical path and stays
 * inside the workspace root. This narrows the readdir/lstat race; it cannot
 * make an in-place swap atomic on Windows (see `openControlledRead`).
 */
export async function verifyControlledDirectory(
  directoryPath: string,
  rootPhysicalPath: string,
): Promise<boolean> {
  const kind = await readPathKind(directoryPath);
  if (kind !== "directory") return false;
  const canonical = canonicalPath(directoryPath);
  if (canonical === undefined) return false;
  return isPathInside(rootPhysicalPath, canonical) && samePath(canonical, directoryPath);
}

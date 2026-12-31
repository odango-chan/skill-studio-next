/**
 * Workspace-relative targeting of verified dependency snapshot paths.
 *
 * This module has no `vscode` dependency. Both the public API and native
 * commands use it after obtaining a fresh dependency report, so a cached tree
 * node or a stale snapshot projection can never grant access on its own.
 */

import type { ScannedDependency, ScannedDependencyReport } from "./types";

export const SNAPSHOT_DIRECTORY_NAME = ".skill-studio";
export const SNAPSHOT_STORE_DIRECTORY = "dependencies";

const SNAPSHOT_HEX_PATTERN = /^[0-9a-f]{64}$/;

/** A verified snapshot vpath, expressed relative to its owning Workspace Folder. */
export interface SnapshotTarget {
  readonly dependency: ScannedDependency;
  readonly snapshotDigest: string;
  readonly snapshotRootRelative: string;
  /** Workspace-folder-relative path (POSIX separators). */
  readonly relativePath: string;
  /** Path inside the content-addressed snapshot directory; empty for its root. */
  readonly innerPath: string;
  readonly isDirectory: boolean;
  readonly isSnapshotRoot: boolean;
}

/** Workspace-relative root directory of one content-addressed snapshot. */
export function snapshotRootRelativePath(snapshotDigest: string): string {
  return `${SNAPSHOT_DIRECTORY_NAME}/${SNAPSHOT_STORE_DIRECTORY}/${snapshotDigest.slice("sha256:".length)}`;
}

/** True when a path belongs under the reserved snapshot store directory. */
export function isSnapshotStorePath(relativePath: string): boolean {
  return (
    relativePath === SNAPSHOT_DIRECTORY_NAME ||
    relativePath.startsWith(`${SNAPSHOT_DIRECTORY_NAME}/`)
  );
}

function safeRelativeSegments(relativePath: string): string[] | undefined {
  if (relativePath === "" || relativePath.includes("\\") || relativePath.startsWith("/")) {
    return undefined;
  }
  const segments = relativePath.split("/");
  if (
    segments.some(
      (segment) =>
        segment === "" ||
        segment === "." ||
        segment === ".." ||
        segment.includes(":") ||
        segment.includes("\u0000"),
    )
  ) {
    return undefined;
  }
  return segments;
}

/**
 * Resolve one workspace-relative snapshot path against a fresh dependency
 * report. Only READY dependencies and only locked files (or their directory
 * prefixes) are accepted.
 */
export function findSnapshotTarget(
  report: ScannedDependencyReport,
  relativePath: string,
): SnapshotTarget | undefined {
  const segments = safeRelativeSegments(relativePath);
  if (
    segments === undefined ||
    segments.length < 3 ||
    segments[0] !== SNAPSHOT_DIRECTORY_NAME ||
    segments[1] !== SNAPSHOT_STORE_DIRECTORY
  ) {
    return undefined;
  }
  const hex = segments[2] ?? "";
  if (!SNAPSHOT_HEX_PATTERN.test(hex)) return undefined;
  const snapshotDigest = `sha256:${hex}`;
  const dependency = report.dependencies.find(
    (candidate) => candidate.status === "READY" && candidate.snapshotDigest === snapshotDigest,
  );
  if (dependency === undefined) return undefined;
  const innerPath = segments.slice(3).join("/");
  const snapshotRootRelative = snapshotRootRelativePath(snapshotDigest);
  if (innerPath === "") {
    return {
      dependency,
      snapshotDigest,
      snapshotRootRelative,
      relativePath,
      innerPath,
      isDirectory: true,
      isSnapshotRoot: true,
    };
  }
  if (dependency.files.some((file) => file.path === innerPath)) {
    return {
      dependency,
      snapshotDigest,
      snapshotRootRelative,
      relativePath,
      innerPath,
      isDirectory: false,
      isSnapshotRoot: false,
    };
  }
  if (dependency.files.some((file) => file.path.startsWith(`${innerPath}/`))) {
    return {
      dependency,
      snapshotDigest,
      snapshotRootRelative,
      relativePath,
      innerPath,
      isDirectory: true,
      isSnapshotRoot: false,
    };
  }
  return undefined;
}

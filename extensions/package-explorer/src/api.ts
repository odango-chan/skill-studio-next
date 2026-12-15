/**
 * Public, versioned, read-only extension API (A1 / I-05).
 *
 * The API is a thin projection over the single `PackageExplorerService`, so the
 * Tree views and any consumer always observe the same scan results. Public
 * object shapes are the FD-A-01 §3.6 field sets only; internal scan models are
 * converted here and are not leaked across the extension boundary.
 *
 * Errors are thrown as `ExplorerError` instances that carry a stable `code`.
 * Consumers must branch on `code` and must not use `instanceof`, because the
 * value crosses an extension boundary.
 */

import path from "node:path";
import * as vscode from "vscode";

import { isPathInside, resolvePhysicalRoot, toRelativePosix, walkControlledPath } from "./paths";
import type { FolderSnapshot, PackageExplorerService } from "./service";
import type {
  DependencyDiagnosticCode,
  DependencyInfo,
  ExplorerApiV1,
  ExplorerChange,
  ExplorerErrorCode,
  ExplorerErrorShape,
  PackageInfo,
  ResourceInfo,
  ScannedDependency,
  ScannedResource,
} from "./types";
import { API_VERSION, ExplorerError, isExplorerErrorValue } from "./types";

const EXPLORER_ERROR_CODES: ReadonlySet<string> = new Set<ExplorerErrorCode>([
  "NO_WORKSPACE",
  "OUTSIDE_WORKSPACE",
  "UNSUPPORTED_SCHEME",
  "NOT_FOUND",
  "NOT_READABLE",
  "INVALID_PACKAGE",
  "PROJECT_CONFIG_INVALID",
  "LOCKED_SNAPSHOT_MISSING",
  "LOCKED_SNAPSHOT_CORRUPT",
]);

const DEPENDENCY_DIAGNOSTIC_CODES: ReadonlySet<string> = new Set<DependencyDiagnosticCode>([
  "DEPENDENCY_UNLOCKED",
  "GIT_REVISION_NOT_PINNED",
  "LOCKED_SNAPSHOT_MISSING",
  "LOCKED_SNAPSHOT_CORRUPT",
  "LOCK_SOURCE_MISMATCH",
  "ORPHAN_LOCK",
  "DUPLICATE_DEPENDENCY_ID",
  "DEPENDENCY_LOCK_INVALID",
  "PROJECT_CONFIG_INVALID",
]);

const SNAPSHOT_DIRECTORY_NAME = ".skill-studio";
const SNAPSHOT_STORE_DIRECTORY = "dependencies";

interface FolderMatch {
  readonly folder: vscode.WorkspaceFolder;
  readonly isRoot: boolean;
  readonly physicalRoot: string;
  readonly relativeSegments: readonly string[];
}

function samePath(left: string, right: string): boolean {
  return toRelativePosix(path.resolve(left), path.resolve(right)) === "";
}

function relativeSegmentsFrom(root: string, target: string): string[] | undefined {
  const resolvedRoot = path.resolve(root);
  const resolvedTarget = path.resolve(target);
  if (samePath(resolvedRoot, resolvedTarget)) return [];
  if (!isPathInside(resolvedRoot, resolvedTarget)) return undefined;
  const relative = path.relative(resolvedRoot, resolvedTarget);
  if (relative === "" || path.isAbsolute(relative)) return undefined;
  const segments = relative.split(path.sep);
  if (segments.some((segment) => segment === "" || segment === "." || segment === "..")) {
    return undefined;
  }
  return segments;
}

/**
 * Find the workspace folder that owns a raw file URI.
 *
 * Ownership uses the raw URI path against both the raw folder root and the
 * canonical physical root (for Windows short paths), but the target path is
 * never canonicalized here. That keeps a symlink alias from being mistaken for
 * a legitimate root or resource; component walking happens before any match.
 */
async function findOwningFolder(
  folders: readonly vscode.WorkspaceFolder[],
  uri: vscode.Uri,
): Promise<FolderMatch | undefined> {
  const target = path.resolve(uri.fsPath);
  let bestInside: FolderMatch | undefined;
  for (const folder of folders) {
    const rawRoot = path.resolve(folder.uri.fsPath);
    const physicalRoot = (await resolvePhysicalRoot(rawRoot)) ?? rawRoot;
    if (samePath(rawRoot, target) || samePath(physicalRoot, target)) {
      return { folder, isRoot: true, physicalRoot, relativeSegments: [] };
    }
    let segments = relativeSegmentsFrom(rawRoot, target);
    if (segments === undefined) segments = relativeSegmentsFrom(physicalRoot, target);
    if (segments === undefined) continue;
    if (bestInside === undefined || physicalRoot.length > bestInside.physicalRoot.length) {
      bestInside = { folder, isRoot: false, physicalRoot, relativeSegments: segments };
    }
  }
  return bestInside;
}

function toExplorerErrorCode(code: string): ExplorerErrorCode {
  return EXPLORER_ERROR_CODES.has(code) ? (code as ExplorerErrorCode) : "INVALID_PACKAGE";
}

function toDependencyDiagnosticCode(code: string): DependencyDiagnosticCode {
  return DEPENDENCY_DIAGNOSTIC_CODES.has(code)
    ? (code as DependencyDiagnosticCode)
    : "DEPENDENCY_LOCK_INVALID";
}

function toErrorShape(diagnostic: FolderSnapshot["package"]["error"]): ExplorerErrorShape | null {
  if (diagnostic === null) return null;
  const code = toExplorerErrorCode(diagnostic.code);
  return {
    code,
    message: diagnostic.message,
    ...(diagnostic.path === undefined ? {} : { uri: vscode.Uri.file(diagnostic.path).toString() }),
  };
}

function toExplorerError(error: ExplorerErrorShape): ExplorerError {
  return new ExplorerError(error.code, error.message, {
    ...(error.uri === undefined ? {} : { uri: error.uri }),
    ...(error.detail === undefined ? {} : { detail: error.detail }),
  });
}

/** Convert a published folder snapshot into the public `PackageInfo` shape. */
export function toPackageInfo(snapshot: FolderSnapshot): PackageInfo {
  const { package: scanned, folder } = snapshot;
  const error = toErrorShape(scanned.error);
  return {
    packageUri: folder.uri,
    workspaceUri: folder.uri,
    skillsRootUri: scanned.skillsRootPath === null ? null : vscode.Uri.file(scanned.skillsRootPath),
    displayName: scanned.name,
    discovery: scanned.rootMode,
    status: scanned.status,
    diagnosticCode: error === null ? null : error.code,
    diagnosticMessage: error === null ? null : error.message,
  };
}

/** Convert one scanned package file into the public `ResourceInfo` shape. */
export function toResourceInfo(snapshot: FolderSnapshot, resource: ScannedResource): ResourceInfo {
  return {
    uri: vscode.Uri.file(resource.path),
    packageUri: snapshot.folder.uri,
    workspaceUri: snapshot.folder.uri,
    relativePath: resource.relativePath,
    kind: resource.kind,
    isDirectory: false,
  };
}

function snapshotDirectoryUri(snapshot: FolderSnapshot, digest: string): vscode.Uri {
  return vscode.Uri.file(
    path.join(
      snapshot.package.physicalRoot,
      SNAPSHOT_DIRECTORY_NAME,
      SNAPSHOT_STORE_DIRECTORY,
      digest.slice("sha256:".length),
    ),
  );
}

function toDependencyInfo(snapshot: FolderSnapshot, dependency: ScannedDependency): DependencyInfo {
  const diagnostic = dependency.diagnostic;
  return {
    projectUri: snapshot.folder.uri,
    alias: dependency.alias,
    kind: dependency.kind,
    source: dependency.source,
    snapshotDigest: dependency.snapshotDigest,
    snapshotUri:
      dependency.status === "READY" && dependency.snapshotDigest !== null
        ? snapshotDirectoryUri(snapshot, dependency.snapshotDigest)
        : null,
    status: dependency.status,
    diagnosticCode: diagnostic === null ? null : toDependencyDiagnosticCode(diagnostic.code),
    diagnosticMessage: diagnostic === null ? null : diagnostic.message,
  };
}

function findReadySnapshotResource(
  snapshot: FolderSnapshot,
  relativePath: string,
): ResourceInfo | undefined {
  for (const dependency of snapshot.dependencies.dependencies) {
    if (dependency.status !== "READY" || dependency.snapshotDigest === null) continue;
    const digest = dependency.snapshotDigest.slice("sha256:".length);
    const base = `${SNAPSHOT_DIRECTORY_NAME}/${SNAPSHOT_STORE_DIRECTORY}/${digest}`;
    for (const file of dependency.files) {
      if (`${base}/${file.path}` !== relativePath) continue;
      return {
        uri: vscode.Uri.file(
          path.join(
            snapshot.package.physicalRoot,
            SNAPSHOT_DIRECTORY_NAME,
            SNAPSHOT_STORE_DIRECTORY,
            digest,
            ...file.path.split("/"),
          ),
        ),
        packageUri: snapshot.folder.uri,
        workspaceUri: snapshot.folder.uri,
        relativePath,
        kind: "Other",
        isDirectory: false,
      };
    }
  }
  return undefined;
}

function unsupportedScheme(uri: vscode.Uri): ExplorerError {
  return new ExplorerError("UNSUPPORTED_SCHEME", `Unsupported URI scheme: ${uri.scheme}`, {
    uri: uri.toString(),
  });
}

/** Implementation of `ExplorerApiV1`. */
export function createExplorerApi(service: PackageExplorerService): ExplorerApiV1 {
  return {
    apiVersion: API_VERSION,
    onDidChange: service.onDidChange,

    async listPackages(workspaceUri?: vscode.Uri): Promise<PackageInfo[]> {
      const folders = service.listFolders();
      let targets: readonly vscode.WorkspaceFolder[] = folders;
      if (workspaceUri !== undefined) {
        if (workspaceUri.scheme !== "file") throw unsupportedScheme(workspaceUri);
        if (folders.length === 0) {
          throw new ExplorerError(
            "OUTSIDE_WORKSPACE",
            "The given URI is not an open workspace folder",
            { uri: workspaceUri.toString() },
          );
        }
        const owner = await findOwningFolder(folders, workspaceUri);
        if (owner === undefined) {
          throw new ExplorerError(
            "OUTSIDE_WORKSPACE",
            "The given URI is outside every open workspace folder",
            { uri: workspaceUri.toString() },
          );
        }
        if (!owner.isRoot) {
          throw new ExplorerError("INVALID_PACKAGE", "The given URI is not a Project root", {
            uri: workspaceUri.toString(),
          });
        }
        targets = [owner.folder];
      }

      const packages: PackageInfo[] = [];
      for (const folder of targets) {
        // A failure of one Project must never hide the others.
        try {
          const snapshot = await service.ensureSnapshot(folder);
          if (snapshot === undefined) {
            packages.push({
              packageUri: folder.uri,
              workspaceUri: folder.uri,
              skillsRootUri: null,
              displayName: folder.name,
              discovery: "skills-root",
              status: "ERROR",
              diagnosticCode: "OUTSIDE_WORKSPACE",
              diagnosticMessage: "The Package projection is not available",
            });
          } else {
            packages.push(toPackageInfo(snapshot));
          }
        } catch (error) {
          packages.push({
            packageUri: folder.uri,
            workspaceUri: folder.uri,
            skillsRootUri: null,
            displayName: folder.name,
            discovery: "skills-root",
            status: "ERROR",
            diagnosticCode: isExplorerErrorValue(error)
              ? toExplorerErrorCode(error.code)
              : "INVALID_PACKAGE",
            diagnosticMessage: error instanceof Error ? error.message : String(error),
          });
        }
      }
      return packages;
    },

    async listResources(packageUri: vscode.Uri): Promise<ResourceInfo[]> {
      if (!packageUri) {
        throw new ExplorerError("OUTSIDE_WORKSPACE", "listResources requires a Project URI");
      }
      if (packageUri.scheme !== "file") throw unsupportedScheme(packageUri);
      const folders = service.listFolders();
      const owner = await findOwningFolder(folders, packageUri);
      if (owner === undefined) {
        throw new ExplorerError(
          "OUTSIDE_WORKSPACE",
          owner === undefined && folders.length === 0
            ? "No workspace folder is open"
            : "The given URI is outside every open workspace folder",
          { uri: packageUri.toString() },
        );
      }
      if (!owner.isRoot) {
        throw new ExplorerError("INVALID_PACKAGE", "The given URI is not a Project root", {
          uri: packageUri.toString(),
        });
      }
      const snapshot = await service.ensureSnapshot(owner.folder);
      if (snapshot === undefined) {
        throw new ExplorerError(
          "OUTSIDE_WORKSPACE",
          "The Project is no longer open in the workspace",
          { uri: packageUri.toString() },
        );
      }
      const error = toErrorShape(snapshot.package.error);
      if (error !== null) throw toExplorerError(error);
      return snapshot.package.resources.map((resource) => toResourceInfo(snapshot, resource));
    },

    async getDependencies(projectUri: vscode.Uri): Promise<DependencyInfo[]> {
      if (!projectUri) {
        throw new ExplorerError("NO_WORKSPACE", "getDependencies requires an explicit Project URI");
      }
      if (projectUri.scheme !== "file") throw unsupportedScheme(projectUri);
      const folders = service.listFolders();
      const owner = await findOwningFolder(folders, projectUri);
      if (owner === undefined) {
        throw new ExplorerError(
          "OUTSIDE_WORKSPACE",
          folders.length === 0
            ? "No workspace folder is open"
            : "The given URI is outside every open workspace folder",
          { uri: projectUri.toString() },
        );
      }
      if (!owner.isRoot) {
        throw new ExplorerError("INVALID_PACKAGE", "The given URI is not a Project root", {
          uri: projectUri.toString(),
        });
      }
      const snapshot = await service.ensureSnapshot(owner.folder);
      if (snapshot === undefined) {
        throw new ExplorerError(
          "OUTSIDE_WORKSPACE",
          "The Project is no longer open in the workspace",
          { uri: projectUri.toString() },
        );
      }
      const report = snapshot.dependencies;
      if (report.configInvalid) {
        throw new ExplorerError(
          "PROJECT_CONFIG_INVALID",
          report.diagnostics[0]?.message ?? "The Project dependency configuration is invalid",
          { uri: projectUri.toString() },
        );
      }
      return report.dependencies.map((dependency) => toDependencyInfo(snapshot, dependency));
    },

    async resolveResource(uri: vscode.Uri): Promise<ResourceInfo | undefined> {
      if (!uri) return undefined;
      if (uri.scheme !== "file") throw unsupportedScheme(uri);
      const folders = service.listFolders();
      const owner = await findOwningFolder(folders, uri);
      if (owner === undefined) {
        throw new ExplorerError(
          "OUTSIDE_WORKSPACE",
          "The URI is outside every open workspace folder",
          { uri: uri.toString() },
        );
      }
      if (owner.relativeSegments.length === 0) return undefined;

      // Reject raw link components before looking at any resource or snapshot.
      // The path is never canonicalized first, and an internal symlink alias is
      // not allowed to masquerade as a legitimate resource.
      const probe = await walkControlledPath(owner.physicalRoot, owner.relativeSegments, {
        expect: "file",
        allowMissingFinal: true,
      });
      if (!probe.ok || probe.kind !== "file") return undefined;

      const snapshot = await service.ensureSnapshot(owner.folder);
      if (snapshot === undefined) return undefined;
      const relativePath = toRelativePosix(owner.physicalRoot, probe.path);
      const resource = snapshot.package.resources.find(
        (candidate) => candidate.relativePath === relativePath,
      );
      if (resource !== undefined) return toResourceInfo(snapshot, resource);
      return findReadySnapshotResource(snapshot, relativePath);
    },

    async refresh(): Promise<void> {
      await service.refreshAll();
    },
  };
}

/** Re-export the change type for consumers that only import the API surface. */
export type { ExplorerChange };

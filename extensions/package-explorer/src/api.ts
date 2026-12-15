/**
 * Public, versioned, read-only extension API (A1 / I-05).
 *
 * The API is a thin projection over the single `PackageExplorerService`, so the
 * Tree views and any consumer always observe the same scan results.
 *
 * Errors are thrown as `ExplorerError` instances that carry a stable `code`.
 * Consumers must branch on `code` and must not use `instanceof`, because the
 * value crosses an extension boundary.
 */

import path from "node:path";
import * as vscode from "vscode";

import {
  classifyLinkTarget,
  errorMessage,
  isPathInside,
  readPathKind,
  resolvePhysicalRoot,
  toRelativePosix,
} from "./paths";
import type { FolderSnapshot, PackageExplorerService } from "./service";
import type {
  DependencyDiagnostic,
  DependencyDiagnosticCode,
  DependencyFileInfo,
  DependencyInfo,
  DependencyReport,
  ExplorerApiV1,
  ExplorerChange,
  ExplorerErrorCode,
  ExplorerErrorShape,
  PackageInfo,
  ResourceInfo,
  ScanDiagnostic,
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

function toErrorShape(diagnostic: ScanDiagnostic): ExplorerErrorShape {
  const code = EXPLORER_ERROR_CODES.has(diagnostic.code)
    ? (diagnostic.code as ExplorerErrorCode)
    : "INVALID_PACKAGE";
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
  return {
    uri: folder.uri,
    workspaceFolderUri: folder.uri,
    name: scanned.name,
    status: scanned.status,
    rootMode: scanned.rootMode,
    skillsRootUri: scanned.skillsRootPath === null ? null : vscode.Uri.file(scanned.skillsRootPath),
    skillCount: scanned.skills.length,
    resourceCount: scanned.resources.length,
    error: scanned.error === null ? null : toErrorShape(scanned.error),
  };
}

/** Convert one scanned resource into the public `ResourceInfo` shape. */
export function toResourceInfo(snapshot: FolderSnapshot, resource: ScannedResource): ResourceInfo {
  return {
    kind: resource.kind,
    uri: vscode.Uri.file(resource.path),
    name: resource.name,
    relativePath: resource.relativePath,
    packageUri: snapshot.folder.uri,
    workspaceFolderUri: snapshot.folder.uri,
    skillName: resource.skillName,
  };
}

function toDependencyDiagnostic(
  diagnostic: ScanDiagnostic | null,
  alias: string,
): DependencyDiagnostic | null {
  if (diagnostic === null) return null;
  const code = DEPENDENCY_DIAGNOSTIC_CODES.has(diagnostic.code)
    ? (diagnostic.code as DependencyDiagnosticCode)
    : "DEPENDENCY_LOCK_INVALID";
  return { code, message: diagnostic.message, alias };
}

function toDependencyInfo(snapshot: FolderSnapshot, dependency: ScannedDependency): DependencyInfo {
  const files: DependencyFileInfo[] = dependency.files.map((file) => ({
    path: file.path,
    size: file.size,
    sha256: file.sha256,
  }));
  return {
    projectUri: snapshot.folder.uri,
    alias: dependency.alias,
    kind: dependency.kind,
    status: dependency.status,
    snapshotDigest: dependency.snapshotDigest,
    resolvedRevision: dependency.resolvedRevision,
    files,
    diagnostic: toDependencyDiagnostic(dependency.diagnostic, dependency.alias),
  };
}

function samePath(left: string, right: string): boolean {
  return toRelativePosix(left, right) === "";
}

/** Implementation of `ExplorerApiV1`. */
export function createExplorerApi(service: PackageExplorerService): ExplorerApiV1 {
  const requireWorkspaceFolders = (): readonly vscode.WorkspaceFolder[] => {
    const folders = service.listFolders();
    if (folders.length === 0) {
      throw new ExplorerError("NO_WORKSPACE", "No workspace folder is open");
    }
    return folders;
  };

  const requireSnapshot = async (folder: vscode.WorkspaceFolder): Promise<FolderSnapshot> => {
    const snapshot = await service.ensureSnapshot(folder);
    if (snapshot === undefined) {
      throw new ExplorerError("NOT_FOUND", "The Package projection is not available", {
        uri: folder.uri.toString(),
      });
    }
    return snapshot;
  };

  return {
    apiVersion: API_VERSION,
    onDidChange: service.onDidChange,

    async listPackages(workspaceUri?: vscode.Uri): Promise<PackageInfo[]> {
      const folders = requireWorkspaceFolders();
      let targets: readonly vscode.WorkspaceFolder[] = folders;
      if (workspaceUri !== undefined) {
        targets = folders.filter((folder) => samePath(folder.uri.fsPath, workspaceUri.fsPath));
        if (targets.length === 0) {
          throw new ExplorerError("NO_WORKSPACE", "The given URI is not an open workspace folder", {
            uri: workspaceUri.toString(),
          });
        }
      }
      const packages: PackageInfo[] = [];
      for (const folder of targets) {
        // A failure of one Project must never hide the others.
        try {
          packages.push(toPackageInfo(await requireSnapshot(folder)));
        } catch (error) {
          packages.push({
            uri: folder.uri,
            workspaceFolderUri: folder.uri,
            name: folder.name,
            status: "ERROR",
            rootMode: "skills-root",
            skillsRootUri: null,
            skillCount: 0,
            resourceCount: 0,
            error: {
              code: isExplorerErrorValue(error) ? error.code : "INVALID_PACKAGE",
              message: errorMessage(error),
            },
          });
        }
      }
      return packages;
    },

    async listResources(packageUri: vscode.Uri): Promise<ResourceInfo[]> {
      const folders = requireWorkspaceFolders();
      const folder = folders.find((entry) => samePath(entry.uri.fsPath, packageUri.fsPath));
      if (folder === undefined) {
        throw new ExplorerError("NOT_FOUND", "The given URI is not an open workspace folder", {
          uri: packageUri.toString(),
        });
      }
      const snapshot = await requireSnapshot(folder);
      if (snapshot.package.error !== null) {
        throw toExplorerError(toErrorShape(snapshot.package.error));
      }
      return snapshot.package.resources.map((resource) => toResourceInfo(snapshot, resource));
    },

    async getDependencies(projectUri: vscode.Uri): Promise<DependencyReport> {
      if (projectUri === undefined || projectUri === null) {
        throw new ExplorerError("NO_WORKSPACE", "getDependencies requires an explicit Project URI");
      }
      const folders = requireWorkspaceFolders();
      const folder = folders.find((entry) => samePath(entry.uri.fsPath, projectUri.fsPath));
      if (folder === undefined) {
        throw new ExplorerError("NOT_FOUND", "The given URI is not an open workspace folder", {
          uri: projectUri.toString(),
        });
      }
      const snapshot = await requireSnapshot(folder);
      return {
        projectUri: folder.uri,
        status: snapshot.dependencies.status,
        dependencies: snapshot.dependencies.dependencies.map((dependency) =>
          toDependencyInfo(snapshot, dependency),
        ),
        diagnostics: snapshot.dependencies.diagnostics.map((diagnostic) => ({
          code: DEPENDENCY_DIAGNOSTIC_CODES.has(diagnostic.code)
            ? (diagnostic.code as DependencyDiagnosticCode)
            : "DEPENDENCY_LOCK_INVALID",
          message: diagnostic.message,
          alias: diagnostic.path ?? null,
        })),
      };
    },

    async resolveResource(uri: vscode.Uri): Promise<ResourceInfo> {
      if (uri.scheme !== "file") {
        throw new ExplorerError("UNSUPPORTED_SCHEME", `Unsupported URI scheme: ${uri.scheme}`, {
          uri: uri.toString(),
        });
      }
      const folders = requireWorkspaceFolders();
      const targetPath = path.resolve(uri.fsPath);
      // Ownership is decided twice on purpose: once on the raw VS Code paths and
      // once on canonical `realpath` forms. A Windows workspace can be opened
      // through an 8.3 short name or a junction, so neither comparison alone is
      // sufficient and a string prefix test is never used.
      let owner: { folder: vscode.WorkspaceFolder; physicalRoot: string } | undefined;
      for (const folder of folders) {
        const rawRoot = path.resolve(folder.uri.fsPath);
        if (isPathInside(rawRoot, targetPath)) {
          const physicalRoot = (await resolvePhysicalRoot(rawRoot)) ?? rawRoot;
          owner = { folder, physicalRoot };
          break;
        }
        const physicalRoot = await resolvePhysicalRoot(rawRoot);
        if (physicalRoot === undefined) continue;
        const targetPhysical = await resolvePhysicalRoot(targetPath);
        if (targetPhysical !== undefined && isPathInside(physicalRoot, targetPhysical)) {
          owner = { folder, physicalRoot };
          break;
        }
      }
      if (owner === undefined) {
        throw new ExplorerError(
          "OUTSIDE_WORKSPACE",
          "The URI is outside every open workspace folder",
          { uri: uri.toString() },
        );
      }
      const snapshot = await requireSnapshot(owner.folder);
      const targetPhysical = (await resolvePhysicalRoot(targetPath)) ?? targetPath;
      const wanted = toRelativePosix(owner.physicalRoot, targetPhysical);
      const resource = snapshot.package.resources.find(
        (candidate) => toRelativePosix(owner.physicalRoot, candidate.path) === wanted,
      );
      if (resource !== undefined) return toResourceInfo(snapshot, resource);

      const kind = await readPathKind(targetPath);
      if (kind === "missing") {
        throw new ExplorerError("NOT_FOUND", "The URI does not exist", { uri: uri.toString() });
      }
      if (kind === "link") {
        const targetClass = await classifyLinkTarget(owner.physicalRoot, targetPath);
        throw new ExplorerError(
          targetClass === "outside" ? "OUTSIDE_WORKSPACE" : "NOT_READABLE",
          targetClass === "outside"
            ? "The link resolves outside the workspace folder and is never followed"
            : "Links are never followed and cannot be resolved as a resource",
          { uri: uri.toString() },
        );
      }
      if (kind === "unreadable") {
        throw new ExplorerError("NOT_READABLE", "The URI cannot be read", {
          uri: uri.toString(),
        });
      }
      throw new ExplorerError(
        "INVALID_PACKAGE",
        "The URI is not a resource of any discovered Package",
        { uri: uri.toString() },
      );
    },

    async refresh(): Promise<void> {
      await service.refreshAll();
    },
  };
}

/** Re-export the change type for consumers that only import the API surface. */
export type { ExplorerChange };

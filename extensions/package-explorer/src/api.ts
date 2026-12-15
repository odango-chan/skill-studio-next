/**
 * Public, versioned, read-only extension API (A1 / I-05).
 *
 * The API is a thin projection over the single `PackageExplorerService`, so the
 * Tree views and any consumer always observe the same scan results. Public
 * object shapes are the FD-A-01 §3.6 field sets only; internal scan models are
 * converted here and are not leaked across the extension boundary.
 *
 * Errors are thrown as `ExplorerError` instances that carry a stable `code`
 * (and the owning `Uri` when one applies). Consumers must branch on `code` and
 * must not use `instanceof`, because the value crosses an extension boundary.
 */

import { createHash } from "node:crypto";
import path from "node:path";
import * as vscode from "vscode";

import { canonicalJson } from "./dependencies";
import {
  classifyLinkTarget,
  isPathInside,
  resolvePhysicalRoot,
  toRelativePosix,
  walkControlledPath,
} from "./paths";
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
  ScanDiagnostic,
  ScannedDependency,
  ScannedResource,
} from "./types";
import { API_VERSION, ExplorerError, isExplorerErrorValue } from "./types";
import { localFileWorkspaceFolders } from "./workspace-scope";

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
 *
 * This physical-path ownership is the rule for Resource URIs
 * (`resolveResource`). Project-level APIs use `resolveProjectFolder`, which
 * requires the exact URI identity of a current `workspaceFolders` entry.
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

/**
 * Resolve the Project-level target URI (listPackages/listResources/
 * getDependencies).
 *
 * A Project URI must be exactly the URI of a current local `file:` workspace
 * folder. A different URI that happens to share the physical directory (a
 * junction alias, a short-name/long-name relationship or casing change) is
 * NOT a Project identity and is reported as OUTSIDE_WORKSPACE. A real
 * descendant URI inside a current folder keeps its INVALID_PACKAGE result.
 */
async function resolveProjectFolder(
  folders: readonly vscode.WorkspaceFolder[],
  uri: vscode.Uri,
): Promise<vscode.WorkspaceFolder> {
  const exact = folders.find((folder) => folder.uri.toString() === uri.toString());
  if (exact !== undefined) return exact;
  const owner = await findOwningFolder(folders, uri);
  if (owner !== undefined && !owner.isRoot) {
    throw invalidPackage(uri, "The given URI is not a Project root");
  }
  throw outsideWorkspace(
    uri,
    "The given URI is not the exact URI of a current local file workspace folder",
  );
}

function toExplorerErrorCode(code: string): ExplorerErrorCode {
  return EXPLORER_ERROR_CODES.has(code) ? (code as ExplorerErrorCode) : "INVALID_PACKAGE";
}

function toDependencyDiagnosticCode(code: string): DependencyDiagnosticCode {
  return DEPENDENCY_DIAGNOSTIC_CODES.has(code)
    ? (code as DependencyDiagnosticCode)
    : "DEPENDENCY_LOCK_INVALID";
}

function toErrorShape(diagnostic: ScanDiagnostic | null): ExplorerErrorShape | null {
  if (diagnostic === null) return null;
  const code = toExplorerErrorCode(diagnostic.code);
  return {
    code,
    message: diagnostic.message,
    ...(diagnostic.path === undefined ? {} : { uri: vscode.Uri.file(diagnostic.path) }),
  };
}

function toExplorerError(error: ExplorerErrorShape): ExplorerError {
  return new ExplorerError(error.code, error.message, error.uri);
}

/**
 * Summarize a declared dependency source as a stable type/identity digest.
 *
 * FD-A-01 §3.6 gives the public field the type `source: string` and §3.9
 * describes it as the source type / identity summary. The raw declaration
 * object (which may contain credentials or unrelated acquisition fields) is
 * never exposed: the summary is `"<type>:sha256:<hex>"` over the canonical
 * JSON form of the source, which still detects any source change through the
 * lock/declaration equality check.
 */
export function summarizeDependencySource(
  source: Readonly<Record<string, unknown>> | null,
): string {
  if (source === null) return "unknown";
  const sourceType =
    typeof source.type === "string" && source.type.length > 0 ? source.type : "unknown";
  let digest: string;
  try {
    digest = createHash("sha256").update(canonicalJson(source)).digest("hex");
  } catch {
    return `${sourceType}:unavailable`;
  }
  return `${sourceType}:sha256:${digest}`;
}

/** Convert a published folder snapshot into the public `PackageInfo` shape. */
export function toPackageInfo(snapshot: FolderSnapshot): PackageInfo {
  const { package: scanned, folder } = snapshot;
  const diagnostic = scanned.error ?? scanned.diagnostics[0] ?? null;
  const error = toErrorShape(diagnostic);
  // FD-A-01 A1-O2: a standalone-root Package exposes the Folder itself as its
  // skillsRoot URI; for configured-root a missing legal root keeps the
  // expected root URI, while an illegal configuration omits it entirely.
  const skillsRootUri =
    scanned.rootMode === "standalone-root"
      ? folder.uri
      : scanned.skillsRootPath === null
        ? undefined
        : vscode.Uri.file(scanned.skillsRootPath);
  return {
    packageUri: folder.uri,
    workspaceUri: folder.uri,
    ...(skillsRootUri === undefined ? {} : { skillsRootUri }),
    displayName: scanned.name,
    discovery: scanned.rootMode,
    status: scanned.status,
    ...(error === null ? {} : { diagnosticCode: error.code, diagnosticMessage: error.message }),
  };
}

/** Convert one scanned package file or directory into the public `ResourceInfo` shape. */
export function toResourceInfo(snapshot: FolderSnapshot, resource: ScannedResource): ResourceInfo {
  return {
    uri: vscode.Uri.file(resource.path),
    packageUri: snapshot.folder.uri,
    workspaceUri: snapshot.folder.uri,
    relativePath: resource.relativePath,
    kind: resource.kind,
    isDirectory: resource.isDirectory,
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
  const diagnosticCode =
    diagnostic === null ? undefined : toDependencyDiagnosticCode(diagnostic.code);
  return {
    projectUri: snapshot.folder.uri,
    alias: dependency.alias,
    kind: dependency.kind,
    source: summarizeDependencySource(dependency.source),
    ...(dependency.snapshotDigest === null ? {} : { snapshotDigest: dependency.snapshotDigest }),
    ...(dependency.status === "READY" && dependency.snapshotDigest !== null
      ? { snapshotUri: snapshotDirectoryUri(snapshot, dependency.snapshotDigest) }
      : {}),
    status: dependency.status,
    ...(diagnosticCode === undefined ? {} : { diagnosticCode }),
    ...(diagnostic === null ? {} : { diagnosticMessage: diagnostic.message }),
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
  return new ExplorerError("UNSUPPORTED_SCHEME", `Unsupported URI scheme: ${uri.scheme}`, uri);
}

function noWorkspace(message: string, uri?: vscode.Uri): ExplorerError {
  return new ExplorerError("NO_WORKSPACE", message, uri);
}

function outsideWorkspace(uri: vscode.Uri, message: string): ExplorerError {
  return new ExplorerError("OUTSIDE_WORKSPACE", message, uri);
}

function invalidPackage(uri: vscode.Uri, message: string): ExplorerError {
  return new ExplorerError("INVALID_PACKAGE", message, uri);
}

function errorPackageInfo(
  folder: vscode.WorkspaceFolder,
  code: ExplorerErrorCode,
  message: string,
): PackageInfo {
  return {
    packageUri: folder.uri,
    workspaceUri: folder.uri,
    displayName: folder.name,
    discovery: "configured-root",
    status: "ERROR",
    diagnosticCode: code,
    diagnosticMessage: message,
  };
}

/** Implementation of `ExplorerApiV1`. */
export function createExplorerApi(service: PackageExplorerService): ExplorerApiV1 {
  return {
    apiVersion: API_VERSION,
    onDidChange: service.onDidChange,

    async listPackages(workspaceUri?: vscode.Uri): Promise<readonly PackageInfo[]> {
      const folders = localFileWorkspaceFolders(service.listFolders());
      let targets: readonly vscode.WorkspaceFolder[] = folders;
      if (workspaceUri !== undefined) {
        if (workspaceUri.scheme !== "file") throw unsupportedScheme(workspaceUri);
        if (folders.length === 0) {
          throw noWorkspace("No local file workspace folder is open", workspaceUri);
        }
        targets = [await resolveProjectFolder(folders, workspaceUri)];
      }

      const packages: PackageInfo[] = [];
      for (const folder of targets) {
        // A failure of one Project must never hide the others.
        try {
          const snapshot = await service.ensureSnapshot(folder);
          if (snapshot === undefined) {
            packages.push(
              errorPackageInfo(
                folder,
                "OUTSIDE_WORKSPACE",
                "The Package projection is not available",
              ),
            );
          } else {
            packages.push(toPackageInfo(snapshot));
          }
        } catch (error) {
          packages.push(
            errorPackageInfo(
              folder,
              isExplorerErrorValue(error) ? toExplorerErrorCode(error.code) : "INVALID_PACKAGE",
              error instanceof Error ? error.message : String(error),
            ),
          );
        }
      }
      return packages;
    },

    async listResources(packageUri: vscode.Uri): Promise<readonly ResourceInfo[]> {
      if (!packageUri) {
        throw noWorkspace("listResources requires a Project URI");
      }
      if (packageUri.scheme !== "file") throw unsupportedScheme(packageUri);
      const folders = localFileWorkspaceFolders(service.listFolders());
      if (folders.length === 0) {
        throw noWorkspace("No local file workspace folder is open", packageUri);
      }
      const folder = await resolveProjectFolder(folders, packageUri);
      const snapshot = await service.ensureSnapshot(folder);
      if (snapshot === undefined) {
        throw outsideWorkspace(packageUri, "The Project is no longer open in the workspace");
      }
      // Only a fatal Project failure is thrown. A PARTIAL package keeps its
      // readable resources and reports the partial failure through PackageInfo.
      if (snapshot.package.status === "ERROR" && snapshot.package.error !== null) {
        const error = toErrorShape(snapshot.package.error);
        if (error !== null) throw toExplorerError(error);
      }
      return snapshot.package.resources.map((resource) => toResourceInfo(snapshot, resource));
    },

    async getDependencies(projectUri: vscode.Uri): Promise<readonly DependencyInfo[]> {
      if (!projectUri) {
        throw noWorkspace("getDependencies requires an explicit Project URI");
      }
      if (projectUri.scheme !== "file") throw unsupportedScheme(projectUri);
      const folders = localFileWorkspaceFolders(service.listFolders());
      if (folders.length === 0) {
        throw noWorkspace("No local file workspace folder is open", projectUri);
      }
      const folder = await resolveProjectFolder(folders, projectUri);
      const snapshot = await service.ensureSnapshot(folder);
      if (snapshot === undefined) {
        throw outsideWorkspace(projectUri, "The Project is no longer open in the workspace");
      }
      // A physically deleted/unreadable Project, or an invalid skillsRoot, is
      // a fatal Project error (NOT_FOUND / NOT_READABLE / PROJECT_CONFIG_INVALID)
      // and is surfaced before the dependency projection.
      if (snapshot.package.status === "ERROR" && snapshot.package.error !== null) {
        const error = toErrorShape(snapshot.package.error);
        if (error !== null) throw toExplorerError(error);
      }
      const report = snapshot.dependencies;
      if (report.configInvalid) {
        throw new ExplorerError(
          "PROJECT_CONFIG_INVALID",
          report.diagnostics[0]?.message ?? "The Project dependency configuration is invalid",
          projectUri,
        );
      }
      return report.dependencies.map((dependency) => toDependencyInfo(snapshot, dependency));
    },

    async resolveResource(uri: vscode.Uri): Promise<ResourceInfo | undefined> {
      if (!uri) return undefined;
      if (uri.scheme !== "file") throw unsupportedScheme(uri);
      const folders = localFileWorkspaceFolders(service.listFolders());
      if (folders.length === 0) {
        throw noWorkspace("No local file workspace folder is open", uri);
      }
      const owner = await findOwningFolder(folders, uri);
      if (owner === undefined) {
        throw outsideWorkspace(uri, "The URI is outside every open workspace folder");
      }
      // The Project root itself is not a ResourceInfo.
      if (owner.relativeSegments.length === 0) return undefined;

      // Walk every component with lstat before looking at any resource or
      // snapshot. The raw path is never canonicalized first, so an internal
      // link alias can never masquerade as a legitimate resource.
      const probe = await walkControlledPath(owner.physicalRoot, owner.relativeSegments, {
        expect: "any",
        allowMissingFinal: true,
      });
      if (probe.kind === "link") {
        const targetClass = await classifyLinkTarget(owner.physicalRoot, probe.path);
        if (targetClass === "outside") {
          throw outsideWorkspace(
            uri,
            "The link target resolves outside the workspace folder and was not followed",
          );
        }
        throw new ExplorerError(
          "NOT_READABLE",
          targetClass === "internal"
            ? "The link target is inside the workspace, but links are never followed or read"
            : "The link target cannot be verified and was not followed",
          uri,
        );
      }
      if (probe.kind === "missing") {
        // The Project root itself vanished (a deleted physical Project).
        if (probe.path === owner.physicalRoot) {
          throw new ExplorerError("NOT_FOUND", "The Project directory no longer exists", uri);
        }
        return undefined;
      }
      if (probe.kind === "unreadable") {
        throw new ExplorerError("NOT_READABLE", "The path could not be verified as readable", uri);
      }
      if (probe.kind === "invalid" || !probe.ok) {
        if (probe.path === owner.physicalRoot) {
          throw new ExplorerError(
            "NOT_READABLE",
            "The Project root is not a readable directory",
            uri,
          );
        }
        return undefined;
      }
      if (probe.kind !== "file" && probe.kind !== "directory") return undefined;

      const snapshot = await service.ensureSnapshot(owner.folder);
      if (snapshot === undefined) return undefined;
      const relativePath = toRelativePosix(owner.physicalRoot, probe.path);
      const isDirectory = probe.kind === "directory";
      const resource = snapshot.package.resources.find(
        (candidate) =>
          candidate.relativePath === relativePath && candidate.isDirectory === isDirectory,
      );
      if (resource !== undefined) return toResourceInfo(snapshot, resource);
      if (isDirectory) return undefined;
      return findReadySnapshotResource(snapshot, relativePath);
    },

    async refresh(): Promise<void> {
      await service.refreshAll();
    },
  };
}

/** Re-export the change type for consumers that only import the API surface. */
export type { ExplorerChange };

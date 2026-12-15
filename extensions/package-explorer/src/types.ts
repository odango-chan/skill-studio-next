/**
 * Public and internal type surface of the SKILL Package Explorer (A1).
 *
 * Two families live here on purpose:
 *
 * - The public API types (`PackageInfo`, `ResourceInfo`, `DependencyInfo`,
 *   `ExplorerError`, `ExplorerChange`, `ExplorerApiV1`) are what A2 and any
 *   future consumer see. They carry `vscode.Uri` values and are therefore
 *   converted from the internal model in `api.ts`.
 * - The internal scan model (`ScannedPackage` and friends) is plain
 *   path/string based so `discovery.ts` and `dependencies.ts` stay free of a
 *   runtime `vscode` import and can be unit tested against a real filesystem.
 */

import type { Event, Uri } from "vscode";

/** Extension ID of this read-only Package Explorer extension. */
export const PACKAGE_EXPLORER_EXTENSION_ID = "odango-chan.skill-package-explorer";

/** Version of the exported read-only API. Consumers must require exactly this. */
export const API_VERSION = 1;

/** Configuration namespace shared with the Studio project contract. */
export const CONFIG_NAMESPACE = "connectionAgent.skillStudio";

/** Default `skillsRoot` value. */
export const DEFAULT_SKILLS_ROOT = "skills";

/** Contract version of the read-only dependency lock owned by the old Studio. */
export const LOCK_VERSION = "skillc.lock/v0.1";

/** Contract version of the immutable snapshot store manifest. */
export const SNAPSHOT_STORE_VERSION = "skillc.snapshot-store/v0.1";

/** Contract version of the dependency resolver projection. */
export const RESOLVER_VERSION = "skillc.resolver/v0.1";

/** Digest domain prefix of the Studio snapshot digest framing. */
export const SNAPSHOT_DIGEST_DOMAIN = "skillc/snapshot/v1";

/** Hard limits of the dependency snapshot contract. */
export const MAX_DEPENDENCIES = 256;
export const MAX_SNAPSHOT_FILES = 512;
export const MAX_SNAPSHOT_FILE_BYTES = 2 * 1024 * 1024;
export const MAX_SNAPSHOT_TOTAL_BYTES = 16 * 1024 * 1024;
export const MAX_SNAPSHOT_PATH_LENGTH = 240;

/** Resource classification of a file that belongs to a Package. */
export type ResourceKind = "SkillEntry" | "Reference" | "Script" | "Schema" | "Other";

/** Read-only dependency state. */
export type DependencyStatus = "READY" | "BLOCKED" | "CORRUPT" | "INVALID_PROJECT";

/** Public error codes of the versioned API. */
export type ExplorerErrorCode =
  | "NO_WORKSPACE"
  | "OUTSIDE_WORKSPACE"
  | "UNSUPPORTED_SCHEME"
  | "NOT_FOUND"
  | "NOT_READABLE"
  | "INVALID_PACKAGE"
  | "PROJECT_CONFIG_INVALID"
  | "LOCKED_SNAPSHOT_MISSING"
  | "LOCKED_SNAPSHOT_CORRUPT";

/**
 * Dependency diagnostics reuse the old Studio resolver vocabulary so the
 * existing contract stays comparable. They are never used as API error codes.
 */
export type DependencyDiagnosticCode =
  | "DEPENDENCY_UNLOCKED"
  | "GIT_REVISION_NOT_PINNED"
  | "LOCKED_SNAPSHOT_MISSING"
  | "LOCKED_SNAPSHOT_CORRUPT"
  | "LOCK_SOURCE_MISMATCH"
  | "ORPHAN_LOCK"
  | "DUPLICATE_DEPENDENCY_ID"
  | "DEPENDENCY_LOCK_INVALID"
  | "PROJECT_CONFIG_INVALID";

/** Package level state shown by the Skills view. */
export type PackageStatus = "READY" | "EMPTY" | "INCOMPLETE" | "ERROR";

/** How the package root was determined for a workspace folder. */
export type PackageRootMode = "skills-root" | "standalone-root";

/** Declared dependency kinds of `skillc.project/v0.1`. */
export type DependencyKind = "tool-catalog" | "schema-bundle" | "interface-package";

/** Skill level state. */
export type SkillStatus = "READY" | "INCOMPLETE";

/**
 * Structured error contract. Consumers must branch on `code`, never on
 * `instanceof`, because the object crosses an extension boundary.
 */
export interface ExplorerErrorShape {
  readonly code: ExplorerErrorCode;
  readonly message: string;
  readonly uri?: string;
  readonly detail?: string;
}

/** Structured error thrown by `ExplorerApiV1` methods. */
export class ExplorerError extends Error implements ExplorerErrorShape {
  readonly code: ExplorerErrorCode;
  readonly uri?: string;
  readonly detail?: string;

  constructor(
    code: ExplorerErrorCode,
    message: string,
    options: { uri?: string; detail?: string; cause?: unknown } = {},
  ) {
    super(message);
    this.name = "ExplorerError";
    this.code = code;
    if (options.uri !== undefined) this.uri = options.uri;
    if (options.detail !== undefined) this.detail = options.detail;
    if (options.cause !== undefined) (this as { cause?: unknown }).cause = options.cause;
  }

  toJSON(): ExplorerErrorShape {
    return {
      code: this.code,
      message: this.message,
      ...(this.uri === undefined ? {} : { uri: this.uri }),
      ...(this.detail === undefined ? {} : { detail: this.detail }),
    };
  }
}

/** Boundary-safe check that does not depend on `instanceof`. */
export function isExplorerErrorValue(value: unknown): value is ExplorerErrorShape {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { code?: unknown }).code === "string" &&
    typeof (value as { message?: unknown }).message === "string"
  );
}

/** One Package, i.e. one open workspace folder projected by the explorer. */
export interface PackageInfo {
  readonly uri: Uri;
  readonly workspaceFolderUri: Uri;
  readonly name: string;
  readonly status: PackageStatus;
  readonly rootMode: PackageRootMode;
  readonly skillsRootUri: Uri | null;
  readonly skillCount: number;
  readonly resourceCount: number;
  readonly error: ExplorerErrorShape | null;
}

/** One Skill inside a Package. */
export interface SkillInfo {
  readonly name: string;
  readonly uri: Uri;
  readonly packageUri: Uri;
  readonly status: SkillStatus;
  readonly error: ExplorerErrorShape | null;
}

/** One real, readable file that belongs to a Package. */
export interface ResourceInfo {
  readonly kind: ResourceKind;
  readonly uri: Uri;
  readonly name: string;
  readonly relativePath: string;
  readonly packageUri: Uri;
  readonly workspaceFolderUri: Uri;
  /** Owning Skill name, or `null` for Project level `lib` / `output` resources. */
  readonly skillName: string | null;
}

/** One snapshot file listed by a READY dependency lock entry. */
export interface DependencyFileInfo {
  readonly path: string;
  readonly size: number;
  readonly sha256: string;
}

/** Structured dependency diagnostic. */
export interface DependencyDiagnostic {
  readonly code: DependencyDiagnosticCode;
  readonly message: string;
  readonly alias: string | null;
}

/** One read-only dependency projection. */
export interface DependencyInfo {
  readonly projectUri: Uri;
  readonly alias: string;
  readonly kind: DependencyKind | null;
  readonly status: DependencyStatus;
  readonly snapshotDigest: string | null;
  readonly resolvedRevision: string | null;
  readonly files: readonly DependencyFileInfo[];
  readonly diagnostic: DependencyDiagnostic | null;
}

/** Project level dependency projection. */
export interface DependencyReport {
  readonly projectUri: Uri;
  readonly status: DependencyStatus;
  readonly dependencies: readonly DependencyInfo[];
  readonly diagnostics: readonly DependencyDiagnostic[];
}

/** Change notification published by the explorer. */
export interface ExplorerChange {
  readonly kind:
    | "package-changed"
    | "package-removed"
    | "dependencies-changed"
    | "workspace-changed";
  readonly packageUri: Uri | null;
  readonly timestamp: number;
}

/** Versioned read-only API exported by this extension. */
export interface ExplorerApiV1 {
  readonly apiVersion: typeof API_VERSION;
  listPackages(workspaceUri?: Uri): Promise<PackageInfo[]>;
  listResources(packageUri: Uri): Promise<ResourceInfo[]>;
  getDependencies(projectUri: Uri): Promise<DependencyReport>;
  resolveResource(uri: Uri): Promise<ResourceInfo>;
  onDidChange: Event<ExplorerChange>;
  refresh(): Promise<void>;
}

/* ------------------------------------------------------------------------- *
 * Internal scan model (no `vscode` runtime dependency).
 * ------------------------------------------------------------------------- */

/** Plain, boundary free diagnostic produced by the scan services. */
export interface ScanDiagnostic {
  readonly code: ExplorerErrorCode | DependencyDiagnosticCode;
  readonly message: string;
  readonly path?: string;
}

/** A resource discovered by the scan, expressed with absolute paths. */
export interface ScannedResource {
  readonly kind: ResourceKind;
  readonly path: string;
  /** POSIX path relative to the workspace folder. */
  readonly relativePath: string;
  readonly name: string;
  readonly skillName: string | null;
  readonly scope: ResourceScope;
}

/** A symbolic link or junction that was never followed. */
export interface ScannedLink {
  readonly path: string;
  readonly relativePath: string;
  readonly name: string;
  readonly skillName: string | null;
  readonly scope: ResourceScope;
  readonly error: ScanDiagnostic;
}

/** Enumeration scope of a resource. */
export type ResourceScope = "skill" | "lib" | "output" | "package-root";

/** Result of scanning one workspace folder. */
export interface ScannedSkill {
  readonly name: string;
  readonly path: string;
  readonly status: SkillStatus;
  readonly error: ScanDiagnostic | null;
}

/** Result of scanning one workspace folder. */
export interface ScannedPackage {
  readonly workspaceFolderPath: string;
  /**
   * Canonical (realpath) root of the workspace folder. Every scanned path and
   * every `relativePath` is expressed relative to this root, so callers must
   * use it for relative-path math instead of a possibly short/junctioned
   * `workspaceFolderPath`.
   */
  readonly physicalRoot: string;
  readonly workspaceFolderName: string;
  readonly packagePath: string;
  readonly name: string;
  readonly status: PackageStatus;
  readonly rootMode: PackageRootMode;
  readonly skillsRootPath: string | null;
  readonly skills: readonly ScannedSkill[];
  readonly resources: readonly ScannedResource[];
  readonly links: readonly ScannedLink[];
  readonly projectLibPath: string | null;
  readonly projectOutputPath: string | null;
  readonly error: ScanDiagnostic | null;
}

/** Input of the discovery scan for one workspace folder. */
export interface ScanInput {
  readonly workspaceFolderPath: string;
  readonly workspaceFolderName: string;
  /** Explicit `skillsRoot` value, or `undefined` when the default applies. */
  readonly skillsRoot: string | undefined;
}

/** A dependency snapshot file as listed by the lock entry. */
export interface ScannedDependencyFile {
  readonly path: string;
  readonly size: number;
  readonly sha256: string;
}

/** Internal dependency projection. */
export interface ScannedDependency {
  readonly alias: string;
  readonly kind: DependencyKind | null;
  readonly status: DependencyStatus;
  readonly snapshotDigest: string | null;
  readonly resolvedRevision: string | null;
  readonly files: readonly ScannedDependencyFile[];
  readonly diagnostic: ScanDiagnostic | null;
}

/** Internal dependency projection for one project. */
export interface ScannedDependencyReport {
  readonly projectPath: string;
  readonly status: DependencyStatus;
  readonly dependencies: readonly ScannedDependency[];
  readonly diagnostics: readonly ScanDiagnostic[];
}

/** Input of the read-only dependency projection. */
export interface DependencyReadInput {
  readonly projectPath: string;
  readonly dependencies: unknown;
  readonly dependencyLock: unknown;
}

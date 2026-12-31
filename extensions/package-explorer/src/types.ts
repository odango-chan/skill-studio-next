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

/** Single runtime vocabulary of public API error codes. */
export const EXPLORER_ERROR_CODES = [
  "NO_WORKSPACE",
  "OUTSIDE_WORKSPACE",
  "UNSUPPORTED_SCHEME",
  "NOT_FOUND",
  "NOT_READABLE",
  "INVALID_PACKAGE",
  "PROJECT_CONFIG_INVALID",
  "LOCKED_SNAPSHOT_MISSING",
  "LOCKED_SNAPSHOT_CORRUPT",
] as const;

/** Public error codes of the versioned API. */
export type ExplorerErrorCode = (typeof EXPLORER_ERROR_CODES)[number];

export function isExplorerErrorCode(value: string): value is ExplorerErrorCode {
  return (EXPLORER_ERROR_CODES as readonly string[]).includes(value);
}

/**
 * Dependency diagnostics use the old Studio resolver vocabulary so the
 * existing contract stays comparable. They are never used as API error codes.
 *
 * OWNER_DECISION_REQUIRED: FD-A-01 §3.6 declares
 * `DependencyInfo.diagnosticCode?: ExplorerErrorCode`, while §3.9 keeps the
 * `skillc.resolver/v0.1` resolver diagnostics (`DEPENDENCY_UNLOCKED`,
 * `GIT_REVISION_NOT_PINNED`, `LOCK_SOURCE_MISMATCH`, `ORPHAN_LOCK`, ...).
 * This round keeps the existing resolver type instead of inventing a third
 * type or silently changing the FD. The conflict is reported for Owner
 * decision in the round-2 report; the public field remains optional and is
 * omitted when no diagnostic applies.
 */
export const DEPENDENCY_DIAGNOSTIC_CODES = [
  "DEPENDENCY_UNLOCKED",
  "GIT_REVISION_NOT_PINNED",
  "LOCKED_SNAPSHOT_MISSING",
  "LOCKED_SNAPSHOT_CORRUPT",
  "LOCK_SOURCE_MISMATCH",
  "ORPHAN_LOCK",
  "DUPLICATE_DEPENDENCY_ID",
  "DEPENDENCY_LOCK_INVALID",
  "PROJECT_CONFIG_INVALID",
] as const;

export type DependencyDiagnosticCode = (typeof DEPENDENCY_DIAGNOSTIC_CODES)[number];

export function isDependencyDiagnosticCode(value: string): value is DependencyDiagnosticCode {
  return (DEPENDENCY_DIAGNOSTIC_CODES as readonly string[]).includes(value);
}

/**
 * Package level state shown by the Skills view (FD-A-01 §3.6).
 *
 * `INCOMPLETE` is a Skill state and never a Package state; a Package with
 * incomplete Skills, unreadable resources or partial dependency failures is
 * `PARTIAL`.
 */
export type PackageStatus = "READY" | "EMPTY" | "PARTIAL" | "ERROR";

/** How the package root was determined for a workspace folder. */
export type PackageDiscovery = "configured-root" | "standalone-root";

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
  readonly uri?: Uri;
}

/** Structured error thrown by `ExplorerApiV1` methods. */
export class ExplorerError extends Error implements ExplorerErrorShape {
  readonly code: ExplorerErrorCode;
  readonly uri?: Uri;

  constructor(code: ExplorerErrorCode, message: string, uri?: Uri) {
    super(message);
    this.name = "ExplorerError";
    this.code = code;
    if (uri !== undefined) this.uri = uri;
  }

  toJSON(): ExplorerErrorShape {
    return {
      code: this.code,
      message: this.message,
      ...(this.uri === undefined ? {} : { uri: this.uri }),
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

/**
 * FD-A-01 §3.6 public Package projection. The field set is intentionally
 * limited to the fields defined by that section; do not add convenience
 * counters or nested error objects here.
 */
export interface PackageInfo {
  readonly packageUri: Uri;
  readonly workspaceUri: Uri;
  readonly skillsRootUri?: Uri;
  readonly displayName: string;
  readonly discovery: PackageDiscovery;
  readonly status: PackageStatus;
  readonly diagnosticCode?: ExplorerErrorCode;
  readonly diagnosticMessage?: string;
}

/** FD-A-01 §3.6 public Resource projection. */
export interface ResourceInfo {
  readonly uri: Uri;
  readonly packageUri: Uri;
  readonly workspaceUri: Uri;
  readonly relativePath: string;
  readonly kind: ResourceKind;
  readonly isDirectory: boolean;
}

/** FD-A-01 §3.6 public Dependency projection. */
export interface DependencyInfo {
  readonly projectUri: Uri;
  readonly alias: string;
  readonly kind: string;
  /**
   * Source type / identity digest. The raw declared source object is never
   * exposed through API v1; it stays internal for exact lock/declaration
   * comparison.
   */
  readonly source: string;
  readonly snapshotDigest?: string;
  readonly snapshotUri?: Uri;
  readonly status: DependencyStatus;
  readonly diagnosticCode?: DependencyDiagnosticCode;
  readonly diagnosticMessage?: string;
}

/** FD-A-01 §3.6 change notification, one per Project update or removal. */
export interface ExplorerChange {
  readonly projectUri: Uri;
  readonly reason: "updated" | "removed";
}

/** Versioned read-only API exported by this extension. */
export interface ExplorerApiV1 {
  readonly apiVersion: typeof API_VERSION;
  listPackages(workspaceUri?: Uri): Promise<readonly PackageInfo[]>;
  listResources(packageUri: Uri): Promise<readonly ResourceInfo[]>;
  getDependencies(projectUri: Uri): Promise<readonly DependencyInfo[]>;
  resolveResource(uri: Uri): Promise<ResourceInfo | undefined>;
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
  readonly isDirectory: boolean;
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

/**
 * A real, non-link path that could not be read while scanning. A partial
 * scan keeps the readable projection and records one issue per failed path.
 */
export interface ScannedIssue {
  readonly path: string;
  readonly relativePath: string;
  readonly name: string;
  readonly skillName: string | null;
  readonly scope: ResourceScope;
  readonly error: ScanDiagnostic;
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
  readonly rootMode: PackageDiscovery;
  readonly skillsRootPath: string | null;
  readonly skills: readonly ScannedSkill[];
  readonly resources: readonly ScannedResource[];
  readonly links: readonly ScannedLink[];
  /** Readable-projection issues; non-empty only for PARTIAL scans. */
  readonly issues: readonly ScannedIssue[];
  /** Additional diagnostics for a PARTIAL (non-fatal) package state. */
  readonly diagnostics: readonly ScanDiagnostic[];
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
  /**
   * Optional directory-listing seam. Production always uses `fs.readdir`;
   * tests inject an EACCES/EPERM failure here to cover unreadable directories
   * deterministically on Windows and Linux without ACL/chmod side effects.
   */
  readonly readDirectory?: ReadDirectoryFn;
}

/** Directory-listing function used by the discovery scan. */
export type ReadDirectoryFn = (directoryPath: string) => Promise<readonly string[]>;

/** A dependency snapshot file as listed by the lock entry. */
export interface ScannedDependencyFile {
  readonly path: string;
  readonly size: number;
  readonly sha256: string;
}

/** Internal dependency projection. */
export interface ScannedDependency {
  readonly alias: string;
  readonly kind: DependencyKind;
  readonly source: Readonly<Record<string, unknown>> | null;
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
  /**
   * True when the declaration/lock structure as a whole is invalid and the
   * public API must fail closed with PROJECT_CONFIG_INVALID instead of
   * returning per-dependency entries.
   */
  readonly configInvalid: boolean;
  readonly dependencies: readonly ScannedDependency[];
  readonly diagnostics: readonly ScanDiagnostic[];
}

/** Input of the read-only dependency projection. */
export interface DependencyReadInput {
  readonly projectPath: string;
  readonly dependencies: unknown;
  readonly dependencyLock: unknown;
  /**
   * Optional file-read seam for deterministic tests. Production always uses
   * the controlled open/read path in `dependencies.ts`; tests may inject an
   * EACCES failure here to cover an unreadable snapshot manifest or file on
   * Windows and POSIX without ACL/chmod side effects.
   */
  readonly readSnapshotFile?: ReadSnapshotFileFn;
}

/** Snapshot file reader used by `DependencyReadInput.readSnapshotFile`. */
export type ReadSnapshotFileFn = (filePath: string) => Promise<Uint8Array>;

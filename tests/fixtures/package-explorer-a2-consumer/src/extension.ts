/**
 * A2 minimal consumer of the SKILL Package Explorer (A1) read-only API.
 *
 * This extension is acceptance scaffolding only; it contains no Skill business
 * logic. It proves that an independent extension can:
 *
 * - declare `extensionDependencies` on `odango-chan.skill-package-explorer`,
 * - take the API object from `activate()`'s return value (never from the
 *   pre-activation exports property),
 * - fail closed with `A2_UNSUPPORTED_API_VERSION` unless `apiVersion === 1`,
 * - call every read-only API v1 method with explicit URIs (no UI selection),
 * - consume the corrected public projections: Package states
 *   READY/EMPTY/PARTIAL/ERROR, optional Package fields omitted when
 *   unavailable (never null), real directory resources with `isDirectory`,
 *   DependencyInfo `kind: string` and a `source` summary string, READY-only
 *   `snapshotUri` and omitted optional Dependency fields,
 * - find the second Project (an orphan dependency Lock) through
 *   `listPackages()`, keep `listResources()` working for it, and observe
 *   `getDependencies()` rejecting it with `PROJECT_CONFIG_INVALID` and no
 *   fictional alias while the normal Project stays unaffected,
 * - observe `onDidChange` around `await api.refresh()`,
 * - branch on the structured `code` property only, never on type identity,
 * - resolve a READY snapshot file and a listed directory, while refusing an
 *   invalid snapshot path.
 */

import { mkdir, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import * as vscode from "vscode";

const A1_EXTENSION_ID = "odango-chan.skill-package-explorer";
const CONSUMER_EXTENSION_ID = "odango-chan.skill-studio-next-a2-consumer";
const A2_COMMAND_ID = "skillStudioNext.a2Probe";
const EXPECTED_A1_API_VERSION = 1;

/** The A2 acceptance workspace opens these three Projects, in order. */
const NORMAL_PROJECT_NAME = "fixture-workspace";
const READY_PROJECT_NAME = "ready-project";
const ORPHAN_PROJECT_NAME = "orphan-lock-project";
const STANDALONE_PROJECT_NAME = "standalone-skill-project";

/** Declared alias that only exists as an orphan entry in the orphan Project Lock. */
const ORPHAN_LOCK_ALIAS = "orphan-demo";

/**
 * Public Package states (FD-A-01 §3.6). `INCOMPLETE` is a Skill state and is
 * never a Package state.
 */
const PACKAGE_STATUSES: readonly string[] = ["READY", "EMPTY", "PARTIAL", "ERROR"];
const PACKAGE_DISCOVERIES: readonly string[] = ["configured-root", "standalone-root"];
const RESOURCE_KIND_LIST = ["SkillEntry", "Reference", "Script", "Schema", "Other"] as const;
type ResourceKind = (typeof RESOURCE_KIND_LIST)[number];
const RESOURCE_KINDS: readonly string[] = RESOURCE_KIND_LIST;
const DEPENDENCY_STATUSES: readonly string[] = ["READY", "BLOCKED", "CORRUPT", "INVALID_PROJECT"];
const CHANGE_REASONS: readonly string[] = ["updated", "removed"];

/**
 * A DependencyInfo.source is a summary string "<type>:sha256:<hex>", never a
 * raw declaration object.
 */
const DEPENDENCY_SOURCE_SUMMARY_PATTERN = /^[a-z][a-z0-9-]*:sha256:[0-9a-f]{64}$/;

/** The A2 acceptance fixture declares exactly these aliases and states. */
const EXPECTED_DEPENDENCIES: Readonly<Record<string, string>> = {
  "ready-demo": "READY",
  "blocked-demo": "BLOCKED",
  "corrupt-demo": "CORRUPT",
  "invalid-demo": "INVALID_PROJECT",
};

/** Directory resource resolved through the public API in the normal Project. */
const DIRECTORY_RESOLVE_TARGET = "skills/demo-a/references";

/** Digest used by the corrupt fixture snapshot; resolving inside it must fail. */
const CORRUPT_SNAPSHOT_DIGEST =
  "sha256:da30e4a5d4340eb0cee9fe299aae815ca4967161d484471723ab69951b1e655e";

/* ------------------------------------------------------------------------- *
 * Minimal structural view of the A1 public API v1.
 *
 * The consumer deliberately does not import A1's TypeScript sources: it only
 * relies on the runtime contract that A2 documents and consumes. Optional
 * fields are optional here too, because A1 omits them when unavailable.
 * ------------------------------------------------------------------------- */

interface PackageInfoLike {
  readonly packageUri: vscode.Uri;
  readonly workspaceUri: vscode.Uri;
  readonly skillsRootUri?: vscode.Uri;
  readonly displayName: string;
  readonly discovery: string;
  readonly status: string;
  readonly diagnosticCode?: string;
  readonly diagnosticMessage?: string;
}

interface ResourceInfoLike {
  readonly uri: vscode.Uri;
  readonly packageUri: vscode.Uri;
  readonly workspaceUri: vscode.Uri;
  readonly relativePath: string;
  readonly kind: string;
  readonly isDirectory: boolean;
}

interface DependencyInfoLike {
  readonly projectUri: vscode.Uri;
  readonly alias: string;
  readonly kind: string;
  readonly source: string;
  readonly snapshotDigest?: string;
  readonly snapshotUri?: vscode.Uri;
  readonly status: string;
  readonly diagnosticCode?: string;
  readonly diagnosticMessage?: string;
}

interface ExplorerChangeLike {
  readonly projectUri: vscode.Uri;
  readonly reason: string;
}

interface ExplorerApiV1Like {
  readonly apiVersion: number;
  listPackages(workspaceUri?: vscode.Uri): Promise<PackageInfoLike[]>;
  listResources(packageUri: vscode.Uri): Promise<ResourceInfoLike[]>;
  getDependencies(projectUri: vscode.Uri): Promise<readonly DependencyInfoLike[]>;
  resolveResource(uri: vscode.Uri): Promise<ResourceInfoLike | undefined>;
  onDidChange(listener: (change: ExplorerChangeLike) => void): vscode.Disposable;
  refresh(): Promise<void>;
}

type ProbeState =
  | { readonly compatible: true; readonly api: ExplorerApiV1Like; readonly apiVersion: 1 }
  | { readonly compatible: false; readonly apiVersion: number | null };

/** Exports of the consumer extension, used by the A2 host tests. */
export interface A2ConsumerExports {
  readonly commandId: string;
  readonly a1ExtensionId: string;
  readonly a1ApiVersion: number | null;
  readonly apiCompatible: boolean;
}

interface StructuredErrorRecord {
  readonly code: string | null;
  readonly messagePresent: boolean;
  readonly structured: boolean;
}

type A2ErrorCode = "A2_UNSUPPORTED_API_VERSION" | "A2_PROBE_FAILED";

interface PublicMenuTarget {
  readonly source: "command" | "tree-item";
  readonly uri: vscode.Uri | null;
}

function errorWithCode(code: A2ErrorCode, message: string): Error & { readonly code: A2ErrorCode } {
  return Object.assign(new Error(message), { code });
}

function readApiVersion(value: unknown): unknown {
  if (typeof value !== "object" || value === null) return undefined;
  return (value as { apiVersion?: unknown }).apiVersion;
}

function unsupportedApiVersionError(observed: number | null): Error {
  return errorWithCode(
    "A2_UNSUPPORTED_API_VERSION",
    `Unsupported SKILL Package Explorer API version: expected ${EXPECTED_A1_API_VERSION}, observed ${
      observed === null ? "non-numeric or missing apiVersion" : String(observed)
    }`,
  );
}

/**
 * Read the structured fields of a thrown value.
 *
 * Deliberately never checks type identity: the error object crosses an
 * extension boundary, so only its own `code` and `message` properties are part
 * of the contract.
 */
function readStructuredError(value: unknown): StructuredErrorRecord {
  if (typeof value !== "object" || value === null) {
    return { code: null, messagePresent: false, structured: false };
  }
  const candidate = value as { readonly code?: unknown; readonly message?: unknown };
  const code = typeof candidate.code === "string" ? candidate.code : null;
  const messagePresent = typeof candidate.message === "string";
  return { code, messagePresent, structured: code !== null && messagePresent };
}

function isResourceKind(value: string): value is ResourceKind {
  return RESOURCE_KINDS.includes(value);
}

/**
 * Read only the public TreeItem.resourceUri that VS Code passes to an item
 * menu command. No A1 private tree field, scanner object, or test seam is inspected.
 */
function readPublicMenuTarget(argument: unknown): PublicMenuTarget {
  if (argument === null || typeof argument !== "object") {
    return { source: "command", uri: null };
  }
  const candidate = argument as { readonly resourceUri?: unknown };
  const resourceUri = candidate.resourceUri;
  if (
    resourceUri !== null &&
    typeof resourceUri === "object" &&
    typeof (resourceUri as { readonly fsPath?: unknown }).fsPath === "string" &&
    typeof (resourceUri as { readonly toString?: unknown }).toString === "function"
  ) {
    return { source: "tree-item", uri: resourceUri as vscode.Uri };
  }
  return { source: "command", uri: null };
}

/** Whether an optional public field is present, and whether it was wrongly set to null. */
interface OptionalFieldFacts {
  readonly present: boolean;
  readonly usesNull: boolean;
}

function readOptionalField(container: object, key: string): OptionalFieldFacts {
  const record = container as unknown as Readonly<Record<string, unknown>>;
  return {
    present: Object.hasOwn(record, key) && record[key] !== undefined,
    usesNull: record[key] === null,
  };
}

function toPosixRelative(root: string, candidate: string): string {
  return path.relative(root, candidate).split(path.sep).join("/");
}

function normalizePath(value: string): string {
  const resolved = path.resolve(value);
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

function isPathInside(root: string, candidate: string): boolean {
  const relative = path.relative(normalizePath(root), normalizePath(candidate));
  return relative !== "" && !relative.startsWith("..") && !path.isAbsolute(relative);
}

function waitUntil(predicate: () => boolean, timeoutMs: number): Promise<void> {
  return new Promise((resolve) => {
    const deadline = Date.now() + timeoutMs;
    const tick = (): void => {
      if (predicate() || Date.now() > deadline) {
        resolve();
        return;
      }
      setTimeout(tick, 25);
    };
    tick();
  });
}

interface PackageProjectionReport {
  readonly displayName: string;
  readonly status: string;
  readonly discovery: string;
  readonly statusValid: boolean;
  readonly discoveryValid: boolean;
  readonly skillsRootUriPresent: boolean;
  readonly skillsRootUriRelative: string | null;
  readonly diagnosticCodePresent: boolean;
  readonly diagnosticCode: string | null;
  readonly diagnosticMessagePresent: boolean;
  readonly optionalFieldsUseNull: boolean;
}

/** Describe one PackageInfo without hiding which optional fields are omitted. */
function describePackage(entry: PackageInfoLike): PackageProjectionReport {
  const skillsRoot = readOptionalField(entry, "skillsRootUri");
  const diagnosticCode = readOptionalField(entry, "diagnosticCode");
  const diagnosticMessage = readOptionalField(entry, "diagnosticMessage");
  return {
    displayName: entry.displayName,
    status: entry.status,
    discovery: entry.discovery,
    statusValid: PACKAGE_STATUSES.includes(entry.status),
    discoveryValid: PACKAGE_DISCOVERIES.includes(entry.discovery),
    skillsRootUriPresent: skillsRoot.present,
    skillsRootUriRelative:
      entry.skillsRootUri == null
        ? null
        : toPosixRelative(entry.workspaceUri.fsPath, entry.skillsRootUri.fsPath),
    diagnosticCodePresent: diagnosticCode.present,
    diagnosticCode: entry.diagnosticCode ?? null,
    diagnosticMessagePresent: diagnosticMessage.present,
    optionalFieldsUseNull:
      skillsRoot.usesNull || diagnosticCode.usesNull || diagnosticMessage.usesNull,
  };
}

interface DependencyEntryReport {
  readonly alias: string;
  readonly kind: string;
  readonly source: string;
  readonly sourceIsString: boolean;
  readonly sourceSummaryValid: boolean;
  readonly snapshotDigestPresent: boolean;
  readonly snapshotDigest: string | null;
  readonly snapshotUriPresent: boolean;
  readonly snapshotUriRelative: string | null;
  readonly status: string;
  readonly diagnosticCodePresent: boolean;
  readonly diagnosticCode: string | null;
  readonly diagnosticMessagePresent: boolean;
  readonly diagnosticMessage: string | null;
  readonly optionalFieldsUseNull: boolean;
}

function describeDependency(
  dependency: DependencyInfoLike,
  projectRoot: string,
): DependencyEntryReport {
  const snapshotDigest = readOptionalField(dependency, "snapshotDigest");
  const snapshotUri = readOptionalField(dependency, "snapshotUri");
  const diagnosticCode = readOptionalField(dependency, "diagnosticCode");
  const diagnosticMessage = readOptionalField(dependency, "diagnosticMessage");
  const sourceIsString = typeof dependency.source === "string";
  return {
    alias: dependency.alias,
    kind: dependency.kind,
    source: dependency.source,
    sourceIsString,
    sourceSummaryValid: sourceIsString && DEPENDENCY_SOURCE_SUMMARY_PATTERN.test(dependency.source),
    snapshotDigestPresent: snapshotDigest.present,
    snapshotDigest: dependency.snapshotDigest ?? null,
    snapshotUriPresent: snapshotUri.present,
    snapshotUriRelative:
      dependency.snapshotUri == null
        ? null
        : toPosixRelative(projectRoot, dependency.snapshotUri.fsPath),
    status: dependency.status,
    diagnosticCodePresent: diagnosticCode.present,
    diagnosticCode: dependency.diagnosticCode ?? null,
    diagnosticMessagePresent: diagnosticMessage.present,
    diagnosticMessage: dependency.diagnosticMessage ?? null,
    optionalFieldsUseNull:
      snapshotDigest.usesNull ||
      snapshotUri.usesNull ||
      diagnosticCode.usesNull ||
      diagnosticMessage.usesNull,
  };
}

interface DependencyPerAlias {
  readonly status: string;
  readonly snapshotDigestPresent: boolean;
  readonly snapshotUriPresent: boolean;
  readonly diagnosticCodePresent: boolean;
  readonly diagnosticCode: string | null;
}

interface OrphanResourcesReport {
  readonly listed: boolean;
  readonly threw: boolean;
  readonly errorCode: string | null;
  readonly count: number;
  readonly skillEntryCount: number;
  readonly allKindsValid: boolean;
  readonly allShapesValid: boolean;
  readonly relativePaths: readonly string[];
}

interface OrphanDependencyLookup {
  readonly method: "getDependencies";
  readonly explicitProjectUri: boolean;
  readonly attempted: boolean;
  readonly returned: boolean;
  readonly returnedAliases: readonly string[] | null;
  readonly threw: boolean;
  readonly errorCode: string | null;
  readonly expectedCode: string;
  readonly messagePresent: boolean;
}

/**
 * Activate the consumer.
 *
 * The API object is the return value of `await a1.activate()`; the
 * pre-activation exports property is never read. A version other than 1 does
 * not prevent registration of the probe, so the probe can reject with the
 * structured `A2_UNSUPPORTED_API_VERSION` code; no API method is called in
 * that state.
 */
export async function activate(context: vscode.ExtensionContext): Promise<A2ConsumerExports> {
  const extension = vscode.extensions.getExtension(A1_EXTENSION_ID);
  if (extension === undefined) {
    throw Object.assign(new Error("A1 missing"), { code: "A1_MISSING" });
  }

  const rawApi: unknown = await extension.activate();
  const apiVersion = readApiVersion(rawApi);
  const compatible = apiVersion === EXPECTED_A1_API_VERSION;
  const state: ProbeState = compatible
    ? {
        compatible: true,
        api: rawApi as ExplorerApiV1Like,
        apiVersion: EXPECTED_A1_API_VERSION,
      }
    : { compatible: false, apiVersion: typeof apiVersion === "number" ? apiVersion : null };

  context.subscriptions.push(
    vscode.commands.registerCommand(A2_COMMAND_ID, (argument?: unknown) =>
      runProbe(state, argument),
    ),
  );

  return {
    commandId: A2_COMMAND_ID,
    a1ExtensionId: A1_EXTENSION_ID,
    a1ApiVersion: state.apiVersion,
    apiCompatible: state.compatible,
  };
}

async function runProbe(state: ProbeState, argument?: unknown) {
  if (!state.compatible) throw unsupportedApiVersionError(state.apiVersion);
  const api = state.api;
  const publicMenuTarget = readPublicMenuTarget(argument);

  const workspaceFolders = vscode.workspace.workspaceFolders ?? [];
  const workspaceFolderNames = workspaceFolders.map((folder) => folder.name);
  const workspaceFile = vscode.workspace.workspaceFile;

  // --- listPackages(): four Projects, each with a known state/enum. ---------
  const packages = await api.listPackages();
  const packageStatuses = packages.map((entry) => entry.status);
  const allPackageStatusesValid =
    packageStatuses.length > 0 &&
    packageStatuses.every((status) => PACKAGE_STATUSES.includes(status));
  const allPackageDiscoveriesValid =
    packages.length > 0 && packages.every((entry) => PACKAGE_DISCOVERIES.includes(entry.discovery));
  const allPackageSkillsRootUrisPresent =
    packages.length > 0 &&
    packages.every((entry) => readOptionalField(entry, "skillsRootUri").present);
  const allPackageOptionalFieldsOmittedNotNil = packages.every((entry) =>
    ["skillsRootUri", "diagnosticCode", "diagnosticMessage"].every(
      (key) => !readOptionalField(entry, key).usesNull,
    ),
  );
  const describedPackages: Record<string, PackageProjectionReport> = {};
  for (const entry of packages) describedPackages[entry.displayName] = describePackage(entry);

  // The normal Project is located by its display name, never by list position.
  const normalPackage = packages.find((entry) => entry.displayName === NORMAL_PROJECT_NAME);
  if (normalPackage === undefined) {
    throw errorWithCode(
      "A2_PROBE_FAILED",
      `api.listPackages() did not include the ${NORMAL_PROJECT_NAME} Project`,
    );
  }
  const packageUri = normalPackage.packageUri;
  const normalProjectRoot = normalPackage.workspaceUri.fsPath;

  const standalonePackage = packages.find((entry) => entry.displayName === STANDALONE_PROJECT_NAME);
  const standaloneFolder = workspaceFolders.find(
    (folder) => folder.name === STANDALONE_PROJECT_NAME,
  );
  const standaloneSkillsRoot = standalonePackage?.skillsRootUri;
  const standaloneRootResolve =
    standalonePackage === undefined
      ? undefined
      : await api.resolveResource(standalonePackage.packageUri);
  const standalonePackageIdentity = {
    found: standalonePackage !== undefined,
    discovery: standalonePackage?.discovery ?? null,
    packageUriMatchesWorkspaceFolder:
      standalonePackage !== undefined &&
      standaloneFolder !== undefined &&
      standalonePackage.packageUri.toString() === standaloneFolder.uri.toString(),
    workspaceUriMatchesPackageUri:
      standalonePackage !== undefined &&
      standalonePackage.workspaceUri.toString() === standalonePackage.packageUri.toString(),
    skillsRootUriMatchesFolder:
      standalonePackage !== undefined &&
      standaloneFolder !== undefined &&
      standaloneSkillsRoot !== undefined &&
      standaloneSkillsRoot.toString() === standaloneFolder.uri.toString(),
    projectRootResolveIsUndefined:
      standalonePackage !== undefined && standaloneRootResolve === undefined,
  };

  // --- listResources(packageUri) for the normal Project. --------------------
  const resources = await api.listResources(packageUri);
  const countsByKind: Record<ResourceKind, number> = {
    SkillEntry: 0,
    Reference: 0,
    Script: 0,
    Schema: 0,
    Other: 0,
  };
  let allResourceKindsValid = true;
  let allResourceShapesValid = true;
  let allDirectoryFlagsAreBooleans = true;
  let allDirectoriesKindOther = true;
  let fileCount = 0;
  let directoryCount = 0;
  const fileRelativePaths: string[] = [];
  const directoryRelativePaths: string[] = [];
  for (const resource of resources) {
    if (isResourceKind(resource.kind)) {
      countsByKind[resource.kind] = (countsByKind[resource.kind] ?? 0) + 1;
    } else {
      allResourceKindsValid = false;
    }
    if (typeof resource.isDirectory !== "boolean") {
      allDirectoryFlagsAreBooleans = false;
      allResourceShapesValid = false;
    }
    if (resource.isDirectory) {
      directoryCount += 1;
      directoryRelativePaths.push(resource.relativePath);
      if (resource.kind !== "Other") allDirectoriesKindOther = false;
    } else {
      fileCount += 1;
      fileRelativePaths.push(resource.relativePath);
    }
    if (
      resource.packageUri.toString() !== packageUri.toString() ||
      resource.workspaceUri.toString() !== normalPackage.workspaceUri.toString()
    ) {
      allResourceShapesValid = false;
    }
  }
  const skillEntryCount = countsByKind.SkillEntry;
  // The old `allResourcesAreFiles` assumption is intentionally false now: real
  // directories are part of the projection.
  const allResourcesAreFiles = directoryCount === 0;

  // --- getDependencies(explicit Project URI): never from a UI selection. ---
  const dependencies = await api.getDependencies(packageUri);
  const dependencyEntries = dependencies.map((dependency) =>
    describeDependency(dependency, normalProjectRoot),
  );
  const perAlias: Record<string, DependencyPerAlias> = {};
  for (const entry of dependencyEntries) {
    perAlias[entry.alias] = {
      status: entry.status,
      snapshotDigestPresent: entry.snapshotDigestPresent,
      snapshotUriPresent: entry.snapshotUriPresent,
      diagnosticCodePresent: entry.diagnosticCodePresent,
      diagnosticCode: entry.diagnosticCode,
    };
  }
  const dependencyAliases = dependencies.map((entry) => entry.alias);
  const dependencyStatusesValid = dependencies.every((entry) =>
    DEPENDENCY_STATUSES.includes(entry.status),
  );
  const dependencyProjectUrisMatch = dependencies.every(
    (entry) => entry.projectUri.toString() === packageUri.toString(),
  );
  const dependencyKindsAreStrings = dependencies.every(
    (entry) => typeof entry.kind === "string" && entry.kind.length > 0,
  );
  const dependencySourcesAreStrings = dependencies.every(
    (entry) => typeof entry.source === "string" && entry.source.length > 0,
  );
  const dependencySourceSummariesValid = dependencies.every(
    (entry) =>
      typeof entry.source === "string" && DEPENDENCY_SOURCE_SUMMARY_PATTERN.test(entry.source),
  );
  const dependencySourceSummariesUnique =
    new Set(dependencies.map((entry) => entry.source)).size === dependencies.length;
  const dependencyOptionalFieldsOmittedNotNil = dependencies.every((entry) =>
    ["snapshotDigest", "snapshotUri", "diagnosticCode", "diagnosticMessage"].every(
      (key) => !readOptionalField(entry, key).usesNull,
    ),
  );
  const expectedDependencyStatusesPresent = Object.entries(EXPECTED_DEPENDENCIES).every(
    ([alias, expectedStatus]) => perAlias[alias]?.status === expectedStatus,
  );
  const invalidDependency = dependencies.find((entry) => entry.alias === "invalid-demo");
  const singleInvalidDependencyRetained =
    invalidDependency !== undefined &&
    invalidDependency.status === "INVALID_PROJECT" &&
    invalidDependency.diagnosticCode === "LOCK_SOURCE_MISMATCH" &&
    dependencies.length === 4 &&
    dependencyAliases.includes("ready-demo") &&
    dependencyAliases.includes("blocked-demo") &&
    dependencyAliases.includes("corrupt-demo");
  const readyDependency = dependencies.find((entry) => entry.alias === "ready-demo");
  const corruptDependency = dependencies.find((entry) => entry.alias === "corrupt-demo");

  // --- Orphan-Lock Project: found through listPackages(), not guessed. ------
  const orphanPackage = packages.find((entry) => entry.displayName === ORPHAN_PROJECT_NAME);
  const orphanProjectUri = orphanPackage?.packageUri;
  const orphanMatchesWorkspaceFolder =
    orphanPackage !== undefined &&
    workspaceFolders.some(
      (folder) => folder.uri.toString() === orphanPackage.packageUri.toString(),
    );

  let orphanResourcesReport: OrphanResourcesReport = {
    listed: false,
    threw: false,
    errorCode: null,
    count: 0,
    skillEntryCount: 0,
    allKindsValid: false,
    allShapesValid: false,
    relativePaths: [],
  };
  if (orphanProjectUri !== undefined) {
    try {
      const orphanResources = await api.listResources(orphanProjectUri);
      orphanResourcesReport = {
        listed: true,
        threw: false,
        errorCode: null,
        count: orphanResources.length,
        skillEntryCount: orphanResources.filter((resource) => resource.kind === "SkillEntry")
          .length,
        allKindsValid: orphanResources.every((resource) => RESOURCE_KINDS.includes(resource.kind)),
        allShapesValid: orphanResources.every(
          (resource) =>
            typeof resource.isDirectory === "boolean" &&
            resource.packageUri.toString() === orphanProjectUri.toString(),
        ),
        relativePaths: orphanResources.map((resource) => resource.relativePath),
      };
    } catch (error) {
      const structured = readStructuredError(error);
      orphanResourcesReport = {
        ...orphanResourcesReport,
        listed: false,
        threw: true,
        errorCode: structured.code,
      };
    }
  }

  let orphanDependencyLookup: OrphanDependencyLookup = {
    method: "getDependencies",
    explicitProjectUri: orphanProjectUri !== undefined,
    attempted: orphanProjectUri !== undefined,
    returned: false,
    returnedAliases: null,
    threw: false,
    errorCode: null,
    expectedCode: "PROJECT_CONFIG_INVALID",
    messagePresent: false,
  };
  let orphanStructuredError: StructuredErrorRecord = {
    code: null,
    messagePresent: false,
    structured: false,
  };
  if (orphanProjectUri !== undefined) {
    try {
      const orphanDependencies = await api.getDependencies(orphanProjectUri);
      orphanDependencyLookup = {
        ...orphanDependencyLookup,
        returned: true,
        returnedAliases: orphanDependencies.map((entry) => entry.alias),
      };
    } catch (error) {
      orphanStructuredError = readStructuredError(error);
      orphanDependencyLookup = {
        ...orphanDependencyLookup,
        threw: true,
        errorCode: orphanStructuredError.code,
        messagePresent: orphanStructuredError.messagePresent,
      };
    }
  }

  // The normal Project must be unaffected by the orphan-Lock lookup.
  const dependenciesAfterOrphanLookup = await api.getDependencies(packageUri);
  const normalAliasesAfterOrphanLookup = dependenciesAfterOrphanLookup.map((entry) => entry.alias);
  const normalDependenciesUnchangedAfterOrphanLookup =
    dependenciesAfterOrphanLookup.length === dependencies.length &&
    dependenciesAfterOrphanLookup.every((entry) => {
      const before = perAlias[entry.alias];
      return (
        before !== undefined &&
        before.status === entry.status &&
        before.snapshotDigestPresent === (entry.snapshotDigest !== undefined) &&
        before.snapshotUriPresent === (entry.snapshotUri !== undefined) &&
        before.diagnosticCodePresent === (entry.diagnosticCode !== undefined) &&
        before.diagnosticCode === (entry.diagnosticCode ?? null)
      );
    });

  const orphanAliasReturned =
    dependencyAliases.includes(ORPHAN_LOCK_ALIAS) ||
    normalAliasesAfterOrphanLookup.includes(ORPHAN_LOCK_ALIAS) ||
    (orphanDependencyLookup.returnedAliases ?? []).includes(ORPHAN_LOCK_ALIAS) ||
    packages.some((entry) => entry.displayName === ORPHAN_LOCK_ALIAS);
  const noFictionalOrphanAliasReturned =
    orphanDependencyLookup.attempted &&
    orphanDependencyLookup.threw &&
    orphanDependencyLookup.returned === false &&
    !orphanAliasReturned;

  // --- onDidChange + explicit refresh(). -----------------------------------
  const changes: ExplorerChangeLike[] = [];
  const subscription = api.onDidChange((change) => {
    changes.push(change);
  });
  try {
    await api.refresh();
    if (changes.length === 0) {
      // Tolerate an asynchronous event delivery before reporting zero events.
      await waitUntil(() => changes.length > 0, 2000);
    }
  } finally {
    subscription.dispose();
  }
  const changeReasons = changes.map((change) => change.reason);
  const allChangeReasonsValid = changeReasons.every((reason) => CHANGE_REASONS.includes(reason));
  const packageUris = packages.map((entry) => entry.packageUri.toString());
  const changeProjectUris = changes.map((change) => change.projectUri.toString());
  const changeProjectNames = changes.map((change) => {
    const matched = packages.find(
      (entry) => entry.packageUri.toString() === change.projectUri.toString(),
    );
    return matched?.displayName ?? "unknown";
  });
  const updatedForPackage = changes.some(
    (change) =>
      change.reason === "updated" && change.projectUri.toString() === packageUri.toString(),
  );
  const updatedForEveryPackage = packageUris.every((uri) =>
    changes.some((change) => change.reason === "updated" && change.projectUri.toString() === uri),
  );
  const allChangeProjectsKnown = changeProjectUris.every((uri) => packageUris.includes(uri));

  // --- resolveResource(uri) for one real listed resource. -------------------
  const resolveTarget =
    resources.find((resource) => resource.kind === "SkillEntry") ?? resources[0];
  if (resolveTarget === undefined) {
    throw errorWithCode("A2_PROBE_FAILED", "api.listResources() returned no resource to resolve");
  }
  const resolved = await api.resolveResource(resolveTarget.uri);
  if (resolved === undefined) {
    throw errorWithCode(
      "A2_PROBE_FAILED",
      "api.resolveResource() returned undefined for a listed resource",
    );
  }

  // --- The configured-root Skill directory itself resolves as Other directory. ---
  const skillDirectoryTarget = resources.find(
    (resource) => resource.isDirectory && resource.relativePath === "skills/demo-a",
  );
  const resolvedSkillDirectory =
    skillDirectoryTarget === undefined
      ? undefined
      : await api.resolveResource(skillDirectoryTarget.uri);
  const skillDirectoryResolution = {
    targetPresent: skillDirectoryTarget !== undefined,
    resolved: resolvedSkillDirectory !== undefined,
    kind: resolvedSkillDirectory?.kind ?? null,
    isDirectory: resolvedSkillDirectory?.isDirectory ?? null,
    relativePath: resolvedSkillDirectory?.relativePath ?? null,
    matchesListedSkillDirectory:
      skillDirectoryTarget !== undefined &&
      resolvedSkillDirectory !== undefined &&
      resolvedSkillDirectory.kind === "Other" &&
      resolvedSkillDirectory.isDirectory === true &&
      resolvedSkillDirectory.relativePath === skillDirectoryTarget.relativePath &&
      resolvedSkillDirectory.uri.toString() === skillDirectoryTarget.uri.toString(),
  };

  // --- resolveResource(uri) for a listed directory: must round-trip. --------
  const directoryTarget =
    resources.find(
      (resource) => resource.isDirectory && resource.relativePath === DIRECTORY_RESOLVE_TARGET,
    ) ?? resources.find((resource) => resource.isDirectory);
  let resolvedDirectoryResource: Record<string, unknown> | null = null;
  if (directoryTarget !== undefined) {
    const resolvedDirectory = await api.resolveResource(directoryTarget.uri);
    resolvedDirectoryResource = {
      targetRelativePath: directoryTarget.relativePath,
      targetKind: directoryTarget.kind,
      targetIsDirectory: directoryTarget.isDirectory,
      resolved: resolvedDirectory !== undefined,
      kind: resolvedDirectory?.kind ?? null,
      isDirectory: resolvedDirectory?.isDirectory ?? null,
      relativePath: resolvedDirectory?.relativePath ?? null,
      uriMatches:
        resolvedDirectory !== undefined &&
        resolvedDirectory.uri.toString() === directoryTarget.uri.toString(),
      matchesListedResource:
        resolvedDirectory !== undefined &&
        resolvedDirectory.kind === directoryTarget.kind &&
        resolvedDirectory.relativePath === directoryTarget.relativePath &&
        resolvedDirectory.isDirectory === true &&
        resolvedDirectory.uri.toString() === directoryTarget.uri.toString(),
    };
  }

  // --- READY snapshot file must resolve through the public API. -------------
  let readySnapshotResource: Record<string, unknown> = {
    alias: "ready-demo",
    snapshotUriPresent: false,
    snapshotUriRelative: null,
    snapshotDigest: null,
    file: "schemas/a.json",
    resolved: false,
    kind: null,
    isDirectory: null,
    relativePath: null,
  };
  const readySnapshotUri = readyDependency?.snapshotUri;
  if (readyDependency !== undefined && readySnapshotUri != null) {
    const snapshotFileUri = vscode.Uri.joinPath(readySnapshotUri, "schemas", "a.json");
    const readyResolved = await api.resolveResource(snapshotFileUri);
    readySnapshotResource = {
      alias: readyDependency.alias,
      snapshotUriPresent: true,
      snapshotUriRelative: toPosixRelative(normalProjectRoot, readySnapshotUri.fsPath),
      snapshotDigest: readyDependency.snapshotDigest ?? null,
      file: "schemas/a.json",
      resolved: readyResolved !== undefined,
      kind: readyResolved?.kind ?? null,
      isDirectory: readyResolved?.isDirectory ?? null,
      relativePath: readyResolved?.relativePath ?? null,
    };
  }

  // --- An invalid snapshot must never resolve as a valid resource. ---------
  let invalidSnapshotResource: Record<string, unknown> = {
    alias: "corrupt-demo",
    status: corruptDependency?.status ?? null,
    snapshotUriPresent: corruptDependency?.snapshotUri !== undefined,
    attempted: false,
    resolved: false,
  };
  {
    const invalidSnapshotUri = vscode.Uri.file(
      path.join(
        normalProjectRoot,
        ".skill-studio",
        "dependencies",
        CORRUPT_SNAPSHOT_DIGEST.slice("sha256:".length),
        "schemas",
        "a.json",
      ),
    );
    const invalidResolved = await api.resolveResource(invalidSnapshotUri);
    invalidSnapshotResource = {
      ...invalidSnapshotResource,
      attempted: true,
      resolved: invalidResolved !== undefined,
    };
  }

  // --- getDependencies(Uri outside every workspace folder): must throw. -----
  const workspaceRoots = workspaceFolders.map((folder) => folder.uri.fsPath);
  const outsideProjectPath = path.join(os.tmpdir(), "skill-studio-a2-outside-workspace", "project");
  const outsideProjectUri = vscode.Uri.file(outsideProjectPath);
  const outsideEveryWorkspaceFolder = !workspaceRoots.some(
    (root) =>
      normalizePath(root) === normalizePath(outsideProjectPath) ||
      isPathInside(root, outsideProjectPath),
  );
  let outsideLookupError: unknown;
  let outsideLookupThrew = false;
  try {
    await api.getDependencies(outsideProjectUri);
  } catch (error) {
    outsideLookupThrew = true;
    outsideLookupError = error;
  }
  const structuredError = readStructuredError(outsideLookupError);

  // --- R2 menu seam: only TreeItem.resourceUri is read, then verified via API. ---
  let menuTargetReport: Record<string, unknown> = {
    invocationSource: publicMenuTarget.source,
    resourceUriPresent: publicMenuTarget.uri !== null,
    resolved: false,
    resolution: null,
    relativePath: null,
    kind: null,
    isDirectory: null,
  };
  if (publicMenuTarget.uri !== null) {
    const targetUri = publicMenuTarget.uri;
    const owningFolder = vscode.workspace.getWorkspaceFolder(targetUri);
    if (owningFolder === undefined) {
      throw errorWithCode(
        "A2_PROBE_FAILED",
        "the Skill menu target does not belong to an open Workspace Folder",
      );
    }
    const resolvedTarget = await api.resolveResource(targetUri);
    if (resolvedTarget !== undefined) {
      if (
        resolvedTarget.isDirectory !== true ||
        resolvedTarget.kind !== "Other" ||
        resolvedTarget.packageUri.toString() !== owningFolder.uri.toString() ||
        resolvedTarget.workspaceUri.toString() !== owningFolder.uri.toString()
      ) {
        throw errorWithCode(
          "A2_PROBE_FAILED",
          "the Skill menu target is not an Other directory resource of its owning Project",
        );
      }
      menuTargetReport = {
        invocationSource: "tree-item",
        resourceUriPresent: true,
        resolved: true,
        resolution: "configured-root-resource",
        relativePath: resolvedTarget.relativePath,
        kind: resolvedTarget.kind,
        isDirectory: resolvedTarget.isDirectory,
      };
    } else {
      const matchingPackage = (await api.listPackages(owningFolder.uri)).find(
        (entry) => entry.packageUri.toString() === owningFolder.uri.toString(),
      );
      if (
        matchingPackage?.discovery !== "standalone-root" ||
        matchingPackage.skillsRootUri?.toString() !== owningFolder.uri.toString()
      ) {
        throw errorWithCode(
          "A2_PROBE_FAILED",
          "the Skill menu target is neither a resolvable directory nor a standalone-root Project",
        );
      }
      menuTargetReport = {
        invocationSource: "tree-item",
        resourceUriPresent: true,
        resolved: true,
        resolution: "standalone-root-package",
        relativePath: toPosixRelative(owningFolder.uri.fsPath, targetUri.fsPath),
        kind: "Other",
        isDirectory: true,
      };
    }
  }

  const report = {
    probe: A2_COMMAND_ID,
    readOnly: true,
    consumerExtensionId: CONSUMER_EXTENSION_ID,
    a1ExtensionId: A1_EXTENSION_ID,
    apiVersion: EXPECTED_A1_API_VERSION,
    apiSource: "activate-return-value",
    uiSelectionDependent: false,
    workspace: {
      folderCount: workspaceFolders.length,
      folderNames: workspaceFolderNames,
      workspaceFilePresent: workspaceFile !== undefined,
      workspaceFileName: workspaceFile === undefined ? null : path.basename(workspaceFile.fsPath),
    },
    packages: {
      count: packages.length,
      displayNames: packages.map((entry) => entry.displayName),
      statuses: packageStatuses,
      discoveries: packages.map((entry) => entry.discovery),
      allStatusesValid: allPackageStatusesValid,
      allDiscoveriesValid: allPackageDiscoveriesValid,
      allSkillsRootUrisPresent: allPackageSkillsRootUrisPresent,
      allOptionalFieldsOmittedNotNil: allPackageOptionalFieldsOmittedNotNil,
      perPackage: describedPackages,
      normalProject: NORMAL_PROJECT_NAME,
      readyProject: READY_PROJECT_NAME,
      orphanProject: ORPHAN_PROJECT_NAME,
      standaloneProject: STANDALONE_PROJECT_NAME,
      standaloneIdentity: standalonePackageIdentity,
    },
    resources: {
      packageDisplayName: normalPackage.displayName,
      total: resources.length,
      countsByKind,
      skillEntryCount,
      fileCount,
      directoryCount,
      allKindsValid: allResourceKindsValid,
      allShapesValid: allResourceShapesValid,
      allDirectoryFlagsAreBooleans,
      allDirectoriesKindOther,
      mixedFilesAndDirectories: fileCount > 0 && directoryCount > 0,
      allResourcesAreFiles,
      fileRelativePaths,
      directoryRelativePaths,
      relativePaths: resources.map((resource) => resource.relativePath),
    },
    dependencies: {
      explicitProjectUri: true,
      projectUriSource: "listPackages() by displayName",
      projectDisplayName: normalPackage.displayName,
      count: dependencies.length,
      entries: dependencyEntries,
      perAlias,
      allStatusesValid: dependencyStatusesValid,
      allProjectUrisMatch: dependencyProjectUrisMatch,
      allKindsAreStrings: dependencyKindsAreStrings,
      allSourcesAreStrings: dependencySourcesAreStrings,
      allSourceSummariesValid: dependencySourceSummariesValid,
      allSourceSummariesUnique: dependencySourceSummariesUnique,
      allOptionalFieldsOmittedNotNil: dependencyOptionalFieldsOmittedNotNil,
      expectedStatusesPresent: expectedDependencyStatusesPresent,
      singleInvalidDependencyRetained,
    },
    orphanProject: {
      displayName: ORPHAN_PROJECT_NAME,
      orphanLockAlias: ORPHAN_LOCK_ALIAS,
      foundInListPackages: orphanPackage !== undefined,
      projectUriSource: "listPackages() by displayName",
      matchesWorkspaceFolder: orphanMatchesWorkspaceFolder,
      package: orphanPackage === undefined ? null : describedPackages[orphanPackage.displayName],
      resources: orphanResourcesReport,
      dependenciesLookup: orphanDependencyLookup,
      structuredError: {
        check: "code-only",
        usedInstanceof: false,
        ...orphanStructuredError,
      },
      normalDependenciesAfterOrphanLookup: {
        count: dependenciesAfterOrphanLookup.length,
        aliases: normalAliasesAfterOrphanLookup,
        unchanged: normalDependenciesUnchangedAfterOrphanLookup,
      },
      noFictionalAliasReturned: noFictionalOrphanAliasReturned,
    },
    readySnapshotResource,
    invalidSnapshotResource,
    changeEvents: {
      subscribed: true,
      refreshAwaited: true,
      observed: changes.length,
      reasons: changeReasons,
      allReasonsValid: allChangeReasonsValid,
      updatedForPackage,
      updatedForEveryPackage,
      allProjectsKnown: allChangeProjectsKnown,
      projectDisplayNames: changeProjectNames,
      distinctProjectCount: new Set(changeProjectUris).size,
    },
    resolvedResource: {
      kind: resolved.kind,
      relativePath: resolved.relativePath,
      isDirectory: resolved.isDirectory,
      matchesListedResource:
        resolved.kind === resolveTarget.kind &&
        resolved.relativePath === resolveTarget.relativePath &&
        resolved.uri.toString() === resolveTarget.uri.toString() &&
        resolved.isDirectory === resolveTarget.isDirectory,
    },
    resolvedDirectoryResource,
    skillDirectoryResolution,
    menuTarget: menuTargetReport,
    outsideWorkspaceLookup: {
      method: "getDependencies",
      explicitUri: true,
      uriOutsideEveryWorkspaceFolder: outsideEveryWorkspaceFolder,
      threw: outsideLookupThrew,
      errorCode: structuredError.code,
      expectedCode: "OUTSIDE_WORKSPACE",
    },
    structuredError: {
      check: "code-only",
      usedInstanceof: false,
      ...structuredError,
    },
  };

  const probeOutPath = process.env.A2_PROBE_OUT;
  if (probeOutPath !== undefined && probeOutPath !== "") {
    await mkdir(path.dirname(probeOutPath), { recursive: true });
    await writeFile(probeOutPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  }

  return report;
}

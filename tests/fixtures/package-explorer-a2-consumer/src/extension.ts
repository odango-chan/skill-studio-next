/**
 * A2 minimal consumer of the SKILL Package Explorer (A1) read-only API.
 *
 * This extension is acceptance scaffolding only; it contains no Skill business
 * logic. It proves that an independent extension can:
 *
 * - declare `extensionDependencies` on `odango-chan.skill-package-explorer`,
 * - take the API object from `activate()`'s return value (never from
 *   `extension.exports`),
 * - fail closed with `A2_UNSUPPORTED_API_VERSION` unless `apiVersion === 1`,
 * - call every read-only API v1 method with explicit URIs (no UI selection),
 * - observe `onDidChange` around `await api.refresh()`,
 * - branch on the structured `code` property only, never on `instanceof`.
 */

import { mkdir, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import * as vscode from "vscode";

const A1_EXTENSION_ID = "odango-chan.skill-package-explorer";
const CONSUMER_EXTENSION_ID = "odango-chan.skill-studio-next-a2-consumer";
const A2_COMMAND_ID = "skillStudioNext.a2Probe";
const EXPECTED_A1_API_VERSION = 1;

const PACKAGE_STATUSES: readonly string[] = ["READY", "EMPTY", "INCOMPLETE", "ERROR"];
const RESOURCE_KIND_LIST = ["SkillEntry", "Reference", "Script", "Schema", "Other"] as const;
type ResourceKind = (typeof RESOURCE_KIND_LIST)[number];
const RESOURCE_KINDS: readonly string[] = RESOURCE_KIND_LIST;
const DEPENDENCY_STATUSES: readonly string[] = ["READY", "BLOCKED", "CORRUPT", "INVALID_PROJECT"];
const CHANGE_KINDS: readonly string[] = [
  "package-changed",
  "package-removed",
  "dependencies-changed",
  "workspace-changed",
];

/* ------------------------------------------------------------------------- *
 * Minimal structural view of the A1 public API v1.
 *
 * The consumer deliberately does not import A1's TypeScript sources: it only
 * relies on the runtime contract that A2 documents and consumes.
 * ------------------------------------------------------------------------- */

interface PackageInfoLike {
  readonly uri: vscode.Uri;
  readonly name: string;
  readonly status: string;
  readonly rootMode: string;
  readonly skillCount: number;
  readonly resourceCount: number;
}

interface ResourceInfoLike {
  readonly kind: string;
  readonly uri: vscode.Uri;
  readonly name: string;
  readonly relativePath: string;
  readonly skillName: string | null;
}

interface DependencyFileInfoLike {
  readonly path: string;
  readonly size: number;
  readonly sha256: string;
}

interface DependencyInfoLike {
  readonly alias: string;
  readonly kind: string | null;
  readonly status: string;
  readonly snapshotDigest: string | null;
  readonly files: readonly DependencyFileInfoLike[];
}

interface DependencyReportLike {
  readonly projectUri: vscode.Uri;
  readonly status: string;
  readonly dependencies: readonly DependencyInfoLike[];
  readonly diagnostics: readonly { readonly code: string }[];
}

interface ExplorerChangeLike {
  readonly kind: string;
  readonly packageUri: vscode.Uri | null;
  readonly timestamp: number;
}

interface ExplorerApiV1Like {
  readonly apiVersion: number;
  listPackages(workspaceUri?: vscode.Uri): Promise<PackageInfoLike[]>;
  listResources(packageUri: vscode.Uri): Promise<ResourceInfoLike[]>;
  getDependencies(projectUri: vscode.Uri): Promise<DependencyReportLike>;
  resolveResource(uri: vscode.Uri): Promise<ResourceInfoLike>;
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
 * Deliberately never uses `instanceof`: the error object crosses an extension
 * boundary, so only its own `code` and `message` properties are part of the
 * contract.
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

/**
 * Activate the consumer.
 *
 * The API object is the return value of `await a1.activate()`; `a1.exports` is
 * never read. A version other than 1 does not prevent registration of the
 * probe, so the probe can reject with the structured
 * `A2_UNSUPPORTED_API_VERSION` code; no API method is called in that state.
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

  context.subscriptions.push(vscode.commands.registerCommand(A2_COMMAND_ID, () => runProbe(state)));

  return {
    commandId: A2_COMMAND_ID,
    a1ExtensionId: A1_EXTENSION_ID,
    a1ApiVersion: state.apiVersion,
    apiCompatible: state.compatible,
  };
}

async function runProbe(state: ProbeState) {
  if (!state.compatible) throw unsupportedApiVersionError(state.apiVersion);
  const api = state.api;

  // --- listPackages(): every PackageInfo.status must be a known status. -----
  const packages = await api.listPackages();
  const packageStatuses = packages.map((entry) => entry.status);
  const allPackageStatusesValid =
    packageStatuses.length > 0 &&
    packageStatuses.every((status) => PACKAGE_STATUSES.includes(status));
  const firstPackage = packages[0];
  if (firstPackage === undefined) {
    throw errorWithCode("A2_PROBE_FAILED", "api.listPackages() returned no Package to probe");
  }
  const packageUri = firstPackage.uri;

  // --- listResources(packageUri) for the first Package. --------------------
  const resources = await api.listResources(packageUri);
  const countsByKind: Record<ResourceKind, number> = {
    SkillEntry: 0,
    Reference: 0,
    Script: 0,
    Schema: 0,
    Other: 0,
  };
  let allResourceKindsValid = true;
  for (const resource of resources) {
    if (isResourceKind(resource.kind)) {
      countsByKind[resource.kind] = (countsByKind[resource.kind] ?? 0) + 1;
    } else {
      allResourceKindsValid = false;
    }
  }
  const skillEntryCount = countsByKind.SkillEntry;

  // --- getDependencies(explicit Project URI): never from a UI selection. ---
  const dependencies = await api.getDependencies(packageUri);
  const dependencyEntries = dependencies.dependencies.map((dependency) => ({
    alias: dependency.alias,
    kind: dependency.kind,
    status: dependency.status,
    snapshotDigest: dependency.snapshotDigest,
    filesLength: dependency.files.length,
  }));
  const perAlias: Record<
    string,
    { status: string; snapshotDigest: string | null; filesLength: number }
  > = {};
  for (const entry of dependencyEntries) {
    perAlias[entry.alias] = {
      status: entry.status,
      snapshotDigest: entry.snapshotDigest,
      filesLength: entry.filesLength,
    };
  }
  const dependencyStatusesValid =
    DEPENDENCY_STATUSES.includes(dependencies.status) &&
    dependencyEntries.every((entry) => DEPENDENCY_STATUSES.includes(entry.status));
  const projectUriMatchesPackage = dependencies.projectUri.toString() === packageUri.toString();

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
  const changeKinds = changes.map((change) => change.kind);
  const allChangeKindsValid = changeKinds.every((kind) => CHANGE_KINDS.includes(kind));

  // --- resolveResource(uri) for one real listed resource. -------------------
  const resolveTarget =
    resources.find((resource) => resource.kind === "SkillEntry") ?? resources[0];
  if (resolveTarget === undefined) {
    throw errorWithCode("A2_PROBE_FAILED", "api.listResources() returned no resource to resolve");
  }
  const resolved = await api.resolveResource(resolveTarget.uri);

  // --- getDependencies(Uri outside every workspace folder): must throw. -----
  const workspaceRoots = (vscode.workspace.workspaceFolders ?? []).map(
    (folder) => folder.uri.fsPath,
  );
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

  const report = {
    probe: A2_COMMAND_ID,
    readOnly: true,
    consumerExtensionId: CONSUMER_EXTENSION_ID,
    a1ExtensionId: A1_EXTENSION_ID,
    apiVersion: EXPECTED_A1_API_VERSION,
    apiSource: "activate-return-value",
    uiSelectionDependent: false,
    packages: {
      count: packages.length,
      names: packages.map((entry) => entry.name),
      statuses: packageStatuses,
      allStatusesValid: allPackageStatusesValid,
      rootModes: packages.map((entry) => entry.rootMode),
      skillCounts: packages.map((entry) => entry.skillCount),
      resourceCounts: packages.map((entry) => entry.resourceCount),
    },
    resources: {
      packageName: firstPackage.name,
      total: resources.length,
      countsByKind,
      skillEntryCount,
      allKindsValid: allResourceKindsValid,
      relativePaths: resources.map((resource) => resource.relativePath),
    },
    dependencies: {
      explicitProjectUri: true,
      projectUriSource: "listPackages()[0].uri",
      projectUriMatchesPackage,
      status: dependencies.status,
      count: dependencyEntries.length,
      entries: dependencyEntries,
      perAlias,
      diagnostics: dependencies.diagnostics.map((diagnostic) => diagnostic.code),
      allStatusesValid: dependencyStatusesValid,
    },
    changeEvents: {
      subscribed: true,
      refreshAwaited: true,
      observed: changes.length,
      kinds: changeKinds,
      allKindsValid: allChangeKindsValid,
    },
    resolvedResource: {
      kind: resolved.kind,
      relativePath: resolved.relativePath,
      matchesListedResource:
        resolved.kind === resolveTarget.kind &&
        resolved.relativePath === resolveTarget.relativePath,
    },
    outsideWorkspaceLookup: {
      method: "getDependencies",
      explicitUri: true,
      uriOutsideEveryWorkspaceFolder: outsideEveryWorkspaceFolder,
      threw: outsideLookupThrew,
      errorCode: structuredError.code,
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

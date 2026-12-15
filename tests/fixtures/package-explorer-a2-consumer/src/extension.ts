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
 * - branch on the structured `code` property only, never on `instanceof`,
 * - read non-empty DependencyInfo entries for READY, BLOCKED, CORRUPT and
 *   INVALID_PROJECT through the public API and resolve a READY snapshot file
 *   while refusing an invalid snapshot path.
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
const CHANGE_REASONS: readonly string[] = ["updated", "removed"];

/** The A2 acceptance fixture declares exactly these aliases and states. */
const EXPECTED_DEPENDENCIES: Readonly<Record<string, string>> = {
  "ready-demo": "READY",
  "blocked-demo": "BLOCKED",
  "corrupt-demo": "CORRUPT",
  "invalid-demo": "INVALID_PROJECT",
};

/** Digest used by the corrupt fixture snapshot; resolving inside it must fail. */
const CORRUPT_SNAPSHOT_DIGEST =
  "sha256:da30e4a5d4340eb0cee9fe299aae815ca4967161d484471723ab69951b1e655e";

/* ------------------------------------------------------------------------- *
 * Minimal structural view of the A1 public API v1.
 *
 * The consumer deliberately does not import A1's TypeScript sources: it only
 * relies on the runtime contract that A2 documents and consumes.
 * ------------------------------------------------------------------------- */

interface PackageInfoLike {
  readonly packageUri: vscode.Uri;
  readonly workspaceUri: vscode.Uri;
  readonly skillsRootUri: vscode.Uri | null;
  readonly displayName: string;
  readonly discovery: string;
  readonly status: string;
  readonly diagnosticCode: string | null;
  readonly diagnosticMessage: string | null;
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
  readonly kind: string | null;
  readonly source: Readonly<Record<string, unknown>> | null;
  readonly snapshotDigest: string | null;
  readonly snapshotUri: vscode.Uri | null;
  readonly status: string;
  readonly diagnosticCode: string | null;
  readonly diagnosticMessage: string | null;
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
  const packageUri = firstPackage.packageUri;
  const workspaceFolder = vscode.workspace.workspaceFolders?.[0];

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
  let allResourceShapesValid = true;
  let allResourcesAreFiles = true;
  for (const resource of resources) {
    if (isResourceKind(resource.kind)) {
      countsByKind[resource.kind] = (countsByKind[resource.kind] ?? 0) + 1;
    } else {
      allResourceKindsValid = false;
    }
    if (typeof resource.isDirectory !== "boolean") allResourceShapesValid = false;
    if (resource.isDirectory) allResourcesAreFiles = false;
    if (
      resource.packageUri.toString() !== packageUri.toString() ||
      resource.workspaceUri.toString() !== firstPackage.workspaceUri.toString()
    ) {
      allResourceShapesValid = false;
    }
  }
  const skillEntryCount = countsByKind.SkillEntry;

  // --- getDependencies(explicit Project URI): never from a UI selection. ---
  const dependencies = await api.getDependencies(packageUri);
  const dependencyEntries = dependencies.map((dependency) => ({
    alias: dependency.alias,
    kind: dependency.kind,
    source: dependency.source,
    snapshotDigest: dependency.snapshotDigest,
    snapshotUriPresent: dependency.snapshotUri !== null,
    snapshotUriRelative:
      dependency.snapshotUri !== null && workspaceFolder !== undefined
        ? path
            .relative(workspaceFolder.uri.fsPath, dependency.snapshotUri.fsPath)
            .split(path.sep)
            .join("/")
        : null,
    status: dependency.status,
    diagnosticCode: dependency.diagnosticCode,
    diagnosticMessage: dependency.diagnosticMessage,
  }));
  const perAlias: Record<
    string,
    {
      status: string;
      snapshotDigest: string | null;
      snapshotUriPresent: boolean;
      diagnosticCode: string | null;
    }
  > = {};
  for (const entry of dependencies) {
    perAlias[entry.alias] = {
      status: entry.status,
      snapshotDigest: entry.snapshotDigest,
      snapshotUriPresent: entry.snapshotUri !== null,
      diagnosticCode: entry.diagnosticCode,
    };
  }
  const dependencyStatusesValid = dependencies.every((entry) =>
    DEPENDENCY_STATUSES.includes(entry.status),
  );
  const dependencyProjectUrisMatch = dependencies.every(
    (entry) => entry.projectUri.toString() === packageUri.toString(),
  );
  const expectedDependencyStatusesPresent = Object.entries(EXPECTED_DEPENDENCIES).every(
    ([alias, expectedStatus]) => perAlias[alias]?.status === expectedStatus,
  );
  const readyDependency = dependencies.find((entry) => entry.alias === "ready-demo");
  const corruptDependency = dependencies.find((entry) => entry.alias === "corrupt-demo");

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
  const updatedForPackage = changes.some(
    (change) =>
      change.reason === "updated" && change.projectUri.toString() === packageUri.toString(),
  );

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

  // --- READY snapshot file must resolve through the public API. -------------
  let readySnapshotResource: Record<string, unknown> = {
    alias: "ready-demo",
    snapshotUriPresent: false,
    snapshotUriRelative: null,
    file: "schemas/a.json",
    resolved: false,
    kind: null,
    isDirectory: null,
    relativePath: null,
  };
  if (readyDependency !== undefined && readyDependency.snapshotUri !== null) {
    const snapshotFileUri = vscode.Uri.joinPath(readyDependency.snapshotUri, "schemas", "a.json");
    const readyResolved = await api.resolveResource(snapshotFileUri);
    readySnapshotResource = {
      alias: readyDependency.alias,
      snapshotUriPresent: true,
      snapshotUriRelative:
        workspaceFolder !== undefined
          ? path
              .relative(workspaceFolder.uri.fsPath, readyDependency.snapshotUri.fsPath)
              .split(path.sep)
              .join("/")
          : null,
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
    snapshotUriPresent: corruptDependency?.snapshotUri != null,
    attempted: false,
    resolved: false,
  };
  if (workspaceFolder !== undefined) {
    const invalidSnapshotUri = vscode.Uri.file(
      path.join(
        workspaceFolder.uri.fsPath,
        ".skill-studio",
        "dependencies",
        CORRUPT_SNAPSHOT_DIGEST.slice("sha256:".length),
        "schemas",
        "a.json",
      ),
    );
    const invalidResolved = await api.resolveResource(invalidSnapshotUri);
    invalidSnapshotResource = {
      alias: "corrupt-demo",
      status: corruptDependency?.status ?? null,
      snapshotUriPresent: corruptDependency?.snapshotUri != null,
      attempted: true,
      resolved: invalidResolved !== undefined,
    };
  }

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
      displayNames: packages.map((entry) => entry.displayName),
      statuses: packageStatuses,
      allStatusesValid: allPackageStatusesValid,
      discoveries: packages.map((entry) => entry.discovery),
    },
    resources: {
      packageDisplayName: firstPackage.displayName,
      total: resources.length,
      countsByKind,
      skillEntryCount,
      allKindsValid: allResourceKindsValid,
      allShapesValid: allResourceShapesValid,
      allResourcesAreFiles,
      relativePaths: resources.map((resource) => resource.relativePath),
    },
    dependencies: {
      explicitProjectUri: true,
      projectUriSource: "listPackages()[0].packageUri",
      count: dependencies.length,
      entries: dependencyEntries,
      perAlias,
      allStatusesValid: dependencyStatusesValid,
      allProjectUrisMatch: dependencyProjectUrisMatch,
      expectedStatusesPresent: expectedDependencyStatusesPresent,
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
    },
    resolvedResource: {
      kind: resolved.kind,
      relativePath: resolved.relativePath,
      isDirectory: resolved.isDirectory,
      matchesListedResource:
        resolved.kind === resolveTarget.kind &&
        resolved.relativePath === resolveTarget.relativePath &&
        resolved.uri.toString() === resolveTarget.uri.toString(),
    },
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

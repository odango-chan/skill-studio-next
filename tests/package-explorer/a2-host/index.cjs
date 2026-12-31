// Real VS Code Extension Host acceptance for the A2 minimal consumer
// (A1-AT-07 + Q-A1-02): happy path, corrected public API v1 shapes, real
// directory resources, the Project-level orphan-Lock rejection, explicit
// Project URI queries, onDidChange consumption and structured errors.
//
// Run by scripts/package-explorer/run-a2-consumer.mjs with the real A1 VSIX
// installed into the isolated profile and a generated multi-root
// `.code-workspace` opened (normal, ready-only and orphan-Lock Projects).
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vscode = require("vscode");

const A1_EXTENSION_ID = "odango-chan.skill-package-explorer";
const CONSUMER_EXTENSION_ID = "odango-chan.skill-studio-next-a2-consumer";
const COMMAND_ID = "skillStudioNext.a2Probe";
const CONSUMER_VERSION = "0.1.0";
const A1_VERSION = "0.1.0";

const EXPECTED_PACKAGE_NAME = "fixture-workspace";
const READY_PACKAGE_NAME = "ready-project";
const ORPHAN_PACKAGE_NAME = "orphan-lock-project";
const STANDALONE_PACKAGE_NAME = "standalone-skill-project";
const PROJECT_NAMES = [
  EXPECTED_PACKAGE_NAME,
  READY_PACKAGE_NAME,
  ORPHAN_PACKAGE_NAME,
  STANDALONE_PACKAGE_NAME,
];
const WORKSPACE_FILE_NAME = "a2-consumer.code-workspace";
const ORPHAN_LOCK_ALIAS = "orphan-demo";

// The normal Project has one Skill: four real files and four real directories
// (the Skill directory itself plus references/, scripts/ and schemas/).
const EXPECTED_RESOURCE_FILES = [
  "skills/demo-a/SKILL.md",
  "skills/demo-a/references/notes.md",
  "skills/demo-a/scripts/run.py",
  "skills/demo-a/schemas/a.json",
];
const EXPECTED_RESOURCE_DIRECTORIES = [
  "skills/demo-a",
  "skills/demo-a/references",
  "skills/demo-a/scripts",
  "skills/demo-a/schemas",
];
const EXPECTED_RESOURCE_PATHS = [...EXPECTED_RESOURCE_FILES, ...EXPECTED_RESOURCE_DIRECTORIES];
const EXPECTED_RESOURCE_COUNTS = { SkillEntry: 1, Reference: 1, Script: 1, Schema: 1, Other: 4 };
const EXPECTED_DIRECTORY_RESOLVE_TARGET = "skills/demo-a/references";

// Package states are READY | EMPTY | PARTIAL | ERROR; INCOMPLETE is a Skill
// state and is never a Package state.
const PACKAGE_STATUSES = ["READY", "EMPTY", "PARTIAL", "ERROR"];
const PACKAGE_DISCOVERIES = ["configured-root", "standalone-root"];
const RESOURCE_KINDS = ["SkillEntry", "Reference", "Script", "Schema", "Other"];
const DEPENDENCY_STATUSES = ["READY", "BLOCKED", "CORRUPT", "INVALID_PROJECT"];
const CHANGE_REASONS = ["updated", "removed"];
const DEPENDENCY_SOURCE_SUMMARY_PATTERN = /^upload:sha256:[0-9a-f]{64}$/;
const EXPECTED_DEPENDENCY_STATUSES = {
  "ready-demo": "READY",
  "blocked-demo": "BLOCKED",
  "corrupt-demo": "CORRUPT",
  "invalid-demo": "INVALID_PROJECT",
};
const EXPECTED_DEPENDENCY_ALIASES = Object.keys(EXPECTED_DEPENDENCY_STATUSES);

// A2 must consume only the public API returned by A1 activate(): no
// integration-only export and no internal scanner/resolver symbol.
const PUBLIC_ONLY_FORBIDDEN_TOKENS = [
  "__integration",
  "payload",
  "readDependencies",
  "scanPackage",
  "createExplorerApi",
  "PackageExplorerService",
];

function errorMessage(error) {
  if (typeof error === "object" && error !== null && typeof error.message === "string") {
    return error.message;
  }
  return String(error);
}

async function writeEvidence(evidence) {
  const out = process.env.A2_REPORT_OUT;
  if (!out) return;
  await fs.promises.mkdir(path.dirname(out), { recursive: true });
  await fs.promises.writeFile(out, `${JSON.stringify(evidence, null, 2)}\n`, "utf8");
}

function createStep(evidence) {
  return async function step(name, run) {
    try {
      const value = await run();
      evidence.assertions.push({ name, pass: true });
      return value;
    } catch (error) {
      evidence.assertions.push({ name, pass: false, error: errorMessage(error) });
      throw error;
    }
  };
}

exports.run = async function run() {
  const evidence = {
    scenario: "normal",
    test: "tests/package-explorer/a2-host/index.cjs",
    completed: false,
    assertions: [],
    observed: {},
    error: null,
  };
  const step = createStep(evidence);

  try {
    const consumer = await step("consumer extension is deployed with the A1 dependency", () => {
      const extension = vscode.extensions.getExtension(CONSUMER_EXTENSION_ID);
      assert.ok(extension, `${CONSUMER_EXTENSION_ID} must be discoverable in the real host`);
      assert.equal(extension.packageJSON.publisher, "odango-chan");
      assert.equal(extension.packageJSON.name, "skill-studio-next-a2-consumer");
      assert.equal(extension.packageJSON.version, CONSUMER_VERSION);
      assert.equal(extension.packageJSON.main, "./dist/extension.js");
      assert.deepEqual(extension.packageJSON.extensionDependencies, [A1_EXTENSION_ID]);
      assert.ok(
        extension.packageJSON.activationEvents.includes(`onCommand:${COMMAND_ID}`),
        "the consumer must declare the onCommand activation event",
      );
      assert.equal(
        extension.packageJSON.activationEvents.includes("onStartupFinished"),
        false,
        "the consumer fixture must not activate on startup",
      );
      assert.ok(
        extension.packageJSON.contributes?.commands?.some((entry) => entry.command === COMMAND_ID),
        "the fixture must contribute the A2 probe command",
      );
      const titleMenus = extension.packageJSON.contributes?.menus?.["view/title"] ?? [];
      const itemMenus = extension.packageJSON.contributes?.menus?.["view/item/context"] ?? [];
      const paletteMenus = extension.packageJSON.contributes?.menus?.commandPalette ?? [];
      assert.ok(
        titleMenus.some(
          (entry) =>
            entry.command === COMMAND_ID && entry.when === "view == skillPackageExplorer.skills",
        ),
        "the fixture probe must be contributed to the A1 Skills view title only",
      );
      assert.ok(
        itemMenus.some(
          (entry) =>
            entry.command === COMMAND_ID &&
            entry.when === "view == skillPackageExplorer.skills && viewItem == skillPackage",
        ),
        "the fixture probe must be contributed only for exact skillPackage items",
      );
      assert.ok(
        paletteMenus.some((entry) => entry.command === COMMAND_ID && String(entry.when) === "true"),
        "the fixture probe must remain available from the command palette",
      );
      return extension;
    });
    evidence.observed.consumer = {
      id: consumer.id,
      version: consumer.packageJSON.version,
      extensionDependencies: consumer.packageJSON.extensionDependencies,
      activationEvents: consumer.packageJSON.activationEvents,
      menuConditions: {
        title:
          consumer.packageJSON.contributes?.menus?.["view/title"]?.find(
            (entry) => entry.command === COMMAND_ID,
          )?.when ?? null,
        item:
          consumer.packageJSON.contributes?.menus?.["view/item/context"]?.find(
            (entry) => entry.command === COMMAND_ID,
          )?.when ?? null,
        commandPalette:
          consumer.packageJSON.contributes?.menus?.commandPalette?.find(
            (entry) => entry.command === COMMAND_ID,
          )?.when ?? null,
      },
    };

    await step("the fixture workspace opens four Projects from a real .code-workspace", () => {
      const folders = vscode.workspace.workspaceFolders ?? [];
      assert.equal(folders.length, 4, "the A2 scenario must run with a four-folder workspace");
      assert.deepEqual(
        folders.map((folder) => folder.name),
        PROJECT_NAMES,
        "the Projects must be open in .code-workspace folder order",
      );
      const workspaceFile = vscode.workspace.workspaceFile;
      assert.ok(workspaceFile, "the A2 scenario must be opened through a .code-workspace file");
      assert.equal(
        path.basename(workspaceFile.fsPath),
        WORKSPACE_FILE_NAME,
        "the opened workspace file must be the generated A2 .code-workspace",
      );
      evidence.observed.workspaceFolders = folders.map((folder) => folder.name);
      evidence.observed.workspaceFile = path.basename(workspaceFile.fsPath);
    });

    let initialProbeOutput;
    await step(
      "with no Python document open and an inactive consumer, executeCommand activates it",
      async () => {
        const pythonDocuments = vscode.workspace.textDocuments.filter(
          (document) => document.languageId === "python",
        );
        assert.equal(
          pythonDocuments.length,
          0,
          "the activation fixture must not have a Python document open",
        );
        assert.equal(consumer.isActive, false, "the consumer must be inactive before the command");
        const a1Before = vscode.extensions.getExtension(A1_EXTENSION_ID);
        assert.notEqual(a1Before?.isActive, true, "A1 must not be pre-activated by the fixture");
        evidence.observed.beforeCommand = {
          consumerActive: consumer.isActive,
          a1Active: a1Before?.isActive ?? false,
          pythonDocumentCount: pythonDocuments.length,
        };
        initialProbeOutput = await vscode.commands.executeCommand(COMMAND_ID);
        assert.ok(
          initialProbeOutput !== null && typeof initialProbeOutput === "object",
          "the command must return the probe report",
        );
        assert.equal(consumer.isActive, true, "executeCommand must activate the consumer");
        const a1After = vscode.extensions.getExtension(A1_EXTENSION_ID);
        assert.equal(a1After?.isActive, true, "consumer activation must activate A1");
        evidence.observed.afterCommand = {
          consumerActive: consumer.isActive,
          a1Active: a1After?.isActive ?? false,
        };
      },
    );

    const consumerExports = await step(
      "the command-activated consumer exposes the A1 API v1 handshake",
      async () => {
        const exportsValue = await consumer.activate();
        assert.ok(
          exportsValue !== null && typeof exportsValue === "object",
          "consumer activate() must return its exports",
        );
        assert.equal(exportsValue.commandId, COMMAND_ID);
        assert.equal(exportsValue.a1ExtensionId, A1_EXTENSION_ID);
        assert.equal(exportsValue.a1ApiVersion, 1, "the consumer must observe apiVersion 1");
        assert.equal(exportsValue.apiCompatible, true, "the consumer must accept API v1");
        return exportsValue;
      },
    );
    evidence.observed.consumerExports = {
      commandId: consumerExports.commandId,
      a1ExtensionId: consumerExports.a1ExtensionId,
      a1ApiVersion: consumerExports.a1ApiVersion,
      apiCompatible: consumerExports.apiCompatible,
    };

    const a1Exports = await step("A1 activate() returns the API v1 surface", async () => {
      const extension = vscode.extensions.getExtension(A1_EXTENSION_ID);
      assert.ok(extension, `${A1_EXTENSION_ID} must be discoverable in the real host`);
      assert.equal(extension.packageJSON.version, A1_VERSION);
      assert.equal(extension.isActive, true, "the consumer must have activated A1");
      const exportsValue = await extension.activate();
      assert.ok(exportsValue !== null && typeof exportsValue === "object");
      assert.equal(exportsValue.apiVersion, 1, "A1 must export apiVersion 1");
      for (const method of [
        "listPackages",
        "listResources",
        "getDependencies",
        "resolveResource",
        "refresh",
      ]) {
        assert.equal(typeof exportsValue[method], "function", `A1 API v1 must expose ${method}()`);
      }
      assert.equal(
        typeof exportsValue.onDidChange,
        "function",
        "A1 API v1 must expose onDidChange",
      );
      return exportsValue;
    });
    evidence.observed.a1 = {
      id: A1_EXTENSION_ID,
      version: A1_VERSION,
      apiVersion: a1Exports.apiVersion,
      isActive: true,
    };

    await step(
      "consumer takes the API from activate()'s return value and uses only the public API",
      () => {
        const compiledPath = path.join(consumer.extensionPath, "dist", "extension.js");
        const compiled = fs.readFileSync(compiledPath, "utf8");
        const executable = compiled.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
        assert.ok(
          executable.includes("await extension.activate()"),
          "the consumer must await activate() and use its return value",
        );
        assert.equal(
          executable.includes(".exports"),
          false,
          "the consumer must not read the pre-activation exports property",
        );
        assert.equal(
          executable.includes("instanceof"),
          false,
          "the consumer must branch on the structured code property only",
        );
        for (const token of PUBLIC_ONLY_FORBIDDEN_TOKENS) {
          assert.equal(
            executable.includes(token),
            false,
            `the consumer must not reference the A1-internal symbol ${token}`,
          );
        }
        evidence.observed.consumerCompiledEntry = {
          file: "dist/extension.js",
          awaitsActivateReturnValue: true,
          readsPreActivationExports: false,
          usesInstanceof: false,
          publicApiOnly: true,
          forbiddenTokensChecked: PUBLIC_ONLY_FORBIDDEN_TOKENS,
        };
      },
    );

    const report = await step("skillStudioNext.a2Probe returns a plain JSON report", async () => {
      const value = initialProbeOutput;
      assert.ok(value !== null && typeof value === "object", "the probe must return an object");
      assert.deepEqual(
        JSON.parse(JSON.stringify(value)),
        value,
        "the probe report must survive a JSON round trip unchanged",
      );
      assert.equal(value.probe, COMMAND_ID);
      assert.equal(value.readOnly, true);
      assert.equal(value.consumerExtensionId, CONSUMER_EXTENSION_ID);
      assert.equal(value.a1ExtensionId, A1_EXTENSION_ID);
      assert.equal(value.apiVersion, 1);
      assert.equal(value.apiSource, "activate-return-value");
      assert.equal(value.uiSelectionDependent, false);
      return value;
    });
    evidence.observed.probeReportSummary = {
      probe: report.probe,
      readOnly: report.readOnly,
      apiVersion: report.apiVersion,
      apiSource: report.apiSource,
      uiSelectionDependent: report.uiSelectionDependent,
    };

    await step("the probe observed the multi-root .code-workspace layout", () => {
      assert.equal(report.workspace.folderCount, 4);
      assert.deepEqual(report.workspace.folderNames, PROJECT_NAMES);
      assert.equal(
        report.workspace.workspaceFilePresent,
        true,
        "the probe must observe a .code-workspace workspace file",
      );
      assert.equal(report.workspace.workspaceFileName, WORKSPACE_FILE_NAME);
      evidence.observed.probeWorkspace = report.workspace;
    });

    await step("A2_PROBE_OUT contains the same JSON as the command result", () => {
      const probeOut = process.env.A2_PROBE_OUT;
      assert.ok(probeOut, "the runner must set A2_PROBE_OUT for the normal scenario");
      assert.equal(fs.existsSync(probeOut), true, "the probe must write A2_PROBE_OUT");
      const onDisk = JSON.parse(fs.readFileSync(probeOut, "utf8"));
      assert.deepEqual(onDisk, report, "A2_PROBE_OUT must contain the same JSON report");
      evidence.observed.probeOutMatchesReturn = true;
    });

    await step(
      "listPackages returns four Projects with corrected statuses, discoveries and omitted optional fields",
      () => {
        const packages = report.packages;
        assert.equal(packages.count, 4, "the four-folder fixture must produce four Packages");
        assert.deepEqual(packages.displayNames, PROJECT_NAMES);
        assert.deepEqual(
          packages.statuses,
          ["PARTIAL", "READY", "PARTIAL", "READY"],
          "the normal and orphan Projects are PARTIAL; ready and standalone are READY",
        );
        assert.equal(packages.allStatusesValid, true);
        for (const status of packages.statuses) {
          assert.ok(
            PACKAGE_STATUSES.includes(status),
            `PackageInfo.status ${status} must be READY|EMPTY|PARTIAL|ERROR`,
          );
        }
        assert.equal(
          packages.statuses.includes("INCOMPLETE"),
          false,
          "INCOMPLETE must never appear as a Package status",
        );
        assert.deepEqual(packages.discoveries, [
          "configured-root",
          "configured-root",
          "configured-root",
          "standalone-root",
        ]);
        assert.equal(packages.allDiscoveriesValid, true);
        for (const discovery of packages.discoveries) {
          assert.ok(
            PACKAGE_DISCOVERIES.includes(discovery),
            `PackageInfo.discovery ${discovery} must be configured-root|standalone-root`,
          );
        }
        assert.equal(
          packages.allSkillsRootUrisPresent,
          true,
          "every legal configured root must expose skillsRootUri",
        );
        assert.equal(
          packages.allOptionalFieldsOmittedNotNil,
          true,
          "PackageInfo optional fields must be omitted, never set to null",
        );

        const normal = packages.perPackage[EXPECTED_PACKAGE_NAME];
        const ready = packages.perPackage[READY_PACKAGE_NAME];
        const orphan = packages.perPackage[ORPHAN_PACKAGE_NAME];
        const standalone = packages.perPackage[STANDALONE_PACKAGE_NAME];
        for (const [name, entry] of [
          [EXPECTED_PACKAGE_NAME, normal],
          [READY_PACKAGE_NAME, ready],
          [ORPHAN_PACKAGE_NAME, orphan],
          [STANDALONE_PACKAGE_NAME, standalone],
        ]) {
          assert.ok(entry, `missing PackageInfo projection for ${name}`);
          assert.equal(entry.statusValid, true, `${name} status must be a known Package state`);
          assert.equal(entry.discoveryValid, true, `${name} discovery must be a known mode`);
          assert.equal(
            entry.optionalFieldsUseNull,
            false,
            `${name} must omit optional fields instead of setting null`,
          );
          assert.equal(
            entry.skillsRootUriPresent,
            true,
            `${name} must expose skillsRootUri for its legal configured root`,
          );
          assert.equal(
            entry.skillsRootUriRelative,
            name === STANDALONE_PACKAGE_NAME ? "" : "skills",
            `${name} skillsRootUri must match its configured or standalone root`,
          );
        }

        // READY Package: the optional diagnostic fields are absent, not null.
        assert.equal(ready.status, "READY");
        assert.equal(ready.discovery, "configured-root");
        assert.equal(
          ready.diagnosticCodePresent,
          false,
          "a READY Package must omit diagnosticCode entirely",
        );
        assert.equal(
          ready.diagnosticMessagePresent,
          false,
          "a READY Package must omit diagnosticMessage entirely",
        );
        assert.equal(ready.diagnosticCode, null);

        assert.equal(standalone.status, "READY");
        assert.equal(standalone.discovery, "standalone-root");
        assert.equal(
          standalone.skillsRootUriRelative,
          "",
          "the standalone-root skillsRootUri must be the Folder URI itself",
        );
        assert.equal(
          standalone.diagnosticCodePresent,
          false,
          "a READY standalone Package must omit diagnosticCode",
        );
        assert.equal(
          standalone.diagnosticMessagePresent,
          false,
          "a READY standalone Package must omit diagnosticMessage",
        );
        assert.equal(packages.standaloneProject, STANDALONE_PACKAGE_NAME);
        assert.deepEqual(packages.standaloneIdentity, {
          found: true,
          discovery: "standalone-root",
          packageUriMatchesWorkspaceFolder: true,
          workspaceUriMatchesPackageUri: true,
          skillsRootUriMatchesFolder: true,
          projectRootResolveIsUndefined: true,
        });

        // The normal and orphan Projects remain PARTIAL because of their
        // dependency projection; the diagnostic fields are still never null.
        assert.equal(normal.status, "PARTIAL");
        assert.equal(orphan.status, "PARTIAL");
        evidence.observed.packages = packages;
      },
    );

    await step("listResources(packageUri) classifies files and real directories", () => {
      const resources = report.resources;
      assert.equal(resources.packageDisplayName, EXPECTED_PACKAGE_NAME);
      assert.equal(resources.total, 8, "the normal Project has four files and four directories");
      assert.equal(resources.fileCount, 4, "the normal Project has four file resources");
      assert.equal(
        resources.directoryCount,
        4,
        "the normal Project has four real directory resources",
      );
      assert.ok(resources.directoryCount > 0, "at least one directory resource must exist");
      assert.ok(resources.fileCount > 0, "at least one file resource must exist");
      assert.equal(resources.skillEntryCount, 1, "SkillEntry must appear exactly once");
      assert.ok(resources.skillEntryCount > 0, "SkillEntry must appear");
      assert.equal(resources.allKindsValid, true);
      assert.equal(resources.allShapesValid, true);
      assert.equal(
        resources.allDirectoryFlagsAreBooleans,
        true,
        "every ResourceInfo must expose a boolean isDirectory",
      );
      assert.equal(
        resources.allDirectoriesKindOther,
        true,
        "every directory resource must have kind Other",
      );
      assert.equal(
        resources.mixedFilesAndDirectories,
        true,
        "the resource projection must mix files and directories",
      );
      assert.equal(
        resources.allResourcesAreFiles,
        false,
        "the old all-files assumption must no longer hold",
      );
      assert.deepEqual(resources.countsByKind, EXPECTED_RESOURCE_COUNTS);
      for (const kind of Object.keys(resources.countsByKind)) {
        assert.ok(RESOURCE_KINDS.includes(kind), `unexpected ResourceKind ${kind}`);
      }
      assert.deepEqual([...resources.relativePaths].sort(), [...EXPECTED_RESOURCE_PATHS].sort());
      assert.deepEqual(
        [...resources.fileRelativePaths].sort(),
        [...EXPECTED_RESOURCE_FILES].sort(),
      );
      assert.deepEqual(
        [...resources.directoryRelativePaths].sort(),
        [...EXPECTED_RESOURCE_DIRECTORIES].sort(),
      );
      evidence.observed.resources = {
        total: resources.total,
        fileCount: resources.fileCount,
        directoryCount: resources.directoryCount,
        countsByKind: resources.countsByKind,
        skillEntryCount: resources.skillEntryCount,
        fileRelativePaths: resources.fileRelativePaths,
        directoryRelativePaths: resources.directoryRelativePaths,
      };
    });

    await step(
      "getDependencies(normal Project) returns four entries with the corrected public shape",
      () => {
        const dependencies = report.dependencies;
        assert.equal(dependencies.explicitProjectUri, true);
        assert.equal(dependencies.projectUriSource, "listPackages() by displayName");
        assert.equal(dependencies.projectDisplayName, EXPECTED_PACKAGE_NAME);
        assert.equal(dependencies.count, 4);
        assert.equal(dependencies.allStatusesValid, true);
        assert.equal(dependencies.allProjectUrisMatch, true);
        assert.equal(dependencies.allKindsAreStrings, true, "DependencyInfo.kind must be a string");
        assert.equal(
          dependencies.allSourcesAreStrings,
          true,
          "DependencyInfo.source must be a string summary, not a raw object",
        );
        assert.equal(
          dependencies.allSourceSummariesValid,
          true,
          "DependencyInfo.source must be <type>:sha256:<64 hex>",
        );
        assert.equal(
          dependencies.allSourceSummariesUnique,
          true,
          "different upload sources must produce different summaries",
        );
        assert.equal(
          dependencies.allOptionalFieldsOmittedNotNil,
          true,
          "DependencyInfo optional fields must be omitted, never set to null",
        );
        assert.equal(dependencies.expectedStatusesPresent, true);
        assert.equal(
          dependencies.singleInvalidDependencyRetained,
          true,
          "the single-dependency INVALID_PROJECT entry must remain in the returned list",
        );
        assert.equal(dependencies.entries.length, 4);
        const seenSources = new Set();
        for (const entry of dependencies.entries) {
          assert.equal(typeof entry.alias, "string");
          assert.ok(
            DEPENDENCY_STATUSES.includes(entry.status),
            `unexpected DependencyStatus ${entry.status}`,
          );
          assert.equal(typeof entry.kind, "string", "DependencyInfo.kind must be a string");
          assert.equal(entry.kind, "schema-bundle", `${entry.alias} declares kind schema-bundle`);
          // source is a string summary "<type>:sha256:<hex>", never the raw
          // declaration object.
          assert.equal(typeof entry.source, "string", "DependencyInfo.source must be a string");
          assert.equal(entry.sourceIsString, true);
          assert.equal(entry.sourceSummaryValid, true);
          assert.match(entry.source, DEPENDENCY_SOURCE_SUMMARY_PATTERN);
          assert.equal(
            entry.source.length,
            "upload:sha256:".length + 64,
            "a source summary must be type + sha256 digest only",
          );
          assert.equal(
            entry.source.startsWith("{"),
            false,
            "source must not be a serialized declaration object",
          );
          seenSources.add(entry.source);

          assert.equal(typeof entry.snapshotDigestPresent, "boolean");
          assert.equal(typeof entry.snapshotUriPresent, "boolean");
          assert.equal(typeof entry.diagnosticCodePresent, "boolean");
          assert.equal(typeof entry.diagnosticMessagePresent, "boolean");
          assert.equal(
            entry.optionalFieldsUseNull,
            false,
            `${entry.alias} must omit optional fields instead of setting null`,
          );
          assert.ok(entry.snapshotDigest === null || typeof entry.snapshotDigest === "string");
          assert.ok(
            entry.snapshotUriRelative === null || typeof entry.snapshotUriRelative === "string",
          );
          assert.ok(entry.diagnosticCode === null || typeof entry.diagnosticCode === "string");
          assert.ok(
            entry.diagnosticMessage === null || typeof entry.diagnosticMessage === "string",
          );

          const aliasRecord = dependencies.perAlias[entry.alias];
          assert.ok(aliasRecord, `missing perAlias record for ${entry.alias}`);
          assert.equal(aliasRecord.status, entry.status);
          assert.equal(aliasRecord.snapshotDigestPresent, entry.snapshotDigestPresent);
          assert.equal(aliasRecord.snapshotUriPresent, entry.snapshotUriPresent);
          assert.equal(aliasRecord.diagnosticCodePresent, entry.diagnosticCodePresent);
          assert.equal(aliasRecord.diagnosticCode, entry.diagnosticCode);
        }
        assert.equal(
          seenSources.size,
          4,
          "distinct upload sources must produce distinct summaries",
        );

        const byAlias = new Map(dependencies.entries.map((entry) => [entry.alias, entry]));
        for (const [alias, expectedStatus] of Object.entries(EXPECTED_DEPENDENCY_STATUSES)) {
          const entry = byAlias.get(alias);
          assert.ok(entry, `missing DependencyInfo entry for ${alias}`);
          assert.equal(
            entry.status,
            expectedStatus,
            `DependencyInfo ${alias} must have status ${expectedStatus}`,
          );
        }

        // READY: snapshotDigest + READY-only snapshotUri present; optional
        // diagnostic fields omitted.
        const ready = byAlias.get("ready-demo");
        assert.equal(ready.snapshotDigestPresent, true);
        assert.equal(ready.snapshotUriPresent, true);
        assert.ok(
          ready.snapshotUriRelative.startsWith(".skill-studio/dependencies/"),
          "a READY dependency must report a workspace-relative snapshot path",
        );
        assert.equal(
          ready.diagnosticCodePresent,
          false,
          "a READY dependency must omit diagnosticCode entirely",
        );
        assert.equal(
          ready.diagnosticMessagePresent,
          false,
          "a READY dependency must omit diagnosticMessage entirely",
        );
        assert.equal(ready.diagnosticCode, null);

        // BLOCKED: lock-backed digest present; snapshotUri omitted; diagnostic present.
        const blocked = byAlias.get("blocked-demo");
        assert.equal(
          blocked.snapshotDigestPresent,
          true,
          "a lock-backed BLOCKED entry keeps its snapshotDigest",
        );
        assert.equal(blocked.snapshotUriPresent, false);
        assert.equal(blocked.snapshotUriRelative, null);
        assert.equal(blocked.diagnosticCodePresent, true);
        assert.equal(blocked.diagnosticCode, "LOCKED_SNAPSHOT_MISSING");
        assert.equal(blocked.diagnosticMessagePresent, true);

        // CORRUPT: lock-backed digest present; snapshotUri omitted; diagnostic present.
        const corrupt = byAlias.get("corrupt-demo");
        assert.equal(corrupt.snapshotDigestPresent, true);
        assert.equal(corrupt.snapshotUriPresent, false);
        assert.equal(corrupt.diagnosticCodePresent, true);
        assert.equal(corrupt.diagnosticCode, "LOCKED_SNAPSHOT_CORRUPT");
        assert.equal(corrupt.diagnosticMessagePresent, true);

        // Single-dependency INVALID_PROJECT: still returned alongside the others.
        const invalid = byAlias.get("invalid-demo");
        assert.equal(invalid.status, "INVALID_PROJECT");
        assert.equal(invalid.snapshotDigestPresent, true);
        assert.equal(invalid.snapshotUriPresent, false);
        assert.equal(invalid.diagnosticCodePresent, true);
        assert.equal(invalid.diagnosticCode, "LOCK_SOURCE_MISMATCH");
        assert.equal(invalid.diagnosticMessagePresent, true);
        evidence.observed.dependencies = dependencies;
      },
    );

    await step(
      "listPackages() exposes the orphan-Lock Project as a PARTIAL Project with a legal root",
      () => {
        const orphan = report.orphanProject;
        assert.equal(orphan.displayName, ORPHAN_PACKAGE_NAME);
        assert.equal(orphan.orphanLockAlias, ORPHAN_LOCK_ALIAS);
        assert.equal(
          orphan.foundInListPackages,
          true,
          "the orphan-Lock Project must be found through listPackages()",
        );
        assert.equal(orphan.projectUriSource, "listPackages() by displayName");
        assert.equal(
          orphan.matchesWorkspaceFolder,
          true,
          "the Project URI from listPackages() must match the open workspace folder",
        );
        assert.ok(orphan.package, "the orphan-Lock Project must have a PackageInfo projection");
        assert.equal(orphan.package.status, "PARTIAL");
        assert.equal(orphan.package.discovery, "configured-root");
        assert.equal(orphan.package.skillsRootUriPresent, true);
        assert.equal(orphan.package.skillsRootUriRelative, "skills");
        assert.equal(orphan.package.statusValid, true);
        assert.equal(orphan.package.discoveryValid, true);
        assert.equal(
          orphan.package.optionalFieldsUseNull,
          false,
          "the orphan-Lock Package must omit optional fields instead of setting null",
        );
        evidence.observed.orphanPackage = orphan.package;
      },
    );

    await step("listResources(orphanProjectUri) still lists the Project's real resources", () => {
      const orphan = report.orphanProject;
      const resources = orphan.resources;
      assert.equal(
        resources.listed,
        true,
        "listResources must still work for the orphan-Lock Project",
      );
      assert.equal(resources.threw, false);
      assert.equal(resources.errorCode, null);
      assert.equal(
        resources.count,
        2,
        "the orphan Project has one Skill directory and one entry file",
      );
      assert.equal(resources.skillEntryCount, 1);
      assert.equal(resources.allKindsValid, true);
      assert.equal(resources.allShapesValid, true);
      assert.deepEqual([...resources.relativePaths].sort(), [
        "skills/orphan-skill",
        "skills/orphan-skill/SKILL.md",
      ]);
      evidence.observed.orphanResources = resources;
    });

    await step(
      "getDependencies(orphanProjectUri) throws PROJECT_CONFIG_INVALID with no fictional alias",
      () => {
        const orphan = report.orphanProject;
        const lookup = orphan.dependenciesLookup;
        assert.equal(lookup.method, "getDependencies");
        assert.equal(lookup.explicitProjectUri, true);
        assert.equal(lookup.attempted, true);
        assert.equal(
          lookup.returned,
          false,
          "getDependencies must not return a DependencyInfo list for the orphan-Lock Project",
        );
        assert.equal(lookup.returnedAliases, null);
        assert.equal(lookup.threw, true, "getDependencies must reject for the orphan-Lock Project");
        assert.equal(lookup.errorCode, "PROJECT_CONFIG_INVALID");
        assert.equal(lookup.expectedCode, "PROJECT_CONFIG_INVALID");
        assert.equal(lookup.messagePresent, true);

        const structured = orphan.structuredError;
        assert.equal(structured.check, "code-only");
        assert.equal(structured.usedInstanceof, false);
        assert.equal(
          structured.structured,
          true,
          "the thrown value must expose string code and message properties",
        );
        assert.equal(structured.code, "PROJECT_CONFIG_INVALID");
        assert.equal(structured.messagePresent, true);

        assert.equal(
          orphan.noFictionalAliasReturned,
          true,
          "no fictional orphan alias may be returned by any API call",
        );
        const normalAliases = report.dependencies.entries.map((entry) => entry.alias);
        assert.equal(
          normalAliases.includes(ORPHAN_LOCK_ALIAS),
          false,
          "the normal Project must not contain the orphan Lock alias",
        );
        evidence.observed.orphanDependencyLookup = lookup;
        evidence.observed.orphanStructuredError = structured;
      },
    );

    await step(
      "the normal Project's dependencies are unaffected by the orphan-Lock Project",
      () => {
        const after = report.orphanProject.normalDependenciesAfterOrphanLookup;
        assert.equal(after.count, 4);
        assert.equal(
          after.unchanged,
          true,
          "the normal Project's dependencies must be identical after the orphan lookup",
        );
        assert.deepEqual([...after.aliases].sort(), [...EXPECTED_DEPENDENCY_ALIASES].sort());
        assert.equal(after.aliases.includes(ORPHAN_LOCK_ALIAS), false);
        evidence.observed.normalDependenciesAfterOrphanLookup = after;
      },
    );

    await step(
      "onDidChange observed Project-scoped updated events for every Project around refresh()",
      () => {
        const events = report.changeEvents;
        assert.equal(events.subscribed, true);
        assert.equal(events.refreshAwaited, true);
        assert.ok(
          events.observed >= 4,
          `expected at least one event per Project (4), saw ${events.observed}`,
        );
        assert.equal(events.reasons.length, events.observed);
        assert.equal(events.allReasonsValid, true);
        for (const reason of events.reasons) {
          assert.ok(CHANGE_REASONS.includes(reason), `unexpected ExplorerChange.reason ${reason}`);
        }
        assert.equal(
          events.updatedForPackage,
          true,
          "the normal Project must receive an updated event carrying its Project URI",
        );
        assert.equal(
          events.updatedForEveryPackage,
          true,
          "every Project must receive an updated event carrying its Project URI",
        );
        assert.equal(
          events.allProjectsKnown,
          true,
          "every change event must carry one of the open Project URIs",
        );
        assert.equal(events.distinctProjectCount, 4);
        for (const name of PROJECT_NAMES) {
          assert.ok(
            events.projectDisplayNames.includes(name),
            `no change event observed for the ${name} Project`,
          );
        }
        evidence.observed.changeEvents = events;
      },
    );

    await step("resolveResource(uri) resolves the real SkillEntry", () => {
      assert.equal(report.resolvedResource.kind, "SkillEntry");
      assert.equal(report.resolvedResource.relativePath, "skills/demo-a/SKILL.md");
      assert.equal(report.resolvedResource.isDirectory, false);
      assert.equal(report.resolvedResource.matchesListedResource, true);
      evidence.observed.resolvedResource = report.resolvedResource;
    });

    await step(
      "resolveResource(listed directory) returns matching ResourceInfo (isDirectory true, kind Other)",
      () => {
        const resolvedDirectory = report.resolvedDirectoryResource;
        assert.ok(resolvedDirectory, "the probe must have found a listed directory to resolve");
        assert.equal(resolvedDirectory.targetRelativePath, EXPECTED_DIRECTORY_RESOLVE_TARGET);
        assert.equal(resolvedDirectory.targetKind, "Other");
        assert.equal(resolvedDirectory.targetIsDirectory, true);
        assert.equal(resolvedDirectory.resolved, true);
        assert.equal(resolvedDirectory.kind, "Other");
        assert.equal(resolvedDirectory.isDirectory, true);
        assert.equal(resolvedDirectory.relativePath, EXPECTED_DIRECTORY_RESOLVE_TARGET);
        assert.equal(resolvedDirectory.uriMatches, true);
        assert.equal(
          resolvedDirectory.matchesListedResource,
          true,
          "resolveResource(directory) must match the listed directory ResourceInfo",
        );
        evidence.observed.resolvedDirectoryResource = resolvedDirectory;
      },
    );

    await step(
      "the configured-root Skill directory itself resolves as an Other directory through the public API",
      () => {
        const skillDirectory = report.skillDirectoryResolution;
        assert.equal(skillDirectory.targetPresent, true);
        assert.equal(skillDirectory.resolved, true);
        assert.equal(skillDirectory.kind, "Other");
        assert.equal(skillDirectory.isDirectory, true);
        assert.equal(skillDirectory.relativePath, "skills/demo-a");
        assert.equal(skillDirectory.matchesListedSkillDirectory, true);
        evidence.observed.skillDirectoryResolution = skillDirectory;
      },
    );

    await step(
      "the command entry probe was invoked without a TreeItem (no menu click is claimed)",
      () => {
        const target = report.menuTarget;
        assert.equal(target.invocationSource, "command");
        assert.equal(target.resourceUriPresent, false);
        assert.equal(target.resolved, false);
        assert.equal(target.resolution, null);
        evidence.observed.commandEntryMenuTarget = target;
      },
    );

    await step("resolveResource resolves a READY snapshot file as Other", () => {
      const ready = report.readySnapshotResource;
      assert.equal(ready.alias, "ready-demo");
      assert.equal(ready.snapshotUriPresent, true);
      assert.equal(typeof ready.snapshotUriRelative, "string");
      assert.ok(ready.snapshotUriRelative.startsWith(".skill-studio/dependencies/"));
      assert.equal(typeof ready.snapshotDigest, "string");
      assert.equal(ready.file, "schemas/a.json");
      assert.equal(ready.resolved, true);
      assert.equal(ready.kind, "Other");
      assert.equal(ready.isDirectory, false);
      assert.equal(typeof ready.relativePath, "string");
      assert.ok(ready.relativePath.includes(".skill-studio/dependencies/"));
      assert.ok(ready.relativePath.endsWith("schemas/a.json"));
      evidence.observed.readySnapshotResource = ready;
    });

    await step("invalid snapshot path is never returned as a valid resource", () => {
      const invalid = report.invalidSnapshotResource;
      assert.equal(invalid.alias, "corrupt-demo");
      assert.equal(invalid.status, "CORRUPT");
      assert.equal(invalid.snapshotUriPresent, false);
      assert.equal(invalid.attempted, true);
      assert.equal(invalid.resolved, false);
      evidence.observed.invalidSnapshotResource = invalid;
    });

    await step(
      "getDependencies(Uri outside every workspace) throws OUTSIDE_WORKSPACE, branched by code only",
      () => {
        const lookup = report.outsideWorkspaceLookup;
        assert.equal(lookup.method, "getDependencies");
        assert.equal(lookup.explicitUri, true);
        assert.equal(
          lookup.uriOutsideEveryWorkspaceFolder,
          true,
          "the probe URI must be outside every workspace folder",
        );
        assert.equal(
          lookup.threw,
          true,
          "getDependencies must reject for a URI outside every workspace folder",
        );
        assert.equal(lookup.errorCode, "OUTSIDE_WORKSPACE");
        assert.equal(lookup.expectedCode, "OUTSIDE_WORKSPACE");
        const structured = report.structuredError;
        assert.equal(structured.check, "code-only");
        assert.equal(structured.usedInstanceof, false);
        assert.equal(
          structured.structured,
          true,
          "the thrown value must expose string code and message properties",
        );
        assert.equal(structured.code, "OUTSIDE_WORKSPACE");
        assert.equal(structured.messagePresent, true);
        evidence.observed.structuredErrorCode = structured.code;
        evidence.observed.outsideWorkspaceLookup = lookup;
        evidence.observed.structuredError = structured;
      },
    );

    evidence.completed = true;
    await writeEvidence(evidence);
    return evidence;
  } catch (error) {
    evidence.error = errorMessage(error);
    try {
      await writeEvidence(evidence);
    } catch (writeError) {
      console.error(errorMessage(writeError));
    }
    throw error;
  }
};

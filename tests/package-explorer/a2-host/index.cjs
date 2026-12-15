// Real VS Code Extension Host acceptance for the A2 minimal consumer
// (A1-AT-07 + Q-A1-02): happy path, explicit Project URI, onDidChange
// consumption and structured errors.
//
// Run by scripts/package-explorer/run-a2-consumer.mjs with the real A1 VSIX
// installed into the isolated profile and the fixture workspace opened.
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
const EXPECTED_RESOURCE_PATHS = [
  "skills/demo-a/SKILL.md",
  "skills/demo-a/references/notes.md",
  "skills/demo-a/scripts/run.py",
  "skills/demo-a/schemas/a.json",
];
const EXPECTED_RESOURCE_COUNTS = { SkillEntry: 1, Reference: 1, Script: 1, Schema: 1, Other: 0 };
const PACKAGE_STATUSES = ["READY", "EMPTY", "INCOMPLETE", "ERROR"];
const RESOURCE_KINDS = ["SkillEntry", "Reference", "Script", "Schema", "Other"];
const DEPENDENCY_STATUSES = ["READY", "BLOCKED", "CORRUPT", "INVALID_PROJECT"];
const CHANGE_REASONS = ["updated", "removed"];
const EXPECTED_DEPENDENCY_STATUSES = {
  "ready-demo": "READY",
  "blocked-demo": "BLOCKED",
  "corrupt-demo": "CORRUPT",
  "invalid-demo": "INVALID_PROJECT",
};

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
      assert.ok(
        extension.packageJSON.activationEvents.includes("onStartupFinished"),
        "the consumer must declare onStartupFinished",
      );
      return extension;
    });
    evidence.observed.consumer = {
      id: consumer.id,
      version: consumer.packageJSON.version,
      extensionDependencies: consumer.packageJSON.extensionDependencies,
      activationEvents: consumer.packageJSON.activationEvents,
    };

    await step("the fixture workspace is the only open folder", () => {
      const folders = vscode.workspace.workspaceFolders ?? [];
      assert.equal(folders.length, 1, "the A2 scenario must run with a single-root workspace");
      assert.equal(folders[0].name, EXPECTED_PACKAGE_NAME);
      evidence.observed.workspaceFolders = folders.map((folder) => folder.name);
    });

    const consumerExports = await step(
      "consumer activation succeeds and observes A1 API v1",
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
      "consumer takes the API from activate()'s return value and never uses instanceof",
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
        evidence.observed.consumerCompiledEntry = {
          file: "dist/extension.js",
          awaitsActivateReturnValue: true,
          readsPreActivationExports: false,
          usesInstanceof: false,
        };
      },
    );

    const report = await step("skillStudioNext.a2Probe returns a plain JSON report", async () => {
      const value = await vscode.commands.executeCommand(COMMAND_ID);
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

    await step("A2_PROBE_OUT contains the same JSON as the command result", () => {
      const probeOut = process.env.A2_PROBE_OUT;
      assert.ok(probeOut, "the runner must set A2_PROBE_OUT for the normal scenario");
      assert.equal(fs.existsSync(probeOut), true, "the probe must write A2_PROBE_OUT");
      const onDisk = JSON.parse(fs.readFileSync(probeOut, "utf8"));
      assert.deepEqual(onDisk, report, "A2_PROBE_OUT must contain the same JSON report");
      evidence.observed.probeOutMatchesReturn = true;
    });

    await step("listPackages returns one valid READY Package for the workspace", () => {
      assert.equal(report.packages.count, 1, "the single-root fixture must produce one Package");
      assert.deepEqual(report.packages.displayNames, [EXPECTED_PACKAGE_NAME]);
      assert.deepEqual(report.packages.statuses, ["READY"]);
      assert.equal(report.packages.allStatusesValid, true);
      for (const status of report.packages.statuses) {
        assert.ok(
          PACKAGE_STATUSES.includes(status),
          `PackageInfo.status ${status} must be READY|EMPTY|INCOMPLETE|ERROR`,
        );
      }
      assert.deepEqual(report.packages.discoveries, ["skills-root"]);
      evidence.observed.packages = report.packages;
    });

    await step("listResources(packageUri) classifies every fixture resource", () => {
      assert.equal(report.resources.packageDisplayName, EXPECTED_PACKAGE_NAME);
      assert.equal(report.resources.total, 4);
      assert.equal(report.resources.skillEntryCount, 1, "SkillEntry must appear exactly once");
      assert.ok(report.resources.skillEntryCount > 0, "SkillEntry must appear");
      assert.equal(report.resources.allKindsValid, true);
      assert.equal(report.resources.allShapesValid, true);
      assert.equal(report.resources.allResourcesAreFiles, true);
      assert.deepEqual(report.resources.countsByKind, EXPECTED_RESOURCE_COUNTS);
      assert.deepEqual(
        [...report.resources.relativePaths].sort(),
        [...EXPECTED_RESOURCE_PATHS].sort(),
      );
      for (const kind of Object.keys(report.resources.countsByKind)) {
        assert.ok(RESOURCE_KINDS.includes(kind), `unexpected ResourceKind ${kind}`);
      }
      evidence.observed.resources = {
        total: report.resources.total,
        countsByKind: report.resources.countsByKind,
        skillEntryCount: report.resources.skillEntryCount,
        relativePaths: report.resources.relativePaths,
      };
    });

    await step(
      "getDependencies(explicit Project URI) returns four non-empty DependencyInfo entries",
      () => {
        const dependencies = report.dependencies;
        assert.equal(dependencies.explicitProjectUri, true);
        assert.equal(dependencies.projectUriSource, "listPackages()[0].packageUri");
        assert.equal(dependencies.count, 4);
        assert.equal(dependencies.allStatusesValid, true);
        assert.equal(dependencies.allProjectUrisMatch, true);
        assert.equal(dependencies.expectedStatusesPresent, true);
        assert.equal(dependencies.entries.length, 4);
        for (const entry of dependencies.entries) {
          assert.equal(typeof entry.alias, "string");
          assert.ok(DEPENDENCY_STATUSES.includes(entry.status));
          assert.equal(typeof entry.kind, "string");
          assert.equal(typeof entry.source, "object");
          assert.notEqual(entry.source, null);
          assert.ok(entry.snapshotDigest === null || typeof entry.snapshotDigest === "string");
          assert.equal(typeof entry.snapshotUriPresent, "boolean");
          assert.ok(
            entry.snapshotUriRelative === null || typeof entry.snapshotUriRelative === "string",
          );
          assert.ok(entry.diagnosticCode === null || typeof entry.diagnosticCode === "string");
          assert.ok(
            entry.diagnosticMessage === null || typeof entry.diagnosticMessage === "string",
          );
          assert.equal(dependencies.perAlias[entry.alias].status, entry.status);
          assert.equal(dependencies.perAlias[entry.alias].snapshotDigest, entry.snapshotDigest);
          assert.equal(
            dependencies.perAlias[entry.alias].snapshotUriPresent,
            entry.snapshotUriPresent,
          );
          assert.equal(dependencies.perAlias[entry.alias].diagnosticCode, entry.diagnosticCode);
        }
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
        assert.equal(byAlias.get("ready-demo").diagnosticCode, null);
        assert.equal(byAlias.get("ready-demo").snapshotUriPresent, true);
        assert.ok(
          byAlias.get("ready-demo").snapshotUriRelative.startsWith(".skill-studio/dependencies/"),
          "a READY dependency must report a workspace-relative snapshot path",
        );
        assert.equal(byAlias.get("blocked-demo").snapshotUriPresent, false);
        assert.equal(byAlias.get("blocked-demo").snapshotUriRelative, null);
        assert.equal(byAlias.get("blocked-demo").diagnosticCode, "LOCKED_SNAPSHOT_MISSING");
        assert.equal(byAlias.get("corrupt-demo").snapshotUriPresent, false);
        assert.equal(byAlias.get("corrupt-demo").diagnosticCode, "LOCKED_SNAPSHOT_CORRUPT");
        assert.equal(byAlias.get("invalid-demo").snapshotUriPresent, false);
        assert.equal(byAlias.get("invalid-demo").diagnosticCode, "LOCK_SOURCE_MISMATCH");
        evidence.observed.dependencies = dependencies;
      },
    );

    await step("onDidChange observed Project-scoped updated events around refresh()", () => {
      const events = report.changeEvents;
      assert.equal(events.subscribed, true);
      assert.equal(events.refreshAwaited, true);
      assert.ok(events.observed >= 1, `expected at least one change event, saw ${events.observed}`);
      assert.equal(events.reasons.length, events.observed);
      assert.equal(events.allReasonsValid, true);
      for (const reason of events.reasons) {
        assert.ok(CHANGE_REASONS.includes(reason), `unexpected ExplorerChange.reason ${reason}`);
      }
      assert.equal(events.updatedForPackage, true);
      evidence.observed.changeEvents = events;
    });

    await step("resolveResource(uri) resolves the real SkillEntry", () => {
      assert.equal(report.resolvedResource.kind, "SkillEntry");
      assert.equal(report.resolvedResource.relativePath, "skills/demo-a/SKILL.md");
      assert.equal(report.resolvedResource.matchesListedResource, true);
      evidence.observed.resolvedResource = report.resolvedResource;
    });

    await step("resolveResource resolves a READY snapshot file as Other", () => {
      const ready = report.readySnapshotResource;
      assert.equal(ready.alias, "ready-demo");
      assert.equal(ready.snapshotUriPresent, true);
      assert.equal(typeof ready.snapshotUriRelative, "string");
      assert.ok(ready.snapshotUriRelative.startsWith(".skill-studio/dependencies/"));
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

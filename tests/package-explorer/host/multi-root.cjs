// Real Extension Host acceptance: multi-root ordering, per-folder discovery
// states, Project isolation, and the four read-only dependency states.
const {
  activateExplorer,
  assert,
  expectErrorCode,
  fs,
  path,
  vscode,
  waitFor,
} = require("./helpers.cjs");

const EXPECTED_STATUS = {
  "root-a-skills-root": "READY",
  "root-b-missing-root": "EMPTY",
  "root-c-standalone": "READY",
  "root-d-invalid-config": "ERROR",
  "root-e-incomplete": "INCOMPLETE",
  "root-f-agents-skills": "READY",
  "root-g-multi-root-a": "READY",
  "root-g-multi-root-b": "READY",
  "root-h-dependencies": "READY",
  "root-i-invalid-project": "READY",
  "root-j-bad-lock": "READY",
  "root-l-dependencies-b": "READY",
};

exports.run = async function run() {
  const facts = {};
  const { api, integration } = await activateExplorer();

  const folders = vscode.workspace.workspaceFolders ?? [];
  assert.equal(folders.length, 12, "the multi-root scenario must open twelve fixture folders");
  const folderNames = folders.map((folder) => folder.name);
  facts.folderNames = folderNames;

  const packages = await api.listPackages();
  assert.equal(packages.length, 12, "every workspace folder must produce one PackageInfo");
  // Multi-root order must follow `workspaceFolders` order.
  assert.deepEqual(
    packages.map((entry) => entry.displayName),
    folders.map((folder) => folder.name),
    "Packages must be listed in workspaceFolders order",
  );

  const byName = new Map(packages.map((entry) => [entry.displayName, entry]));
  const statuses = {};
  for (const [name, expected] of Object.entries(EXPECTED_STATUS)) {
    const entry = byName.get(name);
    assert.ok(entry, `${name} must have a PackageInfo`);
    assert.equal(entry.status, expected, `${name} must report status ${expected}`);
    statuses[name] = entry.status;
  }
  facts.statuses = statuses;

  // A broken Project must not hide the others.
  const invalid = byName.get("root-d-invalid-config");
  assert.equal(invalid.diagnosticCode, "PROJECT_CONFIG_INVALID");
  assert.ok(invalid.diagnosticMessage.length > 0);
  assert.equal(byName.get("root-a-skills-root").diagnosticCode, null);
  assert.equal(byName.get("root-a-skills-root").diagnosticMessage, null);
  facts.projectIsolation = true;

  // Standalone-root Package: the folder is the Skill and lib/output are not
  // enumerated twice.
  const standalone = byName.get("root-c-standalone");
  assert.equal(standalone.discovery, "standalone-root");
  const standaloneResources = await api.listResources(standalone.packageUri);
  const standaloneLib = standaloneResources.filter(
    (entry) => entry.relativePath === "lib/inner.py",
  );
  assert.equal(standaloneLib.length, 1, "lib/inner.py must appear exactly once");
  assert.equal(standaloneLib[0].isDirectory, false);
  facts.standaloneDiscovery = standalone.discovery;

  // An explicitly configured `.agents/skills` root is the only discovered root.
  const agents = byName.get("root-f-agents-skills");
  const agentsResources = await api.listResources(agents.packageUri);
  const agentsPaths = agentsResources.map((entry) => entry.relativePath);
  assert.ok(agentsPaths.includes(".agents/skills/delta/SKILL.md"));
  assert.equal(
    agentsPaths.some((entry) => entry.startsWith("skills/ignored-skill")),
    false,
    "an unconfigured skills/ root must not be discovered",
  );
  facts.agentsSkillsRoot = true;

  // EMPTY and INCOMPLETE shapes.
  const empty = byName.get("root-b-missing-root");
  assert.deepEqual(await api.listResources(empty.packageUri), []);
  // One READY Skill plus five INCOMPLETE shapes.
  const incompleteFolder = folders.find((folder) => folder.name === "root-e-incomplete");
  assert.ok(incompleteFolder);
  const incompleteSnapshot = integration.service.getSnapshot(incompleteFolder.uri.toString());
  assert.equal(incompleteSnapshot?.package.skills.length, 6);
  facts.incompleteSkillCount = incompleteSnapshot?.package.skills.length;

  // An invalid Project config surfaces as a structured API error.
  let configError;
  try {
    await api.listResources(byName.get("root-d-invalid-config").packageUri);
  } catch (error) {
    configError = error;
  }
  expectErrorCode(configError, "PROJECT_CONFIG_INVALID", "listResources on an invalid project");

  // --- A1-AT-08: the four dependency states, one Project each symptom.
  const dependenciesProjectUri = byName.get("root-h-dependencies").packageUri;
  const dependencies = await api.getDependencies(dependenciesProjectUri);
  assert.ok(Array.isArray(dependencies), "getDependencies must return DependencyInfo[]");
  const dependencyByAlias = new Map(dependencies.map((entry) => [entry.alias, entry]));
  const ready = dependencyByAlias.get("ready-demo");
  assert.equal(ready?.status, "READY");
  assert.equal(ready?.projectUri.toString(), dependenciesProjectUri.toString());
  assert.equal(ready?.source?.upload, "ready-demo");
  assert.equal(ready?.diagnosticCode, null);
  assert.equal(ready?.diagnosticMessage, null);
  assert.equal(
    ready?.snapshotDigest,
    "sha256:2fe116aa838cfa3c6b5cd52fd4a535d7b4a15af28e2222bc0681b88c01f05e2f",
    "the READY dependency must reproduce the Golden Vector digest",
  );
  assert.ok(
    ready?.snapshotUri?.fsPath.endsWith(
      path.join(
        ".skill-studio",
        "dependencies",
        "2fe116aa838cfa3c6b5cd52fd4a535d7b4a15af28e2222bc0681b88c01f05e2f",
      ),
    ) === true,
    "a READY DependencyInfo must expose its verified snapshot directory URI",
  );
  const blocked = dependencyByAlias.get("blocked-demo");
  assert.equal(blocked?.status, "BLOCKED");
  assert.equal(blocked?.snapshotUri, null);
  assert.equal(blocked?.diagnosticCode, "LOCKED_SNAPSHOT_MISSING");
  const corrupt = dependencyByAlias.get("corrupt-demo");
  assert.equal(corrupt?.status, "CORRUPT");
  assert.equal(corrupt?.snapshotUri, null);
  assert.equal(corrupt?.diagnosticCode, "LOCKED_SNAPSHOT_CORRUPT");
  const orphan = dependencyByAlias.get("orphan-demo");
  assert.equal(orphan?.status, "INVALID_PROJECT");
  assert.equal(orphan?.snapshotUri, null);
  assert.equal(orphan?.diagnosticCode, "ORPHAN_LOCK");
  facts.dependencyStates = Object.fromEntries(
    [...dependencyByAlias].map(([alias, entry]) => [alias, entry.status]),
  );

  let duplicateError;
  try {
    await api.getDependencies(byName.get("root-i-invalid-project").packageUri);
  } catch (error) {
    duplicateError = error;
  }
  expectErrorCode(
    duplicateError,
    "PROJECT_CONFIG_INVALID",
    "getDependencies with duplicate declaration ids",
  );
  let badLockError;
  try {
    await api.getDependencies(byName.get("root-j-bad-lock").packageUri);
  } catch (error) {
    badLockError = error;
  }
  expectErrorCode(
    badLockError,
    "PROJECT_CONFIG_INVALID",
    "getDependencies with an unsupported lock version",
  );
  facts.invalidProjectDependencyCases = ["duplicate-ids", "unsupported-lock-version"];

  // A Project without declarations returns an empty DependencyInfo list.
  const noDependencies = await api.getDependencies(byName.get("root-a-skills-root").packageUri);
  assert.deepEqual(noDependencies, []);

  // --- Project configuration isolation: root-l has a different declaration set.
  const rootHPackage = byName.get("root-h-dependencies");
  const rootLPackage = byName.get("root-l-dependencies-b");
  const rootHFolder = folders.find((folder) => folder.name === "root-h-dependencies");
  const rootLFolder = folders.find((folder) => folder.name === "root-l-dependencies-b");
  assert.ok(rootHFolder, "root-h must be an open folder");
  assert.ok(rootLFolder, "root-l must be an open folder");
  const rootLDependencies = await api.getDependencies(rootLPackage.packageUri);
  assert.equal(rootLDependencies.length, 1, "root-l must read only its own declaration");
  assert.equal(rootLDependencies[0].alias, "second-demo");
  assert.equal(rootLDependencies[0].status, "READY");
  assert.equal(rootLDependencies[0].source?.upload, "second-demo");
  assert.ok(
    rootLDependencies[0].snapshotUri !== null,
    "root-l's READY dependency must expose its own snapshot URI",
  );

  const rootHBefore = await api.getDependencies(rootHPackage.packageUri);
  assert.equal(rootHBefore.length, 4, "root-h must still expose its own four dependencies");
  const rootHGenerationBefore = integration.service.getSnapshot(
    rootHFolder.uri.toString(),
  )?.generation;
  const rootLSettingsPath = path.join(rootLFolder.uri.fsPath, ".vscode", "settings.json");
  const rootLOriginalSettings = fs.readFileSync(rootLSettingsPath, "utf8");
  try {
    fs.writeFileSync(
      rootLSettingsPath,
      `${JSON.stringify(
        {
          "connectionAgent.skillStudio.skillsRoot": "skills",
          "connectionAgent.skillStudio.dependencies": [
            {
              id: "second-demo",
              kind: "schema-bundle",
              source: { type: "upload", upload: "second-demo" },
            },
          ],
          "connectionAgent.skillStudio.dependencyLock": {
            version: "skillc.lock/v9.9",
            entries: [],
          },
        },
        null,
        2,
      )}\n`,
      "utf8",
    );
    await waitFor(
      () =>
        vscode.workspace
          .getConfiguration("connectionAgent.skillStudio", rootLFolder.uri)
          .get("dependencyLock")?.version === "skillc.lock/v9.9",
      15000,
      "root-l's invalid lock setting to become visible",
    );
    let rootLError;
    try {
      await api.getDependencies(rootLPackage.packageUri);
    } catch (error) {
      rootLError = error;
    }
    expectErrorCode(rootLError, "PROJECT_CONFIG_INVALID", "root-l with an invalid lock version");
    const rootHAfter = await api.getDependencies(rootHPackage.packageUri);
    assert.deepEqual(
      rootHAfter.map((entry) => [entry.alias, entry.status]),
      rootHBefore.map((entry) => [entry.alias, entry.status]),
      "root-h dependencies must be untouched by root-l's invalid configuration",
    );
    assert.equal(
      integration.service.getSnapshot(rootHFolder.uri.toString())?.generation,
      rootHGenerationBefore,
      "changing root-l's Dependency configuration must not rescan root-h",
    );
    facts.projectDependencyIsolation = {
      rootHGenerationUnchanged: true,
      rootLErrorCode: rootLError.code,
      rootHAliases: rootHAfter.map((entry) => entry.alias),
      rootLAliases: rootLDependencies.map((entry) => entry.alias),
    };
  } finally {
    fs.writeFileSync(rootLSettingsPath, rootLOriginalSettings, "utf8");
  }
  await waitFor(
    () =>
      vscode.workspace
        .getConfiguration("connectionAgent.skillStudio", rootLFolder.uri)
        .get("dependencyLock")?.version === "skillc.lock/v0.1",
    15000,
    "root-l's original lock setting to be restored",
  );
  const rootLRestored = await api.getDependencies(rootLPackage.packageUri);
  assert.equal(
    rootLRestored.find((entry) => entry.alias === "second-demo")?.status,
    "READY",
    "root-l must return to its original READY projection after restore",
  );

  // --- multi-root tree ordering and default collapse state.
  const roots = integration.dependenciesProvider.getChildren();
  assert.equal(roots.length, 12);
  assert.deepEqual(
    roots.map((item) => String(item.label)),
    folderNames,
    "the Dependencies view must keep workspaceFolders order",
  );
  for (const root of roots) {
    assert.equal(
      root.collapsibleState,
      vscode.TreeItemCollapsibleState.Collapsed,
      "a multi-root workspace must not pre-expand every Project root",
    );
  }
  facts.multiRootRootNodes = roots.length;

  // The Dependencies view shows the Project root, the alias, the status and the
  // READY snapshot content.
  const dependencyRoot = roots.find((item) => String(item.label) === "root-h-dependencies");
  assert.ok(dependencyRoot);
  const dependencyChildren = integration.dependenciesProvider.getChildren(dependencyRoot);
  const readyItem = dependencyChildren.find((item) => String(item.label) === "ready-demo");
  assert.ok(readyItem, "the READY dependency alias must be visible");
  const readyChildren = integration.dependenciesProvider.getChildren(readyItem);
  assert.equal(String(readyChildren[0].label), "READY");
  const snapshotFiles = readyChildren.filter((item) => item.payload.type === "dependencyFile");
  assert.deepEqual(
    snapshotFiles.map((item) => String(item.label)),
    ["schemas/a.json", "schemas/z.json"],
  );
  facts.dependencyTreeNodes = {
    aliases: dependencyChildren.length,
    snapshotFiles: snapshotFiles.length,
  };

  // ExplorerChange is Project-scoped for removals as well as updates.
  const removalEvents = [];
  const removalSubscription = api.onDidChange((change) => removalEvents.push(change));
  try {
    const workspaceFile = vscode.workspace.workspaceFile;
    assert.ok(workspaceFile, "the multi-root scenario must run from a .code-workspace file");
    const originalWorkspaceFile = fs.readFileSync(workspaceFile.fsPath, "utf8");
    const rootLIndex = folders.findIndex((folder) => folder.name === "root-l-dependencies-b");
    assert.ok(rootLIndex >= 0, "root-l must be present before the removal check");
    const changed = vscode.workspace.updateWorkspaceFolders(rootLIndex, 1);
    assert.equal(changed, true, "the test host must allow removing the root-l workspace folder");
    await waitFor(
      () =>
        removalEvents.some(
          (change) =>
            change.reason === "removed" &&
            change.projectUri.toString() === rootLFolder.uri.toString(),
        ),
      15000,
      "an ExplorerChange removed event for root-l",
    );
    assert.equal(
      integration.service.getSnapshot(rootLFolder.uri.toString()),
      undefined,
      "the removed Project snapshot must be cleared immediately",
    );
    const reAdded = vscode.workspace.updateWorkspaceFolders(rootLIndex, 0, rootLFolder);
    assert.equal(reAdded, true, "the test host must allow re-adding root-l");
    await waitFor(
      () =>
        vscode.workspace.workspaceFolders?.some(
          (folder) => folder.name === "root-l-dependencies-b",
        ) === true,
      15000,
      "root-l to be re-added to the test workspace",
    );
    await waitFor(
      () => {
        try {
          return fs.readFileSync(workspaceFile.fsPath, "utf8").includes("root-l-dependencies-b");
        } catch {
          return false;
        }
      },
      15000,
      "root-l to reappear in the generated .code-workspace file",
    );
    // updateWorkspaceFolders rewrites the generated file. Restore the exact
    // original bytes so the multi-root read-only hash check stays meaningful.
    fs.writeFileSync(workspaceFile.fsPath, originalWorkspaceFile, "utf8");
    facts.removedChangeEvent = {
      reason: "removed",
      projectUriMatchesRootL: true,
      workspaceFileRestored: true,
    };
  } finally {
    removalSubscription.dispose();
  }

  const out = process.env.PACKAGE_EXPLORER_FACTS_OUT;
  if (out) {
    fs.writeFileSync(out, `${JSON.stringify(facts, null, 2)}\n`, "utf8");
  }
  return facts;
};

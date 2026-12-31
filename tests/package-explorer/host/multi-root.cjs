// Real Extension Host acceptance: 14-folder multi-root ordering, per-folder
// discovery states (READY / EMPTY / PARTIAL / ERROR), Project isolation, the
// READY / BLOCKED / CORRUPT dependency states, Project-level INVALID_PROJECT
// (duplicate ids, bad lock version, orphan Lock), the real Dependencies tree,
// Inspect output, and the removed-folder change event plus API semantics.
const {
  activateExplorer,
  assert,
  assertOmitted,
  expectRejects,
  fs,
  getAssertionCount,
  path,
  vscode,
  waitFor,
} = require("./helpers.cjs");

const EXPECTED_FOLDER_COUNT = 14;
const EXPECTED_STATUS = {
  "root-a-skills-root": "READY",
  "root-b-missing-root": "EMPTY",
  "root-c-standalone": "READY",
  "root-d-invalid-config": "ERROR",
  "root-e-incomplete": "PARTIAL",
  "root-f-agents-skills": "READY",
  "root-g-multi-root-a": "READY",
  "root-g-multi-root-b": "READY",
  "root-h-dependencies": "PARTIAL",
  "root-i-invalid-project": "PARTIAL",
  "root-j-bad-lock": "PARTIAL",
  "root-l-dependencies-b": "READY",
  "root-m-orphan-lock": "PARTIAL",
  "root-n-missing-root-lib-output": "EMPTY",
};
const PACKAGE_STATUSES = ["READY", "EMPTY", "PARTIAL", "ERROR"];
const PACKAGE_DISCOVERIES = ["configured-root", "standalone-root"];
const SOURCE_SUMMARY_PATTERN = /^upload:sha256:[0-9a-f]{64}$/;
const GOLDEN_DIGEST = "sha256:2fe116aa838cfa3c6b5cd52fd4a535d7b4a15af28e2222bc0681b88c01f05e2f";

function requireChild(items, label, where) {
  const item = items.find((candidate) => String(candidate.label) === label);
  assert.ok(item, `${where} must contain a "${label}" node`);
  return item;
}

function labelsOf(items) {
  return items.map((item) => String(item.label));
}

/** Compare filesystem paths case-insensitively on Windows (drive-letter casing). */
function normalizePath(value) {
  return process.platform === "win32" ? value.toLowerCase() : value;
}

exports.run = async function run() {
  const facts = {};
  const { api, integration } = await activateExplorer();
  const skillsProvider = integration.skillsProvider;
  const dependenciesProvider = integration.dependenciesProvider;

  const folders = vscode.workspace.workspaceFolders ?? [];
  assert.equal(
    folders.length,
    EXPECTED_FOLDER_COUNT,
    `the multi-root scenario must open ${EXPECTED_FOLDER_COUNT} fixture folders`,
  );
  assert.ok(
    vscode.workspace.workspaceFile,
    "the multi-root scenario must run from a .code-workspace",
  );
  const folderNames = folders.map((folder) => folder.name);
  facts.folderNames = folderNames;
  assert.deepEqual(
    [...folderNames].sort(),
    Object.keys(EXPECTED_STATUS).sort(),
    "the opened folders must be exactly the expected multi-root fixture set",
  );

  // --- Shared .code-workspace settings must not become folder values.
  const rootAFolder = folders.find((folder) => folder.name === "root-a-skills-root");
  const rootAInspect = vscode.workspace
    .getConfiguration("connectionAgent.skillStudio", rootAFolder.uri)
    .inspect("skillsRoot");
  assert.equal(
    rootAInspect.workspaceFolderValue,
    "skills",
    "root-a's folder skillsRoot must come from its .vscode/settings.json",
  );
  assert.equal(
    rootAInspect.workspaceValue,
    "shared-skills-sentinel",
    "the shared .code-workspace skillsRoot must be visible as workspaceValue",
  );
  facts.sharedWorkspaceValueIgnored = {
    folderValue: rootAInspect.workspaceFolderValue,
    sharedWorkspaceValue: rootAInspect.workspaceValue,
  };

  const packages = await api.listPackages();
  assert.equal(
    packages.length,
    EXPECTED_FOLDER_COUNT,
    "every workspace folder must produce one PackageInfo",
  );
  // Multi-root order must follow `workspaceFolders` order.
  assert.deepEqual(
    packages.map((entry) => entry.displayName),
    folderNames,
    "Packages must be listed in workspaceFolders order",
  );
  const byName = new Map(packages.map((entry) => [entry.displayName, entry]));
  const statuses = {};
  for (const [name, expected] of Object.entries(EXPECTED_STATUS)) {
    const entry = byName.get(name);
    assert.ok(entry, `${name} must have a PackageInfo`);
    assert.equal(entry.status, expected, `${name} must report status ${expected}`);
    assert.ok(
      PACKAGE_STATUSES.includes(entry.status),
      `${name} status must be READY|EMPTY|PARTIAL|ERROR`,
    );
    assert.ok(
      PACKAGE_DISCOVERIES.includes(entry.discovery),
      `${name} discovery must be configured-root|standalone-root`,
    );
    assert.equal(
      entry.diagnosticCode === null,
      false,
      `${name}: diagnosticCode must be omitted, not null`,
    );
    assert.equal(
      entry.diagnosticMessage === null,
      false,
      `${name}: diagnosticMessage must be omitted, not null`,
    );
    assert.equal(
      entry.skillsRootUri === null,
      false,
      `${name}: skillsRootUri must be omitted, not null`,
    );
    statuses[name] = entry.status;
  }
  assert.equal(
    packages.some((entry) => entry.status === "INCOMPLETE"),
    false,
    "INCOMPLETE is a Skill state and must never be a Package state",
  );
  facts.statuses = statuses;

  // Package field semantics per state.
  const invalid = byName.get("root-d-invalid-config");
  assert.equal(invalid.discovery, "configured-root");
  assert.equal(invalid.diagnosticCode, "PROJECT_CONFIG_INVALID");
  assert.ok(invalid.diagnosticMessage.length > 0);
  assertOmitted(invalid, "skillsRootUri", "invalid skillsRoot Package");
  const rootA = byName.get("root-a-skills-root");
  assert.equal(rootA.discovery, "configured-root");
  assertOmitted(rootA, "diagnosticCode", "READY root-a Package");
  assertOmitted(rootA, "diagnosticMessage", "READY root-a Package");
  assert.ok(rootA.skillsRootUri, "root-a must expose its configured skillsRoot URI");
  assert.equal(path.basename(rootA.skillsRootUri.fsPath), "skills");
  const rootB = byName.get("root-b-missing-root");
  assert.equal(rootB.status, "EMPTY");
  assert.equal(rootB.discovery, "configured-root");
  assert.ok(
    rootB.skillsRootUri,
    "an EMPTY Package with a legal but missing root must keep the expected root URI",
  );
  // The missing root itself cannot be realpath()-ed; compare the folder parents
  // canonically (short 8.3 paths vs long paths) and the leaf name.
  const rootBFolder = folders.find((folder) => folder.name === "root-b-missing-root");
  assert.equal(
    path.basename(rootB.skillsRootUri.fsPath),
    "skills",
    "EMPTY root-b must keep a <folder>/skills skillsRootUri",
  );
  assert.equal(
    normalizePath(fs.realpathSync.native(path.dirname(rootB.skillsRootUri.fsPath))),
    normalizePath(fs.realpathSync.native(rootBFolder.uri.fsPath)),
    "EMPTY root-b must keep <folder>/skills as its skillsRootUri",
  );
  const rootC = byName.get("root-c-standalone");
  assert.equal(rootC.discovery, "standalone-root");
  const rootCFolder = folders.find((folder) => folder.name === "root-c-standalone");
  assert.ok(rootC.skillsRootUri, "a standalone-root Package must expose its Folder URI");
  assert.equal(
    normalizePath(fs.realpathSync.native(rootC.skillsRootUri.fsPath)),
    normalizePath(fs.realpathSync.native(rootCFolder.uri.fsPath)),
    "standalone-root skillsRootUri must be the Folder URI",
  );
  for (const [name, entry] of byName) {
    if (EXPECTED_STATUS[name] === "READY") {
      assertOmitted(entry, "diagnosticCode", `READY ${name} Package`);
      assertOmitted(entry, "diagnosticMessage", `READY ${name} Package`);
      assert.ok(entry.skillsRootUri, `READY ${name} must expose skillsRootUri`);
    }
  }
  // A broken Project must not hide the others; PARTIAL Projects keep their
  // optional diagnostics omitted when the only cause is a Skill/dependency state.
  for (const name of [
    "root-h-dependencies",
    "root-i-invalid-project",
    "root-j-bad-lock",
    "root-m-orphan-lock",
  ]) {
    const entry = byName.get(name);
    assertOmitted(entry, "diagnosticCode", `${name} dependency-driven PARTIAL`);
    assertOmitted(entry, "diagnosticMessage", `${name} dependency-driven PARTIAL`);
  }
  facts.projectIsolation = true;

  // --- A1-AT-08: stale nodes and structured API errors for this Project.
  let configError;
  try {
    await api.listResources(invalid.packageUri);
  } catch (error) {
    configError = error;
  }
  assert.equal(configError?.code, "PROJECT_CONFIG_INVALID", "listResources on an invalid root");
  await expectRejects(
    api.getDependencies(invalid.packageUri),
    "PROJECT_CONFIG_INVALID",
    "getDependencies on an invalid skillsRoot Project",
  );
  // listResources must NOT throw for an invalid dependency config (only Skills/resources).
  const rootIResources = await api.listResources(byName.get("root-i-invalid-project").packageUri);
  assert.ok(rootIResources.length > 0, "a dependency-invalid Project still lists its resources");

  // --- Standalone-root: the folder is the Skill; lib/output are owned by it
  // and are not duplicated as Project-level nodes.
  const standaloneResources = await api.listResources(rootC.packageUri);
  assert.equal(standaloneResources.length, 13, "root-c exposes 7 files + 6 directories");
  const standaloneLibFile = standaloneResources.filter(
    (entry) => entry.relativePath === "lib/inner.py",
  );
  assert.equal(standaloneLibFile.length, 1, "lib/inner.py must appear exactly once");
  assert.equal(standaloneLibFile[0].isDirectory, false);
  const standaloneLibDir = standaloneResources.filter((entry) => entry.relativePath === "lib");
  assert.equal(standaloneLibDir.length, 1, "the lib directory must appear exactly once");
  assert.equal(standaloneLibDir[0].isDirectory, true);
  assert.equal(standaloneLibDir[0].kind, "Other");
  const skillsRoots = skillsProvider.getChildren();
  assert.equal(skillsRoots.length, EXPECTED_FOLDER_COUNT);
  const rootCSkillsRoot = skillsRoots.find((item) => String(item.label) === "root-c-standalone");
  assert.ok(rootCSkillsRoot);
  assert.equal(rootCSkillsRoot.contextValue, "projectRoot");
  const rootCProjectChildren = skillsProvider.getChildren(rootCSkillsRoot);
  assert.deepEqual(
    labelsOf(rootCProjectChildren),
    ["root-c-standalone"],
    "a standalone-root Project must not duplicate lib/output at the Project root",
  );
  const rootCSkill = rootCProjectChildren[0];
  assert.equal(rootCSkill.contextValue, "skillPackage");
  assert.ok(rootCSkill.resourceUri, "the standalone-root Skill must expose its public URI");
  assert.equal(
    rootCSkill.resourceUri.toString(),
    rootCFolder.uri.toString(),
    "standalone-root Skill URI must be the current Folder URI",
  );
  assert.equal(
    await api.resolveResource(rootCFolder.uri),
    undefined,
    "the Project root must not be fabricated as an ordinary ResourceInfo",
  );
  const rootCSkillChildren = skillsProvider.getChildren(rootCProjectChildren[0]);
  assert.deepEqual(
    labelsOf(rootCSkillChildren),
    ["SKILL.md", ".vscode", "lib", "output", "references", "schemas", "scripts"],
    "lib/output dirs belong to the standalone Skill node",
  );
  for (const label of ["lib", "output"]) {
    assert.equal(
      requireChild(rootCSkillChildren, label, "root-c Skill").contextValue,
      "packageDirectory",
    );
  }
  facts.standaloneDiscovery = {
    discovery: rootC.discovery,
    resourceCount: standaloneResources.length,
    projectChildren: labelsOf(rootCProjectChildren),
  };

  // --- root-f: only the explicitly configured `.agents/skills` root.
  const agents = byName.get("root-f-agents-skills");
  assert.equal(agents.discovery, "configured-root");
  assert.ok(agents.skillsRootUri);
  assert.equal(
    agents.skillsRootUri.fsPath.endsWith(path.join(".agents", "skills")),
    true,
    "root-f must expose .agents/skills as its skillsRootUri",
  );
  const agentsResources = await api.listResources(agents.packageUri);
  const agentsPaths = agentsResources.map((entry) => entry.relativePath).sort();
  assert.deepEqual(
    agentsPaths,
    [".agents/skills/delta", ".agents/skills/delta/SKILL.md"],
    "root-f must expose exactly the Skill directory and its entry under .agents/skills",
  );
  assert.equal(
    agentsPaths.some((entry) => entry.startsWith("skills/ignored-skill")),
    false,
    "an unconfigured skills/ root must not be discovered",
  );
  facts.agentsSkillsRoot = true;

  // --- EMPTY and PARTIAL shapes.
  const empty = byName.get("root-b-missing-root");
  assert.deepEqual(await api.listResources(empty.packageUri), []);

  // --- missing skillsRoot must keep Project-level lib/output resources and
  // still display EMPTY in the Skills view.
  const missingRootLibOutput = byName.get("root-n-missing-root-lib-output");
  assert.equal(missingRootLibOutput.status, "EMPTY");
  assert.equal(missingRootLibOutput.discovery, "configured-root");
  assert.ok(
    missingRootLibOutput.skillsRootUri?.fsPath.endsWith(
      path.join("root-n-missing-root-lib-output", "skills"),
    ),
    "EMPTY root-n must keep its expected legal skillsRoot URI",
  );
  const missingRootResources = await api.listResources(missingRootLibOutput.packageUri);
  assert.deepEqual(
    missingRootResources.map((entry) => entry.relativePath).sort(),
    [
      "lib",
      "lib/generated",
      "lib/generated/thing.proto",
      "lib/project_util.py",
      "output",
      "output/nested",
      "output/nested/trace.json",
      "output/report.json",
    ],
    "missing skillsRoot must not drop Project-level lib/output resources",
  );
  const missingRootDirectories = new Set(["lib", "lib/generated", "output", "output/nested"]);
  for (const entry of missingRootResources) {
    assert.equal(entry.kind, "Other", `root-n ${entry.relativePath} must be Other`);
    assert.equal(
      entry.isDirectory,
      missingRootDirectories.has(entry.relativePath),
      `root-n ${entry.relativePath} directory flag must match the real entry`,
    );
  }
  const rootNTree = skillsRoots.find(
    (item) => String(item.label) === "root-n-missing-root-lib-output",
  );
  assert.ok(rootNTree, "the Skills view must contain the root-n Project");
  assert.equal(
    String(rootNTree.description),
    "EMPTY",
    "the Skills view must display EMPTY for the missing-root Package",
  );
  const rootNChildren = skillsProvider.getChildren(rootNTree);
  const rootNLib = requireChild(rootNChildren, "lib", "root-n Project");
  const rootNOutput = requireChild(rootNChildren, "output", "root-n Project");
  for (const item of [rootNLib, rootNOutput]) {
    assert.equal(item.payload.type, "resource", "root-n lib/output must be resource nodes");
    assert.equal(item.payload.isDirectory, true, "root-n lib/output must be directories");
    assert.equal(item.contextValue, "packageDirectory");
    assert.equal(item.collapsibleState, vscode.TreeItemCollapsibleState.Collapsed);
  }
  assert.deepEqual(labelsOf(skillsProvider.getChildren(rootNLib)), [
    "generated",
    "project_util.py",
  ]);
  assert.deepEqual(labelsOf(skillsProvider.getChildren(rootNOutput)), ["nested", "report.json"]);
  const rootNLibFile = requireChild(
    skillsProvider.getChildren(rootNLib),
    "project_util.py",
    "root-n lib",
  );
  const copiedLib = await vscode.commands.executeCommand(
    "skillPackageExplorer.copyRelativePath",
    rootNLib,
  );
  assert.equal(copiedLib, "lib", "Copy Relative Path must work for root-n lib");
  const copiedLibFile = await vscode.commands.executeCommand(
    "skillPackageExplorer.copyRelativePath",
    rootNLibFile,
  );
  assert.equal(copiedLibFile, "lib/project_util.py", "Copy must work for root-n lib file");
  await vscode.commands.executeCommand("skillPackageExplorer.reveal", rootNLib);
  await vscode.commands.executeCommand("skillPackageExplorer.reveal", rootNLibFile);
  for (const relativePath of ["lib", "output"]) {
    const resolved = await api.resolveResource(
      vscode.Uri.file(path.join(missingRootLibOutput.packageUri.fsPath, relativePath)),
    );
    assert.equal(resolved?.relativePath, relativePath);
    assert.equal(resolved?.isDirectory, true);
  }
  facts.missingRootLibOutput = {
    status: missingRootLibOutput.status,
    resourceCount: missingRootResources.length,
    viewDescription: String(rootNTree.description),
    copies: [copiedLib, copiedLibFile],
  };

  const incompleteFolder = folders.find((folder) => folder.name === "root-e-incomplete");
  assert.ok(incompleteFolder);
  const incompleteSnapshot = integration.service.getSnapshot(incompleteFolder.uri.toString());
  assert.equal(incompleteSnapshot?.package.status, "PARTIAL");
  assert.equal(incompleteSnapshot?.package.skills.length, 6);
  const incompleteResources = await api.listResources(byName.get("root-e-incomplete").packageUri);
  assert.equal(
    incompleteResources.length,
    12,
    "root-e exposes 6 SKILL/README files and 6 Skill directories",
  );
  assert.equal(
    incompleteResources.filter((entry) => entry.isDirectory).length,
    6,
    "every incomplete Skill directory is still a directory resource",
  );
  const incompleteProjectTree = skillsRoots.find(
    (item) => String(item.label) === "root-e-incomplete",
  );
  assert.ok(incompleteProjectTree, "root-e must be present in the Skills view");
  const incompleteSkillItems = skillsProvider.getChildren(incompleteProjectTree);
  assert.equal(
    incompleteSkillItems.length,
    6,
    "each incomplete configured-root Skill must be displayed",
  );
  for (const item of incompleteSkillItems) {
    assert.equal(
      item.contextValue,
      "skillPackage",
      "READY and INCOMPLETE Skills must both use skillPackage",
    );
    assert.ok(item.resourceUri, "every INCOMPLETE Skill must expose its directory URI");
    assert.equal(
      path.relative(
        path.join(
          fs.realpathSync.native(incompleteFolder.uri.fsPath),
          "skills",
          String(item.label),
        ),
        item.resourceUri.fsPath,
      ),
      "",
      "an INCOMPLETE Skill URI must be its real directory",
    );
  }
  facts.incompleteSkillCount = incompleteSnapshot?.package.skills.length;
  facts.incompleteResourceCount = incompleteResources.length;

  // --- root-a resource count (directories included).
  const rootAResources = await api.listResources(rootA.packageUri);
  assert.equal(rootAResources.length, 33, "root-a exposes 33 resources (16 files + 17 dirs)");
  assert.equal(rootAResources.filter((entry) => entry.isDirectory).length, 17);
  facts.rootAResourceCount = rootAResources.length;

  // --- A1-AT-08: dependencies, one Project per symptom.
  const rootHFolder = folders.find((folder) => folder.name === "root-h-dependencies");
  const rootLPackage = byName.get("root-l-dependencies-b");
  const rootLFolder = folders.find((folder) => folder.name === "root-l-dependencies-b");
  const rootMPackage = byName.get("root-m-orphan-lock");
  assert.ok(rootHFolder, "root-h must be an open folder");
  assert.ok(rootLFolder, "root-l must be an open folder");

  const dependenciesProjectUri = byName.get("root-h-dependencies").packageUri;
  const dependencies = await api.getDependencies(dependenciesProjectUri);
  assert.ok(Array.isArray(dependencies), "getDependencies must return DependencyInfo[]");
  assert.equal(dependencies.length, 3, "root-h holds exactly three declared dependencies");
  const dependencyByAlias = new Map(dependencies.map((entry) => [entry.alias, entry]));
  assert.deepEqual(
    [...dependencyByAlias.keys()].sort(),
    ["blocked-demo", "corrupt-demo", "ready-demo"],
    "root-h must not expose the orphan Lock alias",
  );
  for (const entry of dependencies) {
    assert.equal(entry.projectUri.toString(), dependenciesProjectUri.toString());
    assert.equal(typeof entry.kind, "string", "DependencyInfo.kind must be a string");
    assert.equal(entry.kind, "schema-bundle");
    assert.equal(typeof entry.source, "string", "DependencyInfo.source must be a summary string");
    assert.ok(
      SOURCE_SUMMARY_PATTERN.test(entry.source),
      `DependencyInfo.source must match upload:sha256:<64hex>, got ${entry.source}`,
    );
    assert.equal(typeof entry.status, "string");
    assert.equal(entry.snapshotDigest === null, false, "snapshotDigest must be omitted, not null");
    assert.equal(entry.snapshotUri === null, false, "snapshotUri must be omitted, not null");
    assert.equal(entry.diagnosticCode === null, false, "diagnosticCode must be omitted, not null");
    assert.equal(
      entry.diagnosticMessage === null,
      false,
      "diagnosticMessage must be omitted, not null",
    );
    if (entry.snapshotDigest !== undefined) {
      assert.ok(
        /^sha256:[0-9a-f]{64}$/.test(entry.snapshotDigest),
        `snapshotDigest must be a sha256 digest, got ${entry.snapshotDigest}`,
      );
    }
  }
  assert.equal(
    new Set(dependencies.map((entry) => entry.source)).size,
    dependencies.length,
    "different declared sources must produce different summaries",
  );
  const ready = dependencyByAlias.get("ready-demo");
  assert.equal(ready?.status, "READY");
  assert.equal(ready?.projectUri.toString(), dependenciesProjectUri.toString());
  assertOmitted(ready, "diagnosticCode", "READY DependencyInfo");
  assertOmitted(ready, "diagnosticMessage", "READY DependencyInfo");
  assert.equal(
    ready?.snapshotDigest,
    GOLDEN_DIGEST,
    "the READY dependency must reproduce the Golden Vector digest",
  );
  assert.ok(
    ready?.snapshotUri,
    "a READY DependencyInfo must expose its verified snapshot directory URI",
  );
  assert.equal(
    ready.snapshotUri.fsPath.endsWith(
      path.join(".skill-studio", "dependencies", GOLDEN_DIGEST.slice("sha256:".length)),
    ),
    true,
    "a READY DependencyInfo must expose its verified snapshot directory URI",
  );
  const blocked = dependencyByAlias.get("blocked-demo");
  assert.equal(blocked?.status, "BLOCKED");
  assertOmitted(blocked, "snapshotUri", "BLOCKED DependencyInfo");
  assert.equal(blocked?.diagnosticCode, "LOCKED_SNAPSHOT_MISSING");
  assert.equal(typeof blocked?.diagnosticMessage, "string");
  const corrupt = dependencyByAlias.get("corrupt-demo");
  assert.equal(corrupt?.status, "CORRUPT");
  assertOmitted(corrupt, "snapshotUri", "CORRUPT DependencyInfo");
  assert.equal(corrupt?.diagnosticCode, "LOCKED_SNAPSHOT_CORRUPT");
  facts.dependencyStates = Object.fromEntries(
    [...dependencyByAlias].map(([alias, entry]) => [alias, entry.status]),
  );
  facts.dependencySources = [...dependencyByAlias].map(([alias, entry]) => [alias, entry.source]);

  // Project-level INVALID_PROJECT cases: no DependencyInfo alias, API throws.
  await expectRejects(
    api.getDependencies(byName.get("root-i-invalid-project").packageUri),
    "PROJECT_CONFIG_INVALID",
    "getDependencies with duplicate declaration ids",
  );
  await expectRejects(
    api.getDependencies(byName.get("root-j-bad-lock").packageUri),
    "PROJECT_CONFIG_INVALID",
    "getDependencies with an unsupported lock version",
  );
  await expectRejects(
    api.getDependencies(rootMPackage.packageUri),
    "PROJECT_CONFIG_INVALID",
    "getDependencies with an orphan Lock entry",
  );
  facts.invalidProjectDependencyCases = [
    "duplicate-ids",
    "unsupported-lock-version",
    "orphan-lock",
  ];

  // A Project without declarations returns an empty DependencyInfo list.
  const noDependencies = await api.getDependencies(rootA.packageUri);
  assert.deepEqual(noDependencies, []);
  // A single co-located BLOCKED/CORRUPT dependency stays valid state, not a
  // fictional alias.
  const orphanResources = await api.listResources(rootMPackage.packageUri);
  assert.equal(orphanResources.length, 2, "root-m still lists its Skill dir and SKILL.md");
  assert.deepEqual(orphanResources.map((entry) => entry.relativePath).sort(), [
    "skills/orphan-demo",
    "skills/orphan-demo/SKILL.md",
  ]);

  // Global invariant: no successful DependencyInfo list exposes the orphan alias.
  for (const entry of packages) {
    if (entry.status === "ERROR") continue;
    if (
      ["root-i-invalid-project", "root-j-bad-lock", "root-m-orphan-lock"].includes(
        entry.displayName,
      )
    ) {
      continue;
    }
    const listed = await api.getDependencies(entry.packageUri);
    assert.equal(
      listed.some((dependency) => dependency.alias === "orphan-demo"),
      false,
      `${entry.displayName} must not return the orphan-demo alias`,
    );
  }

  // --- Project configuration isolation: root-l has a different declaration set.
  const rootLDependencies = await api.getDependencies(rootLPackage.packageUri);
  assert.equal(rootLDependencies.length, 1, "root-l must read only its own declaration");
  assert.equal(rootLDependencies[0].alias, "second-demo");
  assert.equal(rootLDependencies[0].status, "READY");
  assert.equal(typeof rootLDependencies[0].source, "string");
  assert.ok(SOURCE_SUMMARY_PATTERN.test(rootLDependencies[0].source));
  assert.ok(
    rootLDependencies[0].snapshotUri !== undefined,
    "root-l's READY dependency must expose its own snapshot URI",
  );

  const rootHBefore = await api.getDependencies(byName.get("root-h-dependencies").packageUri);
  assert.equal(rootHBefore.length, 3, "root-h must still expose its own three dependencies");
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
    await expectRejects(
      api.getDependencies(rootLPackage.packageUri),
      "PROJECT_CONFIG_INVALID",
      "root-l with an invalid lock version",
    );
    const rootHAfter = await api.getDependencies(byName.get("root-h-dependencies").packageUri);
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
      rootLErrorCode: "PROJECT_CONFIG_INVALID",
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

  // --- multi-root Dependencies tree: ordering, collapse state, INVALID_PROJECT roots.
  const dependencyRoots = dependenciesProvider.getChildren();
  assert.equal(dependencyRoots.length, EXPECTED_FOLDER_COUNT);
  assert.deepEqual(
    labelsOf(dependencyRoots),
    folderNames,
    "the Dependencies view must keep workspaceFolders order",
  );
  for (const rootItem of dependencyRoots) {
    assert.equal(
      rootItem.collapsibleState,
      vscode.TreeItemCollapsibleState.Collapsed,
      "a multi-root workspace must not pre-expand every Project root",
    );
  }
  facts.multiRootRootNodes = dependencyRoots.length;

  const invalidProjectRoots = [
    ["root-m-orphan-lock", "ORPHAN_LOCK"],
    ["root-i-invalid-project", "DUPLICATE_DEPENDENCY_ID"],
    ["root-j-bad-lock", "DEPENDENCY_LOCK_INVALID"],
  ];
  for (const [name, expectedDiagnostic] of invalidProjectRoots) {
    const rootItem = requireChild(dependencyRoots, name, "Dependencies view");
    assert.equal(
      String(rootItem.description),
      "INVALID_PROJECT",
      `${name} Project root must show INVALID_PROJECT in the Dependencies view`,
    );
    const rootChildren = dependenciesProvider.getChildren(rootItem);
    assert.equal(
      rootChildren.length,
      1,
      `${name} must show exactly one Project-level diagnostic, with no alias nodes`,
    );
    const diagnosticItem = rootChildren[0];
    assert.equal(diagnosticItem.payload.type, "status");
    assert.equal(diagnosticItem.contextValue, "status");
    assert.ok(
      String(diagnosticItem.label).includes(expectedDiagnostic),
      `${name} diagnostic must include ${expectedDiagnostic}, got ${String(diagnosticItem.label)}`,
    );
    assert.equal(
      rootChildren.some((item) => String(item.label) === "orphan-demo"),
      false,
      `${name} must not show a fictional orphan-demo alias node`,
    );
    assert.equal(
      String(diagnosticItem.label).startsWith(expectedDiagnostic),
      true,
      `${name} diagnostic label must start with the diagnostic code`,
    );
  }

  // root-h stays a normal alias list with READY/BLOCKED/CORRUPT states.
  const rootHItem = requireChild(dependencyRoots, "root-h-dependencies", "Dependencies view");
  assert.equal(rootHItem.contextValue, "projectRoot");
  assert.equal(String(rootHItem.description).includes("INVALID_PROJECT"), false);
  assert.equal(String(rootHItem.description).includes("PARTIAL"), true);
  const rootHDependencyItems = dependenciesProvider.getChildren(rootHItem);
  assert.deepEqual(
    labelsOf(rootHDependencyItems),
    ["ready-demo", "blocked-demo", "corrupt-demo"],
    "root-h must show its three declared dependency aliases only",
  );
  const blockedItem = requireChild(rootHDependencyItems, "blocked-demo", "root-h dependencies");
  const corruptItem = requireChild(rootHDependencyItems, "corrupt-demo", "root-h dependencies");
  const readyItem = requireChild(rootHDependencyItems, "ready-demo", "root-h dependencies");
  assert.equal(readyItem.contextValue, "dependencyReady");
  assert.equal(blockedItem.contextValue, "dependencyBlocked");
  assert.equal(corruptItem.contextValue, "dependencyCorrupt");
  assert.equal(String(readyItem.description), "READY · schema-bundle");
  assert.equal(String(blockedItem.description), "BLOCKED · schema-bundle");
  assert.equal(String(corruptItem.description), "CORRUPT · schema-bundle");
  assert.deepEqual(dependenciesProvider.getChildren(blockedItem), []);
  assert.deepEqual(dependenciesProvider.getChildren(corruptItem), []);
  const readyChildren = dependenciesProvider.getChildren(readyItem);
  const snapshotRootRelative = `.skill-studio/dependencies/${GOLDEN_DIGEST.slice("sha256:".length)}`;
  assert.equal(readyChildren.length, 1);
  const snapshotRootItem = readyChildren[0];
  assert.equal(String(snapshotRootItem.label), snapshotRootRelative);
  assert.equal(snapshotRootItem.contextValue, "dependencySnapshotDirectory");
  assert.equal(snapshotRootItem.payload.type, "dependencySnapshotDirectory");
  const snapshotSchemas = requireChild(
    dependenciesProvider.getChildren(snapshotRootItem),
    "schemas",
    "READY snapshot root",
  );
  assert.equal(snapshotSchemas.contextValue, "dependencySnapshotDirectory");
  const snapshotFiles = dependenciesProvider.getChildren(snapshotSchemas);
  assert.deepEqual(labelsOf(snapshotFiles), ["a.json", "z.json"]);
  for (const fileItem of snapshotFiles) {
    assert.equal(fileItem.contextValue, "dependencySnapshotFile");
    assert.equal(fileItem.payload.type, "dependencySnapshotFile");
    assert.ok(fileItem.resourceUri, "snapshot file nodes must expose their real resourceUri");
  }
  const snapshotFileItem = requireChild(snapshotFiles, "a.json", "READY snapshot schemas");
  const snapshotOldItem = requireChild(snapshotFiles, "z.json", "READY snapshot schemas");
  const resolvedSnapshotFile = await api.resolveResource(snapshotFileItem.resourceUri);
  assert.equal(resolvedSnapshotFile?.kind, "Other");
  assert.equal(resolvedSnapshotFile?.isDirectory, false);
  assert.equal(
    resolvedSnapshotFile?.relativePath,
    `${snapshotRootRelative}/schemas/a.json`,
    "resolveResource must return the Project-relative snapshot file path",
  );
  assert.equal(
    resolvedSnapshotFile?.packageUri.toString(),
    byName.get("root-h-dependencies").packageUri.toString(),
  );
  assert.equal(
    await api.resolveResource(snapshotRootItem.resourceUri),
    undefined,
    "a snapshot directory is not a public snapshot file ResourceInfo",
  );

  await vscode.commands.executeCommand("skillPackageExplorer.open", snapshotFileItem);
  const snapshotFileAbsolute = snapshotFileItem.resourceUri.fsPath;
  await waitFor(
    () => vscode.window.activeTextEditor?.document.uri.fsPath === snapshotFileAbsolute,
    15000,
    "the READY snapshot file to open in the native editor",
  );
  await vscode.commands.executeCommand("skillPackageExplorer.open", snapshotRootItem);
  assert.equal(
    vscode.window.activeTextEditor?.document.uri.fsPath,
    snapshotFileAbsolute,
    "a snapshot directory must not call showTextDocument",
  );
  assert.equal(
    await vscode.commands.executeCommand("skillPackageExplorer.copyRelativePath", snapshotRootItem),
    snapshotRootRelative,
    "Copy Relative Path on a snapshot directory must use the Workspace Folder root",
  );
  assert.equal(
    await vscode.commands.executeCommand("skillPackageExplorer.copyRelativePath", snapshotSchemas),
    `${snapshotRootRelative}/schemas`,
    "Copy Relative Path on a nested snapshot directory must keep the full path",
  );
  assert.equal(
    await vscode.commands.executeCommand("skillPackageExplorer.copyRelativePath", snapshotFileItem),
    `${snapshotRootRelative}/schemas/a.json`,
    "Copy Relative Path on a snapshot file must keep the full path",
  );
  await vscode.commands.executeCommand("skillPackageExplorer.reveal", snapshotRootItem);
  await vscode.commands.executeCommand("skillPackageExplorer.reveal", snapshotFileItem);

  const originalSnapshotBytes = fs.readFileSync(snapshotFileAbsolute);
  const clipboardSentinel = "snapshot-revalidation-sentinel";
  await vscode.env.clipboard.writeText(clipboardSentinel);
  try {
    fs.appendFileSync(snapshotFileAbsolute, "tampered", "utf8");
    await vscode.commands.executeCommand("skillPackageExplorer.open", snapshotOldItem);
    assert.equal(
      vscode.window.activeTextEditor?.document.uri.fsPath,
      snapshotFileAbsolute,
      "a tampered snapshot must not open through an old tree node",
    );
    assert.equal(
      await vscode.commands.executeCommand(
        "skillPackageExplorer.copyRelativePath",
        snapshotOldItem,
      ),
      undefined,
      "a tampered snapshot must not write Clipboard through an old tree node",
    );
    assert.equal(await vscode.env.clipboard.readText(), clipboardSentinel);
    const tamperedDependency = (
      await api.getDependencies(byName.get("root-h-dependencies").packageUri)
    ).find((entry) => entry.alias === "ready-demo");
    assert.equal(tamperedDependency?.status, "CORRUPT");
    assert.equal(tamperedDependency?.diagnosticCode, "LOCKED_SNAPSHOT_CORRUPT");
    assert.equal(tamperedDependency?.snapshotUri, undefined);
  } finally {
    fs.writeFileSync(snapshotFileAbsolute, originalSnapshotBytes);
    await api.refresh();
    await waitFor(
      () =>
        integration.service
          .getSnapshot(rootHFolder.uri.toString())
          ?.dependencies.dependencies.find((entry) => entry.alias === "ready-demo")?.status ===
        "READY",
      15000,
      "the restored READY snapshot to verify again",
    );
  }
  // root-m has no alias nodes at all; root-i/j roots are handled above.
  facts.dependencyTreeNodes = {
    rootHAliases: labelsOf(rootHDependencyItems),
    rootHSnapshotFiles: snapshotFiles.map((item) => item.resourceUri.fsPath),
    snapshotCopies: [
      snapshotRootRelative,
      `${snapshotRootRelative}/schemas`,
      `${snapshotRootRelative}/schemas/a.json`,
    ],
    invalidProjectRoots: invalidProjectRoots.map(([name]) => name),
  };

  // --- Inspect Dependency must print the source summary, not the raw object.
  const channel = integration.channel;
  assert.equal(channel.name, "SKILL Package Explorer");
  const captured = [];
  const originalAppendLine = channel.appendLine.bind(channel);
  channel.appendLine = (line) => {
    captured.push(String(line));
    originalAppendLine(line);
  };
  try {
    const freshRootHItem = requireChild(
      dependenciesProvider.getChildren(),
      "root-h-dependencies",
      "Dependencies view after snapshot restore",
    );
    const freshReadyItem = requireChild(
      dependenciesProvider.getChildren(freshRootHItem),
      "ready-demo",
      "root-h dependencies after snapshot restore",
    );
    await vscode.commands.executeCommand("skillPackageExplorer.inspectDependency", freshReadyItem);
  } finally {
    channel.appendLine = originalAppendLine;
  }
  assert.ok(
    captured.some((line) => line.includes("Dependency inspection")),
    "Inspect Dependency must write to the OutputChannel",
  );
  assert.ok(
    captured.some((line) => line.includes("alias: ready-demo")),
    "Inspect Dependency must name the alias",
  );
  assert.ok(
    captured.some((line) => /^source: upload:sha256:[0-9a-f]{64}$/.test(line)),
    "Inspect Dependency must print the summarized source string",
  );
  assert.ok(
    captured.some((line) => line.includes("kind: schema-bundle")),
    "Inspect Dependency must print the declaration kind",
  );
  assert.ok(
    captured.every(
      (line) =>
        !line.includes('"type"') &&
        !line.includes('"upload"') &&
        !line.includes("https://") &&
        !line.includes("token"),
    ),
    "Inspect Dependency must not print the raw source object, tokens or remote URLs",
  );
  facts.inspectDependencyLines = captured.length;

  // --- ExplorerChange is Project-scoped for removals as well as updates.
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
    facts.removeWorkspaceFolderReturn = changed === undefined ? "undefined" : changed;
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
    // A removed Folder is not a current Project root: every API call rejects
    // with OUTSIDE_WORKSPACE (no stale snapshot may be served).
    await expectRejects(
      api.listResources(rootLFolder.uri),
      "OUTSIDE_WORKSPACE",
      "listResources on a removed Folder URI",
    );
    await expectRejects(
      api.getDependencies(rootLFolder.uri),
      "OUTSIDE_WORKSPACE",
      "getDependencies on a removed Folder URI",
    );
    await expectRejects(
      api.listPackages(rootLFolder.uri),
      "OUTSIDE_WORKSPACE",
      "listPackages on a removed Folder URI",
    );
    await expectRejects(
      api.resolveResource(
        vscode.Uri.file(path.join(rootLFolder.uri.fsPath, "skills", "second-demo", "SKILL.md")),
      ),
      "OUTSIDE_WORKSPACE",
      "resolveResource inside a removed Folder",
    );
    const packagesAfterRemoval = await api.listPackages();
    assert.equal(packagesAfterRemoval.length, EXPECTED_FOLDER_COUNT - 1);
    assert.equal(
      packagesAfterRemoval.some((entry) => entry.displayName === "root-l-dependencies-b"),
      false,
    );
    const reAdded = vscode.workspace.updateWorkspaceFolders(rootLIndex, 0, rootLFolder);
    assert.equal(reAdded, true, "the test host must allow re-adding root-l");
    facts.reAddWorkspaceFolderReturn = reAdded === undefined ? "undefined" : reAdded;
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
    await waitFor(
      () => integration.service.getSnapshot(rootLFolder.uri.toString()) !== undefined,
      15000,
      "the re-added Project snapshot to be published",
    );
    const rootLAfterReAdd = await api.getDependencies(rootLFolder.uri);
    assert.equal(rootLAfterReAdd.length, 1);
    assert.equal(rootLAfterReAdd[0].alias, "second-demo");
    assert.equal(
      (await api.listPackages()).length,
      EXPECTED_FOLDER_COUNT,
      "re-adding root-l restores all thirteen Packages",
    );
    // updateWorkspaceFolders rewrites the generated file. Restore the exact
    // original bytes so the multi-root read-only hash check stays meaningful.
    fs.writeFileSync(workspaceFile.fsPath, originalWorkspaceFile, "utf8");
    facts.removedChangeEvent = {
      reason: "removed",
      projectUriMatchesRootL: true,
      removedFolderApi: "OUTSIDE_WORKSPACE",
      reAdded: true,
      workspaceFileRestored: true,
    };
  } finally {
    removalSubscription.dispose();
  }

  facts.assertions = getAssertionCount();
  const out = process.env.PACKAGE_EXPLORER_FACTS_OUT;
  if (out) {
    fs.writeFileSync(out, `${JSON.stringify(facts, null, 2)}\n`, "utf8");
  }
  return facts;
};

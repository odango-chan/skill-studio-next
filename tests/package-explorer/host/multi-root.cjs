// Real Extension Host acceptance: multi-root ordering, per-folder discovery
// states, Project isolation, and the four read-only dependency states.
const { activateExplorer, assert, expectErrorCode, fs, vscode } = require("./helpers.cjs");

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
};

exports.run = async function run() {
  const facts = {};
  const { api, integration } = await activateExplorer();

  const folders = vscode.workspace.workspaceFolders ?? [];
  assert.equal(folders.length, 11, "the multi-root scenario must open eleven fixture folders");
  const folderNames = folders.map((folder) => folder.name);
  facts.folderNames = folderNames;

  const packages = await api.listPackages();
  assert.equal(packages.length, 11, "every workspace folder must produce one PackageInfo");
  // Multi-root order must follow `workspaceFolders` order.
  assert.deepEqual(
    packages.map((entry) => entry.name),
    folders.map((folder) => folder.name),
    "Packages must be listed in workspaceFolders order",
  );

  const byName = new Map(packages.map((entry) => [entry.name, entry]));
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
  assert.equal(invalid.error?.code, "PROJECT_CONFIG_INVALID");
  assert.equal(byName.get("root-a-skills-root").error, null);
  facts.projectIsolation = true;

  // Standalone-root Package: the folder is the Skill and lib/output are not
  // enumerated twice.
  const standalone = byName.get("root-c-standalone");
  assert.equal(standalone.rootMode, "standalone-root");
  assert.equal(standalone.skillCount, 1);
  const standaloneResources = await api.listResources(standalone.uri);
  const standaloneLib = standaloneResources.filter(
    (entry) => entry.relativePath === "lib/inner.py",
  );
  assert.equal(standaloneLib.length, 1, "lib/inner.py must appear exactly once");
  assert.equal(standaloneLib[0].skillName, "root-c-standalone");
  facts.standaloneRootMode = standalone.rootMode;

  // An explicitly configured `.agents/skills` root is the only discovered root.
  const agents = byName.get("root-f-agents-skills");
  const agentsResources = await api.listResources(agents.uri);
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
  assert.deepEqual(await api.listResources(empty.uri), []);
  const incomplete = byName.get("root-e-incomplete");
  // One READY Skill plus five INCOMPLETE shapes.
  assert.equal(incomplete.skillCount, 6);
  facts.incompleteSkillCount = incomplete.skillCount;

  // An invalid Project config surfaces as a structured API error.
  let configError;
  try {
    await api.listResources(byName.get("root-d-invalid-config").uri);
  } catch (error) {
    configError = error;
  }
  expectErrorCode(configError, "PROJECT_CONFIG_INVALID", "listResources on an invalid project");

  // --- A1-AT-08: the four dependency states, one Project each symptom.
  const dependencies = await api.getDependencies(byName.get("root-h-dependencies").uri);
  assert.equal(dependencies.status, "INVALID_PROJECT");
  const dependencyByAlias = new Map(dependencies.dependencies.map((entry) => [entry.alias, entry]));
  const ready = dependencyByAlias.get("ready-demo");
  assert.equal(ready?.status, "READY");
  assert.equal(
    ready?.snapshotDigest,
    "sha256:2fe116aa838cfa3c6b5cd52fd4a535d7b4a15af28e2222bc0681b88c01f05e2f",
    "the READY dependency must reproduce the Golden Vector digest",
  );
  assert.deepEqual(
    ready?.files.map((file) => file.path),
    ["schemas/a.json", "schemas/z.json"],
  );
  const blocked = dependencyByAlias.get("blocked-demo");
  assert.equal(blocked?.status, "BLOCKED");
  assert.equal(blocked?.diagnostic?.code, "LOCKED_SNAPSHOT_MISSING");
  const corrupt = dependencyByAlias.get("corrupt-demo");
  assert.equal(corrupt?.status, "CORRUPT");
  assert.equal(corrupt?.diagnostic?.code, "LOCKED_SNAPSHOT_CORRUPT");
  const orphan = dependencyByAlias.get("orphan-demo");
  assert.equal(orphan?.status, "INVALID_PROJECT");
  assert.equal(orphan?.diagnostic?.code, "ORPHAN_LOCK");
  facts.dependencyStates = Object.fromEntries(
    [...dependencyByAlias].map(([alias, entry]) => [alias, entry.status]),
  );

  const duplicate = await api.getDependencies(byName.get("root-i-invalid-project").uri);
  assert.equal(duplicate.status, "INVALID_PROJECT");
  assert.equal(duplicate.dependencies.length, 0);
  const badLock = await api.getDependencies(byName.get("root-j-bad-lock").uri);
  assert.equal(badLock.status, "INVALID_PROJECT");
  facts.invalidProjectDependencyCases = ["duplicate-ids", "unsupported-lock-version"];

  // A Project without declarations reports READY and never fails the list.
  const noDependencies = await api.getDependencies(byName.get("root-a-skills-root").uri);
  assert.equal(noDependencies.status, "READY");
  assert.deepEqual(noDependencies.dependencies, []);

  // --- multi-root tree ordering and default collapse state.
  const roots = integration.dependenciesProvider.getChildren();
  assert.equal(roots.length, 11);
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

  const out = process.env.PACKAGE_EXPLORER_FACTS_OUT;
  if (out) {
    fs.writeFileSync(out, `${JSON.stringify(facts, null, 2)}\n`, "utf8");
  }
  return facts;
};

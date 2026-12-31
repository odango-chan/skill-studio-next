// Real Extension Host acceptance: single-root Package, real directory resources,
// native navigation, OutputChannel inspection, stale-node refusal, diagnostic
// links (internal, external, unverifiable) and read-only behaviour.
//
// Run by scripts/package-explorer/run-host-acceptance.mjs after installing the
// packed VSIX into an isolated profile. The workspace is a writable copy of the
// root-a fixture with internal, external and dangling junctions added by the
// runner.
const {
  COMMANDS,
  EXTENSION_ID,
  activateExplorer,
  assert,
  assertOmitted,
  expectRejects,
  fs,
  getAssertionCount,
  path,
  vscode,
  waitFor,
  waitForStableGeneration,
} = require("./helpers.cjs");

const EXPECTED_FILE_COUNT = 16;
const EXPECTED_DIRECTORY_COUNT = 17;
const EXPECTED_RESOURCE_COUNT = EXPECTED_FILE_COUNT + EXPECTED_DIRECTORY_COUNT;
const EXPECTED_DIRECTORIES = [
  "skills/alpha",
  "skills/alpha/other",
  "skills/alpha/references",
  "skills/alpha/schemas",
  "skills/alpha/scripts",
  "skills/alpha/tests",
  "skills/beta",
  "skills/beta/references",
  "skills/beta/references/deep",
  "skills/beta/schemas",
  "skills/beta/schemas/nested",
  "skills/beta/scripts",
  "skills/beta/scripts/nested",
  "skills/beta/tests",
  "lib",
  "lib/generated",
  "output",
];
const EXPECTED_KIND_COUNTS = {
  SkillEntry: 2,
  Reference: 2,
  Script: 2,
  Schema: 4,
  Other: 23,
};
const EXCLUDED_SEGMENTS = /(^|\/)(\.git|node_modules|\.venv|dist|build|\.skill-studio)(\/|$)/;

function requireChild(items, label, where) {
  const item = items.find((candidate) => String(candidate.label) === label);
  assert.ok(item, `${where} must contain a "${label}" node`);
  return item;
}

function labelsOf(items) {
  return items.map((item) => String(item.label));
}

exports.run = async function run() {
  const facts = {};
  const { extension, api, integration } = await activateExplorer();
  assert.equal(extension.isActive, true, "A1 must be active after activate()");
  facts.extensionId = `${extension.id}@${extension.packageJSON.version}`;

  // --- A1-AT-01: independent manifest, native container and two native views.
  const contributes = extension.packageJSON.contributes ?? {};
  const containers = contributes.viewsContainers?.activitybar ?? [];
  assert.ok(
    containers.some((container) => container.id === "skillPackageExplorer"),
    "the extension must contribute the skillPackageExplorer Activity Bar container",
  );
  const views = contributes.views?.skillPackageExplorer ?? [];
  const viewIds = views.map((view) => view.id).sort();
  assert.deepEqual(viewIds, ["skillPackageExplorer.dependencies", "skillPackageExplorer.skills"]);
  for (const view of views) {
    assert.equal(view.type, "tree", `${view.id} must be a native tree view, not a webview`);
  }
  assert.equal(
    extension.packageJSON.extensionDependencies,
    undefined,
    "A1 must not declare extensionDependencies",
  );
  assert.equal(
    extension.packageJSON.extensionPack,
    undefined,
    "A1 must not declare an extensionPack",
  );
  const itemMenus = contributes.menus?.["view/item/context"] ?? [];
  assert.equal(
    itemMenus.some((entry) => String(entry.when).includes("viewItem =~")),
    false,
    "A1 menus must use exact context values, not broad prefix regexes",
  );
  assert.ok(
    itemMenus.some(
      (entry) =>
        entry.command === "skillPackageExplorer.open" &&
        entry.when === "view == skillPackageExplorer.skills && viewItem == packageResourceFile",
    ),
    "Open must be contributed only for packageResourceFile",
  );
  assert.ok(
    itemMenus.some(
      (entry) =>
        entry.command === "skillPackageExplorer.inspectSkill" &&
        String(entry.when).includes("viewItem == skillPackage") &&
        String(entry.when).includes("viewItem == diagnosticLink"),
    ),
    "Inspect Skill must be contributed for exact skillPackage/diagnosticLink nodes",
  );
  facts.views = viewIds;
  facts.activityBarContainer = "skillPackageExplorer";

  // The container and both views are really registered in this host: VS Code
  // generates focus commands for a contributed container and its views.
  const registeredCommands = await vscode.commands.getCommands(true);
  for (const expected of [
    "workbench.view.extension.skillPackageExplorer",
    "skillPackageExplorer.skills.focus",
    "skillPackageExplorer.dependencies.focus",
    ...COMMANDS,
  ]) {
    assert.ok(
      registeredCommands.includes(expected),
      `${expected} must be registered in the real host command registry`,
    );
  }
  facts.registeredCommands = COMMANDS.length;
  facts.focusCommands = 3;

  // --- A1-AT-02/03: one Project, deterministic discovery and classification.
  const workspaceFolders = vscode.workspace.workspaceFolders ?? [];
  assert.equal(workspaceFolders.length, 1, "this scenario must run with a single-root workspace");
  assert.equal(
    vscode.workspace.workspaceFile,
    undefined,
    "the read-only scenario must be a direct single-folder window",
  );
  const folder = workspaceFolders[0];
  const folderKey = folder.uri.toString();
  const packages = await api.listPackages();
  assert.equal(packages.length, 1, "one workspace folder must produce exactly one PackageInfo");
  const packageInfo = packages[0];
  assert.equal(packageInfo.packageUri.toString(), folder.uri.toString());
  assert.equal(packageInfo.workspaceUri.toString(), folder.uri.toString());
  assert.equal(packageInfo.displayName, folder.name);
  assert.equal(packageInfo.status, "READY", "root-a is a READY Package");
  assert.equal(
    packageInfo.discovery,
    "configured-root",
    "an explicit skillsRoot must report configured-root",
  );
  assertOmitted(packageInfo, "diagnosticCode", "READY PackageInfo");
  assertOmitted(packageInfo, "diagnosticMessage", "READY PackageInfo");
  assert.ok(packageInfo.skillsRootUri, "a configured-root Package must expose its root URI");
  assert.equal(
    path.basename(packageInfo.skillsRootUri.fsPath),
    "skills",
    "the configured skillsRoot URI must point at the skills directory",
  );
  facts.package = {
    status: packageInfo.status,
    discovery: packageInfo.discovery,
    displayName: packageInfo.displayName,
    diagnosticCodePresent: Object.hasOwn(packageInfo, "diagnosticCode"),
    diagnosticMessagePresent: Object.hasOwn(packageInfo, "diagnosticMessage"),
    skillsRootBasename: path.basename(packageInfo.skillsRootUri.fsPath),
  };

  // --- A1-AT-03: real files and real directories, bounded and classified.
  const resources = await api.listResources(packageInfo.packageUri);
  assert.equal(
    resources.length,
    EXPECTED_RESOURCE_COUNT,
    `root-a must expose ${EXPECTED_RESOURCE_COUNT} resources (16 files + 17 directories)`,
  );
  const byPath = new Map(resources.map((resource) => [resource.relativePath, resource]));
  const files = resources.filter((resource) => !resource.isDirectory);
  const directories = resources.filter((resource) => resource.isDirectory);
  assert.equal(files.length, EXPECTED_FILE_COUNT, "root-a must expose 16 file resources");
  assert.equal(
    directories.length,
    EXPECTED_DIRECTORY_COUNT,
    "root-a must expose 17 directory resources",
  );
  assert.deepEqual(
    directories.map((resource) => resource.relativePath).sort(),
    [...EXPECTED_DIRECTORIES].sort(),
    "every real directory under the Skills and Project lib/output scopes must be listed",
  );
  for (const resource of resources) {
    assert.equal(typeof resource.isDirectory, "boolean", "isDirectory must always be a boolean");
    assert.equal(resource.uri.scheme, "file", "every ResourceInfo URI must be a file URI");
    assert.equal(
      resource.packageUri.toString(),
      packageInfo.packageUri.toString(),
      "ResourceInfo.packageUri must identify the owning Package",
    );
    assert.equal(
      resource.workspaceUri.toString(),
      folder.uri.toString(),
      "ResourceInfo.workspaceUri must identify the owning workspace folder",
    );
    assert.ok(resource.relativePath.length > 0, "relativePath must not be empty");
    assert.equal(resource.relativePath.includes("\\"), false, "relativePath must use '/'");
    assert.equal(resource.relativePath.startsWith("/"), false, "relativePath must be relative");
    assert.equal(
      EXCLUDED_SEGMENTS.test(resource.relativePath),
      false,
      `excluded directory leaked into listResources: ${resource.relativePath}`,
    );
    assert.equal(
      resource.relativePath.includes("linked-"),
      false,
      `a symbolic link leaked into listResources: ${resource.relativePath}`,
    );
    if (resource.isDirectory) {
      assert.equal(resource.kind, "Other", "directory resources must be classified as Other");
    }
  }
  // Files keep the deterministic classification (D-04).
  assert.equal(byPath.get("skills/alpha/SKILL.md")?.kind, "SkillEntry");
  assert.equal(byPath.get("skills/alpha/references/guide.md")?.kind, "Reference");
  assert.equal(byPath.get("skills/alpha/scripts/run.py")?.kind, "Script");
  assert.equal(byPath.get("skills/alpha/schemas/alpha.schema.json")?.kind, "Schema");
  assert.equal(byPath.get("skills/alpha/other/deep.proto")?.kind, "Schema");
  assert.equal(byPath.get("skills/alpha/tests/test_alpha.py")?.kind, "Other");
  assert.equal(byPath.get("skills/beta/references/notes.proto")?.kind, "Schema");
  assert.equal(byPath.get("lib/project_util.py")?.kind, "Other");
  assert.equal(
    byPath.get("lib/generated/thing.proto")?.kind,
    "Other",
    "a Project-level lib .proto file must stay Other",
  );
  assert.equal(byPath.get("output/report.json")?.kind, "Other");
  // Skill directories and project lib/output roots are directory resources.
  for (const directoryPath of [
    "skills/alpha",
    "skills/beta",
    "skills/alpha/references",
    "skills/beta/references/deep",
    "lib",
    "lib/generated",
    "output",
  ]) {
    const entry = byPath.get(directoryPath);
    assert.ok(entry, `directory resource ${directoryPath} must be listed`);
    assert.equal(entry.isDirectory, true, `${directoryPath} must be a directory`);
    assert.equal(entry.kind, "Other", `${directoryPath} must be Other`);
  }
  for (const filePath of ["skills/alpha/SKILL.md", "lib/project_util.py", "output/report.json"]) {
    assert.equal(byPath.get(filePath)?.isDirectory, false, `${filePath} must be a file`);
  }
  const kindCounts = {};
  for (const resource of resources) {
    kindCounts[resource.kind] = (kindCounts[resource.kind] ?? 0) + 1;
  }
  assert.deepEqual(kindCounts, EXPECTED_KIND_COUNTS, "the kind counts must include directories");
  facts.resourceKinds = kindCounts;
  facts.resourceCounts = { files: files.length, directories: directories.length };

  // --- A1-AT-08: no declarations is an empty DependencyInfo list.
  const dependencies = await api.getDependencies(packageInfo.packageUri);
  assert.deepEqual(dependencies, []);
  facts.emptyDependencyCount = dependencies.length;

  // --- A1-AT-08: structured API error semantics. ---------------------------
  const outsideFolderUri = vscode.Uri.file(path.join(path.dirname(folder.uri.fsPath), "elsewhere"));
  await expectRejects(
    api.listPackages(outsideFolderUri),
    "OUTSIDE_WORKSPACE",
    "listPackages with a URI outside every folder",
  );
  await expectRejects(
    api.listResources(outsideFolderUri),
    "OUTSIDE_WORKSPACE",
    "listResources with a URI outside every folder",
  );
  await expectRejects(
    api.getDependencies(outsideFolderUri),
    "OUTSIDE_WORKSPACE",
    "getDependencies with a URI outside every folder",
  );
  await expectRejects(
    api.resolveResource(outsideFolderUri),
    "OUTSIDE_WORKSPACE",
    "resolveResource with a URI outside every folder",
  );
  const untitledUri = vscode.Uri.parse("untitled:scratch");
  for (const [method, call] of [
    ["listPackages", () => api.listPackages(untitledUri)],
    ["listResources", () => api.listResources(untitledUri)],
    ["getDependencies", () => api.getDependencies(untitledUri)],
    ["resolveResource", () => api.resolveResource(untitledUri)],
  ]) {
    await expectRejects(call(), "UNSUPPORTED_SCHEME", `${method} with a non-file scheme`);
  }
  const nonRootDirectoryUri = vscode.Uri.file(path.join(folder.uri.fsPath, "skills", "alpha"));
  const nonRootFileUri = vscode.Uri.file(
    path.join(folder.uri.fsPath, "skills", "alpha", "SKILL.md"),
  );
  for (const [method, call] of [
    ["listPackages", () => api.listPackages(nonRootDirectoryUri)],
    ["listResources", () => api.listResources(nonRootDirectoryUri)],
    ["getDependencies", () => api.getDependencies(nonRootDirectoryUri)],
  ]) {
    await expectRejects(
      call(),
      "INVALID_PACKAGE",
      `${method} with a non-Project-root URI inside a Folder`,
    );
  }
  await expectRejects(
    api.listResources(nonRootFileUri),
    "INVALID_PACKAGE",
    "listResources with a file URI inside a Folder",
  );
  facts.structuredErrorCodes = ["OUTSIDE_WORKSPACE", "UNSUPPORTED_SCHEME", "INVALID_PACKAGE"];

  // --- resolveResource: listed files/directories round-trip. -----------------
  for (const resource of resources) {
    const resolved = await api.resolveResource(resource.uri);
    assert.ok(resolved, `listed resource ${resource.relativePath} must resolve`);
    assert.equal(resolved.uri.toString(), resource.uri.toString());
    assert.equal(resolved.relativePath, resource.relativePath);
    assert.equal(resolved.kind, resource.kind);
    assert.equal(resolved.isDirectory, resource.isDirectory);
    assert.equal(resolved.packageUri.toString(), packageInfo.packageUri.toString());
    assert.equal(resolved.workspaceUri.toString(), folder.uri.toString());
  }
  for (const directoryPath of [
    "skills/alpha",
    "skills/alpha/references",
    "skills/beta/references/deep",
    "lib",
    "lib/generated",
    "output",
  ]) {
    const resolved = await api.resolveResource(
      vscode.Uri.file(path.join(folder.uri.fsPath, ...directoryPath.split("/"))),
    );
    assert.ok(resolved, `listed directory ${directoryPath} must resolve`);
    assert.equal(resolved.isDirectory, true, `${directoryPath} must resolve as a directory`);
    assert.equal(resolved.kind, "Other", `${directoryPath} must resolve with kind Other`);
    assert.equal(resolved.relativePath, directoryPath);
  }
  // The skills root itself, excluded directories and unlisted directories are
  // not resources; a valid missing path is also undefined.
  for (const [label, relativePath] of [
    ["skills root", "skills"],
    ["excluded node_modules", "skills/beta/node_modules"],
    ["excluded .skill-studio", "output/.skill-studio"],
    ["excluded .git", ".git"],
    ["unlisted .vscode", ".vscode"],
  ]) {
    assert.equal(
      await api.resolveResource(
        vscode.Uri.file(path.join(folder.uri.fsPath, ...relativePath.split("/"))),
      ),
      undefined,
      `${label} must not resolve as a ResourceInfo`,
    );
  }
  const missingUri = vscode.Uri.file(
    path.join(folder.uri.fsPath, "skills", "alpha", "references", "missing.md"),
  );
  assert.equal(
    await api.resolveResource(missingUri),
    undefined,
    "a missing resource inside the workspace must resolve as undefined",
  );

  // --- links and junctions: internal/outside/unverifiable, fail closed. -----
  const internalLinkUri = vscode.Uri.file(
    path.join(folder.uri.fsPath, "skills", "alpha", "references", "linked-internal"),
  );
  const internalAliasUri = vscode.Uri.file(
    path.join(folder.uri.fsPath, "skills", "alpha", "references", "linked-internal", "guide.md"),
  );
  const externalLinkUri = vscode.Uri.file(
    path.join(folder.uri.fsPath, "skills", "beta", "scripts", "linked-external"),
  );
  const externalAliasUri = vscode.Uri.file(
    path.join(folder.uri.fsPath, "skills", "beta", "scripts", "linked-external", "secret.txt"),
  );
  const danglingLinkUri = vscode.Uri.file(
    path.join(folder.uri.fsPath, "skills", "alpha", "references", "linked-unverifiable"),
  );
  const danglingAliasUri = vscode.Uri.file(
    path.join(folder.uri.fsPath, "skills", "alpha", "references", "linked-unverifiable", "x.md"),
  );
  const linkedSkillUri = vscode.Uri.file(path.join(folder.uri.fsPath, "skills", "linked-skill"));
  await expectRejects(
    api.resolveResource(internalLinkUri),
    "NOT_READABLE",
    "resolveResource on an internal junction must be refused as NOT_READABLE",
  );
  await expectRejects(
    api.resolveResource(internalAliasUri),
    "NOT_READABLE",
    "resolveResource through an internal junction alias must be refused as NOT_READABLE",
  );
  await expectRejects(
    api.resolveResource(externalLinkUri),
    "OUTSIDE_WORKSPACE",
    "resolveResource on an external junction must be refused as OUTSIDE_WORKSPACE",
  );
  await expectRejects(
    api.resolveResource(externalAliasUri),
    "OUTSIDE_WORKSPACE",
    "resolveResource through an external junction alias must be refused as OUTSIDE_WORKSPACE",
  );
  await expectRejects(
    api.resolveResource(danglingLinkUri),
    "NOT_READABLE",
    "resolveResource on an unverifiable (dangling) junction must be refused as NOT_READABLE",
  );
  await expectRejects(
    api.resolveResource(danglingAliasUri),
    "NOT_READABLE",
    "resolveResource through an unverifiable (dangling) junction alias must be NOT_READABLE",
  );
  await expectRejects(
    api.resolveResource(linkedSkillUri),
    "OUTSIDE_WORKSPACE",
    "resolveResource on a junction pretending to be a Skill must be OUTSIDE_WORKSPACE",
  );
  facts.linkResolution = {
    internalLink: "NOT_READABLE",
    internalAlias: "NOT_READABLE",
    externalLink: "OUTSIDE_WORKSPACE",
    externalAlias: "OUTSIDE_WORKSPACE",
    danglingLink: "NOT_READABLE",
    danglingAlias: "NOT_READABLE",
    linkedSkill: "OUTSIDE_WORKSPACE",
    missingResource: "undefined",
  };

  // --- tree shape from the same service the views use.
  // The live view repaints on every published generation, so the test always
  // reads the items it is about to act on, exactly like a user clicking what
  // the tree currently shows.
  const skillsProvider = integration.skillsProvider;
  const settle = () => waitForStableGeneration(integration.service, folderKey);
  const packageRootItem = () => skillsProvider.getChildren()[0];
  const packageChildren = () => skillsProvider.getChildren(packageRootItem());
  const skillItems = () => packageChildren().filter((item) => item.payload.type === "skill");
  const firstSkillItem = () => skillItems()[0];
  const skillChildren = () => skillsProvider.getChildren(firstSkillItem());
  const referenceDirectoryItem = () => requireChild(skillChildren(), "references", "alpha");
  const referenceItems = () => skillsProvider.getChildren(referenceDirectoryItem());
  const linkItem = () => {
    const item = referenceItems().find((candidate) => candidate.payload.type === "link");
    assert.ok(item, "the references directory must contain the diagnostic link node");
    return item;
  };
  const danglingLinkItem = () =>
    requireChild(referenceItems(), "linked-unverifiable", "references");

  await settle();
  assert.equal(skillsProvider.getChildren().length, 1);
  assert.equal(packageRootItem().contextValue, "projectRoot");
  assert.equal(
    packageRootItem().collapsibleState,
    vscode.TreeItemCollapsibleState.Expanded,
    "a single-root workspace must expand the Project root",
  );
  const projectLabels = labelsOf(packageChildren());
  assert.deepEqual(
    projectLabels,
    ["alpha", "beta", "lib", "output", "linked-skill"],
    "Project children must be the two Skills, the lib/output directory resources and the package-root link",
  );
  // Alpha's real directory hierarchy (no synthetic "Other" grouping).
  const alphaLabels = labelsOf(skillChildren());
  assert.deepEqual(alphaLabels, ["SKILL.md", "other", "references", "schemas", "scripts", "tests"]);
  assert.equal(alphaLabels.includes("Other"), false, "the synthetic Other group must be gone");
  const alphaChildren = skillChildren();
  assert.equal(
    firstSkillItem().contextValue,
    "skillPackage",
    "a READY Skill node must use the exact skillPackage context value",
  );
  assert.ok(firstSkillItem().resourceUri, "a Skill node must expose a TreeItem.resourceUri");
  assert.equal(
    path.relative(
      path.join(fs.realpathSync.native(folder.uri.fsPath), "skills", "alpha"),
      firstSkillItem().resourceUri.fsPath,
    ),
    "",
    "the READY Skill resourceUri must be the real Skill directory",
  );
  const resolvedSkillDirectory = await api.resolveResource(firstSkillItem().resourceUri);
  assert.equal(resolvedSkillDirectory?.isDirectory, true);
  assert.equal(resolvedSkillDirectory?.kind, "Other");
  assert.equal(resolvedSkillDirectory?.relativePath, "skills/alpha");
  assert.equal(resolvedSkillDirectory?.packageUri.toString(), folder.uri.toString());
  assert.equal(
    requireChild(alphaChildren, "SKILL.md", "alpha").contextValue,
    "packageResourceFile",
    "SKILL.md is an ordinary openable package resource file",
  );
  for (const label of ["other", "references", "schemas", "scripts", "tests"]) {
    const item = requireChild(alphaChildren, label, "alpha");
    assert.equal(item.payload.type, "resource", `${label} must be a resource node`);
    assert.equal(item.payload.isDirectory, true, `${label} must be a directory resource`);
    assert.equal(
      item.contextValue,
      "packageDirectory",
      `${label} must use the directory context value`,
    );
    assert.equal(
      item.collapsibleState,
      vscode.TreeItemCollapsibleState.Collapsed,
      `${label} must be expandable`,
    );
  }
  // References directory: real file plus diagnostic link nodes attached to it.
  assert.deepEqual(
    labelsOf(referenceItems()),
    ["guide.md", "linked-internal", "linked-unverifiable"],
    "links must attach to the closest rendered directory",
  );
  assert.equal(linkItem().contextValue, "diagnosticLink");
  assert.equal(requireChild(referenceItems(), "guide.md", "references").payload.type, "resource");
  assert.deepEqual(
    labelsOf(skillsProvider.getChildren(requireChild(alphaChildren, "other", "alpha"))),
    ["deep.proto", "notes.txt"],
  );
  assert.deepEqual(
    labelsOf(skillsProvider.getChildren(requireChild(alphaChildren, "tests", "alpha"))),
    ["test_alpha.py"],
  );
  assert.deepEqual(
    labelsOf(skillsProvider.getChildren(requireChild(alphaChildren, "scripts", "alpha"))),
    ["run.py"],
  );
  assert.deepEqual(
    labelsOf(skillsProvider.getChildren(requireChild(alphaChildren, "schemas", "alpha"))),
    ["alpha.schema.json"],
  );
  // Beta's hierarchy, including the external link under beta/scripts.
  const betaItem = requireChild(packageChildren(), "beta", "Project");
  const betaChildren = skillsProvider.getChildren(betaItem);
  assert.deepEqual(labelsOf(betaChildren), [
    "SKILL.md",
    "references",
    "schemas",
    "scripts",
    "tests",
  ]);
  const betaReferences = requireChild(betaChildren, "references", "beta");
  assert.deepEqual(labelsOf(skillsProvider.getChildren(betaReferences)), ["deep", "notes.proto"]);
  assert.deepEqual(
    labelsOf(
      skillsProvider.getChildren(
        requireChild(skillsProvider.getChildren(betaReferences), "deep", "beta references"),
      ),
    ),
    ["inner.md"],
  );
  assert.deepEqual(
    labelsOf(skillsProvider.getChildren(requireChild(betaChildren, "tests", "beta"))),
    ["test_beta.py"],
  );
  const betaSchemas = requireChild(betaChildren, "schemas", "beta");
  const betaNested = requireChild(
    skillsProvider.getChildren(betaSchemas),
    "nested",
    "beta schemas",
  );
  assert.deepEqual(labelsOf(skillsProvider.getChildren(betaNested)), ["schema.json"]);
  const betaScripts = requireChild(betaChildren, "scripts", "beta");
  assert.deepEqual(labelsOf(skillsProvider.getChildren(betaScripts)), [
    "nested",
    "linked-external",
  ]);
  // Project lib/output are resource directory nodes with nested directories.
  const libItem = requireChild(packageChildren(), "lib", "Project");
  const outputItem = requireChild(packageChildren(), "output", "Project");
  for (const [label, item] of [
    ["lib", libItem],
    ["output", outputItem],
  ]) {
    assert.equal(item.payload.type, "resource", `${label} must be a resource node`);
    assert.equal(item.payload.isDirectory, true, `${label} must be a directory resource`);
    assert.equal(item.contextValue, "packageDirectory");
    assert.equal(item.collapsibleState, vscode.TreeItemCollapsibleState.Collapsed);
  }
  assert.deepEqual(labelsOf(skillsProvider.getChildren(libItem)), ["generated", "project_util.py"]);
  assert.deepEqual(
    labelsOf(
      skillsProvider.getChildren(
        requireChild(skillsProvider.getChildren(libItem), "generated", "lib"),
      ),
    ),
    ["thing.proto"],
  );
  assert.deepEqual(labelsOf(skillsProvider.getChildren(outputItem)), ["report.json"]);
  // linked-skill stays a Project-level diagnostic link, not a resource/Skill.
  const linkedSkillItem = requireChild(packageChildren(), "linked-skill", "Project");
  assert.equal(linkedSkillItem.payload.type, "link");
  assert.equal(linkedSkillItem.contextValue, "diagnosticLink");
  facts.treeShape = {
    projectChildren: projectLabels.length,
    alphaChildren: alphaLabels.length,
    betaChildren: labelsOf(betaChildren).length,
    referencesChildren: labelsOf(referenceItems()).length,
  };

  // A diagnostic link may never be opened, revealed or copied.
  for (const linkNode of [linkItem(), danglingLinkItem(), linkedSkillItem]) {
    for (const command of [
      "skillPackageExplorer.open",
      "skillPackageExplorer.reveal",
      "skillPackageExplorer.copyRelativePath",
    ]) {
      const before = vscode.window.activeTextEditor?.document.uri.fsPath;
      const result = await vscode.commands.executeCommand(command, linkNode);
      assert.equal(
        vscode.window.activeTextEditor?.document.uri.fsPath,
        before,
        `${command} must be refused for a diagnostic link`,
      );
      if (command === "skillPackageExplorer.copyRelativePath") {
        assert.equal(result, undefined, "Copy Relative Path must not copy a diagnostic link");
      }
    }
  }

  // --- A1-AT-04: real native navigation on a file resource.
  const editorTarget = byPath.get("skills/alpha/references/guide.md");
  assert.ok(editorTarget, "the navigation target resource must exist");
  await settle();
  const guideItem = requireChild(referenceItems(), "guide.md", "references");
  await vscode.commands.executeCommand("skillPackageExplorer.open", guideItem);
  await waitFor(
    () => vscode.window.activeTextEditor?.document.uri.fsPath === editorTarget.uri.fsPath,
    15000,
    "the resource to open in the native editor",
  );
  assert.equal(
    vscode.window.activeTextEditor?.document.uri.fsPath,
    editorTarget.uri.fsPath,
    "Open must use the native editor with the real file",
  );
  facts.openedResource = editorTarget.relativePath;

  // resolveResource() must map a listed resource URI back to its identity.
  const resolvedTarget = await api.resolveResource(editorTarget.uri);
  assert.ok(resolvedTarget, "resolveResource must resolve a listed resource");
  assert.equal(resolvedTarget.kind, "Reference");
  assert.equal(resolvedTarget.relativePath, "skills/alpha/references/guide.md");
  assert.equal(resolvedTarget.isDirectory, false);
  assert.equal(resolvedTarget.packageUri.toString(), folder.uri.toString());
  facts.resolvedResource = resolvedTarget.relativePath;

  // --- directory nodes only expand/reveal/copy; they never Open a document.
  await settle();
  const guidesEditorPath = vscode.window.activeTextEditor?.document.uri.fsPath;
  const freshAlphaChildren = skillChildren();
  const directoryTargets = [
    [
      "references",
      requireChild(freshAlphaChildren, "references", "alpha"),
      "skills/alpha/references",
    ],
    ["lib", requireChild(packageChildren(), "lib", "Project"), "lib"],
    ["output", requireChild(packageChildren(), "output", "Project"), "output"],
    [
      "generated",
      requireChild(
        skillsProvider.getChildren(requireChild(packageChildren(), "lib", "Project")),
        "generated",
        "lib",
      ),
      "lib/generated",
    ],
  ];
  for (const [label, directoryItem, relativePath] of directoryTargets) {
    await vscode.commands.executeCommand("skillPackageExplorer.open", directoryItem);
    assert.equal(
      vscode.window.activeTextEditor?.document.uri.fsPath,
      guidesEditorPath,
      `Open on directory node ${label} must not replace the active editor`,
    );
    const copiedDirectory = await vscode.commands.executeCommand(
      "skillPackageExplorer.copyRelativePath",
      directoryItem,
    );
    assert.equal(
      copiedDirectory,
      relativePath,
      `Copy Relative Path on directory node ${label} must return its workspace-relative path`,
    );
    await vscode.commands.executeCommand("skillPackageExplorer.reveal", directoryItem);
  }
  // A Skill node also only expands; it never opens a document.
  await vscode.commands.executeCommand("skillPackageExplorer.open", firstSkillItem());
  assert.equal(
    vscode.window.activeTextEditor?.document.uri.fsPath,
    guidesEditorPath,
    "a Skill node must not replace the active editor",
  );

  // Reveal / Copy Relative Path on a real file.
  await vscode.commands.executeCommand("skillPackageExplorer.reveal", guideItem);
  const copied = await vscode.commands.executeCommand(
    "skillPackageExplorer.copyRelativePath",
    guideItem,
  );
  assert.equal(
    copied,
    "skills/alpha/references/guide.md",
    "Copy Relative Path must copy the workspace-folder relative path",
  );
  facts.copiedRelativePath = copied;
  // The OS clipboard is shared with the interactive desktop, so it is recorded
  // as evidence instead of being asserted on.
  try {
    facts.systemClipboardMatches = (await vscode.env.clipboard.readText()) === copied;
  } catch {
    facts.systemClipboardMatches = "unreadable";
  }

  // Inspect must go through the OutputChannel.
  const channel = integration.channel;
  assert.equal(channel.name, "SKILL Package Explorer");
  const captured = [];
  const originalAppendLine = channel.appendLine.bind(channel);
  channel.appendLine = (line) => {
    captured.push(String(line));
    originalAppendLine(line);
  };
  try {
    await vscode.commands.executeCommand("skillPackageExplorer.inspectSkill", firstSkillItem());
    await vscode.commands.executeCommand("skillPackageExplorer.inspectSkill", linkItem());
    await vscode.commands.executeCommand("skillPackageExplorer.inspectSkill", danglingLinkItem());
  } finally {
    channel.appendLine = originalAppendLine;
  }
  assert.ok(
    captured.some((line) => line.includes("Skill inspection")),
    "Inspect Skill must write to the OutputChannel",
  );
  assert.ok(
    captured.some((line) => line.includes("Link diagnostic")),
    "Inspect on a link must write the link diagnostic",
  );
  assert.ok(
    captured.some((line) => line.includes("NOT_READABLE")),
    "the link diagnostic must report the structured link code",
  );
  assert.ok(
    captured.every((line) => !line.includes("https://") && !line.includes("token")),
    "inspection output must not leak credentials or remote URLs",
  );
  facts.inspectedLines = captured.length;

  // --- A1-AT-06: a node captured before a refresh must not act afterwards.
  // `scriptItem` points at a file that is NOT the active editor, so a successful
  // open would be observable. After the refresh the same node must be refused.
  await settle();
  const freshScriptsGroup = requireChild(skillChildren(), "scripts", "alpha");
  const scriptItem = requireChild(
    skillsProvider.getChildren(freshScriptsGroup),
    "run.py",
    "scripts",
  );
  const scriptPath = byPath.get("skills/alpha/scripts/run.py")?.uri.fsPath;
  assert.ok(scriptPath);
  const editorBeforeRefresh = vscode.window.activeTextEditor?.document.uri.fsPath;
  const generationBefore = integration.service.getSnapshot(folderKey)?.generation ?? 0;
  await vscode.commands.executeCommand("skillPackageExplorer.refresh");
  await waitFor(
    () => (integration.service.getSnapshot(folderKey)?.generation ?? 0) > generationBefore,
    15000,
    "the refresh to publish a newer generation",
  );
  await vscode.commands.executeCommand("skillPackageExplorer.open", scriptItem);
  assert.equal(
    vscode.window.activeTextEditor?.document.uri.fsPath,
    editorBeforeRefresh,
    "a stale node must not open its file after a refresh",
  );
  // The fresh node of the same resource still works.
  const freshScriptItem = requireChild(
    skillsProvider.getChildren(requireChild(skillChildren(), "scripts", "alpha")),
    "run.py",
    "scripts",
  );
  await vscode.commands.executeCommand("skillPackageExplorer.open", freshScriptItem);
  await waitFor(
    () => vscode.window.activeTextEditor?.document.uri.fsPath === scriptPath,
    15000,
    "the refreshed node to open its file",
  );
  facts.staleNodeRefused = true;

  // --- A1-AT-09 (partial): the extension exposes no mutating API surface.
  const mutatingNames = Object.keys(api).filter((name) =>
    /create|write|update|remove|delete|add|import|install|download/i.test(name),
  );
  assert.deepEqual(mutatingNames, [], "API v1 must expose no mutating method");
  facts.apiSurface = Object.keys(api).sort();

  // A1 must stay usable with no dependency on A2/B/C.
  const otherStudioExtensions = vscode.extensions.all.filter(
    (candidate) =>
      candidate.id !== EXTENSION_ID &&
      /skill-studio|skill-package|skill-python|dsh/.test(candidate.id),
  );
  facts.otherStudioExtensions = otherStudioExtensions.map((candidate) => candidate.id);

  const workspaceSnapshot = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
  assert.ok(workspaceSnapshot);
  facts.workspace = "<fixture-workspace>";
  facts.assertions = getAssertionCount();

  // Emit the facts for the runner through a dedicated channel of the report file.
  const out = process.env.PACKAGE_EXPLORER_FACTS_OUT;
  if (out) {
    fs.writeFileSync(out, `${JSON.stringify(facts, null, 2)}\n`, "utf8");
  }
  return facts;
};

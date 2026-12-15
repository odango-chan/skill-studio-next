// Real Extension Host acceptance: single-root Package, resource classification,
// native navigation, OutputChannel inspection, stale-node refusal, diagnostic
// links and read-only behaviour.
//
// Run by scripts/package-explorer/run-host-acceptance.mjs after installing the
// packed VSIX into an isolated profile. The workspace is a writable copy of the
// root-a fixture with internal and external junctions added by the runner.
const {
  COMMANDS,
  EXTENSION_ID,
  activateExplorer,
  assert,
  expectErrorCode,
  fs,
  path,
  vscode,
  waitFor,
  waitForStableGeneration,
} = require("./helpers.cjs");

const EXPECTED_RESOURCE_COUNT = 16;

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
  const folder = workspaceFolders[0];
  const packages = await api.listPackages();
  assert.equal(packages.length, 1, "one workspace folder must produce exactly one PackageInfo");
  const packageInfo = packages[0];
  assert.equal(packageInfo.packageUri.toString(), folder.uri.toString());
  assert.equal(packageInfo.workspaceUri.toString(), folder.uri.toString());
  assert.equal(packageInfo.displayName, folder.name);
  assert.equal(packageInfo.status, "READY");
  assert.equal(packageInfo.discovery, "skills-root");
  assert.equal(packageInfo.diagnosticCode, null);
  assert.equal(packageInfo.diagnosticMessage, null);
  assert.ok(packageInfo.skillsRootUri, "a skills-root Package must expose its root URI");
  facts.package = {
    status: packageInfo.status,
    discovery: packageInfo.discovery,
    displayName: packageInfo.displayName,
    diagnosticCode: packageInfo.diagnosticCode,
    diagnosticMessage: packageInfo.diagnosticMessage,
  };

  const resources = await api.listResources(packageInfo.packageUri);
  assert.equal(resources.length, EXPECTED_RESOURCE_COUNT);
  const byPath = new Map(resources.map((resource) => [resource.relativePath, resource]));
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
  for (const resource of resources) {
    assert.equal(resource.isDirectory, false, "file resources must not be directories");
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
  }
  const kindCounts = {};
  for (const resource of resources)
    kindCounts[resource.kind] = (kindCounts[resource.kind] ?? 0) + 1;
  assert.deepEqual(kindCounts, {
    SkillEntry: 2,
    Reference: 2,
    Script: 2,
    Schema: 4,
    Other: 6,
  });
  facts.resourceKinds = kindCounts;

  // --- A1-AT-08: no declarations is an empty DependencyInfo list.
  const dependencies = await api.getDependencies(packageInfo.packageUri);
  assert.deepEqual(dependencies, []);
  facts.emptyDependencyCount = dependencies.length;

  // --- A1-AT-08: structured errors use `code` only.
  let outsideError;
  try {
    await api.getDependencies(
      vscode.Uri.file(path.join(path.dirname(folder.uri.fsPath), "elsewhere")),
    );
  } catch (error) {
    outsideError = error;
  }
  expectErrorCode(outsideError, "OUTSIDE_WORKSPACE", "getDependencies with a non-folder URI");
  assert.equal(outsideError instanceof Error, true);

  let schemeError;
  try {
    await api.resolveResource(vscode.Uri.parse("untitled:scratch"));
  } catch (error) {
    schemeError = error;
  }
  expectErrorCode(schemeError, "UNSUPPORTED_SCHEME", "resolveResource with a non-file scheme");
  facts.structuredErrorCodes = [outsideError.code, schemeError.code];

  // --- links and junctions: fail closed, never resolved as a ResourceInfo.
  const internalLinkUri = vscode.Uri.file(
    path.join(folder.uri.fsPath, "skills", "alpha", "references", "linked-internal"),
  );
  const externalLinkUri = vscode.Uri.file(
    path.join(folder.uri.fsPath, "skills", "beta", "scripts", "linked-external"),
  );
  const internalAliasUri = vscode.Uri.file(
    path.join(folder.uri.fsPath, "skills", "alpha", "references", "linked-internal", "guide.md"),
  );
  const externalAliasUri = vscode.Uri.file(
    path.join(folder.uri.fsPath, "skills", "beta", "scripts", "linked-external", "secret.txt"),
  );
  assert.equal(
    await api.resolveResource(internalLinkUri),
    undefined,
    "an internal junction alias must not resolve as a resource",
  );
  assert.equal(
    await api.resolveResource(externalLinkUri),
    undefined,
    "an external junction alias must not resolve as a resource",
  );
  assert.equal(
    await api.resolveResource(internalAliasUri),
    undefined,
    "an internal symlink alias must not access a legitimate resource",
  );
  assert.equal(
    await api.resolveResource(externalAliasUri),
    undefined,
    "an external symlink must not resolve a file outside the workspace",
  );
  const missingUri = vscode.Uri.file(
    path.join(folder.uri.fsPath, "skills", "alpha", "references", "missing.md"),
  );
  assert.equal(
    await api.resolveResource(missingUri),
    undefined,
    "a missing resource inside the workspace must resolve as undefined",
  );
  facts.linkResolution = {
    internalLink: "undefined",
    externalLink: "undefined",
    internalAlias: "undefined",
    externalAlias: "undefined",
    missingResource: "undefined",
  };

  // --- tree shape from the same service the views use.
  // The live view repaints on every published generation, so the test always
  // reads the items it is about to act on, exactly like a user clicking what
  // the tree currently shows.
  const skillsProvider = integration.skillsProvider;
  const folderKey = folder.uri.toString();
  const settle = () => waitForStableGeneration(integration.service, folderKey);
  const packageRootItem = () => skillsProvider.getChildren()[0];
  const packageChildren = () => skillsProvider.getChildren(packageRootItem());
  const childByLabel = (items, label) => items.find((item) => String(item.label) === label);
  const skillItems = () => packageChildren().filter((item) => item.payload.type === "skill");
  const firstSkillItem = () => skillItems()[0];
  const skillChildren = () => skillsProvider.getChildren(firstSkillItem());
  const referenceItems = () =>
    skillsProvider.getChildren(childByLabel(skillChildren(), "references"));
  const linkItem = () => skillChildren().find((item) => item.payload.type === "link");

  await settle();
  assert.equal(skillsProvider.getChildren().length, 1);
  assert.equal(
    packageRootItem().collapsibleState,
    vscode.TreeItemCollapsibleState.Expanded,
    "a single-root workspace must expand the Project root",
  );
  const labels = packageChildren().map((item) => String(item.label));
  assert.deepEqual(labels.slice(0, 2), ["alpha", "beta"]);
  assert.ok(labels.includes("lib"), "the Project lib node must be present");
  assert.ok(labels.includes("output"), "the Project output node must be present");
  assert.ok(
    packageChildren().some(
      (item) => item.payload.type === "link" && item.payload.relativePath === "skills/linked-skill",
    ),
    "a junction standing in for a Skill must appear only as a diagnostic link node",
  );
  const skillChildLabels = skillChildren().map((item) => String(item.label));
  assert.deepEqual(skillChildLabels, [
    "SKILL.md",
    "references",
    "scripts",
    "schemas",
    "Other",
    "linked-internal",
  ]);
  assert.equal(referenceItems().length, 1);
  assert.equal(
    skillsProvider.getChildren(childByLabel(skillChildren(), "Other")).length,
    2,
    "the Other group must hold notes.txt and tests/test_alpha.py",
  );
  assert.equal(linkItem().contextValue, "skillPackageExplorer.link");
  facts.treeShape = { projectChildren: labels.length, skillChildren: skillChildLabels.length };

  // A diagnostic link may never be opened, revealed or copied.
  for (const command of [
    "skillPackageExplorer.open",
    "skillPackageExplorer.reveal",
    "skillPackageExplorer.copyRelativePath",
  ]) {
    const before = vscode.window.activeTextEditor?.document.uri.fsPath;
    await vscode.commands.executeCommand(command, linkItem());
    assert.equal(
      vscode.window.activeTextEditor?.document.uri.fsPath,
      before,
      `${command} must be refused for a diagnostic link`,
    );
  }

  // --- A1-AT-04: real native navigation.
  const editorTarget = byPath.get("skills/alpha/references/guide.md");
  assert.ok(editorTarget, "the navigation target resource must exist");
  await settle();
  await vscode.commands.executeCommand("skillPackageExplorer.open", referenceItems()[0]);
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
  // The raw path is checked component by component below the physical Workspace
  // root; ownership tolerates the 8.3 short path of the opened folder without
  // canonicalizing the target itself.
  const resolvedTarget = await api.resolveResource(editorTarget.uri);
  assert.ok(resolvedTarget, "resolveResource must resolve a listed resource");
  assert.equal(resolvedTarget.kind, "Reference");
  assert.equal(resolvedTarget.relativePath, "skills/alpha/references/guide.md");
  assert.equal(resolvedTarget.packageUri.toString(), folder.uri.toString());
  facts.resolvedResource = resolvedTarget.relativePath;

  // A directory-like node only expands: it must not call showTextDocument.
  await vscode.commands.executeCommand("skillPackageExplorer.open", firstSkillItem());
  assert.equal(
    vscode.window.activeTextEditor?.document.uri.fsPath,
    editorTarget.uri.fsPath,
    "a Skill node must not replace the active editor",
  );

  await settle();
  await vscode.commands.executeCommand("skillPackageExplorer.reveal", referenceItems()[0]);
  const copied = await vscode.commands.executeCommand(
    "skillPackageExplorer.copyRelativePath",
    referenceItems()[0],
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
    await vscode.commands.executeCommand(
      "skillPackageExplorer.inspectDependency",
      firstSkillItem(),
    );
    await vscode.commands.executeCommand("skillPackageExplorer.inspectSkill", linkItem());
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
    captured.every((line) => !line.includes("https://") && !line.includes("token")),
    "inspection output must not leak credentials or remote URLs",
  );
  facts.inspectedLines = captured.length;

  // --- A1-AT-06: a node captured before a refresh must not act afterwards.
  // `scriptItem` points at a file that is NOT the active editor, so a successful
  // open would be observable. After the refresh the same node must be refused.
  await settle();
  const scriptsGroup = () => childByLabel(skillChildren(), "scripts");
  assert.ok(scriptsGroup(), "the scripts group must exist");
  const scriptItem = skillsProvider.getChildren(scriptsGroup())[0];
  assert.ok(scriptItem, "the script resource item must exist");
  const scriptPath = byPath.get("skills/alpha/scripts/run.py")?.uri.fsPath;
  assert.ok(scriptPath);

  const generationBefore = integration.service.getSnapshot(folder.uri.toString())?.generation ?? 0;
  await vscode.commands.executeCommand("skillPackageExplorer.refresh");
  await waitFor(
    () =>
      (integration.service.getSnapshot(folder.uri.toString())?.generation ?? 0) > generationBefore,
    15000,
    "the refresh to publish a newer generation",
  );
  await vscode.commands.executeCommand("skillPackageExplorer.open", scriptItem);
  assert.notEqual(
    vscode.window.activeTextEditor?.document.uri.fsPath,
    scriptPath,
    "a stale node must not open its file after a refresh",
  );
  assert.equal(
    vscode.window.activeTextEditor?.document.uri.fsPath,
    editorTarget.uri.fsPath,
    "the previously opened editor must stay unchanged",
  );
  // The fresh node of the same resource still works.
  const freshScriptItem = skillsProvider.getChildren(scriptsGroup())[0];
  assert.ok(freshScriptItem);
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

  // Emit the facts for the runner through a dedicated channel of the report file.
  const out = process.env.PACKAGE_EXPLORER_FACTS_OUT;
  if (out) {
    fs.writeFileSync(out, `${JSON.stringify(facts, null, 2)}\n`, "utf8");
  }
  return facts;
};

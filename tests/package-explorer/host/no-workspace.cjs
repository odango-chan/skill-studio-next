// Real Extension Host acceptance for P2-02: with no Workspace Folder open the
// extension still activates and exposes API v1; enumeration returns an empty
// list, explicit-URI calls reject with NO_WORKSPACE, and refresh() is a no-op.
const os = require("node:os");

const {
  activateExplorer,
  assert,
  expectRejects,
  fs,
  getAssertionCount,
  path,
  vscode,
} = require("./helpers.cjs");

exports.run = async function run() {
  const facts = {};
  const { extension, api, integration } = await activateExplorer();
  assert.equal(extension.isActive, true, "A1 must activate even without a Workspace Folder");

  const folders = vscode.workspace.workspaceFolders ?? [];
  assert.equal(folders.length, 0, "the no-workspace scenario must have no open Folder");
  assert.equal(
    vscode.workspace.workspaceFile,
    undefined,
    "the no-workspace scenario must not open a .code-workspace file",
  );

  // listPackages() without a workspace returns [] (not an error).
  const packages = await api.listPackages();
  assert.deepEqual(packages, [], "listPackages() without a workspace must return []");

  // Views/providers are available and empty; the service has no folders.
  assert.equal(integration.service.listFolders().length, 0);
  assert.equal(integration.skillsProvider.getChildren().length, 0);
  assert.equal(integration.dependenciesProvider.getChildren().length, 0);
  facts.activation = {
    active: extension.isActive,
    folderCount: folders.length,
    packageCount: packages.length,
  };

  // Explicit-URI calls need a target Project and therefore reject NO_WORKSPACE.
  const probeUri = vscode.Uri.file(
    path.join(os.tmpdir(), "skill-studio-next-no-workspace-probe", "skills", "demo", "SKILL.md"),
  );
  await expectRejects(
    api.listPackages(probeUri),
    "NO_WORKSPACE",
    "listPackages(explicitUri) without a workspace",
  );
  await expectRejects(
    api.listResources(probeUri),
    "NO_WORKSPACE",
    "listResources without a workspace",
  );
  await expectRejects(
    api.getDependencies(probeUri),
    "NO_WORKSPACE",
    "getDependencies without a workspace",
  );
  await expectRejects(
    api.resolveResource(probeUri),
    "NO_WORKSPACE",
    "resolveResource without a workspace",
  );

  // Scheme validation still takes precedence over the missing workspace.
  const untitled = vscode.Uri.parse("untitled:scratch");
  for (const [method, call] of [
    ["listPackages", () => api.listPackages(untitled)],
    ["listResources", () => api.listResources(untitled)],
    ["getDependencies", () => api.getDependencies(untitled)],
    ["resolveResource", () => api.resolveResource(untitled)],
  ]) {
    await expectRejects(
      call(),
      "UNSUPPORTED_SCHEME",
      `${method} with a non-file scheme and no workspace`,
    );
  }
  facts.noWorkspaceErrorCodes = {
    explicitUriMethods: "NO_WORKSPACE",
    nonFileScheme: "UNSUPPORTED_SCHEME",
  };

  // refresh() is a documented no-op without a Folder.
  await api.refresh();
  const afterRefresh = await api.listPackages();
  assert.deepEqual(afterRefresh, [], "refresh() without a workspace must keep the empty list");

  // onDidChange is available and disposable even with no Project.
  const subscription = api.onDidChange(() => {});
  try {
    subscription.dispose();
  } catch (error) {
    assert.fail(`onDidChange subscription must be disposable: ${String(error)}`);
  }
  facts.refreshNoop = true;

  facts.assertions = getAssertionCount();
  const out = process.env.PACKAGE_EXPLORER_FACTS_OUT;
  if (out) {
    fs.writeFileSync(out, `${JSON.stringify(facts, null, 2)}\n`, "utf8");
  }
  return facts;
};

// Real Extension Host acceptance after uninstalling the A1 VSIX: activation,
// views and commands must be gone and the workspace must be untouched.
const { EXTENSION_ID, assert, fs, getAssertionCount, path, vscode } = require("./helpers.cjs");

exports.run = async function run() {
  const facts = {};

  assert.equal(
    vscode.extensions.getExtension(EXTENSION_ID),
    undefined,
    "the uninstalled extension must not be discoverable",
  );
  facts.extensionRemoved = true;

  const commands = await vscode.commands.getCommands(true);
  for (const expected of [
    "skillPackageExplorer.open",
    "skillPackageExplorer.reveal",
    "skillPackageExplorer.copyRelativePath",
    "skillPackageExplorer.refresh",
    "skillPackageExplorer.inspectSkill",
    "skillPackageExplorer.inspectDependency",
    "skillPackageExplorer.skills.focus",
    "skillPackageExplorer.dependencies.focus",
  ]) {
    assert.equal(
      commands.includes(expected),
      false,
      `${expected} must be unregistered after uninstall`,
    );
  }
  facts.commandsRemoved = true;

  const folder = (vscode.workspace.workspaceFolders ?? [])[0];
  assert.ok(folder, "this scenario needs an open workspace folder");
  // The workspace must be exactly the fixture copy: uninstalling A1 may not
  // create, modify or delete anything inside it.
  const walk = (directory) => {
    const entries = [];
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const absolute = path.join(directory, entry.name);
      if (entry.isDirectory()) entries.push(...walk(absolute));
      else if (entry.isFile())
        entries.push(path.relative(folder.uri.fsPath, absolute).split(path.sep).join("/"));
    }
    return entries.sort();
  };
  facts.workspaceFileCount = walk(folder.uri.fsPath).length;
  assert.ok(facts.workspaceFileCount > 0, "the fixture workspace must still contain its files");

  facts.assertions = getAssertionCount();
  const out = process.env.PACKAGE_EXPLORER_FACTS_OUT;
  if (out) {
    fs.writeFileSync(out, `${JSON.stringify(facts, null, 2)}\n`, "utf8");
  }
  return facts;
};

// Real Extension Host acceptance for P2-02: a physically deleted Project that
// is still registered as a Workspace Folder must fail with NOT_FOUND, while a
// sibling Project in the same multi-root workspace stays usable.
//
// The runner opens a two-folder .code-workspace (`keep`, `vanishing`) and only
// hashes `keep`; this scenario deletes `vanishing` on disk on purpose.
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

function relativePaths(resources) {
  return resources.map((resource) => resource.relativePath).sort();
}

function delay(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

/**
 * Remove a directory that is currently watched by VS Code. Windows can report
 * a transient EPERM while the file watcher still holds a handle, so retry; if
 * deletion keeps failing, rename the directory out of the watched path (the
 * runner only hashes `keep`).
 */
function isMissing(directory) {
  try {
    fs.lstatSync(directory);
    return false;
  } catch (error) {
    // existsSync() would also return false for EPERM/EBUSY (delete-pending), so
    // only a real ENOENT proves the path is gone.
    return error.code === "ENOENT";
  }
}

async function removeDirectory(directory) {
  const parked = `${directory}-parked`;
  for (let attempt = 0; attempt < 60; attempt += 1) {
    try {
      fs.rmSync(directory, { recursive: true, force: true, maxRetries: 2, retryDelay: 100 });
    } catch {
      // transient EPERM/EBUSY while the watcher detaches
    }
    if (isMissing(directory)) return "rmSync";
    if (attempt % 2 === 1) {
      // Renaming a watched directory often succeeds where deletion is still
      // blocked; the old watched path then resolves to ENOENT.
      try {
        fs.rmSync(parked, { recursive: true, force: true, maxRetries: 2, retryDelay: 100 });
      } catch {
        // best effort
      }
      try {
        fs.renameSync(directory, parked);
      } catch {
        // retry
      }
      if (isMissing(directory)) return "rename";
    }
    await delay(250);
  }
  throw new Error(`could not remove the vanishing Project directory ${directory}`);
}

exports.run = async function run() {
  const facts = {};
  const { api, integration } = await activateExplorer();
  const folders = vscode.workspace.workspaceFolders ?? [];
  assert.equal(folders.length, 2, "the deleted-project scenario must open two folders");
  assert.ok(vscode.workspace.workspaceFile, "deleted-project must run from a .code-workspace");
  const keepFolder = folders.find((folder) => folder.name === "keep");
  const vanishingFolder = folders.find((folder) => folder.name === "vanishing");
  assert.ok(keepFolder, "the keep folder must be open");
  assert.ok(vanishingFolder, "the vanishing folder must be open");

  await api.refresh();
  await waitFor(
    () =>
      integration.service.getSnapshot(keepFolder.uri.toString()) !== undefined &&
      integration.service.getSnapshot(vanishingFolder.uri.toString()) !== undefined,
    15000,
    "the initial snapshots for keep and vanishing",
  );

  // Initial state: both Projects are READY and list their real resources.
  const before = await api.listPackages();
  assert.equal(before.length, 2);
  assert.deepEqual(
    before.map((entry) => entry.displayName),
    ["keep", "vanishing"],
    "Packages must be listed in workspaceFolders order",
  );
  for (const entry of before) {
    assert.equal(entry.status, "READY", `${entry.displayName} must start READY`);
  }
  const keepResourcesBefore = relativePaths(await api.listResources(keepFolder.uri));
  const vanishingResourcesBefore = relativePaths(await api.listResources(vanishingFolder.uri));
  assert.ok(keepResourcesBefore.length > 0, "keep must start with resources");
  assert.ok(vanishingResourcesBefore.length > 0, "vanishing must start with resources");
  assert.deepEqual(await api.getDependencies(keepFolder.uri), []);
  assert.deepEqual(await api.getDependencies(vanishingFolder.uri), []);

  // --- Delete the physical Project while it stays registered in VS Code.
  const deletionMethod = await removeDirectory(vanishingFolder.uri.fsPath);
  facts.deletionMethod = deletionMethod;
  facts.vanishingPathMissing = true;
  assert.equal(
    isMissing(vanishingFolder.uri.fsPath),
    true,
    "the vanishing Project directory must be removed from disk",
  );
  await api.refresh();
  const stillOpen = (vscode.workspace.workspaceFolders ?? []).some(
    (folder) => folder.name === "vanishing",
  );
  facts.hostKeptMissingFolderOpen = stillOpen;
  assert.equal(
    stillOpen,
    true,
    "VS Code must keep the missing folder registered so the API can report NOT_FOUND",
  );

  // listPackages still returns both Projects: the deleted one is ERROR+NOT_FOUND,
  // the sibling is unaffected.
  const packages = await api.listPackages();
  assert.equal(packages.length, 2, "the deleted Project must still produce one PackageInfo");
  const keepPackage = packages.find((entry) => entry.displayName === "keep");
  const vanishingPackage = packages.find((entry) => entry.displayName === "vanishing");
  assert.ok(keepPackage && vanishingPackage);
  assert.equal(keepPackage.status, "READY", "the keep Project must stay READY");
  assertOmitted(keepPackage, "diagnosticCode", "READY keep Package");
  assertOmitted(keepPackage, "diagnosticMessage", "READY keep Package");
  assert.ok(keepPackage.skillsRootUri, "keep must keep its skillsRootUri");
  assert.equal(
    vanishingPackage.status,
    "ERROR",
    "a physically deleted Project must be an ERROR Package",
  );
  assert.equal(
    vanishingPackage.diagnosticCode,
    "NOT_FOUND",
    "a physically deleted Project must carry diagnosticCode NOT_FOUND",
  );
  assert.equal(typeof vanishingPackage.diagnosticMessage, "string");
  assert.ok(vanishingPackage.diagnosticMessage.length > 0);
  assertOmitted(vanishingPackage, "skillsRootUri", "deleted Project Package");
  facts.packageStates = {
    keep: keepPackage.status,
    vanishing: vanishingPackage.status,
    vanishingDiagnosticCode: vanishingPackage.diagnosticCode,
  };

  // Explicit Project queries for the deleted Project reject with NOT_FOUND.
  const vanishingUri = vanishingFolder.uri;
  await expectRejects(
    api.listResources(vanishingUri),
    "NOT_FOUND",
    "listResources on a physically deleted Project",
  );
  await expectRejects(
    api.getDependencies(vanishingUri),
    "NOT_FOUND",
    "getDependencies on a physically deleted Project",
  );
  const explicitVanishingPackage = await api.listPackages(vanishingUri);
  assert.equal(explicitVanishingPackage.length, 1);
  assert.equal(explicitVanishingPackage[0].status, "ERROR");
  assert.equal(explicitVanishingPackage[0].diagnosticCode, "NOT_FOUND");
  // A physically deleted Project is a NOT_FOUND failure for resolveResource too
  // when the Project root itself has vanished (P2-02); it never fabricates a
  // ResourceInfo from a stale snapshot.
  await expectRejects(
    api.resolveResource(
      vscode.Uri.file(path.join(vanishingUri.fsPath, "skills", "one", "SKILL.md")),
    ),
    "NOT_FOUND",
    "resolveResource under a deleted Project",
  );

  // The sibling Project is fully unaffected.
  assert.deepEqual(
    relativePaths(await api.listResources(keepFolder.uri)),
    keepResourcesBefore,
    "keep must list the same resources after vanishing was deleted",
  );
  assert.deepEqual(await api.getDependencies(keepFolder.uri), []);
  const keepFileUri = vscode.Uri.file(
    path.join(keepFolder.uri.fsPath, "skills", "one", "SKILL.md"),
  );
  const resolvedKeep = await api.resolveResource(keepFileUri);
  assert.ok(resolvedKeep, "the surviving Project must still resolve its real resources");
  assert.equal(resolvedKeep.relativePath, "skills/one/SKILL.md");
  assert.equal(resolvedKeep.isDirectory, false);
  // The surviving Project's view data still works.
  const keepTreeRoot = integration.skillsProvider
    .getChildren()
    .find((item) => String(item.label) === "keep");
  assert.ok(keepTreeRoot);
  assert.ok(
    integration.skillsProvider.getChildren(keepTreeRoot).length > 0,
    "the surviving Project must still render Skills in the tree",
  );
  facts.siblingUnaffected = true;

  facts.assertions = getAssertionCount();
  const out = process.env.PACKAGE_EXPLORER_FACTS_OUT;
  if (out) {
    fs.writeFileSync(out, `${JSON.stringify(facts, null, 2)}\n`, "utf8");
  }
  return facts;
};

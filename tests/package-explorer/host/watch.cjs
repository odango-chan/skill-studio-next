// Real Extension Host acceptance: direct single-folder configuration scope,
// watcher scope, 250 ms debounce, single-flight refresh, generation
// replacement, and watcher rebuild after a skillsRoot change.
//
// This scenario intentionally mutates its own workspace copy; the runner asserts
// that the only file that changed is the one this test edits.
//
// Native file-system watchers can miss a very early event right after a directory
// or configuration change (VS Code is still attaching the recursive watcher).
// Each mutation is therefore retried inside a bounded window: a watcher that is
// genuinely not working still fails, while a single missed attach does not make
// the acceptance flaky.
const {
  activateExplorer,
  assert,
  fs,
  getAssertionCount,
  path,
  vscode,
  waitFor,
  waitForStableGeneration,
} = require("./helpers.cjs");

const MUTATION_ATTEMPT_MS = 5000;
const MUTATION_TOTAL_MS = 40000;
const GLOBAL_SKILLS_ROOT_SENTINEL = "global-skills-sentinel";

function writeSkillFile(directory, name) {
  fs.mkdirSync(directory, { recursive: true });
  fs.writeFileSync(
    path.join(directory, "SKILL.md"),
    `---\nname: ${name}\ndescription: Watcher acceptance Skill ${name}.\n---\n\n# ${name}\n`,
    "utf8",
  );
}

exports.run = async function run() {
  const facts = {};
  const { api, integration } = await activateExplorer();
  const folders = vscode.workspace.workspaceFolders ?? [];
  assert.equal(folders.length, 1, "this scenario must run with a single-root workspace");
  assert.equal(
    vscode.workspace.workspaceFile,
    undefined,
    "the watch scenario must be a direct single-folder window (not a .code-workspace)",
  );
  const folder = folders[0];
  const root = folder.uri.fsPath;
  const folderKey = folder.uri.toString();
  const settingsPath = path.join(root, ".vscode", "settings.json");
  const originalSettings = fs.readFileSync(settingsPath, "utf8");
  const alternativeRoot = "alternate-skills";
  const oldRootProbe = path.join(root, "skills", "old-root-probe");

  // --- P1-05: real VS Code scope facts for a direct single-folder window.
  // On VS Code 1.150.0 the folder's .vscode/settings.json populates BOTH
  // workspaceFolderValue and workspaceValue; User/settings.json is globalValue.
  const inspectSkillsRoot = () =>
    vscode.workspace
      .getConfiguration("connectionAgent.skillStudio", folder.uri)
      .inspect("skillsRoot");
  const initialInspect = inspectSkillsRoot();
  assert.equal(
    initialInspect.workspaceFolderValue,
    "skills",
    "a direct single-folder .vscode/settings.json must be the folder value",
  );
  assert.equal(
    initialInspect.workspaceValue,
    "skills",
    "on 1.150.0 the direct single-folder value is also mirrored into workspaceValue",
  );
  assert.equal(
    initialInspect.globalValue,
    GLOBAL_SKILLS_ROOT_SENTINEL,
    "the isolated profile must carry the User-global sentinel",
  );
  const initialPackage = (await api.listPackages())[0];
  assert.equal(initialPackage?.status, "READY", "the global dependency sentinel must be ignored");
  assert.deepEqual(
    await api.getDependencies(initialPackage.packageUri),
    [],
    "the global dependency/lock sentinels must not become Project declarations",
  );
  facts.singleFolderScope = {
    workspaceFolderValue: initialInspect.workspaceFolderValue,
    workspaceValue: initialInspect.workspaceValue,
    globalValue: initialInspect.globalValue,
    workspaceFilePresent: false,
    packageStatus: initialPackage?.status,
  };

  const changes = [];
  const subscription = api.onDidChange((change) => changes.push(change));

  /** Re-apply a mutation until the watcher publishes a change. */
  const mutateUntilEvent = async (action, description) => {
    const deadline = Date.now() + MUTATION_TOTAL_MS;
    let attempts = 0;
    while (Date.now() < deadline) {
      attempts += 1;
      const before = changes.length;
      action();
      try {
        await waitFor(() => changes.length > before, MUTATION_ATTEMPT_MS, description);
        return attempts;
      } catch {
        // retry the mutation
      }
    }
    throw new Error(`no change event within ${MUTATION_TOTAL_MS}ms for ${description}`);
  };

  try {
    await api.refresh();
    await waitFor(
      () => integration.service.getSnapshot(folderKey)?.package.skills.length === 2,
      15000,
      "the initial two Skills",
    );

    // 1. A new Skill inside the configured root is picked up by the watcher.
    const createAttempts = await mutateUntilEvent(
      () => writeSkillFile(path.join(root, "skills", "gamma"), "gamma"),
      "a change event after creating skills/gamma",
    );
    await waitFor(
      () => integration.service.getSnapshot(folderKey)?.package.skills.length === 3,
      15000,
      "the third Skill to appear in the published snapshot",
    );
    const packagesAfterCreate = await api.listPackages();
    assert.equal(packagesAfterCreate[0]?.status, "READY");
    assert.equal(packagesAfterCreate[0]?.displayName, folder.name);
    const resourcesAfterCreate = await api.listResources(packagesAfterCreate[0].packageUri);
    assert.ok(
      resourcesAfterCreate.some((resource) => resource.relativePath === "skills/gamma/SKILL.md"),
      "the created Skill must appear through the public listResources API",
    );
    assert.ok(
      resourcesAfterCreate.some(
        (resource) => resource.relativePath === "skills/gamma" && resource.isDirectory === true,
      ),
      "the created Skill directory must appear as a directory resource",
    );
    assert.deepEqual(
      integration.service.getSnapshot(folderKey)?.package.skills.map((skill) => skill.name),
      ["alpha", "beta", "gamma"],
    );
    facts.createdSkillDetected = true;
    facts.createAttempts = createAttempts;

    // 2. Editing an enumerated resource refreshes the projection.
    const editAttempts = await mutateUntilEvent(
      () =>
        fs.appendFileSync(
          path.join(root, "skills", "alpha", "references", "guide.md"),
          "\nupdated\n",
          "utf8",
        ),
      "a change event after editing a reference",
    );
    facts.editDetected = true;
    facts.editAttempts = editAttempts;

    // 3. Debounce: a burst of writes must not produce one event per write.
    const burstBefore = changes.length;
    for (let index = 0; index < 8; index += 1) {
      fs.writeFileSync(
        path.join(root, "skills", "alpha", "references", `burst-${index}.md`),
        "# b\n",
        "utf8",
      );
    }
    await waitFor(
      () => changes.length > burstBefore,
      MUTATION_TOTAL_MS,
      "a change event after a burst",
    );
    await new Promise((resolve) => setTimeout(resolve, 900));
    const burstEvents = changes.length - burstBefore;
    assert.ok(
      burstEvents < 8,
      `the 250 ms debounce must coalesce a write burst (observed ${burstEvents} events for 8 writes)`,
    );
    facts.burstWrites = 8;
    facts.burstEvents = burstEvents;
    for (let index = 0; index < 8; index += 1) {
      fs.rmSync(path.join(root, "skills", "alpha", "references", `burst-${index}.md`), {
        force: true,
      });
    }

    // 4. Removing the Skill clears it from the projection again.
    const deleteAttempts = await mutateUntilEvent(
      () => fs.rmSync(path.join(root, "skills", "gamma"), { recursive: true, force: true }),
      "a change event after removing a Skill",
    );
    await waitFor(
      () => integration.service.getSnapshot(folderKey)?.package.skills.length === 2,
      15000,
      "the removed Skill to disappear",
    );
    facts.deletedSkillDetected = true;
    facts.deleteAttempts = deleteAttempts;

    // 5. Changing skillsRoot must invalidate the generation and release the old
    // watchers before rebuilding them for the new root.
    writeSkillFile(path.join(root, alternativeRoot, "alternate"), "alternate");
    const generationBeforeSwitch = integration.service.getSnapshot(folderKey)?.generation ?? 0;
    fs.writeFileSync(
      settingsPath,
      `${JSON.stringify({ "connectionAgent.skillStudio.skillsRoot": alternativeRoot }, null, 2)}\n`,
      "utf8",
    );
    await waitFor(
      () => {
        const snapshot = integration.service.getSnapshot(folderKey);
        return (
          (snapshot?.generation ?? 0) > generationBeforeSwitch &&
          snapshot?.package.skillsRootPath?.endsWith(alternativeRoot) === true &&
          snapshot.package.skills.length === 1 &&
          snapshot.package.skills[0]?.name === "alternate"
        );
      },
      30000,
      "the skillsRoot change to invalidate the generation and rebuild the projection",
    );
    const generationAfterSwitch = integration.service.getSnapshot(folderKey)?.generation ?? 0;
    assert.ok(
      generationAfterSwitch > generationBeforeSwitch,
      "a skillsRoot configuration change must increment the Project generation",
    );
    assert.deepEqual(
      integration.service.getSnapshot(folderKey)?.package.skills.map((skill) => skill.name),
      ["alternate"],
    );
    const switchedInspect = inspectSkillsRoot();
    assert.equal(
      switchedInspect.workspaceFolderValue,
      alternativeRoot,
      "the new folder value must be the configured root",
    );
    assert.equal(switchedInspect.workspaceValue, alternativeRoot);
    assert.equal(switchedInspect.globalValue, GLOBAL_SKILLS_ROOT_SENTINEL);
    facts.skillsRootSwitched = true;
    facts.skillsRootSwitchGeneration = {
      before: generationBeforeSwitch,
      after: generationAfterSwitch,
    };

    // 5b. The old watcher must be released: a change under the old root must not
    // trigger a rescan or a new ExplorerChange for this Project.
    await waitForStableGeneration(integration.service, folderKey, 800, 30000);
    const eventsBeforeOldRootProbe = changes.length;
    writeSkillFile(oldRootProbe, "old-root-probe");
    await new Promise((resolve) => setTimeout(resolve, 1800));
    assert.equal(
      changes.length,
      eventsBeforeOldRootProbe,
      "a change under the previous skillsRoot must not trigger a rescan after the switch",
    );
    assert.deepEqual(
      integration.service.getSnapshot(folderKey)?.package.skills.map((skill) => skill.name),
      ["alternate"],
      "the old root must stay outside the rebuilt watcher scope",
    );
    fs.rmSync(oldRootProbe, { recursive: true, force: true });
    facts.oldWatcherReleased = true;

    // 6. The rebuilt watcher observes the new root.
    const rebuildAttempts = await mutateUntilEvent(
      () => writeSkillFile(path.join(root, alternativeRoot, "extra"), "extra"),
      "a change event from the rebuilt watcher scope",
    );
    await waitFor(
      () => {
        const names =
          integration.service.getSnapshot(folderKey)?.package.skills.map((skill) => skill.name) ??
          [];
        return names.length === 2 && names.includes("alternate") && names.includes("extra");
      },
      15000,
      "the rebuilt watcher to publish the Skill created in the new root",
    );
    facts.watcherRebuilt = true;
    facts.rebuildAttempts = rebuildAttempts;

    // 7. Removing the folder value must fall back to the default `skills` root,
    // never to the User-global sentinel (which points at a non-existent root).
    const generationBeforeDefault = integration.service.getSnapshot(folderKey)?.generation ?? 0;
    fs.writeFileSync(settingsPath, "{}\n", "utf8");
    await waitFor(
      () => {
        const snapshot = integration.service.getSnapshot(folderKey);
        const names = snapshot?.package.skills.map((skill) => skill.name) ?? [];
        return (
          (snapshot?.generation ?? 0) > generationBeforeDefault &&
          snapshot?.package.skillsRootPath?.endsWith(`${path.sep}skills`) === true &&
          names.length === 2 &&
          names.includes("alpha") &&
          names.includes("beta")
        );
      },
      30000,
      "the cleared folder value to fall back to the default skills root",
    );
    const clearedInspect = inspectSkillsRoot();
    assert.equal(clearedInspect.workspaceFolderValue, undefined);
    assert.equal(clearedInspect.workspaceValue, undefined);
    assert.equal(clearedInspect.globalValue, GLOBAL_SKILLS_ROOT_SENTINEL);
    assert.deepEqual(
      integration.service.getSnapshot(folderKey)?.package.skills.map((skill) => skill.name),
      ["alpha", "beta"],
      "the default skills root must be used, not the global sentinel",
    );
    facts.globalFallbackIgnored = true;

    facts.totalChangeEvents = changes.length;
    facts.changeReasons = [...new Set(changes.map((change) => change.reason))].sort();
  } finally {
    subscription.dispose();
    // Always restore the workspace so the runner's diff check stays meaningful.
    fs.writeFileSync(settingsPath, originalSettings, "utf8");
    fs.rmSync(path.join(root, alternativeRoot), { recursive: true, force: true });
    fs.rmSync(path.join(root, "skills", "gamma"), { recursive: true, force: true });
    fs.rmSync(oldRootProbe, { recursive: true, force: true });
    for (let index = 0; index < 8; index += 1) {
      fs.rmSync(path.join(root, "skills", "alpha", "references", `burst-${index}.md`), {
        force: true,
      });
    }
    await waitFor(
      () =>
        integration.service
          .getSnapshot(folderKey)
          ?.package.skillsRootPath?.endsWith(`${path.sep}skills`) === true,
      30000,
      "the skillsRoot to return to skills",
    ).catch(() => {
      facts.restoreWarning = "skillsRoot did not return to skills before the scenario ended";
    });
    facts.assertions = getAssertionCount();

    const out = process.env.PACKAGE_EXPLORER_FACTS_OUT;
    if (out) {
      fs.writeFileSync(out, `${JSON.stringify(facts, null, 2)}\n`, "utf8");
    }
  }

  return facts;
};

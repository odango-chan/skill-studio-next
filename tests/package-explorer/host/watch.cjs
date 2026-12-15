// Real Extension Host acceptance: watcher scope, 250 ms debounce, single-flight
// refresh, generation replacement, and watcher rebuild after a skillsRoot change.
//
// This scenario intentionally mutates its own workspace copy; the runner asserts
// that the only files that changed are the ones this test created or removed.
//
// Native file-system watchers can miss a very early event right after a directory
// or configuration change (VS Code is still attaching the recursive watcher).
// Each mutation is therefore retried inside a bounded window: a watcher that is
// genuinely not working still fails, while a single missed attach does not make
// the acceptance flaky.
const { activateExplorer, assert, fs, path, vscode, waitFor } = require("./helpers.cjs");

const MUTATION_ATTEMPT_MS = 5000;
const MUTATION_TOTAL_MS = 40000;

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
  const folder = (vscode.workspace.workspaceFolders ?? [])[0];
  assert.ok(folder, "this scenario must run with a single-root workspace");
  const root = folder.uri.fsPath;
  const folderKey = folder.uri.toString();
  const settingsPath = path.join(root, ".vscode", "settings.json");
  const originalSettings = fs.readFileSync(settingsPath, "utf8");
  const alternativeRoot = "alternate-skills";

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

    // 5. Changing skillsRoot must release the old watchers and rebuild them.
    writeSkillFile(path.join(root, alternativeRoot, "alternate"), "alternate");
    fs.writeFileSync(
      settingsPath,
      `${JSON.stringify({ "connectionAgent.skillStudio.skillsRoot": alternativeRoot }, null, 2)}\n`,
      "utf8",
    );
    await waitFor(
      () =>
        integration.service
          .getSnapshot(folderKey)
          ?.package.skillsRootPath?.endsWith(alternativeRoot) === true,
      30000,
      "the skillsRoot change to rebuild the projection",
    );
    assert.deepEqual(
      integration.service.getSnapshot(folderKey)?.package.skills.map((skill) => skill.name),
      ["alternate"],
    );
    facts.skillsRootSwitched = true;

    // 6. The rebuilt watcher observes the new root.
    const rebuildAttempts = await mutateUntilEvent(
      () => writeSkillFile(path.join(root, alternativeRoot, "extra"), "extra"),
      "a change event from the rebuilt watcher scope",
    );
    facts.watcherRebuilt = true;
    facts.rebuildAttempts = rebuildAttempts;

    facts.totalChangeEvents = changes.length;
    facts.changeReasons = [...new Set(changes.map((change) => change.reason))].sort();
  } finally {
    subscription.dispose();
    // Always restore the workspace so the runner's diff check stays meaningful.
    fs.writeFileSync(settingsPath, originalSettings, "utf8");
    fs.rmSync(path.join(root, alternativeRoot), { recursive: true, force: true });
    fs.rmSync(path.join(root, "skills", "gamma"), { recursive: true, force: true });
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

    const out = process.env.PACKAGE_EXPLORER_FACTS_OUT;
    if (out) {
      fs.writeFileSync(out, `${JSON.stringify(facts, null, 2)}\n`, "utf8");
    }
  }

  return facts;
};

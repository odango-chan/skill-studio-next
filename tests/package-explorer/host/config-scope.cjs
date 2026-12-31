// Real Extension Host acceptance for P1-05: Project-owned configuration comes
// from the Folder scope only. Shared `.code-workspace` `settings` and User
// (`globalValue`) settings must never become a Project's skillsRoot or
// Dependency declarations, and changing one Folder's configuration must not
// affect another Project or its watcher.
//
// The runner launches this file twice with different workspaces:
//   - PACKAGE_EXPLORER_CONFIG_MODE=multi: 3-folder `.code-workspace`
//     (skill-a -> skills-a, skill-b -> skills-b, no-settings -> default skills)
//     with shared and global decoys;
//   - PACKAGE_EXPLORER_CONFIG_MODE=single-workspace-file: one-folder
//     `.code-workspace` with a folder override, shared and global decoys.
const {
  activateExplorer,
  assert,
  fs,
  getAssertionCount,
  path,
  vscode,
  waitFor,
} = require("./helpers.cjs");

const SHARED_SKILLS_ROOT = "shared-skills-sentinel";
const GLOBAL_SKILLS_ROOT = "global-skills-sentinel";
const NAMESPACE = "connectionAgent.skillStudio";

function skillDocument(name, description) {
  return `---\nname: ${name}\ndescription: ${description}\n---\n\n# ${name}\n`;
}

function writeSkill(directory, name, description) {
  fs.mkdirSync(directory, { recursive: true });
  fs.writeFileSync(path.join(directory, "SKILL.md"), skillDocument(name, description), "utf8");
}

function delay(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function inspectRoot(folder) {
  return vscode.workspace.getConfiguration(NAMESPACE, folder.uri).inspect("skillsRoot");
}

function relativePaths(resources) {
  return resources.map((resource) => resource.relativePath).sort();
}

async function waitForStableSnapshot(integration, folder) {
  await waitFor(
    () => integration.service.getSnapshot(folder.uri.toString()) !== undefined,
    15000,
    `${folder.name} snapshot to be published`,
  );
}

exports.run = async function run() {
  const mode = process.env.PACKAGE_EXPLORER_CONFIG_MODE ?? "multi";
  const facts = { mode };
  const { api, integration } = await activateExplorer();
  const folders = vscode.workspace.workspaceFolders ?? [];
  const workspaceFile = vscode.workspace.workspaceFile;

  assert.ok(workspaceFile, "the config-scope scenario must run from a .code-workspace window");

  if (mode === "multi") {
    // --- 3-folder multi-root .code-workspace -------------------------------
    assert.equal(folders.length, 3, "config-scope (multi) must open three folders");
    assert.deepEqual(
      folders.map((folder) => folder.name),
      ["skill-a", "skill-b", "no-settings"],
      "config-scope (multi) folder order",
    );
    const skillAFolder = folders.find((folder) => folder.name === "skill-a");
    const skillBFolder = folders.find((folder) => folder.name === "skill-b");
    const noSettingsFolder = folders.find((folder) => folder.name === "no-settings");
    assert.ok(skillAFolder && skillBFolder && noSettingsFolder);

    // Precondition: the real inspect() slots document where each value lives.
    const inspectA = inspectRoot(skillAFolder);
    const inspectB = inspectRoot(skillBFolder);
    const inspectNone = inspectRoot(noSettingsFolder);
    assert.equal(inspectA.workspaceFolderValue, "skills-a");
    assert.equal(inspectA.workspaceValue, SHARED_SKILLS_ROOT);
    assert.equal(inspectA.globalValue, GLOBAL_SKILLS_ROOT);
    assert.equal(inspectB.workspaceFolderValue, "skills-b");
    assert.equal(inspectB.workspaceValue, SHARED_SKILLS_ROOT);
    assert.equal(inspectB.globalValue, GLOBAL_SKILLS_ROOT);
    assert.equal(
      inspectNone.workspaceFolderValue,
      undefined,
      "no-settings must have no folder value",
    );
    assert.equal(inspectNone.workspaceValue, SHARED_SKILLS_ROOT);
    assert.equal(inspectNone.globalValue, GLOBAL_SKILLS_ROOT);
    facts.inspect = {
      "skill-a": {
        folder: inspectA.workspaceFolderValue,
        workspace: inspectA.workspaceValue,
        global: inspectA.globalValue,
      },
      "skill-b": {
        folder: inspectB.workspaceFolderValue,
        workspace: inspectB.workspaceValue,
        global: inspectB.globalValue,
      },
      "no-settings": {
        folder: inspectNone.workspaceFolderValue ?? null,
        workspace: inspectNone.workspaceValue,
        global: inspectNone.globalValue,
      },
    };

    await api.refresh();
    for (const folder of folders) await waitForStableSnapshot(integration, folder);

    const packages = await api.listPackages();
    assert.equal(packages.length, 3);
    assert.deepEqual(
      packages.map((entry) => entry.displayName),
      ["skill-a", "skill-b", "no-settings"],
    );
    for (const entry of packages) {
      assert.equal(entry.status, "READY", `${entry.displayName} must be READY`);
    }
    const byName = new Map(packages.map((entry) => [entry.displayName, entry]));
    const skillAPackage = byName.get("skill-a");
    const skillBPackage = byName.get("skill-b");
    const noSettingsPackage = byName.get("no-settings");
    assert.equal(path.basename(skillAPackage.skillsRootUri.fsPath), "skills-a");
    assert.equal(path.basename(skillBPackage.skillsRootUri.fsPath), "skills-b");
    assert.equal(
      path.basename(noSettingsPackage.skillsRootUri.fsPath),
      "skills",
      "no-settings must resolve to the default skills root",
    );

    // Folder values win; shared/global skillsRoot and Dependency decoys are ignored.
    const skillARootPath = path.join(skillAFolder.uri.fsPath, "skills-a");
    const skillBRootPath = path.join(skillBFolder.uri.fsPath, "skills-b");
    const noSettingsRootPath = path.join(noSettingsFolder.uri.fsPath, "skills");
    assert.deepEqual(relativePaths(await api.listResources(skillAPackage.packageUri)), [
      "skills-a/alpha",
      "skills-a/alpha/SKILL.md",
    ]);
    assert.deepEqual(relativePaths(await api.listResources(skillBPackage.packageUri)), [
      "skills-b/beta",
      "skills-b/beta/SKILL.md",
    ]);
    assert.deepEqual(relativePaths(await api.listResources(noSettingsPackage.packageUri)), [
      "skills/default",
      "skills/default/SKILL.md",
    ]);
    assert.deepEqual(
      await api.getDependencies(skillAPackage.packageUri),
      [],
      "shared/global dependency declarations must not leak into skill-a",
    );
    assert.deepEqual(
      await api.getDependencies(skillBPackage.packageUri),
      [],
      "shared/global dependency declarations must not leak into skill-b",
    );
    assert.deepEqual(
      await api.getDependencies(noSettingsPackage.packageUri),
      [],
      "shared/global dependency declarations and lock must not leak into no-settings",
    );
    const noSettingsResources = await api.listResources(noSettingsPackage.packageUri);
    assert.equal(
      noSettingsResources.some((resource) =>
        /(^|\/)(shared-skills-sentinel|global-skills-sentinel)(\/|$)/.test(resource.relativePath),
      ),
      false,
      "no-settings must not discover the shared/global decoys",
    );
    facts.initialIsolation = {
      skillASkillsRoot: skillARootPath,
      skillBSkillsRoot: skillBRootPath,
      noSettingsSkillsRoot: noSettingsRootPath,
    };

    // Snapshot state before the single-Folder mutation.
    const skillBResourcesBefore = relativePaths(await api.listResources(skillBPackage.packageUri));
    const noSettingsResourcesBefore = relativePaths(
      await api.listResources(noSettingsPackage.packageUri),
    );
    const skillBGenerationBefore = integration.service.getSnapshot(
      skillBFolder.uri.toString(),
    )?.generation;
    const noSettingsGenerationBefore = integration.service.getSnapshot(
      noSettingsFolder.uri.toString(),
    )?.generation;
    const skillAGenerationBefore = integration.service.getSnapshot(
      skillAFolder.uri.toString(),
    )?.generation;

    // --- Change only Folder A's skillsRoot: A changes, B/ no-settings do not.
    const skillASettingsPath = path.join(skillAFolder.uri.fsPath, ".vscode", "settings.json");
    const skillAOriginalSettings = fs.readFileSync(skillASettingsPath, "utf8");
    const addedRoot = path.join(skillAFolder.uri.fsPath, "skills-a2");
    const events = [];
    const subscription = api.onDidChange((change) => events.push(change));
    try {
      writeSkill(path.join(addedRoot, "gamma"), "gamma", "Second root of Project A.");
      fs.writeFileSync(
        skillASettingsPath,
        `${JSON.stringify({ "connectionAgent.skillStudio.skillsRoot": "skills-a2" }, null, 2)}\n`,
        "utf8",
      );
      await waitFor(
        () => inspectRoot(skillAFolder).workspaceFolderValue === "skills-a2",
        15000,
        "skill-a's new folder value to become visible",
      );
      await waitFor(
        () => {
          const snapshot = integration.service.getSnapshot(skillAFolder.uri.toString());
          const names = snapshot?.package.skills.map((skill) => skill.name) ?? [];
          return (
            (snapshot?.generation ?? 0) > (skillAGenerationBefore ?? 0) &&
            snapshot?.package.skillsRootPath?.endsWith(`${path.sep}skills-a2`) === true &&
            names.length === 1 &&
            names[0] === "gamma"
          );
        },
        30000,
        "skill-a's generation, root and Skills to change",
      );
      await waitFor(
        () =>
          events.some(
            (change) =>
              change.reason === "updated" &&
              change.projectUri.toString() === skillAFolder.uri.toString(),
          ),
        15000,
        "an updated ExplorerChange for skill-a",
      );

      assert.deepEqual(relativePaths(await api.listResources(skillAPackage.packageUri)), [
        "skills-a2/gamma",
        "skills-a2/gamma/SKILL.md",
      ]);

      // B and no-settings must be untouched: generation, root, Skills, resources.
      assert.equal(
        integration.service.getSnapshot(skillBFolder.uri.toString())?.generation,
        skillBGenerationBefore,
        "changing skill-a's Folder configuration must not rescan skill-b",
      );
      assert.equal(
        integration.service.getSnapshot(noSettingsFolder.uri.toString())?.generation,
        noSettingsGenerationBefore,
        "changing skill-a's Folder configuration must not rescan no-settings",
      );
      assert.equal(
        path.basename(
          integration.service.getSnapshot(skillBFolder.uri.toString())?.package.skillsRootPath ??
            "",
        ),
        "skills-b",
      );
      assert.equal(
        integration.service
          .getSnapshot(skillBFolder.uri.toString())
          ?.package.skills.map((skill) => skill.name)
          .join(","),
        "beta",
      );
      assert.equal(
        integration.service
          .getSnapshot(noSettingsFolder.uri.toString())
          ?.package.skills.map((skill) => skill.name)
          .join(","),
        "default",
      );
      assert.deepEqual(
        relativePaths(await api.listResources(skillBPackage.packageUri)),
        skillBResourcesBefore,
        "skill-b resources must be unchanged",
      );
      assert.deepEqual(
        relativePaths(await api.listResources(noSettingsPackage.packageUri)),
        noSettingsResourcesBefore,
        "no-settings resources must be unchanged",
      );
      assert.equal(
        events.every((change) => change.projectUri.toString() === skillAFolder.uri.toString()),
        true,
        "no ExplorerChange may be published for another Project when only skill-a's Folder config changes",
      );

      // --- The rebuilt watcher observes the new root only.
      // VS Code attaches a recreated native watcher asynchronously; a create
      // immediately after the configuration event can be missed. Recreate the
      // probe Skill until the rebuilt watcher publishes it (bounded window).
      const eventsBeforeRebuildProbe = events.length;
      const deltaDirectory = path.join(addedRoot, "delta");
      let rebuildObserved = false;
      const rebuildDeadline = Date.now() + 25000;
      while (Date.now() < rebuildDeadline && !rebuildObserved) {
        try {
          fs.rmSync(deltaDirectory, { recursive: true, force: true });
        } catch {
          // best effort before re-creating the probe
        }
        await delay(200);
        writeSkill(deltaDirectory, "delta", "Watcher rebuild probe.");
        try {
          await waitFor(
            () => {
              const names =
                integration.service
                  .getSnapshot(skillAFolder.uri.toString())
                  ?.package.skills.map((skill) => skill.name) ?? [];
              return names.length === 2 && names.includes("gamma") && names.includes("delta");
            },
            2500,
            "the rebuilt watcher to publish the Skill created under skills-a2",
          );
          rebuildObserved = true;
        } catch {
          // the rebuilt watcher may still be attaching; recreate the probe
        }
      }
      assert.equal(
        rebuildObserved,
        true,
        "the rebuilt watcher must observe the new skills-a2 root",
      );
      await waitFor(
        () =>
          events
            .slice(eventsBeforeRebuildProbe)
            .some(
              (change) =>
                change.reason === "updated" &&
                change.projectUri.toString() === skillAFolder.uri.toString(),
            ),
        15000,
        "an updated ExplorerChange from the rebuilt skill-a watcher",
      );
      facts.folderChangeIsolation = {
        skillAGenerationBefore,
        skillAGenerationAfter: integration.service.getSnapshot(skillAFolder.uri.toString())
          ?.generation,
        skillBGenerationUnchanged: true,
        noSettingsGenerationUnchanged: true,
        eventsAllForSkillA: true,
        skillASkills: ["gamma", "delta"],
        watcherRebuilt: true,
      };
    } finally {
      subscription.dispose();
      fs.writeFileSync(skillASettingsPath, skillAOriginalSettings, "utf8");
      fs.rmSync(addedRoot, { recursive: true, force: true });
      await waitFor(
        () =>
          inspectRoot(skillAFolder).workspaceFolderValue === "skills-a" &&
          integration.service
            .getSnapshot(skillAFolder.uri.toString())
            ?.package.skillsRootPath?.endsWith(`${path.sep}skills-a`) === true,
        30000,
        "skill-a to return to its original skills-a root",
      );
    }
  } else if (mode === "single-workspace-file") {
    // --- one-folder .code-workspace: shared workspaceValue must not be used ---
    assert.equal(folders.length, 1, "single-workspace-file must open one folder");
    assert.equal(folders[0].name, "proj-a");
    const folder = folders[0];
    const inspectBefore = inspectRoot(folder);
    assert.equal(inspectBefore.workspaceFolderValue, "skills-a");
    assert.equal(inspectBefore.workspaceValue, SHARED_SKILLS_ROOT);
    assert.equal(inspectBefore.globalValue, GLOBAL_SKILLS_ROOT);
    facts.inspectBefore = {
      folder: inspectBefore.workspaceFolderValue,
      workspace: inspectBefore.workspaceValue,
      global: inspectBefore.globalValue,
    };
    await api.refresh();
    await waitForStableSnapshot(integration, folder);
    const packages = await api.listPackages();
    assert.equal(packages.length, 1);
    assert.equal(packages[0].status, "READY");
    assert.equal(path.basename(packages[0].skillsRootUri.fsPath), "skills-a");
    assert.deepEqual(relativePaths(await api.listResources(packages[0].packageUri)), [
      "skills-a/alpha",
      "skills-a/alpha/SKILL.md",
    ]);
    assert.deepEqual(
      await api.getDependencies(packages[0].packageUri),
      [],
      "shared/global dependency declarations must not leak into a one-folder .code-workspace",
    );
    const initialDeps = await api.getDependencies(packages[0].packageUri);
    assert.equal(initialDeps.length, 0);

    // Remove the Folder value: the Project must fall back to default `skills`,
    // NOT to the shared `.code-workspace` value or the global value.
    const settingsPath = path.join(folder.uri.fsPath, ".vscode", "settings.json");
    const originalSettings = fs.readFileSync(settingsPath, "utf8");
    const generationBefore = integration.service.getSnapshot(folder.uri.toString())?.generation;
    try {
      fs.writeFileSync(settingsPath, "{}\n", "utf8");
      await waitFor(
        () => inspectRoot(folder).workspaceFolderValue === undefined,
        15000,
        "proj-a's folder value to be cleared",
      );
      await waitFor(
        () => {
          const snapshot = integration.service.getSnapshot(folder.uri.toString());
          const names = snapshot?.package.skills.map((skill) => skill.name) ?? [];
          return (
            (snapshot?.generation ?? 0) > (generationBefore ?? 0) &&
            snapshot?.package.skillsRootPath?.endsWith(`${path.sep}skills`) === true &&
            names.length === 1 &&
            names[0] === "default"
          );
        },
        30000,
        "the Project to fall back to the default skills root",
      );
      const inspectAfter = inspectRoot(folder);
      assert.equal(inspectAfter.workspaceFolderValue, undefined);
      assert.equal(inspectAfter.workspaceValue, SHARED_SKILLS_ROOT);
      assert.equal(inspectAfter.globalValue, GLOBAL_SKILLS_ROOT);
      assert.deepEqual(relativePaths(await api.listResources(packages[0].packageUri)), [
        "skills/default",
        "skills/default/SKILL.md",
      ]);
      assert.deepEqual(
        await api.getDependencies(packages[0].packageUri),
        [],
        "shared/global dependency declarations must stay ignored after clearing the folder value",
      );
      facts.defaultFallback = {
        inspectAfter: {
          folder: null,
          workspace: inspectAfter.workspaceValue,
          global: inspectAfter.globalValue,
        },
        skills: ["default"],
        resources: ["skills/default", "skills/default/SKILL.md"],
      };
    } finally {
      fs.writeFileSync(settingsPath, originalSettings, "utf8");
      await waitFor(
        () =>
          inspectRoot(folder).workspaceFolderValue === "skills-a" &&
          integration.service
            .getSnapshot(folder.uri.toString())
            ?.package.skillsRootPath?.endsWith(`${path.sep}skills-a`) === true,
        30000,
        "proj-a to return to its original skills-a root",
      );
    }
  } else {
    throw new Error(`unknown PACKAGE_EXPLORER_CONFIG_MODE: ${mode}`);
  }

  facts.assertions = getAssertionCount();
  const out = process.env.PACKAGE_EXPLORER_FACTS_OUT;
  if (out) {
    fs.writeFileSync(out, `${JSON.stringify(facts, null, 2)}\n`, "utf8");
  }
  return facts;
};

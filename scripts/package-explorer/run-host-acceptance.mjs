#!/usr/bin/env node

// Real Windows VS Code Extension Host acceptance for the SKILL Package Explorer
// (A1-AT-01 … A1-AT-09 plus round-2 P1-01…P1-05 / P2-02 coverage).
//
// What this script really does:
//   1. builds nothing implicitly — it requires a TypeScript build first;
//   2. packages the extension with @vscode/vsce and validates the VSIX;
//   3. installs that VSIX with the real VS Code CLI into an isolated profile;
//   4. starts the real Extension Host for eight scenarios:
//        read-only, watch, multi-root, config-scope, config-single-workspace,
//        deleted-project, no-workspace, post-uninstall;
//   5. verifies the workspace bytes are unchanged where the scenario must be
//      read-only, and that only the intended file changed in the mutating one;
//   6. uninstalls the extension through the CLI and verifies nothing is left.
//
// CLI: node scripts/package-explorer/run-host-acceptance.mjs [--root <dir>] [--json]
//        [--keep] [--vscode-path <Code executable>] [--out <json>] [--only <scenarios>]
// Exit codes: 0 = pass, 1 = failure, 2 = usage/internal error.

import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { cp, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  assert,
  downloadVsCode,
  EXTENSION_ID,
  packageExplorerVsix,
  runVSCodeCli,
  VSCODE_VERSION,
} from "./package-vsix.mjs";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_ROOT = path.resolve(SCRIPT_DIR, "..", "..");
const HOST_FIXTURE_REL = "tests/fixtures/package-explorer-host";
const FIXTURE_WORKSPACES_REL = "tests/package-explorer/fixtures/workspaces";
const EVIDENCE_REL = "extensions/package-explorer/evidence/host-acceptance-report.json";

const MULTI_ROOT_FOLDERS = [
  "root-a-skills-root",
  "root-b-missing-root",
  "root-c-standalone",
  "root-d-invalid-config",
  "root-e-incomplete",
  "root-f-agents-skills",
  "root-g-multi-root-a",
  "root-g-multi-root-b",
  "root-h-dependencies",
  "root-i-invalid-project",
  "root-j-bad-lock",
  "root-l-dependencies-b",
  "root-m-orphan-lock",
  "root-n-missing-root-lib-output",
];

const SHARED_SKILLS_ROOT = "shared-skills-sentinel";
const GLOBAL_SKILLS_ROOT = "global-skills-sentinel";
const SHARED_WORKSPACE_SETTINGS = {
  "connectionAgent.skillStudio.skillsRoot": SHARED_SKILLS_ROOT,
  "connectionAgent.skillStudio.dependencies": [
    {
      id: "shared-dep",
      kind: "schema-bundle",
      source: { type: "upload", upload: "shared-upload" },
    },
  ],
  "connectionAgent.skillStudio.dependencyLock": {
    version: "skillc.lock/v9.8",
    entries: [],
  },
};
const GLOBAL_USER_SETTINGS = {
  "connectionAgent.skillStudio.skillsRoot": GLOBAL_SKILLS_ROOT,
  "connectionAgent.skillStudio.dependencies": [
    {
      id: "global-dep",
      kind: "schema-bundle",
      source: { type: "upload", upload: "global-upload" },
    },
  ],
  "connectionAgent.skillStudio.dependencyLock": {
    version: "skillc.lock/v9.9",
    entries: [],
  },
};

/** SHA-256 of every file below `root`, keyed by relative POSIX path. */
function hashTree(root) {
  const result = new Map();
  const walk = (directory) => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const absolute = path.join(directory, entry.name);
      const key = path.relative(root, absolute).split(path.sep).join("/");
      if (entry.isSymbolicLink()) {
        result.set(key, "link");
        continue;
      }
      if (entry.isDirectory()) {
        walk(absolute);
        continue;
      }
      if (!entry.isFile()) continue;
      result.set(key, createHash("sha256").update(readFileSync(absolute)).digest("hex"));
    }
  };
  walk(root);
  return result;
}

function diffHashes(before, after) {
  const changed = [];
  for (const [key, value] of after) {
    if (before.get(key) !== value) changed.push(key);
  }
  for (const key of before.keys()) {
    if (!after.has(key)) changed.push(key);
  }
  return changed.sort();
}

async function writeTextFile(root, relativePath, content) {
  const absolute = path.join(root, ...relativePath.split("/"));
  await mkdir(path.dirname(absolute), { recursive: true });
  await writeFile(absolute, content, "utf8");
}

async function writeJsonFile(root, relativePath, value) {
  await writeTextFile(root, relativePath, `${JSON.stringify(value, null, 2)}\n`);
}

function skillDocument(name, description) {
  return `---\nname: ${name}\ndescription: ${description}\n---\n\n# ${name}\n`;
}

function parseArgs(argv) {
  const options = {
    root: DEFAULT_ROOT,
    json: false,
    keep: false,
    vscodePath: undefined,
    out: undefined,
    only: undefined,
  };
  let index = 0;
  const nextValue = (label) => {
    index += 1;
    const value = argv[index];
    if (value === undefined) throw new Error(`${label} requires a value`);
    return value;
  };
  for (; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--root") {
      options.root = path.resolve(nextValue("--root"));
    } else if (arg === "--json") {
      options.json = true;
    } else if (arg === "--keep") {
      options.keep = true;
    } else if (arg === "--vscode-path") {
      options.vscodePath = path.resolve(nextValue("--vscode-path"));
    } else if (arg === "--out") {
      options.out = path.resolve(nextValue("--out"));
    } else if (arg === "--only") {
      options.only = String(nextValue("--only"))
        .split(",")
        .map((value) => value.trim())
        .filter(Boolean);
    } else if (arg === "--help" || arg === "-h") {
      options.help = true;
    } else {
      throw new Error(`unknown argument: ${arg}`);
    }
  }
  return options;
}

/** True when a scenario should run under the current `--only` filter. */
function scenarioEnabled(options, name) {
  if (options.only === undefined) return true;
  return options.only.includes(name);
}

async function prepareWorkspaces(root, scratch) {
  const fixtures = path.join(root, FIXTURE_WORKSPACES_REL);
  const externalTarget = path.join(scratch, "external-target");
  await mkdir(externalTarget, { recursive: true });
  await writeFile(path.join(externalTarget, "secret.txt"), "outside the workspace\n", "utf8");

  // --- read-only: root-a copy with internal, external and dangling junctions.
  const readOnly = path.join(scratch, "read-only", "project");
  await cp(path.join(fixtures, "root-a-skills-root"), readOnly, { recursive: true });
  await symlink(
    path.join(readOnly, "skills", "alpha", "references"),
    path.join(readOnly, "skills", "alpha", "references", "linked-internal"),
    "junction",
  );
  await symlink(
    externalTarget,
    path.join(readOnly, "skills", "beta", "scripts", "linked-external"),
    "junction",
  );
  await symlink(externalTarget, path.join(readOnly, "skills", "linked-skill"), "junction");
  // A dangling junction: lstat sees a link, realpath() cannot verify the target
  // (ENOENT), so classifyLinkTarget() yields "unverifiable" -> NOT_READABLE.
  await symlink(
    path.join(scratch, "external-missing-target"),
    path.join(readOnly, "skills", "alpha", "references", "linked-unverifiable"),
    "junction",
  );

  const watch = path.join(scratch, "watch", "project");
  await cp(path.join(fixtures, "root-a-skills-root"), watch, { recursive: true });

  const uninstall = path.join(scratch, "uninstall", "project");
  await cp(path.join(fixtures, "root-a-skills-root"), uninstall, { recursive: true });

  // --- multi-root: 14 fixture folders, shared .code-workspace skillsRoot decoy.
  const multiRoot = path.join(scratch, "multi-root");
  await mkdir(multiRoot, { recursive: true });
  for (const folder of MULTI_ROOT_FOLDERS) {
    await cp(path.join(fixtures, folder), path.join(multiRoot, folder), { recursive: true });
  }
  const codeWorkspace = path.join(multiRoot, "package-explorer-multi-root.code-workspace");
  await writeFile(
    codeWorkspace,
    `${JSON.stringify(
      {
        folders: MULTI_ROOT_FOLDERS.map((folder) => ({ path: folder })),
        settings: {
          "connectionAgent.skillStudio.skillsRoot": SHARED_SKILLS_ROOT,
        },
      },
      null,
      2,
    )}\n`,
    "utf8",
  );

  // --- config-scope (multi): skill-a/skills-a, skill-b/skills-b, no-settings
  // (default skills) with shared workspace and global user decoys.
  const configScope = path.join(scratch, "config-scope");
  await writeJsonFile(configScope, "skill-a/.vscode/settings.json", {
    "connectionAgent.skillStudio.skillsRoot": "skills-a",
  });
  await writeTextFile(
    configScope,
    "skill-a/skills-a/alpha/SKILL.md",
    skillDocument("alpha", "Config-scope Skill in skill-a's skills-a root."),
  );
  await writeJsonFile(configScope, "skill-b/.vscode/settings.json", {
    "connectionAgent.skillStudio.skillsRoot": "skills-b",
  });
  await writeTextFile(
    configScope,
    "skill-b/skills-b/beta/SKILL.md",
    skillDocument("beta", "Config-scope Skill in skill-b's skills-b root."),
  );
  await writeTextFile(
    configScope,
    "no-settings/skills/default/SKILL.md",
    skillDocument("default", "Config-scope Skill in no-settings' default skills root."),
  );
  // Decoys live inside no-settings so a leaking shared/global skillsRoot would
  // discover them; the fixed extension must use the default `skills` root.
  await writeTextFile(
    configScope,
    `no-settings/${SHARED_SKILLS_ROOT}/shared/SKILL.md`,
    skillDocument("shared", "Decoy reachable only through the shared .code-workspace skillsRoot."),
  );
  await writeTextFile(
    configScope,
    `no-settings/${GLOBAL_SKILLS_ROOT}/global/SKILL.md`,
    skillDocument("global", "Decoy reachable only through the User-global skillsRoot."),
  );
  const configScopeWorkspace = path.join(configScope, "config-scope.code-workspace");
  await writeJsonFile(configScope, "config-scope.code-workspace", {
    folders: [{ path: "skill-a" }, { path: "skill-b" }, { path: "no-settings" }],
    settings: SHARED_WORKSPACE_SETTINGS,
  });

  // --- config-single-workspace: one-folder .code-workspace (shared settings
  // must be ignored; clearing the folder value falls back to default `skills`).
  const configSingle = path.join(scratch, "config-single");
  await writeJsonFile(configSingle, "proj-a/.vscode/settings.json", {
    "connectionAgent.skillStudio.skillsRoot": "skills-a",
  });
  await writeTextFile(
    configSingle,
    "proj-a/skills-a/alpha/SKILL.md",
    skillDocument("alpha", "Config-scope Skill in the one-folder workspace override."),
  );
  await writeTextFile(
    configSingle,
    "proj-a/skills/default/SKILL.md",
    skillDocument("default", "Skill in the default skills root of proj-a."),
  );
  await writeTextFile(
    configSingle,
    `proj-a/${SHARED_SKILLS_ROOT}/shared/SKILL.md`,
    skillDocument("shared", "Decoy reachable only through the shared .code-workspace skillsRoot."),
  );
  await writeTextFile(
    configSingle,
    `proj-a/${GLOBAL_SKILLS_ROOT}/global/SKILL.md`,
    skillDocument("global", "Decoy reachable only through the User-global skillsRoot."),
  );
  const configSingleWorkspace = path.join(configSingle, "config-single.code-workspace");
  await writeJsonFile(configSingle, "config-single.code-workspace", {
    folders: [{ path: "proj-a" }],
    settings: SHARED_WORKSPACE_SETTINGS,
  });

  // --- deleted-project: two-folder workspace; the test deletes `vanishing`.
  const deleted = path.join(scratch, "deleted-project");
  const deletedKeep = path.join(deleted, "keep");
  const deletedVanishing = path.join(deleted, "vanishing");
  await cp(path.join(fixtures, "root-g-multi-root-a"), deletedKeep, { recursive: true });
  await cp(path.join(fixtures, "root-g-multi-root-a"), deletedVanishing, { recursive: true });
  await writeJsonFile(deleted, "deleted-project.code-workspace", {
    folders: [{ path: "keep" }, { path: "vanishing" }],
    settings: {},
  });
  const deletedWorkspace = path.join(deleted, "deleted-project.code-workspace");

  return {
    readOnly,
    watch,
    uninstall,
    multiRoot,
    codeWorkspace,
    configScope,
    configScopeWorkspace,
    configSingle,
    configSingleWorkspace,
    deletedKeep,
    deletedWorkspace,
  };
}

function sanitize(value, replacements) {
  let text = String(value);
  for (const [absolute, placeholder] of replacements) {
    text = text.split(absolute).join(placeholder);
    text = text.split(absolute.split("\\").join("/")).join(placeholder);
  }
  return text;
}

/**
 * Run the full acceptance.
 * @param {{root?: string, keep?: boolean, vscodePath?: string, only?: string[], out?: string}} [options]
 */
export async function runHostAcceptance(options = {}) {
  const root = path.resolve(options.root ?? DEFAULT_ROOT);
  const keep = options.keep === true;
  const extensionEntry = path.join(
    root,
    "extensions",
    "package-explorer",
    "dist",
    "src",
    "extension.js",
  );
  assert(existsSync(extensionEntry), "build the extension first: pnpm run build:package-explorer");
  assert(
    existsSync(path.join(root, HOST_FIXTURE_REL, "package.json")),
    "the Extension Host fixture is missing",
  );

  const scratch = await mkdtemp(path.join(os.tmpdir(), "ssn-pkgx-accept-"));
  const isolated = path.join(scratch, "profile");
  const userDataDir = path.join(isolated, "user-data");
  const extensionsDir = path.join(isolated, "extensions");
  const factsDir = path.join(scratch, "facts");
  await mkdir(userDataDir, { recursive: true });
  await mkdir(extensionsDir, { recursive: true });
  await mkdir(factsDir, { recursive: true });

  const previousElectronRunAsNode = process.env.ELECTRON_RUN_AS_NODE;
  delete process.env.ELECTRON_RUN_AS_NODE;

  const report = {
    generatedAt: new Date().toISOString(),
    environment: {
      platform: process.platform,
      release: os.release(),
      nodeVersion: process.version,
      vscodeVersion: undefined,
    },
    vsix: {},
    scenarios: [],
    readOnly: {},
    watch: {},
    multiRoot: {},
    configScope: {},
    configSingleWorkspace: {},
    deletedProject: {},
    noWorkspace: {},
    uninstalled: {},
  };
  const replacements = [
    [scratch, "<scratch>"],
    [root, "<repository>"],
    [os.homedir(), "<user-profile>"],
  ];

  try {
    const packaged = packageExplorerVsix({ root });
    report.vsix = {
      path: `<repository>/${path.relative(root, packaged.vsix).split(path.sep).join("/")}`,
      bytes: packaged.bytes,
      sha256: packaged.sha256,
      entries: packaged.entryCount,
    };

    const workspaces = await prepareWorkspaces(root, scratch);
    const vscodeExecutablePath = options.vscodePath ?? (await downloadVsCode());
    report.environment.vscodeVersion = VSCODE_VERSION;

    const commonFlags = [
      "--disable-workspace-trust",
      "--skip-welcome",
      "--skip-release-notes",
      "--disable-telemetry",
      "--locale=en",
    ];
    const argsForProfile = (profileUserDataDir) => [
      `--extensions-dir=${extensionsDir}`,
      `--user-data-dir=${profileUserDataDir}`,
      ...commonFlags,
    ];

    // Hash targets: scenario name -> directory whose bytes must be verified.
    const hashTargets = {
      readOnly: workspaces.readOnly,
      watch: workspaces.watch,
      multiRoot: workspaces.multiRoot,
      configScope: workspaces.configScope,
      configSingle: workspaces.configSingle,
      deletedKeep: workspaces.deletedKeep,
      uninstall: workspaces.uninstall,
    };
    const before = Object.fromEntries(
      Object.entries(hashTargets).map(([key, directory]) => [key, hashTree(directory)]),
    );

    const cli = (args, label) => {
      const result = runVSCodeCli(vscodeExecutablePath, argsForProfile(userDataDir), args, label);
      return result.stdout;
    };

    cli(["--install-extension", packaged.vsix, "--force"], "install");
    const listed = cli(["--list-extensions", "--show-versions"], "list");
    assert(
      listed
        .split(/\r?\n/)
        .map((line) => line.trim())
        .includes(`${EXTENSION_ID}@0.1.0`),
      "the packed extension must appear in the real installed-extension list",
    );
    report.installedExtension = `${EXTENSION_ID}@0.1.0`;

    const { runTests } = await import("@vscode/test-electron");
    const runScenario = async (spec) => {
      const factsPath = path.join(factsDir, `${spec.name}.json`);
      const scenarioUserDataDir = path.join(scratch, "profiles", spec.name, "user-data");
      await mkdir(scenarioUserDataDir, { recursive: true });
      if (spec.userSettings !== undefined) {
        await writeJsonFile(scenarioUserDataDir, `User/settings.json`, spec.userSettings);
      }
      const entry = {
        name: spec.name,
        workspace: spec.workspaceLabel,
        command: "node scripts/package-explorer/run-host-acceptance.mjs",
        test: spec.testRel,
        launch: spec.workspacePath === undefined ? "no-workspace" : "<fixture-workspace>",
        result: "FAIL",
        hashKey: spec.hashKey ?? null,
        changed: [],
        workspaceUnchanged: null,
        assertions: null,
        facts: undefined,
        error: undefined,
      };
      process.env.PACKAGE_EXPLORER_FACTS_OUT = factsPath;
      try {
        await runTests({
          vscodeExecutablePath,
          extensionDevelopmentPath: path.join(root, HOST_FIXTURE_REL),
          extensionTestsPath: path.join(root, spec.testRel),
          launchArgs: [
            ...argsForProfile(scenarioUserDataDir),
            ...(spec.workspacePath === undefined ? [] : [spec.workspacePath]),
          ],
          extensionTestsEnv: {
            PACKAGE_EXPLORER_FACTS_OUT: factsPath,
            SKILL_PACKAGE_EXPLORER_TEST_SEAM: "1",
            ...(spec.env ?? {}),
          },
        });
      } catch (error) {
        entry.error = sanitize(
          error instanceof Error ? error.message : String(error),
          replacements,
        );
      } finally {
        delete process.env.PACKAGE_EXPLORER_FACTS_OUT;
      }
      if (spec.hashKey !== undefined) {
        const changed = diffHashes(before[spec.hashKey], hashTree(hashTargets[spec.hashKey]));
        entry.changed = changed;
        entry.workspaceUnchanged = changed.length === 0;
        const allowed = [...(spec.allowedChanges ?? [])].sort();
        if (JSON.stringify(changed) !== JSON.stringify(allowed)) {
          const message = `scenario ${spec.name} workspace hash changed: [${changed.join(
            ", ",
          )}] (allowed: [${allowed.join(", ")}])`;
          entry.error = entry.error === undefined ? message : `${entry.error}; ${message}`;
        }
      }
      if (existsSync(factsPath)) {
        try {
          entry.facts = JSON.parse(await readFile(factsPath, "utf8"));
          if (
            entry.facts !== null &&
            typeof entry.facts === "object" &&
            typeof entry.facts.assertions === "number"
          ) {
            entry.assertions = entry.facts.assertions;
          }
        } catch {
          entry.facts = "unreadable-facts-file";
        }
      }
      if (entry.error === undefined) entry.result = "PASS";
      report.scenarios.push(entry);
      return entry;
    };

    // --- A1-dependent scenarios must run before the CLI uninstall.
    if (scenarioEnabled(options, "read-only")) {
      const entry = await runScenario({
        name: "read-only",
        workspaceLabel: "copy of root-a with internal/external/dangling junctions",
        workspacePath: workspaces.readOnly,
        testRel: "tests/package-explorer/host/read-only.cjs",
        hashKey: "readOnly",
      });
      const changed = entry.changed;
      report.readOnly = {
        files: hashTree(workspaces.readOnly).size,
        changed,
        unchanged: changed.length === 0,
        result: entry.result,
      };
    }

    if (scenarioEnabled(options, "watch")) {
      const entry = await runScenario({
        name: "watch",
        workspaceLabel: "mutable copy of root-a (direct single folder)",
        workspacePath: workspaces.watch,
        testRel: "tests/package-explorer/host/watch.cjs",
        hashKey: "watch",
        allowedChanges: ["skills/alpha/references/guide.md"],
        userSettings: GLOBAL_USER_SETTINGS,
      });
      report.watch = {
        changed: entry.changed,
        unchanged: entry.changed.length === 0,
        allowedChanges: ["skills/alpha/references/guide.md"],
        result: entry.result,
      };
    }

    if (scenarioEnabled(options, "multi-root")) {
      const entry = await runScenario({
        name: "multi-root",
        workspaceLabel: "thirteen-folder .code-workspace",
        workspacePath: workspaces.codeWorkspace,
        testRel: "tests/package-explorer/host/multi-root.cjs",
        hashKey: "multiRoot",
      });
      report.multiRoot = {
        changed: entry.changed,
        unchanged: entry.changed.length === 0,
        result: entry.result,
      };
    }

    if (scenarioEnabled(options, "config-scope")) {
      const entry = await runScenario({
        name: "config-scope",
        workspaceLabel: "three-folder config-scope .code-workspace (shared + global decoys)",
        workspacePath: workspaces.configScopeWorkspace,
        testRel: "tests/package-explorer/host/config-scope.cjs",
        hashKey: "configScope",
        userSettings: GLOBAL_USER_SETTINGS,
        env: { PACKAGE_EXPLORER_CONFIG_MODE: "multi" },
      });
      report.configScope = {
        changed: entry.changed,
        unchanged: entry.changed.length === 0,
        result: entry.result,
      };
    }

    if (scenarioEnabled(options, "config-single-workspace")) {
      const entry = await runScenario({
        name: "config-single-workspace",
        workspaceLabel: "one-folder .code-workspace (shared + global decoys)",
        workspacePath: workspaces.configSingleWorkspace,
        testRel: "tests/package-explorer/host/config-scope.cjs",
        hashKey: "configSingle",
        userSettings: GLOBAL_USER_SETTINGS,
        env: { PACKAGE_EXPLORER_CONFIG_MODE: "single-workspace-file" },
      });
      report.configSingleWorkspace = {
        changed: entry.changed,
        unchanged: entry.changed.length === 0,
        result: entry.result,
      };
    }

    if (scenarioEnabled(options, "deleted-project")) {
      const entry = await runScenario({
        name: "deleted-project",
        workspaceLabel: "two-folder .code-workspace; `vanishing` physically deleted",
        workspacePath: workspaces.deletedWorkspace,
        testRel: "tests/package-explorer/host/deleted-project.cjs",
        hashKey: "deletedKeep",
      });
      report.deletedProject = {
        changed: entry.changed,
        unchanged: entry.changed.length === 0,
        result: entry.result,
      };
    }

    if (scenarioEnabled(options, "no-workspace")) {
      const entry = await runScenario({
        name: "no-workspace",
        workspaceLabel: "empty window (no Workspace Folder)",
        workspacePath: undefined,
        testRel: "tests/package-explorer/host/no-workspace.cjs",
      });
      report.noWorkspace = { result: entry.result };
    }

    // --- Uninstall through the real CLI, then verify the host is clean again.
    cli(["--uninstall-extension", EXTENSION_ID], "uninstall");
    const listedAfterUninstall = cli(
      ["--list-extensions", "--show-versions"],
      "listAfterUninstall",
    );
    assert(
      !listedAfterUninstall
        .split(/\r?\n/)
        .map((line) => line.trim())
        .includes(`${EXTENSION_ID}@0.1.0`),
      "the extension must not remain installed after uninstall",
    );
    report.uninstalled = { listedAfterUninstall: false };

    if (scenarioEnabled(options, "post-uninstall")) {
      const entry = await runScenario({
        name: "post-uninstall",
        workspaceLabel: "copy of root-a",
        workspacePath: workspaces.uninstall,
        testRel: "tests/package-explorer/host/post-uninstall.cjs",
        hashKey: "uninstall",
      });
      report.uninstalled = {
        ...report.uninstalled,
        changed: entry.changed,
        clean: entry.changed.length === 0,
        result: entry.result,
      };
    }

    const failed = report.scenarios.filter((scenario) => scenario.result !== "PASS");
    report.ok = failed.length === 0;
    report.passed = report.scenarios.length - failed.length;
    report.failed = failed.length;

    const evidencePath = options.out ?? path.join(root, EVIDENCE_REL);
    await mkdir(path.dirname(evidencePath), { recursive: true });
    await writeFile(evidencePath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
    report.evidencePath = path.relative(root, evidencePath).split(path.sep).join("/");
    return report;
  } finally {
    if (previousElectronRunAsNode === undefined) {
      delete process.env.ELECTRON_RUN_AS_NODE;
    } else {
      process.env.ELECTRON_RUN_AS_NODE = previousElectronRunAsNode;
    }
    if (!keep) {
      try {
        await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
      } catch {
        // Best effort: an Electron watcher may still hold a just-deleted path.
      }
    }
  }
}

async function main() {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    return 2;
  }
  if (options.help) {
    console.log(
      "Usage: node scripts/package-explorer/run-host-acceptance.mjs [--root <dir>] [--json] [--keep] [--only <scenarios>] [--vscode-path <Code executable>] [--out <json>]",
    );
    console.log(
      "Scenarios: read-only, watch, multi-root, config-scope, config-single-workspace, deleted-project, no-workspace, post-uninstall",
    );
    return 0;
  }
  try {
    const report = await runHostAcceptance(options);
    if (options.json) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      console.log(`package-explorer host acceptance: ${report.ok ? "PASS" : "FAIL"}`);
      console.log(`  vsix sha256: ${report.vsix.sha256}`);
      console.log(`  installed: ${report.installedExtension}`);
      for (const scenario of report.scenarios) {
        console.log(
          `  scenario ${scenario.name}: ${scenario.result}${
            scenario.assertions === null ? "" : ` (${scenario.assertions} assertions)`
          }`,
        );
        if (scenario.error) console.log(`    ${scenario.error.split("\n")[0]}`);
      }
      console.log(`  read-only files unchanged: ${report.readOnly?.unchanged ?? "not-run"}`);
      console.log(`  watch changed: ${JSON.stringify(report.watch?.changed ?? "not-run")}`);
      console.log(`  multi-root unchanged: ${report.multiRoot?.unchanged ?? "not-run"}`);
      console.log(`  config-scope unchanged: ${report.configScope?.unchanged ?? "not-run"}`);
      console.log(
        `  config-single-workspace unchanged: ${report.configSingleWorkspace?.unchanged ?? "not-run"}`,
      );
      console.log(
        `  deleted-project keep unchanged: ${report.deletedProject?.unchanged ?? "not-run"}`,
      );
      console.log(`  uninstall clean: ${report.uninstalled?.clean ?? "not-run"}`);
      console.log(`  evidence: ${report.evidencePath}`);
    }
    return report.ok ? 0 : 1;
  } catch (error) {
    console.error(
      `package-explorer host acceptance: FAIL\n  ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
    return 1;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main();
}

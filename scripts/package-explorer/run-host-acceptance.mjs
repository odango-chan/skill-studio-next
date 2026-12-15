#!/usr/bin/env node

// Real Windows VS Code Extension Host acceptance for the SKILL Package Explorer
// (A1-AT-01 … A1-AT-09).
//
// What this script really does:
//   1. builds nothing implicitly — it requires a TypeScript build first;
//   2. packages the extension with @vscode/vsce and validates the VSIX;
//   3. installs that VSIX with the real VS Code CLI into an isolated profile;
//   4. starts the real Extension Host for four scenarios (read-only, watch,
//      multi-root, post-uninstall) against real fixture workspaces;
//   5. verifies the workspace bytes are unchanged where the scenario must be
//      read-only, and that only the intended files changed in the mutating one;
//   6. uninstalls the extension through the CLI and verifies nothing is left.
//
// CLI: node scripts/package-explorer/run-host-acceptance.mjs [--root <dir>] [--json]
//        [--keep] [--vscode-path <Code executable>] [--out <json>]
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
];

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

  const readOnly = path.join(scratch, "read-only", "project");
  await cp(path.join(fixtures, "root-a-skills-root"), readOnly, { recursive: true });
  // Real NTFS junctions: one internal, one leaving the workspace, and one
  // junction pretending to be a Skill directory.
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

  const watch = path.join(scratch, "watch", "project");
  await cp(path.join(fixtures, "root-a-skills-root"), watch, { recursive: true });

  const uninstall = path.join(scratch, "uninstall", "project");
  await cp(path.join(fixtures, "root-a-skills-root"), uninstall, { recursive: true });

  const multiRoot = path.join(scratch, "multi-root");
  await mkdir(multiRoot, { recursive: true });
  for (const folder of MULTI_ROOT_FOLDERS) {
    await cp(path.join(fixtures, folder), path.join(multiRoot, folder), { recursive: true });
  }
  const codeWorkspace = path.join(multiRoot, "package-explorer-multi-root.code-workspace");
  await writeFile(
    codeWorkspace,
    `${JSON.stringify(
      { folders: MULTI_ROOT_FOLDERS.map((folder) => ({ path: folder })), settings: {} },
      null,
      2,
    )}\n`,
    "utf8",
  );

  return { readOnly, watch, uninstall, multiRoot, codeWorkspace };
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
 * @param {{root?: string, keep?: boolean, vscodePath?: string}} [options]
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

    const commonArgs = [
      `--extensions-dir=${extensionsDir}`,
      `--user-data-dir=${userDataDir}`,
      "--disable-workspace-trust",
      "--skip-welcome",
      "--skip-release-notes",
      "--disable-telemetry",
      "--locale=en",
    ];

    const before = {
      readOnly: hashTree(workspaces.readOnly),
      watch: hashTree(workspaces.watch),
      multiRoot: hashTree(workspaces.multiRoot),
      uninstall: hashTree(workspaces.uninstall),
    };

    const cli = (args, label) => {
      const result = runVSCodeCli(vscodeExecutablePath, commonArgs, args, label);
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
    const runScenario = async (scenario) => {
      const factsPath = path.join(factsDir, `${scenario.name}.json`);
      process.env.PACKAGE_EXPLORER_FACTS_OUT = factsPath;
      const entry = {
        name: scenario.name,
        workspace: scenario.workspaceLabel,
        command: "node scripts/package-explorer/run-host-acceptance.mjs",
        test: scenario.testRel,
        result: "FAIL",
        facts: undefined,
        error: undefined,
      };
      try {
        await runTests({
          vscodeExecutablePath,
          extensionDevelopmentPath: path.join(root, HOST_FIXTURE_REL),
          extensionTestsPath: path.join(root, scenario.testRel),
          launchArgs: [...commonArgs, scenario.workspacePath],
        });
        entry.result = "PASS";
      } catch (error) {
        entry.error = sanitize(
          error instanceof Error ? error.message : String(error),
          replacements,
        );
      } finally {
        delete process.env.PACKAGE_EXPLORER_FACTS_OUT;
      }
      if (existsSync(factsPath)) {
        try {
          entry.facts = JSON.parse(await readFile(factsPath, "utf8"));
        } catch {
          entry.facts = "unreadable-facts-file";
        }
      }
      report.scenarios.push(entry);
      return entry;
    };

    if (scenarioEnabled(options, "read-only")) {
      await runScenario({
        name: "read-only",
        workspaceLabel: "copy of root-a with internal/external junctions",
        workspacePath: workspaces.readOnly,
        testRel: "tests/package-explorer/host/read-only.cjs",
      });
      const afterReadOnly = hashTree(workspaces.readOnly);
      const readOnlyDiff = diffHashes(before.readOnly, afterReadOnly);
      report.readOnly = {
        files: afterReadOnly.size,
        changed: readOnlyDiff,
        unchanged: readOnlyDiff.length === 0,
      };
      assert(
        readOnlyDiff.length === 0,
        `the read-only scenario must not modify the workspace, changed: ${readOnlyDiff.join(", ")}`,
      );
    }

    if (scenarioEnabled(options, "watch")) {
      await runScenario({
        name: "watch",
        workspaceLabel: "mutable copy of root-a",
        workspacePath: workspaces.watch,
        testRel: "tests/package-explorer/host/watch.cjs",
      });
      const watchDiff = diffHashes(before.watch, hashTree(workspaces.watch));
      report.watch = { changed: watchDiff };
      // The watch scenario edits exactly one file and restores everything else.
      assert(
        watchDiff.length === 1 && watchDiff[0] === "skills/alpha/references/guide.md",
        `the watch scenario must only change the file it edits, changed: ${watchDiff.join(", ")}`,
      );
    }

    if (scenarioEnabled(options, "multi-root")) {
      await runScenario({
        name: "multi-root",
        workspaceLabel: "eleven-folder .code-workspace",
        workspacePath: workspaces.codeWorkspace,
        testRel: "tests/package-explorer/host/multi-root.cjs",
      });
      const multiRootDiff = diffHashes(before.multiRoot, hashTree(workspaces.multiRoot));
      report.multiRoot = { changed: multiRootDiff, unchanged: multiRootDiff.length === 0 };
      assert(
        multiRootDiff.length === 0,
        `the multi-root scenario must not modify the workspace, changed: ${multiRootDiff.join(", ")}`,
      );
    }

    // Uninstall through the real CLI, then verify the host is clean again.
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
      });
      const uninstallDiff = diffHashes(before.uninstall, hashTree(workspaces.uninstall));
      report.uninstalled = {
        ...report.uninstalled,
        changed: uninstallDiff,
        clean: uninstallDiff.length === 0,
      };
      assert(
        uninstallDiff.length === 0,
        `uninstall must not modify the workspace, changed: ${uninstallDiff.join(", ")}`,
      );
      assert(entry.result === "PASS", "the post-uninstall host scenario must pass");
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
    if (!keep) await rm(scratch, { recursive: true, force: true });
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
        console.log(`  scenario ${scenario.name}: ${scenario.result}`);
        if (scenario.error) console.log(`    ${scenario.error.split("\n")[0]}`);
      }
      console.log(`  read-only files unchanged: ${report.readOnly?.unchanged ?? "not-run"}`);
      console.log(`  uninstall clean: ${report.uninstalled?.clean ?? "not-run"}`);
      console.log(`  evidence: ${report.evidencePath}`);
    }
    return report.ok ? 0 : 1;
  } catch (error) {
    console.error(
      `package-explorer host acceptance: FAIL\n  ${error instanceof Error ? error.message : String(error)}`,
    );
    return 1;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main();
}

#!/usr/bin/env node

// Real Windows VS Code Extension Host acceptance for the A2 minimal consumer
// integration (A1-AT-07 + Q-A1-02).
//
// What this script really does:
//   1. verifies the A1 build exists (it never builds A1 implicitly);
//   2. builds the A2 consumer fixture and the API v2 stub with `pnpm exec tsc`;
//   3. packages the real A1 VSIX with @vscode/vsce (scripts/package-explorer/
//      package-vsix.mjs) and the API v2 stub VSIX with @vscode/vsce;
//   4. installs the right VSIX into an isolated profile with the real VS Code
//      CLI and launches the real Extension Host for four scenarios:
//        normal, no-a1, a1-disabled, api-version-mismatch;
//   5. runs the host test entries in tests/package-explorer/a2-host and records
//      per-scenario assertions and observations;
//   6. writes a sanitized evidence report. No user-profile or absolute temp
//      path is ever written into the evidence JSON.
//
// The workspace opened by every scenario is a generated multi-root
// `.code-workspace` with four Projects:
//   - fixture-workspace: one READY Skill, the READY/BLOCKED/CORRUPT and
//     single-dependency INVALID_PROJECT entries, and the READY/corrupt
//     snapshot stores;
//   - ready-project: one READY Skill and no dependency declarations, proving a
//     genuinely READY Package and the omitted optional Package fields;
//   - orphan-lock-project: `dependencies: []` with an undeclared orphan Lock
//     entry, proving the Project-level PROJECT_CONFIG_INVALID rejection while
//     listResources still works and the normal Project stays unaffected;
//   - standalone-skill-project: a standalone-root Skill whose Folder URI is the
//     Project identity and is not fabricated as an ordinary ResourceInfo.
//
// CLI: node scripts/package-explorer/run-a2-consumer.mjs [--root <dir>] [--json]
//        [--keep] [--vscode-path <Code.exe>] [--out <json>]
// Exit codes: 0 = pass, 1 = failure, 2 = usage error.

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runTests } from "@vscode/test-electron";

import {
  assert,
  downloadVsCode,
  EXTENSION_ID,
  EXTENSION_VERSION,
  extractZipEntry,
  packageExplorerVsix,
  readZipEntries,
  resolveVsceCli,
  runVSCodeCli,
  VSCODE_VERSION,
} from "./package-vsix.mjs";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_ROOT = path.resolve(SCRIPT_DIR, "..", "..");
const CONSUMER_FIXTURE_REL = "tests/fixtures/package-explorer-a2-consumer";
const STUB_FIXTURE_REL = "tests/fixtures/package-explorer-api-v2-stub";
const HOST_TEST_DIR_REL = "tests/package-explorer/a2-host";
const EVIDENCE_REL = "extensions/package-explorer/evidence/a2-consumer-report.json";
const A1_ENTRY_REL = "extensions/package-explorer/dist/src/extension.js";
const A1_MANIFEST_REL = "extensions/package-explorer/package.json";
const STUB_EXTENSION_VERSION = "9.9.9";
const RUNNER_COMMAND = [
  "node",
  "scripts/package-explorer/run-a2-consumer.mjs",
  ...process.argv.slice(2).map((arg) => (/\s/.test(arg) ? `"${arg}"` : arg)),
].join(" ");
const WORKSPACE_NAME = "a2-workspace";
const WORKSPACE_FILE_NAME = "a2-consumer.code-workspace";
const NORMAL_PROJECT_NAME = "fixture-workspace";
const READY_PROJECT_NAME = "ready-project";
const ORPHAN_PROJECT_NAME = "orphan-lock-project";
const STANDALONE_PROJECT_NAME = "standalone-skill-project";
const ORPHAN_LOCK_ALIAS = "orphan-demo";
const USAGE =
  "Usage: node scripts/package-explorer/run-a2-consumer.mjs [--root <dir>] [--json] [--keep] [--vscode-path <Code.exe>] [--out <json>]";

const SKILL_DOCUMENT = `---
name: demo-a
description: Minimal A2 consumer acceptance Skill scanned by the real Package Explorer.
---

# demo-a

Read-only A2 consumer fixture. Do not edit during a run.
`;

const READY_SKILL_DOCUMENT = `---
name: demo-b
description: Ready-only A2 consumer acceptance Skill proving a READY Package projection.
---

# demo-b

Read-only A2 consumer fixture. Do not edit during a run.
`;

const ORPHAN_SKILL_DOCUMENT = `---
name: orphan-skill
description: Skill of the A2 Project whose dependency Lock carries an orphan entry.
---

# orphan-skill

Read-only A2 consumer fixture. Do not edit during a run.
`;

const STANDALONE_SKILL_DOCUMENT = `---
name: standalone-skill-project
description: Standalone-root A2 consumer acceptance Skill whose root is the Project Folder.
---

# standalone-skill-project

Read-only A2 consumer fixture. Do not edit during a run.
`;

const GOLDEN_SNAPSHOT_DIGEST =
  "sha256:2fe116aa838cfa3c6b5cd52fd4a535d7b4a15af28e2222bc0681b88c01f05e2f";
const CORRUPT_SNAPSHOT_DIGEST =
  "sha256:da30e4a5d4340eb0cee9fe299aae815ca4967161d484471723ab69951b1e655e";
const BLOCKED_SNAPSHOT_DIGEST =
  "sha256:bfce0070f4eebe21473142a0c5434e8447d21fcfad1668317b9ed2d16376b8da";
const INVALID_SNAPSHOT_DIGEST = `sha256:${"c".repeat(64)}`;
const ORPHAN_SNAPSHOT_DIGEST = `sha256:${"d".repeat(64)}`;
const SHA_A = "sha256:a2c799262a3ce3c19ef5cdd983bf3d12b43ab3c426227091b909dcb7054738c0";
const SHA_C = "sha256:7cb541e84f226754a46c21c79f131fa2898354e1242456e6fd1c162bce319553";
const SHA_Z = "sha256:00404e686415370f1711c4d7acfa2905444d3cf23cef2e10c47d445ebe690f96";
const SHA_EMPTY_OBJECT = "sha256:44136fa355b3678a1146ad16f7e8649e94fb4fc21fe77e8310c060f61caaff8a";

const READY_DECLARATION = {
  id: "ready-demo",
  kind: "schema-bundle",
  source: { type: "upload", upload: "ready-demo" },
};
const BLOCKED_DECLARATION = {
  id: "blocked-demo",
  kind: "schema-bundle",
  source: { type: "upload", upload: "blocked-demo" },
};
const CORRUPT_DECLARATION = {
  id: "corrupt-demo",
  kind: "schema-bundle",
  source: { type: "upload", upload: "corrupt-demo" },
};
const INVALID_DECLARATION = {
  id: "invalid-demo",
  kind: "schema-bundle",
  source: { type: "upload", upload: "invalid-declared" },
};

const READY_FILES = [
  { path: "schemas/a.json", size: 17, sha256: SHA_A },
  { path: "schemas/z.json", size: 17, sha256: SHA_Z },
];
const CORRUPT_FILES = [
  { path: "schemas/a.json", size: 17, sha256: SHA_A },
  { path: "schemas/c.json", size: 18, sha256: SHA_C },
];
const BLOCKED_FILES = [{ path: "blocked.json", size: 2, sha256: SHA_EMPTY_OBJECT }];
const INVALID_FILES = [{ path: "invalid.json", size: 2, sha256: SHA_EMPTY_OBJECT }];

const A2_DEPENDENCY_SETTINGS = `${JSON.stringify(
  {
    "connectionAgent.skillStudio.skillsRoot": "skills",
    "connectionAgent.skillStudio.dependencies": [
      READY_DECLARATION,
      BLOCKED_DECLARATION,
      CORRUPT_DECLARATION,
      INVALID_DECLARATION,
    ],
    "connectionAgent.skillStudio.dependencyLock": {
      version: "skillc.lock/v0.1",
      entries: [
        {
          ...READY_DECLARATION,
          snapshotDigest: GOLDEN_SNAPSHOT_DIGEST,
          files: READY_FILES,
        },
        {
          ...BLOCKED_DECLARATION,
          snapshotDigest: BLOCKED_SNAPSHOT_DIGEST,
          files: BLOCKED_FILES,
        },
        {
          ...CORRUPT_DECLARATION,
          snapshotDigest: CORRUPT_SNAPSHOT_DIGEST,
          files: CORRUPT_FILES,
        },
        {
          ...INVALID_DECLARATION,
          source: { type: "upload", upload: "invalid-locked" },
          snapshotDigest: INVALID_SNAPSHOT_DIGEST,
          files: INVALID_FILES,
        },
      ],
    },
  },
  null,
  2,
)}\n`;

/** Folder-scoped settings of the READY-only Project: no dependencies are declared. */
const READY_PROJECT_SETTINGS = `${JSON.stringify(
  {
    "connectionAgent.skillStudio.skillsRoot": "skills",
  },
  null,
  2,
)}\n`;

/**
 * Folder-scoped settings of the orphan-Lock Project: `dependencies` is an
 * explicit empty array, while the Lock carries an entry that no declaration
 * backs. The Lock entry is structurally valid so the Project-level
 * `ORPHAN_LOCK` branch (and not a shape error) is what must reject it.
 */
const ORPHAN_PROJECT_SETTINGS = `${JSON.stringify(
  {
    "connectionAgent.skillStudio.skillsRoot": "skills",
    "connectionAgent.skillStudio.dependencies": [],
    "connectionAgent.skillStudio.dependencyLock": {
      version: "skillc.lock/v0.1",
      entries: [
        {
          id: ORPHAN_LOCK_ALIAS,
          kind: "schema-bundle",
          source: { type: "upload", upload: ORPHAN_LOCK_ALIAS },
          snapshotDigest: ORPHAN_SNAPSHOT_DIGEST,
          files: [{ path: "orphan.json", size: 2, sha256: SHA_EMPTY_OBJECT }],
        },
      ],
    },
  },
  null,
  2,
)}\n`;

/** Deterministic minimal Package scanned by A1 (root -> skills/demo-a). */
const NORMAL_FIXTURE_FILES = new Map([
  [".vscode/settings.json", A2_DEPENDENCY_SETTINGS],
  ["skills/demo-a/SKILL.md", SKILL_DOCUMENT],
  [
    "skills/demo-a/references/notes.md",
    "# demo-a notes\n\nReference resource for the A2 consumer probe.\n",
  ],
  ["skills/demo-a/scripts/run.py", 'print("demo-a")\n'],
  ["skills/demo-a/schemas/a.json", '{\n  "type": "object"\n}\n'],
  [
    `.skill-studio/dependencies/${GOLDEN_SNAPSHOT_DIGEST.slice("sha256:".length)}/manifest.json`,
    `${JSON.stringify(
      {
        version: "skillc.snapshot-store/v0.1",
        snapshotDigest: GOLDEN_SNAPSHOT_DIGEST,
        files: READY_FILES,
      },
      null,
      2,
    )}\n`,
  ],
  [
    `.skill-studio/dependencies/${GOLDEN_SNAPSHOT_DIGEST.slice("sha256:".length)}/schemas/a.json`,
    '{"type":"object"}',
  ],
  [
    `.skill-studio/dependencies/${GOLDEN_SNAPSHOT_DIGEST.slice("sha256:".length)}/schemas/z.json`,
    '{"type":"string"}',
  ],
  [
    `.skill-studio/dependencies/${CORRUPT_SNAPSHOT_DIGEST.slice("sha256:".length)}/manifest.json`,
    `${JSON.stringify(
      {
        version: "skillc.snapshot-store/v0.1",
        snapshotDigest: CORRUPT_SNAPSHOT_DIGEST,
        files: CORRUPT_FILES,
      },
      null,
      2,
    )}\n`,
  ],
  [
    `.skill-studio/dependencies/${CORRUPT_SNAPSHOT_DIGEST.slice("sha256:".length)}/schemas/a.json`,
    '{"type":"pickle"}',
  ],
  [
    `.skill-studio/dependencies/${CORRUPT_SNAPSHOT_DIGEST.slice("sha256:".length)}/schemas/c.json`,
    '{"type":"boolean"}',
  ],
]);

/** READY-only Project: one READY Skill, no dependency declarations, no Lock. */
const READY_FIXTURE_FILES = new Map([
  [".vscode/settings.json", READY_PROJECT_SETTINGS],
  ["skills/demo-b/SKILL.md", READY_SKILL_DOCUMENT],
]);

/** Orphan-Lock Project: one READY Skill, `dependencies: []`, orphan Lock entry. */
const ORPHAN_FIXTURE_FILES = new Map([
  [".vscode/settings.json", ORPHAN_PROJECT_SETTINGS],
  ["skills/orphan-skill/SKILL.md", ORPHAN_SKILL_DOCUMENT],
]);

/** Standalone-root Project: the Folder itself is the READY Skill. */
const STANDALONE_FIXTURE_FILES = new Map([
  ["SKILL.md", STANDALONE_SKILL_DOCUMENT],
  ["references/guide.md", "# standalone-skill-project\n\nRead-only reference.\n"],
  ["scripts/run.py", 'print("standalone-skill-project")\n'],
]);

/** The four Projects of the generated multi-root workspace, in folder order. */
const WORKSPACE_PROJECTS = [
  { name: NORMAL_PROJECT_NAME, files: NORMAL_FIXTURE_FILES },
  { name: READY_PROJECT_NAME, files: READY_FIXTURE_FILES },
  { name: ORPHAN_PROJECT_NAME, files: ORPHAN_FIXTURE_FILES },
  { name: STANDALONE_PROJECT_NAME, files: STANDALONE_FIXTURE_FILES },
];

/**
 * The four scenarios. `requires` names setup blocker keys; when any is set the
 * scenario is recorded as NOT_RUN with the concrete blocker instead of faking
 * a result.
 */
const SCENARIOS = [
  {
    name: "normal",
    hostTestRel: `${HOST_TEST_DIR_REL}/index.cjs`,
    install: (context) => context.a1Vsix,
    expectedInstalled: [`${EXTENSION_ID}@${EXTENSION_VERSION}`],
    unexpectedInstalled: [`${EXTENSION_ID}@${STUB_EXTENSION_VERSION}`],
    extraLaunchArgs: [],
    requires: ["a1Vsix", "consumerBuild", "hostTests", "vscode", "workspace"],
    expectsProbeReport: true,
  },
  {
    name: "no-a1",
    hostTestRel: `${HOST_TEST_DIR_REL}/no-a1.cjs`,
    install: undefined,
    expectedInstalled: [],
    unexpectedInstalled: [
      `${EXTENSION_ID}@${EXTENSION_VERSION}`,
      `${EXTENSION_ID}@${STUB_EXTENSION_VERSION}`,
    ],
    extraLaunchArgs: [],
    requires: ["consumerBuild", "hostTests", "vscode", "workspace"],
    expectsProbeReport: false,
  },
  {
    name: "a1-disabled",
    hostTestRel: `${HOST_TEST_DIR_REL}/no-a1.cjs`,
    install: (context) => context.a1Vsix,
    expectedInstalled: [`${EXTENSION_ID}@${EXTENSION_VERSION}`],
    unexpectedInstalled: [`${EXTENSION_ID}@${STUB_EXTENSION_VERSION}`],
    extraLaunchArgs: [`--disable-extension=${EXTENSION_ID}`],
    requires: ["a1Vsix", "consumerBuild", "hostTests", "vscode", "workspace"],
    expectsProbeReport: false,
  },
  {
    name: "api-version-mismatch",
    hostTestRel: `${HOST_TEST_DIR_REL}/api-version-mismatch.cjs`,
    install: (context) => context.stubVsix,
    expectedInstalled: [`${EXTENSION_ID}@${STUB_EXTENSION_VERSION}`],
    unexpectedInstalled: [`${EXTENSION_ID}@${EXTENSION_VERSION}`],
    extraLaunchArgs: [],
    requires: ["stubVsix", "consumerBuild", "hostTests", "vscode", "workspace"],
    expectsProbeReport: false,
  },
];

function errorMessage(error) {
  if (typeof error === "object" && error !== null && typeof error.message === "string") {
    return error.message;
  }
  return String(error);
}

function parseArgs(argv) {
  const options = {
    root: DEFAULT_ROOT,
    json: false,
    keep: false,
    vscodePath: undefined,
    out: undefined,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--root") {
      const value = argv[index + 1];
      if (!value) throw new Error("--root requires a directory");
      options.root = path.resolve(value);
      index += 1;
    } else if (arg === "--json") {
      options.json = true;
    } else if (arg === "--keep") {
      options.keep = true;
    } else if (arg === "--vscode-path") {
      const value = argv[index + 1];
      if (!value) throw new Error("--vscode-path requires an executable");
      options.vscodePath = path.resolve(value);
      index += 1;
    } else if (arg === "--out") {
      const value = argv[index + 1];
      if (!value) throw new Error("--out requires a JSON file path");
      options.out = path.resolve(value);
      index += 1;
    } else if (arg === "--help" || arg === "-h") {
      options.help = true;
    } else {
      throw new Error(`unknown argument: ${arg}`);
    }
  }
  return options;
}

/** SHA-256 of every file below `root`, keyed by relative POSIX path. */
function hashTree(root) {
  const result = new Map();
  const walk = (directory) => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const absolute = path.join(directory, entry.name);
      const key = path.relative(root, absolute).split(path.sep).join("/");
      if (entry.isDirectory()) {
        walk(absolute);
        continue;
      }
      if (!entry.isFile()) {
        result.set(key, "non-file");
        continue;
      }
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

function readVSCodeVersion(vscodeExecutablePath) {
  const installDir = path.dirname(vscodeExecutablePath);
  const candidates = [path.join(installDir, "resources", "app", "product.json")];
  if (existsSync(installDir)) {
    for (const entry of readdirSync(installDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      candidates.push(path.join(installDir, entry.name, "resources", "app", "product.json"));
    }
  }
  for (const candidate of candidates) {
    if (!existsSync(candidate)) continue;
    try {
      const product = JSON.parse(readFileSync(candidate, "utf8"));
      if (typeof product.version === "string" && product.version !== "") return product.version;
    } catch {
      // keep looking in the other install layouts
    }
  }
  return undefined;
}

/** Build one fixture with `pnpm exec tsc -p <project>`. */
function runPnpmTsc(root, projectRelPath, label) {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const command = `pnpm exec tsc -p ${projectRelPath}`;
  const result =
    process.platform === "win32"
      ? spawnSync(process.env.ComSpec ?? "cmd.exe", ["/d", "/s", "/c", command], {
          cwd: root,
          encoding: "utf8",
          env,
          timeout: 180000,
          windowsHide: true,
        })
      : spawnSync("pnpm", ["exec", "tsc", "-p", projectRelPath], {
          cwd: root,
          encoding: "utf8",
          env,
          timeout: 180000,
        });
  if (result.error) throw result.error;
  assert(
    result.status === 0,
    `${label} build failed (${command}) with exit code ${result.status}\n${
      result.stdout ?? ""
    }${result.stderr ?? ""}`,
  );
  return { command, exitCode: result.status };
}

/**
 * Package the API v2 stub with @vscode/vsce and validate the artefact really is
 * the id-compatible replacement: same publisher/name, version 9.9.9, compiled
 * entry point and no contributes.
 */
function packageStubVsix(root, outFile) {
  const stubDir = path.join(root, STUB_FIXTURE_REL);
  const vsceCli = resolveVsceCli();
  mkdirSync(path.dirname(outFile), { recursive: true });
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const result = spawnSync(
    process.execPath,
    [vsceCli, "package", "--out", outFile, "--no-dependencies", "--allow-missing-repository"],
    { cwd: stubDir, encoding: "utf8", env, timeout: 180000, windowsHide: true },
  );
  if (result.error) throw result.error;
  assert(
    result.status === 0,
    `vsce package for the API v2 stub failed with exit code ${result.status}\n${
      result.stderr ?? ""
    }${result.stdout ?? ""}`,
  );
  assert(existsSync(outFile), "vsce reported success for the API v2 stub but produced no VSIX");
  const buffer = readFileSync(outFile);
  assert(buffer.length > 1024, "API v2 stub VSIX is unexpectedly small");
  const entries = readZipEntries(buffer);
  const manifestEntry = entries.get("extension/package.json");
  assert(manifestEntry !== undefined, "API v2 stub VSIX is missing extension/package.json");
  const manifest = JSON.parse(extractZipEntry(buffer, manifestEntry).toString("utf8"));
  assert(manifest.publisher === "odango-chan", "API v2 stub publisher changed");
  assert(manifest.name === "skill-package-explorer", "API v2 stub name changed");
  assert(manifest.version === STUB_EXTENSION_VERSION, "API v2 stub version changed");
  assert(manifest.main === "./dist/extension.js", "API v2 stub must keep its entry point");
  assert(manifest.contributes === undefined, "API v2 stub must not declare contributes");
  const entry = entries.get("extension/dist/extension.js");
  assert(entry !== undefined, "API v2 stub VSIX is missing dist/extension.js");
  assert(
    extractZipEntry(buffer, entry).toString("utf8").includes("apiVersion"),
    "API v2 stub entry must export apiVersion",
  );
  return {
    vsix: outFile,
    bytes: buffer.length,
    sha256: createHash("sha256").update(buffer).digest("hex"),
  };
}

async function createFixtureWorkspace(workspaceDir) {
  await mkdir(workspaceDir, { recursive: true });
  // A real multi-root `.code-workspace`: each folder's `.vscode/settings.json`
  // is folder-scoped configuration, so no Project can inherit another's root or
  // dependencies and a shared `settings` value cannot leak.
  const workspaceFile = {
    folders: WORKSPACE_PROJECTS.map((project) => ({ path: project.name })),
    settings: {},
  };
  await writeFile(
    path.join(workspaceDir, WORKSPACE_FILE_NAME),
    `${JSON.stringify(workspaceFile, null, 2)}\n`,
    "utf8",
  );
  for (const project of WORKSPACE_PROJECTS) {
    for (const [relativePath, content] of project.files) {
      const absolute = path.join(workspaceDir, project.name, ...relativePath.split("/"));
      await mkdir(path.dirname(absolute), { recursive: true });
      await writeFile(absolute, content, "utf8");
    }
  }
}

function sanitizeValue(value, replacements) {
  if (typeof value === "string") {
    let text = value;
    for (const [absolute, placeholder] of replacements) {
      if (absolute === undefined || absolute === "") continue;
      text = text.split(absolute).join(placeholder);
      text = text.split(absolute.split("\\").join("/")).join(placeholder);
    }
    return text.replace(/[A-Za-z]:[\\/]+Users[\\/]+[^\\/\s"']+/gi, "<user-profile>");
  }
  if (Array.isArray(value)) return value.map((item) => sanitizeValue(item, replacements));
  if (value !== null && typeof value === "object") {
    const result = {};
    for (const [key, item] of Object.entries(value)) {
      result[key] = sanitizeValue(item, replacements);
    }
    return result;
  }
  return value;
}

/**
 * Run one real Extension Host scenario.
 * @returns {Promise<object>} scenario evidence entry
 */
async function runScenario(spec, context) {
  const entry = {
    name: spec.name,
    result: "NOT_RUN",
    command: RUNNER_COMMAND,
    hostTest: spec.hostTestRel,
    hostRunExitCode: null,
    assertions: [],
    observed: {},
    error: null,
  };

  const missing = spec.requires.filter((key) => context.blockers[key] !== undefined);
  if (missing.length > 0) {
    entry.blocker = missing.map((key) => `${key}: ${context.blockers[key]}`).join("; ");
    entry.observed = { blocker: entry.blocker };
    return entry;
  }

  const scenarioDir = path.join(context.scratch, "scenarios", spec.name);
  const profileDir = path.join(scenarioDir, "profile");
  const userDataDir = path.join(profileDir, "user-data");
  const extensionsDir = path.join(profileDir, "extensions");
  const hostEvidencePath = path.join(scenarioDir, "host-evidence.json");
  const probeOutPath = path.join(scenarioDir, "probe-report.json");
  context.profileDirs.push(profileDir);

  await mkdir(userDataDir, { recursive: true });
  await mkdir(extensionsDir, { recursive: true });

  const commonArgs = [
    `--extensions-dir=${extensionsDir}`,
    `--user-data-dir=${userDataDir}`,
    "--disable-workspace-trust",
    "--skip-welcome",
    "--skip-release-notes",
    "--disable-telemetry",
    "--locale=en",
  ];
  const disableExtension = spec.extraLaunchArgs.some((arg) =>
    arg.startsWith("--disable-extension="),
  );

  entry.observed.launch = {
    extensionDevelopmentPath: CONSUMER_FIXTURE_REL,
    extensionTestsPath: spec.hostTestRel,
    workspace: "<workspace-root>",
    workspaceFile: WORKSPACE_FILE_NAME,
    workspaceProjects: WORKSPACE_PROJECTS.map((project) => project.name),
    isolatedProfile: "<isolated-profile>",
    disableExtension: disableExtension ? EXTENSION_ID : null,
  };

  // --- Real CLI: install the scenario's VSIX (if any) into the isolated profile.
  try {
    const vsixPath = spec.install === undefined ? undefined : spec.install(context);
    if (vsixPath !== undefined) {
      const installed = runVSCodeCli(
        context.vscodeExecutablePath,
        commonArgs,
        ["--install-extension", vsixPath, "--force"],
        `${spec.name}: install-extension`,
      );
      entry.observed.install = {
        extension: spec.expectedInstalled[0] ?? null,
        stdoutTail: installed.stdout.trim().split(/\r?\n/).filter(Boolean).slice(-4),
      };
    } else {
      entry.observed.install = null;
    }
    const listed = runVSCodeCli(
      context.vscodeExecutablePath,
      commonArgs,
      ["--list-extensions", "--show-versions"],
      `${spec.name}: list-extensions`,
    );
    const installedExtensions = listed.stdout
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    entry.observed.installedExtensions = installedExtensions;
    for (const expected of spec.expectedInstalled) {
      assert(
        installedExtensions.includes(expected),
        `scenario ${spec.name}: installed extension list must contain ${expected}, saw: ${installedExtensions.join(", ") || "<empty>"}`,
      );
    }
    for (const unexpected of spec.unexpectedInstalled) {
      assert(
        !installedExtensions.includes(unexpected),
        `scenario ${spec.name}: installed extension list must not contain ${unexpected}`,
      );
    }
  } catch (error) {
    entry.result = "FAIL";
    entry.error = errorMessage(error);
    return entry;
  }

  // --- Real Extension Host launch.
  const workspaceHashBefore = hashTree(context.workspaceDir);
  let runError;
  try {
    await runTests({
      vscodeExecutablePath: context.vscodeExecutablePath,
      extensionDevelopmentPath: path.join(context.root, CONSUMER_FIXTURE_REL),
      extensionTestsPath: path.join(context.root, spec.hostTestRel),
      launchArgs: [context.workspaceFile, ...commonArgs, ...spec.extraLaunchArgs],
      extensionTestsEnv: {
        A2_SCENARIO: spec.name,
        A2_REPORT_OUT: hostEvidencePath,
        A2_PROBE_OUT: probeOutPath,
      },
    });
  } catch (error) {
    runError = error;
  }
  const workspaceChanged = diffHashes(workspaceHashBefore, hashTree(context.workspaceDir));
  entry.observed.workspaceChangedFiles = workspaceChanged;
  entry.observed.workspaceUnchanged = workspaceChanged.length === 0;

  // --- Host evidence (written by the test when A2_REPORT_OUT is set).
  let hostEvidence;
  if (existsSync(hostEvidencePath)) {
    try {
      hostEvidence = JSON.parse(await readFile(hostEvidencePath, "utf8"));
    } catch (error) {
      entry.observed.hostEvidenceParseError = errorMessage(error);
    }
  }
  if (hostEvidence !== undefined && typeof hostEvidence === "object" && hostEvidence !== null) {
    entry.assertions = Array.isArray(hostEvidence.assertions) ? hostEvidence.assertions : [];
    if (
      hostEvidence.observed !== undefined &&
      typeof hostEvidence.observed === "object" &&
      hostEvidence.observed !== null &&
      !Array.isArray(hostEvidence.observed)
    ) {
      entry.observed = { ...entry.observed, ...hostEvidence.observed };
    }
    entry.observed.hostTest = {
      scenario: hostEvidence.scenario ?? null,
      completed: hostEvidence.completed === true,
      wroteEvidence: true,
    };
    if (typeof hostEvidence.error === "string" && hostEvidence.error !== "") {
      entry.error = hostEvidence.error;
    }
  } else {
    entry.observed.hostTest = { wroteEvidence: false };
  }

  // --- Consumer probe report written through A2_PROBE_OUT.
  const probeReportWritten = existsSync(probeOutPath);
  entry.observed.probeReportWritten = probeReportWritten;
  if (probeReportWritten) {
    try {
      entry.observed.probeReport = JSON.parse(await readFile(probeOutPath, "utf8"));
    } catch (error) {
      entry.observed.probeReportParseError = errorMessage(error);
    }
  }

  if (runError !== undefined) {
    entry.result = "FAIL";
    if (entry.error === null) entry.error = errorMessage(runError);
  } else if (entry.error !== null) {
    entry.result = "FAIL";
  } else if (hostEvidence === undefined) {
    entry.result = "FAIL";
    entry.error = "the host test resolved but did not write A2_REPORT_OUT evidence";
  } else if (spec.expectsProbeReport && !probeReportWritten) {
    entry.result = "FAIL";
    entry.error = "the normal probe did not write A2_PROBE_OUT";
  } else if (!spec.expectsProbeReport && probeReportWritten) {
    entry.result = "FAIL";
    entry.error = "a probe report was written even though A1 was unavailable or incompatible";
  } else if (workspaceChanged.length > 0) {
    entry.result = "FAIL";
    entry.error = `the scenario modified the fixture workspace: ${workspaceChanged.join(", ")}`;
  } else {
    entry.result = "PASS";
  }
  entry.hostRunExitCode =
    runError === undefined
      ? 0
      : typeof runError === "object" && runError !== null && typeof runError.code === "number"
        ? runError.code
        : 1;
  return entry;
}

/**
 * Run the full A2 consumer acceptance.
 * @param {{root?: string, keep?: boolean, vscodePath?: string, out?: string}} [options]
 */
export async function runA2Consumer(options = {}) {
  const root = path.resolve(options.root ?? DEFAULT_ROOT);
  const keep = options.keep === true;
  const createdScratch = await mkdtemp(path.join(os.tmpdir(), "ssn-a2-consumer-"));
  // On Windows `os.tmpdir()` can be an 8.3 short path (e.g. C:\Users\Z00587~1\...).
  // VS Code would hand that short form to the workspace folder URI while A1's
  // scan stores resources through `fs.promises.realpath` (long form), which
  // makes `resolveResource` reject the short-path workspace as outside. Use the
  // canonical long form for the whole fixture so both sides observe one path.
  let scratch = createdScratch;
  try {
    scratch = await realpath(createdScratch);
  } catch {
    scratch = createdScratch;
  }
  const workspaceDir = path.join(scratch, WORKSPACE_NAME);
  const workspaceFile = path.join(workspaceDir, WORKSPACE_FILE_NAME);

  const report = {
    generatedAt: new Date().toISOString(),
    vscodeVersion: null,
    a1VsixSha256: null,
    environment: {
      platform: process.platform,
      nodeVersion: process.version,
      release: os.release(),
    },
    setup: {
      tempRootForm: scratch === createdScratch ? "as-created" : "canonical-realpath",
      workspace: {
        layout: "multi-root .code-workspace",
        workspaceFile: WORKSPACE_FILE_NAME,
        projects: WORKSPACE_PROJECTS.map((project) => project.name),
      },
    },
    scenarios: [],
    passed: 0,
    failed: 0,
    ok: false,
  };

  const context = {
    root,
    scratch,
    workspaceDir,
    workspaceFile,
    blockers: {},
    vscodeExecutablePath: undefined,
    a1Vsix: undefined,
    stubVsix: undefined,
    profileDirs: [],
  };

  const previousElectronRunAsNode = process.env.ELECTRON_RUN_AS_NODE;
  delete process.env.ELECTRON_RUN_AS_NODE;
  try {
    // --- Preflight fixture files (never build or patch them implicitly).
    const missingConsumer = [
      `${CONSUMER_FIXTURE_REL}/package.json`,
      `${CONSUMER_FIXTURE_REL}/tsconfig.json`,
      `${CONSUMER_FIXTURE_REL}/src/extension.ts`,
    ].filter((rel) => !existsSync(path.join(root, rel)));
    if (missingConsumer.length > 0) {
      context.blockers.consumerFixture = `missing ${missingConsumer.join(", ")}`;
    }
    const missingHostTests = [
      `${HOST_TEST_DIR_REL}/index.cjs`,
      `${HOST_TEST_DIR_REL}/no-a1.cjs`,
      `${HOST_TEST_DIR_REL}/api-version-mismatch.cjs`,
    ].filter((rel) => !existsSync(path.join(root, rel)));
    if (missingHostTests.length > 0) {
      context.blockers.hostTests = `missing ${missingHostTests.join(", ")}`;
    }
    const missingStub = [
      `${STUB_FIXTURE_REL}/package.json`,
      `${STUB_FIXTURE_REL}/tsconfig.json`,
      `${STUB_FIXTURE_REL}/src/extension.ts`,
    ].filter((rel) => !existsSync(path.join(root, rel)));
    if (missingStub.length > 0) {
      context.blockers.stubFixture = `missing ${missingStub.join(", ")}`;
    }

    // --- Build the A2 consumer fixture.
    if (context.blockers.consumerFixture !== undefined) {
      context.blockers.consumerBuild = context.blockers.consumerFixture;
    } else {
      try {
        report.setup.consumerBuild = runPnpmTsc(
          root,
          `${CONSUMER_FIXTURE_REL}/tsconfig.json`,
          "A2 consumer fixture",
        );
      } catch (error) {
        context.blockers.consumerBuild = errorMessage(error);
      }
    }

    // --- Build + package the API v2 stub.
    if (context.blockers.stubFixture !== undefined) {
      context.blockers.stubBuild = context.blockers.stubFixture;
    } else {
      try {
        report.setup.stubBuild = runPnpmTsc(
          root,
          `${STUB_FIXTURE_REL}/tsconfig.json`,
          "API v2 stub",
        );
      } catch (error) {
        context.blockers.stubBuild = errorMessage(error);
      }
    }
    if (context.blockers.stubBuild !== undefined) {
      context.blockers.stubVsix = context.blockers.stubBuild;
    } else {
      try {
        const stub = packageStubVsix(
          root,
          path.join(scratch, "vsix", `skill-package-explorer-${STUB_EXTENSION_VERSION}.vsix`),
        );
        context.stubVsix = stub.vsix;
        report.setup.stubVsix = {
          fileName: path.basename(stub.vsix),
          bytes: stub.bytes,
          sha256: stub.sha256,
        };
      } catch (error) {
        context.blockers.stubVsix = errorMessage(error);
      }
    }

    // --- Package the real A1 VSIX (requires the A1 build; never built here).
    if (existsSync(path.join(root, A1_ENTRY_REL)) && existsSync(path.join(root, A1_MANIFEST_REL))) {
      try {
        const packaged = packageExplorerVsix({ root });
        context.a1Vsix = packaged.vsix;
        report.a1VsixSha256 = packaged.sha256;
        report.setup.a1Vsix = {
          fileName: path.basename(packaged.vsix),
          bytes: packaged.bytes,
          entries: packaged.entryCount,
          sha256: packaged.sha256,
        };
      } catch (error) {
        context.blockers.a1Vsix = errorMessage(error);
      }
    } else {
      context.blockers.a1Vsix = `A1 build missing: ${A1_ENTRY_REL} (run pnpm run build:package-explorer)`;
    }

    // --- Multi-root fixture workspace (normal, ready, orphan-Lock) scanned by A1.
    try {
      await createFixtureWorkspace(workspaceDir);
    } catch (error) {
      context.blockers.workspace = errorMessage(error);
    }

    // --- Real VS Code 1.150.0 (cached download unless --vscode-path is given).
    try {
      const executablePath = options.vscodePath ?? (await downloadVsCode());
      assert(existsSync(executablePath), `VS Code executable not found: ${executablePath}`);
      const version = readVSCodeVersion(executablePath);
      if (version === undefined) {
        if (options.vscodePath === undefined) {
          throw new Error("cannot determine the downloaded VS Code version from product.json");
        }
        report.vscodeVersion = null;
      } else {
        report.vscodeVersion = version;
        if (options.vscodePath === undefined) {
          assert(
            version === VSCODE_VERSION,
            `downloaded VS Code is ${version}, expected ${VSCODE_VERSION}`,
          );
        }
      }
      context.vscodeExecutablePath = executablePath;
    } catch (error) {
      context.blockers.vscode = errorMessage(error);
    }

    // --- Four real scenarios.
    for (const spec of SCENARIOS) {
      const entry = await runScenario(spec, context);
      report.scenarios.push(entry);
    }
    const failed = report.scenarios.filter((entry) => entry.result !== "PASS");
    report.passed = report.scenarios.length - failed.length;
    report.failed = failed.length;
    report.ok = report.scenarios.length === SCENARIOS.length && failed.length === 0;
    report.exitCode = report.ok ? 0 : 1;
    report.command = RUNNER_COMMAND;
    report.setup.blockers = { ...context.blockers };
  } finally {
    if (previousElectronRunAsNode === undefined) {
      delete process.env.ELECTRON_RUN_AS_NODE;
    } else {
      process.env.ELECTRON_RUN_AS_NODE = previousElectronRunAsNode;
    }
    if (!keep) await rm(scratch, { recursive: true, force: true });
  }

  // --- Sanitized evidence: never write a real user-profile or temp path.
  const evidencePath = options.out ?? path.join(root, EVIDENCE_REL);
  const tempRoot = os.tmpdir();
  let tempRootCanonical = tempRoot;
  try {
    tempRootCanonical = await realpath(tempRoot);
  } catch {
    tempRootCanonical = tempRoot;
  }
  const home = os.homedir();
  let homeCanonical = home;
  try {
    homeCanonical = await realpath(home);
  } catch {
    homeCanonical = home;
  }
  const projectRoots = WORKSPACE_PROJECTS.map((project) => path.join(workspaceDir, project.name));
  const replacements = [
    ...context.profileDirs.map((directory) => [directory, "<isolated-profile>"]),
    [projectRoots[0], "<normal-project>"],
    [projectRoots[1], "<ready-project>"],
    [projectRoots[2], "<orphan-project>"],
    [projectRoots[3], "<standalone-project>"],
    [workspaceFile, "<workspace-file>"],
    [workspaceDir, "<workspace-root>"],
    [scratch, "<temp-root>"],
    [tempRootCanonical, "<temp-root>"],
    [tempRoot, "<temp-root>"],
    [root, "<repository>"],
    [homeCanonical, "<user-profile>"],
    [home, "<user-profile>"],
  ];
  const sanitized = sanitizeValue(report, replacements);
  const evidenceRel = path.relative(root, evidencePath).split(path.sep).join("/");
  sanitized.evidencePath =
    evidenceRel.startsWith("..") || path.isAbsolute(evidenceRel) ? "<custom-out>" : evidenceRel;
  const serialized = `${JSON.stringify(sanitized, null, 2)}\n`;
  assert(
    !/[A-Za-z]:[\\/]+Users[\\/]/i.test(serialized),
    "evidence must not contain an absolute user profile path",
  );
  assert(!serialized.includes(scratch), "evidence must not contain the temporary scratch path");
  await mkdir(path.dirname(evidencePath), { recursive: true });
  await writeFile(evidencePath, serialized, "utf8");
  return sanitized;
}

async function main() {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(errorMessage(error));
    return 2;
  }
  if (options.help) {
    console.log(USAGE);
    return 0;
  }
  try {
    const report = await runA2Consumer(options);
    if (options.json) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      console.log(`package-explorer A2 consumer acceptance: ${report.ok ? "PASS" : "FAIL"}`);
      console.log(`  vscode: ${report.vscodeVersion ?? "unknown"}`);
      console.log(`  a1 vsix sha256: ${report.a1VsixSha256 ?? "not-built"}`);
      for (const scenario of report.scenarios) {
        console.log(`  scenario ${scenario.name}: ${scenario.result}`);
        if (scenario.blocker) console.log(`    blocker: ${scenario.blocker.split("\n")[0]}`);
        else if (scenario.error) console.log(`    error: ${scenario.error.split("\n")[0]}`);
      }
      console.log(`  evidence: ${report.evidencePath ?? "not-written"}`);
    }
    return report.ok ? 0 : 1;
  } catch (error) {
    console.error(`package-explorer A2 consumer acceptance: FAIL\n  ${errorMessage(error)}`);
    return 1;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main();
}

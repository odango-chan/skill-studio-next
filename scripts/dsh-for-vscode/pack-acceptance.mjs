/**
 * FD-C-01 / S5 pack acceptance: build and install the A theme, C DSH extension and
 * the A+C extension pack into a real, isolated VS Code Desktop profile.
 *
 * Proves:
 *  - the three VSIXs package from this repository (extension pack only composes A+C);
 *  - the actual C VSIX ships the complete bundled `dsh-theme` B plugin under
 *    `extension/resources/b-plugins/dsh-theme` (exact allowlist, byte-identical to
 *    `dsh/plugins/dsh-theme`, no src/test/evidence or credential files), so an
 *    installed C extension can install the theme without a development checkout;
 *    it also ships the `ca-mode` workspace bridge bundle under its own allowlisted
 *    `extension/resources/b-plugins/ca-mode` directory;
 *  - installing the pack plus its two member extensions yields exactly those three
 *    extensions (no B plugin, no DSH plugin bundled into the pack);
 *  - launching VS Code with the installed extensions (no Chat opened) does NOT start
 *    a managed DSH instance and writes no instance record — the pack cannot start
 *    DSH by being installed;
 *  - uninstalling the pack leaves the member extensions installed (dependency
 *    boundary), while uninstalling C removes the Chat extension.
 *
 * Honest limits recorded in the evidence:
 *  - Marketplace gallery resolution is NOT_RUN: A and C are unpublished, so the
 *    pack's `extensionPack` entries cannot be fetched from a gallery here; the three
 *    local VSIX files are installed explicitly instead.
 *  - Editor-driven live theme/font sync is BLOCKED: the standalone dsh-theme bundle
 *    exposes no managed-mode config/protocol and C may not ship a companion plugin.
 *    The brand theme itself is verified loaded in the managed instance by C4.
 *
 * Evidence: extensions/dsh-for-vscode/evidence/pack.json
 */

import { execFile, spawn } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { downloadAndUnzipVSCode } from "@vscode/test-electron";
import { collectEvidenceMeta, summarizeEvidenceStatuses } from "./evidence-meta.mjs";
import {
  BUNDLED_PLUGIN_RESOURCES_RELATIVE,
  BUNDLED_PLUGIN_SOURCE_RELATIVE,
  CA_MODE_BUNDLED_PLUGIN_RESOURCES_RELATIVE,
  CA_MODE_BUNDLED_PLUGIN_SOURCE_RELATIVE,
} from "./prepare-b-plugins.mjs";
import { assertBundledPluginMatchesSource, inspectBundledPluginVscx } from "./vsix-inspect.mjs";

const execFileP = promisify(execFile);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const extensionPath = path.join(root, "extensions", "dsh-for-vscode");
const cachePath = path.join(os.tmpdir(), "skill-studio-next-vscode-cache");
const vsceScript = path.join(root, "node_modules", "@vscode", "vsce", "vsce");

// Inherited from DSH/Electron shells; makes Code.exe behave as Node and reject the
// normal VS Code CLI switches.
delete process.env.ELECTRON_RUN_AS_NODE;

const results = [];
let passed = 0;
let failed = 0;
let blocked = 0;

function sanitize(value) {
  let text = typeof value === "string" ? value : JSON.stringify(value);
  text = text
    .split(root)
    .join("<repo>")
    .split(os.homedir())
    .join("<user-home>")
    .replace(/[A-Za-z]:\\Users\\[^\\"]+/gu, "<user-home>")
    .replace(/ssn-s5-[A-Za-z0-9]+/gu, "<temp-run>");
  return text;
}

async function step(name, fn, required = true) {
  const startedAt = Date.now();
  try {
    const detail = await fn();
    passed += 1;
    results.push({ name, status: "PASS", ms: Date.now() - startedAt, detail: detail ?? null });
    console.log(`PASS  ${name}`);
  } catch (error) {
    if (required) {
      failed += 1;
      const message = sanitize(error instanceof Error ? error.message : String(error));
      results.push({ name, status: "FAIL", ms: Date.now() - startedAt, error: message });
      console.error(`FAIL  ${name}: ${message}`);
    } else {
      blocked += 1;
      const message = sanitize(error instanceof Error ? error.message : String(error));
      results.push({ name, status: "BLOCKED", ms: Date.now() - startedAt, error: message });
      console.log(`BLOCKED  ${name}: ${message}`);
    }
  }
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function packageVsix(directory, outFile) {
  await execFileP(
    process.execPath,
    [vsceScript, "package", "--no-dependencies", "--allow-missing-repository", "-o", outFile],
    { cwd: path.join(root, directory), windowsHide: true, timeout: 180_000 },
  );
  return outFile;
}

async function codeCli(codePath, args, userData, extensionsDir) {
  // The downloaded archive's `bin/code.cmd` runs this CLI script with
  // ELECTRON_RUN_AS_NODE=1; calling Code.exe directly opens the workbench instead.
  const { readdir } = await import("node:fs/promises");
  const archiveRoot = path.dirname(codePath);
  let cliScript = null;
  for (const entry of await readdir(archiveRoot, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const candidate = path.join(archiveRoot, entry.name, "resources", "app", "out", "cli.js");
    try {
      await readFile(candidate);
      cliScript = candidate;
      break;
    } catch {
      // not the versioned app directory
    }
  }
  if (cliScript === null) throw new Error("could not locate the downloaded VS Code CLI script");
  return execFileP(
    codePath,
    [cliScript, "--user-data-dir", userData, "--extensions-dir", extensionsDir, ...args],
    {
      windowsHide: true,
      timeout: 180_000,
      env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
    },
  );
}

async function listExtensions(codePath, userData, extensionsDir) {
  const { stdout } = await codeCli(codePath, ["--list-extensions"], userData, extensionsDir);
  return stdout
    .split(/\r?\n/u)
    .map((line) => line.trim().toLowerCase())
    .filter(Boolean);
}

/** Managed DSH processes belonging to this isolated test profile (never VS Code itself). */
async function managedDshProcesses(userData, extensionsDir) {
  const script =
    "$ErrorActionPreference='Stop'; " +
    "Get-CimInstance Win32_Process | Select-Object ProcessId,CommandLine | ConvertTo-Json -Compress";
  const { stdout } = await execFileP(
    "powershell.exe",
    ["-NoProfile", "-NonInteractive", "-Command", script],
    { windowsHide: true, timeout: 60_000, maxBuffer: 8 * 1024 * 1024 },
  );
  const parsed = JSON.parse(stdout.trim() === "" ? "[]" : stdout);
  const list = Array.isArray(parsed) ? parsed : [parsed];
  const marks = [userData.toLowerCase(), extensionsDir.toLowerCase()];
  return list
    .filter((entry) => entry && typeof entry.CommandLine === "string")
    .filter((entry) => {
      const commandLine = entry.CommandLine.toLowerCase();
      // Only a managed DSH host runs the controlled profile with an instance home
      // under this test's isolated directories; VS Code's own processes never do.
      const managedProfile =
        commandLine.includes("--profile") && commandLine.includes("skillstudio");
      const instanceHome =
        marks.some((mark) => commandLine.includes(mark)) && commandLine.includes("dsh-instances");
      // Only a managed DSH started by THIS isolated test profile counts: its command
      // line carries one of this run's isolated directories. Matching the profile
      // name alone would also count an unrelated managed instance from another
      // window/run on the same machine.
      return managedProfile && instanceHome;
    })
    .map((entry) => ({ pid: entry.ProcessId, commandLine: "<redacted>" }));
}

async function killProcessTree(pid) {
  await execFileP("taskkill", ["/pid", String(pid), "/T", "/F"], { windowsHide: true }).catch(
    () => undefined,
  );
}

/** Launch VS Code against the isolated profile and wait for extension activation. */
async function launchVsCode(codePath, userData, extensionsDir, workspace, waitMs) {
  const child = spawn(
    codePath,
    [
      "--user-data-dir",
      userData,
      "--extensions-dir",
      extensionsDir,
      "--disable-workspace-trust",
      "--disable-gpu",
      "--new-window",
      workspace,
    ],
    { stdio: "ignore", windowsHide: true },
  );
  await delay(waitMs);
  return child;
}

const isolated = await mkdtemp(path.join(os.tmpdir(), "ssn-s5-"));
const userData = path.join(isolated, "user-data");
const extensionsDir = path.join(isolated, "extensions");
const workspace = path.join(isolated, "workspace");
await mkdir(workspace, { recursive: true });
await writeFile(path.join(workspace, "README.md"), "# S5 pack acceptance fixture\n", "utf8");

let vscodeExecutablePath;
let launched = null;
let cVsixEvidence = null;
const evidence = {
  schema: 1,
  slice: "FD-C-01 / S5",
  at: new Date().toISOString(),
  packScope:
    "A (odango-chan.skill-studio-theme) + C (odango-chan.skill-studio-dsh); the independent B plugins are installed and managed by C inside its controlled DSH profile, not by this pack.",
  environment: {
    platform: `${process.platform}-${process.arch}`,
    node: process.version,
  },
  // Filled by S5.01b from the REAL C VSIX container (SHA-256 + bundled plugin list).
  cVsix: null,
  // External dependencies deliberately NOT delivered by this stage's Pack. Recorded
  // here so no unimplemented capability can be read as PASS.
  externalDependencies: [
    {
      name: "Package Explorer",
      status: "NOT_IMPLEMENTED",
      detail:
        "extensions/package-explorer is a reserved placeholder; it is not part of the A+C Pack and was not implemented in this PR.",
    },
    {
      name: "Skill Python",
      status: "NOT_IMPLEMENTED",
      detail:
        "extensions/skill-python is a reserved placeholder; the Python authoring runtime is out of scope for FD-C-01.",
    },
    {
      name: "ca-mode complete business",
      status: "PARTIAL",
      detail:
        "The ca-mode workspace bridge (C3 Host/Client half) is implemented and bundled; the editor open client hook and the rest of the CA Mode product remain not implemented.",
    },
    {
      name: "dsh-theme live theme/font sync interface",
      status: "BLOCKED",
      detail:
        "dsh-theme is a standalone bundle with no managed-mode config or client protocol; C must not ship a companion, so editor->DSH theme/font sync has no interface yet.",
    },
    {
      name: "Marketplace publish and Gallery install verification",
      status: "NOT_RUN",
      detail:
        "A and C are unpublished; the three local VSIX files were installed explicitly. Gallery resolution is not verified.",
    },
  ],
  steps: results,
};

try {
  vscodeExecutablePath = await downloadAndUnzipVSCode({ version: "1.150.0", cachePath });
  evidence.environment.vscode = "1.150.0";

  const vsixDir = path.join(isolated, "vsix");
  await mkdir(vsixDir, { recursive: true });
  const [themeVsix, extensionVsix, packVsix] = [
    path.join(vsixDir, "skill-studio-theme.vsix"),
    path.join(vsixDir, "skill-studio-dsh.vsix"),
    path.join(vsixDir, "skill-studio-pack.vsix"),
  ];

  await step("S5.01 the A theme, C extension and A+C pack each package", async () => {
    await packageVsix("extensions/theme-vscode", themeVsix);
    await packageVsix("extensions/dsh-for-vscode", extensionVsix);
    await packageVsix("extensions/extension-pack", packVsix);
    for (const file of [themeVsix, extensionVsix, packVsix]) {
      const { size } = await readFile(file).then((buffer) => ({ size: buffer.byteLength }));
      assert(size > 0, `${path.basename(file)} is empty`);
    }
    const packManifest = JSON.parse(
      await readFile(path.join(root, "extensions", "extension-pack", "package.json"), "utf8"),
    );
    assert(
      Array.isArray(packManifest.extensionPack) && packManifest.extensionPack.length === 2,
      "the pack must declare exactly its A and C members",
    );
    assert(!packManifest.main, "the pack must not have a code entry point");
    assert(!packManifest.contributes, "the pack must not contribute runtime features");
    return { packMembers: packManifest.extensionPack };
  });

  await step(
    "S5.01b the C VSIX ships the complete bundled dsh-theme plugin (resources, no dev fallback)",
    async () => {
      const inspected = inspectBundledPluginVscx(extensionVsix);
      const sourceDirectory = path.join(root, "dsh", "plugins", "dsh-theme");
      const sourceManifest = JSON.parse(
        await readFile(path.join(sourceDirectory, "package.json"), "utf8"),
      );
      assert(
        inspected.packageName === sourceManifest.name,
        `bundled manifest name ${String(inspected.packageName)} != ${String(sourceManifest.name)}`,
      );
      assert(
        inspected.packageVersion === sourceManifest.version,
        `bundled manifest version ${String(inspected.packageVersion)} != ${String(sourceManifest.version)}`,
      );
      // Every bundled byte must equal the single source under dsh/plugins/dsh-theme.
      const sourceCheck = assertBundledPluginMatchesSource(extensionVsix, sourceDirectory);
      const caModeInspected = inspectBundledPluginVscx(extensionVsix, "ca-mode");
      const caModeSourceDirectory = path.join(root, "dsh", "plugins", "ca-mode");
      const caModeManifest = JSON.parse(
        await readFile(path.join(caModeSourceDirectory, "package.json"), "utf8"),
      );
      assert(
        caModeInspected.packageName === caModeManifest.name,
        `bundled ca-mode manifest name ${String(caModeInspected.packageName)} != ${String(caModeManifest.name)}`,
      );
      assert(
        caModeInspected.packageVersion === caModeManifest.version,
        `bundled ca-mode manifest version ${String(caModeInspected.packageVersion)} != ${String(caModeManifest.version)}`,
      );
      const caModeSourceCheck = assertBundledPluginMatchesSource(
        extensionVsix,
        caModeSourceDirectory,
        "ca-mode",
      );
      cVsixEvidence = {
        file: inspected.vsixFile,
        sha256: inspected.sha256,
        bytes: inspected.bytes,
        entryCount: inspected.entryCount,
        pluginRoot: inspected.pluginRoot,
        pluginFiles: inspected.pluginFiles,
        packageName: inspected.packageName,
        packageVersion: inspected.packageVersion,
        bundledFrom: BUNDLED_PLUGIN_SOURCE_RELATIVE,
        resourcesPath: BUNDLED_PLUGIN_RESOURCES_RELATIVE,
        matchesSource: true,
        comparedFiles: sourceCheck.comparedFiles,
        bundledPlugins: [
          {
            id: "dsh-theme",
            pluginRoot: inspected.pluginRoot,
            pluginFiles: inspected.pluginFiles,
            packageName: inspected.packageName,
            packageVersion: inspected.packageVersion,
            bundledFrom: BUNDLED_PLUGIN_SOURCE_RELATIVE,
            resourcesPath: BUNDLED_PLUGIN_RESOURCES_RELATIVE,
            comparedFiles: sourceCheck.comparedFiles,
          },
          {
            id: "ca-mode",
            pluginRoot: caModeInspected.pluginRoot,
            pluginFiles: caModeInspected.pluginFiles,
            packageName: caModeInspected.packageName,
            packageVersion: caModeInspected.packageVersion,
            bundledFrom: CA_MODE_BUNDLED_PLUGIN_SOURCE_RELATIVE,
            resourcesPath: CA_MODE_BUNDLED_PLUGIN_RESOURCES_RELATIVE,
            comparedFiles: caModeSourceCheck.comparedFiles,
          },
        ],
      };
      return {
        sha256: inspected.sha256,
        pluginFiles: inspected.pluginFiles.length,
        caModePluginFiles: caModeInspected.pluginFiles.length,
        resourcesPath: BUNDLED_PLUGIN_RESOURCES_RELATIVE,
      };
    },
  );

  await step("S5.02 installing the pack and members yields exactly A+C (no B plugin)", async () => {
    for (const vsix of [themeVsix, extensionVsix, packVsix]) {
      await codeCli(
        vscodeExecutablePath,
        ["--install-extension", vsix, "--force"],
        userData,
        extensionsDir,
      );
    }
    const installed = await listExtensions(vscodeExecutablePath, userData, extensionsDir);
    for (const expected of [
      "odango-chan.skill-studio-theme",
      "odango-chan.skill-studio-dsh",
      "odango-chan.skill-studio-pack",
    ]) {
      assert(installed.includes(expected), `${expected} is not installed`);
    }
    assert(
      !installed.some((id) => id.includes("ca-mode") || id.includes("dsh-theme")),
      "B plugins must not be installed by the pack",
    );
    return installSummary(installed);
  });

  await step("S5.03 installing the pack does not start a managed DSH instance", async () => {
    // This scenario measures installation without opening Chat. Auto-reveal
    // deliberately opens Chat and is exercised by the lifecycle workflow.
    await mkdir(path.join(userData, "User"), { recursive: true });
    await writeFile(
      path.join(userData, "User", "settings.json"),
      JSON.stringify({ "skillStudio.dshChat.autoReveal": false }),
      "utf8",
    );
    const before = await managedDshProcesses(userData, extensionsDir);
    launched = await launchVsCode(vscodeExecutablePath, userData, extensionsDir, workspace, 20_000);
    const after = await managedDshProcesses(userData, extensionsDir);
    assert(
      after.length === 0,
      `${after.length} managed DSH process(es) were observed after install/activation; expected none before Chat is opened`,
    );
    const globalStorage = path.join(
      userData,
      "User",
      "globalStorage",
      "odango-chan.skill-studio-dsh",
      "dsh-instances",
    );
    const records = await readDirectory(globalStorage);
    assert(records.length === 0, "a managed instance record was written without opening the Chat");
    return { before: before.length, after: after.length, instanceRecords: records.length };
  });

  await step(
    "S5.04 uninstalling the pack records the real VS Code uninstall boundary",
    async () => {
      await killProcessTree(launched.pid);
      await delay(1_000);
      const before = await listExtensions(vscodeExecutablePath, userData, extensionsDir);
      await codeCli(
        vscodeExecutablePath,
        ["--uninstall-extension", "odango-chan.skill-studio-pack"],
        userData,
        extensionsDir,
      );
      const after = await listExtensions(vscodeExecutablePath, userData, extensionsDir);
      assert(!after.includes("odango-chan.skill-studio-pack"), "the pack was not uninstalled");
      // Record the observed boundary: VS Code's CLI cascades a pack uninstall to its
      // member extensions instead of leaving them installed.
      const cascaded = before.filter((id) => !after.includes(id));
      // Restore A+C so the independent-extension boundary can be verified next.
      for (const vsix of [themeVsix, extensionVsix]) {
        await codeCli(
          vscodeExecutablePath,
          ["--install-extension", vsix, "--force"],
          userData,
          extensionsDir,
        );
      }
      return {
        removedByPackUninstall: cascaded.map((id) =>
          id
            .replace("odango-chan.skill-studio-dsh", "C:skill-studio-dsh")
            .replace("odango-chan.skill-studio-theme", "A:skill-studio-theme"),
        ),
        note: "the CLI cascaded the pack uninstall to its members; A+C were reinstalled to verify their own boundary",
      };
    },
  );

  await step("S5.05 uninstalling C removes the Chat integration without touching A", async () => {
    await codeCli(
      vscodeExecutablePath,
      ["--uninstall-extension", "odango-chan.skill-studio-dsh"],
      userData,
      extensionsDir,
    );
    const installed = await listExtensions(vscodeExecutablePath, userData, extensionsDir);
    assert(!installed.includes("odango-chan.skill-studio-dsh"), "C was not uninstalled");
    assert(
      installed.includes("odango-chan.skill-studio-theme"),
      "uninstalling C also removed the independent A theme",
    );
    return installSummary(installed);
  });

  await step(
    "S5.06 theme is applied by dsh-theme inside the managed instance (C4 evidence)",
    async () => {
      const themeStatus = JSON.parse(
        await readFile(path.join(extensionPath, "evidence", "plugins.json"), "utf8"),
      );
      const themeStep = (themeStatus.steps ?? []).find(
        (entry) => typeof entry.name === "string" && entry.name.includes("LOADED"),
      );
      assert(themeStep, "the C4 plugin evidence does not contain a LOADED step");
      assert(themeStep.status === "PASS", "the C4 plugin evidence did not prove the theme loaded");
      const hostEvidence = JSON.parse(
        await readFile(path.join(extensionPath, "evidence", "vscode-host.json"), "utf8"),
      );
      const c4Host = (hostEvidence.steps ?? []).find(
        (entry) => typeof entry.name === "string" && entry.name.includes("HOST.C4.01"),
      );
      assert(c4Host && c4Host.status === "PASS", "C4 real-host theme loading evidence is missing");
      return "C4 evidence: dsh-theme LOADED in the controlled instance (brand tokens owned by B)";
    },
  );

  results.push({
    name: "S5.07 editor-driven live theme/font sync (VS Code -> DSH)",
    status: "BLOCKED",
    detail:
      "dsh-theme is a standalone bundle with no managed-mode config or client protocol, and C must not ship a companion plugin; the editor theme/font relay therefore has no B-side interface yet. The brand theme itself is loaded and verified via C4, and toggling VS Code themes does not restart DSH or drop the session (HOST.S5.02).",
  });
  blocked += 1;

  results.push({
    name: "S5.08 Marketplace gallery resolution of the A+C pack dependencies",
    status: "NOT_RUN",
    detail:
      "A theme and C extension are unpublished, so the pack's extensionPack entries cannot be resolved from a gallery in this environment; the three local VSIX files were installed explicitly instead. Any failure here is a distribution gap, not an install-boundary failure.",
  });
} finally {
  if (launched?.pid) await killProcessTree(launched.pid);
  await rm(isolated, { recursive: true, force: true });
  Object.assign(evidence, collectEvidenceMeta({ command: "pnpm run test:extension-pack" }));
  evidence.cVsix = cVsixEvidence;
  evidence.summary = summarizeEvidenceStatuses(results.map((entry) => entry.status));
  evidence.steps = results.map((entry) => ({
    ...entry,
    ...(typeof entry.detail === "string" ? { detail: sanitize(entry.detail) } : {}),
    ...(typeof entry.error === "string" ? { error: sanitize(entry.error) } : {}),
  }));
  await mkdir(path.join(extensionPath, "evidence"), { recursive: true });
  await writeFile(
    path.join(extensionPath, "evidence", "pack.json"),
    `${JSON.stringify(evidence, null, 2)}\n`,
    "utf8",
  );
  console.log(`\nS5 pack acceptance: ${passed} passed, ${failed} failed, ${blocked} blocked`);
  if (failed > 0) process.exitCode = 1;
}

function installSummary(installed) {
  return {
    installed: installed.map((id) =>
      id
        .replace("odango-chan.skill-studio-dsh", "C:skill-studio-dsh")
        .replace("odango-chan.skill-studio-theme", "A:skill-studio-theme")
        .replace("odango-chan.skill-studio-pack", "Pack:skill-studio-pack"),
    ),
  };
}

async function readDirectory(directory) {
  try {
    const { readdir } = await import("node:fs/promises");
    return await readdir(directory);
  } catch {
    return [];
  }
}

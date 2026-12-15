#!/usr/bin/env node
/**
 * FD-C-01 / C4 installed-extension acceptance (RV-02).
 *
 * Proves that a user who installs the REAL C VSIX (`odango-chan.skill-studio-dsh`)
 * can install `dsh-theme` from the installed extension's own shipped resources,
 * with no development checkout fallback:
 *
 *   1. package the actual C VSIX with `@vscode/vsce` and inspect the ZIP payload
 *      (complete, allowlisted, byte-identical `dsh-theme` bundle; see vsix-inspect.mjs);
 *   2. install that VSIX with the real VS Code CLI into a clean, isolated
 *      `--user-data-dir` / `--extensions-dir` profile, and verify the installed
 *      `resources/b-plugins/dsh-theme` is exactly the VSIX payload;
 *   3. launch a real VS Code Extension Host where `extensionDevelopmentPath` is only
 *      the test-only driver (`tests/fixtures/installed-plugin-driver`); the C
 *      extension under test is the INSTALLED one from `--extensions-dir`;
 *   4. the driver test (extensions/dsh-for-vscode/test/installed/index.ts) starts the
 *      managed DSH with the pinned 0.2.2-rc.5 launcher, asserts the installed
 *      extension's resolver selects its own resources (and never the repo), opens
 *      Chat, installs/loads `dsh-theme` through the native PluginManager, proves the
 *      controlled profile's `link:` dependency points at the installed resources and
 *      that `__DSH_BOOT__` lists the theme, uninstalls and reinstalls it, restarts
 *      the managed DSH, and finally uninstalls it while keeping Chat usable;
 *   5. uninstall the C VSIX through the VS Code CLI and verify the profile is clean.
 *
 * Requirements: the pinned DSH 0.2.2-rc.5 launcher (SSN_DSH_LAUNCHER or the
 * documented `%TEMP%\dsh-0.2.2-rc.5\node_modules\.bin\dsh.cmd`), VS Code 1.150.0 in
 * the shared cache, and a built extension with prepared resources
 * (`pnpm run build:extension`, which `pnpm run test:extension-installed-plugins` runs).
 *
 * Evidence: extensions/dsh-for-vscode/evidence/installed-plugins.json (the driver
 * writes the plugin steps; this script merges the VSIX/CLI lifecycle and provenance).
 * Exit code: non-zero when any required step FAILS.
 */

import { execFile } from "node:child_process";
import fs from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { downloadAndUnzipVSCode, runTests } from "@vscode/test-electron";
import { collectEvidenceMeta, summarizeEvidenceStatuses } from "./evidence-meta.mjs";
import {
  BUNDLED_PLUGIN_RESOURCES_RELATIVE,
  BUNDLED_PLUGIN_SOURCE_RELATIVE,
} from "./prepare-b-plugins.mjs";
import {
  assertBundledPluginMatchesSource,
  inspectBundledPluginVscx,
  verifyInstalledBundledPlugin,
} from "./vsix-inspect.mjs";

const execFileP = promisify(execFile);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const extensionPath = path.join(root, "extensions", "dsh-for-vscode");
const cachePath = path.join(os.tmpdir(), "skill-studio-next-vscode-cache");
const vsceScript = path.join(root, "node_modules", "@vscode", "vsce", "vsce");
const driverDirectory = path.join(root, "tests", "fixtures", "installed-plugin-driver");
const extensionTestsPath = path.join(extensionPath, "dist", "test", "installed", "index.js");
const evidencePath = path.join(extensionPath, "evidence", "installed-plugins.json");
const extensionManifest = JSON.parse(
  fs.readFileSync(path.join(extensionPath, "package.json"), "utf8"),
);
const EXTENSION_ID = "odango-chan.skill-studio-dsh";
const DRIVER_RELATIVE = "tests/fixtures/installed-plugin-driver";
const VSCODE_VERSION = "1.150.0";
const EXPECTED_DSH_VERSION = "0.2.2-rc.5";
const DEFAULT_LAUNCHER =
  process.platform === "win32"
    ? path.join(os.tmpdir(), "dsh-0.2.2-rc.5", "node_modules", ".bin", "dsh.cmd")
    : "";

// Inherited from DSH/Electron shells; makes Code.exe behave as Node and reject the
// normal VS Code CLI switches.
delete process.env.ELECTRON_RUN_AS_NODE;

let isolatedRoot = "";
let installedDirectory = null;
let cVsixEvidence = null;
let launcher = "";
let exitCode = 0;

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Replace absolute local paths with evidence-safe placeholders. */
function sanitize(value) {
  let text = typeof value === "string" ? value : JSON.stringify(value);
  // Windows may report the 8.3 short form (`C:\Users\Z00587~1\...`) while DSH
  // records the resolved long form; cover both, plus forward-slash variants.
  const variantsOf = (value) => {
    const variants = new Set();
    const add = (input) => {
      if (input === "") return;
      variants.add(input);
      variants.add(input.replaceAll("\\", "/"));
    };
    add(value);
    try {
      add(fs.realpathSync.native(value));
    } catch {
      // path may already be gone; the literal form still covers it
    }
    return [...variants];
  };
  const replacements = [];
  const tokenize = (paths, token) => {
    for (const pathValue of paths) {
      for (const variant of variantsOf(pathValue)) replacements.push([variant, token]);
    }
  };
  tokenize([root], "<repo>");
  tokenize([installedDirectory ?? ""], "<installed-extension-dir>");
  tokenize([extensionsDir], "<installed-extensions-dir>");
  tokenize([isolatedRoot], "<temp-run>");
  tokenize([os.tmpdir()], "<temp>");
  tokenize([os.homedir()], "<user-home>");
  for (const [needle, token] of replacements) {
    if (needle !== "") text = text.split(needle).join(token);
  }
  // DSH/pnpm may record the resolved long Windows temp path while the extension
  // host sees the 8.3 short form; collapse the long form explicitly.
  return text
    .replace(
      /[A-Za-z]:[/\\]Users[/\\][^/\\"]+[/\\]AppData[/\\]Local[/\\]Temp[/\\]ssn-installed-plugins-[A-Za-z0-9]+/gu,
      "<temp-run>",
    )
    .replace(/[A-Za-z]:[/\\]Users[/\\][^/\\"]+[/\\]AppData[/\\]Local[/\\]Temp/gu, "<temp>")
    .replace(/[A-Za-z]:\\Users\\[^\\"]+/gu, "<user-home>")
    .replace(/[A-Za-z]:\/Users\/[^/"]+/gu, "<user-home>")
    .replace(/ssn-installed-plugins-[A-Za-z0-9]+/gu, "<temp-run>");
}

function redactDeep(value) {
  if (typeof value === "string") return sanitize(value);
  if (Array.isArray(value)) return value.map((entry) => redactDeep(entry));
  if (isRecord(value)) {
    const out = {};
    for (const [key, entry] of Object.entries(value)) out[key] = redactDeep(entry);
    return out;
  }
  return value;
}

const evidenceMeta = collectEvidenceMeta({
  command: "pnpm run test:extension-installed-plugins",
  artifacts: ["extensions/dsh-for-vscode/dist", BUNDLED_PLUGIN_RESOURCES_RELATIVE],
});
const outerSteps = [];
let driverRun = { attempted: false, ok: false, error: null };
const vsixLifecycle = {
  vsixPath: null,
  install: null,
  listAfterInstall: [],
  uninstall: null,
  listAfterUninstall: [],
  installedDirectoryCleanup: null,
  installedPayloadMatchesVsix: false,
};

async function outerStep(name, fn) {
  const startedAt = Date.now();
  try {
    const detail = await fn();
    outerSteps.push({ name, status: "PASS", ms: Date.now() - startedAt, detail: detail ?? null });
    console.log(`PASS  ${name}`);
    return { ok: true, detail };
  } catch (error) {
    const message = sanitize(error instanceof Error ? error.message : String(error));
    outerSteps.push({ name, status: "FAIL", ms: Date.now() - startedAt, error: message });
    console.error(`FAIL  ${name}: ${message}`);
    return { ok: false, error: message };
  }
}

function notRun(name, detail) {
  outerSteps.push({ name, status: "NOT_RUN", detail });
  console.log(`NOT_RUN  ${name}: ${detail}`);
}

async function packageVsix(directory, outFile) {
  await execFileP(
    process.execPath,
    [vsceScript, "package", "--no-dependencies", "--allow-missing-repository", "-o", outFile],
    { cwd: directory, windowsHide: true, timeout: 180_000 },
  );
  return outFile;
}

async function codeCli(codePath, args, userData, extensionsDir) {
  const common = ["--user-data-dir", userData, "--extensions-dir", extensionsDir, ...args];
  if (process.platform !== "win32") {
    const env = { ...process.env };
    delete env.ELECTRON_RUN_AS_NODE;
    return execFileP(codePath, common, { timeout: 180_000, env });
  }
  // The downloaded archive's `bin/code.cmd` runs this CLI script with
  // ELECTRON_RUN_AS_NODE=1; calling Code.exe directly opens the workbench instead.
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
  return execFileP(codePath, [cliScript, ...common], {
    windowsHide: true,
    timeout: 180_000,
    env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
  });
}

async function listExtensions(codePath, userData, extensionsDir) {
  const { stdout } = await codeCli(codePath, ["--list-extensions"], userData, extensionsDir);
  return stdout
    .split(/\r?\n/u)
    .map((line) => line.trim().toLowerCase())
    .filter(Boolean);
}

async function findInstalledExtensionDirectory(extensionsDir) {
  let entries;
  try {
    entries = await readdir(extensionsDir);
  } catch {
    return null;
  }
  const matches = entries.filter((name) => name.startsWith(`${EXTENSION_ID}-`));
  if (matches.length !== 1) return null;
  return path.join(extensionsDir, matches[0]);
}

async function waitForInstalledExtensionDirectory(extensionsDir) {
  const deadline = Date.now() + 15_000;
  for (;;) {
    const directory = await findInstalledExtensionDirectory(extensionsDir);
    if (directory !== null) return directory;
    if (Date.now() >= deadline) return null;
    await delay(200);
  }
}

/** Managed DSH processes whose instance home lives under this isolated run. */
async function managedDshProcesses(isolated) {
  const marker = isolated.toLowerCase();
  if (process.platform === "win32") {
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
    return list
      .filter((entry) => entry && typeof entry.CommandLine === "string")
      .filter((entry) => {
        const commandLine = entry.CommandLine.toLowerCase();
        return (
          commandLine.includes(marker) &&
          commandLine.includes("--profile") &&
          commandLine.includes("skillstudio") &&
          commandLine.includes("dsh-instances")
        );
      })
      .map((entry) => entry.ProcessId);
  }
  try {
    const { stdout } = await execFileP("ps", ["-eo", "pid=,args="], {
      timeout: 30_000,
      maxBuffer: 8 * 1024 * 1024,
    });
    return stdout
      .split(/\r?\n/u)
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => /^(\d+)\s+(.*)$/u.exec(line))
      .filter((match) => match !== null)
      .filter((match) => {
        const commandLine = match[2].toLowerCase();
        return (
          commandLine.includes(marker) &&
          commandLine.includes("--profile") &&
          commandLine.includes("skillstudio") &&
          commandLine.includes("dsh-instances")
        );
      })
      .map((match) => Number(match[1]));
  } catch {
    return [];
  }
}

async function killProcessTree(pid) {
  if (process.platform === "win32") {
    await execFileP("taskkill", ["/pid", String(pid), "/T", "/F"], { windowsHide: true }).catch(
      () => undefined,
    );
    return;
  }
  try {
    process.kill(pid, "SIGTERM");
  } catch {
    // already gone
  }
}

const isolated = await mkdtemp(path.join(os.tmpdir(), "ssn-installed-plugins-"));
isolatedRoot = isolated;
const userData = path.join(isolated, "user-data");
const extensionsDir = path.join(isolated, "extensions");
const workspace = path.join(isolated, "workspace");
const vsixPath = path.join(isolated, "skill-studio-dsh.vsix");
await mkdir(userData, { recursive: true });
await mkdir(extensionsDir, { recursive: true });
await mkdir(workspace, { recursive: true });
await writeFile(
  path.join(workspace, "README.md"),
  "# Installed-plugin acceptance fixture\n",
  "utf8",
);
vsixLifecycle.vsixPath = vsixPath;

let vscodeExecutablePath = null;

try {
  const preflight = await outerStep(
    "INST.S.00 built resources, compiled installed test and pinned DSH launcher are available",
    async () => {
      const resourcesPackage = path.join(
        root,
        ...BUNDLED_PLUGIN_RESOURCES_RELATIVE.split("/"),
        "package.json",
      );
      assert(
        fs.existsSync(resourcesPackage),
        "the bundled dsh-theme resources are missing; run `pnpm run build:extension` first",
      );
      assert(
        fs.existsSync(extensionTestsPath),
        `the compiled installed-extension test is missing (${path.relative(root, extensionTestsPath)}); run \`pnpm run build:extension\` first`,
      );
      assert(fs.existsSync(driverDirectory), "the installed-plugin test driver fixture is missing");
      const configured = (process.env.SSN_DSH_LAUNCHER ?? "").trim();
      launcher = configured !== "" ? configured : DEFAULT_LAUNCHER;
      assert(
        launcher !== "",
        "no pinned DSH 0.2.2-rc.5 launcher is available; set SSN_DSH_LAUNCHER",
      );
      assert(
        fs.existsSync(launcher),
        `the pinned DSH launcher was not found at ${sanitize(launcher)}; set SSN_DSH_LAUNCHER`,
      );
      return {
        expectedDshVersion: EXPECTED_DSH_VERSION,
        launcher: sanitize(launcher),
        resourcesPath: BUNDLED_PLUGIN_RESOURCES_RELATIVE,
        sourcePath: BUNDLED_PLUGIN_SOURCE_RELATIVE,
      };
    },
  );

  if (preflight.ok) {
    const packaged = await outerStep(
      "INST.S.01 the real C VSIX packages and ships the complete bundled dsh-theme payload",
      async () => {
        await packageVsix(extensionPath, vsixPath);
        const inspected = inspectBundledPluginVscx(vsixPath);
        const sourceDirectory = path.join(root, ...BUNDLED_PLUGIN_SOURCE_RELATIVE.split("/"));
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
        const compared = assertBundledPluginMatchesSource(vsixPath, sourceDirectory);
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
          comparedFiles: compared.comparedFiles,
        };
        vsixLifecycle.install = {
          extensionId: EXTENSION_ID,
          extensionVersion: extensionManifest.version,
        };
        return {
          sha256: inspected.sha256,
          bytes: inspected.bytes,
          pluginFiles: inspected.pluginFiles.length,
        };
      },
    );

    if (packaged.ok) {
      const installed = await outerStep(
        "INST.S.02 the C VSIX installs with the VS Code CLI into a clean isolated profile",
        async () => {
          assert(cVsixEvidence !== null, "the C VSIX was not inspected");
          vscodeExecutablePath = await downloadAndUnzipVSCode({
            version: VSCODE_VERSION,
            cachePath,
          });
          await codeCli(
            vscodeExecutablePath,
            ["--install-extension", vsixPath, "--force"],
            userData,
            extensionsDir,
          );
          const extensions = await listExtensions(vscodeExecutablePath, userData, extensionsDir);
          assert(
            extensions.includes(EXTENSION_ID),
            `${EXTENSION_ID} is not in the isolated profile after install: ${JSON.stringify(extensions)}`,
          );
          const directory = await waitForInstalledExtensionDirectory(extensionsDir);
          assert(
            directory !== null,
            "VS Code did not unpack the C VSIX into the isolated extensions directory",
          );
          assert(
            !directory.toLowerCase().startsWith(root.toLowerCase()) &&
              !directory.toLowerCase().includes(`${path.sep}skill-studio-next${path.sep}`),
            "the installed extension directory is inside the development checkout",
          );
          const installedManifest = JSON.parse(
            await readFile(path.join(directory, "package.json"), "utf8"),
          );
          assert(
            installedManifest.publisher === "odango-chan" &&
              installedManifest.name === "skill-studio-dsh",
            `the installed extension is ${String(installedManifest.publisher)}.${String(installedManifest.name)}`,
          );
          assert(
            installedManifest.version === extensionManifest.version,
            `installed version ${String(installedManifest.version)} != packaged ${String(extensionManifest.version)}`,
          );
          const payload = verifyInstalledBundledPlugin(vsixPath, directory);
          vsixLifecycle.installedPayloadMatchesVsix = payload.matchesVsix;
          vsixLifecycle.listAfterInstall = extensions;
          vsixLifecycle.install = {
            ...vsixLifecycle.install,
            exitCode: 0,
            installedExtensionDirectory: directory,
            installedPluginFiles: payload.installedFiles,
            matchesVsix: payload.matchesVsix,
          };
          installedDirectory = directory;
          return {
            installed: EXTENSION_ID,
            installedExtensionDirectory: sanitize(directory),
            pluginFiles: payload.installedFiles.length,
            matchesVsix: payload.matchesVsix,
          };
        },
      );

      if (installed.ok) {
        await outerStep(
          "INST.S.03 the installed C extension resolves and loads dsh-theme from its own resources (real Extension Host + managed DSH)",
          async () => {
            assert(installedDirectory !== null, "the C VSIX is not installed");
            const driverEnvironment = {
              SSN_REPO_ROOT: root,
              SSN_REPO_EXTENSION_PATH: extensionPath,
              SSN_INSTALLED_ISOLATED: isolated,
              SSN_INSTALLED_USER_DATA_DIR: userData,
              SSN_INSTALLED_EXTENSIONS_DIR: extensionsDir,
              SSN_INSTALLED_EXTENSION_DIR: installedDirectory,
              SSN_INSTALLED_WORKSPACE: workspace,
              SSN_INSTALLED_VSIX_PATH: vsixPath,
              SSN_INSTALLED_VSIX: JSON.stringify(cVsixEvidence),
              SSN_INSTALLED_PLUGIN_FILES: JSON.stringify(cVsixEvidence.pluginFiles),
              SSN_DSH_LAUNCHER: launcher,
              SSN_DSH_EXPECTED_VERSION: EXPECTED_DSH_VERSION,
              SSN_EVIDENCE_OUTPUT: evidencePath,
              SSN_EVIDENCE_META: JSON.stringify(evidenceMeta),
            };
            // Never let a development override or inherited extension test env leak in.
            delete process.env.SSN_DSH_THEME_PATH;
            Object.assign(process.env, driverEnvironment);
            driverRun = { attempted: true, ok: false, error: null };
            try {
              await runTests({
                vscodeExecutablePath,
                // Only the test driver is the development extension; C is loaded from
                // the isolated --extensions-dir (the installed VSIX).
                extensionDevelopmentPath: driverDirectory,
                extensionTestsPath,
                launchArgs: [
                  "--disable-workspace-trust",
                  "--disable-gpu",
                  "--user-data-dir",
                  userData,
                  "--extensions-dir",
                  extensionsDir,
                  workspace,
                ],
              });
              driverRun.ok = true;
            } catch (error) {
              driverRun.error = sanitize(error instanceof Error ? error.message : String(error));
              throw error;
            }
            return {
              extensionHost: "PASS",
              driver: DRIVER_RELATIVE,
              evidence: path.relative(root, evidencePath),
            };
          },
        );

        await outerStep(
          "INST.S.04 the C VSIX uninstalls through the VS Code CLI and the isolated profile is clean",
          async () => {
            const before = await listExtensions(vscodeExecutablePath, userData, extensionsDir);
            assert(
              before.includes(EXTENSION_ID),
              "the C extension is not installed before the uninstall check",
            );
            await codeCli(
              vscodeExecutablePath,
              ["--uninstall-extension", EXTENSION_ID],
              userData,
              extensionsDir,
            );
            const after = await listExtensions(vscodeExecutablePath, userData, extensionsDir);
            assert(
              !after.includes(EXTENSION_ID),
              "the C extension is still listed after uninstall",
            );
            const deadline = Date.now() + 15_000;
            while (Date.now() < deadline) {
              if ((await findInstalledExtensionDirectory(extensionsDir)) === null) break;
              await delay(200);
            }
            const remaining = await findInstalledExtensionDirectory(extensionsDir);
            vsixLifecycle.uninstall = { exitCode: 0, uninstalled: true };
            vsixLifecycle.listAfterUninstall = after;
            vsixLifecycle.installedDirectoryCleanup =
              remaining === null ? "removed" : "leftover-cleaned-by-vscode-on-next-start";
            return { uninstalled: true, cleanup: vsixLifecycle.installedDirectoryCleanup };
          },
        );
      } else {
        notRun(
          "INST.S.03 the installed C extension resolves and loads dsh-theme from its own resources (real Extension Host + managed DSH)",
          "the C VSIX could not be installed into the isolated profile",
        );
        notRun(
          "INST.S.04 the C VSIX uninstalls through the VS Code CLI and the isolated profile is clean",
          "the C VSIX was not installed",
        );
      }
    } else {
      notRun(
        "INST.S.02 the C VSIX installs with the VS Code CLI into a clean isolated profile",
        "the C VSIX could not be packaged/inspected",
      );
      notRun(
        "INST.S.03 the installed C extension resolves and loads dsh-theme from its own resources (real Extension Host + managed DSH)",
        "the C VSIX could not be installed",
      );
      notRun(
        "INST.S.04 the C VSIX uninstalls through the VS Code CLI and the isolated profile is clean",
        "the C VSIX was not installed",
      );
    }
  } else {
    for (const name of [
      "INST.S.01 the real C VSIX packages and ships the complete bundled dsh-theme payload",
      "INST.S.02 the C VSIX installs with the VS Code CLI into a clean isolated profile",
      "INST.S.03 the installed C extension resolves and loads dsh-theme from its own resources (real Extension Host + managed DSH)",
      "INST.S.04 the C VSIX uninstalls through the VS Code CLI and the isolated profile is clean",
    ]) {
      notRun(name, "preconditions (built resources / compiled test / pinned launcher) failed");
    }
  }
} finally {
  // Stop any managed DSH process this run left behind before removing its profile.
  try {
    const leftovers = await managedDshProcesses(isolated);
    for (const pid of leftovers) await killProcessTree(pid);
    if (leftovers.length > 0) await delay(500);
    vsixLifecycle.leftoverManagedDshProcesses = leftovers.length;
  } catch {
    vsixLifecycle.leftoverManagedDshProcesses = null;
  }

  await rm(isolated, { recursive: true, force: true });

  // Merge the driver-written evidence with the script-side VSIX/CLI facts.
  let evidence = null;
  try {
    const raw = await readFile(evidencePath, "utf8");
    evidence = JSON.parse(raw);
  } catch {
    evidence = null;
  }
  if (!isRecord(evidence)) {
    evidence = {
      schema: 1,
      kind: "installed-extension-plugin-acceptance",
      slice: "FD-C-01 / C4 installed-extension plugin resources (RV-02)",
      layer:
        "installed C VSIX in an isolated VS Code profile + managed DSH 0.2.2-rc.5 + native PluginManager",
      at: new Date().toISOString(),
      steps: [],
      note: "the installed-extension driver did not write its evidence",
    };
  }

  const driverSteps = Array.isArray(evidence.steps) ? evidence.steps : [];
  const driverFailed = driverSteps.filter((entry) => entry.status === "FAIL").length;
  let driverStatus = "NOT_RUN";
  if (driverRun.attempted) {
    driverStatus = driverRun.ok
      ? summarizeEvidenceStatuses(driverSteps.map((entry) => entry.status)).status
      : "FAIL";
  } else if (driverSteps.length > 0) {
    driverStatus = summarizeEvidenceStatuses(driverSteps.map((entry) => entry.status)).status;
  }
  const outerStatus = summarizeEvidenceStatuses(outerSteps.map((entry) => entry.status)).status;
  // One aggregation rule (IR-05). A driver run that failed without writing a FAIL
  // step still counts as a FAIL; BLOCKED/NOT_RUN/PARTIAL steps make the evidence
  // PARTIAL instead of a false PASS.
  const summary = summarizeEvidenceStatuses([
    ...outerSteps.map((entry) => entry.status),
    ...driverSteps.map((entry) => entry.status),
    ...(driverRun.attempted && !driverRun.ok && driverFailed === 0 ? ["FAIL"] : []),
  ]);
  const failed = summary.failed;
  const passed = summary.passed;

  const outerInstalled = {
    actualVsixInstallPath: installedDirectory,
    installedExtensionsDirectory: extensionsDir,
    installedByCli: installedDirectory !== null,
    installedPluginFiles: cVsixEvidence?.pluginFiles ?? null,
    matchesVsix: vsixLifecycle.installedPayloadMatchesVsix,
  };
  evidence.installedExtension = {
    ...outerInstalled,
    ...(isRecord(evidence.installedExtension) ? evidence.installedExtension : {}),
  };
  evidence.cVsix = cVsixEvidence ?? evidence.cVsix ?? null;
  evidence.vsixLifecycle = redactDeep(vsixLifecycle);
  evidence.outerSteps = redactDeep(outerSteps);
  evidence.driver = {
    attempted: driverRun.attempted,
    status: driverStatus,
    error: driverRun.error,
    extensionDevelopmentPath: DRIVER_RELATIVE,
  };
  evidence.environment = {
    ...(isRecord(evidence.environment) ? evidence.environment : {}),
    node: process.version,
    platform: `${process.platform}-${process.arch}`,
    vscodeRequested: VSCODE_VERSION,
    dshExpectedVersion: EXPECTED_DSH_VERSION,
  };
  evidence.command = evidenceMeta.command;
  evidence.recordedAt = evidenceMeta.recordedAt;
  evidence.source = evidenceMeta.source;
  evidence.worktree = evidenceMeta.worktree;
  evidence.artifacts = evidenceMeta.artifacts;
  evidence.summary = {
    ...summary,
    driverStatus,
    outerStatus,
  };

  const redacted = redactDeep(evidence);
  const serialized = `${JSON.stringify(redacted, null, 2)}\n`;
  const leaks = [root, isolated, os.homedir(), os.tmpdir()].filter(
    (value) => typeof value === "string" && value !== "" && serialized.includes(value),
  );
  if (leaks.length > 0) {
    console.error("refusing to write evidence containing absolute local paths");
    exitCode = 1;
  } else if (/token=|dsh-auth-|set-cookie/iu.test(serialized)) {
    console.error("refusing to write evidence containing a launch token or cookie");
    exitCode = 1;
  } else {
    await mkdir(path.dirname(evidencePath), { recursive: true });
    await writeFile(evidencePath, serialized, "utf8");
    console.log(
      `\ninstalled-plugin acceptance: ${passed} passed, ${failed} failed (${evidence.summary.status})`,
    );
    console.log(`  C VSIX sha256: ${cVsixEvidence?.sha256 ?? "NOT_RUN"}`);
    console.log(`  bundled plugin files: ${(cVsixEvidence?.pluginFiles ?? []).length}`);
    console.log(`  driver: ${driverStatus}`);
    console.log(`  evidence: ${path.relative(root, evidencePath)}`);
    if (failed > 0) exitCode = 1;
  }
}

process.exitCode = exitCode;

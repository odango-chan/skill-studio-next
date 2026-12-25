#!/usr/bin/env node
/**
 * Prepare an isolated, reproducible DSH profile for the Windows profile-cache POC.
 *
 * This script never starts the DSH web host and never reads or writes the user's
 * DSH_HOME, credentials, model configuration, sessions or workspace. It creates
 * a retained temporary source DSH_HOME, installs only the two bundled SKILL Studio
 * plugins, and writes a sanitized profile-layout inventory beside it.
 *
 * Prerequisites:
 *   - installed SKILL Studio DSH extension in the active VS Code profile
 *   - pinned DSH 0.2.2-rc.5 launcher in SSN_DSH_LAUNCHER
 *
 * Usage:
 *   $env:SSN_DSH_LAUNCHER = "$env:TEMP\\dsh-0.2.2-rc.5\node_modules\\.bin\\dsh.cmd"
 *   $env:SSN_INSTALLED_EXTENSION_PATH = (code --locate-extension odango-chan.skill-studio-dsh)
 *   pnpm run poc:dsh-profile-cache-prepare
 */

import { execFile, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { buildSpawnArgs } from "../../extensions/dsh-for-vscode/dist/src/instance/launcher.js";
import {
  DEFAULT_CA_MODE_ID,
  DEFAULT_THEME_ID,
  PluginManager,
} from "../../extensions/dsh-for-vscode/dist/src/plugins/plugin-manager.js";

const execFileP = promisify(execFile);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const profile = "skillstudio";
const launcher = process.env.SSN_DSH_LAUNCHER || "";
const extensionId = "odango-chan.skill-studio-dsh";

function runProcess(file, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, {
      cwd: options.cwd ?? root,
      env: options.env ?? process.env,
      windowsHide: true,
      windowsVerbatimArguments: options.windowsVerbatimArguments ?? false,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const stdout = [];
    const stderr = [];
    let timedOut = false;
    const timeout = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, options.timeoutMs ?? 180_000);
    timeout.unref?.();
    child.stdout.on("data", (chunk) => stdout.push(Buffer.from(chunk)));
    child.stderr.on("data", (chunk) => stderr.push(Buffer.from(chunk)));
    child.once("error", (error) => {
      clearTimeout(timeout);
      reject(error);
    });
    child.once("close", (code) => {
      clearTimeout(timeout);
      resolve({
        code,
        timedOut,
        stdout: Buffer.concat(stdout).toString("utf8"),
        stderr: Buffer.concat(stderr).toString("utf8"),
      });
    });
  });
}

async function runDsh(dshHome, args, label) {
  const command = buildSpawnArgs({ command: launcher, args: [], label: "env-pinned" }, args, {
    platform: process.platform,
  });
  const startedAt = Date.now();
  const result = await runProcess(command.file, command.args, {
    cwd: dshHome,
    env: { ...process.env, DSH_HOME: dshHome },
    windowsVerbatimArguments: command.windowsVerbatimArguments,
  });
  const durationMs = Date.now() - startedAt;
  if (result.code !== 0 || result.timedOut) {
    const detail = [result.stderr, result.stdout]
      .map((value) => value.replace(/\s+/gu, " ").trim())
      .filter(Boolean)
      .join(" | ")
      .slice(0, 800);
    throw new Error(
      `${label} failed (exit=${String(result.code)}, timedOut=${result.timedOut})${detail ? `: ${detail}` : ""}`,
    );
  }
  return { durationMs, stdout: result.stdout, stderr: result.stderr };
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

async function main() {
  if (process.platform !== "win32") {
    throw new Error("This profile-cache POC preparation script is Windows-only.");
  }
  if (!launcher || !fs.existsSync(launcher)) {
    throw new Error("Set SSN_DSH_LAUNCHER to the pinned DSH 0.2.2-rc.5 dsh.cmd path.");
  }
  let installedExtensionPath = process.env.SSN_INSTALLED_EXTENSION_PATH || "";
  if (!installedExtensionPath) {
    const located = await execFileP("code", ["--locate-extension", extensionId], {
      cwd: root,
      windowsHide: true,
      timeout: 30_000,
    });
    installedExtensionPath = located.stdout.trim();
  }
  if (!installedExtensionPath || !fs.existsSync(installedExtensionPath)) {
    throw new Error(
      "Could not locate the installed SKILL Studio DSH extension. Set SSN_INSTALLED_EXTENSION_PATH.",
    );
  }
  installedExtensionPath = fs.realpathSync.native(installedExtensionPath);
  const resourceRoot = path.join(installedExtensionPath, "resources", "b-plugins");
  const extensionManifest = readJson(path.join(installedExtensionPath, "package.json"));
  if (
    !extensionManifest ||
    extensionManifest.publisher + "." + extensionManifest.name !== extensionId
  ) {
    throw new Error(`The selected extension path does not contain ${extensionId}.`);
  }
  const packages = [
    { name: "@skill-studio-next/dsh-theme", directory: path.join(resourceRoot, "dsh-theme") },
    { name: "@skill-studio-next/ca-mode", directory: path.join(resourceRoot, "ca-mode") },
  ];
  for (const item of packages) {
    const manifestPath = path.join(item.directory, "package.json");
    if (!fs.existsSync(manifestPath)) {
      throw new Error(`Installed extension is missing bundled plugin resources: ${item.name}`);
    }
    const manifest = readJson(manifestPath);
    if (manifest.name !== item.name) {
      throw new Error(`Unexpected package identity in installed resources: ${item.name}`);
    }
  }

  const evidenceRoot = process.env.SSN_POC_TEMP_ROOT
    ? path.resolve(process.env.SSN_POC_TEMP_ROOT)
    : os.tmpdir();
  fs.mkdirSync(evidenceRoot, { recursive: true });
  const runRoot = fs.mkdtempSync(path.join(evidenceRoot, "ssn-profile-cache-poc-"));
  const dshHome = path.join(runRoot, "source-home");
  fs.mkdirSync(path.join(dshHome, "profiles"), { recursive: true });

  const timings = {};
  const versionResult = await runDsh(dshHome, ["--version"], "DSH version probe");
  const versionText = `${versionResult.stdout} ${versionResult.stderr}`.trim();
  const versionMatch = versionText.match(/\b\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?\b/u);
  if (versionMatch?.[0] !== "0.2.2-rc.5") {
    throw new Error(`Expected DSH 0.2.2-rc.5, received: ${versionMatch?.[0] ?? "unknown"}`);
  }
  timings.versionProbeMs = versionResult.durationMs;

  const pluginManager = new PluginManager({
    dshHome,
    profile,
    launcherCommand: launcher,
    userDshHome: path.join(runRoot, "separate-user-dsh-home"),
    pluginSourceMode: "production",
    pluginDefinitions: [
      {
        id: DEFAULT_THEME_ID,
        packageName: "@skill-studio-next/dsh-theme",
        displayName: "SKILL Studio Theme",
        sourcePath: packages[0].directory,
      },
      {
        id: DEFAULT_CA_MODE_ID,
        packageName: "@skill-studio-next/ca-mode",
        displayName: "CA Mode",
        sourcePath: packages[1].directory,
      },
    ],
    log: (event, data) => {
      if (event === "pluginManager.plugin.add") {
        process.stdout.write(`PluginManager command: ${String(data?.pluginId)}\\n`);
      }
    },
  });
  const bootstrapStartedAt = Date.now();
  const bootstrap = await pluginManager.ensureProfile();
  timings.profileBootstrapMs = Date.now() - bootstrapStartedAt;
  if (!bootstrap.ok) throw new Error(`PluginManager.ensureProfile failed: ${bootstrap.error}`);

  const pluginInstallStartedAt = Date.now();
  const pluginSetup = await pluginManager.ensureDefaultPlugins();
  timings.pluginSetupTotalMs = Date.now() - pluginInstallStartedAt;
  if (!pluginSetup.chatUsable || pluginSetup.statuses.some((status) => status.state === "FAILED")) {
    throw new Error(`PluginManager.ensureDefaultPlugins failed: ${pluginSetup.summary}`);
  }
  timings.pluginInstallMs = timings.pluginSetupTotalMs;
  for (const item of packages) {
    const status = pluginSetup.statuses.find((entry) => entry.packageName === item.name);
    if (!status?.installed || !status.bundleSelected) {
      throw new Error(`PluginManager did not install/select ${item.name}`);
    }
  }

  const manifestPath = path.join(dshHome, "profiles", profile, "package.json");
  if (!fs.existsSync(manifestPath)) {
    throw new Error("The prepared profile manifest is missing.");
  }
  const manifest = readJson(manifestPath);
  const dependencies =
    manifest.dependencies && typeof manifest.dependencies === "object" ? manifest.dependencies : {};
  const bundles = Array.isArray(manifest.dsh?.profile?.bundles) ? manifest.dsh.profile.bundles : [];
  for (const item of packages) {
    const spec = dependencies[item.name];
    if (typeof spec !== "string" || !spec.startsWith("link:")) {
      throw new Error(`Expected native link dependency for ${item.name}`);
    }
    const rawTarget = spec.slice("link:".length).trim();
    const target = path.isAbsolute(rawTarget)
      ? path.resolve(rawTarget)
      : path.resolve(path.dirname(manifestPath), rawTarget);
    if (!fs.existsSync(target) || !bundles.includes(item.name)) {
      throw new Error(`The installed profile link or bundle selection is invalid for ${item.name}`);
    }
    if (
      fs.realpathSync.native(target).toLowerCase() !==
      fs.realpathSync.native(item.directory).toLowerCase()
    ) {
      throw new Error(
        `The installed profile link does not resolve to the bundled extension resource for ${item.name}`,
      );
    }
  }

  const inventoryPath = path.join(root, "scripts", "dsh-for-vscode", "profile-layout-inspect.mjs");
  const inventoryOutput = await execFileP(
    process.execPath,
    [
      inventoryPath,
      "--dsh-home",
      dshHome,
      "--profile",
      profile,
      "--allowed-link-root",
      resourceRoot,
    ],
    { cwd: root, windowsHide: true, timeout: 60_000 },
  );
  const inventory = JSON.parse(inventoryOutput.stdout);
  const evidence = {
    schema: 1,
    kind: "dsh-profile-cache-poc-preparation",
    generatedAt: new Date().toISOString(),
    environment: {
      platform: process.platform,
      node: process.version,
      dshVersion: versionMatch[0],
      extensionVersion: extensionManifest.version ?? null,
    },
    profile,
    timings,
    validation: {
      bothNativeLinkDependenciesPresent: true,
      bothBundlesSelected: true,
      bothLinkTargetsResolveToInstalledExtensionResources: true,
    },
    inventory,
    paths: { runRoot: "<temporary-poc-root>", dshHome: "<temporary-poc-root>/source-home" },
  };
  const evidencePath = path.join(runRoot, "profile-cache-poc-evidence.json");
  fs.writeFileSync(evidencePath, `${JSON.stringify(evidence, null, 2)}\n`, "utf8");

  process.stdout.write("Prepared isolated DSH profile for cache POC.\n");
  process.stdout.write(`DSH version: ${versionMatch[0]}\n`);
  process.stdout.write(`Profile bootstrap: ${timings.profileBootstrapMs} ms\n`);
  for (const item of packages) {
    process.stdout.write(`${item.name} install: ${timings[`${item.name}InstallMs`]} ms\n`);
  }
  process.stdout.write(`Temporary root: ${runRoot}\n`);
  process.stdout.write(`Sanitized evidence: ${evidencePath}\n`);

  const cloneAcceptancePath = path.join(
    root,
    "scripts",
    "dsh-for-vscode",
    "profile-cache-clone-acceptance.mjs",
  );
  const cloneAcceptance = await execFileP(
    process.execPath,
    [
      cloneAcceptancePath,
      "--source-dsh-home",
      dshHome,
      "--launcher",
      launcher,
      "--extension-path",
      installedExtensionPath,
    ],
    { cwd: root, windowsHide: true, timeout: 240_000, maxBuffer: 2 * 1024 * 1024 },
  );
  process.stdout.write(cloneAcceptance.stdout);
  process.stderr.write(cloneAcceptance.stderr);
  process.stdout.write("The temporary source and cloned profiles are retained for inspection.\n");
}

main().catch((error) => {
  process.stderr.write((error instanceof Error ? error.message : String(error)) + "\n");
  process.exitCode = 1;
});

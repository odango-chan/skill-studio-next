#!/usr/bin/env node

// End-to-end installer acceptance for the standalone theme extension:
//   1. package the real VSIX (scripts/theme-vscode/package-theme.mjs),
//   2. install it with the real VS Code CLI into an isolated clean profile,
//   3. list installed extensions and inspect the installed VSIX payload,
//   4. start the real VS Code Extension Host and verify the native
//      contributes.themes declaration is discoverable and can become the active
//      theme (and that a built-in dark theme can be activated afterwards),
//   5. uninstall through the CLI and verify the extension is gone.
//
// CLI: node scripts/theme-vscode/verify-vsix-install.mjs [--root <dir>] [--json] [--keep]
//   [--vscode-path <Code executable>]  skip the download and use a local VS Code
// Exit codes: 0 = pass, 1 = failure, 2 = usage/internal error.

import { spawnSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  downloadAndUnzipVSCode,
  resolveCliPathFromVSCodeExecutablePath,
  runTests,
} from "@vscode/test-electron";

import { DEFAULT_ROOT, packageThemeExtension } from "./package-theme.mjs";

const VSCODE_VERSION = "1.150.0";
const VSCODE_CACHE = path.join(os.tmpdir(), "skill-studio-next-vscode-cache");
const EXTENSION_ID = "odango-chan.skill-studio-theme";
const EXTENSION_VERSION = "0.1.0";
const THEME_LABEL = "SKILL Studio Light";
const THEME_REL = "themes/skill-studio-light-color-theme.json";
const PREVIEW_STYLE_REL = "styles/markdown-preview.css";
const HOST_FIXTURE = "tests/fixtures/theme-vscode-host";
const HOST_TEST = "tests/theme-vscode/host-test/index.cjs";
const POST_UNINSTALL_TEST = "tests/theme-vscode/host-test/post-uninstall.cjs";

function assert(condition, message) {
  if (!condition) throw new Error(message);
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

function isListed(stdout) {
  return stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .some((line) => line === `${EXTENSION_ID}@${EXTENSION_VERSION}`);
}

function findInstalledDirectory(extensionsDir) {
  if (!existsSync(extensionsDir)) return undefined;
  const match = readdirSync(extensionsDir).find((name) => name.startsWith(`${EXTENSION_ID}-`));
  return match ? path.join(extensionsDir, match) : undefined;
}

async function waitForInstalledDirectory(extensionsDir) {
  const deadline = Date.now() + 10000;
  while (Date.now() < deadline) {
    const directory = findInstalledDirectory(extensionsDir);
    if (directory) return directory;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return undefined;
}

function resolveVSCodeCliJs(vscodeExecutablePath) {
  const installDir = path.dirname(vscodeExecutablePath);
  const direct = path.join(installDir, "resources", "app", "out", "cli.js");
  if (existsSync(direct)) return direct;
  // VS Code 1.150+ keeps the app in a commit-named directory next to Code.exe.
  for (const entry of readdirSync(installDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const candidate = path.join(installDir, entry.name, "resources", "app", "out", "cli.js");
    if (existsSync(candidate)) return candidate;
  }
  return undefined;
}

export function runVSCodeCli(vscodeExecutablePath, commonArgs, args, label) {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const cliArgs = [...commonArgs, ...args];
  let result;
  if (process.platform === "win32") {
    // Avoid cmd.exe: the Windows CLI is a .cmd shim. Spawn Code.exe with
    // ELECTRON_RUN_AS_NODE=1 and the real cli.js so Node quotes every argument
    // (profile/VSIX paths may contain spaces).
    const cliJs = resolveVSCodeCliJs(vscodeExecutablePath);
    if (!cliJs) throw new Error("cannot locate the VS Code CLI entry (cli.js)");
    result = spawnSync(vscodeExecutablePath, [cliJs, ...cliArgs], {
      encoding: "utf8",
      env: { ...env, ELECTRON_RUN_AS_NODE: "1", VSCODE_DEV: "" },
      timeout: 180000,
      windowsHide: true,
    });
  } else {
    const cliPath = resolveCliPathFromVSCodeExecutablePath(vscodeExecutablePath);
    result = spawnSync(cliPath, cliArgs, {
      encoding: "utf8",
      env,
      timeout: 180000,
    });
  }
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(
      `VS Code CLI step "${label}" failed with exit code ${result.status}\n${result.stdout ?? ""}\n${result.stderr ?? ""}`,
    );
  }
  return { stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
}

/**
 * Run the full installer acceptance.
 * @param {{root?: string, keep?: boolean, vscodePath?: string}} [options]
 */
export async function verifyVsixInstall(options = {}) {
  const root = path.resolve(options.root ?? DEFAULT_ROOT);
  const keep = options.keep === true;
  const isolated = await mkdtemp(path.join(os.tmpdir(), "ssn-theme-install-"));
  const userDataDir = path.join(isolated, "user-data");
  const extensionsDir = path.join(isolated, "extensions");
  await mkdir(userDataDir, { recursive: true });
  await mkdir(extensionsDir, { recursive: true });

  const previousElectronRunAsNode = process.env.ELECTRON_RUN_AS_NODE;
  delete process.env.ELECTRON_RUN_AS_NODE;
  const facts = { isolatedProfile: keep ? isolated : "<removed after run>" };
  try {
    const packaged = packageThemeExtension({ root });
    facts.vsix = packaged.vsix;
    facts.vsixBytes = packaged.bytes;
    facts.vsixSha256 = packaged.sha256;
    facts.vsixEntries = packaged.entries;

    const vscodeExecutablePath =
      options.vscodePath ??
      (await downloadAndUnzipVSCode({ version: VSCODE_VERSION, cachePath: VSCODE_CACHE }));
    facts.vscodeExecutable = vscodeExecutablePath;

    const commonArgs = [
      `--extensions-dir=${extensionsDir}`,
      `--user-data-dir=${userDataDir}`,
      "--disable-workspace-trust",
      "--skip-welcome",
      "--skip-release-notes",
      "--disable-telemetry",
    ];
    const runCli = (args, label) => {
      try {
        const result = runVSCodeCli(vscodeExecutablePath, commonArgs, args, label);
        facts[label] = { stdout: result.stdout.trim().slice(0, 4000) };
        return result.stdout;
      } catch (error) {
        facts[label] = { error: error instanceof Error ? error.message : String(error) };
        throw error;
      }
    };

    // 1. Install the VSIX into the isolated clean profile.
    runCli(["--install-extension", packaged.vsix, "--force"], "install");

    // 2. The extension must appear in the native installed-extension list.
    const listedAfterInstall = runCli(["--list-extensions", "--show-versions"], "list");
    facts.installedExtensions = listedAfterInstall
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    assert(
      isListed(listedAfterInstall),
      `installed extension list must contain ${EXTENSION_ID}@${EXTENSION_VERSION}`,
    );

    // 3. The installed payload must be the real VSIX content, not a directory link.
    const installedDir = await waitForInstalledDirectory(extensionsDir);
    assert(installedDir, "VS Code did not unpack the VSIX into the isolated extensions directory");
    facts.installedDirectory = path.basename(installedDir);
    const installedManifest = JSON.parse(
      await readFile(path.join(installedDir, "package.json"), "utf8"),
    );
    assert(installedManifest.publisher === "odango-chan", "installed publisher changed");
    assert(installedManifest.name === "skill-studio-theme", "installed extension name changed");
    assert(installedManifest.version === EXTENSION_VERSION, "installed version changed");
    assert(installedManifest.main === undefined, "installed manifest must not declare main");
    assert(
      installedManifest.contributes?.themes?.length === 1,
      "installed manifest lost its theme",
    );
    assert(
      installedManifest.contributes.themes[0].label === THEME_LABEL,
      "installed theme label changed",
    );
    const installedPreviewStyles = installedManifest.contributes?.["markdown.previewStyles"] ?? [];
    assert(
      installedPreviewStyles.length === 1 &&
        installedPreviewStyles[0] === "./styles/markdown-preview.css",
      "installed manifest lost the native Markdown Preview stylesheet contribution",
    );
    const installedPreviewStylePath = path.join(installedDir, PREVIEW_STYLE_REL);
    assert(
      existsSync(installedPreviewStylePath),
      "installed VSIX is missing Markdown Preview CSS",
    );
    const installedPreviewCss = await readFile(installedPreviewStylePath, "utf8");
    assert(
      installedPreviewCss.includes("--vscode-textLink-foreground") &&
        installedPreviewCss.includes("--vscode-textCodeBlock-background"),
      "installed Markdown Preview CSS must consume active host theme tokens",
    );
    facts.installedPreviewStyleBytes = Buffer.byteLength(installedPreviewCss);
    const installedTheme = JSON.parse(await readFile(path.join(installedDir, THEME_REL), "utf8"));
    assert(installedTheme.name === THEME_LABEL, "installed theme JSON name changed");
    assert(installedTheme.type === "light", "installed theme JSON type changed");
    facts.installedThemeColorCount = Object.keys(installedTheme.colors ?? {}).length;
    facts.installedThemeTokenRuleCount = installedTheme.tokenColors?.length ?? 0;

    // 4. Real Extension Host: native theme discovery + native theme switching.
    await runTests({
      vscodeExecutablePath,
      extensionDevelopmentPath: path.join(root, HOST_FIXTURE),
      extensionTestsPath: path.join(root, HOST_TEST),
      launchArgs: [
        `--extensions-dir=${extensionsDir}`,
        `--user-data-dir=${userDataDir}`,
        "--disable-workspace-trust",
        "--skip-welcome",
        "--skip-release-notes",
        "--locale=en",
      ],
    });
    facts.extensionHost = "PASS";

    // 5. Uninstall and verify the profile is clean again.
    runCli(["--uninstall-extension", EXTENSION_ID], "uninstall");
    const listedAfterUninstall = runCli(
      ["--list-extensions", "--show-versions"],
      "listAfterUninstall",
    );
    assert(
      !isListed(listedAfterUninstall),
      "uninstalled extension must not remain in the extension list",
    );
    facts.uninstalled = true;

    const deadline = Date.now() + 10000;
    while (Date.now() < deadline && findInstalledDirectory(extensionsDir)) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    facts.installedDirectoryCleanup = findInstalledDirectory(extensionsDir)
      ? "leftover-files-cleaned-by-vscode-on-next-start"
      : "removed";

    // 6. Host check after uninstall: no theme contribution, built-in switching.
    await runTests({
      vscodeExecutablePath,
      extensionDevelopmentPath: path.join(root, HOST_FIXTURE),
      extensionTestsPath: path.join(root, POST_UNINSTALL_TEST),
      launchArgs: [
        `--extensions-dir=${extensionsDir}`,
        `--user-data-dir=${userDataDir}`,
        "--disable-workspace-trust",
        "--skip-welcome",
        "--skip-release-notes",
        "--locale=en",
      ],
    });
    facts.extensionHostAfterUninstall = "PASS";

    if (options.out) {
      const sanitized = {
        generatedAt: new Date().toISOString(),
        vsCodeVersion: VSCODE_VERSION,
        vsixBytes: facts.vsixBytes,
        vsixEntries: facts.vsixEntries,
        installedExtensions: facts.installedExtensions,
        installedThemeColorCount: facts.installedThemeColorCount,
        installedThemeTokenRuleCount: facts.installedThemeTokenRuleCount,
        installedPreviewStyleBytes: facts.installedPreviewStyleBytes,
        extensionHost: facts.extensionHost,
        uninstalled: facts.uninstalled,
        installedDirectoryCleanup: facts.installedDirectoryCleanup,
        extensionHostAfterUninstall: facts.extensionHostAfterUninstall,
      };
      await mkdir(path.dirname(options.out), { recursive: true });
      await writeFile(options.out, `${JSON.stringify(sanitized, null, 2)}\n`, "utf8");
    }

    return { ok: true, facts };
  } finally {
    if (previousElectronRunAsNode === undefined) {
      delete process.env.ELECTRON_RUN_AS_NODE;
    } else {
      process.env.ELECTRON_RUN_AS_NODE = previousElectronRunAsNode;
    }
    if (!keep) {
      await rm(isolated, { recursive: true, force: true });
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
      "Usage: node scripts/theme-vscode/verify-vsix-install.mjs [--root <dir>] [--json] [--keep] [--out <json>] [--vscode-path <Code executable>]",
    );
    return 0;
  }
  try {
    const report = await verifyVsixInstall(options);
    if (options.json) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      console.log("theme-vscode install acceptance: PASS");
      console.log(`  vsix: ${report.facts.vsix} (${report.facts.vsixBytes} bytes)`);
      console.log(`  installed list: ${EXTENSION_ID}@${EXTENSION_VERSION}`);
      console.log(`  installed theme: ${report.facts.installedThemeColorCount} colors`);
      console.log(`  installed Markdown Preview CSS: ${report.facts.installedPreviewStyleBytes} bytes`);
      console.log(`  extension host: ${report.facts.extensionHost}`);
      console.log(`  extension host after uninstall: ${report.facts.extensionHostAfterUninstall}`);
      console.log(`  uninstalled: ${report.facts.uninstalled}`);
      console.log(`  installed files cleanup: ${report.facts.installedDirectoryCleanup}`);
      console.log(`  isolated profile kept: ${options.keep}`);
    }
    return 0;
  } catch (error) {
    console.error(
      `theme-vscode install acceptance: FAIL\n  ${error instanceof Error ? error.message : String(error)}`,
    );
    return 1;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main();
}

#!/usr/bin/env node
/**
 * Package the pinned PR demo as installable VS Code extensions and verify the
 * produced VSIX containers before CI uploads them as a Workflow Artifact.
 *
 * This is a DEMO artifact, not a release: it never creates a tag, publishes to
 * the Marketplace or merges a pull request.
 *
 * A (theme) and C (DSH for VS Code, which bundles the B `dsh-theme` plugin) are
 * packaged from the current checkout, then the declarative A+C extension pack.
 * The B plugin is verified byte-for-byte against `dsh/plugins/dsh-theme`, and
 * every C entry/resource required at runtime is checked inside the real VSIX.
 *
 * CLI:
 *   node scripts/dsh-for-vscode/package-extension-pack.mjs \
 *     [--root <dir>] [--out <dir>] [--pr <number>] [--head <sha>] [--run <id>]
 * Exit codes: 0 = pass, 1 = packaging/validation failure, 2 = usage error.
 */

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { packageThemeExtension, resolveVsceCli } from "../theme-vscode/package-theme.mjs";
import {
  BUNDLED_PLUGIN_RESOURCES_RELATIVE,
  BUNDLED_PLUGIN_SOURCE_RELATIVE,
  CA_MODE_BUNDLED_PLUGIN_RESOURCES_RELATIVE,
  CA_MODE_BUNDLED_PLUGIN_SOURCE_RELATIVE,
  REQUIRED_BUNDLED_PLUGIN_FILES,
  REQUIRED_CA_MODE_BUNDLED_PLUGIN_FILES,
} from "./prepare-b-plugins.mjs";
import {
  assertBundledPluginMatchesSource,
  inspectBundledPluginVscx,
  readZipEntries,
  readZipEntry,
} from "./vsix-inspect.mjs";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_ROOT = path.resolve(SCRIPT_DIR, "..", "..");
export const DEFAULT_OUT_DIR = "artifacts/extension-pack";

const THEME_DIR = "extensions/theme-vscode";
const DSH_DIR = "extensions/dsh-for-vscode";
const PACK_DIR = "extensions/extension-pack";
const B_SOURCE_DIR = "dsh/plugins/dsh-theme";
const CA_MODE_SOURCE_DIR = "dsh/plugins/ca-mode";

const C_REQUIRED_ENTRIES = Object.freeze([
  "extension/dist/src/extension.js",
  "extension/dist/src/shared-host/client.js",
  "extension/dist/src/shared-host/window-manager.js",
  "extension/dist/src/shared-host/supervisor.js",
  "extension/dist/src/shared-host/keeper.js",
  ...(process.platform === "win32" ? ["extension/resources/windows-host.exe"] : []),
  "extension/resources/dsh-chat.svg",
  "extension/dist/src/instance/reaper-worker.js",
]);

const C_FORBIDDEN_PREFIXES = Object.freeze([
  "extension/src/",
  "extension/test/",
  "extension/evidence/",
  "extension/scripts/",
  "extension/node_modules/",
  "extension/dist/test/",
  "node_modules/",
]);

const C_BUNDLED_PLUGIN_ENTRIES = Object.freeze([
  ...REQUIRED_BUNDLED_PLUGIN_FILES.map((file) => `extension/resources/b-plugins/dsh-theme/${file}`),
  ...REQUIRED_CA_MODE_BUNDLED_PLUGIN_FILES.map(
    (file) => `extension/resources/b-plugins/ca-mode/${file}`,
  ),
]);

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function readJson(file) {
  return JSON.parse(readFileSync(file, "utf8"));
}

function sha256(buffer) {
  return createHash("sha256").update(buffer).digest("hex");
}

function fileSha256(file) {
  return sha256(readFileSync(file));
}

function listEntryNames(vsixPath) {
  return readZipEntries(vsixPath)
    .filter((entry) => !entry.isDirectory)
    .map((entry) => entry.name);
}

function readTextEntry(vsixPath, name) {
  const entries = readZipEntries(vsixPath);
  const entry = entries.find((candidate) => candidate.name === name);
  assert(entry !== undefined && !entry.isDirectory, `VSIX is missing ${name}`);
  return readZipEntry(vsixPath, entry).toString("utf8");
}

function packageVsix(root, extensionDirectory, outFile) {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const result = spawnSync(
    process.execPath,
    [resolveVsceCli(), "package", "--no-dependencies", "--allow-missing-repository", "-o", outFile],
    {
      cwd: path.join(root, ...extensionDirectory.split("/")),
      encoding: "utf8",
      env,
      timeout: 180_000,
    },
  );
  if (result.error) throw result.error;
  assert(
    result.status === 0,
    `vsce package failed for ${extensionDirectory} with exit code ${result.status}\n${result.stderr ?? ""}${result.stdout ?? ""}`,
  );
  assert(existsSync(outFile), `vsce reported success but produced no VSIX: ${outFile}`);
  return outFile;
}

function validateThemeManifest(manifest, sourceManifest) {
  assert(manifest.name === sourceManifest.name, "theme VSIX extension name changed");
  assert(manifest.version === sourceManifest.version, "theme VSIX version changed");
  assert(manifest.publisher === sourceManifest.publisher, "theme VSIX publisher changed");
  assert(manifest.main === undefined, "theme VSIX must not declare main");
  assert(manifest.browser === undefined, "theme VSIX must not declare browser");
  const themes = manifest.contributes?.themes;
  assert(Array.isArray(themes) && themes.length === 1, "theme VSIX must declare one theme");
  assert(
    themes[0].path === "./themes/skill-studio-light-color-theme.json",
    "theme VSIX theme path changed",
  );
}

function validateCEntries(entries, sourceManifest) {
  assert(!entries.some((entry) => entry.endsWith(".ps1")), "unexpected runtime PowerShell file");
  for (const required of [...C_REQUIRED_ENTRIES, ...C_BUNDLED_PLUGIN_ENTRIES]) {
    assert(entries.includes(required), `C VSIX is missing required entry: ${required}`);
  }
  for (const name of entries) {
    for (const prefix of C_FORBIDDEN_PREFIXES) {
      assert(!name.startsWith(prefix), `C VSIX contains forbidden path: ${name}`);
    }
    assert(!name.toLowerCase().endsWith(".vsix"), `C VSIX nests another VSIX: ${name}`);
  }
  const iconReferences = [];
  for (const container of sourceManifest.contributes?.viewsContainers?.secondarySidebar ?? []) {
    if (typeof container.icon === "string") iconReferences.push(container.icon);
  }
  for (const views of Object.values(sourceManifest.contributes?.views ?? {})) {
    if (!Array.isArray(views)) continue;
    for (const view of views) {
      if (typeof view.icon === "string") iconReferences.push(view.icon);
    }
  }
  for (const icon of iconReferences) {
    const entry = `extension/${icon.replace(/^\.\//u, "")}`;
    assert(entries.includes(entry), `C VSIX is missing contributed icon: ${entry}`);
  }
}

function validatePackEntries(vsixPath, sourceManifest) {
  const manifest = JSON.parse(readTextEntry(vsixPath, "extension/package.json"));
  assert(manifest.name === sourceManifest.name, "pack VSIX extension name changed");
  assert(manifest.version === sourceManifest.version, "pack VSIX version changed");
  assert(manifest.publisher === sourceManifest.publisher, "pack VSIX publisher changed");
  assert(
    JSON.stringify(manifest.extensionPack) === JSON.stringify(sourceManifest.extensionPack),
    "pack VSIX extensionPack members changed",
  );
  assert(manifest.main === undefined, "pack VSIX must not declare main");
  assert(manifest.browser === undefined, "pack VSIX must not declare browser");
  assert(manifest.contributes === undefined, "pack VSIX must not contribute runtime features");
  assert(manifest.activationEvents === undefined, "pack VSIX must not declare activation events");
  const entries = listEntryNames(vsixPath);
  for (const name of entries) {
    assert(
      !name.startsWith("extension/dsh/") &&
        !name.startsWith("extension/resources/") &&
        !name.startsWith("extension/dist/") &&
        !name.includes("b-plugins") &&
        !name.toLowerCase().endsWith(".vsix"),
      `pack VSIX must only declare A+C members, not bundle product content: ${name}`,
    );
  }
  return { manifest, entries };
}

function readGitHead(root) {
  const result = spawnSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" });
  if (result.error) throw result.error;
  assert(result.status === 0, `could not read git HEAD: ${result.stderr ?? ""}`);
  return result.stdout.trim();
}

function parseArgs(argv) {
  const options = {
    root: DEFAULT_ROOT,
    outDir: undefined,
    prNumber: null,
    headSha: null,
    runId: null,
    help: false,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    // pnpm may forward the `--` separator to the script; it is not an option.
    if (arg === "--") continue;
    if (arg === "--help" || arg === "-h") {
      options.help = true;
      continue;
    }
    if (!["--root", "--out", "--pr", "--head", "--run"].includes(arg)) {
      throw new Error(`unknown argument: ${arg}`);
    }
    const value = argv[index + 1];
    if (value === undefined) throw new Error(`${arg} requires a value`);
    if (arg === "--root") options.root = path.resolve(value);
    else if (arg === "--out") options.outDir = path.resolve(value);
    else if (arg === "--pr") options.prNumber = value === "" ? null : value;
    else if (arg === "--head") options.headSha = value === "" ? null : value;
    else if (arg === "--run") options.runId = value === "" ? null : value;
    index += 1;
  }
  if (options.prNumber !== null) {
    assert(/^[1-9][0-9]*$/u.test(options.prNumber), "--pr must be a positive PR number");
  }
  if (options.headSha !== null) {
    assert(/^[0-9a-f]{40}$/u.test(options.headSha), "--head must be a full 40-character SHA");
  }
  return options;
}

function buildReport({
  prNumber,
  headSha,
  runId,
  files,
  cValidation,
  themeValidation,
  packValidation,
}) {
  const lines = [];
  lines.push(`# SKILL Studio demo VSIX — ${prNumber ? `PR #${prNumber}` : "manual build"}`);
  lines.push("");
  if (prNumber) lines.push(`- PR: #${prNumber}`);
  if (headSha) lines.push(`- Pinned head: \`${headSha}\``);
  if (runId) {
    lines.push(`- Workflow run: \`${runId}\``);
  }
  lines.push("- Kind: Demo artifact (not a release, no tag, no Marketplace publish)");
  lines.push("");
  lines.push("| Extension | VSIX | Version | Bytes | SHA-256 |");
  lines.push("| --- | --- | --- | --- | --- |");
  for (const file of files) {
    lines.push(
      `| ${file.extensionId} | \`${file.file}\` | ${file.version} | ${file.bytes} | \`${file.sha256}\` |`,
    );
  }
  lines.push("");
  lines.push("## Verification");
  lines.push(
    `- C entry point: \`${cValidation.entry}\` is present in \`${cValidation.file}\` with B plugin \`${cValidation.bundledPlugin.packageName}@${cValidation.bundledPlugin.packageVersion}\` (${cValidation.bundledPlugin.pluginFiles.length} files, byte-identical to \`${B_SOURCE_DIR}\`).`,
  );
  lines.push(
    `- C required resources present: ${cValidation.resources.map((resource) => `\`${resource}\``).join(", ")}.`,
  );
  lines.push(
    `- A theme payload: \`${themeValidation.themePath}\` byte-identical to source, ${themeValidation.entryCount} archive entries, no code entry point.`,
  );
  lines.push(
    `- Pack: declarative members ${packValidation.members.map((member) => `\`${member}\``).join(" + ")}; no main/contributes; B plugin is bundled in C, not the pack.`,
  );
  lines.push("");
  lines.push("## Install (demo)");
  lines.push("1. Download and extract this workflow artifact.");
  lines.push(
    `2. \`code --install-extension ${files.find((file) => file.key === "c")?.file ?? "skill-studio-dsh.vsix"}\``,
  );
  lines.push(
    `3. \`code --install-extension ${files.find((file) => file.key === "theme")?.file ?? "skill-studio-theme.vsix"}\``,
  );
  lines.push("4. Optional: install the A+C pack after both members are installed.");
  lines.push("");
  lines.push(
    "> The Marketplace/Gallery is not used: A, B and C are unpublished. This artifact is prepared only for local Demo acceptance.",
  );
  return `${lines.join("\n")}\n`;
}

export function packageExtensionPack(options = {}) {
  const root = path.resolve(options.root ?? DEFAULT_ROOT);
  const outDir = path.resolve(options.outDir ?? path.join(root, DEFAULT_OUT_DIR));
  const prNumber = options.prNumber ?? null;
  const headSha = options.headSha ?? null;
  const runId = options.runId ?? null;

  if (headSha !== null) {
    const actualHead = readGitHead(root);
    assert(
      actualHead === headSha,
      `checkout HEAD ${actualHead} does not match pinned PR head ${headSha}; refusing to package a stale head`,
    );
  }

  const themeSource = readJson(path.join(root, ...THEME_DIR.split("/"), "package.json"));
  const dshSource = readJson(path.join(root, ...DSH_DIR.split("/"), "package.json"));
  const packSource = readJson(path.join(root, ...PACK_DIR.split("/"), "package.json"));
  const bSource = readJson(path.join(root, ...B_SOURCE_DIR.split("/"), "package.json"));
  const caModeSource = readJson(path.join(root, ...CA_MODE_SOURCE_DIR.split("/"), "package.json"));

  for (const relative of [
    `${DSH_DIR}/dist/src/extension.js`,
    ...C_REQUIRED_ENTRIES.filter((entry) => entry.startsWith("extension/resources/")).map(
      (entry) => `${DSH_DIR}/${entry.slice("extension/".length)}`,
    ),
    ...REQUIRED_BUNDLED_PLUGIN_FILES.map((file) => `${BUNDLED_PLUGIN_RESOURCES_RELATIVE}/${file}`),
    ...REQUIRED_CA_MODE_BUNDLED_PLUGIN_FILES.map(
      (file) => `${CA_MODE_BUNDLED_PLUGIN_RESOURCES_RELATIVE}/${file}`,
    ),
  ]) {
    assert(
      existsSync(path.join(root, ...relative.split("/"))),
      `build output is missing: ${relative}; run pnpm run build:extension first`,
    );
  }

  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });

  const themeFile = `${themeSource.name}-${themeSource.version}.vsix`;
  const cFile = `${dshSource.name}-${dshSource.version}.vsix`;
  const packFile = `${packSource.name}-${packSource.version}.vsix`;
  const themeVsix = path.join(outDir, themeFile);
  const cVsix = path.join(outDir, cFile);
  const packVsix = path.join(outDir, packFile);

  const themeReport = packageThemeExtension({ root, outFile: themeVsix });
  const themeManifest = JSON.parse(readTextEntry(themeVsix, "extension/package.json"));
  validateThemeManifest(themeManifest, themeSource);

  packageVsix(root, DSH_DIR, cVsix);
  const cManifest = JSON.parse(readTextEntry(cVsix, "extension/package.json"));
  assert(cManifest.name === dshSource.name, "C VSIX extension name changed");
  assert(cManifest.version === dshSource.version, "C VSIX version changed");
  assert(cManifest.publisher === dshSource.publisher, "C VSIX publisher changed");
  assert(cManifest.main === dshSource.main, "C VSIX entry point changed");
  assert(typeof cManifest.main === "string", "C VSIX must declare main");
  const cEntries = listEntryNames(cVsix);
  validateCEntries(cEntries, dshSource);
  const bundled = inspectBundledPluginVscx(cVsix);
  assert(bundled.packageName === bSource.name, "bundled B plugin package name changed");
  assert(bundled.packageVersion === bSource.version, "bundled B plugin version changed");
  const sourceCheck = assertBundledPluginMatchesSource(
    cVsix,
    path.join(root, ...B_SOURCE_DIR.split("/")),
  );
  const caModeBundled = inspectBundledPluginVscx(cVsix, "ca-mode");
  assert(caModeBundled.packageName === caModeSource.name, "bundled ca-mode package name changed");
  assert(
    caModeBundled.packageVersion === caModeSource.version,
    "bundled ca-mode package version changed",
  );
  const caModeSourceCheck = assertBundledPluginMatchesSource(
    cVsix,
    path.join(root, ...CA_MODE_SOURCE_DIR.split("/")),
    "ca-mode",
  );

  packageVsix(root, PACK_DIR, packVsix);
  const packResult = validatePackEntries(packVsix, packSource);

  const files = [
    {
      key: "theme",
      file: themeFile,
      extensionId: `${themeManifest.publisher}.${themeManifest.name}`,
      name: themeManifest.name,
      version: themeManifest.version,
      bytes: statSync(themeVsix).size,
      sha256: themeReport.sha256,
    },
    {
      key: "c",
      file: cFile,
      extensionId: `${cManifest.publisher}.${cManifest.name}`,
      name: cManifest.name,
      version: cManifest.version,
      bytes: statSync(cVsix).size,
      sha256: fileSha256(cVsix),
    },
    {
      key: "pack",
      file: packFile,
      extensionId: `${packResult.manifest.publisher}.${packResult.manifest.name}`,
      name: packResult.manifest.name,
      version: packResult.manifest.version,
      bytes: statSync(packVsix).size,
      sha256: fileSha256(packVsix),
    },
  ];

  const sha256Lines = files.map((file) => `${file.sha256}  ${file.file}`).join("\n");
  writeFileSync(path.join(outDir, "SHA256SUMS.txt"), `${sha256Lines}\n`, "utf8");

  const cValidation = {
    file: cFile,
    entry: `extension/${cManifest.main.replace(/^\.\//u, "")}`,
    resources: C_REQUIRED_ENTRIES.filter((entry) => entry.startsWith("extension/resources/")).map(
      (entry) => entry.slice("extension/".length),
    ),
    bundledPlugin: {
      packageName: bundled.packageName,
      packageVersion: bundled.packageVersion,
      pluginRoot: bundled.pluginRoot,
      pluginFiles: bundled.pluginFiles,
      matchesSource: true,
      comparedFiles: sourceCheck.comparedFiles,
    },
    bundledPlugins: [
      {
        id: "dsh-theme",
        source: BUNDLED_PLUGIN_SOURCE_RELATIVE,
        resources: BUNDLED_PLUGIN_RESOURCES_RELATIVE,
        packageName: bundled.packageName,
        packageVersion: bundled.packageVersion,
        pluginRoot: bundled.pluginRoot,
        pluginFiles: bundled.pluginFiles,
        matchesSource: true,
        comparedFiles: sourceCheck.comparedFiles,
      },
      {
        id: "ca-mode",
        source: CA_MODE_BUNDLED_PLUGIN_SOURCE_RELATIVE,
        resources: CA_MODE_BUNDLED_PLUGIN_RESOURCES_RELATIVE,
        packageName: caModeBundled.packageName,
        packageVersion: caModeBundled.packageVersion,
        pluginRoot: caModeBundled.pluginRoot,
        pluginFiles: caModeBundled.pluginFiles,
        matchesSource: true,
        comparedFiles: caModeSourceCheck.comparedFiles,
      },
    ],
  };
  const themeValidation = {
    themePath: "extension/themes/skill-studio-light-color-theme.json",
    entryCount: themeReport.entryCount,
    entries: themeReport.entries,
  };
  const packValidation = {
    members: packResult.manifest.extensionPack,
    entries: packResult.entries,
  };

  const manifest = {
    schema: 1,
    kind: "demo-vsix-artifact",
    prNumber,
    headSha,
    workflowRunId: runId,
    builtAt: new Date().toISOString(),
    files,
    validation: {
      c: cValidation,
      theme: themeValidation,
      pack: packValidation,
    },
  };
  writeFileSync(
    path.join(outDir, "manifest.json"),
    `${JSON.stringify(manifest, null, 2)}\n`,
    "utf8",
  );
  const report = buildReport({
    prNumber,
    headSha,
    runId,
    files,
    cValidation,
    themeValidation,
    packValidation,
  });
  writeFileSync(path.join(outDir, "REPORT.md"), report, "utf8");

  return { outDir, files, themeReport, manifest, report };
}

function runCli() {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    return 2;
  }
  if (options.help) {
    console.log(
      "Usage: node scripts/dsh-for-vscode/package-extension-pack.mjs [--root <dir>] [--out <dir>] [--pr <number>] [--head <sha>] [--run <id>]",
    );
    return 0;
  }
  try {
    const result = packageExtensionPack(options);
    console.log(`demo VSIX: PASS (${result.files.length} VSIX files)`);
    console.log(`  output: ${result.outDir}`);
    for (const file of result.files) {
      console.log(`  ${file.file} ${file.bytes} bytes sha256=${file.sha256}`);
    }
    console.log(`  report: ${path.join(result.outDir, "REPORT.md")}`);
    return 0;
  } catch (error) {
    console.error(`demo VSIX: FAIL\n  ${error instanceof Error ? error.message : String(error)}`);
    return 1;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = runCli();
}

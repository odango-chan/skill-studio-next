#!/usr/bin/env node
/**
 * Prepare the B plugins bundled inside the C (SKILL Studio for VS Code) extension.
 *
 * A user who installs the C VSIX must be able to install the managed B plugins
 * from the installed extension's own shipped resources — no development
 * checkout required. This script copies the distributable files of each
 * `dsh/plugins/<name>` into `extensions/dsh-for-vscode/resources/b-plugins/<name>`,
 * the exact directory the extension resolves first at runtime.
 *
 * The copy is an explicit allowlist, never a recursive copy of the plugin tree:
 * each plugin's `src/`, `test/` and `evidence/` directories are deliberately not
 * shipped, and no credential document, `DSH_HOME` or user profile data is ever
 * read or written. The destination is removed first so repeated builds are
 * reproducible and no stale file can survive a plugin change.
 *
 * The generated directory is gitignored: `pnpm run build:extension` (which every
 * `test:extension-*` script and `pnpm check` run) regenerates it from the single
 * source of truth under `dsh/plugins/`.
 *
 * Run directly: node scripts/dsh-for-vscode/prepare-b-plugins.mjs
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

/** Repository-relative plugin source and generated resources destination. */
export const BUNDLED_PLUGIN_SOURCE_RELATIVE = "dsh/plugins/dsh-theme";
export const BUNDLED_PLUGIN_RESOURCES_RELATIVE =
  "extensions/dsh-for-vscode/resources/b-plugins/dsh-theme";

/** Repository-relative source and destination of the C3 workspace bridge bundle. */
export const CA_MODE_BUNDLED_PLUGIN_SOURCE_RELATIVE = "dsh/plugins/ca-mode";
export const CA_MODE_BUNDLED_PLUGIN_RESOURCES_RELATIVE =
  "extensions/dsh-for-vscode/resources/b-plugins/ca-mode";

/** Files the installed extension's `dsh-theme` bundle must always contain. */
export const REQUIRED_BUNDLED_PLUGIN_FILES = Object.freeze([
  "package.json",
  "lib/index.js",
  "lib/client.js",
  "cordis.patch.yml",
  "locale/en.json",
  "locale/zh.json",
  "icon.svg",
  "README.md",
  "DETAIL.md",
]);

/** Files the installed extension's `ca-mode` workspace bridge must always contain. */
export const REQUIRED_CA_MODE_BUNDLED_PLUGIN_FILES = Object.freeze([
  "package.json",
  "lib/index.js",
  "lib/contract.js",
  "lib/client.js",
  "cordis.patch.yml",
  "locale/en.json",
  "locale/zh.json",
  "icon.svg",
  "README.md",
  "DETAIL.md",
]);

/** All bundled plugin allowlists in packaging order. */
export const BUNDLED_PLUGINS = Object.freeze([
  {
    id: "dsh-theme",
    packageName: "@skill-studio-next/dsh-theme",
    sourceRelative: BUNDLED_PLUGIN_SOURCE_RELATIVE,
    resourcesRelative: BUNDLED_PLUGIN_RESOURCES_RELATIVE,
    requiredFiles: REQUIRED_BUNDLED_PLUGIN_FILES,
    allowedRootFiles: ["cordis.patch.yml", "icon.svg", "README.md", "DETAIL.md"],
  },
  {
    id: "ca-mode",
    packageName: "@skill-studio-next/ca-mode",
    sourceRelative: CA_MODE_BUNDLED_PLUGIN_SOURCE_RELATIVE,
    resourcesRelative: CA_MODE_BUNDLED_PLUGIN_RESOURCES_RELATIVE,
    requiredFiles: REQUIRED_CA_MODE_BUNDLED_PLUGIN_FILES,
    allowedRootFiles: ["cordis.patch.yml", "README.md", "DETAIL.md", "icon.svg"],
  },
]);

/** Paths that must never be shipped with a bundled plugin. */
const FORBIDDEN_SEGMENTS = ["src", "test", "evidence", "node_modules"];

function fail(message) {
  throw new Error(`[prepare-b-plugins] ${message}`);
}

/** List regular files directly inside one source subdirectory. */
function listFiles(directory) {
  if (!fs.existsSync(directory)) return [];
  return fs
    .readdirSync(directory, { withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => entry.name)
    .sort();
}

/** Compute the allowlisted file set and verify every required file exists. */
function collectSourceFiles(plugin) {
  const sourceDirectory = path.join(repoRoot, ...plugin.sourceRelative.split("/"));
  const files = new Set(plugin.requiredFiles);
  for (const name of listFiles(path.join(sourceDirectory, "lib"))) {
    files.add(`lib/${name}`);
  }
  for (const name of listFiles(path.join(sourceDirectory, "locale"))) {
    if (name.endsWith(".json")) files.add(`locale/${name}`);
  }
  const sorted = [...files].sort();
  const missing = sorted.filter(
    (relative) => !fs.existsSync(path.join(sourceDirectory, ...relative.split("/"))),
  );
  if (missing.length > 0) {
    fail(
      `required ${plugin.id} file(s) missing from ${plugin.sourceRelative}: ${missing.join(", ")}`,
    );
  }
  for (const relative of sorted) {
    const segments = relative.split("/");
    if (segments.some((segment) => FORBIDDEN_SEGMENTS.includes(segment))) {
      fail(`refusing to bundle forbidden path: ${relative}`);
    }
    if (relative === "package.json") continue;
    if (
      !relative.startsWith("lib/") &&
      !relative.startsWith("locale/") &&
      !plugin.allowedRootFiles.includes(relative)
    ) {
      fail(`refusing to bundle unlisted file: ${relative}`);
    }
  }
  return sorted;
}

function preparePlugin(plugin) {
  const sourceDirectory = path.join(repoRoot, ...plugin.sourceRelative.split("/"));
  const targetDirectory = path.join(repoRoot, ...plugin.resourcesRelative.split("/"));
  if (!fs.existsSync(path.join(sourceDirectory, "package.json"))) {
    fail(`source plugin is missing: ${plugin.sourceRelative}`);
  }
  const files = collectSourceFiles(plugin);

  fs.rmSync(targetDirectory, { recursive: true, force: true });
  fs.mkdirSync(targetDirectory, { recursive: true });
  for (const relative of files) {
    const from = path.join(sourceDirectory, ...relative.split("/"));
    const to = path.join(targetDirectory, ...relative.split("/"));
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.copyFileSync(from, to);
  }

  // Re-list the destination: the copied directory must be exactly the allowlist.
  const copied = [];
  const walk = (directory, prefix) => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const relative = prefix === "" ? entry.name : `${prefix}/${entry.name}`;
      if (entry.isDirectory()) walk(path.join(directory, entry.name), relative);
      else if (entry.isFile()) copied.push(relative);
    }
  };
  walk(targetDirectory, "");
  copied.sort();
  if (JSON.stringify(copied) !== JSON.stringify(files)) {
    fail(
      `copied file set for ${plugin.id} differs from the allowlist: expected ${JSON.stringify(files)}, got ${JSON.stringify(copied)}`,
    );
  }
  console.log(
    `[prepare-b-plugins] ${plugin.id}: ${files.length} files -> ${plugin.resourcesRelative}`,
  );
}

function main() {
  for (const plugin of BUNDLED_PLUGINS) preparePlugin(plugin);
}

// Only run when executed directly: `vsix-inspect.mjs` imports the allowlists from
// this module and must not trigger a rebuild as a side effect.
if (
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  try {
    main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}

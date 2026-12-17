#!/usr/bin/env node
/**
 * Prepare the B plugins bundled inside the C (SKILL Studio for VS Code) extension.
 *
 * A user who installs the C VSIX must be able to install `dsh-theme` from the
 * installed extension's own shipped resources — no development checkout required.
 * This script copies the distributable files of `dsh/plugins/dsh-theme` into
 * `extensions/dsh-for-vscode/resources/b-plugins/dsh-theme`, the exact directory
 * the extension resolves first at runtime and `.vscodeignore` keeps in the VSIX.
 *
 * The copy is an explicit allowlist, never a recursive copy of the plugin tree:
 * the plugin's `src/`, `test/` and `evidence/` directories are deliberately not
 * shipped, and no credential document, `DSH_HOME` or user profile data is ever
 * read or written. The destination is removed first so repeated builds are
 * reproducible and no stale file can survive a plugin change.
 *
 * The generated directory is gitignored: `pnpm run build:extension` (which every
 * `test:extension-*` script and `pnpm check` run) regenerates it from the single
 * source of truth under `dsh/plugins/dsh-theme`.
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
const sourceDirectory = path.join(repoRoot, ...BUNDLED_PLUGIN_SOURCE_RELATIVE.split("/"));
const targetDirectory = path.join(repoRoot, ...BUNDLED_PLUGIN_RESOURCES_RELATIVE.split("/"));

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

/** Paths that must never be shipped with the bundled plugin. */
const FORBIDDEN_SEGMENTS = ["src", "test", "evidence", "node_modules"];

function fail(message) {
  throw new Error(`[prepare-b-plugins] ${message}`);
}

/** List regular files directly inside one source subdirectory. */
function listFiles(directory) {
  return fs
    .readdirSync(directory, { withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => entry.name)
    .sort();
}

/** Compute the allowlisted file set and verify every required file exists. */
function collectSourceFiles() {
  const files = new Set(REQUIRED_BUNDLED_PLUGIN_FILES);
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
      `required dsh-theme file(s) missing from ${path.relative(repoRoot, sourceDirectory).replaceAll("\\", "/")}: ${missing.join(", ")}`,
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
      !["cordis.patch.yml", "icon.svg", "README.md", "DETAIL.md"].includes(relative)
    ) {
      fail(`refusing to bundle unlisted file: ${relative}`);
    }
  }
  return sorted;
}

function main() {
  if (!fs.existsSync(path.join(sourceDirectory, "package.json"))) {
    fail(`source plugin is missing: ${path.relative(repoRoot, sourceDirectory)}`);
  }
  const files = collectSourceFiles();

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
      `copied file set differs from the allowlist: expected ${JSON.stringify(files)}, got ${JSON.stringify(copied)}`,
    );
  }

  console.log(
    `[prepare-b-plugins] dsh-theme: ${files.length} files -> ${path.relative(repoRoot, targetDirectory).replaceAll("\\", "/")}`,
  );
}

// Only run when executed directly: `vsix-inspect.mjs` imports the allowlist from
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

#!/usr/bin/env node

// Packages the standalone SKILL Package Explorer (A1) extension with
// @vscode/vsce and validates the produced VSIX as a real artifact:
//   - the archive is a valid ZIP with a central directory,
//   - the manifest, compiled entry point, icons, README and LICENSE are inside,
//   - TypeScript sources, tests, evidence and node_modules are not,
//   - the packaged manifest keeps the independent Activity Bar container, the
//     two native views, the six commands and no `extensionDependencies`.
//
// CLI: node scripts/package-explorer/package-vsix.mjs [--root <dir>] [--out <file>] [--json]
// Exit codes: 0 = pass, 1 = packaging/validation failure, 2 = usage/internal error.

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { inflateRawSync } from "node:zlib";

export const EXTENSION_REL = "extensions/package-explorer";
export const EXTENSION_ID = "odango-chan.skill-package-explorer";
export const EXTENSION_VERSION = "0.1.0";
export const VSIX_REL = `artifacts/package-explorer/skill-package-explorer-${EXTENSION_VERSION}.vsix`;
export const VSCODE_VERSION = "1.150.0";

export const REQUIRED_VIEWS = ["skillPackageExplorer.skills", "skillPackageExplorer.dependencies"];
export const REQUIRED_COMMANDS = [
  "skillPackageExplorer.open",
  "skillPackageExplorer.reveal",
  "skillPackageExplorer.copyRelativePath",
  "skillPackageExplorer.refresh",
  "skillPackageExplorer.inspectSkill",
  "skillPackageExplorer.inspectDependency",
];

const EOCD_SIGNATURE = 0x06054b50;
const CENTRAL_SIGNATURE = 0x02014b50;
const LOCAL_SIGNATURE = 0x04034b50;
const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_ROOT = path.resolve(SCRIPT_DIR, "..", "..");
export const VSCODE_CACHE = path.join(os.tmpdir(), "skill-studio-next-vscode-cache");

export function assert(condition, message) {
  if (!condition) throw new Error(message);
}

export function resolveVsceCli() {
  const require = createRequire(import.meta.url);
  const packageJsonPath = require.resolve("@vscode/vsce/package.json");
  const packageJson = JSON.parse(readFileSync(packageJsonPath, "utf8"));
  const bin = typeof packageJson.bin === "string" ? packageJson.bin : packageJson.bin?.vsce;
  assert(typeof bin === "string" && bin !== "", "@vscode/vsce does not expose a vsce bin");
  return path.resolve(path.dirname(packageJsonPath), bin);
}

/** Read the ZIP central directory of a VSIX without external dependencies. */
export function readZipEntries(buffer) {
  let eocd = -1;
  const minimum = Math.max(0, buffer.length - 65557);
  for (let offset = buffer.length - 22; offset >= minimum; offset -= 1) {
    if (buffer.readUInt32LE(offset) === EOCD_SIGNATURE) {
      eocd = offset;
      break;
    }
  }
  assert(eocd >= 0, "VSIX is not a ZIP archive (end-of-central-directory record not found)");
  const totalEntries = buffer.readUInt16LE(eocd + 10);
  const centralOffset = buffer.readUInt32LE(eocd + 16);
  assert(totalEntries > 0, "VSIX ZIP archive reports zero entries");
  const entries = new Map();
  let offset = centralOffset;
  for (let index = 0; index < totalEntries; index += 1) {
    assert(buffer.readUInt32LE(offset) === CENTRAL_SIGNATURE, "corrupt ZIP central directory");
    const method = buffer.readUInt16LE(offset + 10);
    const compressedSize = buffer.readUInt32LE(offset + 20);
    const uncompressedSize = buffer.readUInt32LE(offset + 24);
    const nameLength = buffer.readUInt16LE(offset + 28);
    const extraLength = buffer.readUInt16LE(offset + 30);
    const commentLength = buffer.readUInt16LE(offset + 32);
    const localOffset = buffer.readUInt32LE(offset + 42);
    const name = buffer.toString("utf8", offset + 46, offset + 46 + nameLength);
    entries.set(name, { method, compressedSize, uncompressedSize, localOffset });
    offset += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

export function extractZipEntry(buffer, entry) {
  assert(buffer.readUInt32LE(entry.localOffset) === LOCAL_SIGNATURE, "corrupt ZIP local header");
  const nameLength = buffer.readUInt16LE(entry.localOffset + 26);
  const extraLength = buffer.readUInt16LE(entry.localOffset + 28);
  const start = entry.localOffset + 30 + nameLength + extraLength;
  const compressed = buffer.subarray(start, start + entry.compressedSize);
  if (entry.method === 0) return Buffer.from(compressed);
  if (entry.method === 8) return inflateRawSync(compressed);
  throw new Error(`unsupported ZIP compression method: ${entry.method}`);
}

function findEntry(entries, predicate, description) {
  for (const [name, entry] of entries) {
    if (predicate(name)) return { name, entry };
  }
  throw new Error(`VSIX is missing ${description}`);
}

/** Validate the produced VSIX against the A1 manifest contract. */
export function validateVsix(buffer) {
  const entries = readZipEntries(buffer);
  const names = [...entries.keys()];
  const required = [
    ["[Content_Types].xml", (name) => name === "[Content_Types].xml"],
    ["extension.vsixmanifest", (name) => name === "extension.vsixmanifest"],
    ["extension/package.json", (name) => name === "extension/package.json"],
    ["the compiled entry point", (name) => name === "extension/dist/src/extension.js"],
    ["the Activity Bar icon", (name) => name === "extension/resources/package-explorer.svg"],
    ["the Skills view icon", (name) => name === "extension/resources/skills.svg"],
    ["the Dependencies view icon", (name) => name === "extension/resources/dependencies.svg"],
    ["the README", (name) => /^extension\/readme(\.md)?$/i.test(name)],
    ["the LICENSE", (name) => /^extension\/license(\.txt|\.md)?$/i.test(name)],
  ];
  for (const [description, predicate] of required) findEntry(entries, predicate, description);

  for (const name of names) {
    assert(!name.includes("evidence/"), `VSIX must not contain evidence files: ${name}`);
    assert(!name.toLowerCase().endsWith(".vsix"), `VSIX must not nest another VSIX: ${name}`);
    assert(!name.includes("node_modules/"), `VSIX must not contain node_modules: ${name}`);
    assert(!name.startsWith("extension/src/"), `VSIX must not contain TypeScript sources: ${name}`);
    assert(!name.startsWith("extension/test/"), `VSIX must not contain tests: ${name}`);
    assert(
      !name.startsWith("extension/dist/test/"),
      `VSIX must not contain compiled tests: ${name}`,
    );
  }

  const packagedManifest = JSON.parse(
    extractZipEntry(
      buffer,
      findEntry(entries, (name) => name === "extension/package.json", "manifest").entry,
    ).toString("utf8"),
  );
  assert(packagedManifest.publisher === "odango-chan", "packaged publisher changed");
  assert(packagedManifest.name === "skill-package-explorer", "packaged extension name changed");
  assert(packagedManifest.version === EXTENSION_VERSION, "packaged version changed");
  assert(
    packagedManifest.main === "./dist/src/extension.js",
    "packaged manifest must keep the compiled entry point",
  );
  assert(
    packagedManifest.extensionDependencies === undefined,
    "A1 must not declare extensionDependencies",
  );
  assert(packagedManifest.extensionPack === undefined, "A1 must not declare an extensionPack");

  const containers = packagedManifest.contributes?.viewsContainers?.activitybar ?? [];
  assert(
    containers.some((container) => container.id === "skillPackageExplorer"),
    "packaged manifest must keep the skillPackageExplorer Activity Bar container",
  );
  const views = packagedManifest.contributes?.views?.skillPackageExplorer ?? [];
  for (const viewId of REQUIRED_VIEWS) {
    const view = views.find((candidate) => candidate.id === viewId);
    assert(view !== undefined, `packaged manifest is missing the ${viewId} view`);
    assert(view.type === "tree", `view ${viewId} must be a native tree view`);
  }
  const commands = (packagedManifest.contributes?.commands ?? []).map((command) => command.command);
  for (const commandId of REQUIRED_COMMANDS) {
    assert(commands.includes(commandId), `packaged manifest is missing the ${commandId} command`);
  }
  const properties = packagedManifest.contributes?.configuration?.properties ?? {};
  for (const key of [
    "connectionAgent.skillStudio.skillsRoot",
    "connectionAgent.skillStudio.dependencies",
    "connectionAgent.skillStudio.dependencyLock",
  ]) {
    assert(properties[key] !== undefined, `packaged manifest is missing the ${key} setting`);
  }

  const vsixManifest = extractZipEntry(
    buffer,
    findEntry(entries, (name) => name === "extension.vsixmanifest", "vsixmanifest").entry,
  ).toString("utf8");
  for (const fragment of [
    'Id="skill-package-explorer"',
    'Publisher="odango-chan"',
    `Version="${EXTENSION_VERSION}"`,
  ]) {
    assert(vsixManifest.includes(fragment), `extension.vsixmanifest is missing ${fragment}`);
  }

  // The compiled entry point must be a real CommonJS module, not an empty stub.
  const entryPoint = extractZipEntry(
    buffer,
    findEntry(entries, (name) => name === "extension/dist/src/extension.js", "entry point").entry,
  ).toString("utf8");
  assert(
    entryPoint.includes("skillPackageExplorer.skills"),
    "compiled entry point must register the Skills view",
  );
  assert(
    entryPoint.includes("skillPackageExplorer.dependencies"),
    "compiled entry point must register the Dependencies view",
  );

  return { entries: names.sort(), entryCount: names.length };
}

/**
 * Package the extension and validate the produced VSIX.
 * @param {{root?: string, outFile?: string}} [options]
 */
export function packageExplorerVsix(options = {}) {
  const root = path.resolve(options.root ?? DEFAULT_ROOT);
  const extensionDir = path.join(root, EXTENSION_REL);
  const outFile = path.resolve(options.outFile ?? path.join(root, VSIX_REL));
  assert(
    existsSync(path.join(extensionDir, "package.json")),
    "package-explorer extension manifest is missing",
  );
  assert(
    existsSync(path.join(extensionDir, "dist", "src", "extension.js")),
    "package-explorer is not built; run the TypeScript build first",
  );
  mkdirSync(path.dirname(outFile), { recursive: true });
  const vsceCli = resolveVsceCli();
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const result = spawnSync(
    process.execPath,
    [vsceCli, "package", "--out", outFile, "--no-dependencies", "--allow-missing-repository"],
    { cwd: extensionDir, encoding: "utf8", env, timeout: 180000 },
  );
  if (result.error) throw result.error;
  assert(
    result.status === 0,
    `vsce package failed with exit code ${result.status}\n${result.stderr ?? ""}${result.stdout ?? ""}`,
  );
  assert(existsSync(outFile), "vsce reported success but produced no VSIX");
  const buffer = readFileSync(outFile);
  assert(buffer.length > 2048, "VSIX is unexpectedly small");
  const validation = validateVsix(buffer);
  return {
    ok: true,
    vsix: outFile,
    bytes: buffer.length,
    sha256: createHash("sha256").update(buffer).digest("hex"),
    ...validation,
    vsceOutput: (result.stdout ?? "").trim().split(/\r?\n/).slice(-12),
  };
}

/* ------------------------------------------------------------------------- *
 * Real VS Code CLI helpers used by the install / host acceptance scripts.
 * ------------------------------------------------------------------------- */

/** Download (or reuse the cached) real VS Code for Extension Host tests. */
export async function downloadVsCode() {
  const { downloadAndUnzipVSCode } = await import("@vscode/test-electron");
  return await downloadAndUnzipVSCode({ version: VSCODE_VERSION, cachePath: VSCODE_CACHE });
}

export function resolveVSCodeCliJs(vscodeExecutablePath) {
  const installDir = path.dirname(vscodeExecutablePath);
  const direct = path.join(installDir, "resources", "app", "out", "cli.js");
  if (existsSync(direct)) return direct;
  for (const entry of readdirSync(installDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const candidate = path.join(installDir, entry.name, "resources", "app", "out", "cli.js");
    if (existsSync(candidate)) return candidate;
  }
  return undefined;
}

/** Run the real VS Code CLI with the isolated profile flags. */
export function runVSCodeCli(vscodeExecutablePath, commonArgs, args, label) {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const cliArgs = [...commonArgs, ...args];
  const cliJs = resolveVSCodeCliJs(vscodeExecutablePath);
  assert(cliJs !== undefined, "cannot locate the VS Code CLI entry (cli.js)");
  const result = spawnSync(vscodeExecutablePath, [cliJs, ...cliArgs], {
    encoding: "utf8",
    env: { ...env, ELECTRON_RUN_AS_NODE: "1", VSCODE_DEV: "" },
    timeout: 240000,
    windowsHide: true,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(
      `VS Code CLI step "${label}" failed with exit code ${result.status}\n${result.stdout ?? ""}\n${result.stderr ?? ""}`,
    );
  }
  return { stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
}

function parseArgs(argv) {
  const options = { root: DEFAULT_ROOT, outFile: undefined, json: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--root") {
      const value = argv[index + 1];
      if (!value) throw new Error("--root requires a directory");
      options.root = path.resolve(value);
      index += 1;
    } else if (arg === "--out") {
      const value = argv[index + 1];
      if (!value) throw new Error("--out requires a file");
      options.outFile = path.resolve(value);
      index += 1;
    } else if (arg === "--json") {
      options.json = true;
    } else if (arg === "--help" || arg === "-h") {
      options.help = true;
    } else {
      throw new Error(`unknown argument: ${arg}`);
    }
  }
  return options;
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
      "Usage: node scripts/package-explorer/package-vsix.mjs [--root <dir>] [--out <file>] [--json]",
    );
    return 0;
  }
  try {
    const report = packageExplorerVsix(options);
    if (options.json) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      console.log(
        `package-explorer VSIX: PASS (${report.bytes} bytes, ${report.entryCount} entries)`,
      );
      console.log(`  path: ${report.vsix}`);
      console.log(`  sha256: ${report.sha256}`);
      for (const entry of report.entries) console.log(`  entry: ${entry}`);
    }
    return 0;
  } catch (error) {
    console.error(
      `package-explorer VSIX: FAIL\n  ${error instanceof Error ? error.message : String(error)}`,
    );
    return 1;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = runCli();
}

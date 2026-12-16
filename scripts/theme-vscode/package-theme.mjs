#!/usr/bin/env node

// Packages the standalone VS Code theme extension with @vscode/vsce and
// validates the produced VSIX as a real artifact:
//   - the archive is a valid ZIP with a central directory,
//   - the extension manifest, theme JSON, README and LICENSE are inside it,
//   - the packaged theme JSON is byte-identical to the repository source,
//   - the packaged manifest keeps its native theme and Markdown Preview CSS contributions,
//     and still has no main/browser entry point,
//   - evidence files and other non-product assets are excluded.
//
// CLI: node scripts/theme-vscode/package-theme.mjs [--root <dir>] [--out <file>] [--keep]
// Exit codes: 0 = pass, 1 = packaging/validation failure, 2 = usage/internal error.

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { inflateRawSync } from "node:zlib";

export const EXTENSION_REL = "extensions/theme-vscode";
export const VSIX_REL = "artifacts/theme-vscode/skill-studio-theme-0.1.1.vsix";
const EOCD_SIGNATURE = 0x06054b50;
const CENTRAL_SIGNATURE = 0x02014b50;
const LOCAL_SIGNATURE = 0x04034b50;
const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_ROOT = path.resolve(SCRIPT_DIR, "..", "..");

function assert(condition, message) {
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

function readZipEntries(buffer) {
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

function extractZipEntry(buffer, entry) {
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

export function validateVsix(buffer, sourceThemeText, sourcePreviewCss) {
  const entries = readZipEntries(buffer);
  const names = [...entries.keys()];
  const required = [
    { test: (name) => name === "[Content_Types].xml", description: "[Content_Types].xml" },
    { test: (name) => name === "extension.vsixmanifest", description: "extension.vsixmanifest" },
    { test: (name) => name === "extension/package.json", description: "extension/package.json" },
    {
      test: (name) => name === "extension/themes/skill-studio-light-color-theme.json",
      description: "the theme JSON",
    },
    {
      test: (name) => name === "extension/styles/markdown-preview.css",
      description: "the native Markdown Preview stylesheet",
    },
    {
      test: (name) => /^extension\/readme(\.md)?$/i.test(name),
      description: "the README",
    },
    {
      test: (name) => /^extension\/license(\.txt|\.md)?$/i.test(name),
      description: "the LICENSE",
    },
  ];
  for (const item of required) findEntry(entries, item.test, item.description);

  for (const name of names) {
    assert(!name.includes("evidence/"), `VSIX must not contain evidence files: ${name}`);
    assert(!name.toLowerCase().endsWith(".vsix"), `VSIX must not nest another VSIX: ${name}`);
    assert(!name.includes("node_modules/"), `VSIX must not contain node_modules: ${name}`);
  }

  const packagedManifest = JSON.parse(
    extractZipEntry(
      buffer,
      findEntry(entries, (name) => name === "extension/package.json", "manifest").entry,
    ).toString("utf8"),
  );
  assert(packagedManifest.publisher === "odango-chan", "packaged publisher changed");
  assert(packagedManifest.name === "skill-studio-theme", "packaged extension name changed");
  assert(packagedManifest.version === "0.1.1", "packaged version changed");
  assert(packagedManifest.main === undefined, "packaged manifest must not declare main");
  assert(packagedManifest.browser === undefined, "packaged manifest must not declare browser");
  const themes = packagedManifest.contributes?.themes;
  assert(Array.isArray(themes) && themes.length === 1, "packaged manifest must declare one theme");
  assert(themes[0].label === "SKILL Studio Light", "packaged theme label changed");
  assert(themes[0].uiTheme === "vs", "packaged theme uiTheme changed");
  assert(
    themes[0].path === "./themes/skill-studio-light-color-theme.json",
    "packaged theme path changed",
  );
  const previewStyles = packagedManifest.contributes?.["markdown.previewStyles"];
  assert(
    Array.isArray(previewStyles) &&
      previewStyles.length === 1 &&
      previewStyles[0] === "./styles/markdown-preview.css",
    "packaged manifest must contribute the native Markdown Preview stylesheet",
  );

  const packagedTheme = extractZipEntry(
    buffer,
    findEntry(
      entries,
      (name) => name === "extension/themes/skill-studio-light-color-theme.json",
      "theme JSON",
    ).entry,
  );
  assert(
    packagedTheme.equals(Buffer.from(sourceThemeText, "utf8")),
    "packaged theme JSON is not byte-identical to the repository theme",
  );
  const theme = JSON.parse(packagedTheme.toString("utf8"));
  assert(
    theme.name === "SKILL Studio Light" && theme.type === "light",
    "packaged theme is invalid",
  );

  const packagedPreviewCss = extractZipEntry(
    buffer,
    findEntry(
      entries,
      (name) => name === "extension/styles/markdown-preview.css",
      "Markdown Preview stylesheet",
    ).entry,
  );
  assert(
    packagedPreviewCss.equals(Buffer.from(sourcePreviewCss, "utf8")),
    "packaged Markdown Preview CSS is not byte-identical to the repository source",
  );

  const vsixManifest = extractZipEntry(
    buffer,
    findEntry(entries, (name) => name === "extension.vsixmanifest", "vsixmanifest").entry,
  ).toString("utf8");
  for (const fragment of [
    'Id="skill-studio-theme"',
    'Publisher="odango-chan"',
    'Version="0.1.1"',
    "Themes",
  ]) {
    assert(vsixManifest.includes(fragment), `extension.vsixmanifest is missing ${fragment}`);
  }
  assert(
    vsixManifest.includes('Path="extension/package.json"'),
    "extension.vsixmanifest does not reference the packaged manifest",
  );
  assert(
    vsixManifest.includes('Path="extension/readme.md"'),
    "extension.vsixmanifest does not reference the packaged README",
  );

  return {
    entries: names.sort(),
    entryCount: names.length,
    packagedThemeBytes: packagedTheme.length,
    packagedPreviewCssBytes: packagedPreviewCss.length,
  };
}

/**
 * Package the theme extension and validate the produced VSIX.
 * @param {{root?: string, outFile?: string}} [options]
 */
export function packageThemeExtension(options = {}) {
  const root = path.resolve(options.root ?? DEFAULT_ROOT);
  const extensionDir = path.join(root, EXTENSION_REL);
  const outFile = path.resolve(options.outFile ?? path.join(root, VSIX_REL));
  const themeSource = path.join(extensionDir, "themes", "skill-studio-light-color-theme.json");
  const previewStyleSource = path.join(extensionDir, "styles", "markdown-preview.css");
  assert(
    existsSync(path.join(extensionDir, "package.json")),
    "theme extension manifest is missing",
  );
  assert(existsSync(themeSource), "theme JSON source is missing");
  assert(existsSync(previewStyleSource), "Markdown Preview CSS source is missing");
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
  assert(buffer.length > 1024, "VSIX is unexpectedly small");
  assert(buffer.length < 1024 * 1024, "VSIX is unexpectedly large for a declarative theme");
  const validation = validateVsix(
    buffer,
    readFileSync(themeSource, "utf8"),
    readFileSync(previewStyleSource, "utf8"),
  );
  return {
    ok: true,
    vsix: outFile,
    bytes: buffer.length,
    sha256: createHash("sha256").update(buffer).digest("hex"),
    ...validation,
    vsceOutput: (result.stdout ?? "").trim().split(/\r?\n/).slice(-12),
  };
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
      "Usage: node scripts/theme-vscode/package-theme.mjs [--root <dir>] [--out <file>] [--json]",
    );
    return 0;
  }
  try {
    const report = packageThemeExtension(options);
    if (options.json) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      console.log(`theme-vscode VSIX: PASS (${report.bytes} bytes, ${report.entryCount} entries)`);
      console.log(`  path: ${report.vsix}`);
      console.log(`  sha256: ${report.sha256}`);
      for (const entry of report.entries) console.log(`  entry: ${entry}`);
    }
    return 0;
  } catch (error) {
    console.error(
      `theme-vscode VSIX: FAIL\n  ${error instanceof Error ? error.message : String(error)}`,
    );
    return 1;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = runCli();
}

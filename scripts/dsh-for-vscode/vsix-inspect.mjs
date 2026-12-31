/**
 * Dependency-free inspection of the REAL C extension VSIX container.
 *
 * The pack and installed-extension acceptance layers must prove what is actually
 * inside the packaged VSIX, not what the build intended to ship. No zip library is
 * installed at the repository root, so this module reads the ZIP central directory
 * with Node's `zlib`/`Buffer` only (works on Windows and Linux, no external tool).
 *
 * It verifies that the C VSIX ships a complete, allowlisted `dsh-theme` bundle at
 * `extension/resources/b-plugins/dsh-theme/`, with no `src/`, `test/`, `evidence/`,
 * no development-checkout copy and no credential/private files. The bundled plugin
 * files must be byte-identical to the single source under `dsh/plugins/dsh-theme`.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";
import {
  BUNDLED_PLUGIN_SOURCE_RELATIVE,
  CA_MODE_BUNDLED_PLUGIN_SOURCE_RELATIVE,
  REQUIRED_BUNDLED_PLUGIN_FILES,
  REQUIRED_CA_MODE_BUNDLED_PLUGIN_FILES,
} from "./prepare-b-plugins.mjs";

/** Path of the bundled plugin inside the packed VSIX (VSIX entries live under `extension/`). */
export const BUNDLED_PLUGIN_VSIX_PREFIX = "extension/resources/b-plugins/dsh-theme/";
/** Package name the bundled manifest must declare. */
export const BUNDLED_THEME_PACKAGE = "@skill-studio-next/dsh-theme";
/** Path of the bundled C3 workspace bridge inside the packed VSIX. */
export const CA_MODE_BUNDLED_PLUGIN_VSIX_PREFIX = "extension/resources/b-plugins/ca-mode/";
/** Package name the bundled CA Mode manifest must declare. */
export const CA_MODE_PACKAGE = "@skill-studio-next/ca-mode";

const BUNDLED_PLUGIN_SPECS = Object.freeze([
  {
    id: "dsh-theme",
    packageName: BUNDLED_THEME_PACKAGE,
    sourceRelative: BUNDLED_PLUGIN_SOURCE_RELATIVE,
    vsixPrefix: BUNDLED_PLUGIN_VSIX_PREFIX,
    requiredFiles: REQUIRED_BUNDLED_PLUGIN_FILES,
  },
  {
    id: "ca-mode",
    packageName: CA_MODE_PACKAGE,
    sourceRelative: CA_MODE_BUNDLED_PLUGIN_SOURCE_RELATIVE,
    vsixPrefix: CA_MODE_BUNDLED_PLUGIN_VSIX_PREFIX,
    requiredFiles: REQUIRED_CA_MODE_BUNDLED_PLUGIN_FILES,
  },
]);

const EOCD_SIGNATURE = 0x06054b50;
const CENTRAL_DIR_SIGNATURE = 0x02014b50;
const LOCAL_HEADER_SIGNATURE = 0x04034b50;

const ZIP_METHOD_STORED = 0;
const ZIP_METHOD_DEFLATE = 8;

/** Directories that must never appear inside the bundled plugin. */
const FORBIDDEN_BUNDLED_SEGMENTS = Object.freeze(["src", "test", "evidence", "node_modules"]);

/** Credential/private files that must never be packaged anywhere in the VSIX. */
const CREDENTIAL_FILE_PATTERNS = Object.freeze([
  /^\.credentials(?:\.ya?ml)?$/iu,
  /^\.env(?:\..+)?$/iu,
  /^id_(?:rsa|dsa|ecdsa|ed25519)(?:\.pub)?$/iu,
  /\.(?:pem|key|p12|pfx|jks)$/iu,
  /^secrets?\.(?:json|ya?ml|env|txt)$/iu,
]);

/** Credential/DSH-HOME directory names that must never be packaged. */
const CREDENTIAL_PATH_SEGMENTS = Object.freeze([".dsh", "dsh-instances", "dsh_home", "profiles"]);

function fail(message) {
  throw new Error(`[vsix-inspect] ${message}`);
}

/** Locate the End Of Central Directory record, accounting for a trailing comment. */
function findEndOfCentralDirectory(buffer) {
  const minimum = Math.max(0, buffer.length - 0xffff - 22);
  for (let offset = buffer.length - 22; offset >= minimum; offset -= 1) {
    if (buffer.readUInt32LE(offset) !== EOCD_SIGNATURE) continue;
    const commentLength = buffer.readUInt16LE(offset + 20);
    if (offset + 22 + commentLength === buffer.length) return offset;
  }
  fail("not a ZIP archive (end of central directory not found)");
}

/** Minimal CRC-32 (IEEE) so corrupted/truncated VSIX entries cannot pass silently. */
function crc32(buffer) {
  let crc = 0xffffffff;
  for (let index = 0; index < buffer.length; index += 1) {
    crc ^= buffer[index];
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/**
 * Parse the ZIP central directory and return file descriptors in archive order.
 *
 * Supports the stored and deflate methods used by VSIX packages; ZIP64 is rejected
 * explicitly because the C VSIX is far below the 4 GiB/65535-entry limits.
 */
export function readZipEntries(vsixPath) {
  const buffer = fs.readFileSync(vsixPath);
  const eocd = findEndOfCentralDirectory(buffer);
  const entryCount = buffer.readUInt16LE(eocd + 10);
  const centralDirectorySize = buffer.readUInt32LE(eocd + 12);
  const centralDirectoryOffset = buffer.readUInt32LE(eocd + 16);
  if (entryCount === 0xffff || centralDirectoryOffset === 0xffffffff) {
    fail("ZIP64 archives are not supported by this inspector");
  }
  if (centralDirectoryOffset + centralDirectorySize > buffer.length) {
    fail("central directory extends beyond the archive");
  }
  const entries = [];
  let cursor = centralDirectoryOffset;
  for (let index = 0; index < entryCount; index += 1) {
    if (cursor + 46 > buffer.length || buffer.readUInt32LE(cursor) !== CENTRAL_DIR_SIGNATURE) {
      fail(`invalid central directory entry at offset ${cursor}`);
    }
    const flags = buffer.readUInt16LE(cursor + 8);
    const method = buffer.readUInt16LE(cursor + 10);
    const crc = buffer.readUInt32LE(cursor + 16);
    const compressedSize = buffer.readUInt32LE(cursor + 20);
    const uncompressedSize = buffer.readUInt32LE(cursor + 24);
    const nameLength = buffer.readUInt16LE(cursor + 28);
    const extraLength = buffer.readUInt16LE(cursor + 30);
    const commentLength = buffer.readUInt16LE(cursor + 32);
    const localHeaderOffset = buffer.readUInt32LE(cursor + 42);
    if (localHeaderOffset === 0xffffffff) {
      fail("ZIP64 local header offsets are not supported by this inspector");
    }
    const name = buffer
      .subarray(cursor + 46, cursor + 46 + nameLength)
      .toString("utf8")
      .replaceAll("\\", "/");
    if (name === "") fail("archive contains an entry with an empty name");
    entries.push({
      name,
      isDirectory: name.endsWith("/"),
      method,
      flags,
      crc32: crc,
      compressedSize,
      uncompressedSize,
      localHeaderOffset,
    });
    cursor += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

/** Read and decompress one ZIP entry, verifying its declared size and CRC-32. */
export function readZipEntry(vsixPath, entry) {
  if (entry.isDirectory) fail(`cannot read directory entry ${entry.name}`);
  const buffer = fs.readFileSync(vsixPath);
  const local = entry.localHeaderOffset;
  if (local + 30 > buffer.length || buffer.readUInt32LE(local) !== LOCAL_HEADER_SIGNATURE) {
    fail(`invalid local file header for ${entry.name}`);
  }
  const nameLength = buffer.readUInt16LE(local + 26);
  const extraLength = buffer.readUInt16LE(local + 28);
  const dataStart = local + 30 + nameLength + extraLength;
  const dataEnd = dataStart + entry.compressedSize;
  if (dataEnd > buffer.length) fail(`entry data for ${entry.name} extends beyond the archive`);
  const compressed = buffer.subarray(dataStart, dataEnd);
  let data;
  if (entry.method === ZIP_METHOD_STORED) {
    data = Buffer.from(compressed);
  } else if (entry.method === ZIP_METHOD_DEFLATE) {
    data = zlib.inflateRawSync(compressed);
  } else {
    fail(`unsupported ZIP compression method ${entry.method} for ${entry.name}`);
  }
  if (data.length !== entry.uncompressedSize) {
    fail(
      `entry ${entry.name} decompressed to ${data.length} bytes, expected ${entry.uncompressedSize}`,
    );
  }
  if (crc32(data) !== entry.crc32) fail(`entry ${entry.name} failed its CRC-32 check`);
  return data;
}

/**
 * Validate the C VSIX entry list and return the bundled plugin file list.
 *
 * Enforces: every required `dsh-theme` file is present, the directory is exactly the
 * allowlist (no extra/stale files), no `src/`, `test/` or `evidence/` under the
 * bundled plugin, no development-checkout copy (`dsh/plugins/...`), and no
 * credential/private file anywhere in the archive.
 */
export function validateBundledPluginEntries(entries) {
  const allNames = entries.map((entry) => entry.name);
  const names = entries.filter((entry) => !entry.isDirectory).map((entry) => entry.name);
  const plugins = BUNDLED_PLUGIN_SPECS.map((spec) => {
    const pluginFiles = names
      .filter((name) => name.startsWith(spec.vsixPrefix))
      .map((name) => name.slice(spec.vsixPrefix.length))
      .sort();
    const missing = spec.requiredFiles.filter((file) => !pluginFiles.includes(file));
    if (missing.length > 0) {
      fail(`C VSIX is missing bundled ${spec.id} file(s): ${missing.join(", ")}`);
    }
    const unexpected = pluginFiles.filter((file) => !spec.requiredFiles.includes(file));
    if (unexpected.length > 0) {
      fail(`C VSIX contains unexpected bundled ${spec.id} file(s): ${unexpected.join(", ")}`);
    }
    return { ...spec, pluginRoot: spec.vsixPrefix, pluginFiles };
  });

  // Only the allowlisted bundled plugin directories may appear under b-plugins.
  const pluginArea = allNames.filter((name) => name.startsWith("extension/resources/b-plugins/"));
  const foreignBundles = pluginArea.filter(
    (name) => !BUNDLED_PLUGIN_SPECS.some((spec) => name.startsWith(spec.vsixPrefix)),
  );
  if (foreignBundles.length > 0) {
    fail(`C VSIX contains unexpected b-plugins entr(ies): ${foreignBundles.join(", ")}`);
  }

  // Check files AND directory entries: an empty `src/` or `evidence/` folder is
  // still forbidden content, not only a file inside it.
  for (const entry of entries) {
    const spec = BUNDLED_PLUGIN_SPECS.find((candidate) =>
      entry.name.startsWith(candidate.vsixPrefix),
    );
    if (spec === undefined) continue;
    const relative = entry.name.slice(spec.vsixPrefix.length).replace(/\/+$/u, "");
    if (relative === "") continue;
    const segments = relative.split("/");
    for (const forbidden of FORBIDDEN_BUNDLED_SEGMENTS) {
      if (segments.includes(forbidden)) {
        fail(`bundled ${spec.id} ships forbidden path: ${entry.name}`);
      }
    }
  }

  // No development-checkout copy of the plugin (the repo layout is never a VSIX path).
  const devCopies = allNames.filter(
    (name) =>
      name.startsWith("extension/dsh/") ||
      name.startsWith("dsh/plugins/") ||
      name.includes("/dsh/plugins/"),
  );
  if (devCopies.length > 0) {
    fail(`C VSIX ships a development-checkout plugin copy: ${devCopies.join(", ")}`);
  }

  for (const name of allNames) {
    const segments = name.split("/").filter((segment) => segment !== "");
    const basename = segments[segments.length - 1] ?? "";
    if (CREDENTIAL_FILE_PATTERNS.some((pattern) => pattern.test(basename))) {
      fail(`C VSIX ships a credential/private file: ${name}`);
    }
    const lowerSegments = segments.map((segment) => segment.toLowerCase());
    for (const forbidden of CREDENTIAL_PATH_SEGMENTS) {
      if (lowerSegments.includes(forbidden)) {
        fail(`C VSIX ships a credential/DSH-home path: ${name}`);
      }
    }
  }

  const theme = plugins.find((plugin) => plugin.id === "dsh-theme");
  return {
    pluginRoot: theme?.pluginRoot ?? BUNDLED_PLUGIN_VSIX_PREFIX,
    pluginFiles: theme?.pluginFiles ?? [],
    plugins,
  };
}

/** SHA-256 hex digest of one file. */
export function sha256File(file) {
  return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
}

/**
 * Inspect the bundled `dsh-theme` payload of the actual C VSIX.
 *
 * Throws when the plugin is incomplete, has extra/forbidden files, or its manifest
 * does not declare the expected package. Returns evidence-ready facts.
 */
export function inspectBundledPluginVscx(vsixPath, pluginId = "dsh-theme") {
  const spec = BUNDLED_PLUGIN_SPECS.find((candidate) => candidate.id === pluginId);
  if (spec === undefined) fail(`unknown bundled plugin id: ${pluginId}`);
  const entries = readZipEntries(vsixPath);
  const { plugins } = validateBundledPluginEntries(entries);
  const plugin = plugins.find((candidate) => candidate.id === pluginId);
  if (plugin === undefined) fail(`bundled ${pluginId} payload is missing`);
  const pluginRoot = plugin.vsixPrefix;
  const pluginFiles = plugin.pluginFiles;
  const manifestEntry = entries.find((entry) => entry.name === `${pluginRoot}package.json`);
  if (manifestEntry === undefined) fail(`bundled ${pluginId} package.json entry is missing`);
  let manifest;
  try {
    manifest = JSON.parse(readZipEntry(vsixPath, manifestEntry).toString("utf8"));
  } catch (error) {
    fail(
      `bundled ${pluginId} package.json is not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  if (manifest === null || typeof manifest !== "object" || manifest.name !== spec.packageName) {
    fail(
      `bundled ${pluginId} manifest declares ${JSON.stringify(manifest?.name ?? null)}, expected ${spec.packageName}`,
    );
  }
  return {
    vsixFile: path.basename(vsixPath),
    sha256: sha256File(vsixPath),
    bytes: fs.statSync(vsixPath).size,
    entryCount: entries.length,
    pluginId,
    pluginRoot,
    pluginFiles,
    packageName: manifest.name,
    packageVersion: typeof manifest.version === "string" ? manifest.version : null,
  };
}

/**
 * Assert every bundled plugin file in the VSIX is byte-identical to its source.
 *
 * Proves the packaged bundle was prepared from `dsh/plugins/dsh-theme` and was not
 * stale or hand-edited.
 */
export function assertBundledPluginMatchesSource(
  vsixPath,
  sourceDirectory = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    "..",
    "..",
    ...BUNDLED_PLUGIN_SOURCE_RELATIVE.split("/"),
  ),
  pluginId = "dsh-theme",
) {
  const spec = BUNDLED_PLUGIN_SPECS.find((candidate) => candidate.id === pluginId);
  if (spec === undefined) fail(`unknown bundled plugin id: ${pluginId}`);
  const entries = readZipEntries(vsixPath);
  const { plugins } = validateBundledPluginEntries(entries);
  const plugin = plugins.find((candidate) => candidate.id === pluginId);
  if (plugin === undefined) fail(`bundled ${pluginId} payload is missing`);
  const pluginFiles = plugin.pluginFiles;
  const byName = new Map(entries.map((entry) => [entry.name, entry]));
  const mismatched = [];
  for (const relative of pluginFiles) {
    const sourceFile = path.join(sourceDirectory, ...relative.split("/"));
    if (!fs.existsSync(sourceFile)) {
      fail(`source file for bundled plugin is missing: ${relative}`);
    }
    const shipped = readZipEntry(vsixPath, byName.get(`${spec.vsixPrefix}${relative}`));
    if (!fs.readFileSync(sourceFile).equals(shipped)) mismatched.push(relative);
  }
  if (mismatched.length > 0) {
    fail(`bundled plugin file(s) differ from source: ${mismatched.join(", ")}`);
  }
  return { comparedFiles: pluginFiles.length };
}

/** List regular files under one directory as sorted forward-slash relative paths. */
function listFilesRelative(directory) {
  const files = [];
  if (!fs.existsSync(directory)) return files;
  const walk = (current, prefix) => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const relative = prefix === "" ? entry.name : `${prefix}/${entry.name}`;
      if (entry.isDirectory()) walk(path.join(current, entry.name), relative);
      else if (entry.isFile()) files.push(relative);
    }
  };
  walk(directory, "");
  return files.sort();
}

/**
 * Verify the installed extension directory contains exactly the plugin payload
 * that was packaged into the VSIX (same file list, byte-identical contents).
 *
 * This proves the VS Code CLI unpacked the real C VSIX and that the installed
 * `resources/b-plugins/dsh-theme` is what the Extension Host will resolve.
 */
export function verifyInstalledBundledPlugin(
  vsixPath,
  installedExtensionDirectory,
  pluginId = "dsh-theme",
) {
  const spec = BUNDLED_PLUGIN_SPECS.find((candidate) => candidate.id === pluginId);
  if (spec === undefined) fail(`unknown bundled plugin id: ${pluginId}`);
  const entries = readZipEntries(vsixPath);
  const { plugins } = validateBundledPluginEntries(entries);
  const plugin = plugins.find((candidate) => candidate.id === pluginId);
  if (plugin === undefined) fail(`bundled ${pluginId} payload is missing`);
  const pluginFiles = plugin.pluginFiles;
  const installedPluginRoot = path.join(
    installedExtensionDirectory,
    "resources",
    "b-plugins",
    spec.id,
  );
  const installedFiles = listFilesRelative(installedPluginRoot);
  if (JSON.stringify(installedFiles) !== JSON.stringify(pluginFiles)) {
    fail(
      `installed plugin file list differs from the VSIX: vsix=${JSON.stringify(pluginFiles)} installed=${JSON.stringify(installedFiles)}`,
    );
  }
  const byName = new Map(entries.map((entry) => [entry.name, entry]));
  const mismatched = [];
  for (const relative of pluginFiles) {
    const installedFile = path.join(installedPluginRoot, ...relative.split("/"));
    const shipped = readZipEntry(vsixPath, byName.get(`${spec.vsixPrefix}${relative}`));
    if (!fs.readFileSync(installedFile).equals(shipped)) mismatched.push(relative);
  }
  if (mismatched.length > 0) {
    fail(`installed plugin file(s) differ from the VSIX payload: ${mismatched.join(", ")}`);
  }
  return { installedPluginRoot, installedFiles, matchesVsix: true };
}

/**
 * Read-only dependency projection (A1 / I-04).
 *
 * The wire contract is the old Studio's own contract and is consumed here, not
 * redefined:
 *
 * - `skillc.project/v0.1` declarations (`dependencies[]`),
 * - `skillc.lock/v0.1` lock (`{version, entries[]}`),
 * - `skillc.resolver/v0.1` read-only projection,
 * - `skillc.snapshot-store/v0.1` immutable store manifest,
 * - `skillc/snapshot/v1` digest framing.
 *
 * Nothing in this module writes. No state, including `BLOCKED`, `CORRUPT` or
 * `INVALID_PROJECT`, triggers a repair, a download or a lock/snapshot write.
 */

import { createHash } from "node:crypto";
import path from "node:path";

import { errorMessage, openControlledRead, resolvePhysicalRoot, walkControlledPath } from "./paths";
import type {
  DependencyKind,
  DependencyReadInput,
  DependencyStatus,
  ReadSnapshotFileFn,
  ScanDiagnostic,
  ScannedDependency,
  ScannedDependencyFile,
  ScannedDependencyReport,
} from "./types";
import {
  LOCK_VERSION,
  MAX_DEPENDENCIES,
  MAX_SNAPSHOT_FILE_BYTES,
  MAX_SNAPSHOT_FILES,
  MAX_SNAPSHOT_PATH_LENGTH,
  MAX_SNAPSHOT_TOTAL_BYTES,
  SNAPSHOT_DIGEST_DOMAIN,
  SNAPSHOT_STORE_VERSION,
} from "./types";

/** Declared dependency kinds accepted by `skillc.project/v0.1`. */
export const DEPENDENCY_KINDS: ReadonlySet<string> = new Set([
  "tool-catalog",
  "schema-bundle",
  "interface-package",
]);

const DEPENDENCY_ALIAS_PATTERN = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
const DEPENDENCY_ALIAS_MAX_LENGTH = 80;
const DIGEST_PATTERN = /^sha256:[a-f0-9]{64}$/;
const GIT_REVISION_PATTERN = /^[a-f0-9]{40}$/;
const SNAPSHOT_PATH_SEGMENT_PATTERN = /^[A-Za-z0-9_.-]+$/;
const SNAPSHOT_DIRECTORY_NAME = ".skill-studio";
const SNAPSHOT_STORE_DIRECTORY = "dependencies";
const DEFAULT_MANIFEST_FILE_NAME = "manifest.json";

/** One file whose bytes participate in a snapshot digest. */
export interface SnapshotDigestFile {
  readonly path: string;
  readonly bytes: Uint8Array;
}

/** Result of snapshot path validation. */
export type SnapshotPathValidation =
  { readonly ok: true; readonly value: string } | { readonly ok: false; readonly reason: string };

function sha256Bytes(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function uint32BigEndian(value: number): Buffer {
  const buffer = Buffer.alloc(4);
  buffer.writeUInt32BE(value, 0);
  return buffer;
}

function uint64BigEndian(value: number): Buffer {
  const buffer = Buffer.alloc(8);
  buffer.writeBigUInt64BE(BigInt(value), 0);
  return buffer;
}

type BoundedReadFailure = {
  readonly ok: false;
  readonly reason: "missing" | "unreadable" | "link" | "too-large" | "mismatch" | "changed";
  readonly message: string;
};

type BoundedReadResult = { readonly ok: true; readonly bytes: Buffer } | BoundedReadFailure;

/**
 * Read a file after checking its actual size.
 *
 * The size is obtained from the open file handle and validated against the
 * per-file limit, the declared lock size (when supplied) and the remaining
 * cumulative budget *before* any bytes are allocated or read. This is what
 * prevents a lock that lies about `size` from making the explorer pull an
 * arbitrarily large file into memory.
 */
async function readBoundedFile(
  filePath: string,
  options: {
    readonly maxBytes: number;
    readonly expectedSize?: number;
    readonly remainingTotalBytes?: number;
  },
  readSnapshotFile?: ReadSnapshotFileFn,
): Promise<BoundedReadResult> {
  if (readSnapshotFile !== undefined) {
    // Test seam: same bounds and failure vocabulary as the production path,
    // but the read failure is injected deterministically.
    let bytes: Uint8Array;
    try {
      bytes = await readSnapshotFile(filePath);
    } catch (error) {
      const code = (error as { code?: unknown }).code;
      if (code === "ENOENT") {
        return { ok: false, reason: "missing", message: "the file is missing" };
      }
      if (code === "ELOOP") {
        return {
          ok: false,
          reason: "link",
          message: "the final path component is a symbolic link and was not opened",
        };
      }
      return {
        ok: false,
        reason: "unreadable",
        message: `the file could not be read: ${errorMessage(error)}`,
      };
    }
    const buffer = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
    if (buffer.length > options.maxBytes) {
      return {
        ok: false,
        reason: "too-large",
        message: `actual size ${buffer.length} bytes exceeds the ${options.maxBytes} byte limit`,
      };
    }
    if (options.expectedSize !== undefined && buffer.length !== options.expectedSize) {
      return {
        ok: false,
        reason: "mismatch",
        message: `actual size ${buffer.length} bytes does not match the declared ${options.expectedSize} bytes`,
      };
    }
    if (options.remainingTotalBytes !== undefined && buffer.length > options.remainingTotalBytes) {
      return {
        ok: false,
        reason: "too-large",
        message: `actual cumulative size would exceed the ${MAX_SNAPSHOT_TOTAL_BYTES} byte limit`,
      };
    }
    return { ok: true, bytes: buffer };
  }
  const opened = await openControlledRead(filePath);
  if (!opened.ok) {
    if (opened.reason === "missing") {
      return { ok: false, reason: "missing", message: "the file is missing" };
    }
    return {
      ok: false,
      reason: opened.reason === "link" ? "link" : "unreadable",
      message: opened.message,
    };
  }
  const handle = opened.handle;
  try {
    const stats = await handle.stat();
    if (!stats.isFile()) {
      return { ok: false, reason: "unreadable", message: "the path is not a regular file" };
    }
    if (stats.size > options.maxBytes) {
      return {
        ok: false,
        reason: "too-large",
        message: `actual size ${stats.size} bytes exceeds the ${options.maxBytes} byte limit`,
      };
    }
    if (options.expectedSize !== undefined && stats.size !== options.expectedSize) {
      return {
        ok: false,
        reason: "mismatch",
        message: `actual size ${stats.size} bytes does not match the declared ${options.expectedSize} bytes`,
      };
    }
    if (options.remainingTotalBytes !== undefined && stats.size > options.remainingTotalBytes) {
      return {
        ok: false,
        reason: "too-large",
        message: `actual cumulative size would exceed the ${MAX_SNAPSHOT_TOTAL_BYTES} byte limit`,
      };
    }
    const bytes = Buffer.allocUnsafe(stats.size);
    let offset = 0;
    while (offset < stats.size) {
      const { bytesRead } = await handle.read(bytes, offset, stats.size - offset, offset);
      if (bytesRead === 0) break;
      offset += bytesRead;
    }
    if (offset !== stats.size) {
      return {
        ok: false,
        reason: "changed",
        message: `the file changed while reading (${offset} of ${stats.size} bytes read)`,
      };
    }
    return { ok: true, bytes };
  } catch (error) {
    return {
      ok: false,
      reason: "unreadable",
      message: `the file could not be read: ${errorMessage(error)}`,
    };
  } finally {
    await handle.close().catch(() => undefined);
  }
}

/**
 * Validate one snapshot relative path against the contract.
 * Rejects NFC drift, absolute paths, backslashes, drive/colon paths, empty
 * segments, `.`/`..` and over-long paths.
 */
export function validateSnapshotPath(value: unknown): SnapshotPathValidation {
  if (typeof value !== "string") return { ok: false, reason: "snapshot path must be a string" };
  if (value.length === 0) return { ok: false, reason: "snapshot path must not be empty" };
  if (value.length > MAX_SNAPSHOT_PATH_LENGTH) {
    return {
      ok: false,
      reason: `snapshot path must be at most ${MAX_SNAPSHOT_PATH_LENGTH} characters`,
    };
  }
  if (value !== value.normalize("NFC")) {
    return { ok: false, reason: "snapshot path must be NFC normalized" };
  }
  if (value.startsWith("/")) return { ok: false, reason: "snapshot path must be relative" };
  if (value.includes("\\")) return { ok: false, reason: "snapshot path must use '/' separators" };
  if (value.includes(":")) return { ok: false, reason: "snapshot path must not contain ':'" };
  for (const segment of value.split("/")) {
    if (segment === "")
      return { ok: false, reason: "snapshot path must not contain empty segments" };
    if (segment === "." || segment === "..") {
      return { ok: false, reason: "snapshot path must not contain '.' or '..' segments" };
    }
    if (!SNAPSHOT_PATH_SEGMENT_PATTERN.test(segment)) {
      return { ok: false, reason: `snapshot path segment "${segment}" is not allowed` };
    }
  }
  return { ok: true, value };
}

/**
 * RFC 8785 style canonical JSON for metadata equality.
 * Mirrors the old Studio helper so lock/manifest comparison is unchanged.
 */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value === "boolean" || typeof value === "string") {
    return JSON.stringify(value);
  }
  if (typeof value === "number" && Number.isFinite(value)) return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((item) => canonicalJson(item)).join(",")}]`;
  if (
    value !== null &&
    typeof value === "object" &&
    Object.getPrototypeOf(value) === Object.prototype
  ) {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`)
      .join(",")}}`;
  }
  throw new Error("Non-JSON value cannot enter the dependency metadata comparison");
}

/**
 * Compute the exact `skillc/snapshot/v1` digest.
 *
 * Framing: domain + NUL + file count (u32 BE), then for every file sorted by
 * ascending UTF-8 path bytes: path byte length (u32 BE), path bytes, file byte
 * length (u64 BE) and the raw 32-byte SHA-256 of the file. The SHA-256 of the
 * concatenation is the snapshot digest.
 */
export function computeSnapshotDigest(files: readonly SnapshotDigestFile[]): string {
  const ordered = [...files].sort((left, right) =>
    Buffer.compare(Buffer.from(left.path, "utf8"), Buffer.from(right.path, "utf8")),
  );
  const parts: Buffer[] = [
    Buffer.from(SNAPSHOT_DIGEST_DOMAIN, "utf8"),
    Buffer.from([0]),
    uint32BigEndian(ordered.length),
  ];
  for (const file of ordered) {
    const pathBytes = Buffer.from(file.path, "utf8");
    parts.push(
      uint32BigEndian(pathBytes.length),
      pathBytes,
      uint64BigEndian(file.bytes.length),
      Buffer.from(sha256Bytes(file.bytes), "hex"),
    );
  }
  return `sha256:${sha256Bytes(Buffer.concat(parts))}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function equalsMetadata(left: unknown, right: unknown): boolean {
  try {
    return canonicalJson(left) === canonicalJson(right);
  } catch {
    return false;
  }
}

interface DeclarationView {
  readonly alias: string;
  readonly kind: DependencyKind;
  readonly source: Record<string, unknown>;
}

interface LockEntryView {
  readonly alias: string;
  readonly kind: DependencyKind | null;
  readonly source: unknown;
  readonly snapshotDigest: string | null;
  readonly resolvedRevision: string | null;
  readonly files: readonly ScannedDependencyFile[] | null;
  readonly invalidReason: string | null;
}

interface DeclarationParseResult {
  readonly ok: boolean;
  readonly declarations: readonly DeclarationView[];
}

function parseDeclarations(raw: unknown, diagnostics: ScanDiagnostic[]): DeclarationParseResult {
  if (!Array.isArray(raw)) {
    diagnostics.push({
      code: "PROJECT_CONFIG_INVALID",
      message: "connectionAgent.skillStudio.dependencies must be an array",
    });
    return { ok: false, declarations: [] };
  }
  if (raw.length > MAX_DEPENDENCIES) {
    diagnostics.push({
      code: "PROJECT_CONFIG_INVALID",
      message: `at most ${MAX_DEPENDENCIES} dependencies are supported per project`,
    });
    return { ok: false, declarations: [] };
  }
  const seen = new Set<string>();
  const declarations: DeclarationView[] = [];
  let ok = true;
  for (const entry of raw) {
    if (!isRecord(entry)) {
      diagnostics.push({
        code: "PROJECT_CONFIG_INVALID",
        message: "a dependency declaration must be an object",
      });
      ok = false;
      continue;
    }
    const alias = entry.id;
    const kind = entry.kind;
    const source = entry.source;
    if (
      typeof alias !== "string" ||
      alias.length > DEPENDENCY_ALIAS_MAX_LENGTH ||
      !DEPENDENCY_ALIAS_PATTERN.test(alias)
    ) {
      diagnostics.push({
        code: "PROJECT_CONFIG_INVALID",
        message: "dependency id must be a lowercase alias of at most 80 characters",
      });
      ok = false;
      continue;
    }
    if (typeof kind !== "string" || !DEPENDENCY_KINDS.has(kind)) {
      diagnostics.push({
        code: "PROJECT_CONFIG_INVALID",
        message: `dependency "${alias}" declares an unsupported kind`,
      });
      ok = false;
      continue;
    }
    if (!isRecord(source)) {
      diagnostics.push({
        code: "PROJECT_CONFIG_INVALID",
        message: `dependency "${alias}" must declare a source object`,
      });
      ok = false;
      continue;
    }
    if (seen.has(alias)) {
      diagnostics.push({
        code: "DUPLICATE_DEPENDENCY_ID",
        message: `dependency id "${alias}" is declared more than once`,
      });
      ok = false;
      continue;
    }
    seen.add(alias);
    declarations.push({ alias, kind: kind as DependencyKind, source });
  }
  return { ok, declarations };
}

interface LockParseResult {
  readonly entries: ReadonlyMap<string, LockEntryView>;
  readonly projectInvalid: readonly ScanDiagnostic[];
}

function parseLock(raw: unknown): LockParseResult {
  const projectInvalid: ScanDiagnostic[] = [];
  if (!isRecord(raw)) {
    projectInvalid.push({
      code: "DEPENDENCY_LOCK_INVALID",
      message: "connectionAgent.skillStudio.dependencyLock must be a skillc.lock/v0.1 object",
    });
    return { entries: new Map(), projectInvalid };
  }
  if (raw.version !== LOCK_VERSION) {
    projectInvalid.push({
      code: "DEPENDENCY_LOCK_INVALID",
      message: `dependencyLock version must be ${LOCK_VERSION}`,
    });
    return { entries: new Map(), projectInvalid };
  }
  const rawEntries = raw.entries;
  if (!Array.isArray(rawEntries)) {
    projectInvalid.push({
      code: "DEPENDENCY_LOCK_INVALID",
      message: "dependencyLock.entries must be an array",
    });
    return { entries: new Map(), projectInvalid };
  }
  if (rawEntries.length > MAX_DEPENDENCIES) {
    projectInvalid.push({
      code: "DEPENDENCY_LOCK_INVALID",
      message: `dependencyLock may hold at most ${MAX_DEPENDENCIES} entries`,
    });
    return { entries: new Map(), projectInvalid };
  }

  const entries = new Map<string, LockEntryView>();
  for (const rawEntry of rawEntries) {
    if (!isRecord(rawEntry)) {
      projectInvalid.push({
        code: "DEPENDENCY_LOCK_INVALID",
        message: "a dependencyLock entry must be an object",
      });
      continue;
    }
    const alias = rawEntry.id;
    if (typeof alias !== "string" || alias === "") {
      projectInvalid.push({
        code: "DEPENDENCY_LOCK_INVALID",
        message: "a dependencyLock entry must declare a string id",
      });
      continue;
    }
    if (entries.has(alias)) {
      projectInvalid.push({
        code: "DUPLICATE_DEPENDENCY_ID",
        message: `dependencyLock declares "${alias}" more than once`,
      });
      continue;
    }
    const kind =
      typeof rawEntry.kind === "string" && DEPENDENCY_KINDS.has(rawEntry.kind)
        ? (rawEntry.kind as DependencyKind)
        : null;
    const snapshotDigest =
      typeof rawEntry.snapshotDigest === "string" && DIGEST_PATTERN.test(rawEntry.snapshotDigest)
        ? rawEntry.snapshotDigest
        : null;
    const resolvedRevision =
      typeof rawEntry.resolvedRevision === "string" ? rawEntry.resolvedRevision : null;
    const filesResult = parseLockFiles(rawEntry.files);
    const invalidReason =
      filesResult.files === null
        ? filesResult.reason
        : snapshotDigest === null
          ? "dependencyLock snapshotDigest must be sha256:<64 lowercase hex>"
          : null;
    entries.set(alias, {
      alias,
      kind,
      source: rawEntry.source,
      snapshotDigest,
      resolvedRevision,
      files: filesResult.files,
      invalidReason,
    });
  }
  return { entries, projectInvalid };
}

function parseLockFiles(raw: unknown): {
  readonly files: readonly ScannedDependencyFile[] | null;
  readonly reason: string | null;
} {
  if (!Array.isArray(raw)) {
    return { files: null, reason: "dependencyLock entry must declare a files array" };
  }
  if (raw.length === 0) {
    return { files: null, reason: "dependencyLock entry must declare at least one snapshot file" };
  }
  if (raw.length > MAX_SNAPSHOT_FILES) {
    return { files: null, reason: `a snapshot may hold at most ${MAX_SNAPSHOT_FILES} files` };
  }
  const seen = new Set<string>();
  const files: ScannedDependencyFile[] = [];
  let total = 0;
  for (const entry of raw) {
    if (!isRecord(entry)) {
      return { files: null, reason: "a snapshot file entry must be an object" };
    }
    const pathValidation = validateSnapshotPath(entry.path);
    if (!pathValidation.ok) return { files: null, reason: pathValidation.reason };
    const snapshotPath = pathValidation.value;
    if (seen.has(snapshotPath)) {
      return { files: null, reason: `snapshot path "${snapshotPath}" is duplicated` };
    }
    seen.add(snapshotPath);
    const size = entry.size;
    if (typeof size !== "number" || !Number.isInteger(size) || size < 0) {
      return {
        files: null,
        reason: `snapshot file "${snapshotPath}" must declare an integer size`,
      };
    }
    if (size > MAX_SNAPSHOT_FILE_BYTES) {
      return {
        files: null,
        reason: `snapshot file "${snapshotPath}" exceeds ${MAX_SNAPSHOT_FILE_BYTES} bytes`,
      };
    }
    total += size;
    if (total > MAX_SNAPSHOT_TOTAL_BYTES) {
      return { files: null, reason: `snapshot exceeds ${MAX_SNAPSHOT_TOTAL_BYTES} bytes in total` };
    }
    const sha256 = entry.sha256;
    if (typeof sha256 !== "string" || !DIGEST_PATTERN.test(sha256)) {
      return {
        files: null,
        reason: `snapshot file "${snapshotPath}" must declare a sha256:<64 lowercase hex> digest`,
      };
    }
    files.push({ path: snapshotPath, size, sha256 });
  }
  return { files, reason: null };
}

/** Store metadata file name; a package may itself own `manifest.json`. */
function manifestFileName(files: readonly ScannedDependencyFile[]): string {
  let name = DEFAULT_MANIFEST_FILE_NAME;
  let suffix = 0;
  while (files.some((file) => file.path === name || file.path.startsWith(`${name}/`))) {
    suffix += 1;
    name = `.snapshot-store-${suffix}.json`;
  }
  return name;
}

interface SnapshotLoadResult {
  readonly status: DependencyStatus;
  readonly files: readonly ScannedDependencyFile[];
  readonly diagnostic: ScanDiagnostic | null;
}

function blocked(
  message: string,
  code: "LOCKED_SNAPSHOT_MISSING" | "LOCKED_SNAPSHOT_CORRUPT",
): SnapshotLoadResult {
  return {
    status: code === "LOCKED_SNAPSHOT_MISSING" ? "BLOCKED" : "CORRUPT",
    files: [],
    diagnostic: { code, message },
  };
}

async function loadSnapshot(
  projectPhysicalPath: string,
  entry: LockEntryView,
  readSnapshotFile?: ReadSnapshotFileFn,
): Promise<SnapshotLoadResult> {
  const files = entry.files;
  const snapshotDigest = entry.snapshotDigest;
  if (files === null || snapshotDigest === null) {
    return blocked(
      entry.invalidReason ?? "dependency lock entry metadata is invalid",
      "LOCKED_SNAPSHOT_CORRUPT",
    );
  }

  const storeSegments = [
    SNAPSHOT_DIRECTORY_NAME,
    SNAPSHOT_STORE_DIRECTORY,
    snapshotDigest.slice("sha256:".length),
  ];
  const storeProbe = await walkControlledPath(projectPhysicalPath, storeSegments, {
    expect: "directory",
    allowMissingFinal: true,
  });
  if (storeProbe.kind === "link") {
    return blocked(
      "Dependency snapshot store path traverses a symbolic link or junction and was not read",
      "LOCKED_SNAPSHOT_CORRUPT",
    );
  }
  if (storeProbe.kind === "invalid") {
    return blocked(
      `Dependency snapshot store path is invalid: ${storeProbe.message ?? "invalid path"}`,
      "LOCKED_SNAPSHOT_CORRUPT",
    );
  }
  if (storeProbe.kind === "missing") {
    return blocked("Dependency snapshot store entry is missing", "LOCKED_SNAPSHOT_MISSING");
  }
  if (!storeProbe.ok || storeProbe.kind !== "directory") {
    return blocked(
      `Dependency snapshot store entry is not a readable real directory: ${
        storeProbe.message ?? storeProbe.kind
      }`,
      "LOCKED_SNAPSHOT_CORRUPT",
    );
  }
  const storeDirectory = storeProbe.path;

  const manifestPath = path.join(storeDirectory, manifestFileName(files));
  const manifestProbe = await walkControlledPath(storeDirectory, [manifestFileName(files)], {
    expect: "file",
    allowMissingFinal: true,
  });
  if (manifestProbe.kind === "link") {
    return blocked(
      "Dependency snapshot manifest is a symbolic link or junction and was not read",
      "LOCKED_SNAPSHOT_CORRUPT",
    );
  }
  if (manifestProbe.kind === "invalid") {
    return blocked(
      `Dependency snapshot manifest path is invalid: ${manifestProbe.message ?? "invalid path"}`,
      "LOCKED_SNAPSHOT_CORRUPT",
    );
  }
  if (manifestProbe.kind === "missing") {
    return blocked("Dependency snapshot manifest is missing", "LOCKED_SNAPSHOT_MISSING");
  }
  if (!manifestProbe.ok) {
    return blocked("Dependency snapshot manifest is not a regular file", "LOCKED_SNAPSHOT_CORRUPT");
  }
  if (manifestProbe.kind !== "file") {
    return blocked("Dependency snapshot manifest is not a regular file", "LOCKED_SNAPSHOT_CORRUPT");
  }

  const manifestRead = await readBoundedFile(
    manifestPath,
    {
      maxBytes: MAX_SNAPSHOT_FILE_BYTES,
    },
    readSnapshotFile,
  );
  if (!manifestRead.ok) {
    return blocked(
      `Dependency snapshot manifest could not be read: ${manifestRead.message}`,
      manifestRead.reason === "missing" ? "LOCKED_SNAPSHOT_MISSING" : "LOCKED_SNAPSHOT_CORRUPT",
    );
  }

  let manifest: unknown;
  try {
    manifest = JSON.parse(manifestRead.bytes.toString("utf8"));
  } catch (error) {
    return blocked(
      `Dependency snapshot manifest is unreadable: ${errorMessage(error)}`,
      "LOCKED_SNAPSHOT_CORRUPT",
    );
  }
  if (!isRecord(manifest) || manifest.version !== SNAPSHOT_STORE_VERSION) {
    return blocked(
      `Dependency snapshot manifest must declare version ${SNAPSHOT_STORE_VERSION}`,
      "LOCKED_SNAPSHOT_CORRUPT",
    );
  }
  if (manifest.snapshotDigest !== snapshotDigest) {
    return blocked(
      "Dependency snapshot manifest digest does not match the dependency lock",
      "LOCKED_SNAPSHOT_CORRUPT",
    );
  }
  if (!equalsMetadata(manifest.files, files)) {
    return blocked(
      "Dependency snapshot manifest file inventory does not match the dependency lock",
      "LOCKED_SNAPSHOT_CORRUPT",
    );
  }

  const digestFiles: SnapshotDigestFile[] = [];
  let actualTotalBytes = 0;
  for (const file of files) {
    const fileProbe = await walkControlledPath(storeDirectory, file.path.split("/"), {
      expect: "file",
      allowMissingFinal: true,
    });
    if (fileProbe.kind === "link") {
      return blocked(
        `Dependency snapshot file "${file.path}" traverses a symbolic link or junction and was not read`,
        "LOCKED_SNAPSHOT_CORRUPT",
      );
    }
    if (fileProbe.kind === "invalid") {
      return blocked(
        `Dependency snapshot file "${file.path}" has an invalid path`,
        "LOCKED_SNAPSHOT_CORRUPT",
      );
    }
    if (fileProbe.kind === "missing") {
      return blocked(
        `Dependency snapshot file "${file.path}" is missing`,
        "LOCKED_SNAPSHOT_MISSING",
      );
    }
    if (!fileProbe.ok) {
      return blocked(
        `Dependency snapshot path "${file.path}" is not a regular file`,
        "LOCKED_SNAPSHOT_CORRUPT",
      );
    }
    if (fileProbe.kind !== "file") {
      return blocked(
        `Dependency snapshot path "${file.path}" is not a regular file`,
        "LOCKED_SNAPSHOT_CORRUPT",
      );
    }

    const read = await readBoundedFile(
      fileProbe.path,
      {
        maxBytes: MAX_SNAPSHOT_FILE_BYTES,
        expectedSize: file.size,
        remainingTotalBytes: MAX_SNAPSHOT_TOTAL_BYTES - actualTotalBytes,
      },
      readSnapshotFile,
    );
    if (!read.ok) {
      if (read.reason === "missing") {
        return blocked(
          `Dependency snapshot file "${file.path}" is missing: ${read.message}`,
          "LOCKED_SNAPSHOT_MISSING",
        );
      }
      if (read.reason === "unreadable") {
        return blocked(
          `Dependency snapshot file "${file.path}" is unreadable: ${read.message}`,
          "LOCKED_SNAPSHOT_CORRUPT",
        );
      }
      return blocked(
        `Dependency snapshot file "${file.path}" exceeds the size contract: ${read.message}`,
        "LOCKED_SNAPSHOT_CORRUPT",
      );
    }
    actualTotalBytes += read.bytes.length;
    const bytes = read.bytes;
    if (`sha256:${sha256Bytes(bytes)}` !== file.sha256) {
      return blocked(
        `Dependency snapshot file "${file.path}" SHA-256 does not match the lock`,
        "LOCKED_SNAPSHOT_CORRUPT",
      );
    }
    digestFiles.push({ path: file.path, bytes });
  }

  if (computeSnapshotDigest(digestFiles) !== snapshotDigest) {
    return blocked(
      "Dependency snapshot digest does not match the dependency lock",
      "LOCKED_SNAPSHOT_CORRUPT",
    );
  }
  return { status: "READY", files, diagnostic: null };
}

/**
 * Read the read-only dependency projection of one project.
 * Every dependency is evaluated independently so one broken entry never hides
 * the others.
 */
export async function readDependencies(
  input: DependencyReadInput,
): Promise<ScannedDependencyReport> {
  const projectPath = path.resolve(input.projectPath);
  const projectPhysicalPath = (await resolvePhysicalRoot(projectPath)) ?? projectPath;
  const readSnapshotFile = input.readSnapshotFile;
  const diagnostics: ScanDiagnostic[] = [];
  const declarationsResult = parseDeclarations(input.dependencies, diagnostics);
  if (!declarationsResult.ok) {
    return {
      projectPath,
      status: "INVALID_PROJECT",
      configInvalid: true,
      dependencies: [],
      diagnostics,
    };
  }
  const declarations = declarationsResult.declarations;
  const lock = parseLock(input.dependencyLock);
  diagnostics.push(...lock.projectInvalid);
  const lockUsable = lock.projectInvalid.length === 0;
  const configInvalid = !lockUsable;

  // A lock version/shape failure is a Project-level configuration failure:
  // reject the whole projection instead of inventing per-dependency entries.
  if (!lockUsable) {
    return {
      projectPath,
      status: "INVALID_PROJECT",
      configInvalid: true,
      dependencies: [],
      diagnostics,
    };
  }

  const dependencies: ScannedDependency[] = [];
  const declaredAliases = new Set(declarations.map((declaration) => declaration.alias));

  // An orphan Lock entry is also a Project-level configuration failure (the
  // old `skillc.resolver/v0.1` `ORPHAN_LOCK` branch was unreachable because the
  // strict project-configuration validation failed first). Do not fabricate a
  // DependencyInfo alias for it and do not mix it into the normal list.
  const orphanEntries = [...lock.entries.values()].filter(
    (entry) => !declaredAliases.has(entry.alias),
  );
  if (orphanEntries.length > 0) {
    for (const entry of orphanEntries) {
      diagnostics.push({
        code: "ORPHAN_LOCK",
        message: `dependencyLock entry "${entry.alias}" has no dependency declaration`,
        path: entry.alias,
      });
    }
    return {
      projectPath,
      status: "INVALID_PROJECT",
      configInvalid: true,
      dependencies: [],
      diagnostics,
    };
  }

  for (const declaration of declarations) {
    const entry = lock.entries.get(declaration.alias);
    if (entry === undefined) {
      dependencies.push({
        alias: declaration.alias,
        kind: declaration.kind,
        source: declaration.source,
        status: "BLOCKED",
        snapshotDigest: null,
        resolvedRevision: null,
        files: [],
        diagnostic: {
          code: "DEPENDENCY_UNLOCKED",
          message: "Dependency has no pinned snapshot in the dependency lock",
        },
      });
      continue;
    }
    if (entry.invalidReason !== null) {
      dependencies.push({
        alias: declaration.alias,
        kind: declaration.kind,
        source: declaration.source,
        status: "INVALID_PROJECT",
        snapshotDigest: entry.snapshotDigest,
        resolvedRevision: entry.resolvedRevision,
        files: [],
        diagnostic: { code: "DEPENDENCY_LOCK_INVALID", message: entry.invalidReason },
      });
      continue;
    }
    if (entry.kind !== declaration.kind || !equalsMetadata(entry.source, declaration.source)) {
      dependencies.push({
        alias: declaration.alias,
        kind: declaration.kind,
        source: declaration.source,
        status: "INVALID_PROJECT",
        snapshotDigest: entry.snapshotDigest,
        resolvedRevision: entry.resolvedRevision,
        files: [],
        diagnostic: {
          code: "LOCK_SOURCE_MISMATCH",
          message: "Dependency lock source or kind differs from the declaration",
        },
      });
      continue;
    }
    const sourceType = declaration.source.type;
    if (sourceType === "git" && !GIT_REVISION_PATTERN.test(entry.resolvedRevision ?? "")) {
      dependencies.push({
        alias: declaration.alias,
        kind: declaration.kind,
        source: declaration.source,
        status: "BLOCKED",
        snapshotDigest: entry.snapshotDigest,
        resolvedRevision: entry.resolvedRevision,
        files: [],
        diagnostic: {
          code: "GIT_REVISION_NOT_PINNED",
          message: "Git dependency source lacks an immutable full 40 character commit SHA",
        },
      });
      continue;
    }
    const snapshot = await loadSnapshot(projectPhysicalPath, entry, readSnapshotFile);
    dependencies.push({
      alias: declaration.alias,
      kind: declaration.kind,
      source: declaration.source,
      status: snapshot.status,
      snapshotDigest: entry.snapshotDigest,
      resolvedRevision: entry.resolvedRevision,
      files: snapshot.status === "READY" ? snapshot.files : [],
      diagnostic: snapshot.diagnostic,
    });
  }

  const status = aggregateStatus(dependencies);
  return { projectPath, status, configInvalid, dependencies, diagnostics };
}

function aggregateStatus(dependencies: readonly ScannedDependency[]): DependencyStatus {
  if (dependencies.some((dependency) => dependency.status === "INVALID_PROJECT")) {
    return "INVALID_PROJECT";
  }
  if (dependencies.some((dependency) => dependency.status === "CORRUPT")) return "CORRUPT";
  if (dependencies.some((dependency) => dependency.status === "BLOCKED")) return "BLOCKED";
  return "READY";
}

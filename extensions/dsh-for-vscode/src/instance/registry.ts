/**
 * Persisted registry of DSH instances this extension started.
 *
 * One small JSON file per instance under the extension's global storage, so an
 * extension-host reload can find and re-verify what the previous host started. A
 * record carries independent identity facts (see `identity.ts`); the registry is
 * only the storage layer and never decides anything.
 */

import fs from "node:fs";
import path from "node:path";
import type { InstanceRecord, InstanceRecordPatch, LogSink } from "./contracts.js";
import { validateInstanceRecord } from "./record-validation.js";

/** Minimal fs surface used by the registry (injected in tests). */
export interface RegistryFileSystem {
  mkdirSync(directory: string, options: { recursive: boolean }): unknown;
  readdirSync(directory: string): string[];
  readFileSync(file: string, encoding: "utf8"): string;
  writeFileSync(file: string, data: string, encoding: "utf8"): unknown;
  renameSync(from: string, to: string): unknown;
  rmSync(file: string, options: { force: boolean }): unknown;
  existsSync?(file: string): boolean;
}

export interface InstanceRegistryOptions {
  directory: string;
  fs?: RegistryFileSystem;
  log?: LogSink;
  now?: () => number;
}

/** Fields a corrupt record could still expose for ownership diagnosis. */
export interface RegistryCorruptionFields {
  instanceId?: string;
  owner?: string;
  windowId?: string;
  windowProcessId?: number;
  workspaceKey?: string;
  state?: string;
}

/** One unreadable/invalid record file. Never carries the whole file contents. */
export interface RegistryCorruption {
  file: string;
  instanceId: string | null;
  kind: "parse-error" | "invalid-record" | "unsupported-schema" | "read-error" | "directory-error";
  reason: string;
  at: string;
  fields?: RegistryCorruptionFields;
}

export interface RegistryScan {
  records: InstanceRecord[];
  corruptions: RegistryCorruption[];
}

export type RegistryReadResult =
  | { status: "ok"; record: InstanceRecord }
  | { status: "missing" }
  | { status: "corrupt"; corruption: RegistryCorruption }
  | { status: "unreadable"; corruption: RegistryCorruption };

/** Registry of DSH instances this extension started, persisted as one JSON file per instance. */
export class InstanceRegistry {
  readonly directory: string;
  private readonly fileSystem: RegistryFileSystem;
  private readonly log: LogSink;
  private readonly now: () => number;

  constructor(options: InstanceRegistryOptions) {
    this.directory = options.directory;
    this.fileSystem = options.fs ?? (fs as unknown as RegistryFileSystem);
    this.log = options.log ?? (() => {});
    this.now = options.now ?? (() => Date.now());
  }

  /** Ensure the registry directory exists. */
  ensure(): void {
    try {
      this.fileSystem.mkdirSync(this.directory, { recursive: true });
    } catch {
      // Reading an empty registry is still the safe behaviour.
    }
  }

  /** Every record file path. */
  files(): string[] {
    try {
      return this.fileSystem
        .readdirSync(this.directory)
        .filter((name) => name.endsWith(".json"))
        .map((name) => path.join(this.directory, name));
    } catch {
      return [];
    }
  }

  /**
   * Every readable record, newest first.
   *
   * Corrupt files are diagnosed through the log, never deleted. The historical
   * API still returns only valid records; lifecycle callers use {@link scan} so
   * they can fail closed on corruption associated with their own window.
   */
  list(): InstanceRecord[] {
    const scan = this.scan();
    for (const corruption of scan.corruptions) {
      this.log("instance.registry.corrupt", { ...corruption });
    }
    return scan.records;
  }

  /**
   * Read the whole registry plus every unreadable-record diagnostic.
   *
   * An unrelated corrupt file must not block every other window in this profile,
   * so the caller decides association; this layer never guesses and never
   * deletes the file. A directory read failure is reported distinctly because it
   * means no record can be trusted.
   */
  scan(): RegistryScan {
    const records: InstanceRecord[] = [];
    const corruptions: RegistryCorruption[] = [];
    let names: string[];
    try {
      names = this.fileSystem.readdirSync(this.directory).filter((name) => name.endsWith(".json"));
    } catch (error) {
      const code = (error as { code?: unknown } | null)?.code;
      if (code === "ENOENT") return { records, corruptions };
      corruptions.push({
        file: this.directory,
        instanceId: null,
        kind: "directory-error",
        reason: `directory-read-failed: ${errorMessage(error)}`,
        at: new Date(this.now()).toISOString(),
      });
      return { records, corruptions };
    }
    for (const name of names) {
      const file = path.join(this.directory, name);
      const expectedId = name.slice(0, -".json".length);
      let raw: string;
      try {
        raw = this.fileSystem.readFileSync(file, "utf8");
      } catch (error) {
        corruptions.push({
          file,
          instanceId: expectedId || null,
          kind: "read-error",
          reason: `read-failed: ${errorMessage(error)}`,
          at: new Date(this.now()).toISOString(),
          fields: { instanceId: expectedId || undefined },
        });
        continue;
      }
      const parsed = this.parseRecord(raw, file, expectedId);
      if (parsed.record) records.push(parsed.record);
      else if (parsed.corruption) corruptions.push(parsed.corruption);
    }
    records.sort((left, right) =>
      String(right.startedAt ?? "").localeCompare(String(left.startedAt ?? "")),
    );
    return { records, corruptions };
  }

  /**
   * Read one record by instance id.
   *
   * `null` preserves the historical read API, but a corrupt/unreadable record is
   * logged and also available through {@link read}. Lifecycle callers must use
   * `read` so they can fail closed instead of treating the file as "missing".
   */
  get(instanceId: string): InstanceRecord | null {
    const result = this.read(instanceId);
    if (result.status === "ok") return result.record;
    if (result.status === "corrupt" || result.status === "unreadable") {
      this.log("instance.registry.corrupt", { ...result.corruption });
    }
    return null;
  }

  /** Read one record while preserving corrupt/missing/unreadable distinctions. */
  read(instanceId: string): RegistryReadResult {
    const file = this.fileFor(instanceId);
    let raw: string;
    try {
      raw = this.fileSystem.readFileSync(file, "utf8");
    } catch (error) {
      if ((error as { code?: unknown } | null)?.code === "ENOENT") return { status: "missing" };
      return {
        status: "unreadable",
        corruption: {
          file,
          instanceId,
          kind: "read-error",
          reason: `read-failed: ${errorMessage(error)}`,
          at: new Date(this.now()).toISOString(),
          fields: { instanceId },
        },
      };
    }
    const parsed = this.parseRecord(raw, file, instanceId);
    if (parsed.record && parsed.record.instanceId === instanceId) {
      return { status: "ok", record: parsed.record };
    }
    return {
      status: "corrupt",
      corruption:
        parsed.corruption ??
        ({
          file,
          instanceId,
          kind: "invalid-record",
          reason: "record-instance-id-mismatch",
          at: new Date(this.now()).toISOString(),
          fields: { instanceId },
        } satisfies RegistryCorruption),
    };
  }

  /** Parse one record file, returning a diagnostic instead of silently dropping it. */
  private parseRecord(
    raw: string,
    file: string,
    expectedId: string,
  ): { record?: InstanceRecord; corruption?: RegistryCorruption } {
    const at = new Date(this.now()).toISOString();
    const fields = extractCorruptionFields(raw);
    const withExpected = (): RegistryCorruptionFields => ({
      ...fields,
      instanceId: fields.instanceId ?? expectedId ?? undefined,
    });
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch (error) {
      return {
        corruption: {
          file,
          instanceId: fields.instanceId ?? expectedId ?? null,
          kind: "parse-error",
          reason: `json-parse-failed: ${errorMessage(error)}`,
          at,
          fields: withExpected(),
        },
      };
    }
    const validation = validateInstanceRecord(parsed, { expectedInstanceId: expectedId });
    if (!validation.ok) {
      const schemaUnsupported = validation.error.unsupportedSchema === true;
      return {
        corruption: {
          file,
          instanceId:
            fields.instanceId ??
            (parsed !== null &&
            typeof parsed === "object" &&
            !Array.isArray(parsed) &&
            typeof (parsed as Record<string, unknown>).instanceId === "string"
              ? ((parsed as Record<string, unknown>).instanceId as string)
              : expectedId) ??
            null,
          kind: schemaUnsupported ? "unsupported-schema" : "invalid-record",
          reason: validation.error.reason,
          at,
          fields: withExpected(),
        },
      };
    }
    return { record: validation.record };
  }

  /** Write one record atomically enough for a crash not to leave valid JSON garbage. */
  save(record: InstanceRecord): InstanceRecord {
    this.ensure();
    const validation = validateInstanceRecord(record, {
      expectedInstanceId: record.instanceId,
    });
    if (!validation.ok) {
      throw new Error(
        `refusing to write invalid instance record ${record.instanceId}: ${validation.error.reason}`,
      );
    }
    const file = this.fileFor(record.instanceId);
    // A write may replace a VALID record (normal read-merge-save), but it must
    // never silently overwrite an unreadable/corrupt one. That file can be the
    // only recovery material for an instance whose process still runs.
    const existing = this.read(record.instanceId);
    if (existing.status === "corrupt" || existing.status === "unreadable") {
      throw new Error(
        `refusing to overwrite unreadable instance record ${existing.corruption.file}: ${existing.corruption.reason}`,
      );
    }
    const temporary = `${file}.${process.pid}.tmp`;
    this.fileSystem.writeFileSync(temporary, `${JSON.stringify(record, null, 2)}\n`, "utf8");
    this.fileSystem.renameSync(temporary, file);
    return record;
  }

  /** Refresh the heartbeat (and extra fields) of a live record. */
  touch(instanceId: string, patch: InstanceRecordPatch = {}): InstanceRecord | null {
    const record = this.get(instanceId);
    if (!record) return null;
    const next = {
      ...record,
      ...patch,
      heartbeatAt: new Date(this.now()).toISOString(),
    } as InstanceRecord;
    this.save(next);
    this.log("instance.registry.touch", {
      instanceId,
      state: next.state,
      pid: next.pid,
      fields: Object.keys(patch).sort(),
    });
    return next;
  }

  /** Remove a record; returns whether one existed. */
  remove(instanceId: string): boolean {
    const file = this.fileFor(instanceId);
    let existed = true;
    try {
      existed = this.fileSystem.existsSync ? this.fileSystem.existsSync(file) : true;
      this.fileSystem.rmSync(file, { force: true });
    } catch {
      return false;
    }
    return existed;
  }

  /** Absolute path of one record file. */
  fileFor(instanceId: string): string {
    return path.join(this.directory, `${instanceId}.json`);
  }
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

/**
 * Best-effort field extraction from a broken record (for diagnostics only).
 *
 * A corrupt file is never treated as a valid record, but the fields below often
 * survive enough of a truncated write to answer "is this my window's record?".
 */
function extractCorruptionFields(raw: string): RegistryCorruptionFields {
  const text = typeof raw === "string" ? raw : "";
  const stringField = (name: string): string | undefined => {
    const match = text.match(new RegExp(`"${name}"\\s*:\\s*"((?:[^"\\\\]|\\\\.)*)"`, "u"));
    if (!match?.[1]) return undefined;
    return match[1].replaceAll('\\"', '"').replaceAll("\\\\", "\\").slice(0, 200);
  };
  const numberField = (name: string): number | undefined => {
    const match = text.match(new RegExp(`"${name}"\\s*:\\s*(-?\\d+)`, "u"));
    if (!match?.[1]) return undefined;
    const value = Number.parseInt(match[1], 10);
    return Number.isSafeInteger(value) ? value : undefined;
  };
  const fields: RegistryCorruptionFields = {
    instanceId: stringField("instanceId"),
    owner: stringField("owner"),
    windowId: stringField("windowId"),
    windowProcessId: numberField("windowProcessId"),
    workspaceKey: stringField("workspaceKey"),
    state: stringField("state"),
  };
  // Drop undefined keys so logged diagnostics stay compact.
  return Object.fromEntries(
    Object.entries(fields).filter(([, value]) => value !== undefined),
  ) as RegistryCorruptionFields;
}

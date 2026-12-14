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

  /** Every readable record, newest first. */
  list(): InstanceRecord[] {
    const records: InstanceRecord[] = [];
    for (const file of this.files()) {
      try {
        const parsed: unknown = JSON.parse(this.fileSystem.readFileSync(file, "utf8"));
        const record = parsed as InstanceRecord;
        if (record && typeof record.instanceId === "string") records.push(record);
      } catch {
        // A corrupt record is ignored; it carries no verified identity anyway.
      }
    }
    records.sort((left, right) =>
      String(right.startedAt ?? "").localeCompare(String(left.startedAt ?? "")),
    );
    return records;
  }

  /** Read one record by instance id. */
  get(instanceId: string): InstanceRecord | null {
    try {
      const parsed = JSON.parse(
        this.fileSystem.readFileSync(this.fileFor(instanceId), "utf8"),
      ) as InstanceRecord | null;
      return parsed && parsed.instanceId === instanceId ? parsed : null;
    } catch {
      return null;
    }
  }

  /** Write one record atomically enough for a crash not to leave valid JSON garbage. */
  save(record: InstanceRecord): InstanceRecord {
    this.ensure();
    const file = this.fileFor(record.instanceId);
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

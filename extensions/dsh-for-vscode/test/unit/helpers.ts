/** Shared fixtures for the managed-instance unit tests. */

import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { InstanceRecord, LogSink, ProcessFacts } from "../../src/instance/contracts.js";
import { INSTANCE_STATE, OWNER_ID, RECORD_SCHEMA } from "../../src/instance/contracts.js";

export interface RecordOverrides extends Partial<InstanceRecord> {
  instanceDirectory?: string | null;
}

/** A complete schema-v2 record, valid for a verified stop unless overridden. */
export function makeRecord(overrides: RecordOverrides = {}): InstanceRecord {
  const instanceId = overrides.instanceId ?? "a1b2c3d4e5f60718";
  const directory =
    overrides.instanceDirectory ?? path.join("C:", "storage", "dsh-instances", instanceId);
  const creationTime = overrides.processCreationTime ?? "2026-12-14T10:00:00.0000000Z";
  const executablePath = overrides.executablePath ?? "C:\\Program Files\\DeepSeek Harness\\dsh.exe";
  const commandLine =
    overrides.serviceCommandLine ??
    `dsh --profile skillstudio --patch ${directory}\\credentials.patch.yml`;
  const base: InstanceRecord = {
    schema: RECORD_SCHEMA,
    instanceId,
    owner: OWNER_ID,
    ownerMarker: "skill-studio-vscode:1:abc",
    windowId: "window-a",
    windowProcessId: 1111,
    workspaceKey: "workspace-key",
    workspaceFolders: ["file:///c%3A/work"],
    pid: 4242,
    processCreationTime: creationTime,
    executablePath,
    serviceCommandLine: commandLine,
    instanceDirectory: directory,
    service: {
      pid: 4242,
      creationTime,
      executablePath,
      commandLine,
      port: 54321,
      authority: "127.0.0.1:54321",
    },
    authority: "127.0.0.1:54321",
    port: 54321,
    launcherPid: 900,
    launcher: "dsh-desktop-cli",
    commandFingerprint: "fingerprint",
    args: ["--profile", "skillstudio"],
    dshHome: path.join(directory, "home"),
    profile: "skillstudio",
    fromDefaultProfile: "web",
    patchPaths: [path.join(directory, "credentials.patch.yml")],
    startedAt: "2026-12-14T10:00:01.000Z",
    heartbeatAt: "2026-12-14T10:00:02.000Z",
    state: INSTANCE_STATE.RUNNING,
    extensionVersion: "0.1.0",
    dshVersion: "0.2.2-rc.5",
  };
  return { ...base, ...overrides } as InstanceRecord;
}

/** Process facts matching `record`, as the real probe would answer. */
export function matchingFacts(
  record: InstanceRecord,
  extra: { commandLine?: string } = {},
): ProcessFacts {
  return {
    pid: record.pid,
    creationTime: record.processCreationTime ?? "2026-12-14T10:00:00.0000000Z",
    executablePath: record.executablePath ?? "C:\\dsh.exe",
    commandLine: extra.commandLine ?? record.serviceCommandLine ?? "",
  };
}

/** A silent log sink for tests. */
export const silentLog: LogSink = () => {};

/** Create a unique temporary directory that the caller removes. */
export function tempDirectory(prefix = "ssn-fd-c-01-"): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

/** In-memory SecretStorage used by the lifecycle and unit tests. */
export class MemorySecrets {
  readonly values = new Map<string, string>();
  async get(key: string): Promise<string | undefined> {
    return this.values.get(key);
  }
  async store(key: string, value: string): Promise<void> {
    this.values.set(key, value);
  }
  async delete(key: string): Promise<void> {
    this.values.delete(key);
  }
}

/** Minimal fake `ChildProcess` for `DshHostProcess` unit tests. */
export class FakeChildProcess extends EventEmitter {
  pid: number;
  exitCode: number | null = null;
  signalCode: string | null = null;
  killed = false;
  spawned = false;
  readonly stdout = new EventEmitter() as EventEmitter & {
    setEncoding: (encoding: string) => void;
  };
  readonly stderr = new EventEmitter();
  launchedLine: string | null = null;

  constructor(pid = 4242) {
    super();
    this.pid = pid;
    this.stdout.setEncoding = () => {};
  }

  kill(): boolean {
    this.killed = true;
    return true;
  }

  emitSpawn(): void {
    if (this.spawned) return;
    this.spawned = true;
    this.emit("spawn");
  }

  emitLaunch(port: number): void {
    // A real ChildProcess emits `spawn` before any stdout data; model that so the
    // launcher's explicit spawn-success tracking is exercised by every start.
    this.emitSpawn();
    this.launchedLine = `dsh web: http://127.0.0.1:${port}/?token=test-token-${port}\n`;
    this.stdout.emit("data", this.launchedLine);
  }

  emitExit(code = 0): void {
    this.emitSpawn();
    this.exitCode = code;
    this.emit("exit", code, null);
  }

  emitError(error: Error & { code?: string }): void {
    this.emit("error", error);
  }

  emitClose(code: number | null = null, signal: NodeJS.Signals | null = null): void {
    this.emit("close", code, signal);
  }

  /** Node's failed-spawn sequence: `error` then `close`, with no `spawn`/`exit`. */
  emitSpawnFailure(error: Error & { code?: string }): void {
    this.emitError(error);
    this.emitClose(-2, null);
  }
}

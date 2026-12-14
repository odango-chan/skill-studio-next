/**
 * Managed-instance lifecycle unit tests with injected OS/transport fakes.
 *
 * These prove the orchestration policy (never a silent duplicate, verified stop
 * only, dormant + reaper on shutdown) without starting a real DSH process; the real
 * process behaviour is covered by the Windows lifecycle script.
 */

import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ProcessFacts } from "../../src/instance/contracts.js";
import { INSTANCE_STATE } from "../../src/instance/contracts.js";
import type { InstanceManagerOptions } from "../../src/instance/manager.js";
import { DshInstanceManager, InstanceUnverifiedError } from "../../src/instance/manager.js";
import {
  FakeChildProcess,
  MemorySecrets,
  makeRecord,
  matchingFacts,
  silentLog,
  tempDirectory,
} from "./helpers.js";

const extensionPath = path.resolve(__dirname, "../..");

function baseOptions(overrides: Partial<InstanceManagerOptions> = {}): InstanceManagerOptions {
  const storage = tempDirectory();
  return {
    extensionPath,
    globalStoragePath: storage,
    windowId: "window-a",
    workspaceFolders: [],
    workspaceFsPaths: [],
    extensionVersion: "0.1.0",
    secretStore: new MemorySecrets(),
    log: silentLog,
    platform: "win32",
    getStopOnExit: () => true,
    isTrusted: () => true,
    getAutoStartCommand: () => "",
    probeDshVersion: async () => "0.2.2-rc.5",
    claimHelperScript: path.join(extensionPath, "resources", "claim-instance.ps1"),
    ...overrides,
  } as InstanceManagerOptions;
}

describe("DshInstanceManager", () => {
  const managers: DshInstanceManager[] = [];
  const storages: string[] = [];

  afterEach(async () => {
    for (const manager of managers.splice(0)) {
      try {
        // Tests must not leave a record behind for the shutdown path: the detached
        // reaper is Windows-only and this suite runs on every CI OS.
        manager.record = null;
        await manager.dispose();
      } catch {
        // best effort cleanup
      }
    }
    for (const storage of storages.splice(0)) fs.rmSync(storage, { recursive: true, force: true });
  });

  it("starts one isolated instance and records a complete identity", async () => {
    const child = new FakeChildProcess(4242);
    const storage = tempDirectory();
    storages.push(storage);
    const secrets = new MemorySecrets();
    const facts: ProcessFacts = {
      pid: 4242,
      creationTime: "CT-A",
      executablePath: "C:\\fake\\dsh.exe",
      commandLine: "dsh --profile skillstudio",
    };
    const manager = new DshInstanceManager(
      baseOptions({
        globalStoragePath: storage,
        secretStore: secrets,
        platform: "linux",
        findLauncher: () => ({ command: "/fake/dsh", args: [], label: "fake" }),
        spawnProcess: (() => {
          setImmediate(() => child.emitLaunch(54321));
          return child;
        }) as never,
        probeProcess: async () => facts,
      }),
    );
    managers.push(manager);

    const host = await manager.ensureInstance();
    expect(host.started).toBe(true);
    expect(host.authority).toBe("127.0.0.1:54321");
    expect(host.instanceId).toBe(manager.record?.instanceId);

    const record = manager.record;
    expect(record).toMatchObject({
      schema: 2,
      owner: "odango-chan.skill-studio-dsh",
      windowId: "window-a",
      state: INSTANCE_STATE.RUNNING,
      port: 54321,
      authority: "127.0.0.1:54321",
      pid: 4242,
      executablePath: "C:\\fake\\dsh.exe",
      processCreationTime: "CT-A",
    });
    expect(record?.dshHome).toBe(
      path.join(storage, "dsh-instances", record?.instanceId ?? "", "home"),
    );
    const storedTokens = [...secrets.values.entries()].filter(([key]) =>
      key.includes(".launchToken"),
    );
    expect(storedTokens).toHaveLength(1);
    expect(storedTokens[0]?.[1]).toContain("?token=");

    // The status never exposes the launch token.
    expect(JSON.stringify(manager.status())).not.toContain("token");
  });

  it("adopts this window's own record instead of starting a second instance", async () => {
    const storage = tempDirectory();
    storages.push(storage);
    const secrets = new MemorySecrets();
    const record = makeRecord({
      instanceId: "adoptme",
      windowId: "window-a",
      workspaceKey: "no-workspace",
    });
    const manager = new DshInstanceManager(
      baseOptions({
        globalStoragePath: storage,
        secretStore: secrets,
        probeProcess: async () => matchingFacts(record),
        probeListener: async () => ({
          pid: record.pid,
          creationTime: record.processCreationTime ?? "",
          executablePath: record.executablePath ?? "",
          commandLine: record.serviceCommandLine ?? "",
        }),
        redeemLaunchToken: async (_launchUrl, authority) => ({
          authority,
          port: record.port,
          cookie: "dsh-auth=1",
        }),
      }),
    );
    managers.push(manager);
    manager.registry.save(record);
    await manager.registry.ensure();
    await secrets.store(
      `skillStudio.dshInstance.${record.instanceId}.launchToken`,
      "http://127.0.0.1:54321/?token=t",
    );

    const adopted = await manager.adopt();
    expect(adopted.status).toBe("adopted");
    expect(manager.record?.instanceId).toBe("adoptme");
    expect(manager.record?.state).toBe(INSTANCE_STATE.RUNNING);
    expect(manager.ownsHost).toBe(true);
  });

  it("refuses to start a duplicate when a live instance cannot be verified", async () => {
    const storage = tempDirectory();
    storages.push(storage);
    const record = makeRecord({
      instanceId: "unverifiable",
      windowId: "window-a",
      workspaceKey: "no-workspace",
    });
    const secrets = new MemorySecrets();
    await secrets.store(
      `skillStudio.dshInstance.${record.instanceId}.launchToken`,
      "http://127.0.0.1:54321/?token=t",
    );
    const spawnProcess = vi.fn();
    const manager = new DshInstanceManager(
      baseOptions({
        globalStoragePath: storage,
        secretStore: secrets,
        spawnProcess: spawnProcess as never,
        probeProcess: async () => matchingFacts(record),
        probeListener: async () => ({
          pid: record.pid,
          creationTime: record.processCreationTime ?? "",
          executablePath: record.executablePath ?? "",
          commandLine: record.serviceCommandLine ?? "",
        }),
        // Token rejected: the live service cannot be authenticated, so no new
        // instance may be started while it is still listening.
        redeemLaunchToken: async () => null,
      }),
    );
    managers.push(manager);
    manager.registry.save(record);

    await expect(manager.ensureInstance()).rejects.toBeInstanceOf(InstanceUnverifiedError);
    expect(spawnProcess).not.toHaveBeenCalled();
    expect(manager.record).toBeNull();
  });

  it("stops only a verified identity and forgets the record and token afterwards", async () => {
    const storage = tempDirectory();
    storages.push(storage);
    const secrets = new MemorySecrets();
    const record = makeRecord({
      instanceId: "stoppable",
      windowId: "window-a",
      workspaceKey: "no-workspace",
    });
    let killed = false;
    const manager = new DshInstanceManager(
      baseOptions({
        globalStoragePath: storage,
        secretStore: secrets,
        probeProcess: async () => (killed ? null : matchingFacts(record)),
        probeListener: async () => ({
          pid: record.pid,
          creationTime: record.processCreationTime ?? "",
          executablePath: record.executablePath ?? "",
          commandLine: record.serviceCommandLine ?? "",
        }),
        redeemLaunchToken: async (_launchUrl, authority) => ({
          authority,
          port: record.port,
          cookie: "dsh-auth=1",
        }),
        killProcess: async () => {
          killed = true;
          return { ok: true, exitCode: 0 };
        },
      }),
    );
    managers.push(manager);
    manager.registry.save(record);
    await secrets.store(
      `skillStudio.dshInstance.${record.instanceId}.launchToken`,
      "http://127.0.0.1:54321/?token=t",
    );
    await manager.adopt();
    expect(manager.record?.instanceId).toBe("stoppable");

    const result = await manager.stop("stop-command");
    expect(result).toMatchObject({ action: "kill", killed: true, cleaned: true });
    expect(manager.registry.get("stoppable")).toBeNull();
    expect(secrets.values.size).toBe(0);
  });

  it("leaves the process and its identity intact when the identity cannot be proven", async () => {
    const storage = tempDirectory();
    storages.push(storage);
    const record = makeRecord({
      instanceId: "unknown-id",
      windowId: "window-a",
      workspaceKey: "no-workspace",
    });
    const secrets = new MemorySecrets();
    const killProcess = vi.fn();
    const manager = new DshInstanceManager(
      baseOptions({
        globalStoragePath: storage,
        secretStore: secrets,
        // Probe reads a different creation time: the recorded process is gone and
        // the PID now belongs to something else.
        probeProcess: async (pid) => ({
          pid,
          creationTime: "recycled",
          executablePath: record.executablePath ?? "",
          commandLine: record.serviceCommandLine ?? "",
        }),
        probeListener: async () => null,
        killProcess: killProcess as never,
      }),
    );
    managers.push(manager);
    manager.registry.save(record);
    await secrets.store(
      `skillStudio.dshInstance.${record.instanceId}.launchToken`,
      "http://127.0.0.1:54321/?token=t",
    );

    const result = await manager.stopRecord(record, "stop-command");
    expect(result).toMatchObject({ action: "leave", killed: false, cleaned: false });
    expect(killProcess).not.toHaveBeenCalled();
    expect(manager.registry.get("unknown-id")?.state).toBe(INSTANCE_STATE.STALE);
  });

  it("marks the record dormant and spawns the detached reaper on shutdown", async () => {
    const storage = tempDirectory();
    storages.push(storage);
    const secrets = new MemorySecrets();
    const record = makeRecord({
      instanceId: "dormant-me",
      windowId: "window-a",
      workspaceKey: "no-workspace",
    });
    const reaperScript = path.join(storage, "fake-reap.ps1");
    fs.writeFileSync(reaperScript, "# fake\n", "utf8");
    const spawns: unknown[][] = [];
    const manager = new DshInstanceManager(
      baseOptions({
        globalStoragePath: storage,
        secretStore: secrets,
        probeProcess: async () => matchingFacts(record),
        probeListener: async () => ({
          pid: record.pid,
          creationTime: record.processCreationTime ?? "",
          executablePath: record.executablePath ?? "",
          commandLine: record.serviceCommandLine ?? "",
        }),
        redeemLaunchToken: async (_launchUrl, authority) => ({
          authority,
          port: record.port,
          cookie: "dsh-auth=1",
        }),
        reaperScriptPath: () => reaperScript,
        spawnProcess: ((file: string, args: string[]) => {
          spawns.push([file, ...args]);
          return { unref: () => {}, pid: 999 } as never;
        }) as never,
      }),
    );
    managers.push(manager);
    manager.registry.save(record);
    await secrets.store(
      `skillStudio.dshInstance.${record.instanceId}.launchToken`,
      "http://127.0.0.1:54321/?token=t",
    );
    await manager.adopt();

    await manager.dispose();
    const stored = manager.registry.get("dormant-me");
    expect(stored?.state).toBe(INSTANCE_STATE.DORMANT);
    expect(spawns).toHaveLength(1);
    expect(String(spawns[0]?.[0]).toLowerCase()).toContain("powershell");
    expect(spawns[0]?.some((value) => value === "-File")).toBe(true);
    expect(spawns[0]?.some((value) => value === reaperScript)).toBe(true);
  });

  it("forgets the record without stopping the process when stopOnExit is disabled", async () => {
    const storage = tempDirectory();
    storages.push(storage);
    const secrets = new MemorySecrets();
    const record = makeRecord({
      instanceId: "left-running",
      windowId: "window-a",
      workspaceKey: "no-workspace",
    });
    const manager = new DshInstanceManager(
      baseOptions({
        globalStoragePath: storage,
        secretStore: secrets,
        getStopOnExit: () => false,
        probeProcess: async () => matchingFacts(record),
        probeListener: async () => ({
          pid: record.pid,
          creationTime: record.processCreationTime ?? "",
          executablePath: record.executablePath ?? "",
          commandLine: record.serviceCommandLine ?? "",
        }),
        redeemLaunchToken: async (_launchUrl, authority) => ({
          authority,
          port: record.port,
          cookie: "dsh-auth=1",
        }),
      }),
    );
    managers.push(manager);
    manager.registry.save(record);
    await secrets.store(
      `skillStudio.dshInstance.${record.instanceId}.launchToken`,
      "http://127.0.0.1:54321/?token=t",
    );
    await manager.adopt();

    await manager.dispose();
    expect(manager.registry.get("left-running")).toBeNull();
    expect(secrets.values.size).toBe(0);
  });
});

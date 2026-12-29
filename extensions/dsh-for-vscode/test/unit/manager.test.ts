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
import { INSTANCE_STATE, PROBE_FAILED } from "../../src/instance/contracts.js";
import { workspaceKey } from "../../src/instance/identity.js";
import type { InstanceManagerOptions } from "../../src/instance/manager.js";
import { DshInstanceManager, InstanceUnverifiedError } from "../../src/instance/manager.js";
import { reapDormant } from "../../src/instance/reaper-worker.js";
import { InstanceRegistry } from "../../src/instance/registry.js";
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
    getActiveWorkspaceRoot: () => null,
    extensionVersion: "0.1.0",
    secretStore: new MemorySecrets(),
    log: silentLog,
    platform: "win32",
    // The synthetic records use windowProcessId 1111; on non-Windows CI the
    // Windows PID probe is unavailable, so declare the previous host dead.
    probeAlive: async () => false,
    getStopOnExit: () => true,
    getAutoStartCommand: () => "",
    probeDshVersion: async () => "0.4.0-rc.1",
    claimHelperScript: path.join(extensionPath, "resources", "windows-host.exe"),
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

  it("refuses obsolete or unknown DSH before launch and probes on retry", async () => {
    const storage = tempDirectory();
    storages.push(storage);
    const spawnProcess = vi.fn();
    const probe = vi.fn().mockResolvedValueOnce("0.3.0").mockResolvedValueOnce(null);
    const manager = new DshInstanceManager(
      baseOptions({
        globalStoragePath: storage,
        platform: "linux",
        findLauncher: () => ({ command: "/fake/dsh", args: [], label: "fake" }),
        probeDshVersion: probe,
        spawnProcess: spawnProcess as never,
      }),
    );
    managers.push(manager);
    await expect(manager.ensureInstance()).rejects.toThrow("Found 0.3.0");
    await expect(manager.ensureInstance()).rejects.toThrow("Found unknown");
    expect(probe).toHaveBeenCalledTimes(2);
    expect(spawnProcess).not.toHaveBeenCalled();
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
      dshVersion: "0.4.0-rc.1",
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

  it("returns the new host before probing stale records from other windows", async () => {
    const child = new FakeChildProcess(4242);
    const storage = tempDirectory();
    storages.push(storage);
    const facts: ProcessFacts = {
      pid: 4242,
      creationTime: "CT-A",
      executablePath: "C:\\fake\\dsh.exe",
      commandLine: "dsh --profile skillstudio",
    };
    const probeAlive = vi.fn(async () => false);
    const logs: Array<{ event: string; data: Record<string, unknown> | undefined }> = [];
    const manager = new DshInstanceManager(
      baseOptions({
        globalStoragePath: storage,
        platform: "linux",
        findLauncher: () => ({ command: "/fake/dsh", args: [], label: "fake" }),
        spawnProcess: (() => {
          setImmediate(() => child.emitLaunch(54321));
          return child;
        }) as never,
        probeProcess: async () => facts,
        probeAlive,
        log: (event, data) => logs.push({ event, data }),
      }),
    );
    managers.push(manager);
    await manager.registry.ensure();
    manager.registry.save(
      makeRecord({
        instanceId: "old-window-instance",
        windowId: "window-old",
        windowProcessId: 1111,
        state: INSTANCE_STATE.DORMANT,
        heartbeatAt: new Date().toISOString(),
      }),
    );

    const host = await manager.ensureInstance();

    expect(host.started).toBe(true);
    expect(manager.record?.state).toBe(INSTANCE_STATE.RUNNING);
    // The old implementation awaited the stale-record probe before spawning the
    // current window's DSH. The new path returns first and schedules that janitor
    // work after the current instance has become available.
    expect(probeAlive).not.toHaveBeenCalled();
    expect(
      logs.some((entry) => entry.event === "dshChat.instance.stale.background-scheduled"),
    ).toBe(true);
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
    expect(manager.record?.dshVersion).toBe(record.dshVersion);
    expect(manager.record?.state).toBe(INSTANCE_STATE.RUNNING);
    expect(manager.ownsHost).toBe(true);
  });

  it("adopts the same window across a workspace-folder change and refreshes its workspace metadata", async () => {
    const storage = tempDirectory();
    storages.push(storage);
    const secrets = new MemorySecrets();
    const record = makeRecord({
      instanceId: "workspace-reload",
      windowId: "window-a",
      workspaceKey: "no-workspace",
    });
    const manager = new DshInstanceManager(
      baseOptions({
        globalStoragePath: storage,
        secretStore: secrets,
        workspaceFolders: ["file:///new-root"],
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
    expect(manager.record?.instanceId).toBe("workspace-reload");
    expect(manager.record?.workspaceKey).toBe(workspaceKey(["file:///new-root"]));
    expect(manager.record?.workspaceFolders).toEqual(["file:///new-root"]);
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

  it("public stop retries after a refused stop and keeps the record for the retry", async () => {
    const storage = tempDirectory();
    storages.push(storage);
    const secrets = new MemorySecrets();
    const record = makeRecord({
      instanceId: "retry-me",
      windowId: "window-a",
      workspaceKey: "no-workspace",
    });
    let phase: "mismatch" | "verified" | "gone" = "mismatch";
    const killProcess = vi.fn(async () => {
      phase = "gone";
      return { ok: true, exitCode: 0 };
    });
    const manager = new DshInstanceManager(
      baseOptions({
        globalStoragePath: storage,
        secretStore: secrets,
        probeProcess: async (pid) => {
          if (phase === "gone") return null;
          if (phase === "verified") return matchingFacts(record);
          return {
            pid,
            creationTime: "recycled",
            executablePath: record.executablePath ?? "",
            commandLine: record.serviceCommandLine ?? "",
          };
        },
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
    // Model an instance this host already adopted/owns: the record is the identity.
    manager.record = record;
    manager.hostInfo = {
      instanceId: record.instanceId,
      authority: record.authority ?? "",
      port: record.port,
      started: true,
    };
    manager.ownsHost = true;

    const first = await manager.stop("stop-command");
    expect(first).toMatchObject({ action: "leave", killed: false, cleaned: false });
    expect(killProcess).not.toHaveBeenCalled();
    // The refused stop must keep the record, the token and the in-memory handle so
    // the public Stop entry can retry (it used to answer `no-record` on retry).
    expect(manager.record?.instanceId).toBe("retry-me");
    expect(manager.registry.get("retry-me")).not.toBeNull();
    expect(secrets.values.size).toBeGreaterThan(0);

    phase = "verified";
    const second = await manager.stop("stop-command");
    expect(second).toMatchObject({ action: "kill", killed: true, cleaned: true });
    expect(killProcess).toHaveBeenCalledTimes(1);
    expect(killProcess).toHaveBeenCalledWith(record.pid);
    expect(manager.record).toBeNull();
    expect(manager.registry.get("retry-me")).toBeNull();
    expect(secrets.values.size).toBe(0);
  });

  it("never stops the launcher child when the record identity cannot be verified", async () => {
    const storage = tempDirectory();
    storages.push(storage);
    const child = new FakeChildProcess(4242);
    let phase: "start" | "mismatch" = "start";
    const killProcess = vi.fn(async () => ({ ok: true, exitCode: 0 }));
    const manager = new DshInstanceManager(
      baseOptions({
        globalStoragePath: storage,
        secretStore: new MemorySecrets(),
        platform: "linux",
        findLauncher: () => ({ command: "/fake/dsh", args: [], label: "fake" }),
        spawnProcess: (() => {
          setImmediate(() => child.emitLaunch(54321));
          return child;
        }) as never,
        probeProcess: async (pid) => {
          if (phase === "mismatch") {
            return {
              pid,
              creationTime: "recycled",
              executablePath: "C:\\fake\\dsh.exe",
              commandLine: "dsh --profile skillstudio",
            };
          }
          return {
            pid,
            creationTime: "CT-A",
            executablePath: "C:\\fake\\dsh.exe",
            commandLine: "dsh --profile skillstudio",
          };
        },
        probeListener: async () => null,
        killProcess: killProcess as never,
      }),
    );
    managers.push(manager);
    const host = await manager.ensureInstance();
    expect(host.started).toBe(true);
    phase = "mismatch";

    const stop = await manager.stop("stop-command");
    expect(stop).toMatchObject({ action: "leave", killed: false, cleaned: false });
    expect(killProcess).not.toHaveBeenCalled();
    expect(child.killed).toBe(false);
    expect(manager.record?.instanceId).toBe(host.instanceId);
    expect(manager.ownsHost).toBe(true);
    expect(manager.registry.get(host.instanceId)).not.toBeNull();
  });

  it("restart refuses to start a second instance when the old one was not proven stopped", async () => {
    const storage = tempDirectory();
    storages.push(storage);
    const child = new FakeChildProcess(4242);
    let spawns = 0;
    const manager = new DshInstanceManager(
      baseOptions({
        globalStoragePath: storage,
        secretStore: new MemorySecrets(),
        platform: "linux",
        findLauncher: () => ({ command: "/fake/dsh", args: [], label: "fake" }),
        spawnProcess: (() => {
          spawns += 1;
          setImmediate(() => child.emitLaunch(54321));
          return child;
        }) as never,
        probeProcess: async (pid) => ({
          pid,
          creationTime: "recycled",
          executablePath: "C:\\fake\\dsh.exe",
          commandLine: "dsh --profile skillstudio",
        }),
        probeListener: async () => null,
        killProcess: vi.fn() as never,
      }),
    );
    managers.push(manager);
    manager.record = makeRecord({
      instanceId: "restart-me",
      windowId: "window-a",
      workspaceKey: "no-workspace",
    });
    manager.registry.save(manager.record);

    await expect(manager.restart()).rejects.toBeInstanceOf(InstanceUnverifiedError);
    expect(spawns).toBe(0);
    expect(manager.record?.instanceId).toBe("restart-me");
  });

  it("runs the managed DSH in the bound active root and records the real cwd", async () => {
    const storage = tempDirectory();
    storages.push(storage);
    const workRoot = tempDirectory();
    const otherRoot = tempDirectory();
    storages.push(workRoot, otherRoot);
    const child = new FakeChildProcess(4242);
    let activeRoot: string | null = workRoot;
    const spawnCwds: Array<string | undefined> = [];
    const manager = new DshInstanceManager(
      baseOptions({
        globalStoragePath: storage,
        secretStore: new MemorySecrets(),
        platform: "linux",
        workspaceFolders: [`file://${workRoot}`],
        getActiveWorkspaceRoot: () => activeRoot,
        findLauncher: () => ({ command: "/fake/dsh", args: [], label: "fake" }),
        spawnProcess: ((_file: string, _args: string[], options: { cwd?: string }) => {
          spawnCwds.push(options.cwd);
          setImmediate(() => child.emitLaunch(54321));
          return child;
        }) as never,
        probeProcess: async (pid) => ({
          pid,
          creationTime: "CT-A",
          executablePath: "C:\\fake\\dsh.exe",
          commandLine: "dsh --profile skillstudio",
        }),
      }),
    );
    managers.push(manager);
    const host = await manager.ensureInstance();
    expect(host.started).toBe(true);
    expect(spawnCwds[0]).toBe(workRoot);
    expect(manager.record?.workspaceCwd).toBe(workRoot);
    expect(manager.record?.workspaceCwdSource).toBe("active-root");
    expect(manager.workspaceStatus()).toEqual({
      activeRoot: workRoot,
      activeRootState: "ACTIVE_ROOT_VALID",
      activeRootError: null,
      cwd: workRoot,
      cwdSource: "active-root",
      processCwdDiffers: false,
    });

    // The process cwd is fixed at spawn. The C3 WorkspaceSync moves the active
    // Session through DSH's native workingDirectory API, so this is
    // informational rather than a restart requirement.
    activeRoot = otherRoot;
    expect(manager.workspaceProcessCwdDiffers()).toBe(true);
    expect(manager.workspaceStatus()).toMatchObject({
      activeRoot: otherRoot,
      cwd: workRoot,
      processCwdDiffers: true,
    });
  });

  it("uses a managed neutral DSH cwd for an unbound multi-root window (never root[0] or home)", async () => {
    const storage = tempDirectory();
    storages.push(storage);
    const child = new FakeChildProcess(4242);
    const spawnCwds: Array<string | undefined> = [];
    const manager = new DshInstanceManager(
      baseOptions({
        globalStoragePath: storage,
        secretStore: new MemorySecrets(),
        platform: "linux",
        workspaceFolders: ["file:///root-a", "file:///root-b"],
        getActiveWorkspaceRoot: () => null,
        findLauncher: () => ({ command: "/fake/dsh", args: [], label: "fake" }),
        spawnProcess: ((_file: string, _args: string[], options: { cwd?: string }) => {
          spawnCwds.push(options.cwd);
          setImmediate(() => child.emitLaunch(54321));
          return child;
        }) as never,
        probeProcess: async (pid) => ({
          pid,
          creationTime: "CT-A",
          executablePath: "C:\\fake\\dsh.exe",
          commandLine: "dsh --profile skillstudio",
        }),
      }),
    );
    managers.push(manager);
    const host = await manager.ensureInstance();
    expect(host.started).toBe(true);
    const record = manager.record;
    const neutral = path.join(storage, "dsh-instances", record?.instanceId ?? "", "workspace");
    expect(spawnCwds[0]).toBe(neutral);
    expect(record?.workspaceCwd).toBe(neutral);
    expect(record?.workspaceCwdSource).toBe("managed-neutral");
    expect(spawnCwds[0]).not.toBe("/root-a");
    expect(spawnCwds[0]).not.toContain("root-b");
    expect(fs.statSync(neutral).isDirectory()).toBe(true);
  });

  it("managePlugin reports a failed status without throwing when no instance is recorded", async () => {
    const storage = tempDirectory();
    storages.push(storage);
    const manager = new DshInstanceManager(
      baseOptions({
        globalStoragePath: storage,
        secretStore: new MemorySecrets(),
        platform: "linux",
      }),
    );
    managers.push(manager);
    const result = await manager.managePlugin("dsh-theme", "install");
    expect(result.status).toMatchObject({
      id: "dsh-theme",
      state: "failed",
      installed: false,
      reason: "no-managed-instance",
    });
    expect(result.restartRequired).toBe(false);
  });

  it("spares adopted instances and tombstones a proven-gone dormant service", async () => {
    const directory = tempDirectory();
    storages.push(directory);
    const registry = new InstanceRegistry({ directory });
    const record = makeRecord({ heartbeatAt: new Date(0).toISOString() });
    registry.save(record);
    await reapDormant(directory, record.instanceId, 0, 5);
    expect(registry.get(record.instanceId)?.state).toBe(INSTANCE_STATE.RUNNING);
    registry.save({
      ...record,
      state: INSTANCE_STATE.DORMANT,
      pid: 2_147_483_647,
      service: null,
    });
    await reapDormant(directory, record.instanceId, 0, 5);
    expect(registry.get(record.instanceId)?.state).toBe(INSTANCE_STATE.STOPPED);
  }, 20_000);

  it("marks the record dormant and spawns the detached reaper on shutdown", async () => {
    const storage = tempDirectory();
    storages.push(storage);
    const secrets = new MemorySecrets();
    const record = makeRecord({
      instanceId: "dormant-me",
      windowId: "window-a",
      workspaceKey: "no-workspace",
    });
    const reaperScript = path.join(storage, "fake-reap.js");
    fs.writeFileSync(reaperScript, "// fake\n", "utf8");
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
          return { once: () => {}, unref: () => {}, pid: 999 } as never;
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
    expect(spawns[0]?.slice(0, 4)).toEqual([
      process.execPath,
      reaperScript,
      manager.registry.directory,
      record.instanceId,
    ]);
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

  // --- RV-01: a successful kill request is never a proven stop by itself. ---

  it("keeps the record, token and host info when taskkill succeeds but the service stays alive (RV-01)", async () => {
    const storage = tempDirectory();
    storages.push(storage);
    const secrets = new MemorySecrets();
    const record = makeRecord({
      instanceId: "kill-unconfirmed",
      windowId: "window-a",
      workspaceKey: "no-workspace",
    });
    const killProcess = vi.fn(async () => ({ ok: true, exitCode: 0 }));
    const manager = new DshInstanceManager(
      baseOptions({
        globalStoragePath: storage,
        secretStore: secrets,
        probeProcess: async () => matchingFacts(record),
        probeListener: async () => null,
        killProcess: killProcess as never,
        stopGoneTimeoutMs: 20,
        stopGonePollMs: 5,
      }),
    );
    managers.push(manager);
    manager.registry.save(record);
    await secrets.store(
      `skillStudio.dshInstance.${record.instanceId}.launchToken`,
      "http://127.0.0.1:54321/?token=t",
    );
    manager.record = record;
    manager.hostInfo = {
      instanceId: record.instanceId,
      authority: record.authority ?? "",
      port: record.port,
      started: true,
    };
    manager.ownsHost = true;

    const result = await manager.stop("stop-command");

    // taskkill accepted, but the recorded identity still probes as alive.
    expect(result).toMatchObject({
      action: "kill",
      killed: true,
      cleaned: false,
      exitConfirmed: false,
    });
    expect(killProcess).toHaveBeenCalledTimes(1);
    expect(killProcess).toHaveBeenCalledWith(record.pid);
    // Unconfirmed: everything needed for a later re-verified retry is retained.
    expect(manager.record?.instanceId).toBe("kill-unconfirmed");
    expect(manager.registry.get("kill-unconfirmed")).not.toBeNull();
    expect(secrets.values.size).toBeGreaterThan(0);
    expect(manager.hostInfo?.instanceId).toBe("kill-unconfirmed");
    expect(manager.ownsHost).toBe(true);
  });

  it("retains the record and token when the exit probe is unreadable after a successful kill (RV-01)", async () => {
    const storage = tempDirectory();
    storages.push(storage);
    const secrets = new MemorySecrets();
    const record = makeRecord({
      instanceId: "probe-unconfirmed",
      windowId: "window-a",
      workspaceKey: "no-workspace",
    });
    let phase: "verified" | "probe-failed" = "verified";
    const killProcess = vi.fn(async () => {
      phase = "probe-failed";
      return { ok: true, exitCode: 0 };
    });
    const manager = new DshInstanceManager(
      baseOptions({
        globalStoragePath: storage,
        secretStore: secrets,
        probeProcess: async () => (phase === "probe-failed" ? PROBE_FAILED : matchingFacts(record)),
        probeListener: async () => null,
        killProcess: killProcess as never,
        stopGoneTimeoutMs: 20,
        stopGonePollMs: 5,
      }),
    );
    managers.push(manager);
    manager.registry.save(record);
    await secrets.store(
      `skillStudio.dshInstance.${record.instanceId}.launchToken`,
      "http://127.0.0.1:54321/?token=t",
    );
    manager.record = record;
    manager.hostInfo = {
      instanceId: record.instanceId,
      authority: record.authority ?? "",
      port: record.port,
      started: true,
    };
    manager.ownsHost = true;

    const result = await manager.stop("stop-command");

    expect(result).toMatchObject({
      action: "kill",
      killed: true,
      cleaned: false,
      exitConfirmed: false,
    });
    expect(killProcess).toHaveBeenCalledTimes(1);
    expect(manager.record?.instanceId).toBe("probe-unconfirmed");
    expect(manager.registry.get("probe-unconfirmed")).not.toBeNull();
    expect(secrets.values.size).toBeGreaterThan(0);
    expect(manager.hostInfo?.instanceId).toBe("probe-unconfirmed");
  });

  it("completes cleanup on a later stop once the service is proven gone (RV-01)", async () => {
    const storage = tempDirectory();
    storages.push(storage);
    const secrets = new MemorySecrets();
    const record = makeRecord({
      instanceId: "kill-retry",
      windowId: "window-a",
      workspaceKey: "no-workspace",
    });
    let phase: "alive" | "gone" = "alive";
    const killProcess = vi.fn(async () => ({ ok: true, exitCode: 0 }));
    const manager = new DshInstanceManager(
      baseOptions({
        globalStoragePath: storage,
        secretStore: secrets,
        probeProcess: async () => (phase === "gone" ? null : matchingFacts(record)),
        probeListener: async () => null,
        killProcess: killProcess as never,
        stopGoneTimeoutMs: 20,
        stopGonePollMs: 5,
      }),
    );
    managers.push(manager);
    manager.registry.save(record);
    await secrets.store(
      `skillStudio.dshInstance.${record.instanceId}.launchToken`,
      "http://127.0.0.1:54321/?token=t",
    );
    manager.record = record;
    manager.hostInfo = {
      instanceId: record.instanceId,
      authority: record.authority ?? "",
      port: record.port,
      started: true,
    };
    manager.ownsHost = true;

    const first = await manager.stop("stop-command");
    expect(first).toMatchObject({
      action: "kill",
      killed: true,
      cleaned: false,
      exitConfirmed: false,
    });

    phase = "gone";
    const second = await manager.stop("stop-command");
    expect(second).toMatchObject({
      action: "cleanup",
      killed: false,
      cleaned: true,
      exitConfirmed: true,
    });
    expect(killProcess).toHaveBeenCalledTimes(1);
    expect(manager.record).toBeNull();
    expect(manager.registry.get("kill-retry")).toBeNull();
    expect(secrets.values.size).toBe(0);
    expect(manager.hostInfo).toBeNull();
    expect(manager.ownsHost).toBe(false);
  });

  it("refuses to restart while the stop is unconfirmed and never starts a second instance (RV-01)", async () => {
    const storage = tempDirectory();
    storages.push(storage);
    const secrets = new MemorySecrets();
    const record = makeRecord({
      instanceId: "restart-refused",
      windowId: "window-a",
      workspaceKey: "no-workspace",
    });
    const spawnProcess = vi.fn(() => {
      throw new Error("must not spawn a second instance while the first may run");
    });
    const killProcess = vi.fn(async () => ({ ok: true, exitCode: 0 }));
    const manager = new DshInstanceManager(
      baseOptions({
        globalStoragePath: storage,
        secretStore: secrets,
        spawnProcess: spawnProcess as never,
        probeProcess: async () => matchingFacts(record),
        probeListener: async () => null,
        killProcess: killProcess as never,
        stopGoneTimeoutMs: 20,
        stopGonePollMs: 5,
      }),
    );
    managers.push(manager);
    manager.registry.save(record);
    await secrets.store(
      `skillStudio.dshInstance.${record.instanceId}.launchToken`,
      "http://127.0.0.1:54321/?token=t",
    );
    manager.record = record;
    manager.hostInfo = {
      instanceId: record.instanceId,
      authority: record.authority ?? "",
      port: record.port,
      started: true,
    };
    manager.ownsHost = true;

    await expect(manager.restart()).rejects.toBeInstanceOf(InstanceUnverifiedError);

    expect(spawnProcess).not.toHaveBeenCalled();
    // The refusal keeps the identity so a later Stop can re-verify and finish.
    expect(manager.record?.instanceId).toBe("restart-refused");
    expect(manager.registry.get("restart-refused")).not.toBeNull();
    expect(secrets.values.size).toBeGreaterThan(0);
    expect(manager.hostInfo?.instanceId).toBe("restart-refused");
  });
});

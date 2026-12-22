/**
 * IR-01 regression: every start failure goes through one cleanup path.
 *
 * A started-but-unrecorded DSH service must never be forgotten: until the old
 * service is proven stopped, a retry must not create a second instance. These
 * tests use the real manager orchestration with injected OS/transport fakes; the
 * real process behaviour stays covered by the lifecycle script.
 */

import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  InstanceRecord,
  ListenerProbeAnswer,
  ProcessProbeAnswer,
} from "../../src/instance/contracts.js";
import { INSTANCE_STATE, PROBE_FAILED } from "../../src/instance/contracts.js";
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

interface HarnessState {
  serviceDir: string;
  children: FakeChildProcess[];
  childrenByPid: Map<number, FakeChildProcess>;
  killedPids: Set<number>;
  spawnedCwds: Array<string | undefined>;
  spawnedArgs: string[][];
}

interface HarnessInit {
  platform?: "linux" | "win32";
  exitOnKill?: boolean;
  storeFails?: boolean;
  /** Simulate a ChildProcess that emits `error` + `close` without ever spawning. */
  spawnFailure?: (spawnNumber: number) => (Error & { code?: string }) | null;
  probeProcess?: (
    pid: number,
    state: HarnessState,
    options?: { includeCommandLine?: boolean },
  ) => Promise<ProcessProbeAnswer>;
  probeListener?: InstanceManagerOptions["probeListener"];
  killProcess?: (pid: number, state: HarnessState) => Promise<unknown>;
  redeem?: InstanceManagerOptions["redeemLaunchToken"];
  overrides?: Partial<InstanceManagerOptions>;
}

function baseOptions(overrides: Partial<InstanceManagerOptions> = {}): InstanceManagerOptions {
  const storage =
    typeof overrides.globalStoragePath === "string"
      ? overrides.globalStoragePath
      : tempDirectory("ssn-start-storage-");
  return {
    extensionPath,
    globalStoragePath: storage,
    windowId: "window-a",
    workspaceFolders: [],
    getActiveWorkspaceRoot: () => null,
    extensionVersion: "0.1.0",
    secretStore: new MemorySecrets(),
    log: silentLog,
    platform: "linux",
    getStopOnExit: () => true,
    isTrusted: () => true,
    getAutoStartCommand: () => "",
    probeDshVersion: async () => "0.2.2-rc.5",
    probeListener: async () => null,
    findProcessesByDirectory: async () => [],
    claimHelperScript: path.join(extensionPath, "resources", "claim-instance.ps1"),
    stopGoneTimeoutMs: 20,
    stopGonePollMs: 5,
    ...overrides,
  } as InstanceManagerOptions;
}

function createHarness(init: HarnessInit = {}) {
  const storage = tempDirectory("ssn-start-storage-");
  const home = tempDirectory("ssn-start-home-");
  const secrets = new MemorySecrets();
  const secretStore: InstanceManagerOptions["secretStore"] = init.storeFails
    ? {
        get: (key) => secrets.get(key),
        store: async () => {
          throw new Error("SecretStorage write unavailable");
        },
        delete: (key) => secrets.delete(key),
      }
    : secrets;
  const children: FakeChildProcess[] = [];
  const childrenByPid = new Map<number, FakeChildProcess>();
  const killedPids = new Set<number>();
  const state: HarnessState = {
    serviceDir: "",
    children,
    childrenByPid,
    killedPids,
    spawnedCwds: [],
    spawnedArgs: [],
  };
  let spawnCount = 0;
  const spawnProcess = ((
    _file: string,
    _args: string[],
    options: { cwd?: string; env?: NodeJS.ProcessEnv },
  ) => {
    spawnCount += 1;
    const failure = init.spawnFailure?.(spawnCount);
    if (failure) {
      const child = new FakeChildProcess(0);
      children.push(child);
      setImmediate(() => child.emitSpawnFailure(failure));
      return child;
    }
    const dshHome = options.env?.DSH_HOME ?? "";
    state.serviceDir = dshHome !== "" ? path.dirname(dshHome) : "";
    const child = new FakeChildProcess(4242 + spawnCount);
    if (init.exitOnKill !== false) {
      child.kill = () => {
        child.killed = true;
        setImmediate(() => child.emitExit(0));
        return true;
      };
    } else {
      child.kill = () => {
        child.killed = true;
        return true;
      };
    }
    children.push(child);
    childrenByPid.set(child.pid, child);
    state.spawnedCwds.push(options.cwd);
    state.spawnedArgs.push([..._args]);
    setImmediate(() => child.emitLaunch(54321 + spawnCount));
    return child;
  }) as never;
  const defaultProbe = async (pid: number): Promise<ProcessProbeAnswer> => {
    if (killedPids.has(pid)) return null;
    return {
      pid,
      creationTime: "CT-A",
      executablePath: "C:\\fake\\dsh.exe",
      commandLine: `dsh --profile skillstudio --patch ${state.serviceDir}\\credentials.patch.yml`,
    };
  };
  const defaultKill = async (pid: number): Promise<unknown> => {
    killedPids.add(pid);
    const child = childrenByPid.get(pid);
    if (child) setImmediate(() => child.emitExit(0));
    return { ok: true, exitCode: 0 };
  };
  const customProbe = init.probeProcess;
  const customKill = init.killProcess;
  const options = baseOptions({
    globalStoragePath: storage,
    secretStore,
    platform: init.platform ?? "linux",
    workspaceFolders: [],
    env: {},
    home,
    findLauncher: () => ({ command: "/fake/dsh", args: [], label: "fake" }),
    spawnProcess,
    probeProcess: customProbe
      ? (pid, probeOptions) => customProbe(pid, state, probeOptions)
      : defaultProbe,
    probeListener: init.probeListener ?? (async () => null),
    findProcessesByDirectory: async () => [],
    killProcess: customKill ? (pid) => customKill(pid, state) : defaultKill,
    redeemLaunchToken:
      init.redeem ??
      (async (_url, authority) => ({
        authority,
        port: Number(authority.split(":")[1]),
        cookie: "dsh-auth=1",
      })),
    pluginDefinitions: [],
    stopGoneTimeoutMs: 20,
    stopGonePollMs: 5,
    ...init.overrides,
  });
  const manager = new DshInstanceManager(options);
  return {
    manager,
    storage,
    home,
    secrets,
    state,
    spawnCount: () => spawnCount,
    options,
  };
}

/** Fail the launch-authority save once (the IR-07 scenario). */
function failAuthoritySaveOnce(manager: DshInstanceManager): { calls: () => number } {
  const original = manager.registry.save.bind(manager.registry);
  let failures = 0;
  vi.spyOn(manager.registry, "save").mockImplementation((record: InstanceRecord) => {
    if (
      failures === 0 &&
      record.state === INSTANCE_STATE.STARTING &&
      Number(record.port) > 0 &&
      typeof record.launcherPid === "number" &&
      record.launcherPid > 0
    ) {
      failures += 1;
      throw new Error("registry authority save failed");
    }
    return original(record);
  });
  return { calls: () => failures };
}

/** Make the launcher's own stop report an unconfirmed service exit. */
function forceUnconfirmedLauncherStop(manager: DshInstanceManager): void {
  const internals = manager as unknown as {
    launchedHost: { stop: () => Promise<unknown> };
  };
  internals.launchedHost.stop = async () => ({
    stopped: false,
    reason: "service-unconfirmed",
    pid: null,
    killRequested: false,
    killOk: null,
    killExitCode: null,
    wrapperExited: true,
    serviceGone: null,
  });
}

describe("IR-01 startup failure cleanup", () => {
  const managers: DshInstanceManager[] = [];
  const directories: string[] = [];

  function track<T extends ReturnType<typeof createHarness>>(harness: T): T {
    managers.push(harness.manager);
    directories.push(harness.storage, harness.home);
    return harness;
  }

  afterEach(async () => {
    for (const manager of managers.splice(0)) {
      try {
        manager.record = null;
        await manager.dispose();
      } catch {
        // best effort cleanup
      }
    }
    for (const directory of directories.splice(0)) {
      fs.rmSync(directory, { recursive: true, force: true });
    }
  });

  it("cleans up a launch-token redemption failure and only then allows a second start", async () => {
    let redeemOk = false;
    const harness = track(
      createHarness({
        redeem: async (_url, authority) =>
          redeemOk
            ? {
                authority,
                port: Number(authority.split(":")[1]),
                cookie: "dsh-auth=1",
              }
            : null,
      }),
    );

    await expect(harness.manager.ensureInstance()).rejects.toThrow(/launch token was rejected/);
    expect(harness.spawnCount()).toBe(1);
    expect(harness.manager.record).toBeNull();
    expect(harness.manager.registry.list()).toHaveLength(0);
    expect(
      [...harness.secrets.values.keys()].filter((key) => key.includes(".launchToken")),
    ).toEqual([]);

    // The old instance was proven stopped, so a new start is allowed.
    redeemOk = true;
    const host = await harness.manager.ensureInstance();
    expect(host.started).toBe(true);
    expect(harness.spawnCount()).toBe(2);
  });

  it("treats a SecretStorage write failure as a start failure and cleans the STARTING record", async () => {
    const harness = track(createHarness({ storeFails: true }));

    await expect(harness.manager.ensureInstance()).rejects.toThrow(
      /SecretStorage write unavailable/,
    );
    expect(harness.spawnCount()).toBe(1);
    expect(harness.manager.record).toBeNull();
    expect(harness.manager.registry.list()).toHaveLength(0);
  });

  it("stops the service when the final RUNNING registry save fails", async () => {
    const harness = track(createHarness());
    const originalSave = harness.manager.registry.save.bind(harness.manager.registry);
    vi.spyOn(harness.manager.registry, "save").mockImplementation((record: InstanceRecord) => {
      if (record.state === INSTANCE_STATE.RUNNING) {
        throw new Error("registry disk full");
      }
      return originalSave(record);
    });

    await expect(harness.manager.ensureInstance()).rejects.toThrow(/registry disk full/);
    expect(harness.spawnCount()).toBe(1);
    expect(harness.manager.record).toBeNull();
    expect(harness.manager.registry.list()).toHaveLength(0);
  });

  it("retains the context when the service identity probe fails and refuses a duplicate start", async () => {
    const harness = track(
      createHarness({
        platform: "win32",
        probeListener: async () => PROBE_FAILED,
      }),
    );

    await expect(harness.manager.ensureInstance()).rejects.toThrow(
      /service process could not be identified/,
    );
    expect(harness.spawnCount()).toBe(1);
    expect(harness.manager.registry.list()).not.toHaveLength(0);
    expect(
      harness.manager.registry.get(harness.manager.registry.list()[0]?.instanceId ?? "")?.state,
    ).toBe(INSTANCE_STATE.CLEANUP_PENDING);

    await expect(harness.manager.ensureInstance()).rejects.toBeInstanceOf(InstanceUnverifiedError);
    expect(harness.spawnCount()).toBe(1);
  });

  it("keeps an instance-scoped overlay so a no-credentials launch is identifiable", async () => {
    let listenerState: HarnessState | null = null;
    const harness = track(
      createHarness({
        platform: "win32",
        probeListener: async () => {
          const args = listenerState?.spawnedArgs.at(-1) ?? [];
          return {
            pid: listenerState?.children[0]?.pid ?? 0,
            creationTime: "CT-A",
            executablePath: "C:\\fake\\dsh.exe",
            commandLine: `dsh ${args.join(" ")}`,
          };
        },
      }),
    );
    listenerState = harness.state;

    await expect(harness.manager.ensureInstance()).resolves.toMatchObject({ started: true });
    expect(harness.manager.record?.state).toBe(INSTANCE_STATE.RUNNING);
    expect(harness.manager.record?.patchPaths).toContain(
      path.join(harness.manager.record?.instanceDirectory ?? "", "identity.patch.yml"),
    );
  });

  it("keeps the context when the wrapper exits but the service still exists (no second start)", async () => {
    const servicePid = 7777;
    let wrapperExited = false;
    let stateRef: HarnessState | null = null;
    const harness = track(
      createHarness({
        platform: "win32",
        probeProcess: async (pid, state) => {
          stateRef = state;
          if (pid === servicePid) {
            return {
              pid: servicePid,
              creationTime: "CT-SERVICE",
              executablePath: "C:\\fake\\dsh.exe",
              commandLine: `dsh --profile skillstudio --patch ${state.serviceDir}\\credentials.patch.yml`,
            };
          }
          if (pid === state.children[0]?.pid) {
            return {
              pid,
              creationTime: "CT-WRAPPER",
              executablePath: "C:\\Windows\\cmd.exe",
              commandLine: "cmd /c dsh",
            };
          }
          return null;
        },
        probeListener: async (): Promise<ListenerProbeAnswer> => {
          if (wrapperExited || !stateRef) return PROBE_FAILED;
          return {
            pid: servicePid,
            creationTime: "CT-SERVICE",
            executablePath: "C:\\fake\\dsh.exe",
            commandLine: `dsh --profile skillstudio --patch ${stateRef.serviceDir}\\credentials.patch.yml`,
          };
        },
        killProcess: async (pid, state) => {
          stateRef = state;
          if (pid === state.children[0]?.pid) {
            wrapperExited = true;
            setImmediate(() => state.children[0]?.emitExit(0));
          }
          return { ok: true, exitCode: 0 };
        },
        redeem: async () => null,
      }),
    );

    await expect(harness.manager.ensureInstance()).rejects.toThrow();
    expect(harness.spawnCount()).toBe(1);
    expect(harness.manager.record?.instanceId).toBe(harness.manager.registry.list()[0]?.instanceId);
    await expect(harness.manager.ensureInstance()).rejects.toBeInstanceOf(InstanceUnverifiedError);
    expect(harness.spawnCount()).toBe(1);
  });

  it("refuses ensureInstance after an unconfirmed stop of a recorded instance", async () => {
    const storage = tempDirectory("ssn-stop-unconfirmed-");
    directories.push(storage);
    const secrets = new MemorySecrets();
    const record = makeRecord({
      instanceId: "unconfirmed-stop",
      windowId: "window-a",
      workspaceKey: "no-workspace",
    });
    let processUnknown = false;
    const spawnProcess = vi.fn(() => {
      throw new Error("must not spawn a second instance");
    });
    const manager = new DshInstanceManager(
      baseOptions({
        globalStoragePath: storage,
        secretStore: secrets,
        spawnProcess: spawnProcess as never,
        probeProcess: async () => (processUnknown ? PROBE_FAILED : matchingFacts(record)),
        probeListener: async () => null,
        killProcess: vi.fn(async () => ({ ok: true, exitCode: 0 })) as never,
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

    const stopped = await manager.stop("stop-command");
    expect(stopped.exitConfirmed).toBe(false);
    expect(manager.record?.instanceId).toBe(record.instanceId);
    expect(manager.registry.get(record.instanceId)).not.toBeNull();

    processUnknown = true;
    await expect(manager.ensureInstance()).rejects.toBeInstanceOf(InstanceUnverifiedError);
    expect(spawnProcess).not.toHaveBeenCalled();
    expect(manager.registry.get(record.instanceId)).not.toBeNull();
  });

  it("recovers an unfinished cleanup after an Extension Host reload before allowing a new start", async () => {
    const storage = tempDirectory("ssn-reload-cleanup-");
    directories.push(storage);
    const secrets = new MemorySecrets();
    const record = makeRecord({
      instanceId: "reload-cleanup",
      windowId: "window-a",
      workspaceKey: "no-workspace",
      state: INSTANCE_STATE.CLEANUP_PENDING,
    });
    let killed = false;
    const killProcess = vi.fn(async () => {
      killed = true;
      return { ok: true, exitCode: 0 };
    });
    const manager = new DshInstanceManager(
      baseOptions({
        globalStoragePath: storage,
        secretStore: secrets,
        probeProcess: async () => (killed ? null : matchingFacts(record)),
        probeListener: async () => null,
        // The old Extension Host is dead in a real reload; this record only
        // needs its unfinished cleanup recovered.
        probeAlive: async () => false,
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

    const adopted = await manager.adopt();
    expect(adopted.status).toBe("none");
    expect(killProcess).toHaveBeenCalledWith(record.pid);
    expect(manager.registry.get(record.instanceId)).toBeNull();
    expect(secrets.values.has(`skillStudio.dshInstance.${record.instanceId}.launchToken`)).toBe(
      false,
    );
    expect(manager.record).toBeNull();
  });

  it("never kills an unknown identity and refuses a duplicate start", async () => {
    const killProcess = vi.fn(async () => ({ ok: true, exitCode: 0 }));
    const harness = track(
      createHarness({
        platform: "win32",
        probeProcess: async () => PROBE_FAILED,
        probeListener: async () => PROBE_FAILED,
        killProcess: killProcess as never,
      }),
    );

    await expect(harness.manager.ensureInstance()).rejects.toThrow();
    expect(harness.spawnCount()).toBe(1);
    expect(killProcess).not.toHaveBeenCalled();
    await expect(harness.manager.ensureInstance()).rejects.toBeInstanceOf(InstanceUnverifiedError);
    expect(harness.spawnCount()).toBe(1);
  });

  it("cleans a never-started spawn and allows a later ensureInstance to start", async () => {
    const harness = track(
      createHarness({
        spawnFailure: (spawnNumber) => {
          if (spawnNumber !== 1) return null;
          const error = new Error("spawn ENOENT") as Error & { code?: string };
          error.code = "ENOENT";
          return error;
        },
      }),
    );

    await expect(harness.manager.ensureInstance()).rejects.toThrow(/spawn ENOENT/);
    expect(harness.spawnCount()).toBe(1);
    expect(harness.manager.record).toBeNull();
    expect(harness.manager.registry.list()).toHaveLength(0);

    const host = await harness.manager.ensureInstance();
    expect(host.started).toBe(true);
    expect(harness.spawnCount()).toBe(2);
    expect(harness.manager.registry.list()).toHaveLength(1);
  });

  it("persists the latest launch authority with CLEANUP_PENDING when the authority save fails (IR-07 test A)", async () => {
    const harness = track(createHarness());
    const manager = harness.manager;
    const failed = failAuthoritySaveOnce(manager);
    forceUnconfirmedLauncherStop(manager);

    await expect(manager.ensureInstance()).rejects.toThrow(/registry authority save failed/);
    expect(failed.calls()).toBe(1);
    expect(harness.spawnCount()).toBe(1);

    const records = manager.registry.list();
    expect(records).toHaveLength(1);
    const persisted = records[0];
    expect(persisted?.state).toBe(INSTANCE_STATE.CLEANUP_PENDING);
    expect(persisted?.port).toBe(54322);
    expect(persisted?.authority).toBe("127.0.0.1:54322");
    expect(persisted?.launcherPid).toBe(4243);
    expect(persisted?.instanceDirectory).toBe(
      path.join(harness.storage, "dsh-instances", persisted?.instanceId ?? ""),
    );
    // The service identity was not captured yet; the launcher identity is the
    // latest fact and must not be replaced by the older initial STARTING record.
    expect(persisted?.pid).toBe(0);
    expect(manager.record?.instanceId).toBe(persisted?.instanceId);
    expect(manager.record?.port).toBe(54322);
    expect(manager.record?.authority).toBe("127.0.0.1:54322");

    await expect(manager.ensureInstance()).rejects.toBeInstanceOf(InstanceUnverifiedError);
    expect(harness.spawnCount()).toBe(1);
  });

  it("keeps the newest identity in memory when every Registry write fails (IR-07 test C)", async () => {
    const harness = track(createHarness());
    const manager = harness.manager;
    const originalSave = manager.registry.save.bind(manager.registry);
    let saves = 0;
    vi.spyOn(manager.registry, "save").mockImplementation((record: InstanceRecord) => {
      saves += 1;
      if (saves >= 2) throw new Error("registry unavailable");
      return originalSave(record);
    });
    forceUnconfirmedLauncherStop(manager);

    await expect(manager.ensureInstance()).rejects.toThrow(/registry unavailable/);
    expect(harness.spawnCount()).toBe(1);

    const persisted = manager.registry.list()[0];
    expect(persisted).toBeDefined();
    // The disk still holds only the old STARTING launch intent.
    expect(persisted?.state).toBe(INSTANCE_STATE.STARTING);
    expect(persisted?.port).toBe(0);
    expect(persisted?.authority).toBeNull();
    expect(persisted?.launcherPid).toBeNull();

    // Memory keeps the complete newest identity and refuses a duplicate start.
    const memory = manager.record;
    expect(memory).toMatchObject({
      state: INSTANCE_STATE.CLEANUP_PENDING,
      port: 54322,
      authority: "127.0.0.1:54322",
      launcherPid: 4243,
      instanceDirectory: path.join(harness.storage, "dsh-instances", persisted?.instanceId ?? ""),
    });
    expect(persisted?.pid).toBe(0);
    await expect(manager.ensureInstance()).rejects.toBeInstanceOf(InstanceUnverifiedError);
    expect(harness.spawnCount()).toBe(1);
    expect(manager.record?.state).toBe(INSTANCE_STATE.CLEANUP_PENDING);
    // Nothing claims the unsaved identity can be recovered after a real reload.
    expect(manager.registry.get(persisted?.instanceId ?? "")?.port).toBe(0);
  });

  it("recovers the persisted launch authority through the listener and service identity after a reload (IR-07 test B)", async () => {
    const harness = track(createHarness({ platform: "win32" }));
    const manager1 = harness.manager;
    failAuthoritySaveOnce(manager1);
    forceUnconfirmedLauncherStop(manager1);
    await expect(manager1.ensureInstance()).rejects.toThrow(/registry authority save failed/);
    const original = manager1.registry.list()[0];
    expect(original?.state).toBe(INSTANCE_STATE.CLEANUP_PENDING);
    expect(original?.port).toBe(54322);
    expect(original?.authority).toBe("127.0.0.1:54322");
    const oldInstanceId = original?.instanceId ?? "";
    const oldPort = original?.port ?? 0;
    const oldInstanceDirectory = String(original?.instanceDirectory ?? "");

    const oldServicePid = 7777;
    let oldServiceAlive = true;
    const oldServiceCommand = `dsh --profile skillstudio --patch ${oldInstanceDirectory}\\credentials.patch.yml`;
    const newPort = 54399;
    const newServicePid = 7778;
    const newWrapperPid = 5000;
    let spawnedDirectory = "";
    let newSpawns = 0;
    const newChild = new FakeChildProcess(newWrapperPid);
    const probeListener = vi.fn(async (port: number) => {
      if (port === oldPort) {
        if (!oldServiceAlive) return null;
        return {
          pid: oldServicePid,
          creationTime: "CT-OLD-SERVICE",
          executablePath: "C:\\fake\\dsh.exe",
          commandLine: oldServiceCommand,
        };
      }
      if (port === newPort && spawnedDirectory !== "") {
        return {
          pid: newServicePid,
          creationTime: "CT-NEW-SERVICE",
          executablePath: "C:\\fake\\dsh.exe",
          commandLine: `dsh --profile skillstudio --patch ${spawnedDirectory}\\credentials.patch.yml`,
        };
      }
      return null;
    });
    const probeProcess = vi.fn(async (pid: number) => {
      if (pid === oldServicePid) {
        if (!oldServiceAlive) return null;
        return {
          pid,
          creationTime: "CT-OLD-SERVICE",
          executablePath: "C:\\fake\\dsh.exe",
          commandLine: oldServiceCommand,
        };
      }
      if (pid === newServicePid) {
        return {
          pid,
          creationTime: "CT-NEW-SERVICE",
          executablePath: "C:\\fake\\dsh.exe",
          commandLine: `dsh --profile skillstudio --patch ${spawnedDirectory}\\credentials.patch.yml`,
        };
      }
      if (pid === newWrapperPid) {
        return {
          pid,
          creationTime: "CT-NEW-WRAPPER",
          executablePath: "C:\\Windows\\cmd.exe",
          commandLine: "cmd.exe /c dsh",
        };
      }
      return null;
    });
    const killProcess = vi.fn(async (pid: number) => {
      if (pid === oldServicePid) oldServiceAlive = false;
      return { ok: true, exitCode: 0 };
    });
    const spawnProcess = ((
      _file: string,
      _args: string[],
      options: { env?: NodeJS.ProcessEnv },
    ) => {
      newSpawns += 1;
      const dshHome = options.env?.DSH_HOME ?? "";
      spawnedDirectory = dshHome !== "" ? path.dirname(dshHome) : "";
      setImmediate(() => newChild.emitLaunch(newPort));
      return newChild;
    }) as never;
    const manager2 = new DshInstanceManager(
      baseOptions({
        globalStoragePath: harness.storage,
        secretStore: harness.secrets,
        platform: "win32",
        workspaceFolders: [],
        env: {},
        home: harness.home,
        findLauncher: () => ({ command: "C:\\fake\\dsh.cmd", args: [], label: "fake" }),
        spawnProcess,
        probeProcess,
        probeListener,
        killProcess: killProcess as never,
        redeemLaunchToken: async (_url, authority) => ({
          authority,
          port: Number(authority.split(":")[1]),
          cookie: "dsh-auth=1",
        }),
        pluginDefinitions: [],
        stopGoneTimeoutMs: 20,
        stopGonePollMs: 5,
      }),
    );
    managers.push(manager2);

    const adopted = await manager2.adopt();
    expect(adopted.status).toBe("none");
    expect(probeListener).toHaveBeenCalledWith(oldPort, expect.anything());
    expect(probeProcess).toHaveBeenCalledWith(oldServicePid, expect.anything());
    expect(killProcess).toHaveBeenCalledWith(oldServicePid);
    expect(manager2.registry.get(oldInstanceId)).toBeNull();
    expect(manager2.record).toBeNull();
    expect(harness.secrets.values.has(`skillStudio.dshInstance.${oldInstanceId}.launchToken`)).toBe(
      false,
    );

    const host = await manager2.ensureInstance();
    expect(host.started).toBe(true);
    expect(host.instanceId).not.toBe(oldInstanceId);
    expect(newSpawns).toBe(1);
    expect(manager2.registry.get(oldInstanceId)).toBeNull();
    expect(manager2.registry.get(host.instanceId)?.state).toBe(INSTANCE_STATE.RUNNING);
  });

  it("refuses to commit RUNNING over a competing CLEANUP_PENDING transition (IR-07 start)", async () => {
    const harness = track(createHarness());
    const manager = harness.manager;
    const originalSave = manager.registry.save.bind(manager.registry);
    const savedStates: string[] = [];
    let competitorWrote = false;
    vi.spyOn(manager.registry, "save").mockImplementation((record: InstanceRecord) => {
      const saved = originalSave(record);
      savedStates.push(record.state);
      if (!competitorWrote && record.state === INSTANCE_STATE.STARTING && record.service) {
        competitorWrote = true;
        // Simulate another coordinator committing a lifecycle transition between
        // this manager's identity save and its STARTING -> RUNNING commit.
        originalSave({
          ...record,
          state: INSTANCE_STATE.CLEANUP_PENDING,
          cleanupReason: "competing-coordinator",
          cleanupAt: "2026-12-15T12:00:00.000Z",
          lastStopAttempt: {
            at: "2026-12-15T12:00:00.000Z",
            action: "leave",
            status: "unknown",
            reason: "competing-coordinator",
          },
        });
        savedStates.push(INSTANCE_STATE.CLEANUP_PENDING);
      }
      return saved;
    });

    await expect(manager.ensureInstance()).rejects.toThrow(/RUNNING state could not be committed/);
    expect(competitorWrote).toBe(true);
    expect(harness.spawnCount()).toBe(1);
    const competingIndex = savedStates.indexOf(INSTANCE_STATE.CLEANUP_PENDING);
    expect(competingIndex).toBeGreaterThan(-1);
    // The stale start never wrote RUNNING over the competing transition.
    expect(savedStates.slice(competingIndex + 1)).not.toContain(INSTANCE_STATE.RUNNING);
    expect(manager.registry.list().some((entry) => entry.state === INSTANCE_STATE.RUNNING)).toBe(
      false,
    );
  });

  it("keeps the launcher context and kills nothing when the claim is lost during startup cleanup (IR-07 fencing)", async () => {
    const harness = track(createHarness());
    const manager = harness.manager;
    const originalSave = manager.registry.save.bind(manager.registry);
    let claimOverridden = false;
    vi.spyOn(manager.registry, "save").mockImplementation((record: InstanceRecord) => {
      const saved = originalSave(record);
      if (!claimOverridden) {
        claimOverridden = true;
        const internals = manager as unknown as {
          acquireClaim(
            instanceId: string,
            waitMs?: number,
          ): Promise<{ ok: false; reason: "claim-busy" }>;
        };
        internals.acquireClaim = async () => ({ ok: false, reason: "claim-busy" });
      }
      return saved;
    });

    await expect(manager.ensureInstance()).rejects.toBeInstanceOf(InstanceUnverifiedError);
    expect(claimOverridden).toBe(true);
    expect(harness.spawnCount()).toBe(1);
    const child = harness.state.children[0];
    expect(child?.killed).toBe(false);
    const persisted = manager.registry.list()[0];
    expect(persisted?.state).toBe(INSTANCE_STATE.STARTING);
    expect(persisted?.port).toBe(0);
    expect(manager.record).toMatchObject({
      state: INSTANCE_STATE.STARTING,
      port: 54322,
      authority: "127.0.0.1:54322",
      launcherPid: 4243,
    });
    await expect(manager.ensureInstance()).rejects.toBeInstanceOf(InstanceUnverifiedError);
    expect(harness.spawnCount()).toBe(1);
  });
});

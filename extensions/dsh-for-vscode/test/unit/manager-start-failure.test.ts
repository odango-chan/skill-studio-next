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
}

interface HarnessInit {
  platform?: "linux" | "win32";
  exitOnKill?: boolean;
  storeFails?: boolean;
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
  };
  let spawnCount = 0;
  const spawnProcess = ((
    _file: string,
    _args: string[],
    options: { cwd?: string; env?: NodeJS.ProcessEnv },
  ) => {
    spawnCount += 1;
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
    probeListener: init.probeListener,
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
});

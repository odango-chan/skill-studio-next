/**
 * Round 2 lifecycle consistency remediation (RR2-F1 / RR2-F2).
 *
 * Deterministic Deferred/Barrier tests against the real Manager and the real
 * cross-process claim backend. No timing-based race construction.
 */

import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { InstanceClaim } from "../../src/instance/claim.js";
import { releaseInstanceClaim } from "../../src/instance/claim.js";
import type { InstanceRecord } from "../../src/instance/contracts.js";
import { INSTANCE_STATE } from "../../src/instance/contracts.js";
import type { InstanceManagerOptions } from "../../src/instance/manager.js";
import { DshInstanceManager, LifecycleClaimLostError } from "../../src/instance/manager.js";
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
const claimHelperScript = path.join(extensionPath, "resources", "claim-instance.ps1");

interface Deferred<T = void> {
  promise: Promise<T>;
  resolve: (value: T | PromiseLike<T>) => void;
  reject: (reason?: unknown) => void;
}

function deferred<T = void>(): Deferred<T> {
  let resolve!: Deferred<T>["resolve"];
  let reject!: Deferred<T>["reject"];
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function waitFor(
  predicate: () => boolean,
  description: string,
  timeoutMs = 20_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${description}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

class KillableChild extends FakeChildProcess {
  private readonly deadPids: Set<number>;
  constructor(pid: number, deadPids: Set<number>) {
    super(pid);
    this.deadPids = deadPids;
  }
  override kill(): boolean {
    if (this.killed) return true;
    this.killed = true;
    this.deadPids.add(this.pid);
    this.exitCode = 0;
    this.emit("exit", 0, null);
    return true;
  }
}

interface ManagerInternals {
  acquireClaim(instanceId: string, waitMs?: number, nestedIn?: unknown): Promise<unknown>;
  acquireLifecycleFence(waitMs?: number): Promise<unknown>;
  lifecycleSlotId(): string;
  createPluginManager(home: string, launcher: unknown): unknown;
  persistReconciledRecord(
    record: InstanceRecord,
    event: string,
    options?: Record<string, unknown>,
  ): Promise<unknown>;
  stopRecord(
    record: InstanceRecord | null,
    reason: string,
    options?: Record<string, unknown>,
  ): Promise<unknown>;
  resolveStopTarget(record: InstanceRecord): Promise<unknown>;
}

function internals(manager: DshInstanceManager): ManagerInternals {
  return manager as unknown as ManagerInternals;
}

interface Round2Fixture {
  storage: string;
  home: string;
  secrets: MemorySecrets;
  deadPids: Set<number>;
  registry: InstanceRegistry;
  spawnCalls: () => number;
  managers: DshInstanceManager[];
  createManager(overrides?: Partial<InstanceManagerOptions>): DshInstanceManager;
  installPlugins(
    manager: DshInstanceManager,
    options?: {
      profileGate?: Deferred;
      defaultsGate?: Deferred;
      profileEntered?: Deferred;
      defaultsEntered?: Deferred;
    },
  ): void;
}

function pluginManagerFake(
  home: string,
  gates?: {
    profileGate?: Deferred;
    defaultsGate?: Deferred;
    profileEntered?: Deferred;
    defaultsEntered?: Deferred;
  },
) {
  const profileDirectory = path.join(home, "profiles", "skillstudio");
  return {
    ensureProfile: async () => {
      gates?.profileEntered?.resolve();
      if (gates?.profileGate) await gates.profileGate.promise;
      fs.mkdirSync(profileDirectory, { recursive: true });
      return { created: true, ok: true, error: null };
    },
    ensureDefaultPlugins: async () => {
      gates?.defaultsEntered?.resolve();
      if (gates?.defaultsGate) await gates.defaultsGate.promise;
      return { statuses: [], chatUsable: true, summary: "fixture" };
    },
    status: async () => [],
    verifyLoaded: async () => null,
  };
}

function createFixture(overrides: Partial<InstanceManagerOptions> = {}): Round2Fixture {
  const storage =
    typeof overrides.globalStoragePath === "string"
      ? overrides.globalStoragePath
      : tempDirectory("ssn-r2-lifecycle-");
  const home = path.join(storage, "user-home");
  fs.mkdirSync(home, { recursive: true });
  const secrets = new MemorySecrets();
  const deadPids = new Set<number>();
  const registry = new InstanceRegistry({
    directory: path.join(storage, "dsh-instances"),
    log: silentLog,
  });
  let spawnCalls = 0;
  const managers: DshInstanceManager[] = [];
  const baseOptions: InstanceManagerOptions = {
    extensionPath,
    globalStoragePath: storage,
    windowId: "window-a",
    windowProcessId: 1111,
    workspaceFolders: [],
    getActiveWorkspaceRoot: () => null,
    extensionVersion: "0.1.0",
    secretStore: secrets,
    log: silentLog,
    env: { ...process.env, DSH_HOME: "" },
    home,
    platform: "linux",
    getStopOnExit: () => true,
    isTrusted: () => true,
    getAutoStartCommand: () => "",
    getAutoStartTimeoutMs: () => 10_000,
    findLauncher: () => ({ command: "/fake/dsh", args: [], label: "fake" }),
    probeDshVersion: async () => "0.2.2-rc.5",
    probeProcess: async (pid) => {
      if (deadPids.has(pid)) return null;
      const record = registry
        .scan()
        .records.find((entry) => entry.state !== INSTANCE_STATE.STOPPED);
      const directory = record?.instanceDirectory ?? path.join("C:", "fake");
      return {
        pid,
        creationTime: `CT-${pid}`,
        executablePath: "/fake/dsh",
        commandLine: `dsh --profile skillstudio --patch ${directory}/credentials.patch.yml`,
      };
    },
    probeListener: async () => null,
    killProcess: async (pid) => {
      deadPids.add(pid);
      return { ok: true, exitCode: 0 };
    },
    spawnProcess: (() => {
      spawnCalls += 1;
      const child = new KillableChild(4200 + spawnCalls, deadPids);
      setImmediate(() => child.emitLaunch(54320 + spawnCalls));
      return child;
    }) as never,
    claimHelperScript,
    claimWaitMs: 3_000,
    stopGoneTimeoutMs: 30,
    stopGonePollMs: 5,
    pluginDefinitions: [],
    ...overrides,
  } as InstanceManagerOptions;

  const createManager = (more: Partial<InstanceManagerOptions> = {}): DshInstanceManager => {
    const manager = new DshInstanceManager({ ...baseOptions, ...more } as InstanceManagerOptions);
    manager.registry.scan();
    installPlugins(manager);
    managers.push(manager);
    return manager;
  };

  function installPlugins(
    manager: DshInstanceManager,
    gates?: {
      profileGate?: Deferred;
      defaultsGate?: Deferred;
      profileEntered?: Deferred;
      defaultsEntered?: Deferred;
    },
  ): void {
    const priv = internals(manager);
    priv.createPluginManager = (managerHome: string) => pluginManagerFake(managerHome, gates);
  }

  return {
    storage,
    home,
    secrets,
    deadPids,
    registry,
    spawnCalls: () => spawnCalls,
    managers,
    createManager,
    installPlugins,
  };
}

async function loseClaim(claim: InstanceClaim): Promise<void> {
  if (claim.backend === "win32-mutex") {
    const child = claim.child;
    child?.kill();
    if (child && child.exitCode === null) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, 5_000);
        child.once("exit", () => {
          clearTimeout(timer);
          resolve();
        });
      });
    }
    return;
  }
  if (claim.file) fs.rmSync(claim.file, { force: true });
}

interface CapturedClaims {
  lifecycle?: InstanceClaim;
  instance?: InstanceClaim;
}

function captureClaims(manager: DshInstanceManager): CapturedClaims {
  const captured: CapturedClaims = {};
  const priv = internals(manager);
  const lifecycleId = priv.lifecycleSlotId();
  const original = priv.acquireClaim.bind(manager);
  priv.acquireClaim = async (instanceId: string, waitMs?: number, nestedIn?: unknown) => {
    const result = (await original(instanceId, waitMs, nestedIn)) as {
      ok: boolean;
      claim?: InstanceClaim;
    };
    if (result.ok && result.claim) {
      if (instanceId === lifecycleId) captured.lifecycle = result.claim;
      else if (!captured.instance && instanceId !== lifecycleId) captured.instance = result.claim;
    }
    return result;
  };
  return captured;
}

const cleanupManagers: DshInstanceManager[] = [];
const cleanupDirectories: string[] = [];

function trackFixture(fixture: Round2Fixture): Round2Fixture {
  for (const manager of fixture.managers) cleanupManagers.push(manager);
  cleanupDirectories.push(fixture.storage);
  return fixture;
}

describe("Round 2 start intent cancellation (RR2-F1)", () => {
  afterEach(async () => {
    for (const manager of cleanupManagers.splice(0)) {
      try {
        manager.record = null;
        manager.hostInfo = null;
        await manager.dispose();
      } catch {
        // best effort
      }
    }
    for (const directory of cleanupDirectories.splice(0)) {
      fs.rmSync(directory, { recursive: true, force: true });
    }
  });

  it("R2-SLC-14: Stop while Start is blocked in ensureProfile prevents Spawn", async () => {
    const fixture = trackFixture(createFixture());
    const managerA = fixture.createManager();
    const profileGate = deferred();
    const profileEntered = deferred();
    fixture.installPlugins(managerA, { profileGate, profileEntered });
    const managerB = fixture.createManager();

    const startPromise = managerA.ensureInstance();
    await profileEntered.promise;
    expect(
      fixture.registry.scan().records.some((record) => record.state === INSTANCE_STATE.STARTING),
    ).toBe(true);
    const stop = await managerB.stop("stop-command");
    expect(stop).toMatchObject({
      reason: "cancelled-before-spawn",
      exitConfirmed: true,
    });
    expect(fixture.spawnCalls()).toBe(0);
    expect(fixture.registry.scan().records[0]?.state).toBe(INSTANCE_STATE.STOPPING);
    // The durable cancellation is observable even though the old Start is still
    // blocked inside its initialization phase.
    const cancelMarker = path.join(fixture.registry.directory, `${stop.instanceId}.cancel`);
    expect(fs.existsSync(cancelMarker)).toBe(true);

    profileGate.resolve();
    await expect(startPromise).rejects.toThrow(/cancelled/u);
    expect(fixture.spawnCalls()).toBe(0);
    expect(fixture.registry.scan().records).toHaveLength(0);
  });

  it("R2-SLC-15: Stop while Start is blocked in ensureDefaultPlugins prevents Spawn", async () => {
    const fixture = trackFixture(createFixture());
    const managerA = fixture.createManager();
    const defaultsGate = deferred();
    const defaultsEntered = deferred();
    fixture.installPlugins(managerA, { defaultsGate, defaultsEntered });
    const managerB = fixture.createManager();

    const startPromise = managerA.ensureInstance();
    await defaultsEntered.promise;
    expect(
      fixture.registry.scan().records.some((record) => record.state === INSTANCE_STATE.STARTING),
    ).toBe(true);
    const stop = await managerB.stop("stop-command");
    expect(stop).toMatchObject({
      reason: "cancelled-before-spawn",
      exitConfirmed: true,
    });
    expect(fixture.spawnCalls()).toBe(0);
    expect(fixture.registry.scan().records[0]?.state).toBe(INSTANCE_STATE.STOPPING);

    defaultsGate.resolve();
    await expect(startPromise).rejects.toThrow(/cancelled/u);
    expect(fixture.spawnCalls()).toBe(0);
    expect(fixture.registry.scan().records).toHaveLength(0);
  });

  it("R2-SLC-16: releasing the initialization barrier after Stop never Spawns the old attempt", async () => {
    const fixture = trackFixture(createFixture());
    const managerA = fixture.createManager();
    const profileGate = deferred();
    const profileEntered = deferred();
    fixture.installPlugins(managerA, { profileGate, profileEntered });
    const managerB = fixture.createManager();

    const startPromise = managerA.ensureInstance();
    await profileEntered.promise;
    const stop = await managerB.stop("stop-command");
    expect(stop.exitConfirmed).toBe(true);
    // The barrier is still held here: Stop already returned, exactly the required
    // order for the "Stop returned -> old Start cannot Spawn" proof.
    profileGate.resolve();
    await expect(startPromise).rejects.toThrow(/cancelled/u);
    expect(fixture.spawnCalls()).toBe(0);
    expect(
      fixture.registry.scan().records.some((record) => record.state === INSTANCE_STATE.RUNNING),
    ).toBe(false);
    expect(fixture.registry.scan().records).toHaveLength(0);
  });

  it("R2-SLC-17: a new Start generation is not cancelled by the old attempt's signal", async () => {
    const fixture = trackFixture(createFixture());
    const managerA = fixture.createManager();
    const firstGate = deferred();
    let profileCalls = 0;
    const privA = internals(managerA);
    privA.createPluginManager = (managerHome: string) => {
      profileCalls += 1;
      const home = managerHome;
      const fake = pluginManagerFake(home);
      if (profileCalls === 1) {
        fake.ensureProfile = async () => {
          await firstGate.promise;
          fs.mkdirSync(path.join(home, "profiles", "skillstudio"), { recursive: true });
          return { created: true, ok: true, error: null };
        };
      }
      return fake;
    };
    const managerB = fixture.createManager();

    const firstStart = managerA.ensureInstance();
    await waitFor(
      () =>
        fixture.registry.scan().records.some((record) => record.state === INSTANCE_STATE.STARTING),
      "the first attempt intent",
    );
    const firstId = fixture.registry.scan().records[0]?.instanceId;
    expect(firstId).toBeTruthy();
    const stop = await managerB.stop("stop-command");
    expect(stop.reason).toBe("cancelled-before-spawn");
    firstGate.resolve();
    await expect(firstStart).rejects.toThrow(/cancelled/u);
    expect(fixture.spawnCalls()).toBe(0);

    const second = await managerA.ensureInstance();
    expect(second.started).toBe(true);
    expect(second.instanceId).not.toBe(firstId);
    expect(fixture.spawnCalls()).toBe(1);
    const records = fixture.registry.scan().records;
    expect(records).toHaveLength(1);
    expect(records[0]?.instanceId).toBe(second.instanceId);
    expect(records[0]?.state).toBe(INSTANCE_STATE.RUNNING);
    expect(fs.existsSync(path.join(fixture.registry.directory, `${firstId}.cancel`))).toBe(false);
  });

  it("R2-SLC-18: Extension Host reload during initialization recovers the pre-launch intent without duplication", async () => {
    const fixture = trackFixture(createFixture());
    const managerA = fixture.createManager();
    const captured = captureClaims(managerA);
    const profileGate = deferred();
    const profileEntered = deferred();
    fixture.installPlugins(managerA, { profileGate, profileEntered });
    const managerB = fixture.createManager({
      windowProcessId: 2222,
      // The old Extension Host is dead in a real reload; its blocked promise
      // only exists to prove the new host fences it after recovery.
      probeAlive: async () => false,
    });

    const oldStart = managerA.ensureInstance().then(
      () => null,
      (error: unknown) => error,
    );
    await profileEntered.promise;
    expect(
      fixture.registry.scan().records.some((record) => record.state === INSTANCE_STATE.STARTING),
    ).toBe(true);
    const oldId = fixture.registry.scan().records[0]?.instanceId;
    await waitFor(
      () => Boolean(captured.lifecycle && captured.instance),
      "the old lifecycle and initialization claims",
    );
    // Simulate the old Extension Host dying: both helpers/leases disappear while
    // the interrupted initialization is still blocked.
    await loseClaim(captured.lifecycle as InstanceClaim);
    await loseClaim(captured.instance as InstanceClaim);
    // The new host recovers the pre-launch intent and starts one new generation.
    const fresh = await managerB.ensureInstance();
    expect(fresh.started).toBe(true);
    expect(fresh.instanceId).not.toBe(oldId);
    expect(fixture.spawnCalls()).toBe(1);
    expect(
      fixture.registry.scan().records.filter((record) => record.state === INSTANCE_STATE.RUNNING),
    ).toHaveLength(1);

    // Releasing the old barrier only lets the stale start observe the lost fence;
    // it must not spawn, clean up or overwrite the new host's record.
    profileGate.resolve();
    expect(await oldStart).toBeInstanceOf(LifecycleClaimLostError);
    expect(fixture.spawnCalls()).toBe(1);
    const records = fixture.registry.scan().records;
    expect(records).toHaveLength(1);
    expect(records[0]?.instanceId).toBe(fresh.instanceId);
    expect(records[0]?.state).toBe(INSTANCE_STATE.RUNNING);
    expect(records[0]?.windowProcessId).toBe(2222);
  });
});

describe("Round 2 lifecycle claim fencing (RR2-F2)", () => {
  afterEach(async () => {
    for (const manager of cleanupManagers.splice(0)) {
      try {
        manager.record = null;
        manager.hostInfo = null;
        await manager.dispose();
      } catch {
        // best effort
      }
    }
    for (const directory of cleanupDirectories.splice(0)) {
      fs.rmSync(directory, { recursive: true, force: true });
    }
  });

  it("R2-SLC-19: a Manager that lost the lifecycle claim cannot commit RUNNING or overwrite the new coordinator", async () => {
    const fixture = trackFixture(createFixture());
    const managerA = fixture.createManager();
    const captured = captureClaims(managerA);
    const entered = deferred();
    const release = deferred();
    const priv = internals(managerA);
    const originalPersist = priv.persistReconciledRecord.bind(managerA);
    let gated = false;
    priv.persistReconciledRecord = async (record, event, options = {}) => {
      if (
        !gated &&
        (options as { transition?: { to?: string } }).transition?.to === INSTANCE_STATE.RUNNING
      ) {
        gated = true;
        entered.resolve();
        await release.promise;
      }
      return await originalPersist(record, event, options);
    };
    const startPromise = managerA.ensureInstance();
    await entered.promise;
    await waitFor(() => captured.lifecycle !== undefined, "the lifecycle claim");
    // Lose A's lifecycle claim while it is at the RUNNING-commit boundary.
    const newHost = fixture.createManager({
      windowProcessId: 2222,
      // The old Extension Host is the stale host that lost its lifecycle claim.
      probeAlive: async () => false,
    });
    await loseClaim(captured.lifecycle as InstanceClaim);
    const stopped = await newHost.stop("stop-command");
    expect(stopped.exitConfirmed).toBe(true);
    release.resolve();
    await expect(startPromise).rejects.toThrow(/lifecycle claim was lost|superseded|RUNNING/u);
    expect(fixture.spawnCalls()).toBe(1);
    expect(
      fixture.registry.scan().records.some((record) => record.state === INSTANCE_STATE.RUNNING),
    ).toBe(false);
    expect(fixture.registry.scan().records).toHaveLength(0);
  });

  it("R2-SLC-20: a stale Manager cannot kill after a new lifecycle owner supersedes it", async () => {
    const fixture = trackFixture(createFixture());
    const record = makeRecord({
      instanceId: "r2-kill-fence",
      workspaceKey: "no-workspace",
      windowId: "window-a",
      windowProcessId: 1111,
      state: INSTANCE_STATE.RUNNING,
    });
    fixture.registry.save(record);
    await fixture.secrets.store(
      `skillStudio.dshInstance.${record.instanceId}.launchToken`,
      "http://127.0.0.1:54321/?token=t",
    );
    const entered = deferred();
    const release = deferred();
    let gated = false;
    const killSpy = vi.fn(async () => ({ ok: true, exitCode: 0 }));
    const managerA = fixture.createManager({
      killProcess: killSpy as never,
      probeProcess: async (_pid) => {
        if (!gated) {
          gated = true;
          entered.resolve();
          await release.promise;
        }
        return matchingFacts(record);
      },
    });
    const captured = captureClaims(managerA);
    managerA.record = record;
    const stopPromise = managerA.stop("stop-command");
    await entered.promise;
    await waitFor(() => captured.lifecycle !== undefined, "Manager A's lifecycle claim");
    await loseClaim(captured.lifecycle as InstanceClaim);
    const managerB = fixture.createManager();
    const fenceB = (await internals(managerB).acquireLifecycleFence(5_000)) as {
      ok: boolean;
      fence?: { claim: InstanceClaim };
    };
    expect(fenceB.ok).toBe(true);
    release.resolve();
    const result = await stopPromise;
    expect(result).toMatchObject({
      action: "leave",
      exitConfirmed: false,
      reason: "lifecycle-claim-lost",
    });
    expect(killSpy).not.toHaveBeenCalled();
    expect(fixture.registry.get(record.instanceId)).not.toBeNull();
    if (fenceB.fence) {
      await releaseInstanceClaim(fenceB.fence.claim, { log: silentLog });
    }
  });

  it("R2-SLC-21: a stale Manager cannot clean a record or secret after a new lifecycle owner supersedes it", async () => {
    const fixture = trackFixture(createFixture());
    const record = makeRecord({
      instanceId: "r2-cleanup-fence",
      workspaceKey: "no-workspace",
      windowId: "window-a",
      windowProcessId: 1111,
      state: INSTANCE_STATE.RUNNING,
    });
    fixture.registry.save(record);
    const secretKey = `skillStudio.dshInstance.${record.instanceId}.launchToken`;
    await fixture.secrets.store(secretKey, "http://127.0.0.1:54321/?token=t");
    const entered = deferred();
    const release = deferred();
    let gated = false;
    const managerA = fixture.createManager({
      probeProcess: async () => null,
      probeListener: async () => {
        if (!gated) {
          gated = true;
          entered.resolve();
          await release.promise;
        }
        return {
          pid: 9999,
          creationTime: "foreign",
          executablePath: "/usr/bin/foreign",
          commandLine: "foreign --listener",
        };
      },
    });
    const captured = captureClaims(managerA);
    managerA.record = record;
    const stopPromise = managerA.stop("stop-command");
    await entered.promise;
    await waitFor(() => captured.lifecycle !== undefined, "Manager A's lifecycle claim");
    await loseClaim(captured.lifecycle as InstanceClaim);
    const managerB = fixture.createManager();
    const fenceB = (await internals(managerB).acquireLifecycleFence(5_000)) as {
      ok: boolean;
      fence?: { claim: InstanceClaim };
    };
    expect(fenceB.ok).toBe(true);
    release.resolve();
    const result = await stopPromise;
    expect(result.exitConfirmed).toBe(false);
    expect(result.reason).toBe("lifecycle-claim-lost");
    expect(fixture.registry.get(record.instanceId)).not.toBeNull();
    expect(fixture.secrets.values.get(secretKey)).toBe("http://127.0.0.1:54321/?token=t");
    if (fenceB.fence) {
      await releaseInstanceClaim(fenceB.fence.claim, { log: silentLog });
    }
  });

  it("R2-SLC-22: a stale Manager cannot Adopt after a new lifecycle owner supersedes it", async () => {
    const fixture = trackFixture(createFixture());
    const record = makeRecord({
      instanceId: "r2-adopt-fence",
      workspaceKey: "no-workspace",
      windowId: "window-a",
      windowProcessId: 1111,
      state: INSTANCE_STATE.RUNNING,
    });
    fixture.registry.save(record);
    await fixture.secrets.store(
      `skillStudio.dshInstance.${record.instanceId}.launchToken`,
      "http://127.0.0.1:54321/?token=t",
    );
    const entered = deferred();
    const release = deferred();
    let gated = false;
    const listener = {
      pid: record.pid,
      creationTime: record.processCreationTime ?? "",
      executablePath: record.executablePath ?? "",
      commandLine: record.serviceCommandLine ?? "",
    };
    const managerA = fixture.createManager({
      probeProcess: async () => matchingFacts(record),
      probeListener: async () => listener,
      redeemLaunchToken: async (_url, authority) => {
        if (!gated) {
          gated = true;
          entered.resolve();
          await release.promise;
        }
        return { authority, port: record.port, cookie: "dsh-auth=1" };
      },
    });
    const capturedA = captureClaims(managerA);
    const adoptA = managerA.adopt();
    await entered.promise;
    await waitFor(() => capturedA.lifecycle !== undefined, "Manager A's lifecycle claim");
    const managerB = fixture.createManager({
      windowProcessId: 2222,
      // The superseded Extension Host's process is treated as gone; its pending
      // adoption promise still exists only to prove the epoch fence rejects it.
      probeAlive: async () => false,
      probeProcess: async () => matchingFacts(record),
      probeListener: async () => listener,
      redeemLaunchToken: async (_url, authority) => ({
        authority,
        port: record.port,
        cookie: "dsh-auth=1",
      }),
    });
    const capturedB = captureClaims(managerB);
    const ensureB = managerB.ensureInstance();
    // B is waiting for the lifecycle claim; revoke A's claim so B can take over
    // while A is still blocked inside verification.
    await loseClaim(capturedA.lifecycle as InstanceClaim);
    await waitFor(() => capturedB.lifecycle !== undefined, "Manager B's lifecycle claim");
    release.resolve();
    const adoptResult = await adoptA;
    expect(adoptResult.status).toBe("blocked");
    const hostB = await ensureB;
    expect(hostB.started).toBe(false);
    expect(hostB.instanceId).toBe(record.instanceId);
    const final = fixture.registry.get(record.instanceId);
    expect(final).toMatchObject({
      state: INSTANCE_STATE.RUNNING,
      windowId: "window-a",
      windowProcessId: 2222,
    });
  });
});

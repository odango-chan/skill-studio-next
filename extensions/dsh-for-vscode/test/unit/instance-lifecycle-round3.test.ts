/**
 * Round 3 lifecycle remediation (RR3-F1 / RR3-F2).
 *
 * Deterministic Deferred/Barrier tests against the real Manager, the real
 * per-instance/per-window claim backend and the real Launcher state machine.
 * No timing-based race construction.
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
  acquireClaim(
    instanceId: string,
    waitMs?: number,
    nestedIn?: unknown,
    claimOptions?: unknown,
  ): Promise<unknown>;
  acquireLifecycleFence(waitMs?: number): Promise<unknown>;
  acquireLaunchGuard(instanceId: string, waitMs?: number): Promise<unknown>;
  lifecycleSlotId(): string;
  createPluginManager(home: string, launcher: unknown): unknown;
  persistLaunchIdentityHandoff(input: Record<string, unknown>): Promise<{
    saved: boolean;
    record: InstanceRecord | null;
    reason?: string;
    error?: string;
  }>;
  updateRecordUnderClaim(
    instanceId: string,
    event: string,
    update: (fresh: InstanceRecord) => InstanceRecord | null,
    options?: unknown,
  ): Promise<{ record: InstanceRecord | null; saved: boolean; reason?: string }>;
  heartbeatOnce(): Promise<void>;
  handleChildExit(code: number | null, signal: string | null): Promise<void>;
  launchedHost: {
    start(options: Record<string, unknown>): Promise<unknown>;
  };
}

function internals(manager: DshInstanceManager): ManagerInternals {
  return manager as unknown as ManagerInternals;
}

function pluginManagerFake(home: string) {
  const profileDirectory = path.join(home, "profiles", "skillstudio");
  return {
    ensureProfile: async () => {
      fs.mkdirSync(profileDirectory, { recursive: true });
      return { created: true, ok: true, error: null };
    },
    ensureDefaultPlugins: async () => ({
      statuses: [],
      chatUsable: true,
      summary: "fixture",
    }),
    status: async () => [],
    verifyLoaded: async () => null,
  };
}

interface Round3Fixture {
  storage: string;
  home: string;
  secrets: MemorySecrets;
  deadPids: Set<number>;
  registry: InstanceRegistry;
  spawnCalls: () => number;
  managers: DshInstanceManager[];
  createManager(overrides?: Partial<InstanceManagerOptions>): DshInstanceManager;
}

function createFixture(overrides: Partial<InstanceManagerOptions> = {}): Round3Fixture {
  const storage =
    typeof overrides.globalStoragePath === "string"
      ? overrides.globalStoragePath
      : tempDirectory("ssn-r3-lifecycle-");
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
    findProcessesByDirectory: async () => [],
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
    internals(manager).createPluginManager = (managerHome: string) =>
      pluginManagerFake(managerHome);
    managers.push(manager);
    cleanupManagers.push(manager);
    return manager;
  };

  return {
    storage,
    home,
    secrets,
    deadPids,
    registry,
    spawnCalls: () => spawnCalls,
    managers,
    createManager,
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
  priv.acquireClaim = async (
    instanceId: string,
    waitMs?: number,
    nestedIn?: unknown,
    claimOptions?: unknown,
  ) => {
    const result = (await original(instanceId, waitMs, nestedIn, claimOptions)) as {
      ok: boolean;
      claim?: InstanceClaim;
    };
    if (result.ok && result.claim) {
      if (instanceId === lifecycleId) captured.lifecycle = result.claim;
      else if (!captured.instance) captured.instance = result.claim;
    }
    return result;
  };
  return captured;
}

const cleanupManagers: DshInstanceManager[] = [];
const cleanupDirectories: string[] = [];

function trackFixture(fixture: Round3Fixture): Round3Fixture {
  cleanupDirectories.push(fixture.storage);
  return fixture;
}

function listenerFor(registry: InstanceRegistry) {
  return async (port: number) => {
    const record = registry
      .scan()
      .records.find((entry) => entry.port === port && entry.instanceDirectory);
    if (!record?.instanceDirectory) return null;
    const pid = record.service?.pid ?? (record.pid || record.launcherPid || 4201);
    return {
      pid,
      creationTime: record.service?.creationTime ?? record.processCreationTime ?? `CT-${pid}`,
      executablePath: record.service?.executablePath ?? record.executablePath ?? "/fake/dsh",
      commandLine:
        record.service?.commandLine ??
        record.serviceCommandLine ??
        `dsh --patch ${record.instanceDirectory}/credentials.patch.yml`,
    };
  };
}

describe("Round 3 launch attempt coordination (RR3-F1)", () => {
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

  it("R3-SLC-01: losing the lifecycle claim after the beforeSpawn check still hands off identity and never commits RUNNING", async () => {
    const fixture = trackFixture(createFixture());
    const managerA = fixture.createManager();
    const managerB = fixture.createManager({
      windowProcessId: 2222,
      // Manager A is the stale host that lost its lifecycle claim.
      probeAlive: async () => false,
    });
    const captured = captureClaims(managerA);
    const beforeSpawnEntered = deferred();
    const releaseBeforeSpawn = deferred();
    const host = internals(managerA).launchedHost;
    const originalStart = host.start.bind(host);
    host.start = async (options) => {
      const originalBefore = options.beforeSpawn as (() => Promise<void>) | undefined;
      options.beforeSpawn = async () => {
        await originalBefore?.();
        beforeSpawnEntered.resolve();
        await releaseBeforeSpawn.promise;
      };
      return await originalStart(options);
    };
    const guardWaitB = deferred();
    const privB = internals(managerB);
    const originalAcquireGuardB = privB.acquireLaunchGuard.bind(managerB);
    privB.acquireLaunchGuard = async (instanceId: string, waitMs?: number) => {
      guardWaitB.resolve();
      return await originalAcquireGuardB(instanceId, waitMs);
    };

    const startPromise = managerA.ensureInstance().then(
      () => null,
      (error: unknown) => error,
    );
    await beforeSpawnEntered.promise;
    await waitFor(
      () => Boolean(captured.lifecycle && captured.instance),
      "Manager A's lifecycle and instance claims",
    );
    await loseClaim(captured.lifecycle as InstanceClaim);
    const stopPromise = managerB.stop("stop-command");
    await guardWaitB.promise;
    expect(fixture.spawnCalls()).toBe(0);
    releaseBeforeSpawn.resolve();

    const startError = await startPromise;
    const stopResult = await stopPromise;
    expect(startError).toBeInstanceOf(LifecycleClaimLostError);
    expect(fixture.spawnCalls()).toBe(1);
    expect(stopResult.exitConfirmed).toBe(true);
    expect(fixture.registry.scan().records).toHaveLength(0);
    expect([...fixture.deadPids]).toContain(4201);
  });

  it("R3-SLC-02: losing the lifecycle claim after OS spawn but before launcher identity persistence still hands off identity", async () => {
    const fixture = trackFixture(createFixture());
    const managerA = fixture.createManager();
    const captured = captureClaims(managerA);
    const handoffGated = deferred();
    const releaseHandoff = deferred();
    const handoffResults: Array<{ event: string; saved: boolean }> = [];
    const startGate = deferred();
    const releaseStart = deferred();
    const privA = internals(managerA);
    const originalHandoff = privA.persistLaunchIdentityHandoff.bind(managerA);
    let gatedOnce = false;
    privA.persistLaunchIdentityHandoff = async (input) => {
      const event = String(input.event ?? "");
      if (event === "instance.start.launcher-handoff-failed" && !gatedOnce) {
        gatedOnce = true;
        handoffGated.resolve();
        await releaseHandoff.promise;
      }
      const result = await originalHandoff(input);
      handoffResults.push({ event, saved: result.saved });
      return result;
    };
    const host = privA.launchedHost;
    const originalStart = host.start.bind(host);
    host.start = async (options) => {
      const launched = await originalStart(options);
      startGate.resolve();
      await releaseStart.promise;
      return launched;
    };

    const startPromise = managerA.ensureInstance().then(
      () => null,
      (error: unknown) => error,
    );
    await handoffGated.promise;
    await waitFor(() => Boolean(captured.lifecycle && captured.instance), "Manager A's claims");
    expect(fixture.spawnCalls()).toBe(1);
    const beforeHandoff = fixture.registry.scan().records[0];
    expect(beforeHandoff?.launcherPid ?? null).toBeNull();
    await loseClaim(captured.lifecycle as InstanceClaim);

    // Manager B can only recover the service through the directory process scan:
    // the launcher identity is the only fact that will reach the record.
    const managerB = fixture.createManager({
      windowProcessId: 2222,
      probeAlive: async () => false,
      findProcessesByDirectory: async () => {
        const record = fixture.registry.scan().records[0];
        if (!record?.instanceDirectory) return [];
        const servicePid = 4201;
        return [
          {
            pid: servicePid,
            creationTime: `CT-${servicePid}`,
            executablePath: "/fake/dsh",
            commandLine: `dsh --profile skillstudio --patch ${record.instanceDirectory}/credentials.patch.yml`,
          },
        ];
      },
    });
    const stopPromise = managerB.stop("stop-command");
    releaseHandoff.resolve();
    await startGate.promise;
    const stopResult = await stopPromise;
    expect(
      handoffResults.some(
        (entry) => entry.event === "instance.start.launcher-handoff-failed" && entry.saved,
      ),
    ).toBe(true);
    expect(stopResult.exitConfirmed).toBe(true);

    releaseStart.resolve();
    const startError = await startPromise;
    expect(startError).toBeInstanceOf(LifecycleClaimLostError);
    expect(fixture.spawnCalls()).toBe(1);
    expect(fixture.registry.scan().records).toHaveLength(0);
    expect([...fixture.deadPids]).toContain(4201);
  });

  it("R3-SLC-03: a new Manager taking over during the service identity probe recovers and stops the verified service", async () => {
    const fixture = trackFixture(createFixture());
    const managerA = fixture.createManager();
    const captured = captureClaims(managerA);
    const serviceProbeEntered = deferred();
    const releaseServiceProbe = deferred();
    let probeCalls = 0;
    // A counting probe so the third probe (service identity) pauses; the earlier
    // launcher/authority probes continue normally.
    const options = (managerA as unknown as { options: InstanceManagerOptions }).options;
    const baseProbe = options.probeProcess;
    if (baseProbe === undefined) throw new Error("base process probe is required for this test");
    const gatedProbe: NonNullable<InstanceManagerOptions["probeProcess"]> = async (pid, opts) => {
      probeCalls += 1;
      if (probeCalls === 3) {
        serviceProbeEntered.resolve();
        await releaseServiceProbe.promise;
      }
      return await baseProbe(pid, opts);
    };
    options.probeProcess = gatedProbe;
    // DshHostProcess captured probeProcess at construction; replace its reference
    // through the manager's public option is not enough, so also swap the field.
    (managerA as unknown as { probeProcess: unknown }).probeProcess = gatedProbe;

    const startPromise = managerA.ensureInstance().then(
      () => null,
      (error: unknown) => error,
    );
    await serviceProbeEntered.promise;
    await waitFor(() => Boolean(captured.lifecycle && captured.instance), "Manager A's claims");
    await loseClaim(captured.lifecycle as InstanceClaim);
    const managerB = fixture.createManager({
      windowProcessId: 2222,
      probeAlive: async () => false,
      probeListener: listenerFor(fixture.registry),
    });
    const stopResult = await managerB.stop("stop-command");
    expect(stopResult.exitConfirmed).toBe(true);
    releaseServiceProbe.resolve();
    const startError = await startPromise;
    expect(startError).toBeInstanceOf(LifecycleClaimLostError);
    expect(fixture.registry.scan().records).toHaveLength(0);
    expect([...fixture.deadPids]).toContain(4201);
  });

  it("R3-SLC-04: an identity persistence failure is a failed start and cleans the verified child", async () => {
    const fixture = trackFixture(createFixture());
    const manager = fixture.createManager();
    const priv = internals(manager);
    const originalHandoff = priv.persistLaunchIdentityHandoff.bind(manager);
    let failedOnce = false;
    priv.persistLaunchIdentityHandoff = async (input) => {
      if (!failedOnce && input.event === "instance.start.launcher-handoff-failed") {
        failedOnce = true;
        return {
          saved: false,
          record: null,
          reason: "save-failed",
          error: "simulated identity persistence failure",
        };
      }
      return await originalHandoff(input);
    };

    await expect(manager.ensureInstance()).rejects.toThrow(
      /simulated identity persistence failure/u,
    );
    expect(fixture.spawnCalls()).toBe(1);
    expect(fixture.registry.scan().records).toHaveLength(0);
    expect(
      fixture.registry.scan().records.some((record) => record.state === INSTANCE_STATE.RUNNING),
    ).toBe(false);
    expect([...fixture.deadPids]).toContain(4201);

    const host = await manager.ensureInstance();
    expect(host.started).toBe(true);
    expect(fixture.spawnCalls()).toBe(2);
    expect(fixture.registry.scan().records[0]?.state).toBe(INSTANCE_STATE.RUNNING);
  });

  it("R3-SLC-05: a new Manager's Stop waits for an unfinished Launch Attempt instead of bypassing it", async () => {
    const fixture = trackFixture(createFixture());
    const managerA = fixture.createManager();
    const handoffEntered = deferred();
    const releaseHandoff = deferred();
    const privA = internals(managerA);
    const originalHandoff = privA.persistLaunchIdentityHandoff.bind(managerA);
    let gated = false;
    privA.persistLaunchIdentityHandoff = async (input) => {
      if (!gated && input.event === "instance.start.launcher-handoff-failed") {
        gated = true;
        handoffEntered.resolve();
        await releaseHandoff.promise;
      }
      return await originalHandoff(input);
    };
    const managerB = fixture.createManager();
    const guardWait = deferred();
    const privB = internals(managerB);
    const originalGuardB = privB.acquireLaunchGuard.bind(managerB);
    privB.acquireLaunchGuard = async (instanceId: string, waitMs?: number) => {
      guardWait.resolve();
      return await originalGuardB(instanceId, waitMs);
    };

    const startPromise = managerA.ensureInstance().then(
      () => null,
      (error: unknown) => error,
    );
    await handoffEntered.promise;
    expect(fixture.spawnCalls()).toBe(1);
    let stopSettled = false;
    const stopPromise = managerB.stop("stop-command").finally(() => {
      stopSettled = true;
    });
    await guardWait.promise;
    // The Stop is waiting on the launch guard; it has not marked STOPPING or
    // destroyed anything while the Launch Attempt still owns the handoff.
    expect(stopSettled).toBe(false);
    expect(fixture.registry.scan().records[0]?.state).toBe(INSTANCE_STATE.STARTING);
    releaseHandoff.resolve();
    const [startError, stopResult] = await Promise.all([startPromise, stopPromise]);
    // Either the old Start observes the Stop before its RUNNING commit and
    // cancels, or it wins every per-instance write first and the Stop then proves
    // and removes that same instance. Both are serialized outcomes; a second
    // instance or an orphan is never allowed.
    if (startError !== null) {
      expect(startError).toBeInstanceOf(Error);
      expect(String((startError as Error).message)).toMatch(/cancelled|lifecycle/u);
    } else {
      await waitFor(
        () => fixture.registry.scan().records.length === 0,
        "the Stop of the serialized running instance",
        5_000,
      );
    }
    expect(stopResult).toBeDefined();
    expect(fixture.spawnCalls()).toBe(1);
    expect(fixture.registry.scan().records).toHaveLength(0);
    expect([...fixture.deadPids]).toContain(4201);
  });

  it("R3-SLC-06: a wrapper exit while the service still serves does not mark the instance EXITED", async () => {
    const fixture = trackFixture(createFixture());
    const manager = fixture.createManager();
    const host = await manager.ensureInstance();
    expect(host.started).toBe(true);
    const record = manager.registry.get(host.instanceId);
    expect(record?.state).toBe(INSTANCE_STATE.RUNNING);
    const probeEntered = deferred();
    const releaseProbe = deferred();
    const probeListener = async (_port: number) => {
      probeEntered.resolve();
      await releaseProbe.promise;
      return {
        pid: record?.service?.pid ?? record?.pid ?? 4201,
        creationTime: record?.service?.creationTime ?? "CT-4201",
        executablePath: record?.service?.executablePath ?? "/fake/dsh",
        commandLine:
          record?.service?.commandLine ??
          `dsh --patch ${record?.instanceDirectory ?? ""}/credentials.patch.yml`,
      };
    };
    (manager as unknown as { probeListener: unknown }).probeListener = probeListener;
    const exitPromise = internals(manager).handleChildExit(0, null);
    await probeEntered.promise;
    releaseProbe.resolve();
    await exitPromise;
    const after = manager.registry.get(host.instanceId);
    expect(after?.state).toBe(INSTANCE_STATE.RUNNING);
    expect(manager.record?.state).toBe(INSTANCE_STATE.RUNNING);
    expect(manager.hostInfo?.instanceId).toBe(host.instanceId);
    expect(manager.ownsHost).toBe(true);
  });

  it("R3-SLC-07: an UNKNOWN service identity never authorizes an unverified kill", async () => {
    const fixture = trackFixture(createFixture());
    const killProcess = vi.fn(async () => ({ ok: true, exitCode: 0 }));
    const record = makeRecord({
      instanceId: "r3-unknown-service",
      workspaceKey: "no-workspace",
      windowId: "window-a",
      windowProcessId: 1111,
      state: INSTANCE_STATE.RUNNING,
    });
    fixture.registry.save(record);
    const manager = fixture.createManager({
      killProcess: killProcess as never,
      probeProcess: async () => ({ probeFailed: true }),
      probeListener: async () => ({ probeFailed: true }),
    });
    manager.record = record;
    const result = await manager.stop("stop-command");
    expect(result.exitConfirmed).toBe(false);
    expect(result.killed).toBe(false);
    expect(killProcess).not.toHaveBeenCalled();
    expect(fixture.registry.get(record.instanceId)).not.toBeNull();
  });
});

describe("Round 3 async Registry epoch fencing (RR3-F2)", () => {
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

  interface EpochFixture {
    fixture: Round3Fixture;
    managerA: DshInstanceManager;
    managerB: DshInstanceManager;
    record: InstanceRecord;
  }

  async function prepareEpochFixture(instanceId: string): Promise<EpochFixture> {
    const fixture = trackFixture(createFixture());
    const record = makeRecord({
      instanceId,
      workspaceKey: "no-workspace",
      windowId: "window-a",
      windowProcessId: 1111,
      state: INSTANCE_STATE.RUNNING,
      lifecycleEpoch: 1,
      launchAttemptId: "attempt-epoch",
      heartbeatAt: "2026-12-15T10:00:00.000Z",
    });
    fixture.registry.save(record);
    await fixture.secrets.store(
      `skillStudio.dshInstance.${instanceId}.launchToken`,
      "http://127.0.0.1:54321/?token=t",
    );
    const managerA = fixture.createManager();
    const fence = (await internals(managerA).acquireLifecycleFence(5_000)) as {
      ok: boolean;
      fence?: { claim: InstanceClaim; epoch: number };
    };
    expect(fence.ok).toBe(true);
    if (fence.fence) await releaseInstanceClaim(fence.fence.claim, { log: silentLog });
    managerA.record = record;
    managerA.hostInfo = {
      instanceId,
      authority: record.authority ?? "",
      port: record.port,
      started: true,
    };
    managerA.ownsHost = true;
    const managerB = fixture.createManager({
      windowProcessId: 2222,
      // The previous Extension Host is dead in a real reload; this test keeps
      // its stale async callbacks running to prove the lifecycle epoch fences them.
      probeAlive: async () => false,
      probeProcess: async () => matchingFacts(record),
      probeListener: async () => null,
      redeemLaunchToken: async (_url, authority) => ({
        authority,
        port: Number(authority.split(":")[1]),
        cookie: "dsh-auth=1",
      }),
    });
    return { fixture, managerA, managerB, record };
  }

  it("R3-EPOCH-01: a delayed child-exit callback cannot overwrite a newer Manager's adopted RUNNING record", async () => {
    const { fixture, managerA, managerB, record } = await prepareEpochFixture("r3-epoch-01");
    const entered = deferred();
    const release = deferred();
    const probeListener = async () => {
      entered.resolve();
      await release.promise;
      return null;
    };
    (managerA as unknown as { probeListener: unknown }).probeListener = probeListener;
    const privA = internals(managerA);
    const originalUpdate = privA.updateRecordUnderClaim.bind(managerA);
    let exitUpdateReason: string | undefined;
    privA.updateRecordUnderClaim = async (instanceId, event, update, updateOptions) => {
      const result = await originalUpdate(instanceId, event, update, updateOptions);
      if (event === "instance.exit.record-update-failed") exitUpdateReason = result.reason;
      return result;
    };
    const exitPromise = privA.handleChildExit(1, null);
    await entered.promise;
    const adopted = await managerB.adopt();
    expect(adopted.status).toBe("adopted");
    const adoptedRecord = fixture.registry.get(record.instanceId);
    expect(adoptedRecord?.state).toBe(INSTANCE_STATE.RUNNING);
    expect(adoptedRecord?.lifecycleEpoch).toBe(2);
    expect(adoptedRecord?.windowProcessId).toBe(2222);
    release.resolve();
    await exitPromise;
    expect(exitUpdateReason).toBe("epoch-mismatch");
    const finalRecord = fixture.registry.get(record.instanceId);
    expect(finalRecord).toMatchObject({
      state: INSTANCE_STATE.RUNNING,
      lifecycleEpoch: 2,
      windowProcessId: 2222,
    });
  });

  it("R3-EPOCH-02: a delayed heartbeat cannot overwrite a newer Manager's adopted record", async () => {
    const { fixture, managerA, managerB, record } = await prepareEpochFixture("r3-epoch-02");
    const waiting = deferred();
    const release = deferred();
    const privA = internals(managerA);
    const originalAcquire = privA.acquireClaim.bind(managerA);
    let gated = false;
    privA.acquireClaim = async (instanceId, waitMs, nestedIn, claimOptions) => {
      if (!gated && instanceId === record.instanceId) {
        gated = true;
        waiting.resolve();
        await release.promise;
      }
      return await originalAcquire(instanceId, waitMs, nestedIn, claimOptions);
    };
    const originalUpdate = privA.updateRecordUnderClaim.bind(managerA);
    let heartbeatReason: string | undefined;
    privA.updateRecordUnderClaim = async (instanceId, event, update, updateOptions) => {
      const result = await originalUpdate(instanceId, event, update, updateOptions);
      if (event === "instance.heartbeat.record-update-failed") heartbeatReason = result.reason;
      return result;
    };
    const heartbeat = privA.heartbeatOnce();
    await waiting.promise;
    const adopted = await managerB.adopt();
    expect(adopted.status).toBe("adopted");
    const beforeHeartbeat = fixture.registry.get(record.instanceId);
    release.resolve();
    await heartbeat;
    expect(heartbeatReason).toBe("epoch-mismatch");
    const finalRecord = fixture.registry.get(record.instanceId);
    expect(finalRecord?.state).toBe(INSTANCE_STATE.RUNNING);
    expect(finalRecord?.lifecycleEpoch).toBe(2);
    expect(finalRecord?.heartbeatAt).toBe(beforeHeartbeat?.heartbeatAt);
  });

  it("R3-EPOCH-03: a touchRecord from a stale Manager is rejected by the fresh lifecycle epoch", async () => {
    const { fixture, managerA, managerB, record } = await prepareEpochFixture("r3-epoch-03");
    const adopted = await managerB.adopt();
    expect(adopted.status).toBe("adopted");
    const before = fixture.registry.get(record.instanceId);
    const touched = await managerA.touchRecord({ adapterPort: 4321 });
    expect(touched).toBeNull();
    const after = fixture.registry.get(record.instanceId);
    expect(after?.adapterPort).toBeUndefined();
    expect(after).toMatchObject({
      state: INSTANCE_STATE.RUNNING,
      lifecycleEpoch: 2,
      windowProcessId: 2222,
    });
    expect(after?.heartbeatAt).toBe(before?.heartbeatAt);
  });
});

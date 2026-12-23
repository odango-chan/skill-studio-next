/**
 * Issue #11 Instance Lifecycle Consistency Closure (SLC-01..SLC-13).
 *
 * These tests use the real Manager orchestration + real per-instance /
 * per-window claims, with deterministic Deferred/Barrier gates for the
 * interleavings. They do not sleep to create races.
 */

import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { InstanceRecord } from "../../src/instance/contracts.js";
import { INSTANCE_STATE, OWNER_ID } from "../../src/instance/contracts.js";
import type { InstanceManagerOptions } from "../../src/instance/manager.js";
import { DshInstanceManager, InstanceUnverifiedError } from "../../src/instance/manager.js";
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
  timeoutMs = 15_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${description}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

/** Fake child whose kill produces the wrapper exit the launcher waits for. */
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

interface StartFixture {
  manager: DshInstanceManager;
  storage: string;
  secrets: MemorySecrets;
  deadPids: Set<number>;
  spawnCalls: () => number;
  registry: InstanceRegistry;
}

function serviceProbe(
  registry: InstanceRegistry,
  deadPids: Set<number>,
): NonNullable<InstanceManagerOptions["probeProcess"]> {
  return async (pid) => {
    if (deadPids.has(pid)) return null;
    const records = registry.scan().records;
    const record = records.find((entry) => entry.state !== INSTANCE_STATE.STOPPED) ?? records[0];
    const directory = record?.instanceDirectory ?? path.join("C:", "fake");
    return {
      pid,
      creationTime: `CT-${pid}`,
      executablePath: "/fake/dsh",
      commandLine: `dsh --profile skillstudio --patch ${directory}/credentials.patch.yml`,
    };
  };
}

function createStartFixture(overrides: Partial<InstanceManagerOptions> = {}): StartFixture {
  const storage =
    typeof overrides.globalStoragePath === "string"
      ? overrides.globalStoragePath
      : tempDirectory("ssn-slc-");
  const home = path.join(storage, "user-home");
  fs.mkdirSync(home, { recursive: true });
  const secrets = new MemorySecrets();
  const deadPids = new Set<number>();
  const registry = new InstanceRegistry({
    directory: path.join(storage, "dsh-instances"),
    log: silentLog,
  });
  let spawnCalls = 0;
  const manager = new DshInstanceManager({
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
    probeProcess: serviceProbe(registry, deadPids),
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
  } as InstanceManagerOptions);
  return { manager, storage, secrets, deadPids, spawnCalls: () => spawnCalls, registry };
}

interface ManagerInternals {
  launchedHost: {
    start(options: Record<string, unknown>): Promise<unknown>;
  };
  persistReconciledRecord(
    record: InstanceRecord,
    event: string,
    options?: Record<string, unknown>,
  ): Promise<unknown>;
  acquireClaim(instanceId: string, waitMs?: number, nestedIn?: unknown): Promise<unknown>;
  handleChildExit(code: number | null, signal: string | null): Promise<void>;
}

function internals(manager: DshInstanceManager): ManagerInternals {
  return manager as unknown as ManagerInternals;
}

const cleanupManagers: DshInstanceManager[] = [];
const cleanupDirectories: string[] = [];

function track(fixture: StartFixture): StartFixture {
  cleanupManagers.push(fixture.manager);
  cleanupDirectories.push(fixture.storage);
  return fixture;
}

describe("Issue #11 lifecycle consistency (SLC-01..SLC-13)", () => {
  afterEach(async () => {
    for (const manager of cleanupManagers.splice(0)) {
      try {
        manager.record = null;
        manager.hostInfo = null;
        await manager.dispose();
      } catch {
        // best effort cleanup
      }
    }
    for (const directory of cleanupDirectories.splice(0)) {
      fs.rmSync(directory, { recursive: true, force: true });
    }
  });

  it("SLC-01: concurrent Start on one Manager creates exactly one instance", async () => {
    const fixture = track(createStartFixture());
    const [first, second] = await Promise.all([
      fixture.manager.ensureInstance(),
      fixture.manager.ensureInstance(),
    ]);
    expect(first.instanceId).toBe(second.instanceId);
    expect(fixture.spawnCalls()).toBe(1);
    expect(fixture.registry.scan().records).toHaveLength(1);
    expect(fixture.manager.record?.state).toBe(INSTANCE_STATE.RUNNING);
  });

  it("SLC-02: Stop after STARTING but before Spawn prevents this Start from spawning", async () => {
    const fixture = track(createStartFixture());
    const started = deferred();
    const release = deferred();
    const originalStart = internals(fixture.manager).launchedHost.start.bind(
      internals(fixture.manager).launchedHost,
    );
    internals(fixture.manager).launchedHost.start = async (options) => {
      started.resolve();
      await release.promise;
      return await originalStart(options);
    };

    const ensurePromise = fixture.manager.ensureInstance();
    await started.promise;
    const stopPromise = fixture.manager.stop("stop-command");
    await waitFor(
      () =>
        fixture.registry.scan().records.some((record) => record.state === INSTANCE_STATE.STOPPING),
      "STARTING record to become STOPPING",
    );
    release.resolve();
    await expect(ensurePromise).rejects.toThrow(/cancelled/u);
    await stopPromise;
    expect(fixture.spawnCalls()).toBe(0);
    expect(fixture.registry.scan().records).toHaveLength(0);
  });

  it("SLC-03: Stop after Spawn but before RUNNING stops the spawned child", async () => {
    const fixture = track(createStartFixture());
    const spawned = deferred();
    const release = deferred();
    const originalStart = internals(fixture.manager).launchedHost.start.bind(
      internals(fixture.manager).launchedHost,
    );
    internals(fixture.manager).launchedHost.start = async (options) => {
      const launched = await originalStart(options);
      spawned.resolve();
      await release.promise;
      return launched;
    };

    const ensurePromise = fixture.manager.ensureInstance();
    await spawned.promise;
    const stopPromise = fixture.manager.stop("stop-command");
    await waitFor(
      () =>
        fixture.registry.scan().records.some((record) => record.state === INSTANCE_STATE.STOPPING),
      "spawned STARTING record to become STOPPING",
    );
    release.resolve();
    await expect(ensurePromise).rejects.toThrow(/cancelled/u);
    await stopPromise;
    expect(fixture.spawnCalls()).toBe(1);
    expect([...fixture.deadPids]).toContain(4201);
    expect(fixture.registry.scan().records).toHaveLength(0);
  });

  it("SLC-04: Stop during the RUNNING commit can never be overwritten back to RUNNING", async () => {
    const fixture = track(createStartFixture());
    const attemptingRunningCommit = deferred();
    const releaseCommit = deferred();
    const states: string[] = [];
    const originalSave = fixture.manager.registry.save.bind(fixture.manager.registry);
    fixture.manager.registry.save = (record) => {
      states.push(record.state);
      return originalSave(record);
    };
    const originalPersist = internals(fixture.manager).persistReconciledRecord.bind(
      fixture.manager,
    );
    internals(fixture.manager).persistReconciledRecord = async (record, event, options = {}) => {
      if ((options as { transition?: { to?: string } }).transition?.to === INSTANCE_STATE.RUNNING) {
        attemptingRunningCommit.resolve();
        await releaseCommit.promise;
      }
      return await originalPersist(record, event, options);
    };

    const ensurePromise = fixture.manager.ensureInstance();
    await attemptingRunningCommit.promise;
    const stopPromise = fixture.manager.stop("stop-command");
    await waitFor(
      () =>
        fixture.registry.scan().records.some((record) => record.state === INSTANCE_STATE.STOPPING),
      "RUNNING-commit record to become STOPPING",
    );
    releaseCommit.resolve();
    await expect(ensurePromise).rejects.toThrow(/cancelled|RUNNING state could not be committed/u);
    await stopPromise;
    const stoppingAt = states.indexOf(INSTANCE_STATE.STOPPING);
    expect(stoppingAt).toBeGreaterThanOrEqual(0);
    expect(states.slice(stoppingAt)).not.toContain(INSTANCE_STATE.RUNNING);
    expect(fixture.registry.scan().records).toHaveLength(0);
  });

  it("SLC-05: Restart and Start racing produce one serialized lifecycle, never a duplicate", async () => {
    const fixture = track(createStartFixture());
    const initial = await fixture.manager.ensureInstance();
    const [restarted] = await Promise.all([
      fixture.manager.restart(),
      fixture.manager.ensureInstance(),
    ]);
    expect(restarted.instanceId).not.toBe(initial.instanceId);
    expect(fixture.spawnCalls()).toBe(2);
    expect(fixture.manager.record?.state).toBe(INSTANCE_STATE.RUNNING);
    expect(fixture.registry.scan().records).toHaveLength(1);
  });

  it("F2: concurrent Restart calls coalesce onto one new instance", async () => {
    const fixture = track(createStartFixture());
    await fixture.manager.ensureInstance();
    const [first, second] = await Promise.all([
      fixture.manager.restart(),
      fixture.manager.restart(),
    ]);
    expect(first.instanceId).toBe(second.instanceId);
    expect(fixture.spawnCalls()).toBe(2);
    expect(fixture.manager.record?.state).toBe(INSTANCE_STATE.RUNNING);
    expect(fixture.registry.scan().records).toHaveLength(1);
  });

  it("SLC-06: concurrent Stops perform one destructive stop and never double-kill", async () => {
    const fixture = track(createStartFixture());
    await fixture.manager.ensureInstance();
    const killSpy = vi.fn();
    const originalKill = fixture.manager as unknown as {
      options: { killProcess?: (pid: number) => Promise<unknown> };
    };
    const configuredKill = originalKill.options.killProcess;
    originalKill.options.killProcess = async (pid) => {
      killSpy(pid);
      return await configuredKill?.(pid);
    };
    const [first, second] = await Promise.all([
      fixture.manager.stop("stop-command"),
      fixture.manager.stop("stop-command"),
    ]);
    expect(killSpy).toHaveBeenCalledTimes(1);
    expect([first, second].some((result) => result.exitConfirmed)).toBe(true);
    expect(fixture.registry.scan().records).toHaveLength(0);
  });

  it("SLC-07: an old Host Dispose cannot overwrite a new Host's Adopt", async () => {
    const storage = tempDirectory("ssn-slc-dispose-");
    cleanupDirectories.push(storage);
    const secrets = new MemorySecrets();
    const record = makeRecord({
      instanceId: "dispose-adopt",
      workspaceKey: "no-workspace",
      windowId: "window-a",
      windowProcessId: 1111,
      state: INSTANCE_STATE.RUNNING,
    });
    await secrets.store(
      `skillStudio.dshInstance.${record.instanceId}.launchToken`,
      "http://127.0.0.1:54321/?token=old",
    );
    const spawnSpy = vi.fn(() => {
      throw new Error("Dispose/Adopt must not start a host or reaper");
    });
    const oldManager = new DshInstanceManager({
      extensionPath,
      globalStoragePath: storage,
      windowId: "window-a",
      windowProcessId: 1111,
      workspaceFolders: [],
      getActiveWorkspaceRoot: () => null,
      extensionVersion: "0.1.0",
      secretStore: secrets,
      log: silentLog,
      platform: "linux",
      getStopOnExit: () => true,
      isTrusted: () => true,
      getAutoStartCommand: () => "",
      findLauncher: () => ({ command: "/fake/dsh", args: [], label: "fake" }),
      probeProcess: async () => matchingFacts(record),
      probeListener: async () => null,
      spawnProcess: spawnSpy as never,
      claimHelperScript,
    } as InstanceManagerOptions);
    cleanupManagers.push(oldManager);
    oldManager.registry.save(record);
    oldManager.record = record;
    oldManager.hostInfo = {
      instanceId: record.instanceId,
      authority: record.authority ?? "",
      port: record.port,
      started: true,
    };
    oldManager.ownsHost = true;

    const newManager = new DshInstanceManager({
      extensionPath,
      globalStoragePath: storage,
      windowId: "window-a",
      windowProcessId: 2222,
      workspaceFolders: [],
      getActiveWorkspaceRoot: () => null,
      extensionVersion: "0.1.0",
      secretStore: secrets,
      log: silentLog,
      platform: "linux",
      getStopOnExit: () => true,
      isTrusted: () => true,
      getAutoStartCommand: () => "",
      findLauncher: () => ({ command: "/fake/dsh", args: [], label: "fake" }),
      // The old host is considered gone in this simulated reload; its delayed
      // Dispose is the stale callback that must lose to the new host's adopt.
      probeAlive: async () => false,
      probeProcess: async () => matchingFacts(record),
      probeListener: async () => ({
        pid: record.pid,
        creationTime: record.processCreationTime ?? "",
        executablePath: record.executablePath ?? "",
        commandLine: record.serviceCommandLine ?? "",
      }),
      redeemLaunchToken: async (_url, authority) => ({
        authority,
        port: record.port,
        cookie: "dsh-auth=1",
      }),
      spawnProcess: spawnSpy as never,
      claimHelperScript,
    } as InstanceManagerOptions);
    cleanupManagers.push(newManager);

    const waiting = deferred();
    const releaseOld = deferred();
    const originalAcquire = internals(oldManager).acquireClaim.bind(oldManager);
    const oldInternals = internals(oldManager) as unknown as {
      acquireClaim(instanceId: string, waitMs?: number, nestedIn?: unknown): Promise<unknown>;
    };
    oldInternals.acquireClaim = async (instanceId, waitMs, nestedIn) => {
      if (instanceId === record.instanceId) {
        waiting.resolve();
        await releaseOld.promise;
      }
      return await originalAcquire(instanceId, waitMs, nestedIn);
    };

    const disposePromise = oldManager.dispose();
    await waiting.promise;
    const adopted = await newManager.adopt();
    expect(adopted.status).toBe("adopted");
    releaseOld.resolve();
    await disposePromise;
    const finalRecord = oldManager.registry.get(record.instanceId);
    expect(finalRecord).toMatchObject({
      state: INSTANCE_STATE.RUNNING,
      windowId: "window-a",
      windowProcessId: 2222,
    });
    expect(spawnSpy).not.toHaveBeenCalled();
  });

  it("SLC-08: a STARTING record surviving Extension Host Reload is recovered or retained UNVERIFIED, never duplicated", async () => {
    const storage = tempDirectory("ssn-slc-reload-");
    cleanupDirectories.push(storage);
    const record = makeRecord({
      instanceId: "reload-starting",
      workspaceKey: "no-workspace",
      windowId: "window-a",
      windowProcessId: 1111,
      state: INSTANCE_STATE.STARTING,
      pid: 0,
      processCreationTime: null,
      executablePath: null,
      serviceCommandLine: null,
      service: null,
      port: 0,
      authority: null,
    });
    const spawnProcess = vi.fn();
    const manager = new DshInstanceManager({
      extensionPath,
      globalStoragePath: storage,
      windowId: "window-a",
      windowProcessId: 1111,
      workspaceFolders: [],
      getActiveWorkspaceRoot: () => null,
      extensionVersion: "0.1.0",
      secretStore: new MemorySecrets(),
      log: silentLog,
      platform: "linux",
      getStopOnExit: () => true,
      isTrusted: () => true,
      getAutoStartCommand: () => "",
      findLauncher: () => ({ command: "/fake/dsh", args: [], label: "fake" }),
      probeProcess: async () => null,
      probeListener: async () => null,
      spawnProcess: spawnProcess as never,
      claimHelperScript,
    } as InstanceManagerOptions);
    cleanupManagers.push(manager);
    manager.registry.save(record);

    await expect(manager.ensureInstance()).rejects.toBeInstanceOf(InstanceUnverifiedError);
    expect(spawnProcess).not.toHaveBeenCalled();
    const retained = manager.registry.get(record.instanceId);
    expect(retained).not.toBeNull();
    expect([INSTANCE_STATE.STARTING, INSTANCE_STATE.CLEANUP_PENDING]).toContain(retained?.state);
  });

  it("SLC-09: cleanup-only Claim re-entry writes CLEANUP_PENDING without waiting for itself", async () => {
    const storage = tempDirectory("ssn-slc-reentry-");
    cleanupDirectories.push(storage);
    const secrets = new MemorySecrets();
    secrets.delete = async () => {
      throw new Error("secret storage unavailable");
    };
    const record = makeRecord({
      instanceId: "cleanup-only-reentry",
      workspaceKey: "no-workspace",
      windowId: "window-a",
      windowProcessId: 1111,
      state: INSTANCE_STATE.RUNNING,
    });
    const manager = new DshInstanceManager({
      extensionPath,
      globalStoragePath: storage,
      windowId: "window-a",
      windowProcessId: 1111,
      workspaceFolders: [],
      getActiveWorkspaceRoot: () => null,
      extensionVersion: "0.1.0",
      secretStore: secrets,
      log: silentLog,
      platform: "linux",
      getStopOnExit: () => true,
      isTrusted: () => true,
      getAutoStartCommand: () => "",
      findLauncher: () => ({ command: "/fake/dsh", args: [], label: "fake" }),
      probeProcess: async () => null,
      probeListener: async () => ({
        pid: 9000,
        creationTime: "foreign",
        executablePath: "/usr/bin/foreign",
        commandLine: "foreign --listener",
      }),
      spawnProcess: vi.fn() as never,
      claimHelperScript,
      claimWaitMs: 200,
    } as InstanceManagerOptions);
    cleanupManagers.push(manager);
    manager.registry.save(record);
    await secrets.store(
      `skillStudio.dshInstance.${record.instanceId}.launchToken`,
      "http://127.0.0.1:54321/?token=t",
    );

    const startedAt = Date.now();
    const result = await manager.stopRecord(record, "stop-command", { intent: "command" });
    expect(Date.now() - startedAt).toBeLessThan(5_000);
    expect(result).toMatchObject({
      action: "cleanup",
      exitConfirmed: true,
      cleaned: false,
    });
    expect(manager.registry.get(record.instanceId)?.state).toBe(INSTANCE_STATE.CLEANUP_PENDING);
  });

  it("SLC-11: a corrupt record for this window fails closed; an unrelated one does not block starting", async () => {
    const unrelated = track(createStartFixture());
    fs.mkdirSync(unrelated.registry.directory, { recursive: true });
    const unrelatedCorrupt = path.join(unrelated.registry.directory, "other-window.json");
    fs.writeFileSync(
      unrelatedCorrupt,
      '{"instanceId":"other-window","owner":"odango-chan.skill-studio-dsh","windowId":"window-b","workspaceKey":"no-workspace",',
      "utf8",
    );
    await unrelated.manager.ensureInstance();
    expect(unrelated.spawnCalls()).toBe(1);
    expect(fs.readFileSync(unrelatedCorrupt, "utf8")).toContain('"windowId":"window-b"');

    const related = track(createStartFixture());
    fs.mkdirSync(related.registry.directory, { recursive: true });
    const relatedCorrupt = path.join(related.registry.directory, "own-window.json");
    fs.writeFileSync(
      relatedCorrupt,
      `{"instanceId":"own-window","owner":"${OWNER_ID}","windowId":"window-a","workspaceKey":"no-workspace",`,
      "utf8",
    );
    await expect(related.manager.ensureInstance()).rejects.toThrow(/registry cannot be trusted/u);
    expect(related.spawnCalls()).toBe(0);
    expect(fs.existsSync(relatedCorrupt)).toBe(true);

    const killSpy = vi.fn(async () => ({ ok: true, exitCode: 0 }));
    const stopBlocked = track(createStartFixture({ killProcess: killSpy as never }));
    fs.mkdirSync(stopBlocked.registry.directory, { recursive: true });
    const stopRecord = makeRecord({
      instanceId: "stop-corrupt",
      workspaceKey: "no-workspace",
      windowId: "window-a",
      windowProcessId: 1111,
    });
    stopBlocked.manager.registry.save(stopRecord);
    stopBlocked.manager.record = stopRecord;
    fs.writeFileSync(
      path.join(stopBlocked.registry.directory, "stop-corrupt-corrupt.json"),
      `{"instanceId":"stop-corrupt","owner":"${OWNER_ID}","windowId":"window-a","workspaceKey":"no-workspace",`,
      "utf8",
    );
    const stop = await stopBlocked.manager.stop("stop-command");
    expect(stop).toMatchObject({ action: "leave", exitConfirmed: false, killed: false });
    expect(killSpy).not.toHaveBeenCalled();
    expect(fs.existsSync(stopBlocked.registry.fileFor(stopRecord.instanceId))).toBe(true);

    const unreadable = track(createStartFixture());
    unreadable.manager.registry.scan = () => ({
      records: [],
      corruptions: [
        {
          file: unreadable.registry.directory,
          instanceId: null,
          kind: "directory-error",
          reason: "directory-read-failed: EACCES",
          at: new Date().toISOString(),
        },
      ],
    });
    await expect(unreadable.manager.ensureInstance()).rejects.toThrow(
      /registry cannot be trusted/u,
    );
    expect(unreadable.spawnCalls()).toBe(0);
  });

  it("SLC-13: an old child-exit callback cannot overwrite the new instance's state", async () => {
    const storage = tempDirectory("ssn-slc-exit-");
    cleanupDirectories.push(storage);
    const oldRecord = makeRecord({
      instanceId: "old-exit",
      workspaceKey: "no-workspace",
      windowId: "window-a",
      windowProcessId: 1111,
    });
    const newRecordBase = makeRecord({
      instanceId: "new-exit",
      workspaceKey: "no-workspace",
      windowId: "window-a",
      windowProcessId: 1111,
      pid: 5555,
    });
    // The nested service identity mirrors the top-level one; keep the fixture
    // consistent after overriding the process id.
    const newRecord: InstanceRecord = {
      ...newRecordBase,
      service: newRecordBase.service ? { ...newRecordBase.service, pid: 5555 } : null,
    };
    const entered = deferred();
    const release = deferred();
    const manager = new DshInstanceManager({
      extensionPath,
      globalStoragePath: storage,
      windowId: "window-a",
      windowProcessId: 1111,
      workspaceFolders: [],
      getActiveWorkspaceRoot: () => null,
      extensionVersion: "0.1.0",
      secretStore: new MemorySecrets(),
      log: silentLog,
      platform: "linux",
      getStopOnExit: () => true,
      isTrusted: () => true,
      getAutoStartCommand: () => "",
      findLauncher: () => ({ command: "/fake/dsh", args: [], label: "fake" }),
      probeProcess: async () => null,
      probeListener: async () => {
        entered.resolve();
        await release.promise;
        return null;
      },
      spawnProcess: vi.fn() as never,
      claimHelperScript,
    } as InstanceManagerOptions);
    cleanupManagers.push(manager);
    manager.registry.save(oldRecord);
    manager.record = oldRecord;
    manager.hostInfo = {
      instanceId: oldRecord.instanceId,
      authority: oldRecord.authority ?? "",
      port: oldRecord.port,
      started: true,
    };
    manager.ownsHost = true;
    const exitPromise = internals(manager).handleChildExit(1, null);
    await entered.promise;

    manager.registry.save(newRecord);
    manager.record = newRecord;
    manager.hostInfo = {
      instanceId: newRecord.instanceId,
      authority: newRecord.authority ?? "",
      port: newRecord.port,
      started: true,
    };
    manager.ownsHost = true;
    release.resolve();
    await exitPromise;

    expect(manager.record?.instanceId).toBe(newRecord.instanceId);
    expect(manager.hostInfo?.instanceId).toBe(newRecord.instanceId);
    expect(manager.ownsHost).toBe(true);
    expect(manager.registry.get(newRecord.instanceId)?.state).toBe(INSTANCE_STATE.RUNNING);
  });
});

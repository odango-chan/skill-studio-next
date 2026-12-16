/**
 * IR-07-F05: Manager.stop must keep the launcher-child stop inside the same
 * per-instance claim that protected the registry stop.
 *
 * These tests use the real Manager orchestration and the real per-instance claim
 * backend. The launcher child itself is a fake handle (its own identity policy is
 * covered by launcher-stop.test.ts); what is under test here is the coordination
 * between the verified record stop and that launcher cleanup.
 */

import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { InstanceClaim } from "../../src/instance/claim.js";
import { acquireInstanceClaim, releaseInstanceClaim } from "../../src/instance/claim.js";
import type { InstanceRecord, StopResult } from "../../src/instance/contracts.js";
import type { HostStopResult } from "../../src/instance/launcher.js";
import type { InstanceManagerOptions } from "../../src/instance/manager.js";
import { DshInstanceManager } from "../../src/instance/manager.js";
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
  const storage =
    typeof overrides.globalStoragePath === "string"
      ? overrides.globalStoragePath
      : tempDirectory("ssn-stop-claim-storage-");
  return {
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
    probeDshVersion: async () => "0.2.2-rc.5",
    claimHelperScript: path.join(extensionPath, "resources", "claim-instance.ps1"),
    stopGoneTimeoutMs: 20,
    stopGonePollMs: 5,
    pluginDefinitions: [],
    ...overrides,
  } as InstanceManagerOptions;
}

interface LauncherInternals {
  launchedHost: {
    instanceId: string | null;
    child: FakeChildProcess | null;
    stop: () => Promise<HostStopResult>;
  };
}

interface ClaimInternals {
  acquireClaim(
    instanceId: string,
    waitMs?: number,
    nestedIn?: InstanceClaim,
  ): Promise<Awaited<ReturnType<typeof acquireInstanceClaim>>>;
}

function launcherStopResult(pid: number, stopped = true): HostStopResult {
  return {
    stopped,
    reason: stopped ? "stopped" : "service-unconfirmed",
    pid,
    killRequested: true,
    killOk: true,
    killExitCode: 0,
    wrapperExited: true,
    serviceGone: stopped ? true : null,
  };
}

interface Fixture {
  manager: DshInstanceManager;
  record: InstanceRecord;
  storage: string;
  secrets: MemorySecrets;
  child: FakeChildProcess;
  launcherStop: ReturnType<typeof vi.fn>;
  killProcess: ReturnType<typeof vi.fn>;
  setServiceGone: (gone: boolean) => void;
}

function createFixture(
  options: { instanceId?: string; launcherInstanceId?: string | null; serviceGone?: boolean } = {},
): Fixture {
  const instanceId = options.instanceId ?? "stop-claim";
  const storage = tempDirectory("ssn-stop-claim-");
  const secrets = new MemorySecrets();
  const record = makeRecord({
    instanceId,
    windowId: "window-a",
    windowProcessId: 1111,
    workspaceKey: "no-workspace",
  });
  let serviceGone = options.serviceGone ?? true;
  const killProcess = vi.fn(async () => ({ ok: true, exitCode: 0 }));
  const manager = new DshInstanceManager(
    baseOptions({
      globalStoragePath: storage,
      secretStore: secrets,
      windowId: "window-a",
      windowProcessId: 1111,
      probeProcess: async () => (serviceGone ? null : matchingFacts(record)),
      probeListener: async () => null,
      killProcess: killProcess as never,
      spawnProcess: vi.fn(() => {
        throw new Error("these tests must not start a host");
      }) as never,
    }),
  );
  manager.registry.save(record);
  secrets.values.set(
    `skillStudio.dshInstance.${instanceId}.launchToken`,
    "http://127.0.0.1:54321/?token=t",
  );
  manager.record = record;
  manager.hostInfo = {
    instanceId,
    authority: record.authority ?? "",
    port: record.port,
    started: true,
  };
  manager.ownsHost = true;

  const internals = manager as unknown as LauncherInternals;
  const child = new FakeChildProcess(9090);
  internals.launchedHost.instanceId =
    options.launcherInstanceId === undefined ? instanceId : options.launcherInstanceId;
  internals.launchedHost.child = child;
  const launcherStop = vi.fn(async () => launcherStopResult(child.pid));
  internals.launchedHost.stop = launcherStop;
  return {
    manager,
    record,
    storage,
    secrets,
    child,
    launcherStop,
    killProcess,
    setServiceGone: (gone: boolean) => {
      serviceGone = gone;
    },
  };
}

describe("IR-07-F05 Manager.stop claim lifecycle", () => {
  const managers: DshInstanceManager[] = [];
  const directories: string[] = [];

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

  function track(fixture: Fixture): Fixture {
    managers.push(fixture.manager);
    directories.push(fixture.storage);
    return fixture;
  }

  it("performs no launcher stop when the stop cannot acquire the per-instance claim", async () => {
    const fixture = track(createFixture());
    const internals = fixture.manager as unknown as ClaimInternals;
    internals.acquireClaim = async () => ({ ok: false, reason: "claim-busy" });

    const result = await fixture.manager.stop("stop-command");
    expect(result).toMatchObject({
      action: "leave",
      reason: "claim-claim-busy",
      killed: false,
      exitConfirmed: false,
    });
    expect(fixture.launcherStop).not.toHaveBeenCalled();
    expect(fixture.killProcess).not.toHaveBeenCalled();
    expect(fixture.child.killed).toBe(false);
    expect(fixture.manager.registry.get(fixture.record.instanceId)).not.toBeNull();
    expect(fixture.manager.record?.instanceId).toBe(fixture.record.instanceId);
    expect(fixture.manager.hostInfo).not.toBeNull();
    expect(fixture.secrets.values.size).toBeGreaterThan(0);
  });

  it("does not treat a successful kill request as exit proof and skips the launcher stop", async () => {
    const fixture = track(createFixture());
    const killedNotConfirmed: StopResult = {
      instanceId: fixture.record.instanceId,
      pid: fixture.record.pid,
      action: "kill",
      status: "verified",
      reason: "process-still-alive",
      killed: true,
      cleaned: false,
      exitConfirmed: false,
      killExitCode: 0,
    };
    const stopRecord = vi
      .spyOn(fixture.manager, "stopRecord")
      .mockResolvedValue(killedNotConfirmed);

    const result = await fixture.manager.stop("stop-command");
    expect(stopRecord).toHaveBeenCalled();
    expect(result).toMatchObject({ killed: true, exitConfirmed: false });
    expect(fixture.launcherStop).not.toHaveBeenCalled();
    expect(fixture.child.killed).toBe(false);
    expect(fixture.killProcess).not.toHaveBeenCalled();
    expect(fixture.manager.record?.instanceId).toBe(fixture.record.instanceId);
    expect(fixture.manager.hostInfo).not.toBeNull();
  });

  it("stops the launcher child under the same held claim after the service is proven gone", async () => {
    const fixture = track(createFixture());
    const result = await fixture.manager.stop("stop-command");
    expect(result).toMatchObject({
      action: "cleanup",
      exitConfirmed: true,
      cleaned: true,
    });
    expect(fixture.launcherStop).toHaveBeenCalledTimes(1);
    expect(fixture.launcherStop).toHaveBeenCalledWith({ assertClaim: expect.any(Function) });
    expect(fixture.killProcess).not.toHaveBeenCalled();
    expect(fixture.manager.registry.get(fixture.record.instanceId)).toBeNull();
    expect(fixture.manager.record).toBeNull();
  });

  it("skips the launcher stop when another coordinator acquires the claim after stopRecord", async () => {
    const fixture = track(createFixture());
    const internals = fixture.manager as unknown as ClaimInternals;
    const originalAcquire = internals.acquireClaim.bind(fixture.manager);
    let latestClaim: InstanceClaim | null = null;
    internals.acquireClaim = async (instanceId, waitMs, nestedIn) => {
      const result = await originalAcquire(instanceId, waitMs, nestedIn);
      if (result.ok && !nestedIn) latestClaim = result.claim;
      return result;
    };
    let otherAcquired = false;
    const originalStopRecord = fixture.manager.stopRecord.bind(fixture.manager);
    vi.spyOn(fixture.manager, "stopRecord").mockImplementation(async (record, reason, opts) => {
      const result = await originalStopRecord(record, reason, opts);
      const claim = latestClaim;
      if (claim) {
        // Simulate the coordinator crash/loss that frees the claim: kill the
        // Windows helper or remove the lease file, then let another coordinator
        // acquire the same instance before the launcher step.
        if (claim.backend === "win32-mutex") {
          claim.child?.kill();
        } else {
          fs.rmSync(
            path.join(fixture.manager.registry.directory, `${fixture.record.instanceId}.claim`),
            {
              force: true,
            },
          );
        }
        const other = await acquireInstanceClaim({
          directory: fixture.manager.registry.directory,
          instanceId: fixture.record.instanceId,
          waitMs: 5000,
          helperScript: path.join(extensionPath, "resources", "claim-instance.ps1"),
          log: silentLog,
        });
        otherAcquired = other.ok;
        if (other.ok) await releaseInstanceClaim(other.claim, { log: silentLog });
      }
      return result;
    });

    const result = await fixture.manager.stop("stop-command");
    expect(otherAcquired).toBe(true);
    expect(result.exitConfirmed).toBe(true);
    expect(fixture.launcherStop).not.toHaveBeenCalled();
    expect(fixture.child.killed).toBe(false);
    expect(fixture.killProcess).not.toHaveBeenCalled();
    // The verified record stop still removed the registry metadata.
    expect(fixture.manager.registry.get(fixture.record.instanceId)).toBeNull();
  });

  it("skips the launcher stop when the launcher context belongs to a different instance", async () => {
    const fixture = track(createFixture({ launcherInstanceId: "another-instance" }));
    const result = await fixture.manager.stop("stop-command");
    expect(result.exitConfirmed).toBe(true);
    expect(fixture.launcherStop).not.toHaveBeenCalled();
    expect(fixture.child.killed).toBe(false);
  });

  it("keeps the launcher-only cleanup for a failed start with no persisted record", async () => {
    const fixture = track(createFixture());
    // No persisted record: this is the startup-failure path the record-scoped
    // coordination must not break.
    fixture.manager.record = null;
    fixture.manager.registry.remove(fixture.record.instanceId);
    fixture.manager.hostInfo = null;
    fixture.manager.ownsHost = false;
    const internals = fixture.manager as unknown as ClaimInternals;
    const acquireSpy = vi.fn();
    internals.acquireClaim = acquireSpy as never;

    const result = await fixture.manager.stop("stop-command");
    expect(result).toMatchObject({ exitConfirmed: true, killed: true });
    expect(fixture.launcherStop).toHaveBeenCalledTimes(1);
    expect(acquireSpy).not.toHaveBeenCalled();
  });

  it("keeps the record and launcher context when the service exit is not proven", async () => {
    const fixture = track(createFixture({ serviceGone: false }));
    // The recorded process is alive; the kill succeeds but the identity still
    // probes live, so no exit is confirmed and no launcher stop may run.
    fixture.killProcess.mockImplementation(async () => ({ ok: true, exitCode: 0 }));
    const result = await fixture.manager.stop("stop-command");
    expect(result).toMatchObject({
      action: "kill",
      killed: true,
      exitConfirmed: false,
    });
    expect(fixture.launcherStop).not.toHaveBeenCalled();
    expect(fixture.child.killed).toBe(false);
    expect(fixture.manager.registry.get(fixture.record.instanceId)).not.toBeNull();
    expect(fixture.manager.record?.instanceId).toBe(fixture.record.instanceId);
    expect(fixture.manager.hostInfo).not.toBeNull();
  });
});

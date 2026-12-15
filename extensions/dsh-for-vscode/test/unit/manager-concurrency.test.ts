/**
 * IR-07-F01: two Managers sharing one Registry must not lose a coordinator's
 * lifecycle update, recreate a deleted record, write without a Claim, or act on
 * a fenced claim. These tests use the real Manager orchestration with injected
 * OS/transport fakes and the real per-instance Claim backend.
 */

import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { acquireInstanceClaim, InstanceClaim } from "../../src/instance/claim.js";
import type { InstanceRecord } from "../../src/instance/contracts.js";
import { INSTANCE_STATE } from "../../src/instance/contracts.js";
import type { InstanceManagerOptions } from "../../src/instance/manager.js";
import { DshInstanceManager, InstanceUnverifiedError } from "../../src/instance/manager.js";
import { MemorySecrets, makeRecord, matchingFacts, silentLog, tempDirectory } from "./helpers.js";

const extensionPath = path.resolve(__dirname, "../..");
const claimHelperScript = path.join(extensionPath, "resources", "claim-instance.ps1");
const NOW = Date.parse("2026-12-15T12:00:00.000Z");

type AcquireResult = Awaited<ReturnType<typeof acquireInstanceClaim>>;
type PersistResult = {
  record: InstanceRecord;
  saved: boolean;
  reason?: string;
  error?: string;
};

interface ManagerInternals {
  acquireClaim(instanceId: string, waitMs?: number): Promise<AcquireResult>;
  persistReconciledRecord(
    record: InstanceRecord,
    event: string,
    options?: Record<string, unknown>,
  ): Promise<PersistResult>;
  markCleanupPendingBestEffort(
    instanceId: string,
    reason: string,
    fallback?: InstanceRecord | null,
  ): Promise<InstanceRecord | null>;
  heartbeatOnce(): Promise<void>;
}

function internals(manager: DshInstanceManager): ManagerInternals {
  return manager as unknown as ManagerInternals;
}

function managerOptions(
  storage: string,
  secrets: MemorySecrets,
  overrides: Partial<InstanceManagerOptions> = {},
): InstanceManagerOptions {
  return {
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
    now: () => NOW,
    getStopOnExit: () => true,
    isTrusted: () => true,
    getAutoStartCommand: () => "",
    findLauncher: () => ({ command: "/fake/dsh", args: [], label: "fake" }),
    probeDshVersion: async () => "0.2.2-rc.5",
    probeProcess: async () => null,
    probeListener: async () => null,
    spawnProcess: vi.fn(() => {
      throw new Error("must not spawn in this test");
    }) as never,
    claimHelperScript,
    claimWaitMs: 5_000,
    stopGoneTimeoutMs: 20,
    stopGonePollMs: 5,
    pluginDefinitions: [],
    ...overrides,
  } as InstanceManagerOptions;
}

/** A stop attempt whose verified process never reports gone (marks CLEANUP_PENDING). */
function neverGoneProbes(record: InstanceRecord) {
  return {
    probeProcess: async () => matchingFacts(record),
    probeListener: async () => null,
    killProcess: vi.fn(async () => ({ ok: true, exitCode: 0 })),
  };
}

describe("IR-07-F01 claim-protected lifecycle coordination", () => {
  const managers: DshInstanceManager[] = [];
  const directories: string[] = [];

  function track(manager: DshInstanceManager, ...dirs: string[]): DshInstanceManager {
    managers.push(manager);
    directories.push(...dirs);
    return manager;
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

  it("Test A: Manager A's stale merge does not overwrite Manager B's CLEANUP_PENDING update", async () => {
    const storage = tempDirectory("ssn-concurrency-a-");
    const secrets = new MemorySecrets();
    const instanceId = "concurrency-a";
    const seed = makeRecord({
      instanceId,
      workspaceKey: "no-workspace",
      windowId: "window-a",
      windowProcessId: 1111,
      state: INSTANCE_STATE.RUNNING,
      heartbeatAt: "2026-12-15T10:00:00.000Z",
    });
    const managerA = track(
      new DshInstanceManager(managerOptions(storage, secrets, { windowId: "window-a" })),
      storage,
    );
    const probes = neverGoneProbes(seed);
    const managerB = track(
      new DshInstanceManager(
        managerOptions(storage, secrets, {
          windowId: "window-b",
          windowProcessId: 2222,
          ...probes,
        }),
      ),
    );
    managerB.registry.save(seed);

    // Manager A holds an older lifecycle snapshot (RUNNING) but a newer identity
    // fact that must be unioned into B's coordination update.
    const staleMemory = makeRecord({
      instanceId,
      workspaceKey: "no-workspace",
      windowId: "window-a",
      windowProcessId: 1111,
      state: INSTANCE_STATE.RUNNING,
      // Newer identity observation than B's coordination touch at NOW.
      heartbeatAt: "2026-12-15T12:05:00.000Z",
      launcherPid: 7777,
      launcherCommandLine: "cmd /c merged-identity",
    });

    let releaseA = (): void => {};
    let enteredA = (): void => {};
    const gate = new Promise<void>((resolve) => {
      releaseA = resolve;
    });
    const entered = new Promise<void>((resolve) => {
      enteredA = resolve;
    });
    const originalAcquire = internals(managerA).acquireClaim.bind(managerA);
    let gated = false;
    internals(managerA).acquireClaim = async (id, waitMs) => {
      if (!gated) {
        gated = true;
        enteredA();
        await gate;
      }
      return originalAcquire(id, waitMs);
    };

    const mergePromise = internals(managerA).persistReconciledRecord(
      staleMemory,
      "test.manager-a.identity-merge",
    );
    await entered;

    // Manager B acquires the claim and applies its own coordination update.
    const stopped = await managerB.stopRecord(seed, "stop-command", { intent: "command" });
    expect(stopped.killed).toBe(true);
    const afterB = managerB.registry.get(instanceId);
    expect(afterB).toMatchObject({
      state: INSTANCE_STATE.CLEANUP_PENDING,
      cleanupReason: "process-still-alive",
    });
    expect(afterB?.lastStopAttempt).toMatchObject({
      at: expect.any(String),
      action: "kill",
    });
    expect(afterB?.cleanupAt).toEqual(expect.any(String));

    // Manager A resumes and saves its old snapshot under the claim.
    releaseA();
    const merged = await mergePromise;
    expect(merged.saved).toBe(true);

    const finalRecord = managerA.registry.get(instanceId);
    expect(finalRecord).toMatchObject({
      state: INSTANCE_STATE.CLEANUP_PENDING,
      cleanupReason: afterB?.cleanupReason,
      cleanupAt: afterB?.cleanupAt,
      lastStopAttempt: afterB?.lastStopAttempt,
      launcherPid: 7777,
      launcherCommandLine: "cmd /c merged-identity",
    });
    // A stale RUNNING snapshot never regressed the lifecycle state or the
    // coordination fields B persisted.
    expect(finalRecord?.state).not.toBe(INSTANCE_STATE.RUNNING);
  });

  it("Test B: Manager A does not recreate a record Manager B already cleaned up", async () => {
    const storage = tempDirectory("ssn-concurrency-b-");
    const secrets = new MemorySecrets();
    const instanceId = "concurrency-b";
    const seed = makeRecord({
      instanceId,
      workspaceKey: "no-workspace",
      windowId: "window-a",
      windowProcessId: 1111,
      state: INSTANCE_STATE.RUNNING,
    });
    const managerA = track(
      new DshInstanceManager(managerOptions(storage, secrets, { windowId: "window-a" })),
      storage,
    );
    const managerB = track(
      new DshInstanceManager(
        managerOptions(storage, secrets, {
          windowId: "window-b",
          windowProcessId: 2222,
          probeProcess: async () => null,
          probeListener: async () => null,
        }),
      ),
    );
    managerB.registry.save(seed);
    await secrets.store(
      `skillStudio.dshInstance.${instanceId}.launchToken`,
      "http://127.0.0.1:54321/?token=t",
    );
    const staleMemory = makeRecord({
      instanceId,
      workspaceKey: "no-workspace",
      windowId: "window-a",
      windowProcessId: 1111,
      state: INSTANCE_STATE.RUNNING,
      launcherPid: 7777,
      launcherCommandLine: "cmd /c identity-only-in-memory",
    });

    let releaseA = (): void => {};
    let enteredA = (): void => {};
    const gate = new Promise<void>((resolve) => {
      releaseA = resolve;
    });
    const entered = new Promise<void>((resolve) => {
      enteredA = resolve;
    });
    const originalAcquire = internals(managerA).acquireClaim.bind(managerA);
    let gated = false;
    internals(managerA).acquireClaim = async (id, waitMs) => {
      if (!gated) {
        gated = true;
        enteredA();
        await gate;
      }
      return originalAcquire(id, waitMs);
    };

    const mergePromise = internals(managerA).persistReconciledRecord(
      staleMemory,
      "test.manager-a.identity-merge",
    );
    await entered;

    // Manager B proves the process gone, removes the record and forgets the token.
    const stopped = await managerB.stopRecord(seed, "stop-command", { intent: "command" });
    expect(stopped).toMatchObject({ exitConfirmed: true, cleaned: true });
    expect(managerB.registry.get(instanceId)).toBeNull();

    releaseA();
    const merged = await mergePromise;
    expect(merged.saved).toBe(false);
    expect(merged.reason).toBe("record-missing");
    expect(merged.record).toMatchObject({
      instanceId,
      launcherPid: 7777,
      launcherCommandLine: "cmd /c identity-only-in-memory",
    });
    // The deleted record must stay deleted; A keeps only its in-memory identity.
    expect(managerA.registry.get(instanceId)).toBeNull();

    const pending = await internals(managerA).markCleanupPendingBestEffort(
      instanceId,
      "test.no-recreate",
      staleMemory,
    );
    expect(pending).toMatchObject({ instanceId, launcherPid: 7777 });
    expect(managerA.registry.get(instanceId)).toBeNull();
  });

  it("Test C: a failed Claim performs no unprotected write, keeps memory identity and does not start", async () => {
    const storage = tempDirectory("ssn-concurrency-c-");
    const secrets = new MemorySecrets();
    const instanceId = "concurrency-c";
    const seed = makeRecord({
      instanceId,
      workspaceKey: "no-workspace",
      windowId: "window-a",
      windowProcessId: 1111,
      state: INSTANCE_STATE.RUNNING,
    });
    const spawnProcess = vi.fn(() => {
      throw new Error("a second instance must not start while the claim is unavailable");
    });
    const manager = track(
      new DshInstanceManager(
        managerOptions(storage, secrets, {
          windowId: "window-a",
          spawnProcess: spawnProcess as never,
        }),
      ),
      storage,
    );
    manager.registry.save(seed);
    const staleMemory = makeRecord({
      instanceId,
      workspaceKey: "no-workspace",
      windowId: "window-a",
      windowProcessId: 1111,
      state: INSTANCE_STATE.RUNNING,
      port: 60000,
      authority: "127.0.0.1:60000",
      launcherPid: 7777,
      launcherCommandLine: "cmd /c retained-memory-identity",
    });
    manager.record = staleMemory;
    internals(manager).acquireClaim = async () => ({ ok: false, reason: "claim-busy" });
    const saveSpy = vi.spyOn(manager.registry, "save");

    await expect(manager.ensureInstance()).rejects.toBeInstanceOf(InstanceUnverifiedError);
    expect(saveSpy).not.toHaveBeenCalled();
    expect(spawnProcess).not.toHaveBeenCalled();
    expect(manager.registry.get(instanceId)).toMatchObject({
      state: INSTANCE_STATE.RUNNING,
      port: 54321,
      authority: "127.0.0.1:54321",
    });
    expect(manager.record).toMatchObject({
      instanceId,
      port: 60000,
      authority: "127.0.0.1:60000",
      launcherPid: 7777,
      launcherCommandLine: "cmd /c retained-memory-identity",
    });

    const pending = await internals(manager).markCleanupPendingBestEffort(
      instanceId,
      "test.claim-failure",
      staleMemory,
    );
    expect(saveSpy).not.toHaveBeenCalled();
    expect(pending).toMatchObject({
      instanceId,
      port: 60000,
      authority: "127.0.0.1:60000",
      launcherPid: 7777,
    });
    expect(manager.record).toMatchObject({ port: 60000, launcherPid: 7777 });
  });

  it("Test C (fresh start): a claim failure before the launch intent never spawns", async () => {
    const storage = tempDirectory("ssn-concurrency-c2-");
    const secrets = new MemorySecrets();
    const spawnProcess = vi.fn(() => {
      throw new Error("a claim-blocked start must not spawn");
    });
    const manager = track(
      new DshInstanceManager(
        managerOptions(storage, secrets, { spawnProcess: spawnProcess as never }),
      ),
      storage,
    );
    internals(manager).acquireClaim = async () => ({ ok: false, reason: "claim-busy" });

    await expect(manager.ensureInstance()).rejects.toThrow(/coordination claim/);
    expect(spawnProcess).not.toHaveBeenCalled();
    expect(manager.registry.list()).toHaveLength(0);
    expect(manager.record).toBeNull();
  });

  it("Test D: normal competing updates keep lifecycle, ownership and the newest identity", async () => {
    const storage = tempDirectory("ssn-concurrency-d-");
    const secrets = new MemorySecrets();
    const instanceId = "concurrency-d";
    const seed = makeRecord({
      instanceId,
      workspaceKey: "no-workspace",
      windowId: "window-a",
      windowProcessId: 1111,
      state: INSTANCE_STATE.RUNNING,
      heartbeatAt: "2026-12-15T10:00:00.000Z",
    });
    const managerA = track(
      new DshInstanceManager(
        managerOptions(storage, secrets, {
          windowId: "window-a",
          windowProcessId: 1111,
        }),
      ),
      storage,
    );
    const probes = neverGoneProbes(seed);
    const managerB = track(
      new DshInstanceManager(
        managerOptions(storage, secrets, {
          windowId: "window-b",
          windowProcessId: 2222,
          probeAlive: async (pid) => pid !== 1111,
          probeProcess: probes.probeProcess,
          probeListener: probes.probeListener,
          killProcess: probes.killProcess,
          redeemLaunchToken: async (_url, authority) => ({
            authority,
            port: Number(authority.split(":")[1]),
            cookie: "dsh-auth=1",
          }),
        }),
      ),
    );
    managerB.registry.save(seed);
    await secrets.store(
      `skillStudio.dshInstance.${instanceId}.launchToken`,
      "http://127.0.0.1:54321/?token=t",
    );

    const adopted = await managerB.adopt();
    expect(adopted).toMatchObject({ status: "adopted", instanceId });
    expect(managerB.registry.get(instanceId)).toMatchObject({
      state: INSTANCE_STATE.RUNNING,
      windowId: "window-b",
      windowProcessId: 2222,
    });

    // A still has the old window/identity snapshot; its fresh-read merge must not
    // overwrite B's window ownership and must keep A's newer identity fact.
    const staleMemory = makeRecord({
      instanceId,
      workspaceKey: "no-workspace",
      windowId: "window-a",
      windowProcessId: 1111,
      state: INSTANCE_STATE.RUNNING,
      heartbeatAt: "2026-12-15T10:00:00.000Z",
      launcherPid: 900,
      launcherCommandLine: "cmd /c newest-identity",
    });
    managerA.record = staleMemory;
    const firstMerge = await internals(managerA).persistReconciledRecord(
      staleMemory,
      "test.manager-a.identity-merge",
    );
    expect(firstMerge.saved).toBe(true);
    expect(managerA.registry.get(instanceId)).toMatchObject({
      state: INSTANCE_STATE.RUNNING,
      windowId: "window-b",
      windowProcessId: 2222,
      launcherCommandLine: "cmd /c newest-identity",
      launcherPid: 900,
    });

    // B's verified-but-unconfirmed stop moves the lifecycle to CLEANUP_PENDING.
    const stopped = await managerB.stopRecord(seed, "stop-command", { intent: "command" });
    expect(stopped.killed).toBe(true);
    const pending = managerB.registry.get(instanceId);
    expect(pending).toMatchObject({ state: INSTANCE_STATE.CLEANUP_PENDING });
    expect(pending?.lastStopAttempt).toMatchObject({ action: "kill" });

    // A's stale merge and heartbeat both see the fresh CLEANUP_PENDING state and
    // must not regress it to RUNNING.
    const secondMerge = await internals(managerA).persistReconciledRecord(
      staleMemory,
      "test.manager-a.identity-merge",
    );
    expect(secondMerge.saved).toBe(true);
    expect(managerA.registry.get(instanceId)).toMatchObject({
      state: INSTANCE_STATE.CLEANUP_PENDING,
      lastStopAttempt: pending?.lastStopAttempt,
      windowId: "window-b",
      windowProcessId: 2222,
      launcherCommandLine: "cmd /c newest-identity",
    });
    const saveSpy = vi.spyOn(managerA.registry, "save");
    await internals(managerA).heartbeatOnce();
    expect(saveSpy).not.toHaveBeenCalled();
    expect(managerA.registry.get(instanceId)?.state).toBe(INSTANCE_STATE.CLEANUP_PENDING);
  });

  it("Test D (fencing): a lost claim performs no kill and no record write", async () => {
    const storage = tempDirectory("ssn-concurrency-fence-");
    const secrets = new MemorySecrets();
    const instanceId = "concurrency-fence";
    const seed = makeRecord({
      instanceId,
      workspaceKey: "no-workspace",
      windowId: "window-a",
      windowProcessId: 1111,
      state: INSTANCE_STATE.RUNNING,
      heartbeatAt: "2026-12-15T10:00:00.000Z",
    });
    const killProcess = vi.fn(async () => ({ ok: true, exitCode: 0 }));
    const leaseFile = path.join(storage, "dsh-instances", `${instanceId}.claim`);
    const manager = track(
      new DshInstanceManager(
        managerOptions(storage, secrets, {
          windowId: "window-a",
          windowProcessId: 1111,
          killProcess,
          probeProcess: async () => {
            // The claim is lost after acquisition but before any destructive step.
            fs.rmSync(leaseFile, { force: true });
            return matchingFacts(seed);
          },
          probeListener: async () => null,
        }),
      ),
      storage,
    );
    manager.registry.save(seed);
    const saveSpy = vi.spyOn(manager.registry, "save");

    // A lease-backend claim handle whose lease file disappears mid-stop (the
    // cross-platform equivalent of a lost kernel-mutex helper).
    const fakeClaim: InstanceClaim = {
      backend: "lease",
      instanceId,
      directory: manager.registry.directory,
      kind: "host",
      name: leaseFile,
      claimId: `${instanceId}:fenced`,
      file: leaseFile,
      held: true,
    };
    fs.writeFileSync(
      leaseFile,
      `${JSON.stringify({ claimId: fakeClaim.claimId, leaseUntil: Date.now() + 60_000 })}\n`,
      "utf8",
    );
    internals(manager).acquireClaim = async () => ({
      ok: true,
      claim: fakeClaim,
      reentrant: false,
    });

    const result = await manager.stopRecord(seed, "stop-command", { intent: "command" });
    expect(result).toMatchObject({ killed: false, exitConfirmed: false });
    expect(killProcess).not.toHaveBeenCalled();
    expect(saveSpy).not.toHaveBeenCalled();
    expect(manager.registry.get(instanceId)).toMatchObject({
      state: INSTANCE_STATE.RUNNING,
      heartbeatAt: seed.heartbeatAt,
    });
    expect(manager.registry.get(instanceId)?.lastStopAttempt).toBeUndefined();
  });
});

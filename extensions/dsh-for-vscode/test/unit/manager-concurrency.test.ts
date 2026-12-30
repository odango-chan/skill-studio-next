/**
 * IR-07-F01: two Managers sharing one Registry must not lose a coordinator's
 * lifecycle update, recreate a deleted record, write without a Claim, or act on
 * a fenced claim. These tests use the real Manager orchestration with injected
 * OS/transport fakes and the real per-instance Claim backend.
 */

import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { InstanceClaim } from "../../src/instance/claim.js";
import { acquireInstanceClaim, releaseInstanceClaim } from "../../src/instance/claim.js";
import type { InstanceRecord } from "../../src/instance/contracts.js";
import { INSTANCE_STATE } from "../../src/instance/contracts.js";
import type { InstanceManagerOptions } from "../../src/instance/manager.js";
import { DshInstanceManager, InstanceUnverifiedError } from "../../src/instance/manager.js";
import { MemorySecrets, makeRecord, matchingFacts, silentLog, tempDirectory } from "./helpers.js";

const extensionPath = path.resolve(__dirname, "../..");
const claimHelperScript = path.join(extensionPath, "resources", "windows-host.exe");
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
  writeLaunchDecision(id: string, attempt: { attemptId: string; lifecycleEpoch: number }): boolean;
  hasCancelRequest(id: string, attempt: string): boolean;
  signalStopToOwnedRecords(
    reason: string,
  ): Promise<{ requiresLifecycleStop: boolean; preLaunchIds: string[] }>;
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
    probeDshVersion: async () => "0.4.0-rc.1",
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

  it.each([
    ["EBUSY", 1, 2, true],
    ["EPERM", 5, 3, false],
    ["EACCES", 1, 1, false],
    ["ENOSPC", 1, 1, false],
  ] as const)(
    "preserves cancellation across a post-decision %s on Windows",
    async (code, failures, attempts, persisted) => {
      const storage = tempDirectory("ssn-stop-decision-");
      const manager = track(
        new DshInstanceManager(managerOptions(storage, new MemorySecrets(), { platform: "win32" })),
        storage,
      );
      const record = makeRecord({
        state: INSTANCE_STATE.STARTING,
        pid: 0,
        processCreationTime: null,
        executablePath: null,
        service: null,
        launcherPid: null,
        authority: null,
        port: 0,
        launchAttemptId: "attempt-a",
        lifecycleEpoch: 1,
      });
      manager.registry.save(record);
      const control = internals(manager);
      expect(
        control.writeLaunchDecision(record.instanceId, {
          attemptId: "attempt-a",
          lifecycleEpoch: 1,
        }),
      ).toBe(true);
      const save = manager.registry.save.bind(manager.registry);
      let calls = 0;
      const spy = vi.spyOn(manager.registry, "save").mockImplementation((next) => {
        if (++calls <= failures) {
          // A replaced attempt invalidates the retry, even for a transient error.
          if (code === "EACCES")
            save({ ...record, launchAttemptId: "attempt-b", lifecycleEpoch: 2 });
          throw Object.assign(new Error("interrupted atomic replace"), { code });
        }
        return save(next);
      });
      const signal = await control.signalStopToOwnedRecords("stop-command");
      expect(signal.requiresLifecycleStop).toBe(true);
      expect(signal.preLaunchIds).toEqual([]);
      expect(control.hasCancelRequest(record.instanceId, "attempt-a")).toBe(true);
      expect(control.hasCancelRequest(record.instanceId, "attempt-b")).toBe(false);
      expect(spy).toHaveBeenCalledTimes(attempts);
      if (code === "EACCES")
        expect(manager.registry.get(record.instanceId)?.launchAttemptId).toBe("attempt-b");
      expect(manager.registry.get(record.instanceId)?.state).toBe(
        persisted ? INSTANCE_STATE.STOPPING : INSTANCE_STATE.STARTING,
      );
    },
  );

  it.each([
    ["recycled PID", "supervisor-old", "2026-12-15T11:00:00.0000000Z", true],
    ["same process", "supervisor-old", "2026-12-15T10:00:00.0000000Z", false],
    ["unknown process", "supervisor-old", null, false],
    ["different owner session", "supervisor-other", "2026-12-15T11:00:00.0000000Z", false],
    ["invalid timestamp", "supervisor-old", "bad", false],
  ] as const)(
    "handles a previous Windows supervisor with %s",
    async (_, session, creationTime, canRecover) => {
      const storage = tempDirectory("ssn-tree-restart-");
      const record = makeRecord({
        windowIdentitySource: "shared-host-supervisor",
        windowSessionId: session,
        windowProcessId: 2222,
      });
      const killProcess = vi.fn(async () => ({ ok: true, exitCode: 0 }));
      const probeProcess = vi.fn(async (pid: number) => {
        if (pid !== 2222) return null; // The old service exited with the tree.
        if (!creationTime) throw new Error("access denied");
        return { pid, creationTime, executablePath: "other.exe" };
      });
      const manager = track(
        new DshInstanceManager(
          managerOptions(storage, new MemorySecrets(), {
            platform: "win32",
            previousWindowOwner: {
              sessionId: "supervisor-old",
              pid: 2222,
              creationTime: "2026-12-15T10:00:00.0000000Z",
            },
            probeAlive: async () => true,
            probeProcess,
            killProcess,
          }),
        ),
        storage,
      );
      manager.registry.save(record);
      const outcome = await manager.stop("stale-supervisor");
      expect(outcome.exitConfirmed).toBe(canRecover);
      expect(manager.registry.get(record.instanceId) === null).toBe(canRecover);
      if (!canRecover) expect(outcome.reason).toBe("owner-alive");
      if (session !== "supervisor-old") expect(probeProcess).not.toHaveBeenCalled();
      expect(killProcess).not.toHaveBeenCalled();
    },
  );

  it.each(["unchanged", "deleted", "superseded", "released"] as const)(
    "rechecks the claim and original record after a Windows merge collision (%s)",
    async (duringRetry) => {
      const storage = tempDirectory("ssn-merge-retry-");
      const manager = track(
        new DshInstanceManager(managerOptions(storage, new MemorySecrets(), { platform: "win32" })),
        storage,
      );
      const stale = makeRecord({ launcherPid: 7777, heartbeatAt: "2026-12-15T12:05:00.000Z" });
      const latest = makeRecord({
        instanceId: stale.instanceId,
        state: INSTANCE_STATE.CLEANUP_PENDING,
        cleanupReason: "process-still-alive",
        lifecycleEpoch: 1,
      });
      manager.registry.save(latest);
      const control = internals(manager);
      const acquired = await control.acquireClaim(latest.instanceId);
      if (!acquired.ok) throw new Error(acquired.reason);
      const save = manager.registry.save.bind(manager.registry);
      const spy = vi.spyOn(manager.registry, "save").mockImplementationOnce(() => {
        if (duringRetry === "deleted") manager.registry.remove(latest.instanceId);
        if (duringRetry === "superseded") save({ ...latest, lifecycleEpoch: 2 });
        if (duringRetry === "released") acquired.claim.held = false;
        throw Object.assign(new Error("atomic replace denied"), { code: "EPERM" });
      });
      try {
        const outcome = await control.persistReconciledRecord(stale, "test.merge", {
          claim: acquired.claim,
          claimAlreadyHeld: true,
        });
        expect(outcome.saved).toBe(duringRetry === "unchanged");
        expect(spy).toHaveBeenCalledTimes(duringRetry === "unchanged" ? 2 : 1);
        const result = manager.registry.get(latest.instanceId);
        if (duringRetry === "deleted") expect(result).toBeNull();
        else
          expect(result).toMatchObject({
            state: INSTANCE_STATE.CLEANUP_PENDING,
            cleanupReason: "process-still-alive",
            lifecycleEpoch: duringRetry === "superseded" ? 2 : 1,
            launcherPid: duringRetry === "unchanged" ? 7777 : latest.launcherPid,
          });
      } finally {
        acquired.claim.held = true;
        await releaseInstanceClaim(acquired.claim);
      }
    },
  );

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
          probeAlive: async () => false,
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
          probeAlive: async () => false,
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
      windowId: "window-b",
      windowProcessId: 1111,
      state: INSTANCE_STATE.RUNNING,
      heartbeatAt: "2026-12-15T10:00:00.000Z",
    });
    const managerA = track(
      new DshInstanceManager(
        managerOptions(storage, secrets, {
          windowId: "window-b",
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
      windowId: "window-b",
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

  it("F03: two Extension Hosts of one logical window cannot both adopt the same instance", async () => {
    const storage = tempDirectory("ssn-f03-same-window-");
    const secrets = new MemorySecrets();
    const instanceId = "f03-same-window-race";
    const seed = makeRecord({
      instanceId,
      workspaceKey: "no-workspace",
      windowId: "window-a",
      windowProcessId: 1111,
      state: INSTANCE_STATE.RUNNING,
      heartbeatAt: "2026-12-15T10:00:00.000Z",
    });
    const redeem = async (_url: string, authority: string) => ({
      authority,
      port: Number(authority.split(":")[1]),
      cookie: "dsh-auth=1",
    });
    const spawnProcess = vi.fn(() => {
      throw new Error("F03 must not start an instance during adopt");
    });
    const killProcess = vi.fn(async () => ({ ok: true, exitCode: 0 }));
    const probeProcess = async (pid: number) => (pid === seed.pid ? matchingFacts(seed) : null);
    const probeAlive = async (pid: number) => pid === 2222 || pid === 3333;
    const managerA = track(
      new DshInstanceManager(
        managerOptions(storage, secrets, {
          windowId: "window-a",
          windowProcessId: 2222,
          probeAlive,
          probeProcess,
          probeListener: async () => null,
          redeemLaunchToken: redeem,
          spawnProcess: spawnProcess as never,
          killProcess: killProcess as never,
        }),
      ),
      storage,
    );
    const managerB = track(
      new DshInstanceManager(
        managerOptions(storage, secrets, {
          windowId: "window-a",
          windowProcessId: 3333,
          probeAlive,
          probeProcess,
          probeListener: async () => null,
          redeemLaunchToken: redeem,
          spawnProcess: spawnProcess as never,
          killProcess: killProcess as never,
        }),
      ),
    );
    managerA.registry.save(seed);
    await secrets.store(
      `skillStudio.dshInstance.${instanceId}.launchToken`,
      "http://127.0.0.1:54321/?token=t",
    );

    // Both hosts believe the record is theirs (same stable window id) and race
    // for adoption. The per-window lifecycle claim serializes them, and the
    // winner's live Extension Host PID prevents the loser from taking it over.
    const results = await Promise.all([managerA.adopt(), managerB.adopt()]);
    const adopted = results.filter((result) => result.status === "adopted");
    const none = results.filter((result) => result.status === "none");
    expect(adopted).toHaveLength(1);
    expect(none).toHaveLength(1);
    const record = managerA.registry.get(instanceId);
    expect(record).toMatchObject({ state: INSTANCE_STATE.RUNNING, windowId: "window-a" });
    expect([2222, 3333]).toContain(record?.windowProcessId);
    const winners = [managerA, managerB].filter((manager) => manager.ownsHost);
    expect(winners).toHaveLength(1);
    expect(managerA.registry.get(instanceId)?.windowProcessId).toBe(
      winners[0]?.record?.windowProcessId,
    );
    expect(killProcess).not.toHaveBeenCalled();
    expect(spawnProcess).not.toHaveBeenCalled();
    expect(secrets.values.has(`skillStudio.dshInstance.${instanceId}.launchToken`)).toBe(true);
  });

  it("F03: UNKNOWN owner liveness keeps the stale record and never adopts it", async () => {
    const storage = tempDirectory("ssn-f03-unknown-");
    const secrets = new MemorySecrets();
    const instanceId = "f03-adopt-unknown";
    const seed = makeRecord({
      instanceId,
      workspaceKey: "no-workspace",
      windowId: "window-a",
      windowProcessId: 1111,
      state: INSTANCE_STATE.RUNNING,
      heartbeatAt: "2026-12-15T10:00:00.000Z",
    });
    const spawnProcess = vi.fn(() => {
      throw new Error("F03 must not start an instance when liveness is UNKNOWN");
    });
    const killProcess = vi.fn(async () => ({ ok: true, exitCode: 0 }));
    const manager = track(
      new DshInstanceManager(
        managerOptions(storage, secrets, {
          windowId: "window-a",
          windowProcessId: 3333,
          probeAlive: async () => null,
          probeProcess: async () => matchingFacts(seed),
          probeListener: async () => null,
          redeemLaunchToken: async (_url, authority) => ({
            authority,
            port: Number(authority.split(":")[1]),
            cookie: "dsh-auth=1",
          }),
          spawnProcess: spawnProcess as never,
          killProcess: killProcess as never,
        }),
      ),
      storage,
    );
    manager.registry.save(seed);
    await secrets.store(
      `skillStudio.dshInstance.${instanceId}.launchToken`,
      "http://127.0.0.1:54321/?token=t",
    );

    const adopted = await manager.adopt();
    expect(adopted.status).toBe("none");
    expect(manager.registry.get(instanceId)).toMatchObject({
      windowId: "window-a",
      windowProcessId: 1111,
      state: INSTANCE_STATE.RUNNING,
    });
    expect(manager.record).toBeNull();
    expect(killProcess).not.toHaveBeenCalled();
    expect(spawnProcess).not.toHaveBeenCalled();
  });

  it("F03: the same window's own record is still restorable after an Extension Host reload", async () => {
    const storage = tempDirectory("ssn-f03-reload-");
    const secrets = new MemorySecrets();
    const instanceId = "f03-reload-own";
    const seed = makeRecord({
      instanceId,
      workspaceKey: "no-workspace",
      windowId: "window-a",
      windowProcessId: 1111,
      state: INSTANCE_STATE.RUNNING,
    });
    const probeAlive = vi.fn(async () => {
      throw new Error("the same window's reload must not need a window-PID probe");
    });
    const spawnProcess = vi.fn(() => {
      throw new Error("reload adoption must not start an instance");
    });
    const manager = track(
      new DshInstanceManager(
        managerOptions(storage, secrets, {
          windowId: "window-a",
          windowProcessId: 1111,
          probeAlive,
          probeProcess: async () => matchingFacts(seed),
          probeListener: async () => null,
          redeemLaunchToken: async (_url, authority) => ({
            authority,
            port: Number(authority.split(":")[1]),
            cookie: "dsh-auth=1",
          }),
          spawnProcess: spawnProcess as never,
        }),
      ),
      storage,
    );
    manager.registry.save(seed);
    await secrets.store(
      `skillStudio.dshInstance.${instanceId}.launchToken`,
      "http://127.0.0.1:54321/?token=t",
    );

    const adopted = await manager.adopt();
    expect(adopted).toMatchObject({ status: "adopted", instanceId });
    expect(probeAlive).not.toHaveBeenCalled();
    expect(manager.registry.get(instanceId)).toMatchObject({
      windowId: "window-a",
      windowProcessId: 1111,
      state: INSTANCE_STATE.RUNNING,
    });
    expect(spawnProcess).not.toHaveBeenCalled();
  });

  it("F03: a record deleted while this window waits for the claim is not restored", async () => {
    const storage = tempDirectory("ssn-f03-deleted-");
    const secrets = new MemorySecrets();
    const instanceId = "f03-deleted-under-claim";
    const seed = makeRecord({
      instanceId,
      workspaceKey: "no-workspace",
      windowId: "window-a",
      windowProcessId: 1111,
      state: INSTANCE_STATE.RUNNING,
      heartbeatAt: "2026-12-15T10:00:00.000Z",
    });
    const spawnProcess = vi.fn(() => {
      throw new Error("a deleted record must not be restored or started");
    });
    const managerC = track(
      new DshInstanceManager(
        managerOptions(storage, secrets, {
          windowId: "window-a",
          windowProcessId: 3333,
          probeAlive: async () => false,
          probeProcess: async () => matchingFacts(seed),
          probeListener: async () => null,
          redeemLaunchToken: async (_url, authority) => ({
            authority,
            port: Number(authority.split(":")[1]),
            cookie: "dsh-auth=1",
          }),
          spawnProcess: spawnProcess as never,
        }),
      ),
      storage,
    );
    managerC.registry.save(seed);
    await secrets.store(
      `skillStudio.dshInstance.${instanceId}.launchToken`,
      "http://127.0.0.1:54321/?token=t",
    );
    // Another coordinator holds the per-instance claim before this host starts
    // its adoption wait. The record is deleted while the host is blocked on the
    // claim, so its post-claim fresh read must observe "no record".
    const held = await acquireInstanceClaim({
      directory: managerC.registry.directory,
      instanceId,
      waitMs: 5000,
      helperScript: claimHelperScript,
      log: silentLog,
    });
    expect(held.ok).toBe(true);
    if (!held.ok) return;
    let claimAttempted = (): void => {};
    const attempted = new Promise<void>((resolve) => {
      claimAttempted = resolve;
    });
    const internalsC = managerC as unknown as {
      acquireClaim(
        instanceId: string,
        waitMs?: number,
        nestedIn?: InstanceClaim,
      ): Promise<Awaited<ReturnType<typeof acquireInstanceClaim>>>;
    };
    const originalAcquire = internalsC.acquireClaim.bind(managerC);
    internalsC.acquireClaim = async (id, waitMs, nestedIn) => {
      if (id === instanceId && !nestedIn) claimAttempted();
      return originalAcquire(id, waitMs, nestedIn);
    };
    const cAdopt = managerC.adopt();
    await attempted;
    managerC.registry.remove(instanceId);
    await releaseInstanceClaim(held.claim, { log: silentLog });
    const adopted = await cAdopt;

    expect(adopted.status).toBe("none");
    expect(managerC.registry.get(instanceId)).toBeNull();
    expect(managerC.record).toBeNull();
    expect(spawnProcess).not.toHaveBeenCalled();
  });

  it("F04: two independent same-process lifecycle operations serialize on the real claim", async () => {
    const storage = tempDirectory("ssn-f04-same-process-");
    const secrets = new MemorySecrets();
    const instanceId = "f04-same-process";
    const seed = makeRecord({
      instanceId,
      workspaceKey: "no-workspace",
      windowId: "window-a",
      windowProcessId: 1111,
      state: INSTANCE_STATE.RUNNING,
    });
    const killed = { value: false };
    const facts = (pid: number) => (pid === seed.pid && !killed.value ? matchingFacts(seed) : null);
    const killProcess = vi.fn(async () => {
      killed.value = true;
      return { ok: true, exitCode: 0 };
    });
    let releaseA = (): void => {};
    let enteredA = (): void => {};
    const gate = new Promise<void>((resolve) => {
      releaseA = resolve;
    });
    const entered = new Promise<void>((resolve) => {
      enteredA = resolve;
    });
    let gated = false;
    const managerA = track(
      new DshInstanceManager(
        managerOptions(storage, secrets, {
          windowId: "window-a",
          windowProcessId: 1111,
          probeProcess: async (pid) => {
            if (!gated) {
              gated = true;
              enteredA();
              await gate;
            }
            return facts(pid);
          },
          probeListener: async () => null,
          killProcess: killProcess as never,
        }),
      ),
      storage,
    );
    const managerB = track(
      new DshInstanceManager(
        managerOptions(storage, secrets, {
          windowId: "window-b",
          windowProcessId: 2222,
          probeProcess: async (pid) => facts(pid),
          probeListener: async () => null,
          killProcess: killProcess as never,
        }),
      ),
    );
    managerA.registry.save(seed);
    await secrets.store(
      `skillStudio.dshInstance.${instanceId}.launchToken`,
      "http://127.0.0.1:54321/?token=t",
    );

    // A holds the real claim while its identity probe is paused. B is an
    // independent async task in the same process and must wait for A to release.
    const stopA = managerA.stopRecord(seed, "stop-command", { intent: "command" });
    await entered;
    const startedB = Date.now();
    const stopB = managerB.stopRecord(seed, "stop-command", { intent: "command" });
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(killProcess).not.toHaveBeenCalled();
    releaseA();
    const [resultA, resultB] = await Promise.all([stopA, stopB]);
    const waitedB = Date.now() - startedB;

    expect(killProcess).toHaveBeenCalledTimes(1);
    expect(waitedB).toBeGreaterThanOrEqual(200);
    expect(resultA).toMatchObject({ killed: true, exitConfirmed: true, cleaned: true });
    expect(resultB.action).toBe("leave");
    expect(managerA.registry.get(instanceId)).toBeNull();
  });
});

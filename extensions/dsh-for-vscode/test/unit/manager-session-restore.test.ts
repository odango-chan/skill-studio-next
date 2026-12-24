import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { InstanceRecord } from "../../src/instance/contracts.js";
import { INSTANCE_STATE } from "../../src/instance/contracts.js";
import type { InstanceManagerOptions } from "../../src/instance/manager.js";
import { DshInstanceManager } from "../../src/instance/manager.js";
import { MemorySecrets, makeRecord, matchingFacts, silentLog, tempDirectory } from "./helpers.js";

const extensionPath = path.resolve(__dirname, "../..");

const cleanups: Array<() => Promise<void> | void> = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

function createManager(
  storage: string,
  secrets: MemorySecrets,
  overrides: Partial<InstanceManagerOptions> = {},
): DshInstanceManager {
  const manager = new DshInstanceManager({
    extensionPath,
    globalStoragePath: storage,
    windowId: "stable-window-a",
    windowSessionId: "renderer-session-1",
    windowIdentitySource: "vscode-log-uri",
    windowProcessId: 2222,
    workspaceFolders: [],
    getActiveWorkspaceRoot: () => null,
    extensionVersion: "0.1.0",
    secretStore: secrets,
    log: silentLog,
    platform: "win32",
    getStopOnExit: () => true,
    isTrusted: () => true,
    getAutoStartCommand: () => "",
    probeDshVersion: async () => "0.2.2-rc.5",
    claimHelperScript: path.join(extensionPath, "resources", "claim-instance.ps1"),
    ...overrides,
  } as InstanceManagerOptions);
  cleanups.push(async () => {
    try {
      manager.record = null;
      await manager.dispose();
    } catch {
      // best-effort cleanup
    }
  });
  return manager;
}

function adoptionProbes(record: InstanceRecord, ownerAlive: boolean | null = false) {
  return {
    probeAlive: vi.fn(async () => ownerAlive),
    probeProcess: async () => matchingFacts(record),
    probeListener: async () => ({
      pid: record.pid,
      creationTime: record.processCreationTime ?? "",
      executablePath: record.executablePath ?? "",
      commandLine: record.serviceCommandLine ?? "",
    }),
    redeemLaunchToken: async (_launchUrl: string, authority: string) => ({
      authority,
      port: record.port,
      cookie: "dsh-auth=1",
    }),
  };
}

async function seed(
  secrets: MemorySecrets,
  manager: DshInstanceManager,
  record: InstanceRecord,
): Promise<void> {
  manager.registry.save(record);
  await secrets.store(
    `skillStudio.dshInstance.${record.instanceId}.launchToken`,
    `http://127.0.0.1:${record.port}/?token=t`,
  );
}

function writeSession(record: InstanceRecord, sessionId: string): void {
  const directory = path.join(record.dshHome, "sessions", "--project--", sessionId);
  fs.mkdirSync(directory, { recursive: true });
  fs.writeFileSync(path.join(directory, "session.v4.jsonl.zstd"), "fixture");
}

describe("logical window adoption and Session persistence", () => {
  it("adopts this window's record, rewrites a legacy renderer-session window id and keeps the observed Session", async () => {
    const storage = tempDirectory("ssn-window-migrate-");
    const secrets = new MemorySecrets();
    const record = makeRecord({
      instanceId: "legacy-window-record",
      windowId: "renderer-session-1",
      windowProcessId: 1111,
      workspaceKey: "old-workspace-key",
      activeSessionId: "session-existing",
      state: INSTANCE_STATE.RUNNING,
    });
    writeSession(record, "session-existing");
    const probes = adoptionProbes(record);
    const redeemLaunchToken = vi.fn(probes.redeemLaunchToken);
    const manager = createManager(storage, secrets, {
      windowId: "stable-window-a",
      windowSessionId: "renderer-session-1",
      legacyWindowId: "renderer-session-1",
      windowIdentitySource: "vscode-log-uri",
      ...probes,
      redeemLaunchToken,
    });

    await seed(secrets, manager, record);
    const adopted = await manager.adopt();
    expect(adopted).toMatchObject({ status: "adopted", instanceId: record.instanceId });
    expect(manager.getRecentlyAuthenticatedInstance()).toMatchObject({
      instanceId: record.instanceId,
      authority: record.authority,
      started: false,
    });
    await expect(manager.authenticate()).resolves.toMatchObject({
      authority: record.authority,
      port: record.port,
      cookie: "dsh-auth=1",
    });
    expect(redeemLaunchToken).toHaveBeenCalledTimes(1);
    const persisted = manager.registry.get(record.instanceId);
    expect(persisted).toMatchObject({
      windowId: "stable-window-a",
      windowSessionId: "renderer-session-1",
      windowIdentitySource: "vscode-log-uri",
      windowProcessId: 2222,
      activeSessionId: "session-existing",
      state: INSTANCE_STATE.RUNNING,
    });
    expect(manager.restorableSession()).toEqual({
      sessionId: "session-existing",
      reason: null,
    });
  });

  it("fails closed when a legacy renderer-session id does not match the current session", async () => {
    const storage = tempDirectory("ssn-window-legacy-mismatch-");
    const secrets = new MemorySecrets();
    const record = makeRecord({
      instanceId: "legacy-other-renderer",
      windowId: "renderer-session-old",
      windowProcessId: 1111,
    });
    const probes = adoptionProbes(record);
    const manager = createManager(storage, secrets, {
      windowId: "stable-window-a",
      windowSessionId: "renderer-session-new",
      legacyWindowId: "renderer-session-new",
      ...probes,
    });

    await seed(secrets, manager, record);
    const adopted = await manager.adopt();
    expect(adopted.status).toBe("none");
    expect(manager.registry.get(record.instanceId)).toMatchObject({
      windowId: "renderer-session-old",
      windowProcessId: 1111,
    });
    expect(probes.probeAlive).not.toHaveBeenCalled();
  });

  it("never adopts another logical window's record, even with a dead owner PID", async () => {
    const storage = tempDirectory("ssn-window-foreign-");
    const secrets = new MemorySecrets();
    const record = makeRecord({
      instanceId: "foreign-window-record",
      windowId: "other-stable-window",
      windowProcessId: 1111,
    });
    const probes = adoptionProbes(record);
    const manager = createManager(storage, secrets, {
      windowId: "stable-window-a",
      windowSessionId: "renderer-session-1",
      legacyWindowId: "renderer-session-1",
      ...probes,
    });

    await seed(secrets, manager, record);
    const adopted = await manager.adopt();
    expect(adopted.status).toBe("none");
    expect(manager.registry.get(record.instanceId)).toMatchObject({
      windowId: "other-stable-window",
      windowProcessId: 1111,
    });
    expect(probes.probeAlive).not.toHaveBeenCalled();
  });

  it("adopts a running same-window instance without waiting for the old Extension Host PID probe", async () => {
    const storage = tempDirectory("ssn-window-owner-alive-");
    const secrets = new MemorySecrets();
    const record = makeRecord({
      instanceId: "live-owner-record",
      windowId: "stable-window-a",
      windowProcessId: 1111,
      state: INSTANCE_STATE.RUNNING,
    });
    const probes = adoptionProbes(record, true);
    const manager = createManager(storage, secrets, {
      windowId: "stable-window-a",
      windowProcessId: 2222,
      ...probes,
    });

    await seed(secrets, manager, record);
    const adopted = await manager.adopt();
    expect(adopted).toMatchObject({ status: "adopted", instanceId: record.instanceId });
    expect(probes.probeAlive).not.toHaveBeenCalled();
    expect(manager.registry.get(record.instanceId)).toMatchObject({
      windowId: "stable-window-a",
      windowProcessId: 2222,
      state: INSTANCE_STATE.RUNNING,
    });
  });

  it("keeps the old-host liveness check for an interrupted launch", async () => {
    const storage = tempDirectory("ssn-window-unfinished-start-");
    const secrets = new MemorySecrets();
    const record = makeRecord({
      instanceId: "unfinished-start-record",
      windowId: "stable-window-a",
      windowProcessId: 1111,
      state: INSTANCE_STATE.STARTING,
    });
    const probes = adoptionProbes(record, true);
    const manager = createManager(storage, secrets, {
      windowId: "stable-window-a",
      windowProcessId: 2222,
      ...probes,
    });

    await seed(secrets, manager, record);
    const adopted = await manager.adopt();
    expect(adopted.status).toBe("none");
    expect(probes.probeAlive).toHaveBeenCalledWith(1111);
    expect(manager.registry.get(record.instanceId)).toMatchObject({
      state: INSTANCE_STATE.STARTING,
      windowProcessId: 1111,
    });
  });

  it("persists the observed Session and reports concrete reasons when it cannot be restored", async () => {
    const storage = tempDirectory("ssn-session-remember-");
    const secrets = new MemorySecrets();
    const record = makeRecord({
      instanceId: "session-record",
      windowId: "stable-window-a",
      windowProcessId: 2222,
    });
    const manager = createManager(storage, secrets, {
      windowId: "stable-window-a",
      windowProcessId: 2222,
    });
    manager.registry.save(record);
    manager.record = record;

    expect(manager.restorableSession()).toEqual({
      sessionId: null,
      reason: "no-observed-session",
    });
    await manager.rememberSession("session-first");
    expect(manager.registry.get(record.instanceId)?.activeSessionId).toBe("session-first");
    expect(manager.restorableSession()).toEqual({
      sessionId: null,
      reason: "session-store-missing",
    });

    writeSession(record, "session-first");
    expect(manager.restorableSession()).toEqual({
      sessionId: "session-first",
      reason: null,
    });

    await manager.rememberSession("../unsafe");
    expect(manager.registry.get(record.instanceId)?.activeSessionId).toBe("session-first");

    fs.rmSync(path.join(record.dshHome, "sessions"), { recursive: true, force: true });
    expect(manager.restorableSession()).toEqual({
      sessionId: null,
      reason: "session-store-missing",
    });
  });
});

describe("stale same-window Extension Host cannot control the successor's instance", () => {
  it("refuses Stop when the fresh record is owned by another live host", async () => {
    const storage = tempDirectory("ssn-stop-owner-alive-");
    const secrets = new MemorySecrets();
    const record = makeRecord({
      instanceId: "successor-owned",
      windowId: "stable-window-a",
      windowProcessId: 2222,
      state: INSTANCE_STATE.RUNNING,
    });
    const killProcess = vi.fn(async () => ({ ok: true, exitCode: 0 }));
    const probeAlive = vi.fn(async (pid: number) => pid === 2222);
    const manager = createManager(storage, secrets, {
      windowId: "stable-window-a",
      windowProcessId: 3333,
      probeAlive,
      probeProcess: async () => matchingFacts(record),
      probeListener: async () => null,
      killProcess: killProcess as never,
    });
    manager.registry.save(record);

    const stopped = await manager.stop("stop-command");
    expect(stopped).toMatchObject({
      action: "leave",
      reason: "owner-alive",
      killed: false,
      exitConfirmed: false,
    });
    expect(killProcess).not.toHaveBeenCalled();
    expect(manager.registry.get(record.instanceId)).toMatchObject({
      state: INSTANCE_STATE.RUNNING,
      windowId: "stable-window-a",
      windowProcessId: 2222,
    });
    expect(probeAlive).toHaveBeenCalledWith(2222);
  });

  it("refuses a direct janitor/command stopRecord against a live successor", async () => {
    const storage = tempDirectory("ssn-stop-record-owner-alive-");
    const secrets = new MemorySecrets();
    const record = makeRecord({
      instanceId: "successor-owned-direct",
      windowId: "stable-window-a",
      windowProcessId: 2222,
      state: INSTANCE_STATE.RUNNING,
    });
    const killProcess = vi.fn(async () => ({ ok: true, exitCode: 0 }));
    const probeAlive = vi.fn(async (pid: number) => pid === 2222);
    const manager = createManager(storage, secrets, {
      windowId: "stable-window-a",
      windowProcessId: 3333,
      probeAlive,
      probeProcess: async () => matchingFacts(record),
      probeListener: async () => null,
      killProcess: killProcess as never,
    });
    manager.registry.save(record);

    const stopped = await manager.stopRecord(record, "stop-command", { intent: "command" });
    expect(stopped).toMatchObject({
      action: "leave",
      reason: "owner-alive",
      killed: false,
      exitConfirmed: false,
    });
    expect(killProcess).not.toHaveBeenCalled();
    expect(manager.registry.get(record.instanceId)).toMatchObject({
      state: INSTANCE_STATE.RUNNING,
      windowProcessId: 2222,
    });
  });

  it("still stops a provably dead predecessor's instance", async () => {
    const storage = tempDirectory("ssn-stop-dead-predecessor-");
    const secrets = new MemorySecrets();
    const record = makeRecord({
      instanceId: "dead-predecessor",
      windowId: "stable-window-a",
      windowProcessId: 1111,
      state: INSTANCE_STATE.RUNNING,
    });
    let killed = false;
    const killProcess = vi.fn(async () => {
      killed = true;
      return { ok: true, exitCode: 0 };
    });
    const manager = createManager(storage, secrets, {
      windowId: "stable-window-a",
      windowProcessId: 2222,
      probeAlive: async (pid: number) => pid === 2222,
      probeProcess: async () => (killed ? null : matchingFacts(record)),
      probeListener: async () =>
        killed
          ? null
          : {
              pid: record.pid,
              creationTime: record.processCreationTime ?? "",
              executablePath: record.executablePath ?? "",
              commandLine: record.serviceCommandLine ?? "",
            },
      killProcess: killProcess as never,
      stopGoneTimeoutMs: 20,
      stopGonePollMs: 5,
    });
    manager.registry.save(record);

    const stopped = await manager.stop("stop-command");
    expect(killProcess).toHaveBeenCalledWith(record.pid);
    expect(stopped.exitConfirmed).toBe(true);
    expect(manager.registry.get(record.instanceId)).toBeNull();
  });
});

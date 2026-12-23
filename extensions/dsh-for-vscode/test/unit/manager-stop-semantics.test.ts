/**
 * IR-02 regression: the Manager must use `exitConfirmed` directly.
 *
 * `cleaned` is metadata cleanup completion; `killed` is an accepted kill request.
 * Neither may substitute for process-exit proof, and a metadata cleanup failure
 * after a proven exit must keep retry material instead of being ignored.
 */

import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { classifyManagedStop } from "../../src/chat/stop-outcome.js";
import type { StopResult } from "../../src/instance/contracts.js";
import { INSTANCE_STATE } from "../../src/instance/contracts.js";
import type { InstanceManagerOptions } from "../../src/instance/manager.js";
import { DshInstanceManager, InstanceUnverifiedError } from "../../src/instance/manager.js";
import { MemorySecrets, makeRecord, matchingFacts, silentLog, tempDirectory } from "./helpers.js";

const extensionPath = path.resolve(__dirname, "../..");

function baseOptions(overrides: Partial<InstanceManagerOptions> = {}): InstanceManagerOptions {
  const storage =
    typeof overrides.globalStoragePath === "string"
      ? overrides.globalStoragePath
      : tempDirectory("ssn-stop-semantics-storage-");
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
    isTrusted: () => true,
    getAutoStartCommand: () => "",
    probeDshVersion: async () => "0.2.2-rc.5",
    claimHelperScript: path.join(extensionPath, "resources", "claim-instance.ps1"),
    stopGoneTimeoutMs: 20,
    stopGonePollMs: 5,
    ...overrides,
  } as InstanceManagerOptions;
}

function makeStop(cleaned: boolean, exitConfirmed: boolean): StopResult {
  return {
    instanceId: "stop-semantics",
    pid: 4242,
    action: "kill",
    status: "verified",
    reason: "test-double",
    killed: true,
    cleaned,
    exitConfirmed,
    killExitCode: 0,
  };
}

async function setup(stopResult: StopResult) {
  const storage = tempDirectory("ssn-stop-semantics-");
  const secrets = new MemorySecrets();
  const record = makeRecord({
    instanceId: "stop-semantics",
    windowId: "window-a",
    workspaceKey: "no-workspace",
  });
  const manager = new DshInstanceManager(
    baseOptions({
      globalStoragePath: storage,
      secretStore: secrets,
      probeProcess: async () => matchingFacts(record),
      probeListener: async () => null,
      killProcess: vi.fn() as never,
      spawnProcess: vi.fn(() => {
        throw new Error("must not spawn during stop semantics tests");
      }) as never,
    }),
  );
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
  const stopRecordSpy = vi.spyOn(manager, "stopRecord").mockResolvedValue(stopResult);
  return {
    manager,
    storage,
    secrets,
    record,
    stopRecordSpy,
    directories: [storage],
  };
}

describe("IR-02 Manager stop decision table", () => {
  const managers: DshInstanceManager[] = [];
  const storages: string[] = [];

  afterEach(async () => {
    for (const manager of managers.splice(0)) {
      try {
        manager.record = null;
        await manager.dispose();
      } catch {
        // best effort cleanup
      }
    }
    for (const directory of storages.splice(0)) {
      fs.rmSync(directory, { recursive: true, force: true });
    }
  });

  async function prepare(stopResult: StopResult) {
    const fixture = await setup(stopResult);
    managers.push(fixture.manager);
    storages.push(fixture.storage);
    return fixture;
  }

  it("cleaned=false, exitConfirmed=false: never reports stopped and keeps the context", async () => {
    const fixture = await prepare(makeStop(false, false));
    const result = await fixture.manager.stop("stop-command");

    expect(result).toMatchObject({ cleaned: false, exitConfirmed: false });
    const outcome = classifyManagedStop(result);
    expect(outcome.confirmed).toBe(false);
    expect(outcome.label).not.toBe("DSH stopped");
    expect(fixture.manager.record?.instanceId).toBe("stop-semantics");
    expect(fixture.manager.hostInfo?.instanceId).toBe("stop-semantics");
    expect(fixture.manager.ownsHost).toBe(true);
    expect(fixture.manager.registry.get("stop-semantics")).not.toBeNull();
    expect(fixture.secrets.values.size).toBeGreaterThan(0);
  });

  it("cleaned=true, exitConfirmed=false: cleaned does NOT substitute for exit proof", async () => {
    const fixture = await prepare(makeStop(true, false));
    const result = await fixture.manager.stop("stop-command");

    expect(result).toMatchObject({ cleaned: true, exitConfirmed: false });
    const outcome = classifyManagedStop(result);
    expect(outcome.confirmed).toBe(false);
    expect(outcome.label).not.toBe("DSH stopped");
    expect(fixture.manager.record?.instanceId).toBe("stop-semantics");
    expect(fixture.manager.hostInfo?.instanceId).toBe("stop-semantics");
    expect(fixture.manager.ownsHost).toBe(true);
    expect(fixture.manager.registry.get("stop-semantics")).not.toBeNull();
    expect(fixture.secrets.values.size).toBeGreaterThan(0);
  });

  it("cleaned=false, exitConfirmed=true: process exited but metadata cleanup stays pending", async () => {
    const fixture = await prepare(makeStop(false, true));
    const result = await fixture.manager.stop("stop-command");

    expect(result).toMatchObject({ cleaned: false, exitConfirmed: true });
    expect(classifyManagedStop(result).confirmed).toBe(true);
    // No longer a running host, but the record + token are retained for retry.
    expect(fixture.manager.hostInfo).toBeNull();
    expect(fixture.manager.ownsHost).toBe(false);
    expect(fixture.manager.record?.instanceId).toBe("stop-semantics");
    expect(fixture.manager.registry.get("stop-semantics")?.state).toBe(
      INSTANCE_STATE.CLEANUP_PENDING,
    );
    expect(fixture.secrets.values.size).toBeGreaterThan(0);
  });

  it("cleaned=true, exitConfirmed=true: complete stop and metadata cleanup", async () => {
    const fixture = await prepare(makeStop(true, true));
    const result = await fixture.manager.stop("stop-command");

    expect(result).toMatchObject({ cleaned: true, exitConfirmed: true });
    expect(classifyManagedStop(result).confirmed).toBe(true);
    expect(fixture.manager.record).toBeNull();
    expect(fixture.manager.hostInfo).toBeNull();
    expect(fixture.manager.ownsHost).toBe(false);
    expect(fixture.manager.registry.get("stop-semantics")).toBeNull();
    expect(fixture.secrets.values.has("skillStudio.dshInstance.stop-semantics.launchToken")).toBe(
      false,
    );
  });

  it("refuses restart when cleaned=true but exitConfirmed=false (IR-02)", async () => {
    const fixture = await prepare(makeStop(true, false));
    await expect(fixture.manager.restart()).rejects.toBeInstanceOf(InstanceUnverifiedError);
    expect(fixture.manager.registry.get("stop-semantics")).not.toBeNull();
    expect(fixture.secrets.values.size).toBeGreaterThan(0);
  });

  it("refuses restart while metadata cleanup is pending after a proven exit (IR-02)", async () => {
    const fixture = await prepare(makeStop(false, true));
    await expect(fixture.manager.restart()).rejects.toBeInstanceOf(InstanceUnverifiedError);
    expect(fixture.manager.registry.get("stop-semantics")).not.toBeNull();
  });
});

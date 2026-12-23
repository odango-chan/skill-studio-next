/**
 * IR-04 regression: a bound but invalid/inaccessible active root is never
 * silently replaced by the managed-neutral directory.
 */

import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { WorkspaceRootFileSystem } from "../../src/instance/config-overlay.js";
import { MANAGED_NEUTRAL_WORKSPACE } from "../../src/instance/config-overlay.js";
import type { InstanceManagerOptions } from "../../src/instance/manager.js";
import { DshInstanceManager } from "../../src/instance/manager.js";
import { FakeChildProcess, MemorySecrets, silentLog, tempDirectory } from "./helpers.js";

const extensionPath = path.resolve(__dirname, "../..");

function baseOptions(overrides: Partial<InstanceManagerOptions> = {}): InstanceManagerOptions {
  const storage =
    typeof overrides.globalStoragePath === "string"
      ? overrides.globalStoragePath
      : tempDirectory("ssn-workspace-storage-");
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
    ...overrides,
  } as InstanceManagerOptions;
}

function createHarness(initialRoot: string | null, workspaceRootFs?: WorkspaceRootFileSystem) {
  const storage = tempDirectory("ssn-workspace-storage-");
  const home = tempDirectory("ssn-workspace-home-");
  const secrets = new MemorySecrets();
  let activeRoot: string | null = initialRoot;
  let spawnCount = 0;
  let serviceDir = "";
  const spawnCwds: Array<string | undefined> = [];
  const children: FakeChildProcess[] = [];
  const manager = new DshInstanceManager(
    baseOptions({
      globalStoragePath: storage,
      secretStore: secrets,
      workspaceFolders: [],
      getActiveWorkspaceRoot: () => activeRoot,
      workspaceRootFs,
      env: {},
      home,
      findLauncher: () => ({ command: "/fake/dsh", args: [], label: "fake" }),
      spawnProcess: ((
        _file: string,
        _args: string[],
        options: { cwd?: string; env?: NodeJS.ProcessEnv },
      ) => {
        spawnCount += 1;
        spawnCwds.push(options.cwd);
        const dshHome = options.env?.DSH_HOME ?? "";
        serviceDir = dshHome !== "" ? path.dirname(dshHome) : "";
        const child = new FakeChildProcess(4242 + spawnCount);
        child.kill = () => {
          child.killed = true;
          setImmediate(() => child.emitExit(0));
          return true;
        };
        children.push(child);
        setImmediate(() => child.emitLaunch(54321 + spawnCount));
        return child;
      }) as never,
      probeProcess: async (pid) => ({
        pid,
        creationTime: "CT-A",
        executablePath: "C:\\fake\\dsh.exe",
        commandLine: `dsh --profile skillstudio --patch ${serviceDir}\\credentials.patch.yml`,
      }),
      redeemLaunchToken: async (_url, authority) => ({
        authority,
        port: Number(authority.split(":")[1]),
        cookie: "dsh-auth=1",
      }),
      pluginDefinitions: [],
    }),
  );
  return {
    manager,
    storage,
    home,
    secrets,
    spawnCount: () => spawnCount,
    spawnCwds,
    setActiveRoot: (value: string | null) => {
      activeRoot = value;
    },
  };
}

describe("IR-04 manager workspace root handling", () => {
  const managers: DshInstanceManager[] = [];
  const stored: Array<{ storage: string; home: string }> = [];
  const tempRoots: string[] = [];

  afterEach(async () => {
    for (const manager of managers.splice(0)) {
      try {
        manager.record = null;
        await manager.dispose();
      } catch {
        // best effort cleanup
      }
    }
    for (const entry of stored.splice(0)) {
      fs.rmSync(entry.storage, { recursive: true, force: true });
      fs.rmSync(entry.home, { recursive: true, force: true });
    }
    for (const root of tempRoots.splice(0)) {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  function track<T extends ReturnType<typeof createHarness>>(harness: T): T {
    managers.push(harness.manager);
    stored.push({ storage: harness.storage, home: harness.home });
    return harness;
  }

  it("refuses to start when the bound active root was deleted (never a neutral fallback)", async () => {
    const deletedRoot = tempDirectory("ssn-workspace-deleted-");
    fs.rmSync(deletedRoot, { recursive: true, force: true });
    const harness = track(createHarness(deletedRoot));

    await expect(harness.manager.ensureInstance()).rejects.toThrow(
      /ACTIVE_ROOT_INVALID: root-missing/,
    );
    expect(harness.spawnCount()).toBe(0);
    expect(harness.manager.registry.list()).toHaveLength(0);
    expect(harness.manager.workspaceStatus()).toMatchObject({
      activeRoot: deletedRoot,
      activeRootState: "ACTIVE_ROOT_INVALID",
      activeRootError: "root-missing",
      cwd: null,
      cwdSource: null,
    });
  });

  it("refuses to start when the bound active root is actually a plain file", async () => {
    const directory = tempDirectory("ssn-workspace-file-");
    tempRoots.push(directory);
    const file = path.join(directory, "root.txt");
    fs.writeFileSync(file, "not a directory\n", "utf8");
    const harness = track(createHarness(file));

    await expect(harness.manager.ensureInstance()).rejects.toThrow(
      /ACTIVE_ROOT_INVALID: not-a-directory/,
    );
    expect(harness.spawnCount()).toBe(0);
  });

  it("refuses to start when the bound active root is inaccessible (network path)", async () => {
    const inaccessible: WorkspaceRootFileSystem = {
      statSync: () => {
        const error = new Error("network path unavailable") as Error & { code?: string };
        error.code = "ENETUNREACH";
        throw error;
      },
      accessSync: () => {},
    };
    const harness = track(createHarness("\\\\server\\share\\project", inaccessible));

    await expect(harness.manager.ensureInstance()).rejects.toThrow(
      /ACTIVE_ROOT_INACCESSIBLE: stat-failed:ENETUNREACH/,
    );
    expect(harness.spawnCount()).toBe(0);
    expect(harness.manager.registry.list()).toHaveLength(0);
  });

  it("keeps the managed-neutral cwd for a genuinely UNBOUND workspace", async () => {
    const harness = track(createHarness(null));

    const host = await harness.manager.ensureInstance();
    expect(host.started).toBe(true);
    expect(harness.spawnCwds[0]).toContain(MANAGED_NEUTRAL_WORKSPACE);
    expect(harness.manager.record?.workspaceCwdSource).toBe("managed-neutral");
    expect(harness.manager.workspaceStatus()).toMatchObject({
      activeRoot: null,
      activeRootState: "UNBOUND",
      activeRootError: null,
      cwdSource: "managed-neutral",
    });
  });

  it("starts in a valid bound active root and reports the valid state", async () => {
    const workRoot = tempDirectory("ssn-workspace-valid-");
    tempRoots.push(workRoot);
    const harness = track(createHarness(workRoot));

    const host = await harness.manager.ensureInstance();
    expect(host.started).toBe(true);
    expect(harness.spawnCwds[0]).toBe(workRoot);
    expect(harness.manager.record?.workspaceCwd).toBe(workRoot);
    expect(harness.manager.record?.workspaceCwdSource).toBe("active-root");
    expect(harness.manager.workspaceStatus()).toMatchObject({
      activeRoot: workRoot,
      activeRootState: "ACTIVE_ROOT_VALID",
      activeRootError: null,
      cwd: workRoot,
      cwdSource: "active-root",
      processCwdDiffers: false,
    });
  });

  it("starts in the newly selected valid root after the previous root became invalid", async () => {
    const oldRoot = tempDirectory("ssn-workspace-old-");
    const newRoot = tempDirectory("ssn-workspace-new-");
    tempRoots.push(newRoot);
    fs.rmSync(oldRoot, { recursive: true, force: true });
    const harness = track(createHarness(oldRoot));

    await expect(harness.manager.ensureInstance()).rejects.toThrow(/ACTIVE_ROOT_INVALID/);
    expect(harness.spawnCount()).toBe(0);

    harness.setActiveRoot(newRoot);
    const host = await harness.manager.ensureInstance();
    expect(host.started).toBe(true);
    expect(harness.spawnCount()).toBe(1);
    expect(harness.spawnCwds[0]).toBe(newRoot);
    expect(harness.manager.record?.workspaceCwd).toBe(newRoot);
    expect(harness.manager.record?.workspaceCwdSource).toBe("active-root");
    expect(harness.manager.workspaceStatus().activeRootState).toBe("ACTIVE_ROOT_VALID");
  });
});

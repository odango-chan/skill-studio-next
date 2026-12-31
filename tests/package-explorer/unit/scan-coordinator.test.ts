import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { readDependencies } from "../../../extensions/package-explorer/src/dependencies";
import { scanPackage } from "../../../extensions/package-explorer/src/discovery";
import {
  type CoordinatorTimerApi,
  type FolderConfigurationValues,
  FolderScanCoordinator,
  type FolderSnapshotRecord,
  type ScannedFolderData,
} from "../../../extensions/package-explorer/src/scan-coordinator";

interface TestFolder {
  readonly key: string;
  readonly name: string;
  readonly path: string;
}

const EMPTY_LOCK = { version: "skillc.lock/v0.1", entries: [] };

const temporaryDirectories: string[] = [];

async function temporaryDirectory(prefix: string): Promise<string> {
  const directory = await mkdtemp(path.join(os.tmpdir(), prefix));
  temporaryDirectories.push(directory);
  return directory;
}

afterEach(async () => {
  while (temporaryDirectories.length > 0) {
    const directory = temporaryDirectories.pop();
    if (directory !== undefined) await rm(directory, { recursive: true, force: true });
  }
});

function deferred<T = void>(): {
  readonly promise: Promise<T>;
  readonly resolve: (value: T | PromiseLike<T>) => void;
  readonly reject: (reason?: unknown) => void;
} {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

class ManualTimer implements CoordinatorTimerApi {
  private next = 0;
  private readonly callbacks = new Map<number, () => void>();

  set(callback: () => void): unknown {
    this.next += 1;
    this.callbacks.set(this.next, callback);
    return this.next;
  }

  clear(handle: unknown): void {
    this.callbacks.delete(handle as number);
  }

  fire(): void {
    const pending = [...this.callbacks.values()];
    this.callbacks.clear();
    for (const callback of pending) callback();
  }

  get size(): number {
    return this.callbacks.size;
  }
}

function fingerprint(configuration: FolderConfigurationValues): string {
  return JSON.stringify([
    configuration.skillsRoot ?? null,
    configuration.dependencies ?? null,
    configuration.dependencyLock ?? null,
  ]);
}

async function writeSkill(root: string, rootRelative: string, name: string): Promise<void> {
  const directory = path.join(root, ...rootRelative.split("/"), name);
  await mkdir(directory, { recursive: true });
  await writeFile(
    path.join(directory, "SKILL.md"),
    `---\nname: ${name}\ndescription: Coordinator race fixture ${name}.\n---\n`,
    "utf8",
  );
}

async function realScan(
  folder: TestFolder,
  configuration: FolderConfigurationValues,
): Promise<ScannedFolderData> {
  const [packageData, dependencies] = await Promise.all([
    scanPackage({
      workspaceFolderPath: folder.path,
      workspaceFolderName: folder.name,
      skillsRoot: configuration.skillsRoot,
    }),
    readDependencies({
      projectPath: folder.path,
      dependencies: configuration.dependencies,
      dependencyLock: configuration.dependencyLock,
    }),
  ]);
  return { package: packageData, dependencies };
}

function createHarness(
  folderPath: string,
  configuration: FolderConfigurationValues,
  scanOverride?: (
    folder: TestFolder,
    config: FolderConfigurationValues,
    callIndex: number,
  ) => Promise<ScannedFolderData>,
): {
  readonly coordinator: FolderScanCoordinator<TestFolder>;
  readonly folder: TestFolder;
  readonly folders: Map<string, TestFolder>;
  readonly configurations: Map<string, FolderConfigurationValues>;
  readonly timers: ManualTimer;
  readonly published: FolderSnapshotRecord<TestFolder>[];
  readonly removed: TestFolder[];
  readonly scanCalls: Array<{ folder: TestFolder; configuration: FolderConfigurationValues }>;
} {
  const folder: TestFolder = { key: folderPath, name: "project", path: folderPath };
  const folders = new Map<string, TestFolder>([[folder.key, folder]]);
  const configurations = new Map<string, FolderConfigurationValues>([[folder.key, configuration]]);
  const timers = new ManualTimer();
  const published: FolderSnapshotRecord<TestFolder>[] = [];
  const removed: TestFolder[] = [];
  const scanCalls: Array<{ folder: TestFolder; configuration: FolderConfigurationValues }> = [];
  const coordinator = new FolderScanCoordinator<TestFolder>({
    keyOf: (entry) => entry.key,
    currentFolder: (key) => folders.get(key),
    readConfiguration: (entry) => configurations.get(entry.key) ?? configuration,
    configurationFingerprint: fingerprint,
    scanFolder: async (entry, activeConfiguration) => {
      scanCalls.push({ folder: entry, configuration: activeConfiguration });
      if (scanOverride !== undefined) {
        return await scanOverride(entry, activeConfiguration, scanCalls.length);
      }
      return await realScan(entry, activeConfiguration);
    },
    publish: (snapshot) => published.push(snapshot),
    removed: (entry) => removed.push(entry),
    now: () => 1,
    timer: timers,
    debounceMs: 250,
  });
  coordinator.registerFolder(folder);
  return { coordinator, folder, folders, configurations, timers, published, removed, scanCalls };
}

async function flushMicrotasks(): Promise<void> {
  for (let index = 0; index < 20; index += 1) await Promise.resolve();
}

describe("FolderScanCoordinator · deterministic races", () => {
  it("invalidates an in-flight file scan immediately and discards the old result", async () => {
    const projectPath = await temporaryDirectory("pkgx-race-file-");
    await writeSkill(projectPath, "skills", "alpha");
    const configuration: FolderConfigurationValues = {
      skillsRoot: "skills",
      dependencies: [],
      dependencyLock: EMPTY_LOCK,
    };
    const gate = deferred<void>();
    const captured = deferred<void>();
    let firstScan = true;
    const harness = createHarness(projectPath, configuration, async (folder, config) => {
      const result = await realScan(folder, config);
      if (firstScan) {
        firstScan = false;
        captured.resolve();
        await gate.promise;
      }
      return result;
    });

    const refresh = harness.coordinator.refreshFolder(harness.folder);
    await captured.promise;
    const generationBefore = harness.coordinator.getGeneration(harness.folder.key) ?? 0;
    expect(harness.published).toHaveLength(0);

    await writeSkill(projectPath, "skills", "beta");
    harness.coordinator.notifyFileSystemEvent(harness.folder.key);
    expect(harness.coordinator.getGeneration(harness.folder.key)).toBeGreaterThan(generationBefore);
    expect(harness.timers.size).toBeGreaterThan(0);
    harness.timers.fire();
    gate.resolve();

    const snapshot = await refresh;
    expect(snapshot).toBeDefined();
    expect(snapshot?.package.skills.map((skill) => skill.name)).toEqual(["alpha", "beta"]);
    expect(snapshot?.generation).toBe(harness.coordinator.getGeneration(harness.folder.key));
    expect(harness.published).toHaveLength(1);
    expect(harness.scanCalls).toHaveLength(2);
  });

  it("invalidates an in-flight scan when skillsRoot changes", async () => {
    const projectPath = await temporaryDirectory("pkgx-race-config-");
    await writeSkill(projectPath, "skills-old", "old");
    await writeSkill(projectPath, "skills-new", "new");
    const configuration: FolderConfigurationValues = {
      skillsRoot: "skills-old",
      dependencies: [],
      dependencyLock: EMPTY_LOCK,
    };
    const gate = deferred<void>();
    const captured = deferred<void>();
    let firstScan = true;
    const harness = createHarness(projectPath, configuration, async (folder, config) => {
      const result = await realScan(folder, config);
      if (firstScan) {
        firstScan = false;
        captured.resolve();
        await gate.promise;
      }
      return result;
    });

    const refresh = harness.coordinator.refreshFolder(harness.folder);
    await captured.promise;
    const generationBefore = harness.coordinator.getGeneration(harness.folder.key) ?? 0;
    harness.configurations.set(harness.folder.key, {
      ...configuration,
      skillsRoot: "skills-new",
    });
    harness.coordinator.notifyConfigurationChanged(harness.folder);
    expect(harness.coordinator.getGeneration(harness.folder.key)).toBeGreaterThan(generationBefore);
    gate.resolve();

    const snapshot = await refresh;
    expect(snapshot).toBeDefined();
    expect(snapshot?.package.skillsRootPath?.endsWith("skills-new")).toBe(true);
    expect(snapshot?.package.skills.map((skill) => skill.name)).toEqual(["new"]);
    expect(harness.published).toHaveLength(1);
    expect(harness.scanCalls).toHaveLength(2);
    expect(harness.scanCalls[1]?.configuration.skillsRoot).toBe("skills-new");
  });

  it("invalidates an in-flight scan when the folder is removed", async () => {
    const projectPath = await temporaryDirectory("pkgx-race-remove-");
    await writeSkill(projectPath, "skills", "alpha");
    const configuration: FolderConfigurationValues = {
      skillsRoot: "skills",
      dependencies: [],
      dependencyLock: EMPTY_LOCK,
    };
    const gate = deferred<void>();
    const captured = deferred<void>();
    let firstScan = true;
    const harness = createHarness(projectPath, configuration, async (folder, config) => {
      const result = await realScan(folder, config);
      if (firstScan) {
        firstScan = false;
        captured.resolve();
        await gate.promise;
      }
      return result;
    });

    const refresh = harness.coordinator.refreshFolder(harness.folder);
    await captured.promise;
    harness.folders.delete(harness.folder.key);
    harness.coordinator.removeFolder(harness.folder);
    const resolved = await refresh;
    expect(resolved).toBeUndefined();
    expect(harness.removed).toEqual([harness.folder]);
    expect(harness.coordinator.getSnapshot(harness.folder.key)).toBeUndefined();
    expect(harness.published).toHaveLength(0);

    gate.resolve();
    await flushMicrotasks();
    expect(harness.published).toHaveLength(0);
    expect(harness.coordinator.getSnapshot(harness.folder.key)).toBeUndefined();
  });

  it("prevents an old scan from overwriting a re-added folder with the same URI", async () => {
    const projectPath = await temporaryDirectory("pkgx-race-readd-");
    await writeSkill(projectPath, "skills-old", "old");
    await writeSkill(projectPath, "skills-new", "new");
    const configuration: FolderConfigurationValues = {
      skillsRoot: "skills-old",
      dependencies: [],
      dependencyLock: EMPTY_LOCK,
    };
    const gate = deferred<void>();
    const captured = deferred<void>();
    let firstScan = true;
    const harness = createHarness(projectPath, configuration, async (folder, config) => {
      const result = await realScan(folder, config);
      if (firstScan) {
        firstScan = false;
        captured.resolve();
        await gate.promise;
      }
      return result;
    });

    const oldRefresh = harness.coordinator.refreshFolder(harness.folder);
    await captured.promise;
    harness.folders.delete(harness.folder.key);
    harness.coordinator.removeFolder(harness.folder);

    const readded: TestFolder = {
      key: harness.folder.key,
      name: "project",
      path: projectPath,
    };
    harness.folders.set(readded.key, readded);
    harness.configurations.set(readded.key, { ...configuration, skillsRoot: "skills-new" });
    harness.coordinator.registerFolder(readded);
    const newSnapshot = await harness.coordinator.refreshFolder(readded);
    expect(newSnapshot?.package.skills.map((skill) => skill.name)).toEqual(["new"]);
    expect(harness.published).toHaveLength(1);

    gate.resolve();
    await flushMicrotasks();
    const finalSnapshot = harness.coordinator.getSnapshot(harness.folder.key);
    expect(finalSnapshot?.generation).toBe(newSnapshot?.generation);
    expect(finalSnapshot?.package.skills.map((skill) => skill.name)).toEqual(["new"]);
    expect(harness.published).toHaveLength(1);
    expect(await oldRefresh).toBeUndefined();
  });

  it("coalesces concurrent refreshes and waits for the final committed snapshot", async () => {
    const projectPath = await temporaryDirectory("pkgx-race-refresh-");
    await writeSkill(projectPath, "skills", "alpha");
    const configuration: FolderConfigurationValues = {
      skillsRoot: "skills",
      dependencies: [],
      dependencyLock: EMPTY_LOCK,
    };
    const gate = deferred<void>();
    const captured = deferred<void>();
    let firstScan = true;
    const harness = createHarness(projectPath, configuration, async (folder, config) => {
      const result = await realScan(folder, config);
      if (firstScan) {
        firstScan = false;
        captured.resolve();
        await gate.promise;
      }
      return result;
    });

    const firstRefresh = harness.coordinator.refreshFolder(harness.folder);
    await captured.promise;
    const secondRefresh = harness.coordinator.refreshFolder(harness.folder);
    const thirdRefresh = harness.coordinator.refreshFolder(harness.folder);
    expect(harness.scanCalls).toHaveLength(1);
    expect(harness.published).toHaveLength(0);
    expect(harness.coordinator.getSnapshot(harness.folder.key)).toBeUndefined();

    gate.resolve();
    const [firstSnapshot, secondSnapshot, thirdSnapshot] = await Promise.all([
      firstRefresh,
      secondRefresh,
      thirdRefresh,
    ]);
    expect(firstSnapshot).toBeDefined();
    expect(secondSnapshot).toBe(firstSnapshot);
    expect(thirdSnapshot).toBe(firstSnapshot);
    expect(harness.scanCalls).toHaveLength(2);
    expect(harness.published).toHaveLength(1);
    expect(harness.published[0]?.package.skills.map((skill) => skill.name)).toEqual(["alpha"]);
  });

  it("ensureSnapshot rescans instead of returning a stale configuration snapshot", async () => {
    const projectPath = await temporaryDirectory("pkgx-race-ensure-");
    await writeSkill(projectPath, "skills-old", "old");
    await writeSkill(projectPath, "skills-new", "new");
    const configuration: FolderConfigurationValues = {
      skillsRoot: "skills-old",
      dependencies: [],
      dependencyLock: EMPTY_LOCK,
    };
    const harness = createHarness(projectPath, configuration);

    const first = await harness.coordinator.ensureSnapshot(harness.folder);
    expect(first?.package.skills.map((skill) => skill.name)).toEqual(["old"]);
    harness.configurations.set(harness.folder.key, {
      ...configuration,
      skillsRoot: "skills-new",
    });
    const second = await harness.coordinator.ensureSnapshot(harness.folder);
    expect(second).toBeDefined();
    expect(second?.package.skills.map((skill) => skill.name)).toEqual(["new"]);
    expect(second?.configFingerprint).not.toBe(first?.configFingerprint);
    expect(harness.scanCalls).toHaveLength(2);
  });
});

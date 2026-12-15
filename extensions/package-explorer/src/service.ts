/**
 * Single scan/refresh service shared by the two tree views and by the public
 * API. There is exactly one data path: `discovery.ts` and `dependencies.ts` are
 * only called from here, so the Tree and the API can never diverge.
 *
 * Concurrency ownership lives in `scan-coordinator.ts`. This module is the
 * vscode-facing adapter that reads Project configuration, creates bounded
 * watchers and turns the coordinator's generations into `ExplorerChange`
 * notifications (`updated` / `removed` per Project URI).
 */

import * as vscode from "vscode";

import { readDependencies } from "./dependencies";
import { scanPackage } from "./discovery";
import { errorMessage, validateConfiguredRoot } from "./paths";
import type {
  FolderConfigurationValues,
  FolderSnapshotRecord,
  ScannedFolderData,
} from "./scan-coordinator";
import { FolderScanCoordinator } from "./scan-coordinator";
import type {
  DependencyReadInput,
  ExplorerChange,
  ScanInput,
  ScannedDependencyReport,
} from "./types";
import { CONFIG_NAMESPACE, DEFAULT_SKILLS_ROOT, LOCK_VERSION } from "./types";

/** Debounce applied to filesystem driven rescans. */
export const SCAN_DEBOUNCE_MS = 250;

/** One published, immutable projection of one workspace folder. */
export type FolderSnapshot = FolderSnapshotRecord<vscode.WorkspaceFolder>;

/** Folder scoped configuration used by one scan. */
export type FolderConfiguration = FolderConfigurationValues;

interface WatcherState {
  watchers: vscode.Disposable[];
  watcherRoot: string | null;
}

/**
 * Workspace-relative discovery root used for the watcher scope.
 * An illegal configured value falls back to the default here only so a watcher
 * exists at all; the Project itself still reports `PROJECT_CONFIG_INVALID`.
 */
function watcherRootFor(configuration: FolderConfiguration): string {
  if (configuration.skillsRoot === undefined) return DEFAULT_SKILLS_ROOT;
  const validated = validateConfiguredRoot(configuration.skillsRoot);
  return validated.ok ? validated.value : DEFAULT_SKILLS_ROOT;
}

/**
 * Read a Project-owned setting from the workspace-folder scope only.
 *
 * `.vscode/settings.json` in a single-folder workspace is exposed by VS Code as
 * the workspace value, so a one-folder window may use it. In a multi-root
 * workspace a workspace value is shared by every Project and must never become
 * a Dependency declaration of another Project; only the folder-scoped value is
 * accepted. User-global values are never inherited.
 */
function readProjectSetting<T>(
  configuration: vscode.WorkspaceConfiguration,
  key: string,
  workspaceFolderCount: number,
): T | undefined {
  const inspected = configuration.inspect<T>(key);
  if (inspected === undefined) return undefined;
  if (inspected.workspaceFolderValue !== undefined) return inspected.workspaceFolderValue;
  if (workspaceFolderCount <= 1) return inspected.workspaceValue;
  return undefined;
}

/** Read this Project's Studio configuration. */
export function readFolderConfiguration(folder: vscode.WorkspaceFolder): FolderConfiguration {
  const configuration = vscode.workspace.getConfiguration(CONFIG_NAMESPACE, folder.uri);
  const inspected = configuration.inspect<string>("skillsRoot");
  const explicit =
    inspected?.workspaceFolderValue ?? inspected?.workspaceValue ?? inspected?.globalValue;
  const skillsRoot = typeof explicit === "string" ? explicit : undefined;
  const workspaceFolderCount = vscode.workspace.workspaceFolders?.length ?? 0;
  const dependenciesValue = readProjectSetting<unknown>(
    configuration,
    "dependencies",
    workspaceFolderCount,
  );
  const dependencies = dependenciesValue === undefined ? [] : dependenciesValue;
  const lockValue = readProjectSetting<unknown>(
    configuration,
    "dependencyLock",
    workspaceFolderCount,
  );
  const dependencyLock =
    lockValue === undefined
      ? {
          version: LOCK_VERSION,
          entries: [],
        }
      : lockValue;
  return { skillsRoot, dependencies, dependencyLock };
}

/** Stable fingerprint of the configuration values that drive one scan. */
export function configurationFingerprint(configuration: FolderConfiguration): string {
  return JSON.stringify([
    configuration.skillsRoot ?? null,
    configuration.dependencies ?? null,
    configuration.dependencyLock ?? null,
  ]);
}

/** Workspace folder registry plus scan orchestration. */
export class PackageExplorerService implements vscode.Disposable {
  private readonly coordinator: FolderScanCoordinator<vscode.WorkspaceFolder>;
  private readonly watcherStates = new Map<string, WatcherState>();
  private readonly changeEmitter = new vscode.EventEmitter<ExplorerChange>();
  private readonly disposables: vscode.Disposable[] = [];
  private disposed = false;

  readonly onDidChange = this.changeEmitter.event;

  constructor() {
    this.coordinator = new FolderScanCoordinator<vscode.WorkspaceFolder>({
      keyOf: (folder) => folder.uri.toString(),
      currentFolder: (key) => this.findFolderByKey(key),
      readConfiguration: readFolderConfiguration,
      configurationFingerprint,
      scanFolder: (folder, configuration) => this.scanFolder(folder, configuration),
      publish: (snapshot) => {
        this.changeEmitter.fire({ projectUri: snapshot.folder.uri, reason: "updated" });
      },
      removed: (folder) => {
        this.changeEmitter.fire({ projectUri: folder.uri, reason: "removed" });
      },
      now: () => Date.now(),
      debounceMs: SCAN_DEBOUNCE_MS,
    });

    const watchedKeys = ["skillsRoot", "dependencies", "dependencyLock"];
    this.disposables.push(
      vscode.workspace.onDidChangeConfiguration((event) => {
        const fullKeys = watchedKeys.map((key) => `${CONFIG_NAMESPACE}.${key}`);
        if (!fullKeys.some((key) => event.affectsConfiguration(key))) return;
        for (const folder of this.listFolders()) {
          const affected = fullKeys.some((key) => event.affectsConfiguration(key, folder.uri));
          if (!affected) continue;
          // Rebuild watchers first so configuration changes release old roots
          // immediately; the coordinator then bumps the generation and starts
          // the immediate rescan for this Project only.
          this.createWatchers(folder);
          this.coordinator.notifyConfigurationChanged(folder);
        }
      }),
      vscode.workspace.onDidChangeWorkspaceFolders((event) => {
        for (const removed of event.removed) this.forgetFolder(removed);
        for (const added of event.added) {
          const key = added.uri.toString();
          const current = this.findFolderByKey(key);
          if (current === undefined) continue;
          this.createWatchers(current);
          void this.refreshFolder(current);
        }
      }),
    );
    for (const folder of vscode.workspace.workspaceFolders ?? []) this.createWatchers(folder);
  }

  /** Open workspace folders, in `workspaceFolders` order. */
  listFolders(): readonly vscode.WorkspaceFolder[] {
    return vscode.workspace.workspaceFolders ?? [];
  }

  /** Find a folder by its `Uri`. */
  findFolder(uri: vscode.Uri): vscode.WorkspaceFolder | undefined {
    return this.listFolders().find((folder) => folder.uri.toString() === uri.toString());
  }

  /** Published snapshot of one folder, if any. */
  getSnapshot(folderKey: string): FolderSnapshot | undefined {
    return this.coordinator.getSnapshot(folderKey);
  }

  /** Snapshot of one folder, scanning on demand when it is not current. */
  async ensureSnapshot(folder: vscode.WorkspaceFolder): Promise<FolderSnapshot | undefined> {
    if (this.disposed) return undefined;
    const key = folder.uri.toString();
    if (this.findFolderByKey(key) !== folder) return undefined;
    if (!this.coordinator.hasFolder(key)) this.coordinator.registerFolder(folder);
    return await this.coordinator.ensureSnapshot(folder);
  }

  /** Rescan every open folder and wait for every final valid snapshot. */
  async refreshAll(): Promise<void> {
    await Promise.all(this.listFolders().map((folder) => this.refreshFolder(folder)));
  }

  /**
   * Rescan one folder and wait for the final valid snapshot.
   * Concurrent calls and in-flight scans are coalesced by the coordinator.
   */
  async refreshFolder(folder: vscode.WorkspaceFolder): Promise<void> {
    if (this.disposed) return;
    const key = folder.uri.toString();
    if (this.findFolderByKey(key) !== folder) return;
    if (!this.coordinator.hasFolder(key)) this.coordinator.registerFolder(folder);
    await this.coordinator.refreshFolder(folder);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const state of this.watcherStates.values()) {
      for (const watcher of state.watchers) watcher.dispose();
    }
    this.watcherStates.clear();
    this.coordinator.dispose();
    for (const disposable of this.disposables) disposable.dispose();
    this.disposables.length = 0;
    this.changeEmitter.dispose();
  }

  private async scanFolder(
    folder: vscode.WorkspaceFolder,
    configuration: FolderConfiguration,
  ): Promise<ScannedFolderData> {
    const key = folder.uri.toString();
    const watcherRoot = watcherRootFor(configuration);
    const watcherState = this.watcherStates.get(key);
    if (watcherState === undefined || watcherState.watcherRoot !== watcherRoot) {
      // Configuration may have become visible after activation without a
      // configuration-change event; converge the watcher scope to the root the
      // scan is actually using.
      this.createWatchers(folder);
    }

    try {
      const [scannedPackage, dependencies] = await Promise.all([
        scanPackage({
          workspaceFolderPath: folder.uri.fsPath,
          workspaceFolderName: folder.name,
          skillsRoot: configuration.skillsRoot,
        } satisfies ScanInput),
        this.readDependenciesSafe(folder, configuration),
      ]);
      return { package: scannedPackage, dependencies };
    } catch (error) {
      return {
        package: {
          workspaceFolderPath: folder.uri.fsPath,
          physicalRoot: folder.uri.fsPath,
          workspaceFolderName: folder.name,
          packagePath: folder.uri.fsPath,
          name: folder.name,
          status: "ERROR",
          rootMode: "skills-root",
          skillsRootPath: null,
          skills: [],
          resources: [],
          links: [],
          projectLibPath: null,
          projectOutputPath: null,
          error: {
            code: "INVALID_PACKAGE",
            message: `Package scan failed: ${errorMessage(error)}`,
          },
        },
        dependencies: this.emptyDependencyReport(folder),
      };
    }
  }

  private async readDependenciesSafe(
    folder: vscode.WorkspaceFolder,
    configuration: FolderConfiguration,
  ): Promise<ScannedDependencyReport> {
    const input: DependencyReadInput = {
      projectPath: folder.uri.fsPath,
      dependencies: configuration.dependencies,
      dependencyLock: configuration.dependencyLock,
    };
    try {
      return await readDependencies(input);
    } catch (error) {
      return {
        projectPath: folder.uri.fsPath,
        status: "INVALID_PROJECT",
        configInvalid: true,
        dependencies: [],
        diagnostics: [
          {
            code: "PROJECT_CONFIG_INVALID",
            message: `Dependency projection failed: ${errorMessage(error)}`,
          },
        ],
      };
    }
  }

  private emptyDependencyReport(folder: vscode.WorkspaceFolder): ScannedDependencyReport {
    return {
      projectPath: folder.uri.fsPath,
      status: "INVALID_PROJECT",
      configInvalid: true,
      dependencies: [],
      diagnostics: [
        { code: "PROJECT_CONFIG_INVALID", message: "Dependency projection was not available" },
      ],
    };
  }

  private findFolderByKey(folderKey: string): vscode.WorkspaceFolder | undefined {
    return this.listFolders().find((folder) => folder.uri.toString() === folderKey);
  }

  private forgetFolder(folder: vscode.WorkspaceFolder): void {
    const key = folder.uri.toString();
    const watcherState = this.watcherStates.get(key);
    if (watcherState !== undefined) {
      for (const watcher of watcherState.watchers) watcher.dispose();
      this.watcherStates.delete(key);
    }
    this.coordinator.removeFolder(folder);
  }

  /**
   * Watcher scope is deliberately bounded to the discovery root, the root
   * `SKILL.md`, the project `lib` / `output` trees and the dependency snapshot
   * store. The rest of the workspace is never watched.
   */
  private createWatchers(folder: vscode.WorkspaceFolder): void {
    if (this.disposed) return;
    this.coordinator.registerFolder(folder);
    const key = folder.uri.toString();
    const existing = this.watcherStates.get(key);
    if (existing !== undefined) {
      for (const watcher of existing.watchers) watcher.dispose();
    }
    const configuration = readFolderConfiguration(folder);
    const rootRelative = watcherRootFor(configuration);
    const state: WatcherState = { watchers: [], watcherRoot: rootRelative };
    this.watcherStates.set(key, state);
    const patterns = [
      `${rootRelative}/**`,
      "SKILL.md",
      "*.proto",
      "references/**",
      "scripts/**",
      "schemas/**",
      "lib/**",
      "output/**",
      ".skill-studio/dependencies/**",
    ];
    const onEvent = (): void => this.coordinator.notifyFileSystemEvent(key);
    for (const pattern of patterns) {
      const watcher = vscode.workspace.createFileSystemWatcher(
        new vscode.RelativePattern(folder, pattern),
      );
      watcher.onDidCreate(onEvent);
      watcher.onDidChange(onEvent);
      watcher.onDidDelete(onEvent);
      state.watchers.push(watcher);
    }
  }
}

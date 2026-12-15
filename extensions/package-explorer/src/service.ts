/**
 * Single scan/refresh service shared by the two tree views and by the public
 * API. There is exactly one data path: `discovery.ts` and `dependencies.ts` are
 * only called from here, so the Tree and the API can never diverge.
 *
 * Concurrency contract (I-06):
 * - one in-flight scan per Project (single flight), further requests coalesce;
 * - each scan takes a `generation`; a result whose generation is no longer the
 *   newest is discarded instead of being published;
 * - the published snapshot is replaced atomically as one immutable object;
 * - only the affected Project is rescanned; every publish emits
 *   `ExplorerChange`, and a removed Project clears its snapshot immediately.
 *
 * No file content is cached between scans, and there is no database or index.
 */

import * as vscode from "vscode";

import { readDependencies } from "./dependencies";
import { scanPackage } from "./discovery";
import { validateConfiguredRoot } from "./paths";
import type {
  DependencyReadInput,
  ExplorerChange,
  ScannedDependencyReport,
  ScannedPackage,
} from "./types";
import { CONFIG_NAMESPACE, DEFAULT_SKILLS_ROOT, LOCK_VERSION } from "./types";

/** Debounce applied to filesystem driven rescans. */
export const SCAN_DEBOUNCE_MS = 250;

/** One published, immutable projection of one workspace folder. */
export interface FolderSnapshot {
  readonly folder: vscode.WorkspaceFolder;
  readonly key: string;
  readonly generation: number;
  readonly scannedAt: number;
  readonly package: ScannedPackage;
  readonly dependencies: ScannedDependencyReport;
  /**
   * Fingerprint of the Studio configuration this snapshot was built from.
   * A very early activation can observe the registered defaults before VS Code
   * has resolved folder-scoped settings, so a snapshot whose fingerprint no
   * longer matches the live configuration must be rebuilt instead of served.
   */
  readonly configFingerprint: string;
}

/** Folder scoped configuration used by one scan. */
export interface FolderConfiguration {
  readonly skillsRoot: string | undefined;
  readonly dependencies: unknown;
  readonly dependencyLock: unknown;
}

interface FolderRuntimeState {
  generation: number;
  scanning: boolean;
  pending: boolean;
  inFlight: Promise<void> | null;
  timer: ReturnType<typeof setTimeout> | null;
  watchers: vscode.Disposable[];
  /** Discovery root the current watchers were built for. */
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

/** Read the folder scoped Studio configuration. */
export function readFolderConfiguration(folder: vscode.WorkspaceFolder): FolderConfiguration {
  const configuration = vscode.workspace.getConfiguration(CONFIG_NAMESPACE, folder.uri);
  const inspected = configuration.inspect<string>("skillsRoot");
  const explicit =
    inspected?.workspaceFolderValue ?? inspected?.workspaceValue ?? inspected?.globalValue;
  const skillsRoot = typeof explicit === "string" ? explicit : undefined;
  const dependencies = configuration.get<unknown>("dependencies", []);
  const dependencyLock = configuration.get<unknown>("dependencyLock", {
    version: LOCK_VERSION,
    entries: [],
  });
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
  private readonly snapshots = new Map<string, FolderSnapshot>();
  private readonly states = new Map<string, FolderRuntimeState>();
  private readonly changeEmitter = new vscode.EventEmitter<ExplorerChange>();
  private readonly disposables: vscode.Disposable[] = [];
  private disposed = false;

  readonly onDidChange = this.changeEmitter.event;

  constructor() {
    const watchedKeys = ["skillsRoot", "dependencies", "dependencyLock"];
    this.disposables.push(
      vscode.workspace.onDidChangeConfiguration((event) => {
        const fullKeys = watchedKeys.map((key) => `${CONFIG_NAMESPACE}.${key}`);
        if (!fullKeys.some((key) => event.affectsConfiguration(key))) return;
        // Only the Projects whose resolved configuration actually changed are
        // rescanned, and only their watchers are rebuilt.
        for (const folder of this.listFolders()) {
          const affected = fullKeys.some((key) => event.affectsConfiguration(key, folder.uri));
          if (!affected) continue;
          this.createWatchers(folder);
          void this.refreshFolder(folder);
        }
      }),
      vscode.workspace.onDidChangeWorkspaceFolders((event) => {
        for (const removed of event.removed) this.forgetFolder(removed);
        for (const added of event.added) {
          this.createWatchers(added);
          void this.refreshFolder(added);
        }
        this.changeEmitter.fire({
          kind: "workspace-changed",
          packageUri: null,
          timestamp: Date.now(),
        });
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
    return this.snapshots.get(folderKey);
  }

  /** Snapshot of one folder, scanning on demand. */
  async ensureSnapshot(folder: vscode.WorkspaceFolder): Promise<FolderSnapshot | undefined> {
    const key = folder.uri.toString();
    const existing = this.snapshots.get(key);
    if (existing !== undefined) {
      if (
        existing.configFingerprint === configurationFingerprint(readFolderConfiguration(folder))
      ) {
        return existing;
      }
      // The live configuration moved on (including a late folder-settings
      // resolution): rebuild before answering instead of serving stale state.
      await this.refreshFolder(folder);
      return this.snapshots.get(key);
    }
    await this.refreshFolder(folder);
    return this.snapshots.get(key);
  }

  /** Rescan every open folder. */
  async refreshAll(): Promise<void> {
    await Promise.all(this.listFolders().map((folder) => this.refreshFolder(folder)));
  }

  /**
   * Rescan one folder.
   *
   * A second request while a scan is running is coalesced into one follow-up
   * scan, so `lib`/`api` callers never stack unbounded scans.
   */
  async refreshFolder(folder: vscode.WorkspaceFolder): Promise<void> {
    if (this.disposed) return;
    const key = folder.uri.toString();
    const state = this.stateFor(key);
    if (state.scanning) {
      state.pending = true;
      await state.inFlight;
      return;
    }
    state.scanning = true;
    const run = this.runScan(folder, state);
    state.inFlight = run;
    try {
      await run;
    } finally {
      state.scanning = false;
      state.inFlight = null;
      if (state.pending && !this.disposed) {
        state.pending = false;
        void this.refreshFolder(folder);
      }
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const state of this.states.values()) {
      if (state.timer !== null) clearTimeout(state.timer);
      for (const watcher of state.watchers) watcher.dispose();
    }
    this.states.clear();
    this.snapshots.clear();
    for (const disposable of this.disposables) disposable.dispose();
    this.disposables.length = 0;
    this.changeEmitter.dispose();
  }

  private async runScan(folder: vscode.WorkspaceFolder, state: FolderRuntimeState): Promise<void> {
    const key = folder.uri.toString();
    state.generation += 1;
    const generation = state.generation;
    const configuration = readFolderConfiguration(folder);
    const configFingerprint = configurationFingerprint(configuration);
    const watcherRoot = watcherRootFor(configuration);
    if (state.watcherRoot !== watcherRoot) {
      // The watcher scope must converge to the root the scan actually used,
      // which also covers a configuration value that became visible late.
      this.createWatchers(folder);
    }
    let scannedPackage: ScannedPackage;
    let dependencies: ScannedDependencyReport;
    try {
      [scannedPackage, dependencies] = await Promise.all([
        scanPackage({
          workspaceFolderPath: folder.uri.fsPath,
          workspaceFolderName: folder.name,
          skillsRoot: configuration.skillsRoot,
        }),
        this.readDependenciesSafe(folder, configuration),
      ]);
    } catch (error) {
      if (this.disposed) return;
      scannedPackage = {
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
          message: `Package scan failed: ${error instanceof Error ? error.message : String(error)}`,
        },
      };
      dependencies = this.emptyDependencyReport(folder);
    }
    if (this.disposed) return;
    // Discard a superseded result instead of publishing it.
    if (generation !== state.generation) return;
    const previous = this.snapshots.get(key);
    const snapshot: FolderSnapshot = {
      folder,
      key,
      generation,
      scannedAt: Date.now(),
      package: scannedPackage,
      dependencies,
      configFingerprint,
    };
    this.snapshots.set(key, snapshot);
    const dependenciesChanged =
      previous === undefined ||
      JSON.stringify(previous.dependencies) !== JSON.stringify(dependencies);
    this.changeEmitter.fire({
      kind: dependenciesChanged ? "dependencies-changed" : "package-changed",
      packageUri: folder.uri,
      timestamp: snapshot.scannedAt,
    });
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
        dependencies: [],
        diagnostics: [
          {
            code: "PROJECT_CONFIG_INVALID",
            message: `Dependency projection failed: ${
              error instanceof Error ? error.message : String(error)
            }`,
          },
        ],
      };
    }
  }

  private emptyDependencyReport(folder: vscode.WorkspaceFolder): ScannedDependencyReport {
    return {
      projectPath: folder.uri.fsPath,
      status: "INVALID_PROJECT",
      dependencies: [],
      diagnostics: [
        { code: "PROJECT_CONFIG_INVALID", message: "Dependency projection was not available" },
      ],
    };
  }

  private stateFor(key: string): FolderRuntimeState {
    const existing = this.states.get(key);
    if (existing !== undefined) return existing;
    const created: FolderRuntimeState = {
      generation: 0,
      scanning: false,
      pending: false,
      inFlight: null,
      timer: null,
      watchers: [],
      watcherRoot: null,
    };
    this.states.set(key, created);
    return created;
  }

  private forgetFolder(folder: vscode.WorkspaceFolder): void {
    const key = folder.uri.toString();
    const state = this.states.get(key);
    if (state !== undefined) {
      if (state.timer !== null) clearTimeout(state.timer);
      for (const watcher of state.watchers) watcher.dispose();
      this.states.delete(key);
    }
    if (this.snapshots.delete(key)) {
      this.changeEmitter.fire({
        kind: "package-removed",
        packageUri: folder.uri,
        timestamp: Date.now(),
      });
    }
  }

  /**
   * Watcher scope is deliberately bounded to the discovery root, the root
   * `SKILL.md`, the project `lib` / `output` trees and the dependency snapshot
   * store. The rest of the workspace is never watched.
   */
  private createWatchers(folder: vscode.WorkspaceFolder): void {
    const key = folder.uri.toString();
    const state = this.stateFor(key);
    for (const watcher of state.watchers) watcher.dispose();
    state.watchers = [];
    const configuration = readFolderConfiguration(folder);
    const rootRelative = watcherRootFor(configuration);
    state.watcherRoot = rootRelative;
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
    const onEvent = (): void => this.scheduleRescan(key);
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

  private scheduleRescan(folderKey: string): void {
    if (this.disposed) return;
    const state = this.stateFor(folderKey);
    if (state.timer !== null) clearTimeout(state.timer);
    state.timer = setTimeout(() => {
      state.timer = null;
      const folder = this.findFolderByKey(folderKey);
      if (folder !== undefined) void this.refreshFolder(folder);
    }, SCAN_DEBOUNCE_MS);
  }

  private findFolderByKey(folderKey: string): vscode.WorkspaceFolder | undefined {
    return this.listFolders().find((folder) => folder.uri.toString() === folderKey);
  }
}

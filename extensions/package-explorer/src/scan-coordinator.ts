/**
 * Generation and concurrency core for Package Explorer scans.
 *
 * This module deliberately has no `vscode` dependency. The Service supplies the
 * filesystem scan, configuration reader and folder-identity lookup; the
 * coordinator owns the invalidation contract:
 *
 * - a filesystem event or configuration change increments the generation
 *   immediately, before any debounce timer runs;
 * - a removed folder invalidates every in-flight scan for that folder;
 * - a scan may publish only when its generation, its state object and the
 *   current workspace-folder identity still match at completion;
 * - `refresh()` resolves only after the final valid snapshot for the current
 *   generation has been committed;
 * - a configuration snapshot whose live configuration no longer matches is
 *   never returned by `ensureSnapshot`.
 */

import type { ScannedDependencyReport, ScannedPackage } from "./types";

/** Configuration values that participate in one folder scan. */
export interface FolderConfigurationValues {
  readonly skillsRoot: string | undefined;
  readonly dependencies: unknown;
  readonly dependencyLock: unknown;
}

/** Result of scanning one folder, before it becomes a published snapshot. */
export interface ScannedFolderData {
  readonly package: ScannedPackage;
  readonly dependencies: ScannedDependencyReport;
}

/** Immutable published projection of one workspace folder. */
export interface FolderSnapshotRecord<Folder> {
  readonly folder: Folder;
  readonly key: string;
  readonly generation: number;
  readonly scannedAt: number;
  readonly package: ScannedPackage;
  readonly dependencies: ScannedDependencyReport;
  readonly configFingerprint: string;
}

/** Timer abstraction so concurrency tests can drive the debounce manually. */
export interface CoordinatorTimerApi {
  set(callback: () => void, milliseconds: number): unknown;
  clear(handle: unknown): void;
}

/** Callbacks supplied by the vscode-facing service. */
export interface CoordinatorEvents<Folder> {
  readonly keyOf: (folder: Folder) => string;
  readonly currentFolder: (key: string) => Folder | undefined;
  readonly readConfiguration: (folder: Folder) => FolderConfigurationValues;
  readonly configurationFingerprint: (configuration: FolderConfigurationValues) => string;
  readonly scanFolder: (
    folder: Folder,
    configuration: FolderConfigurationValues,
  ) => Promise<ScannedFolderData>;
  readonly publish: (snapshot: FolderSnapshotRecord<Folder>) => void;
  readonly removed: (folder: Folder) => void;
  readonly now: () => number;
  readonly timer?: CoordinatorTimerApi;
  readonly debounceMs?: number;
}

interface FolderState<Folder> {
  readonly key: string;
  readonly folder: Folder;
  generation: number;
  dirty: boolean;
  scanning: boolean;
  pendingRescan: boolean;
  waiters: Array<() => void>;
  timer: unknown;
  disposed: boolean;
}

const DEFAULT_TIMER: CoordinatorTimerApi = {
  set(callback, milliseconds) {
    return setTimeout(callback, milliseconds);
  },
  clear(handle) {
    clearTimeout(handle as ReturnType<typeof setTimeout>);
  },
};

/** Default debounce for filesystem-driven scans. */
export const DEFAULT_SCAN_DEBOUNCE_MS = 250;

export class FolderScanCoordinator<Folder> {
  private readonly snapshots = new Map<string, FolderSnapshotRecord<Folder>>();
  private readonly states = new Map<string, FolderState<Folder>>();
  private readonly timer: CoordinatorTimerApi;
  private readonly debounceMs: number;
  private disposed = false;

  constructor(private readonly events: CoordinatorEvents<Folder>) {
    this.timer = events.timer ?? DEFAULT_TIMER;
    this.debounceMs = events.debounceMs ?? DEFAULT_SCAN_DEBOUNCE_MS;
  }

  /** Register a workspace folder. Idempotent for the same folder object. */
  registerFolder(folder: Folder): void {
    if (this.disposed) return;
    const key = this.events.keyOf(folder);
    const existing = this.states.get(key);
    if (existing !== undefined && !existing.disposed) {
      if (existing.folder === folder) return;
      // A different folder object for the same key means the old identity is
      // no longer current. Invalidate it without treating it as a user-visible
      // removal; the caller drives workspace-folder events explicitly.
      this.invalidateState(existing);
    }
    this.states.set(key, {
      key,
      folder,
      generation: 0,
      dirty: false,
      scanning: false,
      pendingRescan: false,
      waiters: [],
      timer: null,
      disposed: false,
    });
  }

  hasFolder(key: string): boolean {
    const state = this.states.get(key);
    return state !== undefined && !state.disposed;
  }

  /** Published snapshot of one folder, if any. */
  getSnapshot(key: string): FolderSnapshotRecord<Folder> | undefined {
    return this.snapshots.get(key);
  }

  /** Current invalidation generation of one folder; exposed for tests. */
  getGeneration(key: string): number | undefined {
    return this.states.get(key)?.generation;
  }

  /**
   * Invalidate and finally remove one workspace folder.
   * The removal event is emitted once, even if no snapshot was ever published.
   */
  removeFolder(folder: Folder): void {
    if (this.disposed) return;
    const key = this.events.keyOf(folder);
    const state = this.states.get(key);
    if (state !== undefined) {
      state.disposed = true;
      if (state.timer !== null) {
        this.timer.clear(state.timer);
        state.timer = null;
      }
      this.resolveWaiters(state);
      this.states.delete(key);
    }
    this.snapshots.delete(key);
    this.events.removed(folder);
  }

  /** A filesystem event: bump generation immediately, then debounce the scan. */
  notifyFileSystemEvent(key: string): void {
    if (this.disposed) return;
    const state = this.states.get(key);
    if (state === undefined || state.disposed) return;
    if (this.events.currentFolder(key) !== state.folder) return;
    state.generation += 1;
    state.dirty = true;
    if (state.timer !== null) this.timer.clear(state.timer);
    state.timer = this.timer.set(() => {
      state.timer = null;
      if (this.disposed || state.disposed || this.states.get(key) !== state) return;
      if (this.events.currentFolder(key) !== state.folder) return;
      state.pendingRescan = true;
      this.startScanIfIdle(state);
    }, this.debounceMs);
  }

  /** Configuration change: bump generation immediately and rescan now. */
  notifyConfigurationChanged(folder: Folder): void {
    if (this.disposed) return;
    const key = this.events.keyOf(folder);
    if (this.events.currentFolder(key) !== folder) return;
    this.registerFolder(folder);
    const state = this.states.get(key);
    if (state === undefined || state.disposed || state.folder !== folder) return;
    state.generation += 1;
    state.dirty = true;
    state.pendingRescan = true;
    this.startScanIfIdle(state);
  }

  /**
   * Rescan one folder and wait for the final valid snapshot.
   * Concurrent calls are coalesced; every caller observes the snapshot that
   * includes the newest generation at the time the scan commits.
   */
  async refreshFolder(folder: Folder): Promise<FolderSnapshotRecord<Folder> | undefined> {
    if (this.disposed) return undefined;
    const key = this.events.keyOf(folder);
    if (this.events.currentFolder(key) !== folder) return undefined;
    this.registerFolder(folder);
    const state = this.states.get(key);
    if (state === undefined || state.disposed || state.folder !== folder) return undefined;

    state.generation += 1;
    state.dirty = true;
    const waiter = new Promise<void>((resolve) => {
      state.waiters.push(resolve);
    });
    this.startScanIfIdle(state);
    await waiter;

    if (this.disposed || state.disposed || this.states.get(key) !== state) return undefined;
    if (this.events.currentFolder(key) !== folder) return undefined;
    const snapshot = this.snapshots.get(key);
    if (snapshot === undefined || snapshot.generation !== state.generation || state.dirty) {
      return undefined;
    }
    return snapshot;
  }

  /**
   * Return the current valid snapshot, rescanning when the configuration or
   * generation no longer matches. A stale configuration snapshot is never
   * returned.
   */
  async ensureSnapshot(folder: Folder): Promise<FolderSnapshotRecord<Folder> | undefined> {
    if (this.disposed) return undefined;
    const key = this.events.keyOf(folder);
    if (this.events.currentFolder(key) !== folder) return undefined;
    const state = this.states.get(key);
    const existing = this.snapshots.get(key);
    if (
      state !== undefined &&
      !state.disposed &&
      state.folder === folder &&
      existing !== undefined
    ) {
      const configuration = this.events.readConfiguration(folder);
      const fingerprint = this.events.configurationFingerprint(configuration);
      if (
        existing.generation === state.generation &&
        existing.configFingerprint === fingerprint &&
        !state.dirty
      ) {
        return existing;
      }
    }
    return this.refreshFolder(folder);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const state of this.states.values()) {
      state.disposed = true;
      if (state.timer !== null) {
        this.timer.clear(state.timer);
        state.timer = null;
      }
      this.resolveWaiters(state);
    }
    this.states.clear();
    this.snapshots.clear();
  }

  private invalidateState(state: FolderState<Folder>): void {
    state.disposed = true;
    if (state.timer !== null) {
      this.timer.clear(state.timer);
      state.timer = null;
    }
    this.resolveWaiters(state);
    this.states.delete(state.key);
    this.snapshots.delete(state.key);
  }

  private startScanIfIdle(state: FolderState<Folder>): void {
    if (this.disposed || state.disposed || this.states.get(state.key) !== state) return;
    if (this.events.currentFolder(state.key) !== state.folder) return;
    if (!state.dirty) return;
    if (state.scanning) {
      state.pendingRescan = true;
      return;
    }
    if (state.timer !== null) {
      this.timer.clear(state.timer);
      state.timer = null;
    }
    state.scanning = true;
    state.pendingRescan = false;
    state.dirty = false;
    const generation = state.generation;
    const configuration = this.events.readConfiguration(state.folder);
    const configFingerprint = this.events.configurationFingerprint(configuration);
    void this.runScan(state, generation, configuration, configFingerprint);
  }

  private async runScan(
    state: FolderState<Folder>,
    generation: number,
    configuration: FolderConfigurationValues,
    configFingerprint: string,
  ): Promise<void> {
    try {
      const result = await this.events.scanFolder(state.folder, configuration);
      if (this.disposed || state.disposed || this.states.get(state.key) !== state) return;
      if (this.events.currentFolder(state.key) !== state.folder) return;

      const liveConfiguration = this.events.readConfiguration(state.folder);
      const liveFingerprint = this.events.configurationFingerprint(liveConfiguration);
      if (liveFingerprint !== configFingerprint) {
        state.dirty = true;
        state.pendingRescan = true;
        return;
      }
      if (state.generation !== generation) {
        state.dirty = true;
        return;
      }

      const snapshot: FolderSnapshotRecord<Folder> = {
        folder: state.folder,
        key: state.key,
        generation,
        scannedAt: this.events.now(),
        package: result.package,
        dependencies: result.dependencies,
        configFingerprint,
      };
      this.snapshots.set(state.key, snapshot);
      this.events.publish(snapshot);
      if (!state.dirty && !state.pendingRescan) {
        this.resolveWaiters(state);
      }
    } catch {
      // The service scan wrapper converts scan failures into an ERROR Package,
      // so reaching here means an unexpected adapter failure. Keep the last
      // published snapshot, mark the state dirty and let the next explicit
      // event/refresh drive a retry.
      if (!state.disposed && this.states.get(state.key) === state) {
        state.dirty = true;
        if (state.timer === null) this.scheduleDebounced(state);
      }
    } finally {
      if (!this.disposed && !state.disposed && this.states.get(state.key) === state) {
        state.scanning = false;
        if (state.dirty) {
          if (state.pendingRescan || state.waiters.length > 0) {
            this.startScanIfIdle(state);
          } else if (state.timer === null) {
            this.scheduleDebounced(state);
          }
        } else if (state.waiters.length > 0) {
          const snapshot = this.snapshots.get(state.key);
          if (snapshot !== undefined && snapshot.generation === state.generation) {
            this.resolveWaiters(state);
          } else {
            state.dirty = true;
            state.pendingRescan = true;
            this.startScanIfIdle(state);
          }
        }
      }
    }
  }

  private scheduleDebounced(state: FolderState<Folder>): void {
    if (this.disposed || state.disposed) return;
    if (state.timer !== null) return;
    state.timer = this.timer.set(() => {
      state.timer = null;
      if (this.disposed || state.disposed || this.states.get(state.key) !== state) return;
      if (this.events.currentFolder(state.key) !== state.folder) return;
      state.pendingRescan = true;
      this.startScanIfIdle(state);
    }, this.debounceMs);
  }

  private resolveWaiters(state: FolderState<Folder>): void {
    const waiters = state.waiters;
    state.waiters = [];
    for (const resolve of waiters) resolve();
  }
}

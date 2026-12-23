/**
 * DSH-native Workspace navigation for the managed VS Code workspace target.
 *
 * Workspace identity and membership come only from DSH's Workspace Controller.
 * Per-Workspace last-used Session identity is a small browser-local preference;
 * Session existence, membership and archive state are revalidated before use.
 */
export interface WorkspaceSessionView {
  readonly workspaceId: string;
  readonly path: string;
  readonly sessionIds: readonly string[];
}
export interface WorkspaceSnapshotLike {
  readonly items: readonly WorkspaceSessionView[];
  readonly archivedSessionIds: readonly string[];
  readonly phase?: string;
}
export interface SessionSnapshotLike {
  readonly byId: Readonly<Record<string, unknown>>;
  readonly phase?: "pending" | "ready";
}
export interface SnapshotSource<T> {
  getSnapshot(): T;
  subscribe(listener: () => void): () => void;
}
export interface WorkspaceSessionNavigationEnvironment {
  readonly workspaces: {
    readonly list: SnapshotSource<WorkspaceSnapshotLike>;
    create(input: { path: string }): Promise<WorkspaceSessionView>;
  };
  readonly sessions: { readonly list: SnapshotSource<SessionSnapshotLike> };
  readonly uiWorkspace: {
    openSession(target: string): void;
    openWorkspace(workspaceId: string): Promise<void>;
  };
  getCurrentSessionId(): string | null;
  readonly currentSelection?: SnapshotSource<unknown>;
  readonly storage?: Pick<Storage, "getItem" | "setItem" | "removeItem">;
  readonly platform?: string;
  readonly log?: (event: string, data?: Record<string, unknown>) => void;
}
const STORAGE_KEY = "skill-studio.ca-mode.workspace-session.v1";
function normalizePath(value: string, platform: string): string {
  let result = value.replaceAll("\\", "/").replace(/\/+$/, "");
  if (platform === "win32") result = result.toLocaleLowerCase("en-US");
  return result;
}
function readMap(
  storage: WorkspaceSessionNavigationEnvironment["storage"],
): Record<string, string> {
  if (!storage) return {};
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const result: Record<string, string> = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (typeof value === "string" && key !== "" && value !== "") result[key] = value;
    }
    return result;
  } catch {
    return {};
  }
}
export class WorkspaceSessionNavigation {
  private readonly env: WorkspaceSessionNavigationEnvironment;
  private readonly platform: string;
  private readonly lastUsed: Record<string, string>;
  private targetPath: string | null = null;
  private appliedWorkspaceId: string | null = null;
  private disposed = false;
  private reconcileAgain = false;
  private activeReconcile: Promise<void> | null = null;
  private readonly readyWaiters = new Set<() => void>();
  private readonly sessionReadyWaiters = new Set<() => void>();
  private targetRevision = 0;
  private readonly targetChangeWaiters = new Set<() => void>();
  constructor(environment: WorkspaceSessionNavigationEnvironment) {
    this.env = environment;
    this.platform =
      environment.platform ?? (typeof process === "undefined" ? "" : process.platform);
    this.lastUsed = readMap(environment.storage);
  }
  start(): () => void {
    const stops = [
      this.env.workspaces.list.subscribe(() => {
        this.resolveReadyWaiters();
        void this.reconcile();
      }),
      this.env.sessions.list.subscribe(() => {
        this.resolveSessionReadyWaiters();
        this.rememberCurrent();
        void this.reconcile();
      }),
    ];
    // The current main-view selection is an Observable snapshot owned by DSH UI.
    const current = this.env.currentSelection;
    if (current) stops.push(current.subscribe(() => this.rememberCurrent()));
    void this.reconcile();
    return () => {
      if (this.disposed) return;
      this.disposed = true;
      for (const stop of stops) stop();
      this.resolveReadyWaiters();
      this.resolveSessionReadyWaiters();
      for (const resolve of this.targetChangeWaiters) resolve();
      this.targetChangeWaiters.clear();
    };
  }
  setTargetPath(path: string | null): Promise<void> {
    if (this.disposed) return Promise.resolve();
    const nextPath = typeof path === "string" && path.trim() !== "" ? path : null;
    if (nextPath !== this.targetPath) {
      this.targetPath = nextPath;
      this.targetRevision += 1;
      for (const resolve of this.targetChangeWaiters) resolve();
      this.targetChangeWaiters.clear();
    }
    if (this.targetPath === null) this.appliedWorkspaceId = null;
    return this.reconcile();
  }
  private resolveReadyWaiters(): void {
    if (this.env.workspaces.list.getSnapshot().phase !== "ready" && !this.disposed) return;
    for (const resolve of this.readyWaiters) resolve();
    this.readyWaiters.clear();
  }
  private async waitForWorkspaceReady(revision: number): Promise<void> {
    if (this.disposed || this.env.workspaces.list.getSnapshot().phase === "ready") return;
    await new Promise<void>((resolve) => {
      const finish = () => {
        this.readyWaiters.delete(finish);
        this.targetChangeWaiters.delete(finish);
        resolve();
      };
      this.readyWaiters.add(finish);
      this.targetChangeWaiters.add(finish);
      // Close the subscribe/check race if the baseline arrived just before registration.
      this.resolveReadyWaiters();
      if (this.disposed || revision !== this.targetRevision) finish();
    });
  }
  private resolveSessionReadyWaiters(): void {
    if (this.env.sessions.list.getSnapshot().phase !== "ready" && !this.disposed) return;
    for (const resolve of this.sessionReadyWaiters) resolve();
    this.sessionReadyWaiters.clear();
  }
  private async waitForSessionReady(revision: number): Promise<void> {
    if (this.disposed || this.env.sessions.list.getSnapshot().phase === "ready") return;
    await new Promise<void>((resolve) => {
      const finish = () => {
        this.sessionReadyWaiters.delete(finish);
        this.targetChangeWaiters.delete(finish);
        resolve();
      };
      this.sessionReadyWaiters.add(finish);
      this.targetChangeWaiters.add(finish);
      this.resolveSessionReadyWaiters();
      if (this.disposed || revision !== this.targetRevision) finish();
    });
  }
  private async waitForTargetChange(revision: number): Promise<void> {
    if (this.disposed || revision !== this.targetRevision) return;
    await new Promise<void>((resolve) => {
      this.targetChangeWaiters.add(resolve);
      if (this.disposed || revision !== this.targetRevision) {
        this.targetChangeWaiters.delete(resolve);
        resolve();
      }
    });
  }
  private persist(): void {
    try {
      this.env.storage?.setItem(STORAGE_KEY, JSON.stringify(this.lastUsed));
    } catch {
      /* storage is optional */
    }
  }
  private rememberCurrent(): void {
    if (this.disposed) return;
    const sessionId = this.env.getCurrentSessionId();
    if (!sessionId || this.appliedWorkspaceId === null) return;
    const snapshot = this.env.workspaces.list.getSnapshot();
    if (snapshot.phase === "pending") return;
    if (snapshot.archivedSessionIds.includes(sessionId)) return;
    const workspace = snapshot.items.find((item) => item.sessionIds.includes(sessionId));
    if (!workspace || workspace.workspaceId !== this.appliedWorkspaceId) return;
    if (this.lastUsed[workspace.workspaceId] === sessionId) return;
    this.lastUsed[workspace.workspaceId] = sessionId;
    this.persist();
  }
  private reconcile(): Promise<void> {
    if (this.disposed) return Promise.resolve();
    this.reconcileAgain = true;
    if (this.activeReconcile !== null) return this.activeReconcile;
    this.activeReconcile = (async () => {
      while (this.reconcileAgain && !this.disposed) {
        this.reconcileAgain = false;
        await this.reconcileOnce();
      }
    })().finally(() => {
      this.activeReconcile = null;
      if (this.reconcileAgain && !this.disposed) void this.reconcile();
    });
    return this.activeReconcile;
  }
  private async reconcileOnce(): Promise<void> {
    const path = this.targetPath;
    const revision = this.targetRevision;
    if (path === null) return;
    await this.waitForWorkspaceReady(revision);
    if (this.disposed || this.targetPath !== path || this.targetRevision !== revision) return;
    await this.waitForSessionReady(revision);
    if (this.disposed || this.targetPath !== path || this.targetRevision !== revision) return;
    const snapshot = this.env.workspaces.list.getSnapshot();
    let target = snapshot.items.find(
      (item) => normalizePath(item.path, this.platform) === normalizePath(path, this.platform),
    );
    if (!target) {
      this.appliedWorkspaceId = null;
      this.env.log?.("ca-mode.workspace-session.register", {});
      try {
        // DSH's native Workspace Controller is idempotent by canonical path.
        target = await this.env.workspaces.create({ path });
      } catch (error) {
        this.env.log?.("ca-mode.workspace-session.register-failed", {
          error: error instanceof Error ? error.message : String(error),
        });
        return;
      }
      if (this.disposed || this.targetPath !== path || this.targetRevision !== revision) return;
    }
    if (this.appliedWorkspaceId === target.workspaceId) return;
    const current = this.env.getCurrentSessionId();
    const archived = new Set(snapshot.archivedSessionIds);
    const remembered = this.lastUsed[target.workspaceId];
    const rememberedExists =
      remembered !== undefined &&
      target.sessionIds.includes(remembered) &&
      !archived.has(remembered) &&
      this.env.sessions.list.getSnapshot().byId[remembered] !== undefined;
    if (
      current &&
      target.sessionIds.includes(current) &&
      !archived.has(current) &&
      (!rememberedExists || remembered === current)
    ) {
      this.appliedWorkspaceId = target.workspaceId;
      this.rememberCurrent();
      return;
    }
    this.appliedWorkspaceId = target.workspaceId;
    if (rememberedExists) {
      this.env.log?.("ca-mode.workspace-session.restore", {
        workspaceId: target.workspaceId,
        source: "last-used",
      });
      this.env.uiWorkspace.openSession(remembered);
      return;
    }
    if (remembered !== undefined) {
      delete this.lastUsed[target.workspaceId];
      this.persist();
    }
    this.env.log?.("ca-mode.workspace-session.connect", {
      workspaceId: target.workspaceId,
      source: "native-workspace",
    });
    try {
      await Promise.race([
        this.env.uiWorkspace.openWorkspace(target.workspaceId),
        this.waitForTargetChange(revision),
      ]);
    } catch (error) {
      if (this.targetPath === path && !this.disposed) this.appliedWorkspaceId = null;
      this.env.log?.("ca-mode.workspace-session.connect-failed", {
        workspaceId: target.workspaceId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
}

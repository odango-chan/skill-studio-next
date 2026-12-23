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
}
export interface SnapshotSource<T> {
  getSnapshot(): T;
  subscribe(listener: () => void): () => void;
}
export interface WorkspaceSessionNavigationEnvironment {
  readonly workspaces: { readonly list: SnapshotSource<WorkspaceSnapshotLike>; create(input: { path: string }): Promise<WorkspaceSessionView> };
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
function readMap(storage: WorkspaceSessionNavigationEnvironment["storage"]): Record<string, string> {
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
  private reconciling = false;
  private reconcileAgain = false;
  constructor(environment: WorkspaceSessionNavigationEnvironment) {
    this.env = environment;
    this.platform = environment.platform ?? (typeof process === "undefined" ? "" : process.platform);
    this.lastUsed = readMap(environment.storage);
  }
  start(): () => void {
    const stops = [
      this.env.workspaces.list.subscribe(() => { void this.reconcile(); }),
      this.env.sessions.list.subscribe(() => { this.rememberCurrent(); void this.reconcile(); }),
    ];
    // The current main-view selection is an Observable snapshot owned by DSH UI.
    const current = this.env.currentSelection;
    if (current) stops.push(current.subscribe(() => this.rememberCurrent()));
    this.rememberCurrent();
    void this.reconcile();
    return () => {
      if (this.disposed) return;
      this.disposed = true;
      for (const stop of stops) stop();
    };
  }
  setTargetPath(path: string | null): void {
    if (this.disposed) return;
    this.targetPath = typeof path === "string" && path.trim() !== "" ? path : null;
    if (this.targetPath === null) this.appliedWorkspaceId = null;
    void this.reconcile();
  }
  private persist(): void {
    try { this.env.storage?.setItem(STORAGE_KEY, JSON.stringify(this.lastUsed)); } catch { /* storage is optional */ }
  }
  private rememberCurrent(): void {
    if (this.disposed) return;
    const sessionId = this.env.getCurrentSessionId();
    if (!sessionId) return;
    const snapshot = this.env.workspaces.list.getSnapshot();
    if (snapshot.phase === "pending") return;
    if (snapshot.archivedSessionIds.includes(sessionId)) return;
    const workspace = snapshot.items.find(item => item.sessionIds.includes(sessionId));
    if (!workspace) return;
    if (this.lastUsed[workspace.workspaceId] === sessionId) return;
    this.lastUsed[workspace.workspaceId] = sessionId;
    this.persist();
  }
  private async reconcile(): Promise<void> {
    if (this.disposed) return;
    if (this.reconciling) { this.reconcileAgain = true; return; }
    this.reconciling = true;
    try {
      do {
        this.reconcileAgain = false;
        const path = this.targetPath;
        if (path === null) continue;
        const snapshot = this.env.workspaces.list.getSnapshot();
        if (snapshot.phase === "pending") continue;
        const target = snapshot.items.find(item =>
          normalizePath(item.path, this.platform) === normalizePath(path, this.platform));
        if (!target) {
          this.appliedWorkspaceId = null;
          this.env.log?.("ca-mode.workspace-session.register", {});
          try {
            // DSH's native Workspace Controller is idempotent by canonical path.
            await this.env.workspaces.create({ path });
            if (this.targetPath === path && !this.disposed) this.reconcileAgain = true;
          } catch (error) {
            this.env.log?.("ca-mode.workspace-session.register-failed", {
              error: error instanceof Error ? error.message : String(error),
            });
          }
          continue;
        }
        if (this.appliedWorkspaceId === target.workspaceId) continue;
        const current = this.env.getCurrentSessionId();
        const archived = new Set(snapshot.archivedSessionIds);
        if (current && target.sessionIds.includes(current) && !archived.has(current)) {
          this.appliedWorkspaceId = target.workspaceId;
          this.rememberCurrent();
          continue;
        }
        const remembered = this.lastUsed[target.workspaceId];
        const rememberedExists = remembered !== undefined
          && target.sessionIds.includes(remembered)
          && !archived.has(remembered)
          && this.env.sessions.list.getSnapshot().byId[remembered] !== undefined;
        this.appliedWorkspaceId = target.workspaceId;
        if (rememberedExists) {
          this.env.log?.("ca-mode.workspace-session.restore", { workspaceId: target.workspaceId, source: "last-used" });
          this.env.uiWorkspace.openSession(remembered);
          continue;
        }
        if (remembered !== undefined) {
          delete this.lastUsed[target.workspaceId];
          this.persist();
        }
        this.env.log?.("ca-mode.workspace-session.connect", { workspaceId: target.workspaceId, source: "native-workspace" });
        try {
          await this.env.uiWorkspace.openWorkspace(target.workspaceId);
        } catch (error) {
          if (this.targetPath === path && !this.disposed) this.appliedWorkspaceId = null;
          this.env.log?.("ca-mode.workspace-session.connect-failed", {
            workspaceId: target.workspaceId,
            error: error instanceof Error ? error.message : String(error),
          });
        }
      } while (this.reconcileAgain && !this.disposed);
    } finally {
      this.reconciling = false;
    }
  }
}

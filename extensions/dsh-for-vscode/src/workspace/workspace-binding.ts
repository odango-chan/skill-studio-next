/**
 * Workspace binding: which workspace root the controlled DSH Chat may open files
 * in (C3 core, `vscode`-free).
 *
 * The product decision encoded here is **no implicit guessing**:
 *
 *  - exactly one `file:` folder is the only case where the extension follows the
 *    workspace automatically (`FOLLOW`);
 *  - a multi-root window is `UNBOUND_MULTI_ROOT` and **never** falls back to
 *    `workspaceFolders[0]`; the Owner decision for a default active root is still
 *    pending, so the snapshot carries `multi-root-default-active-root:PENDING_OWNER_DECISION`
 *    and only an explicit {@link WorkspaceBinding.selectActiveRoot} may pick one;
 *  - a non-`file` single folder is `UNBOUND` (nothing this extension can open);
 *  - `MANUAL` is produced **only** by explicit user selection, and a folder change
 *    never silently overrides it.
 *
 * The extension entry point supplies `vscode.workspace.workspaceFolders` as plain
 * {@link WorkspaceRoot} facts; this module must stay free of `vscode` imports so
 * the whole policy is unit-testable without an editor host.
 */

import path from "node:path";

/** Explicit binding states. There are no heuristics between them. */
export const WORKSPACE_BINDING_STATE = {
  /** One `file:` root; the active root follows the workspace. */
  FOLLOW: "FOLLOW",
  /** The user explicitly selected the active root. */
  MANUAL: "MANUAL",
  /** No usable active root (no folder or an unsupported single folder). */
  UNBOUND: "UNBOUND",
  /** Several folders; the active root needs an explicit user selection. */
  UNBOUND_MULTI_ROOT: "UNBOUND_MULTI_ROOT",
} as const;

export type WorkspaceBindingState =
  (typeof WORKSPACE_BINDING_STATE)[keyof typeof WORKSPACE_BINDING_STATE];

/** One workspace folder, as facts (never a `vscode.Uri`). */
export interface WorkspaceRoot {
  uri: string;
  fsPath: string;
  name: string;
  scheme: string;
}

/** Immutable description of the current binding, safe to log or render. */
export interface WorkspaceBindingSnapshot {
  state: WorkspaceBindingState;
  activeRoot: WorkspaceRoot | null;
  rootCount: number;
  reason: string;
  notes: string[];
}

/** Structured log sink; the extension wires its output channel here. */
type LogSink = (event: string, data?: Record<string, unknown>) => void;

/** Note attached while the multi-root default active root is undecided. */
const MULTI_ROOT_PENDING_NOTE = "multi-root-default-active-root:PENDING_OWNER_DECISION";

/** The internal default decision for a folder list (no user override applied). */
interface BindingPlan {
  state: WorkspaceBindingState;
  activeRoot: WorkspaceRoot | null;
  reason: string;
  notes: string[];
}

/** Copy root facts so a caller cannot mutate the binding's state afterwards. */
function cloneRoot(root: WorkspaceRoot): WorkspaceRoot {
  return {
    uri: root.uri,
    fsPath: root.fsPath,
    name: root.name,
    scheme: root.scheme,
  };
}

/** Copy the folder list (defensively; a non-array means "no folders"). */
function cloneFolders(folders: readonly WorkspaceRoot[] | undefined): WorkspaceRoot[] {
  if (!Array.isArray(folders)) return [];
  return folders.map((folder) => cloneRoot(folder));
}

/**
 * The default rules, applied on construction, after folder changes and by
 * {@link WorkspaceBinding.restoreFollow}. They never pick a multi-root default.
 */
function defaultPlan(folders: readonly WorkspaceRoot[]): BindingPlan {
  if (folders.length === 0) {
    return {
      state: WORKSPACE_BINDING_STATE.UNBOUND,
      activeRoot: null,
      reason: "no-workspace-folder",
      notes: [],
    };
  }
  if (folders.length === 1) {
    const only = folders[0];
    if (only !== undefined && only.scheme === "file") {
      return {
        state: WORKSPACE_BINDING_STATE.FOLLOW,
        activeRoot: cloneRoot(only),
        reason: "single-root-follow",
        notes: [],
      };
    }
    return {
      state: WORKSPACE_BINDING_STATE.UNBOUND,
      activeRoot: null,
      reason: "unsupported-root-scheme",
      notes: [],
    };
  }
  return {
    state: WORKSPACE_BINDING_STATE.UNBOUND_MULTI_ROOT,
    activeRoot: null,
    reason: "multi-root-needs-explicit-selection",
    notes: [MULTI_ROOT_PENDING_NOTE],
  };
}

/** Platform-correct path API: a win32 path must be parsed as win32 even on POSIX. */
function pathApiFor(platform: NodeJS.Platform): typeof path.win32 {
  return platform === "win32" ? path.win32 : path.posix;
}

/** Normalize a path with the chosen platform and case-fold it on win32. */
function normalizeForPlatform(value: string, platform: NodeJS.Platform): string {
  const pathApi = pathApiFor(platform);
  const normalized = pathApi.normalize(value);
  return platform === "win32" ? normalized.toLowerCase() : normalized;
}

/** Drop a trailing separator while keeping the platform root (`C:\`, `/`). */
function trimTrailingSeparators(value: string, pathApi: typeof path.win32): string {
  const root = pathApi.parse(value).root;
  let result = value;
  while (result.length > root.length && result.endsWith(pathApi.sep)) {
    result = result.slice(0, -1);
  }
  return result;
}

/**
 * Lexical containment: absolute-only, normalised, case-folded on win32 and
 * separator-boundary aware (`C:\w` never contains `C:\workspace2\x`).
 *
 * This is a lexical check only; it says nothing about symlinks, junctions or the
 * real on-disk location. The editor bridge re-checks the resolved real paths.
 */
function pathWithin(rootPath: string, candidatePath: string, platform: NodeJS.Platform): boolean {
  if (typeof rootPath !== "string" || rootPath === "") return false;
  if (typeof candidatePath !== "string" || candidatePath === "") return false;
  const pathApi = pathApiFor(platform);
  if (!pathApi.isAbsolute(rootPath) || !pathApi.isAbsolute(candidatePath)) return false;
  const root = trimTrailingSeparators(normalizeForPlatform(rootPath, platform), pathApi);
  const candidate = normalizeForPlatform(candidatePath, platform);
  if (root === "") return false;
  if (candidate === root) return true;
  const prefix = root.endsWith(pathApi.sep) ? root : `${root}${pathApi.sep}`;
  return candidate.startsWith(prefix);
}

/**
 * Which workspace root the controlled DSH Chat is allowed to open files in.
 *
 * All transitions are explicit: construction derives the default plan from the
 * folder facts, folder changes re-derive it without stealing a `MANUAL` selection,
 * and only {@link selectActiveRoot} produces `MANUAL`.
 */
export class WorkspaceBinding {
  private folders: WorkspaceRoot[];
  private state: WorkspaceBindingState;
  private activeRoot: WorkspaceRoot | null;
  private reason: string;
  private notes: string[];
  private readonly log: LogSink;

  constructor(
    options: {
      folders?: readonly WorkspaceRoot[];
      log?: (event: string, data?: Record<string, unknown>) => void;
    } = {},
  ) {
    this.log = typeof options.log === "function" ? options.log : () => {};
    this.folders = cloneFolders(options.folders);
    const plan = defaultPlan(this.folders);
    this.state = plan.state;
    this.activeRoot = plan.activeRoot;
    this.reason = plan.reason;
    this.notes = plan.notes;
    this.report("workspace.binding.initialized");
  }

  /** Current binding facts; the returned objects are copies. */
  snapshot(): WorkspaceBindingSnapshot {
    return {
      state: this.state,
      activeRoot: this.activeRoot === null ? null : cloneRoot(this.activeRoot),
      rootCount: this.folders.length,
      reason: this.reason,
      notes: [...this.notes],
    };
  }

  /**
   * Apply a new folder list.
   *
   * A `MANUAL` selection survives while its root uri is still present (a folder
   * rename or another folder being added must not silently override the user). If
   * the selected root disappeared, the default rules apply again and the snapshot
   * reports `folders-changed` so the change is observable to the caller.
   */
  updateFolders(folders: readonly WorkspaceRoot[]): WorkspaceBindingSnapshot {
    this.folders = cloneFolders(folders);
    if (this.state === WORKSPACE_BINDING_STATE.MANUAL) {
      const selectedUri = this.activeRoot === null ? null : this.activeRoot.uri;
      const stillPresent =
        selectedUri === null
          ? undefined
          : this.folders.find((folder) => folder.uri === selectedUri);
      if (stillPresent !== undefined) {
        // Keep the user's explicit choice; only refresh the root facts.
        this.activeRoot = cloneRoot(stillPresent);
        this.reason = "manual-selection";
        this.notes = [];
        this.report("workspace.binding.updated");
        return this.snapshot();
      }
      const plan = defaultPlan(this.folders);
      this.state = plan.state;
      this.activeRoot = plan.activeRoot;
      this.reason = "folders-changed";
      this.notes = plan.notes;
      this.report("workspace.binding.updated");
      return this.snapshot();
    }
    const plan = defaultPlan(this.folders);
    this.state = plan.state;
    this.activeRoot = plan.activeRoot;
    this.reason = plan.reason;
    this.notes = plan.notes;
    this.report("workspace.binding.updated");
    return this.snapshot();
  }

  /** Every root the window currently declares (the legal workspace root set). */
  roots(): WorkspaceRoot[] {
    return this.folders.map(cloneRoot);
  }

  /** Declared roots the editor bridge may open files in (`file:` scheme only). */
  fileRoots(): WorkspaceRoot[] {
    return this.folders.filter((folder) => folder.scheme === "file").map(cloneRoot);
  }

  /**
   * The declared `file:` root that lexically contains `fsPath`, or null.
   *
   * This is the declared root SET, deliberately independent of the active root: a
   * legal multi-root workspace may open a file in any declared root, while the
   * active root remains the workspace-follow / DSH cwd choice. The editor bridge
   * still applies the real-path check on top of this lexical answer.
   */
  declaredRootFor(
    fsPath: string,
    options: { platform?: NodeJS.Platform } = {},
  ): WorkspaceRoot | null {
    const platform = options.platform ?? process.platform;
    for (const folder of this.folders) {
      if (folder.scheme !== "file") continue;
      if (pathWithin(folder.fsPath, fsPath, platform)) return cloneRoot(folder);
    }
    return null;
  }

  /**
   * Apply the user's explicit active-root choice.
   *
   * This is the only path to `MANUAL`. An unknown uri is rejected without changing
   * state; with no folder at all the answer is `no-root`.
   */
  selectActiveRoot(
    uri: string,
  ):
    | { ok: true; snapshot: WorkspaceBindingSnapshot }
    | { ok: false; reason: "unknown-root" | "no-root" } {
    if (this.folders.length === 0) {
      this.log("workspace.binding.select-rejected", { reason: "no-root", rootCount: 0 });
      return { ok: false, reason: "no-root" };
    }
    const selected = this.folders.find((folder) => folder.uri === uri);
    if (selected === undefined) {
      this.log("workspace.binding.select-rejected", {
        reason: "unknown-root",
        rootCount: this.folders.length,
      });
      return { ok: false, reason: "unknown-root" };
    }
    this.state = WORKSPACE_BINDING_STATE.MANUAL;
    this.activeRoot = cloneRoot(selected);
    this.reason = "manual-selection";
    this.notes = [];
    this.log("workspace.binding.selected", {
      state: this.state,
      reason: this.reason,
      rootCount: this.folders.length,
    });
    return { ok: true, snapshot: this.snapshot() };
  }

  /** Drop the manual override and re-apply the default rules (never auto-picking). */
  restoreFollow(): WorkspaceBindingSnapshot {
    const plan = defaultPlan(this.folders);
    this.state = plan.state;
    this.activeRoot = plan.activeRoot;
    this.reason = plan.reason;
    this.notes = plan.notes;
    this.log("workspace.binding.follow-restored", {
      state: this.state,
      reason: this.reason,
      rootCount: this.folders.length,
    });
    return this.snapshot();
  }

  /**
   * Lexical containment of an absolute fs path against the **active** root.
   *
   * Rejects empty and relative paths, is case-insensitive on win32 and separator
   * boundary aware. The `platform` option exists for tests (the default is the
   * real host platform) and mirrors the editor bridge's platform handling.
   */
  containsPath(fsPath: string, options: { platform?: NodeJS.Platform } = {}): boolean {
    if (this.activeRoot === null) return false;
    return pathWithin(this.activeRoot.fsPath, fsPath, options.platform ?? process.platform);
  }

  /** Emit the minimal state report; paths are deliberately never logged. */
  private report(event: string): void {
    this.log(event, {
      state: this.state,
      reason: this.reason,
      rootCount: this.folders.length,
    });
  }
}

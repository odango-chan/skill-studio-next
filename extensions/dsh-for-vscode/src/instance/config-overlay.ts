/**
 * Per-instance directory layout and the read-only configuration overlays that let
 * a managed DSH answer with the user's own model and credentials.
 *
 * Rules enforced here:
 *
 *  - the user's credential document is **read, never copied and never edited**:
 *    the managed DSH resolves it through the overlay, exactly as the user's own
 *    DSH does;
 *  - the user's model/provider configuration is referenced as a `--patch` overlay,
 *    never rewritten into the managed profile;
 *  - everything the extension writes lives under one instance directory in the
 *    extension's global storage, so two VS Code windows can never collide.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export interface InstanceLayout {
  /** Directory that owns everything this extension writes for one instance. */
  directory: string;
  /** Isolated `DSH_HOME` of the managed instance. */
  home: string;
}

/** Directory layout of one managed instance. */
export function instanceLayout(globalStoragePath: string, instanceId: string): InstanceLayout {
  const directory = path.join(globalStoragePath, "dsh-instances", instanceId);
  return { directory, home: path.join(directory, "home") };
}

/**
 * The user's own `DSH_HOME` (never a managed instance home).
 *
 * `DSH_HOME` is honoured exactly like the DSH CLI does, falling back to `~/.dsh`.
 * A managed child process receives its own `DSH_HOME`, so this value must be read
 * from the Extension Host environment, not from a spawned child.
 */
export function resolveUserDshHome(
  env: NodeJS.ProcessEnv = process.env,
  home: string = os.homedir(),
): string {
  const configured = env.DSH_HOME;
  return typeof configured === "string" && configured.trim() !== ""
    ? configured
    : path.join(home, ".dsh");
}

/**
 * Path of the overlay that points the managed instance at the user's own
 * credential document.
 *
 * The document is read, never copied and never edited by this extension. The
 * managed DSH resolves `apiKeyEnv` references through it, exactly as the user's
 * own DSH does, so a managed instance can answer without re-entering keys.
 *
 * Returns null when the user has no credential document (nothing to reference).
 */
export function writeCredentialsOverlay(options: {
  instanceDirectory: string;
  userDshHome?: string;
  env?: NodeJS.ProcessEnv;
  home?: string;
}): string | null {
  const userHome =
    options.userDshHome ?? resolveUserDshHome(options.env ?? process.env, options.home);
  const document = path.join(userHome, ".credentials.yaml");
  if (!fs.existsSync(document)) return null;
  fs.mkdirSync(options.instanceDirectory, { recursive: true });
  const patchPath = path.join(options.instanceDirectory, "credentials.patch.yml");
  const patch = [
    "# Point this managed instance's credential store at the user's own document.",
    "# The file is read only by DSH; the SKILL Studio extension never writes it.",
    "- id: credentials",
    "  name: '@deepseek-ai/dsh-credentials-local'",
    "  config:",
    `    path: ${JSON.stringify(document)}`,
    "",
  ].join("\n");
  fs.writeFileSync(patchPath, patch, "utf8");
  return patchPath;
}

/**
 * Instance-scoped no-op loader overlay.
 *
 * The managed DSH process is identified by the fact that its command line embeds
 * the unique instance directory. The user's credential patch is optional (a user
 * without `~/.dsh/.credentials.yaml` has none), and model patches live outside the
 * instance directory, so without this overlay the identity check would classify
 * the service as foreign in exactly the ordinary no-custom-config path. An empty
 * YAML list is accepted by DSH and changes nothing, but keeps that proof available.
 */
export function writeInstanceIdentityOverlay(instanceDirectory: string): string {
  fs.mkdirSync(instanceDirectory, { recursive: true });
  const patchPath = path.join(instanceDirectory, "identity.patch.yml");
  fs.writeFileSync(patchPath, "[]\n", "utf8");
  return patchPath;
}

/**
 * Read-only model/provider configuration the user already uses.
 *
 * The DSH Desktop profile carries the user's provider/model selection. Passing that
 * patch file as a `--patch` overlay gives the managed instance the same model
 * without copying configuration into the user's profile. When the user configured
 * `dsh web` instead, the web profile's patch is used.
 *
 * Returns null when no candidate references a model provider.
 */
function patchMentionsModelConfig(file: string): boolean {
  try {
    return /agent-default-model|llm-pi-ai|llm-deepseek|opencode-console/u.test(
      fs.readFileSync(file, "utf8"),
    );
  } catch {
    return false;
  }
}

export function findUserModelPatch(
  options: { userDshHome?: string; env?: NodeJS.ProcessEnv; home?: string } = {},
): string | null {
  const userHome =
    options.userDshHome ?? resolveUserDshHome(options.env ?? process.env, options.home);
  const candidates = ["desktop", "web"].map((profile) =>
    path.join(userHome, "profiles", profile, "cordis.patch.yml"),
  );
  for (const candidate of candidates) {
    if (patchMentionsModelConfig(candidate)) return candidate;
  }
  return null;
}

/**
 * Every read-only model/provider patch the managed instance should overlay, in the
 * order DSH applies them: the user's profile patch first, then the user's
 * DSH_HOME-level user patch (`<DSH_HOME>/cordis.patch.yml`).
 *
 * The user-level patch is where provider plugins (for example `opencode-console`,
 * which registers the `opencode-go` provider) are usually wired. It must be applied
 * last, exactly as DSH applies it to the user's own profiles, so the effective
 * model configuration inside the managed instance matches the user's.
 */
export function findUserModelPatches(
  options: { userDshHome?: string; env?: NodeJS.ProcessEnv; home?: string } = {},
): string[] {
  const userHome =
    options.userDshHome ?? resolveUserDshHome(options.env ?? process.env, options.home);
  const patches: string[] = [];
  const profilePatch = findUserModelPatch(options);
  if (profilePatch !== null) patches.push(profilePatch);
  const homePatch = path.join(userHome, "cordis.patch.yml");
  if (patchMentionsModelConfig(homePatch)) patches.push(homePatch);
  return patches;
}

/** Where the managed instance's real working directory came from. */
export type WorkspaceCwdSource = "active-root" | "managed-neutral";

/**
 * State of the bound active workspace root.
 *
 * `INVALID` means the binding exists but is no longer a directory (deleted or a
 * plain file); `INACCESSIBLE` means it exists as a directory but cannot be
 * accessed (permissions, disconnected network share, failed probe). Neither may
 * be silently replaced by the managed-neutral directory.
 */
export type WorkspaceRootState =
  "UNBOUND" | "ACTIVE_ROOT_VALID" | "ACTIVE_ROOT_INVALID" | "ACTIVE_ROOT_INACCESSIBLE";

/** Minimal filesystem surface used to inspect an active root (injectable in tests). */
export interface WorkspaceRootFileSystem {
  statSync(path: string): { isDirectory(): boolean };
  accessSync(path: string, mode?: number): void;
}

export interface WorkspaceRootInspection {
  state: WorkspaceRootState;
  /** The bound path, or null when no root is bound. */
  activeRoot: string | null;
  /** Machine-readable reason for an invalid/inaccessible root, otherwise null. */
  reason: string | null;
}

function errorCode(error: unknown): string {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === "string" ? code : "unknown";
}

/**
 * Inspect the bound active root without ever substituting another directory.
 *
 * The checks are deliberately ordered: existence/type first (`ENOENT`/`ENOTDIR`
 * is INVALID, a non-directory is INVALID), then accessibility (any failure is
 * INACCESSIBLE). A missing or unreadable network share is INACCESSIBLE, never
 * the neutral directory.
 */
export function inspectActiveWorkspaceRoot(
  activeRoot: string | null | undefined,
  options: { fs?: WorkspaceRootFileSystem } = {},
): WorkspaceRootInspection {
  const root =
    typeof activeRoot === "string" && activeRoot.trim() !== "" ? activeRoot.trim() : null;
  if (root === null) return { state: "UNBOUND", activeRoot: null, reason: null };
  const fileSystem: WorkspaceRootFileSystem = options.fs ?? fs;
  let stats: { isDirectory(): boolean };
  try {
    stats = fileSystem.statSync(root);
  } catch (error) {
    const code = errorCode(error);
    if (code === "ENOENT" || code === "ENOTDIR") {
      return { state: "ACTIVE_ROOT_INVALID", activeRoot: root, reason: "root-missing" };
    }
    return {
      state: "ACTIVE_ROOT_INACCESSIBLE",
      activeRoot: root,
      reason: `stat-failed:${code}`,
    };
  }
  if (!stats.isDirectory()) {
    return { state: "ACTIVE_ROOT_INVALID", activeRoot: root, reason: "not-a-directory" };
  }
  try {
    fileSystem.accessSync(root, fs.constants.R_OK | fs.constants.X_OK);
  } catch (error) {
    return {
      state: "ACTIVE_ROOT_INACCESSIBLE",
      activeRoot: root,
      reason: `access-failed:${errorCode(error)}`,
    };
  }
  return { state: "ACTIVE_ROOT_VALID", activeRoot: root, reason: null };
}

/** Resolved working directory for one managed instance (never a guess). */
export interface WorkspaceCwdPlan {
  state: WorkspaceRootState;
  /** Resolved cwd, or null when the bound root is invalid/inaccessible. */
  cwd: string | null;
  source: WorkspaceCwdSource | null;
  /** The bound active root this cwd follows, or null for UNBOUND. */
  activeRoot: string | null;
  /** Reason for an invalid/inaccessible root, otherwise null. */
  reason: string | null;
}

/** Name of the managed neutral working directory inside one instance directory. */
export const MANAGED_NEUTRAL_WORKSPACE = "workspace";

/**
 * Working directory a managed instance runs in.
 *
 * This is the single place where `WorkspaceBinding` and the real DSH process cwd
 * are unified:
 *
 *  - a bound active root (`FOLLOW` single local root, or an explicit `MANUAL`
 *    selection) becomes the DSH working directory — the Agent's file tools then
 *    operate on the same files the editor shows;
 *  - with no active root (`UNBOUND`, or `UNBOUND_MULTI_ROOT` before the user picks
 *    one) the instance runs in a **managed neutral directory** under its own
 *    instance directory. The user's home directory and `workspaceFolders[0]` are
 *    never used as a default workspace.
 *  - with a bound root that is missing, not a directory, or inaccessible the plan
 *    carries no cwd and an explicit invalid/inaccessible state. Returning the
 *    neutral directory here was the silent-fallback bug: the user would believe
 *    DSH still follows the project while the Agent ran somewhere else.
 *
 * The returned neutral path is not created here; call
 * {@link ensureManagedWorkspaceDirectory} before spawning in it.
 */
export function workspaceWorkingDirectory(options: {
  activeRoot?: string | null;
  instanceDirectory: string;
  fs?: WorkspaceRootFileSystem;
}): WorkspaceCwdPlan {
  const inspection = inspectActiveWorkspaceRoot(options.activeRoot, { fs: options.fs });
  if (inspection.state === "ACTIVE_ROOT_VALID" && inspection.activeRoot !== null) {
    return {
      state: inspection.state,
      cwd: inspection.activeRoot,
      source: "active-root",
      activeRoot: inspection.activeRoot,
      reason: null,
    };
  }
  if (
    inspection.state === "ACTIVE_ROOT_INVALID" ||
    inspection.state === "ACTIVE_ROOT_INACCESSIBLE"
  ) {
    return {
      state: inspection.state,
      cwd: null,
      source: null,
      activeRoot: inspection.activeRoot,
      reason: inspection.reason,
    };
  }
  return {
    state: "UNBOUND",
    cwd: path.join(options.instanceDirectory, MANAGED_NEUTRAL_WORKSPACE),
    source: "managed-neutral",
    activeRoot: null,
    reason: null,
  };
}

/** Create the managed neutral workspace directory for one instance. */
export function ensureManagedWorkspaceDirectory(instanceDirectory: string): string {
  const directory = path.join(instanceDirectory, MANAGED_NEUTRAL_WORKSPACE);
  fs.mkdirSync(directory, { recursive: true });
  return directory;
}

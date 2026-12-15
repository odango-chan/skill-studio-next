/**
 * The managed-instance orchestrator: start, adopt, restore, stop, heartbeat and
 * shutdown policy for the one DSH instance this VS Code window owns.
 *
 * This module is deliberately `vscode`-free. The extension entry point injects the
 * window identity, the global storage path, the SecretStorage surface and the
 * settings getters, which keeps the whole lifecycle testable against the real DSH
 * process without an Extension Host.
 *
 * Lifecycle invariants (each has a matching test):
 *
 *  - a new instance is only started when adoption of this window's own record did
 *    not report a still-live-but-unverifiable instance (never a silent duplicate);
 *  - only a verified identity may be killed; UNKNOWN never becomes GONE;
 *  - shutdown marks the record dormant and hands it to the detached reaper, which
 *    is what makes a real window close clean up while a reload keeps the session;
 *  - the launch token lives only in SecretStorage and is never logged.
 */

import type { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { PluginResourceMode } from "../plugins/bundled-plugin-path.js";
import type { PluginDefinition, PluginStatus } from "../plugins/plugin-manager.js";
import { PluginManager } from "../plugins/plugin-manager.js";
import { request as dshRequest } from "../transport/dsh-auth.js";
import { acquireInstanceClaim, claimHeld, releaseInstanceClaim } from "./claim.js";
import type {
  WorkspaceCwdSource,
  WorkspaceRootFileSystem,
  WorkspaceRootState,
} from "./config-overlay.js";
import {
  ensureManagedWorkspaceDirectory,
  findUserModelPatches,
  inspectActiveWorkspaceRoot,
  instanceLayout,
  resolveUserDshHome,
  workspaceWorkingDirectory,
  writeCredentialsOverlay,
} from "./config-overlay.js";
import type {
  DshCompatibility,
  InstanceRecord,
  InstanceRecordPatch,
  LogSink,
  Platform,
  RedeemedHost,
  RedeemLaunchToken,
  SecretStore,
  StopResult,
} from "./contracts.js";
import {
  HEARTBEAT_INTERVAL_MS,
  INSTANCE_ENV,
  INSTANCE_STATE,
  MANAGED_PROFILE,
  MANAGED_PROFILE_TEMPLATE,
  OWNER_ENV,
  OWNER_ID,
  RECORD_SCHEMA,
} from "./contracts.js";
import type { ProcessProbeFn } from "./identity.js";
import {
  chooseRestorable,
  cleanupStoppedRecord,
  commandFingerprint,
  createInstanceId,
  dshCompatibility,
  inspectAuthority,
  janitorDecision,
  launchSecretKey,
  missingServiceIdentity,
  recordedService,
  resolveStopTarget as resolveStopTargetIdentity,
  serviceRecordFields,
  stopVerified,
  verifyInstance,
  workspaceKey,
} from "./identity.js";
import type { HostStopResult, LauncherCandidate } from "./launcher.js";
import {
  buildDshWebArgs,
  DshHostProcess,
  detectDshVersion,
  findLauncher,
  resolveAutoStartCommand,
} from "./launcher.js";
import type { ListenerProbeFn, ProbeOptions } from "./probes.js";
import {
  isProbeFailed,
  killProcessTree,
  probeProcessAlive,
  probeWindowsListener,
  probeWindowsProcess,
} from "./probes.js";
import { spawnReaper } from "./reaper.js";
import { mergeInstanceRecords } from "./record-merge.js";
import { InstanceRegistry } from "./registry.js";

function asError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}

/** Apply the unconfirmed-cleanup lifecycle fields to one record. */
function withCleanupPending(record: InstanceRecord, reason: string, at: string): InstanceRecord {
  return {
    ...record,
    state: INSTANCE_STATE.CLEANUP_PENDING,
    cleanupReason: reason,
    cleanupAt: at,
    heartbeatAt: at,
    lastStopAttempt: {
      at,
      action: "cleanup",
      status: "unknown",
      reason,
    },
  } as InstanceRecord;
}

/** Error code for "an instance exists but could not be verified" (never a duplicate start). */
export const INSTANCE_UNVERIFIED = "INSTANCE_UNVERIFIED";

/** Raised when a live instance exists but its ownership cannot be proven. */
export class InstanceUnverifiedError extends Error {
  readonly code = INSTANCE_UNVERIFIED;
  constructor(message: string) {
    super(message);
    this.name = "InstanceUnverifiedError";
  }
}

/** What the extension entry point must provide; everything else is injectable in tests. */
export interface InstanceManagerOptions {
  extensionPath: string;
  globalStoragePath: string;
  windowId: string;
  windowProcessId?: number;
  workspaceFolders: readonly string[];
  /**
   * The bound active workspace root (`file:` fsPath) the DSH cwd must follow, or
   * null when the binding is UNBOUND / UNBOUND_MULTI_ROOT. A null answer never
   * falls back to `workspaceFolders[0]` or the user's home directory.
   */
  getActiveWorkspaceRoot?: () => string | null;
  extensionVersion: string;
  secretStore: SecretStore;
  log?: LogSink;
  env?: NodeJS.ProcessEnv;
  platform?: Platform;
  home?: string;
  now?: () => number;
  /** C1 default is undefined; C2 injects the real DSH launch-token handshake. */
  redeemLaunchToken?: RedeemLaunchToken;
  getAutoStartCommand?: () => string;
  getAutoStartTimeoutMs?: () => number;
  getStopOnExit?: () => boolean;
  isTrusted?: () => boolean;
  findLauncher?: (options: {
    platform: Platform;
    env: NodeJS.ProcessEnv;
  }) => LauncherCandidate | null;
  /** DSH version probe (tests inject; default runs the real CLI `--version`). */
  probeDshVersion?: (launcher: LauncherCandidate) => Promise<string | null>;
  spawnProcess?: typeof spawn;
  probeProcess?: ProcessProbeFn;
  probeListener?: ListenerProbeFn;
  /** Tri-state liveness probe for a recorded owning-window PID (tests inject). */
  probeAlive?: (pid: number) => Promise<boolean | null>;
  /** Process-tree kill primitive (tests inject; default is the one taskkill site). */
  killProcess?: (pid: number) => Promise<unknown>;
  /** Default cross-process claim wait for restore/stop operations. */
  claimWaitMs?: number;
  /** How long a verified stop waits for the recorded service to exit (tests inject). */
  stopGoneTimeoutMs?: number;
  /** Poll interval for that exit confirmation (tests inject). */
  stopGonePollMs?: number;
  claimHelperScript?: string;
  reaperScriptPath?: (name: string) => string;
  reaperGraceSeconds?: number;
  /** B plugin definitions the controlled profile should install/load (C4). */
  pluginDefinitions?: PluginDefinition[];
  /** VS Code Extension Mode used for plugin resource resolution (IR-03). */
  pluginSourceMode?: PluginResourceMode;
  /** Filesystem used to inspect the active workspace root (injectable in tests). */
  workspaceRootFs?: WorkspaceRootFileSystem;
}

/** Host facts the Chat transport needs. Contains no credential. */
export interface ManagerHostInfo {
  instanceId: string;
  authority: string;
  port: number;
  /** True when this call started a new instance; false when it adopted one. */
  started: boolean;
}

export interface AdoptResult {
  status: "adopted" | "none" | "blocked" | "error";
  reason?: string;
  instanceId?: string;
}

export interface ManagerStatus {
  ownsHost: boolean;
  instanceId: string | null;
  pid: number | null;
  authority: string | null;
  port: number | null;
  state: string | null;
  dshHome: string | null;
  dshVersion: string | null;
  running: boolean;
  lastError: string | null;
  /** Actual cwd recorded for the managed DSH process, or null when idle. */
  workspaceCwd: string | null;
  workspaceCwdSource: WorkspaceCwdSource | null;
}

/** Workspace-binding facts for the managed instance's real working directory. */
export interface ManagerWorkspaceStatus {
  /** The binding's current active root, or null when unbound. */
  activeRoot: string | null;
  /** Explicit state of that root (never a silent neutral fallback). */
  activeRootState: WorkspaceRootState;
  /** Machine-readable reason when the bound root is invalid/inaccessible. */
  activeRootError: string | null;
  /** cwd the running (or last) instance was started in, or null when idle. */
  cwd: string | null;
  cwdSource: WorkspaceCwdSource | null;
  /** True when the binding changed after start and DSH still runs in the old cwd. */
  restartRequired: boolean;
}

/** One interactive B-plugin lifecycle action exposed by the Quick Pick entry. */
export type ManagedPluginAction = "install" | "upgrade" | "enable" | "disable" | "uninstall";

export interface ManagerDiagnostics extends ManagerStatus {
  platform: string;
  extensionVersion: string;
  workspaceKey: string;
  windowId: string;
  workspace: ManagerWorkspaceStatus;
  dshCompatibility: DshCompatibility;
  host: Record<string, unknown>;
  instance: Record<string, unknown> | null;
  registry: Record<string, unknown>[];
  plugins: PluginStatus[];
}

/**
 * Owns one managed DSH instance for one VS Code window.
 *
 * Call order for the extension activation: `initialize()` (tombstone cleanup) then
 * `adopt()` (reload adoption, never starts anything). The Chat view later calls
 * `ensureInstance()`, which attempts adoption and only then starts a new host.
 */
export class DshInstanceManager {
  readonly registry: InstanceRegistry;
  private readonly options: InstanceManagerOptions;
  private readonly logSink: LogSink;
  private readonly platform: Platform;
  private readonly env: NodeJS.ProcessEnv;
  private readonly now: () => number;
  private readonly launchedHost: DshHostProcess;
  private readonly workspaceKeyValue: string;
  private readonly probeProcess: ProcessProbeFn;
  private readonly probeListener: ListenerProbeFn;
  private readonly probeAlive: (pid: number) => Promise<boolean | null>;

  record: InstanceRecord | null = null;
  hostInfo: ManagerHostInfo | null = null;
  ownsHost = false;
  lastError: string | null = null;
  dshVersion: string | null = null;
  compatibility: DshCompatibility;
  /** Last observed B plugin statuses in the controlled profile (C4). */
  plugins: PluginStatus[] = [];
  private pluginManager: PluginManager | null = null;
  private launcherForPlugins: LauncherCandidate | null = null;
  private heartbeatTimer: NodeJS.Timeout | null = null;
  private stopping = false;
  private initialized = false;
  private readonly childExitedHandler: (code: number | null, signal: string | null) => void;
  private childWatched = false;

  constructor(options: InstanceManagerOptions) {
    this.options = options;
    this.platform = options.platform ?? process.platform;
    this.env = options.env ?? process.env;
    this.now = options.now ?? (() => Date.now());
    this.logSink = options.log ?? (() => {});
    this.workspaceKeyValue = workspaceKey(options.workspaceFolders);
    this.probeProcess = options.probeProcess ?? probeWindowsProcess;
    this.probeListener = options.probeListener ?? probeWindowsListener;
    this.probeAlive =
      options.probeAlive ?? ((pid) => probeProcessAlive(pid, { platform: this.platform }));
    this.registry = new InstanceRegistry({
      directory: path.join(options.globalStoragePath, "dsh-instances"),
      log: this.logSink,
      now: this.now,
    });
    this.launchedHost = new DshHostProcess({
      spawnProcess: options.spawnProcess,
      log: this.logSink,
      platform: this.platform,
      env: this.env,
      now: this.now,
      probeProcess: this.probeProcess,
      probeListener: this.probeListener,
      killProcess: options.killProcess,
    });
    this.compatibility = dshCompatibility(null, { source: "not-probed" });
    this.childExitedHandler = (code, signal) => {
      void this.handleChildExit(code, signal);
    };
  }

  /** Structured logger prefixed by this subsystem. */
  private log(event: string, data?: Record<string, unknown>): void {
    this.logSink(`dshChat.${event}`, data);
  }

  /** Extension resource path inside the installed package (never the compiled `dist`). */
  private extensionResourcePath(name: string): string {
    if (this.options.reaperScriptPath && name === "reap-instance.ps1") {
      return this.options.reaperScriptPath(name);
    }
    return path.join(this.options.extensionPath, "resources", name);
  }

  /** Per-instance directory layout for one instance id. */
  instanceLayout(instanceId: string): { directory: string; home: string } {
    return instanceLayout(this.options.globalStoragePath, instanceId);
  }

  /** Absolute path of one instance's isolated `DSH_HOME`. */
  instanceHome(instanceId: string): string {
    return this.instanceLayout(instanceId).home;
  }

  /** Directory that owns everything this extension writes for one instance. */
  instanceDirectory(instanceId: string): string {
    return this.instanceLayout(instanceId).directory;
  }

  /**
   * One-time activation work: delete reaper tombstones whose service is re-proven
   * gone (the reaper cannot read SecretStorage, so the token cleanup happens here).
   */
  async initialize(): Promise<void> {
    if (this.initialized) return;
    this.initialized = true;
    await this.cleanupStoppedInstances();
  }

  /**
   * Adopt this window's own live instance as early as extension activation.
   *
   * An extension-host restart may restore the extension without the Chat view being
   * resolved yet (the Secondary Side Bar can be hidden). Waiting for the view before
   * adoption would leave the record `dormant`, so the detached reaper would
   * eventually stop a perfectly live instance and its session. This never launches a
   * host and never kills anything.
   */
  async adopt(): Promise<AdoptResult> {
    if (this.record || this.hostInfo) return { status: "adopted", reason: "already-owned" };
    try {
      await this.cleanupStoppedInstances();
      const restored = await this.restoreOwnedHost();
      if (!restored) return { status: "none" };
      this.hostInfo = restored.host;
      this.ownsHost = true;
      this.startHeartbeat();
      this.log("instance.activation-adopted", {
        instanceId: restored.host.instanceId,
        authority: restored.host.authority,
      });
      return { status: "adopted", instanceId: restored.host.instanceId };
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      const blocked = error instanceof InstanceUnverifiedError;
      this.log("instance.activation-adoption-failed", {
        reason,
        code: blocked ? INSTANCE_UNVERIFIED : null,
      });
      return { status: blocked ? "blocked" : "error", reason };
    }
  }

  /**
   * Restore this window's instance if one is adoptable, otherwise start a new one.
   *
   * Restoration is always attempted first: it covers the Chat-reopen and
   * extension-host-reload paths and re-verifies ownership before adopting. A failed
   * restore never falls through to a new start (that was the duplicate-instance
   * path); only a provably gone record lets a new instance be started.
   */
  async ensureInstance(): Promise<ManagerHostInfo> {
    if (this.hostInfo && this.record) {
      // A cached host must still be alive before it is reused: a crash between two
      // connect attempts (or a forced reconnect) must never hand the Chat a dead
      // upstream. The ChildProcess handle is the wrapper, so the recorded service
      // process is probed as well.
      const service = recordedService(this.record);
      const pid = service?.pid ?? this.record.pid;
      const live = await this.probeProcess(pid, { platform: this.platform }).catch(() => null);
      const serviceAlive = live !== null && !isProbeFailed(live);
      // With a recorded service identity, only the service process proves liveness:
      // the launcher wrapper may still look alive while the service already exited.
      const alive = service ? serviceAlive : this.launchedHost.running;
      if (alive) {
        return { ...this.hostInfo, started: false };
      }
      this.log("instance.ensure.stale-host", { instanceId: this.record.instanceId, pid });
      this.hostInfo = null;
      this.ownsHost = false;
    }
    let restored: { host: ManagerHostInfo } | null = null;
    if (this.record) {
      // A previous failed start may still hold the newest identity only in memory
      // (the last Registry write failed). Reconcile it now that writes may work
      // again, without regressing a newer coordinator's lifecycle state.
      const reconciled = this.persistReconciledRecord(
        this.record,
        "instance.ensure.identity-save-failed",
      );
      // On a failed write keep the full in-memory record (including its current
      // lifecycle state) rather than replacing it with the older persisted state.
      if (reconciled.saved) this.record = reconciled.record;
    }
    try {
      restored = await this.restoreOwnedHost();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.lastError = message;
      this.log("instance.ensure.restore-failed", { error: message });
      throw error;
    }
    if (restored) {
      this.hostInfo = restored.host;
      this.ownsHost = true;
      this.startHeartbeat();
      return { ...restored.host, started: false };
    }
    // No adoptable record remains. A failed start or unconfirmed stop may still
    // retain the launcher context: it must be proven gone before any new start.
    if (this.launchedHost.retainsContext) {
      let cleanup: HostStopResult | null = null;
      try {
        cleanup = await this.launchedHost.stop();
      } catch (error) {
        this.log("instance.ensure.context-stop-failed", { error: String(error) });
      }
      if (cleanup?.stopped !== true && cleanup?.neverStarted !== true) {
        this.log("instance.ensure.context-retained", {
          reason: cleanup?.reason ?? "stop-failed",
          wrapperExited: cleanup?.wrapperExited ?? null,
          serviceGone: cleanup?.serviceGone ?? null,
        });
        throw new InstanceUnverifiedError(
          `A previous managed DSH start/stop still has an unconfirmed stop context (${cleanup?.reason ?? "stop-failed"}); ` +
            "refusing to start a second instance until it is proven stopped.",
        );
      }
    }
    // The in-memory pointer is no longer valid once restore returned nothing; the
    // registry remains the durable source while unresolved records are checked.
    this.record = null;
    this.hostInfo = null;
    this.ownsHost = false;
    // Only after restore was attempted (and did not report an unverifiable live
    // instance) may the janitor touch stale records.
    await this.reapStaleInstances();
    // Any record for THIS window/workspace that survived the restore attempt is an
    // unresolved start/cleanup context. Never start a second DSH beside it.
    const unresolved = this.registry
      .list()
      .filter(
        (entry) =>
          entry &&
          entry.owner === OWNER_ID &&
          entry.windowId === this.options.windowId &&
          entry.workspaceKey === this.workspaceKeyValue &&
          entry.state !== INSTANCE_STATE.STOPPED &&
          entry.state !== INSTANCE_STATE.STALE,
      );
    if (unresolved.length > 0) {
      this.log("instance.ensure.unresolved-context", {
        instanceIds: unresolved.map((entry) => entry.instanceId),
        states: unresolved.map((entry) => entry.state),
      });
      throw new InstanceUnverifiedError(
        "An unfinished or unconfirmed managed DSH instance record still exists for this workspace; " +
          "refusing to start a second instance. Use SKILL Studio: Stop DSH to re-verify the instance.",
      );
    }
    const started = await this.startOwnHost();
    this.lastError = null;
    return started;
  }

  /**
   * Start a new managed instance and record its identity.
   *
   * A fresh instance is only persisted after the listening socket owner was
   * identified as this exact instance directory; a half-started host without a
   * provable identity is stopped instead of recorded.
   */
  private async startOwnHost(): Promise<ManagerHostInfo> {
    const configured = this.options.getAutoStartCommand?.() ?? "";
    const trusted = this.options.isTrusted?.() === true;
    const resolved = resolveAutoStartCommand({ configured, trusted, platform: this.platform });
    if (resolved.refusedReason !== null) {
      this.log("instance.autostart.refused", {
        reason: resolved.refusedReason,
        configured: configured !== "",
        isTrusted: trusted,
      });
      throw new Error(
        "The workspace is in Restricted Mode, so the configured `skillStudio.dshChat.autoStartCommand` launcher was not started. " +
          "Trust the workspace, or configure that machine-scoped launcher in your user settings, then retry.",
      );
    }
    const launcher =
      resolved.command !== null
        ? { command: resolved.command, args: [], label: "configured" }
        : this.findDshLauncher();
    if (!launcher) {
      throw new Error(
        "No DSH launcher was found. Install DSH Desktop, or put `dsh` on PATH, and retry.",
      );
    }
    await this.probeDshCompatibility(launcher);

    const instanceId = createInstanceId();
    const layout = this.instanceLayout(instanceId);
    // DSH creates a fresh profile with `mkdtemp` under `<DSH_HOME>/profiles`; that
    // parent must exist, otherwise a first-ever instance dies with ENOENT before
    // printing its launch URL. Create it explicitly instead of relying on an older
    // instance having populated the home.
    fs.mkdirSync(path.join(layout.home, "profiles"), { recursive: true });
    const profileDirectory = path.join(layout.home, "profiles", MANAGED_PROFILE);
    let profileExists = fs.existsSync(profileDirectory);
    // C4: the first managed instance bootstraps its own profile from the shipped
    // web template and installs the independent B plugins into it BEFORE boot, so
    // the plugins are loaded on the first page. Failures are logged and never
    // block the real Chat.
    const pluginManager = this.createPluginManager(layout.home, launcher);
    if (!profileExists) {
      const bootstrap = await pluginManager.ensureProfile().catch((error: unknown) => ({
        created: false,
        ok: false,
        error: String(error),
      }));
      if (!bootstrap.ok) {
        this.log("plugins.profile.bootstrap-failed", { error: bootstrap.error });
      }
      profileExists = fs.existsSync(profileDirectory);
    }
    if (profileExists) {
      const defaults = await pluginManager.ensureDefaultPlugins().catch((error: unknown) => ({
        statuses: this.plugins,
        chatUsable: true,
        summary: `plugin setup failed: ${String(error)}`,
      }));
      this.plugins = defaults.statuses;
      this.log("plugins.first-instance.setup", {
        summary: defaults.summary,
        chatUsable: defaults.chatUsable,
        states: defaults.statuses.map((status) => `${status.id}:${status.state}`),
      });
    }
    const patchPaths: string[] = [];
    // Read-only references to the user's own configuration; no credential content
    // is copied into this instance.
    const credentialsPatch = writeCredentialsOverlay({
      instanceDirectory: layout.directory,
      env: this.env,
      home: this.options.home ?? os.homedir(),
    });
    if (credentialsPatch) patchPaths.push(credentialsPatch);
    // The user's own model configuration, read-only: profile patch first, then the
    // DSH_HOME-level user patch (where provider plugins such as opencode-console
    // register their adapter), in the same order DSH applies them.
    for (const userPatch of findUserModelPatches({
      env: this.env,
      home: this.options.home ?? os.homedir(),
    })) {
      patchPaths.push(userPatch);
    }
    // Unify WorkspaceBinding and the real DSH process cwd: follow the bound active
    // root, otherwise use a managed neutral directory. The user's home directory and
    // `workspaceFolders[0]` are never a default workspace.
    const activeRoot = this.options.getActiveWorkspaceRoot?.() ?? null;
    const cwdPlan = workspaceWorkingDirectory({
      activeRoot,
      instanceDirectory: layout.directory,
      fs: this.options.workspaceRootFs,
    });
    if (cwdPlan.cwd === null || cwdPlan.source === null) {
      // A bound but invalid/inaccessible root must NOT be silently replaced by the
      // managed-neutral directory: the user would believe DSH follows the project.
      this.log("instance.workspace-root.invalid", {
        state: cwdPlan.state,
        reason: cwdPlan.reason,
      });
      throw new Error(
        `The bound DSH workspace root "${cwdPlan.activeRoot ?? activeRoot ?? ""}" is not usable ` +
          `(${cwdPlan.state}: ${cwdPlan.reason ?? "unknown"}). Refusing to start the Agent in a different directory; ` +
          "restore the folder, or explicitly select another root / unbind the workspace.",
      );
    }
    const cwd = cwdPlan.cwd;
    const cwdSource = cwdPlan.source;
    if (cwdSource === "managed-neutral") {
      try {
        ensureManagedWorkspaceDirectory(layout.directory);
      } catch (error) {
        throw new Error(
          `could not create the managed neutral DSH workspace directory: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    }
    this.log("instance.workspace.cwd", { source: cwdSource, state: cwdPlan.state });
    const args = buildDshWebArgs({
      profile: MANAGED_PROFILE,
      fromDefaultProfile: profileExists ? null : MANAGED_PROFILE_TEMPLATE,
      patchPaths,
    });
    const timeoutMs =
      Number(this.options.getAutoStartTimeoutMs?.()) > 0
        ? Number(this.options.getAutoStartTimeoutMs?.())
        : undefined;
    const startedAt = new Date(this.now()).toISOString();
    let record: InstanceRecord = {
      schema: RECORD_SCHEMA,
      instanceId,
      owner: OWNER_ID,
      ownerMarker: this.launchedHost.ownerMarker,
      windowId: this.options.windowId,
      windowProcessId: this.options.windowProcessId ?? process.pid,
      workspaceKey: this.workspaceKeyValue,
      workspaceFolders: [...this.options.workspaceFolders],
      workspaceCwd: cwd,
      workspaceCwdSource: cwdSource,
      pid: 0,
      processCreationTime: null,
      executablePath: null,
      serviceCommandLine: null,
      instanceDirectory: layout.directory,
      service: null,
      authority: null,
      port: 0,
      launcherPid: null,
      launcherCreationTime: null,
      launcherExecutablePath: null,
      launcherCommandLine: null,
      launcher: launcher.label,
      commandFingerprint: commandFingerprint({ launcher: launcher.command, args }),
      args,
      dshHome: layout.home,
      profile: MANAGED_PROFILE,
      fromDefaultProfile: profileExists ? null : MANAGED_PROFILE_TEMPLATE,
      patchPaths,
      startedAt,
      heartbeatAt: startedAt,
      state: INSTANCE_STATE.STARTING,
      extensionVersion: this.options.extensionVersion,
      dshVersion: this.dshVersion,
    } as InstanceRecord;
    // Persist the launch INTENT before the DSH process exists. A Registry failure
    // here aborts without spawning anything; an Extension Host reload can then see
    // the unfinished start instead of silently creating a second instance.
    this.registry.save(record);
    this.log("instance.starting", { instanceId, cwd, cwdSource });
    let launched: Awaited<ReturnType<DshHostProcess["start"]>>;
    try {
      launched = await this.launchedHost.start({
        launcher,
        args,
        timeoutMs,
        dshHome: layout.home,
        instanceId,
        instanceDirectory: layout.directory,
        // The managed instance runs in the bound active root, or in the managed
        // neutral directory when the workspace is unbound.
        cwd,
      });
    } catch (error) {
      return await this.cleanupFailedStart(instanceId, record, asError(error));
    }
    // Record the launch authority + wrapper facts as soon as they exist. Even if
    // the service identity probe below fails, a reload can find a listener for
    // this unique instance directory and finish the cleanup without guessing.
    const authority = `127.0.0.1:${launched.port}`;
    const wrapperInfo = await this.probeProcess(launched.pid ?? 0, {
      includeCommandLine: true,
    }).catch(() => null);
    const wrapperIdentity = wrapperInfo && !isProbeFailed(wrapperInfo) ? wrapperInfo : null;
    record = {
      ...record,
      launcherPid: launched.pid,
      launcherCreationTime: wrapperIdentity ? wrapperIdentity.creationTime : null,
      launcherExecutablePath: wrapperIdentity ? wrapperIdentity.executablePath : launcher.command,
      launcherCommandLine: wrapperIdentity?.commandLine ?? null,
      launcher: launched.launcher,
      port: launched.port,
      authority,
    };
    try {
      this.registry.save(record);
    } catch (error) {
      return await this.cleanupFailedStart(instanceId, record, asError(error));
    }

    // The `ChildProcess` handle is the launcher wrapper (`cmd.exe` → `dsh.cmd`) on
    // Windows, not the Electron/Node process that actually serves DSH. Record the
    // **listening socket owner** instead: that is the service. The wrapper PID is
    // kept only as cleanup metadata. Without this, a wrapper that disappears while
    // the server keeps serving makes a live instance look "process-gone", and the
    // next activation starts a second DSH instance while the first becomes an
    // orphan.
    let service: {
      pid: number;
      creationTime: string;
      executablePath: string;
      commandLine?: string;
    } | null = null;
    try {
      if (this.platform === "win32") {
        const authorityFacts = await inspectAuthority(
          { port: launched.port, instanceDirectory: layout.directory },
          { probeListener: this.probeListener, platform: this.platform },
        );
        if (authorityFacts.status !== "match" || !authorityFacts.process) {
          throw new Error(
            `The DSH launch URL was printed, but the service process could not be identified ` +
              `(${authorityFacts.status}). Refusing to record an unverifiable instance.`,
          );
        }
        service = authorityFacts.process;
      } else {
        const info = await this.probeProcess(launched.pid ?? 0, { includeCommandLine: true });
        service = info && !isProbeFailed(info) ? info : null;
      }
      const serviceFields = service
        ? serviceRecordFields(service, {
            port: launched.port,
            authority,
            instanceDirectory: layout.directory,
          })
        : {
            schema: RECORD_SCHEMA,
            pid: launched.pid ?? 0,
            processCreationTime: null,
            executablePath: launcher.command,
            service: null,
          };
      if (this.platform === "win32") {
        // Never continue a start whose identity cannot authorise a later verified
        // stop: an incomplete identity is UNKNOWN, not "verified with fewer checks".
        const missing = missingServiceIdentity({
          ...serviceFields,
          schema: RECORD_SCHEMA,
        } as InstanceRecord);
        if (missing) {
          throw new Error(
            `The DSH service identity is incomplete (missing ${missing}); refusing to record an instance whose stop could not be identity-verified.`,
          );
        }
      }
      record = {
        ...record,
        ...(serviceFields as InstanceRecord),
        schema: RECORD_SCHEMA,
        instanceId,
        owner: OWNER_ID,
        ownerMarker: this.launchedHost.ownerMarker,
        windowId: this.options.windowId,
        windowProcessId: this.options.windowProcessId ?? process.pid,
        workspaceKey: this.workspaceKeyValue,
        workspaceFolders: [...this.options.workspaceFolders],
        workspaceCwd: cwd,
        workspaceCwdSource: cwdSource,
        launcherPid: launched.pid,
        launcherCreationTime: wrapperIdentity ? wrapperIdentity.creationTime : null,
        launcherExecutablePath: wrapperIdentity ? wrapperIdentity.executablePath : launcher.command,
        launcherCommandLine: wrapperIdentity?.commandLine ?? null,
        launcher: launched.launcher,
        commandFingerprint: commandFingerprint({ launcher: launcher.command, args }),
        args,
        dshHome: layout.home,
        instanceDirectory: layout.directory,
        profile: MANAGED_PROFILE,
        fromDefaultProfile: profileExists ? null : MANAGED_PROFILE_TEMPLATE,
        patchPaths,
        authority,
        port: launched.port,
        startedAt,
        heartbeatAt: new Date(this.now()).toISOString(),
        state: INSTANCE_STATE.STARTING,
        extensionVersion: this.options.extensionVersion,
        dshVersion: this.dshVersion,
      } as InstanceRecord;
      // Persist the full service identity while the start is still incomplete: a
      // reload can then prove the service gone (or kill only this verified
      // identity) instead of leaking an unreachable process.
      this.registry.save(record);
    } catch (error) {
      return await this.cleanupFailedStart(instanceId, record, asError(error));
    }
    try {
      // The launch URL is the credential: keep it in SecretStorage only. It is
      // never written to the registry, a log or a public URL.
      await this.storeLaunchUrl(instanceId, launched.url);
      if (this.options.redeemLaunchToken) {
        const redeemed = await this.redeemAndValidate(launched.url, authority);
        if (!redeemed) {
          throw new Error(
            "the DSH launch token was rejected at its own launch authority; refusing to record an unauthenticated instance",
          );
        }
      }
      const host = { instanceId, authority, port: launched.port, started: true };
      if (record.service) {
        record.service.authority = authority;
        record.service.port = launched.port;
      }
      record = {
        ...record,
        state: INSTANCE_STATE.RUNNING,
        heartbeatAt: new Date(this.now()).toISOString(),
      } as InstanceRecord;
      this.registry.save(record);
      this.record = record;
      this.hostInfo = host;
      this.ownsHost = true;
      this.startHeartbeat();
      this.watchChildExit();
      this.log("instance.started", {
        instanceId,
        port: launched.port,
        pid: record.pid,
        launcher: launched.launcher,
        dshVersion: this.dshVersion,
      });
      // C4: verify the installed B plugins are actually loaded by the booted page.
      await this.refreshPluginStatuses(true).catch((error: unknown) => {
        this.log("plugins.verify.failed", { error: String(error) });
      });
      return host;
    } catch (error) {
      return await this.cleanupFailedStart(instanceId, record, asError(error));
    }
  }

  /**
   * Unified cleanup for every start failure after the launch intent was persisted.
   *
   * The old failure paths called `launchedHost.stop().catch(() => {})` and then
   * cleared the in-memory state regardless of the result, orphaning a service that
   * was still alive. This path never forgets the identity/context until the old
   * instance is proven stopped; it distinguishes process-exit proof (exitConfirmed)
   * from metadata cleanup (cleaned), and always throws so the start fails.
   */
  private async cleanupFailedStart(
    instanceId: string,
    record: InstanceRecord,
    launchError: Error,
  ): Promise<never> {
    const persisted = this.registry.get(instanceId);
    // Union the latest persisted identity with the newer in-memory facts of this
    // attempt. Picking one whole record (the old `persisted ?? record`) dropped the
    // launch authority/service identity whenever the last Registry save failed.
    let attemptRecord = mergeInstanceRecords(persisted, record);
    attemptRecord = this.persistReconciledRecord(
      attemptRecord,
      "instance.start-failure.identity-save-failed",
    ).record;
    let recordStop: StopResult | null = null;
    try {
      recordStop = await this.stopRecord(attemptRecord, "startup-failure", {
        intent: "cleanup",
      });
    } catch (error) {
      this.log("instance.start-failure.record-stop-failed", {
        instanceId,
        error: String(error),
      });
    }
    let hostStop: HostStopResult | null = null;
    if (recordStop?.exitConfirmed !== true && this.launchedHost.retainsContext) {
      try {
        hostStop = await this.launchedHost.stop();
      } catch (error) {
        this.log("instance.start-failure.host-stop-failed", {
          instanceId,
          error: String(error),
        });
      }
    }
    let exitConfirmed =
      recordStop?.exitConfirmed === true ||
      hostStop?.stopped === true ||
      hostStop?.neverStarted === true;
    if (!exitConfirmed && !this.launchedHost.retainsContext) {
      // The launcher never held a child/launch context (spawn failed before it
      // existed) or its own stop already confirmed the service gone. There is no
      // instance left to prove stopped.
      this.log("instance.start-failure.no-context", { instanceId });
      exitConfirmed = true;
    }
    if (exitConfirmed && this.launchedHost.retainsContext) {
      // The verified record path proved the service gone. Ask the launcher to
      // clear its wrapper context; when the wrapper identity is unreadable, the
      // independent record proof still authorises releasing that dead context.
      try {
        hostStop = await this.launchedHost.stop();
      } catch (error) {
        this.log("instance.start-failure.context-stop-failed", {
          instanceId,
          error: String(error),
        });
      }
      if (this.launchedHost.retainsContext) this.launchedHost.releaseStoppedContext();
    }
    if (!exitConfirmed) {
      const pending = await this.markCleanupPendingBestEffort(
        instanceId,
        "startup-failure",
        attemptRecord,
      );
      this.record = pending ?? attemptRecord;
      this.hostInfo = null;
      this.ownsHost = false;
      const reason = recordStop?.reason ?? hostStop?.reason ?? "unknown";
      this.log("instance.start-failure.unconfirmed", {
        instanceId,
        error: launchError.message,
        reason,
      });
      throw new InstanceUnverifiedError(
        `The DSH start failed (${launchError.message}) and the launched instance could not be proven stopped (${reason}); ` +
          "its record and stop context are retained, and no second instance will be started until it is confirmed stopped.",
      );
    }
    const metadata = await this.completeMetadataCleanup(instanceId);
    if (!metadata.cleaned) {
      const pending = await this.markCleanupPendingBestEffort(
        instanceId,
        "metadata-cleanup-failed",
        attemptRecord,
      );
      this.record = pending ?? attemptRecord;
      this.hostInfo = null;
      this.ownsHost = false;
      this.log("instance.start-failure.metadata-pending", {
        instanceId,
        reason: metadata.reason ?? null,
      });
      throw new InstanceUnverifiedError(
        `The DSH start failed (${launchError.message}); the launched process was proven gone, ` +
          `but its instance metadata could not be cleaned (${metadata.reason ?? "unknown"}); ` +
          "the record and launch token are retained so the cleanup can be retried.",
      );
    }
    this.record = null;
    this.hostInfo = null;
    this.ownsHost = false;
    this.log("instance.start-failure.cleaned", { instanceId, error: launchError.message });
    throw launchError;
  }

  /**
   * Finish the metadata half of a stop after the process is proven gone.
   *
   * SecretStorage is cleaned before the registry record: if either write fails,
   * the record stays as retry/recovery material. `cleaned` must never be reported
   * as true just because `exitConfirmed` is true.
   */
  private async completeMetadataCleanup(
    instanceId: string,
  ): Promise<{ cleaned: boolean; reason?: string }> {
    try {
      await this.forgetLaunchUrl(instanceId);
    } catch (error) {
      this.log("instance.metadata.secret-cleanup-failed", {
        instanceId,
        error: String(error),
      });
      return { cleaned: false, reason: "secret-cleanup-failed" };
    }
    try {
      this.removeRecordChecked(instanceId);
    } catch (error) {
      this.log("instance.metadata.record-cleanup-failed", {
        instanceId,
        error: String(error),
      });
      return { cleaned: false, reason: "record-cleanup-failed" };
    }
    return { cleaned: true };
  }

  /** Remove one record and verify that the file is really gone. */
  private removeRecordChecked(instanceId: string): void {
    this.registry.remove(instanceId);
    if (fs.existsSync(this.registry.fileFor(instanceId))) {
      throw new Error("the instance record still exists after removal");
    }
  }

  /**
   * Merge the newest in-memory identity into the persisted record without
   * regressing a newer coordinator's lifecycle state, then save it best-effort.
   *
   * Returns the record the Manager should keep in memory: the saved merged record
   * when the write succeeded, otherwise the merged in-memory record. A record that
   * is absent from disk is never recreated from memory.
   */
  private persistReconciledRecord(
    record: InstanceRecord,
    event: string,
  ): { record: InstanceRecord; saved: boolean } {
    const latest = this.registry.get(record.instanceId);
    const merged = mergeInstanceRecords(latest, record);
    if (!latest) {
      this.log(event, { instanceId: record.instanceId, error: "record-missing" });
      return { record: merged, saved: false };
    }
    try {
      this.registry.save(merged);
      return { record: this.registry.get(record.instanceId) ?? merged, saved: true };
    } catch (error) {
      this.log(event, {
        instanceId: record.instanceId,
        error: String(error),
      });
      return { record: merged, saved: false };
    }
  }

  /**
   * Persist the unconfirmed cleanup state, best-effort (the disk may be failing).
   *
   * `fallback` supplies the newest in-memory identity for the same instance. The
   * persisted lifecycle fields still win through {@link mergeInstanceRecords}, so a
   * newer coordinator state is not rolled back. When the write fails the complete
   * merged identity is still kept in memory; a reload can only recover what was
   * actually persisted.
   */
  private async markCleanupPendingBestEffort(
    instanceId: string,
    reason: string,
    fallback: InstanceRecord | null = null,
  ): Promise<InstanceRecord | null> {
    const at = new Date(this.now()).toISOString();
    const latest = this.registry.get(instanceId);
    const merged = latest
      ? mergeInstanceRecords(latest, fallback ?? latest)
      : fallback
        ? mergeInstanceRecords(null, fallback)
        : null;
    if (!merged) {
      this.log("instance.cleanup-pending.failed", {
        instanceId,
        reason,
        error: "record-missing",
      });
      return null;
    }
    const next = withCleanupPending(merged, reason, at);
    if (!latest) {
      // The record is gone from disk: do not recreate it from memory just because
      // another coordinator may have intentionally removed it. Keep the identity
      // available for a retry that sees a persisted record again.
      if (fallback) this.record = next;
      this.log("instance.cleanup-pending.failed", {
        instanceId,
        reason,
        error: "record-missing",
      });
      return fallback ? next : null;
    }
    try {
      this.registry.save(next);
      this.record = next;
      this.log("instance.cleanup-pending", { instanceId, reason });
      return next;
    } catch (error) {
      // The disk may still be failing. Keep the complete in-memory identity so no
      // second instance can start; never claim a reload can recover this value.
      this.record = next;
      this.log("instance.cleanup-pending.failed", {
        instanceId,
        reason,
        error: String(error),
      });
      return next;
    }
  }

  /**
   * Resolve an interrupted start/cleanup record after a reload.
   *
   * A listener whose command line embeds this unique instance directory may repair
   * a missing service identity; an identity that cannot be proven is never killed.
   * Only a confirmed process exit (and successful metadata cleanup) returns.
   */
  private async recoverUnfinishedStart(record: InstanceRecord): Promise<void> {
    const instanceId = record.instanceId;
    let target = record;
    if (missingServiceIdentity(record) && this.platform === "win32") {
      const authority = await inspectAuthority(record, {
        probeListener: this.probeListener,
        platform: this.platform,
      });
      if (authority.status === "match" && authority.process) {
        const repaired = {
          ...record,
          ...serviceRecordFields(authority.process, {
            port: record.port,
            authority: record.authority ?? `127.0.0.1:${record.port}`,
            instanceDirectory: record.instanceDirectory ?? "",
          }),
          state: INSTANCE_STATE.CLEANUP_PENDING,
        } as InstanceRecord;
        try {
          this.registry.save(repaired);
          target = this.registry.get(instanceId) ?? repaired;
        } catch (error) {
          this.log("instance.recover.repair-save-failed", {
            instanceId,
            error: String(error),
          });
        }
      } else if (
        (authority.status === "none" || authority.status === "foreign") &&
        Number(record.port) > 0
      ) {
        // The launch line was observed, so this port was the service authority;
        // nothing (or a foreign process) serves it now. The service is proven gone.
        const metadata = await this.completeMetadataCleanup(instanceId);
        if (metadata.cleaned) {
          this.log("instance.recover.authority-gone", { instanceId, authority: authority.status });
          return;
        }
        throw new InstanceUnverifiedError(
          `The unfinished DSH instance's service is gone, but its metadata could not be cleaned (${metadata.reason ?? "unknown"}); retaining the record for retry.`,
        );
      }
    }
    const stop = await this.stopRecord(target, "unfinished-startup", { intent: "cleanup" });
    if (stop.exitConfirmed === true && stop.cleaned === true) return;
    if (stop.exitConfirmed === true) {
      await this.markCleanupPendingBestEffort(instanceId, "metadata-cleanup-failed", target);
      throw new InstanceUnverifiedError(
        `The unfinished DSH instance's process exited, but its metadata could not be cleaned (${stop.reason}); retaining the record for retry.`,
      );
    }
    throw new InstanceUnverifiedError(
      `An unfinished DSH start could not be proven stopped (${stop.action}: ${stop.reason}); its identity is retained and no second instance will be started.`,
    );
  }

  /**
   * Adopt this window's own instance after a Chat reopen or extension-host reload.
   *
   * Ownership is scoped to this window (its own record survives an extension-host
   * reload) or, for a foreign record, to a provably dead owning window process.
   * Liveness of another window is established from its recorded extension-host PID;
   * an unknown answer counts as live, so nothing is stolen or killed.
   */
  async restoreOwnedHost(): Promise<{ host: ManagerHostInfo } | null> {
    const records = this.registry.list();
    const windowAlive = new Map<number, boolean | null>();
    for (const record of records) {
      if (!record || record.owner !== OWNER_ID) continue;
      if (record.windowId === this.options.windowId) continue;
      const pid = record.windowProcessId;
      if (!Number.isInteger(pid) || windowAlive.has(pid)) continue;
      windowAlive.set(pid, await this.probeAlive(pid));
    }
    const chosen = chooseRestorable(records, {
      workspaceKey: this.workspaceKeyValue,
      windowId: this.options.windowId,
      windowAlive: (record) =>
        record.windowId === this.options.windowId
          ? true
          : (windowAlive.get(record.windowProcessId) ?? null),
    });
    if (!chosen) return null;

    // Adoption and the detached reaper share one per-instance claim. Adoption is
    // only reported after the service was verified AND `running` was persisted while
    // the claim was held.
    const acquired = await this.acquireClaim(chosen.instanceId);
    if (!acquired.ok) {
      this.log("instance.restore.claim-blocked", {
        instanceId: chosen.instanceId,
        reason: acquired.reason,
      });
      throw new InstanceUnverifiedError(
        `Another SKILL Studio coordinator (the detached reaper or another extension host) owns this DSH instance right now (${acquired.reason}); ` +
          "refusing to report adoption or start a second instance.",
      );
    }
    let verifiedHost: ManagerHostInfo | null = null;
    try {
      // Re-read the record under the claim. A reaper may have stopped/retired the
      // instance while adoption was waiting for the claim; the pre-claim snapshot
      // must never be persisted back as `running`.
      const fresh = this.registry.get(chosen.instanceId);
      if (!fresh) {
        this.log("instance.restore.record-vanished", { instanceId: chosen.instanceId });
        return null;
      }
      if (fresh.state === INSTANCE_STATE.STOPPED || fresh.state === INSTANCE_STATE.STALE) {
        this.log("instance.restore.record-retired", {
          instanceId: chosen.instanceId,
          state: fresh.state,
        });
        return null;
      }
      // A STARTING record is a persisted launch intent that never committed; a
      // CLEANUP_PENDING record is a stop/startup cleanup that did not finish. Both
      // are recovered by proving the old service gone before any new start — never
      // by ignoring the record (which would allow a second DSH) or killing an
      // unverified identity.
      if (
        fresh.state === INSTANCE_STATE.STARTING ||
        fresh.state === INSTANCE_STATE.CLEANUP_PENDING
      ) {
        this.log("instance.restore.unfinished-start", {
          instanceId: fresh.instanceId,
          state: fresh.state,
        });
        await this.recoverUnfinishedStart(fresh);
        return null;
      }
      const launchUrl = await this.readLaunchUrl(fresh.instanceId);
      if (!launchUrl) {
        this.log("instance.restore.no-secret", { instanceId: fresh.instanceId });
        const stop = await this.stopRecord(fresh, "no-launch-token");
        if (stop.exitConfirmed === true && stop.cleaned === true) return null;
        if (stop.exitConfirmed === true) {
          throw new InstanceUnverifiedError(
            `The managed DSH instance's process exited, but its metadata could not be cleaned (${stop.reason}); ` +
              "retaining the record for retry and refusing to start a second instance.",
          );
        }
        // The secret is gone and the live process could not be proven gone. Starting
        // a fresh host here would duplicate a still-running instance.
        throw new InstanceUnverifiedError(
          `The managed DSH instance has no launch token and could not be stopped (${stop.reason}); ` +
            "refusing to start a second instance.",
        );
      }
      const verified = await verifyInstance(fresh, {
        probeProcess: this.probeProcess,
        probeListener: this.probeListener,
        platform: this.platform,
        redeem: async (authority) => {
          if (authority !== chosen.authority) return null;
          try {
            return await this.redeemAndValidate(launchUrl, authority);
          } catch (error) {
            // An explicit "no cookie" answer is a token rejection; a transport
            // failure is not evidence about the token or the instance.
            if ((error as { code?: string }).code === "DSH_AUTH_REJECTED") return null;
            throw error;
          }
        },
      });
      if (!verified.ok) {
        this.log("instance.restore.failed", {
          instanceId: fresh.instanceId,
          state: verified.state,
          reason: verified.reason,
        });
        if (verified.state === "gone") {
          // "Gone" is only safe to clean when nothing is listening at the recorded
          // authority. A live listener with a rejected token is a service we cannot
          // authenticate; killing it would delete the session this design protects,
          // and cleaning its record would orphan it. Fail closed instead.
          const authority = await inspectAuthority(fresh, {
            probeListener: this.probeListener,
            platform: this.platform,
          });
          if (authority.status === "none" || authority.status === "foreign") {
            try {
              // Forget the secret first: on failure the record must remain so a
              // later activation can retry instead of leaving an orphan secret.
              await this.forgetLaunchUrl(fresh.instanceId);
              this.removeRecordChecked(fresh.instanceId);
            } catch (error) {
              throw new InstanceUnverifiedError(
                `The DSH instance's recorded process is gone, but its metadata could not be cleaned (${String(error)}); ` +
                  "retaining the record for retry and refusing to start a second instance.",
              );
            }
            this.log("instance.restore.gone", {
              instanceId: fresh.instanceId,
              authority: authority.status,
            });
            return null;
          }
          throw new InstanceUnverifiedError(
            `The DSH instance's recorded process is gone, but ${
              authority.status === "match"
                ? "a live listener still serves its authority"
                : `the authority is ${authority.status}`
            } (${verified.reason}); refusing to start a second instance.`,
          );
        }
        // A token rejection, an unreadable probe, a recycled PID without token proof,
        // or a foreign owner of the recorded authority. Starting a second instance
        // here is exactly the silent-duplicate failure this design forbids; killing a
        // live-but-unauthenticated service deletes its session. The user's explicit
        // Stop command remains the only way to stop it.
        throw new InstanceUnverifiedError(
          `An existing DSH instance for this workspace could not be verified (${verified.reason}); ` +
            "refusing to start a second instance. Use SKILL Studio: Stop DSH if it should be stopped.",
        );
      }
      this.log("instance.restored", {
        instanceId: fresh.instanceId,
        authority: chosen.authority,
        reason: verified.reason,
        servicePid: verified.process ? verified.process.pid : null,
      });
      // Persist `running` BEFORE releasing the claim: this is the adoption commit
      // point. The reaper's post-claim read must observe `running`, so an
      // already-adopted instance is never killed from a historical `dormant`.
      const persisted = this.registry.touch(fresh.instanceId, {
        ...(verified.recordPatch ?? {}),
        state: INSTANCE_STATE.RUNNING,
        windowId: this.options.windowId,
        windowProcessId: this.options.windowProcessId ?? process.pid,
        authority: verified.host?.authority ?? chosen.authority,
        port: verified.host?.port ?? chosen.port,
        dshVersion: this.dshVersion,
      });
      if (!persisted || !claimHeld(acquired.claim)) {
        throw new InstanceUnverifiedError(
          "The per-instance coordination claim was lost (or the adoption record could not be persisted); refusing to report adoption.",
        );
      }
      this.record = persisted;
      this.ownsHost = true;
      this.dshVersion =
        typeof persisted.dshVersion === "string" && persisted.dshVersion !== ""
          ? persisted.dshVersion
          : this.dshVersion;
      this.compatibility = dshCompatibility(this.dshVersion, { source: "instance-record" });
      verifiedHost = {
        instanceId: fresh.instanceId,
        authority: persisted.authority ?? chosen.authority ?? "",
        port: persisted.port,
        started: false,
      };
    } finally {
      await releaseInstanceClaim(acquired.claim);
    }
    if (!verifiedHost) return null;
    this.startHeartbeat();
    // C4: an adopted instance was booted by a previous host; re-read the controlled
    // profile and verify the B plugins against the live boot document.
    await this.refreshPluginStatuses(true).catch((error: unknown) => {
      this.log("plugins.verify.failed", { error: String(error) });
    });
    return { host: verifiedHost };
  }

  /**
   * Stop the DSH host this extension started, if any.
   *
   * The `ChildProcess` handle is the launcher wrapper, so stopping it is not proof
   * that the service is gone (and a restored instance has no handle at all). The
   * record is always re-verified: a proven service is killed, a proven-gone one is
   * cleaned up, and an unverifiable one is left running with its identity intact.
   */
  async stop(reason = "stop-command"): Promise<StopResult> {
    this.stopping = true;
    try {
      const startedRecord = this.record;
      // 1) The identity-verified record stop runs FIRST. The launcher's raw child
      //    handle is not an ownership proof for the DSH service: stopping it first
      //    (the previous order) killed the process tree before any identity check
      //    had run, so a stop that stopped nothing verified still removed its target.
      let stop: StopResult | null = null;
      if (startedRecord) {
        const reconciled = this.persistReconciledRecord(
          startedRecord,
          "instance.stop.identity-save-failed",
        );
        if (reconciled.saved) this.record = reconciled.record;
        stop = await this.stopRecord(reconciled.record, reason);
      }
      // 2) The launcher child handle may only be stopped when it is the sole
      //    authority (no record persisted yet: startup-failure cleanup) or when the
      //    record stop was identity-verified. A refused or unproven stop never falls
      //    through to a raw `taskkill /T` of the child tree.
      const childMayStop =
        startedRecord === null ||
        (stop !== null && (stop.exitConfirmed === true || stop.killed === true));
      let liveChildStop: HostStopResult;
      if (childMayStop) {
        liveChildStop = await this.launchedHost.stop();
      } else {
        liveChildStop = {
          stopped: false,
          reason: "skipped-unverified",
          pid: this.launchedHost.child?.pid ?? null,
          killRequested: false,
          killOk: null,
          killExitCode: null,
          wrapperExited: false,
          serviceGone: null,
        };
        this.log("instance.stop.child-skipped", {
          instanceId: startedRecord?.instanceId ?? null,
          action: stop?.action ?? null,
          reason: stop?.reason ?? null,
        });
      }
      // `exitConfirmed` is the ONLY success signal and the Manager checks it
      // DIRECTLY. `cleaned` is metadata cleanup and never substitutes for it; a
      // successful kill request is likewise not process-exit proof.
      const exitConfirmed = stop ? stop.exitConfirmed === true : liveChildStop.stopped === true;
      this.stopHeartbeat();
      this.log("instance.host.stop", {
        stopped: exitConfirmed,
        reason: stop ? stop.action : liveChildStop.reason,
        killed: stop ? stop.killed : liveChildStop.killOk,
        exitConfirmed,
      });
      const currentRecord = this.record;
      if (stop) {
        if (!currentRecord) {
          if (exitConfirmed) {
            this.record = null;
            this.hostInfo = null;
            this.ownsHost = false;
          }
          return { ...stop, exitConfirmed };
        }
        // Drop the identity record + launch secret only once the service is
        // proven gone AND the metadata cleanup succeeded. A verified kill whose
        // exit was not confirmed and an unknown/leave decision keep the record:
        // removing it would orphan a still-running process with no identity left
        // to re-verify or stop. The in-memory record, hostInfo and Chat connection
        // are kept too, so a later Stop can retry instead of returning no-record.
        if (!exitConfirmed) {
          this.log("instance.stop.unproven", {
            instanceId: currentRecord.instanceId,
            pid: currentRecord.pid,
            action: stop.action,
            status: stop.status,
            killed: stop.killed,
            cleaned: stop.cleaned,
            exitConfirmed: false,
          });
          return { ...stop, exitConfirmed: false };
        }
        // The verified record stop proved the service gone. A launcher wrapper
        // context that could not be cleared by its own stop is now dead context;
        // retaining it would refuse every later start/restart for no reason.
        if (this.launchedHost.retainsContext) this.launchedHost.releaseStoppedContext();
        let cleaned = stop.cleaned === true;
        if (cleaned) {
          // stopRecord already attempted the cleanup; verify it really finished
          // instead of trusting the flag (Registry/SecretStorage failures must not
          // be ignored just because the process exited).
          const metadata = await this.completeMetadataCleanup(currentRecord.instanceId);
          cleaned = metadata.cleaned;
        }
        if (cleaned) {
          this.record = null;
          this.hostInfo = null;
          this.ownsHost = false;
        } else {
          // Process exit is proven, but metadata cleanup is pending: it is no
          // longer a running host, yet the record/token stay for retry.
          this.hostInfo = null;
          this.ownsHost = false;
          this.record = this.registry.get(currentRecord.instanceId) ?? currentRecord;
          await this.markCleanupPendingBestEffort(
            currentRecord.instanceId,
            "metadata-cleanup-failed",
            currentRecord,
          );
          this.log("instance.stop.metadata-pending", {
            instanceId: currentRecord.instanceId,
            reason: cleaned ? null : stop.reason,
          });
        }
        return { ...stop, cleaned, exitConfirmed: true };
      }
      // Launcher-only path (no persisted record: startup-failure cleanup, or the
      // host had no record). `stopped` already means wrapper exited AND no
      // listener serves the launch authority, i.e. the exit is confirmed.
      if (exitConfirmed) {
        this.record = null;
        this.hostInfo = null;
        this.ownsHost = false;
      } else {
        this.log("instance.stop.unproven-no-record", {
          reason: liveChildStop.reason,
          wrapperExited: liveChildStop.wrapperExited,
          serviceGone: liveChildStop.serviceGone,
        });
      }
      return {
        instanceId: null,
        pid: liveChildStop.pid,
        action: exitConfirmed ? (liveChildStop.killRequested ? "kill" : "cleanup") : "leave",
        status: exitConfirmed ? "gone" : "unknown",
        reason: liveChildStop.reason,
        killed: liveChildStop.killOk === true,
        cleaned: false,
        exitConfirmed,
        killExitCode: liveChildStop.killExitCode,
      };
    } finally {
      this.stopping = false;
    }
  }

  /** Restart the managed host: verified stop, then a fresh verified start. */
  async restart(): Promise<ManagerHostInfo> {
    const hadRecord = this.record !== null;
    const hadLauncherContext = this.launchedHost.retainsContext;
    const stop = await this.stop("restart");
    const stopped = hadRecord
      ? stop.exitConfirmed === true && stop.cleaned === true
      : stop.exitConfirmed === true;
    if ((hadRecord || hadLauncherContext) && !stopped) {
      // The old instance was not proven stopped; starting another one would be the
      // silent duplicate this design forbids. Keep the record and report the refusal.
      const detail =
        stop.exitConfirmed === true && hadRecord
          ? "the process exited but its instance metadata cleanup is still pending"
          : "the managed DSH instance was not proven stopped";
      throw new InstanceUnverifiedError(
        `cannot restart: ${detail} (${stop.action}: ${stop.reason}); its identity is retained so a later Stop can retry`,
      );
    }
    if (this.launchedHost.retainsContext) {
      throw new InstanceUnverifiedError(
        "cannot restart: the previous launcher context is still retained; refusing to start a second instance",
      );
    }
    this.record = null;
    this.hostInfo = null;
    this.ownsHost = false;
    return this.ensureInstance();
  }

  /**
   * Stop one recorded instance under the verified-stop policy.
   *
   * Everything happens under the per-instance cross-process claim, and the record is
   * re-read after the claim is acquired. A janitor must never act on the stale
   * snapshot it listed before an adoption persisted `running` for the same instance.
   */
  async stopRecord(
    record: InstanceRecord | null,
    reason: string,
    options: {
      intent?: "janitor" | "command" | "cleanup";
      windowAlive?: boolean | null;
      claimWaitMs?: number;
    } = {},
  ): Promise<StopResult> {
    const intent =
      options.intent ??
      (reason === "stale-heartbeat"
        ? "janitor"
        : reason === "stop-command"
          ? "command"
          : "cleanup");
    const instanceId = record && typeof record.instanceId === "string" ? record.instanceId : null;
    const leave = (detail: string): StopResult => {
      const result: StopResult = {
        instanceId,
        pid: record && Number.isInteger(record.pid) ? record.pid : null,
        action: "leave",
        status: "unknown",
        reason: detail,
        killed: false,
        cleaned: false,
        exitConfirmed: false,
        killExitCode: null,
      };
      this.log("instance.stop.leave", { intent, ...result });
      return result;
    };
    if (!instanceId) return leave("no-record");
    const acquired = await this.acquireClaim(instanceId, options.claimWaitMs);
    if (!acquired.ok) {
      this.log("instance.stop.claim-blocked", { instanceId, intent, reason: acquired.reason });
      return leave(`claim-${acquired.reason}`);
    }
    try {
      // Authoritative fresh read under the claim: the caller's snapshot may be stale
      // (adoption may have persisted `running` while this stop waited).
      const fresh = this.registry.get(instanceId);
      if (!fresh) {
        this.log("instance.stop.record-gone", { instanceId, intent });
        // Only a path that proved the service gone removes a record; forget the
        // token that belonged to it now that no identity is left.
        try {
          await this.forgetLaunchUrl(instanceId);
        } catch (error) {
          this.log("instance.stop.secret-cleanup-failed", {
            instanceId,
            error: String(error),
          });
          return leave("secret-cleanup-failed");
        }
        return leave("record-gone");
      }
      if (intent === "janitor") {
        const decision = janitorDecision(fresh, {
          windowId: this.options.windowId,
          windowAlive: options.windowAlive,
          now: this.now(),
        });
        if (decision !== "stop") {
          this.log("instance.stop.state-changed", {
            instanceId,
            state: fresh.state,
            heartbeatAt: fresh.heartbeatAt,
            windowAlive: options.windowAlive ?? null,
          });
          return leave("state-changed");
        }
      }
      const target = await this.resolveStopTarget(fresh);
      if (target.blocked) {
        const result: StopResult = {
          instanceId,
          pid: fresh.pid ?? null,
          action: "leave",
          status: "unknown",
          reason: target.blocked,
          killed: false,
          cleaned: false,
          exitConfirmed: false,
          killExitCode: null,
        };
        this.log("instance.stop.blocked", { intent, ...result });
        return result;
      }
      if (target.cleanupOnly && target.record) {
        let cleaned = true;
        try {
          await this.forgetLaunchUrl(target.record.instanceId);
          this.removeRecordChecked(target.record.instanceId);
        } catch (error) {
          cleaned = false;
          this.log("instance.stop.metadata-cleanup-failed", {
            instanceId: target.record.instanceId,
            error: String(error),
          });
        }
        const result: StopResult = {
          instanceId: target.record.instanceId,
          pid: target.record.pid ?? null,
          action: "cleanup",
          status: "gone",
          reason: "process-gone",
          killed: false,
          cleaned,
          exitConfirmed: true,
          killExitCode: null,
        };
        if (!cleaned) {
          await this.markCleanupPendingBestEffort(
            target.record.instanceId,
            "metadata-cleanup-failed",
            target.record,
          );
        }
        this.log("instance.stop.cleanup-only", {
          ...(result as unknown as Record<string, unknown>),
        });
        return result;
      }
      const stopRecordTarget = target.record ?? fresh;
      const result = await stopVerified(stopRecordTarget, {
        probeProcess: this.probeProcess,
        platform: this.platform,
        killTree: (pid) =>
          this.options.killProcess ? this.options.killProcess(pid) : killProcessTree(pid),
        removeRecord: (entry) => this.removeRecordChecked(entry.instanceId),
        forgetSecret: (id) => this.forgetLaunchUrl(id),
        markStale: (entry, decision) =>
          this.registry.touch(entry.instanceId, {
            state: INSTANCE_STATE.STALE,
            staleReason: decision.reason,
            staleAt: new Date(this.now()).toISOString(),
          }),
        // UNKNOWN is never GONE: persist cleanup-pending and keep the identity and
        // the launch token so a later verified stop or adoption can still recover.
        markCleanupPending: (entry, decision) =>
          this.registry.touch(entry.instanceId, {
            state: INSTANCE_STATE.CLEANUP_PENDING,
            cleanupReason: decision.reason,
            cleanupAt: new Date(this.now()).toISOString(),
            lastStopAttempt: {
              at: new Date(this.now()).toISOString(),
              action: decision.action,
              status: decision.status,
              reason: decision.reason,
            },
          }),
        // Fencing: a stop may only proceed while this host still owns the claim.
        assertClaim: () => claimHeld(acquired.claim),
        goneTimeoutMs: this.options.stopGoneTimeoutMs,
        gonePollMs: this.options.stopGonePollMs,
        log: (event, data) => this.log(event, data),
      });
      this.log("instance.reap", {
        intent,
        targetPid: stopRecordTarget.pid ?? null,
        ...result,
      });
      return result;
    } finally {
      await releaseInstanceClaim(acquired.claim, { log: (event, data) => this.log(event, data) });
    }
  }

  /** Pick the process a stop may act on, or refuse. */
  private async resolveStopTarget(
    record: InstanceRecord,
  ): Promise<{ record?: InstanceRecord; blocked?: string; cleanupOnly?: boolean }> {
    return resolveStopTargetIdentity(record, {
      probeProcess: this.probeProcess,
      probeListener: this.probeListener,
      platform: this.platform,
    });
  }

  /**
   * Reap stale records this window owns, or records whose owning window process is
   * provably dead. A live other window's record is never touched, and unknown
   * liveness (or a missing window PID) means "do nothing".
   */
  async reapStaleInstances(): Promise<void> {
    await this.cleanupStoppedInstances();
    for (const record of this.registry.list()) {
      if (!record || (this.record && record.instanceId === this.record.instanceId)) continue;
      let windowAlive: boolean | null = null;
      if (record.windowId !== this.options.windowId && Number.isInteger(record.windowProcessId)) {
        windowAlive = await this.probeAlive(record.windowProcessId);
      }
      const decision = janitorDecision(record, {
        windowId: this.options.windowId,
        windowAlive,
        now: this.now(),
      });
      if (decision !== "stop") continue;
      this.log("instance.stale", {
        instanceId: record.instanceId,
        state: record.state,
        windowId: record.windowId,
        windowAlive,
      });
      await this.stopRecord(record, "stale-heartbeat", { intent: "janitor", windowAlive });
    }
  }

  /**
   * Delete `stopped` tombstones (and their launch tokens) left by the detached
   * reaper, once the tombstoned service is re-proven gone. Runs under the claim, so
   * it can never race a still-running reaper for the same instance.
   */
  async cleanupStoppedInstances(): Promise<void> {
    for (const record of this.registry.list()) {
      if (!record || record.state !== INSTANCE_STATE.STOPPED) continue;
      const acquired = await this.acquireClaim(record.instanceId, 3_000);
      if (!acquired.ok) {
        this.log("instance.cleanup.claim-blocked", {
          instanceId: record.instanceId,
          reason: acquired.reason,
        });
        continue;
      }
      try {
        const fresh = this.registry.get(record.instanceId);
        if (!fresh || fresh.state !== INSTANCE_STATE.STOPPED) continue;
        const result = await cleanupStoppedRecord(fresh, {
          probeProcess: this.probeProcess,
          platform: this.platform,
          removeRecord: (entry) => this.removeRecordChecked(entry.instanceId),
          forgetSecret: (instanceId) => this.forgetLaunchUrl(instanceId),
          log: (event, data) => this.log(event, data),
        });
        this.log("instance.cleanup.tombstone", { ...result });
      } finally {
        await releaseInstanceClaim(acquired.claim, { log: (event, data) => this.log(event, data) });
      }
    }
  }

  /**
   * Extension shutdown.
   *
   * Never stops the instance directly: VS Code cannot distinguish "window closed"
   * from "extension host reloaded", and stopping here would break reload adoption.
   * The record is marked dormant instead, and a detached reaper (or the next
   * activation's janitor) stops it only when the window really is gone.
   * `stopOnExit: false` leaves the instance running and forgets the record so it is
   * never touched again.
   */
  async dispose(): Promise<void> {
    this.stopHeartbeat();
    const stopOnExit = this.options.getStopOnExit?.() !== false;
    // Fast path: an instance this host already owns is marked dormant and gets its
    // reaper before awaiting anything (extension shutdown is not awaited by VS Code).
    await this.retireRecord(stopOnExit);
    this.record = null;
    this.hostInfo = null;
    this.ownsHost = false;
  }

  /** Mark the currently owned record dormant and spawn its detached reaper. */
  private async retireRecord(stopOnExit: boolean): Promise<void> {
    const record = this.record;
    if (!record) return;
    const instanceId = record.instanceId;
    // Marking dormant under the cross-process claim keeps a concurrently waiting
    // reaper from deciding on a half-written transition. The claim is best effort
    // here (shutdown must not block for long); even without it the reaper's
    // post-claim fresh read + heartbeat-age check still prevents a kill of a live host.
    const acquired = await this.acquireClaim(instanceId, 3_000);
    try {
      this.registry.touch(instanceId, { state: INSTANCE_STATE.DORMANT });
      if (!acquired.ok) {
        this.log("instance.dormant.claim-blocked", { instanceId, reason: acquired.reason });
      }
    } finally {
      if (acquired.ok)
        await releaseInstanceClaim(acquired.claim, { log: (event, data) => this.log(event, data) });
    }
    if (stopOnExit) {
      spawnReaper({
        registryDirectory: this.registry.directory,
        recordFile: this.registry.fileFor(instanceId),
        instanceId,
        extensionResourcePath: (name) => this.extensionResourcePath(name),
        graceSeconds: this.options.reaperGraceSeconds,
        log: (event, data) => this.log(event, data),
        platform: this.platform,
        spawnProcess: this.options.spawnProcess,
      });
    } else {
      try {
        await this.forgetLaunchUrl(instanceId);
        this.removeRecordChecked(instanceId);
        this.log("instance.left-running", { instanceId, pid: record.pid });
      } catch (error) {
        // Keep the record when the cleanup failed so the unreachable secret/token
        // can be retried instead of being silently orphaned.
        this.log("instance.left-running.cleanup-failed", {
          instanceId,
          error: String(error),
        });
      }
    }
  }

  // ---------------------------------------------------------------- heartbeat

  private startHeartbeat(): void {
    this.stopHeartbeat();
    this.heartbeatTimer = setInterval(() => {
      // A heartbeat must never resurrect a record while an explicit stop is running
      // (it could overwrite cleanup-pending back to running).
      if (!this.record || this.stopping) return;
      const updated = this.registry.touch(this.record.instanceId, {
        state: INSTANCE_STATE.RUNNING,
      });
      if (updated) this.record = updated;
    }, HEARTBEAT_INTERVAL_MS);
    // Do not keep the Extension Host alive for a heartbeat.
    this.heartbeatTimer.unref?.();
  }

  private stopHeartbeat(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  // ------------------------------------------------------------ child exit

  private watchChildExit(): void {
    const child = this.launchedHost.child;
    if (!child || this.childWatched) return;
    this.childWatched = true;
    child.once("exit", this.childExitedHandler);
  }

  private async handleChildExit(code: number | null, signal: string | null): Promise<void> {
    if (this.stopping) {
      this.log("instance.exit-during-stop", { code, signal });
      return;
    }
    // Capture the record this exit belongs to: a concurrent restart may install a
    // NEW record while the probe below runs, and the exit of the old wrapper must
    // never touch the new instance's state.
    const recordAtExit = this.record;
    // The ChildProcess is the launcher wrapper. On Windows the wrapper may exit while
    // the service it started keeps serving (the exact case that used to look
    // "process-gone"). Probe the socket owner before declaring the instance dead.
    const service = recordAtExit ? recordedService(recordAtExit) : null;
    if (service && recordAtExit) {
      const authority = await inspectAuthority(recordAtExit, {
        probeListener: this.probeListener,
        platform: this.platform,
      });
      if (authority.status === "match") {
        this.log("instance.wrapper-exited-service-alive", {
          wrapperPid: this.launchedHost.child?.pid ?? null,
          servicePid: service.pid,
          port: recordAtExit.port,
        });
        return;
      }
      if (authority.status === "unknown") {
        this.log("instance.wrapper-exited-service-unknown", {
          wrapperPid: this.launchedHost.child?.pid ?? null,
          servicePid: service.pid,
        });
        return;
      }
    }
    if (this.record !== recordAtExit) {
      this.log("instance.exit-stale", { code, signal });
      return;
    }
    this.log("instance.exited", { code, signal });
    this.hostInfo = null;
    this.ownsHost = false;
    this.lastError = `DSH instance exited (${signal ?? code})`;
    if (recordAtExit) {
      this.registry.touch(recordAtExit.instanceId, {
        state: "exited",
        exitCode: code,
        exitSignal: signal ?? null,
      });
    }
  }

  // ------------------------------------------------------------ secret store

  /** Store one instance's launch URL in SecretStorage (never on disk, never logged). */
  private async storeLaunchUrl(instanceId: string, launchUrl: string): Promise<void> {
    try {
      await this.options.secretStore.store(launchSecretKey(instanceId), launchUrl);
    } catch (error) {
      this.log("instance.secret-store-failed", { error: String(error) });
      // The launch URL is the only way to authenticate the service. A failed
      // SecretStorage write is a start failure, not something to ignore.
      throw error instanceof Error ? error : new Error(String(error));
    }
  }

  /** Read one instance's launch URL from SecretStorage. */
  private async readLaunchUrl(instanceId: string): Promise<string | undefined> {
    try {
      return await this.options.secretStore.get(launchSecretKey(instanceId));
    } catch {
      return undefined;
    }
  }

  /** Delete one instance's launch URL. */
  async forgetLaunchUrl(instanceId: string): Promise<void> {
    try {
      await this.options.secretStore.delete(launchSecretKey(instanceId));
    } catch (error) {
      // A missing secret is already forgotten; a failing SecretStorage write is
      // NOT. Callers that clean metadata must keep the record and retry.
      this.log("instance.secret-delete-failed", { instanceId, error: String(error) });
      throw error;
    }
  }

  // ------------------------------------------------------------ late binding

  private findDshLauncher(): LauncherCandidate | null {
    if (this.options.findLauncher) {
      return this.options.findLauncher({ platform: this.platform, env: this.env });
    }
    return findLauncher({ platform: this.platform, env: this.env, home: this.options.home });
  }

  /** Read the installed DSH version and classify compatibility (fail closed). */
  private async probeDshCompatibility(launcher: LauncherCandidate): Promise<DshCompatibility> {
    if (this.dshVersion === null) {
      this.dshVersion = this.options.probeDshVersion
        ? await this.options.probeDshVersion(launcher)
        : await detectDshVersion(launcher, {
            spawnProcess: this.options.spawnProcess,
            log: (event, data) => this.log(event, data),
            platform: this.platform,
          });
    }
    this.compatibility = dshCompatibility(this.dshVersion, { source: "probe" });
    return this.compatibility;
  }

  /**
   * Redeem the current instance's launch URL when a redeemer is configured.
   *
   * C1 ships no transport implementation: the test double and the C2
   * `dsh-auth.ts` both satisfy this contract. Without a redeemer the instance is
   * still identity-verified through its listener ownership, but Chat cannot attach.
   */
  async authenticate(): Promise<RedeemedHost | null> {
    const record = this.record;
    if (!record) return null;
    const launchUrl = await this.readLaunchUrl(record.instanceId);
    if (!launchUrl) return null;
    const authority = record.authority ?? `127.0.0.1:${record.port}`;
    return this.redeemAndValidate(launchUrl, authority);
  }

  private async redeemAndValidate(
    launchUrl: string,
    authority: string,
  ): Promise<RedeemedHost | null> {
    const redeemer = this.options.redeemLaunchToken;
    if (!redeemer) return null;
    const host = await redeemer(launchUrl, authority);
    if (!host) return null;
    const launchAuthority = new URL(launchUrl).host;
    if (
      host.authority !== launchAuthority ||
      Number(host.port) !== Number(new URL(launchUrl).port)
    ) {
      throw new Error("the DSH launch token redeemed at an authority other than its launch URL");
    }
    return host;
  }

  // ------------------------------------------------------------- B plugins

  /** Create the plugin manager bound to one controlled instance home. */
  private createPluginManager(home: string, launcher: LauncherCandidate | null): PluginManager {
    const userDshHome = resolveUserDshHome(this.env, this.options.home ?? os.homedir());
    const manager = new PluginManager({
      dshHome: home,
      profile: MANAGED_PROFILE,
      launcherCommand: launcher?.command ?? "",
      userDshHome,
      pluginDefinitions: this.options.pluginDefinitions,
      pluginSourceMode: this.options.pluginSourceMode ?? "production",
      log: (event, data) => this.log(event, data),
      platform: this.platform,
    });
    this.pluginManager = manager;
    if (launcher) this.launcherForPlugins = launcher;
    return manager;
  }

  /** Plugin manager for the current record, resolving the launcher lazily. */
  private currentPluginManager(): PluginManager | null {
    const record = this.record;
    if (!record) return null;
    if (this.pluginManager) return this.pluginManager;
    const launcher = this.launcherForPlugins ?? this.findDshLauncher();
    return this.createPluginManager(this.instanceHome(record.instanceId), launcher);
  }

  /**
   * Read the controlled profile's plugin state and, when a booted page is reachable,
   * verify which plugins the running DSH client actually loaded.
   */
  async refreshPluginStatuses(verifyLoaded: boolean): Promise<PluginStatus[]> {
    const manager = this.currentPluginManager();
    if (!manager) return this.plugins;
    let statuses = await manager.status();
    if (verifyLoaded) {
      const bootDocument = await this.fetchBootDocument();
      if (bootDocument !== null) {
        const verified: PluginStatus[] = [];
        for (const status of statuses) {
          verified.push((await manager.verifyLoaded(status.id, bootDocument)) ?? status);
        }
        statuses = verified;
      }
    }
    this.plugins = statuses;
    return statuses;
  }

  /** Live plugin statuses (manifest + running-page load verification). */
  async pluginStatuses(): Promise<PluginStatus[]> {
    return this.refreshPluginStatuses(true).catch((error: unknown) => {
      this.log("plugins.status.failed", { error: String(error) });
      return this.plugins;
    });
  }

  /**
   * Run one B-plugin lifecycle action against THIS window's controlled profile.
   *
   * This is the single entry the VS Code Quick Pick uses: install, upgrade, enable,
   * disable and uninstall all go through the native PluginManager, which refuses any
   * home other than the controlled instance home and never touches the user's own
   * DSH environment. `ca-mode` stays PENDING_POC (never installable). The
   * `restartRequired` answer is honest: DSH loads bundles at page boot, so a changed
   * selection only changes what the running page loaded after a restart.
   */
  async managePlugin(
    pluginId: string,
    action: ManagedPluginAction,
  ): Promise<{ status: PluginStatus; restartRequired: boolean }> {
    const manager = this.currentPluginManager();
    if (!manager) {
      return {
        status: {
          id: pluginId,
          packageName: pluginId,
          displayName: pluginId,
          state: "failed",
          installed: false,
          bundleSelected: false,
          dependencySpec: null,
          loaderRowPresent: null,
          loadedInBoot: null,
          lastOperation: action,
          error: "no managed DSH instance is recorded for this window",
          reason: "no-managed-instance",
        },
        restartRequired: false,
      };
    }
    const before = (await manager.status()).find((entry) => entry.id === pluginId);
    const wasLoaded = before?.loadedInBoot === true;
    let status: PluginStatus;
    switch (action) {
      case "install":
        status = await manager.install(pluginId);
        break;
      case "upgrade":
        status = await manager.upgrade(pluginId);
        break;
      case "enable":
        status = await manager.enable(pluginId);
        break;
      case "disable":
        status = await manager.disable(pluginId);
        break;
      case "uninstall":
        status = await manager.uninstall(pluginId);
        break;
    }
    const statuses = await this.refreshPluginStatuses(true).catch(() => [status]);
    const confirmed = statuses.find((entry) => entry.id === pluginId) ?? status;
    const restartRequired =
      (confirmed.installed && confirmed.state !== "loaded") ||
      (wasLoaded && confirmed.state !== "loaded");
    return { status: confirmed, restartRequired };
  }

  /**
   * Install/repair the two independent B plugins in the controlled profile.
   *
   * A failure for one plugin never affects the other or the real Chat. A successful
   * install that is not yet loaded means the instance must be restarted to load it.
   */
  async installBPlugins(): Promise<{
    statuses: PluginStatus[];
    chatUsable: boolean;
    summary: string;
    restartRequired: boolean;
  }> {
    const manager = this.currentPluginManager();
    if (!manager) {
      return {
        statuses: [],
        chatUsable: false,
        summary: "no managed DSH instance is recorded for this window",
        restartRequired: false,
      };
    }
    const result = await manager.ensureDefaultPlugins();
    // Re-verify against the running page so an already-loaded plugin does not look
    // like it needs a restart after a plain manifest read.
    const statuses = await this.refreshPluginStatuses(true).catch(() => result.statuses);
    this.plugins = statuses;
    return {
      statuses,
      chatUsable: result.chatUsable,
      summary: result.summary,
      restartRequired: statuses.some((status) => status.installed && status.state !== "loaded"),
    };
  }

  /** The served DSH document (carries `__DSH_BOOT__`), or null when unreachable. */
  async fetchBootDocument(): Promise<string | null> {
    const host = await this.authenticate().catch(() => null);
    if (!host) return null;
    try {
      const response = await dshRequest(`http://${host.authority}/`, {
        headers: { host: host.authority, cookie: host.cookie },
        timeoutMs: 10_000,
      });
      return response.status === 200 ? response.body : null;
    } catch (error) {
      this.log("plugins.boot-document.failed", { error: String(error) });
      return null;
    }
  }

  private async acquireClaim(
    instanceId: string,
    waitMs?: number,
  ): Promise<Awaited<ReturnType<typeof acquireInstanceClaim>>> {
    return acquireInstanceClaim({
      directory: this.registry.directory,
      instanceId,
      waitMs: waitMs ?? this.options.claimWaitMs ?? 15_000,
      helperScript:
        this.options.claimHelperScript ?? this.extensionResourcePath("claim-instance.ps1"),
      log: (event, data) => this.log(event, data),
    });
  }

  /** URL a normal browser can open for the same DSH host (launch token never logged). */
  browserUrl(): string | null {
    const launch = this.launchedHost.launch;
    if (launch) return launch.url;
    if (this.record?.authority) return `http://${this.record.authority}/`;
    return null;
  }

  /** Current instance status; contains no token, cookie or credential. */
  status(): ManagerStatus {
    const record = this.record;
    return {
      ownsHost: this.ownsHost,
      instanceId: record?.instanceId ?? null,
      pid: record?.pid ?? null,
      authority: record?.authority ?? this.hostInfo?.authority ?? null,
      port: record?.port ?? this.hostInfo?.port ?? null,
      state: record?.state ?? null,
      dshHome: record?.dshHome ?? null,
      dshVersion: this.dshVersion,
      running: Boolean(this.hostInfo),
      lastError: this.lastError,
      workspaceCwd: record?.workspaceCwd ?? null,
      workspaceCwdSource: (record?.workspaceCwdSource as WorkspaceCwdSource | null) ?? null,
    };
  }

  /**
   * Workspace-binding facts for the managed instance's real cwd.
   *
   * `restartRequired` is how the gap between the binding state machine and a
   * running DSH process is surfaced honestly: DSH has no dynamic workspace-sync
   * interface, so a changed active root only takes effect on the next start.
   */
  workspaceStatus(): ManagerWorkspaceStatus {
    const record = this.record;
    const activeRoot = this.options.getActiveWorkspaceRoot?.() ?? null;
    if (!record) {
      const inspection = inspectActiveWorkspaceRoot(activeRoot, {
        fs: this.options.workspaceRootFs,
      });
      return {
        activeRoot,
        activeRootState: inspection.state,
        activeRootError: inspection.reason,
        cwd: null,
        cwdSource: null,
        restartRequired: false,
      };
    }
    const plan = workspaceWorkingDirectory({
      activeRoot,
      instanceDirectory: this.instanceDirectory(record.instanceId),
      fs: this.options.workspaceRootFs,
    });
    const current = record.workspaceCwd ?? null;
    const recordSource = (record.workspaceCwdSource as WorkspaceCwdSource | null) ?? null;
    const planCwd = plan.cwd;
    if (planCwd === null) {
      // The bound root is invalid/inaccessible: report that state instead of
      // pretending the neutral directory is the active workspace.
      return {
        activeRoot,
        activeRootState: plan.state,
        activeRootError: plan.reason,
        cwd: current,
        cwdSource: recordSource,
        restartRequired: false,
      };
    }
    return {
      activeRoot,
      activeRootState: plan.state,
      activeRootError: null,
      cwd: current ?? planCwd,
      cwdSource: recordSource ?? plan.source,
      restartRequired: current !== null && !this.samePathText(current, planCwd),
    };
  }

  /** True when the binding changed after the managed DSH was started. */
  workspaceRestartRequired(): boolean {
    return this.workspaceStatus().restartRequired;
  }

  private samePathText(left: string, right: string): boolean {
    const first = path.resolve(left);
    const second = path.resolve(right);
    return this.platform === "win32"
      ? first.toLowerCase() === second.toLowerCase()
      : first === second;
  }

  /** Full diagnostics record (no credential material). */
  async diagnostics(): Promise<ManagerDiagnostics> {
    const record = this.record;
    return {
      ...this.status(),
      platform: `${this.platform}-${process.arch}`,
      extensionVersion: this.options.extensionVersion,
      workspaceKey: this.workspaceKeyValue,
      windowId: this.options.windowId,
      workspace: this.workspaceStatus(),
      dshCompatibility: this.compatibility,
      host: this.launchedHost.snapshot(),
      instance: record
        ? {
            instanceId: record.instanceId,
            owner: record.owner,
            pid: record.pid,
            processCreationTime: record.processCreationTime,
            executablePath: record.executablePath,
            service: record.service ?? null,
            launcherPid: record.launcherPid ?? null,
            launcher: record.launcher,
            commandFingerprint: record.commandFingerprint,
            instanceDirectory: record.instanceDirectory ?? null,
            port: record.port,
            authority: record.authority,
            workspaceKey: record.workspaceKey,
            workspaceCwd: record.workspaceCwd ?? null,
            workspaceCwdSource: record.workspaceCwdSource ?? null,
            windowId: record.windowId,
            startedAt: record.startedAt,
            heartbeatAt: record.heartbeatAt,
            state: record.state,
            cleanupReason: record.cleanupReason ?? null,
            lastStopAttempt: record.lastStopAttempt ?? null,
            dshHome: record.dshHome,
            profile: record.profile,
            dshVersion: record.dshVersion,
            extensionVersion: record.extensionVersion,
          }
        : null,
      registry: this.registry.list().map((entry) => ({
        instanceId: entry.instanceId,
        schema: entry.schema ?? null,
        state: entry.state,
        pid: entry.pid,
        workspaceKey: entry.workspaceKey,
        windowId: entry.windowId,
        heartbeatAt: entry.heartbeatAt,
      })),
      plugins: this.plugins,
    };
  }

  /** Update one record field (used by the C2 transport to remember its adapter port). */
  touchRecord(patch: InstanceRecordPatch): InstanceRecord | null {
    if (!this.record) return null;
    const updated = this.registry.touch(this.record.instanceId, patch);
    if (updated) this.record = updated;
    return updated;
  }
}

export type { ProbeOptions };
// Re-exported so the extension entry point and tests agree on env names.
export { INSTANCE_ENV, OWNER_ENV };

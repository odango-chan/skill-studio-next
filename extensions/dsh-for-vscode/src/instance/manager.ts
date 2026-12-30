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
 *  - all lifecycle operations for one window serialise on a cross-process window
 *    claim, so concurrent Start/Stop/Restart/Adopt cannot create two instances;
 *  - Stop first durably marks the record `stopping`; a Start checks that state
 *    before Spawn and before committing `running`;
 *  - only a verified identity may be killed; UNKNOWN never becomes GONE;
 *  - shutdown marks the record dormant and hands it to the detached reaper, which
 *    is what makes a real window close clean up while a reload keeps the session;
 *  - the launch token lives only in SecretStorage and is never logged.
 */

import type { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { PluginResourceMode } from "../plugins/bundled-plugin-path.js";
import type { PluginDefinition, PluginStatus } from "../plugins/plugin-manager.js";
import { PluginManager } from "../plugins/plugin-manager.js";
import { request as dshRequest } from "../transport/dsh-auth.js";
import type { InstanceClaim } from "./claim.js";
import { acquireInstanceClaim, claimHeld, releaseInstanceClaim } from "./claim.js";
import type {
  InstanceLayout,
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
  writeInstanceIdentityOverlay,
} from "./config-overlay.js";
import type {
  DshCompatibility,
  InstanceRecord,
  InstanceRecordPatch,
  LogSink,
  Platform,
  ProbeFailed,
  ProcessFacts,
  RedeemedHost,
  RedeemLaunchToken,
  SecretStore,
  StopResult,
} from "./contracts.js";
import {
  HEARTBEAT_INTERVAL_MS,
  INSTANCE_ENV,
  INSTANCE_STATE,
  INSTANCE_UNVERIFIED,
  InstanceUnverifiedError,
  isSafeSessionId,
  MANAGED_PROFILE,
  MANAGED_PROFILE_TEMPLATE,
  OWNER_ENV,
  OWNER_ID,
  PROCESS_IDENTITY,
  RECORD_SCHEMA,
} from "./contracts.js";
import type { ProcessProbeFn } from "./identity.js";
import {
  canAdopt,
  chooseRestorable,
  cleanupStoppedRecord,
  commandFingerprint,
  createInstanceId,
  dshCompatibility,
  inspectAuthority,
  janitorDecision,
  launchSecretKey,
  missingServiceIdentity,
  probeRecordIdentity,
  recordedService,
  resolveStopTarget as resolveStopTargetIdentity,
  serviceRecordFields,
  stopVerified,
  UnsupportedDshError,
  verifyInstance,
  windowIdMatches,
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
  commandLineMentionsPath,
  isProbeFailed,
  killProcessTree,
  platformProbes,
  probeProcessAlive,
  probeProcessesMentioningPath,
} from "./probes.js";
import { spawnReaper } from "./reaper.js";
import { mergeInstanceRecords } from "./record-merge.js";
import type { RegistryCorruption, RegistryScan } from "./registry.js";
import { InstanceRegistry } from "./registry.js";
import { sessionStoreContains } from "./session-store.js";

function asError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}

/** Unique identifier for one Start attempt (persisted with the intent). */
function createLaunchAttemptId(): string {
  return randomBytes(8).toString("hex");
}

/** Outcome of a claim-protected registry read-merge-save. */
interface ClaimedRecordSave {
  record: InstanceRecord;
  saved: boolean;
  reason?:
    | "claim-blocked"
    | "claim-lost"
    | "record-missing"
    | "record-corrupt"
    | "record-unreadable"
    | "state-changed"
    | "save-failed";
  error?: string;
}

/** Outcome of a claim-protected in-place record update. */
interface ClaimedRecordUpdate {
  record: InstanceRecord | null;
  saved: boolean;
  reason?:
    | "claim-blocked"
    | "claim-lost"
    | "record-missing"
    | "record-corrupt"
    | "record-unreadable"
    | "epoch-mismatch"
    | "attempt-mismatch"
    | "save-failed";
  error?: string;
}

/**
 * A held per-window lifecycle claim plus the durable monotonic token stamped on
 * every write made under it. A lifecycle operation may not perform a side effect
 * after either the backend claim or this token has moved to a newer coordinator.
 */
interface LifecycleFence {
  claim: InstanceClaim;
  epoch: number;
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

/**
 * Process-identity fields a late launch handoff may supplement on the record of
 * the same launch attempt. Lifecycle/ownership fields (state, owner, window,
 * lifecycleEpoch, launchAttemptId, heartbeat/stop/cleanup markers) are
 * deliberately absent: a fence-lost manager may only add real process facts,
 * never a lifecycle transition or another coordinator's state.
 */
const IDENTITY_ONLY_FIELDS = [
  "pid",
  "processCreationTime",
  "executablePath",
  "serviceCommandLine",
  "instanceDirectory",
  "port",
  "authority",
  "launcherPid",
  "launcherCreationTime",
  "launcherExecutablePath",
  "launcherCommandLine",
  "launcher",
] as const;

function usableIdentityValue(field: string, value: unknown): boolean {
  if (value === null || value === undefined) return false;
  if (typeof value === "string") return value.trim() !== "";
  if (typeof value === "number") {
    if (field === "port" || field === "pid" || field === "launcherPid") {
      return Number.isInteger(value) && value > 0;
    }
    return Number.isFinite(value);
  }
  return false;
}

/** Fill only missing (or newer confirmed) process-identity facts on a record. */
function applyIdentityOnlyPatch(
  fresh: InstanceRecord,
  patch: Partial<InstanceRecord>,
): InstanceRecord {
  const next: InstanceRecord = { ...fresh };
  const target = next as Record<string, unknown>;
  const source = patch as Record<string, unknown>;
  for (const field of IDENTITY_ONLY_FIELDS) {
    if (!usableIdentityValue(field, source[field])) continue;
    target[field] = source[field];
  }
  const patchService = patch.service;
  if (patchService && typeof patchService === "object") {
    const mergedService = {
      ...(fresh.service && typeof fresh.service === "object" ? fresh.service : {}),
    } as Record<string, unknown>;
    for (const field of [
      "pid",
      "creationTime",
      "executablePath",
      "commandLine",
      "port",
      "authority",
    ] as const) {
      if (usableIdentityValue(field, (patchService as unknown as Record<string, unknown>)[field])) {
        mergedService[field] = (patchService as unknown as Record<string, unknown>)[field];
      }
    }
    if (
      typeof mergedService.pid === "number" &&
      String(mergedService.authority ?? "") !== "" &&
      typeof mergedService.port === "number"
    ) {
      next.service = mergedService as unknown as NonNullable<InstanceRecord["service"]>;
    }
  }
  return next;
}

interface LaunchIdentityHandoffResult {
  saved: boolean;
  record: InstanceRecord | null;
  reason?:
    | "saved"
    | "claim-blocked"
    | "claim-lost"
    | "record-missing"
    | "record-corrupt"
    | "record-unreadable"
    | "attempt-changed"
    | "epoch-changed"
    | "record-retired"
    | "save-failed";
  error?: string;
}

// Preserve the public import for lifecycle callers and tests.
export { INSTANCE_UNVERIFIED, InstanceUnverifiedError };

/** The per-window lifecycle claim or its durable fencing token was superseded. */
export class LifecycleClaimLostError extends InstanceUnverifiedError {
  constructor(message: string) {
    super(message);
    this.name = "LifecycleClaimLostError";
  }
}

/** What the extension entry point must provide; everything else is injectable in tests. */
export interface InstanceManagerOptions {
  extensionPath: string;
  globalStoragePath: string;
  /** Stable logical VS Code window id (not the renderer session id). */
  windowId: string;
  /** Raw renderer session id, kept for diagnostics and the one-time legacy migration. */
  windowSessionId?: string;
  /** How `windowId` was derived, for diagnostics. */
  windowIdentitySource?: string;
  /**
   * The previous build stored the renderer session id in `windowId`. Accept that
   * value only while the current renderer session still equals it, and rewrite
   * the record to the stable identity on adoption.
   */
  legacyWindowId?: string;
  windowProcessId?: number;
  /** From the predecessor state read while holding the supervisor ownership claim. */
  previousWindowOwner?: { sessionId: string; pid: number; creationTime: string };
  workspaceFolders: readonly string[];
  /**
   * The bound active workspace root (`file:` fsPath) the DSH cwd must follow, or
   * null when the binding is UNBOUND / UNBOUND_MULTI_ROOT. A null answer never
   * falls back to `workspaceFolders[0]` or the user's home directory.
   */
  getActiveWorkspaceRoot?: () => string | null;
  extensionVersion: string;
  /**
   * Optional replacement for the default per-instance directory layout.
   * The shared-host supervisor keeps a stable DSH_HOME across host generations
   * so DSH's own persisted Sessions survive a crash restore, while the
   * launcher/ownership directory still stays unique per host instance.
   */
  resolveInstanceLayout?: (instanceId: string) => InstanceLayout;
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
  findLauncher?: (options: {
    platform: Platform;
    env: NodeJS.ProcessEnv;
  }) => LauncherCandidate | null;
  /** DSH version probe (tests inject; default runs the real CLI `--version`). */
  probeDshVersion?: (launcher: LauncherCandidate) => Promise<string | null>;
  spawnProcess?: typeof spawn;
  probeProcess?: ProcessProbeFn;
  /**
   * Crash-window recovery probe: live processes whose command line embeds the
   * instance's unique directory. Tests inject a deterministic fake; the default
   * enumerates the OS process table.
   */
  findProcessesByDirectory?: (directory: string) => Promise<ProcessFacts[] | ProbeFailed>;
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

/** Result of asking the adopted instance for its last observed DSH Session. */
export interface RestorableSessionResult {
  /** The verified existing Session id, or null when no Session may be restored. */
  sessionId: string | null;
  /** Concrete reason why no Session may be restored (never a fabricated success). */
  reason: string | null;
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
  /**
   * True when the process-level spawn cwd differs from the current binding.
   * Informational only: the C3 WorkspaceSync moves the active Session through
   * the native workingDirectory API; a workspace change no longer requires a
   * DSH restart.
   */
  processCwdDiffers: boolean;
}

/** One interactive B-plugin lifecycle action exposed by the Quick Pick entry. */
export type ManagedPluginAction = "install" | "upgrade" | "enable" | "disable" | "uninstall";

export interface ManagerDiagnostics extends ManagerStatus {
  platform: string;
  extensionVersion: string;
  workspaceKey: string;
  windowId: string;
  windowSessionId: string | null;
  windowIdentitySource: string | null;
  workspace: ManagerWorkspaceStatus;
  dshCompatibility: DshCompatibility;
  host: Record<string, unknown>;
  instance: Record<string, unknown> | null;
  registry: Record<string, unknown>[];
  /** Corrupt record diagnostics; no file contents and no credentials. */
  registryCorruptions: RegistryCorruption[];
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
  private readonly windowSessionId: string | null;
  private readonly windowIdentitySource: string | null;
  private readonly legacyWindowId: string | null;
  private readonly probeProcess: ProcessProbeFn;
  private readonly probeListener: ListenerProbeFn;
  private readonly probeAlive: (pid: number) => Promise<boolean | null>;
  private readonly findProcessesByDirectory: (
    directory: string,
  ) => Promise<ProcessFacts[] | ProbeFailed>;
  private readonly resolveInstanceLayout: (instanceId: string) => InstanceLayout;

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
  private heartbeatInFlight = false;
  private stopping = false;
  private initialized = false;
  /** Best-effort janitor work is deferred until the newly started host is usable. */
  private staleReapRequested = false;
  private staleReapTimer: NodeJS.Timeout | null = null;
  /** Short-lived cookie returned by the adoption proof; avoids redeeming the same
   * launch token again during the immediately following Chat connection. */
  private authenticatedHostCache: {
    instanceId: string;
    host: RedeemedHost;
    verifiedAt: number;
  } | null = null;
  private static readonly AUTHENTICATED_HOST_CACHE_MS = 10_000;
  private readonly childExitedHandler: (code: number | null, signal: string | null) => void;
  private childWatched = false;

  constructor(options: InstanceManagerOptions) {
    this.options = options;
    this.platform = options.platform ?? process.platform;
    this.env = options.env ?? process.env;
    this.now = options.now ?? (() => Date.now());
    this.logSink = options.log ?? (() => {});
    this.workspaceKeyValue = workspaceKey(options.workspaceFolders);
    this.windowSessionId =
      typeof options.windowSessionId === "string" && options.windowSessionId.trim() !== ""
        ? options.windowSessionId.trim()
        : null;
    this.windowIdentitySource =
      typeof options.windowIdentitySource === "string" && options.windowIdentitySource.trim() !== ""
        ? options.windowIdentitySource.trim()
        : null;
    const legacyWindowId =
      typeof options.legacyWindowId === "string" && options.legacyWindowId.trim() !== ""
        ? options.legacyWindowId.trim()
        : null;
    this.legacyWindowId =
      legacyWindowId !== null && legacyWindowId !== options.windowId ? legacyWindowId : null;
    const probes = platformProbes(this.platform);
    this.probeProcess = options.probeProcess ?? probes.process;
    this.probeListener = options.probeListener ?? probes.listener;
    this.probeAlive =
      options.probeAlive ?? ((pid) => probeProcessAlive(pid, { platform: this.platform }));
    this.findProcessesByDirectory =
      options.findProcessesByDirectory ??
      ((directory) => probeProcessesMentioningPath(directory, { platform: this.platform }));
    this.resolveInstanceLayout =
      options.resolveInstanceLayout ??
      ((instanceId) => instanceLayout(options.globalStoragePath, instanceId));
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

  /**
   * Whether a persisted window id belongs to this logical window.
   *
   * The stable id is authoritative. The legacy renderer-session id is accepted
   * only as the one-time migration path for records written by the previous
   * build in this same renderer session; it is never supplied across a reload.
   */
  private ownsWindowId(windowId: unknown): boolean {
    return windowIdMatches(windowId, {
      windowId: this.options.windowId,
      legacyWindowId: this.legacyWindowId ?? undefined,
    });
  }

  /**
   * Whether a record is owned by another Extension Host that is still alive.
   *
   * The stable logical window id now matches across a reload, so it alone no
   * longer distinguishes the old host from its successor. A stale host must not
   * signal, stop or reap the successor's instance. DORMANT is the explicit
   * handoff state and is therefore allowed; every other live state requires the
   * recorded owner PID to be provably gone. UNKNOWN liveness refuses (fail closed).
   */
  private async liveOtherHostOwner(record: InstanceRecord): Promise<boolean> {
    if (record.state === INSTANCE_STATE.DORMANT) return false;
    const currentHostPid = this.options.windowProcessId ?? process.pid;
    if (record.windowProcessId === currentHostPid) return false;
    const ownerAlive = await this.probeWindowOwner(record);
    return ownerAlive !== false;
  }

  private async probeWindowOwner(record: InstanceRecord): Promise<boolean | null> {
    const pid = record.windowProcessId;
    const alive = await this.probeAlive(pid).catch(() => null);
    const previous = this.options.previousWindowOwner;
    // After taskkill /T the next VS Code tree can reuse the supervisor PID.
    // Only the exact predecessor session has a trusted creation time. A PID
    // match alone must neither pin that stale record forever nor authorize a kill.
    if (
      alive !== true ||
      this.platform !== "win32" ||
      !previous ||
      previous.pid !== pid ||
      record.windowIdentitySource !== "shared-host-supervisor" ||
      record.windowSessionId !== previous.sessionId ||
      !this.ownsWindowId(record.windowId)
    )
      return alive;
    try {
      const current = await this.probeProcess(pid, { platform: this.platform });
      if (current === null) return false;
      if (isProbeFailed(current) || current.pid !== pid) return null;
      const utc = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3,7}Z$/u;
      if (!utc.test(previous.creationTime) || !utc.test(current.creationTime)) return null;
      if (Date.parse(current.creationTime) > Date.parse(previous.creationTime)) {
        this.log("instance.owner.pid-reused", { pid });
        return false;
      }
      return true;
    } catch {
      return null;
    }
  }

  /** Current logical window identity fields for record writes/diagnostics. */
  private windowIdentityPatch(): Partial<InstanceRecord> {
    return {
      ...(this.windowSessionId !== null ? { windowSessionId: this.windowSessionId } : {}),
      ...(this.windowIdentitySource !== null
        ? { windowIdentitySource: this.windowIdentitySource }
        : {}),
    };
  }

  /** Extension resource path inside the installed package (never the compiled `dist`). */
  private extensionResourcePath(name: string): string {
    return path.join(this.options.extensionPath, "resources", name);
  }

  /** Per-instance directory layout for one instance id. */
  instanceLayout(instanceId: string): { directory: string; home: string } {
    return this.resolveInstanceLayout(instanceId);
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
    await this.cleanupStoppedInstances();
    this.initialized = true;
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
    const lifecycle = await this.acquireLifecycleFence(this.lifecycleClaimWaitMs());
    if (!lifecycle.ok) {
      const reason = `another lifecycle operation owns this window (${lifecycle.reason})`;
      this.log("instance.activation-adoption-blocked", { reason });
      return { status: "blocked", reason };
    }
    try {
      this.assertLifecycleFence(lifecycle.fence, "adopt:begin");
      // This fenced cleanup is also the manager's one-time initialization.
      // The activation path calls adopt() before the Chat view resolves, so a
      // separate initialize() call would acquire the same lifecycle fence and
      // scan/clean the registry a second time.
      const cleanupStartedAt = Date.now();
      await this.cleanupStoppedInstances(lifecycle.fence);
      this.log("instance.adopt.cleanup", { elapsedMs: Date.now() - cleanupStartedAt });
      this.initialized = true;
      const restoreStartedAt = Date.now();
      const restored = await this.restoreOwnedHostHeld(lifecycle.fence);
      this.log("instance.adopt.restore", {
        elapsedMs: Date.now() - restoreStartedAt,
        restored: restored !== null,
      });
      if (!restored) return { status: "none" };
      this.assertLifecycleFence(lifecycle.fence, "adopt:commit");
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
    } finally {
      await releaseInstanceClaim(lifecycle.fence.claim, {
        log: (event, data) => this.log(event, data),
      });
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
    const lifecycle = await this.acquireLifecycleFence(this.lifecycleClaimWaitMs());
    if (!lifecycle.ok) {
      throw new InstanceUnverifiedError(
        `Another managed DSH lifecycle operation still owns this window's coordination claim (${lifecycle.reason}); ` +
          "refusing to report an instance or start a second one.",
      );
    }
    let host: ManagerHostInfo;
    try {
      host = await this.ensureInstanceHeld(lifecycle.fence);
    } finally {
      await releaseInstanceClaim(lifecycle.fence.claim, {
        log: (event, data) => this.log(event, data),
      });
    }
    if (this.staleReapRequested) {
      this.staleReapRequested = false;
      this.scheduleStaleReap();
    }
    return host;
  }

  /**
   * Reap stale records from other windows only after the new DSH is already
   * returned to the Chat view. The janitor is best-effort and must not delay the
   * current window's first usable Chat connection.
   */
  private scheduleStaleReap(): void {
    if (this.staleReapTimer) return;
    this.log("instance.stale.background-scheduled", { delayMs: 3_000 });
    this.staleReapTimer = setTimeout(() => {
      this.staleReapTimer = null;
      void this.reapStaleInstances()
        .then(() => this.log("instance.stale.background-complete", {}))
        .catch((error: unknown) =>
          this.log("instance.stale.background-failed", {
            error: error instanceof Error ? error.message : String(error),
          }),
        );
    }, 3_000);
    this.staleReapTimer.unref?.();
  }

  /** Ensure one instance while the per-window lifecycle claim is held. */
  private async ensureInstanceHeld(fence: LifecycleFence): Promise<ManagerHostInfo> {
    this.assertLifecycleFence(fence, "ensure:begin");
    if (this.hostInfo && this.record) {
      // A cached host must still be alive before it is reused: a crash between two
      // connect attempts (or a forced reconnect) must never hand the Chat a dead
      // upstream. The ChildProcess handle is the wrapper, so the recorded service
      // process is probed as well.
      const service = recordedService(this.record);
      const pid = service?.pid ?? this.record.pid;
      const live = await this.probeProcess(pid, { platform: this.platform }).catch(() => null);
      this.assertLifecycleFence(fence, "ensure:cached-host-probe");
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
    const registryState = this.inspectRegistryForLifecycle();
    if (registryState.blocked.length > 0) throw this.registryBlockedError(registryState.blocked);
    let restored: { host: ManagerHostInfo } | null = null;
    if (this.record) {
      // A previous failed start may still hold the newest identity only in memory
      // (the last Registry write failed). Reconcile it now that writes may work
      // again, without regressing a newer coordinator's lifecycle state.
      const reconciled = await this.persistReconciledRecord(
        this.record,
        "instance.ensure.identity-save-failed",
        { lifecycleFence: fence },
      );
      this.assertLifecycleFence(fence, "ensure:reconcile");
      // On a failed write keep the full in-memory record (including its current
      // lifecycle state) rather than replacing it with the older persisted state.
      if (reconciled.saved) this.record = reconciled.record;
    }
    try {
      restored = await this.restoreOwnedHostHeld(fence);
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
        cleanup = await this.launchedHost.stop({
          assertClaim: () => this.lifecycleFenceHeld(fence),
        });
      } catch (error) {
        this.log("instance.ensure.context-stop-failed", { error: String(error) });
      }
      this.assertLifecycleFence(fence, "ensure:context-stop");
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
    // instance) may the janitor touch stale records. Reaping other windows is
    // independent of this window's ability to start, so defer it until after the
    // current DSH has been returned to the Chat view.
    // Any record for THIS window/workspace that survived the restore attempt is an
    // unresolved start/cleanup context. Never start a second DSH beside it.
    const unresolved = this.registry
      .scan()
      .records.filter(
        (entry) =>
          entry &&
          entry.owner === OWNER_ID &&
          this.ownsWindowId(entry.windowId) &&
          entry.state !== INSTANCE_STATE.STOPPED &&
          entry.state !== INSTANCE_STATE.STALE,
      );
    if (unresolved.length > 0) {
      this.log("instance.ensure.unresolved-context", {
        instanceIds: unresolved.map((entry) => entry.instanceId),
        states: unresolved.map((entry) => entry.state),
      });
      throw new InstanceUnverifiedError(
        "An unfinished or unconfirmed managed DSH instance record still exists for this window; " +
          "refusing to start a second instance. Use SKILL Studio: Stop DSH to re-verify the instance.",
      );
    }
    const started = await this.startOwnHost(fence);
    this.staleReapRequested = true;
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
  private async startOwnHost(fence: LifecycleFence): Promise<ManagerHostInfo> {
    this.assertLifecycleFence(fence, "start:begin");
    const configured = this.options.getAutoStartCommand?.() ?? "";
    const resolved = resolveAutoStartCommand({ configured, platform: this.platform });
    const launcher =
      resolved.command !== null
        ? { command: resolved.command, args: [], label: "configured" }
        : this.findDshLauncher();
    if (!launcher) {
      throw new Error(
        "No DSH launcher was found. Install DSH Desktop, or put `dsh` on PATH, and retry.",
      );
    }

    const instanceId = createInstanceId();
    const attemptId = createLaunchAttemptId();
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
    // Keep the instance directory in the real DSH command line even when the user
    // has no credential/model overlay: identity checks are anchored on it.
    const patchPaths: string[] = [writeInstanceIdentityOverlay(layout.directory)];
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
    const initialArgs = buildDshWebArgs({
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
      ...this.windowIdentityPatch(),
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
      commandFingerprint: commandFingerprint({ launcher: launcher.command, args: initialArgs }),
      args: initialArgs,
      dshHome: layout.home,
      profile: MANAGED_PROFILE,
      fromDefaultProfile: profileExists ? null : MANAGED_PROFILE_TEMPLATE,
      patchPaths,
      activeSessionId: null,
      startedAt,
      heartbeatAt: startedAt,
      state: INSTANCE_STATE.STARTING,
      extensionVersion: this.options.extensionVersion,
      dshVersion: this.dshVersion,
      launchRequestedAt: null,
      launchAttemptId: attemptId,
      lifecycleEpoch: fence.epoch,
    } as InstanceRecord;

    // The intent is persisted BEFORE the potentially long profile/plugin
    // initialization and is held under the per-instance claim. A Stop can now
    // identify this unfinished Start even though `this.record` is still null.
    const initialClaim = await this.acquireClaim(instanceId, this.lifecycleClaimWaitMs());
    if (!initialClaim.ok) {
      throw new Error(
        `could not acquire the per-instance coordination claim before the start intent (${initialClaim.reason}); refusing to start`,
      );
    }
    let initialClaimHeld = true;
    const releaseInitialClaim = async (): Promise<void> => {
      if (!initialClaimHeld) return;
      initialClaimHeld = false;
      await releaseInstanceClaim(initialClaim.claim, {
        log: (event, data) => this.log(event, data),
      });
    };
    let cancelledError: Error | null = null;
    let launched: Awaited<ReturnType<DshHostProcess["start"]>> | null = null;
    let launchAuthority = "";
    try {
      const intent = await this.saveStartIntent(record, "instance.start.intent-save-failed", {
        claim: initialClaim.claim,
        lifecycleFence: fence,
      });
      if (!intent.saved) {
        throw new Error(
          `could not persist the DSH start intent under the per-instance coordination claim (${intent.error ?? intent.reason ?? "unknown"}); refusing to start`,
        );
      }
      record = intent.record;
      this.log("instance.start.intent", { instanceId, cwd, cwdSource });
      // The durable intent is now the coordination point. Release the per-instance
      // claim so a Stop can mark the record STOPPING while profile/plugin
      // initialization is still running; the lifecycle claim remains held.
      await releaseInitialClaim();
      if (this.hasCancelRequest(instanceId)) cancelledError = this.startCancelledError(instanceId);
      if (!cancelledError) {
        this.assertLifecycleFence(fence, "start:before-version-probe");
        const compatibility = await this.probeDshCompatibility(launcher);
        this.assertLifecycleFence(fence, "start:after-version-probe");
        if (!compatibility.ok) throw new UnsupportedDshError(compatibility);
        record = {
          ...record,
          dshVersion: this.dshVersion,
          heartbeatAt: new Date(this.now()).toISOString(),
        };
        if (await this.startShouldAbort(instanceId, fence, attemptId)) {
          cancelledError = this.startCancelledError(instanceId);
        }
      }
      if (!cancelledError && !profileExists) {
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
      // Re-check cancellation after every potentially long initialization phase.
      this.assertLifecycleFence(fence, "start:after-ensure-profile");
      if (!cancelledError && (await this.startShouldAbort(instanceId, fence, attemptId))) {
        cancelledError = this.startCancelledError(instanceId);
      }
      if (!cancelledError && profileExists) {
        const defaults = await pluginManager
          .ensureDefaultPlugins({ reuseLinks: true })
          .catch((error: unknown) => ({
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
      this.assertLifecycleFence(fence, "start:after-ensure-default-plugins");
      if (!cancelledError && (await this.startShouldAbort(instanceId, fence, attemptId))) {
        cancelledError = this.startCancelledError(instanceId);
      }
      if (!cancelledError) {
        const args = buildDshWebArgs({
          profile: MANAGED_PROFILE,
          fromDefaultProfile: profileExists ? null : MANAGED_PROFILE_TEMPLATE,
          patchPaths,
        });
        record = {
          ...record,
          args,
          commandFingerprint: commandFingerprint({ launcher: launcher.command, args }),
          fromDefaultProfile: profileExists ? null : MANAGED_PROFILE_TEMPLATE,
          dshVersion: this.dshVersion,
          heartbeatAt: new Date(this.now()).toISOString(),
        };
      }
      if (!cancelledError) {
        // The durable launch decision is written under the short launch guard.
        // The guard is then re-acquired in the beforeSpawn checkpoint and held
        // across the actual OS spawn and the immediate launcher-identity handoff,
        // so Stop (which uses the same guard) can neither bypass nor race the
        // decision→spawn window. Once the minimal identity handoff is persisted
        // the guard is released; the remaining service-identity handoff is
        // identity-only and fenced by the attempt/epoch conditions.
        let guard: InstanceClaim | null = null;
        const releaseGuard = async (): Promise<void> => {
          const claim = guard;
          guard = null;
          if (claim) {
            await releaseInstanceClaim(claim, {
              log: (event, data) => this.log(event, data),
            });
          }
        };
        let launchFailure: Error | null = null;
        let spawned = false;
        let spawnHandoff: Promise<void> | null = null;
        try {
          this.assertLifecycleFence(fence, "start:launch-guard");
          if (await this.startShouldAbort(instanceId, fence, attemptId)) {
            cancelledError = this.startCancelledError(instanceId);
          } else {
            if (
              !this.writeLaunchDecision(instanceId, {
                attemptId,
                lifecycleEpoch: fence.epoch,
                instanceDirectory: layout.directory,
                ownerMarker: this.launchedHost.ownerMarker,
                launcher: launcher.label,
              })
            ) {
              throw new Error("the DSH launch decision could not be persisted; refusing to spawn");
            }
            record = {
              ...record,
              launchRequestedAt: new Date(this.now()).toISOString(),
              launchAttemptId: attemptId,
              heartbeatAt: new Date(this.now()).toISOString(),
            };
            this.log("instance.starting", { instanceId, cwd, cwdSource });
            try {
              launched = await this.launchedHost.start({
                launcher,
                args: record.args ?? initialArgs,
                timeoutMs,
                dshHome: layout.home,
                instanceId,
                instanceDirectory: layout.directory,
                // The managed instance runs in the bound active root, or in the
                // managed neutral directory when the workspace is unbound.
                cwd,
                // The launcher's own failure cleanup must not kill after the
                // lifecycle fence was lost; the identity handoff below keeps the
                // child recoverable for the current owner.
                assertClaim: () => this.lifecycleFenceHeld(fence),
                onLaunchedChild: (info) => {
                  spawned = true;
                  // Capture and persist the launcher identity immediately after
                  // the OS child exists - before waiting for the launch URL - so a
                  // crash/reload during boot can still identify the child.
                  spawnHandoff = this.captureLauncherIdentityHandoff({
                    record,
                    instanceId,
                    attemptId,
                    lifecycleEpoch: fence.epoch,
                    pid: info.pid,
                    launcher,
                    event: "instance.start.launcher-handoff-failed",
                  })
                    .then((outcome) => {
                      record = outcome.record;
                      if (!outcome.saved) {
                        launchFailure ??= new Error(
                          `the DSH launcher identity could not be persisted under the per-instance coordination claim (${outcome.error ?? outcome.reason ?? "unknown"})`,
                        );
                      }
                    })
                    .catch((error: unknown) => {
                      launchFailure ??= asError(error);
                    })
                    // Minimal identity handoff is complete: a Stop may now take
                    // the guard and coordinate with the still-held lifecycle claim.
                    .finally(async () => {
                      await releaseGuard();
                    });
                },
                beforeSpawn: async () => {
                  // Final checkpoint immediately before the OS child is created.
                  // The guard acquired here is held across spawnProcess() and the
                  // launcher-identity handoff, and released by onLaunchedChild.
                  const acquired = await this.acquireLaunchGuard(
                    instanceId,
                    this.lifecycleClaimWaitMs(),
                  );
                  if (!acquired.ok) {
                    throw new Error(
                      `the DSH launch guard could not be acquired (${acquired.reason}); refusing to spawn`,
                    );
                  }
                  guard = acquired.claim;
                  try {
                    this.assertLifecycleFence(fence, "start:before-spawn");
                    if (await this.startShouldAbort(instanceId, fence, attemptId)) {
                      throw this.startCancelledError(instanceId);
                    }
                  } catch (error) {
                    await releaseGuard();
                    throw error;
                  }
                },
              });
            } catch (error) {
              launchFailure ??= asError(error);
            }
            if (spawnHandoff) await spawnHandoff;
            if (!launchFailure && !spawned) {
              launchFailure = new Error("the DSH launcher did not report a created OS child");
            }
            if (launched) {
              const authority = `127.0.0.1:${launched.port}`;
              launchAuthority = authority;
              let wrapperIdentity: ProcessFacts | null = null;
              // Capture the launch authority/wrapper facts even when an earlier
              // persistence failed, so the in-memory recovery identity is complete.
              try {
                const wrapperInfo = await this.probeProcess(launched.pid ?? 0, {
                  includeCommandLine: true,
                }).catch(() => null);
                wrapperIdentity = wrapperInfo && !isProbeFailed(wrapperInfo) ? wrapperInfo : null;
                const launchPatch: Partial<InstanceRecord> = {
                  launcherPid: launched.pid,
                  launcherCreationTime: wrapperIdentity ? wrapperIdentity.creationTime : null,
                  launcherExecutablePath: wrapperIdentity
                    ? wrapperIdentity.executablePath
                    : launcher.command,
                  launcherCommandLine: wrapperIdentity?.commandLine ?? null,
                  launcher: launched.launcher,
                  port: launched.port,
                  authority,
                };
                record = applyIdentityOnlyPatch(record, launchPatch);
                const authorityHandoff = await this.persistLaunchIdentityHandoff({
                  instanceId,
                  attemptId,
                  lifecycleEpoch: fence.epoch,
                  identity: launchPatch,
                  event: "instance.start.authority-handoff-failed",
                });
                if (!authorityHandoff.saved) {
                  launchFailure ??= new Error(
                    `the DSH launch authority could not be persisted under the per-instance coordination claim (${authorityHandoff.error ?? authorityHandoff.reason ?? "unknown"})`,
                  );
                } else {
                  record = authorityHandoff.record ?? record;
                }
              } catch (error) {
                launchFailure ??= asError(error);
              }
              if (!launchFailure) {
                try {
                  // The `ChildProcess` handle is the launcher wrapper (`cmd.exe` →
                  // `dsh.cmd`) on Windows, not the Electron/Node process that
                  // actually serves DSH. Record the **listening socket owner**
                  // instead: that is the service. The wrapper PID is kept only as
                  // cleanup metadata.
                  let service: {
                    pid: number;
                    creationTime: string;
                    executablePath: string;
                    commandLine?: string;
                  } | null = null;
                  if (this.platform === "win32" || this.platform === "darwin") {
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
                    const info = await this.probeProcess(launched.pid ?? 0, {
                      includeCommandLine: true,
                    });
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
                  // Never continue a start whose identity cannot authorise a later
                  // verified stop: an incomplete identity is UNKNOWN, not "verified
                  // with fewer checks".
                  const missing = missingServiceIdentity({
                    ...serviceFields,
                    schema: RECORD_SCHEMA,
                  } as InstanceRecord);
                  if (missing) {
                    throw new Error(
                      `The DSH service identity is incomplete (missing ${missing}); refusing to record an instance whose stop could not be identity-verified.`,
                    );
                  }
                  const servicePatch: Partial<InstanceRecord> = {
                    ...(serviceFields as Partial<InstanceRecord>),
                    launcherPid: launched.pid,
                    launcherCreationTime: wrapperIdentity ? wrapperIdentity.creationTime : null,
                    launcherExecutablePath: wrapperIdentity
                      ? wrapperIdentity.executablePath
                      : launcher.command,
                    launcherCommandLine: wrapperIdentity?.commandLine ?? null,
                    launcher: launched.launcher,
                    authority,
                    port: launched.port,
                  };
                  record = applyIdentityOnlyPatch(record, servicePatch);
                  const serviceHandoff = await this.persistLaunchIdentityHandoff({
                    instanceId,
                    attemptId,
                    lifecycleEpoch: fence.epoch,
                    identity: servicePatch,
                    event: "instance.start.service-handoff-failed",
                  });
                  if (!serviceHandoff.saved) {
                    throw new Error(
                      `the DSH service identity could not be persisted under the per-instance coordination claim (${serviceHandoff.error ?? serviceHandoff.reason ?? "unknown"})`,
                    );
                  }
                  record = serviceHandoff.record ?? record;
                } catch (error) {
                  launchFailure ??= asError(error);
                }
              }
            }
          }
        } catch (error) {
          launchFailure ??= asError(error);
        } finally {
          await releaseGuard();
        }
        if (launchFailure) {
          if (
            !(launchFailure instanceof LifecycleClaimLostError) &&
            this.lifecycleFenceHeld(fence)
          ) {
            // Still the current lifecycle owner: the unified failure cleanup may
            // stop the verified child it created. The outer catch routes here.
            throw launchFailure;
          }
          throw new LifecycleClaimLostError(
            `The DSH launch attempt was interrupted after its identity handoff (${launchFailure.message}); ` +
              "refusing further lifecycle transitions on a stale fence.",
          );
        }
      }
    } catch (error) {
      await releaseInitialClaim();
      if (error instanceof LifecycleClaimLostError) throw error;
      return await this.cleanupFailedStart(instanceId, record, asError(error), fence);
    }
    // The launch decision is durable; Stop may now mark STOPPING without blocking
    // on the profile/plugin initialization claim.
    await releaseInitialClaim();
    if (cancelledError) {
      return await this.cleanupFailedStart(instanceId, record, cancelledError, fence);
    }
    if (!launched) {
      return await this.cleanupFailedStart(
        instanceId,
        record,
        new Error("the DSH launch attempt did not produce a launcher"),
        fence,
      );
    }
    const authority = launchAuthority;
    this.assertLifecycleFence(fence, "start:after-spawn");
    if (await this.startShouldAbort(instanceId, fence, attemptId)) {
      return await this.cleanupFailedStart(
        instanceId,
        record,
        this.startCancelledError(instanceId),
        fence,
      );
    }
    try {
      // The launch URL is the credential: keep it in SecretStorage only. It is
      // never written to the registry, a log or a public URL.
      await this.storeLaunchUrl(instanceId, launched.url);
      this.assertLifecycleFence(fence, "start:after-launch-secret");
      if (this.options.redeemLaunchToken) {
        const redeemed = await this.redeemAndValidate(launched.url, authority);
        this.assertLifecycleFence(fence, "start:after-redeem");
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
        // Identity handoffs can reload the pre-probe intent. Publish the version
        // actually measured for this launch when committing RUNNING.
        dshVersion: this.dshVersion,
        heartbeatAt: new Date(this.now()).toISOString(),
      } as InstanceRecord;
      const runningSave = await this.persistReconciledRecord(
        record,
        "instance.start.running-save-failed",
        {
          transition: {
            from: [INSTANCE_STATE.STARTING],
            to: INSTANCE_STATE.RUNNING,
          },
          lifecycleFence: fence,
        },
      );
      record = runningSave.record;
      if (!runningSave.saved) {
        throw new Error(
          `the RUNNING state could not be committed under the per-instance coordination claim (${runningSave.error ?? runningSave.reason ?? "unknown"})`,
        );
      }
      this.assertLifecycleFence(fence, "start:after-running-commit");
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
      if (error instanceof LifecycleClaimLostError) throw error;
      return await this.cleanupFailedStart(instanceId, record, asError(error), fence);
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
    fence: LifecycleFence,
  ): Promise<never> {
    this.assertLifecycleFence(fence, "cleanup-failed-start:begin");
    // Union the latest persisted identity with the newer in-memory facts of this
    // attempt under the per-instance claim. Reading before the claim and merging
    // the old snapshot would overwrite a coordinator that updated the record in
    // between. Picking one whole record (the old `persisted ?? record`) likewise
    // dropped the launch authority/service identity whenever the last Registry
    // save failed.
    const reconciled = await this.persistReconciledRecord(
      record,
      "instance.start-failure.identity-save-failed",
      { lifecycleFence: fence },
    );
    this.assertLifecycleFence(fence, "cleanup-failed-start:reconcile");
    const attemptRecord = reconciled.record;
    let recordStop: StopResult | null = null;
    try {
      recordStop = await this.stopRecord(attemptRecord, "startup-failure", {
        intent: "cleanup",
        lifecycleFence: fence,
        launchGuardCoordinated: true,
      });
    } catch (error) {
      this.log("instance.start-failure.record-stop-failed", {
        instanceId,
        error: String(error),
      });
    }
    let hostStop: HostStopResult | null = null;
    // Fencing: when the record stop could not obtain/keep the per-instance
    // claim, another coordinator owns this instance. Do not fall through to a
    // raw launcher-child stop without that authority; keep the context and let a
    // later coordinated attempt finish the cleanup.
    const recordStopBlockedByClaim =
      recordStop?.action === "leave" &&
      typeof recordStop.reason === "string" &&
      recordStop.reason.startsWith("claim-");
    if (
      !recordStopBlockedByClaim &&
      recordStop?.exitConfirmed !== true &&
      this.launchedHost.retainsContext
    ) {
      this.assertLifecycleFence(fence, "cleanup-failed-start:launcher-stop");
      try {
        hostStop = await this.launchedHost.stop({
          assertClaim: () => this.lifecycleFenceHeld(fence),
        });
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
      this.assertLifecycleFence(fence, "cleanup-failed-start:context-stop");
      // The verified record path proved the service gone. Ask the launcher to
      // clear its wrapper context; when the wrapper identity is unreadable, the
      // independent record proof still authorises releasing that dead context.
      try {
        hostStop = await this.launchedHost.stop({
          assertClaim: () => this.lifecycleFenceHeld(fence),
        });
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
        undefined,
        fence,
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
    const metadata = await this.completeMetadataCleanup(instanceId, undefined, fence);
    if (!metadata.cleaned) {
      const pending = await this.markCleanupPendingBestEffort(
        instanceId,
        "metadata-cleanup-failed",
        attemptRecord,
        undefined,
        fence,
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
    nestedIn?: InstanceClaim,
    fence?: LifecycleFence,
  ): Promise<{ cleaned: boolean; reason?: string }> {
    this.assertLifecycleFence(fence, "metadata-cleanup:begin");
    const acquired = await this.acquireClaim(instanceId, undefined, nestedIn);
    if (!acquired.ok) {
      this.log("instance.metadata.claim-blocked", { instanceId, reason: acquired.reason });
      return { cleaned: false, reason: `claim-${acquired.reason}` };
    }
    try {
      this.assertLifecycleFence(fence, "metadata-cleanup:claim");
      if (!claimHeld(acquired.claim)) {
        this.log("instance.metadata.claim-lost", { instanceId });
        return { cleaned: false, reason: "claim-lost" };
      }
      try {
        this.assertLifecycleFence(fence, "metadata-cleanup:secret");
        await this.forgetLaunchUrl(instanceId);
      } catch (error) {
        this.log("instance.metadata.secret-cleanup-failed", {
          instanceId,
          error: String(error),
        });
        return { cleaned: false, reason: "secret-cleanup-failed" };
      }
      try {
        this.assertLifecycleFence(fence, "metadata-cleanup:record");
        if (!claimHeld(acquired.claim)) {
          this.log("instance.metadata.claim-lost", { instanceId });
          return { cleaned: false, reason: "claim-lost" };
        }
        this.removeRecordChecked(instanceId);
        this.removeCancelRequest(instanceId);
        this.removeLaunchDecision(instanceId);
      } catch (error) {
        this.log("instance.metadata.record-cleanup-failed", {
          instanceId,
          error: String(error),
        });
        return { cleaned: false, reason: "record-cleanup-failed" };
      }
      return { cleaned: true };
    } finally {
      await releaseInstanceClaim(acquired.claim, {
        log: (event, data) => this.log(event, data),
      });
    }
  }

  /** Remove one record and verify that the file is really gone. */
  private removeRecordChecked(instanceId: string): void {
    const read = this.registry.read(instanceId);
    if (read.status === "corrupt" || read.status === "unreadable") {
      // A corrupt record is diagnostic/recovery material. Never delete it as a
      // side effect of cleanup, even when a process was proved gone earlier.
      throw new Error(
        `refusing to remove unreadable instance record ${read.corruption.file}: ${read.corruption.reason}`,
      );
    }
    this.registry.remove(instanceId);
    if (fs.existsSync(this.registry.fileFor(instanceId))) {
      throw new Error("the instance record still exists after removal");
    }
    // The record and its per-attempt cancellation/launch markers are one recovery
    // unit; removing the record without them would leave stale signals behind.
    this.removeCancelRequest(instanceId);
    this.removeLaunchDecision(instanceId);
  }

  /**
   * A Windows reader can briefly deny replacement even after the writer owns
   * the mutex. This affects coordinator merges as well as STOPPING signals.
   * Never release and reacquire to retry an old snapshot. A missing, unreadable
   * or changed record invalidates it, as does loss of either fence. Brand-new
   * intents use the separate create-only path.
   */
  private async replaceClaimedRecord(
    previous: InstanceRecord,
    next: InstanceRecord,
    claim: InstanceClaim,
    fence?: LifecycleFence,
  ): Promise<void> {
    const { instanceId } = previous;
    for (let retry = 0; ; retry++) {
      try {
        this.registry.save(next);
        return;
      } catch (error) {
        const code = (error as NodeJS.ErrnoException)?.code;
        if (
          (claim.backend !== "win32-mutex" && this.platform !== "win32") ||
          retry >= 2 ||
          (code !== "EBUSY" && code !== "EPERM" && code !== "EACCES")
        )
          throw error;
        this.log("instance.registry.replace-retry", { instanceId, code, retry: retry + 1 });
        await new Promise((resolve) => setTimeout(resolve, 20 * (retry + 1)));
        const current = this.registry.read(instanceId);
        if (
          current.status !== "ok" ||
          JSON.stringify(current.record) !== JSON.stringify(previous) ||
          !claimHeld(claim)
        )
          throw error;
        this.assertLifecycleFence(fence, "registry:replace-retry");
      }
    }
  }

  /**
   * Persist process-identity facts for one Start attempt, even after the manager's
   * lifecycle fence was lost.
   *
   * This is the restricted identity handoff: it acquires the per-instance claim,
   * re-reads the fresh record, and writes only identity fields while the record
   * still describes the same attempt, owner and original lifecycle epoch and has
   * not been retired. It never changes state, owner, window, lifecycleEpoch,
   * launchAttemptId or heartbeat/cleanup markers, never recreates a missing
   * record, and never touches a corrupt record. It is deliberately separate from
   * the fenced lifecycle persistence used for state transitions.
   */
  private async persistLaunchIdentityHandoff(input: {
    instanceId: string;
    attemptId: string;
    lifecycleEpoch: number;
    identity: Partial<InstanceRecord>;
    event: string;
  }): Promise<LaunchIdentityHandoffResult> {
    const { instanceId, attemptId, lifecycleEpoch } = input;
    const acquired = await this.acquireClaim(instanceId, this.lifecycleClaimWaitMs());
    if (!acquired.ok) {
      this.log(input.event, { instanceId, error: `claim-${acquired.reason}` });
      return { saved: false, record: null, reason: "claim-blocked", error: acquired.reason };
    }
    try {
      const read = this.registry.read(instanceId);
      if (read.status === "corrupt" || read.status === "unreadable") {
        this.log(input.event, {
          instanceId,
          error: read.status === "corrupt" ? "record-corrupt" : "record-unreadable",
          record: read.corruption.file,
          reason: read.corruption.reason,
        });
        return {
          saved: false,
          record: null,
          reason: read.status === "corrupt" ? "record-corrupt" : "record-unreadable",
        };
      }
      if (read.status === "missing") {
        this.log(input.event, { instanceId, error: "record-missing" });
        return { saved: false, record: null, reason: "record-missing" };
      }
      const fresh = read.record;
      if (
        fresh.instanceId !== instanceId ||
        fresh.owner !== OWNER_ID ||
        typeof fresh.launchAttemptId !== "string" ||
        fresh.launchAttemptId !== attemptId
      ) {
        this.log(input.event, { instanceId, error: "attempt-changed" });
        return { saved: false, record: null, reason: "attempt-changed" };
      }
      if (fresh.lifecycleEpoch !== lifecycleEpoch) {
        this.log(input.event, {
          instanceId,
          error: "epoch-changed",
          recordEpoch: fresh.lifecycleEpoch ?? null,
          attemptEpoch: lifecycleEpoch,
        });
        return { saved: false, record: null, reason: "epoch-changed" };
      }
      if (
        fresh.state !== INSTANCE_STATE.STARTING &&
        fresh.state !== INSTANCE_STATE.STOPPING &&
        fresh.state !== INSTANCE_STATE.CLEANUP_PENDING
      ) {
        this.log(input.event, {
          instanceId,
          error: "record-retired",
          state: fresh.state,
        });
        return { saved: false, record: null, reason: "record-retired" };
      }
      const next = applyIdentityOnlyPatch(fresh, input.identity);
      if (!claimHeld(acquired.claim)) {
        this.log(input.event, { instanceId, error: "claim-lost" });
        return { saved: false, record: null, reason: "claim-lost" };
      }
      if (JSON.stringify(next) !== JSON.stringify(fresh)) {
        await this.replaceClaimedRecord(fresh, next, acquired.claim);
      }
      this.log(input.event.replace(/-failed$/u, "-saved"), { instanceId, saved: true, attemptId });
      return { saved: true, record: this.registry.get(instanceId) ?? next, reason: "saved" };
    } catch (error) {
      this.log(input.event, { instanceId, error: String(error) });
      return { saved: false, record: null, reason: "save-failed", error: String(error) };
    } finally {
      await releaseInstanceClaim(acquired.claim, {
        log: (releaseEvent, data) => this.log(releaseEvent, data),
      });
    }
  }

  /**
   * Capture the launcher's OS identity right after the child is created and hand
   * it to the Registry with the restricted identity-only write. The returned
   * record always carries the captured facts in memory so the failure-cleanup
   * path can still act on the child it created even when the Registry write
   * failed.
   */
  private async captureLauncherIdentityHandoff(input: {
    record: InstanceRecord;
    instanceId: string;
    attemptId: string;
    lifecycleEpoch: number;
    pid: number | null;
    launcher: LauncherCandidate;
    event: string;
  }): Promise<{ record: InstanceRecord; saved: boolean; reason?: string; error?: string }> {
    const pid = input.pid;
    let facts: Awaited<ReturnType<typeof this.probeProcess>> | null = null;
    if (typeof pid === "number" && pid > 0) {
      facts = await this.probeProcess(pid, { includeCommandLine: true }).catch(() => null);
    }
    const identity = facts !== null && !isProbeFailed(facts) ? facts : null;
    const patch: Partial<InstanceRecord> = {
      launcherPid: typeof pid === "number" && pid > 0 ? pid : null,
      launcherCreationTime: identity ? identity.creationTime : null,
      launcherExecutablePath: identity ? identity.executablePath : input.launcher.command,
      launcherCommandLine: identity?.commandLine ?? null,
      launcher: input.launcher.label,
    };
    const memoryRecord = applyIdentityOnlyPatch(input.record, patch);
    const handoff = await this.persistLaunchIdentityHandoff({
      instanceId: input.instanceId,
      attemptId: input.attemptId,
      lifecycleEpoch: input.lifecycleEpoch,
      identity: patch,
      event: input.event,
    });
    return {
      record: handoff.saved && handoff.record ? handoff.record : memoryRecord,
      saved: handoff.saved,
      reason: handoff.reason,
      error: handoff.error,
    };
  }

  /**
   * Merge the newest in-memory identity into the persisted record without
   * regressing a newer coordinator's lifecycle state.
   *
   * The per-instance claim is acquired BEFORE the record is read, and the fresh
   * read under that claim is the only snapshot that is merged and saved. The claim
   * is re-checked immediately before the actual write. A record that is absent
   * from disk is never recreated from memory, and a caller whose claim could not
   * be acquired keeps its complete in-memory identity without any unprotected
   * persistence.
   */
  private async persistReconciledRecord(
    record: InstanceRecord,
    event: string,
    options: {
      /** Persist only while the fresh record is still in one of these states. */
      allowedStates?: readonly string[];
      /** Explicit lifecycle transition, applied only from the listed fresh states. */
      transition?: { from: readonly string[]; to: string };
      waitMs?: number;
      /** Already-held claim when this save runs inside an outer critical section. */
      claim?: InstanceClaim;
      /** The caller already holds `claim`; do not acquire or release it again. */
      claimAlreadyHeld?: boolean;
      lifecycleFence?: LifecycleFence;
    } = {},
  ): Promise<ClaimedRecordSave> {
    const instanceId = record.instanceId;
    this.assertLifecycleFence(options.lifecycleFence, `${event}:begin`);
    let acquired: Awaited<ReturnType<typeof acquireInstanceClaim>>;
    if (
      options.claimAlreadyHeld &&
      options.claim &&
      options.claim.instanceId === instanceId &&
      claimHeld(options.claim)
    ) {
      acquired = { ok: true, claim: options.claim, reentrant: true };
    } else {
      acquired = await this.acquireClaim(instanceId, options.waitMs, options.claim);
      if (!acquired.ok) {
        this.log(event, { instanceId, error: `claim-${acquired.reason}` });
        return {
          record,
          saved: false,
          reason: "claim-blocked",
          error: `claim-${acquired.reason}`,
        };
      }
    }
    this.assertLifecycleFence(options.lifecycleFence, `${event}:claim`);
    let merged: InstanceRecord = record;
    try {
      const read = this.registry.read(instanceId);
      if (read.status === "corrupt" || read.status === "unreadable") {
        this.log(event, {
          instanceId,
          error: read.status === "corrupt" ? "record-corrupt" : "record-unreadable",
          record: read.corruption.file,
          reason: read.corruption.reason,
        });
        return {
          record,
          saved: false,
          reason: read.status === "corrupt" ? "record-corrupt" : "record-unreadable",
        };
      }
      if (read.status === "missing") {
        this.log(event, { instanceId, error: "record-missing" });
        return { record, saved: false, reason: "record-missing" };
      }
      const latest = read.record;
      if (
        options.lifecycleFence &&
        typeof latest.lifecycleEpoch === "number" &&
        latest.lifecycleEpoch > options.lifecycleFence.epoch
      ) {
        throw new LifecycleClaimLostError(
          `The instance record already carries lifecycle epoch ${latest.lifecycleEpoch}, newer than ${options.lifecycleFence.epoch}; refusing to overwrite it.`,
        );
      }
      merged = mergeInstanceRecords(latest, record);
      if (options.allowedStates && !options.allowedStates.includes(latest.state)) {
        this.log(event, { instanceId, error: "state-changed", state: latest.state });
        return { record: merged, saved: false, reason: "state-changed" };
      }
      if (options.transition) {
        if (!options.transition.from.includes(latest.state)) {
          this.log(event, { instanceId, error: "state-changed", state: latest.state });
          return { record: merged, saved: false, reason: "state-changed" };
        }
        merged = {
          ...merged,
          state: options.transition.to,
          heartbeatAt: new Date(this.now()).toISOString(),
        } as InstanceRecord;
      }
      if (!claimHeld(acquired.claim)) {
        this.log(event, { instanceId, error: "claim-lost" });
        return { record: merged, saved: false, reason: "claim-lost" };
      }
      this.assertLifecycleFence(options.lifecycleFence, `${event}:write`);
      if (options.lifecycleFence) {
        merged = { ...merged, lifecycleEpoch: options.lifecycleFence.epoch } as InstanceRecord;
      }
      await this.replaceClaimedRecord(latest, merged, acquired.claim, options.lifecycleFence);
      return { record: this.registry.get(instanceId) ?? merged, saved: true };
    } catch (error) {
      if (error instanceof LifecycleClaimLostError) throw error;
      this.log(event, { instanceId, error: String(error) });
      return { record: merged, saved: false, reason: "save-failed", error: String(error) };
    } finally {
      if (!options.claimAlreadyHeld) {
        await releaseInstanceClaim(acquired.claim, {
          log: (releaseEvent, data) => this.log(releaseEvent, data),
        });
      }
    }
  }

  /**
   * Persist the launch intent for a brand-new instance under its claim.
   *
   * Creation is only allowed while no record exists; an existing record is never
   * overwritten here (a competing coordinator may already own that instance).
   */
  private async saveStartIntent(
    record: InstanceRecord,
    event: string,
    options: { claim?: InstanceClaim; lifecycleFence?: LifecycleFence } = {},
  ): Promise<ClaimedRecordSave> {
    const instanceId = record.instanceId;
    this.assertLifecycleFence(options.lifecycleFence, `${event}:begin`);
    const acquired = await this.acquireClaim(instanceId, undefined, options.claim);
    if (!acquired.ok) {
      this.log(event, { instanceId, error: `claim-${acquired.reason}` });
      return { record, saved: false, reason: "claim-blocked", error: `claim-${acquired.reason}` };
    }
    try {
      this.assertLifecycleFence(options.lifecycleFence, `${event}:claim`);
      const existing = this.registry.read(instanceId);
      if (existing.status === "corrupt" || existing.status === "unreadable") {
        this.log(event, {
          instanceId,
          error: existing.status === "corrupt" ? "record-corrupt" : "record-unreadable",
          record: existing.corruption.file,
          reason: existing.corruption.reason,
        });
        return {
          record,
          saved: false,
          reason: existing.status === "corrupt" ? "record-corrupt" : "record-unreadable",
        };
      }
      if (existing.status === "ok") {
        this.log(event, { instanceId, error: "record-already-exists" });
        return { record, saved: false, reason: "state-changed" };
      }
      if (!claimHeld(acquired.claim)) {
        this.log(event, { instanceId, error: "claim-lost" });
        return { record, saved: false, reason: "claim-lost" };
      }
      this.assertLifecycleFence(options.lifecycleFence, `${event}:write`);
      const stamped = options.lifecycleFence
        ? ({ ...record, lifecycleEpoch: options.lifecycleFence.epoch } as InstanceRecord)
        : record;
      this.registry.save(stamped);
      return { record: this.registry.get(instanceId) ?? record, saved: true };
    } catch (error) {
      if (error instanceof LifecycleClaimLostError) throw error;
      this.log(event, { instanceId, error: String(error) });
      return { record, saved: false, reason: "save-failed", error: String(error) };
    } finally {
      await releaseInstanceClaim(acquired.claim, {
        log: (releaseEvent, data) => this.log(releaseEvent, data),
      });
    }
  }

  /**
   * Apply a small record mutation under the per-instance claim.
   *
   * The fresh read under the claim is authoritative. `update` returns null to
   * skip the write when a newer coordinator already changed the record (for
   * example another window adopted it or a stop moved it out of `running`).
   */
  private async updateRecordUnderClaim(
    instanceId: string,
    event: string,
    update: (fresh: InstanceRecord) => InstanceRecord | null,
    options:
      | number
      | {
          waitMs?: number;
          /**
           * The lifecycle epoch the caller captured before this async callback
           * began. The fresh record under the claim must still carry it; otherwise a
           * newer coordinator owns the record and the stale callback must not write.
           */
          expectedLifecycleEpoch?: number;
          /** The launch attempt the callback belongs to, when one is known. */
          expectedAttemptId?: string | null;
        } = {},
  ): Promise<ClaimedRecordUpdate> {
    const optionsObject = typeof options === "number" ? { waitMs: options } : options;
    const acquired = await this.acquireClaim(instanceId, optionsObject.waitMs);
    if (!acquired.ok) {
      this.log(event, { instanceId, error: `claim-${acquired.reason}` });
      return {
        record: null,
        saved: false,
        reason: "claim-blocked",
        error: `claim-${acquired.reason}`,
      };
    }
    try {
      const read = this.registry.read(instanceId);
      if (read.status === "corrupt" || read.status === "unreadable") {
        this.log(event, {
          instanceId,
          error: read.status === "corrupt" ? "record-corrupt" : "record-unreadable",
          record: read.corruption.file,
          reason: read.corruption.reason,
        });
        return {
          record: null,
          saved: false,
          reason: read.status === "corrupt" ? "record-corrupt" : "record-unreadable",
        };
      }
      if (read.status === "missing") {
        this.log(event, { instanceId, error: "record-missing" });
        return { record: null, saved: false, reason: "record-missing" };
      }
      const fresh = read.record;
      if (
        optionsObject.expectedLifecycleEpoch !== undefined &&
        fresh.lifecycleEpoch !== optionsObject.expectedLifecycleEpoch
      ) {
        this.log(event, {
          instanceId,
          error: "epoch-mismatch",
          expected: optionsObject.expectedLifecycleEpoch,
          actual: fresh.lifecycleEpoch ?? null,
        });
        return { record: fresh, saved: false, reason: "epoch-mismatch" };
      }
      if (
        optionsObject.expectedAttemptId !== undefined &&
        (fresh.launchAttemptId ?? null) !== (optionsObject.expectedAttemptId ?? null)
      ) {
        this.log(event, {
          instanceId,
          error: "attempt-mismatch",
          expected: optionsObject.expectedAttemptId ?? null,
          actual: fresh.launchAttemptId ?? null,
        });
        return { record: fresh, saved: false, reason: "attempt-mismatch" };
      }
      const next = update(fresh);
      if (!next) return { record: fresh, saved: false };
      if (!claimHeld(acquired.claim)) {
        this.log(event, { instanceId, error: "claim-lost" });
        return { record: fresh, saved: false, reason: "claim-lost" };
      }
      await this.replaceClaimedRecord(fresh, next, acquired.claim);
      return { record: this.registry.get(instanceId) ?? next, saved: true };
    } catch (error) {
      this.log(event, { instanceId, error: String(error) });
      return { record: null, saved: false, reason: "save-failed", error: String(error) };
    } finally {
      await releaseInstanceClaim(acquired.claim, {
        log: (releaseEvent, data) => this.log(releaseEvent, data),
      });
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
    nestedIn?: InstanceClaim,
    fence?: LifecycleFence,
  ): Promise<InstanceRecord | null> {
    this.assertLifecycleFence(fence, "cleanup-pending:begin");
    const at = new Date(this.now()).toISOString();
    const acquired = await this.acquireClaim(instanceId, undefined, nestedIn);
    if (!acquired.ok) {
      this.log("instance.cleanup-pending.failed", {
        instanceId,
        reason,
        error: `claim-${acquired.reason}`,
      });
      // No unprotected write: keep the complete in-memory identity.
      const memory = fallback ?? this.record;
      if (memory) this.record = memory;
      return memory;
    }
    let next: InstanceRecord | null = null;
    try {
      this.assertLifecycleFence(fence, "cleanup-pending:claim");
      const read = this.registry.read(instanceId);
      if (read.status === "corrupt" || read.status === "unreadable") {
        // Fail closed: do not overwrite a corrupt record, and keep the newest
        // in-memory identity so a later retry can still prove the process.
        const memory = fallback ?? this.record;
        if (memory) this.record = memory;
        this.log("instance.cleanup-pending.failed", {
          instanceId,
          reason,
          error: read.status === "corrupt" ? "record-corrupt" : "record-unreadable",
          record: read.corruption.file,
        });
        return memory;
      }
      const latest = read.status === "ok" ? read.record : null;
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
      next = withCleanupPending(merged, reason, at);
      if (fence) next = { ...next, lifecycleEpoch: fence.epoch } as InstanceRecord;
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
      if (!claimHeld(acquired.claim)) {
        this.log("instance.cleanup-pending.failed", {
          instanceId,
          reason,
          error: "claim-lost",
        });
        if (fallback) this.record = next;
        return next;
      }
      this.assertLifecycleFence(fence, "cleanup-pending:write");
      await this.replaceClaimedRecord(latest, next, acquired.claim, fence);
      this.record = next;
      this.log("instance.cleanup-pending", { instanceId, reason });
      return next;
    } catch (error) {
      if (error instanceof LifecycleClaimLostError) throw error;
      // The disk may still be failing. Keep the complete in-memory identity so no
      // second instance can start; never claim a reload can recover this value.
      if (next) this.record = next;
      this.log("instance.cleanup-pending.failed", {
        instanceId,
        reason,
        error: String(error),
      });
      return next;
    } finally {
      await releaseInstanceClaim(acquired.claim, {
        log: (releaseEvent, data) => this.log(releaseEvent, data),
      });
    }
  }

  /**
   * Resolve an interrupted start/cleanup record after a reload.
   *
   * A listener whose command line embeds this unique instance directory may repair
   * a missing service identity; an identity that cannot be proven is never killed.
   * Only a confirmed process exit (and successful metadata cleanup) returns.
   */
  private async recoverUnfinishedStart(
    record: InstanceRecord,
    heldClaim?: InstanceClaim,
    fence?: LifecycleFence,
  ): Promise<void> {
    this.assertLifecycleFence(fence, "recover-unfinished:begin");
    const instanceId = record.instanceId;
    if (this.isPreLaunchIntent(record)) {
      // Spawn is only authorised after a durable launch decision. A pre-launch
      // intent therefore has no process to verify; cleaning it after a real host
      // reload is safe and lets the new host start exactly one instance.
      const metadata = await this.completeMetadataCleanup(instanceId, heldClaim, fence);
      if (metadata.cleaned) {
        this.log("instance.recover.pre-launch-intent", { instanceId });
        return;
      }
      throw new InstanceUnverifiedError(
        `The interrupted DSH start never reached spawn, but its metadata could not be cleaned (${metadata.reason ?? "unknown"}); retaining the record for retry.`,
      );
    }
    let target = record;
    if (
      missingServiceIdentity(record) &&
      (this.platform === "win32" || this.platform === "darwin")
    ) {
      const authority = await inspectAuthority(record, {
        probeListener: this.probeListener,
        platform: this.platform,
      });
      this.assertLifecycleFence(fence, "recover-unfinished:authority-probe");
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
        // Repair is a read-merge-save too: acquire/reuse the per-instance claim,
        // re-read the record and only then persist the repaired identity.
        const saved = await this.persistReconciledRecord(
          repaired,
          "instance.recover.repair-save-failed",
          {
            transition: {
              from: [
                INSTANCE_STATE.STARTING,
                INSTANCE_STATE.STOPPING,
                INSTANCE_STATE.CLEANUP_PENDING,
              ],
              to: INSTANCE_STATE.CLEANUP_PENDING,
            },
            claim: heldClaim,
            lifecycleFence: fence,
          },
        );
        if (saved.saved) target = saved.record;
      } else if (
        (authority.status === "none" || authority.status === "foreign") &&
        Number(record.port) > 0
      ) {
        // The launch line was observed, so this port was the service authority;
        // nothing (or a foreign process) serves it now. The service is proven gone.
        const metadata = await this.completeMetadataCleanup(instanceId, heldClaim, fence);
        if (metadata.cleaned) {
          this.log("instance.recover.authority-gone", { instanceId, authority: authority.status });
          return;
        }
        throw new InstanceUnverifiedError(
          `The unfinished DSH instance's service is gone, but its metadata could not be cleaned (${metadata.reason ?? "unknown"}); retaining the record for retry.`,
        );
      }
    }
    const stop = await this.stopRecord(target, "unfinished-startup", {
      intent: "cleanup",
      heldClaim,
      lifecycleFence: fence,
    });
    if (stop.exitConfirmed === true && stop.cleaned === true) return;
    if (stop.exitConfirmed === true) {
      await this.markCleanupPendingBestEffort(
        instanceId,
        "metadata-cleanup-failed",
        target,
        heldClaim,
        fence,
      );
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
   * Ownership is scoped strictly to this logical window's stable identity (plus
   * the one-time legacy renderer-session match). A record written by another
   * window is never adopted, even when that window is gone. For this window's own
   * record, the previous Extension Host must be proven gone unless the record was
   * explicitly handed off as DORMANT; unknown liveness fails closed.
   */
  async restoreOwnedHost(): Promise<{ host: ManagerHostInfo } | null> {
    const lifecycle = await this.acquireLifecycleFence(this.lifecycleClaimWaitMs());
    if (!lifecycle.ok) {
      throw new InstanceUnverifiedError(
        `Another managed DSH lifecycle operation still owns this window (${lifecycle.reason}); ` +
          "refusing to adopt or start an instance.",
      );
    }
    try {
      return await this.restoreOwnedHostHeld(lifecycle.fence);
    } finally {
      await releaseInstanceClaim(lifecycle.fence.claim, {
        log: (event, data) => this.log(event, data),
      });
    }
  }

  private async restoreOwnedHostHeld(
    fence: LifecycleFence,
  ): Promise<{ host: ManagerHostInfo } | null> {
    this.assertLifecycleFence(fence, "restore:begin");
    const registryState = this.inspectRegistryForLifecycle();
    if (registryState.blocked.length > 0) throw this.registryBlockedError(registryState.blocked);
    const records = registryState.scan.records;
    const chosen = chooseRestorable(records, {
      windowId: this.options.windowId,
      legacyWindowId: this.legacyWindowId ?? undefined,
    });
    if (!chosen) return null;

    // Adoption and the detached reaper share one per-instance claim. Adoption is
    // only reported after the service was verified AND `running` was persisted while
    // the claim was held.
    // First join any unfinished Launch Attempt of this instance (wait for its
    // spawn/identity handoff) before reading/updating the record. The guard is
    // released once the per-instance claim is held, so the later (possibly long)
    // verification never blocks a Stop cancellation signal.
    let restoreLaunchGuard: InstanceClaim | null = null;
    if (this.hasInFlightLaunchAttempt(chosen)) {
      const launchGuard = await this.acquireLaunchGuard(
        chosen.instanceId,
        this.lifecycleClaimWaitMs(),
      );
      this.assertLifecycleFence(fence, "restore:launch-guard");
      if (!launchGuard.ok) {
        throw new InstanceUnverifiedError(
          `The Launch Attempt of this DSH instance could not be joined (${launchGuard.reason}); ` +
            "refusing to adopt or start a second instance.",
        );
      }
      restoreLaunchGuard = launchGuard.claim;
    }
    const instanceClaimStartedAt = Date.now();
    const acquired = await this.acquireClaim(chosen.instanceId);
    this.log("instance.restore.instance-claim", {
      instanceId: chosen.instanceId,
      elapsedMs: Date.now() - instanceClaimStartedAt,
      acquired: acquired.ok,
    });
    if (restoreLaunchGuard) {
      await releaseInstanceClaim(restoreLaunchGuard, {
        log: (event, data) => this.log(event, data),
      });
      restoreLaunchGuard = null;
    }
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
      this.assertLifecycleFence(fence, "restore:claim");
      // Re-read the record under the claim. A reaper may have stopped/retired the
      // instance while adoption was waiting for the claim; the pre-claim snapshot
      // must never be persisted back as `running`.
      const freshRead = this.registry.read(chosen.instanceId);
      if (freshRead.status === "corrupt" || freshRead.status === "unreadable") {
        this.log("instance.restore.record-corrupt", {
          instanceId: chosen.instanceId,
          record: freshRead.corruption.file,
          reason: freshRead.corruption.reason,
        });
        throw this.registryBlockedError([freshRead.corruption]);
      }
      if (freshRead.status === "missing") {
        this.log("instance.restore.record-vanished", { instanceId: chosen.instanceId });
        return null;
      }
      const fresh = freshRead.record;
      // F03: the pre-claim selection is only a candidate. Under the claim, the
      // ownership decision must be re-run against the fresh record: another
      // coordinator may have adopted (or replaced) the instance while this window
      // waited, or an unrelated record may now occupy the same id. Only a record
      // still owned by this exact logical window may proceed.
      if (
        fresh.instanceId !== chosen.instanceId ||
        fresh.owner !== OWNER_ID ||
        !this.ownsWindowId(fresh.windowId)
      ) {
        this.log("instance.restore.ownership-changed", {
          instanceId: chosen.instanceId,
          owner: fresh.owner ?? null,
          windowId: fresh.windowId ?? null,
          workspaceKey: fresh.workspaceKey ?? null,
        });
        return null;
      }
      if (fresh.state === INSTANCE_STATE.STOPPED || fresh.state === INSTANCE_STATE.STALE) {
        this.log("instance.restore.record-retired", {
          instanceId: chosen.instanceId,
          state: fresh.state,
        });
        return null;
      }
      // The stable logical window id is the ownership proof. A record from
      // another window is never adoptable, regardless of how its owning
      // extension-host PID probes or how stale its heartbeat is.
      this.assertLifecycleFence(fence, "restore:window-recheck");
      if (
        !canAdopt(fresh, {
          windowId: this.options.windowId,
          legacyWindowId: this.legacyWindowId ?? undefined,
        })
      ) {
        this.log("instance.restore.ownership-changed", {
          instanceId: fresh.instanceId,
          windowId: fresh.windowId ?? null,
          windowProcessId: fresh.windowProcessId ?? null,
          state: fresh.state,
        });
        return null;
      }
      const currentHostPid = this.options.windowProcessId ?? process.pid;
      // A competing Extension Host of this same window may have adopted the
      // record while this one waited for the claim. If the owner changed to a
      // third PID, that other host owns the live instance; refuse to take it.
      if (
        fresh.windowProcessId !== chosen.windowProcessId &&
        fresh.windowProcessId !== currentHostPid
      ) {
        this.log("instance.restore.owner-changed", {
          instanceId: fresh.instanceId,
          chosenOwnerPid: chosen.windowProcessId,
          freshOwnerPid: fresh.windowProcessId,
        });
        return null;
      }
      // A same-window record can be adopted only after its previous Extension
      // Host is gone (or has explicitly handed off as DORMANT). This also prevents
      // two overlapping Extension Hosts from both adopting the same DSH process.
      // The normal reload path needs only the cheap native PID existence check.
      if (fresh.state !== INSTANCE_STATE.DORMANT && fresh.windowProcessId !== currentHostPid) {
        const ownerProbeStartedAt = Date.now();
        const ownerAlive = await this.probeWindowOwner(fresh);
        this.assertLifecycleFence(fence, "restore:owner-liveness");
        this.log("instance.restore.owner-liveness", {
          instanceId: fresh.instanceId,
          ownerPid: fresh.windowProcessId,
          ownerAlive,
          elapsedMs: Date.now() - ownerProbeStartedAt,
        });
        if (ownerAlive !== false) {
          this.log("instance.restore.owner-alive", {
            instanceId: fresh.instanceId,
            ownerPid: fresh.windowProcessId,
            ownerAlive,
            state: fresh.state,
          });
          return null;
        }
      }
      // A STARTING record is a persisted launch intent that never committed; a
      // CLEANUP_PENDING record is a stop/startup cleanup that did not finish. Both
      // are recovered by proving the old service gone before any new start — never
      // by ignoring the record (which would allow a second DSH) or killing an
      // unverified identity.
      if (
        fresh.state === INSTANCE_STATE.STARTING ||
        fresh.state === INSTANCE_STATE.STOPPING ||
        fresh.state === INSTANCE_STATE.CLEANUP_PENDING
      ) {
        this.log("instance.restore.unfinished-start", {
          instanceId: fresh.instanceId,
          state: fresh.state,
        });
        await this.recoverUnfinishedStart(fresh, acquired.claim, fence);
        return null;
      }
      const launchUrl = await this.readLaunchUrl(fresh.instanceId);
      this.assertLifecycleFence(fence, "restore:secret-read");
      if (!launchUrl) {
        this.log("instance.restore.no-secret", { instanceId: fresh.instanceId });
        const stop = await this.stopRecord(fresh, "no-launch-token", {
          heldClaim: acquired.claim,
          lifecycleFence: fence,
        });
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
      const verifyStartedAt = Date.now();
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
      this.assertLifecycleFence(fence, "restore:verify");
      this.log("instance.restore.verify", {
        instanceId: fresh.instanceId,
        elapsedMs: Date.now() - verifyStartedAt,
        ok: verified.ok,
        reason: verified.reason,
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
          this.assertLifecycleFence(fence, "restore:authority-recheck");
          if (authority.status === "none" || authority.status === "foreign") {
            try {
              // Forget the secret first: on failure the record must remain so a
              // later activation can retry instead of leaving an orphan secret.
              if (!claimHeld(acquired.claim)) {
                throw new Error("the per-instance coordination claim was lost");
              }
              this.assertLifecycleFence(fence, "restore:forget-secret");
              await this.forgetLaunchUrl(fresh.instanceId);
              if (!claimHeld(acquired.claim)) {
                throw new Error("the per-instance coordination claim was lost");
              }
              this.assertLifecycleFence(fence, "restore:remove-record");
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
      if (!verified.host) {
        throw new InstanceUnverifiedError(
          "The DSH launch token was not returned by the verified service; refusing to adopt it.",
        );
      }
      const compatibility = dshCompatibility(fresh.dshVersion, { source: "instance-record" });
      if (!compatibility.ok) throw new UnsupportedDshError(compatibility);
      this.log("instance.restored", {
        instanceId: fresh.instanceId,
        authority: chosen.authority,
        reason: verified.reason,
        servicePid: verified.process ? verified.process.pid : null,
      });
      // Persist `running` BEFORE releasing the claim: this is the adoption commit
      // point. The reaper's post-claim read must observe `running`, so an
      // already-adopted instance is never killed from a historical `dormant`.
      if (!claimHeld(acquired.claim)) {
        throw new InstanceUnverifiedError(
          "The per-instance coordination claim was lost before the adoption record could be persisted; refusing to report adoption.",
        );
      }
      this.assertLifecycleFence(fence, "restore:commit");
      if (typeof fresh.lifecycleEpoch === "number" && fresh.lifecycleEpoch > fence.epoch) {
        throw new LifecycleClaimLostError(
          "A newer lifecycle operation superseded the adoption before its commit; refusing to report adoption.",
        );
      }
      const persisted = this.registry.touch(fresh.instanceId, {
        ...(verified.recordPatch ?? {}),
        state: INSTANCE_STATE.RUNNING,
        windowId: this.options.windowId,
        ...this.windowIdentityPatch(),
        windowProcessId: this.options.windowProcessId ?? process.pid,
        authority: verified.host?.authority ?? chosen.authority,
        port: verified.host?.port ?? chosen.port,
        // The VS Code window may have changed its folder set across the reload;
        // keep the adopted DSH identity while recording the current folder facts.
        workspaceKey: this.workspaceKeyValue,
        workspaceFolders: [...this.options.workspaceFolders],
        dshVersion: fresh.dshVersion ?? null,
        lifecycleEpoch: fence.epoch,
      });
      if (!persisted || !claimHeld(acquired.claim)) {
        throw new InstanceUnverifiedError(
          "The per-instance coordination claim was lost (or the adoption record could not be persisted); refusing to report adoption.",
        );
      }
      this.assertLifecycleFence(fence, "restore:adopted");
      this.record = persisted;
      this.ownsHost = true;
      this.authenticatedHostCache = {
        instanceId: fresh.instanceId,
        host: verified.host,
        verifiedAt: Date.now(),
      };
      this.dshVersion = compatibility.dshVersion;
      this.compatibility = compatibility;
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
    // Plugin inventory is not part of Chat readiness. Do not hold up the user's
    // restored Chat on a profile/boot-document inspection; refresh it in the
    // background after the verified instance has already been handed to the view.
    void this.refreshPluginStatuses(true).catch((error: unknown) => {
      this.log("plugins.verify.failed", { error: String(error) });
    });
    return { host: verifiedHost };
  }

  /** A stop that could not act (no claim, no verified identity, ...). */
  private stopLeaveResult(
    record: InstanceRecord | null,
    instanceId: string | null,
    detail: string,
  ): StopResult {
    return {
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
  }

  /** The launcher child stop was deliberately not attempted. */
  private skippedLauncherStop(reason: string): HostStopResult {
    return {
      stopped: false,
      reason,
      pid: this.launchedHost.child?.pid ?? null,
      killRequested: false,
      killOk: null,
      killExitCode: null,
      wrapperExited: false,
      serviceGone: null,
    };
  }

  /**
   * Durably mark every active instance of this window STOPPING.
   *
   * This runs WITHOUT the per-window lifecycle claim, specifically so a Stop can
   * interrupt a Start that currently holds that claim and is waiting before its
   * spawn/commit checkpoint. The per-instance claim still fences the write. A
   * corrupt/unreadable registry is never written through.
   */
  private async signalStopToOwnedRecords(reason: string): Promise<{
    preLaunchIds: string[];
    requiresLifecycleStop: boolean;
    skippedLiveOwnerIds: string[];
  }> {
    const result = {
      preLaunchIds: [] as string[],
      requiresLifecycleStop: false,
      skippedLiveOwnerIds: [] as string[],
    };
    const registryState = this.inspectRegistryForLifecycle();
    if (registryState.blocked.length > 0) {
      this.log("instance.stop.signal-skipped", {
        reason: "registry-untrusted",
        file: registryState.blocked[0]?.file ?? null,
      });
      result.requiresLifecycleStop = true;
      return result;
    }
    const at = new Date(this.now()).toISOString();
    for (const record of registryState.scan.records) {
      if (!record || record.owner !== OWNER_ID || !this.ownsWindowId(record.windowId)) continue;
      if (await this.liveOtherHostOwner(record)) {
        result.skippedLiveOwnerIds.push(record.instanceId);
        this.log("instance.stop.signal-owner-alive", {
          instanceId: record.instanceId,
          reason,
          ownerPid: record.windowProcessId,
          state: record.state,
        });
        continue;
      }
      if (
        record.state !== INSTANCE_STATE.STARTING &&
        record.state !== INSTANCE_STATE.RUNNING &&
        record.state !== INSTANCE_STATE.DORMANT
      ) {
        result.requiresLifecycleStop = true;
        continue;
      }
      if (record.state === INSTANCE_STATE.STARTING) {
        // A pre-spawn Start holds its own per-instance claim throughout profile
        // and plugin initialization. Cancel it through the short launch guard and
        // a durable per-attempt marker instead of waiting up to a 180 s command.
        const guard = await this.acquireLaunchGuard(record.instanceId, this.lifecycleClaimWaitMs());
        if (guard.ok) {
          let preLaunch = false;
          try {
            const fresh = this.registry.read(record.instanceId);
            if (
              fresh.status === "ok" &&
              fresh.record.owner === OWNER_ID &&
              this.ownsWindowId(fresh.record.windowId) &&
              fresh.record.windowProcessId === record.windowProcessId &&
              fresh.record.windowSessionId === record.windowSessionId &&
              fresh.record.launchAttemptId === record.launchAttemptId &&
              fresh.record.lifecycleEpoch === record.lifecycleEpoch &&
              fresh.record.state === INSTANCE_STATE.STARTING &&
              claimHeld(guard.claim)
            ) {
              // The decision file can exist before the spawn callback takes this
              // guard. Preserve cancellation even if the registry replace fails.
              // After a decision a child may exist, so still join the lifecycle
              // claim and verify its identity before declaring the stop complete.
              const beforeDecision = this.isPreLaunchIntent(fresh.record);
              const cancelled =
                (beforeDecision || Boolean(fresh.record.launchAttemptId)) &&
                this.writeCancelRequest(
                  record.instanceId,
                  reason,
                  fresh.record.launchAttemptId,
                  fresh.record.lifecycleEpoch,
                );
              preLaunch = beforeDecision && cancelled;
              if (cancelled && !beforeDecision) {
                this.log("instance.stop.cancel-after-decision", { instanceId: record.instanceId });
              }
              if (preLaunch) {
                result.preLaunchIds.push(record.instanceId);
                this.log("instance.stop.cancel-request", {
                  instanceId: record.instanceId,
                  reason,
                });
                // Best-effort Registry visibility: the durable cancel marker is
                // already authoritative, but persisting STOPPING lets diagnosis
                // and the old Start observe the same lifecycle state.
                const updated = await this.updateRecordUnderClaim(
                  record.instanceId,
                  "instance.stop.signal-failed",
                  (fresh) => {
                    if (fresh.owner !== OWNER_ID || !this.ownsWindowId(fresh.windowId)) return null;
                    if (fresh.state !== INSTANCE_STATE.STARTING) return null;
                    return {
                      ...fresh,
                      state: INSTANCE_STATE.STOPPING,
                      stopRequestedAt: at,
                      stopRequestedReason: reason,
                      heartbeatAt: at,
                    } as InstanceRecord;
                  },
                  {
                    waitMs: Math.min(3_000, this.lifecycleClaimWaitMs()),
                    expectedAttemptId: record.launchAttemptId,
                    expectedLifecycleEpoch: record.lifecycleEpoch,
                  },
                );
                if (updated.saved && updated.record) {
                  if (this.record?.instanceId === record.instanceId) {
                    this.record = updated.record;
                  }
                }
              }
            }
          } finally {
            await releaseInstanceClaim(guard.claim, {
              log: (event, data) => this.log(event, data),
            });
          }
          if (preLaunch) continue;
        }
      }
      result.requiresLifecycleStop = true;
      const updated = await this.updateRecordUnderClaim(
        record.instanceId,
        "instance.stop.signal-failed",
        (fresh) => {
          if (fresh.owner !== OWNER_ID || !this.ownsWindowId(fresh.windowId)) return null;
          if (
            fresh.state !== INSTANCE_STATE.STARTING &&
            fresh.state !== INSTANCE_STATE.RUNNING &&
            fresh.state !== INSTANCE_STATE.DORMANT
          ) {
            return null;
          }
          return {
            ...fresh,
            state: INSTANCE_STATE.STOPPING,
            stopRequestedAt: at,
            stopRequestedReason: reason,
            heartbeatAt: at,
          } as InstanceRecord;
        },
        // The Start may briefly hold this per-instance claim while persisting
        // its intent/identity. Wait as long as the lifecycle operation itself is
        // allowed to run so Stop cannot miss the STARTING record merely because
        // a slow Windows helper release was still completing.
        {
          waitMs: this.lifecycleClaimWaitMs(),
          expectedAttemptId: record.launchAttemptId,
          expectedLifecycleEpoch: record.lifecycleEpoch,
        },
      );
      if (updated.saved && updated.record) {
        if (this.record?.instanceId === record.instanceId) this.record = updated.record;
        this.log("instance.stop.signaled", {
          instanceId: record.instanceId,
          previousState: record.state,
          reason,
        });
      }
    }
    return result;
  }

  /**
   * Stop the DSH host this extension started, if any.
   *
   * The `ChildProcess` handle is the launcher wrapper, so stopping it is not proof
   * that the service is gone (and a restored instance has no handle at all). The
   * record is always re-verified: a proven service is killed, a proven-gone one is
   * cleaned up, and an unverifiable one is left running with its identity intact.
   */
  async stop(reason = "stop-command", options: { gracefulMs?: number } = {}): Promise<StopResult> {
    // Signal cancellation BEFORE waiting for the per-window lifecycle claim. A
    // pre-spawn Start is cancelled through its short launch guard + durable
    // marker so this Stop can return without waiting for a 180 s plugin command;
    // a Start that already persisted its launch decision is marked STOPPING and
    // this Stop then waits for it, ensuring no old Start can spawn after return.
    const signal = await this.signalStopToOwnedRecords(reason);
    if (
      signal.skippedLiveOwnerIds.length > 0 &&
      signal.preLaunchIds.length === 0 &&
      !signal.requiresLifecycleStop
    ) {
      const instanceId = signal.skippedLiveOwnerIds[0] as string;
      this.log("instance.stop.owner-alive", { instanceId, reason });
      return this.stopLeaveResult(this.record, instanceId, "owner-alive");
    }
    if (signal.preLaunchIds.length > 0 && !signal.requiresLifecycleStop) {
      const instanceId = signal.preLaunchIds[0] as string;
      const record = this.registry.get(instanceId);
      this.log("instance.stop.cancelled-before-spawn", { instanceId, reason });
      return {
        instanceId,
        pid: record && Number.isInteger(record.pid) ? record.pid : null,
        action: "cleanup",
        status: "gone",
        reason: "cancelled-before-spawn",
        killed: false,
        cleaned: false,
        exitConfirmed: true,
        killExitCode: null,
      };
    }
    const lifecycle = await this.acquireLifecycleFence(this.lifecycleClaimWaitMs());
    if (!lifecycle.ok) {
      const detail = `claim-${lifecycle.reason}`;
      this.log("instance.stop.lifecycle-claim-blocked", { reason: lifecycle.reason });
      return this.stopLeaveResult(this.record, this.record?.instanceId ?? null, detail);
    }
    try {
      return await this.stopHeld(reason, lifecycle.fence, options);
    } catch (error) {
      if (error instanceof LifecycleClaimLostError) {
        this.log("instance.stop.lifecycle-claim-lost", { reason: error.message });
        return this.stopLeaveResult(
          this.record,
          this.record?.instanceId ?? null,
          "lifecycle-claim-lost",
        );
      }
      throw error;
    } finally {
      await releaseInstanceClaim(lifecycle.fence.claim, {
        log: (event, data) => this.log(event, data),
      });
    }
  }

  private async stopHeld(
    reason: string,
    fence: LifecycleFence,
    options: { gracefulMs?: number } = {},
  ): Promise<StopResult> {
    this.assertLifecycleFence(fence, "stop:begin");
    this.stopping = true;
    try {
      const registryState = this.inspectRegistryForLifecycle();
      if (registryState.blocked.length > 0) {
        this.log("instance.stop.registry-untrusted", {
          file: registryState.blocked[0]?.file ?? null,
          reason: registryState.blocked[0]?.reason ?? null,
        });
        return this.stopLeaveResult(
          this.record,
          this.record?.instanceId ?? null,
          `registry-${registryState.blocked[0]?.kind ?? "unreadable"}`,
        );
      }
      const ownRecords = registryState.scan.records.filter(
        (entry) => entry && entry.owner === OWNER_ID && this.ownsWindowId(entry.windowId),
      );
      const activeRecords = ownRecords.filter(
        (entry) => entry.state !== INSTANCE_STATE.STOPPED && entry.state !== INSTANCE_STATE.STALE,
      );
      this.assertLifecycleFence(fence, "stop:registry-scan");
      let startedRecord: InstanceRecord | null = null;
      if (this.record) {
        // The in-memory handle is authoritative for this Stop target. If its
        // record disappeared (another host cleaned it), do NOT fall back to a
        // different/newer instance that now occupies the same window.
        startedRecord =
          ownRecords.find((entry) => entry.instanceId === this.record?.instanceId) ?? null;
      } else if (activeRecords.length > 0) {
        activeRecords.sort((left, right) =>
          String(right.startedAt ?? "").localeCompare(String(left.startedAt ?? "")),
        );
        startedRecord = activeRecords[0] ?? null;
        if (activeRecords.length > 1) {
          this.log("instance.stop.multiple-owned-records", {
            instanceIds: activeRecords.map((entry) => entry.instanceId),
            selected: startedRecord?.instanceId ?? null,
          });
        }
      }
      if (startedRecord) this.record = startedRecord;
      if (
        typeof options.gracefulMs === "number" &&
        options.gracefulMs > 0 &&
        startedRecord !== null &&
        this.launchedHost.child !== null &&
        this.launchedHost.instanceId === startedRecord.instanceId
      ) {
        // A normal Stop/last-window shutdown asks DSH's own CLI to quiesce first
        // by closing its stdin. Only after that bounded grace does the existing
        // identity-verified force path below run.
        this.log("instance.stop.graceful-requested", {
          instanceId: startedRecord.instanceId,
          gracefulMs: options.gracefulMs,
        });
        const graceful = await this.launchedHost.stop({
          gracefulMs: options.gracefulMs,
          assertClaim: () => this.lifecycleFenceHeld(fence),
        });
        this.log("instance.stop.graceful-result", {
          instanceId: startedRecord.instanceId,
          stopped: graceful.stopped,
          reason: graceful.reason,
          killRequested: graceful.killRequested,
        });
      }
      // 1) The identity-verified record stop runs FIRST. The launcher's raw child
      //    handle is not an ownership proof for the DSH service: stopping it first
      //    (the previous order) killed the process tree before any identity check
      //    had run, so a stop that stopped nothing verified still removed its target.
      // 2) F05: the registry stop and the launcher-child stop share ONE claim. The
      //    claim is never released between them, so no other coordinator can act on
      //    the instance in that window. A missing/lost claim or an unproven service
      //    exit skips the launcher stop entirely (no uncoordinated destructive
      //    action). A successful kill request is not exit proof.
      let stop: StopResult | null = null;
      let liveChildStop: HostStopResult = this.skippedLauncherStop("stop-not-attempted");
      // Coordinate with an unfinished Launch Attempt: Stop must not bypass a
      // start that is still spawning or handing off its process identity. The
      // launch guard is acquired before the per-instance claim (same lock order as
      // the start path) and held until the stop decision has consumed whichever
      // identity that attempt managed to hand off.
      let launchGuardClaim: InstanceClaim | null = null;
      try {
        if (startedRecord !== null && this.hasInFlightLaunchAttempt(startedRecord)) {
          const launchGuard = await this.acquireLaunchGuard(
            startedRecord.instanceId,
            this.lifecycleClaimWaitMs(),
          );
          if (!launchGuard.ok) {
            stop = this.stopLeaveResult(
              startedRecord,
              startedRecord.instanceId,
              `launch-guard-${launchGuard.reason}`,
            );
            liveChildStop = this.skippedLauncherStop("skipped-unverified");
          } else {
            launchGuardClaim = launchGuard.claim;
          }
        }
        if (startedRecord === null) {
          // Launcher-only path (no persisted record: startup-failure cleanup, or
          // the host had no record). Preserved: the launcher child is the only
          // cleanup context. `stopped` already means wrapper exited AND no listener
          // serves the launch authority, i.e. the exit is confirmed.
          this.assertLifecycleFence(fence, "stop:launcher-only");
          liveChildStop = await this.launchedHost.stop({
            assertClaim: () => this.lifecycleFenceHeld(fence),
          });
        } else if (stop === null) {
          const reconciled = await this.persistReconciledRecord(
            startedRecord,
            "instance.stop.identity-save-failed",
            { lifecycleFence: fence },
          );
          this.assertLifecycleFence(fence, "stop:reconcile");
          if (reconciled.saved) this.record = reconciled.record;
          const target = reconciled.record;
          const acquired = await this.acquireClaim(target.instanceId);
          if (!acquired.ok) {
            this.log("instance.stop.claim-blocked", {
              instanceId: target.instanceId,
              intent: "command",
              reason: acquired.reason,
            });
            stop = this.stopLeaveResult(target, target.instanceId, `claim-${acquired.reason}`);
            liveChildStop = this.skippedLauncherStop("skipped-unverified");
            this.log("instance.stop.child-skipped", {
              instanceId: target.instanceId,
              action: stop.action,
              reason: stop.reason,
            });
          } else {
            try {
              stop = await this.stopRecord(target, reason, {
                heldClaim: acquired.claim,
                lifecycleFence: fence,
              });
              liveChildStop = this.skippedLauncherStop("skipped-unverified");
              // Only a proven service exit authorises touching the launcher
              // wrapper. The claim must still be held: if it was lost mid-stop,
              // another coordinator may own this instance and the wrapper is not
              // ours to kill.
              if (stop.exitConfirmed === true && claimHeld(acquired.claim)) {
                this.assertLifecycleFence(fence, "stop:launcher-fence");
                // Re-read ownership under the same held claim as defense in
                // depth: the launcher wrapper is only cleaned for the instance
                // this window already stopped. Its own instance id must match the
                // record when a launcher context exists; PID/creation-time
                // identity is still checked by DshHostProcess.stop().
                const freshRead = this.registry.read(target.instanceId);
                // A corrupt/unreadable record is not proof that the owner changed;
                // fail closed and skip the launcher kill.
                const sameOwner =
                  freshRead.status === "missing" ||
                  (freshRead.status === "ok" &&
                    freshRead.record.instanceId === target.instanceId &&
                    freshRead.record.owner === OWNER_ID &&
                    this.ownsWindowId(freshRead.record.windowId));
                const launcherMatches = this.launchedHost.instanceId === target.instanceId;
                if (sameOwner && launcherMatches && claimHeld(acquired.claim)) {
                  this.assertLifecycleFence(fence, "stop:launcher-stop");
                  liveChildStop = await this.launchedHost.stop({
                    assertClaim: () => claimHeld(acquired.claim) && this.lifecycleFenceHeld(fence),
                  });
                } else {
                  this.log("instance.stop.child-skipped", {
                    instanceId: target.instanceId,
                    action: stop.action,
                    reason: sameOwner ? "launcher-instance-mismatch" : "record-owner-changed",
                  });
                }
              } else {
                this.log("instance.stop.child-skipped", {
                  instanceId: target.instanceId,
                  action: stop.action,
                  reason: stop.exitConfirmed === true ? "claim-lost" : stop.reason,
                });
              }
            } finally {
              await releaseInstanceClaim(acquired.claim, {
                log: (event, data) => this.log(event, data),
              });
            }
          }
        }
      } finally {
        if (launchGuardClaim) {
          await releaseInstanceClaim(launchGuardClaim, {
            log: (event, data) => this.log(event, data),
          });
        }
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
          const metadata = await this.completeMetadataCleanup(
            currentRecord.instanceId,
            undefined,
            fence,
          );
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
            undefined,
            fence,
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
    // Concurrent Restart invocations observe the same pre-restart generation.
    // Only the first one performs Stop -> Start; the others, after waiting on the
    // lifecycle claim, see the incremented generation and attach to the result
    // instead of replacing the fresh instance again.
    const observedGeneration = this.readRestartGeneration();
    // Restart is ONE coordinated lifecycle operation. The per-window claim is
    // held across the stop, the exit proof, the metadata cleanup and the new
    // Start, so a concurrent Start/Stop/Restart cannot enter between phases.
    const lifecycle = await this.acquireLifecycleFence(this.lifecycleClaimWaitMs());
    if (!lifecycle.ok) {
      throw new InstanceUnverifiedError(
        `Another managed DSH lifecycle operation still owns this window (${lifecycle.reason}); refusing to restart.`,
      );
    }
    try {
      if (this.readRestartGeneration() !== observedGeneration) {
        this.log("instance.restart.coalesced", { observedGeneration });
        return await this.ensureInstanceHeld(lifecycle.fence);
      }
      await this.signalStopToOwnedRecords("restart");
      this.assertLifecycleFence(lifecycle.fence, "restart:signal");
      const hadRecord = this.record !== null;
      const hadLauncherContext = this.launchedHost.retainsContext;
      const stop = await this.stopHeld("restart", lifecycle.fence);
      const hadInstance = hadRecord || hadLauncherContext || stop.instanceId !== null;
      const stopped =
        stop.instanceId !== null
          ? stop.exitConfirmed === true && stop.cleaned === true
          : stop.exitConfirmed === true;
      if (hadInstance && !stopped) {
        // The old instance was not proven stopped; starting another one would be the
        // silent duplicate this design forbids. Keep the record and report the refusal.
        const detail =
          stop.exitConfirmed === true && stop.instanceId !== null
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
      const host = await this.ensureInstanceHeld(lifecycle.fence);
      this.writeRestartGeneration(observedGeneration + 1);
      return host;
    } finally {
      await releaseInstanceClaim(lifecycle.fence.claim, {
        log: (event, data) => this.log(event, data),
      });
    }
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
      /** Already-held claim when this stop runs inside an outer critical section. */
      heldClaim?: InstanceClaim;
      lifecycleFence?: LifecycleFence;
      /**
       * The caller is the launch attempt's own cleanup and can no longer spawn,
       * so it already owns the launch-attempt coordination critical section even
       * without holding the launch guard.
       */
      launchGuardCoordinated?: boolean;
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
      const result = this.stopLeaveResult(record, instanceId, detail);
      this.log("instance.stop.leave", { intent, ...result });
      return result;
    };
    if (!instanceId) return leave("no-record");
    const fence = options.lifecycleFence;
    this.assertLifecycleFence(fence, "stop-record:begin");
    // When this stop owns the per-instance claim itself, first take the launch
    // guard of an unfinished Launch Attempt (same lock order as the start path).
    // A heldClaim caller (stopHeld / restore recovery) already coordinated with
    // the guard before acquiring its claim.
    let launchGuardClaim: InstanceClaim | null = null;
    if (
      !options.heldClaim &&
      !options.launchGuardCoordinated &&
      this.hasInFlightLaunchAttempt(record)
    ) {
      const launchGuard = await this.acquireLaunchGuard(instanceId, this.lifecycleClaimWaitMs());
      this.assertLifecycleFence(fence, "stop-record:launch-guard");
      if (!launchGuard.ok) {
        this.log("instance.stop.launch-guard-blocked", {
          instanceId,
          intent,
          reason: launchGuard.reason,
        });
        return leave(`launch-guard-${launchGuard.reason}`);
      }
      launchGuardClaim = launchGuard.claim;
    }
    try {
      const acquired = await this.acquireClaim(instanceId, options.claimWaitMs, options.heldClaim);
      if (!acquired.ok) {
        this.log("instance.stop.claim-blocked", { instanceId, intent, reason: acquired.reason });
        return leave(`claim-${acquired.reason}`);
      }
      try {
        this.assertLifecycleFence(fence, "stop-record:claim");
        if (!claimHeld(acquired.claim)) {
          this.log("instance.stop.claim-lost", { instanceId, intent });
          return leave("claim-lost");
        }
        // Authoritative fresh read under the claim: the caller's snapshot may be stale
        // (adoption may have persisted `running` while this stop waited).
        const freshRead = this.registry.read(instanceId);
        if (freshRead.status === "corrupt" || freshRead.status === "unreadable") {
          this.log("instance.stop.record-untrusted", {
            instanceId,
            intent,
            record: freshRead.corruption.file,
            reason: freshRead.corruption.reason,
          });
          return leave(freshRead.status === "corrupt" ? "record-corrupt" : "record-unreadable");
        }
        if (freshRead.status === "missing") {
          this.log("instance.stop.record-gone", { instanceId, intent });
          // Only a path that proved the service gone removes a record; forget the
          // token that belonged to it now that no identity is left.
          try {
            this.assertLifecycleFence(fence, "stop-record:forget-missing-secret");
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
        const fresh = freshRead.record;
        if (await this.liveOtherHostOwner(fresh)) {
          this.assertLifecycleFence(fence, "stop-record:owner-liveness");
          this.log("instance.stop.owner-alive", {
            instanceId,
            intent,
            ownerPid: fresh.windowProcessId,
            state: fresh.state,
          });
          return leave("owner-alive");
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
        let target = await this.resolveStopTarget(fresh);
        if (target.blocked && missingServiceIdentity(fresh)) {
          // An unfinished launch may have created an OS child whose identity did not
          // reach the record yet. Recover it from live OS facts (authority listener /
          // POSIX launcher identity / unique instance-directory process scan) before
          // concluding the stop must leave. The recovered identity is still verified
          // by the normal stop policy before any kill.
          const recovered = await this.recoverLaunchAttemptTarget(fresh);
          this.assertLifecycleFence(fence, "stop-record:recover-launch-identity");
          if (recovered.record) {
            const resolved = await this.resolveStopTarget(recovered.record);
            target = resolved.blocked ? { blocked: resolved.blocked } : resolved;
          } else if (recovered.blocked) {
            target = { blocked: recovered.blocked };
          }
        }
        this.assertLifecycleFence(fence, "stop-record:resolve-target");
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
          if (!claimHeld(acquired.claim)) {
            cleaned = false;
            this.log("instance.stop.claim-lost", { instanceId, intent });
          } else {
            try {
              this.assertLifecycleFence(fence, "stop-record:cleanup-secret");
              await this.forgetLaunchUrl(target.record.instanceId);
              if (!claimHeld(acquired.claim)) {
                throw new Error("the per-instance coordination claim was lost");
              }
              this.assertLifecycleFence(fence, "stop-record:cleanup-record");
              this.removeRecordChecked(target.record.instanceId);
              this.removeCancelRequest(target.record.instanceId);
            } catch (error) {
              cleaned = false;
              this.log("instance.stop.metadata-cleanup-failed", {
                instanceId: target.record.instanceId,
                error: String(error),
              });
            }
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
              // The cleanup-only path already holds the per-instance claim. Passing
              // it explicitly re-enters that critical section instead of waiting on
              // the same Windows mutex/lease until it deadlocks or times out.
              acquired.claim,
              fence,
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
          killTree: (pid) => {
            this.assertLifecycleFence(fence, "stop-record:kill");
            return this.options.killProcess ? this.options.killProcess(pid) : killProcessTree(pid);
          },
          removeRecord: (entry) => {
            this.assertLifecycleFence(fence, "stop-record:remove-record");
            if (!claimHeld(acquired.claim)) {
              throw new Error("the per-instance coordination claim was lost");
            }
            this.removeRecordChecked(entry.instanceId);
          },
          forgetSecret: (id) => {
            this.assertLifecycleFence(fence, "stop-record:forget-secret");
            if (!claimHeld(acquired.claim)) {
              throw new Error("the per-instance coordination claim was lost");
            }
            return this.forgetLaunchUrl(id);
          },
          markStale: (entry, decision) => {
            // Fencing: never persist a coordinator update after the claim was lost.
            if (!claimHeld(acquired.claim)) return undefined;
            if (!this.lifecycleFenceHeldOrNoFence(fence)) return undefined;
            return this.registry.touch(entry.instanceId, {
              state: INSTANCE_STATE.STALE,
              staleReason: decision.reason,
              staleAt: new Date(this.now()).toISOString(),
              ...(fence ? { lifecycleEpoch: fence.epoch } : {}),
            });
          },
          // UNKNOWN is never GONE: persist cleanup-pending and keep the identity and
          // the launch token so a later verified stop or adoption can still recover.
          markCleanupPending: (entry, decision) => {
            if (!claimHeld(acquired.claim)) return undefined;
            if (!this.lifecycleFenceHeldOrNoFence(fence)) return undefined;
            return this.registry.touch(entry.instanceId, {
              state: INSTANCE_STATE.CLEANUP_PENDING,
              cleanupReason: decision.reason,
              cleanupAt: new Date(this.now()).toISOString(),
              lastStopAttempt: {
                at: new Date(this.now()).toISOString(),
                action: decision.action,
                status: decision.status,
                reason: decision.reason,
              },
              ...(fence ? { lifecycleEpoch: fence.epoch } : {}),
            });
          },
          // Fencing: a stop may only proceed while this host still owns the claim.
          assertClaim: () => claimHeld(acquired.claim) && this.lifecycleFenceHeldOrNoFence(fence),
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
        await releaseInstanceClaim(acquired.claim, {
          log: (event, data) => this.log(event, data),
        });
      }
    } finally {
      if (launchGuardClaim) {
        await releaseInstanceClaim(launchGuardClaim, {
          log: (event, data) => this.log(event, data),
        });
      }
    }
  }

  /**
   * Recover the service identity of a launch attempt from live OS facts when the
   * persisted record still has no complete identity but a durable launch decision
   * proves an OS child may exist.
   *
   * Recovery order:
   *  1. a known launch authority: a listener whose command line embeds this
   *     instance's unique directory is the service;
   *  2. a directory process scan: every candidate is re-probed and identity-checked
   *     before use; an ambiguous or unreadable scan fails closed.
   *
   * The recovered record is used only as a stop target. Nothing is killed on the
   * strength of the scan alone: the normal verified-stop policy re-probes the
   * resulting identity before any destructive step.
   */
  private async recoverLaunchAttemptTarget(
    record: InstanceRecord,
  ): Promise<{ record?: InstanceRecord; blocked?: string }> {
    if (!this.hasLaunchDecision(record.instanceId)) {
      return { blocked: "record-identity-incomplete" };
    }
    const instanceDirectory =
      typeof record.instanceDirectory === "string" && record.instanceDirectory !== ""
        ? record.instanceDirectory
        : null;
    if (!instanceDirectory) return { blocked: "record-identity-incomplete:instanceDirectory" };

    if (Number(record.port) > 0) {
      const authority = await inspectAuthority(record, {
        probeListener: this.probeListener,
        platform: this.platform,
      });
      if (authority.status === "unknown") return { blocked: "listener-unknown" };
      if (authority.status === "foreign") return { blocked: "authority-foreign" };
      if (authority.status === "match" && authority.process) {
        return {
          record: {
            ...record,
            ...serviceRecordFields(authority.process, {
              port: record.port,
              authority: record.authority ?? `127.0.0.1:${record.port}`,
              instanceDirectory,
            }),
          } as InstanceRecord,
        };
      }
    }

    let candidates: ProcessFacts[] | ProbeFailed;
    try {
      candidates = await this.findProcessesByDirectory(instanceDirectory);
    } catch {
      return { blocked: "launch-identity-probe-failed" };
    }
    if (isProbeFailed(candidates)) return { blocked: "launch-identity-probe-failed" };
    const verified: ProcessFacts[] = [];
    for (const candidate of candidates) {
      if (!candidate || typeof candidate.pid !== "number" || candidate.pid <= 0) continue;
      if (
        typeof candidate.commandLine !== "string" ||
        candidate.commandLine === "" ||
        !commandLineMentionsPath(candidate.commandLine, instanceDirectory)
      ) {
        continue;
      }
      const identity = await probeRecordIdentity(
        {
          schema: RECORD_SCHEMA,
          pid: candidate.pid,
          processCreationTime: candidate.creationTime,
          executablePath: candidate.executablePath,
          serviceCommandLine: candidate.commandLine,
          instanceDirectory,
        } as InstanceRecord,
        {
          probeProcess: this.probeProcess,
          platform: this.platform,
          requireFullIdentity: true,
        },
      );
      if (identity.status === PROCESS_IDENTITY.UNKNOWN) {
        // A failed re-probe is UNKNOWN, not evidence that the candidate is gone.
        return { blocked: "launch-identity-probe-failed" };
      }
      if (identity.status === PROCESS_IDENTITY.VERIFIED) {
        verified.push({
          pid: candidate.pid,
          creationTime: candidate.creationTime,
          executablePath: candidate.executablePath,
          commandLine: candidate.commandLine,
        });
      }
    }
    // On Windows the launcher is the cmd.exe wrapper, not the service: exclude the
    // wrapper PID so the verified service is the kill target. On POSIX the spawned
    // launcher *is* the service, so its PID is the right candidate.
    let serviceCandidates =
      this.platform === "win32"
        ? verified.filter((candidate) => candidate.pid !== Number(record.launcherPid ?? 0))
        : verified;
    if (serviceCandidates.length > 1 && this.platform === "win32") {
      const nonWrapper = serviceCandidates.filter(
        (candidate) => !/^(?:cmd|powershell)\.exe$/iu.test(path.basename(candidate.executablePath)),
      );
      if (nonWrapper.length > 0) serviceCandidates = nonWrapper;
    }
    if (serviceCandidates.length === 0) {
      return { blocked: "launch-identity-unresolved" };
    }
    if (serviceCandidates.length > 1) {
      return { blocked: "launch-identity-ambiguous" };
    }
    const service = serviceCandidates[0] as ProcessFacts;
    return {
      record: {
        ...record,
        pid: service.pid,
        processCreationTime: service.creationTime,
        executablePath: service.executablePath,
        serviceCommandLine: service.commandLine ?? null,
        service: null,
      } as InstanceRecord,
    };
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
  async reapStaleInstances(heldFence?: LifecycleFence): Promise<void> {
    let fence = heldFence;
    if (!fence) {
      const lifecycle = await this.acquireLifecycleFence(this.lifecycleClaimWaitMs());
      if (!lifecycle.ok) {
        this.log("instance.stale.lifecycle-claim-blocked", { reason: lifecycle.reason });
        return;
      }
      fence = lifecycle.fence;
      try {
        await this.reapStaleInstances(fence);
      } finally {
        await releaseInstanceClaim(fence.claim, {
          log: (event, data) => this.log(event, data),
        });
      }
      return;
    }
    this.assertLifecycleFence(fence, "reap:begin");
    const registryState = this.inspectRegistryForLifecycle();
    if (registryState.blocked.length > 0) {
      this.log("instance.stale.registry-untrusted", {
        file: registryState.blocked[0]?.file ?? null,
        reason: registryState.blocked[0]?.reason ?? null,
      });
      return;
    }
    await this.cleanupStoppedInstances(fence);
    for (const record of registryState.scan.records) {
      if (!record || (this.record && record.instanceId === this.record.instanceId)) continue;
      if (await this.liveOtherHostOwner(record)) {
        this.log("instance.stale.owner-alive", {
          instanceId: record.instanceId,
          ownerPid: record.windowProcessId,
          state: record.state,
        });
        continue;
      }
      let windowAlive: boolean | null = null;
      if (!this.ownsWindowId(record.windowId) && Number.isInteger(record.windowProcessId)) {
        windowAlive = await this.probeAlive(record.windowProcessId);
        this.assertLifecycleFence(fence, "reap:window-liveness");
      }
      const decision = janitorDecision(record, {
        windowId: this.options.windowId,
        legacyWindowId: this.legacyWindowId ?? undefined,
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
      await this.stopRecord(record, "stale-heartbeat", {
        intent: "janitor",
        windowAlive,
        lifecycleFence: fence,
      });
    }
  }

  /**
   * Delete `stopped` tombstones (and their launch tokens) left by the detached
   * reaper, once the tombstoned service is re-proven gone. Runs under the claim, so
   * it can never race a still-running reaper for the same instance.
   */
  async cleanupStoppedInstances(heldFence?: LifecycleFence): Promise<void> {
    let fence = heldFence;
    if (!fence) {
      const lifecycle = await this.acquireLifecycleFence(this.lifecycleClaimWaitMs());
      if (!lifecycle.ok) {
        this.log("instance.cleanup.lifecycle-claim-blocked", { reason: lifecycle.reason });
        return;
      }
      fence = lifecycle.fence;
      try {
        await this.cleanupStoppedInstances(fence);
      } finally {
        await releaseInstanceClaim(fence.claim, {
          log: (event, data) => this.log(event, data),
        });
      }
      return;
    }
    this.assertLifecycleFence(fence, "cleanup-tombstones:begin");
    const registryState = this.inspectRegistryForLifecycle();
    if (registryState.blocked.length > 0) {
      this.log("instance.cleanup.registry-untrusted", {
        file: registryState.blocked[0]?.file ?? null,
        reason: registryState.blocked[0]?.reason ?? null,
      });
      return;
    }
    for (const record of registryState.scan.records) {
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
        this.assertLifecycleFence(fence, "cleanup-tombstones:claim");
        const fresh = this.registry.get(record.instanceId);
        if (!fresh || fresh.state !== INSTANCE_STATE.STOPPED) continue;
        const result = await cleanupStoppedRecord(fresh, {
          probeProcess: this.probeProcess,
          platform: this.platform,
          removeRecord: (entry) => {
            this.assertLifecycleFence(fence, "cleanup-tombstones:remove-record");
            if (!claimHeld(acquired.claim)) {
              throw new Error("the per-instance coordination claim was lost");
            }
            this.removeRecordChecked(entry.instanceId);
          },
          forgetSecret: (instanceId) => {
            this.assertLifecycleFence(fence, "cleanup-tombstones:forget-secret");
            if (!claimHeld(acquired.claim)) {
              throw new Error("the per-instance coordination claim was lost");
            }
            return this.forgetLaunchUrl(instanceId);
          },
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
    if (this.staleReapTimer) {
      clearTimeout(this.staleReapTimer);
      this.staleReapTimer = null;
    }
    this.stopHeartbeat();
    const stopOnExit = this.options.getStopOnExit?.() !== false;
    // Fast path: an instance this host already owns is marked dormant and gets its
    // reaper before awaiting anything (extension shutdown is not awaited by VS Code).
    const retired = await this.retireRecord(stopOnExit);
    if (!retired) {
      // No coordinated transition was possible; keep the complete in-memory
      // identity so nothing claims this instance was cleaned up or released.
      this.log("instance.dispose.context-retained", {
        instanceId: this.record?.instanceId ?? null,
      });
      return;
    }
    this.record = null;
    this.hostInfo = null;
    this.ownsHost = false;
  }

  /** Mark the currently owned record dormant and spawn its detached reaper. */
  private async retireRecord(stopOnExit: boolean): Promise<boolean> {
    const record = this.record;
    if (!record) return true;
    const instanceId = record.instanceId;
    // Marking dormant under the cross-process claim keeps a concurrently waiting
    // reaper from deciding on a half-written transition. Shutdown must not block
    // for long, so the wait is bounded; without the claim no uncoordinated write
    // (and no reaper) is started.
    const acquired = await this.acquireClaim(instanceId, 3_000);
    if (!acquired.ok) {
      this.log("instance.dormant.claim-blocked", { instanceId, reason: acquired.reason });
      return false;
    }
    let reaperNeeded = false;
    let retired = true;
    try {
      if (!claimHeld(acquired.claim)) {
        this.log("instance.dormant.claim-lost", { instanceId });
        return false;
      }
      const freshRead = this.registry.read(instanceId);
      if (freshRead.status === "corrupt" || freshRead.status === "unreadable") {
        this.log("instance.dormant.record-untrusted", {
          instanceId,
          record: freshRead.corruption.file,
          reason: freshRead.corruption.reason,
        });
        return false;
      }
      if (freshRead.status === "missing") {
        this.log("instance.dormant.record-gone", { instanceId });
        return true;
      }
      const fresh = freshRead.record;
      const expectedWindowProcessId = this.options.windowProcessId ?? process.pid;
      // F5: a new Extension Host may have adopted this instance while this old
      // host was waiting for the claim. Re-read under the claim and only retire
      // the record if it still belongs to this exact host/window generation.
      // Otherwise an old Dispose would rewrite the new owner's RUNNING record to
      // DORMANT and could spawn a reaper that stops the new host's live instance.
      if (
        fresh.instanceId !== instanceId ||
        fresh.owner !== OWNER_ID ||
        !this.ownsWindowId(fresh.windowId) ||
        fresh.windowProcessId !== expectedWindowProcessId ||
        (fresh.state !== INSTANCE_STATE.RUNNING && fresh.state !== INSTANCE_STATE.DORMANT)
      ) {
        this.log("instance.dormant.ownership-changed", {
          instanceId,
          owner: fresh.owner ?? null,
          windowId: fresh.windowId ?? null,
          windowProcessId: fresh.windowProcessId ?? null,
          state: fresh.state,
        });
        return false;
      }
      const dormant = this.registry.touch(instanceId, { state: INSTANCE_STATE.DORMANT });
      if (!dormant) {
        this.log("instance.dormant.record-gone", { instanceId });
        return false;
      }
      if (stopOnExit) {
        reaperNeeded = true;
      } else {
        try {
          await this.forgetLaunchUrl(instanceId);
          if (!claimHeld(acquired.claim)) {
            throw new Error("the per-instance coordination claim was lost");
          }
          this.removeRecordChecked(instanceId);
          this.log("instance.left-running", { instanceId, pid: record.pid });
        } catch (error) {
          // Keep the record when the cleanup failed so the unreachable secret/token
          // can be retried instead of being silently orphaned.
          retired = false;
          this.log("instance.left-running.cleanup-failed", {
            instanceId,
            error: String(error),
          });
        }
      }
    } finally {
      await releaseInstanceClaim(acquired.claim, { log: (event, data) => this.log(event, data) });
    }
    if (reaperNeeded) {
      spawnReaper({
        registryDirectory: this.registry.directory,
        instanceId,
        script: this.options.reaperScriptPath?.("reaper-worker.js"),
        graceSeconds: this.options.reaperGraceSeconds,
        log: (event, data) => this.log(event, data),
        platform: this.platform,
        spawnProcess: this.options.spawnProcess,
      });
    }
    return retired;
  }

  // ---------------------------------------------------------------- heartbeat

  private startHeartbeat(): void {
    this.stopHeartbeat();
    this.heartbeatTimer = setInterval(() => {
      if (this.heartbeatInFlight) return;
      this.heartbeatInFlight = true;
      void this.heartbeatOnce()
        .catch((error: unknown) => this.log("instance.heartbeat.failed", { error: String(error) }))
        .finally(() => {
          this.heartbeatInFlight = false;
        });
    }, HEARTBEAT_INTERVAL_MS);
    // Do not keep the Extension Host alive for a heartbeat.
    this.heartbeatTimer.unref?.();
  }

  /**
   * Refresh one heartbeat under the per-instance claim.
   *
   * The fresh read decides: a record that another coordinator moved out of
   * `running` (cleanup/stopped) or another window adopted is never written back.
   */
  private async heartbeatOnce(): Promise<void> {
    const record = this.record;
    if (!record || this.stopping) return;
    const instanceId = record.instanceId;
    const windowProcessId = this.options.windowProcessId ?? process.pid;
    const at = new Date(this.now()).toISOString();
    const expectedLifecycleEpoch =
      typeof record.lifecycleEpoch === "number" ? record.lifecycleEpoch : undefined;
    const expectedAttemptId =
      typeof record.launchAttemptId === "string" ? record.launchAttemptId : undefined;
    const updated = await this.updateRecordUnderClaim(
      instanceId,
      "instance.heartbeat.record-update-failed",
      (fresh) => {
        if (fresh.state !== INSTANCE_STATE.RUNNING) return null;
        if (!this.ownsWindowId(fresh.windowId)) return null;
        if (fresh.windowProcessId !== windowProcessId) return null;
        return { ...fresh, heartbeatAt: at } as InstanceRecord;
      },
      {
        waitMs: 1_000,
        ...(expectedLifecycleEpoch !== undefined ? { expectedLifecycleEpoch } : {}),
        ...(expectedAttemptId !== undefined ? { expectedAttemptId } : {}),
      },
    );
    if (updated.saved && updated.record && this.record?.instanceId === instanceId) {
      this.record = updated.record;
    }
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
      const expectedLifecycleEpoch =
        typeof recordAtExit.lifecycleEpoch === "number" ? recordAtExit.lifecycleEpoch : undefined;
      const expectedAttemptId =
        typeof recordAtExit.launchAttemptId === "string" ? recordAtExit.launchAttemptId : undefined;
      await this.updateRecordUnderClaim(
        recordAtExit.instanceId,
        "instance.exit.record-update-failed",
        (fresh) => {
          // Never touch a record another coordinator already retired or another
          // window adopted.
          if (
            fresh.state !== INSTANCE_STATE.RUNNING &&
            fresh.state !== INSTANCE_STATE.DORMANT &&
            fresh.state !== INSTANCE_STATE.STARTING
          ) {
            return null;
          }
          if (!this.ownsWindowId(fresh.windowId)) return null;
          if (fresh.windowProcessId !== (this.options.windowProcessId ?? process.pid)) return null;
          return {
            ...fresh,
            state: INSTANCE_STATE.EXITED,
            exitCode: code,
            exitSignal: signal ?? null,
            heartbeatAt: new Date(this.now()).toISOString(),
          } as InstanceRecord;
        },
        {
          ...(expectedLifecycleEpoch !== undefined ? { expectedLifecycleEpoch } : {}),
          ...(expectedAttemptId !== undefined ? { expectedAttemptId } : {}),
        },
      );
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
    this.dshVersion = this.options.probeDshVersion
      ? await this.options.probeDshVersion(launcher)
      : await detectDshVersion(launcher, {
          spawnProcess: this.options.spawnProcess,
          log: (event, data) => this.log(event, data),
          platform: this.platform,
        });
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
  /** Return the just-adopted instance without repeating the lifecycle lock and
   * process probe in the same activation turn. The launch token has already been
   * redeemed and the authenticated host is cached for this short hand-off window. */
  getRecentlyAuthenticatedInstance(): ManagerHostInfo | null {
    const record = this.record;
    const host = this.hostInfo;
    const cached = this.authenticatedHostCache;
    if (
      !record ||
      !host ||
      !this.ownsHost ||
      !cached ||
      cached.instanceId !== record.instanceId ||
      cached.host.authority !== host.authority ||
      Date.now() - cached.verifiedAt > DshInstanceManager.AUTHENTICATED_HOST_CACHE_MS
    ) {
      return null;
    }
    return { ...host, started: false };
  }

  async authenticate(): Promise<RedeemedHost | null> {
    const record = this.record;
    if (!record) return null;
    const cached = this.authenticatedHostCache;
    if (
      this.ownsHost &&
      cached?.instanceId === record.instanceId &&
      cached.host.authority === (record.authority ?? `127.0.0.1:${record.port}`) &&
      Date.now() - cached.verifiedAt <= DshInstanceManager.AUTHENTICATED_HOST_CACHE_MS
    ) {
      return cached.host;
    }
    const launchUrl = await this.readLaunchUrl(record.instanceId);
    if (!launchUrl) return null;
    const authority = record.authority ?? `127.0.0.1:${record.port}`;
    const host = await this.redeemAndValidate(launchUrl, authority);
    if (host) {
      this.authenticatedHostCache = { instanceId: record.instanceId, host, verifiedAt: Date.now() };
    }
    return host;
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
   * DSH environment. Reserved placeholder definitions remain non-installable; real
   * bundles such as `ca-mode` use the same native lifecycle. The `restartRequired`
   * answer is honest: DSH loads bundles at page boot, so a changed selection only
   * changes what the running page loaded after a restart.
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

  /**
   * Stable claim id for the "one controlled instance per VS Code window" slot.
   *
   * Per-instance claims cannot serialise two concurrent Starts because they
   * generate different instance ids; this slot claim is the cross-process
   * mutex/lease that makes concurrent Start, Stop, Restart and adoption of the
   * same window contend with each other.
   */
  private lifecycleSlotId(): string {
    const digest = createHash("sha256")
      // Namespace by the extension's global storage too: a kernel mutex name is
      // machine-global, while tests/installations can reuse a window id in a
      // different storage/profile. The same window reload keeps the same storage
      // path, so reload/new-host coordination is preserved.
      .update(
        `window:${this.options.windowId}\nstorage:${path.resolve(this.options.globalStoragePath)}`,
      )
      .digest("hex")
      .slice(0, 32);
    return `window-${digest}`;
  }

  private restartMarkerFile(): string {
    // Deliberately NOT under the registry's `*.json` namespace: the registry
    // treats every `*.json` file as an instance record and would diagnose this
    // coordination marker as corrupt.
    return path.join(this.options.globalStoragePath, `.dsh-restart-${this.lifecycleSlotId()}`);
  }

  /** Last completed restart generation for this window (0 when none). */
  private readRestartGeneration(): number {
    try {
      const parsed = JSON.parse(fs.readFileSync(this.restartMarkerFile(), "utf8")) as {
        generation?: unknown;
      };
      return typeof parsed.generation === "number" && Number.isInteger(parsed.generation)
        ? parsed.generation
        : 0;
    } catch (error) {
      if ((error as { code?: unknown } | null)?.code !== "ENOENT") {
        this.log("instance.restart.generation-unreadable", { error: String(error) });
      }
      return 0;
    }
  }

  private writeRestartGeneration(generation: number): void {
    try {
      fs.mkdirSync(this.registry.directory, { recursive: true });
      const file = this.restartMarkerFile();
      const temporary = `${file}.${process.pid}.tmp`;
      fs.writeFileSync(
        temporary,
        `${JSON.stringify({ generation, at: new Date(this.now()).toISOString() })}\n`,
        "utf8",
      );
      fs.renameSync(temporary, file);
    } catch (error) {
      // Coalescing metadata is advisory; never lose the restart result over it.
      this.log("instance.restart.generation-save-failed", { error: String(error) });
    }
  }

  private async acquireLifecycleClaim(
    waitMs?: number,
    nestedIn?: InstanceClaim,
  ): Promise<Awaited<ReturnType<typeof acquireInstanceClaim>>> {
    return this.acquireClaim(this.lifecycleSlotId(), waitMs, nestedIn, {
      protectLiveHolder: true,
    });
  }

  /** Path of the durable per-window lifecycle fencing token. */
  private lifecycleMarkerFile(): string {
    return path.join(
      this.options.globalStoragePath,
      `.dsh-lifecycle-${this.lifecycleSlotId()}.json`,
    );
  }

  /** Read the current fencing epoch; -1 means it exists but cannot be trusted. */
  private readLifecycleEpoch(): number {
    try {
      const parsed = JSON.parse(fs.readFileSync(this.lifecycleMarkerFile(), "utf8")) as {
        epoch?: unknown;
      };
      return typeof parsed.epoch === "number" &&
        Number.isSafeInteger(parsed.epoch) &&
        parsed.epoch >= 0
        ? parsed.epoch
        : -1;
    } catch (error) {
      if ((error as { code?: unknown } | null)?.code === "ENOENT") return 0;
      return -1;
    }
  }

  private writeLifecycleEpoch(epoch: number): void {
    fs.mkdirSync(this.options.globalStoragePath, { recursive: true });
    const file = this.lifecycleMarkerFile();
    const temporary = `${file}.${process.pid}.${Date.now().toString(36)}.tmp`;
    fs.writeFileSync(
      temporary,
      `${JSON.stringify({ epoch, at: new Date(this.now()).toISOString() })}\n`,
      "utf8",
    );
    fs.renameSync(temporary, file);
  }

  /**
   * Acquire the per-window lifecycle claim and publish a strictly newer durable
   * epoch under it. The claim is only released by the caller's finally; a failure
   * to publish the epoch refuses the operation rather than running unfenced.
   */
  private async acquireLifecycleFence(waitMs?: number): Promise<
    | { ok: true; fence: LifecycleFence }
    | {
        ok: false;
        reason:
          | "claim-busy"
          | "claim-unknown"
          | "claim-unavailable"
          | "claim-io-error"
          | "no-instance-id";
      }
  > {
    const lifecycle = await this.acquireLifecycleClaim(waitMs);
    if (!lifecycle.ok) return lifecycle;
    try {
      const current = this.readLifecycleEpoch();
      if (current < 0) throw new Error("the lifecycle fencing marker is unreadable");
      const epoch = current + 1;
      this.writeLifecycleEpoch(epoch);
      return { ok: true, fence: { claim: lifecycle.claim, epoch } };
    } catch (error) {
      this.log("instance.lifecycle.fence-publish-failed", { error: String(error) });
      await releaseInstanceClaim(lifecycle.claim, {
        log: (event, data) => this.log(event, data),
      });
      return { ok: false, reason: "claim-io-error" };
    }
  }

  /**
   * Prove this operation still owns the lifecycle claim and the newest epoch.
   * Throws instead of returning false: callers must not continue into a cleanup
   * or destructive step on a stale authority.
   */
  private assertLifecycleFence(fence: LifecycleFence | undefined, boundary: string): void {
    if (!fence) return;
    if (!claimHeld(fence.claim)) {
      throw new LifecycleClaimLostError(
        `The per-window lifecycle claim was lost at ${boundary}; refusing to continue this lifecycle operation.`,
      );
    }
    if (this.readLifecycleEpoch() !== fence.epoch) {
      throw new LifecycleClaimLostError(
        `A newer lifecycle operation superseded epoch ${fence.epoch} at ${boundary}; refusing stale changes.`,
      );
    }
  }

  private lifecycleFenceHeld(fence: LifecycleFence): boolean {
    try {
      if (!claimHeld(fence.claim)) return false;
      return this.readLifecycleEpoch() === fence.epoch;
    } catch {
      return false;
    }
  }

  private lifecycleFenceHeldOrNoFence(fence: LifecycleFence | undefined): boolean {
    return fence === undefined || this.lifecycleFenceHeld(fence);
  }

  /**
   * Bounded wait long enough to outlast a configured launcher timeout.
   *
   * A concurrent Stop must not time out while a Start is still allowed to keep
   * running: otherwise the Stop could return and the old Start could still spawn.
   * The durable STOPPING state normally makes the Start abort much sooner.
   */
  private lifecycleClaimWaitMs(): number {
    const configured = Number.isFinite(this.options.claimWaitMs)
      ? (this.options.claimWaitMs as number)
      : 15_000;
    const auto = Number(this.options.getAutoStartTimeoutMs?.());
    const launcherMs = Number.isFinite(auto) && auto > 0 ? auto : 45_000;
    return Math.max(configured, launcherMs + 30_000);
  }

  /** Whether a corrupt record could belong to this Manager's own instance. */
  private isRegistryCorruptionRelated(corruption: RegistryCorruption): boolean {
    if (corruption.kind === "directory-error") return true;
    const fields = corruption.fields ?? {};
    const currentId = this.record?.instanceId;
    if (
      currentId &&
      (corruption.instanceId === currentId ||
        corruption.fields?.instanceId === currentId ||
        fields.instanceId === currentId)
    ) {
      return true;
    }
    const ownerIsOurs = fields.owner === undefined || fields.owner === OWNER_ID;
    if (this.ownsWindowId(fields.windowId) && ownerIsOurs) return true;
    // A truncated record may have lost its window id. If the remaining fields
    // point at this workspace and owner, fail closed rather than assuming it is
    // unrelated.
    if (
      fields.windowId === undefined &&
      fields.workspaceKey === this.workspaceKeyValue &&
      ownerIsOurs
    ) {
      return true;
    }
    return false;
  }

  /**
   * Read the Registry for an operation that may start/adopt/stop an instance.
   *
   * Unrelated corrupt files are logged and skipped (they must not block other
   * windows); a corrupt record associated with this window, or a directory read
   * failure, is returned as a blocking diagnostic. No corrupt file is deleted.
   */
  private inspectRegistryForLifecycle(): {
    scan: RegistryScan;
    blocked: RegistryCorruption[];
    unrelated: RegistryCorruption[];
  } {
    const scan = this.registry.scan();
    const blocked: RegistryCorruption[] = [];
    const unrelated: RegistryCorruption[] = [];
    for (const corruption of scan.corruptions) {
      if (this.isRegistryCorruptionRelated(corruption)) blocked.push(corruption);
      else unrelated.push(corruption);
    }
    for (const corruption of unrelated) {
      this.log("instance.registry.corrupt-unrelated", { ...corruption });
    }
    return { scan, blocked, unrelated };
  }

  private registryBlockedError(blocked: readonly RegistryCorruption[]): InstanceUnverifiedError {
    const first = blocked[0];
    const detail = first
      ? `${first.file} (${first.reason})`
      : "the instance registry could not be read";
    return new InstanceUnverifiedError(
      `The managed DSH instance registry cannot be trusted for this window: ${detail}. ` +
        "The corrupt record is retained for diagnosis; no start, adopt, overwrite, kill or cleanup is allowed until it is resolved.",
    );
  }

  /**
   * Whether this Start must abort because a Stop was durably requested (or the
   * intent vanished). Corrupt/unreadable records fail closed instead of being
   * mistaken for "no stop requested".
   */
  private async startShouldAbort(
    instanceId: string,
    fence?: LifecycleFence,
    attemptId?: string | null,
  ): Promise<boolean> {
    this.assertLifecycleFence(fence, "start:cancel-check");
    if (this.hasCancelRequest(instanceId, attemptId)) return true;
    const read = this.registry.read(instanceId);
    if (read.status === "missing") return true;
    if (read.status === "corrupt" || read.status === "unreadable") {
      throw this.registryBlockedError([read.corruption]);
    }
    const record = read.record;
    const windowProcessId = this.options.windowProcessId ?? process.pid;
    // Only the exact STARTING record created by THIS attempt may authorise the
    // next step. RUNNING, STOPPING, STOPPED, CLEANUP_PENDING, missing, a foreign
    // owner/window or a different owner marker all mean "do not continue".
    if (
      record.instanceId !== instanceId ||
      record.owner !== OWNER_ID ||
      !this.ownsWindowId(record.windowId) ||
      record.windowProcessId !== windowProcessId ||
      record.ownerMarker !== this.launchedHost.ownerMarker
    ) {
      return true;
    }
    if (
      typeof attemptId === "string" &&
      attemptId !== "" &&
      (typeof record.launchAttemptId !== "string" || record.launchAttemptId !== attemptId)
    ) {
      // A record which no longer belongs to this exact launch attempt must not
      // authorize this attempt to continue (or be overwritten by it).
      return true;
    }
    if (record.state === INSTANCE_STATE.STOPPING) return true;
    if (record.state !== INSTANCE_STATE.STARTING) {
      // Another coordinator committed a different lifecycle transition. Do not
      // overwrite it; the caller surfaces this as the failed RUNNING commit path.
      throw new Error(
        `the RUNNING state could not be committed: the instance record is no longer STARTING (${record.state})`,
      );
    }
    if (fence) {
      if (typeof record.lifecycleEpoch === "number" && record.lifecycleEpoch !== fence.epoch) {
        return true;
      }
      this.assertLifecycleFence(fence, "start:cancel-check-after-read");
    }
    return false;
  }

  private startCancelledError(instanceId: string): Error {
    return new Error(
      `the DSH start for ${instanceId} was cancelled because a Stop was requested before it committed`,
    );
  }

  private async acquireClaim(
    instanceId: string,
    waitMs?: number,
    nestedIn?: InstanceClaim,
    claimOptions: { protectLiveHolder?: boolean } = {},
  ): Promise<Awaited<ReturnType<typeof acquireInstanceClaim>>> {
    return acquireInstanceClaim({
      directory: this.registry.directory,
      instanceId,
      waitMs: waitMs ?? this.options.claimWaitMs ?? 15_000,
      helperScript:
        this.options.claimHelperScript ?? this.extensionResourcePath("windows-host.exe"),
      log: (event, data) => this.log(event, data),
      ...(nestedIn ? { nestedIn } : {}),
      ...(claimOptions.protectLiveHolder ? { protectLiveHolder: true } : {}),
    });
  }

  /** Durable per-attempt cancellation marker written by a pre-spawn Stop. */
  private cancelMarkerFile(instanceId: string): string {
    return path.join(this.registry.directory, `${instanceId}.cancel`);
  }

  private hasCancelRequest(instanceId: string, attemptId?: string | null): boolean {
    try {
      const raw = fs.readFileSync(this.cancelMarkerFile(instanceId), "utf8");
      try {
        const parsed = JSON.parse(raw) as { instanceId?: unknown; attemptId?: unknown };
        if (typeof parsed.instanceId === "string" && parsed.instanceId !== instanceId) return false;
        if (
          typeof attemptId === "string" &&
          attemptId !== "" &&
          typeof parsed.attemptId === "string" &&
          parsed.attemptId !== attemptId
        ) {
          // A marker that names a different attempt is not this attempt's cancel
          // intent; the attempt id is unique per start.
          return false;
        }
        return true;
      } catch {
        // A corrupt cancellation marker is fail-closed: the attempt is cancelled.
        return true;
      }
    } catch (error) {
      return (error as { code?: unknown } | null)?.code !== "ENOENT";
    }
  }

  private writeCancelRequest(
    instanceId: string,
    reason: string,
    attemptId?: string | null,
    lifecycleEpoch?: number,
  ): boolean {
    try {
      fs.mkdirSync(this.registry.directory, { recursive: true });
      const file = this.cancelMarkerFile(instanceId);
      const temporary = `${file}.${process.pid}.${Date.now().toString(36)}.tmp`;
      fs.writeFileSync(
        temporary,
        `${JSON.stringify({
          instanceId,
          ...(typeof attemptId === "string" && attemptId !== "" ? { attemptId } : {}),
          ...(typeof lifecycleEpoch === "number" ? { lifecycleEpoch } : {}),
          reason,
          requestedAt: new Date(this.now()).toISOString(),
        })}\n`,
        "utf8",
      );
      fs.renameSync(temporary, file);
      return true;
    } catch (error) {
      this.log("instance.cancel-marker.failed", { instanceId, error: String(error) });
      return false;
    }
  }

  private removeCancelRequest(instanceId: string): void {
    try {
      fs.rmSync(this.cancelMarkerFile(instanceId), { force: true });
    } catch {
      // best effort; a new attempt always has a new instance id
    }
  }

  /** Durable "spawn decision was made" marker for one start attempt. */
  private launchDecisionFile(instanceId: string): string {
    return path.join(this.registry.directory, `${instanceId}.launch`);
  }

  private hasLaunchDecision(instanceId: string): boolean {
    try {
      const raw = fs.readFileSync(this.launchDecisionFile(instanceId), "utf8");
      try {
        const parsed = JSON.parse(raw) as { instanceId?: unknown };
        return typeof parsed.instanceId !== "string" || parsed.instanceId === instanceId;
      } catch {
        return true;
      }
    } catch (error) {
      return (error as { code?: unknown } | null)?.code !== "ENOENT";
    }
  }

  private writeLaunchDecision(
    instanceId: string,
    attempt: {
      attemptId: string;
      lifecycleEpoch: number;
      instanceDirectory?: string | null;
      ownerMarker?: string | null;
      launcher?: string | null;
    } | null = null,
  ): boolean {
    try {
      fs.mkdirSync(this.registry.directory, { recursive: true });
      const file = this.launchDecisionFile(instanceId);
      const temporary = `${file}.${process.pid}.${Date.now().toString(36)}.tmp`;
      fs.writeFileSync(
        temporary,
        `${JSON.stringify({
          instanceId,
          ...(attempt
            ? {
                attemptId: attempt.attemptId,
                lifecycleEpoch: attempt.lifecycleEpoch,
                instanceDirectory: attempt.instanceDirectory ?? null,
                ownerMarker: attempt.ownerMarker ?? null,
                launcher: attempt.launcher ?? null,
              }
            : {}),
          requestedAt: new Date(this.now()).toISOString(),
        })}\n`,
        "utf8",
      );
      fs.renameSync(temporary, file);
      return true;
    } catch (error) {
      this.log("instance.launch-decision.failed", { instanceId, error: String(error) });
      return false;
    }
  }

  private removeLaunchDecision(instanceId: string): void {
    try {
      fs.rmSync(this.launchDecisionFile(instanceId), { force: true });
    } catch {
      // best effort; a new attempt always has a new instance id
    }
  }

  /**
   * Short-lived launch decision guard. It is deliberately separate from the
   * per-instance claim held during profile/plugin initialization: a Stop must be
   * able to cancel that initialization without waiting for a 180 s plugin command.
   * Start and Stop contend on this guard only for the final "may I spawn?" decision.
   */
  private launchGuardId(instanceId: string): string {
    return `${instanceId}#launch`;
  }

  private async acquireLaunchGuard(
    instanceId: string,
    waitMs?: number,
  ): Promise<Awaited<ReturnType<typeof acquireInstanceClaim>>> {
    return acquireInstanceClaim({
      directory: this.registry.directory,
      instanceId: this.launchGuardId(instanceId),
      waitMs: waitMs ?? this.options.claimWaitMs ?? 15_000,
      helperScript:
        this.options.claimHelperScript ?? this.extensionResourcePath("windows-host.exe"),
      log: (event, data) => this.log(event, data),
      // Protect the decision → OS spawn → identity handoff critical section from
      // a lease takeover while its holder is still alive.
      protectLiveHolder: true,
    });
  }

  /**
   * A STARTING record with no launch decision and no process evidence. Spawn is
   * only authorised after `launchRequestedAt` is durably written under the launch
   * guard, so such a record can be cancelled/cleaned without touching a process.
   */
  private isPreLaunchIntent(record: InstanceRecord | null): boolean {
    return Boolean(
      record &&
        (record.state === INSTANCE_STATE.STARTING ||
          record.state === INSTANCE_STATE.STOPPING ||
          record.state === INSTANCE_STATE.CLEANUP_PENDING) &&
        !this.hasLaunchDecision(record.instanceId) &&
        !record.launchRequestedAt &&
        !(Number(record.pid) > 0) &&
        !(Number(record.port) > 0) &&
        (record.launcherPid === undefined || record.launcherPid === null) &&
        !record.service,
    );
  }

  /**
   * A record whose launch attempt may still be spawning or handing off process
   * identity. Only these states need Stop/restore to join the launch guard; a
   * RUNNING/DORMANT record's start has already committed its identity.
   */
  private hasInFlightLaunchAttempt(record: InstanceRecord | null): boolean {
    return Boolean(
      record &&
        (record.state === INSTANCE_STATE.STARTING || record.state === INSTANCE_STATE.STOPPING) &&
        this.hasLaunchDecision(record.instanceId),
    );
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
   * Workspace-binding facts for the managed instance's process spawn cwd.
   *
   * The process cwd is fixed at spawn. Dynamic following of the active Session
   * is owned by WorkspaceSync through the existing Local Bridge and DSH's native
   * workingDirectory API, so `processCwdDiffers` is diagnostic, not a restart
   * requirement.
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
        processCwdDiffers: false,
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
        processCwdDiffers: false,
      };
    }
    return {
      activeRoot,
      activeRootState: plan.state,
      activeRootError: null,
      cwd: current ?? planCwd,
      cwdSource: recordSource ?? plan.source,
      processCwdDiffers: current !== null && !this.samePathText(current, planCwd),
    };
  }

  /** True when the process spawn cwd differs from the current binding. */
  workspaceProcessCwdDiffers(): boolean {
    return this.workspaceStatus().processCwdDiffers;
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
      windowSessionId: this.windowSessionId,
      windowIdentitySource: this.windowIdentitySource,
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
            windowSessionId: record.windowSessionId ?? null,
            windowIdentitySource: record.windowIdentitySource ?? null,
            activeSessionId: record.activeSessionId ?? null,
            startedAt: record.startedAt,
            heartbeatAt: record.heartbeatAt,
            state: record.state,
            cleanupReason: record.cleanupReason ?? null,
            stopRequestedAt: record.stopRequestedAt ?? null,
            stopRequestedReason: record.stopRequestedReason ?? null,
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
        activeSessionId: entry.activeSessionId ?? null,
        heartbeatAt: entry.heartbeatAt,
      })),
      registryCorruptions: this.registry.scan().corruptions,
      plugins: this.plugins,
    };
  }

  /**
   * The last observed DSH Session that can actually be restored for this
   * instance.
   *
   * The id is persisted by {@link rememberSession} from the validated B
   * workspace bridge. It is only offered when the adopted instance's DSH
   * session store still contains that exact Session. A missing store, an
   * unreadable store or an absent Session produces a concrete failure reason;
   * the caller must report it and must not substitute a fresh Session.
   */
  restorableSession(): RestorableSessionResult {
    const record = this.record;
    if (!record) return { sessionId: null, reason: "no-instance" };
    const active = record.activeSessionId;
    if (active === undefined || active === null || active === "") {
      return { sessionId: null, reason: "no-observed-session" };
    }
    if (!isSafeSessionId(active)) {
      this.log("instance.session.restore-unavailable", {
        instanceId: record.instanceId,
        reason: "invalid-session-id",
      });
      return { sessionId: null, reason: "invalid-session-id" };
    }
    const check = sessionStoreContains(record.dshHome, active);
    if (!check.exists) {
      this.log("instance.session.restore-unavailable", {
        instanceId: record.instanceId,
        sessionId: active,
        reason: check.reason,
      });
      return { sessionId: null, reason: check.reason };
    }
    return { sessionId: active, reason: null };
  }

  /**
   * Remember the DSH main-view Session reported by the validated workspace
   * bridge. The write is claim-protected through {@link touchRecord} and is
   * skipped when the record already carries this id.
   */
  async rememberSession(sessionId: string | null): Promise<void> {
    if (!isSafeSessionId(sessionId)) return;
    const record = this.record;
    if (!record) return;
    if (record.activeSessionId === sessionId) return;
    const updated = await this.touchRecord({ activeSessionId: sessionId });
    if (updated) {
      this.log("instance.session.remembered", {
        instanceId: record.instanceId,
        sessionId,
      });
    }
  }

  /**
   * Update one record field (used by the C2 transport to remember its adapter port).
   *
   * Claim-protected and guarded by the fresh record's state/window: a stale
   * manager must not write into a record another coordinator retired or another
   * window adopted.
   */
  async touchRecord(patch: InstanceRecordPatch): Promise<InstanceRecord | null> {
    const record = this.record;
    if (!record) return null;
    const instanceId = record.instanceId;
    const windowProcessId = this.options.windowProcessId ?? process.pid;
    const expectedLifecycleEpoch =
      typeof record.lifecycleEpoch === "number" ? record.lifecycleEpoch : undefined;
    const expectedAttemptId =
      typeof record.launchAttemptId === "string" ? record.launchAttemptId : undefined;
    const updated = await this.updateRecordUnderClaim(
      instanceId,
      "instance.touch-record.failed",
      (fresh) => {
        if (fresh.state !== INSTANCE_STATE.RUNNING) return null;
        if (!this.ownsWindowId(fresh.windowId)) return null;
        if (fresh.windowProcessId !== windowProcessId) return null;
        return {
          ...fresh,
          ...patch,
          heartbeatAt: new Date(this.now()).toISOString(),
        } as InstanceRecord;
      },
      {
        ...(expectedLifecycleEpoch !== undefined ? { expectedLifecycleEpoch } : {}),
        ...(expectedAttemptId !== undefined ? { expectedAttemptId } : {}),
      },
    );
    if (updated.saved && updated.record) {
      if (this.record?.instanceId === instanceId) this.record = updated.record;
      return updated.record;
    }
    return null;
  }
}

export type { ProbeOptions };
// Re-exported so the extension entry point and tests agree on env names.
export { INSTANCE_ENV, OWNER_ENV };

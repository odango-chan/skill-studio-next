/**
 * One VS Code window's view of the shared Host.
 *
 * It keeps the same per-window responsibilities as DshInstanceManager's Chat
 * surface (Session memory, adapter port, bridge instance identity, plugin
 * management, diagnostics) but delegates Host ownership/auth to the supervisor.
 */

import {
  inspectActiveWorkspaceRoot,
  type WorkspaceCwdSource,
  type WorkspaceRootFileSystem,
} from "../instance/config-overlay.js";
import {
  INSTANCE_STATE,
  type InstanceRecord,
  type InstanceRecordPatch,
  isSafeSessionId,
  type LogSink,
  MANAGED_PROFILE,
  OWNER_ID,
  RECORD_SCHEMA,
  type StopResult,
} from "../instance/contracts.js";
import type { DshHostManager } from "../instance/host-manager.js";
import { dshCompatibility, UnsupportedDshError, workspaceKey } from "../instance/identity.js";
import type {
  AdoptResult,
  ManagedPluginAction,
  ManagerHostInfo,
  ManagerStatus,
  ManagerWorkspaceStatus,
  RestorableSessionResult,
} from "../instance/manager.js";
import { sessionStoreContains } from "../instance/session-store.js";
import type { PluginStatus } from "../plugins/plugin-manager.js";
import type { AuthenticatedHost } from "../transport/dsh-auth.js";
import type { SharedHostChangeEvent, SharedHostClient } from "./client.js";
import type {
  SharedHostPluginResult,
  SharedHostPublicHost,
  SharedHostWindowStoredState,
} from "./protocol.js";
import {
  defaultWindowState,
  readSharedHostWindowState,
  sharedHostWindowFile,
  writeJsonAtomic,
} from "./storage.js";

export interface SharedHostWindowManagerOptions {
  globalStoragePath: string;
  windowId: string;
  windowSessionId?: string;
  windowIdentitySource?: string;
  windowProcessId?: number;
  workspaceFolders: string[];
  getActiveWorkspaceRoot?: () => string | null;
  extensionVersion: string;
  client: SharedHostClient;
  log?: LogSink;
  now?: () => number;
  workspaceRootFs?: WorkspaceRootFileSystem;
}

export class SharedHostWindowManager implements DshHostManager {
  readonly client: SharedHostClient;
  record: InstanceRecord | null = null;
  ownsHost = false;
  plugins: PluginStatus[] = [];
  lastError: string | null = null;
  dshVersion: string | null = null;
  compatibility = dshCompatibility(null, { source: "shared-host-not-started" });
  private lastAdoptionElapsedMs: number | null = null;
  private lastEnsureElapsedMs: number | null = null;

  private readonly options: SharedHostWindowManagerOptions;
  private readonly logSink: LogSink;
  private readonly now: () => number;
  private readonly windowState: SharedHostWindowStoredState;
  private readonly listeners = new Set<(event: SharedHostChangeEvent) => void>();
  private attachment = 0;
  private validatedSessionId: string | null = null;

  constructor(options: SharedHostWindowManagerOptions) {
    this.options = options;
    this.client = options.client;
    this.logSink = options.log ?? (() => {});
    this.now = options.now ?? (() => Date.now());
    const stored = readSharedHostWindowState(options.globalStoragePath, options.windowId);
    if (stored.status === "ok" && stored.value !== undefined) {
      this.windowState = stored.value;
    } else {
      if (stored.status === "corrupt") {
        this.log("window-state-corrupt", { reason: stored.reason });
      }
      this.windowState = defaultWindowState(options.windowId);
    }
    this.client.onHostChange((event) => {
      if (event.type !== "host-ready") this.validatedSessionId = null;
      if (event.type === "host-unavailable") this.ownsHost = false;
      if (event.type === "host-restarted" || event.type === "host-ready") {
        this.ownsHost = event.status.host?.lifecycle === "running";
      }
      for (const listener of this.listeners) {
        try {
          listener(event);
        } catch (error) {
          this.log("host-listener-failed", { error: String(error) });
        }
      }
    });
  }

  private log(event: string, data?: Record<string, unknown>): void {
    this.logSink(`dshShared.${event}`, data);
  }

  onHostChange(listener: (event: SharedHostChangeEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  async adopt(): Promise<AdoptResult> {
    const startedAt = Date.now();
    try {
      await this.client.ensureRegistered();
      return { status: "adopted", reason: "shared-host-lease-registered" };
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      this.lastError = reason;
      this.log("lease-registration-failed", {
        error: reason,
        elapsedMs: Math.max(0, Date.now() - startedAt),
      });
      return { status: "error", reason };
    } finally {
      this.lastAdoptionElapsedMs = Math.max(0, Date.now() - startedAt);
      this.log("lease-registration-settled", {
        elapsedMs: this.lastAdoptionElapsedMs,
      });
    }
  }

  async ensureInstance(): Promise<ManagerHostInfo> {
    const attachment = ++this.attachment;
    const startedAt = Date.now();
    this.lastError = null;
    try {
      const activeRoot = this.options.getActiveWorkspaceRoot?.() ?? null;
      const inspection = inspectActiveWorkspaceRoot(activeRoot, {
        fs: this.options.workspaceRootFs,
      });
      const usableRoot = inspection.state === "ACTIVE_ROOT_VALID" ? inspection.activeRoot : null;
      const preferredSessionId = this.windowState.activeSessionId;
      const context = await this.client.ensureWindowContext({
        preferredSessionId,
        workspacePath: usableRoot,
      });
      // A successful reply may already be obsolete at the point of publication.
      this.client.requireCurrentWindow(context);
      if (
        attachment !== this.attachment ||
        activeRoot !== (this.options.getActiveWorkspaceRoot?.() ?? null) ||
        preferredSessionId !== this.windowState.activeSessionId
      ) {
        throw new Error("window attachment superseded");
      }
      const { host, session } = context;
      this.checkHostVersion(host);
      const broker = this.client.broker();
      if (broker === null) {
        throw new Error("shared-host lease did not provide a broker endpoint");
      }
      this.validatedSessionId = session.sessionId;
      this.setWindowState({ activeSessionId: session.sessionId });
      const previousInstanceId = this.record?.instanceId ?? null;
      this.record = this.buildRecord(host, broker, session.sessionId, usableRoot);
      this.ownsHost = true;
      this.lastEnsureElapsedMs = Math.max(0, Date.now() - startedAt);
      this.log("instance-ready", {
        instanceId: host.instanceId,
        hostGeneration: host.generation,
        brokerPort: broker.port,
        sessionId: session.sessionId,
        sessionCreated: session.created,
        workspacePath: usableRoot,
        started: previousInstanceId !== host.instanceId,
        elapsedMs: this.lastEnsureElapsedMs,
      });
      void this.refreshPluginsInBackground();
      return {
        instanceId: host.instanceId,
        authority: broker.authority,
        port: broker.port,
        started: previousInstanceId !== host.instanceId,
      };
    } catch (error) {
      if (attachment !== this.attachment) throw error;
      const message = error instanceof Error ? error.message : String(error);
      this.lastError = message;
      this.lastEnsureElapsedMs = Math.max(0, Date.now() - startedAt);
      this.log("instance-ensure-failed", {
        error: message,
        elapsedMs: this.lastEnsureElapsedMs,
      });
      throw error;
    }
  }

  async authenticate(): Promise<AuthenticatedHost | null> {
    const client = this.client;
    const broker = client.broker();
    const owner = client.statusSnapshot();
    if (broker === null || !owner?.host) return null;
    const generation = owner.host.generation;
    return {
      port: broker.port,
      authority: broker.authority,
      // A recovered lease rotates its cookie even when DSH never restarted.
      // Follow the rotation without reloading Chat. Never forward credentials
      // to an old endpoint after the supervisor or Host has changed.
      get cookie() {
        const current = client.broker();
        const status = client.statusSnapshot();
        return current?.authority === broker.authority &&
          current.port === broker.port &&
          status?.supervisorId === owner.supervisorId &&
          status.host?.generation === generation
          ? current.cookie
          : "";
      },
      source: "shared-host-broker",
    };
  }

  async stop(reason = "stop-command"): Promise<StopResult> {
    this.attachment++;
    try {
      const result = await this.client.stopHost();
      if (result.exitConfirmed) {
        this.ownsHost = false;
        this.validatedSessionId = null;
      }
      this.log("instance-stop", {
        reason,
        exitConfirmed: result.exitConfirmed,
        action: result.action,
        stopReason: result.reason,
      });
      return result;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.lastError = message;
      this.log("instance-stop-failed", { reason, error: message });
      return {
        instanceId: this.record?.instanceId ?? null,
        pid: this.record?.service?.pid ?? this.record?.pid ?? null,
        action: "leave",
        status: "unknown",
        reason: message,
        killed: false,
        cleaned: false,
        exitConfirmed: false,
        killExitCode: null,
      };
    }
  }

  private checkHostVersion(host: SharedHostPublicHost): void {
    this.dshVersion = host.dshVersion;
    this.compatibility = dshCompatibility(host.dshVersion, { source: "shared-host" });
    if (!this.compatibility.ok) throw new UnsupportedDshError(this.compatibility);
  }

  async restart(): Promise<ManagerHostInfo> {
    const attachment = ++this.attachment;
    const host = await this.client.restartHost();
    this.checkHostVersion(host);
    const owner = this.client.statusSnapshot()?.supervisorId;
    const activeRoot = this.options.getActiveWorkspaceRoot?.() ?? null;
    const inspection = inspectActiveWorkspaceRoot(activeRoot, {
      fs: this.options.workspaceRootFs,
    });
    const usableRoot = inspection.state === "ACTIVE_ROOT_VALID" ? inspection.activeRoot : null;
    const session = await this.client.ensureWindowSession({
      preferredSessionId: this.windowState.activeSessionId,
      workspacePath: usableRoot,
    });
    const broker = this.client.broker();
    const status = this.client.statusSnapshot();
    if (
      !broker ||
      attachment !== this.attachment ||
      status?.supervisorId !== owner ||
      status?.host?.generation !== host.generation ||
      activeRoot !== (this.options.getActiveWorkspaceRoot?.() ?? null)
    ) {
      throw new Error("window restart superseded");
    }
    this.validatedSessionId = session.sessionId;
    this.setWindowState({ activeSessionId: session.sessionId });
    this.record = this.buildRecord(host, broker, session.sessionId, usableRoot);
    this.ownsHost = true;
    return {
      instanceId: host.instanceId,
      authority: broker.authority,
      port: broker.port,
      started: true,
    };
  }

  async dispose(): Promise<void> {
    this.attachment++;
    this.ownsHost = false;
    // VS Code deactivates the extension both on reload and on real close.
    await this.client.release({ allowReload: true });
  }

  status(): ManagerStatus {
    const host = this.client.statusSnapshot()?.host ?? null;
    return {
      ownsHost: this.ownsHost,
      instanceId: host?.instanceId ?? this.record?.instanceId ?? null,
      pid: host?.servicePid ?? host?.pid ?? this.record?.pid ?? null,
      authority: this.record?.authority ?? null,
      port: this.record?.port ?? null,
      state: host?.lifecycle ?? this.record?.state ?? null,
      dshHome: host?.dshHome ?? this.record?.dshHome ?? null,
      dshVersion: host?.dshVersion ?? this.dshVersion,
      running: host?.lifecycle === "running",
      lastError: this.lastError,
      workspaceCwd: this.record?.workspaceCwd ?? null,
      workspaceCwdSource: (this.record?.workspaceCwdSource as WorkspaceCwdSource | null) ?? null,
    };
  }

  workspaceStatus(): ManagerWorkspaceStatus {
    const activeRoot = this.options.getActiveWorkspaceRoot?.() ?? null;
    const inspection = inspectActiveWorkspaceRoot(activeRoot, {
      fs: this.options.workspaceRootFs,
    });
    return {
      activeRoot,
      activeRootState: inspection.state,
      activeRootError: inspection.reason,
      cwd: this.record?.workspaceCwd ?? null,
      cwdSource: (this.record?.workspaceCwdSource as WorkspaceCwdSource | null) ?? null,
      // The shared Host's own process cwd is deliberately common. Each Session's
      // effective cwd is the DSH projection driven by this window's WorkspaceSync.
      processCwdDiffers: false,
    };
  }

  workspaceProcessCwdDiffers(): boolean {
    return false;
  }

  async diagnostics(): Promise<Record<string, unknown>> {
    let supervisor: unknown = this.client.statusSnapshot();
    let supervisorError: string | null = null;
    try {
      supervisor = await this.client.getStatus();
    } catch (error) {
      supervisorError = error instanceof Error ? error.message : String(error);
    }
    return {
      mode: "shared-host",
      ...this.status(),
      platform: `${process.platform}-${process.arch}`,
      extensionVersion: this.options.extensionVersion,
      lastAdoptionElapsedMs: this.lastAdoptionElapsedMs,
      lastEnsureElapsedMs: this.lastEnsureElapsedMs,
      workspaceKey: workspaceKey(this.options.workspaceFolders),
      windowId: this.options.windowId,
      windowSessionId: this.options.windowSessionId ?? null,
      windowIdentitySource: this.options.windowIdentitySource ?? null,
      workspace: this.workspaceStatus(),
      dshCompatibility: this.compatibility,
      sharedHost: {
        supervisor: this.client.statusSnapshot(),
        live: supervisor,
        supervisorError,
        lease: this.client.debugLease(),
        windowStateFile: sharedHostWindowFile(
          this.options.globalStoragePath,
          this.options.windowId,
        ),
      },
      instance:
        this.record === null
          ? null
          : {
              instanceId: this.record.instanceId,
              pid: this.record.pid,
              service: this.record.service,
              authority: this.record.authority,
              port: this.record.port,
              dshHome: this.record.dshHome,
              activeSessionId: this.record.activeSessionId ?? null,
              state: this.record.state,
              workspaceCwd: this.record.workspaceCwd ?? null,
            },
      plugins: this.plugins,
    };
  }

  browserUrl(): string | null {
    // A plain browser has no per-lease broker capability. Opening the supervisor
    // port without it would only show 503, so shared mode reports no browser URL.
    return null;
  }

  restorableSession(): RestorableSessionResult {
    const record = this.record;
    if (record === null) return { sessionId: null, reason: "no-instance" };
    const active = record.activeSessionId ?? this.windowState.activeSessionId;
    if (active === undefined || active === null || active === "") {
      return { sessionId: null, reason: "no-observed-session" };
    }
    if (!isSafeSessionId(active)) return { sessionId: null, reason: "invalid-session-id" };
    // The authenticated supervisor already checked the durable session or
    // created it for this window. A second disk read before frame navigation
    // can race a log write and silently fall back to the Host's recent session.
    // Never trust a persisted window preference alone. Invalidate on Host
    // replacement or a change observed by the bridge.
    if (active === this.validatedSessionId) return { sessionId: active, reason: null };
    const check = sessionStoreContains(record.dshHome, active);
    if (!check.exists) return { sessionId: null, reason: check.reason };
    return { sessionId: active, reason: null };
  }

  async rememberSession(sessionId: string | null): Promise<void> {
    if (!isSafeSessionId(sessionId)) return;
    if (this.windowState.activeSessionId === sessionId) return;
    this.setWindowState({ activeSessionId: sessionId });
    this.validatedSessionId = null;
    if (this.record !== null) this.record = { ...this.record, activeSessionId: sessionId };
    this.log("session-remembered", {
      instanceId: this.record?.instanceId ?? null,
      sessionId,
    });
  }

  async touchRecord(patch: InstanceRecordPatch): Promise<InstanceRecord | null> {
    if (this.record === null) return null;
    if (
      typeof patch.adapterPort === "number" &&
      Number.isInteger(patch.adapterPort) &&
      patch.adapterPort > 0 &&
      patch.adapterPort <= 65_535
    ) {
      this.setWindowState({ adapterPort: patch.adapterPort });
      this.record = { ...this.record, adapterPort: patch.adapterPort };
    }
    if (patch.activeSessionId === null || typeof patch.activeSessionId === "string") {
      if (patch.activeSessionId === null || isSafeSessionId(patch.activeSessionId)) {
        if (patch.activeSessionId !== this.validatedSessionId) this.validatedSessionId = null;
        this.setWindowState({ activeSessionId: patch.activeSessionId });
        this.record = { ...this.record, activeSessionId: patch.activeSessionId };
      }
    }
    return this.record;
  }

  async pluginStatuses(): Promise<PluginStatus[]> {
    try {
      const statuses = await this.client.pluginStatuses();
      this.plugins = statuses;
      return statuses;
    } catch (error) {
      this.log("plugin-status-failed", { error: String(error) });
      return this.plugins;
    }
  }

  async installBPlugins(): Promise<{
    statuses: PluginStatus[];
    chatUsable: boolean;
    summary: string;
    restartRequired: boolean;
  }> {
    try {
      const result = await this.client.installPlugins();
      this.plugins = result.statuses ?? this.plugins;
      return {
        statuses: this.plugins,
        chatUsable: result.chatUsable ?? false,
        summary: result.summary ?? "shared-host plugin install completed",
        restartRequired: result.restartRequired ?? false,
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.log("plugin-install-failed", { error: message });
      return {
        statuses: this.plugins,
        chatUsable: false,
        summary: `shared-host plugin install failed: ${message}`,
        restartRequired: false,
      };
    }
  }

  async managePlugin(
    pluginId: string,
    action: ManagedPluginAction,
  ): Promise<{ status: PluginStatus; restartRequired: boolean }> {
    try {
      const result = (await this.client.managePlugin(pluginId, action)) as SharedHostPluginResult;
      const status: PluginStatus = result.status ?? {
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
        error: "shared-host returned no plugin status",
        reason: "no-plugin-status",
      };
      return { status, restartRequired: result.restartRequired ?? false };
    } catch (error) {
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
          error: String(error),
          reason: "shared-host-plugin-action-failed",
        },
        restartRequired: false,
      };
    }
  }

  private async refreshPluginsInBackground(): Promise<void> {
    try {
      this.plugins = await this.client.pluginStatuses();
    } catch (error) {
      this.log("plugin-background-refresh-failed", { error: String(error) });
    }
  }

  private setWindowState(patch: Partial<SharedHostWindowStoredState>): void {
    Object.assign(this.windowState, patch, { updatedAt: new Date(this.now()).toISOString() });
    try {
      writeJsonAtomic(
        sharedHostWindowFile(this.options.globalStoragePath, this.options.windowId),
        this.windowState,
      );
    } catch (error) {
      this.log("window-state-write-failed", { error: String(error) });
    }
  }

  private buildRecord(
    host: SharedHostPublicHost,
    broker: { authority: string; port: number },
    sessionId: string,
    activeRoot: string | null,
  ): InstanceRecord {
    const nowIso = new Date(this.now()).toISOString();
    return {
      schema: RECORD_SCHEMA,
      instanceId: host.instanceId,
      owner: OWNER_ID,
      ownerMarker: "shared-host-supervisor",
      windowId: this.options.windowId,
      windowSessionId: this.options.windowSessionId ?? null,
      windowIdentitySource: this.options.windowIdentitySource ?? null,
      windowProcessId: this.options.windowProcessId ?? process.pid,
      workspaceKey: workspaceKey(this.options.workspaceFolders),
      workspaceFolders: [...this.options.workspaceFolders],
      workspaceCwd: activeRoot,
      workspaceCwdSource: activeRoot === null ? "managed-neutral" : "active-root",
      pid: host.servicePid ?? host.pid ?? 0,
      processCreationTime: null,
      executablePath: null,
      service: host.servicePid
        ? {
            pid: host.servicePid,
            creationTime: null,
            executablePath: null,
            commandLine: null,
            port: host.port ?? 0,
            authority: host.authority ?? "",
          }
        : null,
      authority: broker.authority,
      port: broker.port,
      dshHome: host.dshHome ?? "",
      profile: MANAGED_PROFILE,
      activeSessionId: sessionId,
      adapterPort: this.windowState.adapterPort ?? undefined,
      startedAt: host.startedAt ?? nowIso,
      heartbeatAt: nowIso,
      state: INSTANCE_STATE.RUNNING,
      extensionVersion: this.options.extensionVersion,
      dshVersion: host.dshVersion,
    };
  }
}

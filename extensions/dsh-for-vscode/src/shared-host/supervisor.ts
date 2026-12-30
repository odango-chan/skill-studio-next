/**
 * The single production owner/supervisor for the Shared DSH Host.
 *
 * One detached supervisor process owns the DSH child and the only copy of the
 * redeemed DSH browser-session cookie. VS Code windows register renewable leases
 * and receive a per-lease broker capability. Host start/restart is single-flight;
 * an unreachable Host is recovered with bounded exponential backoff only while at
 * least one lease remains. Expiry of the last lease is a stop, never a restart.
 */

import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { monitorEventLoopDelay } from "node:perf_hooks";
import type { Duplex } from "node:stream";
import {
  acquireInstanceClaim,
  type InstanceClaim,
  releaseInstanceClaim,
} from "../instance/claim.js";
import type { InstanceLayout } from "../instance/config-overlay.js";
import type { RedeemedHost } from "../instance/contracts.js";
import {
  type InstanceRecord,
  isSafeSessionId,
  type LogSink,
  type StopResult,
} from "../instance/contracts.js";
import { UnsupportedDshError } from "../instance/identity.js";
import type { ManagerHostInfo } from "../instance/manager.js";
import { DshInstanceManager } from "../instance/manager.js";
import { isProbeFailed, platformProbes, probeProcessAlive } from "../instance/probes.js";
import { sessionStoreContains } from "../instance/session-store.js";
import type { PluginStatus } from "../plugins/plugin-manager.js";
import { authenticateWithLaunchUrl, request as dshRequest } from "../transport/dsh-auth.js";
import {
  type BrokerTarget,
  type BrokerTargetLookup,
  handleBrokerHttp,
  handleBrokerUpgrade,
  PluginScripts,
} from "./broker.js";
import {
  SHARED_HOST_AUTH_HEADER,
  SHARED_HOST_BROKER_COOKIE,
  SHARED_HOST_HEALTH_INTERVAL_MS,
  SHARED_HOST_LEASE_TTL_MS,
  SHARED_HOST_MAX_BACKOFF_MS,
  SHARED_HOST_MAX_BODY_BYTES,
  SHARED_HOST_PROTOCOL_VERSION,
  SHARED_HOST_RENEW_INTERVAL_MS,
  SHARED_HOST_RPC_ID_HEADER,
  SHARED_HOST_RPC_PATH,
  SHARED_HOST_SCHEMA,
  SHARED_HOST_SHUTDOWN_ENV,
  SHARED_HOST_SHUTDOWN_HEADER,
  SHARED_HOST_SHUTDOWN_PATH,
  SHARED_HOST_SUPERVISOR_WINDOW_ID,
  type SharedHostBrokerEndpoint,
  type SharedHostLeaseSummary,
  type SharedHostLifecycle,
  type SharedHostOwnerRecord,
  type SharedHostPluginResult,
  type SharedHostPublicHost,
  type SharedHostRecoveryStatus,
  type SharedHostRegistration,
  type SharedHostRpcResult,
  type SharedHostState,
  type SharedHostSupervisorConfig,
  type SharedHostSupervisorLifecycle,
  type SharedHostSupervisorStatus,
  type SharedHostWindowContext,
  type SharedHostWindowSession,
} from "./protocol.js";
import { rpcDiagnostics, startRpcProbe, traceStartupRpc } from "./rpc-probe.js";
import {
  readSharedHostState,
  sharedHostClaimInstanceId,
  sharedHostDirectory,
  sharedHostStateFile,
  sharedHostWindowWorkspace,
  writeJsonAtomic,
} from "./storage.js";

const SUPERVISOR_LOG_KEYS = /token|cookie|secret|credential|authorization|password|apikey/iu;
const SUPERVISOR_URL_TOKEN = /([?&](?:token|__adapter)=)[^&\s"']+/giu;

function redactText(value: string): string {
  return value.replace(SUPERVISOR_URL_TOKEN, "$1<redacted>");
}

function redactValue(value: unknown, depth = 0): unknown {
  if (depth > 6) return "<depth-limit>";
  if (typeof value === "string") return redactText(value);
  if (Array.isArray(value)) return value.map((entry) => redactValue(entry, depth + 1));
  if (typeof value === "object" && value !== null) {
    const output: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      output[key] = SUPERVISOR_LOG_KEYS.test(key) ? "<redacted>" : redactValue(child, depth + 1);
    }
    return output;
  }
  return value;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function iso(ms: number): string {
  return new Date(ms).toISOString();
}

class RpcError extends Error {
  readonly code: string;
  readonly httpStatus: number;

  constructor(code: string, message: string, httpStatus = 400) {
    super(message);
    this.name = "SharedHostRpcError";
    this.code = code;
    this.httpStatus = httpStatus;
  }
}

/** The subset of DshInstanceManager the supervisor needs (injectable for unit tests). */
export interface SharedHostHostBackend {
  readonly record: InstanceRecord | null;
  initialize?(): Promise<void>;
  ensureInstance(): Promise<ManagerHostInfo>;
  authenticate(): Promise<RedeemedHost | null>;
  stop(reason?: string, options?: { gracefulMs?: number }): Promise<StopResult>;
  dispose(): Promise<void>;
  pluginStatuses(): Promise<PluginStatus[]>;
  installBPlugins(): Promise<{
    statuses: PluginStatus[];
    chatUsable: boolean;
    summary: string;
    restartRequired: boolean;
  }>;
  managePlugin(
    pluginId: string,
    action: "install" | "upgrade" | "enable" | "disable" | "uninstall",
  ): Promise<{ status: PluginStatus; restartRequired: boolean }>;
}

export interface SharedHostSupervisorOptions {
  config: SharedHostSupervisorConfig;
  log?: LogSink;
  now?: () => number;
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
  createBackend?: (config: SharedHostSupervisorConfig, log: LogSink) => SharedHostHostBackend;
  onStopped?: () => void;
}

interface LeaseRecord extends SharedHostLeaseSummary {
  expiresAtMs: number;
  brokerToken: string;
}

interface HostAuth {
  instanceId: string;
  authority: string;
  port: number;
  cookie: string;
}

export class SharedHostSupervisor {
  private readonly config: SharedHostSupervisorConfig;
  private readonly logSink: LogSink;
  private readonly now: () => number;
  private readonly env: NodeJS.ProcessEnv;
  private readonly platform: NodeJS.Platform;
  private readonly brokerDebug: boolean;
  private readonly createBackend: SharedHostSupervisorOptions["createBackend"];
  private readonly onStopped?: () => void;
  private readonly eventLoopDelay = rpcDiagnostics
    ? monitorEventLoopDelay({ resolution: 20 })
    : null;

  private readonly leases = new Map<string, LeaseRecord>();
  private readonly sessionOperations = new Map<string, Promise<SharedHostWindowSession>>();
  // ES2022 initializes fields in declaration order. A later field declaration
  // would reset the resolver to undefined and strand waitForStop on shutdown.
  private resolveStopped!: () => void;
  private readonly whenStopped = new Promise<void>((resolve) => {
    this.resolveStopped = resolve;
  });

  private state: SharedHostState | null = null;
  private backend: SharedHostHostBackend | null = null;
  private server: http.Server | null = null;
  private claim: InstanceClaim | null = null;
  private supervisorId = "";
  private supervisorGeneration = 0;
  private hostGeneration = 0;
  private rpcToken = "";
  private readonly shutdownToken: string;
  private startedAtMs = 0;
  private ownerProcessCreationTime: string | null = null;
  private ownerExecutablePath: string = process.execPath;
  private everHadLease = false;
  private idleStartDeadlineMs = 0;
  private supervisorLifecycle: SharedHostSupervisorLifecycle = "starting";
  private hostLifecycle: SharedHostLifecycle = "stopped";
  private hostAuth: HostAuth | null = null;
  private scripts = new PluginScripts();
  private pluginChanges = 0;
  private hostPublic: SharedHostPublicHost | null = null;
  private hostExpected = false;
  private manualStop = false;
  private hostEverStarted = false;
  private nextHealthAt = 0;
  private consecutiveHealthFailures = 0;
  private nextRecoveryAt = 0;
  private nextDrainAt = 0;
  private reloadHold: { until: number; mainPid: number | null } | null = null;
  private tickBusy = false;
  private shuttingDown = false;
  private drainStarted = false;
  private hostOperation: Promise<SharedHostPublicHost> | null = null;
  private explicitOperation: Promise<unknown> | null = null;
  private queue: Promise<void> = Promise.resolve();
  private leaseTimer: NodeJS.Timeout | null = null;
  private heartbeatTimer: NodeJS.Timeout | null = null;
  private recovery: SharedHostRecoveryStatus = {
    active: false,
    attempts: 0,
    consecutiveFailures: 0,
    nextRetryAt: null,
    lastError: null,
    lastRecoveryAt: null,
  };
  private readonly counts = {
    hostStarts: 0,
    hostRestarts: 0,
    hostCrashes: 0,
    leaseRegistrations: 0,
    leaseExpirations: 0,
    explicitStops: 0,
  };

  constructor(options: SharedHostSupervisorOptions) {
    this.config = options.config;
    this.shutdownToken = randomBytes(32).toString("hex");
    this.now = options.now ?? (() => Date.now());
    this.platform = options.platform ?? process.platform;
    this.env = options.env ?? process.env;
    this.brokerDebug = this.env.SSN_SHARED_HOST_BROKER_DEBUG === "1";
    this.onStopped = options.onStopped;
    this.eventLoopDelay?.enable();
    this.createBackend = options.createBackend;
    const logFile = path.join(sharedHostDirectory(this.config.globalStoragePath), "supervisor.log");
    this.logSink =
      options.log ??
      ((event, data) => {
        const stamp = new Date(this.now()).toISOString();
        const line = `${stamp} ${event}${data === undefined ? "" : ` ${JSON.stringify(redactValue(data))}`}\n`;
        try {
          fs.appendFileSync(logFile, line, "utf8");
        } catch {
          // A log failure never changes lifecycle decisions.
        }
      });
  }

  private takeEventLoopDelaySnapshot(): {
    meanMs: number | null;
    p99Ms: number | null;
    maxMs: number | null;
  } | null {
    const histogram = this.eventLoopDelay;
    if (!histogram) return null;
    const toMs = (value: number): number | null =>
      Number.isFinite(value) ? Math.round((value / 1_000_000) * 10) / 10 : null;
    const snapshot = {
      meanMs: toMs(histogram.mean),
      p99Ms: toMs(histogram.percentile(99)),
      maxMs: toMs(histogram.max),
    };
    histogram.reset();
    return snapshot;
  }

  private log(event: string, data?: Record<string, unknown>): void {
    this.logSink(
      event,
      data === undefined ? undefined : (redactValue(data) as Record<string, unknown>),
    );
  }

  private buildDefaultBackend(
    config: SharedHostSupervisorConfig,
    log: LogSink,
    previous: SharedHostState | null,
  ): SharedHostHostBackend {
    const secrets = new Map<string, string>();
    const stableHome = path.join(sharedHostDirectory(config.globalStoragePath), "host-home");
    const resolveInstanceLayout = (instanceId: string): InstanceLayout => ({
      directory: path.join(config.globalStoragePath, "dsh-instances", instanceId),
      // Same DSH_HOME for every Host generation: DSH's persisted Sessions survive
      // a crash/restart; the ownership directory remains unique per process.
      home: stableHome,
    });
    return new DshInstanceManager({
      extensionPath: config.extensionPath,
      globalStoragePath: config.globalStoragePath,
      windowId: SHARED_HOST_SUPERVISOR_WINDOW_ID,
      windowSessionId: `supervisor-${this.supervisorId}`,
      windowIdentitySource: "shared-host-supervisor",
      windowProcessId: process.pid,
      previousWindowOwner: previous?.owner?.processCreationTime
        ? {
            sessionId: `supervisor-${previous.supervisorId}`,
            pid: previous.owner.pid,
            creationTime: previous.owner.processCreationTime,
          }
        : undefined,
      workspaceFolders: [],
      getActiveWorkspaceRoot: () => null,
      extensionVersion: config.extensionVersion,
      resolveInstanceLayout,
      secretStore: {
        get: async (key) => secrets.get(key),
        store: async (key, value) => {
          secrets.set(key, value);
        },
        delete: async (key) => {
          secrets.delete(key);
        },
      },
      log,
      env: { ...this.env, [SHARED_HOST_SHUTDOWN_ENV]: this.shutdownToken },
      platform: this.platform,
      getAutoStartCommand: () => config.autoStartCommand,
      getAutoStartTimeoutMs: () => config.autoStartTimeoutMs,
      getStopOnExit: () => true,
      redeemLaunchToken: async (launchUrl) => authenticateWithLaunchUrl(launchUrl),
      pluginDefinitions: config.pluginDefinitions,
      pluginSourceMode: config.pluginSourceMode,
    });
  }

  /** Acquire single ownership, clear a previous Host, listen, and publish state. */
  async start(): Promise<boolean> {
    fs.mkdirSync(sharedHostDirectory(this.config.globalStoragePath), { recursive: true });
    const claimId = sharedHostClaimInstanceId(this.config.globalStoragePath);
    const acquired = await acquireInstanceClaim({
      directory: path.join(sharedHostDirectory(this.config.globalStoragePath), "claims"),
      instanceId: claimId,
      kind: "host",
      waitMs: 750,
      leaseMs: 120_000,
      helperScript: path.join(this.config.extensionPath, "resources", "windows-host.exe"),
      log: (event, data) => this.log(`sharedHost.claim.${event}`, data),
    });
    if (!acquired.ok) {
      this.log("sharedHost.supervisor.claim-busy", { reason: acquired.reason });
      return false;
    }
    this.claim = acquired.claim;
    try {
      this.startedAtMs = this.now();
      const previous = readSharedHostState(this.config.globalStoragePath);
      this.supervisorGeneration =
        (previous.status === "ok" ? (previous.value?.supervisorGeneration ?? 0) : 0) + 1;
      this.hostGeneration = previous.status === "ok" ? (previous.value?.hostGeneration ?? 0) : 0;
      this.supervisorId = randomUUID();
      this.rpcToken = randomBytes(32).toString("hex");
      this.idleStartDeadlineMs = this.startedAtMs + 30_000;
      await this.captureOwnerIdentity();
      this.supervisorLifecycle = "starting";
      this.state = this.buildState(0);
      const previousState =
        previous.status === "ok" && previous.value !== undefined ? previous.value : null;
      const log: LogSink = (event, data) => this.log(event, data);
      this.backend =
        this.createBackend?.(this.config, log) ??
        this.buildDefaultBackend(this.config, log, previousState);
      await this.backend.initialize?.();

      if (
        previousState !== null &&
        previousState.lifecycle !== "stopped" &&
        (previousState.host !== null || previousState.leases.length > 0)
      ) {
        // A previous supervisor is gone (we hold the ownership claim). Its Host
        // may still exist; stop that exact identity before starting another one.
        const staleStop = await this.backend.stop("stale-supervisor", {
          gracefulMs: this.config.stopGraceMs,
        });
        this.log("sharedHost.supervisor.previous-host-stop", {
          previousSupervisorGeneration: previousState.supervisorGeneration,
          previousHostInstanceId: previousState.host?.instanceId ?? null,
          exitConfirmed: staleStop.exitConfirmed,
          action: staleStop.action,
          reason: staleStop.reason,
        });
      }

      const server = http.createServer((request, response) => {
        void this.handleHttp(request, response).catch((error: unknown) => {
          this.log("sharedHost.http.unhandled", { error: errorMessage(error) });
          if (!response.headersSent) {
            this.sendJson(response, 500, {
              ok: false,
              code: "INTERNAL",
              message: "shared host request failed",
            });
          } else {
            response.destroy();
          }
        });
      });
      server.on("upgrade", (request, socket, head) => {
        this.handleUpgrade(request, socket, head);
      });
      server.on("clientError", (_error, socket) => socket.destroy());
      this.server = server;
      const address = await new Promise<{ port: number }>((resolve, reject) => {
        server.once("error", reject);
        server.listen(0, "127.0.0.1", () => {
          server.removeListener("error", reject);
          const bound = server.address();
          if (bound === null || typeof bound === "string") {
            reject(new Error("shared host supervisor did not bind a TCP loopback port"));
            return;
          }
          resolve({ port: bound.port });
        });
      });
      this.supervisorLifecycle = "running";
      this.state = this.buildState(address.port);
      this.persistState(true);
      this.leaseTimer = setInterval(() => void this.tick(), 250);
      this.leaseTimer.unref?.();
      this.heartbeatTimer = setInterval(() => this.persistState(), 3_000);
      this.heartbeatTimer.unref?.();
      this.log("sharedHost.supervisor.ready", {
        supervisorGeneration: this.supervisorGeneration,
        supervisorPid: process.pid,
        rpcPort: address.port,
        hostGeneration: this.hostGeneration,
      });
      return true;
    } catch (error) {
      this.log("sharedHost.supervisor.start-failed", { error: errorMessage(error) });
      await this.cleanupAfterFailedStart();
      throw error;
    }
  }

  private async cleanupAfterFailedStart(): Promise<void> {
    this.clearTimers();
    if (this.server) {
      try {
        this.server.closeAllConnections();
        this.server.close();
      } catch {}
      this.server = null;
    }
    if (this.claim !== null) {
      try {
        await releaseInstanceClaim(this.claim, {
          log: (event, data) => this.log(event, data),
        });
      } catch {}
      this.claim = null;
    }
  }

  private async captureOwnerIdentity(): Promise<void> {
    try {
      const facts = await platformProbes(this.platform).process(process.pid);
      if (facts !== null && !isProbeFailed(facts)) {
        this.ownerProcessCreationTime = facts.creationTime;
        this.ownerExecutablePath = facts.executablePath;
      }
    } catch {
      // Identity diagnostics stay null. The kernel claim is the live-owner lock.
    }
  }

  /** Public supervisor status; never includes the RPC capability or broker tokens. */
  status(): SharedHostSupervisorStatus {
    const host = this.hostPublic;
    return {
      schema: SHARED_HOST_SCHEMA,
      protocolVersion: SHARED_HOST_PROTOCOL_VERSION,
      supervisorId: this.supervisorId,
      supervisorPid: process.pid,
      supervisorGeneration: this.supervisorGeneration,
      lifecycle: this.supervisorLifecycle,
      startedAt: iso(this.startedAtMs),
      uptimeMs: Math.max(0, this.now() - this.startedAtMs),
      host: host === null ? null : { ...host, lifecycle: this.hostLifecycle },
      leases: this.leaseSummaries(),
      recovery: { ...this.recovery },
      counts: { ...this.counts },
    };
  }

  waitForStop(): Promise<void> {
    return this.whenStopped;
  }

  async stopFromSignal(): Promise<void> {
    this.leases.clear();
    this.hostExpected = false;
    await this.requestDrain();
  }

  private leaseSummaries(): SharedHostLeaseSummary[] {
    return [...this.leases.values()].map((lease) => ({
      leaseId: lease.leaseId,
      windowId: lease.windowId,
      windowProcessId: lease.windowProcessId,
      registeredAt: lease.registeredAt,
      renewedAt: lease.renewedAt,
      expiresAt: lease.expiresAt,
    }));
  }

  private buildState(rpcPort: number): SharedHostState {
    const nowIso = iso(this.now());
    const owner: SharedHostOwnerRecord = {
      extensionId: "odango-chan.skill-studio-dsh",
      pid: process.pid,
      processCreationTime: this.ownerProcessCreationTime,
      executablePath: this.ownerExecutablePath,
      generation: this.supervisorGeneration,
      startedAt: iso(this.startedAtMs),
      heartbeatAt: nowIso,
    };
    return {
      schema: SHARED_HOST_SCHEMA,
      protocolVersion: SHARED_HOST_PROTOCOL_VERSION,
      lifecycle: this.supervisorLifecycle,
      extensionVersion: this.config.extensionVersion,
      supervisorId: this.supervisorId,
      supervisorGeneration: this.supervisorGeneration,
      owner,
      rpcPort,
      rpcToken: this.rpcToken,
      hostGeneration: this.hostGeneration,
      supervisorWindowId: SHARED_HOST_SUPERVISOR_WINDOW_ID,
      host: this.hostPublic,
      leases: this.leaseSummaries(),
      startedAt: iso(this.startedAtMs),
      updatedAt: nowIso,
      stoppedAt: null,
    };
  }

  private persistState(required = false): void {
    if (this.state === null) return;
    const nowMs = this.now();
    this.state = {
      ...this.state,
      lifecycle: this.supervisorLifecycle,
      rpcToken: this.rpcToken,
      rpcPort:
        this.server?.address() && typeof this.server.address() !== "string"
          ? ((this.server.address() as { port: number }).port ?? this.state.rpcPort)
          : this.state.rpcPort,
      hostGeneration: this.hostGeneration,
      host: this.hostPublic,
      leases: this.leaseSummaries(),
      updatedAt: iso(nowMs),
      owner: {
        ...this.state.owner,
        pid: process.pid,
        generation: this.supervisorGeneration,
        heartbeatAt: iso(nowMs),
      },
    };
    try {
      writeJsonAtomic(sharedHostStateFile(this.config.globalStoragePath), this.state);
    } catch (error) {
      this.log("sharedHost.state.write-failed", { error: errorMessage(error) });
      if (required) throw error;
    }
  }

  private publishHost(
    auth: HostAuth,
    record: InstanceRecord,
    startedNow: boolean,
  ): SharedHostPublicHost {
    if (startedNow) {
      const hadHost = this.hostEverStarted;
      this.hostGeneration += 1;
      this.hostEverStarted = true;
      this.counts.hostStarts += 1;
      if (hadHost) this.counts.hostRestarts += 1;
    }
    if (startedNow || this.hostAuth?.cookie !== auth.cookie) this.scripts = new PluginScripts();
    this.hostAuth = auth;
    const host: SharedHostPublicHost = {
      generation: this.hostGeneration,
      instanceId: record.instanceId,
      lifecycle: "running",
      pid: record.pid ?? null,
      servicePid: record.service?.pid ?? record.pid ?? null,
      authority: record.authority ?? auth.authority,
      port: record.port ?? auth.port,
      dshHome: record.dshHome,
      dshVersion: record.dshVersion ?? null,
      startedAt: record.startedAt ?? iso(this.now()),
      heartbeatAt: record.heartbeatAt ?? iso(this.now()),
      manualStop: false,
    };
    this.hostPublic = host;
    return host;
  }

  private createLease(
    windowId: string,
    windowProcessId: number,
  ): { lease: LeaseRecord; registration: SharedHostRegistration } {
    const nowMs = this.now();
    const ttl = this.config.leaseTtlMs ?? SHARED_HOST_LEASE_TTL_MS;
    for (const [leaseId, existing] of this.leases) {
      if (existing.windowId !== windowId) continue;
      // Extension Host reload re-registers the same logical window. Replace the
      // previous lease rather than double-counting the same VS Code window.
      this.leases.delete(leaseId);
    }
    const leaseId = `lease-${randomUUID()}`;
    const brokerToken = randomBytes(32).toString("hex");
    const lease: LeaseRecord = {
      leaseId,
      windowId,
      windowProcessId,
      registeredAt: iso(nowMs),
      renewedAt: iso(nowMs),
      expiresAt: iso(nowMs + ttl),
      expiresAtMs: nowMs + ttl,
      brokerToken,
    };
    this.reloadHold = null;
    this.leases.set(leaseId, lease);
    this.counts.leaseRegistrations += 1;
    const broker: SharedHostBrokerEndpoint = {
      authority: `127.0.0.1:${this.state?.rpcPort ?? 0}`,
      port: this.state?.rpcPort ?? 0,
      cookie: `${SHARED_HOST_BROKER_COOKIE}=${brokerToken}`,
    };
    return {
      lease,
      registration: {
        leaseId,
        broker,
        leaseTtlMs: ttl,
        renewIntervalMs: this.config.renewIntervalMs ?? SHARED_HOST_RENEW_INTERVAL_MS,
        status: this.status(),
      },
    };
  }

  private leaseFor(leaseId: string | undefined): LeaseRecord | null {
    if (typeof leaseId !== "string" || leaseId === "") return null;
    const lease = this.leases.get(leaseId);
    if (!lease) return null;
    if (lease.expiresAtMs <= this.now()) {
      this.leases.delete(leaseId);
      this.counts.leaseExpirations += 1;
      this.persistState();
      return null;
    }
    return lease;
  }

  private expireLeases(): boolean {
    const nowMs = this.now();
    let expired = false;
    for (const [leaseId, lease] of this.leases) {
      if (lease.expiresAtMs > nowMs) continue;
      this.leases.delete(leaseId);
      this.counts.leaseExpirations += 1;
      expired = true;
      this.log("sharedHost.lease.expired", {
        leaseId,
        windowId: lease.windowId,
        remainingLeases: this.leases.size,
      });
    }
    return expired;
  }

  private async changePlugins<T>(change: () => Promise<T>): Promise<T> {
    // Detach in-flight fills and bypass reuse throughout concurrent plugin changes.
    this.scripts = new PluginScripts();
    this.pluginChanges += 1;
    try {
      return await change();
    } finally {
      this.pluginChanges -= 1;
    }
  }

  private brokerLookup(): BrokerTargetLookup {
    return (incoming) => {
      const cookie = incoming.headers.cookie;
      if (cookie === undefined) return null;
      const values = Array.isArray(cookie) ? cookie : [cookie];
      let capability = "";
      for (const header of values) {
        for (const segment of header.split(";")) {
          const at = segment.indexOf("=");
          if (at < 0) continue;
          if (segment.slice(0, at).trim() !== SHARED_HOST_BROKER_COOKIE) continue;
          capability = segment.slice(at + 1).trim();
          break;
        }
        if (capability !== "") break;
      }
      if (capability === "") return null;
      let found: LeaseRecord | null = null;
      for (const lease of this.leases.values()) {
        const a = Buffer.from(capability, "utf8");
        const b = Buffer.from(lease.brokerToken, "utf8");
        if (a.length === b.length && timingSafeEqual(a, b)) {
          found = lease;
          break;
        }
      }
      if (found === null || found.expiresAtMs <= this.now()) return null;
      const hostAuth = this.hostAuth;
      if (hostAuth === null) return null;
      const target: BrokerTarget = {
        authority: hostAuth.authority,
        port: hostAuth.port,
        cookie: hostAuth.cookie,
        scripts: this.pluginChanges === 0 ? this.scripts : undefined,
      };
      return target;
    };
  }

  private authorized(request: http.IncomingMessage): boolean {
    const raw = request.headers[SHARED_HOST_AUTH_HEADER];
    const presented = Array.isArray(raw) ? (raw[0] ?? "") : (raw ?? "");
    const expected = this.rpcToken;
    const left = Buffer.from(presented, "utf8");
    const right = Buffer.from(expected, "utf8");
    return left.length === right.length && timingSafeEqual(left, right);
  }

  private sendJson(response: http.ServerResponse, status: number, body: unknown): void {
    if (response.headersSent) return;
    response.writeHead(status, {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    });
    response.end(JSON.stringify(body));
  }

  private async handleHttp(
    request: http.IncomingMessage,
    response: http.ServerResponse,
  ): Promise<void> {
    let parsedPath = "";
    try {
      parsedPath = new URL(request.url ?? "/", "http://shared-host.invalid").pathname;
    } catch {
      this.sendJson(response, 400, { ok: false, code: "BAD_URL", message: "bad request URL" });
      return;
    }
    if (parsedPath === SHARED_HOST_RPC_PATH) {
      await this.handleRpc(request, response);
      return;
    }
    if (this.brokerDebug) {
      this.log("sharedHost.broker.request", {
        method: request.method ?? null,
        path: parsedPath,
      });
    }
    handleBrokerHttp(request, response, this.brokerLookup(), (event, data) =>
      this.log(event, data),
    );
  }

  private handleUpgrade(request: http.IncomingMessage, socket: Duplex, head: Buffer): void {
    if (this.brokerDebug) {
      let pathname = request.url ?? "/";
      try {
        pathname = new URL(pathname, "http://shared-host.invalid").pathname;
      } catch {}
      this.log("sharedHost.broker.upgrade-request", { path: pathname });
    }
    handleBrokerUpgrade(request, socket, head, this.brokerLookup(), (event, data) =>
      this.log(event, data),
    );
  }

  private async readBody(request: http.IncomingMessage): Promise<string> {
    return await new Promise<string>((resolve, reject) => {
      let size = 0;
      const chunks: Buffer[] = [];
      request.on("data", (chunk: Buffer | string) => {
        const buffer = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
        size += buffer.length;
        if (size > SHARED_HOST_MAX_BODY_BYTES) {
          reject(new RpcError("BODY_TOO_LARGE", "request body is too large", 413));
          request.destroy();
          return;
        }
        chunks.push(buffer);
      });
      request.on("error", reject);
      request.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    });
  }

  private requireLease(leaseId: string | undefined): LeaseRecord {
    const lease = this.leaseFor(leaseId);
    if (lease === null) {
      throw new RpcError("LEASE_LOST", "this window has no active shared-host lease", 409);
    }
    return lease;
  }

  private async handleRpc(
    request: http.IncomingMessage,
    response: http.ServerResponse,
  ): Promise<void> {
    const rpcStartedAt = process.hrtime.bigint();
    const requestArrivalEpochMs = Date.now();
    const rawRequestId = request.headers[SHARED_HOST_RPC_ID_HEADER];
    const requestId =
      typeof rawRequestId === "string" && /^[0-9a-f-]{36}$/iu.test(rawRequestId)
        ? rawRequestId
        : null;
    if (request.method !== "POST") {
      this.sendJson(response, 405, { ok: false, code: "METHOD", message: "POST required" });
      return;
    }
    if (!this.authorized(request)) {
      this.sendJson(response, 401, {
        ok: false,
        code: "UNAUTHORIZED",
        message: "shared-host supervisor capability is missing or stale",
      });
      return;
    }
    let parsed: unknown;
    const bodyReadStartedAt = process.hrtime.bigint();
    try {
      parsed = JSON.parse(await this.readBody(request));
    } catch (error) {
      const status = error instanceof RpcError ? error.httpStatus : 400;
      const code = error instanceof RpcError ? error.code : "BAD_JSON";
      this.sendJson(response, status, { ok: false, code, message: errorMessage(error) });
      return;
    }
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      this.sendJson(response, 400, { ok: false, code: "BAD_REQUEST", message: "object expected" });
      return;
    }
    const body = parsed as { method?: unknown; leaseId?: unknown; params?: unknown };
    if (typeof body.method !== "string") {
      this.sendJson(response, 400, { ok: false, code: "BAD_METHOD", message: "method required" });
      return;
    }
    const params =
      typeof body.params === "object" && body.params !== null && !Array.isArray(body.params)
        ? (body.params as Record<string, unknown>)
        : {};
    const bodyReadMs = Number(process.hrtime.bigint() - bodyReadStartedAt) / 1_000_000;
    const preDispatchMs = Number(process.hrtime.bigint() - rpcStartedAt) / 1_000_000;
    const trace = traceStartupRpc(body.method);
    const rpcEventLoopDelay = trace && rpcDiagnostics ? startRpcProbe() : null;
    if (rpcEventLoopDelay) response.once("close", rpcEventLoopDelay.disable);
    try {
      const dispatchStartedAt = process.hrtime.bigint();
      const value = await this.dispatchRpc(
        body.method,
        typeof body.leaseId === "string" ? body.leaseId : undefined,
        params,
      );
      const dispatchMs = Number(process.hrtime.bigint() - dispatchStartedAt) / 1_000_000;
      if (trace && typeof value === "object" && value !== null) {
        const leaseId =
          body.method === "register" ? (value as { leaseId?: unknown }).leaseId : body.leaseId;
        if (typeof leaseId === "string") {
          const responseWriteStartedAt = process.hrtime.bigint();
          if (requestId !== null) response.setHeader(SHARED_HOST_RPC_ID_HEADER, requestId);
          response.once("finish", () => {
            rpcEventLoopDelay?.disable();
            this.log(
              body.method === "register"
                ? "sharedHost.rpc.register-timing"
                : "sharedHost.rpc.window-context-timing",
              {
                requestId,
                requestArrivalEpochMs,
                leaseId,
                bodyReadMs: Math.round(bodyReadMs * 10) / 10,
                preDispatchMs: Math.round(preDispatchMs * 10) / 10,
                dispatchMs: Math.round(dispatchMs * 10) / 10,
                responseWriteToFinishMs:
                  Math.round(
                    (Number(process.hrtime.bigint() - responseWriteStartedAt) / 1_000_000) * 10,
                  ) / 10,
                serverUntilResponseMs:
                  Math.round((Number(process.hrtime.bigint() - rpcStartedAt) / 1_000_000) * 10) /
                  10,
                responseFinishEpochMs: Date.now(),
                serverEventLoopDelay: rpcEventLoopDelay?.snapshot() ?? null,
              },
            );
          });
        }
      }
      this.sendJson(response, 200, { ok: true, value } satisfies SharedHostRpcResult);
    } catch (error) {
      rpcEventLoopDelay?.disable();
      const status = error instanceof RpcError ? error.httpStatus : 500;
      const code = error instanceof RpcError ? error.code : "INTERNAL";
      this.log("sharedHost.rpc.failed", { method: body.method, code, error: errorMessage(error) });
      this.sendJson(response, status, {
        ok: false,
        code,
        message: errorMessage(error),
      } satisfies SharedHostRpcResult);
    }
  }

  private async dispatchRpc(
    method: string,
    leaseId: string | undefined,
    params: Record<string, unknown>,
  ): Promise<unknown> {
    if (method === "register") {
      if (params.extensionVersion !== this.config.extensionVersion) {
        throw new RpcError(
          "VERSION_MISMATCH",
          "Shared Host changed version. Reload this VS Code window.",
        );
      }
      const windowId = params.windowId;
      const windowProcessId = params.windowProcessId;
      if (
        typeof windowId !== "string" ||
        !/^[A-Za-z0-9._:-]{1,128}$/u.test(windowId) ||
        !Number.isInteger(windowProcessId) ||
        (windowProcessId as number) <= 0
      ) {
        throw new RpcError(
          "BAD_REGISTRATION",
          "windowId and a positive windowProcessId are required",
        );
      }
      // An old register can already be on the wire when its client closes.
      // Never revoke a newer owner that was absent from the sender's snapshot.
      // Older clients omit this field, so keep their existing handshake valid.
      if (params.observedLeaseId !== undefined) {
        for (const lease of this.leases.values()) {
          if (lease.windowId === windowId && lease.leaseId !== params.observedLeaseId) {
            throw new RpcError("LEASE_CHANGED", "window registered after this snapshot", 409);
          }
        }
      }
      const registerStartedAt = this.now();
      const { registration } = this.createLease(windowId, windowProcessId as number);
      this.everHadLease = true;
      const persistStartedAt = this.now();
      this.persistState();
      const persistMs = Math.max(0, this.now() - persistStartedAt);
      this.log("sharedHost.lease.registered", {
        leaseId: registration.leaseId,
        windowId,
        windowProcessId,
        leaseCount: this.leases.size,
        persistMs,
        elapsedMs: Math.max(0, this.now() - registerStartedAt),
        eventLoopDelay: this.takeEventLoopDelaySnapshot(),
      });
      return registration;
    }
    const lease = this.requireLease(leaseId);
    switch (method) {
      case "renew": {
        const nowMs = this.now();
        lease.renewedAt = iso(nowMs);
        lease.expiresAtMs = nowMs + (this.config.leaseTtlMs ?? SHARED_HOST_LEASE_TTL_MS);
        lease.expiresAt = iso(lease.expiresAtMs);
        this.persistState();
        return { ...leaseSummary(lease), status: this.status() };
      }
      case "release": {
        this.leases.delete(lease.leaseId);
        // The only window can lose its Extension Host for several seconds
        // during Reload Window. Revoke its lease and broker token immediately.
        // Keep just the running Host for a bounded handoff. Explicit stop,
        // signal shutdown and crashed clients (lease expiry) never opt in.
        if (
          this.leases.size === 0 &&
          params.allowReload === true &&
          this.hostLifecycle === "running" &&
          !this.manualStop &&
          !this.drainStarted
        ) {
          const pid = params.mainPid;
          const mainPid =
            typeof pid === "number" && Number.isSafeInteger(pid) && pid > 0 ? pid : null;
          const graceMs = 20_000;
          this.reloadHold = { until: this.now() + graceMs, mainPid };
          this.log("sharedHost.reload.wait", { graceMs, hasMainPid: mainPid !== null });
        }
        this.persistState();
        this.log("sharedHost.lease.released", {
          leaseId: lease.leaseId,
          windowId: lease.windowId,
          leaseCount: this.leases.size,
        });
        if (this.leases.size === 0) void this.tick();
        return { released: true, leaseCount: this.leases.size };
      }
      case "status":
        return this.status();
      case "ensure-host":
        return this.howHostShouldBeStarted()
          ? { host: await this.ensureHostNow("rpc"), status: this.status() }
          : { host: null, status: this.status() };
      case "ensure-window":
        return await this.ensureWindowContext(lease, params);
      case "ensure-session":
        return await this.ensureWindowSession(lease, params);
      case "restart-host":
        return {
          host: await this.restartHostExplicit(lease),
          status: this.status(),
        };
      case "stop-host": {
        const result = await this.stopHostExplicit(lease);
        return { result, status: this.status() };
      }
      case "plugin-statuses":
        return await this.backendOrThrow().pluginStatuses();
      case "install-plugins": {
        const result = await this.changePlugins(() => this.backendOrThrow().installBPlugins());
        return {
          statuses: result.statuses,
          chatUsable: result.chatUsable,
          summary: result.summary,
          restartRequired: result.restartRequired,
        } satisfies SharedHostPluginResult;
      }
      case "manage-plugin": {
        const pluginId = params.pluginId;
        const action = params.action;
        if (typeof pluginId !== "string" || pluginId === "") {
          throw new RpcError("BAD_PLUGIN", "pluginId is required");
        }
        if (
          action !== "install" &&
          action !== "upgrade" &&
          action !== "enable" &&
          action !== "disable" &&
          action !== "uninstall"
        ) {
          throw new RpcError("BAD_PLUGIN_ACTION", "unsupported plugin action");
        }
        const result = await this.changePlugins(() =>
          this.backendOrThrow().managePlugin(pluginId, action),
        );
        return {
          status: result.status,
          restartRequired: result.restartRequired,
        } satisfies SharedHostPluginResult;
      }
      default:
        throw new RpcError("UNKNOWN_METHOD", `unknown shared-host RPC method: ${method}`);
    }
  }

  private backendOrThrow(): SharedHostHostBackend {
    if (this.backend === null)
      throw new RpcError("NOT_READY", "shared-host backend is not ready", 503);
    return this.backend;
  }

  private howHostShouldBeStarted(): boolean {
    return this.leases.size > 0;
  }

  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const run = this.queue.then(operation, operation);
    this.queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  private async ensureHostNow(trigger: string): Promise<SharedHostPublicHost> {
    if (this.hostOperation !== null) return await this.hostOperation;
    if (this.explicitOperation !== null) {
      await this.explicitOperation.catch(() => {});
      if (this.leases.size === 0) {
        throw new RpcError(
          "LEASE_REQUIRED",
          "cannot start the shared Host without an owning window",
        );
      }
    }
    if (this.hostOperation !== null) return await this.hostOperation;
    const run = this.enqueue(() => this.ensureHostOperation(trigger));
    this.hostOperation = run;
    run.then(
      () => {
        if (this.hostOperation === run) this.hostOperation = null;
      },
      () => {
        if (this.hostOperation === run) this.hostOperation = null;
      },
    );
    return await run;
  }

  private async ensureHostOperation(trigger: string): Promise<SharedHostPublicHost> {
    if (this.leases.size === 0) {
      throw new RpcError("LEASE_REQUIRED", "cannot start the shared Host without an owning window");
    }
    const intentChanged = this.manualStop || !this.hostExpected;
    this.manualStop = false;
    this.hostExpected = true;
    if (intentChanged) this.persistState();
    // A recently health-checked Host is already owned by this Supervisor. Do
    // not re-enter the full DSH manager/identity path for every window attach.
    // A stale result can only affect a connection attempt; the broker health
    // check and the Supervisor's next probe recover it. Destructive Stop still
    // performs its full process-identity verification.
    if (
      this.hostAuth !== null &&
      this.hostPublic !== null &&
      this.hostLifecycle === "running" &&
      !this.drainStarted &&
      this.consecutiveHealthFailures === 0 &&
      (trigger === "ensure-window" || this.now() < this.nextHealthAt)
    ) {
      const healthFresh = this.now() < this.nextHealthAt;
      this.log("sharedHost.host.reused", {
        trigger,
        reuseReason: healthFresh ? "health-fresh" : "window-attach-does-not-force-health-check",
        hostGeneration: this.hostGeneration,
        healthFreshUntil: iso(this.nextHealthAt),
      });
      return this.hostPublic;
    }
    // A routine ensure-host from another window must not make a healthy Host
    // look as if its generation disappeared. That transient state would make
    // other windows observe a false "host-ready" transition and force-reconnect
    // their Webviews unnecessarily.
    if (this.hostAuth === null) {
      this.hostLifecycle = "starting";
    } else if (this.hostLifecycle !== "running" && this.hostLifecycle !== "recovering") {
      this.hostLifecycle = "recovering";
    }
    this.persistState();
    try {
      const backend = this.backendOrThrow();
      const info = await backend.ensureInstance();
      const record = backend.record;
      if (record === null) throw new Error("shared DSH Host has no verified instance record");
      let auth = this.hostAuth;
      if (
        auth === null ||
        auth.instanceId !== info.instanceId ||
        auth.authority !== (record.authority ?? info.authority)
      ) {
        const redeemed = await backend.authenticate();
        if (redeemed === null) {
          throw new Error("shared DSH Host did not provide a redeemable native browser session");
        }
        auth = {
          instanceId: info.instanceId,
          authority: redeemed.authority,
          port: redeemed.port,
          cookie: redeemed.cookie,
        };
      }
      const isNewHost =
        this.hostAuth === null ||
        this.hostAuth.instanceId !== auth.instanceId ||
        this.hostAuth.authority !== auth.authority ||
        this.hostAuth.port !== auth.port;
      const host = this.publishHost(auth, record, isNewHost);
      this.hostLifecycle = "running";
      this.consecutiveHealthFailures = 0;
      this.recovery.active = false;
      this.recovery.consecutiveFailures = 0;
      this.recovery.nextRetryAt = null;
      this.recovery.lastError = null;
      if (trigger === "recovery" || trigger === "health-probe") {
        this.recovery.lastRecoveryAt = iso(this.now());
      }
      this.nextHealthAt =
        this.now() + (this.config.healthIntervalMs ?? SHARED_HOST_HEALTH_INTERVAL_MS);
      this.nextRecoveryAt = 0;
      this.persistState();
      this.log("sharedHost.host.ready", {
        trigger,
        hostGeneration: host.generation,
        hostInstanceId: host.instanceId,
        hostPid: host.pid,
        servicePid: host.servicePid,
        authority: host.authority,
        leases: this.leases.size,
      });
      return host;
    } catch (error) {
      this.hostLifecycle = this.hostAuth === null ? "failed" : "recovering";
      if (error instanceof UnsupportedDshError) {
        // A reconnect after a CLI upgrade may try again. Background recovery
        // cannot change the installed version and must not respawn the probe.
        this.hostExpected = false;
        this.recovery.active = false;
        this.recovery.nextRetryAt = null;
        this.recovery.lastError = error.message;
        this.persistState();
        throw error;
      }
      this.recovery.active = true;
      this.recovery.attempts += 1;
      if (trigger === "recovery" || trigger === "health-probe") {
        this.recovery.consecutiveFailures += 1;
      }
      this.recovery.lastError = errorMessage(error);
      const delay = this.backoffMs(this.recovery.consecutiveFailures + 1);
      this.nextRecoveryAt = this.now() + delay;
      this.recovery.nextRetryAt = iso(this.nextRecoveryAt);
      this.persistState();
      this.log("sharedHost.host.ensure-failed", {
        trigger,
        error: errorMessage(error),
        nextRetryAt: this.recovery.nextRetryAt,
        consecutiveFailures: this.recovery.consecutiveFailures,
      });
      throw error;
    }
  }

  private backoffMs(failureCount: number): number {
    const capped = Math.min(Math.max(0, failureCount - 1), 10);
    return Math.min(this.config.maxBackoffMs ?? SHARED_HOST_MAX_BACKOFF_MS, 750 * 2 ** capped);
  }

  private async recoverHost(trigger: string): Promise<void> {
    if (this.leases.size === 0 || !this.hostExpected || this.manualStop) return;
    try {
      await this.ensureHostNow(trigger);
    } catch {
      // The scheduled tick owns the bounded retry/backoff.
    }
  }

  private async probeHost(): Promise<boolean> {
    const auth = this.hostAuth;
    if (auth === null) return false;
    try {
      const response = await dshRequest(`http://${auth.authority}/`, {
        headers: { host: auth.authority, cookie: auth.cookie },
        timeoutMs: 2_000,
      });
      return response.status === 200 && response.body.includes("__DSH_BOOT__");
    } catch {
      return false;
    }
  }

  private async tick(): Promise<void> {
    if (this.tickBusy || this.shuttingDown) return;
    this.tickBusy = true;
    try {
      const changed = this.expireLeases();
      if (this.leases.size === 0) {
        const nowMs = this.now();
        const hold = this.reloadHold;
        if (hold && nowMs < hold.until) {
          // A PID is only a liveness hint. Never use it as a stop target.
          if (hold.mainPid === null || (await probeProcessAlive(hold.mainPid)) !== false) return;
          if (this.leases.size > 0 || this.reloadHold !== hold) return;
        }
        this.reloadHold = null;
        if (this.everHadLease || nowMs >= this.idleStartDeadlineMs) {
          this.hostExpected = false;
          if (this.explicitOperation === null && !this.drainStarted && nowMs >= this.nextDrainAt) {
            void this.requestDrain();
          }
        } else if (changed) {
          this.persistState();
        }
        return;
      }
      if (!this.hostExpected || this.manualStop) {
        if (changed) this.persistState();
        return;
      }
      if (this.hostOperation !== null || this.explicitOperation !== null) return;
      const nowMs = this.now();
      if (
        this.hostAuth !== null &&
        this.hostLifecycle === "running" &&
        nowMs >= this.nextHealthAt
      ) {
        this.nextHealthAt =
          nowMs + (this.config.healthIntervalMs ?? SHARED_HOST_HEALTH_INTERVAL_MS);
        const healthy = await this.probeHost();
        if (healthy) {
          this.consecutiveHealthFailures = 0;
          if (changed) this.persistState();
        } else {
          this.consecutiveHealthFailures += 1;
          // A busy DSH Host can miss one short probe while a Webview reloads.
          // Require several consecutive failures before declaring the Host
          // crashed; otherwise one slow response makes every other window see
          // a false host-ready transition and reconnect its Webview.
          if (this.consecutiveHealthFailures < 3) {
            this.log("sharedHost.host.health-failed", {
              attempts: this.consecutiveHealthFailures,
              hostGeneration: this.hostGeneration,
            });
            return;
          }
          this.counts.hostCrashes += 1;
          this.consecutiveHealthFailures = 0;
          this.hostLifecycle = "recovering";
          this.recovery.active = true;
          this.recovery.lastError = "host health probe failed";
          this.recovery.nextRetryAt = iso(nowMs);
          this.nextRecoveryAt = nowMs;
          this.persistState();
          this.log("sharedHost.host.unreachable", {
            hostGeneration: this.hostGeneration,
            hostInstanceId: this.hostAuth?.instanceId ?? null,
          });
          void this.recoverHost("health-probe");
        }
        return;
      }
      if (
        this.hostLifecycle === "recovering" &&
        nowMs >= this.nextRecoveryAt &&
        this.hostAuth !== null
      ) {
        void this.recoverHost("recovery");
        return;
      }
      if (
        this.hostAuth === null &&
        this.hostLifecycle !== "running" &&
        nowMs >= this.nextRecoveryAt
      ) {
        void this.recoverHost("scheduled");
        return;
      }
      if (changed) this.persistState();
    } finally {
      this.tickBusy = false;
    }
  }

  private explicit<T>(operation: () => Promise<T>): Promise<T> {
    if (this.explicitOperation !== null) {
      return this.explicitOperation as Promise<T>;
    }
    const run = this.enqueue(operation);
    this.explicitOperation = run;
    run.then(
      () => {
        if (this.explicitOperation === run) this.explicitOperation = null;
      },
      () => {
        if (this.explicitOperation === run) this.explicitOperation = null;
      },
    );
    return run;
  }

  private async restartHostExplicit(lease: LeaseRecord): Promise<SharedHostPublicHost> {
    return await this.explicit(async () => {
      this.requireLease(lease.leaseId);
      this.manualStop = false;
      this.hostExpected = true;
      this.hostLifecycle = "stopping";
      this.persistState();
      const stop = await this.stopBackendHost("shared-host-restart", "restart");
      if (!stop.exitConfirmed) {
        this.hostLifecycle = this.hostAuth === null ? "failed" : "recovering";
        this.recovery.lastError = `restart stop unconfirmed: ${stop.reason}`;
        this.recovery.nextRetryAt = iso(this.now() + this.backoffMs(2));
        this.nextRecoveryAt = this.now() + this.backoffMs(2);
        this.persistState();
        throw new RpcError(
          "STOP_UNCONFIRMED",
          `cannot restart: the previous Host was not proven stopped (${stop.reason})`,
          409,
        );
      }
      this.hostAuth = null;
      this.hostPublic = this.hostPublic
        ? { ...this.hostPublic, lifecycle: "stopped", manualStop: false }
        : null;
      this.hostLifecycle = "starting";
      this.persistState();
      return await this.ensureHostOperation("explicit-restart");
    });
  }

  private async stopHostExplicit(lease: LeaseRecord): Promise<StopResult> {
    return await this.explicit(async () => {
      this.requireLease(lease.leaseId);
      this.manualStop = true;
      this.hostExpected = false;
      this.hostLifecycle = "stopping";
      this.counts.explicitStops += 1;
      this.persistState();
      const stop = await this.stopBackendHost("shared-host-explicit-stop", "explicit-stop");
      if (stop.exitConfirmed) {
        this.hostAuth = null;
        this.hostLifecycle = "stopped";
        if (this.hostPublic !== null) {
          this.hostPublic = {
            ...this.hostPublic,
            lifecycle: "stopped",
            manualStop: true,
            heartbeatAt: iso(this.now()),
          };
        }
      } else {
        this.hostLifecycle = "failed";
        this.recovery.lastError = `explicit stop unconfirmed: ${stop.reason}`;
      }
      this.persistState();
      this.log("sharedHost.host.explicit-stop", {
        exitConfirmed: stop.exitConfirmed,
        action: stop.action,
        reason: stop.reason,
      });
      return stop;
    });
  }

  private requestDrain(): Promise<void> {
    if (this.explicitOperation !== null) return this.explicitOperation.then(() => undefined);
    return this.explicit(async () => {
      if (this.leases.size > 0) return;
      this.drainStarted = true;
      this.hostExpected = false;
      const hadHost =
        this.hostAuth !== null ||
        this.hostLifecycle === "running" ||
        this.hostLifecycle === "recovering" ||
        this.hostLifecycle === "failed" ||
        this.backend?.record !== null;
      if (!hadHost) {
        await this.shutdown();
        return;
      }
      this.hostLifecycle = "stopping";
      this.persistState();
      const stop = await this.stopBackendHost("shared-host-last-window-exit", "last-window-exit");
      this.log("sharedHost.host.last-window-stop", {
        exitConfirmed: stop.exitConfirmed,
        action: stop.action,
        reason: stop.reason,
      });
      if (!stop.exitConfirmed) {
        this.hostLifecycle = "failed";
        this.recovery.lastError = `last-window stop unconfirmed: ${stop.reason}`;
        this.nextDrainAt = this.now() + this.backoffMs(2);
        this.drainStarted = false;
        this.persistState();
        return;
      }
      this.hostAuth = null;
      this.hostLifecycle = "stopped";
      if (this.hostPublic !== null) {
        this.hostPublic = { ...this.hostPublic, lifecycle: "stopped", manualStop: false };
      }
      this.persistState();
      if (this.leases.size > 0) {
        this.drainStarted = false;
        return;
      }
      await this.shutdown();
    });
  }

  private clearTimers(): void {
    this.eventLoopDelay?.disable();
    if (this.leaseTimer) clearInterval(this.leaseTimer);
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    this.leaseTimer = null;
    this.heartbeatTimer = null;
  }

  /**
   * Ask DSH to dispose its own runtime first. The route is authenticated by the
   * normal Host session plus a process-lifetime token, and only exists on a
   * shared Host that received the token. If the plugin/route is unavailable or
   * the process does not exit within the bounded grace, the existing identity-
   * verified force path remains the fallback.
   */
  private async stopBackendHost(reason: string, trigger: string): Promise<StopResult> {
    const graceful = await this.requestGracefulHostShutdown(trigger);
    const backend = this.backendOrThrow();
    return await backend.stop(reason, graceful ? {} : { gracefulMs: this.config.stopGraceMs });
  }

  private async requestGracefulHostShutdown(trigger: string): Promise<boolean> {
    const auth = this.hostAuth;
    const record = this.backend?.record ?? null;
    if (auth === null || record === null) return false;
    const startedAt = this.now();
    const accepted = await new Promise<boolean>((resolve) => {
      let settled = false;
      const finish = (value: boolean): void => {
        if (settled) return;
        settled = true;
        resolve(value);
      };
      const request = http.request(
        {
          hostname: "127.0.0.1",
          port: auth.port,
          path: SHARED_HOST_SHUTDOWN_PATH,
          method: "POST",
          headers: {
            "content-length": "0",
            host: auth.authority,
            cookie: auth.cookie,
            [SHARED_HOST_SHUTDOWN_HEADER]: this.shutdownToken,
          },
        },
        (response) => {
          response.once("error", () => finish(false));
          response.once("close", () => {
            if (!response.complete) finish(false);
          });
          response.resume();
          response.on("end", () =>
            finish(
              response.complete && (response.statusCode === 202 || response.statusCode === 204),
            ),
          );
        },
      );
      request.setTimeout(Math.min(2_000, Math.max(100, this.config.stopGraceMs)), () =>
        request.destroy(new Error("graceful shutdown request timed out")),
      );
      request.on("error", () => finish(false));
      request.end();
    });
    if (!accepted) {
      this.log("sharedHost.host.graceful-stop-unavailable", { trigger });
      return false;
    }
    const deadline = startedAt + Math.max(0, this.config.stopGraceMs);
    let gone = false;
    while (this.now() <= deadline) {
      const alive = await this.hostProcessAlive(record);
      if (alive === false) {
        gone = true;
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    this.log("sharedHost.host.graceful-stop", {
      trigger,
      accepted: true,
      exited: gone,
      elapsedMs: Math.max(0, this.now() - startedAt),
    });
    return gone;
  }

  /** True, false, or null when process identity cannot be proven right now. */
  private async hostProcessAlive(record: InstanceRecord): Promise<boolean | null> {
    const pid = record.service?.pid ?? record.pid;
    if (!Number.isInteger(pid) || pid <= 0) return null;
    if (this.platform === "win32" || this.platform === "darwin") {
      try {
        const probe = platformProbes(this.platform).process;
        const facts = await probe(pid, { platform: this.platform });
        if (facts === null) return false;
        if (isProbeFailed(facts)) return null;
        const creationTime = record.service?.creationTime ?? record.processCreationTime;
        if (
          creationTime !== null &&
          creationTime !== undefined &&
          facts.creationTime !== creationTime
        ) {
          return false;
        }
        return true;
      } catch {
        return null;
      }
    }
    try {
      process.kill(pid, 0);
      return true;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException | null)?.code;
      if (code === "ESRCH") return false;
      if (code === "EPERM") return true;
      return null;
    }
  }

  private async shutdown(): Promise<void> {
    if (this.shuttingDown) return;
    if (this.leases.size > 0) return;
    this.shuttingDown = true;
    this.supervisorLifecycle = "stopping";
    this.persistState();
    this.clearTimers();
    this.log("sharedHost.supervisor.stopping", { supervisorGeneration: this.supervisorGeneration });
    if (this.server) {
      const server = this.server;
      try {
        server.closeAllConnections();
        await new Promise<void>((resolve) => server.close(() => resolve()));
      } catch {}
      this.server = null;
    }
    if (this.claim !== null) {
      try {
        await releaseInstanceClaim(this.claim, {
          log: (event, data) => this.log(event, data),
        });
      } catch (error) {
        this.log("sharedHost.claim.release-failed", { error: errorMessage(error) });
      }
      this.claim = null;
    }
    this.supervisorLifecycle = "stopped";
    this.rpcToken = "";
    this.persistState();
    this.log("sharedHost.supervisor.stopped", {
      supervisorGeneration: this.supervisorGeneration,
      stoppedAt: iso(this.now()),
    });
    this.resolveStopped();
    this.onStopped?.();
  }

  private async ensureWindowContext(
    lease: LeaseRecord,
    params: Record<string, unknown>,
  ): Promise<SharedHostWindowContext> {
    const startedAt = process.hrtime.bigint();
    let ensureHostMs = 0;
    let ensureSessionMs = 0;
    let statusMs = 0;
    try {
      let phaseStartedAt = process.hrtime.bigint();
      const host = await this.ensureHostNow("ensure-window");
      ensureHostMs = Number(process.hrtime.bigint() - phaseStartedAt) / 1_000_000;

      phaseStartedAt = process.hrtime.bigint();
      const session = await this.ensureWindowSession(lease, params, host.generation);
      ensureSessionMs = Number(process.hrtime.bigint() - phaseStartedAt) / 1_000_000;

      // Never label a Session obtained from an earlier Host with a newer generation.
      this.requireSessionOwner(lease, host.generation);
      phaseStartedAt = process.hrtime.bigint();
      const status = this.status();
      statusMs = Number(process.hrtime.bigint() - phaseStartedAt) / 1_000_000;
      return { host, session, status };
    } finally {
      this.log("sharedHost.window-context.timing", {
        leaseId: lease.leaseId,
        windowId: lease.windowId,
        ensureHostMs: Math.round(ensureHostMs * 10) / 10,
        ensureSessionMs: Math.round(ensureSessionMs * 10) / 10,
        statusMs: Math.round(statusMs * 10) / 10,
        totalMs: Math.round((Number(process.hrtime.bigint() - startedAt) / 1_000_000) * 10) / 10,
      });
    }
  }

  private requireSessionOwner(lease: LeaseRecord, generation: number): HostAuth {
    this.requireLease(lease.leaseId);
    if (
      this.hostAuth === null ||
      this.hostGeneration !== generation ||
      this.hostLifecycle !== "running"
    ) {
      throw new RpcError("HOST_NOT_READY", "shared DSH Host changed during window attachment", 503);
    }
    return this.hostAuth;
  }

  private async ensureWindowSession(
    lease: LeaseRecord,
    params: Record<string, unknown>,
    generation?: number,
  ): Promise<SharedHostWindowSession> {
    if (generation === undefined && this.hostAuth === null) {
      await this.ensureHostNow("ensure-session");
    }
    const current = generation ?? this.hostGeneration;
    const auth = this.requireSessionOwner(lease, current);
    // Open Folder can reuse a window ID while its retired lease is still awaiting DSH.
    // Only identical attachments in the same Host generation may share a result.
    const key = JSON.stringify([
      lease.leaseId,
      current,
      params.workspacePath,
      params.preferredSessionId,
    ]);
    let run = this.sessionOperations.get(key);
    if (!run) {
      run = this.doEnsureWindowSession(lease, params, auth, current).finally(() => {
        this.sessionOperations.delete(key);
      });
      this.sessionOperations.set(key, run);
    }
    const session = await run;
    this.requireSessionOwner(lease, current);
    return session;
  }

  private async doEnsureWindowSession(
    lease: LeaseRecord,
    params: Record<string, unknown>,
    auth: HostAuth,
    generation: number,
  ): Promise<SharedHostWindowSession> {
    const record = this.backend?.record ?? null;
    if (record === null) {
      throw new RpcError("HOST_NOT_READY", "shared DSH Host is not available", 503);
    }
    const preferred = params.preferredSessionId;
    if (typeof preferred === "string" && isSafeSessionId(preferred)) {
      const lookupStartedAt = process.hrtime.bigint();
      const lookup = sessionStoreContains(record.dshHome, preferred);
      this.log("sharedHost.window-session.lookup", {
        leaseId: lease.leaseId,
        windowId: lease.windowId,
        elapsedMs:
          Math.round((Number(process.hrtime.bigint() - lookupStartedAt) / 1_000_000) * 10) / 10,
        exists: lookup.exists,
        reason: lookup.reason,
      });
      if (lookup.exists) {
        return { sessionId: preferred, workspaceId: null, created: false };
      }
    }
    let workspacePath =
      typeof params.workspacePath === "string" && params.workspacePath.trim() !== ""
        ? params.workspacePath
        : "";
    if (workspacePath === "") {
      workspacePath = sharedHostWindowWorkspace(this.config.globalStoragePath, lease.windowId);
      fs.mkdirSync(workspacePath, { recursive: true });
    }
    try {
      const stat = fs.statSync(workspacePath);
      if (!stat.isDirectory() || !path.isAbsolute(workspacePath)) {
        throw new Error("workspace path is not an absolute directory");
      }
    } catch (error) {
      throw new RpcError("WORKSPACE_INVALID", `cannot use Workspace path: ${errorMessage(error)}`);
    }
    const workspaceResponse = await this.dshApiCall(
      auth,
      "workspace/create",
      { request: { path: workspacePath } },
      20_000,
    );
    this.requireSessionOwner(lease, generation);
    const workspaceId = readNestedString(workspaceResponse, ["workspace", "workspaceId"]);
    if (workspaceId === null) {
      throw new RpcError("WORKSPACE_CREATE_FAILED", "DSH did not return a Workspace id", 502);
    }
    const sessionResponse = await this.dshApiCall(
      auth,
      "session/create",
      { request: { workspaceId } },
      20_000,
    );
    this.requireSessionOwner(lease, generation);
    const sessionId =
      readNestedString(sessionResponse, ["sessionId"]) ??
      readNestedString(sessionResponse, ["session", "sessionId"]);
    if (sessionId === null || !isSafeSessionId(sessionId)) {
      throw new RpcError("SESSION_CREATE_FAILED", "DSH did not return a Session id", 502);
    }
    this.log("sharedHost.window-session.created", {
      windowId: lease.windowId,
      workspaceId,
      sessionId,
      workspacePath,
    });
    return { sessionId, workspaceId, created: true };
  }

  private dshApiCall(
    auth: HostAuth,
    method: string,
    args: unknown,
    timeoutMs: number,
  ): Promise<unknown> {
    return new Promise<unknown>((resolve, reject) => {
      const body = JSON.stringify({
        type: "client-request",
        rpcId: randomUUID(),
        method,
        payload: { args },
      });
      const request = http.request(
        {
          hostname: "127.0.0.1",
          port: auth.port,
          path: `/api/${method}`,
          method: "POST",
          headers: {
            "content-type": "application/json",
            "content-length": Buffer.byteLength(body),
            cookie: auth.cookie,
            host: auth.authority,
          },
        },
        (response) => {
          const chunks: Buffer[] = [];
          response.once("error", (error) =>
            reject(new RpcError("DSH_API_TRANSPORT", errorMessage(error), 502)),
          );
          response.once("close", () => {
            if (!response.complete)
              reject(new RpcError("DSH_API_TRANSPORT", "incomplete DSH response", 502));
          });
          response.on("data", (chunk: Buffer) => chunks.push(chunk));
          response.on("end", () => {
            const text = Buffer.concat(chunks).toString("utf8");
            let parsed: unknown;
            try {
              parsed = JSON.parse(text);
            } catch {
              reject(
                new RpcError(
                  `${method.toUpperCase().replaceAll("/", "_")}_FAILED`,
                  `DSH API ${method} returned HTTP ${response.statusCode ?? 0}`,
                  502,
                ),
              );
              return;
            }
            const record = parsed as {
              result?: { ok?: unknown; value?: unknown; error?: unknown };
            };
            if (response.statusCode === 200 && record.result?.ok === true) {
              resolve(record.result.value);
              return;
            }
            reject(
              new RpcError(
                "DSH_API_FAILED",
                `DSH API ${method} failed (HTTP ${response.statusCode ?? 0})`,
                502,
              ),
            );
          });
        },
      );
      request.setTimeout(timeoutMs, () =>
        request.destroy(new Error(`DSH API ${method} timed out`)),
      );
      request.on("error", (error) => {
        reject(new RpcError("DSH_API_TRANSPORT", errorMessage(error), 502));
      });
      request.end(body);
    });
  }
}

function leaseSummary(lease: LeaseRecord): SharedHostLeaseSummary {
  return {
    leaseId: lease.leaseId,
    windowId: lease.windowId,
    windowProcessId: lease.windowProcessId,
    registeredAt: lease.registeredAt,
    renewedAt: lease.renewedAt,
    expiresAt: lease.expiresAt,
  };
}

function readNestedString(value: unknown, pathParts: readonly string[]): string | null {
  let cursor: unknown = value;
  for (const part of pathParts) {
    if (typeof cursor !== "object" || cursor === null || Array.isArray(cursor)) return null;
    cursor = (cursor as Record<string, unknown>)[part];
  }
  return typeof cursor === "string" && cursor !== "" ? cursor : null;
}

async function runFromEnvironment(): Promise<void> {
  const configPath = process.env.SSN_SHARED_HOST_CONFIG;
  if (typeof configPath !== "string" || configPath === "") {
    throw new Error("SSN_SHARED_HOST_CONFIG is required for the shared-host supervisor");
  }
  const config = JSON.parse(fs.readFileSync(configPath, "utf8")) as SharedHostSupervisorConfig;
  if (config.schema !== SHARED_HOST_SCHEMA) {
    throw new Error("shared-host supervisor config schema mismatch");
  }
  const supervisor = new SharedHostSupervisor({ config });
  const running = await supervisor.start();
  if (!running) return;
  const signalStop = (): void => {
    void supervisor.stopFromSignal().catch((error: unknown) => {
      process.stdout.write(`sharedHost.signal-stop-failed ${errorMessage(error)}\n`);
    });
  };
  process.once("SIGTERM", signalStop);
  process.once("SIGINT", signalStop);
  await supervisor.waitForStop();
  try {
    fs.rmSync(configPath, { force: true });
  } catch {}
}

if (require.main === module) {
  void runFromEnvironment().then(
    () => {
      process.exitCode = 0;
    },
    (error: unknown) => {
      process.stdout.write(`sharedHost.supervisor.fatal ${errorMessage(error)}\n`);
      process.exitCode = 1;
    },
  );
}

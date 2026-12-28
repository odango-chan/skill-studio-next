/**
 * VS Code-window client for the shared-host supervisor.
 *
 * The client owns one renewable lease per logical window. It never receives the
 * DSH launch token or browser-session cookie: the LocalAdapter receives only a
 * per-lease broker capability whose authority is the supervisor's loopback port.
 */

import { spawn } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { monitorEventLoopDelay } from "node:perf_hooks";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import type { LogSink, Platform, ProcessProbeAnswer, StopResult } from "../instance/contracts.js";
import type { ManagedPluginAction } from "../instance/manager.js";
import { isProbeFailed, probeDarwinProcess, probeWindowsProcess } from "../instance/probes.js";
import type { PluginResourceMode } from "../plugins/bundled-plugin-path.js";
import type { PluginDefinition, PluginStatus } from "../plugins/plugin-manager.js";
import {
  SHARED_HOST_AUTH_HEADER,
  SHARED_HOST_LEASE_TTL_MS,
  SHARED_HOST_MAX_BODY_BYTES,
  SHARED_HOST_PROTOCOL_VERSION,
  SHARED_HOST_RENEW_INTERVAL_MS,
  SHARED_HOST_RPC_PATH,
  SHARED_HOST_RPC_TIMEOUT_MS,
  SHARED_HOST_SCHEMA,
  SHARED_HOST_START_TIMEOUT_MS,
  type SharedHostBrokerEndpoint,
  type SharedHostPluginResult,
  type SharedHostPublicHost,
  type SharedHostRegistration,
  type SharedHostRpcResult,
  type SharedHostState,
  type SharedHostSupervisorConfig,
  type SharedHostSupervisorStatus,
  type SharedHostWindowContext,
  type SharedHostWindowSession,
} from "./protocol.js";
import { readSharedHostState, sharedHostDirectory, writeJsonAtomic } from "./storage.js";

const CONFIG_SCHEMA = SHARED_HOST_SCHEMA;
const REGISTRATION_WAIT_MS = 25_000;
const REGISTRATION_POLL_MS = 150;
const MAX_RECOVERY_ATTEMPTS = 4;

export class SharedHostClientError extends Error {
  readonly code: string;

  constructor(code: string, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "SharedHostClientError";
    this.code = code;
  }
}

export interface SharedHostChangeEvent {
  type: "host-restarted" | "host-ready" | "host-unavailable";
  hostGeneration: number | null;
  manualStop: boolean;
  status: SharedHostSupervisorStatus;
}

export type SharedHostChangeListener = (event: SharedHostChangeEvent) => void;

export interface SharedHostClientOptions {
  extensionPath: string;
  globalStoragePath: string;
  extensionVersion: string;
  pluginDefinitions: PluginDefinition[];
  pluginSourceMode: PluginResourceMode;
  autoStartCommand: string;
  autoStartTimeoutMs: number;
  windowId: string;
  windowProcessId?: number;
  log?: LogSink;
  env?: NodeJS.ProcessEnv;
  platform?: Platform;
  now?: () => number;
  spawnProcess?: typeof spawn;
  probeSupervisorProcess?: (pid: number) => Promise<ProcessProbeAnswer>;
  signalSupervisorProcess?: (pid: number, signal: NodeJS.Signals) => void;
  nodeExecutable?: string;
  supervisorScript?: string;
  keeperScript?: string;
  leaseTtlMs?: number;
  renewIntervalMs?: number;
  healthIntervalMs?: number;
  stopGraceMs?: number;
  maxBackoffMs?: number;
}

class RpcError extends Error {
  readonly code: string;
  readonly status: number;
  readonly method: string;

  constructor(code: string, message: string, status: number, method: string) {
    super(message);
    this.name = "SharedHostRpcError";
    this.code = code;
    this.status = status;
    this.method = method;
  }
}

interface LeaseState extends SharedHostRegistration {
  rpcToken: string;
  supervisorId: string;
  expiresAtMs: number;
  renewIntervalMs: number;
}

export class SharedHostClient {
  private readonly options: SharedHostClientOptions;
  private readonly logSink: LogSink;
  private readonly now: () => number;
  private readonly platform: Platform;
  private readonly env: NodeJS.ProcessEnv;
  private readonly windowId: string;
  private readonly windowProcessId: number;
  private readonly spawnProcess: typeof spawn;
  private readonly listeners = new Set<SharedHostChangeListener>();
  private readonly config: Omit<SharedHostSupervisorConfig, "schema" | "windowId">;

  // Keep authenticated loopback RPCs on a window-local connection pool.
  private readonly rpcAgent = new http.Agent({ keepAlive: true });
  private lease: LeaseState | null = null;
  private lastStatus: SharedHostSupervisorStatus | null = null;
  private lastHostGeneration: number | null = null;
  private lastHostLifecycle: string | null = null;
  private hostRequested = false;
  private closed = false;
  private registerInFlight: Promise<void> | null = null;
  private lastRegistrationTransportTiming: {
    requestId: string;
    requestStartedAtEpochMs: number;
    responseHeadersAtEpochMs: number;
    responseCompleteAtEpochMs: number;
    clientEventLoopDelay: { meanMs: number | null; p99Ms: number | null; maxMs: number | null };
    socketAssignedMs: number | null;
    socketConnectMs: number | null;
    requestFlushedMs: number | null;
    responseHeadersMs: number | null;
    responseCompleteMs: number | null;
    responseParseMs: number | null;
    reusedSocket: boolean | null;
  } | null = null;
  private lastWindowContextTransportTiming: {
    requestId: string;
    requestStartedAtEpochMs: number;
    responseHeadersAtEpochMs: number;
    responseCompleteAtEpochMs: number;
    clientEventLoopDelay: { meanMs: number | null; p99Ms: number | null; maxMs: number | null };
    socketAssignedMs: number | null;
    socketConnectMs: number | null;
    requestFlushedMs: number | null;
    responseHeadersMs: number | null;
    responseCompleteMs: number | null;
    responseParseMs: number | null;
    reusedSocket: boolean | null;
  } | null = null;
  private lastRegistrationTiming: {
    upgradeWaitMs: number;
    registerRpcMs: number | null;
    requestToLeaseMs?: number | null;
    rpcTransportTiming?: {
      requestId: string;
    requestStartedAtEpochMs: number;
    responseHeadersAtEpochMs: number;
    responseCompleteAtEpochMs: number;
    clientEventLoopDelay: { meanMs: number | null; p99Ms: number | null; maxMs: number | null };
    socketAssignedMs: number | null;
      socketConnectMs: number | null;
      requestFlushedMs: number | null;
      responseHeadersMs: number | null;
      responseCompleteMs: number | null;
      responseParseMs: number | null;
      reusedSocket: boolean | null;
    } | null;
    totalMs: number;
    path: "existing" | "spawned";
  } | null = null;
  private spawnInFlight: Promise<void> | null = null;
  private renewInFlight: Promise<void> | null = null;
  private recoverInFlight: Promise<void> | null = null;
  private renewTimer: NodeJS.Timeout | null = null;
  private recoveryFailures = 0;

  constructor(options: SharedHostClientOptions) {
    this.options = options;
    this.logSink = options.log ?? (() => {});
    this.now = options.now ?? (() => Date.now());
    this.platform = options.platform ?? process.platform;
    this.env = options.env ?? process.env;
    this.windowId = options.windowId;
    this.windowProcessId = options.windowProcessId ?? process.pid;
    this.spawnProcess = options.spawnProcess ?? spawn;
    this.config = {
      extensionPath: options.extensionPath,
      globalStoragePath: options.globalStoragePath,
      extensionVersion: options.extensionVersion,
      pluginDefinitions: options.pluginDefinitions,
      pluginSourceMode: options.pluginSourceMode,
      autoStartCommand: options.autoStartCommand,
      autoStartTimeoutMs: options.autoStartTimeoutMs,
      leaseTtlMs: options.leaseTtlMs ?? SHARED_HOST_LEASE_TTL_MS,
      renewIntervalMs: options.renewIntervalMs ?? SHARED_HOST_RENEW_INTERVAL_MS,
      healthIntervalMs: options.healthIntervalMs ?? 1_000,
      stopGraceMs: options.stopGraceMs ?? 5_000,
      maxBackoffMs: options.maxBackoffMs ?? 30_000,
    };
  }

  private log(event: string, data?: Record<string, unknown>): void {
    this.logSink(`sharedHost.client.${event}`, data);
  }

  onHostChange(listener: SharedHostChangeListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Read-only credential-free view of the last supervisor status. */
  statusSnapshot(): SharedHostSupervisorStatus | null {
    return this.lastStatus;
  }

  broker(): SharedHostBrokerEndpoint | null {
    return this.lease === null ? null : { ...this.lease.broker };
  }

  hasLease(): boolean {
    return this.lease !== null && !this.closed;
  }

  /** Register this window (or replace its stale lease) before any Host request. */
  async ensureRegistered(): Promise<void> {
    if (this.closed) throw new SharedHostClientError("CLOSED", "shared-host client is closed");
    if (this.lease !== null && this.now() < this.lease.expiresAtMs) return;
    if (this.registerInFlight !== null) return await this.registerInFlight;
    const run = this.registerWithRecovery().finally(() => {
      if (this.registerInFlight === run) this.registerInFlight = null;
    });
    this.registerInFlight = run;
    return await run;
  }

  private async waitForUpgrade(): Promise<SharedHostState | null> {
    const deadline = Date.now() + REGISTRATION_WAIT_MS;
    let logged = false;
    let retirementAttempted = false;
    for (;;) {
      if (this.closed) throw new SharedHostClientError("CLOSED", "shared-host client is closed");
      const state = readSharedHostState(this.options.globalStoragePath).value;
      if (!state || state.lifecycle === "stopped") return null;
      if (state.extensionVersion === this.config.extensionVersion) return state;

      const leasesExpired =
        Array.isArray(state.leases) &&
        state.leases.every((lease) => {
          const expiresAt = Date.parse(lease.expiresAt);
          return Number.isFinite(expiresAt) && expiresAt <= Date.now();
        });
      if (!retirementAttempted && leasesExpired) {
        retirementAttempted = true;
        const retired = await this.retireExpiredLegacySupervisor(state);
        if (retired) {
          this.log("upgrade-legacy-supervisor-stopped", {
            previousVersion: state.extensionVersion ?? "unversioned",
            ownerPid: state.owner.pid,
          });
          continue;
        }
      }

      // A live lease always wins over an upgrade. Never signal an old
      // supervisor while any window lease is still within its advertised TTL.
      if (!logged) {
        logged = true;
        this.log("upgrade-wait", {
          previousVersion: state.extensionVersion ?? "unversioned",
          extensionVersion: this.config.extensionVersion,
          ownerPid: state.owner.pid,
        });
      }
      if (Date.now() >= deadline)
        throw new SharedHostClientError(
          "VERSION_MISMATCH",
          `Shared Host ${state.extensionVersion ?? "unversioned"} (PID ${state.owner.pid}) is still active or has an unexpired lease. Close all old VS Code windows and retry; no process was terminated unless its identity and all lease expiries were verified.`,
        );
      await delay(REGISTRATION_POLL_MS);
    }
  }

  /**
   * Retire an incompatible supervisor only after every persisted lease has
   * expired and the owner's PID, creation time, and executable still match.
   * SIGTERM enters the supervisor's existing graceful DSH/claim shutdown path.
   * Unknown identity or lease state is a hard no-op: never guess or force-kill.
   */
  private async retireExpiredLegacySupervisor(state: SharedHostState): Promise<boolean> {
    if (this.platform !== "darwin" && this.platform !== "win32") return false;
    const now = Date.now();
    if (
      !Array.isArray(state.leases) ||
      state.leases.some((lease) => {
        const expiresAt = Date.parse(lease.expiresAt);
        return !Number.isFinite(expiresAt) || expiresAt > now;
      })
    ) {
      return false;
    }

    const owner = state.owner;
    const heartbeatAt = Date.parse(owner.heartbeatAt);
    const stateUpdatedAt = Date.parse(state.updatedAt);
    if (
      !Number.isFinite(heartbeatAt) ||
      !Number.isFinite(stateUpdatedAt) ||
      now - heartbeatAt > 10_000 ||
      now - stateUpdatedAt > 10_000 ||
      heartbeatAt - now > 5_000 ||
      stateUpdatedAt - now > 5_000
    ) {
      this.log("upgrade-legacy-supervisor-state-stale", { ownerPid: owner.pid });
      return false;
    }
    if (
      !Number.isSafeInteger(owner.pid) ||
      owner.pid <= 1 ||
      owner.pid === process.pid ||
      typeof owner.processCreationTime !== "string" ||
      owner.processCreationTime === "" ||
      typeof owner.executablePath !== "string" ||
      owner.executablePath === ""
    ) {
      this.log("upgrade-legacy-supervisor-identity-incomplete", { ownerPid: owner.pid });
      return false;
    }

    const probe =
      this.options.probeSupervisorProcess ??
      ((pid: number) =>
        (this.platform === "darwin" ? probeDarwinProcess : probeWindowsProcess)(pid, {
          platform: this.platform,
        }));
    const facts = await probe(owner.pid);
    if (facts === null) return true;
    if (
      isProbeFailed(facts) ||
      facts.creationTime !== owner.processCreationTime ||
      facts.executablePath !== owner.executablePath
    ) {
      this.log("upgrade-legacy-supervisor-identity-mismatch", { ownerPid: owner.pid });
      return false;
    }

    try {
      (this.options.signalSupervisorProcess ?? ((pid, signal) => process.kill(pid, signal)))(
        owner.pid,
        "SIGTERM",
      );
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ESRCH") return true;
      this.log("upgrade-legacy-supervisor-signal-failed", {
        ownerPid: owner.pid,
        error: String(error),
      });
      return false;
    }

    const deadline = Date.now() + Math.max(15_000, this.config.stopGraceMs + 10_000);
    while (Date.now() < deadline) {
      await delay(REGISTRATION_POLL_MS);
      const current = await probe(owner.pid);
      if (current === null) return true;
      if (
        isProbeFailed(current) ||
        current.creationTime !== owner.processCreationTime ||
        current.executablePath !== owner.executablePath
      ) {
        // The original process is gone; a reused PID is not ours to touch.
        return true;
      }
    }
    this.log("upgrade-legacy-supervisor-stop-timeout", { ownerPid: owner.pid });
    return false;
  }

  private async registerWithRecovery(): Promise<void> {
    let lastError: unknown = null;
    for (let attempt = 0; attempt < MAX_RECOVERY_ATTEMPTS; attempt += 1) {
      const upgradeWaitStartedAt = this.now();
      const existing = await this.waitForUpgrade();
      const upgradeWaitMs = Math.max(0, this.now() - upgradeWaitStartedAt);
      if (
        existing !== null &&
        existing.extensionVersion === this.config.extensionVersion &&
        existing.lifecycle === "running" &&
        existing.rpcPort > 0 &&
        existing.rpcToken !== ""
      ) {
        const registerStartedAt = this.now();
        try {
          const registration = await this.callRegister(existing);
          const registerRpcMs = Math.max(0, this.now() - registerStartedAt);
          const { leaseId } = registration;
          const created = registration.status.leases.find((lease) => lease.leaseId === leaseId);
          const createdAt = created ? Date.parse(created.registeredAt) : null;
          this.adoptRegistration(registration, existing);
          this.lastRegistrationTiming = {
            upgradeWaitMs,
            registerRpcMs,
            requestToLeaseMs: createdAt === null ? null : createdAt - registerStartedAt,
            rpcTransportTiming: this.lastRegistrationTransportTiming,
            totalMs: Math.max(0, this.now() - upgradeWaitStartedAt),
            path: "existing",
          };
          this.log("register-timing", this.lastRegistrationTiming);
          return;
        } catch (error) {
          lastError = error;
          this.log("register-existing-failed", {
            supervisorGeneration: existing.supervisorGeneration,
            code: error instanceof RpcError ? error.code : "TRANSPORT",
            upgradeWaitMs,
            registerRpcMs: Math.max(0, this.now() - registerStartedAt),
          });
        }
      }
      try {
        await this.ensureSupervisorProcess();
      } catch (error) {
        lastError = error;
        this.log("supervisor-spawn-failed", { error: String(error) });
      }
      const deadline = this.now() + REGISTRATION_WAIT_MS;
      while (this.now() < deadline) {
        const state = readSharedHostState(this.options.globalStoragePath);
        if (
          state.status === "ok" &&
          state.value !== undefined &&
          state.value.extensionVersion === this.config.extensionVersion &&
          state.value.lifecycle === "running" &&
          state.value.rpcPort > 0 &&
          state.value.rpcToken !== ""
        ) {
          try {
            const registerStartedAt = this.now();
            const registration = await this.callRegister(state.value);
            this.adoptRegistration(registration, state.value);
            this.lastRegistrationTiming = {
              upgradeWaitMs: Math.max(0, this.now() - upgradeWaitStartedAt),
              registerRpcMs: Math.max(0, this.now() - registerStartedAt),
              rpcTransportTiming: this.lastRegistrationTransportTiming,
              totalMs: Math.max(0, this.now() - upgradeWaitStartedAt),
              path: "spawned",
            };
            this.log("register-timing", this.lastRegistrationTiming);
            return;
          } catch (error) {
            lastError = error;
            this.log("register-wait-failed", {
              code: error instanceof RpcError ? error.code : "TRANSPORT",
            });
          }
        }
        await delay(REGISTRATION_POLL_MS);
      }
    }
    throw new SharedHostClientError(
      "REGISTER_FAILED",
      `could not register this window with the shared-host supervisor: ${String(lastError)}`,
    );
  }

  private async ensureSupervisorProcess(): Promise<void> {
    if (this.spawnInFlight !== null) return await this.spawnInFlight;
    const run = (async () => {
      const directory = sharedHostDirectory(this.options.globalStoragePath);
      fs.mkdirSync(directory, { recursive: true });
      const configFile = path.join(
        directory,
        `supervisor-config-${process.pid}-${randomBytes(6).toString("hex")}.json`,
      );
      const config: SharedHostSupervisorConfig = {
        schema: CONFIG_SCHEMA,
        ...this.config,
      };
      writeJsonAtomic(configFile, config);
      const script = this.options.supervisorScript ?? path.join(__dirname, "supervisor.js");
      const executable = this.options.nodeExecutable ?? process.execPath;
      const cleanEnv = { ...this.env };
      delete cleanEnv.ELECTRON_RUN_AS_NODE;
      try {
        const child =
          this.platform === "win32"
            ? this.spawnWindowsJobKeeper(executable, script, configFile, directory, cleanEnv)
            : this.spawnPosixKeeper(executable, script, configFile, directory, cleanEnv);
        child.unref();
        this.log("supervisor-spawned", {
          pid: child.pid ?? null,
          executable,
          script,
          keeper: this.platform === "win32" ? "windows-job-object" : "posix-process-group",
        });
      } catch (error) {
        try {
          fs.rmSync(configFile, { force: true });
        } catch {}
        throw error;
      }
      // Do not block the caller here; the registration loop polls the durable
      // state file written by whichever spawned supervisor won the claim.
    })();
    this.spawnInFlight = run;
    run.then(
      () => {
        if (this.spawnInFlight === run) this.spawnInFlight = null;
      },
      () => {
        if (this.spawnInFlight === run) this.spawnInFlight = null;
      },
    );
    return await run;
  }

  private spawnWindowsJobKeeper(
    executable: string,
    script: string,
    configFile: string,
    directory: string,
    env: NodeJS.ProcessEnv,
  ): ReturnType<typeof spawn> {
    const keeper =
      this.options.keeperScript ??
      path.join(this.options.extensionPath, "resources", "shared-host-supervisor-job.ps1");
    const logFile = path.join(directory, "keeper.log");
    // Do not use the keeper's own structured log as its inherited stdout handle:
    // Windows sharing rules would then reject AppendAllText from the script.
    const logFd = fs.openSync(path.join(directory, "keeper-stdio.log"), "a");
    try {
      return this.spawnProcess(
        "powershell.exe",
        [
          "-NoProfile",
          "-NonInteractive",
          "-ExecutionPolicy",
          "Bypass",
          "-File",
          keeper,
          "-NodeExecutable",
          executable,
          "-SupervisorScript",
          script,
          "-ConfigFile",
          configFile,
          "-WorkingDirectory",
          directory,
          "-LogFile",
          logFile,
        ],
        {
          cwd: directory,
          env,
          // PowerShell with DETACHED_PROCESS exits immediately before its job
          // keeper starts. Keep it as a normal child with file-backed stdio; the
          // extension host never waits on it, and Windows does not kill a child
          // merely because its parent exits.
          detached: false,
          windowsHide: true,
          stdio: ["ignore", logFd, logFd],
        },
      );
    } finally {
      fs.closeSync(logFd);
    }
  }

  private spawnPosixKeeper(
    executable: string,
    script: string,
    configFile: string,
    directory: string,
    env: NodeJS.ProcessEnv,
  ): ReturnType<typeof spawn> {
    const keeper = this.options.keeperScript ?? path.join(__dirname, "keeper.js");
    return this.spawnProcess(executable, [keeper, script, configFile], {
      cwd: directory,
      env: { ...env, ELECTRON_RUN_AS_NODE: "1" },
      detached: true,
      stdio: "ignore",
    });
  }

  private async callRegister(state: SharedHostState): Promise<SharedHostRegistration> {
    return (await this.callRpc(
      state,
      "register",
      undefined,
      {
        extensionVersion: this.config.extensionVersion,
        windowId: this.windowId,
        windowProcessId: this.windowProcessId,
      },
      10_000,
    )) as SharedHostRegistration;
  }

  private adoptRegistration(registration: SharedHostRegistration, state: SharedHostState): void {
    this.lease = {
      ...registration,
      rpcToken: state.rpcToken,
      supervisorId: state.supervisorId,
      expiresAtMs: this.now() + registration.leaseTtlMs,
      renewIntervalMs: registration.renewIntervalMs,
    };
    this.recoveryFailures = 0;
    this.startRenewal(registration.renewIntervalMs);
    this.observeStatus(registration.status, true);
    this.log("registered", {
      leaseId: registration.leaseId,
      supervisorGeneration: state.supervisorGeneration,
      brokerPort: registration.broker.port,
      leaseTtlMs: registration.leaseTtlMs,
    });
  }

  private startRenewal(intervalMs: number): void {
    if (this.renewTimer !== null) clearInterval(this.renewTimer);
    this.renewTimer = setInterval(() => void this.renewOnce(), Math.max(250, intervalMs));
    this.renewTimer.unref?.();
  }

  private clearRenewal(): void {
    if (this.renewTimer !== null) clearInterval(this.renewTimer);
    this.renewTimer = null;
  }

  private async renewOnce(): Promise<void> {
    if (this.closed || this.lease === null) return;
    if (this.renewInFlight !== null) return await this.renewInFlight;
    const run = (async () => {
      try {
        const value = (await this.rpcWithLease("renew", {}, 10_000, { allowRecovery: false })) as {
          leaseId: string;
          expiresAt: string;
          status: SharedHostSupervisorStatus;
        };
        if (this.lease !== null) {
          this.lease.expiresAtMs = this.now() + this.lease.leaseTtlMs;
          this.lastStatus = value.status;
          this.observeStatus(value.status, false);
        }
        this.recoveryFailures = 0;
      } catch (error) {
        this.log("renew-failed", {
          code: error instanceof RpcError ? error.code : "TRANSPORT",
          error: String(error),
        });
        await this.scheduleRecovery();
      }
    })();
    this.renewInFlight = run;
    try {
      await run;
    } finally {
      if (this.renewInFlight === run) this.renewInFlight = null;
    }
  }

  private async scheduleRecovery(): Promise<void> {
    if (this.closed) return;
    if (this.recoverInFlight !== null) return await this.recoverInFlight;
    const run = (async () => {
      this.clearRenewal();
      this.lease = null;
      this.recoveryFailures += 1;
      if (this.recoveryFailures > MAX_RECOVERY_ATTEMPTS) {
        this.log("recovery-exhausted", { failures: this.recoveryFailures });
        return;
      }
      try {
        await this.ensureRegistered();
        if (this.hostRequested) await this.ensureHost();
      } catch (error) {
        this.log("recovery-failed", { error: String(error) });
        setTimeout(() => void this.scheduleRecovery(), 1_000 * this.recoveryFailures).unref?.();
      }
    })();
    this.recoverInFlight = run;
    try {
      await run;
    } finally {
      if (this.recoverInFlight === run) this.recoverInFlight = null;
    }
  }

  private observeStatus(status: SharedHostSupervisorStatus, initial: boolean): void {
    const previousGeneration = this.lastHostGeneration;
    const previousLifecycle = this.lastHostLifecycle;
    const generation = status.host?.generation ?? null;
    const lifecycle = status.host?.lifecycle ?? "stopped";
    if (status.host?.manualStop === true) {
      // An explicit Stop belongs to the Host, not to this client's background
      // recovery. A later user reconnect/ensure is what may start it again.
      this.hostRequested = false;
    }
    this.lastStatus = status;
    this.lastHostGeneration = generation ?? 0;
    this.lastHostLifecycle = lifecycle;
    if (initial) return;
    const restarted =
      generation !== null &&
      previousGeneration !== null &&
      generation > previousGeneration &&
      lifecycle === "running";
    const becameReady = previousLifecycle !== "running" && lifecycle === "running";
    const becameUnavailable =
      previousLifecycle === "running" && lifecycle !== "running" && lifecycle !== "recovering";
    if (restarted || becameReady) {
      const event: SharedHostChangeEvent = {
        type: restarted ? "host-restarted" : "host-ready",
        hostGeneration: generation,
        manualStop: status.host?.manualStop ?? false,
        status,
      };
      this.emit(event);
    } else if (becameUnavailable) {
      this.emit({
        type: "host-unavailable",
        hostGeneration: generation,
        manualStop: status.host?.manualStop ?? false,
        status,
      });
    }
  }

  private emit(event: SharedHostChangeEvent): void {
    for (const listener of this.listeners) {
      try {
        listener(event);
      } catch (error) {
        this.log("listener-failed", { error: String(error) });
      }
    }
  }

  private async callRpc(
    state: SharedHostState,
    method: string,
    leaseId: string | undefined,
    params: Record<string, unknown>,
    timeoutMs: number,
  ): Promise<unknown> {
    const body = JSON.stringify({ method, ...(leaseId ? { leaseId } : {}), params });
    if (Buffer.byteLength(body) > SHARED_HOST_MAX_BODY_BYTES) {
      throw new RpcError("BODY_TOO_LARGE", "shared-host RPC body is too large", 413, method);
    }
    const rpcStartedAt = process.hrtime.bigint();
    const requestStartedAtEpochMs = Date.now();
    const requestId = randomUUID();
    const clientEventLoopDelay =
      method === "register" || method === "ensure-window"
        ? monitorEventLoopDelay({ resolution: 10 })
        : null;
    clientEventLoopDelay?.enable();
    return await new Promise<unknown>((resolve, reject) => {
      let socketAssignedMs: number | null = null;
      let socketConnectMs: number | null = null;
      let requestFlushedMs: number | null = null;
      let responseHeadersMs: number | null = null;
      let responseCompleteMs: number | null = null;
      let responseHeadersAtEpochMs = 0;
      let responseCompleteAtEpochMs = 0;
      let responseParseMs: number | null = null;
      let reusedSocket: boolean | null = null;
      const elapsedMs = (): number =>
        Math.round((Number(process.hrtime.bigint() - rpcStartedAt) / 1_000_000) * 10) / 10;
      const request = new http.ClientRequest(
        {
          agent: this.rpcAgent,
          hostname: "127.0.0.1",
          port: state.rpcPort,
          path: SHARED_HOST_RPC_PATH,
          method: "POST",
          headers: {
            "content-type": "application/json",
            "content-length": Buffer.byteLength(body),
            [SHARED_HOST_AUTH_HEADER]: state.rpcToken,
            "x-ssn-rpc-id": requestId,
          },
        },
        (response) => {
          responseHeadersMs = elapsedMs();
          responseHeadersAtEpochMs = Date.now();
          const chunks: Buffer[] = [];
          response.on("data", (chunk: Buffer) => chunks.push(chunk));
          response.on("end", () => {
            responseCompleteMs = elapsedMs();
            responseCompleteAtEpochMs = Date.now();
            const parseStartedAt = process.hrtime.bigint();
            let parsed: SharedHostRpcResult | null = null;
            try {
              parsed = JSON.parse(Buffer.concat(chunks).toString("utf8")) as SharedHostRpcResult;
            } catch {
              parsed = null;
            }
            responseParseMs =
              Math.round((Number(process.hrtime.bigint() - parseStartedAt) / 1_000_000) * 10) / 10;
            clientEventLoopDelay?.disable();
            const toMs = (value: number): number | null =>
              Number.isFinite(value) ? Math.round((value / 1_000_000) * 10) / 10 : null;
            const transportTiming = {
              requestId,
              requestStartedAtEpochMs,
              responseHeadersAtEpochMs,
              responseCompleteAtEpochMs,
              clientEventLoopDelay: clientEventLoopDelay
                ? {
                    meanMs: toMs(clientEventLoopDelay.mean),
                    p99Ms: toMs(clientEventLoopDelay.percentile(99)),
                    maxMs: toMs(clientEventLoopDelay.max),
                  }
                : { meanMs: null, p99Ms: null, maxMs: null },
              socketAssignedMs,
              socketConnectMs,
              requestFlushedMs,
              responseHeadersMs,
              responseCompleteMs,
              responseParseMs,
              reusedSocket,
            };
            if (method === "register" || method === "ensure-window") {
              this.log("rpc-transport-timing", { method, ...transportTiming });
            }
            if (method === "register") {
              this.lastRegistrationTransportTiming = transportTiming;
            } else if (method === "ensure-window") {
              this.lastWindowContextTransportTiming = transportTiming;
            }
            if (response.statusCode === 200 && parsed?.ok === true) {
              resolve(parsed.value);
              return;
            }
            if (parsed !== null && parsed.ok === false) {
              reject(new RpcError(parsed.code, parsed.message, response.statusCode ?? 0, method));
              return;
            }
            reject(
              new RpcError(
                `HTTP_${response.statusCode ?? 0}`,
                `shared-host RPC ${method} failed with HTTP ${response.statusCode ?? 0}`,
                response.statusCode ?? 0,
                method,
              ),
            );
          });
        },
      );
      request.on("socket", (socket) => {
        socketAssignedMs = elapsedMs();
        reusedSocket = request.reusedSocket;
        if (socket.connecting) {
          socket.once("connect", () => {
            socketConnectMs = elapsedMs();
          });
        } else {
          socketConnectMs = socketAssignedMs;
        }
      });
      request.on("finish", () => {
        requestFlushedMs = elapsedMs();
      });
      request.setTimeout(timeoutMs, () => {
        request.destroy(new Error(`shared-host RPC ${method} timed out after ${timeoutMs} ms`));
      });
      request.on("error", (error) => {
        clientEventLoopDelay?.disable();
        reject(new RpcError("TRANSPORT", String(error), 0, method));
      });
      request.end(body);
    });
  }

  private async rpcWithLease(
    method: string,
    params: Record<string, unknown>,
    timeoutMs = SHARED_HOST_RPC_TIMEOUT_MS,
    options: { allowRecovery?: boolean } = {},
  ): Promise<unknown> {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      if (this.lease === null) await this.ensureRegistered();
      const lease = this.lease;
      if (lease === null) {
        throw new SharedHostClientError("LEASE_REQUIRED", "no shared-host lease is registered");
      }
      const state: SharedHostState = {
        schema: SHARED_HOST_SCHEMA,
        protocolVersion: SHARED_HOST_PROTOCOL_VERSION,
        lifecycle: "running",
        supervisorId: lease.supervisorId,
        supervisorGeneration: 0,
        owner: {
          extensionId: "odango-chan.skill-studio-dsh",
          pid: 0,
          processCreationTime: null,
          executablePath: null,
          generation: 0,
          startedAt: "",
          heartbeatAt: "",
        },
        rpcPort: lease.broker.port,
        rpcToken: lease.rpcToken,
        hostGeneration: this.lastHostGeneration ?? 0,
        supervisorWindowId: "shared-host-supervisor",
        host: null,
        leases: [],
        startedAt: "",
        updatedAt: "",
        stoppedAt: null,
      };
      try {
        return await this.callRpc(state, method, lease.leaseId, params, timeoutMs);
      } catch (error) {
        const stale =
          error instanceof RpcError &&
          (error.code === "UNAUTHORIZED" ||
            error.code === "LEASE_LOST" ||
            error.code === "TRANSPORT" ||
            error.status === 0);
        this.log("rpc-failed", {
          method,
          code: error instanceof RpcError ? error.code : "TRANSPORT",
          attempt,
        });
        if (!stale || attempt > 0 || options.allowRecovery === false) {
          if (stale && options.allowRecovery !== false) await this.scheduleRecovery();
          throw error;
        }
        this.clearRenewal();
        this.lease = null;
        await this.ensureRegistered();
      }
    }
    throw new SharedHostClientError("RPC_FAILED", `shared-host RPC ${method} failed`);
  }

  /** Ensure the shared Host exists; concurrent callers share one supervisor operation. */
  async ensureHost(): Promise<SharedHostPublicHost> {
    this.hostRequested = true;
    const value = (await this.rpcWithLease("ensure-host", {}, SHARED_HOST_START_TIMEOUT_MS)) as {
      host: SharedHostPublicHost | null;
      status: SharedHostSupervisorStatus;
    };
    this.observeStatus(value.status, false);
    if (value.host === null) {
      throw new SharedHostClientError("HOST_NOT_READY", "shared DSH Host was not started");
    }
    return value.host;
  }

  async ensureWindowContext(input: {
    preferredSessionId?: string | null;
    workspacePath?: string | null;
  }): Promise<SharedHostWindowContext> {
    this.hostRequested = true;
    const value = (await this.rpcWithLease(
      "ensure-window",
      {
        ...(input.preferredSessionId ? { preferredSessionId: input.preferredSessionId } : {}),
        ...(input.workspacePath ? { workspacePath: input.workspacePath } : {}),
      },
      SHARED_HOST_START_TIMEOUT_MS,
    )) as SharedHostWindowContext;
    this.observeStatus(value.status, false);
    return value;
  }

  async ensureWindowSession(input: {
    preferredSessionId?: string | null;
    workspacePath?: string | null;
  }): Promise<SharedHostWindowSession> {
    const value = (await this.rpcWithLease(
      "ensure-session",
      {
        ...(input.preferredSessionId ? { preferredSessionId: input.preferredSessionId } : {}),
        ...(input.workspacePath ? { workspacePath: input.workspacePath } : {}),
      },
      SHARED_HOST_START_TIMEOUT_MS,
    )) as SharedHostWindowSession;
    return value;
  }

  async restartHost(): Promise<SharedHostPublicHost> {
    this.hostRequested = true;
    const value = (await this.rpcWithLease("restart-host", {}, SHARED_HOST_START_TIMEOUT_MS)) as {
      host: SharedHostPublicHost;
      status: SharedHostSupervisorStatus;
    };
    this.observeStatus(value.status, false);
    return value.host;
  }

  async stopHost(): Promise<StopResult> {
    this.hostRequested = false;
    const value = (await this.rpcWithLease("stop-host", {}, SHARED_HOST_START_TIMEOUT_MS)) as {
      result: StopResult;
      status: SharedHostSupervisorStatus;
    };
    this.observeStatus(value.status, false);
    return value.result;
  }

  async getStatus(): Promise<SharedHostSupervisorStatus> {
    const value = (await this.rpcWithLease("status", {}, 10_000)) as SharedHostSupervisorStatus;
    this.observeStatus(value, false);
    return value;
  }

  async pluginStatuses(): Promise<PluginStatus[]> {
    return (await this.rpcWithLease("plugin-statuses", {}, 30_000)) as PluginStatus[];
  }

  async installPlugins(): Promise<SharedHostPluginResult> {
    return (await this.rpcWithLease("install-plugins", {}, 180_000)) as SharedHostPluginResult;
  }

  async managePlugin(
    pluginId: string,
    action: ManagedPluginAction,
  ): Promise<SharedHostPluginResult> {
    return (await this.rpcWithLease(
      "manage-plugin",
      { pluginId, action },
      180_000,
    )) as SharedHostPluginResult;
  }

  /** Release the lease. The supervisor stops the Host when this was the last one. */
  async release(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    this.clearRenewal();
    const lease = this.lease;
    this.lease = null;
    this.hostRequested = false;
    try {
      if (lease === null) return;
      const state = readSharedHostState(this.options.globalStoragePath);
      if (state.status === "ok" && state.value !== undefined) {
        await this.callRpc(state.value, "release", lease.leaseId, {}, 5_000);
      }
    } catch (error) {
      this.log("release-failed", { error: String(error) });
      // The lease expires in bounded time; never restart a Host after release.
    } finally {
      this.rpcAgent.destroy();
    }
  }

  async dispose(): Promise<void> {
    await this.release();
  }

  /** For diagnostics/tests only; never persisted or logged. */
  debugLease(): {
    leaseId: string;
    brokerPort: number;
    supervisorId: string;
    registrationTiming: {
      upgradeWaitMs: number;
      registerRpcMs: number | null;
      requestToLeaseMs?: number | null;
      rpcTransportTiming?: {
        requestId: string;
    requestStartedAtEpochMs: number;
    responseHeadersAtEpochMs: number;
    responseCompleteAtEpochMs: number;
    clientEventLoopDelay: { meanMs: number | null; p99Ms: number | null; maxMs: number | null };
    socketAssignedMs: number | null;
        socketConnectMs: number | null;
        requestFlushedMs: number | null;
        responseHeadersMs: number | null;
        responseCompleteMs: number | null;
        responseParseMs: number | null;
        reusedSocket: boolean | null;
      } | null;
      totalMs: number;
      path: "existing" | "spawned";
    } | null;
    windowContextTransportTiming: {
      requestId: string;
    requestStartedAtEpochMs: number;
    responseHeadersAtEpochMs: number;
    responseCompleteAtEpochMs: number;
    clientEventLoopDelay: { meanMs: number | null; p99Ms: number | null; maxMs: number | null };
    socketAssignedMs: number | null;
      socketConnectMs: number | null;
      requestFlushedMs: number | null;
      responseHeadersMs: number | null;
      responseCompleteMs: number | null;
      responseParseMs: number | null;
      reusedSocket: boolean | null;
    } | null;
  } | null {
    return this.lease === null
      ? null
      : {
          leaseId: this.lease.leaseId,
          brokerPort: this.lease.broker.port,
          supervisorId: this.lease.supervisorId,
          registrationTiming: this.lastRegistrationTiming,
          windowContextTransportTiming: this.lastWindowContextTransportTiming,
        };
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

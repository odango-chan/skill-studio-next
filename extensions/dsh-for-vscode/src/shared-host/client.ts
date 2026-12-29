/**
 * VS Code-window client for the shared-host supervisor.
 *
 * The client owns one renewable lease per logical window. It never receives the
 * DSH launch token or browser-session cookie: the LocalAdapter receives only a
 * per-lease broker capability whose authority is the supervisor's loopback port.
 */

import { spawn } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import type { LogSink, Platform, ProcessProbeAnswer, StopResult } from "../instance/contracts.js";
import type { ManagedPluginAction } from "../instance/manager.js";
import { isProbeFailed, platformProbes } from "../instance/probes.js";
import type { PluginResourceMode } from "../plugins/bundled-plugin-path.js";
import type { PluginDefinition, PluginStatus } from "../plugins/plugin-manager.js";
import {
  SHARED_HOST_AUTH_HEADER,
  SHARED_HOST_LEASE_TTL_MS,
  SHARED_HOST_MAX_BODY_BYTES,
  SHARED_HOST_PROTOCOL_VERSION,
  SHARED_HOST_RENEW_INTERVAL_MS,
  SHARED_HOST_RPC_ID_HEADER,
  SHARED_HOST_RPC_PATH,
  SHARED_HOST_RPC_TIMEOUT_MS,
  SHARED_HOST_SCHEMA,
  SHARED_HOST_START_TIMEOUT_MS,
  type SharedHostBrokerEndpoint,
  type SharedHostPluginResult,
  type SharedHostPublicHost,
  type SharedHostRegistration,
  type SharedHostRpcMethod,
  type SharedHostRpcResult,
  type SharedHostState,
  type SharedHostSupervisorConfig,
  type SharedHostSupervisorStatus,
  type SharedHostWindowContext,
  type SharedHostWindowSession,
} from "./protocol.js";
import { type RpcLoopTiming, rpcDiagnostics, startRpcProbe, traceStartupRpc } from "./rpc-probe.js";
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

interface RpcTransportTiming {
  requestId: string;
  requestStartedAtEpochMs: number;
  responseHeadersAtEpochMs: number;
  responseCompleteAtEpochMs: number;
  clientEventLoopDelay: RpcLoopTiming | null;
  connectLoop: RpcLoopTiming | null;
  socketAssignedMs: number | null;
  socketConnectMs: number | null;
  requestFlushedMs: number | null;
  responseHeadersMs: number | null;
  responseCompleteMs: number | null;
  responseParseMs: number | null;
  reusedSocket: boolean | null;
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
  private releaseParams: Record<string, unknown> = {};
  private registerInFlight: Promise<void> | null = null;
  private lastRegistrationTransportTiming: RpcTransportTiming | null = null;
  private lastWindowContextTransportTiming: RpcTransportTiming | null = null;
  private lastRegistrationTiming: {
    upgradeWaitMs: number;
    supervisorWaitMs: number;
    registerRpcMs: number | null;
    requestToLeaseMs?: number | null;
    rpcTransportTiming?: RpcTransportTiming | null;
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

  private requireOpen(): void {
    if (this.closed) throw new SharedHostClientError("CLOSED", "shared-host client is closed");
  }

  /** Register this window (or replace its stale lease) before any Host request. */
  async ensureRegistered(): Promise<void> {
    this.requireOpen();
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
      this.requireOpen();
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
      ((pid: number) => platformProbes(this.platform).process(pid, { platform: this.platform }));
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
      this.requireOpen();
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
          await this.adoptRegistration(registration, existing);
          this.lastRegistrationTiming = {
            upgradeWaitMs,
            supervisorWaitMs: 0,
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
      this.requireOpen();
      const supervisorWaitStartedAt = this.now();
      try {
        await this.ensureSupervisorProcess();
      } catch (error) {
        lastError = error;
        this.log("supervisor-spawn-failed", { error: String(error) });
      }
      const deadline = this.now() + REGISTRATION_WAIT_MS;
      while (this.now() < deadline) {
        this.requireOpen();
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
            await this.adoptRegistration(registration, state.value);
            this.lastRegistrationTiming = {
              // Keep the RPC out of the startup wait. On a spawned supervisor
              // the old upgradeWaitMs included the entire registration RPC.
              upgradeWaitMs,
              supervisorWaitMs: Math.max(0, registerStartedAt - supervisorWaitStartedAt),
              registerRpcMs: Math.max(0, this.now() - registerStartedAt),
              rpcTransportTiming: this.lastRegistrationTransportTiming,
              totalMs: Math.max(0, this.now() - upgradeWaitStartedAt),
              path: "spawned",
            };
            this.log("register-timing", this.lastRegistrationTiming);
            return;
          } catch (error) {
            lastError = error;
            this.requireOpen();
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
      try {
        const child = this.spawnKeeper(executable, script, configFile, directory);
        // A missing helper fails asynchronously. Reject immediately instead of
        // crashing the extension host or polling a state file nobody can write.
        await new Promise<void>((resolve, reject) => {
          child.once("error", reject);
          child.once("spawn", resolve);
        });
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

  // Node owns one child with no interactive shell. An extension host can
  // disappear during reload, so the keeper must outlive its parent. On POSIX
  // it guards a process group. Windows requires a Job Object to reap wrappers
  // and descendants on a supervisor crash, even if the launcher already exited.
  private spawnKeeper(
    executable: string,
    script: string,
    configFile: string,
    directory: string,
  ): ReturnType<typeof spawn> {
    const windows = this.platform === "win32";
    const keeper =
      this.options.keeperScript ??
      (windows
        ? path.join(this.options.extensionPath, "resources", "windows-host.exe")
        : path.join(__dirname, "keeper.js"));
    const env = { ...this.env };
    if (windows) delete env.ELECTRON_RUN_AS_NODE;
    else env.ELECTRON_RUN_AS_NODE = "1";
    const log = fs.openSync(path.join(directory, "keeper-stdio.log"), "a");
    try {
      return this.spawnProcess(
        windows ? keeper : executable,
        windows ? ["keep", executable, script, configFile] : [keeper, script, configFile],
        {
          cwd: directory,
          env,
          // unref() only releases the Node event loop. The keeper must also
          // survive its launching Extension Host on Windows: otherwise Open
          // Folder in the first window drops the other window's supervisor.
          // Only the keeper detaches. Its children stay inside its job/group.
          detached: true,
          windowsHide: true,
          shell: false,
          stdio: ["ignore", log, log],
        },
      );
    } finally {
      fs.closeSync(log);
    }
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
        observedLeaseId:
          state.leases?.find((lease) => lease.windowId === this.windowId)?.leaseId ?? null,
      },
      10_000,
    )) as SharedHostRegistration;
  }

  private async adoptRegistration(
    registration: SharedHostRegistration,
    state: SharedHostState,
  ): Promise<void> {
    if (this.closed) {
      // A register already sent at deactivation may still succeed. Retire only
      // that lease on its issuing supervisor. Never renew it or register again.
      await this.callRpc(state, "release", registration.leaseId, this.releaseParams, 5_000).catch(
        (error) => {
          this.log("late-release-failed", { error: String(error) });
        },
      );
      this.requireOpen();
    }
    this.lease = {
      ...registration,
      rpcToken: state.rpcToken,
      supervisorId: state.supervisorId,
      expiresAtMs: this.now() + registration.leaseTtlMs,
      renewIntervalMs: registration.renewIntervalMs,
    };
    this.recoveryFailures = 0;
    this.startRenewal(registration.renewIntervalMs);
    this.observeStatus(registration.status, this.lastStatus === null);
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
    const renewing = this.lease;
    const run = (async () => {
      try {
        const value = (await this.rpcWithLease("renew", {}, 10_000, { allowRecovery: false })) as {
          leaseId: string;
          expiresAt: string;
          status: SharedHostSupervisorStatus;
        };
        if (this.lease === renewing) {
          this.lease.expiresAtMs = this.now() + this.lease.leaseTtlMs;
          this.observeStatus(value.status, false);
        }
        this.recoveryFailures = 0;
      } catch (error) {
        this.log("renew-failed", {
          code: error instanceof RpcError ? error.code : "TRANSPORT",
          error: String(error),
        });
        if (this.lease === renewing) await this.scheduleRecovery();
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
        if (this.closed) return;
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
    const replaced =
      this.lastStatus !== null && this.lastStatus.supervisorId !== status.supervisorId;
    if (!replaced && generation !== null && generation < (previousGeneration ?? 0)) return;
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
      (replaced || generation > previousGeneration) &&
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
    method: SharedHostRpcMethod,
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
    const trace = traceStartupRpc(method);
    const clientEventLoopDelay = trace && rpcDiagnostics ? startRpcProbe() : null;
    return await new Promise<unknown>((resolve, reject) => {
      let connectLoop: RpcLoopTiming | null = null;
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
      // Keep control traffic on the local agent. VS Code can wrap http.request
      // with proxy resolution. That work showed up before socket assignment.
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
            [SHARED_HOST_RPC_ID_HEADER]: requestId,
          },
        },
        (response) => {
          responseHeadersMs = elapsedMs();
          responseHeadersAtEpochMs = Date.now();
          // After headers, a reset can surface only on IncomingMessage. Waiting
          // for "end" alone leaves renewInFlight pinned and blocks every heartbeat.
          const incomplete = () => {
            clientEventLoopDelay?.disable();
            reject(
              new RpcError("TRANSPORT", `incomplete shared-host RPC ${method} response`, 0, method),
            );
          };
          response.once("error", incomplete);
          response.once("close", () => {
            if (!response.complete) incomplete();
          });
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
            const transportTiming = {
              requestId,
              requestStartedAtEpochMs,
              responseHeadersAtEpochMs,
              responseCompleteAtEpochMs,
              clientEventLoopDelay: clientEventLoopDelay?.snapshot() ?? null,
              connectLoop,
              socketAssignedMs,
              socketConnectMs,
              requestFlushedMs,
              responseHeadersMs,
              responseCompleteMs,
              responseParseMs,
              reusedSocket,
            };
            if (trace) {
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
            connectLoop = clientEventLoopDelay?.snapshot() ?? null;
          });
        } else {
          socketConnectMs = socketAssignedMs;
        }
      });
      if (clientEventLoopDelay) request.once("close", clientEventLoopDelay.disable);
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
    method: SharedHostRpcMethod,
    params: Record<string, unknown>,
    timeoutMs = SHARED_HOST_RPC_TIMEOUT_MS,
    options: { allowRecovery?: boolean } = {},
  ): Promise<unknown> {
    // A lost reply does not tell us whether a write committed. Even ensure-window
    // can create a Session. Only replay reads, never a restart or a plugin change.
    const replayable = method === "status" || method === "plugin-statuses";
    for (let attempt = 0; attempt < 2; attempt += 1) {
      this.requireOpen();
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
        const reply = await this.callRpc(state, method, lease.leaseId, params, timeoutMs);
        // The supervisor can finish before a handoff while its response arrives
        // afterwards. Never publish that reply into the replacement lease.
        if (this.lease !== lease) {
          throw new SharedHostClientError("SUPERSEDED", "lease changed during shared-host RPC");
        }
        return reply;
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
        if (!stale || !replayable || options.allowRecovery === false || this.closed) throw error;
        if (attempt > 0) {
          if (this.lease === lease) await this.scheduleRecovery();
          throw error;
        }
        if (this.lease === lease) {
          this.clearRenewal();
          this.lease = null;
        }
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

  requireCurrentWindow(context: SharedHostWindowContext): void {
    const { host, status } = context;
    if (
      status.supervisorId !== this.lease?.supervisorId ||
      !status.leases.some((entry) => entry.leaseId === this.lease?.leaseId) ||
      host.generation < (this.lastHostGeneration ?? 0) ||
      (host.generation === this.lastHostGeneration && this.lastStatus?.host?.manualStop)
    ) {
      throw new SharedHostClientError("SUPERSEDED", "window attachment is no longer current");
    }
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
    this.requireCurrentWindow(value);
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
  async release(options: { allowReload?: boolean } = {}): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    if (options.allowReload) {
      this.releaseParams = { allowReload: true, mainPid: Number(this.env.VSCODE_PID) || null };
    }
    this.clearRenewal();
    const lease = this.lease;
    this.lease = null;
    this.hostRequested = false;
    try {
      if (lease === null) return;
      const state = readSharedHostState(this.options.globalStoragePath);
      if (state.status === "ok" && state.value !== undefined) {
        await this.callRpc(state.value, "release", lease.leaseId, this.releaseParams, 5_000);
      }
    } catch (error) {
      this.log("release-failed", { error: String(error) });
      // The lease expires in bounded time; never restart a Host after release.
    } finally {
      // Let an outstanding registration receive its lease ID for targeted cleanup.
      const destroy = () => this.rpcAgent.destroy();
      if (this.registerInFlight) void this.registerInFlight.then(destroy, destroy);
      else destroy();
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
      supervisorWaitMs: number;
      registerRpcMs: number | null;
      requestToLeaseMs?: number | null;
      rpcTransportTiming?: RpcTransportTiming | null;
      totalMs: number;
      path: "existing" | "spawned";
    } | null;
    windowContextTransportTiming: RpcTransportTiming | null;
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

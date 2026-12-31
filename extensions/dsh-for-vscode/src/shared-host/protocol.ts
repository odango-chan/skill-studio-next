/**
 * Shared DSH Host control-plane contract.
 *
 * The supervisor is the only process that launches DSH and redeems its launch
 * token. VS Code windows hold renewable leases and talk to the supervisor over
 * a loopback control endpoint. Their LocalAdapters receive only a per-lease
 * broker capability, never the DSH browser-session cookie.
 */

import type { ManagedPluginAction } from "../instance/manager.js";
import type { PluginResourceMode } from "../plugins/bundled-plugin-path.js";
import type { PluginDefinition, PluginStatus } from "../plugins/plugin-manager.js";

export const SHARED_HOST_SCHEMA = 1;
export const SHARED_HOST_PROTOCOL_VERSION = 1;
export const SHARED_HOST_DIRECTORY = "shared-host";
export const SHARED_HOST_STATE_FILE = "supervisor.json";
// One control transport: authenticated RPC over loopback HTTP. Reloaded and
// independently opened windows cannot rely on an inherited fork IPC channel.
// DSH's browser HTTP/WebSocket traffic uses the separate per-lease broker.
export const SHARED_HOST_RPC_ID_HEADER = "x-ssn-rpc-id";
export const SHARED_HOST_RPC_PATH = "/__skill-studio/shared-host/v1/rpc";
export const SHARED_HOST_AUTH_HEADER = "x-skill-studio-shared-auth";
export const SHARED_HOST_BROKER_COOKIE = "ssn-shared-host-lease";
export const SHARED_HOST_SUPERVISOR_WINDOW_ID = "shared-host-supervisor";
export const SHARED_HOST_CLAIM_INSTANCE_ID = "shared-host-supervisor";
export const SHARED_HOST_SHUTDOWN_PATH = "/__skill-studio/shared-host/shutdown/v1";
export const SHARED_HOST_SHUTDOWN_HEADER = "x-skill-studio-shared-shutdown";
export const SHARED_HOST_SHUTDOWN_ENV = "DSH_SKILL_STUDIO_SHARED_SHUTDOWN_TOKEN";

/** A live window renews at half this cadence; a dead one expires in bounded time. */
export const SHARED_HOST_LEASE_TTL_MS = 15_000;
export const SHARED_HOST_RENEW_INTERVAL_MS = 2_500;
export const SHARED_HOST_HEALTH_INTERVAL_MS = 1_000;
export const SHARED_HOST_STOP_GRACE_MS = 5_000;
export const SHARED_HOST_MAX_BACKOFF_MS = 30_000;
export const SHARED_HOST_RPC_TIMEOUT_MS = 30_000;
export const SHARED_HOST_START_TIMEOUT_MS = 180_000;
export const SHARED_HOST_MAX_BODY_BYTES = 64 * 1024;

export interface SharedHostPluginConfig {
  pluginDefinitions: PluginDefinition[];
  pluginSourceMode: PluginResourceMode;
  autoStartCommand: string;
  autoStartTimeoutMs: number;
}

/** Written by a VS Code window immediately before spawning a supervisor attempt. */
export interface SharedHostSupervisorConfig extends SharedHostPluginConfig {
  schema: number;
  extensionPath: string;
  globalStoragePath: string;
  extensionVersion: string;
  leaseTtlMs: number;
  renewIntervalMs: number;
  healthIntervalMs: number;
  stopGraceMs: number;
  maxBackoffMs: number;
}

export type SharedHostSupervisorLifecycle = "starting" | "running" | "stopping" | "stopped";

export type SharedHostLifecycle =
  "stopped" | "starting" | "running" | "recovering" | "stopping" | "failed";

/** Public, credential-free facts about the one DSH process the supervisor owns. */
export interface SharedHostPublicHost {
  generation: number;
  instanceId: string;
  lifecycle: SharedHostLifecycle;
  pid: number | null;
  servicePid: number | null;
  authority: string | null;
  port: number | null;
  dshHome: string | null;
  dshVersion: string | null;
  startedAt: string | null;
  heartbeatAt: string | null;
  manualStop: boolean;
}

export interface SharedHostLeaseSummary {
  leaseId: string;
  windowId: string;
  windowProcessId: number;
  registeredAt: string;
  renewedAt: string;
  expiresAt: string;
}

export interface SharedHostOwnerRecord {
  extensionId: string;
  pid: number;
  processCreationTime: string | null;
  executablePath: string | null;
  generation: number;
  startedAt: string;
  heartbeatAt: string;
}

/** Durable owner/generation/lease state. Contains only the local supervisor capability. */
export interface SharedHostState {
  /** Absent in pre-upgrade state. Never attach a new window to an unversioned owner. */
  extensionVersion?: string;
  schema: number;
  protocolVersion: number;
  lifecycle: SharedHostSupervisorLifecycle;
  supervisorId: string;
  supervisorGeneration: number;
  owner: SharedHostOwnerRecord;
  rpcPort: number;
  rpcToken: string;
  hostGeneration: number;
  supervisorWindowId: string;
  host: SharedHostPublicHost | null;
  leases: SharedHostLeaseSummary[];
  startedAt: string;
  updatedAt: string;
  stoppedAt: string | null;
}

export interface SharedHostRecoveryStatus {
  active: boolean;
  attempts: number;
  consecutiveFailures: number;
  nextRetryAt: string | null;
  lastError: string | null;
  lastRecoveryAt: string | null;
}

export interface SharedHostSupervisorStatus {
  schema: number;
  protocolVersion: number;
  supervisorId: string;
  supervisorPid: number;
  supervisorGeneration: number;
  lifecycle: SharedHostSupervisorLifecycle;
  startedAt: string;
  uptimeMs: number;
  host: SharedHostPublicHost | null;
  leases: SharedHostLeaseSummary[];
  recovery: SharedHostRecoveryStatus;
  counts: {
    hostStarts: number;
    hostRestarts: number;
    hostCrashes: number;
    leaseRegistrations: number;
    leaseExpirations: number;
    explicitStops: number;
  };
}

/** What a window's LocalAdapter uses in place of the real DSH host/cookie pair. */
export interface SharedHostBrokerEndpoint {
  authority: string;
  port: number;
  cookie: string;
}

export interface SharedHostRegistration {
  leaseId: string;
  broker: SharedHostBrokerEndpoint;
  leaseTtlMs: number;
  renewIntervalMs: number;
  status: SharedHostSupervisorStatus;
}

export type SharedHostRpcMethod =
  | "register"
  | "renew"
  | "release"
  | "status"
  | "ensure-host"
  | "ensure-window"
  | "ensure-session"
  | "restart-host"
  | "stop-host"
  | "plugin-statuses"
  | "install-plugins"
  | "manage-plugin";

export interface SharedHostRpcRequest {
  method: SharedHostRpcMethod;
  leaseId?: string;
  params?: Record<string, unknown>;
}

export type SharedHostRpcResult =
  { ok: true; value?: unknown } | { ok: false; code: string; message: string };

export interface SharedHostPluginResult {
  statuses?: PluginStatus[];
  status?: PluginStatus;
  restartRequired?: boolean;
  chatUsable?: boolean;
  summary?: string;
}

export interface SharedHostWindowStoredState {
  schema: number;
  windowId: string;
  adapterPort: number | null;
  activeSessionId: string | null;
  updatedAt: string;
}

export interface SharedHostWindowSession {
  sessionId: string;
  workspaceId: string | null;
  created: boolean;
}

export interface SharedHostWindowContext {
  host: SharedHostPublicHost;
  session: SharedHostWindowSession;
  status: SharedHostSupervisorStatus;
}

export type SharedHostManagedPluginAction = ManagedPluginAction;

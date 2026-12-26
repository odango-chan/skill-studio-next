/**
 * Common surface consumed by the Chat view and extension entry point.
 *
 * DshInstanceManager keeps implementing the production per-window Host path for
 * rollback. SharedHostWindowManager implements the same surface with a lease to
 * the single shared-host supervisor.
 */

import type { PluginStatus } from "../plugins/plugin-manager.js";
import type { SharedHostChangeEvent } from "../shared-host/client.js";
import type { InstanceRecord, InstanceRecordPatch, RedeemedHost, StopResult } from "./contracts.js";
import type {
  AdoptResult,
  ManagedPluginAction,
  ManagerHostInfo,
  ManagerStatus,
  ManagerWorkspaceStatus,
  RestorableSessionResult,
} from "./manager.js";

export interface DshHostManager {
  record: InstanceRecord | null;
  ownsHost: boolean;
  plugins: PluginStatus[];
  lastError: string | null;
  initialize(): Promise<void>;
  adopt(): Promise<AdoptResult>;
  ensureInstance(): Promise<ManagerHostInfo>;
  getRecentlyAuthenticatedInstance?(): ManagerHostInfo | null;
  authenticate(): Promise<RedeemedHost | null>;
  stop(reason?: string): Promise<StopResult>;
  restart(): Promise<ManagerHostInfo>;
  dispose(): Promise<void>;
  status(): ManagerStatus;
  pluginStatuses(): Promise<PluginStatus[]>;
  installBPlugins(): Promise<{
    statuses: PluginStatus[];
    chatUsable: boolean;
    summary: string;
    restartRequired: boolean;
  }>;
  managePlugin(
    pluginId: string,
    action: ManagedPluginAction,
  ): Promise<{ status: PluginStatus; restartRequired: boolean }>;
  diagnostics(): Promise<unknown>;
  browserUrl(): string | null;
  restorableSession(): RestorableSessionResult;
  rememberSession(sessionId: string | null): Promise<void>;
  touchRecord(patch: InstanceRecordPatch): Promise<InstanceRecord | null>;
  workspaceStatus(): ManagerWorkspaceStatus;
  workspaceProcessCwdDiffers(): boolean;
  onHostChange?(listener: (event: SharedHostChangeEvent) => void): () => void;
}

/**
 * Durable files for the shared-host supervisor.
 *
 * These files live under VS Code's extension global storage (per-user, not in a
 * workspace). They carry process identity, generation, lease summaries and the
 * local supervisor capability. They never contain the DSH launch token or the
 * DSH browser-session cookie; those stay in the supervisor process memory.
 */

import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  SHARED_HOST_CLAIM_INSTANCE_ID,
  SHARED_HOST_DIRECTORY,
  SHARED_HOST_PROTOCOL_VERSION,
  SHARED_HOST_SCHEMA,
  SHARED_HOST_STATE_FILE,
  type SharedHostState,
  type SharedHostWindowStoredState,
} from "./protocol.js";

export interface SharedHostReadResult<T> {
  status: "ok" | "missing" | "corrupt";
  value?: T;
  reason?: string;
}

export function sharedHostDirectory(globalStoragePath: string): string {
  return path.join(globalStoragePath, SHARED_HOST_DIRECTORY);
}

export function sharedHostClaimInstanceId(globalStoragePath: string): string {
  const scope = createHash("sha256")
    .update(path.resolve(globalStoragePath))
    .digest("hex")
    .slice(0, 16);
  return `${SHARED_HOST_CLAIM_INSTANCE_ID}-${scope}`;
}

export function sharedHostStateFile(globalStoragePath: string): string {
  return path.join(sharedHostDirectory(globalStoragePath), SHARED_HOST_STATE_FILE);
}

export function sharedHostWindowKey(windowId: string): string {
  return createHash("sha256").update(`shared-host-window:${windowId}`).digest("hex").slice(0, 24);
}

export function sharedHostWindowFile(globalStoragePath: string, windowId: string): string {
  return path.join(
    sharedHostDirectory(globalStoragePath),
    "windows",
    `${sharedHostWindowKey(windowId)}.json`,
  );
}

export function sharedHostWindowDirectory(globalStoragePath: string, windowId: string): string {
  return path.join(
    sharedHostDirectory(globalStoragePath),
    "windows",
    sharedHostWindowKey(windowId),
  );
}

export function sharedHostWindowWorkspace(globalStoragePath: string, windowId: string): string {
  return path.join(sharedHostWindowDirectory(globalStoragePath, windowId), "workspace");
}

export function writeJsonAtomic(file: string, value: unknown): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`;
  let written = false;
  try {
    fs.writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, "utf8");
    written = true;
    let lastError: unknown = null;
    for (let attempt = 0; attempt < 5; attempt += 1) {
      try {
        fs.renameSync(temporary, file);
        return;
      } catch (error) {
        lastError = error;
        const code = (error as NodeJS.ErrnoException | null)?.code;
        if (code !== "EPERM" && code !== "EBUSY" && code !== "EACCES") throw error;
        // Windows antivirus/indexers briefly hold a just-replaced JSON file.
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20 * (attempt + 1));
      }
    }
    throw lastError instanceof Error ? lastError : new Error(String(lastError));
  } finally {
    if (written) {
      try {
        fs.rmSync(temporary, { force: true });
      } catch {
        // Best effort: the rename normally consumed the temporary file.
      }
    }
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function readSharedHostState(
  globalStoragePath: string,
): SharedHostReadResult<SharedHostState> {
  return readJson<SharedHostState>(sharedHostStateFile(globalStoragePath), validateSharedHostState);
}

export function readSharedHostWindowState(
  globalStoragePath: string,
  windowId: string,
): SharedHostReadResult<SharedHostWindowStoredState> {
  return readJson<SharedHostWindowStoredState>(
    sharedHostWindowFile(globalStoragePath, windowId),
    (value) => {
      if (!isRecord(value)) return "window-state-not-an-object";
      if (value.schema !== SHARED_HOST_SCHEMA) return "window-state-schema";
      if (value.windowId !== windowId) return "window-state-window-id";
      if (value.adapterPort !== null && !Number.isInteger(value.adapterPort)) {
        return "window-state-adapter-port";
      }
      if (value.activeSessionId !== null && typeof value.activeSessionId !== "string") {
        return "window-state-session";
      }
      return null;
    },
  );
}

function readJson<T>(
  file: string,
  validate: (value: unknown) => string | null,
): SharedHostReadResult<T> {
  let raw: string;
  try {
    raw = fs.readFileSync(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException | null)?.code === "ENOENT") return { status: "missing" };
    return { status: "corrupt", reason: `read-failed: ${String(error)}` };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    return { status: "corrupt", reason: `json-parse-failed: ${String(error)}` };
  }
  const reason = validate(parsed);
  if (reason !== null) return { status: "corrupt", reason };
  return { status: "ok", value: parsed as T };
}

function validateSharedHostState(value: unknown): string | null {
  if (!isRecord(value)) return "state-not-an-object";
  if (value.schema !== SHARED_HOST_SCHEMA) return "state-schema";
  if (value.protocolVersion !== SHARED_HOST_PROTOCOL_VERSION) return "state-protocol";
  if (
    value.lifecycle !== "starting" &&
    value.lifecycle !== "running" &&
    value.lifecycle !== "stopping" &&
    value.lifecycle !== "stopped"
  ) {
    return "state-lifecycle";
  }
  if (typeof value.supervisorId !== "string" || value.supervisorId === "") {
    return "state-supervisor-id";
  }
  const supervisorGeneration = value.supervisorGeneration;
  if (
    typeof supervisorGeneration !== "number" ||
    !Number.isSafeInteger(supervisorGeneration) ||
    supervisorGeneration < 0
  ) {
    return "state-supervisor-generation";
  }
  if (!isRecord(value.owner)) return "state-owner";
  const ownerPid = value.owner.pid;
  if (typeof ownerPid !== "number" || !Number.isInteger(ownerPid) || ownerPid <= 0) {
    return "state-owner-pid";
  }
  const rpcPort = value.rpcPort;
  if (
    typeof rpcPort !== "number" ||
    !Number.isInteger(rpcPort) ||
    rpcPort <= 0 ||
    rpcPort > 65535
  ) {
    return "state-rpc-port";
  }
  if (typeof value.rpcToken !== "string") return "state-rpc-token";
  const hostGeneration = value.hostGeneration;
  if (
    typeof hostGeneration !== "number" ||
    !Number.isSafeInteger(hostGeneration) ||
    hostGeneration < 0
  ) {
    return "state-host-generation";
  }
  if (typeof value.supervisorWindowId !== "string" || value.supervisorWindowId === "") {
    return "state-supervisor-window";
  }
  if (!Array.isArray(value.leases)) return "state-leases";
  if (value.host !== null && !isRecord(value.host)) return "state-host";
  return null;
}

export function defaultWindowState(windowId: string): SharedHostWindowStoredState {
  return {
    schema: SHARED_HOST_SCHEMA,
    windowId,
    adapterPort: null,
    activeSessionId: null,
    updatedAt: new Date(0).toISOString(),
  };
}

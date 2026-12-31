/**
 * Runtime validation of persisted instance records.
 *
 * `JSON.parse` only proves the bytes are JSON. A record is a small typed
 * contract whose fields are used to decide whether a process may be killed,
 * adopted or had its metadata removed, so a structurally invalid record must
 * never enter the lifecycle. This module is the single validator used by the
 * registry read path; it takes `unknown` and only returns an
 * `InstanceRecord` after every required field and state-specific identity rule
 * passed.
 */

import type { InstanceRecord } from "./contracts.js";
import { INSTANCE_STATE, OWNER_ID, OWNER_VALUE, RECORD_SCHEMA } from "./contracts.js";

export interface InstanceRecordValidationError {
  /** Stable machine-readable reason, never file contents. */
  reason: string;
  field?: string;
  /** Unsupported schema case is surfaced distinctly for diagnostics. */
  unsupportedSchema?: boolean;
}

export type InstanceRecordValidationResult =
  { ok: true; record: InstanceRecord } | { ok: false; error: InstanceRecordValidationError };

const STATES = new Set<string>(Object.values(INSTANCE_STATE));

/** States whose identity must be complete before the record is trusted. */
const FULL_IDENTITY_STATES = new Set<string>([
  INSTANCE_STATE.RUNNING,
  INSTANCE_STATE.DORMANT,
  INSTANCE_STATE.EXITED,
  INSTANCE_STATE.STOPPED,
  INSTANCE_STATE.STALE,
]);

const OWNER_MARKER_PATTERN = new RegExp(
  `^${OWNER_VALUE.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")}:[0-9]+:[a-z0-9]+$`,
  "u",
);
/**
 * The owner marker's first segment identifies this extension's managed-instance
 * owner. The registry directory is the extension's private global storage, so a
 * record whose `owner` and `ownerMarker` do not belong to the same owner is not a
 * valid managed record (it is never treated as a foreign record to silently
 * ignore and replace with a fresh instance).
 */
const OWNER_MARKERS: Readonly<Record<string, string>> = Object.freeze({
  [OWNER_ID]: OWNER_VALUE,
});
const AUTHORITY_PATTERN = /^(?:127\.0\.0\.1|\[::1\]):(\d{1,5})$/u;
const TIMESTAMP_PATTERN =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/u;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return (
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.getPrototypeOf(value) === Object.prototype
  );
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim() !== "";
}

function isOptionalString(value: unknown): boolean {
  return value === undefined || value === null || typeof value === "string";
}

function isOptionalNonEmptyString(value: unknown): boolean {
  return value === undefined || value === null || isNonEmptyString(value);
}

function isTimestamp(value: unknown): boolean {
  if (typeof value !== "string" || !TIMESTAMP_PATTERN.test(value)) return false;
  return Number.isFinite(Date.parse(value));
}

function isOptionalTimestamp(value: unknown): boolean {
  return value === undefined || value === null || isTimestamp(value);
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((entry) => typeof entry === "string");
}

function isPositiveInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function isPort(value: unknown): value is number {
  return isNonNegativeInteger(value) && value <= 65_535;
}

function isOptionalPort(value: unknown): boolean {
  return value === undefined || value === null || isPort(value);
}

function isOptionalNonNegativeInteger(value: unknown): boolean {
  return value === undefined || value === null || isNonNegativeInteger(value);
}

function isRecordObject(value: unknown): value is Record<string, unknown> {
  return value === undefined || value === null || isPlainObject(value);
}

function fail(
  field: string,
  reason: string,
  extra: Partial<InstanceRecordValidationError> = {},
): InstanceRecordValidationResult {
  return { ok: false, error: { field, reason, ...extra } };
}

/**
 * Validate one already-parsed unknown value as a schema-v2 instance record.
 *
 * Schema 1 was deliberately never migrated in this build, so it is rejected as
 * unsupported instead of silently taking a weaker identity path.
 */
export function validateInstanceRecord(
  value: unknown,
  options: { expectedInstanceId?: string } = {},
): InstanceRecordValidationResult {
  if (!isPlainObject(value)) {
    return fail("$", "record-not-object");
  }
  const record = value;
  if (typeof record.schema !== "number") {
    return fail("schema", "schema-missing");
  }
  if (record.schema !== RECORD_SCHEMA) {
    return fail("schema", `unsupported-schema:${String(record.schema)}`, {
      unsupportedSchema: true,
    });
  }

  if (!isNonEmptyString(record.instanceId)) return fail("instanceId", "instance-id-invalid");
  if (
    options.expectedInstanceId !== undefined &&
    record.instanceId !== options.expectedInstanceId
  ) {
    return fail("instanceId", `record-instance-id-mismatch:${record.instanceId}`);
  }
  if (!isNonEmptyString(record.owner)) return fail("owner", "owner-invalid");
  if (record.owner !== OWNER_ID) {
    // This registry is this extension's exclusive storage. A structurally valid
    // record with another owner is rejected explicitly instead of being treated as
    // an ordinary managed record or silently ignored/replaced.
    return fail("owner", `owner-mismatch:${record.owner}`);
  }
  if (typeof record.ownerMarker !== "string" || !OWNER_MARKER_PATTERN.test(record.ownerMarker)) {
    return fail("ownerMarker", "owner-marker-invalid");
  }
  const markerOwner = record.ownerMarker.slice(0, record.ownerMarker.indexOf(":"));
  if (OWNER_MARKERS[record.owner] !== markerOwner) {
    return fail("ownerMarker", "owner-marker-owner-mismatch");
  }
  if (!isNonEmptyString(record.windowId)) return fail("windowId", "window-id-invalid");
  if (!isPositiveInteger(record.windowProcessId)) {
    return fail("windowProcessId", "window-process-id-invalid");
  }
  if (!isNonEmptyString(record.workspaceKey)) {
    return fail("workspaceKey", "workspace-key-invalid");
  }
  if (!isStringArray(record.workspaceFolders)) {
    return fail("workspaceFolders", "workspace-folders-invalid");
  }
  if (typeof record.state !== "string" || !STATES.has(record.state)) {
    return fail("state", `state-invalid:${String(record.state)}`);
  }

  if (!isNonNegativeInteger(record.pid)) return fail("pid", "pid-invalid");
  if (!isPort(record.port)) return fail("port", "port-invalid");
  if (!isOptionalNonEmptyString(record.authority)) {
    return fail("authority", "authority-invalid");
  }
  if (typeof record.authority === "string" && record.authority !== "") {
    const match = AUTHORITY_PATTERN.exec(record.authority);
    if (!match) return fail("authority", "authority-invalid");
    if (Number(match[1]) !== record.port) {
      return fail("authority", "authority-port-mismatch");
    }
  }
  if (record.port > 0 && !isNonEmptyString(record.authority)) {
    return fail("authority", "authority-missing-with-port");
  }
  if (!isOptionalNonEmptyString(record.processCreationTime)) {
    return fail("processCreationTime", "process-creation-time-invalid");
  }
  if (!isOptionalNonEmptyString(record.executablePath)) {
    return fail("executablePath", "executable-path-invalid");
  }
  if (!isOptionalString(record.serviceCommandLine)) {
    return fail("serviceCommandLine", "service-command-line-invalid");
  }
  if (!isOptionalNonEmptyString(record.instanceDirectory)) {
    return fail("instanceDirectory", "instance-directory-invalid");
  }
  if (!isOptionalPort(record.adapterPort)) return fail("adapterPort", "adapter-port-invalid");
  if (!isNonEmptyString(record.dshHome)) return fail("dshHome", "dsh-home-invalid");
  if (!isNonEmptyString(record.profile)) return fail("profile", "profile-invalid");
  if (!isTimestamp(record.startedAt)) return fail("startedAt", "started-at-invalid");
  if (!isTimestamp(record.heartbeatAt)) return fail("heartbeatAt", "heartbeat-at-invalid");
  if (!isNonEmptyString(record.extensionVersion)) {
    return fail("extensionVersion", "extension-version-invalid");
  }
  if (!isOptionalString(record.dshVersion)) return fail("dshVersion", "dsh-version-invalid");

  if (!isOptionalString(record.launcher)) return fail("launcher", "launcher-invalid");
  if (!isOptionalNonEmptyString(record.commandFingerprint)) {
    return fail("commandFingerprint", "command-fingerprint-invalid");
  }
  if (record.args !== undefined && !isStringArray(record.args)) {
    return fail("args", "args-invalid");
  }
  if (record.patchPaths !== undefined && !isStringArray(record.patchPaths)) {
    return fail("patchPaths", "patch-paths-invalid");
  }
  if (!isOptionalNonEmptyString(record.fromDefaultProfile)) {
    return fail("fromDefaultProfile", "from-default-profile-invalid");
  }
  if (!isOptionalNonEmptyString(record.workspaceCwd)) {
    return fail("workspaceCwd", "workspace-cwd-invalid");
  }
  if (
    record.workspaceCwdSource !== undefined &&
    record.workspaceCwdSource !== null &&
    record.workspaceCwdSource !== "active-root" &&
    record.workspaceCwdSource !== "managed-neutral"
  ) {
    return fail("workspaceCwdSource", "workspace-cwd-source-invalid");
  }
  if (!isOptionalNonNegativeInteger(record.launcherPid)) {
    // launcherPid is an OS PID; 0/null/undefined mean no wrapper identity yet.
    return fail("launcherPid", "launcher-pid-invalid");
  }
  if (!isOptionalNonEmptyString(record.launcherCreationTime)) {
    return fail("launcherCreationTime", "launcher-creation-time-invalid");
  }
  if (!isOptionalNonEmptyString(record.launcherExecutablePath)) {
    return fail("launcherExecutablePath", "launcher-executable-path-invalid");
  }
  if (!isOptionalString(record.launcherCommandLine)) {
    return fail("launcherCommandLine", "launcher-command-line-invalid");
  }
  if (!isOptionalNonEmptyString(record.launchAttemptId)) {
    return fail("launchAttemptId", "launch-attempt-id-invalid");
  }

  const optionalTimestamps: Array<[string, unknown]> = [
    ["cleanupAt", record.cleanupAt],
    ["stopRequestedAt", record.stopRequestedAt],
    ["staleAt", record.staleAt],
    ["stoppedAt", record.stoppedAt],
    ["stopVerifiedAt", record.stopVerifiedAt],
    ["launchRequestedAt", record.launchRequestedAt],
  ];
  for (const [field, fieldValue] of optionalTimestamps) {
    if (!isOptionalTimestamp(fieldValue)) return fail(field, `${field}-invalid`);
  }
  const optionalStrings: Array<[string, unknown]> = [
    ["cleanupReason", record.cleanupReason],
    ["stopRequestedReason", record.stopRequestedReason],
    ["staleReason", record.staleReason],
    ["exitSignal", record.exitSignal],
    ["windowSessionId", record.windowSessionId],
    ["windowIdentitySource", record.windowIdentitySource],
    ["activeSessionId", record.activeSessionId],
  ];
  for (const [field, fieldValue] of optionalStrings) {
    if (!isOptionalString(fieldValue)) return fail(field, `${field}-invalid`);
  }
  if (
    record.stopProof !== undefined &&
    record.stopProof !== null &&
    !isPlainObject(record.stopProof)
  ) {
    return fail("stopProof", "stop-proof-invalid");
  }
  if (
    record.lastStopAttempt !== undefined &&
    record.lastStopAttempt !== null &&
    !isPlainObject(record.lastStopAttempt)
  ) {
    return fail("lastStopAttempt", "last-stop-attempt-invalid");
  }
  if (record.exitCode !== undefined && record.exitCode !== null) {
    if (typeof record.exitCode !== "number" || !Number.isSafeInteger(record.exitCode)) {
      return fail("exitCode", "exit-code-invalid");
    }
  }
  if (record.lifecycleEpoch !== undefined && !isNonNegativeInteger(record.lifecycleEpoch)) {
    return fail("lifecycleEpoch", "lifecycle-epoch-invalid");
  }
  if (!isRecordObject(record.service)) return fail("service", "service-invalid");

  if (record.service !== undefined && record.service !== null) {
    const service = record.service;
    if (!isPlainObject(service)) return fail("service", "service-invalid");
    if (!isPositiveInteger(service.pid)) return fail("service.pid", "service-pid-invalid");
    if (!isOptionalNonEmptyString(service.creationTime)) {
      return fail("service.creationTime", "service-creation-time-invalid");
    }
    if (!isOptionalNonEmptyString(service.executablePath)) {
      return fail("service.executablePath", "service-executable-path-invalid");
    }
    if (!isOptionalString(service.commandLine)) {
      return fail("service.commandLine", "service-command-line-invalid");
    }
    if (!isPort(service.port)) return fail("service.port", "service-port-invalid");
    if (typeof service.authority !== "string" || !AUTHORITY_PATTERN.test(service.authority)) {
      return fail("service.authority", "service-authority-invalid");
    }
    if (Number(AUTHORITY_PATTERN.exec(service.authority)?.[1]) !== service.port) {
      return fail("service.authority", "service-authority-port-mismatch");
    }
    // `serviceRecordFields()` mirrors the service (socket owner) identity into the
    // top-level fields. The validator must cross-check that mirror instead of
    // trusting either copy: a record that describes two different processes is
    // corrupt and must not authorize a kill.
    if (service.pid !== record.pid) {
      return fail("service.pid", "service-pid-mismatch");
    }
    if ((service.creationTime ?? null) !== (record.processCreationTime ?? null)) {
      return fail("service.creationTime", "service-creation-time-mismatch");
    }
    if ((service.executablePath ?? null) !== (record.executablePath ?? null)) {
      return fail("service.executablePath", "service-executable-path-mismatch");
    }
    if ((service.commandLine ?? null) !== (record.serviceCommandLine ?? null)) {
      return fail("service.commandLine", "service-command-line-mismatch");
    }
    if (service.port !== record.port) {
      return fail("service.port", "service-port-mismatch");
    }
    if (service.authority !== record.authority) {
      return fail("service.authority", "service-authority-mismatch");
    }
  }

  if (FULL_IDENTITY_STATES.has(record.state)) {
    if (!isPositiveInteger(record.pid)) return fail("pid", "state-requires-pid");
    if (!isNonEmptyString(record.processCreationTime)) {
      return fail("processCreationTime", "state-requires-process-creation-time");
    }
    if (!isNonEmptyString(record.executablePath)) {
      return fail("executablePath", "state-requires-executable-path");
    }
    if (!isNonEmptyString(record.serviceCommandLine)) {
      return fail("serviceCommandLine", "state-requires-service-command-line");
    }
    if (!isNonEmptyString(record.instanceDirectory)) {
      return fail("instanceDirectory", "state-requires-instance-directory");
    }
    if (!isPositiveInteger(record.port)) return fail("port", "state-requires-port");
    if (!isNonEmptyString(record.authority)) {
      return fail("authority", "state-requires-authority");
    }
  }

  return { ok: true, record: record as unknown as InstanceRecord };
}

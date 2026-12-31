/**
 * Pure merge of a persisted instance record and the in-memory record of the same
 * start attempt.
 *
 * A registry write can fail while the launcher already knows more than the last
 * successfully persisted record: the launch authority, the wrapper PID or the
 * verified service identity. The cleanup path must therefore never pick one whole
 * record over the other. It has to keep every valid identity fact while letting the
 * persisted coordinator's lifecycle state (state, cleanup/stale markers, heartbeat)
 * win.
 *
 * Rules:
 *
 *  - both records must describe the same `instanceId`; a merge across two
 *    instances is refused instead of mixing one instance's identity fields with
 *    another instance's lifecycle fields;
 *  - lifecycle fields come from the persisted record when present, so a newer
 *    coordinator update is never regressed by an older in-memory snapshot;
 *  - identity fields are unioned: a valid value fills a missing/null persisted
 *    value, and on conflicting valid values the newer record (by `heartbeatAt`,
 *    then `startedAt`) wins; identical timestamps prefer the current attempt's
 *    observations;
 *  - the nested service identity is merged field by field for the same reason:
 *    an old null must never erase a confirmed creation time or command line, and a
 *    newer memory record must not lose a service identity the last save persisted.
 */

import type { InstanceRecord, InstanceService } from "./contracts.js";

/** Lifecycle/coordination fields owned by the record's current coordinator. */
const LIFECYCLE_FIELDS = [
  "state",
  "heartbeatAt",
  "cleanupReason",
  "cleanupAt",
  "staleReason",
  "staleAt",
  "stoppedAt",
  "stopVerifiedAt",
  "stopProof",
  "lastStopAttempt",
  "windowId",
  "windowProcessId",
  "startedAt",
] as const;

const LIFECYCLE_FIELD_SET: ReadonlySet<string> = new Set(LIFECYCLE_FIELDS);

function isUsable(field: string, value: unknown): boolean {
  if (value === null || value === undefined) return false;
  if (typeof value === "string") return value.trim() !== "";
  if (typeof value === "number") {
    if (
      field === "port" ||
      field === "pid" ||
      field === "launcherPid" ||
      field === "windowProcessId" ||
      field === "adapterPort"
    ) {
      return Number.isInteger(value) && value > 0;
    }
    if (field === "schema") return Number.isInteger(value) && value > 0;
    return Number.isFinite(value);
  }
  if (Array.isArray(value)) return true;
  if (typeof value === "object") return true;
  return typeof value === "boolean";
}

function recordTimestamp(record: InstanceRecord): number {
  const value = Date.parse(String(record.heartbeatAt ?? record.startedAt ?? ""));
  return Number.isFinite(value) ? value : 0;
}

function mergeService(
  persisted: InstanceService | null | undefined,
  current: InstanceService | null | undefined,
  currentIsNewer: boolean,
): InstanceService | null {
  const previous = persisted && typeof persisted === "object" ? persisted : null;
  const next = current && typeof current === "object" ? current : null;
  if (!previous) return next ? { ...next } : null;
  if (!next) return { ...previous };
  const merged: InstanceService = { ...previous };
  const target = merged as unknown as Record<string, unknown>;
  for (const field of [
    "pid",
    "creationTime",
    "executablePath",
    "commandLine",
    "port",
    "authority",
  ] as const) {
    const candidate = next[field];
    if (!isUsable(field, candidate)) continue;
    if (isUsable(field, merged[field]) && !currentIsNewer) continue;
    target[field] = candidate;
  }
  return merged;
}

/**
 * Merge the persisted record with the in-memory record of the same instance.
 *
 * `persisted` may be null when the record is absent; the in-memory record is then
 * returned as-is. The merge never changes `instanceId` or another record's lifecycle
 * state: it only fills identity facts and keeps the persisted lifecycle fields.
 * Records with different `instanceId` values are rejected.
 */
export function mergeInstanceRecords(
  persisted: InstanceRecord | null | undefined,
  current: InstanceRecord,
): InstanceRecord {
  if (!persisted) return { ...current };
  if (persisted.instanceId !== current.instanceId) {
    throw new Error(
      `refusing to merge instance records with different instanceId (${String(persisted.instanceId)} vs ${String(current.instanceId)})`,
    );
  }
  const currentIsNewer = recordTimestamp(current) >= recordTimestamp(persisted);
  const merged: InstanceRecord = { ...persisted };
  const target = merged as Record<string, unknown>;
  const source = current as Record<string, unknown>;
  for (const [field, value] of Object.entries(source)) {
    // `instanceId` is the join key, never a mergeable field.
    if (field === "service" || field === "instanceId" || LIFECYCLE_FIELD_SET.has(field)) continue;
    const previous = target[field];
    if (!isUsable(field, value)) continue;
    // A missing/null persisted value is always filled. Two valid conflicting
    // values keep the newer record; equal timestamps prefer this attempt.
    if (isUsable(field, previous) && !currentIsNewer) continue;
    target[field] = value;
  }
  if (source.service !== undefined) {
    const service = mergeService(
      persisted.service ?? null,
      current.service === undefined ? null : current.service,
      currentIsNewer,
    );
    if (service) merged.service = service;
  }
  for (const field of LIFECYCLE_FIELDS) {
    const persistedValue = (persisted as Record<string, unknown>)[field];
    if (persistedValue === undefined) {
      const currentValue = (current as Record<string, unknown>)[field];
      if (currentValue !== undefined) target[field] = currentValue;
    }
  }
  return merged;
}

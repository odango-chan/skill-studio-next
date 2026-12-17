/**
 * One aggregation rule for every FD-C-01 acceptance evidence document (IR-05).
 *
 * A run with no FAIL is NOT automatically PASS: BLOCKED, NOT_RUN or PARTIAL
 * steps mean the whole evidence is PARTIAL. Only a non-empty set of PASS steps
 * is PASS. This module is dependency-free and compiled into the extension `dist`
 * so both the real Extension Host suite (`test/host`) and the Node acceptance
 * scripts share the exact same implementation.
 */

export type EvidenceAggregateStatus = "PASS" | "FAIL" | "PARTIAL";

export interface EvidenceStatusSummary {
  total: number;
  passed: number;
  failed: number;
  partial: number;
  blocked: number;
  notRun: number;
  status: EvidenceAggregateStatus;
}

const KNOWN = new Set(["PASS", "FAIL", "PARTIAL", "BLOCKED", "NOT_RUN"]);

function normalizeStatus(status: unknown): string {
  if (typeof status !== "string") return "NOT_RUN";
  const value = status.trim().toUpperCase();
  return KNOWN.has(value) ? value : "NOT_RUN";
}

/** Count step statuses and apply the single overall-status rule. */
export function summarizeEvidenceStatuses(statuses: readonly unknown[]): EvidenceStatusSummary {
  const normalized = statuses.map(normalizeStatus);
  const count = (value: string): number => normalized.filter((entry) => entry === value).length;
  const passed = count("PASS");
  const failed = count("FAIL");
  const partial = count("PARTIAL");
  const blocked = count("BLOCKED");
  const notRun = count("NOT_RUN");
  let status: EvidenceAggregateStatus = "PASS";
  if (failed > 0) status = "FAIL";
  else if (normalized.length === 0 || normalized.some((entry) => entry !== "PASS")) {
    status = "PARTIAL";
  }
  return { total: normalized.length, passed, failed, partial, blocked, notRun, status };
}

/** Overall status for a list of step statuses. */
export function aggregateEvidenceStatus(statuses: readonly unknown[]): EvidenceAggregateStatus {
  return summarizeEvidenceStatuses(statuses).status;
}

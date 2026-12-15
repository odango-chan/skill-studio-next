/**
 * Classification of one managed-instance stop result for the Chat view.
 *
 * `killed: true` only means the OS accepted the termination request; it is never
 * sufficient to tell the user the DSH service stopped, to enter idle, or to drop
 * the Chat connection. Only `exitConfirmed` authorises those. Keeping the decision
 * in this pure module makes the "killed but not cleaned" regression directly
 * unit-testable without a VS Code host.
 */

import type { StopResult } from "../instance/contracts.js";

export interface ManagedStopOutcome {
  /** True only when the DSH service is proven not to be running. */
  confirmed: boolean;
  /** Chat state: only `stopped` may be shown as idle. */
  state: "stopped" | "unconfirmed";
  label: string;
  detail: string;
  retryable: boolean;
}

/**
 * Decide what the Chat may report for a stop result.
 *
 * `killed: true, cleaned: false, exitConfirmed: false` is deliberately an
 * UNCONFIRMED outcome: the record, token, host info and Chat connection are kept
 * so a later Stop can re-verify and complete.
 */
export function classifyManagedStop(result: StopResult): ManagedStopOutcome {
  if (result.exitConfirmed === true) {
    return {
      confirmed: true,
      state: "stopped",
      label: "DSH stopped",
      detail: "The managed DSH service was proven stopped.",
      retryable: false,
    };
  }
  if (result.killed === true) {
    return {
      confirmed: false,
      state: "unconfirmed",
      label: "DSH stop not confirmed",
      detail:
        "The stop request was accepted, but the DSH service has not been proven to exit. " +
        "The instance, its record and its launch token are kept so Stop can be retried.",
      retryable: true,
    };
  }
  return {
    confirmed: false,
    state: "unconfirmed",
    label: "DSH stop not confirmed",
    detail:
      "This window's managed DSH instance could not be proven stopped " +
      "(identity verification refused or the service is still running). " +
      "The instance and its record are kept so Stop can be retried.",
    retryable: true,
  };
}

/**
 * Whether a stop result makes starting a fresh instance safe.
 *
 * Only a proven stop (or a never-started launcher with no retained context) may
 * proceed. Anything else would risk a second instance while the old service may
 * still run, so Restart must refuse it.
 */
export function stopAllowsRestart(result: StopResult): boolean {
  return result.exitConfirmed === true || result.reason === "never-started";
}

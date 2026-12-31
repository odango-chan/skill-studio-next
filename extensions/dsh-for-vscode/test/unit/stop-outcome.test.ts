/**
 * RV-01 regression: a successful kill request is not a proven stop.
 *
 * The Chat view must only show "DSH stopped" / idle when the manager reports
 * `exitConfirmed: true`. `killed: true, cleaned: false` is an unconfirmed stop:
 * the user is told so, the record and connection are kept, and Restart refuses.
 */

import { describe, expect, it } from "vitest";
import { classifyManagedStop, stopAllowsRestart } from "../../src/chat/stop-outcome.js";
import type { StopResult } from "../../src/instance/contracts.js";

function makeStop(overrides: Partial<StopResult> = {}): StopResult {
  return {
    instanceId: "a1b2c3d4e5f60718",
    pid: 4242,
    action: "kill",
    status: "verified",
    reason: "process-still-alive",
    killed: true,
    cleaned: false,
    exitConfirmed: false,
    killExitCode: 0,
    ...overrides,
  };
}

describe("classifyManagedStop", () => {
  it("reports a proven stop as stopped and not retryable", () => {
    const outcome = classifyManagedStop(
      makeStop({ killed: true, cleaned: true, exitConfirmed: true }),
    );
    expect(outcome).toMatchObject({
      confirmed: true,
      state: "stopped",
      label: "DSH stopped",
      retryable: false,
    });
  });

  it("reports kill-accepted-but-not-cleaned as unconfirmed, never stopped", () => {
    const outcome = classifyManagedStop(makeStop());
    expect(outcome.confirmed).toBe(false);
    expect(outcome.state).toBe("unconfirmed");
    expect(outcome.label).not.toBe("DSH stopped");
    expect(outcome.retryable).toBe(true);
    expect(outcome.detail).toContain("not been proven to exit");
  });

  it("reports an unproven leave/unknown stop as unconfirmed and retryable", () => {
    const outcome = classifyManagedStop(
      makeStop({ action: "leave", killed: false, cleaned: false, killExitCode: null }),
    );
    expect(outcome.confirmed).toBe(false);
    expect(outcome.state).toBe("unconfirmed");
    expect(outcome.retryable).toBe(true);
    expect(outcome.detail).toContain("could not be proven stopped");
  });

  it("never treats killed=true as sufficient even if cleaned is true but not confirmed", () => {
    const outcome = classifyManagedStop(
      makeStop({ killed: true, cleaned: true, exitConfirmed: false }),
    );
    expect(outcome.state).toBe("unconfirmed");
    expect(outcome.confirmed).toBe(false);
  });

  it("treats a proven cleanup without a kill as stopped", () => {
    const outcome = classifyManagedStop(
      makeStop({
        action: "cleanup",
        killed: false,
        cleaned: true,
        exitConfirmed: true,
        killExitCode: null,
      }),
    );
    expect(outcome.confirmed).toBe(true);
    expect(outcome.state).toBe("stopped");
  });
});

describe("stopAllowsRestart", () => {
  it("allows restart only after a proven stop", () => {
    expect(stopAllowsRestart(makeStop({ exitConfirmed: true }))).toBe(true);
  });

  it("refuses restart when kill was accepted but exit was not confirmed", () => {
    expect(stopAllowsRestart(makeStop())).toBe(false);
  });

  it("refuses restart for an unverified leave", () => {
    expect(
      stopAllowsRestart(makeStop({ action: "leave", killed: false, exitConfirmed: false })),
    ).toBe(false);
  });

  it("allows restart when the launcher never started a service", () => {
    expect(
      stopAllowsRestart(
        makeStop({
          action: "leave",
          status: "unknown",
          reason: "never-started",
          killed: false,
          exitConfirmed: false,
        }),
      ),
    ).toBe(true);
  });
});

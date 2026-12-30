import { describe, expect, it, vi } from "vitest";
import type { InstanceRecord } from "../../src/instance/contracts.js";
import { INSTANCE_STATE, OWNER_ID, PROBE_FAILED } from "../../src/instance/contracts.js";
import {
  canAdopt,
  chooseRestorable,
  cleanupStoppedRecord,
  commandFingerprint,
  decideStop,
  dshCompatibility,
  inspectAuthority,
  janitorDecision,
  missingServiceIdentity,
  probeRecordIdentity,
  recordSafeToForget,
  resolveStopTarget,
  serviceRecordFields,
  stopVerified,
  verifyInstance,
  workspaceKey,
} from "../../src/instance/identity.js";
import { makeRecord, matchingFacts, silentLog } from "./helpers.js";

describe("record identity fields", () => {
  it("requires every schema-v2 identity fact", () => {
    const complete = makeRecord();
    expect(missingServiceIdentity(complete)).toBeNull();
    expect(missingServiceIdentity(makeRecord({ pid: 0 }))).toBe("pid");
    expect(missingServiceIdentity(makeRecord({ processCreationTime: null }))).toBe(
      "processCreationTime",
    );
    expect(missingServiceIdentity(makeRecord({ executablePath: null }))).toBe("executablePath");
    expect(missingServiceIdentity(makeRecord({ serviceCommandLine: null }))).toBe(
      "serviceCommandLine",
    );
    expect(missingServiceIdentity(makeRecord({ instanceDirectory: null }))).toBe(
      "instanceDirectory",
    );
  });

  it("builds the service identity fields from the listening socket owner", () => {
    const fields = serviceRecordFields(
      {
        pid: 77,
        creationTime: "CT",
        executablePath: "EXE",
        commandLine: "CMD",
      },
      { port: 5000, authority: "127.0.0.1:5000", instanceDirectory: "DIR" },
    );
    expect(fields).toMatchObject({
      schema: 2,
      pid: 77,
      processCreationTime: "CT",
      executablePath: "EXE",
      serviceCommandLine: "CMD",
      instanceDirectory: "DIR",
      port: 5000,
      authority: "127.0.0.1:5000",
      service: { pid: 77, creationTime: "CT", executablePath: "EXE", commandLine: "CMD" },
    });
  });

  it("derives stable workspace keys and command fingerprints", () => {
    expect(workspaceKey([])).toBe("no-workspace");
    expect(workspaceKey(["b", "a"])).toBe(workspaceKey(["a", "b"]));
    expect(commandFingerprint({ launcher: "dsh", args: ["--profile", "x"] })).toBe(
      commandFingerprint({ launcher: "dsh", args: ["--profile", "x"] }),
    );
    expect(commandFingerprint({ launcher: "dsh", args: ["a"] })).not.toBe(
      commandFingerprint({ launcher: "dsh", args: ["b"] }),
    );
  });
});

describe("probeRecordIdentity", () => {
  const verifiedProbe = (record: InstanceRecord) => async () => matchingFacts(record);

  it("verifies a record when creation time, executable and instance directory all agree", async () => {
    const record = makeRecord();
    const result = await probeRecordIdentity(record, {
      probeProcess: verifiedProbe(record),
      platform: "win32",
    });
    expect(result.status).toBe("verified");
  });

  it("reports GONE when the process does not exist", async () => {
    const record = makeRecord();
    const result = await probeRecordIdentity(record, {
      probeProcess: async () => null,
      platform: "win32",
    });
    expect(result).toMatchObject({ status: "gone", reason: "process-gone" });
  });

  it("never turns a failed probe into GONE", async () => {
    const record = makeRecord();
    const result = await probeRecordIdentity(record, {
      probeProcess: async () => PROBE_FAILED,
      platform: "win32",
    });
    expect(result.status).toBe("unknown");
  });

  it("treats an unreadable command line as UNKNOWN (fail closed)", async () => {
    const record = makeRecord();
    const result = await probeRecordIdentity(record, {
      probeProcess: async (pid) => ({
        pid,
        creationTime: record.processCreationTime ?? "",
        executablePath: record.executablePath ?? "",
        commandLine: "",
      }),
      platform: "win32",
    });
    expect(result).toMatchObject({ status: "unknown", reason: "command-line-unknown" });
  });

  it("reports MISMATCH when the PID was recycled (creation time differs)", async () => {
    const record = makeRecord();
    const result = await probeRecordIdentity(record, {
      probeProcess: async (pid) => ({
        pid,
        creationTime: "another-time",
        executablePath: record.executablePath ?? "",
        commandLine: record.serviceCommandLine ?? "",
      }),
      platform: "win32",
    });
    expect(result).toMatchObject({ status: "mismatch", reason: "creation-time-mismatch" });
  });

  it("reports MISMATCH when the executable differs", async () => {
    const record = makeRecord();
    const result = await probeRecordIdentity(record, {
      probeProcess: async (pid) => ({
        pid,
        creationTime: record.processCreationTime ?? "",
        executablePath: "C:\\other\\evil.exe",
        commandLine: record.serviceCommandLine ?? "",
      }),
      platform: "win32",
    });
    expect(result).toMatchObject({ status: "mismatch", reason: "executable-mismatch" });
  });

  it("reports MISMATCH when the command line does not embed this instance's directory", async () => {
    const record = makeRecord();
    const result = await probeRecordIdentity(record, {
      probeProcess: async (pid) => ({
        pid,
        creationTime: record.processCreationTime ?? "",
        executablePath: record.executablePath ?? "",
        commandLine: "dsh --profile skillstudio --patch C:\\somewhere\\else",
      }),
      platform: "win32",
    });
    expect(result).toMatchObject({ status: "mismatch", reason: "command-line-mismatch" });
  });

  it("treats a record without creation time as UNKNOWN, never verified", async () => {
    const record = makeRecord({ processCreationTime: null });
    const result = await probeRecordIdentity(record, {
      probeProcess: async (pid) => ({
        pid,
        creationTime: "x",
        executablePath: "y",
        commandLine: "",
      }),
      platform: "win32",
    });
    expect(result).toMatchObject({ status: "unknown", reason: "no-recorded-creation-time" });
  });
});

describe("stop policy", () => {
  it("only authorises a kill for a verified identity", async () => {
    const record = makeRecord();
    const verified = await decideStop(record, {
      probeProcess: async () => matchingFacts(record),
      platform: "win32",
    });
    expect(verified.action).toBe("kill");

    const gone = await decideStop(record, { probeProcess: async () => null, platform: "win32" });
    expect(gone.action).toBe("cleanup");

    const unknown = await decideStop(record, {
      probeProcess: async () => PROBE_FAILED,
      platform: "win32",
    });
    expect(unknown.action).toBe("leave");

    const mismatch = await decideStop(record, {
      probeProcess: async () => {
        throw new Error("boom");
      },
      platform: "win32",
    });
    expect(mismatch.action).toBe("leave");
  });

  it("kills, confirms the exit, then removes the record and the launch token", async () => {
    const record = makeRecord();
    let killed = false;
    const removeRecord = vi.fn();
    const forgetSecret = vi.fn();
    const result = await stopVerified(record, {
      probeProcess: async () => (killed ? null : matchingFacts(record)),
      killTree: async () => {
        killed = true;
        return { ok: true, exitCode: 0 };
      },
      goneTimeoutMs: 100,
      gonePollMs: 5,
      removeRecord,
      forgetSecret,
      platform: "win32",
      log: silentLog,
    });
    expect(result).toMatchObject({
      action: "kill",
      status: "verified",
      killed: true,
      cleaned: true,
    });
    expect(removeRecord).toHaveBeenCalledOnce();
    expect(forgetSecret).toHaveBeenCalledWith(record.instanceId);
  });

  it("keeps the record when taskkill fails", async () => {
    const record = makeRecord();
    const removeRecord = vi.fn();
    const markCleanupPending = vi.fn();
    const result = await stopVerified(record, {
      probeProcess: async () => matchingFacts(record),
      killTree: async () => ({ ok: false, exitCode: 1 }),
      removeRecord,
      markCleanupPending,
      platform: "win32",
      log: silentLog,
    });
    expect(result).toMatchObject({ killed: false, cleaned: false });
    expect(removeRecord).not.toHaveBeenCalled();
    expect(markCleanupPending).toHaveBeenCalledOnce();
  });

  it("keeps the record when the exit cannot be confirmed after a successful taskkill", async () => {
    const record = makeRecord();
    const removeRecord = vi.fn();
    const markCleanupPending = vi.fn();
    const result = await stopVerified(record, {
      probeProcess: async () => matchingFacts(record),
      killTree: async () => ({ ok: true, exitCode: 0 }),
      goneTimeoutMs: 40,
      gonePollMs: 5,
      removeRecord,
      markCleanupPending,
      platform: "win32",
      log: silentLog,
    });
    expect(result).toMatchObject({ action: "kill", killed: true, cleaned: false });
    expect(removeRecord).not.toHaveBeenCalled();
    expect(markCleanupPending).toHaveBeenCalledOnce();
  });

  it("never kills a recycled PID and marks the record stale", async () => {
    const record = makeRecord();
    const killTree = vi.fn();
    const markStale = vi.fn();
    const result = await stopVerified(record, {
      probeProcess: async (pid) => ({
        pid,
        creationTime: "recycled",
        executablePath: record.executablePath ?? "",
        commandLine: record.serviceCommandLine ?? "",
      }),
      killTree,
      markStale,
      platform: "win32",
      log: silentLog,
    });
    expect(result).toMatchObject({
      action: "leave",
      status: "mismatch",
      killed: false,
      cleaned: false,
    });
    expect(killTree).not.toHaveBeenCalled();
    expect(markStale).toHaveBeenCalledOnce();
  });

  it("never kills when the cross-process claim was lost", async () => {
    const record = makeRecord();
    const killTree = vi.fn();
    const markCleanupPending = vi.fn();
    const result = await stopVerified(record, {
      probeProcess: async () => matchingFacts(record),
      killTree,
      assertClaim: () => false,
      markCleanupPending,
      platform: "win32",
      log: silentLog,
    });
    expect(result.killed).toBe(false);
    expect(killTree).not.toHaveBeenCalled();
    expect(markCleanupPending).toHaveBeenCalledOnce();
  });

  it("cleans up a provably gone process without killing anything", async () => {
    const record = makeRecord();
    const removeRecord = vi.fn();
    const forgetSecret = vi.fn();
    const killTree = vi.fn();
    const result = await stopVerified(record, {
      probeProcess: async () => null,
      killTree,
      removeRecord,
      forgetSecret,
      platform: "win32",
      log: silentLog,
    });
    expect(result).toMatchObject({ action: "cleanup", cleaned: true });
    expect(killTree).not.toHaveBeenCalled();
    expect(removeRecord).toHaveBeenCalledOnce();
  });

  it("decides what may be forgotten only after a proven exit", () => {
    // A child handle or a `cleaned` flag is not process-exit proof; only the
    // direct exitConfirmed proof together with completed metadata cleanup is.
    expect(recordSafeToForget({ liveChild: true })).toBe(false);
    expect(recordSafeToForget({ stop: { cleaned: true } })).toBe(false);
    expect(recordSafeToForget({ stop: { cleaned: true, exitConfirmed: false } })).toBe(false);
    expect(recordSafeToForget({ stop: { cleaned: false, exitConfirmed: true } })).toBe(false);
    expect(recordSafeToForget({ stop: { cleaned: true, exitConfirmed: true } })).toBe(true);
    expect(recordSafeToForget({})).toBe(false);
  });

  it("keeps process-exit proof separate from a failed SecretStorage cleanup (IR-02)", async () => {
    const record = makeRecord();
    const removeRecord = vi.fn();
    const markCleanupPending = vi.fn();
    const result = await stopVerified(record, {
      probeProcess: async () => null,
      removeRecord,
      forgetSecret: async () => {
        throw new Error("SecretStorage write failed");
      },
      markCleanupPending,
      platform: "win32",
      log: silentLog,
    });
    expect(result).toMatchObject({
      action: "cleanup",
      cleaned: false,
      exitConfirmed: true,
    });
    expect(removeRecord).not.toHaveBeenCalled();
    expect(markCleanupPending).toHaveBeenCalledOnce();
  });

  it("reports cleaned=false when the registry removal fails after a proven exit (IR-02)", async () => {
    const record = makeRecord();
    const forgetSecret = vi.fn();
    const markCleanupPending = vi.fn();
    const result = await stopVerified(record, {
      probeProcess: async () => null,
      forgetSecret,
      removeRecord: () => {
        throw new Error("registry write failed");
      },
      markCleanupPending,
      platform: "win32",
      log: silentLog,
    });
    expect(result).toMatchObject({
      action: "cleanup",
      cleaned: false,
      exitConfirmed: true,
    });
    expect(forgetSecret).toHaveBeenCalledOnce();
    expect(markCleanupPending).toHaveBeenCalledOnce();
  });
});

describe("listener authority", () => {
  it("matches a listener whose command line embeds the instance directory", async () => {
    const record = makeRecord();
    const authority = await inspectAuthority(record, {
      probeListener: async (port) => ({
        ...matchingFacts(record),
        pid: 555,
        commandLine: matchingFacts(record).commandLine ?? "",
        port,
      }),
      platform: "win32",
    });
    expect(authority.status).toBe("match");
  });

  it("refuses a foreign listener and an unknown probe", async () => {
    const record = makeRecord();
    const foreign = await inspectAuthority(record, {
      probeListener: async () => ({
        pid: 9,
        creationTime: "x",
        executablePath: "y",
        commandLine: "some other server",
      }),
      platform: "win32",
    });
    expect(foreign.status).toBe("foreign");
    const unknown = await inspectAuthority(record, {
      probeListener: async () => PROBE_FAILED,
      platform: "win32",
    });
    expect(unknown.status).toBe("unknown");
    const none = await inspectAuthority(record, {
      probeListener: async () => null,
      platform: "win32",
    });
    expect(none.status).toBe("none");
  });
});

describe("resolveStopTarget", () => {
  it("blocks a stop whose record identity is incomplete", async () => {
    const record = makeRecord({ instanceDirectory: null });
    const result = await resolveStopTarget(record, {
      probeProcess: async () => null,
      platform: "win32",
    });
    expect(result.blocked).toContain("record-identity-incomplete");
  });

  it("repairs the recorded PID from the matching listener", async () => {
    const record = makeRecord();
    const result = await resolveStopTarget(record, {
      probeProcess: async () => null,
      probeListener: async (port) => ({
        ...matchingFacts(record),
        pid: 777,
        commandLine: record.serviceCommandLine ?? "",
        port,
      }),
      platform: "win32",
    });
    expect(result.record?.pid).toBe(777);
  });

  it("never repairs an UNKNOWN identity into a killable target", async () => {
    const record = makeRecord();
    const result = await resolveStopTarget(record, {
      probeProcess: async () => PROBE_FAILED,
      platform: "win32",
    });
    expect(result.blocked).toContain("identity-unknown");
  });

  it("marks a provably gone process with a foreign listener as cleanup-only", async () => {
    const record = makeRecord();
    const result = await resolveStopTarget(record, {
      probeProcess: async () => null,
      probeListener: async () => ({
        pid: 9,
        creationTime: "x",
        executablePath: "y",
        commandLine: "other",
      }),
      platform: "win32",
    });
    expect(result.cleanupOnly).toBe(true);
  });
});

describe("verifyInstance (adoption)", () => {
  const record = makeRecord();
  const alive = async () => matchingFacts(record);
  const redeem = async () => ({
    port: record.port,
    authority: record.authority ?? "",
    cookie: "dsh-auth=1",
  });

  it("refuses a record it does not own", async () => {
    const result = await verifyInstance(makeRecord({ owner: "someone-else" }), {
      redeem,
      platform: "win32",
    });
    expect(result).toMatchObject({ ok: false, state: "unverified", reason: "not-ours" });
  });

  it("refuses when no redeemer is available (no token proof)", async () => {
    const result = await verifyInstance(makeRecord(), { probeProcess: alive, platform: "win32" });
    expect(result).toMatchObject({ ok: false, reason: "no-redeemer" });
  });

  it("adopts from the launch-token proof without blocking on Windows process/listener probes", async () => {
    const probeProcess = vi.fn(alive);
    const probeListener = vi.fn(async () => ({
      pid: 4242,
      creationTime: record.processCreationTime ?? "",
      executablePath: record.executablePath ?? "",
      commandLine: record.serviceCommandLine ?? "",
    }));
    const result = await verifyInstance(makeRecord(), {
      probeProcess,
      probeListener,
      redeem,
      platform: "win32",
    });
    expect(result).toMatchObject({ ok: true, state: "alive", reason: "token-verified" });
    expect(result.host).toMatchObject({ authority: record.authority, cookie: "dsh-auth=1" });
    expect(probeProcess).not.toHaveBeenCalled();
    expect(probeListener).not.toHaveBeenCalled();
  });

  it("refuses when the launch token does not redeem but does not report GONE", async () => {
    const result = await verifyInstance(makeRecord(), {
      probeProcess: alive,
      probeListener: async () => null,
      redeem: async () => null,
      platform: "win32",
    });
    expect(result.ok).toBe(false);
    expect(result.state).toBe("unverified");
  });

  it("reports GONE when the process and listener are provably gone", async () => {
    const result = await verifyInstance(makeRecord(), {
      probeProcess: async () => null,
      probeListener: async () => null,
      redeem: async () => {
        throw new Error("transport failed");
      },
      platform: "win32",
    });
    expect(result).toMatchObject({ ok: false, state: "gone" });
  });

  it("does not report GONE for an executable mismatch with no listener", async () => {
    const record = makeRecord();
    const result = await verifyInstance(record, {
      probeProcess: async (pid) => ({
        pid,
        creationTime: record.processCreationTime ?? "",
        executablePath: "C:\\somewhere-else\\dsh.exe",
        commandLine: record.serviceCommandLine ?? "",
      }),
      probeListener: async () => null,
      redeem: async () => {
        throw new Error("transport failed");
      },
      platform: "win32",
    });
    expect(result.ok).toBe(false);
    expect(result.state).toBe("unverified");
    expect(result.reason).not.toBe("process-gone");
  });

  it("refuses an authority mismatch", async () => {
    const result = await verifyInstance(makeRecord(), {
      probeProcess: alive,
      redeem: async () => ({ port: 1, authority: "127.0.0.1:1", cookie: "x" }),
      platform: "win32",
    });
    expect(result).toMatchObject({ ok: false, reason: "authority-mismatch" });
  });
});

describe("cleanupStoppedRecord", () => {
  it("removes a tombstone only when the service is re-proven gone", async () => {
    const record = makeRecord({ state: INSTANCE_STATE.STOPPED });
    const removeRecord = vi.fn();
    const forgetSecret = vi.fn();
    const cleaned = await cleanupStoppedRecord(record, {
      probeProcess: async () => null,
      removeRecord,
      forgetSecret,
      platform: "win32",
      log: silentLog,
    });
    expect(cleaned.cleaned).toBe(true);
    expect(removeRecord).toHaveBeenCalledOnce();
    expect(forgetSecret).toHaveBeenCalledOnce();

    const kept = await cleanupStoppedRecord(record, {
      probeProcess: async () => matchingFacts(record),
      removeRecord,
      forgetSecret,
      platform: "win32",
      log: silentLog,
    });
    expect(kept.cleaned).toBe(false);
  });

  it("ignores a record that is not a tombstone", async () => {
    const result = await cleanupStoppedRecord(makeRecord(), { probeProcess: async () => null });
    expect(result.cleaned).toBe(false);
    expect(result.reason).toBe("not-stopped");
  });

  it("SLC-10: cleans a stopped tombstone only when the original process is proven gone", async () => {
    const record = makeRecord({ state: INSTANCE_STATE.STOPPED });
    const facts = matchingFacts(record);
    const cases: Array<{
      name: string;
      probe: () => Promise<unknown>;
      expected: boolean;
      reason?: string;
    }> = [
      { name: "GONE", probe: async () => null, expected: true },
      {
        name: "creation-time-mismatch",
        probe: async () => ({ ...facts, creationTime: "recycled-creation-time" }),
        expected: true,
        reason: "creation-time-mismatch",
      },
      {
        name: "executable-mismatch",
        probe: async () => ({ ...facts, executablePath: "C:\\other\\dsh.exe" }),
        expected: false,
        reason: "executable-mismatch",
      },
      {
        name: "command-line-mismatch",
        probe: async () => ({ ...facts, commandLine: "dsh --profile other" }),
        expected: false,
        reason: "command-line-mismatch",
      },
      { name: "UNKNOWN", probe: async () => PROBE_FAILED, expected: false, reason: "probe-error" },
    ];
    for (const testCase of cases) {
      const removeRecord = vi.fn();
      const forgetSecret = vi.fn();
      const result = await cleanupStoppedRecord(record, {
        probeProcess: testCase.probe as never,
        removeRecord,
        forgetSecret,
        platform: "win32",
        log: silentLog,
      });
      expect(result.cleaned, testCase.name).toBe(testCase.expected);
      if (testCase.reason) expect(result.reason, testCase.name).toBe(testCase.reason);
      expect(removeRecord.mock.calls.length, testCase.name).toBe(testCase.expected ? 1 : 0);
      expect(forgetSecret.mock.calls.length, testCase.name).toBe(testCase.expected ? 1 : 0);
    }
  });
});

describe("logical-window adoption and janitor policy", () => {
  const now = Date.parse("2026-12-14T10:10:00.000Z");

  it("adopts this window's own record regardless of heartbeat", () => {
    expect(canAdopt(makeRecord({ windowId: "window-a" }), { windowId: "window-a" })).toBe(true);
  });

  it("never adopts another window's record, whether it looks live or dead", () => {
    const live = makeRecord({
      windowId: "window-b",
      heartbeatAt: "2026-12-14T10:09:59.000Z",
    });
    const stale = makeRecord({
      windowId: "window-b",
      heartbeatAt: "2026-12-14T09:00:00.000Z",
    });
    expect(canAdopt(live, { windowId: "window-a" })).toBe(false);
    expect(canAdopt(stale, { windowId: "window-a" })).toBe(false);
  });

  it("never adopts retired records or other owners", () => {
    expect(canAdopt(makeRecord({ state: INSTANCE_STATE.STOPPED }), { windowId: "window-a" })).toBe(
      false,
    );
    expect(canAdopt(makeRecord({ state: INSTANCE_STATE.STALE }), { windowId: "window-a" })).toBe(
      false,
    );
    expect(canAdopt(makeRecord({ owner: "x" }), { windowId: "window-a" })).toBe(false);
  });

  it("migrates only a legacy record whose windowId is the current renderer session", () => {
    const legacy = makeRecord({ windowId: "renderer-session-1" });
    expect(
      canAdopt(legacy, {
        windowId: "stable-window-a",
        legacyWindowId: "renderer-session-1",
      }),
    ).toBe(true);
    expect(
      canAdopt(legacy, {
        windowId: "stable-window-a",
        legacyWindowId: "renderer-session-2",
      }),
    ).toBe(false);
  });

  it("ranks this window's stable record above a legacy match and any foreign record", () => {
    const stable = makeRecord({
      instanceId: "stable",
      windowId: "window-a",
      heartbeatAt: "2026-12-14T10:00:00.000Z",
    });
    const legacy = makeRecord({
      instanceId: "legacy",
      windowId: "renderer-session-1",
      heartbeatAt: "2026-12-14T10:09:00.000Z",
    });
    const foreign = makeRecord({
      instanceId: "foreign",
      windowId: "window-b",
      heartbeatAt: "2026-12-14T10:09:30.000Z",
    });
    const chosen = chooseRestorable([foreign, legacy, stable], {
      windowId: "window-a",
      legacyWindowId: "renderer-session-1",
    });
    expect(chosen?.instanceId).toBe("stable");
  });

  it("chooses the current renderer-session legacy record when no stable record exists", () => {
    const legacy = makeRecord({ instanceId: "legacy", windowId: "renderer-session-1" });
    const foreign = makeRecord({ instanceId: "foreign", windowId: "window-b" });
    const chosen = chooseRestorable([foreign, legacy], {
      windowId: "stable-window-a",
      legacyWindowId: "renderer-session-1",
    });
    expect(chosen?.instanceId).toBe("legacy");
  });

  it("keeps this window's record adoptable after workspace folders change", () => {
    const own = makeRecord({
      instanceId: "own-reloaded",
      windowId: "window-a",
      workspaceKey: "old-workspace-key",
    });
    const foreign = makeRecord({
      instanceId: "foreign-new-workspace",
      windowId: "window-b",
      workspaceKey: "new-workspace-key",
    });
    const chosen = chooseRestorable([foreign, own], {
      windowId: "window-a",
    });
    expect(chosen?.instanceId).toBe("own-reloaded");
  });

  it("never uses a shared workspaceKey to select another window's record", () => {
    const own = makeRecord({
      instanceId: "own",
      windowId: "window-a",
      workspaceKey: "shared-workspace",
    });
    const otherWindowSameWorkspace = makeRecord({
      instanceId: "other-window",
      windowId: "window-b",
      workspaceKey: "shared-workspace",
    });
    expect(
      chooseRestorable([otherWindowSameWorkspace, own], { windowId: "window-a" }),
    ).toMatchObject({ instanceId: "own" });
    expect(chooseRestorable([otherWindowSameWorkspace], { windowId: "window-a" })).toBeNull();
  });

  it("janitor stops only stale own records or provably dead foreign records", () => {
    const stale = makeRecord({ windowId: "window-a", heartbeatAt: "2026-12-14T09:00:00.000Z" });
    expect(janitorDecision(stale, { windowId: "window-a", now })).toBe("stop");
    const fresh = makeRecord({ windowId: "window-a", heartbeatAt: "2026-12-14T10:09:59.000Z" });
    expect(janitorDecision(fresh, { windowId: "window-a", now })).toBe("skip");
    const foreign = makeRecord({ windowId: "window-b", heartbeatAt: "2026-12-14T09:00:00.000Z" });
    expect(janitorDecision(foreign, { windowId: "window-a", windowAlive: true, now })).toBe("skip");
    expect(janitorDecision(foreign, { windowId: "window-a", windowAlive: null, now })).toBe("skip");
    expect(janitorDecision(foreign, { windowId: "window-a", windowAlive: false, now })).toBe(
      "stop",
    );
  });
});

describe("DSH compatibility", () => {
  it("compares the CLI version with the lower bound, including prerelease precedence", () => {
    for (const version of ["0.4.0-rc.1", "0.4.0-rc.10", "0.4.0", "0.4.1", "0.10.0", "1.0.0"]) {
      expect(dshCompatibility(version).ok, version).toBe(true);
    }
    for (const version of ["0.2.2-rc.5", "0.3.9", "0.4.0-alpha.3", "0.4.0-rc.0", "0.4.0-rc.01"]) {
      expect(dshCompatibility(version).ok, version).toBe(false);
    }
    expect(dshCompatibility(null)).toMatchObject({ ok: false, reason: "dsh-version-unknown" });
    expect(dshCompatibility("").supportedSeries).toBe(">=0.4.0-rc.1");
  });
});

describe("ownership boundary", () => {
  it("keeps the recorded owner id stable", () => {
    expect(OWNER_ID).toBe("odango-chan.skill-studio-dsh");
  });
});

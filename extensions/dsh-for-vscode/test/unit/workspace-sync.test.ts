/**
 * C3 dynamic workspace binding tests.
 *
 * These exercise the C-side state machine with injected root inspection and a
 * fake B acknowledgement. They prove the invariants a real DSH run must also
 * satisfy: a workspace change invalidates the old revision, SYNCED needs a
 * verified read-back, MANUAL survives VS Code changes, invalid roots never fall
 * back to home/another root, and a bridge reconnect needs a fresh ack.
 */

import { describe, expect, it } from "vitest";
import type { WorkspaceRootInspection } from "../../src/instance/config-overlay.js";
import type { WorkspaceAck, WorkspaceBridgeState } from "../../src/workspace/protocol.js";
import { WORKSPACE_SYNC_STATE } from "../../src/workspace/protocol.js";
import type { WorkspaceSync } from "../../src/workspace/sync.js";
import { WorkspaceSync as Sync } from "../../src/workspace/sync.js";
import {
  WORKSPACE_BINDING_STATE,
  WorkspaceBinding,
  type WorkspaceRoot,
} from "../../src/workspace/workspace-binding.js";

function root(fsPath: string, uri = `file://${fsPath}`): WorkspaceRoot {
  return { uri, fsPath, name: fsPath.split("/").pop() ?? fsPath, scheme: "file" };
}

function harness(folders: readonly WorkspaceRoot[]) {
  const binding = new WorkspaceBinding({ folders, log: () => {} });
  const invalidRoots = new Set<string>();
  let now = 10_000;
  const logs: Array<{ event: string; data?: Record<string, unknown> }> = [];
  const sync = new Sync({
    binding,
    inspectRoot: (value): WorkspaceRootInspection => {
      const invalid = invalidRoots.has(value);
      return {
        state: invalid ? "ACTIVE_ROOT_INVALID" : "ACTIVE_ROOT_VALID",
        activeRoot: value,
        reason: invalid ? "root-missing" : null,
      };
    },
    now: () => now,
    log: (event, data) => logs.push({ event, data }),
  });
  return {
    binding,
    sync,
    logs,
    invalidRoots,
    advance(ms: number) {
      now += ms;
    },
  };
}

function connected(h: ReturnType<typeof harness>, instanceId = "instance-1"): void {
  h.sync.setBridge(true, instanceId);
}

function body(sync: WorkspaceSync): WorkspaceBridgeState {
  const answer = sync.state();
  if (answer.status !== 200) throw new Error(`state request returned ${answer.status}`);
  return answer.body as WorkspaceBridgeState;
}

function ack(state: ReturnType<typeof body>, overrides: Partial<WorkspaceAck> = {}): WorkspaceAck {
  return {
    protocolVersion: "1.0",
    source: "ca-mode",
    instanceId: state.instanceId,
    revision: state.revision,
    ackToken: state.ackToken,
    status: "applied",
    sessionId: "session-1",
    cwd: state.targetPath ?? "/work/none",
    targetPath: state.targetPath,
    external: null,
    verified: true,
    reason: null,
    error: null,
    pluginVersion: "0.1.0",
    ...overrides,
  };
}

function accepted(
  sync: WorkspaceSync,
  state: ReturnType<typeof body>,
  overrides: Partial<WorkspaceAck> = {},
): void {
  expect(sync.acceptAck(ack(state, overrides)).status).toBe(204);
}

describe("C3 WorkspaceSync", () => {
  it("binds a single root and reports SYNCED only after a verified DSH ack", () => {
    const h = harness([root("/work/a")]);
    connected(h);
    const state = body(h.sync);
    expect(state).toMatchObject({
      apply: true,
      targetPath: "/work/a",
      bindingState: WORKSPACE_BINDING_STATE.FOLLOW,
      manual: false,
    });
    expect(h.sync.diagnostics().state).toBe(WORKSPACE_SYNC_STATE.SYNCING);

    accepted(h.sync, state);
    const diagnostics = h.sync.diagnostics();
    expect(diagnostics.state).toBe(WORKSPACE_SYNC_STATE.SYNCED);
    expect(diagnostics.dshWorkspace).toMatchObject({
      path: "/work/a",
      sessionId: "session-1",
      verified: true,
    });
    expect(diagnostics.session.preserved).toBe(true);
  });

  it("records the time from revision issuance to the real Workspace read-back ACK", () => {
    const h = harness([root("/work/a")]);
    connected(h);
    const state = body(h.sync);
    h.advance(275);
    accepted(h.sync, state);
    const event = h.logs.find((entry) => entry.event === "workspaceSync.ack");
    expect(event?.data).toMatchObject({
      status: "applied",
      pendingElapsedMs: 275,
      revisionElapsedMs: expect.any(Number),
    });
    expect(event?.data?.revisionElapsedMs).toBeGreaterThan(0);
    expect(h.sync.diagnostics().lastAckElapsedMs).toBeGreaterThan(0);
  });

  it("accepts Session observation independently of the Workspace read-back ACK", () => {
    const h = harness([root("/work/a")]);
    connected(h);
    const result = h.sync.acceptSessionObserved({
      source: "ca-mode",
      sessionId: "session-1",
    });
    expect(result).toEqual({ status: 204, body: null });
    expect(h.sync.lastObservedSessionId()).toBe("session-1");
    expect(h.sync.diagnostics().sessionObservation?.sessionId).toBe("session-1");
    expect(h.sync.diagnostics().lastAck).toBeNull();
  });

  it("rejects invalid or untrusted Session observations", () => {
    const h = harness([root("/work/a")]);
    connected(h);
    expect(h.sync.acceptSessionObserved({ source: "other", sessionId: "session-1" }).status).toBe(
      400,
    );
    expect(h.sync.acceptSessionObserved({ source: "ca-mode", sessionId: "../secret" }).status).toBe(
      400,
    );
    expect(h.sync.lastObservedSessionId()).toBeNull();
  });

  it("clears a Session observation when the LocalAdapter generation changes", () => {
    const h = harness([root("/work/a")]);
    connected(h);
    h.sync.acceptSessionObserved({ source: "ca-mode", sessionId: "session-1" });
    expect(h.sync.lastObservedSessionId()).toBe("session-1");

    h.sync.setBridge(false, null);
    expect(h.sync.lastObservedSessionId()).toBeNull();
    h.sync.setBridge(true, "instance-2");
    expect(h.sync.lastObservedSessionId()).toBeNull();
  });

  it("invalidates the old revision when the VS Code root switches A -> B", () => {
    const h = harness([root("/work/a")]);
    connected(h);
    const first = body(h.sync);
    accepted(h.sync, first);

    h.binding.updateFolders([root("/work/b")]);
    h.sync.refresh("folders-changed");
    const second = body(h.sync);
    expect(second.revision).toBeGreaterThan(first.revision);
    expect(second.targetPath).toBe("/work/b");
    expect(h.sync.diagnostics().state).toBe(WORKSPACE_SYNC_STATE.SYNCING);
    expect(h.sync.diagnostics().lastAckElapsedMs).toBeNull();

    const stale = h.sync.acceptAck(ack(first));
    expect(stale.status).toBe(409);
    expect(stale.body).toEqual({ error: "stale-revision" });

    accepted(h.sync, second);
    expect(h.sync.diagnostics()).toMatchObject({
      state: WORKSPACE_SYNC_STATE.SYNCED,
      dshWorkspace: { path: "/work/b", sessionId: "session-1" },
    });
  });

  it("refuses stale A/B acknowledgements after a rapid A -> B -> C switch", () => {
    const h = harness([root("/work/a")]);
    connected(h);
    const first = body(h.sync);
    accepted(h.sync, first);

    h.binding.updateFolders([root("/work/b")]);
    h.sync.refresh("folders-changed-b");
    const second = body(h.sync);
    h.binding.updateFolders([root("/work/c")]);
    h.sync.refresh("folders-changed-c");
    const third = body(h.sync);

    expect(first.revisionIssuedAt).toBeLessThan(second.revisionIssuedAt);
    expect(second.revisionIssuedAt).toBeLessThan(third.revisionIssuedAt);
    expect(third.revision).toBeGreaterThan(second.revision);
    expect(third.targetPath).toBe("/work/c");
    expect(h.sync.acceptAck(ack(first)).status).toBe(409);
    expect(h.sync.acceptAck(ack(second)).status).toBe(409);
    expect(h.sync.diagnostics().state).toBe(WORKSPACE_SYNC_STATE.SYNCING);

    accepted(h.sync, third);
    expect(h.sync.diagnostics()).toMatchObject({
      state: WORKSPACE_SYNC_STATE.SYNCED,
      dshWorkspace: { path: "/work/c", sessionId: "session-1", verified: true },
    });
  });

  it("issues a fresh bridge generation per state owner and a monotonic revision ticket", () => {
    const first = harness([root("/work/a")]);
    connected(first);
    const initial = body(first.sync);
    first.binding.updateFolders([root("/work/b")]);
    first.sync.refresh("folders-changed");
    const changed = body(first.sync);
    expect(changed.bridgeGeneration).toBe(initial.bridgeGeneration);
    expect(changed.revisionIssuedAt).toBeGreaterThan(initial.revisionIssuedAt);

    const reloaded = harness([root("/work/a")]);
    connected(reloaded);
    const afterReload = body(reloaded.sync);
    expect(afterReload.bridgeGeneration).not.toBe(initial.bridgeGeneration);
    expect(afterReload.revision).toBe(initial.revision);
  });

  it("never auto-picks a multi-root root and syncs only an explicit selection", () => {
    const first = root("/work/a");
    const second = root("/work/b");
    const h = harness([first, second]);
    connected(h);
    let state = body(h.sync);
    expect(state).toMatchObject({
      bindingState: WORKSPACE_BINDING_STATE.UNBOUND_MULTI_ROOT,
      state: WORKSPACE_SYNC_STATE.UNBOUND_MULTI_ROOT,
      apply: false,
      targetPath: null,
    });
    expect(h.sync.diagnostics().state).toBe(WORKSPACE_SYNC_STATE.UNBOUND_MULTI_ROOT);

    expect(h.binding.selectActiveRoot(second.uri).ok).toBe(true);
    h.sync.resumeFollowing("manual-root-selection");
    h.sync.refresh("manual-root-selection");
    state = body(h.sync);
    expect(state).toMatchObject({
      bindingState: WORKSPACE_BINDING_STATE.MANUAL,
      apply: true,
      targetPath: second.fsPath,
    });
    accepted(h.sync, state);
    expect(h.sync.diagnostics().state).toBe(WORKSPACE_SYNC_STATE.SYNCED);

    h.binding.restoreFollow();
    h.sync.resumeFollowing("restore-follow");
    h.sync.refresh("restore-follow");
    expect(body(h.sync)).toMatchObject({
      bindingState: WORKSPACE_BINDING_STATE.UNBOUND_MULTI_ROOT,
      apply: false,
      targetPath: null,
    });
  });

  it("keeps the current DSH workspace and applies nothing when the root is invalid", () => {
    const h = harness([root("/work/a")]);
    connected(h);
    const first = body(h.sync);
    accepted(h.sync, first);
    expect(h.sync.diagnostics().dshWorkspace.path).toBe("/work/a");

    h.invalidRoots.add("/work/a");
    h.sync.refresh("folders-changed");
    const state = body(h.sync);
    expect(state).toMatchObject({
      apply: false,
      targetPath: null,
    });
    expect(h.sync.diagnostics()).toMatchObject({
      state: WORKSPACE_SYNC_STATE.SYNC_FAILED,
      reason: "root-missing",
      dshWorkspace: { path: "/work/a" },
    });
  });

  it("does not invent a target in the user's home or workspaceFolders[0] when unbound", () => {
    const h = harness([]);
    connected(h);
    expect(body(h.sync)).toMatchObject({
      bindingState: WORKSPACE_BINDING_STATE.UNBOUND,
      state: WORKSPACE_SYNC_STATE.UNBOUND,
      apply: false,
      targetPath: null,
    });
  });

  it("enters MANUAL on a DSH-side choice and never overwrites it on a VS Code change", () => {
    const h = harness([root("/work/a")]);
    connected(h);
    const first = body(h.sync);
    accepted(h.sync, first);

    accepted(h.sync, first, {
      status: "manual",
      verified: false,
      cwd: "/work/other",
      external: { cwd: "/work/other", at: 123 },
      reason: "external-cwd-change",
    });
    const manual = h.sync.diagnostics();
    expect(manual.state).toBe(WORKSPACE_SYNC_STATE.MANUAL);
    expect(manual.manual).toBe(true);
    expect(manual.manualSource).toBe("dsh");
    const manualState = body(h.sync);
    expect(manualState).toMatchObject({ apply: false, manual: true });

    h.binding.updateFolders([root("/work/b")]);
    h.sync.refresh("folders-changed");
    const afterSwitch = body(h.sync);
    expect(afterSwitch).toMatchObject({
      apply: false,
      manual: true,
      state: WORKSPACE_SYNC_STATE.MANUAL,
    });
    accepted(h.sync, afterSwitch, {
      status: "manual",
      verified: false,
      reason: "dsh-manual-override",
      cwd: "/work/other",
      targetPath: null,
    });
    expect(h.sync.diagnostics().state).toBe(WORKSPACE_SYNC_STATE.MANUAL);

    h.sync.resumeFollowing("user-sync");
    const resumed = body(h.sync);
    expect(resumed).toMatchObject({ apply: true, targetPath: "/work/b", manual: false });
    expect(resumed.resumeEpoch).toBeGreaterThan(afterSwitch.resumeEpoch);
    accepted(h.sync, resumed, { cwd: "/work/b", targetPath: "/work/b" });
    expect(h.sync.diagnostics().state).toBe(WORKSPACE_SYNC_STATE.SYNCED);
  });

  it("stays MANUAL through repeated VS Code switches and applies the latest target after follow", () => {
    const h = harness([root("/work/a")]);
    connected(h);
    const first = body(h.sync);
    accepted(h.sync, first);
    accepted(h.sync, first, {
      status: "manual",
      verified: false,
      cwd: "/work/manual",
      external: { cwd: "/work/manual", at: 1 },
      reason: "external-cwd-change",
    });
    expect(h.sync.diagnostics().state).toBe(WORKSPACE_SYNC_STATE.MANUAL);

    h.binding.updateFolders([root("/work/b")]);
    h.sync.refresh("manual-b");
    const manualB = body(h.sync);
    expect(manualB).toMatchObject({
      state: WORKSPACE_SYNC_STATE.MANUAL,
      apply: false,
      manual: true,
    });
    accepted(h.sync, manualB, {
      status: "manual",
      verified: false,
      cwd: "/work/manual",
      targetPath: null,
      reason: "dsh-manual-override",
    });

    h.binding.updateFolders([root("/work/c")]);
    h.sync.refresh("manual-c");
    const manualC = body(h.sync);
    expect(manualC).toMatchObject({
      state: WORKSPACE_SYNC_STATE.MANUAL,
      apply: false,
      manual: true,
    });
    accepted(h.sync, manualC, {
      status: "manual",
      verified: false,
      cwd: "/work/manual",
      targetPath: null,
      reason: "dsh-manual-override",
    });
    expect(h.sync.diagnostics().state).toBe(WORKSPACE_SYNC_STATE.MANUAL);

    h.sync.resumeFollowing("follow-latest-c");
    const resumed = body(h.sync);
    expect(resumed).toMatchObject({
      apply: true,
      targetPath: "/work/c",
      manual: false,
    });
    expect(resumed.resumeEpoch).toBeGreaterThan(manualC.resumeEpoch);
    accepted(h.sync, resumed, { cwd: "/work/c", targetPath: "/work/c" });
    expect(h.sync.diagnostics()).toMatchObject({
      state: WORKSPACE_SYNC_STATE.SYNCED,
      dshWorkspace: { path: "/work/c" },
    });
  });

  it("reports UNSUPPORTED_WORKSPACE and never pretends SYNCED when DSH lacks the interface", () => {
    const h = harness([root("/work/a")]);
    connected(h);
    const state = body(h.sync);
    accepted(h.sync, state, {
      status: "unsupported",
      verified: false,
      cwd: null,
      error: "dsh-working-directory-unsupported",
      reason: "dsh-working-directory-unsupported",
    });
    const diagnostics = h.sync.diagnostics();
    expect(diagnostics.state).toBe(WORKSPACE_SYNC_STATE.UNSUPPORTED_WORKSPACE);
    expect(diagnostics.supported).toBe(false);
    expect(diagnostics.lastResult).toBe("unsupported");
    expect(body(h.sync)).toMatchObject({ apply: false, targetPath: null });
  });

  it("reports a bridge disconnect and requires a fresh ack after reconnect", () => {
    const h = harness([root("/work/a")]);
    connected(h);
    const first = body(h.sync);
    accepted(h.sync, first);
    expect(h.sync.diagnostics().state).toBe(WORKSPACE_SYNC_STATE.SYNCED);

    h.sync.setBridge(false, null);
    expect(h.sync.state().status).toBe(503);
    expect(h.sync.diagnostics().bridge.connected).toBe(false);
    expect(h.sync.diagnostics().lastSyncAt).not.toBeNull();

    h.sync.setBridge(true, "instance-1");
    const reconnected = body(h.sync);
    expect(reconnected.revision).toBeGreaterThan(first.revision);
    expect(h.sync.diagnostics().state).toBe(WORKSPACE_SYNC_STATE.SYNCING);
    h.advance(130_000);
    expect(h.sync.diagnostics().state).toBe(WORKSPACE_SYNC_STATE.SYNC_FAILED);
    expect(h.sync.diagnostics().reason).toBe("ack-timeout");
    accepted(h.sync, reconnected);
    expect(h.sync.diagnostics().state).toBe(WORKSPACE_SYNC_STATE.SYNCED);
  });

  it("refuses an ack for another instance/revision/token and an unverified success", () => {
    const h = harness([root("/work/a")]);
    connected(h);
    const state = body(h.sync);
    expect(h.sync.acceptAck({ ...ack(state), instanceId: "foreign" }).status).toBe(409);
    expect(h.sync.acceptAck({ ...ack(state), revision: state.revision + 1 }).status).toBe(409);
    expect(h.sync.acceptAck({ ...ack(state), ackToken: "wrong" }).status).toBe(400);
    expect(h.sync.acceptAck({ ...ack(state), verified: false }).status).toBe(400);
    expect(h.sync.acceptAck({ ...ack(state), status: "applied", cwd: null }).status).toBe(400);
    expect(h.sync.acceptAck({ ...ack(state), extra: true }).status).toBe(400);
    expect(h.sync.diagnostics().state).toBe(WORKSPACE_SYNC_STATE.SYNCING);
  });

  it("invalidates the revision and retries after a Host revision-conflict ack", () => {
    const h = harness([root("/work/a")]);
    connected(h);
    const first = body(h.sync);
    const failed = h.sync.acceptAck(
      ack(first, {
        status: "failed",
        verified: false,
        reason: "revision-conflict",
        error: "revision-conflict",
      }),
    );
    expect(failed.status).toBe(204);
    expect(h.sync.diagnostics().state).toBe(WORKSPACE_SYNC_STATE.SYNCING);

    const retry = body(h.sync);
    expect(retry.revision).toBeGreaterThan(first.revision);
    expect(retry.ackToken).not.toBe(first.ackToken);
    accepted(h.sync, retry);
    expect(h.sync.diagnostics()).toMatchObject({
      state: WORKSPACE_SYNC_STATE.SYNCED,
      dshWorkspace: { path: "/work/a", sessionId: "session-1", verified: true },
    });
  });

  it("tracks a changed Session id without hiding it", () => {
    const h = harness([root("/work/a")]);
    connected(h);
    const first = body(h.sync);
    accepted(h.sync, first);
    h.binding.updateFolders([root("/work/b")]);
    h.sync.refresh("folders-changed");
    const second = body(h.sync);
    accepted(h.sync, second, { sessionId: "session-2", cwd: "/work/b" });
    const diagnostics = h.sync.diagnostics();
    expect(diagnostics.session).toMatchObject({
      id: "session-2",
      originalId: "session-1",
      changed: true,
      preserved: false,
    });
  });

  it("keeps two windows' instance ids, targets and manual state independent", () => {
    const first = harness([root("/work/a")]);
    const second = harness([root("/work/b")]);
    connected(first, "instance-1");
    connected(second, "instance-2");
    const firstState = body(first.sync);
    const secondState = body(second.sync);
    expect(firstState.instanceId).toBe("instance-1");
    expect(secondState.instanceId).toBe("instance-2");
    expect(firstState.targetPath).toBe("/work/a");
    expect(secondState.targetPath).toBe("/work/b");

    accepted(first.sync, firstState);
    expect(first.sync.diagnostics().state).toBe(WORKSPACE_SYNC_STATE.SYNCED);
    expect(second.sync.diagnostics().state).toBe(WORKSPACE_SYNC_STATE.SYNCING);

    accepted(second.sync, secondState);
    expect(second.sync.diagnostics().state).toBe(WORKSPACE_SYNC_STATE.SYNCED);
    accepted(first.sync, firstState, {
      status: "manual",
      verified: false,
      cwd: "/work/other",
      external: { cwd: "/work/other", at: 1 },
      reason: "external-cwd-change",
    });
    expect(first.sync.diagnostics().state).toBe(WORKSPACE_SYNC_STATE.MANUAL);
    expect(second.sync.diagnostics().state).toBe(WORKSPACE_SYNC_STATE.SYNCED);
    expect(second.sync.diagnostics().manual).toBe(false);
  });

  it("settles unsupported feedback out of SYNCING without losing a manual choice", () => {
    const h = harness([root("/work/a")]);
    connected(h);
    const first = body(h.sync);
    accepted(h.sync, first, {
      status: "manual",
      verified: false,
      cwd: "/work/other",
      external: { cwd: "/work/other", at: 123 },
      reason: "external-cwd-change",
    });
    expect(h.sync.diagnostics().state).toBe(WORKSPACE_SYNC_STATE.MANUAL);

    const manualState = body(h.sync);
    expect(manualState).toMatchObject({
      state: WORKSPACE_SYNC_STATE.MANUAL,
      manual: true,
      apply: false,
      targetPath: null,
    });
    accepted(h.sync, manualState, {
      status: "unsupported",
      verified: false,
      cwd: null,
      targetPath: null,
      reason: "dsh-working-directory-unsupported",
      error: "dsh-working-directory-unsupported",
    });
    const diagnostics = h.sync.diagnostics();
    expect(diagnostics.state).toBe(WORKSPACE_SYNC_STATE.MANUAL);
    expect(diagnostics.supported).toBe(false);
    expect(diagnostics.dshWorkspace.path).toBe("/work/other");
    expect(body(h.sync)).toMatchObject({ apply: false, targetPath: null });

    h.sync.resumeFollowing("follow-again");
    const resumed = body(h.sync);
    expect(resumed).toMatchObject({ manual: false, apply: true, targetPath: "/work/a" });
    expect(h.sync.diagnostics().supported).toBeNull();
  });
});

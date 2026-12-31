import { describe, expect, it } from "vitest";
import {
  bridgeUrls,
  buildAck,
  parseHostFenceResponse,
  parseHostSetResult,
  parseHostStatus,
  parseWorkspaceState,
  WORKSPACE_BRIDGE_PROTOCOL_VERSION,
  WORKSPACE_BRIDGE_SOURCE,
  WORKSPACE_HOST_FENCE_PATH,
  WORKSPACE_HOST_SET_PATH,
  WORKSPACE_HOST_STATUS_PATH,
  WORKSPACE_SESSION_OBSERVED_PATH,
  WORKSPACE_STATE_PATH,
} from "../src/contract.js";

function state(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    protocolVersion: WORKSPACE_BRIDGE_PROTOCOL_VERSION,
    source: WORKSPACE_BRIDGE_SOURCE,
    instanceId: "instance-1",
    bridgeGeneration: "generation-1",
    revision: 3,
    revisionIssuedAt: 1_700_000_000_000,
    ackToken: "token-abc",
    resumeEpoch: 1,
    apply: true,
    targetPath: "/work/a",
    bindingState: "FOLLOW",
    state: "SYNCING",
    manual: false,
    reason: "awaiting-dsh-ack",
    ...overrides,
  };
}

describe("ca-mode workspace contract", () => {
  it("derives the same-origin bridge URLs only inside the C adapter prefix", () => {
    expect(bridgeUrls("/dsh-abcdefgh1234/")).toEqual({
      stateUrl: `/dsh-abcdefgh1234/${WORKSPACE_STATE_PATH}`,
      ackUrl: `/dsh-abcdefgh1234/__skill-studio/workspace-state/ack`,
      hostSetUrl: `/dsh-abcdefgh1234${WORKSPACE_HOST_SET_PATH}`,
      hostStatusUrl: `/dsh-abcdefgh1234${WORKSPACE_HOST_STATUS_PATH}`,
      hostFenceUrl: `/dsh-abcdefgh1234${WORKSPACE_HOST_FENCE_PATH}`,
      sessionObservedUrl: `/dsh-abcdefgh1234/${WORKSPACE_SESSION_OBSERVED_PATH}`,
    });
    expect(bridgeUrls("/")).toBeNull();
    expect(bridgeUrls("/dsh-short/")).toBeNull();
  });

  it("parses a valid state revision and tolerates extra C diagnostics", () => {
    const parsed = parseWorkspaceState(state({ extra: "ignored" }));
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.state).toMatchObject({
        instanceId: "instance-1",
        bridgeGeneration: "generation-1",
        revision: 3,
        revisionIssuedAt: 1_700_000_000_000,
        ackToken: "token-abc",
        resumeEpoch: 1,
        apply: true,
        targetPath: "/work/a",
        bindingState: "FOLLOW",
      });
    }
  });

  it("rejects malformed state revisions", () => {
    expect(parseWorkspaceState(null)).toEqual({ ok: false, reason: "not-an-object" });
    expect(parseWorkspaceState(state({ protocolVersion: "2.0" }))).toEqual({
      ok: false,
      reason: "protocol-version",
    });
    expect(parseWorkspaceState(state({ source: "other" }))).toEqual({
      ok: false,
      reason: "source",
    });
    expect(parseWorkspaceState(state({ revision: -1 }))).toEqual({
      ok: false,
      reason: "revision",
    });
    expect(parseWorkspaceState(state({ bridgeGeneration: "" }))).toEqual({
      ok: false,
      reason: "bridge-generation",
    });
    expect(parseWorkspaceState(state({ revisionIssuedAt: -1 }))).toEqual({
      ok: false,
      reason: "revision-issued-at",
    });
    expect(parseWorkspaceState(state({ apply: "yes" }))).toEqual({
      ok: false,
      reason: "apply",
    });
    expect(parseWorkspaceState(state({ targetPath: 42 }))).toEqual({
      ok: false,
      reason: "target-path",
    });
    expect(parseWorkspaceState(state({ resumeEpoch: 1.5 }))).toEqual({
      ok: false,
      reason: "resume-epoch",
    });
  });

  it("builds an ack with the exact wire field set C validates", () => {
    const parsed = parseWorkspaceState(state());
    if (!parsed.ok) throw new Error("state did not parse");
    const ack = buildAck({
      state: parsed.state,
      status: "applied",
      sessionId: "session-1",
      cwd: "/work/a",
      targetPath: "/work/a",
      external: null,
      verified: true,
      reason: null,
      error: null,
    });
    expect(ack).toEqual({
      protocolVersion: "1.0",
      source: "ca-mode",
      instanceId: "instance-1",
      revision: 3,
      ackToken: "token-abc",
      status: "applied",
      sessionId: "session-1",
      cwd: "/work/a",
      targetPath: "/work/a",
      external: null,
      verified: true,
      reason: null,
      error: null,
      pluginVersion: "0.1.0",
    });
  });

  it("parses Host status and set results, refusing malformed shapes", () => {
    expect(
      parseHostStatus({
        supported: true,
        live: true,
        sessionId: "session-1",
        cwd: "/work/a",
        external: null,
      }),
    ).toEqual({
      supported: true,
      live: true,
      sessionId: "session-1",
      cwd: "/work/a",
      external: null,
    });
    expect(
      parseHostStatus({
        supported: true,
        live: true,
        sessionId: "session-1",
        cwd: null,
        external: { cwd: "/work/other", at: 1 },
      })?.external,
    ).toEqual({ cwd: "/work/other", at: 1 });
    expect(parseHostStatus({ supported: true })).toBeNull();
    expect(
      parseHostSetResult({
        ok: true,
        supported: true,
        sessionId: "session-1",
        cwd: "/work/b",
        changed: true,
        verified: true,
        error: null,
        reason: null,
        external: null,
      }),
    ).toMatchObject({ ok: true, verified: true, cwd: "/work/b" });
    expect(parseHostSetResult({ ok: true })).toBeNull();
  });

  it("parses fence responses and refuses a malformed latest stamp", () => {
    expect(
      parseHostFenceResponse({
        ok: true,
        supported: true,
        sessionId: "session-1",
        cwd: "/work/a",
        instanceId: "instance-1",
        bridgeGeneration: "generation-1",
        revision: 3,
        revisionIssuedAt: 1_700_000_000_000,
        ackToken: "token-abc",
        error: null,
        reason: null,
        external: null,
      }),
    ).toMatchObject({
      ok: true,
      supported: true,
      sessionId: "session-1",
      revision: 3,
      ackToken: "token-abc",
      latest: null,
    });
    expect(
      parseHostFenceResponse({
        ok: false,
        supported: true,
        sessionId: "session-1",
        error: "stale-revision",
        latest: {
          instanceId: "instance-1",
          bridgeGeneration: "generation-1",
          revision: 4,
          revisionIssuedAt: 1_700_000_000_001,
          ackToken: "token-next",
          kind: "set",
          fenceScope: null,
        },
      }),
    ).toMatchObject({
      error: "stale-revision",
      latest: { revision: 4, kind: "set", fenceScope: null },
    });
    expect(
      parseHostFenceResponse({
        ok: false,
        supported: false,
        settled: true,
        sessionId: "session-1",
        cwd: null,
        instanceId: "instance-1",
        bridgeGeneration: "generation-1",
        revision: 3,
        revisionIssuedAt: 1_700_000_000_000,
        ackToken: "token-abc",
        error: "working-directory-service-missing",
        reason: "dsh-working-directory-unsupported",
        external: null,
      }),
    ).toMatchObject({
      ok: false,
      supported: false,
      settled: true,
      sessionId: "session-1",
      instanceId: "instance-1",
      revision: 3,
      ackToken: "token-abc",
    });
    expect(
      parseHostFenceResponse({
        ok: false,
        supported: false,
        settled: "yes",
      }),
    ).toBeNull();
    expect(
      parseHostFenceResponse({
        ok: false,
        supported: true,
        latest: { revision: "four", kind: "set" },
      }),
    ).toBeNull();
  });
});

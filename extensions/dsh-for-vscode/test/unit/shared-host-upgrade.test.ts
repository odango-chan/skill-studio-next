import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ProcessProbeAnswer } from "../../src/instance/contracts.js";
import { SharedHostClient } from "../../src/shared-host/client.js";
import type { SharedHostState } from "../../src/shared-host/protocol.js";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

function makeClient(
  probeSupervisorProcess: (pid: number) => Promise<ProcessProbeAnswer>,
  signalSupervisorProcess: (pid: number, signal: NodeJS.Signals) => void,
): SharedHostClient {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ssn-shared-host-upgrade-"));
  roots.push(root);
  return new SharedHostClient({
    extensionPath: root,
    globalStoragePath: root,
    extensionVersion: "0.1.1",
    pluginDefinitions: [],
    pluginSourceMode: "bundled" as never,
    autoStartCommand: "",
    autoStartTimeoutMs: 1_000,
    windowId: "upgrade-test-window",
    platform: "darwin",
    probeSupervisorProcess,
    signalSupervisorProcess,
  });
}

function legacyState(expiresAt: string): SharedHostState {
  const heartbeatAt = new Date().toISOString();
  return {
    schema: 1,
    protocolVersion: 1,
    lifecycle: "running",
    supervisorId: "legacy-supervisor",
    supervisorGeneration: 1,
    owner: {
      extensionId: "odango-chan.skill-studio-dsh",
      pid: 1543,
      processCreationTime: "darwin-start:Sun Dec 27 21:28:53 2026",
      executablePath:
        "/Applications/Visual Studio Code.app/Contents/Frameworks/Code Helper (Plugin).app/Contents/MacOS/Code Helper (Plugin)",
      generation: 1,
      startedAt: "2026-12-27T21:28:53.000Z",
      heartbeatAt,
    },
    rpcPort: 12345,
    rpcToken: "legacy-token",
    hostGeneration: 1,
    supervisorWindowId: "shared-host-supervisor",
    host: null,
    leases: [
      {
        leaseId: "expired-lease",
        windowId: "old-window",
        windowProcessId: 1000,
        registeredAt: "2026-12-27T21:00:00.000Z",
        renewedAt: "2026-12-27T21:00:00.000Z",
        expiresAt,
      },
    ],
    startedAt: "2026-12-27T21:28:53.000Z",
    updatedAt: heartbeatAt,
    stoppedAt: null,
  };
}

const ownerFacts = {
  pid: 1543,
  creationTime: "darwin-start:Sun Dec 27 21:28:53 2026",
  executablePath:
    "/Applications/Visual Studio Code.app/Contents/Frameworks/Code Helper (Plugin).app/Contents/MacOS/Code Helper (Plugin)",
};

async function retire(client: SharedHostClient, state: SharedHostState): Promise<boolean> {
  return await (
    client as unknown as {
      retireExpiredLegacySupervisor(value: SharedHostState): Promise<boolean>;
    }
  ).retireExpiredLegacySupervisor(state);
}

describe("legacy Shared Host upgrade retirement", () => {
  it("sends SIGTERM only after all leases expire and the exact owner identity matches", async () => {
    const probe = vi.fn().mockResolvedValueOnce(ownerFacts).mockResolvedValueOnce(null);
    const signal = vi.fn();
    const client = makeClient(probe, signal);

    await expect(
      retire(client, legacyState(new Date(Date.now() - 1_000).toISOString())),
    ).resolves.toBe(true);

    expect(probe).toHaveBeenCalledTimes(2);
    expect(signal).toHaveBeenCalledTimes(1);
    expect(signal).toHaveBeenCalledWith(1543, "SIGTERM");
  });

  it("does not signal a legacy supervisor while any lease is still active", async () => {
    const probe = vi.fn().mockResolvedValue(ownerFacts);
    const signal = vi.fn();
    const client = makeClient(probe, signal);

    await expect(
      retire(client, legacyState(new Date(Date.now() + 30_000).toISOString())),
    ).resolves.toBe(false);

    expect(probe).not.toHaveBeenCalled();
    expect(signal).not.toHaveBeenCalled();
  });

  it("does not signal when the supervisor heartbeat is stale", async () => {
    const probe = vi.fn().mockResolvedValue(ownerFacts);
    const signal = vi.fn();
    const client = makeClient(probe, signal);
    const state = legacyState(new Date(Date.now() - 1_000).toISOString());
    state.owner.heartbeatAt = new Date(Date.now() - 60_000).toISOString();
    state.updatedAt = state.owner.heartbeatAt;

    await expect(retire(client, state)).resolves.toBe(false);

    expect(probe).not.toHaveBeenCalled();
    expect(signal).not.toHaveBeenCalled();
  });

  it("does not signal when the PID has been reused by a different process", async () => {
    const probe = vi.fn().mockResolvedValue({
      ...ownerFacts,
      creationTime: "darwin-start:Mon Dec 28 07:00:00 2026",
    });
    const signal = vi.fn();
    const client = makeClient(probe, signal);

    await expect(
      retire(client, legacyState(new Date(Date.now() - 1_000).toISOString())),
    ).resolves.toBe(false);

    expect(signal).not.toHaveBeenCalled();
  });
});

/**
 * IR-07 record merge rules: identity facts are unioned, lifecycle/coordination
 * state is kept from the persisted record, and an old null never erases a newer
 * confirmed value.
 */

import { describe, expect, it } from "vitest";
import { INSTANCE_STATE } from "../../src/instance/contracts.js";
import { mergeInstanceRecords } from "../../src/instance/record-merge.js";
import { makeRecord } from "./helpers.js";

const INSTANCE_ID = "merge-target";
const DIRECTORY = "C:\\storage\\dsh-instances\\merge-target";

function service(overrides: Record<string, unknown> = {}) {
  return {
    pid: 4242,
    creationTime: "CT-SERVICE",
    executablePath: "C:\\Program Files\\DeepSeek Harness\\dsh.exe",
    commandLine: `dsh --profile skillstudio --patch ${DIRECTORY}\\credentials.patch.yml`,
    port: 54321,
    authority: "127.0.0.1:54321",
    ...overrides,
  };
}

describe("mergeInstanceRecords (IR-07)", () => {
  it("keeps every confirmed latest identity fact when the persisted record is incomplete", () => {
    const persisted = makeRecord({
      instanceId: INSTANCE_ID,
      state: INSTANCE_STATE.STARTING,
      heartbeatAt: "2026-12-15T10:00:00.000Z",
      startedAt: "2026-12-15T10:00:00.000Z",
      pid: 0,
      processCreationTime: null,
      executablePath: null,
      serviceCommandLine: null,
      instanceDirectory: DIRECTORY,
      service: null,
      authority: null,
      port: 0,
      launcherPid: null,
      launcherCreationTime: null,
      launcherExecutablePath: null,
      launcherCommandLine: null,
    });
    const memory = makeRecord({
      instanceId: INSTANCE_ID,
      state: INSTANCE_STATE.RUNNING,
      heartbeatAt: "2026-12-15T10:00:01.000Z",
      startedAt: "2026-12-15T10:00:00.000Z",
      pid: 4242,
      processCreationTime: "CT-SERVICE",
      executablePath: "C:\\Program Files\\DeepSeek Harness\\dsh.exe",
      serviceCommandLine: `dsh --profile skillstudio --patch ${DIRECTORY}\\credentials.patch.yml`,
      instanceDirectory: DIRECTORY,
      service: service(),
      authority: "127.0.0.1:54321",
      port: 54321,
      launcherPid: 900,
      launcherCreationTime: "CT-WRAPPER",
      launcherExecutablePath: "C:\\Windows\\cmd.exe",
      launcherCommandLine: "cmd.exe /c dsh",
    });

    const merged = mergeInstanceRecords(persisted, memory);
    expect(merged).toMatchObject({
      instanceId: INSTANCE_ID,
      pid: 4242,
      processCreationTime: "CT-SERVICE",
      executablePath: "C:\\Program Files\\DeepSeek Harness\\dsh.exe",
      serviceCommandLine: memory.serviceCommandLine,
      instanceDirectory: DIRECTORY,
      authority: "127.0.0.1:54321",
      port: 54321,
      launcherPid: 900,
      launcherCreationTime: "CT-WRAPPER",
      launcherExecutablePath: "C:\\Windows\\cmd.exe",
      launcherCommandLine: "cmd.exe /c dsh",
      service: service(),
    });
    // The STARTING intent was not committed to RUNNING by an identity merge.
    expect(merged.state).toBe(INSTANCE_STATE.STARTING);
  });

  it("does not let a persisted null erase a newer confirmed service identity", () => {
    const persisted = makeRecord({
      instanceId: INSTANCE_ID,
      instanceDirectory: DIRECTORY,
      service: service({ creationTime: null, commandLine: null }),
    });
    const memory = makeRecord({
      instanceId: INSTANCE_ID,
      instanceDirectory: DIRECTORY,
      service: service(),
    });

    const merged = mergeInstanceRecords(persisted, memory);
    expect(merged.service).toMatchObject({
      pid: 4242,
      creationTime: "CT-SERVICE",
      commandLine: memory.service?.commandLine,
      port: 54321,
      authority: "127.0.0.1:54321",
    });
  });

  it("does not let an incomplete memory record erase a persisted confirmed identity", () => {
    const persisted = makeRecord({
      instanceId: INSTANCE_ID,
      instanceDirectory: DIRECTORY,
      processCreationTime: "CT-SERVICE",
      service: service(),
    });
    const memory = makeRecord({
      instanceId: INSTANCE_ID,
      instanceDirectory: null,
      pid: 0,
      processCreationTime: null,
      executablePath: null,
      serviceCommandLine: null,
      service: service({ creationTime: null, commandLine: null }),
    });

    const merged = mergeInstanceRecords(persisted, memory);
    expect(merged).toMatchObject({
      pid: 4242,
      processCreationTime: "CT-SERVICE",
      executablePath: "C:\\Program Files\\DeepSeek Harness\\dsh.exe",
      instanceDirectory: DIRECTORY,
    });
    expect(merged.service).toMatchObject({
      pid: 4242,
      creationTime: "CT-SERVICE",
      commandLine: persisted.service?.commandLine,
    });
  });

  it("keeps persisted lifecycle/coordination updates over a stale memory snapshot", () => {
    const persisted = makeRecord({
      instanceId: INSTANCE_ID,
      heartbeatAt: "2026-12-15T10:05:00.000Z",
      state: INSTANCE_STATE.CLEANUP_PENDING,
      cleanupReason: "service-unconfirmed",
      cleanupAt: "2026-12-15T10:05:00.000Z",
      port: 60000,
      authority: "127.0.0.1:60000",
      service: service({ port: 60000, authority: "127.0.0.1:60000" }),
      lastStopAttempt: { at: "2026-12-15T10:05:00.000Z", action: "cleanup", status: "unknown" },
    });
    const memory = makeRecord({
      instanceId: INSTANCE_ID,
      heartbeatAt: "2026-12-15T10:00:01.000Z",
      state: INSTANCE_STATE.RUNNING,
      port: 54321,
      authority: "127.0.0.1:54321",
      service: service({ port: 54321, authority: "127.0.0.1:54321" }),
    });

    const merged = mergeInstanceRecords(persisted, memory);
    expect(merged).toMatchObject({
      state: INSTANCE_STATE.CLEANUP_PENDING,
      cleanupReason: "service-unconfirmed",
      cleanupAt: "2026-12-15T10:05:00.000Z",
      heartbeatAt: "2026-12-15T10:05:00.000Z",
      port: 60000,
      authority: "127.0.0.1:60000",
      service: { port: 60000, authority: "127.0.0.1:60000" },
      lastStopAttempt: (persisted as Record<string, unknown>).lastStopAttempt,
    });
  });

  it("prefers a newer memory identity conflict over an older persisted identity", () => {
    const persisted = makeRecord({
      instanceId: INSTANCE_ID,
      heartbeatAt: "2026-12-15T10:00:00.000Z",
      port: 54321,
      authority: "127.0.0.1:54321",
      service: service({ port: 54321, authority: "127.0.0.1:54321" }),
    });
    const memory = makeRecord({
      instanceId: INSTANCE_ID,
      heartbeatAt: "2026-12-15T10:01:00.000Z",
      port: 60000,
      authority: "127.0.0.1:60000",
      service: service({ port: 60000, authority: "127.0.0.1:60000" }),
    });

    const merged = mergeInstanceRecords(persisted, memory);
    expect(merged).toMatchObject({
      port: 60000,
      authority: "127.0.0.1:60000",
      service: { port: 60000, authority: "127.0.0.1:60000" },
    });
  });

  it("returns the in-memory record unchanged when no persisted record exists", () => {
    const memory = makeRecord({ instanceId: INSTANCE_ID });
    expect(mergeInstanceRecords(null, memory)).toEqual(memory);
  });

  it("refuses to merge records that belong to two different instances", () => {
    const persisted = makeRecord({
      instanceId: "instance-a",
      state: INSTANCE_STATE.CLEANUP_PENDING,
      pid: 1001,
      port: 50001,
      authority: "127.0.0.1:50001",
      service: service({ pid: 1001, port: 50001, authority: "127.0.0.1:50001" }),
    });
    const current = makeRecord({
      instanceId: "instance-b",
      state: INSTANCE_STATE.RUNNING,
      pid: 2002,
      port: 50002,
      authority: "127.0.0.1:50002",
      service: service({ pid: 2002, port: 50002, authority: "127.0.0.1:50002" }),
    });
    const persistedBefore = structuredClone(persisted);
    const currentBefore = structuredClone(current);

    expect(() => mergeInstanceRecords(persisted, current)).toThrow(/different instanceId/);
    // A refused merge must not fall back to a mixed identity/lifecycle record.
    expect(persisted).toEqual(persistedBefore);
    expect(current).toEqual(currentBefore);
  });

  it("does not modify either input record for a normal same-id merge", () => {
    const persisted = makeRecord({
      instanceId: INSTANCE_ID,
      state: INSTANCE_STATE.CLEANUP_PENDING,
      cleanupReason: "service-unconfirmed",
      pid: 1001,
      authority: null,
      service: null,
    });
    const current = makeRecord({
      instanceId: INSTANCE_ID,
      state: INSTANCE_STATE.STARTING,
      pid: 2002,
      port: 50002,
      authority: "127.0.0.1:50002",
      service: service({ pid: 2002, port: 50002, authority: "127.0.0.1:50002" }),
    });
    const persistedBefore = structuredClone(persisted);
    const currentBefore = structuredClone(current);

    const merged = mergeInstanceRecords(persisted, current);

    expect(merged).toMatchObject({
      instanceId: INSTANCE_ID,
      state: INSTANCE_STATE.CLEANUP_PENDING,
      cleanupReason: "service-unconfirmed",
      pid: 2002,
      port: 50002,
      authority: "127.0.0.1:50002",
      service: { pid: 2002, port: 50002, authority: "127.0.0.1:50002" },
    });
    expect(persisted).toEqual(persistedBefore);
    expect(current).toEqual(currentBefore);
  });

  it("keeps the persisted instanceId even if the in-memory record is newer", () => {
    const persisted = makeRecord({
      instanceId: INSTANCE_ID,
      heartbeatAt: "2026-12-15T10:00:00.000Z",
    });
    const current = makeRecord({
      instanceId: INSTANCE_ID,
      heartbeatAt: "2026-12-15T10:05:00.000Z",
    });

    const merged = mergeInstanceRecords(persisted, current);
    expect(merged.instanceId).toBe(INSTANCE_ID);
    expect(merged.pid).toBe(current.pid);
  });
});

/**
 * Worker process for `instance-concurrency.mjs`.
 *
 * Each worker creates its own DshInstanceManager against the shared Registry
 * directory and uses the real per-instance claim backend (Windows named mutex or
 * non-Windows lease). The parent script coordinates the two processes with files,
 * so the interleavings are real cross-process claim contention rather than an
 * in-process re-entrant simulation.
 */

import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

const require = createRequire(import.meta.url);
const config = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
const dist = path.join(config.extensionPath, "dist", "src", "instance");
const testHelpers = require(path.join(config.extensionPath, "dist", "test", "unit", "helpers.js"));
const { DshInstanceManager } = require(path.join(dist, "manager.js"));
const { silentLog, MemorySecrets, matchingFacts } = testHelpers;

const marker = (name) => path.join(config.gatesDir, name);

async function waitForFile(file, timeoutMs = 60_000) {
  const deadline = Date.now() + timeoutMs;
  while (!fs.existsSync(file)) {
    if (Date.now() > deadline) {
      throw new Error(`timed out waiting for ${path.basename(file)}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

function pickRecord(record) {
  if (!record) return null;
  return {
    instanceId: record.instanceId,
    state: record.state,
    cleanupReason: record.cleanupReason ?? null,
    cleanupAt: record.cleanupAt ?? null,
    lastStopAttempt: record.lastStopAttempt ?? null,
    launcherPid: record.launcherPid ?? null,
    launcherCommandLine: record.launcherCommandLine ?? null,
    port: record.port,
    authority: record.authority,
    windowId: record.windowId,
    windowProcessId: record.windowProcessId,
    heartbeatAt: record.heartbeatAt,
  };
}

function writeResult(payload) {
  fs.writeFileSync(config.outFile, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
}

let spawnCalls = 0;

function managerOptions(overrides = {}) {
  return {
    extensionPath: config.extensionPath,
    globalStoragePath: config.storage,
    windowId: "window-a",
    windowProcessId: 1111,
    workspaceFolders: [],
    getActiveWorkspaceRoot: () => null,
    extensionVersion: "0.1.0",
    secretStore: new MemorySecrets(),
    log: silentLog,
    platform: "linux",
    now: () => config.now,
    getStopOnExit: () => true,
    isTrusted: () => true,
    getAutoStartCommand: () => "",
    findLauncher: () => ({ command: "/fake/dsh", args: [], label: "fake" }),
    probeDshVersion: async () => "0.2.2-rc.5",
    probeListener: async () => null,
    probeProcess: async () => null,
    spawnProcess: () => {
      spawnCalls += 1;
      throw new Error("the concurrency worker must not spawn a DSH host");
    },
    claimHelperScript: path.join(config.extensionPath, "resources", "claim-instance.ps1"),
    claimWaitMs: config.claimWaitMs ?? 15_000,
    stopGoneTimeoutMs: 20,
    stopGonePollMs: 5,
    pluginDefinitions: [],
    ...overrides,
  };
}

async function staleMergeRole() {
  if (config.role === "a") {
    const manager = new DshInstanceManager(
      managerOptions({ windowId: "window-a", windowProcessId: 1111 }),
    );
    manager.record = config.stale;
    fs.writeFileSync(marker("a-ready"), "1", "utf8");
    const startedAt = Date.now();
    const outcome = await manager.persistReconciledRecord(
      config.stale,
      "verify.concurrency.worker-a",
    );
    writeResult({
      ok: true,
      saved: outcome.saved,
      reason: outcome.reason ?? null,
      durationMs: Date.now() - startedAt,
      record: pickRecord(outcome.record),
    });
    return;
  }
  let blocked = false;
  const managerB = new DshInstanceManager(
    managerOptions({
      windowId: "window-b",
      windowProcessId: 2222,
      probeProcess: async () => {
        if (!blocked) {
          blocked = true;
          fs.writeFileSync(marker("b-holding"), "1", "utf8");
          await waitForFile(marker("b-release"));
        }
        return matchingFacts(config.seed);
      },
      probeListener: async () => null,
      killProcess: async () => ({ ok: true, exitCode: 0 }),
    }),
  );
  const result = await managerB.stopRecord(config.seed, "stop-command", { intent: "command" });
  writeResult({
    ok: true,
    result,
    record: pickRecord(managerB.registry.get(config.instanceId)),
  });
}

async function cleanupGateRole() {
  const manager = new DshInstanceManager(
    managerOptions({
      windowId: config.role === "a" ? "window-a" : "window-b",
      windowProcessId: config.role === "a" ? 1111 : 2222,
    }),
  );
  if (config.role === "a") {
    manager.record = config.stale;
    fs.writeFileSync(marker("a-ready"), "1", "utf8");
    const startedAt = Date.now();
    const outcome = await manager.persistReconciledRecord(
      config.stale,
      "verify.concurrency.worker-a",
    );
    writeResult({
      ok: true,
      saved: outcome.saved,
      reason: outcome.reason ?? null,
      durationMs: Date.now() - startedAt,
      record: pickRecord(outcome.record),
    });
    return;
  }
  let blocked = false;
  const managerB = new DshInstanceManager(
    managerOptions({
      windowId: "window-b",
      windowProcessId: 2222,
      probeProcess: async () => null,
      probeListener: async () => {
        if (!blocked) {
          blocked = true;
          fs.writeFileSync(marker("b-holding"), "1", "utf8");
          await waitForFile(marker("b-release"));
        }
        return null;
      },
      killProcess: async () => ({ ok: true, exitCode: 0 }),
    }),
  );
  const result = await managerB.stopRecord(config.seed, "stop-command", { intent: "command" });
  writeResult({
    ok: true,
    result,
    recordExists: fs.existsSync(managerB.registry.fileFor(config.instanceId)),
  });
}

async function blockedStartRole() {
  if (config.role === "b") {
    // Reuse the cleanup gate: B owns the claim while A's claim waits time out.
    await cleanupGateRole();
    return;
  }
  const manager = new DshInstanceManager(
    managerOptions({
      windowId: "window-a",
      windowProcessId: 1111,
      claimWaitMs: config.claimWaitMs ?? 1_200,
    }),
  );
  let saveCalls = 0;
  const originalSave = manager.registry.save.bind(manager.registry);
  manager.registry.save = (record) => {
    saveCalls += 1;
    return originalSave(record);
  };
  manager.record = config.stale;
  fs.writeFileSync(marker("a-ready"), "1", "utf8");
  let error = null;
  try {
    await manager.ensureInstance();
  } catch (caught) {
    error = caught;
  }
  writeResult({
    ok: true,
    errorName: error?.name ?? null,
    errorMessage: error?.message ?? null,
    saveCalls,
    spawnCalls,
    record: pickRecord(manager.record),
  });
}

async function stopRaceRole() {
  const killedFile = marker("killed");
  const killLog = marker("kill.log");
  const manager = new DshInstanceManager(
    managerOptions({
      windowId: config.role === "a" ? "window-a" : "window-b",
      windowProcessId: config.role === "a" ? 1111 : 2222,
      probeProcess: async () => (fs.existsSync(killedFile) ? null : matchingFacts(config.seed)),
      probeListener: async () => null,
      killProcess: async () => {
        fs.appendFileSync(killLog, `${config.role}\n`, "utf8");
        fs.writeFileSync(killedFile, "1", "utf8");
        return { ok: true, exitCode: 0 };
      },
    }),
  );
  const result = await manager.stopRecord(config.seed, "stop-command", { intent: "command" });
  writeResult({
    ok: true,
    result,
    recordExists: fs.existsSync(manager.registry.fileFor(config.instanceId)),
  });
}

try {
  switch (config.mode) {
    case "stale-merge":
      await staleMergeRole();
      break;
    case "cleanup-gate":
    case "blocked-start":
      await (config.mode === "blocked-start" ? blockedStartRole() : cleanupGateRole());
      break;
    case "stop-race":
      await stopRaceRole();
      break;
    default:
      throw new Error(`unknown concurrency scenario: ${String(config.mode)}`);
  }
} catch (error) {
  writeResult({
    ok: false,
    error: error instanceof Error ? error.message : String(error),
    stack: error instanceof Error ? error.stack : null,
  });
  process.exitCode = 1;
}

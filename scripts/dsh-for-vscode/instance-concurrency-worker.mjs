/**
 * Worker process for `instance-concurrency.mjs`.
 *
 * Each worker creates its own DshInstanceManager against the shared Registry
 * directory and uses the real per-instance claim backend (Windows named mutex or
 * non-Windows lease). The parent script coordinates the two processes with files,
 * so the interleavings are real cross-process claim contention rather than an
 * in-process re-entrant simulation.
 */

import { spawn as spawnNode } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

const require = createRequire(import.meta.url);
const config = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
const dist = path.join(config.extensionPath, "dist", "src", "instance");
const testHelpers = require(path.join(config.extensionPath, "dist", "test", "unit", "helpers.js"));
const { DshInstanceManager } = require(path.join(dist, "manager.js"));
const { releaseInstanceClaim } = require(path.join(dist, "claim.js"));
const { silentLog, MemorySecrets, matchingFacts, makeRecord } = testHelpers;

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
    launcherCreationTime: record.launcherCreationTime ?? null,
    launcherCommandLine: record.launcherCommandLine ?? null,
    pid: record.pid ?? null,
    processCreationTime: record.processCreationTime ?? null,
    servicePid: record.service?.pid ?? null,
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

/**
 * File-backed SecretStorage shared by the real cross-process workers.
 *
 * This is a test-fixture SecretStorage, not production storage: it lets the
 * second Extension Host read the launch token written by the first so the real
 * adoption path (token -> authority -> running) can be exercised across OS
 * processes. Secret files stay only in the scenario's temporary directory.
 */
class FileSecrets {
  constructor(directory) {
    this.directory = directory;
  }
  fileFor(key) {
    return path.join(this.directory, `${Buffer.from(key, "utf8").toString("hex")}.secret`);
  }
  async get(key) {
    try {
      return fs.readFileSync(this.fileFor(key), "utf8");
    } catch {
      return undefined;
    }
  }
  async store(key, value) {
    fs.mkdirSync(this.directory, { recursive: true });
    fs.writeFileSync(this.fileFor(key), value, "utf8");
  }
  async delete(key) {
    fs.rmSync(this.fileFor(key), { force: true });
  }
}

let spawnCalls = 0;
let realSpawnCalls = 0;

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

/**
 * Options for the real Start/Stop path.
 *
 * Unlike the seed-only scenarios this does NOT fake spawn, process probes, the
 * listener probe or the kill: on Windows it uses the real `.cmd` wrapper, real
 * node service, real Get-CimInstance/Get-NetTCPConnection probes, real
 * `taskkill /T /F` and the real Windows named mutex. On non-Windows the parent
 * reports this path NOT_RUN; the lease fallback is covered separately.
 */
function realManagerOptions(overrides = {}) {
  const base = managerOptions({
    platform: process.platform,
    now: () => config.now ?? Date.now(),
    windowId: config.windowId ?? "slc-window",
    windowProcessId: config.windowProcessId ?? 1111,
    secretStore: new FileSecrets(config.secretsDir),
    env: {
      ...process.env,
      DSH_HOME: "",
      SSN_SLC_CHILD_LOG: config.childLog,
    },
    home: config.home,
    getStopOnExit: () => true,
    isTrusted: () => true,
    getAutoStartCommand: () => "",
    getAutoStartTimeoutMs: () => 30_000,
    findLauncher: () => ({
      command: config.launcher,
      args: config.launcherArgs ?? [],
      label: "slc-fixture",
    }),
    probeDshVersion: async () => "0.2.2-rc.5",
    probeProcess: undefined,
    probeListener: undefined,
    killProcess: undefined,
    spawnProcess: (...args) => {
      realSpawnCalls += 1;
      return spawnNode(...args);
    },
    redeemLaunchToken: async (_launchUrl, authority) => ({
      authority,
      port: Number(authority.split(":")[1]),
      cookie: "dsh-auth=1",
    }),
    pluginDefinitions: [],
    log: (event, data) => {
      try {
        fs.appendFileSync(
          path.join(config.gatesDir, `${config.role}.log`),
          `${JSON.stringify({ at: Date.now(), event, data })}\n`,
          "utf8",
        );
      } catch {
        // logging must never affect the lifecycle under test
      }
    },
    claimWaitMs: 20_000,
    stopGoneTimeoutMs: 10_000,
    stopGonePollMs: 100,
  });
  return { ...base, ...overrides };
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

async function adoptRaceRole() {
  const secrets = new MemorySecrets();
  if (typeof config.launchUrl === "string" && config.launchUrl !== "") {
    secrets.values.set(
      `skillStudio.dshInstance.${config.instanceId}.launchToken`,
      config.launchUrl,
    );
  }
  let killCalls = 0;
  const killLog = marker("kill.log");
  const manager = new DshInstanceManager(
    managerOptions({
      windowId: config.role === "b" ? "window-b" : "window-c",
      windowProcessId: config.role === "b" ? 2222 : 3333,
      secretStore: secrets,
      now: () => config.now,
      probeAlive: async (pid) => {
        if (pid === 1111) return false;
        if (pid === 2222 || pid === 3333) return true;
        return null;
      },
      probeProcess: async (pid) => (pid === config.seed.pid ? matchingFacts(config.seed) : null),
      probeListener: async () => null,
      redeemLaunchToken: async (_url, authority) => {
        if (config.role === "b") {
          fs.writeFileSync(marker("b-holding"), "1", "utf8");
          await waitForFile(marker("b-release"));
        }
        return { authority, port: Number(authority.split(":")[1]), cookie: "dsh-auth=1" };
      },
      killProcess: async () => {
        killCalls += 1;
        fs.appendFileSync(killLog, `${config.role}\n`, "utf8");
        return { ok: true, exitCode: 0 };
      },
    }),
  );
  if (config.role === "c") {
    // The C window takes its pre-claim snapshot while B still owns the claim; it
    // then blocks in the real acquire. Signal when it reaches that wait.
    const internals = manager;
    const original = internals.acquireClaim.bind(manager);
    let signaled = false;
    internals.acquireClaim = async (...args) => {
      if (!signaled) {
        signaled = true;
        fs.writeFileSync(marker("c-waiting"), "1", "utf8");
      }
      return original(...args);
    };
  }
  const adopted = await manager.adopt();
  if (config.role === "b") {
    fs.writeFileSync(marker("b-adopted"), "1", "utf8");
    await waitForFile(marker("b-finish"));
    writeResult({
      ok: true,
      adopted,
      spawnCalls,
      killCalls,
      stillOwns:
        manager.ownsHost && manager.record?.state === "running" && manager.hostInfo !== null,
      recordAfter: pickRecord(manager.registry.get(config.instanceId)),
    });
    return;
  }
  const stopAfter = await manager.stop("stop-command");
  const janitor = await manager.stopRecord(config.seed, "stale-heartbeat", {
    intent: "janitor",
    windowAlive: true,
  });
  writeResult({
    ok: true,
    adopted,
    spawnCalls,
    killCalls,
    stopAfter,
    janitor,
    recordAfter: pickRecord(manager.registry.get(config.instanceId)),
  });
}

async function managerStopRaceRole() {
  const killLog = marker("kill.log");
  const manager = new DshInstanceManager(
    managerOptions({
      windowId: config.role === "a" ? "window-a" : "window-b",
      windowProcessId: config.role === "a" ? 1111 : 2222,
      probeProcess: async () =>
        fs.existsSync(marker("killed")) ? null : matchingFacts(config.seed),
      probeListener: async () => null,
      killProcess: async () => {
        fs.appendFileSync(killLog, `${config.role}\n`, "utf8");
        fs.writeFileSync(marker("killed"), "1", "utf8");
        return { ok: true, exitCode: 0 };
      },
    }),
  );
  manager.record = config.seed;
  const result = await manager.stop("stop-command");
  writeResult({
    ok: true,
    result,
    spawnCalls,
    recordExists: fs.existsSync(manager.registry.fileFor(config.instanceId)),
  });
}

async function realStartRole() {
  const manager = new DshInstanceManager(realManagerOptions());
  let snapshot = null;
  let error = null;
  let host = null;

  const originalStart = manager.launchedHost.start.bind(manager.launchedHost);
  manager.launchedHost.start = async (options) => {
    if (config.gate === "before-spawn") {
      const record = manager.registry
        .scan()
        .records.find((entry) => entry.windowId === manager.options.windowId);
      snapshot = pickRecord(record);
      fs.writeFileSync(marker("a-ready"), "1", "utf8");
      await waitForFile(marker("a-release"));
    }
    return await originalStart(options);
  };

  if (config.gate === "before-running") {
    const originalPersist = manager.persistReconciledRecord.bind(manager);
    manager.persistReconciledRecord = async (record, event, options = {}) => {
      if (options?.transition?.to === "running") {
        snapshot = pickRecord(record);
        fs.writeFileSync(marker("a-ready"), "1", "utf8");
        await waitForFile(marker("a-release"));
      }
      return await originalPersist(record, event, options);
    };
  }

  try {
    host = await manager.ensureInstance();
    snapshot = pickRecord(manager.record);
  } catch (caught) {
    error = caught;
  }

  if (!error && config.holdAfterStart === true) {
    fs.writeFileSync(marker(`${config.role}-running`), "1", "utf8");
    await waitForFile(marker(`${config.role}-finish`));
  }

  writeResult({
    ok: true,
    role: config.role,
    host,
    errorName: error?.name ?? null,
    errorMessage: error?.message ?? null,
    spawnCalls: realSpawnCalls,
    stillOwns: manager.ownsHost && manager.record?.state === "running",
    record: pickRecord(manager.record),
    snapshot,
  });
}

async function realStopRole() {
  const manager = new DshInstanceManager(realManagerOptions());
  let error = null;
  let result = null;
  fs.writeFileSync(marker(`${config.role}-stop-entered`), "1", "utf8");
  try {
    result = await manager.stop("stop-command");
  } catch (caught) {
    error = caught;
  }
  fs.writeFileSync(marker(`${config.role}-stop-finished`), "1", "utf8");
  writeResult({
    ok: true,
    result,
    errorName: error?.name ?? null,
    errorMessage: error?.message ?? null,
    record: pickRecord(manager.record),
    recordFiles: manager.registry
      .scan()
      .records.map((entry) => ({ instanceId: entry.instanceId, state: entry.state })),
  });
}

/**
 * RR2-F2 real cross-process fencing scenario.
 *
 * Worker A acquires the per-window lifecycle claim and then advertises how the
 * parent can revoke its backend (helper PID on Windows, lease path elsewhere).
 * Worker B acquires a newer lifecycle epoch and writes a RUNNING record. Once A
 * resumes, every stale lifecycle side effect it attempts (registry transition,
 * stop/kill, tombstone cleanup) must be refused as LifecycleClaimLostError, and
 * B's record must remain untouched.
 */
async function lifecycleFenceLossRoleA() {
  let killCalls = 0;
  const manager = new DshInstanceManager(
    managerOptions({
      windowId: "window-a",
      windowProcessId: 1111,
      killProcess: async () => {
        killCalls += 1;
        return { ok: true, exitCode: 0 };
      },
    }),
  );
  const fenceResult = await manager.acquireLifecycleFence(10_000);
  if (!fenceResult.ok) {
    writeResult({ ok: true, acquired: false, reason: fenceResult.reason });
    return;
  }
  const fence = fenceResult.fence;
  fs.writeFileSync(
    marker("a-holding"),
    `${JSON.stringify({
      backend: fence.claim.backend,
      pid: fence.claim.child?.pid ?? null,
      file: fence.claim.file ?? null,
      epoch: fence.epoch,
    })}\n`,
    "utf8",
  );
  await waitForFile(marker("a-resume"));

  let persistError = null;
  try {
    const stale = makeRecord({
      instanceId: "lifecycle-fence-record",
      workspaceKey: "no-workspace",
      windowId: "window-a",
      windowProcessId: 1111,
      state: "cleanup-pending",
      lifecycleEpoch: fence.epoch,
    });
    await manager.persistReconciledRecord(stale, "verify.r2.lifecycle-fence-a", {
      transition: { from: ["running"], to: "stopped" },
      lifecycleFence: fence,
    });
  } catch (caught) {
    persistError = caught;
  }

  let stopError = null;
  try {
    const current = manager.registry.get("lifecycle-fence-record");
    await manager.stopRecord(current, "stop-command", {
      intent: "command",
      lifecycleFence: fence,
    });
  } catch (caught) {
    stopError = caught;
  }

  let cleanupError = null;
  try {
    await manager.cleanupStoppedInstances(fence);
  } catch (caught) {
    cleanupError = caught;
  }

  writeResult({
    ok: true,
    acquired: true,
    epoch: fence.epoch,
    persistErrorName: persistError?.name ?? null,
    stopErrorName: stopError?.name ?? null,
    cleanupErrorName: cleanupError?.name ?? null,
    killCalls,
    spawnCalls,
  });
}

async function lifecycleFenceLossRoleB() {
  const manager = new DshInstanceManager(
    managerOptions({
      windowId: "window-a",
      windowProcessId: 2222,
      probeProcess: async () => null,
      probeListener: async () => null,
    }),
  );
  const fenceResult = await manager.acquireLifecycleFence(20_000);
  if (!fenceResult.ok) {
    writeResult({ ok: false, error: `claim failed: ${fenceResult.reason}` });
    return;
  }
  const fence = fenceResult.fence;
  const record = makeRecord({
    instanceId: "lifecycle-fence-record",
    workspaceKey: "no-workspace",
    windowId: "window-a",
    windowProcessId: 2222,
    state: "running",
    lifecycleEpoch: fence.epoch,
  });
  manager.registry.save(record);
  fs.writeFileSync(marker("b-holding"), `${JSON.stringify({ epoch: fence.epoch })}\n`, "utf8");
  await waitForFile(marker("b-release"));
  await releaseInstanceClaim(fence.claim, { log: silentLog });
  writeResult({
    ok: true,
    epoch: fence.epoch,
    record: pickRecord(manager.registry.get("lifecycle-fence-record")),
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
    case "adopt-race":
      await adoptRaceRole();
      break;
    case "manager-stop-race":
      await managerStopRaceRole();
      break;
    case "real-start":
      await realStartRole();
      break;
    case "real-stop":
      await realStopRole();
      break;
    case "lifecycle-fence-a":
      await lifecycleFenceLossRoleA();
      break;
    case "lifecycle-fence-b":
      await lifecycleFenceLossRoleB();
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

// The real-start worker deliberately leaves the DSH test service alive for the
// next process to adopt/stop, but the worker itself must exit: Node would
// otherwise wait forever on the child's stdio pipes and the manager heartbeat.
// Exiting does not terminate the OS child; the subsequent Stop worker does.
process.exit(process.exitCode ?? 0);

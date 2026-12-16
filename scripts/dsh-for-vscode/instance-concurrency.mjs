/**
 * FD-C-01 / IR-07 real two-Manager concurrency acceptance.
 *
 * Unlike the in-process unit tests, this script runs two independent Manager
 * processes against one shared Registry directory and the real per-instance
 * claim backend (Windows named mutex or non-Windows lease). The parent uses
 * file markers so each interleaving is deterministic while the claim contention
 * itself is genuinely cross-process:
 *
 *  1. Manager B holds the claim and updates CLEANUP_PENDING while Manager A's
 *     stale identity merge waits for the claim; A must then preserve B's fields.
 *  2. Manager B holds the claim and removes the record while Manager A waits;
 *     A must not recreate the deleted record.
 *  3. Manager B holds the claim past A's wait budget; A must refuse to start,
 *     perform no save and keep its complete in-memory identity.
 *  4. Two Managers race `stopRecord` on the same record; the real claim must
 *     serialise them so exactly one kill is issued.
 *  5. Manager B adopts the orphaned window-A record while Manager C waits for the
 *     real claim with a pre-claim snapshot; C must revalidate the fresh record and
 *     be refused without killing, spawning or changing ownership.
 *  6. Two Managers race `Manager.stop`; the real claim must serialise the record
 *     stop + coordinated launcher step so exactly one kill is issued.
 *
 * Evidence: extensions/dsh-for-vscode/evidence/instance-concurrency.json, copied
 * into the round-specific evidence directory.
 */

import { spawn } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { collectEvidenceMeta, summarizeEvidenceStatuses } from "./evidence-meta.mjs";

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const extensionPath = path.join(root, "extensions", "dsh-for-vscode");
const workerScript = path.join(
  root,
  "scripts",
  "dsh-for-vscode",
  "instance-concurrency-worker.mjs",
);
const dist = path.join(extensionPath, "dist");

const { InstanceRegistry } = require(path.join(dist, "src", "instance", "registry.js"));
const { makeRecord } = require(path.join(dist, "test", "unit", "helpers.js"));

const NOW = Date.parse("2026-12-15T12:00:00.000Z");
const writeEvidence = !process.argv.includes("--no-evidence");
const results = [];
let passed = 0;
let failed = 0;
const tempDirectories = [];

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function sanitize(value) {
  let text = typeof value === "string" ? value : JSON.stringify(value);
  text = text
    .split(root)
    .join("<repo>")
    .split(os.homedir())
    .join("<user-home>")
    .replace(/ssn-concurrency-[A-Za-z0-9-]+/gu, "<temp-run>");
  return text;
}

function redactDeep(value) {
  if (typeof value === "string") return sanitize(value);
  if (Array.isArray(value)) return value.map((entry) => redactDeep(entry));
  if (value && typeof value === "object") {
    const out = {};
    for (const [key, entry] of Object.entries(value)) out[key] = redactDeep(entry);
    return out;
  }
  return value;
}

async function step(name, fn) {
  const startedAt = Date.now();
  try {
    const detail = await fn();
    passed += 1;
    results.push({ name, status: "PASS", ms: Date.now() - startedAt, detail: detail ?? null });
    console.log(`PASS  ${name}`);
    return detail;
  } catch (error) {
    failed += 1;
    const message = sanitize(error instanceof Error ? error.message : String(error));
    results.push({ name, status: "FAIL", ms: Date.now() - startedAt, error: message });
    console.error(`FAIL  ${name}: ${message}`);
    return null;
  }
}

function tempDirectory() {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "ssn-concurrency-"));
  tempDirectories.push(directory);
  return directory;
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitMarker(file, timeoutMs = 60_000) {
  const deadline = Date.now() + timeoutMs;
  while (!fs.existsSync(file)) {
    if (Date.now() > deadline) {
      throw new Error(`timed out waiting for marker ${path.basename(file)}`);
    }
    await delay(25);
  }
}

function spawnWorker(task, timeoutMs = 120_000) {
  const configFile = path.join(task.gatesDir, `${task.role}.config.json`);
  fs.writeFileSync(configFile, `${JSON.stringify(task, null, 2)}\n`, "utf8");
  const child = spawn(process.execPath, [workerScript, configFile], {
    cwd: root,
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"],
  });
  let stdout = "";
  let stderr = "";
  child.stdout?.on("data", (chunk) => {
    stdout += chunk.toString();
  });
  child.stderr?.on("data", (chunk) => {
    stderr += chunk.toString();
  });
  const done = new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      try {
        child.kill();
      } catch {
        // already gone
      }
      reject(new Error(`worker ${task.role} timed out after ${timeoutMs} ms`));
    }, timeoutMs);
    child.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.once("exit", (code) => {
      clearTimeout(timer);
      let result = null;
      try {
        result = JSON.parse(fs.readFileSync(task.outFile, "utf8"));
      } catch {
        // reported below
      }
      if (code !== 0 || !result || result.ok !== true) {
        reject(
          new Error(
            `worker ${task.role} failed (exit ${String(code)}): ${sanitize(
              stderr.trim() || stdout.trim() || JSON.stringify(result),
            )}`,
          ),
        );
        return;
      }
      resolve(result);
    });
  });
  return { child, done };
}

function seedRecord(storage, record) {
  const registry = new InstanceRegistry({ directory: path.join(storage, "dsh-instances") });
  registry.save(record);
  return registry;
}

function recordFile(storage, instanceId) {
  return path.join(storage, "dsh-instances", `${instanceId}.json`);
}

function makeSeed(instanceId) {
  return makeRecord({
    instanceId,
    workspaceKey: "no-workspace",
    windowId: "window-a",
    windowProcessId: 1111,
    state: "running",
    heartbeatAt: "2026-12-15T10:00:00.000Z",
  });
}

function makeStale(instanceId) {
  return makeRecord({
    instanceId,
    workspaceKey: "no-workspace",
    windowId: "window-a",
    windowProcessId: 1111,
    state: "running",
    // Newer identity observation than B's coordination touch at NOW.
    heartbeatAt: "2026-12-15T12:05:00.000Z",
    launcherPid: 7777,
    launcherCommandLine: "cmd /c cross-process-merged-identity",
  });
}

function workerTask(overrides) {
  return {
    extensionPath,
    now: NOW,
    claimWaitMs: 15_000,
    ...overrides,
  };
}

async function scenarioMergeUnderClaim() {
  const base = tempDirectory();
  const storage = path.join(base, "storage");
  const gates = path.join(base, "gates");
  fs.mkdirSync(gates, { recursive: true });
  const instanceId = "merge-under-claim";
  const seed = makeSeed(instanceId);
  const stale = makeStale(instanceId);
  seedRecord(storage, seed);

  const b = spawnWorker(
    workerTask({
      mode: "stale-merge",
      role: "b",
      storage,
      instanceId,
      seed,
      stale,
      gatesDir: gates,
      outFile: path.join(gates, "b.result.json"),
    }),
  );
  await waitMarker(path.join(gates, "b-holding"));
  const a = spawnWorker(
    workerTask({
      mode: "stale-merge",
      role: "a",
      storage,
      instanceId,
      seed,
      stale,
      gatesDir: gates,
      outFile: path.join(gates, "a.result.json"),
    }),
  );
  await waitMarker(path.join(gates, "a-ready"));
  await delay(400);
  fs.writeFileSync(path.join(gates, "b-release"), "1", "utf8");
  const [aResult, bResult] = await Promise.all([a.done, b.done]);

  const finalRecord = new InstanceRegistry({
    directory: path.join(storage, "dsh-instances"),
  }).get(instanceId);
  assert(
    aResult.durationMs >= 250,
    `Manager A did not wait for B's claim (${aResult.durationMs} ms)`,
  );
  assert(aResult.saved === true, `Manager A's merge was not saved (${String(aResult.reason)})`);
  assert(
    finalRecord && finalRecord.state === "cleanup-pending",
    `lifecycle regressed to ${String(finalRecord?.state)}`,
  );
  assert(
    finalRecord.cleanupReason === "process-still-alive",
    `B cleanupReason lost: ${String(finalRecord.cleanupReason)}`,
  );
  assert(
    finalRecord.lastStopAttempt && finalRecord.lastStopAttempt.action === "kill",
    "B lastStopAttempt was overwritten",
  );
  assert(finalRecord.launcherPid === 7777, "A's newer launcherPid was not merged");
  assert(
    finalRecord.launcherCommandLine === "cmd /c cross-process-merged-identity",
    "A's newer identity fact was not merged",
  );
  return {
    claimBackend: process.platform === "win32" ? "win32-mutex" : "lease",
    aBlockedMs: aResult.durationMs,
    bKilled: bResult.result.killed === true,
    finalState: finalRecord.state,
    finalLauncherPid: finalRecord.launcherPid,
    lastStopAttemptAction: finalRecord.lastStopAttempt.action,
  };
}

async function scenarioDeleteUnderClaim() {
  const base = tempDirectory();
  const storage = path.join(base, "storage");
  const gates = path.join(base, "gates");
  fs.mkdirSync(gates, { recursive: true });
  const instanceId = "delete-under-claim";
  const seed = makeSeed(instanceId);
  const stale = makeStale(instanceId);
  seedRecord(storage, seed);

  const b = spawnWorker(
    workerTask({
      mode: "cleanup-gate",
      role: "b",
      storage,
      instanceId,
      seed,
      stale,
      gatesDir: gates,
      outFile: path.join(gates, "b.result.json"),
    }),
  );
  await waitMarker(path.join(gates, "b-holding"));
  const a = spawnWorker(
    workerTask({
      mode: "cleanup-gate",
      role: "a",
      storage,
      instanceId,
      seed,
      stale,
      gatesDir: gates,
      outFile: path.join(gates, "a.result.json"),
    }),
  );
  await waitMarker(path.join(gates, "a-ready"));
  await delay(300);
  fs.writeFileSync(path.join(gates, "b-release"), "1", "utf8");
  const [aResult, bResult] = await Promise.all([a.done, b.done]);

  assert(
    aResult.durationMs >= 200,
    `Manager A did not wait for B's claim (${aResult.durationMs} ms)`,
  );
  assert(aResult.saved === false, "Manager A unexpectedly saved a stale record");
  assert(aResult.reason === "record-missing", `unexpected merge reason ${String(aResult.reason)}`);
  assert(aResult.record?.launcherPid === 7777, "A lost its in-memory identity");
  assert(bResult.result.cleaned === true, "Manager B did not clean the record");
  assert(!fs.existsSync(recordFile(storage, instanceId)), "Manager A recreated the deleted record");
  return {
    aBlockedMs: aResult.durationMs,
    bCleaned: bResult.result.cleaned,
    recordRecreated: fs.existsSync(recordFile(storage, instanceId)),
  };
}

async function scenarioBlockedStart() {
  const base = tempDirectory();
  const storage = path.join(base, "storage");
  const gates = path.join(base, "gates");
  fs.mkdirSync(gates, { recursive: true });
  const instanceId = "blocked-start";
  const seed = makeSeed(instanceId);
  const stale = {
    ...makeStale(instanceId),
    port: 60000,
    authority: "127.0.0.1:60000",
  };
  seedRecord(storage, seed);

  const b = spawnWorker(
    workerTask({
      mode: "cleanup-gate",
      role: "b",
      storage,
      instanceId,
      seed,
      stale,
      gatesDir: gates,
      outFile: path.join(gates, "b.result.json"),
    }),
  );
  await waitMarker(path.join(gates, "b-holding"));
  const a = spawnWorker(
    workerTask({
      mode: "blocked-start",
      role: "a",
      storage,
      instanceId,
      seed,
      stale,
      claimWaitMs: 1_200,
      gatesDir: gates,
      outFile: path.join(gates, "a.result.json"),
    }),
  );
  const aResult = await a.done;
  const beforeRelease = new InstanceRegistry({
    directory: path.join(storage, "dsh-instances"),
  }).get(instanceId);
  fs.writeFileSync(path.join(gates, "b-release"), "1", "utf8");
  const bResult = await b.done;

  assert(
    aResult.errorName === "InstanceUnverifiedError",
    `unexpected ensureInstance outcome: ${String(aResult.errorName)}`,
  );
  assert(aResult.saveCalls === 0, `claim-blocked start performed ${aResult.saveCalls} saves`);
  assert(aResult.spawnCalls === 0, "claim-blocked start spawned a second instance");
  assert(
    aResult.record && aResult.record.port === 60000 && aResult.record.launcherPid === 7777,
    "A's complete in-memory identity was not retained",
  );
  assert(
    aResult.record.launcherCommandLine === "cmd /c cross-process-merged-identity",
    "A's in-memory launcher identity was not retained",
  );
  assert(
    beforeRelease && beforeRelease.state === "running" && beforeRelease.port === 54321,
    "claim-blocked start wrote a partial record",
  );
  assert(bResult.result.cleaned === true, "Manager B did not clean its record after release");
  return {
    errorName: aResult.errorName,
    saveCalls: aResult.saveCalls,
    spawnCalls: aResult.spawnCalls,
    memoryPort: aResult.record.port,
    memoryLauncherPid: aResult.record.launcherPid,
    bCleaned: bResult.result.cleaned,
  };
}

async function scenarioStopRace() {
  const iterations = 3;
  const killsPerIteration = [];
  for (let index = 0; index < iterations; index += 1) {
    const base = tempDirectory();
    const storage = path.join(base, "storage");
    const gates = path.join(base, "gates");
    fs.mkdirSync(gates, { recursive: true });
    const instanceId = `stop-race-${index}`;
    const seed = makeSeed(instanceId);
    seedRecord(storage, seed);

    const taskBase = {
      mode: "stop-race",
      storage,
      instanceId,
      seed,
      gatesDir: gates,
    };
    const a = spawnWorker(
      workerTask({
        ...taskBase,
        role: "a",
        outFile: path.join(gates, "a.result.json"),
      }),
    );
    const b = spawnWorker(
      workerTask({
        ...taskBase,
        role: "b",
        outFile: path.join(gates, "b.result.json"),
      }),
    );
    const [aResult, bResult] = await Promise.all([a.done, b.done]);
    const killLog = fs.existsSync(path.join(gates, "kill.log"))
      ? fs.readFileSync(path.join(gates, "kill.log"), "utf8").trim().split(/\r?\n/u).filter(Boolean)
      : [];
    killsPerIteration.push(killLog.length);
    assert(
      killLog.length === 1,
      `iteration ${index}: expected exactly one kill, saw ${killLog.length}`,
    );
    assert(!fs.existsSync(recordFile(storage, instanceId)), `iteration ${index}: record remained`);
    assert(
      !aResult.recordExists && !bResult.recordExists,
      `iteration ${index}: a worker still saw the record file`,
    );
  }
  return { iterations, killsPerIteration };
}

async function scenarioAdoptRace() {
  const base = tempDirectory();
  const storage = path.join(base, "storage");
  const gates = path.join(base, "gates");
  fs.mkdirSync(gates, { recursive: true });
  const instanceId = "adopt-race";
  const seed = makeRecord({
    instanceId,
    workspaceKey: "no-workspace",
    windowId: "window-a",
    windowProcessId: 1111,
    state: "running",
    heartbeatAt: "2026-12-15T10:00:00.000Z",
  });
  seedRecord(storage, seed);
  const launchUrl = "http://127.0.0.1:54321/?token=adopt-race-token";
  const common = {
    mode: "adopt-race",
    storage,
    instanceId,
    seed,
    launchUrl,
    gatesDir: gates,
    claimWaitMs: 15_000,
  };

  // B adopts first (it holds the claim while its redeem callback is gated).
  const b = spawnWorker(
    workerTask({
      ...common,
      role: "b",
      now: NOW,
      outFile: path.join(gates, "b.result.json"),
    }),
  );
  await waitMarker(path.join(gates, "b-holding"));
  // C reads the same old window-A record while B still holds the claim, then
  // waits for the real per-instance claim before it may read the Registry fresh.
  const c = spawnWorker(
    workerTask({
      ...common,
      role: "c",
      now: NOW + 10 * 60_000,
      outFile: path.join(gates, "c.result.json"),
    }),
  );
  await waitMarker(path.join(gates, "c-waiting"));
  fs.writeFileSync(path.join(gates, "b-release"), "1", "utf8");
  await waitMarker(path.join(gates, "b-adopted"));
  const cResult = await c.done;
  // Only now let B exit; its result proves the instance was still owned/running
  // after C's failed restore and its stop/janitor attempts.
  fs.writeFileSync(path.join(gates, "b-finish"), "1", "utf8");
  const bResult = await b.done;

  const finalRecord = new InstanceRegistry({
    directory: path.join(storage, "dsh-instances"),
  }).get(instanceId);
  const killLog = fs.existsSync(path.join(gates, "kill.log"))
    ? fs.readFileSync(path.join(gates, "kill.log"), "utf8").trim().split(/\r?\n/u).filter(Boolean)
    : [];
  assert(bResult.adopted?.status === "adopted", "Manager B did not adopt");
  assert(cResult.adopted?.status === "none", "Manager C must not adopt B's instance");
  assert(bResult.stillOwns === true, "Manager B lost ownership while C raced");
  assert(
    finalRecord && finalRecord.windowId === "window-b" && finalRecord.windowProcessId === 2222,
    `Registry ownership changed to ${String(finalRecord?.windowId)}/${String(finalRecord?.windowProcessId)}`,
  );
  assert(finalRecord.state === "running", `Registry state changed to ${String(finalRecord.state)}`);
  assert(bResult.spawnCalls === 0 && cResult.spawnCalls === 0, "a second instance was started");
  assert(bResult.killCalls === 0 && cResult.killCalls === 0, "a racing window executed a kill");
  assert(killLog.length === 0, `unexpected kill log entries: ${killLog.join(",")}`);
  assert(cResult.janitor?.killed === false, "the losing window's janitor performed a kill");

  return {
    bAdopt: bResult.adopted.status,
    cAdopt: cResult.adopted.status,
    bStillOwns: bResult.stillOwns,
    cStopAttempt: cResult.stopAfter
      ? { action: cResult.stopAfter.action, exitConfirmed: cResult.stopAfter.exitConfirmed }
      : null,
    cJanitor: cResult.janitor
      ? { action: cResult.janitor.action, killed: cResult.janitor.killed }
      : null,
    finalWindowId: finalRecord.windowId,
    finalWindowProcessId: finalRecord.windowProcessId,
    finalState: finalRecord.state,
    killLogEntries: killLog.length,
    secondInstanceStarted: bResult.spawnCalls + cResult.spawnCalls > 0,
  };
}

async function scenarioManagerStopRace() {
  const iterations = 2;
  const killsPerIteration = [];
  for (let index = 0; index < iterations; index += 1) {
    const base = tempDirectory();
    const storage = path.join(base, "storage");
    const gates = path.join(base, "gates");
    fs.mkdirSync(gates, { recursive: true });
    const instanceId = `manager-stop-race-${index}`;
    const seed = makeSeed(instanceId);
    seedRecord(storage, seed);
    const taskBase = {
      mode: "manager-stop-race",
      storage,
      instanceId,
      seed,
      gatesDir: gates,
    };
    const a = spawnWorker(
      workerTask({
        ...taskBase,
        role: "a",
        outFile: path.join(gates, "a.result.json"),
      }),
    );
    const b = spawnWorker(
      workerTask({
        ...taskBase,
        role: "b",
        outFile: path.join(gates, "b.result.json"),
      }),
    );
    const [aResult, bResult] = await Promise.all([a.done, b.done]);
    const killLog = fs.existsSync(path.join(gates, "kill.log"))
      ? fs.readFileSync(path.join(gates, "kill.log"), "utf8").trim().split(/\r?\n/u).filter(Boolean)
      : [];
    killsPerIteration.push(killLog.length);
    assert(
      killLog.length === 1,
      `iteration ${index}: expected exactly one kill from Manager.stop, saw ${killLog.length}`,
    );
    assert(!fs.existsSync(recordFile(storage, instanceId)), `iteration ${index}: record remained`);
    assert(
      aResult.spawnCalls === 0 && bResult.spawnCalls === 0,
      `iteration ${index}: Manager.stop started an instance`,
    );
  }
  return { iterations, killsPerIteration };
}

const evidence = {
  schema: 1,
  slice: "FD-C-01 / IR-07 concurrency",
  at: new Date().toISOString(),
  environment: {
    platform: `${process.platform}-${process.arch}`,
    node: process.version,
    claimBackend: process.platform === "win32" ? "win32-mutex" : "lease",
  },
};

try {
  await step(
    "CONC.01 Manager B's update survives Manager A's waiting stale merge",
    scenarioMergeUnderClaim,
  );
  await step(
    "CONC.02 Manager A does not recreate a record deleted under the claim",
    scenarioDeleteUnderClaim,
  );
  await step(
    "CONC.03 a claim-blocked Manager performs no save and no second start",
    scenarioBlockedStart,
  );
  await step("CONC.04 two Managers racing stopRecord issue exactly one kill", scenarioStopRace);
  await step(
    "CONC.05 Manager B adopts while Manager C waits for the claim; C is refused and kills nothing",
    scenarioAdoptRace,
  );
  await step(
    "CONC.06 two Managers racing Manager.stop issue exactly one kill",
    scenarioManagerStopRace,
  );
} finally {
  for (const directory of tempDirectories.splice(0)) {
    fs.rmSync(directory, { recursive: true, force: true });
  }
  if (writeEvidence) {
    evidence.summary = summarizeEvidenceStatuses(results.map((entry) => entry.status));
    Object.assign(
      evidence,
      collectEvidenceMeta({ command: "pnpm run test:extension-concurrency" }),
    );
    evidence.steps = results.map((entry) => ({
      ...entry,
      ...(entry.detail !== undefined ? { detail: redactDeep(entry.detail) } : {}),
      ...(entry.error !== undefined ? { error: redactDeep(entry.error) } : {}),
    }));
    const evidenceDirectory = path.join(extensionPath, "evidence");
    fs.mkdirSync(evidenceDirectory, { recursive: true });
    fs.writeFileSync(
      path.join(evidenceDirectory, "instance-concurrency.json"),
      `${JSON.stringify(evidence, null, 2)}\n`,
      "utf8",
    );
  }
  console.log(`\nIR-07 cross-process concurrency: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exitCode = 1;
}

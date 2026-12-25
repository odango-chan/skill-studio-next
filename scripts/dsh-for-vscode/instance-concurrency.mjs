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
 *  5. Two Extension Hosts of one logical window race to adopt the same record;
 *     B wins, C revalidates the fresh owner and is refused. C's Stop and janitor
 *     must not signal, kill, spawn or change B's ownership.
 *  6. Two Managers race `Manager.stop`; the real claim must serialise the record
 *     stop + coordinated launcher step so exactly one kill is issued.
 *  7. Two real extension-host workers concurrently Start the same window; the
 *     real window claim must leave exactly one OS child and one Registry record,
 *     then a third worker must stop the real wrapper/service cleanly.
 *  8. A real Stop during a persisted STARTING record (before Spawn) must cancel
 *     the old Start so no OS child is ever created.
 *  9. A real Stop before the RUNNING commit must stop the already-spawned real
 *     Launcher and Service, leave no record, and prove both PIDs gone.
 *
 * Evidence: extensions/dsh-for-vscode/evidence/instance-concurrency.json, copied
 * into the round-specific evidence directory.
 */

import { execFileSync, spawn } from "node:child_process";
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
const { probeWindowsProcess } = require(path.join(dist, "src", "instance", "probes.js"));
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
  const only = (process.env.SSN_CONCURRENCY_ONLY ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
  if (only.length > 0 && !only.some((code) => name.startsWith(code))) return null;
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
  return { child, done, gatesDir: task.gatesDir, role: task.role };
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

async function notRunStep(name, reason) {
  results.push({ name, status: "NOT_RUN", ms: 0, detail: { reason } });
  console.log(`NOT_RUN  ${name} (${reason})`);
}

function createRealFixture(base) {
  const storage = path.join(base, "storage");
  const gates = path.join(base, "gates");
  const secretsDir = path.join(base, "secrets");
  const home = path.join(base, "home");
  fs.mkdirSync(gates, { recursive: true });
  fs.mkdirSync(secretsDir, { recursive: true });
  fs.mkdirSync(path.join(home, ".dsh"), { recursive: true });
  fs.writeFileSync(path.join(home, ".dsh", ".credentials.yaml"), "apiKey: fixture\n", "utf8");
  return {
    storage,
    gates,
    secretsDir,
    home,
    launcher: path.join(root, "scripts", "dsh-for-vscode", "fixtures", "slc-launcher.cmd"),
    childLog: path.join(base, "children.log"),
  };
}

function realTask(fixture, overrides) {
  return workerTask({
    mode: "real-start",
    // Real lifecycle timestamps must use the wall clock; the seed-only scenarios
    // above pin NOW for deterministic stale-heartbeat tests.
    now: null,
    storage: fixture.storage,
    gatesDir: fixture.gates,
    secretsDir: fixture.secretsDir,
    home: fixture.home,
    launcher: fixture.launcher,
    childLog: fixture.childLog,
    windowId: "slc-window",
    ...overrides,
  });
}

function realStopTask(fixture, overrides) {
  return workerTask({
    mode: "real-stop",
    now: null,
    storage: fixture.storage,
    gatesDir: fixture.gates,
    secretsDir: fixture.secretsDir,
    home: fixture.home,
    launcher: fixture.launcher,
    childLog: fixture.childLog,
    windowId: "slc-window",
    // Real workers default to their actual process.pid. Scenarios that need a
    // specific recorded owner PID must opt in explicitly via overrides.
    ...overrides,
  });
}

async function waitForRegistryState(storage, description, predicate, timeoutMs = 30_000) {
  const registry = new InstanceRegistry({ directory: path.join(storage, "dsh-instances") });
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (predicate(registry.scan().records)) return;
    if (Date.now() > deadline) throw new Error(`timed out waiting for registry ${description}`);
    await delay(25);
  }
}

async function waitForPidGone(pid, timeoutMs = 15_000) {
  if (!Number.isInteger(pid) || pid <= 0) return;
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const facts = await probeWindowsProcess(pid, { platform: "win32" });
    if (facts === null) return;
    if (Date.now() > deadline) throw new Error(`process ${pid} did not exit`);
    await delay(100);
  }
}

async function waitForWorkerMarker(task, markerName, description) {
  const file = path.join(task.gatesDir, markerName);
  await Promise.race([
    waitMarker(file),
    task.done.then(
      (result) => {
        // The predecessor worker may intentionally exit immediately after
        // writing its marker. Check the marker before treating exit as early.
        if (fs.existsSync(file)) return;
        throw new Error(
          `${description}: worker exited before writing ${markerName}; result=${JSON.stringify(result)}`,
        );
      },
      (error) => {
        throw error;
      },
    ),
  ]);
}

function childLogPids(logFile) {
  if (!fs.existsSync(logFile)) return [];
  return fs
    .readFileSync(logFile, "utf8")
    .split(/\r?\n/u)
    .map((line) => Number.parseInt(line.trim(), 10))
    .filter((pid) => Number.isInteger(pid) && pid > 0);
}

function killLoggedChildren(logFile) {
  if (!fs.existsSync(logFile)) return;
  const pids = fs
    .readFileSync(logFile, "utf8")
    .split(/\r?\n/u)
    .map((line) => Number.parseInt(line.trim(), 10))
    .filter((pid) => Number.isInteger(pid) && pid > 0);
  for (const pid of pids) {
    try {
      if (process.platform === "win32") {
        execFileSync("taskkill", ["/pid", String(pid), "/T", "/F"], {
          windowsHide: true,
          stdio: "ignore",
          timeout: 10_000,
        });
      } else {
        process.kill(pid, "SIGKILL");
      }
    } catch {
      // already gone
    }
  }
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
  // C is a second Extension Host of the same logical window. It waits for the
  // real per-window lifecycle claim while B still holds it, then revalidates the
  // fresh record once B has adopted.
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
    finalRecord && finalRecord.windowId === "window-a" && finalRecord.windowProcessId === 2222,
    `Registry ownership changed to ${String(finalRecord?.windowId)}/${String(finalRecord?.windowProcessId)}`,
  );
  assert(finalRecord.state === "running", `Registry state changed to ${String(finalRecord.state)}`);
  assert(bResult.spawnCalls === 0 && cResult.spawnCalls === 0, "a second instance was started");
  assert(bResult.killCalls === 0 && cResult.killCalls === 0, "a racing window executed a kill");
  assert(killLog.length === 0, `unexpected kill log entries: ${killLog.join(",")}`);
  assert(cResult.janitor?.killed === false, "the losing host's janitor performed a kill");
  assert(
    cResult.stopAfter?.exitConfirmed === false && cResult.stopAfter?.action === "leave",
    `the losing host's Stop was not refused: ${JSON.stringify(cResult.stopAfter)}`,
  );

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

async function scenarioLifecycleClaimFenceLoss() {
  const base = tempDirectory();
  const storage = path.join(base, "storage");
  const gates = path.join(base, "gates");
  fs.mkdirSync(gates, { recursive: true });
  const a = spawnWorker(
    workerTask({
      mode: "lifecycle-fence-a",
      role: "a",
      storage,
      gatesDir: gates,
      outFile: path.join(gates, "a.result.json"),
    }),
  );
  await waitMarker(path.join(gates, "a-holding"));
  const holding = JSON.parse(fs.readFileSync(path.join(gates, "a-holding"), "utf8"));
  if (holding.backend === "win32-mutex") {
    if (!Number.isInteger(holding.pid) || holding.pid <= 0) {
      throw new Error("worker A did not expose its mutex helper pid");
    }
    execFileSync("taskkill", ["/pid", String(holding.pid), "/T", "/F"], {
      windowsHide: true,
      stdio: "ignore",
      timeout: 10_000,
    });
  } else {
    if (typeof holding.file !== "string" || holding.file === "") {
      throw new Error("worker A did not expose its lease path");
    }
    fs.rmSync(holding.file, { force: true });
  }

  const b = spawnWorker(
    workerTask({
      mode: "lifecycle-fence-b",
      role: "b",
      storage,
      gatesDir: gates,
      outFile: path.join(gates, "b.result.json"),
    }),
  );
  await waitMarker(path.join(gates, "b-holding"));
  fs.writeFileSync(path.join(gates, "a-resume"), "1", "utf8");
  const aResult = await a.done;
  fs.writeFileSync(path.join(gates, "b-release"), "1", "utf8");
  const bResult = await b.done;
  const finalRecord = new InstanceRegistry({
    directory: path.join(storage, "dsh-instances"),
  }).get("lifecycle-fence-record");
  assert(aResult.acquired === true, "worker A did not acquire the lifecycle claim");
  assert(aResult.epoch < bResult.epoch, "worker B did not publish a newer lifecycle epoch");
  assert(
    aResult.persistErrorName === "LifecycleClaimLostError",
    `A's stale registry transition was not fenced (${String(aResult.persistErrorName)})`,
  );
  assert(
    aResult.stopErrorName === "LifecycleClaimLostError",
    `A's stale stop/kill was not fenced (${String(aResult.stopErrorName)})`,
  );
  assert(
    aResult.cleanupErrorName === "LifecycleClaimLostError",
    `A's stale cleanup was not fenced (${String(aResult.cleanupErrorName)})`,
  );
  assert(aResult.killCalls === 0, "stale Manager A performed a kill");
  assert(aResult.spawnCalls === 0, "stale Manager A spawned an instance");
  assert(
    finalRecord && finalRecord.state === "running" && finalRecord.windowId === "window-a",
    `B's record changed to ${String(finalRecord?.state)} / ${String(finalRecord?.windowId)}`,
  );
  assert(
    finalRecord.windowProcessId === 2222,
    `B's window ownership changed to ${String(finalRecord.windowProcessId)}`,
  );
  return {
    aEpoch: aResult.epoch,
    bEpoch: bResult.epoch,
    persistError: aResult.persistErrorName,
    stopError: aResult.stopErrorName,
    cleanupError: aResult.cleanupErrorName,
    aKills: aResult.killCalls,
    finalState: finalRecord.state,
    finalWindowId: finalRecord.windowId,
  };
}

/**
 * RR3-F1: real cross-process race between an unfinished Launch Attempt (worker A,
 * paused after OS spawn and before launcher-identity persistence, launch guard
 * held, lifecycle claim revoked) and a new Manager's Stop (worker B).
 */
async function scenarioLaunchAttemptRace() {
  const base = tempDirectory();
  const storage = path.join(base, "storage");
  const gates = path.join(base, "gates");
  fs.mkdirSync(gates, { recursive: true });
  const a = spawnWorker(
    workerTask({
      mode: "launch-handoff-a",
      role: "a",
      storage,
      gatesDir: gates,
      outFile: path.join(gates, "a.result.json"),
    }),
  );
  await waitMarker(path.join(gates, "a-launcher-gate"));
  const holding = JSON.parse(fs.readFileSync(path.join(gates, "a-holding"), "utf8"));
  if (holding.backend === "win32-mutex") {
    if (!Number.isInteger(holding.pid) || holding.pid <= 0) {
      throw new Error("worker A did not expose its mutex helper pid");
    }
    execFileSync("taskkill", ["/pid", String(holding.pid), "/T", "/F"], {
      windowsHide: true,
      stdio: "ignore",
      timeout: 10_000,
    });
  } else {
    if (typeof holding.file !== "string" || holding.file === "") {
      throw new Error("worker A did not expose its lease path");
    }
    fs.rmSync(holding.file, { force: true });
  }

  const b = spawnWorker(
    workerTask({
      mode: "launch-handoff-b",
      role: "b",
      storage,
      gatesDir: gates,
      outFile: path.join(gates, "b.result.json"),
    }),
  );
  await waitMarker(path.join(gates, "b-guard-entered"));
  const registry = new InstanceRegistry({
    directory: path.join(storage, "dsh-instances"),
  });
  const beforeRelease = registry.scan().records[0];
  assert(
    beforeRelease && beforeRelease.state === "starting",
    `unexpected pre-handoff state ${String(beforeRelease?.state)}`,
  );
  assert(
    beforeRelease.launcherPid === null || beforeRelease.launcherPid === undefined,
    "Manager B acquired the launch guard before Manager A's launcher handoff",
  );
  fs.writeFileSync(path.join(gates, "a-release-handoff"), "1", "utf8");
  const [aResult, bResult] = await Promise.all([a.done, b.done]);

  const killLog = fs.existsSync(path.join(gates, "kill.log"))
    ? fs.readFileSync(path.join(gates, "kill.log"), "utf8").trim().split(/\r?\n/u).filter(Boolean)
    : [];
  assert(
    aResult.errorName === "LifecycleClaimLostError",
    `stale Manager A was not fenced (${String(aResult.errorName)}: ${String(aResult.errorMessage)})`,
  );
  assert(aResult.handoff?.saved === true, "Manager A did not complete the identity handoff");
  assert(
    bResult.result?.exitConfirmed === true,
    `Manager B did not confirm the stop (${JSON.stringify(bResult.result)})`,
  );
  assert(bResult.spawnCalls === 0, "Manager B spawned a second instance");
  assert(killLog.length === 1, `expected exactly one verified kill, saw ${killLog.length}`);
  assert(registry.scan().records.length === 0, "the stopped launch attempt left a record");
  return {
    claimBackend: process.platform === "win32" ? "win32-mutex" : "lease",
    aError: aResult.errorName,
    aHandoffSaved: aResult.handoff?.saved === true,
    bStopConfirmed: bResult.result?.exitConfirmed === true,
    bSpawnCalls: bResult.spawnCalls,
    killCount: killLog.length,
    finalState: "no-record",
  };
}

async function settleRealWorkers(tasks, childLog) {
  for (const task of tasks) {
    if (task.child.exitCode === null) {
      await Promise.race([
        task.done.then(
          () => undefined,
          () => undefined,
        ),
        delay(2_000),
      ]);
    }
  }
  for (const task of tasks) {
    if (task.child.exitCode === null) {
      try {
        task.child.kill();
      } catch {
        // already gone
      }
    }
  }
  await Promise.allSettled(tasks.map((task) => task.done));
  killLoggedChildren(childLog);
}

async function scenarioRealConcurrentStart() {
  const base = tempDirectory();
  const fixture = createRealFixture(base);
  const tasks = [];
  const markers = (name) => path.join(fixture.gates, name);
  try {
    // Model a real same-window Extension Host restart: A starts the one DSH
    // service and exits; B only adopts after A's actual OS process is gone.
    const a = spawnWorker(
      realTask(fixture, {
        role: "a",
        gate: "none",
        exitAfterStart: true,
        outFile: path.join(fixture.gates, "a.result.json"),
      }),
    );
    tasks.push(a);
    await waitForWorkerMarker(a, "a-running", "Manager A real start");
    const aResult = await a.done;
    assert(aResult.errorName === null, `A failed: ${String(aResult.errorMessage)}`);
    assert(aResult.host?.started === true, "Manager A did not start the DSH service");
    assert(
      typeof aResult.host?.authority === "string" && Number.isInteger(aResult.host?.port),
      "Manager A did not return a valid DSH authority",
    );
    assert(aResult.record?.state === "running", "Manager A did not persist RUNNING before exit");

    const b = spawnWorker(
      realTask(fixture, {
        role: "b",
        gate: "none",
        holdAfterStart: true,
        stopAfterHold: true,
        outFile: path.join(fixture.gates, "b.result.json"),
      }),
    );
    tasks.push(b);
    await waitForWorkerMarker(b, "b-running", "Manager B real start/adopt");

    const registry = new InstanceRegistry({
      directory: path.join(fixture.storage, "dsh-instances"),
    });
    const records = registry.scan().records;
    const pids = childLogPids(fixture.childLog);
    assert(records.length === 1, `expected one Registry record, saw ${records.length}`);
    assert(records[0].state === "running", `Registry state was ${records[0].state}`);
    assert(pids.length === 1, `expected one spawned child, saw ${pids.length}`);
    const record = records[0];
    const servicePid = record.service?.pid ?? record.pid;
    const launcherPid = record.launcherPid ?? null;
    assert(
      record.windowProcessId !== aResult.record?.windowProcessId,
      "Manager B did not replace the dead A owner PID during adoption",
    );

    // A third live Extension Host must not stop B's still-owned service.
    const c = spawnWorker(
      realStopTask(fixture, {
        role: "c",
        outFile: path.join(fixture.gates, "c.result.json"),
      }),
    );
    tasks.push(c);
    const cResult = await c.done;
    assert(
      cResult.result?.action === "leave" &&
        cResult.result?.status === "unknown" &&
        cResult.result?.reason === "owner-alive" &&
        cResult.result?.exitConfirmed === false,
      `a live non-owner must be refused (${JSON.stringify(cResult.result)})`,
    );

    // B is now the recorded owner and performs the destructive Stop itself.
    fs.writeFileSync(markers("b-finish"), "1", "utf8");
    const bResult = await b.done;
    assert(bResult.errorName === null, `B failed: ${String(bResult.errorMessage)}`);
    assert(
      bResult.host?.started === false,
      "Manager B started a second DSH instead of adopting A's Host",
    );
    assert(
      bResult.host?.authority === aResult.host?.authority,
      "Manager B adopted a different DSH authority instead of A's existing service",
    );
    assert(bResult.spawnCalls === 0, "Manager B unexpectedly spawned a second DSH launcher");
    assert(
      bResult.stopResult?.exitConfirmed === true,
      `current owner B did not confirm Stop (${JSON.stringify(bResult.stopResult)})`,
    );
    assert(registry.scan().records.length === 0, "real Stop left a managed Registry record");
    await waitForPidGone(servicePid);
    await waitForPidGone(launcherPid);
    return {
      claimBackend: process.platform === "win32" ? "win32-mutex" : "lease",
      workerSpawnCounts: { a: aResult.spawnCalls, b: bResult.spawnCalls },
      childLogCount: pids.length,
      servicePid,
      launcherPid,
      ownerHandoff: "A-exited-before-B-adoption",
      nonOwnerStopResult: {
        reason: cResult.result.reason,
        action: cResult.result.action,
        exitConfirmed: cResult.result.exitConfirmed,
      },
      ownerStopResult: {
        exitConfirmed: bResult.stopResult.exitConfirmed,
        cleaned: bResult.stopResult.cleaned,
        action: bResult.stopResult.action,
      },
      finalState: "no-record",
    };
  } finally {
    fs.writeFileSync(markers("b-finish"), "1", "utf8");
    await settleRealWorkers(tasks, fixture.childLog);
  }
}

async function scenarioRealPreSpawnStop() {
  const base = tempDirectory();
  const fixture = createRealFixture(base);
  const tasks = [];
  const markers = (name) => path.join(fixture.gates, name);
  try {
    const a = spawnWorker(
      realTask(fixture, {
        role: "a",
        gate: "before-spawn",
        windowProcessId: 1111,
        outFile: path.join(fixture.gates, "a.result.json"),
      }),
    );
    tasks.push(a);
    await waitForWorkerMarker(a, "a-ready", "Manager A pre-spawn gate");
    await waitForRegistryState(fixture.storage, "STARTING before pre-spawn Stop", (records) =>
      records.some((entry) => entry.state === "starting"),
    );
    const b = spawnWorker(
      realStopTask(fixture, {
        role: "b",
        outFile: path.join(fixture.gates, "b.result.json"),
      }),
    );
    tasks.push(b);
    await waitForWorkerMarker(b, "b-stop-entered", "Manager B pre-spawn stop worker");
    await Promise.race([
      waitForRegistryState(
        fixture.storage,
        "STOPPING during pre-spawn",
        (records) => records.some((entry) => entry.state === "stopping"),
        90_000,
      ),
      b.done.then(
        (result) => {
          throw new Error(
            `Manager B stop finished before STOPPING was persisted (${String(
              result.result?.reason ?? result.errorMessage ?? "unknown",
            )})`,
          );
        },
        (error) => {
          throw error;
        },
      ),
    ]);
    fs.writeFileSync(markers("a-release"), "1", "utf8");
    const [aResult, bResult] = await Promise.all([a.done, b.done]);
    const pids = childLogPids(fixture.childLog);
    assert(aResult.spawnCalls === 0, `pre-spawn Stop still spawned (${aResult.spawnCalls})`);
    assert(
      String(aResult.errorMessage ?? "").includes("cancelled"),
      `unexpected pre-spawn start outcome: ${String(aResult.errorMessage)}`,
    );
    assert(pids.length === 0, `pre-spawn Stop created children: ${pids.join(",")}`);
    assert(
      new InstanceRegistry({ directory: path.join(fixture.storage, "dsh-instances") }).scan()
        .records.length === 0,
      "pre-spawn Stop left a Registry record",
    );
    return {
      aError: aResult.errorMessage,
      aSpawnCalls: aResult.spawnCalls,
      bReason: bResult.result?.reason ?? null,
      bSpawnCalls: bResult.spawnCalls,
      childLogCount: pids.length,
      finalState: "no-record",
    };
  } finally {
    fs.writeFileSync(markers("a-release"), "1", "utf8");
    fs.writeFileSync(markers("a-finish"), "1", "utf8");
    await settleRealWorkers(tasks, fixture.childLog);
  }
}

async function scenarioRealBeforeRunningStop() {
  const base = tempDirectory();
  const fixture = createRealFixture(base);
  const tasks = [];
  const markers = (name) => path.join(fixture.gates, name);
  try {
    const a = spawnWorker(
      realTask(fixture, {
        role: "a",
        gate: "before-running",
        windowProcessId: 1111,
        outFile: path.join(fixture.gates, "a.result.json"),
      }),
    );
    tasks.push(a);
    await waitForWorkerMarker(a, "a-ready", "Manager A RUNNING-commit gate");
    await waitForRegistryState(fixture.storage, "STARTING before RUNNING-commit Stop", (records) =>
      records.some((entry) => entry.state === "starting"),
    );
    const b = spawnWorker(
      realStopTask(fixture, {
        role: "b",
        outFile: path.join(fixture.gates, "b.result.json"),
      }),
    );
    tasks.push(b);
    await waitForWorkerMarker(b, "b-stop-entered", "Manager B RUNNING-commit stop worker");
    await Promise.race([
      waitForRegistryState(
        fixture.storage,
        "STOPPING before RUNNING commit",
        (records) => records.some((entry) => entry.state === "stopping"),
        90_000,
      ),
      b.done.then(
        (result) => {
          throw new Error(
            `Manager B stop finished before STOPPING was persisted (${String(
              result.result?.reason ?? result.errorMessage ?? "unknown",
            )})`,
          );
        },
        (error) => {
          throw error;
        },
      ),
    ]);
    fs.writeFileSync(markers("a-release"), "1", "utf8");
    const [aResult, bResult] = await Promise.all([a.done, b.done]);
    const pids = childLogPids(fixture.childLog);
    const snapshot = aResult.snapshot ?? {};
    const servicePid = snapshot.servicePid ?? snapshot.pid;
    const launcherPid = snapshot.launcherPid;
    assert(aResult.spawnCalls === 1, `expected one spawn, saw ${aResult.spawnCalls}`);
    assert(
      String(aResult.errorMessage ?? "").includes("RUNNING state could not be committed"),
      `unexpected RUNNING-commit outcome: ${String(aResult.errorMessage)}`,
    );
    assert(pids.length === 1, `expected one spawned child, saw ${pids.length}`);
    assert(
      new InstanceRegistry({ directory: path.join(fixture.storage, "dsh-instances") }).scan()
        .records.length === 0,
      "before-RUNNING Stop left a Registry record",
    );
    await waitForPidGone(servicePid);
    await waitForPidGone(launcherPid);
    return {
      aSpawnCalls: aResult.spawnCalls,
      aError: aResult.errorMessage,
      bReason: bResult.result?.reason ?? null,
      servicePid,
      launcherPid,
      childLogCount: pids.length,
      finalState: "no-record",
    };
  } finally {
    fs.writeFileSync(markers("a-release"), "1", "utf8");
    fs.writeFileSync(markers("a-finish"), "1", "utf8");
    await settleRealWorkers(tasks, fixture.childLog);
  }
}

async function scenarioRealLaunchHandoffRace() {
  const base = tempDirectory();
  const fixture = createRealFixture(base);
  const tasks = [];
  const markers = (name) => path.join(fixture.gates, name);
  try {
    const a = spawnWorker(
      realTask(fixture, {
        role: "a",
        mode: "real-launch-handoff-a",
        windowProcessId: 1111,
        outFile: path.join(fixture.gates, "a.result.json"),
      }),
    );
    tasks.push(a);
    await waitForWorkerMarker(a, "a-launcher-gate", "Manager A real launch handoff gate");
    await waitForRegistryState(fixture.storage, "STARTING at the real launch handoff", (records) =>
      records.some((entry) => entry.state === "starting"),
    );
    const b = spawnWorker(
      realStopTask(fixture, {
        role: "b",
        mode: "real-guard-stop-b",
        outFile: path.join(fixture.gates, "b.result.json"),
      }),
    );
    tasks.push(b);
    await waitForWorkerMarker(b, "b-guard-entered", "Manager B real stop guard wait");
    const registry = new InstanceRegistry({
      directory: path.join(fixture.storage, "dsh-instances"),
    });
    const beforeRelease = registry.scan().records[0];
    assert(
      beforeRelease && beforeRelease.state === "starting",
      `unexpected real pre-handoff state ${String(beforeRelease?.state)}`,
    );
    assert(
      beforeRelease.launcherPid === null || beforeRelease.launcherPid === undefined,
      "real Manager B acquired the launch guard before Manager A's handoff",
    );
    fs.writeFileSync(markers("a-release-handoff"), "1", "utf8");
    const [aResult, bResult] = await Promise.all([a.done, b.done]);
    const pids = childLogPids(fixture.childLog);
    assert(
      String(aResult.errorMessage ?? "").includes("cancelled"),
      `unexpected real handoff-race start outcome: ${String(aResult.errorMessage)}`,
    );
    assert(aResult.spawnCalls === 1, `Manager A spawned ${aResult.spawnCalls} children`);
    assert(bResult.spawnCalls === 0, "Manager B spawned a second instance");
    assert(pids.length >= 1, "the real launch did not create a tested child");
    assert(registry.scan().records.length === 0, "the real handoff race left a record");
    for (const pid of pids) await waitForPidGone(pid);
    return {
      aError: aResult.errorMessage,
      aSpawnCalls: aResult.spawnCalls,
      bStopCompleted: bResult.result !== null,
      childLogCount: pids.length,
      finalState: "no-record",
    };
  } finally {
    fs.writeFileSync(markers("a-release-handoff"), "1", "utf8");
    fs.writeFileSync(markers("a-finish"), "1", "utf8");
    await settleRealWorkers(tasks, fixture.childLog);
  }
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
    "CONC.05 same-window Extension Hosts race adoption; the loser is refused and cannot stop the winner",
    scenarioAdoptRace,
  );
  await step(
    "CONC.06 two Managers racing Manager.stop issue exactly one kill",
    scenarioManagerStopRace,
  );
  await step(
    "CONC.10 a cross-process Manager that lost the lifecycle claim cannot persist, stop or clean after a newer epoch",
    scenarioLifecycleClaimFenceLoss,
  );
  await step(
    "CONC.11 a cross-process Stop waits for an unfinished Launch Attempt's identity handoff instead of bypassing it",
    scenarioLaunchAttemptRace,
  );
  if (process.platform === "win32") {
    await step(
      "CONC.07 two real cross-process Starts hand off one owner; a live non-owner is refused and the current owner stops the service",
      scenarioRealConcurrentStart,
    );
    await step(
      "CONC.08 a real Stop during STARTING before Spawn prevents the child from spawning",
      scenarioRealPreSpawnStop,
    );
    await step(
      "CONC.09 a real Stop before the RUNNING commit stops the real Launcher and Service",
      scenarioRealBeforeRunningStop,
    );
    await step(
      "CONC.12 a real cross-process Stop waits for an unfinished real Launch Attempt",
      scenarioRealLaunchHandoffRace,
    );
  } else {
    await notRunStep(
      "CONC.07 two real cross-process Starts create one real service, and a third real Stop cleans it",
      "requires the Windows .cmd wrapper/Get-CimInstance/taskkill path; lease fallback is covered by claim.test",
    );
    await notRunStep(
      "CONC.08 a real Stop during STARTING before Spawn prevents the child from spawning",
      "requires the Windows real lifecycle path; lease fallback is covered by claim.test",
    );
    await notRunStep(
      "CONC.09 a real Stop before the RUNNING commit stops the real Launcher and Service",
      "requires the Windows real lifecycle path; lease fallback is covered by claim.test",
    );
    await notRunStep(
      "CONC.12 a real cross-process Stop waits for an unfinished real Launch Attempt",
      "requires the Windows .cmd wrapper/Get-CimInstance/taskkill path; the lease/claim coordination is covered by CONC.11",
    );
  }
} finally {
  for (const directory of tempDirectories.splice(0)) {
    if (process.env.SSN_KEEP_CONCURRENCY === "1") {
      console.log(`kept  ${directory}`);
    } else {
      fs.rmSync(directory, { recursive: true, force: true });
    }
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

/**
 * FD-C-01 / C1 real-process lifecycle verification (Windows).
 *
 * This script exercises the shipped managed-instance modules against the **real**
 * DSH installation and the real Windows process/listener probes. It is not a unit
 * test: every instance is a real `dsh web` process with its own `DSH_HOME`.
 *
 * Covered C1 acceptance items:
 *   1. launcher discovery + version/CLI argument cross-check against the installed DSH;
 *   2. one isolated instance per window (two windows, distinct home/port/process);
 *   3. a user-started external DSH is never discovered, adopted, themed or stopped;
 *   4. cross-process owner claim conflict blocks adoption (fail closed);
 *   5. extension-host reload adopts the live instance and the detached reaper does
 *      not kill an adopted instance;
 *   6. an unknown/incomplete identity is never stopped;
 *   7. a recycled PID with a foreign listener is cleaned up without killing anything;
 *   8. verified stop removes the instance, record and launch token.
 *
 * The launch-token redeemer used here is a test scaffold implementing the C2
 * `dsh-auth` contract (raw HTTP redemption); C2 ships the production one.
 *
 * Evidence: extensions/dsh-for-vscode/evidence/instance-lifecycle.json
 */

import { execFile, spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { collectEvidenceMeta, summarizeEvidenceStatuses } from "./evidence-meta.mjs";

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const extensionPath = path.join(root, "extensions", "dsh-for-vscode");
const dist = path.join(extensionPath, "dist", "src", "instance");

const { DshInstanceManager, InstanceUnverifiedError } = require(path.join(dist, "manager.js"));
const { DshHostProcess, buildDshWebArgs, detectDshVersion, findLauncher } = require(
  path.join(dist, "launcher.js"),
);
const { probeWindowsListener, probeWindowsProcess, killProcessTree } = require(
  path.join(dist, "probes.js"),
);
const { dshCompatibility } = require(path.join(dist, "identity.js"));
const { instanceLayout } = require(path.join(dist, "config-overlay.js"));

const results = [];
let passed = 0;
let failed = 0;

function sanitize(value) {
  let text = typeof value === "string" ? value : JSON.stringify(value);
  text = text
    .split(root)
    .join("<repo>")
    .split(os.homedir())
    .join("<user-home>")
    .replace(/[A-Za-z]:\\Users\\[^\\"]+/gu, "<user-home>")
    .replace(/ssn-c1-lifecycle-[A-Za-z0-9]+/gu, "<temp-run>");
  return text;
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

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

/** Minimal test redeemer implementing the C2 launch-token handshake contract. */
function redeemLaunchToken(launchUrl) {
  const url = new URL(launchUrl);
  return new Promise((resolve, reject) => {
    const request = http.request(
      {
        hostname: url.hostname,
        port: url.port || 80,
        path: `${url.pathname}${url.search}`,
        method: "GET",
        headers: { host: url.host },
      },
      (response) => {
        const cookies = response.headers["set-cookie"] ?? [];
        const cookie = cookies
          .map((entry) => entry.split(";")[0])
          .find((pair) => pair.startsWith("dsh-auth-"));
        response.resume();
        if (cookie) {
          resolve({ port: Number(url.port), authority: url.host, cookie, source: "launch-token" });
          return;
        }
        reject(
          Object.assign(new Error("the DSH server did not mint a session cookie"), {
            code: "DSH_AUTH_REJECTED",
          }),
        );
      },
    );
    request.setTimeout(10_000, () => request.destroy(new Error("launch token request timed out")));
    request.on("error", reject);
    request.end();
  });
}

/** Raw HTTP GET used to prove a host still serves (no browser fetch metadata). */
function rawGet(urlString, headers = {}) {
  const url = new URL(urlString);
  return new Promise((resolve, reject) => {
    const request = http.request(
      {
        hostname: url.hostname,
        port: url.port || 80,
        path: `${url.pathname}${url.search}`,
        method: "GET",
        headers: { host: url.host, ...headers },
      },
      (response) => {
        const chunks = [];
        response.on("data", (chunk) => chunks.push(chunk));
        response.on("end", () =>
          resolve({
            status: response.statusCode ?? 0,
            headers: response.headers,
            body: Buffer.concat(chunks).toString("utf8").slice(0, 300),
          }),
        );
      },
    );
    request.setTimeout(10_000, () => request.destroy(new Error("request timed out")));
    request.on("error", reject);
    request.end();
  });
}

class MemorySecrets {
  constructor() {
    this.values = new Map();
  }
  async get(key) {
    return this.values.get(key);
  }
  async store(key, value) {
    this.values.set(key, value);
  }
  async delete(key) {
    this.values.delete(key);
  }
}

function managerFor({
  storage,
  windowId,
  secrets,
  reaperGraceSeconds,
  claimWaitMs,
  log,
  getActiveWorkspaceRoot,
  killProcess,
  stopGoneTimeoutMs,
  stopGonePollMs,
}) {
  return new DshInstanceManager({
    extensionPath,
    globalStoragePath: storage,
    windowId,
    windowProcessId: process.pid,
    workspaceFolders: [],
    getActiveWorkspaceRoot: getActiveWorkspaceRoot ?? (() => null),
    extensionVersion: "0.1.0",
    secretStore: secrets,
    log: log ?? (() => {}),
    // Optional pinned launcher supplied by the test runner (verified baseline series).
    getAutoStartCommand: () => process.env.SSN_DSH_LAUNCHER ?? "",
    getAutoStartTimeoutMs: () => 120_000,
    getStopOnExit: () => true,
    isTrusted: () => true,
    redeemLaunchToken: async (launchUrl) => redeemLaunchToken(launchUrl),
    claimWaitMs: claimWaitMs ?? 15_000,
    reaperGraceSeconds,
    ...(killProcess ? { killProcess } : {}),
    ...(stopGoneTimeoutMs ? { stopGoneTimeoutMs } : {}),
    ...(stopGonePollMs ? { stopGonePollMs } : {}),
  });
}

/** Canonical absolute directory: resolves 8.3 short names and junctions. */
function canonicalDir(value) {
  try {
    return fs.realpathSync.native(value).toLowerCase();
  } catch {
    return path.resolve(value).toLowerCase();
  }
}

function sameDir(left, right) {
  return Boolean(left) && Boolean(right) && canonicalDir(left) === canonicalDir(right);
}

/**
 * Read the REAL working directory of a Windows process (PEB current directory).
 * This is an OS-level fact, not the binding/record value under test.
 */
async function probeProcessCwd(pid) {
  const script = path.join(root, "scripts", "dsh-for-vscode", "process-cwd.ps1");
  return await new Promise((resolve) => {
    execFile(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", script, String(pid)],
      { windowsHide: true, timeout: 20_000 },
      (_error, stdout) => {
        const match = /^CWD=(.*)$/mu.exec(String(stdout ?? ""));
        resolve(match ? match[1].trim() : "");
      },
    );
  });
}

function spawnSleeper() {
  return spawn(process.execPath, ["-e", "setTimeout(() => {}, 120000)"], {
    stdio: "ignore",
    windowsHide: true,
  });
}

async function waitForValue(producer, timeoutMs, intervalMs = 250) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await producer();
    if (value) return value;
    if (Date.now() >= deadline) return null;
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
}

async function holdClaimFromOtherProcess(directory, instanceId) {
  const helper = path.join(extensionPath, "resources", "claim-instance.ps1");
  const releaseFile = path.join(directory, `.external-release.${instanceId}`);
  const holder = spawn(
    "powershell.exe",
    [
      "-NoProfile",
      "-NonInteractive",
      "-ExecutionPolicy",
      "Bypass",
      "-File",
      helper,
      "-Name",
      `Local\\skill-studio-instance-claim-${instanceId}`,
      "-ReleaseFile",
      releaseFile,
      "-ParentPid",
      String(process.pid),
      "-WaitSeconds",
      "10",
    ],
    { windowsHide: true, stdio: ["ignore", "pipe", "ignore"] },
  );
  const acquired = await new Promise((resolve) => {
    holder.stdout?.setEncoding("utf8");
    holder.stdout?.on("data", (chunk) => {
      if (chunk.includes("ACQUIRED")) resolve(true);
    });
    setTimeout(() => resolve(false), 15_000);
  });
  return {
    acquired,
    release: async () => {
      fs.writeFileSync(releaseFile, "release\n", "utf8");
      await new Promise((resolve) => {
        holder.once("exit", resolve);
        setTimeout(resolve, 5_000);
      });
    },
  };
}

const base = fs.mkdtempSync(path.join(os.tmpdir(), "ssn-c1-lifecycle-"));
const storageA = path.join(base, "window-a");
const storageB = path.join(base, "window-b");
const externalHome = path.join(base, "external-home");
const secretsA = new MemorySecrets();
const secretsB = new MemorySecrets();
let externalHost = null;
let managerA = null;
let managerA2 = null;
let managerA3 = null;
let managerB = null;
let managerW = null;
let sleeper = null;
const evidence = {
  schema: 1,
  slice: "FD-C-01 / C1",
  at: new Date().toISOString(),
  environment: {
    platform: `${process.platform}-${process.arch}`,
    node: process.version,
    vscode: "NOT_RUN (host test is a separate script)",
  },
  steps: results,
};

try {
  // Optional pinned launcher supplied by the test runner (verified baseline series).
  const pinnedLauncher = process.env.SSN_DSH_LAUNCHER ?? "";
  const launcher =
    pinnedLauncher !== ""
      ? { command: pinnedLauncher, args: [], label: "env-pinned" }
      : findLauncher({ platform: process.platform, env: process.env });
  evidence.environment.launcher = launcher?.label ?? "NOT_FOUND";
  evidence.environment.pinnedLauncher = pinnedLauncher !== "";
  await step("C1.01 resolve the installed DSH launcher", async () => {
    assert(launcher, "no DSH launcher was found");
    return { label: launcher.label, command: path.basename(launcher.command) };
  });

  await step("C1.02 probe the installed DSH version and CLI compatibility", async () => {
    const probed = await detectDshVersion(launcher);
    evidence.environment.dshVersion = probed;
    assert(probed === "0.2.2-rc.5", `expected 0.2.2-rc.5, got ${probed}`);
    const compat = dshCompatibility(probed, { source: "probe" });
    assert(compat.ok, `compatibility refused: ${compat.reason}`);
    return { dshVersion: probed };
  });

  await step("C1.03 start a user-owned external DSH (never managed)", async () => {
    fs.mkdirSync(externalHome, { recursive: true });
    externalHost = new DshHostProcess({});
    const launched = await externalHost.start({
      launcher,
      args: buildDshWebArgs({ profile: "web" }),
      dshHome: externalHome,
      timeoutMs: 120_000,
    });
    const unauth = await rawGet(`http://${new URL(launched.url).host}/`);
    assert(
      unauth.status === 401,
      `external DSH did not ask for authentication (HTTP ${unauth.status})`,
    );
    const redeemed = await redeemLaunchToken(launched.url);
    assert(redeemed.cookie.startsWith("dsh-auth-"), "external DSH did not mint a session cookie");
    return { port: launched.port, pid: launched.pid };
  });

  const instanceA = await step("C1.04 start window A's isolated managed instance", async () => {
    managerA = managerFor({
      storage: storageA,
      windowId: "window-a",
      secrets: secretsA,
      reaperGraceSeconds: 6,
    });
    const host = await managerA.ensureInstance();
    assert(host.started === true, "the instance was not started");
    const record = managerA.record;
    assert(record && record.owner === "odango-chan.skill-studio-dsh", "record has the wrong owner");
    assert(record.instanceDirectory, "record has no instance directory");
    assert(
      record.serviceCommandLine.includes(record.instanceDirectory),
      "record command line lacks the instance directory",
    );
    assert(record.dshHome.startsWith(storageA), "DSH_HOME is not inside this window's storage");
    const expectedHome = instanceLayout(storageA, record.instanceId).home;
    assert(record.dshHome === expectedHome, "DSH_HOME does not match the instance layout");
    const listener = await probeWindowsListener(record.port);
    assert(listener && !listener.probeFailed, "no listener probe answer");
    assert(listener.pid === record.pid, "the recorded PID is not the listening socket owner");
    const live = await probeWindowsProcess(record.pid);
    assert(live && !live.probeFailed, "the service process is not alive");
    assert(
      live.creationTime === record.processCreationTime,
      "creation time changed between probe and record",
    );
    // R2: an unbound window's real DSH cwd is the managed neutral directory (never
    // the user's home), verified against the actual process working directory.
    const expectedNeutral = path.join(
      instanceLayout(storageA, record.instanceId).directory,
      "workspace",
    );
    assert(
      record.workspaceCwdSource === "managed-neutral",
      `cwd source is ${record.workspaceCwdSource}`,
    );
    assert(
      sameDir(record.workspaceCwd, expectedNeutral),
      "the recorded cwd is not the managed neutral directory",
    );
    const actualCwd = await probeProcessCwd(record.pid);
    assert(actualCwd !== "", "could not read the DSH process working directory");
    assert(
      sameDir(actualCwd, expectedNeutral),
      `the real DSH cwd is not the managed neutral directory (${actualCwd})`,
    );
    return {
      instanceId: record.instanceId,
      port: record.port,
      servicePid: record.pid,
      dshHome: record.dshHome,
      workspaceCwdSource: record.workspaceCwdSource,
      actualCwdMatchesNeutral: true,
    };
  });

  const instanceB = await step("C1.05 start window B's isolated managed instance", async () => {
    managerB = managerFor({ storage: storageB, windowId: "window-b", secrets: secretsB });
    const host = await managerB.ensureInstance();
    assert(host.started === true, "window B did not start its own instance");
    const record = managerB.record;
    assert(record, "window B has no record");
    return {
      instanceId: record.instanceId,
      port: record.port,
      servicePid: record.pid,
      dshHome: record.dshHome,
    };
  });

  await step("C1.06 the two windows are fully isolated", async () => {
    assert(instanceA.instanceId !== instanceB.instanceId, "both windows share one instance id");
    assert(instanceA.port !== instanceB.port, "both windows share one port");
    assert(instanceA.servicePid !== instanceB.servicePid, "both windows share one process");
    assert(instanceA.dshHome !== instanceB.dshHome, "both windows share one DSH_HOME");
    assert(
      managerA.registry.list().length === 1,
      "window A registry must contain exactly its own record",
    );
    assert(
      managerB.registry.list().length === 1,
      "window B registry must contain exactly its own record",
    );
    const aLive = await probeWindowsProcess(instanceA.servicePid);
    const bLive = await probeWindowsProcess(instanceB.servicePid);
    assert(aLive && bLive, "starting the second instance killed the first");
    return { isolated: true };
  });

  await step("C1.07 the user-owned external DSH is untouched by managed instances", async () => {
    const authority = externalHost.launch ? new URL(externalHost.launch.url).host : null;
    assert(authority, "external launch authority is unknown");
    const unauth = await rawGet(`http://${authority}/`);
    assert(unauth.status === 401, `external DSH is no longer serving (HTTP ${unauth.status})`);
    // The user's own launch token still works after two managed instances booted.
    const launchUrl = externalHost.launch?.url;
    assert(launchUrl, "external launch URL is unknown");
    const redeemed = await redeemLaunchToken(launchUrl);
    assert(redeemed.cookie.startsWith("dsh-auth-"), "external DSH token no longer redeems");
    const externalPort = externalHost.launch ? externalHost.launch.port : null;
    const registryPorts = [...managerA.registry.list(), ...managerB.registry.list()].map(
      (record) => record.port,
    );
    assert(!registryPorts.includes(externalPort), "a managed registry adopted the external port");
    return { externalAuthority: authority, managedRegistries: registryPorts.length };
  });

  await step("C1.08 cross-process owner claim conflict blocks adoption (fail closed)", async () => {
    const holder = await holdClaimFromOtherProcess(
      managerA.registry.directory,
      instanceA.instanceId,
    );
    assert(holder.acquired, "the external holder did not acquire the claim");
    managerA2 = managerFor({
      storage: storageA,
      windowId: "window-a",
      secrets: secretsA,
      claimWaitMs: 2_000,
    });
    let blocked = false;
    try {
      await managerA2.adopt();
      blocked = true;
    } catch (error) {
      blocked = error instanceof InstanceUnverifiedError;
    }
    await holder.release();
    assert(blocked, "adoption was reported while another process owned the claim");
    const live = await probeWindowsProcess(instanceA.servicePid);
    assert(live, "the live instance was killed during the claim conflict");
    return { claimConflict: "blocked" };
  });

  await step(
    "C1.09 extension-host reload adopts the live instance and the reaper spares it",
    async () => {
      assert(managerA2, "window A manager is missing");
      await managerA.dispose();
      const dormant = managerA.registry.get(instanceA.instanceId);
      assert(dormant?.state === "dormant", "shutdown did not mark the record dormant");
      const adopted = await managerA2.adopt();
      assert(
        adopted.status === "adopted",
        `adoption failed: ${adopted.status} ${adopted.reason ?? ""}`,
      );
      assert(
        managerA2.record?.instanceId === instanceA.instanceId,
        "adoption picked another instance",
      );
      // The detached reaper was spawned with the short test grace in this run; the
      // adopted instance must still be alive after it had the chance to act.
      await new Promise((resolve) => setTimeout(resolve, 12_000));
      const live = await probeWindowsProcess(instanceA.servicePid);
      assert(live, "the detached reaper killed an adopted instance");
      const record = managerA2.registry.get(instanceA.instanceId);
      assert(record?.state === "running", `adopted record state is ${record?.state}`);
      return { adopted: instanceA.instanceId, reaperSpared: true };
    },
  );

  await step("C1.10 an unknown/incomplete identity is never stopped", async () => {
    assert(managerA2, "window A manager is missing");
    const record = managerA2.registry.get(instanceA.instanceId);
    assert(record, "the adopted record is missing");
    const forgedId = `forged-unknown-${Date.now().toString(36)}`;
    managerA2.registry.save({
      ...record,
      instanceId: forgedId,
      processCreationTime: null,
      pid: instanceA.servicePid,
      port: instanceA.port,
      instanceDirectory: record.instanceDirectory,
    });
    const result = await managerA2.stopRecord(managerA2.registry.get(forgedId), "stop-command");
    assert(
      result.action === "leave",
      `unknown identity was not left alone (action ${result.action})`,
    );
    const live = await probeWindowsProcess(instanceA.servicePid);
    assert(live, "the unknown-identity merge killed the live service");
    managerA2.registry.remove(forgedId);
    return { action: result.action, reason: result.reason };
  });

  await step(
    "C1.11 a recycled PID with a foreign listener is cleaned up without a kill",
    async () => {
      assert(managerA2, "window A manager is missing");
      sleeper = spawnSleeper();
      const sleeperFacts = await waitForValue(async () => {
        const facts = await probeWindowsProcess(sleeper.pid);
        return facts && !facts.probeFailed ? facts : null;
      }, 10_000);
      assert(sleeperFacts?.creationTime, "the sleeper process was not observable");
      const forgedId = `forged-recycled-${Date.now().toString(36)}`;
      managerA2.registry.save({
        ...managerA2.registry.get(instanceA.instanceId),
        instanceId: forgedId,
        pid: sleeper.pid,
        service: null,
        processCreationTime: "2000-01-01T00:00:00.0000000Z",
        executablePath: sleeperFacts.executablePath,
        serviceCommandLine: "node -e setTimeout",
        instanceDirectory: managerA2.instanceDirectory(instanceA.instanceId),
        port: externalHost.launch ? Number(new URL(externalHost.launch.url).port) : 1,
        authority: externalHost.launch ? new URL(externalHost.launch.url).host : "127.0.0.1:1",
      });
      const result = await managerA2.stopRecord(managerA2.registry.get(forgedId), "stop-command");
      assert(result.action === "cleanup", `expected cleanup-only, got ${result.action}`);
      assert(
        managerA2.registry.get(forgedId) === null,
        "the recycled-PID record was not cleaned up",
      );
      const sleeperAlive = await probeWindowsProcess(sleeper.pid);
      assert(sleeperAlive, "the recycled PID's new owner was killed");
      const externalAlive = await rawGet(`http://${new URL(externalHost.launch.url).host}/`);
      assert(externalAlive.status === 401, "the external DSH was killed");
      return { action: result.action, recycledPidOwnerAlive: true, externalAlive: true };
    },
  );

  await step(
    "C1.12 a successful kill request alone is not a stop; retry proves exit and cleans up (RV-01)",
    async () => {
      assert(managerA2, "window A manager is missing");
      // RV-01 regression on the real DSH service: the injected kill only *requests*
      // termination (returns ok) and does not touch the process. The service keeps
      // running, so a successful kill result must never be reported as stopped.
      let killMode = "noop";
      managerA3 = managerFor({
        storage: storageA,
        windowId: "window-a",
        secrets: secretsA,
        reaperGraceSeconds: 6,
        stopGoneTimeoutMs: 900,
        stopGonePollMs: 100,
        killProcess: async (pid) => {
          if (killMode === "noop") return { ok: true, exitCode: 0 };
          return await killProcessTree(pid);
        },
      });
      const adopted = await managerA3.adopt();
      assert(
        adopted.status === "adopted",
        `window A re-adoption failed: ${adopted.status} ${adopted.reason ?? ""}`,
      );
      const originalCreation = managerA3.record?.processCreationTime ?? null;

      const unconfirmed = await managerA3.stop("stop-command");
      assert(
        unconfirmed.action === "kill" &&
          unconfirmed.killed === true &&
          unconfirmed.cleaned === false &&
          unconfirmed.exitConfirmed === false,
        `kill-accepted-but-unconfirmed result: ${JSON.stringify(unconfirmed)}`,
      );
      const stillAlive = await probeWindowsProcess(instanceA.servicePid);
      assert(stillAlive, "the DSH service died although the kill was only a request");
      assert(
        managerA3.record?.instanceId === instanceA.instanceId,
        "the unconfirmed stop dropped the in-memory record",
      );
      assert(
        managerA3.registry.get(instanceA.instanceId) !== null,
        "the unconfirmed stop removed the persisted record",
      );
      const retainedTokens = [...secretsA.values.keys()].filter((key) =>
        key.includes(".launchToken"),
      );
      assert(retainedTokens.length === 1, "the unconfirmed stop dropped the launch token");

      // Restart must refuse: the old service may still be running, so starting a
      // second instance would be the silent duplicate this design forbids.
      let restartRefused = false;
      try {
        await managerA3.restart();
      } catch (error) {
        restartRefused = error instanceof InstanceUnverifiedError;
      }
      assert(restartRefused, "restart was allowed while the stop was unconfirmed");
      const aliveAfterRestart = await probeWindowsProcess(instanceA.servicePid);
      assert(
        aliveAfterRestart && aliveAfterRestart.creationTime === originalCreation,
        "the refused restart changed or killed the live service",
      );

      // A later retry with a real kill proves the exit and completes the cleanup.
      killMode = "real";
      const retry = await managerA3.stop("stop-command");
      assert(
        retry.exitConfirmed === true && retry.cleaned === true,
        `retry did not prove the stop: ${JSON.stringify(retry)}`,
      );
      const gone = await probeWindowsProcess(instanceA.servicePid);
      assert(gone === null, "the service process is still alive after a verified retry stop");
      assert(
        managerA3.registry.get(instanceA.instanceId) === null,
        "the record survived a verified stop",
      );
      const tokenKeys = [...secretsA.values.keys()].filter((key) => key.includes(".launchToken"));
      assert(tokenKeys.length === 0, "the launch token survived a verified stop");
      // The older adopted manager referenced the same record; its in-memory handle
      // must not be retried now that the instance was cleaned up by the retry.
      managerA2.record = null;
      managerA2.hostInfo = null;
      managerA2.ownsHost = false;
      return {
        unconfirmedKilled: true,
        recordAndTokenRetained: true,
        restartRefused: true,
        retryExitConfirmed: true,
        action: retry.action,
      };
    },
  );

  await step(
    "C1.13 window B is unaffected by window A's stop and stops independently",
    async () => {
      const bAlive = await probeWindowsProcess(instanceB.servicePid);
      if (!bAlive) {
        const diagnostics = await managerB.diagnostics();
        throw new Error(
          `window B's instance died before its stop: ${JSON.stringify(diagnostics.host)}`,
        );
      }
      const result = await managerB.stop("stop-command");
      // Stopping a host this process started first stops the launcher wrapper tree;
      // re-probing then legitimately reports the already-gone service as `cleanup`.
      const stopped =
        (result.action === "kill" || result.action === "cleanup") &&
        result.cleaned &&
        result.exitConfirmed === true;
      if (!stopped) {
        const diagnostics = await managerB.diagnostics();
        const reaperLogs = [];
        for (const directory of [managerB.registry.directory, managerA2.registry.directory]) {
          for (const file of fs
            .readdirSync(directory)
            .filter((name) => name.endsWith(".reaper.log"))) {
            reaperLogs.push({
              file: path.basename(file),
              tail: fs.readFileSync(path.join(directory, file), "utf8").slice(-1200),
            });
          }
        }
        throw new Error(
          `window B stop result: ${JSON.stringify(result)} host=${JSON.stringify(diagnostics.host)} reaperLogs=${JSON.stringify(reaperLogs)}`,
        );
      }
      const gone = await probeWindowsProcess(instanceB.servicePid);
      assert(gone === null, "window B's service survived its verified stop");
      return { killed: true };
    },
  );

  await step(
    "C1.15 a bound single root is the real DSH cwd and a restart applies the new active root",
    async () => {
      const workspaceOne = path.join(base, "workspace-one");
      const workspaceTwo = path.join(base, "workspace-two");
      fs.mkdirSync(workspaceOne, { recursive: true });
      fs.mkdirSync(workspaceTwo, { recursive: true });
      let activeRoot = workspaceOne;
      managerW = managerFor({
        storage: path.join(base, "window-w"),
        windowId: "window-w",
        secrets: new MemorySecrets(),
        getActiveWorkspaceRoot: () => activeRoot,
      });
      const first = await managerW.ensureInstance();
      const firstRecord = managerW.record;
      assert(first.started === true && firstRecord, "window W did not start");
      assert(
        firstRecord.workspaceCwdSource === "active-root",
        `cwd source is ${firstRecord.workspaceCwdSource}`,
      );
      assert(
        sameDir(firstRecord.workspaceCwd, workspaceOne),
        "the recorded cwd is not the bound active root",
      );
      const firstCwd = await probeProcessCwd(firstRecord.pid);
      assert(
        sameDir(firstCwd, workspaceOne),
        `the real DSH cwd is not the bound root (${firstCwd})`,
      );

      // The binding switched to another root while DSH was running. The process
      // cwd stays at its spawn value; the C3 WorkspaceSync moves the active
      // Session through DSH's native workingDirectory API. This lifecycle test
      // still verifies that an explicit restart applies the new root.
      activeRoot = workspaceTwo;
      assert(
        managerW.workspaceProcessCwdDiffers() === true,
        "the process-cwd difference was not reported",
      );
      assert(
        sameDir(managerW.record?.workspaceCwd, workspaceOne),
        "the running cwd changed without a restart",
      );

      await managerW.restart();
      const second = managerW.record;
      assert(
        second && second.instanceId !== firstRecord.instanceId,
        "restart did not start a new instance",
      );
      assert(
        second.workspaceCwdSource === "active-root",
        "the restarted cwd did not follow the new root",
      );
      assert(sameDir(second.workspaceCwd, workspaceTwo), "the restarted cwd is not the new root");
      const secondCwd = await probeProcessCwd(second.pid);
      assert(
        sameDir(secondCwd, workspaceTwo),
        `the restarted DSH cwd is not the new root (${secondCwd})`,
      );
      assert(
        managerW.workspaceProcessCwdDiffers() === false,
        "restart did not update the process cwd to the new root",
      );

      const stopped = await managerW.stop("stop-command");
      assert(stopped.exitConfirmed === true, `window W stop failed (${stopped.reason})`);
      return { followedRoot: true, restartAppliedNewRoot: true, realCwdVerified: true };
    },
  );

  await step("C1.14 the external DSH is stopped only through its own handle", async () => {
    assert(externalHost, "the external DSH was never started");
    const stopped = await externalHost.stop();
    assert(stopped.stopped === true, "the external handle did not report a stop");
    return { stopped: true };
  });
} finally {
  for (const cleanup of [
    async () => {
      if (managerA3) await managerA3.dispose().catch(() => {});
    },
    async () => {
      if (managerA2) await managerA2.dispose().catch(() => {});
    },
    async () => {
      if (managerA) await managerA.dispose().catch(() => {});
    },
    async () => {
      if (managerB) await managerB.dispose().catch(() => {});
    },
    async () => {
      if (managerW) await managerW.dispose().catch(() => {});
    },
    async () => {
      if (externalHost) await externalHost.stop().catch(() => {});
    },
    async () => {
      if (sleeper?.pid) {
        sleeper.kill();
      }
    },
  ]) {
    await cleanup();
  }
  fs.rmSync(base, { recursive: true, force: true });
  evidence.summary = summarizeEvidenceStatuses(results.map((entry) => entry.status));
  Object.assign(evidence, collectEvidenceMeta({ command: "pnpm run test:extension-lifecycle" }));
  evidence.steps = results.map((entry) => ({
    ...entry,
    ...(entry.detail !== undefined ? { detail: redactDeep(entry.detail) } : {}),
    ...(entry.error !== undefined ? { error: redactDeep(entry.error) } : {}),
  }));
  const evidenceDirectory = path.join(extensionPath, "evidence");
  fs.mkdirSync(evidenceDirectory, { recursive: true });
  fs.writeFileSync(
    path.join(evidenceDirectory, "instance-lifecycle.json"),
    `${JSON.stringify(evidence, null, 2)}\n`,
    "utf8",
  );
  console.log(`\nC1 lifecycle: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exitCode = 1;
}

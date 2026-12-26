import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

if (process.platform === "win32") {
  throw new Error("POSIX keeper acceptance must run on a POSIX platform");
}

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const keeper = path.join(root, "extensions/dsh-for-vscode/dist/src/shared-host/keeper.js");
if (!fs.existsSync(keeper)) throw new Error(`compiled POSIX keeper not found: ${keeper}`);

const temp = fs.mkdtempSync(path.join(os.tmpdir(), "ssn-shared-host-keeper-"));
const config = path.join(temp, "supervisor.json");
const supervisorScript = path.join(temp, "supervisor.cjs");
const childPidFile = path.join(temp, "descendant.pid");
const logFile = path.join(temp, "keeper.log");
fs.writeFileSync(config, JSON.stringify({ schema: 1 }), "utf8");
fs.writeFileSync(
  supervisorScript,
  `const fs=require("node:fs");const{spawn}=require("node:child_process");const child=spawn(process.execPath,["-e","setInterval(()=>{},1000)"],{stdio:"ignore"});fs.writeFileSync(${JSON.stringify(childPidFile)},String(child.pid));setInterval(()=>{},1000);`,
  "utf8",
);

function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error?.code === "EPERM";
  }
}

function waitFor(check, timeoutMs, label) {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const poll = () => {
      let value = false;
      try {
        value = check();
      } catch {}
      if (value) return resolve(value);
      if (Date.now() - started >= timeoutMs) return reject(new Error(`${label} timed out`));
      setTimeout(poll, 100);
    };
    poll();
  });
}

let keeperProcess;
let supervisorPid = 0;
let descendantPid = 0;
try {
  keeperProcess = spawn(process.execPath, [keeper, supervisorScript, config], {
    stdio: "ignore",
    env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
  });
  await waitFor(() => fs.existsSync(childPidFile), 10_000, "supervisor descendant spawn");
  descendantPid = Number(fs.readFileSync(childPidFile, "utf8"));
  const logDeadline = Date.now() + 10_000;
  while (Date.now() < logDeadline) {
    try {
      const log = fs.readFileSync(logFile, "utf8");
      const match = /armed pid=(\d+)/u.exec(log);
      if (match) {
        supervisorPid = Number(match[1]);
        break;
      }
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  if (!Number.isInteger(supervisorPid) || supervisorPid <= 0 || !alive(descendantPid)) {
    throw new Error("keeper did not arm a live supervisor process group and descendant");
  }

  process.kill(supervisorPid, "SIGKILL");
  await waitFor(() => !alive(descendantPid), 10_000, "POSIX process-group descendant cleanup");
  await waitFor(
    () => {
      try {
        return /supervisor-exit/u.test(fs.readFileSync(logFile, "utf8"));
      } catch {
        return false;
      }
    },
    5_000,
    "keeper supervisor-exit record",
  );

  const result = {
    status: "PASS",
    platform: `${process.platform}-${process.arch}`,
    supervisorKilled: true,
    descendantTerminatedByKeeper: !alive(descendantPid),
    keeperRecordedSupervisorExit: true,
  };
  process.stdout.write(`${JSON.stringify(result)}\n`);
} finally {
  if (Number.isInteger(supervisorPid) && supervisorPid > 0 && alive(supervisorPid)) {
    try {
      process.kill(supervisorPid, "SIGKILL");
    } catch {}
  }
  if (keeperProcess && keeperProcess.exitCode === null && keeperProcess.signalCode === null) {
    keeperProcess.kill("SIGTERM");
  }
  fs.rmSync(temp, { recursive: true, force: true });
}

/**
 * POSIX keeper for the shared-host supervisor.
 *
 * The supervisor is started in its own process group. This keeper stays alive as
 * a tiny guardian: if the supervisor disappears abruptly, the keeper terminates
 * the remaining group (the owned DSH descendants). It never starts a Host and
 * makes no lifecycle decision beyond that crash cleanup.
 */

import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const [, , supervisorScript, configFile] = process.argv;
if (supervisorScript === undefined || configFile === undefined) {
  process.stderr.write("usage: keeper <supervisorScript> <configFile>\n");
  process.exit(2);
}

const logFile = path.join(path.dirname(configFile), "keeper.log");
function log(message: string): void {
  try {
    fs.appendFileSync(
      logFile,
      `${new Date().toISOString()} sharedHost.keeper ${message}\n`,
      "utf8",
    );
  } catch {}
}

const child = spawn(process.execPath, [supervisorScript], {
  detached: true,
  stdio: "ignore",
  env: {
    ...process.env,
    ELECTRON_RUN_AS_NODE: "1",
    SSN_SHARED_HOST_CONFIG: configFile,
  },
});
log(`armed pid=${child.pid ?? null}`);

child.on("error", (error) => {
  log(`spawn-error ${String(error)}`);
  process.exitCode = 1;
});

child.on("exit", (code, signal) => {
  log(`supervisor-exit code=${code ?? "null"} signal=${signal ?? "null"}`);
  if (typeof child.pid === "number" && child.pid > 0) {
    try {
      process.kill(-child.pid, "SIGKILL");
    } catch {
      // The whole group may already be gone after a normal supervisor exit.
    }
  }
});

/**
 * Detached reaper: the process that stops a dormant instance after VS Code has
 * shut down, unless a reloaded extension host adopts the instance first.
 *
 * VS Code exposes no "window is closing" event and the extension cannot tell a
 * window close from an extension-host reload, so shutdown marks the record
 * `dormant` and starts this detached Node reaper. Adoption rewrites the
 * record to `running` under the same per-instance claim before the reaper may act;
 * a real window close leaves it `dormant` and the reaper stops the identity-verified
 * service. Shared Host shutdown uses lease expiry in the supervisor.
 */

import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { LogSink, Platform } from "./contracts.js";
import { REAPER_CLAIM_WAIT_SECONDS, REAPER_GRACE_SECONDS } from "./contracts.js";

export interface SpawnReaperOptions {
  registryDirectory: string;
  instanceId: string;
  script?: string;
  graceSeconds?: number;
  claimWaitSeconds?: number;
  log?: LogSink;
  spawnProcess?: typeof spawn;
  platform?: Platform;
}

/**
 * Spawn the detached reaper for one dormant record.
 *
 * Detached reapers log next to the record so a real window-close shutdown can be
 * audited (the detached process has no console). The log is never consulted for a
 * decision.
 */
export function spawnReaper(options: SpawnReaperOptions): {
  spawned: boolean;
  pid: number | null;
  reason?: string;
} {
  const log = options.log ?? (() => {});
  const platform = options.platform ?? process.platform;
  if (platform !== "win32") {
    // The detached reaper is Windows-only; the janitor handles stale records on
    // later activations of a non-Windows host.
    log("instance.reaper.skipped", { reason: "non-windows" });
    return { spawned: false, pid: null, reason: "non-windows" };
  }
  try {
    const script = options.script ?? path.join(__dirname, "reaper-worker.js");
    if (!fs.existsSync(script)) {
      log("instance.reaper.missing-script", {});
      return { spawned: false, pid: null, reason: "missing-script" };
    }
    fs.mkdirSync(options.registryDirectory, { recursive: true });
    const reaperLog = path.join(options.registryDirectory, `${options.instanceId}.reaper.log`);
    const args = [
      script,
      options.registryDirectory,
      options.instanceId,
      String(options.graceSeconds ?? REAPER_GRACE_SECONDS),
      String(options.claimWaitSeconds ?? REAPER_CLAIM_WAIT_SECONDS),
    ];
    const spawnProcess = options.spawnProcess ?? spawn;
    const child = spawnProcess(process.execPath, args, {
      detached: true,
      stdio: "ignore",
      windowsHide: true,
      shell: false,
      env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
    });
    child.once("error", (error) => log("instance.reaper-failed", { error: String(error) }));
    child.unref();
    log("instance.reaper-spawned", {
      instanceId: options.instanceId,
      pid: child.pid ?? null,
      graceSeconds: options.graceSeconds ?? REAPER_GRACE_SECONDS,
      claimWaitSeconds: options.claimWaitSeconds ?? REAPER_CLAIM_WAIT_SECONDS,
      reaperLog,
    });
    return { spawned: true, pid: child.pid ?? null };
  } catch (error) {
    log("instance.reaper-failed", { error: String(error) });
    return { spawned: false, pid: null, reason: "spawn-failed" };
  }
}

/**
 * Detached reaper: the process that stops a dormant instance after VS Code has
 * shut down, unless a reloaded extension host adopts the instance first.
 *
 * VS Code exposes no "window is closing" event and the extension cannot tell a
 * window close from an extension-host reload, so shutdown marks the record
 * `dormant` and starts this detached PowerShell reaper. Adoption rewrites the
 * record to `running` under the same per-instance claim before the reaper may act;
 * a real window close leaves it `dormant` and the reaper stops the identity-verified
 * service (`resources/reap-instance.ps1`).
 */

import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { LogSink, Platform } from "./contracts.js";
import { REAPER_CLAIM_WAIT_SECONDS, REAPER_GRACE_SECONDS } from "./contracts.js";

export interface SpawnReaperOptions {
  registryDirectory: string;
  recordFile: string;
  instanceId: string;
  extensionResourcePath: (name: string) => string;
  graceSeconds?: number;
  claimWaitSeconds?: number;
  log?: LogSink;
  spawnProcess?: typeof spawn;
  platform?: Platform;
  /** Test-only observability barrier forwarded to the reaper script. */
  testClaimBarrier?: string;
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
    const script = options.extensionResourcePath("reap-instance.ps1");
    if (!fs.existsSync(script)) {
      log("instance.reaper.missing-script", {});
      return { spawned: false, pid: null, reason: "missing-script" };
    }
    fs.mkdirSync(options.registryDirectory, { recursive: true });
    const reaperLog = path.join(options.registryDirectory, `${options.instanceId}.reaper.log`);
    const args = [
      "-NoProfile",
      "-NonInteractive",
      "-ExecutionPolicy",
      "Bypass",
      "-File",
      script,
      "-RecordFile",
      options.recordFile,
      "-WaitSeconds",
      String(options.graceSeconds ?? REAPER_GRACE_SECONDS),
      "-ClaimWaitSeconds",
      String(options.claimWaitSeconds ?? REAPER_CLAIM_WAIT_SECONDS),
      "-LogFile",
      reaperLog,
    ];
    if (options.testClaimBarrier) args.push("-TestClaimBarrier", options.testClaimBarrier);
    const spawnProcess = options.spawnProcess ?? spawn;
    const child = spawnProcess("powershell.exe", args, {
      detached: true,
      stdio: "ignore",
      windowsHide: true,
    });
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

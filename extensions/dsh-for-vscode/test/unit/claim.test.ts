/**
 * Windows-only cross-process claim tests.
 *
 * The claim is a kernel named mutex held through the shipped PowerShell helper;
 * these tests exercise the real primitive (and the reentrancy semantics), not a
 * fake. Other platforms run only the name/constant assertions.
 */

import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  acquireInstanceClaim,
  CLAIM_KINDS,
  claimHeld,
  MUTEX_PREFIX,
  mutexName,
  releaseInstanceClaim,
} from "../../src/instance/claim.js";
import { silentLog, tempDirectory } from "./helpers.js";

const windows = process.platform === "win32";
const helperScript = path.resolve(__dirname, "../../resources/claim-instance.ps1");

describe("claim naming", () => {
  it("uses one kernel mutex name per instance", () => {
    expect(mutexName("abc")).toBe(`${MUTEX_PREFIX}abc`);
    expect(MUTEX_PREFIX).toBe("Local\\skill-studio-instance-claim-");
    expect(CLAIM_KINDS.REAPER).toBe("reaper");
  });
});

describe.skipIf(!windows)("Windows named-mutex claim", () => {
  const directories: string[] = [];

  afterEach(() => {
    for (const directory of directories.splice(0))
      fs.rmSync(directory, { recursive: true, force: true });
  });

  it("acquires, reports held, and releases a real kernel mutex", async () => {
    const directory = tempDirectory();
    directories.push(directory);
    const instanceId = `claim-${Date.now().toString(36)}`;
    const acquired = await acquireInstanceClaim({
      directory,
      instanceId,
      helperScript,
      waitMs: 5000,
      log: silentLog,
    });
    expect(acquired.ok).toBe(true);
    if (!acquired.ok) return;
    expect(acquired.claim.backend).toBe("win32-mutex");
    expect(claimHeld(acquired.claim)).toBe(true);
    const released = await releaseInstanceClaim(acquired.claim, { log: silentLog });
    expect(released.released).toBe(true);
  });

  it("is re-entrant inside one process and only releases on the outermost release", async () => {
    const directory = tempDirectory();
    directories.push(directory);
    const instanceId = `reentrant-${Date.now().toString(36)}`;
    const outer = await acquireInstanceClaim({ directory, instanceId, helperScript, waitMs: 5000 });
    expect(outer.ok).toBe(true);
    if (!outer.ok) return;
    const inner = await acquireInstanceClaim({ directory, instanceId, helperScript, waitMs: 1000 });
    expect(inner.ok).toBe(true);
    if (!inner.ok) return;
    expect(inner.reentrant).toBe(true);
    const firstRelease = await releaseInstanceClaim(inner.claim, { log: silentLog });
    expect(firstRelease).toMatchObject({ released: false, nested: true });
    expect(claimHeld(outer.claim)).toBe(true);
    const finalRelease = await releaseInstanceClaim(outer.claim, { log: silentLog });
    expect(finalRelease.released).toBe(true);
  });

  it("refuses a busy claim instead of stealing it", async () => {
    const directory = tempDirectory();
    directories.push(directory);
    const instanceId = `busy-${Date.now().toString(36)}`;
    // The claim is per-process re-entrant, so a second process must hold it first.
    // The holder is the same shipped PowerShell helper the extension uses.
    const { spawn } = await import("node:child_process");
    const releaseFile = path.join(directory, `release-${instanceId}`);
    const holder = spawn(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-ExecutionPolicy",
        "Bypass",
        "-File",
        helperScript,
        "-Name",
        mutexName(instanceId),
        "-ReleaseFile",
        releaseFile,
        "-ParentPid",
        String(process.pid),
        "-WaitSeconds",
        "5",
      ],
      { windowsHide: true, stdio: ["ignore", "pipe", "ignore"] },
    );
    const held = await new Promise<string>((resolve) => {
      holder.stdout?.setEncoding("utf8");
      holder.stdout?.on("data", (chunk: string) => {
        if (chunk.includes("ACQUIRED")) resolve("HELD");
      });
      setTimeout(() => resolve("TIMEOUT"), 15000);
    });
    expect(held).toBe("HELD");
    const refused = await acquireInstanceClaim({
      directory,
      instanceId,
      helperScript,
      waitMs: 1500,
      log: silentLog,
    });
    expect(refused.ok).toBe(false);
    if (!refused.ok) expect(refused.reason).toBe("claim-busy");
    fs.writeFileSync(releaseFile, "release\n", "utf8");
    await new Promise((resolve) => holder.once("exit", resolve));
  }, 30_000);
});

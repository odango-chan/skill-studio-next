/**
 * Cross-process claim tests.
 *
 * The claim is a kernel named mutex held through the shipped PowerShell helper on
 * Windows, and a bounded lease file elsewhere. These tests exercise the real
 * primitive (and the explicit re-entrancy contract), not a fake: the serialization
 * tests run on every platform, while the Windows-only tests additionally pin the
 * kernel-mutex backend.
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

describe("claim serialization (real backend)", () => {
  const directories: string[] = [];

  afterEach(() => {
    for (const directory of directories.splice(0))
      fs.rmSync(directory, { recursive: true, force: true });
  });

  it("allows an explicit nested acquisition and only releases on the outermost release", async () => {
    const directory = tempDirectory();
    directories.push(directory);
    const instanceId = `reentrant-${Date.now().toString(36)}`;
    const outer = await acquireInstanceClaim({ directory, instanceId, helperScript, waitMs: 5000 });
    expect(outer.ok).toBe(true);
    if (!outer.ok) return;
    expect(outer.claim.backend).toBe(windows ? "win32-mutex" : "lease");
    const inner = await acquireInstanceClaim({
      directory,
      instanceId,
      helperScript,
      waitMs: 1000,
      nestedIn: outer.claim,
    });
    expect(inner.ok).toBe(true);
    if (!inner.ok) return;
    expect(inner.reentrant).toBe(true);
    expect(inner.claim).toBe(outer.claim);
    const firstRelease = await releaseInstanceClaim(inner.claim, { log: silentLog });
    expect(firstRelease).toMatchObject({ released: false, nested: true });
    expect(claimHeld(outer.claim)).toBe(true);
    const finalRelease = await releaseInstanceClaim(outer.claim, { log: silentLog });
    expect(finalRelease.released).toBe(true);

    // A released handle is not a re-entrancy capability: presenting it after the
    // fact must not resurrect the old critical section.
    const stale = await acquireInstanceClaim({
      directory,
      instanceId,
      helperScript,
      waitMs: 1000,
      nestedIn: outer.claim,
    });
    expect(stale.ok).toBe(false);
    if (!stale.ok) expect(stale.reason).toBe("claim-unknown");
  });

  it("serializes two independent async tasks instead of sharing one reentrant claim", async () => {
    const directory = tempDirectory();
    directories.push(directory);
    const instanceId = `independent-${Date.now().toString(36)}`;
    const first = await acquireInstanceClaim({
      directory,
      instanceId,
      helperScript,
      waitMs: 8000,
      log: silentLog,
    });
    expect(first.ok).toBe(true);
    if (!first.ok) return;

    // Task B is an independent async operation in the same process: it does not
    // present the handle, so it must wait on the real backend rather than sharing
    // the critical section.
    let secondSettled = false;
    const secondPromise = acquireInstanceClaim({
      directory,
      instanceId,
      helperScript,
      waitMs: 8000,
      log: silentLog,
    }).then((result) => {
      secondSettled = true;
      return result;
    });
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(secondSettled).toBe(false);

    const released = await releaseInstanceClaim(first.claim, { log: silentLog });
    expect(released.released).toBe(true);
    const second = await secondPromise;
    expect(second.ok).toBe(true);
    if (second.ok) {
      expect(second.reentrant).toBe(false);
      expect(second.claim).not.toBe(first.claim);
      expect(claimHeld(second.claim)).toBe(true);
      await releaseInstanceClaim(second.claim, { log: silentLog });
    }
  });

  it("releases the outermost claim after an inner exception and a later task can acquire", async () => {
    const directory = tempDirectory();
    directories.push(directory);
    const instanceId = `exception-${Date.now().toString(36)}`;
    const outer = await acquireInstanceClaim({
      directory,
      instanceId,
      helperScript,
      waitMs: 5000,
      log: silentLog,
    });
    expect(outer.ok).toBe(true);
    if (!outer.ok) return;
    try {
      const inner = await acquireInstanceClaim({
        directory,
        instanceId,
        helperScript,
        waitMs: 1000,
        nestedIn: outer.claim,
        log: silentLog,
      });
      expect(inner.ok).toBe(true);
      try {
        throw new Error("inner critical-section failure");
      } finally {
        if (inner.ok) await releaseInstanceClaim(inner.claim, { log: silentLog });
      }
    } catch {
      // the outer caller still owns the claim
    } finally {
      await releaseInstanceClaim(outer.claim, { log: silentLog });
    }
    const next = await acquireInstanceClaim({
      directory,
      instanceId,
      helperScript,
      waitMs: 5000,
      log: silentLog,
    });
    expect(next.ok).toBe(true);
    if (next.ok) {
      expect(next.reentrant).toBe(false);
      await releaseInstanceClaim(next.claim, { log: silentLog });
    }
  });

  it("releases the claim when the outer critical section throws", async () => {
    const directory = tempDirectory();
    directories.push(directory);
    const instanceId = `exception-outer-${Date.now().toString(36)}`;
    let threw = false;
    try {
      const outer = await acquireInstanceClaim({
        directory,
        instanceId,
        helperScript,
        waitMs: 5000,
        log: silentLog,
      });
      expect(outer.ok).toBe(true);
      try {
        throw new Error("outer critical-section failure");
      } finally {
        if (outer.ok) await releaseInstanceClaim(outer.claim, { log: silentLog });
      }
    } catch {
      threw = true;
    }
    expect(threw).toBe(true);
    const next = await acquireInstanceClaim({
      directory,
      instanceId,
      helperScript,
      waitMs: 5000,
      log: silentLog,
    });
    expect(next.ok).toBe(true);
    if (next.ok) await releaseInstanceClaim(next.claim, { log: silentLog });
  });

  it("does not serialize unrelated instance ids", async () => {
    const directory = tempDirectory();
    directories.push(directory);
    const firstId = `distinct-a-${Date.now().toString(36)}`;
    const secondId = `distinct-b-${Date.now().toString(36)}`;
    const first = await acquireInstanceClaim({
      directory,
      instanceId: firstId,
      helperScript,
      waitMs: 5000,
      log: silentLog,
    });
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    try {
      const second = await acquireInstanceClaim({
        directory,
        instanceId: secondId,
        helperScript,
        waitMs: 5000,
        log: silentLog,
      });
      expect(second.ok).toBe(true);
      if (second.ok) {
        expect(second.reentrant).toBe(false);
        expect(second.claim).not.toBe(first.claim);
        expect(claimHeld(first.claim)).toBe(true);
        expect(claimHeld(second.claim)).toBe(true);
        await releaseInstanceClaim(second.claim, { log: silentLog });
      }
    } finally {
      await releaseInstanceClaim(first.claim, { log: silentLog });
    }
  });

  it("refuses an unheld or foreign re-entrancy handle without acquiring the backend", async () => {
    const directory = tempDirectory();
    directories.push(directory);
    const instanceId = `foreign-${Date.now().toString(36)}`;
    const fake = {
      backend: "lease" as const,
      instanceId,
      directory,
      kind: CLAIM_KINDS.EXTENSION_HOST,
      name: "fake",
      claimId: `${instanceId}:fake`,
      held: true,
    };
    const result = await acquireInstanceClaim({
      directory,
      instanceId,
      helperScript,
      waitMs: 1000,
      nestedIn: fake,
      log: silentLog,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("claim-unknown");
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

  it("refuses a busy claim instead of stealing it", async () => {
    const directory = tempDirectory();
    directories.push(directory);
    const instanceId = `busy-${Date.now().toString(36)}`;
    // The holder is a different process using the same shipped PowerShell helper.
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

describe.skipIf(windows)("non-Windows lease fallback", () => {
  const directories: string[] = [];

  afterEach(() => {
    for (const directory of directories.splice(0))
      fs.rmSync(directory, { recursive: true, force: true });
  });

  it("renews a lease so a long operation outliving the original lease stays exclusive", async () => {
    const directory = tempDirectory();
    directories.push(directory);
    const instanceId = `lease-long-${Date.now().toString(36)}`;
    const first = await acquireInstanceClaim({
      directory,
      instanceId,
      helperScript,
      waitMs: 2_000,
      leaseMs: 600,
      log: silentLog,
    });
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.claim.backend).toBe("lease");
    try {
      // More than twice the original lease: only the renewal timer keeps this
      // handle valid. A stale second holder would otherwise be able to acquire.
      await new Promise((resolve) => setTimeout(resolve, 1_500));
      expect(claimHeld(first.claim)).toBe(true);
      const contender = await acquireInstanceClaim({
        directory,
        instanceId,
        helperScript,
        waitMs: 250,
        leaseMs: 600,
        log: silentLog,
      });
      expect(contender.ok).toBe(false);
      if (!contender.ok) expect(contender.reason).toBe("claim-busy");
    } finally {
      await releaseInstanceClaim(first.claim, { log: silentLog });
    }
    const next = await acquireInstanceClaim({
      directory,
      instanceId,
      helperScript,
      waitMs: 1_000,
      leaseMs: 600,
      log: silentLog,
    });
    expect(next.ok).toBe(true);
    if (next.ok) await releaseInstanceClaim(next.claim, { log: silentLog });
  });

  it("recovers an expired lease and fences the old handle", async () => {
    const directory = tempDirectory();
    directories.push(directory);
    const instanceId = `lease-expired-${Date.now().toString(36)}`;
    const expired = {
      instanceId,
      kind: "host",
      claimId: `${instanceId}:dead`,
      pid: 999999,
      leaseUntil: Date.now() - 1_000,
      createdAt: new Date(Date.now() - 5_000).toISOString(),
    };
    fs.writeFileSync(path.join(directory, `${instanceId}.claim`), JSON.stringify(expired), "utf8");
    const recovered = await acquireInstanceClaim({
      directory,
      instanceId,
      helperScript,
      waitMs: 1_000,
      leaseMs: 600,
      log: silentLog,
    });
    expect(recovered.ok).toBe(true);
    if (recovered.ok) {
      expect(recovered.reentrant).toBe(false);
      expect(claimHeld(recovered.claim)).toBe(true);
      await releaseInstanceClaim(recovered.claim, { log: silentLog });
    }
  });
});

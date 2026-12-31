/**
 * Round 2 RR2-F3: deterministic Linux lease ownership-transfer interleavings.
 *
 * These tests run the real non-Windows lease backend and pause exactly between
 * the read, quarantine and commit steps with injectable hooks. They never sleep
 * to create a race.
 */

import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { InstanceClaim } from "../../src/instance/claim.js";
import {
  acquireInstanceClaim,
  claimHeld,
  releaseInstanceClaim,
  renewInstanceClaim,
} from "../../src/instance/claim.js";
import { silentLog, tempDirectory } from "./helpers.js";

interface Deferred<T = void> {
  promise: Promise<T>;
  resolve: (value: T | PromiseLike<T>) => void;
  reject: (reason?: unknown) => void;
}

function deferred<T = void>(): Deferred<T> {
  let resolve!: Deferred<T>["resolve"];
  let reject!: Deferred<T>["reject"];
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function expireLease(claim: InstanceClaim): void {
  if (claim.renewTimer) clearInterval(claim.renewTimer);
  claim.renewTimer = undefined;
  const ownerFile = claim.ownerFile;
  if (!ownerFile) throw new Error("the lease claim has no owner file");
  fs.writeFileSync(
    ownerFile,
    JSON.stringify({
      instanceId: claim.instanceId,
      kind: claim.kind,
      claimId: claim.claimId,
      pid: process.pid,
      leaseUntil: Date.now() - 1_000,
      createdAt: new Date(Date.now() - 5_000).toISOString(),
    }),
    "utf8",
  );
}

const windows = process.platform === "win32";

describe.skipIf(windows)("Round 2 Linux lease ownership transfer (RR2-F3)", () => {
  const directories: string[] = [];

  afterEach(() => {
    for (const directory of directories.splice(0)) {
      fs.rmSync(directory, { recursive: true, force: true });
    }
  });

  async function acquireA(leaseMs = 600): Promise<{ directory: string; claim: InstanceClaim }> {
    const directory = tempDirectory("ssn-r2-lease-");
    directories.push(directory);
    const instanceId = `lease-r2-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
    const acquired = await acquireInstanceClaim({
      directory,
      instanceId,
      waitMs: 5_000,
      leaseMs,
      log: silentLog,
    });
    expect(acquired.ok).toBe(true);
    if (!acquired.ok) throw new Error("fixture failed to acquire the lease");
    return { directory, claim: acquired.claim };
  }

  it("R2-LEASE-A: Renew vs Takeover leaves exactly A valid and fences B off", async () => {
    const { directory, claim: a } = await acquireA(10_000);
    const instanceId = a.instanceId;
    expireLease(a);
    const paused = deferred();
    const release = deferred();
    const bPromise = acquireInstanceClaim({
      directory,
      instanceId,
      waitMs: 700,
      pollMs: 20,
      leaseMs: 10_000,
      log: silentLog,
      leaseHooks: {
        beforeTakeoverQuarantine: async () => {
          paused.resolve();
          await release.promise;
        },
      },
    });
    await paused.promise;
    // A renews while B is paused after judging the old lease expired.
    expect(await renewInstanceClaim(a, { log: silentLog })).toBe(true);
    expect(claimHeld(a)).toBe(true);
    release.resolve();
    const b = await bPromise;
    expect(b.ok).toBe(false);
    if (!b.ok) expect(b.reason).toBe("claim-busy");
    expect(claimHeld(a)).toBe(true);
    const canonical = JSON.parse(fs.readFileSync(a.file as string, "utf8")) as {
      claimId?: string;
    };
    expect(canonical.claimId).toBe(a.claimId);
    await releaseInstanceClaim(a, { log: silentLog });
  });

  it("R2-LEASE-B: Takeover vs Renew does not delete or replace a renewed lease", async () => {
    const { directory, claim: a } = await acquireA(10_000);
    const instanceId = a.instanceId;
    expireLease(a);
    const paused = deferred();
    const release = deferred();
    const bPromise = acquireInstanceClaim({
      directory,
      instanceId,
      waitMs: 700,
      pollMs: 20,
      leaseMs: 10_000,
      log: silentLog,
      leaseHooks: {
        afterTakeoverQuarantine: async () => {
          paused.resolve();
          await release.promise;
        },
      },
    });
    await paused.promise;
    // B has moved the canonical name into its private quarantine. A renews and
    // re-links itself into the canonical name while B is still deciding.
    expect(await renewInstanceClaim(a, { log: silentLog })).toBe(true);
    expect(claimHeld(a)).toBe(true);
    release.resolve();
    const b = await bPromise;
    expect(b.ok).toBe(false);
    if (!b.ok) expect(b.reason).toBe("claim-busy");
    // B must not have deleted the valid renewal; A still owns the canonical name.
    expect(claimHeld(a)).toBe(true);
    const canonical = JSON.parse(fs.readFileSync(a.file as string, "utf8")) as {
      claimId?: string;
    };
    expect(canonical.claimId).toBe(a.claimId);
    await releaseInstanceClaim(a, { log: silentLog });
  });

  it("R2-LEASE-C: an old handle Release cannot delete a newer owner's lease", async () => {
    const { directory, claim: a } = await acquireA();
    const instanceId = a.instanceId;
    expireLease(a);
    const paused = deferred();
    const release = deferred();
    const releasePromise = releaseInstanceClaim(a, {
      log: silentLog,
      leaseHooks: {
        beforeReleaseQuarantine: async () => {
          paused.resolve();
          await release.promise;
        },
      },
    });
    await paused.promise;
    // B takes over the expired lease while A's old release is paused.
    const b = await acquireInstanceClaim({
      directory,
      instanceId,
      waitMs: 5_000,
      leaseMs: 10_000,
      log: silentLog,
    });
    expect(b.ok).toBe(true);
    if (!b.ok) return;
    expect(claimHeld(b.claim)).toBe(true);
    release.resolve();
    await releasePromise;
    // A's release quarantined and restored B's canonical lease; B still owns it.
    expect(claimHeld(b.claim)).toBe(true);
    expect(claimHeld(a)).toBe(false);
    const canonical = JSON.parse(fs.readFileSync(b.claim.file as string, "utf8")) as {
      claimId?: string;
    };
    expect(canonical.claimId).toBe(b.claim.claimId);
    expect(a.file).toBeDefined();
    expect(path.dirname(b.claim.file as string)).toBe(directory);
    await releaseInstanceClaim(b.claim, { log: silentLog });
  });
});

// Legacy per-instance shutdown only. Keep the detached worker on the same
// registry, mutex and verified-stop policy as the Extension Host. Never pass
// a token, an executable name or a kill target through the command line.
import fs from "node:fs";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { acquireInstanceClaim, CLAIM_KINDS, claimHeld, releaseInstanceClaim } from "./claim.js";
import { INSTANCE_STATE, OWNER_ID, RECORD_SCHEMA } from "./contracts.js";
import { identityProvesProcessGone, stopVerified } from "./identity.js";
import { windowsHostPath } from "./probes.js";
import { InstanceRegistry } from "./registry.js";

export async function reapDormant(
  directory: string,
  instanceId: string,
  grace: number,
  wait: number,
): Promise<void> {
  if (!/^[a-zA-Z0-9_-]+$/u.test(instanceId)) throw new Error("invalid instance id");
  if (![grace, wait].every((n) => Number.isFinite(n) && n >= 0 && n <= 2_147_483)) {
    throw new Error("invalid reaper timeout");
  }
  const log = (event: string) => {
    try {
      const file = path.join(directory, `${instanceId}.reaper.log`);
      fs.appendFileSync(file, `${new Date().toISOString()} ${event}\n`);
    } catch {}
  };
  await delay(grace * 1000);
  const registry = new InstanceRegistry({ directory });
  const held = await acquireInstanceClaim({
    directory,
    instanceId,
    kind: CLAIM_KINDS.REAPER,
    helperScript: windowsHostPath,
    waitMs: wait * 1000,
  });
  if (!held.ok) return log(held.reason);
  try {
    // A reloaded window may have adopted this instance during the grace period.
    // Only a fresh read under the claim can authorize a stop.
    const record = registry.get(instanceId);
    if (
      !record ||
      record.instanceId !== instanceId ||
      record.owner !== OWNER_ID ||
      record.schema !== RECORD_SCHEMA ||
      record.state !== INSTANCE_STATE.DORMANT
    ) {
      return log("skip-changed-or-unreadable");
    }
    const age = Date.now() - Date.parse(record.heartbeatAt);
    if (!Number.isFinite(age) || age < grace * 1000) return log("skip-fresh");
    const result = await stopVerified(record, {
      requireFullIdentity: true,
      assertClaim: () => claimHeld(held.claim),
      goneTimeoutMs: 10_000,
      gonePollMs: 250,
    });
    if (!claimHeld(held.claim)) return log("claim-lost");
    // The worker cannot read SecretStorage. Leave a tombstone for the next
    // activation to revalidate before deleting the record and launch token.
    const now = new Date().toISOString();
    if (result.exitConfirmed || identityProvesProcessGone(result)) {
      registry.save({
        ...record,
        state: INSTANCE_STATE.STOPPED,
        stoppedAt: now,
        stopVerifiedAt: now,
        stopProof: { reason: result.reason },
      });
      return log("stopped-proven-gone");
    }
    registry.save({
      ...record,
      state: INSTANCE_STATE.CLEANUP_PENDING,
      cleanupAt: now,
      cleanupReason: result.reason,
    });
    log("cleanup-pending");
  } finally {
    await releaseInstanceClaim(held.claim);
  }
}

if (require.main === module) {
  const [directory, instanceId, grace, wait] = process.argv.slice(2);
  if (process.platform !== "win32" || !directory || !instanceId) {
    process.exitCode = 1;
  } else {
    reapDormant(directory, instanceId, Number(grace), Number(wait)).catch(() => {
      process.exitCode = 1;
    });
  }
}

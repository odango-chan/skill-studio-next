#!/usr/bin/env node
/**
 * Windows real-DSH transport POC: one pinned DSH Host, two isolated LocalAdapters.
 *
 * Uses a disposable DSH_HOME and DSH's native one-shot launch-token handshake.
 * No user DSH_HOME, credentials, model configuration, or existing Sessions are read.
 * This tests concurrent authenticated entry requests, not prompt execution or
 * Session-level isolation; those remain later Shared Host POC gates.
 */

import { randomBytes, randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  MANAGED_PROFILE,
  MANAGED_PROFILE_TEMPLATE,
} from "../../extensions/dsh-for-vscode/dist/src/instance/contracts.js";
import {
  buildDshWebArgs,
  DshHostProcess,
} from "../../extensions/dsh-for-vscode/dist/src/instance/launcher.js";
import { authenticateWithLaunchUrl } from "../../extensions/dsh-for-vscode/dist/src/transport/dsh-auth.js";
import { startLocalAdapter } from "../../extensions/dsh-for-vscode/dist/src/transport/local-adapter.js";

const launcher = process.env.SSN_DSH_LAUNCHER || "";
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function main() {
  if (process.platform !== "win32") {
    throw new Error("The real shared-upstream transport POC is Windows-only.");
  }
  if (!launcher || !fs.existsSync(launcher)) {
    throw new Error("SSN_DSH_LAUNCHER must point to the pinned DSH CLI.");
  }

  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ssn-shared-host-transport-"));
  const dshHome = path.join(tempRoot, "dsh-home");
  fs.mkdirSync(dshHome, { recursive: true });

  const host = new DshHostProcess({
    platform: process.platform,
    env: { ...process.env, DSH_HOME: dshHome },
    log: (event) => {
      // Deliberately omit event payloads: launch URLs and process arguments may
      // contain credentials or machine-specific paths.
      if (event === "dshHost.launched") process.stdout.write("Real DSH Host launched.\n");
    },
  });
  let adapterA = null;
  let adapterB = null;
  let keepTemp = false;
  const startedAt = Date.now();

  try {
    const launched = await host.start({
      launcher: { command: launcher, args: [], label: "pinned-dsh-cli" },
      args: buildDshWebArgs({
        profile: MANAGED_PROFILE,
        fromDefaultProfile: MANAGED_PROFILE_TEMPLATE,
      }),
      timeoutMs: 120_000,
      dshHome,
      instanceId: randomUUID(),
      instanceDirectory: tempRoot,
      cwd: repoRoot,
    });

    // Redeem DSH's one-shot launch token exactly once. The resulting native
    // browser-session cookie is then shared only inside this disposable test.
    const authenticated = await authenticateWithLaunchUrl(launched.url, {
      timeoutMs: 10_000,
      retries: 12,
    });
    assert(authenticated.authority === `127.0.0.1:${launched.port}`, "DSH auth authority mismatch");

    const commonHost = {
      authority: authenticated.authority,
      port: authenticated.port,
      cookie: authenticated.cookie,
      source: authenticated.source,
    };
    adapterA = await startLocalAdapter({
      host: commonHost,
      token: randomBytes(12).toString("hex"),
      log: () => {},
    });
    adapterB = await startLocalAdapter({
      host: commonHost,
      token: randomBytes(12).toString("hex"),
      log: () => {},
    });

    assert(
      adapterA.origin !== adapterB.origin,
      "window adapters must have distinct browser origins",
    );
    assert(
      adapterA.secret !== adapterB.secret,
      "window adapters must have distinct adapter secrets",
    );

    const [responseA, responseB] = await Promise.all([
      fetch(adapterA.baseUrl, { redirect: "manual" }),
      fetch(adapterB.baseUrl, { redirect: "manual" }),
    ]);
    const [htmlA, htmlB] = await Promise.all([responseA.text(), responseB.text()]);

    assert(responseA.status === 200, `window A entry failed with HTTP ${responseA.status}`);
    assert(responseB.status === 200, `window B entry failed with HTTP ${responseB.status}`);
    assert(htmlA.includes("__DSH_BOOT__"), "window A did not receive the real DSH boot document");
    assert(htmlB.includes("__DSH_BOOT__"), "window B did not receive the real DSH boot document");
    assert(
      responseA.headers.get("set-cookie") === null,
      "window A received an upstream Set-Cookie header",
    );
    assert(
      responseB.headers.get("set-cookie") === null,
      "window B received an upstream Set-Cookie header",
    );

    // Close one adapter while keeping the same Host and the other client alive.
    adapterA.dispose();
    adapterA = null;
    const responseBAfterAClosed = await fetch(adapterB.baseUrl, { redirect: "manual" });
    const htmlBAfterAClosed = await responseBAfterAClosed.text();
    assert(responseBAfterAClosed.status === 200, "window B failed after window A adapter closed");
    assert(
      htmlBAfterAClosed.includes("__DSH_BOOT__"),
      "window B lost access to the real DSH boot document after window A closed",
    );

    const result = {
      kind: "real-dsh-shared-upstream-transport-poc",
      dshVersion: "0.2.2-rc.5",
      oneHost: true,
      launchTokenRedeemedOnce: true,
      twoIndependentAdapters: true,
      distinctOrigins: true,
      distinctAdapterSecrets: true,
      concurrentRealDshBootRequests: 2,
      windowBSurvivesWindowAAdapterDispose: true,
      elapsedMs: Date.now() - startedAt,
    };
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  } catch (error) {
    keepTemp = true;
    throw error;
  } finally {
    adapterA?.dispose();
    adapterB?.dispose();
    if (host.retainsContext) {
      const stopped = await host.stop();
      if (!stopped.stopped) {
        keepTemp = true;
        process.stderr.write(
          `DSH stop was not confirmed (reason=${stopped.reason}, serviceGone=${String(stopped.serviceGone)}). Temporary DSH_HOME retained.\n`,
        );
      }
    }
    if (!keepTemp) {
      fs.rmSync(tempRoot, { recursive: true, force: true });
    } else {
      process.stderr.write(
        "Temporary POC DSH_HOME retained because cleanup was not fully confirmed.\n",
      );
    }
  }
}

main().catch((error) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});

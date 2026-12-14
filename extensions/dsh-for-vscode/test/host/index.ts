/**
 * C1 real VS Code Extension Host verification.
 *
 * Run by `scripts/dsh-for-vscode/run-host.mjs` against a downloaded VS Code
 * Desktop. This is a separate evidence layer from the unit tests and the real
 * process lifecycle script: it proves that the shipped extension manifest
 * activates, contributes its commands, starts and stops a real managed DSH
 * instance inside the real Extension Host, never leaks the launch token into
 * diagnostics, and refuses to start a duplicate when a live instance exists but
 * its transport authentication is not part of this slice (C2 owns the redeemer).
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import * as vscode from "vscode";

const EXTENSION_ID = "odango-chan.skill-studio-dsh";
const REQUIRED_COMMANDS = [
  "skillStudio.startDsh",
  "skillStudio.stopDsh",
  "skillStudio.restartDsh",
  "skillStudio.restoreDsh",
  "skillStudio.dshDiagnostics",
  "skillStudio.openDshInBrowser",
];

const results: Array<{ name: string; status: "PASS" | "FAIL"; detail?: unknown; error?: string }> =
  [];
let passed = 0;
let failed = 0;

async function step(name: string, fn: () => Promise<unknown> | unknown): Promise<void> {
  try {
    const detail = await fn();
    passed += 1;
    results.push({ name, status: "PASS", detail });
    console.log(`PASS  ${name}`);
  } catch (error) {
    failed += 1;
    results.push({
      name,
      status: "FAIL",
      error: error instanceof Error ? error.message : String(error),
    });
    console.error(`FAIL  ${name}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

interface TestHooks {
  manager: {
    record: { instanceId: string; pid: number; state: string } | null;
    registry: { list: () => Array<{ instanceId: string; pid: number; state: string }> };
    stopRecord: (
      record: unknown,
      reason: string,
    ) => Promise<{ action: string; cleaned: boolean; killed: boolean }>;
  };
  status: () => Record<string, unknown>;
  diagnostics: () => Promise<Record<string, unknown>>;
  ensureInstance: () => Promise<{
    instanceId: string;
    authority: string;
    port: number;
    started: boolean;
  }>;
  adopt: () => Promise<{ status: string; reason?: string }>;
  stop: (reason?: string) => Promise<{ action: string; cleaned: boolean }>;
  simulateShutdown: () => Promise<void>;
}

export async function run(): Promise<void> {
  const startedAt = Date.now();
  const extension = vscode.extensions.getExtension(EXTENSION_ID);
  assert.ok(extension, `extension ${EXTENSION_ID} must be discoverable`);
  const exports = (await extension.activate()) as { __testHooks?: TestHooks };
  const hooks = exports.__testHooks;
  assert.ok(hooks, "the extension must expose its C1 test hooks");

  // Allow a slow first managed boot without weakening the identity checks.
  const configuration = vscode.workspace.getConfiguration("skillStudio.dshChat");
  await configuration.update("autoStartTimeoutMs", 120_000, vscode.ConfigurationTarget.Global);

  await step("HOST.01 the extension activates and contributes its commands", async () => {
    const commands = await vscode.commands.getCommands(true);
    for (const command of REQUIRED_COMMANDS) {
      assert.ok(commands.includes(command), `missing command ${command}`);
    }
    assert.equal(extension.isActive, true);
    return { commands: REQUIRED_COMMANDS.length, vscode: vscode.version };
  });

  let firstInstanceId: string | null = null;
  let firstPid: number | null = null;

  await step("HOST.02 the start command launches a real managed instance", async () => {
    const host = (await vscode.commands.executeCommand("skillStudio.startDsh")) as {
      instanceId: string;
      authority: string;
      port: number;
      started: boolean;
    };
    assert.equal(host.started, true, "the start command did not start a new instance");
    assert.match(
      host.authority,
      /^127\.0\.0\.1:\d+$/u,
      "the managed instance must be loopback-only",
    );
    const status = (await vscode.commands.executeCommand("skillStudio.dshStatus")) as Record<
      string,
      unknown
    >;
    assert.equal(status.ownsHost, true);
    assert.equal(status.running, true);
    assert.equal(status.instanceId, host.instanceId);
    firstInstanceId = host.instanceId;
    const record = hooks.manager.record;
    assert.ok(record, "the extension did not record the instance identity");
    firstPid = record.pid;
    assert.ok(isAlive(firstPid), "the managed service process is not alive");
    return { authority: host.authority, pid: firstPid };
  });

  await step("HOST.03 diagnostics are complete and contain no credential material", async () => {
    const diagnostics = (await vscode.commands.executeCommand("skillStudio.dshDiagnostics")) as {
      dshVersion: string | null;
      dshCompatibility: { ok: boolean };
      instance: Record<string, unknown> | null;
      host: Record<string, unknown>;
    };
    assert.ok(diagnostics.instance, "diagnostics have no instance record");
    assert.equal(
      diagnostics.dshCompatibility.ok,
      true,
      "the installed DSH series is not supported",
    );
    assert.match(String(diagnostics.dshVersion), /^0\.2\.2/u);
    const text = JSON.stringify(diagnostics);
    // A redacted `?token=<redacted>` marker is fine; an actual token value is not.
    assert.ok(!/[?&]token=(?!<redacted>)/u.test(text), "diagnostics leaked a launch token URL");
    assert.ok(!/cookie/iu.test(text), "diagnostics leaked a cookie");
    assert.ok(!/secret/iu.test(text), "diagnostics leaked a secret");
    assert.ok(
      String(diagnostics.instance.dshHome).includes("dsh-instances"),
      "diagnostics dshHome is not an isolated instance home",
    );
    return {
      dshVersion: diagnostics.dshVersion,
      dshCompatibility: diagnostics.dshCompatibility.ok,
    };
  });

  await step(
    "HOST.04 reload simulation refuses a duplicate while authentication is not wired",
    async () => {
      assert.ok(firstInstanceId && firstPid);
      await hooks.simulateShutdown();
      const record = hooks.manager.registry
        .list()
        .find((entry) => entry.instanceId === firstInstanceId);
      assert.equal(record?.state, "dormant", "shutdown did not mark the record dormant");
      const adopted = await hooks.adopt();
      // C1 ships no transport redeemer: the live instance cannot be authenticated, so
      // the extension must refuse to adopt AND must not start a second instance.
      assert.equal(adopted.status, "blocked", `unexpected adoption status ${adopted.status}`);
      assert.ok(
        isAlive(firstPid),
        "the live instance was killed instead of being left for explicit stop",
      );
      assert.equal(
        hooks.manager.registry.list().length,
        1,
        "a duplicate instance record was created",
      );
      return { adoption: adopted.status, reason: adopted.reason };
    },
  );

  await step(
    "HOST.05 the verified stop cleans up the instance left by the reload simulation",
    async () => {
      assert.ok(firstInstanceId && firstPid);
      const record = hooks.manager.registry
        .list()
        .find((entry) => entry.instanceId === firstInstanceId);
      assert.ok(record, "the dormant record is missing");
      const result = await hooks.manager.stopRecord(record, "stop-command");
      assert.ok(
        result.action === "kill" || result.action === "cleanup",
        `unexpected stop action ${result.action}`,
      );
      assert.equal(result.cleaned, true, "the verified stop did not report a cleanup");
      assert.equal(
        isAlive(firstPid),
        false,
        "the managed service process survived the verified stop",
      );
      assert.equal(
        hooks.manager.registry.list().length,
        0,
        "the record survived the verified stop",
      );
      return { action: result.action };
    },
  );

  await step("HOST.06 the stop and status commands report an empty managed state", async () => {
    const status = (await vscode.commands.executeCommand("skillStudio.dshStatus")) as Record<
      string,
      unknown
    >;
    assert.equal(status.ownsHost, false);
    assert.equal(status.running, false);
    const stop = (await vscode.commands.executeCommand("skillStudio.stopDsh")) as {
      action: string;
    };
    assert.equal(stop.action, "leave", "stopping nothing must not kill anything");
    return { status: "idle" };
  });

  await step(
    "HOST.07 a second start after a verified stop gets a fresh isolated identity",
    async () => {
      const host = (await vscode.commands.executeCommand("skillStudio.startDsh")) as {
        instanceId: string;
        port: number;
        started: boolean;
      };
      assert.equal(host.started, true);
      assert.notEqual(host.instanceId, firstInstanceId, "the stopped instance identity was reused");
      const stop = (await vscode.commands.executeCommand("skillStudio.stopDsh")) as {
        action: string;
      };
      assert.ok(stop.action === "kill" || stop.action === "cleanup");
      const status = (await vscode.commands.executeCommand("skillStudio.dshStatus")) as Record<
        string,
        unknown
      >;
      assert.equal(status.running, false);
      return { instanceId: host.instanceId };
    },
  );

  const evidence = {
    schema: 1,
    slice: "FD-C-01 / C1",
    layer: "real VS Code Desktop Extension Host + real DSH host",
    at: new Date().toISOString(),
    environment: {
      vscode: vscode.version,
      platform: `${process.platform}-${process.arch}`,
      node: process.version,
      extensionPath: "<extension>",
    },
    summary: {
      total: passed + failed,
      passed,
      failed,
      status: failed === 0 ? "PASS" : "FAIL",
      ms: Date.now() - startedAt,
    },
    steps: results,
  };
  const evidenceDirectory = path.join(extension.extensionPath, "evidence");
  fs.mkdirSync(evidenceDirectory, { recursive: true });
  fs.writeFileSync(
    path.join(evidenceDirectory, "vscode-host.json"),
    `${JSON.stringify(evidence, null, 2)}\n`,
    "utf8",
  );
  if (failed > 0) throw new Error(`${failed} host step(s) failed`);
}

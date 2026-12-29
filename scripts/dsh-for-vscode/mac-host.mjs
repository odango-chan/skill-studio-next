import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { createServer } from "node:net";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { MINIMUM_DSH_VERSION } from "../../extensions/dsh-for-vscode/dist/src/instance/contracts.js";
import { detectDshVersion } from "../../extensions/dsh-for-vscode/dist/src/instance/launcher.js";
import {
  isProbeFailed,
  probeDarwinListener,
  probeDarwinProcess,
} from "../../extensions/dsh-for-vscode/dist/src/instance/probes.js";
import { SharedHostClient } from "../../extensions/dsh-for-vscode/dist/src/shared-host/client.js";

assert.equal(process.platform, "darwin");
const cli = await detectDshVersion({ command: process.argv[2], args: [], label: "acceptance" });
assert.equal(cli, MINIMUM_DSH_VERSION, "DSH CLI pin");
console.log("DSH CLI", cli);
const testServer = createServer();
await new Promise((resolve) => testServer.listen(0, "127.0.0.1", resolve));
try {
  const port = testServer.address().port;
  for (const [file, args] of [
    ["/bin/ps", ["-ww", "-p", String(process.pid), "-o", "lstart=", "-o", "comm="]],
    ["/usr/sbin/lsof", ["-nP", "-w", "-a", `-iTCP:${port}`, "-sTCP:LISTEN", "-t"]],
  ]) {
    const result = spawnSync(file, args, {
      encoding: "utf8",
      env: { ...process.env, LC_ALL: "en_US.UTF-8", TZ: "UTC" },
    });
    console.log(
      "self-check",
      file,
      result.status,
      result.stdout.trim(),
      result.stderr.slice(0, 180),
    );
  }
  const self = await probeDarwinListener(port);
  assert.equal(self?.pid, process.pid, "macOS loopback identity");
} finally {
  testServer.close();
}
const globalStoragePath = fs.mkdtempSync(path.join(os.tmpdir(), "SSN Mac 中文 "));
const extensionPath = path.resolve("extensions/dsh-for-vscode");
const version = JSON.parse(
  fs.readFileSync(path.join(extensionPath, "package.json"), "utf8"),
).version;
function client(windowId, extensionVersion = version) {
  return new SharedHostClient({
    globalStoragePath,
    extensionPath,
    extensionVersion,
    windowId,
    windowProcessId: process.pid,
    autoStartCommand: process.argv[2],
    autoStartTimeoutMs: 60000,
    pluginSourceMode: "production",
    pluginDefinitions: ["dsh-theme", "ca-mode"].map((id) => ({
      id,
      packageName: `@skill-studio-next/${id}`,
      displayName: id,
      sourcePath: path.join(extensionPath, "resources/b-plugins", id),
      entryId: id === "ca-mode" ? "skill-studio-ca-mode" : "skill-studio-theme",
    })),
  });
}
const a = client("mac-a"),
  b = client("mac-b");
try {
  const old = client("before-upgrade", "0.1.0");
  await old.ensureRegistered();
  const previous = old.debugLease().supervisorId;
  const next = a.ensureRegistered();
  try {
    await delay(500);
    assert.equal(a.debugLease(), null);
    assert.equal((await old.getStatus()).supervisorId, previous);
  } finally {
    await old.dispose();
  }
  await next;
  assert.notEqual(a.debugLease().supervisorId, previous);
  console.log("PASS macOS version handoff without taking over an active lease");
  const host = await a.ensureHost();
  const other = await b.ensureHost();
  assert.ok(host.servicePid && host.port);
  assert.equal(host.dshVersion, cli, "Host uses the verified DSH CLI");
  assert.equal(other.dshVersion, cli, "second lease reports the same DSH version");
  assert.equal(other.instanceId, host.instanceId);
  assert.equal(other.servicePid, host.servicePid);
  const facts = await probeDarwinListener(host.port);
  assert.ok(facts && !isProbeFailed(facts) && facts.creationTime && facts.executablePath);
  assert.equal(facts.pid, host.servicePid);
  assert.ok(facts.commandLine.includes(globalStoragePath));
  console.log("PASS macOS listener, creation time and two leases", facts.pid);
  const supervisor = (await b.getStatus()).supervisorPid;
  await a.release();
  assert.equal((await b.ensureHost()).servicePid, host.servicePid);
  await b.release();
  for (let n = 0; n < 120; n++) {
    if (
      (await probeDarwinProcess(host.servicePid)) === null &&
      (await probeDarwinProcess(supervisor)) === null
    )
      break;
    await delay(500);
  }
  for (const pid of [host.servicePid, supervisor])
    assert.ok((await probeDarwinProcess(pid)) === null, "owned process did not exit");
  console.log("PASS final lease stopped service and supervisor");
} finally {
  await Promise.all([a.dispose(), b.dispose()]);
}

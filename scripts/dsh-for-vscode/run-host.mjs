/**
 * Run the C1 Extension Host suite in a real VS Code Desktop instance.
 *
 * The extension is loaded with `extensionDevelopmentPath`, so this exercises the
 * shipped manifest, activation events and commands, not a fixture. The downloaded
 * VS Code and all user data stay outside the repository (governance scanners
 * traverse untracked files, and the default `.vscode-test/` causes false alerts).
 */

import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { downloadAndUnzipVSCode, runTests } from "@vscode/test-electron";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const extensionDevelopmentPath = path.join(root, "extensions", "dsh-for-vscode");
const extensionTestsPath = path.join(extensionDevelopmentPath, "dist", "test", "host", "index.js");
const isolated = await mkdtemp(path.join(os.tmpdir(), "ssn-dsh-vscode-host-"));
const cachePath = path.join(os.tmpdir(), "skill-studio-next-vscode-cache");
const previousElectronRunAsNode = process.env.ELECTRON_RUN_AS_NODE;

// This variable can be inherited from DSH/Electron shells and turns Code.exe into
// a Node process, making normal VS Code CLI arguments fail.
delete process.env.ELECTRON_RUN_AS_NODE;

try {
  const vscodeExecutablePath = await downloadAndUnzipVSCode({ version: "1.150.0", cachePath });
  await runTests({
    vscodeExecutablePath,
    extensionDevelopmentPath,
    extensionTestsPath,
    launchArgs: [
      "--disable-workspace-trust",
      "--user-data-dir",
      path.join(isolated, "user-data"),
      "--extensions-dir",
      path.join(isolated, "extensions"),
    ],
  });
} finally {
  if (previousElectronRunAsNode === undefined) {
    delete process.env.ELECTRON_RUN_AS_NODE;
  } else {
    process.env.ELECTRON_RUN_AS_NODE = previousElectronRunAsNode;
  }
  await rm(isolated, { recursive: true, force: true });
}

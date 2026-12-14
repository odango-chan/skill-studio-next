import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { downloadAndUnzipVSCode, runTests } from "@vscode/test-electron";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const fixture = path.join(root, "tests", "fixtures", "vscode-extension");
const isolated = await mkdtemp(path.join(os.tmpdir(), "ssn-vscode-smoke-"));
const cachePath = path.join(os.tmpdir(), "skill-studio-next-vscode-cache");
const previousElectronRunAsNode = process.env.ELECTRON_RUN_AS_NODE;

// This variable can be inherited from DSH/Electron shells and turns Code.exe
// into a Node process, making normal VS Code CLI arguments fail.
delete process.env.ELECTRON_RUN_AS_NODE;

try {
  // Keep downloaded VS Code out of the repository: governance scanners traverse
  // untracked files, and the default .vscode-test/ directory causes false alerts.
  const vscodeExecutablePath = await downloadAndUnzipVSCode({
    version: "1.150.0",
    cachePath,
  });
  await runTests({
    vscodeExecutablePath,
    extensionDevelopmentPath: fixture,
    extensionTestsPath: path.join(fixture, "dist", "test", "index.js"),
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

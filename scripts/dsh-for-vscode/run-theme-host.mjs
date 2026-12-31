/**
 * Run the focused real-VS-Code ThemeSync capture suite.
 *
 * This uses the same downloaded VS Code Desktop and isolated profile rules as
 * `run-host.mjs`, but only the theme-capture tests, because the full C lifecycle
 * suite needs Windows/Linux instance probes that this macOS host does not have.
 */

import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { downloadAndUnzipVSCode, runTests } from "@vscode/test-electron";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const extensionDevelopmentPath = path.join(root, "extensions", "dsh-for-vscode");
const extensionTestsPath = path.join(
  extensionDevelopmentPath,
  "dist",
  "test",
  "theme-host",
  "index.js",
);
const isolated = await mkdtemp(path.join(os.tmpdir(), "ssn-theme-vscode-host-"));
const cachePath = path.join(os.tmpdir(), "skill-studio-next-vscode-cache");
const previousElectronRunAsNode = process.env.ELECTRON_RUN_AS_NODE;

delete process.env.ELECTRON_RUN_AS_NODE;

function resolveVscodeExecutable(candidate) {
  if (existsSync(candidate)) return candidate;
  const match = /^(.*\/Contents\/MacOS)\/[^/]+$/u.exec(candidate);
  if (match === null) return candidate;
  for (const name of ["Code", "Electron"]) {
    const sibling = path.join(match[1], name);
    if (existsSync(sibling)) return sibling;
  }
  return candidate;
}

try {
  const workspace = path.join(isolated, "workspace");
  await mkdir(workspace, { recursive: true });
  const downloaded = await downloadAndUnzipVSCode({ version: "1.150.0", cachePath });
  const vscodeExecutablePath = resolveVscodeExecutable(downloaded);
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
      workspace,
    ],
  });
} finally {
  if (previousElectronRunAsNode === undefined) delete process.env.ELECTRON_RUN_AS_NODE;
  else process.env.ELECTRON_RUN_AS_NODE = previousElectronRunAsNode;
  await rm(isolated, { recursive: true, force: true });
}

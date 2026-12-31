/**
 * Run the C1/C2/C3 Extension Host suite in a real VS Code Desktop instance.
 *
 * The extension is loaded with `extensionDevelopmentPath`, so this exercises the
 * shipped manifest, activation events and commands, not a fixture. The downloaded
 * VS Code and all user data stay outside the repository (governance scanners
 * traverse untracked files, and the default `.vscode-test/` causes false alerts).
 *
 * A temporary workspace is opened so the C3 editor bridge can be verified against
 * real files: one file inside the workspace, one file outside it, and a Windows
 * directory junction inside the workspace that points outside (the escape case the
 * bridge must reject).
 */

import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { downloadAndUnzipVSCode, runTests } from "@vscode/test-electron";
import { collectEvidenceMeta } from "./evidence-meta.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const extensionDevelopmentPath = path.join(root, "extensions", "dsh-for-vscode");
const extensionTestsPath = path.join(extensionDevelopmentPath, "dist", "test", "host", "index.js");
const isolated = await mkdtemp(path.join(os.tmpdir(), "ssn-dsh-vscode-host-"));
const cachePath = path.join(os.tmpdir(), "skill-studio-next-vscode-cache");
const previousElectronRunAsNode = process.env.ELECTRON_RUN_AS_NODE;

// This variable can be inherited from DSH/Electron shells and turns Code.exe into
// a Node process, making normal VS Code CLI arguments fail.
delete process.env.ELECTRON_RUN_AS_NODE;

const workspace = path.join(isolated, "workspace");
const outside = path.join(isolated, "outside");
const innerFile = path.join(workspace, "inner-file.ts");
const outsideFile = path.join(outside, "outside-secret.ts");
const junctionPath = path.join(workspace, "escape-link");

try {
  await mkdir(workspace, { recursive: true });
  await mkdir(outside, { recursive: true });
  await writeFile(
    innerFile,
    "// editor bridge fixture\nexport const innerFixture = 'inside';\n",
    "utf8",
  );
  await writeFile(
    outsideFile,
    "// must never be openable through the DSH bridge\nexport const outsideFixture = 'outside';\n",
    "utf8",
  );
  // A directory junction needs no elevation on Windows and is exactly the
  // symlink/junction escape the editor bridge must reject.
  await symlink(outside, junctionPath, "junction").catch(() => undefined);
  const c3 = {
    SSN_C3_WORKSPACE: workspace,
    SSN_C3_INNER_FILE: innerFile,
    SSN_C3_OUTSIDE: outside,
    SSN_C3_OUTSIDE_FILE: outsideFile,
    SSN_C3_JUNCTION: junctionPath,
  };
  for (const [key, value] of Object.entries(c3)) process.env[key] = value;
  process.env.SSN_REPO_ROOT = root;
  process.env.SSN_EVIDENCE_META = JSON.stringify(
    collectEvidenceMeta({ command: "pnpm run test:extension-host" }),
  );

  const downloadedExecutable = await downloadAndUnzipVSCode({
    version: "1.150.0",
    cachePath,
  });
  // `@vscode/test-electron` 2.4.1 assumes `Contents/MacOS/Electron` on macOS,
  // while the VS Code 1.150.0 stable app declares `CFBundleExecutable=Code`.
  // Resolve the real binary from the app bundle so the same harness runs on
  // macOS instead of failing with ENOENT before any test starts.
  const vscodeExecutablePath = resolveVscodeExecutable(downloadedExecutable);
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

  /**
   * Return an executable that actually exists for a downloaded VS Code app.
   *
   * On macOS the downloaded path may name `Contents/MacOS/Electron` while the
   * bundle declares `Code` (or the reverse); every other platform already returns
   * a real file. This never guesses a version: it only substitutes a sibling
   * executable inside the same verified app bundle.
   */
  function resolveVscodeExecutable(candidate) {
    if (existsSync(candidate)) return candidate;
    const macMatch = /^(.*\/Contents\/MacOS)\/[^/]+$/u.exec(candidate);
    if (macMatch === null) return candidate;
    const directory = macMatch[1];
    for (const name of ["Code", "Electron"]) {
      const sibling = path.join(directory, name);
      if (existsSync(sibling)) return sibling;
    }
    return candidate;
  }
} finally {
  if (previousElectronRunAsNode === undefined) {
    delete process.env.ELECTRON_RUN_AS_NODE;
  } else {
    process.env.ELECTRON_RUN_AS_NODE = previousElectronRunAsNode;
  }
  await rm(isolated, { recursive: true, force: true });
}

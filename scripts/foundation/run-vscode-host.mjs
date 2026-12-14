import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runTests } from "@vscode/test-electron";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const fixture = path.join(root, "tests", "fixtures", "vscode-extension");
const isolated = await mkdtemp(path.join(os.tmpdir(), "ssn-vscode-smoke-"));

try {
  await runTests({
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
  await rm(isolated, { recursive: true, force: true });
}

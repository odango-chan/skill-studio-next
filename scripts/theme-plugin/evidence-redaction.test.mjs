import assert from "node:assert/strict";
import { test } from "node:test";
import { createRedactor, findLeaks, PLACEHOLDERS } from "./evidence-redaction.mjs";

const context = {
  dshInstallDir:
    "C:\\Users\\alice\\AppData\\Local\\Programs\\DeepSeek Harness\\resources\\app.asar\\dsh\\node_modules\\@deepseek-ai\\dsh",
  repoRoot: "C:\\Users\\alice\\Documents\\skill-studio-next",
  pluginDir: "C:\\Users\\alice\\Documents\\skill-studio-next\\dsh\\plugins\\dsh-theme",
  dshHome: "C:\\Users\\alice\\AppData\\Local\\Temp\\dsh-theme-verify-abc\\home",
  userHome: "C:\\Users\\alice",
  username: "alice",
};

test("redacts every local path used by the host acceptance run", () => {
  const redact = createRedactor(context);
  const clean = redact({
    environment: { dshInstallDir: context.dshInstallDir },
    commands: [{ phase: "install", command: `dsh plugin --profile web add ${context.pluginDir}` }],
    checks: [
      { id: "TH-B-01", actual: `@skill-studio-next/dsh-theme = link:${context.pluginDir}` },
      { id: "TH-B-03", actual: `file:///${context.repoRoot}/dsh/plugins/dsh-theme` },
    ],
    url: "http://127.0.0.1:1234/?token=secret-token",
  });
  const text = JSON.stringify(clean);
  assert.equal(clean.environment.dshInstallDir, PLACEHOLDERS.dshInstallDir);
  assert.match(clean.commands[0].command, /<CHECKOUT>\/dsh\/plugins\/dsh-theme/u);
  assert.match(clean.checks[0].actual, /link:<CHECKOUT>\/dsh\/plugins\/dsh-theme/u);
  assert.match(clean.checks[1].actual, /<CHECKOUT>\/dsh\/plugins\/dsh-theme/u);
  assert.match(clean.url, /token=<REDACTED_TOKEN>/u);
  assert.ok(!text.includes("alice"), "username must not survive redaction");
  assert.ok(!text.includes("app.asar"), "DSH installation path must not survive redaction");
  assert.deepEqual(findLeaks(text, context), []);
});

test("falls back to placeholders for unregistered user-profile paths", () => {
  const redact = createRedactor(context);
  const clean = redact("log file at C:\\Users\\alice\\AppData\\Local\\Temp\\run.log");
  assert.equal(clean, `log file at ${PLACEHOLDERS.userHome}\\AppData\\Local\\Temp\\run.log`);
});

test("negative check catches an unredacted local path", () => {
  const leaks = findLeaks(`installed at ${context.pluginDir}`, context);
  assert.ok(leaks.length > 0);
  assert.ok(leaks.some((leak) => leak.reason === "pluginDir path present"));
});

test("negative check catches a leaked user profile and access token", () => {
  const leaks = findLeaks("C:\\Users\\alice\\secret and http://x/?token=abc", {});
  assert.ok(leaks.some((leak) => leak.reason === "user-profile path present"));
  assert.ok(leaks.some((leak) => leak.reason === "access token present"));
});

#!/usr/bin/env node
import { randomBytes, randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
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
const playwrightPackage = process.env.SSN_PLAYWRIGHT_PACKAGE || "";
const repoRoot = path.resolve(
  path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/u, "$1")),
  "../..",
);
const outPath =
  process.env.SSN_LOCALE_POC_EVIDENCE_PATH?.trim() ||
  path.join(repoRoot, "artifacts/shared-host-locale-isolation-poc/evidence.json");
fs.mkdirSync(path.dirname(outPath), { recursive: true });
const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ssn-locale-host-global-"));
const dshHome = path.join(tempRoot, "dsh-home");
fs.mkdirSync(dshHome, { recursive: true });
fs.writeFileSync(
  path.join(dshHome, "settings.yaml"),
  "ui-settings-general:\n  welcomeNoticeVersion: '2026-09-28.1'\n",
  "utf8",
);
const { chromium } = await import(pathToFileURL(path.join(playwrightPackage, "index.mjs")).href);
const host = new DshHostProcess({
  platform: process.platform,
  env: { ...process.env, DSH_HOME: dshHome },
  log: () => {},
});
let adapterA;
let adapterB;
let browser;
let contextA;
let contextB;
const evidence = {
  kind: "shared-host-locale-preference-poc",
  dshVersion: "0.2.2-rc.5",
  checks: {},
  steps: {},
};
try {
  const launched = await host.start({
    launcher: { command: launcher, args: [], label: "pinned-dsh-cli" },
    args: buildDshWebArgs({
      profile: MANAGED_PROFILE,
      fromDefaultProfile: MANAGED_PROFILE_TEMPLATE,
      extraArgs: ["--trusted-host", "shared-host-poc.invalid"],
    }),
    timeoutMs: 120_000,
    dshHome,
    instanceId: randomUUID(),
    instanceDirectory: tempRoot,
    cwd: repoRoot,
  });
  const auth = await authenticateWithLaunchUrl(launched.url, { timeoutMs: 10_000, retries: 12 });
  const commonHost = {
    authority: auth.authority,
    port: auth.port,
    cookie: auth.cookie,
    source: auth.source,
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
  browser = await chromium.launch({
    headless: true,
    ...(process.env.SSN_PLAYWRIGHT_CHANNEL ? { channel: process.env.SSN_PLAYWRIGHT_CHANNEL } : {}),
  });
  contextA = await browser.newContext({ locale: "en-US" });
  contextB = await browser.newContext({ locale: "en-US" });
  const open = async (context, adapter) => {
    const page = await context.newPage();
    await page.goto(adapter.baseUrl, { waitUntil: "load", timeout: 60_000 });
    await page
      .locator('[data-composer-input][contenteditable="true"]')
      .first()
      .waitFor({ state: "visible", timeout: 60_000 });
    return page;
  };
  const pageA = await open(contextA, adapterA);
  const pageB = await open(contextB, adapterB);
  const lang = (page) =>
    page.evaluate(() => ({
      lang: document.documentElement.lang,
      text: (document.body?.innerText ?? "").slice(0, 100),
    }));
  evidence.steps.initial = { a: await lang(pageA), b: await lang(pageB) };
  const update = await pageA.evaluate(async () => {
    const response = await fetch("api/settings/update", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        type: "client-request",
        rpcId: crypto.randomUUID(),
        method: "settings/update",
        payload: { args: { ns: "locale", patch: { preference: "zh" } } },
      }),
    });
    return { status: response.status, body: await response.json() };
  });
  await pageA.waitForTimeout(1500);
  await pageB.waitForTimeout(1500);
  evidence.steps.afterAChangesLocale = { update, a: await lang(pageA), b: await lang(pageB) };
  evidence.checks.aChangedToZh = evidence.steps.afterAChangesLocale.a.lang
    .toLowerCase()
    .startsWith("zh");
  evidence.checks.bAlsoChangedToZh = evidence.steps.afterAChangesLocale.b.lang
    .toLowerCase()
    .startsWith("zh");
  evidence.checks.localePreferenceIsHostGlobal =
    evidence.checks.aChangedToZh && evidence.checks.bAlsoChangedToZh;
  const theme = (page) =>
    page.evaluate(() => ({
      source: document.documentElement.dataset.dsThemeSource ?? null,
      bodyBackground: getComputedStyle(document.body).backgroundColor,
    }));
  evidence.steps.initialTheme = { a: await theme(pageA), b: await theme(pageB) };
  const themeUpdate = await pageA.evaluate(async () => {
    const response = await fetch("api/settings/update", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        type: "client-request",
        rpcId: crypto.randomUUID(),
        method: "settings/update",
        payload: { args: { ns: "ui-theme", patch: { preference: "dark" } } },
      }),
    });
    return { status: response.status, body: await response.json() };
  });
  await pageA.waitForTimeout(1500);
  await pageB.waitForTimeout(1500);
  evidence.steps.afterAChangesTheme = {
    update: themeUpdate,
    a: await theme(pageA),
    b: await theme(pageB),
  };
  evidence.checks.aChangedToDark = evidence.steps.afterAChangesTheme.a.source === "dark";
  evidence.checks.bAlsoChangedToDark = evidence.steps.afterAChangesTheme.b.source === "dark";
  evidence.checks.themePreferenceIsHostGlobal =
    evidence.checks.aChangedToDark && evidence.checks.bAlsoChangedToDark;
  evidence.status = Object.values(evidence.checks).every(Boolean) ? "PASS" : "FAIL";
} catch (error) {
  evidence.status = "FAIL";
  evidence.error = error instanceof Error ? (error.stack ?? error.message) : String(error);
} finally {
  await contextA?.close().catch(() => {});
  await contextB?.close().catch(() => {});
  await browser?.close().catch(() => {});
  adapterA?.dispose();
  adapterB?.dispose();
  if (host.retainsContext) await host.stop().catch(() => {});
  fs.writeFileSync(outPath, JSON.stringify(evidence, null, 2), "utf8");
  process.stdout.write(`${JSON.stringify(evidence, null, 2)}\n`);
  fs.rmSync(tempRoot, { recursive: true, force: true });
}

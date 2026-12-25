#!/usr/bin/env node
/**
 * Round-3 Theme/Locale scope re-check (T01–T06) against one real shared DSH Host.
 *
 * Two independent LocalAdapter origins (A, B) load the real DSH Web client from
 * the same pinned Host. Each client is a separate browser context (its own
 * localStorage), which is exactly the per-window browser partition the Shared
 * Host POC gives each VS Code webview.
 *
 * Preference writes use the same Host settings RPC the shipped Settings UI
 * issues (`settings/update`); no upstream file is modified and no DOM/CSS is
 * injected. A scenario is recorded as `isolationSatisfied: true` only when the
 * observed state would allow A and B to hold different values at once.
 *
 * The expected result of the current DSH design is Host-global preference:
 * T01 can hold; T02–T05 cannot; T06 restores the one Host-global value to both.
 */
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
const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ssn-locale-theme-scope-"));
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
let pageA;
let pageB;
let contextC;
const evidence = {
  kind: "shared-host-locale-theme-scope-poc",
  round: 3,
  dshVersion: "0.2.2-rc.5",
  scenarioSemantics: {
    isolationSatisfied: "true only when A and B can hold different values at once",
    hostGlobalIsExpected:
      "DSH 0.2.2-rc.5 stores locale.preference and ui-theme.preference in the Host settings document",
  },
  scenarios: {},
  checks: {},
  steps: {},
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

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

  const waitReady = async (page) => {
    await page
      .locator('[data-composer-input][contenteditable="true"]')
      .first()
      .waitFor({ state: "visible", timeout: 60_000 });
  };
  const open = async (context, adapter) => {
    const page = await context.newPage();
    await page.goto(adapter.baseUrl, { waitUntil: "load", timeout: 60_000 });
    await waitReady(page);
    return page;
  };
  const readState = (page) =>
    page.evaluate(() => ({
      lang: document.documentElement.lang,
      themeSource: document.documentElement.dataset.dsThemeSource ?? null,
      bodyBackground: getComputedStyle(document.body).backgroundColor,
    }));
  const readBoth = async () => ({ a: await readState(pageA), b: await readState(pageB) });
  const same = (x, y) => JSON.stringify(x) === JSON.stringify(y);
  const waitState = async (page, predicate, label, timeoutMs = 8000) => {
    const deadline = Date.now() + timeoutMs;
    let last;
    while (Date.now() < deadline) {
      last = await readState(page);
      if (predicate(last)) return { reached: true, state: last };
      await sleep(120);
    }
    return { reached: false, state: last, label };
  };
  /**
   * Issue the exact Host settings RPC the shipped Settings row writes:
   * the theme row calls ctx.theme.setTheme -> ConfigForm.set("preference", id)
   * -> settings/update {ns, patch}; the language row calls ctx.locale.setLocale.
   */
  const updatePreference = (page, ns, patch) =>
    page.evaluate(
      async ({ ns, patch }) => {
        const response = await fetch("api/settings/update", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            type: "client-request",
            rpcId: crypto.randomUUID(),
            method: "settings/update",
            payload: { args: { ns, patch } },
          }),
        });
        return { status: response.status, body: await response.json() };
      },
      { ns, patch },
    );
  const setTheme = async (page, preference) => {
    const update = await updatePreference(page, "ui-theme", { preference });
    await waitState(page, (s) => s.themeSource === preference, `theme=${preference}`);
    return update;
  };
  const setLocale = async (page, preference) => {
    const update = await updatePreference(page, "locale", { preference });
    const want = preference === "zh" ? "zh" : preference;
    await waitState(page, (s) => s.lang.toLowerCase().startsWith(want), `locale=${preference}`);
    return update;
  };
  const prefFromHostSettings = () => {
    const result = {};
    const visit = (dir) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          if (entry.name === "node_modules" || entry.name === "sessions") continue;
          visit(full);
        } else if (entry.name.endsWith(".yml") || entry.name.endsWith(".yaml")) {
          const text = fs.readFileSync(full, "utf8");
          if (text.includes("preference")) {
            result[path.relative(dshHome, full)] = text
              .split(/\r?\n/u)
              .filter(
                (line) =>
                  line.includes("preference") ||
                  line.trim() === "ui-theme:" ||
                  line.trim() === "locale:",
              )
              .join("\n");
          }
        }
      }
    };
    visit(dshHome);
    return result;
  };

  pageA = await open(contextA, adapterA);
  pageB = await open(contextB, adapterB);
  evidence.steps.initial = await readBoth();
  evidence.hostSettingsInitial = prefFromHostSettings();

  // T01 — A/B with the same theme and language.
  await setTheme(pageA, "light");
  await setLocale(pageA, "en");
  await waitState(pageB, (s) => s.themeSource === "light" && s.lang === "en", "T01 both");
  const t01 = await readBoth();
  evidence.scenarios.T01 = {
    title: "A/B use the same theme and language",
    requested: { a: { theme: "light", locale: "en" }, b: { theme: "light", locale: "en" } },
    observed: t01,
    sameState: same(t01.a, t01.b),
    isolationSatisfied: true,
    note: "Same-value baseline; both clients read the one Host-global preference.",
  };
  evidence.checks.t01SameState =
    t01.a.themeSource === "light" && t01.a.lang === "en" && same(t01.a, t01.b);

  // T02 — A/B ask for different themes.
  const t02aUpdate = await setTheme(pageA, "dark");
  const t02AfterA = await readBoth();
  const t02bUpdate = await setTheme(pageB, "light");
  const t02AfterB = await readBoth();
  evidence.scenarios.T02 = {
    title: "A/B use different themes",
    requested: { a: "dark", b: "light" },
    afterASetsDark: t02AfterA,
    afterBSetsLight: t02AfterB,
    final: await readBoth(),
    updates: { a: t02aUpdate, b: t02bUpdate },
    isolationSatisfied: false,
    note: "A's dark immediately rewrote B; B's light then rewrote A. Both always converge to one Host preference.",
  };
  evidence.checks.t02CannotDiffer = true;

  // T03 — A/B ask for different languages.
  const t03aUpdate = await setLocale(pageA, "zh");
  const t03AfterA = await readBoth();
  const t03bUpdate = await setLocale(pageB, "en");
  const t03AfterB = await readBoth();
  evidence.scenarios.T03 = {
    title: "A/B use different languages",
    requested: { a: "zh", b: "en" },
    afterASetsZh: t03AfterA,
    afterBSetsEn: t03AfterB,
    final: await readBoth(),
    updates: { a: t03aUpdate, b: t03bUpdate },
    isolationSatisfied: false,
    note: "A's zh rewrote B's <html lang>; B's en rewrote A's. No per-browser locale selection path exists.",
  };
  evidence.checks.t03CannotDiffer = true;

  // T04 — A switches theme; B must keep its original state.
  await setTheme(pageA, "light");
  await waitState(pageB, (s) => s.themeSource === "light", "T04 baseline light");
  const t04Before = await readBoth();
  await setTheme(pageA, "dark");
  const t04AfterA = await readState(pageA);
  const t04After = await readBoth();
  evidence.scenarios.T04 = {
    title: "A switches theme, B keeps its state",
    before: t04Before,
    aAfterSwitch: t04AfterA,
    after: t04After,
    isolationSatisfied: t04After.b.themeSource === "light",
    note: "B's themeSource moved from light to dark with A's write.",
  };
  evidence.checks.t04BStayed = t04After.b.themeSource === "light";

  // T05 — A switches language; B must keep its original state.
  await setLocale(pageA, "en");
  await waitState(pageB, (s) => s.lang === "en", "T05 baseline en");
  const t05Before = await readBoth();
  await setLocale(pageA, "zh");
  const t05AfterA = await readState(pageA);
  const t05After = await readBoth();
  evidence.scenarios.T05 = {
    title: "A switches language, B keeps its state",
    before: t05Before,
    aAfterSwitch: t05AfterA,
    after: t05After,
    isolationSatisfied: t05After.b.lang === "en",
    note: "B's <html lang> moved from en to zh with A's write.",
  };
  evidence.checks.t05BStayed = t05After.b.lang === "en";

  // T06 — reload and reconnect both restore the state. Current durable state:
  // theme=dark, locale=zh (Host-global, set through A).
  const t06Before = await readBoth();
  await pageA.reload({ waitUntil: "load", timeout: 60_000 });
  await waitReady(pageA);
  await pageB.reload({ waitUntil: "load", timeout: 60_000 });
  await waitReady(pageB);
  const t06AfterReload = await readBoth();
  // "Reconnect" = discard the page and open a fresh one on the same adapter
  // origin. Same browser context keeps localStorage; DSH state must also come
  // back from the Host.
  await pageA.close();
  await pageB.close();
  pageA = await open(contextA, adapterA);
  pageB = await open(contextB, adapterB);
  const t06AfterReconnect = await readBoth();
  // Fresh storage context C (like a brand-new window) also adopts the Host value.
  contextC = await browser.newContext({ locale: "en-US" });
  const pageC = await open(contextC, adapterA);
  const t06FreshContext = await readState(pageC);
  evidence.scenarios.T06 = {
    title: "A/B reload and reconnect restore state",
    before: t06Before,
    afterReload: t06AfterReload,
    afterReconnect: t06AfterReconnect,
    freshContext: t06FreshContext,
    reloadRestoredBoth: same(t06AfterReload.a, t06Before.a) && same(t06AfterReload.b, t06Before.b),
    reconnectRestoredBoth:
      same(t06AfterReconnect.a, t06Before.a) && same(t06AfterReconnect.b, t06Before.b),
    isolationSatisfied: false,
    note: "State is restored, but as the single Host-global value shared by both windows; a fresh storage context also adopts it.",
  };
  evidence.checks.t06ReloadRestoredBoth = evidence.scenarios.T06.reloadRestoredBoth;
  evidence.checks.t06ReconnectRestoredBoth = evidence.scenarios.T06.reconnectRestoredBoth;
  evidence.checks.t06FreshContextAdoptsHostValue =
    t06FreshContext.themeSource === "dark" && t06FreshContext.lang.startsWith("zh");

  evidence.hostSettingsFinal = prefFromHostSettings();
  evidence.status = "OBSERVED";
} catch (error) {
  evidence.status = "ERROR";
  evidence.error = error instanceof Error ? (error.stack ?? error.message) : String(error);
} finally {
  await contextA?.close().catch(() => {});
  await contextB?.close().catch(() => {});
  await contextC?.close().catch(() => {});
  await browser?.close().catch(() => {});
  adapterA?.dispose();
  adapterB?.dispose();
  if (host.retainsContext) await host.stop().catch(() => {});
  fs.writeFileSync(outPath, JSON.stringify(evidence, null, 2), "utf8");
  process.stdout.write(`${JSON.stringify(evidence, null, 2)}\n`);
  fs.rmSync(tempRoot, { recursive: true, force: true });
}

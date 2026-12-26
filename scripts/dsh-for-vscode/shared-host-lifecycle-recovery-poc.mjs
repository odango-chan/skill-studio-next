#!/usr/bin/env node
/**
 * Round-3 Shared Host lifecycle recovery POC (L11 recovery + L12).
 *
 * One real pinned DSH 0.2.2-rc.5 Host, two independent LocalAdapter origins
 * (A, B), two real DSH Web clients with different Workspaces and Sessions.
 *
 * Covered here:
 *  - L11 diagnosis: killing the single shared Host leaves BOTH adapters
 *    answering 502; there is no supervisor in the POC harness (unlike the
 *    production per-window InstanceManager), so nothing restarts it.
 *  - L11 recovery: a supervisor-owned restart with a single in-flight promise
 *    (two windows call it concurrently -> one new Host), then the real
 *    LocalAdapter is recreated on the same port (same browser origin) and the
 *    real DSH client reconnects. Sessions/Workspace membership must survive.
 *  - L12: closing the last window leaves the supervisor-owned Host alive
 *    (explicit policy), a fresh window can still read the Session catalogue,
 *    and only an explicit supervisor stop ends the Host.
 *
 * This is an isolated research POC; no production architecture file is edited.
 */
import { spawnSync } from "node:child_process";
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
import {
  isProbeFailed,
  probeWindowsListener,
} from "../../extensions/dsh-for-vscode/dist/src/instance/probes.js";
import { authenticateWithLaunchUrl } from "../../extensions/dsh-for-vscode/dist/src/transport/dsh-auth.js";
import { startLocalAdapter } from "../../extensions/dsh-for-vscode/dist/src/transport/local-adapter.js";

const launcher = process.env.SSN_DSH_LAUNCHER || "";
const playwrightPackage = process.env.SSN_PLAYWRIGHT_PACKAGE || "";
const repoRoot = path.resolve(
  path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/u, "$1")),
  "../..",
);
const outPath =
  process.env.SSN_LIFECYCLE_POC_EVIDENCE_PATH?.trim() ||
  path.join(repoRoot, "artifacts/shared-host-lifecycle-recovery-poc/evidence.json");
fs.mkdirSync(path.dirname(outPath), { recursive: true });
const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ssn-shared-host-lifecycle-"));
const dshHome = path.join(tempRoot, "dsh-home");
const projectA = path.join(tempRoot, "project-a");
const projectB = path.join(tempRoot, "project-b");
for (const directory of [dshHome, projectA, projectB]) fs.mkdirSync(directory, { recursive: true });
fs.writeFileSync(
  path.join(dshHome, "settings.yaml"),
  "ui-settings-general:\n  welcomeNoticeVersion: '2026-09-28.1'\n",
  "utf8",
);

const timeoutMs = 30_000;
const { chromium } = await import(pathToFileURL(path.join(playwrightPackage, "index.mjs")).href);
const evidence = {
  kind: "shared-host-lifecycle-recovery-poc",
  round: 3,
  dshVersion: "0.2.2-rc.5",
  policy: {
    owner: "shared Host supervisor (harness for this POC; not yet a product component)",
    lastWindow:
      "supervisor-owned; last-window close does not stop the Host (warm reuse); explicit stop required",
  },
  checks: {},
  steps: {},
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const isAlive = (pid) => {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const isPortListening = async (port) => {
  const net = await import("node:net");
  return await new Promise((resolve) => {
    const socket = net.connect({ host: "127.0.0.1", port });
    const finish = (value) => {
      socket.destroy();
      resolve(value);
    };
    socket.setTimeout(1000, () => finish(false));
    socket.once("connect", () => finish(true));
    socket.once("error", () => finish(false));
  });
};
const readJson = (file) => {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
};
const workspaceCatalogue = () => {
  const stored = readJson(path.join(dshHome, "storages", "workspace.json"));
  const workspaces = stored?.tables?.workspaces ?? {};
  return Object.entries(workspaces).map(([workspaceId, workspace]) => ({
    workspaceId,
    path: workspace.path,
    title: workspace.title,
    sessionIds: workspace.sessionIds ?? [],
  }));
};

let host = null;
let hostAuth = null;
let hostServicePid = null;
let adapterA = null;
let adapterB = null;
let browser = null;
let contextA = null;
let contextB = null;
let pageA = null;
let pageB = null;
let contextFresh = null;
let freshAdapter = null;

const launchHost = async (label, reuseProfile) => {
  const instance = new DshHostProcess({
    platform: process.platform,
    env: { ...process.env, DSH_HOME: dshHome },
    log: () => {},
  });
  const launched = await instance.start({
    launcher: { command: launcher, args: [], label: "pinned-dsh-cli" },
    args: buildDshWebArgs({
      profile: MANAGED_PROFILE,
      ...(reuseProfile ? {} : { fromDefaultProfile: MANAGED_PROFILE_TEMPLATE }),
      extraArgs: ["--trusted-host", "shared-host-poc.invalid"],
    }),
    timeoutMs: 120_000,
    dshHome,
    instanceId: randomUUID(),
    instanceDirectory: path.join(tempRoot, `instance-${label}`),
    cwd: tempRoot,
  });
  const auth = await authenticateWithLaunchUrl(launched.url, { timeoutMs: 10_000, retries: 12 });
  const listener = await probeWindowsListener(launched.port);
  const servicePid = listener && !isProbeFailed(listener) ? listener.pid : null;
  return {
    host: instance,
    auth,
    servicePid,
    wrapperPid: launched.pid,
    port: launched.port,
    authority: auth.authority,
  };
};

const waitForComposer = async (page) => {
  await page
    .locator('[data-composer-input][contenteditable="true"]')
    .first()
    .waitFor({ state: "visible", timeout: 60_000 });
  const dialog = page.locator('[role="dialog"] button[aria-label="Close"]');
  try {
    await dialog.first().waitFor({ state: "visible", timeout: 3_000 });
    const text = await page.locator('[role="dialog"]').first().innerText();
    if (text.includes("Sign in") || text.includes("Preview") || text.includes("Get started")) {
      await dialog.first().click();
      await page.locator('[role="dialog"]').first().waitFor({ state: "hidden", timeout: 5000 });
    }
  } catch {
    // no optional first-run dialog
  }
};

const selectedSession = (page) =>
  page.evaluate(() => {
    const raw = localStorage.getItem("dsh.sessions.current");
    if (!raw) return null;
    try {
      return JSON.parse(raw)?.sessionId ?? null;
    } catch {
      return null;
    }
  });
const waitSelectedSession = async (page, expected, label) => {
  const deadline = Date.now() + timeoutMs;
  let last = null;
  while (Date.now() < deadline) {
    last = await selectedSession(page);
    if (last === expected) return true;
    await sleep(200);
  }
  throw new Error(`${label}: selected session ${String(last)} != ${expected}`);
};
const openPage = async (context, adapter) => {
  const page = await context.newPage();
  await page.goto(adapter.baseUrl, { waitUntil: "load", timeout: 60_000 });
  await waitForComposer(page);
  return page;
};
const adoptWorkspace = async (page, directory) => {
  const previous = await selectedSession(page);
  await page.getByRole("button", { name: "Add workspace" }).click();
  const dialog = page.getByRole("dialog", { name: "Select Workspace Directory" });
  await dialog.waitFor({ timeout: 15_000 });
  await dialog.getByRole("button", { name: "Edit path", exact: true }).click();
  const input = dialog.locator('input[aria-label="Edit path"]');
  await input.fill(directory);
  await page.keyboard.press("Enter");
  await input.waitFor({ state: "detached", timeout: timeoutMs });
  await dialog.getByRole("button", { name: "Open", exact: true }).click();
  await dialog.waitFor({ state: "hidden", timeout: timeoutMs });
  await waitForComposer(page);
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const current = await selectedSession(page);
    if (typeof current === "string" && current !== previous) return current;
    await sleep(200);
  }
  throw new Error("workspace adoption did not select a new Session");
};
const sessionList = (page) =>
  page.evaluate(async () => {
    const response = await fetch("api/session/list", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        type: "client-request",
        rpcId: crypto.randomUUID(),
        method: "session/list",
        payload: { args: { _request: {} } },
      }),
    });
    const body = await response.json().catch(() => null);
    return { status: response.status, items: body?.result?.value?.items ?? [] };
  });
const summarizeList = (list) =>
  list.items.map((item) => ({
    sessionId: item.sessionId,
    cwd: item.cwd ?? null,
    workingDirectory: item.projections?.values?.workingDirectory ?? null,
    blank: item.blank ?? null,
  }));
const submitPrompt = async (page, expectedSessionId, text) => {
  const responsePromise = page.waitForResponse(
    (response) =>
      response.url().includes("/api/session/prompt") && response.request().method() === "POST",
    { timeout: timeoutMs },
  );
  const composer = page.locator('[data-composer-input][contenteditable="true"]').first();
  await composer.fill(text);
  await composer.press("Enter");
  const response = await responsePromise;
  const wire = response.request().postDataJSON();
  const payload = wire?.payload?.args?.request ?? wire?.request ?? wire;
  const body = await response.json().catch(() => null);
  return {
    status: response.status(),
    accepted: body?.result?.value?.accepted === true,
    sessionId: payload?.sessionId ?? null,
    expectedSessionId,
  };
};
const probeAdapterAfterKill = (page) =>
  page.evaluate(async () => {
    const startedAt = Date.now();
    try {
      const response = await fetch("api/session/list", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          type: "client-request",
          rpcId: crypto.randomUUID(),
          method: "session/list",
          payload: { args: { _request: {} } },
        }),
      });
      return {
        status: response.status,
        body: (await response.text()).slice(0, 240),
        elapsedMs: Date.now() - startedAt,
      };
    } catch (error) {
      return { error: String(error), elapsedMs: Date.now() - startedAt };
    }
  });

try {
  const first = await launchHost("1", false);
  host = first.host;
  hostAuth = first.auth;
  hostServicePid = first.servicePid;
  evidence.steps.initialHost = {
    authority: first.authority,
    port: first.port,
    wrapperPid: first.wrapperPid,
    servicePid: first.servicePid,
    listening: await isPortListening(first.port),
  };
  const common = { authority: hostAuth.authority, port: hostAuth.port, cookie: hostAuth.cookie };
  adapterA = await startLocalAdapter({
    host: common,
    token: randomBytes(12).toString("hex"),
    log: () => {},
  });
  adapterB = await startLocalAdapter({
    host: common,
    token: randomBytes(12).toString("hex"),
    log: () => {},
  });
  browser = await chromium.launch({
    headless: true,
    ...(process.env.SSN_PLAYWRIGHT_CHANNEL ? { channel: process.env.SSN_PLAYWRIGHT_CHANNEL } : {}),
  });
  contextA = await browser.newContext({ locale: "en-US" });
  contextB = await browser.newContext({ locale: "en-US" });
  pageA = await openPage(contextA, adapterA);
  pageB = await openPage(contextB, adapterB);
  const sessionA = await adoptWorkspace(pageA, projectA);
  const sessionB = await adoptWorkspace(pageB, projectB);
  evidence.steps.beforeCrash = {
    sessionA,
    sessionB,
    adapterAPort: adapterA.port,
    adapterBPort: adapterB.port,
    adapterAOrigin: adapterA.origin ?? null,
    adapterBOrigin: adapterB.origin ?? null,
    sessionList: summarizeList(await sessionList(pageA)),
    workspaceCatalogue: workspaceCatalogue(),
  };
  evidence.checks.distinctSessionsBeforeCrash =
    sessionA !== sessionB && Boolean(sessionA) && Boolean(sessionB);

  // --- L11: kill the shared Host service. Both adapters must fail (no supervisor). ---
  const killed = spawnSync("taskkill", ["/PID", String(hostServicePid), "/F"], {
    windowsHide: true,
    stdio: "ignore",
  });
  const killDeadline = Date.now() + 15_000;
  while (Date.now() < killDeadline && (await isPortListening(first.port))) await sleep(250);
  await sleep(500);
  const afterKill = {
    killExitCode: killed.status,
    portListening: await isPortListening(first.port),
    serviceAlive: isAlive(hostServicePid),
    wrapperAlive: isAlive(first.wrapperPid),
  };
  const probeA = await probeAdapterAfterKill(pageA);
  const probeB = await probeAdapterAfterKill(pageB);
  evidence.steps.afterHostKill = { afterKill, probeA, probeB };
  evidence.checks.l11BeforeRecoveryBothWindowsAffected =
    killed.status === 0 &&
    !afterKill.portListening &&
    probeA.status === 502 &&
    probeB.status === 502;

  // --- L11 recovery: a single in-flight supervisor restart shared by two callers. ---
  let restartInFlight = null;
  let hostLaunchCount = 0;
  const ensureSharedHostRestarted = () => {
    if (restartInFlight === null) {
      hostLaunchCount += 1;
      restartInFlight = launchHost("2", true).then((next) => {
        host = next.host;
        hostAuth = next.auth;
        hostServicePid = next.servicePid;
        return next;
      });
    }
    return restartInFlight;
  };
  const restartStartedAt = Date.now();
  const [restartA, restartB] = await Promise.all([
    ensureSharedHostRestarted(),
    ensureSharedHostRestarted(),
  ]);
  const restartMs = Date.now() - restartStartedAt;
  evidence.steps.restart = {
    sameResult: restartA === restartB,
    hostLaunchCount,
    restartMs,
    old: { authority: first.authority, port: first.port, servicePid: first.servicePid },
    next: {
      authority: restartA.authority,
      port: restartA.port,
      servicePid: restartA.servicePid,
      wrapperPid: restartA.wrapperPid,
      listening: await isPortListening(restartA.port),
      serviceAlive: isAlive(restartA.servicePid),
    },
  };
  evidence.checks.l11SingleRestartForConcurrentCallers =
    hostLaunchCount === 1 &&
    restartA === restartB &&
    restartA.port !== first.port &&
    (await isPortListening(restartA.port)) &&
    isAlive(restartA.servicePid);

  // --- Real LocalAdapter reconnect: same port (same browser origin), new Host cookie. ---
  const reconnectWindow = async (win) => {
    const previousPort = win.adapter.port;
    win.adapter.dispose();
    await sleep(300);
    const nextAdapter = await startLocalAdapter({
      host: { authority: hostAuth.authority, port: hostAuth.port, cookie: hostAuth.cookie },
      token: randomBytes(12).toString("hex"),
      preferredPort: previousPort,
      log: () => {},
    });
    win.adapter = nextAdapter;
    await win.page.goto(nextAdapter.baseUrl, { waitUntil: "load", timeout: 60_000 });
    await waitForComposer(win.page);
    return nextAdapter;
  };
  const winA = { adapter: adapterA, page: pageA };
  const winB = { adapter: adapterB, page: pageB };
  await Promise.all([reconnectWindow(winA), reconnectWindow(winB)]);
  adapterA = winA.adapter;
  adapterB = winB.adapter;
  const restoredSelectionA = await selectedSession(pageA);
  const restoredSelectionB = await selectedSession(pageB);
  await waitSelectedSession(pageA, sessionA, "A session restore after host restart");
  await waitSelectedSession(pageB, sessionB, "B session restore after host restart");
  const listAfterRestart = summarizeList(await sessionList(pageA));
  const promptAfterRestartA = await submitPrompt(
    pageA,
    sessionA,
    `SSN-R3-A-AFTER-HOST-RESTART-${randomUUID().slice(0, 8)}`,
  );
  const promptAfterRestartB = await submitPrompt(
    pageB,
    sessionB,
    `SSN-R3-B-AFTER-HOST-RESTART-${randomUUID().slice(0, 8)}`,
  );
  evidence.steps.afterReconnect = {
    restoredSelectionA,
    restoredSelectionB,
    expectedA: sessionA,
    expectedB: sessionB,
    adapterAPort: adapterA.port,
    adapterBPort: adapterB.port,
    samePortsAsBefore:
      adapterA.port === evidence.steps.beforeCrash.adapterAPort &&
      adapterB.port === evidence.steps.beforeCrash.adapterBPort,
    sessionList: listAfterRestart,
    workspaceCatalogue: workspaceCatalogue(),
    promptAfterRestartA,
    promptAfterRestartB,
  };
  evidence.checks.l11ReconnectRestoresOwnSessionAndPromptRouting =
    restoredSelectionA === sessionA &&
    restoredSelectionB === sessionB &&
    promptAfterRestartA.accepted &&
    promptAfterRestartA.sessionId === sessionA &&
    promptAfterRestartB.accepted &&
    promptAfterRestartB.sessionId === sessionB &&
    listAfterRestart.some((row) => row.sessionId === sessionA) &&
    listAfterRestart.some((row) => row.sessionId === sessionB) &&
    workspaceCatalogue().some((ws) => ws.sessionIds.includes(sessionA)) &&
    workspaceCatalogue().some((ws) => ws.sessionIds.includes(sessionB));

  // --- L12: last window exit. Policy: supervisor-owned Host stays warm. ---
  await pageA.close();
  await pageB.close();
  adapterA.dispose();
  adapterB.dispose();
  adapterA = null;
  adapterB = null;
  await sleep(1500);
  const afterLastWindow = {
    hostListening: await isPortListening(hostAuth.port),
    hostServiceAlive: isAlive(hostServicePid),
  };
  freshAdapter = await startLocalAdapter({
    host: { authority: hostAuth.authority, port: hostAuth.port, cookie: hostAuth.cookie },
    token: randomBytes(12).toString("hex"),
    log: () => {},
  });
  contextFresh = await browser.newContext({ locale: "en-US" });
  const freshPage = await openPage(contextFresh, freshAdapter);
  const freshList = summarizeList(await sessionList(freshPage));
  evidence.steps.afterLastWindow = {
    ...afterLastWindow,
    policy: evidence.policy.lastWindow,
    freshWindowSeesSessions: freshList,
    catalogue: workspaceCatalogue(),
  };
  evidence.checks.l12LastWindowLeavesSupervisorHostWarm =
    afterLastWindow.hostListening &&
    afterLastWindow.hostServiceAlive &&
    freshList.some((row) => row.sessionId === sessionA) &&
    freshList.some((row) => row.sessionId === sessionB);
  await contextFresh.close();
  contextFresh = null;
  freshAdapter.dispose();
  freshAdapter = null;

  // Explicit stop is the only thing that ends the supervisor-owned Host.
  const stopped = await host.stop();
  await sleep(500);
  evidence.steps.explicitStop = {
    stopped: stopped.stopped === true,
    reason: stopped.reason ?? null,
    serviceGone: stopped.serviceGone ?? null,
    portListening: await isPortListening(hostAuth.port),
    serviceAlive: isAlive(hostServicePid),
  };
  evidence.checks.l12ExplicitStopEndsHost =
    stopped.stopped === true && !(await isPortListening(hostAuth.port)) && !isAlive(hostServicePid);

  evidence.status = "PASS";
} catch (error) {
  evidence.status = "FAIL";
  evidence.error = error instanceof Error ? (error.stack ?? error.message) : String(error);
} finally {
  await contextA?.close().catch(() => {});
  await contextB?.close().catch(() => {});
  await contextFresh?.close().catch(() => {});
  await browser?.close().catch(() => {});
  adapterA?.dispose();
  adapterB?.dispose();
  freshAdapter?.dispose();
  if (host?.retainsContext) await host.stop().catch(() => {});
  if (hostServicePid && isAlive(hostServicePid)) {
    spawnSync("taskkill", ["/PID", String(hostServicePid), "/F"], {
      windowsHide: true,
      stdio: "ignore",
    });
  }
  fs.writeFileSync(outPath, JSON.stringify(evidence, null, 2), "utf8");
  process.stdout.write(`${JSON.stringify(evidence, null, 2)}\n`);
  fs.rmSync(tempRoot, { recursive: true, force: true });
  if (evidence.status !== "PASS") process.exitCode = 1;
}

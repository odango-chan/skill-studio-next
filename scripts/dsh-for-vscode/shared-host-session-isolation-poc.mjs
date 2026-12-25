#!/usr/bin/env node
/**
 * Real Windows DSH multi-client Session isolation POC.
 *
 * One real pinned DSH Host, two independent browser origins/adapters, two
 * Workspaces and Sessions. The test verifies per-client current-Session
 * selection, Host-global Workspace catalogue propagation, concurrent prompt
 * admission routing, and close/reconnect isolation.
 *
 * The CI DSH_HOME is disposable and has no model credentials. Prompt requests
 * are verified at Host admission (sessionId + accepted receipt); successful
 * model responses and tool execution are explicitly outside this gate.
 */

import { randomBytes, randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { downloadAndUnzipVSCode, runTests } from "@vscode/test-electron";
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
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const timeoutMs = 30_000;

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function failureScreenshotPath() {
  const evidencePath = process.env.SSN_POC_EVIDENCE_PATH;
  if (!evidencePath) return null;
  const parsed = path.parse(evidencePath);
  return path.join(parsed.dir, `${parsed.name}-failure.png`);
}

async function waitForSelectedSession(page, expected) {
  await page.waitForFunction(
    (sessionId) => {
      const raw = localStorage.getItem("dsh.sessions.current");
      if (!raw) return false;
      try {
        return JSON.parse(raw)?.sessionId === sessionId;
      } catch {
        return false;
      }
    },
    expected,
    { timeout: timeoutMs },
  );
}

async function selectedSession(page) {
  return await page.evaluate(() => {
    const raw = localStorage.getItem("dsh.sessions.current");
    if (!raw) return null;
    try {
      return JSON.parse(raw)?.sessionId ?? null;
    } catch {
      return null;
    }
  });
}

async function openDshPage(browserContext, adapter) {
  const page = await browserContext.newPage();
  await page.goto(adapter.baseUrl, { waitUntil: "load", timeout: timeoutMs });
  await page.waitForSelector('[class*="frame"]', { timeout: timeoutMs });
  await page.getByRole("button", { name: "Add workspace" }).waitFor({
    state: "visible",
    timeout: timeoutMs,
  });
  // The Get started modal is mounted asynchronously after the app shell.
  // Wait for its optional Close control instead of checking count() immediately,
  // which can race the first-run modal and leave it intercepting all clicks.
  const firstRunClose = page.locator('[role="dialog"] button[aria-label="Close"]');
  try {
    await firstRunClose.waitFor({ state: "visible", timeout: 8_000 });
    const dialogText = await page.locator('[role="dialog"]').innerText();
    if (
      dialogText.includes("Sign in to your DeepSeek account") &&
      dialogText.includes("Add API Key")
    ) {
      await firstRunClose.click();
      await page.locator('[role="dialog"]').waitFor({ state: "hidden", timeout: timeoutMs });
    }
  } catch (error) {
    if (!(error instanceof Error) || !error.message.includes("Timeout")) {
      throw error;
    }
  }
  return page;
}

async function visibleOverlayDetails(page) {
  return await page.locator('[role="dialog"]').evaluateAll((dialogs) =>
    dialogs.map((dialog) => ({
      text: dialog.textContent,
      buttons: [...dialog.querySelectorAll("button")].map((button) => ({
        text: button.textContent,
        label: button.getAttribute("aria-label"),
        disabled: button.disabled,
      })),
    })),
  );
}

async function adoptWorkspace(page, directory) {
  const previousSessionId = await selectedSession(page);
  try {
    await page.getByRole("button", { name: "Add workspace" }).click();
  } catch (error) {
    const diagnostics = {
      url: page.url(),
      dialogs: await visibleOverlayDetails(page),
      bodyText: (await page.locator("body").innerText()).slice(0, 5000),
    };
    process.stdout.write(`Workspace action blocked: ${JSON.stringify(diagnostics)}\n`);
    const screenshotPath = failureScreenshotPath();
    if (screenshotPath) {
      await page.screenshot({ path: screenshotPath, fullPage: true }).catch(() => {});
    }
    throw error;
  }
  const dialog = page.getByRole("dialog", { name: "Select Workspace Directory" });
  try {
    await dialog.waitFor({ timeout: 10_000 });
  } catch (error) {
    const diagnostics = {
      url: page.url(),
      dialogs: await visibleOverlayDetails(page),
      bodyText: (await page.locator("body").innerText()).slice(0, 7000),
      buttons: await page.getByRole("button").evaluateAll((buttons) =>
        buttons.map((button) => ({
          text: button.textContent,
          label: button.getAttribute("aria-label"),
          disabled: button.disabled,
        })),
      ),
    };
    process.stdout.write(`Workspace picker did not open: ${JSON.stringify(diagnostics)}\\n`);
    const screenshotPath = failureScreenshotPath();
    if (screenshotPath) {
      await page.screenshot({ path: screenshotPath, fullPage: true }).catch(() => {});
    }
    throw error;
  }
  await dialog.getByRole("button", { name: "Edit path", exact: true }).click();
  const pathInput = dialog.locator('input[aria-label="Edit path"]');
  await pathInput.fill(directory);
  await page.keyboard.press("Enter");
  await pathInput.waitFor({ state: "detached", timeout: timeoutMs });
  await dialog.getByRole("button", { name: "Open", exact: true }).click();
  await dialog.waitFor({ state: "hidden", timeout: timeoutMs });
  await page.locator('[data-composer-input][contenteditable="true"]').first().waitFor({
    state: "visible",
    timeout: timeoutMs,
  });
  await page.waitForFunction(
    (oldSessionId) => {
      const raw = localStorage.getItem("dsh.sessions.current");
      if (!raw) return false;
      try {
        const current = JSON.parse(raw)?.sessionId;
        return typeof current === "string" && current !== oldSessionId;
      } catch {
        return false;
      }
    },
    previousSessionId,
    { timeout: timeoutMs },
  );
  return await selectedSession(page);
}

async function submitAndCapture(page, expectedSessionId, prompt) {
  // Observe the browser's real request/response without replaying it through
  // Playwright route.fetch(). route.fetch() creates a second non-browser request
  // and strips browser-authored Sec-Fetch metadata; the LocalAdapter correctly
  // rejects that replay as "adapter access denied".
  const responsePromise = page.waitForResponse(
    (response) =>
      response.url().includes("/api/session/prompt") && response.request().method() === "POST",
    { timeout: timeoutMs },
  );
  const composer = page.locator('[data-composer-input][contenteditable="true"]').first();
  await composer.fill(prompt);
  await composer.press("Enter");
  const response = await responsePromise;
  const wirePayload = response.request().postDataJSON();
  const payload = wirePayload?.payload?.args?.request ?? wirePayload?.request ?? wirePayload;
  const status = response.status();
  const body = await response.json();
  assert(status === 200, `prompt admission returned HTTP ${status}`);
  assert(body?.result?.ok === true, `prompt admission failed: ${JSON.stringify(body)}`);
  assert(body.result.value?.accepted === true, "Host did not acknowledge prompt admission");
  assert(
    payload?.sessionId === expectedSessionId,
    `prompt was routed to ${String(payload?.sessionId)}, expected ${expectedSessionId}; wire body: ${JSON.stringify(wirePayload)}`,
  );
  return { sessionId: payload.sessionId, requestId: payload.requestId };
}

async function main() {
  if (process.platform !== "win32") throw new Error("This real DSH Session POC is Windows-only.");
  if (!launcher || !fs.existsSync(launcher)) throw new Error("SSN_DSH_LAUNCHER is missing.");
  if (!playwrightPackage || !fs.existsSync(path.join(playwrightPackage, "index.mjs"))) {
    throw new Error("SSN_PLAYWRIGHT_PACKAGE must point to an installed Playwright package.");
  }

  const { chromium } = await import(pathToFileURL(path.join(playwrightPackage, "index.mjs")).href);
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ssn-shared-host-session-"));
  const dshHome = path.join(tempRoot, "dsh-home");
  const projectsRoot = path.join(tempRoot, "projects");
  const workspaceA1 = path.join(projectsRoot, "window-a-one");
  const workspaceA2 = path.join(projectsRoot, "window-a-two");
  const workspaceB1 = path.join(projectsRoot, "window-b-one");
  for (const directory of [dshHome, workspaceA1, workspaceA2, workspaceB1]) {
    fs.mkdirSync(directory, { recursive: true });
  }
  // A real empty DSH_HOME shows the versioned Preview Notice as a blocking
  // first-run modal. Pre-acknowledge only that non-authentication notice, the
  // same way the upstream Web e2e scaffold does; do not seed credentials.
  fs.writeFileSync(
    path.join(dshHome, "settings.yaml"),
    "ui-settings-general:\n  welcomeNoticeVersion: '2026-09-28.1'\n",
    "utf8",
  );

  const host = new DshHostProcess({
    platform: process.platform,
    env: { ...process.env, DSH_HOME: dshHome },
    log: (event) => {
      if (event === "dshHost.launched") process.stdout.write("Real DSH Host launched.\n");
    },
  });
  let adapterA = null;
  let adapterB = null;
  let browser = null;
  let contextA = null;
  let contextB = null;
  let keepTemp = false;
  const startedAt = Date.now();

  try {
    const launched = await host.start({
      launcher: { command: launcher, args: [], label: "pinned-dsh-cli" },
      args: buildDshWebArgs({
        profile: MANAGED_PROFILE,
        fromDefaultProfile: MANAGED_PROFILE_TEMPLATE,
        // Windows CI is headless. A loopback-bound Windows DSH Host normally
        // selects the native OS folder chooser, which cannot be driven by
        // Playwright. Trusting this inert test-only authority makes the adaptive
        // picker select its in-app browse surface while the listener stays
        // loopback-only and all actual test requests still use 127.0.0.1.
        extraArgs: ["--trusted-host", "shared-host-poc.invalid"],
      }),
      timeoutMs: 120_000,
      dshHome,
      instanceId: randomUUID(),
      instanceDirectory: tempRoot,
      cwd: repoRoot,
    });
    const authenticated = await authenticateWithLaunchUrl(launched.url, {
      timeoutMs: 10_000,
      retries: 12,
    });
    assert(authenticated.authority === `127.0.0.1:${launched.port}`, "DSH auth authority mismatch");

    const commonHost = {
      authority: authenticated.authority,
      port: authenticated.port,
      cookie: authenticated.cookie,
      source: authenticated.source,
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
    assert(adapterA.origin !== adapterB.origin, "the two browser origins are not isolated");

    // Separate real VS Code processes and extension hosts, using a disposable
    // test extension rather than changing production host ownership.
    const fixture = path.join(tempRoot, "vscode-fixture");
    fs.mkdirSync(fixture);
    fs.writeFileSync(
      path.join(fixture, "package.json"),
      JSON.stringify({
        name: "shared-host-probe",
        publisher: "ssn-poc",
        version: "0.0.1",
        engines: { vscode: "^1.100.0" },
        main: "./extension.cjs",
      }),
    );
    fs.writeFileSync(path.join(fixture, "extension.cjs"), "exports.activate = () => {};\n");
    fs.writeFileSync(
      path.join(fixture, "test.cjs"),
      `
const fs = require("node:fs");
const path = require("node:path");
const vscode = require("vscode");
exports.run = async () => {
  const config = JSON.parse(fs.readFileSync(process.env.SSN_SHARED_PROBE_CONFIG, "utf8"));
  const { startLocalAdapter } = require(config.adapterModule);
  const start = Date.now();
  const adapter = await startLocalAdapter({ host: config.host, token: config.token, log: () => {} });
  try {
    const response = await fetch(adapter.baseUrl);
    if (!response.ok) throw new Error("Adapter boot failed: " + response.status);
    await response.text();
    const workspace = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    if (!workspace || path.resolve(workspace).toLowerCase() !== path.resolve(config.workspace).toLowerCase()) throw new Error("Wrong workspace");
    fs.writeFileSync(config.result, JSON.stringify({ pid: process.pid, origin: adapter.origin, workspace, attachMs: Date.now() - start, rss: process.memoryUsage().rss }));
    const deadline = Date.now() + 60000;
    while (!fs.existsSync(config.peerResult)) {
      if (Date.now() > deadline) throw new Error("Peer extension host did not attach");
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    const peer = JSON.parse(fs.readFileSync(config.peerResult, "utf8"));
    if (peer.pid === process.pid || peer.origin === adapter.origin) throw new Error("Extension hosts or adapters not independent");
  } finally { adapter.dispose(); }
};
`,
    );
    delete process.env.ELECTRON_RUN_AS_NODE;
    const vscodeExecutablePath = await downloadAndUnzipVSCode({
      version: "1.150.0",
      cachePath: path.join(os.tmpdir(), "skill-studio-next-vscode-cache"),
    });
    const probeResults = ["a", "b"].map((id) => path.join(tempRoot, "probe-" + id + ".json"));
    const probes = await Promise.allSettled(
      [workspaceA1, workspaceB1].map(async (workspace, index) => {
        const configPath = path.join(tempRoot, "probe-config-" + index + ".json");
        fs.writeFileSync(
          configPath,
          JSON.stringify({
            adapterModule: path.join(
              repoRoot,
              "extensions/dsh-for-vscode/dist/src/transport/local-adapter.js",
            ),
            host: commonHost,
            token: randomBytes(12).toString("hex"),
            workspace,
            result: probeResults[index],
            peerResult: probeResults[1 - index],
          }),
        );
        await runTests({
          vscodeExecutablePath,
          extensionDevelopmentPath: fixture,
          extensionTestsPath: path.join(fixture, "test.cjs"),
          extensionTestsEnv: { SSN_SHARED_PROBE_CONFIG: configPath },
          launchArgs: [
            "--disable-workspace-trust",
            "--user-data-dir",
            path.join(tempRoot, "vscode-user-" + index),
            "--extensions-dir",
            path.join(tempRoot, "vscode-ext-" + index),
            workspace,
          ],
        });
      }),
    );
    assert(
      probes.every((probe) => probe.status === "fulfilled"),
      "Real VS Code dual extension host probe failed",
    );
    const extensionHostProbes = probeResults.map((file) =>
      JSON.parse(fs.readFileSync(file, "utf8")),
    );
    assert(
      extensionHostProbes[0].pid !== extensionHostProbes[1].pid,
      "Extension Host PID collision",
    );

    browser = await chromium.launch({
      headless: true,
      ...(process.env.SSN_PLAYWRIGHT_CHANNEL
        ? { channel: process.env.SSN_PLAYWRIGHT_CHANNEL }
        : {}),
    });
    contextA = await browser.newContext({ locale: "en-US" });
    contextB = await browser.newContext({ locale: "en-US" });
    let pageA = await openDshPage(contextA, adapterA);
    const pageB = await openDshPage(contextB, adapterB);

    const sessionA1 = await adoptWorkspace(pageA, workspaceA1);
    const sessionB1 = await adoptWorkspace(pageB, workspaceB1);
    assert(
      sessionA1 && sessionB1 && sessionA1 !== sessionB1,
      "A/B did not receive distinct real Session IDs",
    );

    // Host-global Workspace catalogue: B must observe A's later Workspace.
    // Client-local navigation: B's selected Session must remain B1.
    const sessionA2 = await adoptWorkspace(pageA, workspaceA2);
    assert(
      sessionA2 && sessionA2 !== sessionA1,
      "A's second Workspace did not create a new Session",
    );
    assert(sessionA2 !== sessionB1, "A's second Session collided with B's Session");
    await pageB.getByText("window-a-two", { exact: false }).first().waitFor({ timeout: timeoutMs });
    assert(
      (await selectedSession(pageB)) === sessionB1,
      "A's Workspace creation changed B's selected Session",
    );

    // Both real Web clients submit at once. The Host must acknowledge each
    // request against the Session selected in that browser's own origin.
    const [promptA, promptB] = await Promise.all([
      submitAndCapture(pageA, sessionA2, "Shared Host POC: prompt from Window A."),
      submitAndCapture(pageB, sessionB1, "Shared Host POC: prompt from Window B."),
    ]);
    assert(promptA.sessionId !== promptB.sessionId, "concurrent prompts converged on one Session");

    // Close A's browser page while B remains active, then prove B can still
    // submit to its own Session and keep its own current selection.
    await pageA.close();
    const promptBAfterAClose = await submitAndCapture(
      pageB,
      sessionB1,
      "Shared Host POC: Window B remains active after Window A closes.",
    );
    assert(promptBAfterAClose.sessionId === sessionB1, "B lost its Session after A closed");

    // Reconnect A through the same per-window adapter origin. Its own
    // localStorage selection must restore A2, not B1.
    pageA = await openDshPage(contextA, adapterA);
    await waitForSelectedSession(pageA, sessionA2);
    await pageA.locator('[data-composer-input][contenteditable="true"]').first().waitFor({
      state: "visible",
      timeout: timeoutMs,
    });
    assert(
      (await selectedSession(pageA)) === sessionA2,
      "A did not restore its own Session after reconnect",
    );
    assert(
      (await selectedSession(pageB)) === sessionB1,
      "A reconnect changed B's selected Session",
    );

    const result = {
      kind: "real-dsh-shared-host-session-isolation-poc",
      dshVersion: "0.2.2-rc.5",
      oneHost: true,
      twoIndependentBrowserOrigins: true,
      extensionHostProbes,
      extensionHostSessionUiIsolation: "NOT_RUN",
      workspaces: { windowA: [workspaceA1, workspaceA2], windowB: [workspaceB1] },
      sessions: { windowA1: sessionA1, windowA2: sessionA2, windowB1: sessionB1 },
      distinctSessionIds: new Set([sessionA1, sessionA2, sessionB1]).size === 3,
      hostGlobalWorkspaceCatalogVisibleAcrossClients: true,
      perClientCurrentSessionSelectionIsolated: true,
      concurrentPromptAdmissions: [promptA, promptB],
      windowBContinuesAfterWindowAClose: true,
      windowARestoresOwnSessionAfterReconnect: true,
      modelResponsesAndToolExecution: "NOT_TESTED_NO_MODEL_CREDENTIALS",
      elapsedMs: Date.now() - startedAt,
    };
    const serialized = `${JSON.stringify(result, null, 2)}\n`;
    process.stdout.write(serialized);
    if (process.env.SSN_POC_EVIDENCE_PATH) {
      fs.writeFileSync(process.env.SSN_POC_EVIDENCE_PATH, serialized, "utf8");
    }
  } catch (error) {
    keepTemp = true;
    throw error;
  } finally {
    await contextA?.close().catch(() => {});
    await contextB?.close().catch(() => {});
    await browser?.close().catch(() => {});
    adapterA?.dispose();
    adapterB?.dispose();
    if (host.retainsContext) {
      const stopped = await host.stop();
      if (!stopped.stopped) {
        keepTemp = true;
        process.stderr.write(
          `DSH stop not confirmed (reason=${stopped.reason}, serviceGone=${String(stopped.serviceGone)}). Temporary DSH_HOME retained.\n`,
        );
      }
    }
    if (!keepTemp) {
      fs.rmSync(tempRoot, { recursive: true, force: true });
    } else {
      process.stderr.write(
        "Temporary POC directory retained because cleanup was not fully confirmed.\n",
      );
    }
  }
}

main().catch((error) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});

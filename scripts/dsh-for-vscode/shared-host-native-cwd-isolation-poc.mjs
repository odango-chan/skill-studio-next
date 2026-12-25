#!/usr/bin/env node
/**
 * Issue #32 second-round: DSH-native Session working-directory isolation POC.
 *
 * One real DSH 0.2.2-rc.5 Host, two independent browser clients behind separate
 * LocalAdapter origins, and two DSH Workspaces/Sessions. SKILL Studio's ca-mode
 * WorkspaceSync is not installed. A tiny test-only DSH Host plugin exposes one
 * route that calls only the native services:
 *
 *   ctx.agents.get(explicitSessionId)
 *   ctx.workingDirectory.get(agent.session)
 *   ctx.workingDirectory.set(agent, explicitPath)
 *
 * The POC proves that explicit Session-scoped native writes stay isolated under
 * concurrent and interleaved changes, survive Workspace and Session selection
 * changes, and restore after reload. It also records DSH Web's fresh-origin
 * default selection as an observation separate from the API-isolation checks.
 */

import { randomBytes, randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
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
const evidencePath =
  process.env.SSN_NATIVE_CWD_EVIDENCE_PATH?.trim() ||
  path.join(repoRoot, "artifacts/shared-host-native-cwd-poc/evidence.json");
const evidenceDirectory = path.dirname(evidencePath);
const keepTempOnSuccess = process.env.SSN_NATIVE_CWD_KEEP_TEMP === "1";
const timeoutMs = 60_000;

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function samePath(left, right) {
  if (typeof left !== "string" || typeof right !== "string" || left === "" || right === "") {
    return false;
  }
  const canonical = (value) => {
    try {
      return fs.realpathSync.native(value).replaceAll("\\", "/").replace(/\/+$/u, "").toLowerCase();
    } catch {
      return path.resolve(value).replaceAll("\\", "/").replace(/\/+$/u, "").toLowerCase();
    }
  };
  return canonical(left) === canonical(right);
}

function readJson(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch {
    return null;
  }
}

function selectedSession(page) {
  return page.evaluate(() => {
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
  await page.locator('[data-composer-input][contenteditable="true"]').first().waitFor({
    state: "visible",
    timeout: timeoutMs,
  });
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
    if (!(error instanceof Error) || !error.message.includes("Timeout")) throw error;
  }
  return page;
}

async function waitForComposer(page) {
  await page.locator('[data-composer-input][contenteditable="true"]').first().waitFor({
    state: "visible",
    timeout: timeoutMs,
  });
}

async function adoptWorkspace(page, directory) {
  const previous = await selectedSession(page);
  await page.getByRole("button", { name: "Add workspace" }).click();
  const dialog = page.getByRole("dialog", { name: "Select Workspace Directory" });
  await dialog.waitFor({ timeout: timeoutMs });
  await dialog.getByRole("button", { name: "Edit path", exact: true }).click();
  const input = dialog.locator('input[aria-label="Edit path"]');
  await input.fill(directory);
  await page.keyboard.press("Enter");
  await input.waitFor({ state: "detached", timeout: timeoutMs });
  await dialog.getByRole("button", { name: "Open", exact: true }).click();
  await dialog.waitFor({ state: "hidden", timeout: timeoutMs });
  await waitForComposer(page);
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
    previous,
    { timeout: timeoutMs },
  );
  await page.waitForTimeout(1000);
  return await selectedSession(page);
}

const probeSource = String.raw`
export const inject = ["webServer"];
export function apply(ctx) {
  const webServer = ctx.get("webServer");
  if (webServer === undefined) return;
  const readBody = (req) => new Promise((resolve) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
  });
  const send = (res, status, body) => {
    res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
    res.end(JSON.stringify(body));
  };
  webServer.register({
    kind: "exact",
    path: "/__poc/native/cwd",
    auth: "required",
    handler: async (req, res) => {
      try {
        const agents = ctx.get("agents");
        const workingDirectory = ctx.get("workingDirectory");
        if (agents === undefined || workingDirectory === undefined) {
          send(res, 501, { ok: false, error: "native-service-missing" });
          return;
        }
        const url = new URL(req.url ?? "/", "http://poc.invalid");
        let sessionId = url.searchParams.get("sessionId");
        let requestedPath = null;
        if (req.method === "POST") {
          const parsed = JSON.parse(await readBody(req));
          sessionId = typeof parsed.sessionId === "string" ? parsed.sessionId : sessionId;
          requestedPath = typeof parsed.path === "string" ? parsed.path : null;
        }
        if (typeof sessionId !== "string" || sessionId.length === 0) {
          send(res, 400, { ok: false, error: "session-id-required" });
          return;
        }
        const agent = agents.get(sessionId);
        if (agent === undefined) {
          send(res, 404, { ok: false, error: "session-not-live", sessionId });
          return;
        }
        const before = workingDirectory.get(agent.session);
        let after = before;
        if (req.method === "POST" && requestedPath !== null) {
          after = await workingDirectory.set(agent, requestedPath);
        }
        send(res, 200, {
          ok: true,
          sessionId,
          agentId: agent.id ?? null,
          sessionObjectId: agent.session?.id ?? null,
          before,
          after,
          readBack: workingDirectory.get(agent.session),
        });
      } catch (error) {
        send(res, 500, { ok: false, error: error instanceof Error ? error.message : String(error) });
      }
    },
  });
}
export default { inject, apply };
`;

function workspaceCatalogue(dshHome) {
  const stored = readJson(path.join(dshHome, "storages", "workspace.json"));
  const workspaces = stored?.tables?.workspaces ?? {};
  return Object.entries(workspaces).map(([workspaceId, workspace]) => ({
    workspaceId,
    path: workspace.path,
    title: workspace.title,
    sessionIds: workspace.sessionIds ?? [],
  }));
}

async function main() {
  assert(process.platform === "win32", "This real DSH POC is Windows-only.");
  assert(launcher && fs.existsSync(launcher), "SSN_DSH_LAUNCHER is missing.");
  assert(
    playwrightPackage && fs.existsSync(path.join(playwrightPackage, "index.mjs")),
    "SSN_PLAYWRIGHT_PACKAGE must point to Playwright.",
  );
  fs.mkdirSync(evidenceDirectory, { recursive: true });
  const startedAt = Date.now();
  const { chromium } = await import(pathToFileURL(path.join(playwrightPackage, "index.mjs")).href);
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ssn-native-cwd-"));
  const dshHome = path.join(tempRoot, "dsh-home");
  const projectA = path.join(tempRoot, "project-a");
  const projectA2 = path.join(tempRoot, "project-a-two");
  const projectB = path.join(tempRoot, "project-b");
  for (const directory of [dshHome, projectA, projectA2, projectB]) {
    fs.mkdirSync(directory, { recursive: true });
  }
  fs.writeFileSync(
    path.join(dshHome, "settings.yaml"),
    "ui-settings-general:\n  welcomeNoticeVersion: '2026-09-28.1'\n",
    "utf8",
  );
  const probePath = path.join(tempRoot, "native-cwd-probe.mjs");
  fs.writeFileSync(probePath, probeSource, "utf8");
  const patchPath = path.join(tempRoot, "probe.patch.yml");
  fs.writeFileSync(
    patchPath,
    [
      "- insert:",
      "    - id: round2-native-cwd-probe",
      `      name: ${JSON.stringify(pathToFileURL(probePath).href)}`,
      "",
    ].join("\n"),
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
  let pageA = null;
  let pageB = null;
  let failure = null;
  let keepTemp = false;
  const evidence = {
    kind: "shared-host-native-cwd-isolation-poc",
    schema: 1,
    dshVersion: "0.2.2-rc.5",
    startedAt: new Date(startedAt).toISOString(),
    environment: {
      platform: `${process.platform}-${process.arch}`,
      node: process.version,
      browser: process.env.SSN_PLAYWRIGHT_CHANNEL || "playwright-chromium",
    },
    caModeWorkspaceSync: "not-installed",
    probePlugin: {
      description:
        "Test-only route; resolves ctx.agents.get(explicit sessionId), then calls ctx.workingDirectory.get/set on that agent's session. It contains no current-session or default-agent lookup.",
      route: "/__poc/native/cwd",
    },
    checks: {},
    observations: {},
    steps: {},
    failure: null,
    cleanup: null,
  };
  let probeRead = null;
  let probeCall = null;
  let readAll = null;

  try {
    const launched = await host.start({
      launcher: { command: launcher, args: [], label: "pinned-dsh-cli" },
      args: buildDshWebArgs({
        profile: MANAGED_PROFILE,
        fromDefaultProfile: MANAGED_PROFILE_TEMPLATE,
        patchPaths: [patchPath],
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
    const commonHost = {
      authority: authenticated.authority,
      port: authenticated.port,
      cookie: authenticated.cookie,
      source: authenticated.source,
    };
    evidence.host = {
      authority: authenticated.authority,
      port: authenticated.port,
      wrapperPid: launched.pid,
      profile: MANAGED_PROFILE,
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
    assert(adapterA.origin !== adapterB.origin, "The two browser origins are not isolated.");
    evidence.clients = {
      a: { origin: adapterA.origin, adapterPort: adapterA.port },
      b: { origin: adapterB.origin, adapterPort: adapterB.port },
    };
    evidence.checks.s01RealHostTwoIndependentAdapterOrigins = true;

    browser = await chromium.launch({
      headless: true,
      ...(process.env.SSN_PLAYWRIGHT_CHANNEL
        ? { channel: process.env.SSN_PLAYWRIGHT_CHANNEL }
        : {}),
    });
    contextA = await browser.newContext({ locale: "en-US" });
    contextB = await browser.newContext({ locale: "en-US" });
    pageA = await openDshPage(contextA, adapterA);
    pageB = await openDshPage(contextB, adapterB);

    probeRead = (page, sessionId) =>
      page.evaluate(async (id) => {
        const response = await fetch(`__poc/native/cwd?sessionId=${encodeURIComponent(id)}`);
        return { status: response.status, body: await response.json() };
      }, sessionId);
    probeCall = (page, body) =>
      page.evaluate(async (request) => {
        const response = await fetch("__poc/native/cwd", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(request),
        });
        return { status: response.status, body: await response.json() };
      }, body);
    readAll = async (ids) => {
      const read = async (page, id) => {
        const result = await probeRead(page, id);
        return result.body.readBack ?? result.body.before ?? result.body.after ?? null;
      };
      return {
        a1: await read(pageA, ids.a1),
        a2: await read(pageA, ids.a2),
        b1: await read(pageB, ids.b1),
      };
    };
    const readSelections = async () => ({
      a: await selectedSession(pageA),
      b: await selectedSession(pageB),
    });

    // Fresh browser origins have no persisted DSH main-view selection. Record
    // what DSH's shipped Web client does before any Workspace is adopted.
    const initialSelections = await readSelections();
    evidence.observations.freshClientSelectionsBeforeWorkspaceAdoption = initialSelections;
    evidence.observations.freshClientsSharedDefaultSelection =
      typeof initialSelections.a === "string" && initialSelections.a === initialSelections.b;

    const a1 = await adoptWorkspace(pageA, projectA);
    const b1 = await adoptWorkspace(pageB, projectB);
    assert(a1 && b1 && a1 !== b1, "A and B did not receive distinct real Session IDs.");
    const a1BeforeSwitch = await probeRead(pageA, a1);
    const b1BeforeSwitch = await probeRead(pageB, b1);
    assert(samePath(a1BeforeSwitch.body.readBack, projectA), "A1 initial cwd is not project-a.");
    assert(samePath(b1BeforeSwitch.body.readBack, projectB), "B1 initial cwd is not project-b.");
    const bBeforeSwitch = {
      selection: await selectedSession(pageB),
      cwd: b1BeforeSwitch.body.readBack,
    };
    const a2 = await adoptWorkspace(pageA, projectA2);
    assert(a2 && a2 !== a1 && a2 !== b1, "A's Workspace switch did not create a distinct Session.");
    const afterWorkspaceSwitchSelections = await readSelections();
    assert(
      afterWorkspaceSwitchSelections.b === b1,
      "A's Workspace switch changed B's selected Session.",
    );
    const ids = { a1, a2, b1 };
    const initialCwds = await readAll(ids);
    assert(samePath(initialCwds.a1, projectA), "A1 cwd drifted after A's Workspace switch.");
    assert(samePath(initialCwds.a2, projectA2), "A2 cwd is not project-a-two.");
    assert(samePath(initialCwds.b1, projectB), "B1 cwd drifted after A's Workspace switch.");
    evidence.sessions = { a1, a2, b1 };
    evidence.workspaces = { projectA, projectA2, projectB };
    evidence.steps.workspaceAndSessionSetup = {
      initialSelections,
      a1,
      b1,
      a2,
      bBeforeSwitch,
      afterWorkspaceSwitchSelections,
      initialCwds,
    };
    evidence.workspaceCatalogue = workspaceCatalogue(dshHome);
    evidence.checks.s03DistinctAdoptedSessions = true;
    evidence.checks.s04InitialNativeCwdsAreSessionScoped = true;
    evidence.checks.s05WorkspaceSwitchLeavesBUnchanged =
      afterWorkspaceSwitchSelections.b === b1 && samePath(initialCwds.b1, projectB);

    const concurrent = await Promise.all([
      probeCall(pageA, { sessionId: a1, path: projectA2 }),
      probeCall(pageB, { sessionId: b1, path: projectA }),
    ]);
    const afterConcurrent = await readAll(ids);
    assert(
      concurrent.every((entry) => entry.status === 200 && entry.body.ok === true),
      "Concurrent native cwd set failed.",
    );
    assert(samePath(afterConcurrent.a1, projectA2), "A1 concurrent cwd set did not apply.");
    assert(samePath(afterConcurrent.b1, projectA), "B1 concurrent cwd set did not apply.");
    assert(samePath(afterConcurrent.a2, projectA2), "A2 cwd changed without being targeted.");
    evidence.steps.concurrent = { concurrent, afterConcurrent };
    evidence.checks.s06ConcurrentExplicitCwdWritesIsolated = true;

    const interleaved = [];
    const step = async (label, page, sessionId, targetPath, expected) => {
      const result = await probeCall(page, { sessionId, path: targetPath });
      assert(
        result.status === 200 && result.body.ok === true,
        `Interleaved native cwd set failed: ${label}`,
      );
      const state = await readAll(ids);
      assert(samePath(state.a1, expected.a1), `A1 cwd mismatch after ${label}.`);
      assert(samePath(state.a2, expected.a2), `A2 cwd mismatch after ${label}.`);
      assert(samePath(state.b1, expected.b1), `B1 cwd mismatch after ${label}.`);
      interleaved.push({ label, sessionId, targetPath, result, state });
    };
    await step("a1->project-a", pageA, a1, projectA, { a1: projectA, a2: projectA2, b1: projectA });
    await step("b1->project-b", pageB, b1, projectB, { a1: projectA, a2: projectA2, b1: projectB });
    await step("a1->project-a-two", pageA, a1, projectA2, {
      a1: projectA2,
      a2: projectA2,
      b1: projectB,
    });
    await step("b1->project-a", pageB, b1, projectA, {
      a1: projectA2,
      a2: projectA2,
      b1: projectA,
    });
    evidence.steps.interleaved = interleaved;
    evidence.checks.s07InterleavedExplicitCwdWritesIsolated = true;

    const sessionListSummary = async (page) =>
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
        const parsed = await response.json();
        const items = parsed?.result?.value?.items ?? [];
        return Object.fromEntries(
          items.map((item) => [
            item.sessionId,
            {
              cwd: item.cwd ?? null,
              workingDirectory: item.projections?.values?.workingDirectory ?? null,
              blank: item.blank,
              agentPreset: item.projections?.values?.agentPreset ?? null,
            },
          ]),
        );
      });

    const projectionsBeforeReload = await sessionListSummary(pageA);
    const expectedFinal = { a1: projectA2, a2: projectA2, b1: projectA };
    assert(
      samePath(projectionsBeforeReload[a1]?.workingDirectory, expectedFinal.a1) &&
        samePath(projectionsBeforeReload[a2]?.workingDirectory, expectedFinal.a2) &&
        samePath(projectionsBeforeReload[b1]?.workingDirectory, expectedFinal.b1),
      "DSH durable workingDirectory projections do not match the explicit writes.",
    );
    evidence.steps.projectionsBeforeReload = {
      a1: projectionsBeforeReload[a1] ?? null,
      a2: projectionsBeforeReload[a2] ?? null,
      b1: projectionsBeforeReload[b1] ?? null,
    };
    evidence.checks.s08DurableWorkingDirectoryProjectionsMatch = true;

    const selectionsBeforeReload = await readSelections();
    await pageA.reload({ waitUntil: "load" });
    await waitForComposer(pageA);
    await pageB.reload({ waitUntil: "load" });
    await waitForComposer(pageB);
    const selectionsAfterReload = await readSelections();
    const cwdsAfterReload = await readAll(ids);
    assert(
      selectionsAfterReload.a === selectionsBeforeReload.a &&
        selectionsAfterReload.b === selectionsBeforeReload.b,
      "Reload changed a client's persisted Session selection.",
    );
    assert(
      samePath(cwdsAfterReload.a1, expectedFinal.a1) &&
        samePath(cwdsAfterReload.a2, expectedFinal.a2) &&
        samePath(cwdsAfterReload.b1, expectedFinal.b1),
      "Reload did not restore the Session-scoped cwd values.",
    );
    evidence.steps.reload = {
      selectionsBeforeReload,
      selectionsAfterReload,
      cwdsAfterReload,
    };
    evidence.checks.s09ReloadRestoresSelectionsAndCwds = true;

    // Use DSH's own persisted main-view selection key to switch A to another
    // real Session, reload, and confirm B's selection/cwd are unaffected.
    await pageA.evaluate((sessionId) => {
      localStorage.setItem("dsh.sessions.current", JSON.stringify({ sessionId }));
    }, a1);
    await pageA.reload({ waitUntil: "load" });
    await waitForComposer(pageA);
    const selectionAfterSwitchToA1 = await readSelections();
    const cwdsAfterSwitchToA1 = await readAll(ids);
    assert(selectionAfterSwitchToA1.a === a1, "A did not restore the selected A1 Session.");
    assert(selectionAfterSwitchToA1.b === b1, "A's Session switch changed B's selected Session.");
    assert(
      samePath(cwdsAfterSwitchToA1.b1, projectA) &&
        samePath(cwdsAfterSwitchToA1.a1, projectA2) &&
        samePath(cwdsAfterSwitchToA1.a2, projectA2),
      "A's Session switch changed a cwd.",
    );
    await pageA.evaluate((sessionId) => {
      localStorage.setItem("dsh.sessions.current", JSON.stringify({ sessionId }));
    }, a2);
    await pageA.reload({ waitUntil: "load" });
    await waitForComposer(pageA);
    const selectionAfterSwitchBack = await readSelections();
    assert(
      selectionAfterSwitchBack.a === a2 && selectionAfterSwitchBack.b === b1,
      "Switching A back to A2 did not preserve both clients' selections.",
    );
    evidence.steps.sessionSwitch = {
      selectionAfterSwitchToA1,
      cwdsAfterSwitchToA1,
      selectionAfterSwitchBack,
    };
    evidence.checks.s10SessionSwitchKeepsBothClientsScoped = true;

    const caModeInstalled = fs.existsSync(
      path.join(
        dshHome,
        "profiles",
        MANAGED_PROFILE,
        "node_modules",
        "@skill-studio-next",
        "ca-mode",
      ),
    );
    assert(caModeInstalled === false, "ca-mode was unexpectedly installed in the native POC.");
    evidence.checks.s11CaModeWorkspaceSyncNotInstalled = true;
  } catch (error) {
    failure = error;
    keepTemp = true;
    evidence.failure = {
      message: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? (error.stack ?? null) : null,
    };
  } finally {
    const cleanup = {};
    try {
      await contextA?.close();
      await contextB?.close();
      await browser?.close();
    } catch (error) {
      cleanup.browserError = error instanceof Error ? error.message : String(error);
    }
    adapterA?.dispose();
    adapterB?.dispose();
    try {
      if (host.retainsContext) {
        const stopped = await host.stop();
        cleanup.host = {
          stopped: stopped.stopped,
          reason: stopped.reason ?? null,
          serviceGone: stopped.serviceGone ?? null,
        };
        if (!stopped.stopped) keepTemp = true;
      }
    } catch (error) {
      keepTemp = true;
      cleanup.hostError = error instanceof Error ? error.message : String(error);
    }
    evidence.cleanup = cleanup;
    evidence.elapsedMs = Date.now() - startedAt;
    evidence.checks.s12CleanupConfirmed =
      cleanup.host?.stopped === true && cleanup.host?.serviceGone === true;
    evidence.status =
      failure === null && Object.values(evidence.checks).every(Boolean) ? "PASS" : "FAIL";
    fs.writeFileSync(evidencePath, `${JSON.stringify(evidence, null, 2)}\n`, "utf8");
    process.stdout.write(`${JSON.stringify(evidence, null, 2)}\n`);
    process.stdout.write(`Evidence: ${evidencePath}\n`);
    if (!keepTemp && !keepTempOnSuccess) {
      fs.rmSync(tempRoot, { recursive: true, force: true });
    } else {
      process.stderr.write(`Temporary POC directory retained: ${tempRoot}\n`);
    }
  }
  if (failure !== null) {
    process.stderr.write(
      `${failure instanceof Error ? (failure.stack ?? failure.message) : String(failure)}\n`,
    );
    process.exitCode = 1;
  } else if (evidence.status !== "PASS") {
    process.exitCode = 1;
  }
}

main().catch((error) => {
  process.stderr.write(
    `${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`,
  );
  process.exitCode = 1;
});

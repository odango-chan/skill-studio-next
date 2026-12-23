/**
 * Real DSH integration acceptance for the CA Mode Slot lifecycle.
 *
 * This does not mock DSH, the client module loader, the Slot registry or the
 * native Plugin Manager. It:
 *   1. boots a real `@deepseek-ai/dsh` Web host on an isolated DSH_HOME/profile;
 *   2. installs the real `@skill-studio-next/ca-mode` bundle through C's native
 *      PluginManager and seeds one isolated Workspace;
 *   3. drives a real headless Chrome over CDP into the authenticated DSH page;
 *   4. opens a blank CA Session and verifies the CA dock/guide and CA preset;
 *   5. switches the CA bundle off and on through DSH's own Plugins page, which
 *      uses the Host plugin manager and the live client-plugin reload path;
 *   6. after each switch, returns to a blank Session and verifies that the CA
 *      copy disappeared or returned exactly once with no client-sync failure,
 *      and that native DSH home/composer functionality remains available.
 *
 * The whole lifecycle is exercised against a real browser page and a real Host;
 * only the isolated profile, Workspace and browser data live under a temp root.
 *
 * Run (Windows/macOS/Linux; Chrome required):
 *   DSH_INSTALL_DIR=/path/to/node_modules/@deepseek-ai/dsh \
 *   DSH_NODE_EXECUTABLE=$(which node) \
 *   CHROME_PATH="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" \
 *   SSN_DSH_LAUNCHER=/path/to/dsh.cmd \
 *   node scripts/dsh-for-vscode/ca-mode-lifecycle-acceptance.mjs
 */

import { spawn } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { collectEvidenceMeta } from "./evidence-meta.mjs";

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const extensionDir = path.join(root, "extensions", "dsh-for-vscode");
const pluginDir = path.join(root, "dsh", "plugins", "ca-mode");
const evidencePath =
  process.env.SSN_CA_LIFECYCLE_EVIDENCE ??
  path.join(extensionDir, "evidence", "ca-mode-lifecycle", "lifecycle.json");
const dshInstallDir = process.env.DSH_INSTALL_DIR;
const dshNode = process.env.DSH_NODE_EXECUTABLE ?? process.execPath;
const chrome =
  process.env.CHROME_PATH ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const keep = process.argv.includes("--keep");
const dshBin = path.join(dshInstallDir ?? "", "lib", "bin.js");
const caPackage = "@skill-studio-next/ca-mode";
const caGuide =
  "Describe your core network requirements. CA Agent helps you design, implement, and validate Skills.";
const caSubtitle = "From Business Intent to Deterministic Execution";
const caTagline = "Agentic Core · Skill Authoring · Execution Verification";

if (!dshInstallDir) {
  console.error("DSH_INSTALL_DIR is required");
  process.exit(2);
}
if (!existsSync(chrome)) {
  console.error(`Chrome was not found at ${chrome}; set CHROME_PATH`);
  process.exit(2);
}
if (!existsSync(dshBin)) {
  console.error(`DSH CLI entry is missing: ${dshBin}`);
  process.exit(2);
}

const { PluginManager } = require(
  path.join(extensionDir, "dist", "src", "plugins", "plugin-manager.js"),
);
const { findLauncher } = require(path.join(extensionDir, "dist", "src", "instance", "launcher.js"));
const { resolveUserDshHome } = require(
  path.join(extensionDir, "dist", "src", "instance", "config-overlay.js"),
);

const results = [];
const cleanups = [];
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

function record(id, name, pass, detail = null) {
  const status = pass ? "PASS" : "FAIL";
  results.push({ id, name, status, detail });
  console.log(`${status}  ${id} ${name}`);
}

function recordNotRun(id, name, reason) {
  results.push({ id, name, status: "NOT_RUN", detail: { reason } });
  console.log(`NOT_RUN  ${id} ${name}`);
}

function cleanText(value) {
  if (typeof value !== "string") return value;
  let text = value;
  const home = os.homedir();
  const localTemp = path.join(home, "AppData", "Local", "Temp");
  const pathForms = (candidate) => [...new Set([candidate, candidate.replaceAll("\\", "/")])];
  const replacements = [];
  for (const candidate of [localTemp, os.tmpdir()]) {
    if (typeof candidate === "string" && candidate !== "") {
      for (const form of pathForms(candidate)) replacements.push([form, "<temp>"]);
    }
  }
  for (const [candidate, replacement] of [
    [root, "<repo>"],
    [home, "<user-home>"],
  ]) {
    if (typeof candidate === "string" && candidate !== "") {
      for (const form of pathForms(candidate)) replacements.push([form, replacement]);
    }
  }
  replacements.push([dshInstallDir, "<dsh-install>"]);
  for (const [needle, replacement] of replacements) {
    if (typeof needle === "string" && needle !== "") text = text.split(needle).join(replacement);
  }
  return text
    .replace(/([?&]token=)[^&\s"']+/gu, "$1<redacted>")
    .replace(/([?&]__adapter=)[^&\s"']+/gu, "$1<redacted>");
}

function cleanDeep(value) {
  if (typeof value === "string") return cleanText(value);
  if (Array.isArray(value)) return value.map((entry) => cleanDeep(entry));
  if (value !== null && typeof value === "object") {
    const output = {};
    for (const [name, entry] of Object.entries(value)) {
      if (/token|cookie|secret|credential/iu.test(name) && typeof entry === "string") {
        output[name] = "<redacted>";
      } else {
        output[name] = cleanDeep(entry);
      }
    }
    return output;
  }
  return value;
}

function freePort() {
  return new Promise((done, fail) => {
    const server = createServer();
    server.on("error", fail);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address !== null ? address.port : 0;
      server.close(() => done(port));
    });
  });
}

function killTree(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
  return new Promise((done) => {
    const fallback = setTimeout(done, 15000);
    child.once("close", () => {
      clearTimeout(fallback);
      done();
    });
    child.kill("SIGTERM");
  });
}

class Host {
  constructor(home, profile = "skillstudio") {
    this.home = home;
    this.profile = profile;
    this.child = null;
    this.stderr = "";
  }

  async start() {
    this.child = spawn(
      dshNode,
      [dshBin, "--profile", this.profile, "--host", "127.0.0.1", "--no-open", "--port", "0"],
      {
        env: { ...process.env, DSH_HOME: this.home, ELECTRON_RUN_AS_NODE: "1" },
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true,
      },
    );
    this.child.stderr.setEncoding("utf8");
    this.child.stderr.on("data", (chunk) => {
      this.stderr += chunk;
    });
    const url = await new Promise((done, fail) => {
      let buffer = "";
      const timer = setTimeout(
        () => fail(new Error(`DSH web did not print a URL: ${this.stderr.slice(-2000)}`)),
        90000,
      );
      this.child.stdout.setEncoding("utf8");
      this.child.stdout.on("data", (chunk) => {
        buffer += chunk;
        const match = /dsh web:\s*(http:\/\/127\.0\.0\.1:\d+\/\?token=\S+)/u.exec(buffer);
        if (match?.[1]) {
          clearTimeout(timer);
          done(match[1]);
        }
      });
      this.child.on("close", (code) => {
        clearTimeout(timer);
        fail(
          new Error(`DSH exited before printing a URL (code ${code}): ${this.stderr.slice(-2000)}`),
        );
      });
    });
    for (let attempt = 0; attempt < 80; attempt += 1) {
      try {
        const response = await fetch(url, { redirect: "manual" });
        if (response.status < 500) return url;
      } catch {
        // still booting
      }
      await sleep(500);
    }
    throw new Error("DSH web did not become reachable");
  }

  async stop() {
    await killTree(this.child);
  }
}

class BrowserPage {
  constructor(userDataDir) {
    this.userDataDir = userDataDir;
    this.child = null;
    this.socket = null;
    this.nextId = 1;
    this.pending = new Map();
  }

  async start(url) {
    this.port = await freePort();
    this.child = spawn(
      chrome,
      [
        "--headless=new",
        `--remote-debugging-port=${this.port}`,
        `--user-data-dir=${this.userDataDir}`,
        "--no-first-run",
        "--no-default-browser-check",
        "--disable-gpu",
        "--disable-extensions",
        "--lang=en-US",
        "--window-size=1440,900",
        "about:blank",
      ],
      { stdio: "ignore", windowsHide: true },
    );
    let target = null;
    for (let attempt = 0; attempt < 100; attempt += 1) {
      try {
        const list = await (await fetch(`http://127.0.0.1:${this.port}/json/list`)).json();
        target = list.find((entry) => entry.type === "page");
        if (target) break;
      } catch {
        // still starting
      }
      await sleep(300);
    }
    if (!target) throw new Error("headless Chrome did not expose a page target");
    this.socket = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((done, fail) => {
      const timer = setTimeout(() => fail(new Error("CDP socket did not open")), 15000);
      this.socket.addEventListener(
        "open",
        () => {
          clearTimeout(timer);
          done();
        },
        { once: true },
      );
      this.socket.addEventListener(
        "error",
        () => {
          clearTimeout(timer);
          fail(new Error("CDP socket error"));
        },
        { once: true },
      );
    });
    this.socket.addEventListener("message", (event) => {
      const message = JSON.parse(event.data);
      if (message.id === undefined) return;
      const handler = this.pending.get(message.id);
      if (handler) {
        this.pending.delete(message.id);
        handler(message);
      }
    });
    await this.send("Runtime.enable");
    await this.send("Page.enable");
    await this.send("Network.enable");
    await this.send("Page.navigate", { url });
  }

  send(method, params = {}) {
    return new Promise((done, fail) => {
      const id = this.nextId;
      this.nextId += 1;
      const timer = setTimeout(() => {
        this.pending.delete(id);
        fail(new Error(`${method}: no CDP response`));
      }, 30000);
      this.pending.set(id, (message) => {
        clearTimeout(timer);
        if (message.error) fail(new Error(`${method}: ${JSON.stringify(message.error)}`));
        else done(message.result);
      });
      this.socket.send(JSON.stringify({ id, method, params }));
    });
  }

  async evaluate(expression) {
    const result = await this.send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
      userGesture: true,
    });
    if (result.exceptionDetails) {
      throw new Error(`evaluate failed: ${JSON.stringify(result.exceptionDetails)}`);
    }
    return result.result.value;
  }

  async waitReady(timeoutMs = 90000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const sample = await this.evaluate(`(() => {
        const body = document.body;
        if (!body) return { ready: false };
        const text = body.innerText || "";
        return { ready: !text.includes("Loading plugins") && text.length > 40 };
      })()`);
      if (sample?.ready) return;
      await sleep(500);
    }
    throw new Error("DSH client did not finish booting in the browser");
  }

  async close() {
    try {
      this.socket?.close();
    } catch {
      // already closed
    }
    await killTree(this.child);
  }
}

async function waitFor(check, timeoutMs, intervalMs = 500) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = await check();
    if (value) return value;
    await sleep(intervalMs);
  }
  return null;
}

async function dismissDialogs(page) {
  let dismissed = 0;
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const clicked = await page.evaluate(`(() => {
      const dialogs = [...document.querySelectorAll('[role="dialog"]')];
      const dialog = dialogs.find((entry) => /Preview Notice|Get started/iu.test(entry.innerText || ""));
      const scope = dialog || document;
      const button = [...scope.querySelectorAll("button")].find((entry) => {
        const text = (entry.innerText || "").trim();
        const aria = entry.getAttribute("aria-label") || "";
        return text === "Continue" || text === "Got it" || aria === "Close";
      });
      if (!button) return null;
      const label = (button.innerText || "").trim() || button.getAttribute("aria-label") || "";
      button.click();
      return label;
    })()`);
    if (!clicked) break;
    dismissed += 1;
    await sleep(300);
  }
  return dismissed;
}

async function clickNewSession(page) {
  return await page.evaluate(`(() => {
    const buttons = [...document.querySelectorAll('button')].filter(
      (entry) =>
        !entry.disabled &&
        ((entry.getAttribute("aria-label") || "") === "New session" ||
          (entry.getAttribute("aria-label") || "").startsWith("New session in ")),
    );
    const target =
      buttons.find((entry) => (entry.getAttribute("aria-label") || "").startsWith("New session in ")) ??
      buttons.find((entry) => (entry.innerText || "").includes("New Session")) ??
      buttons[0];
    if (!target) return null;
    target.click();
    return {
      aria: target.getAttribute("aria-label"),
      text: (target.innerText || "").trim().slice(0, 80),
      disabled: Boolean(target.disabled),
    };
  })()`);
}

async function openSession(page, sessionId = null) {
  const selector =
    sessionId === null ? '[data-row-key^="session:"]' : `[data-row-key="session:${sessionId}"]`;
  return await page.evaluate(`(() => {
    const row = document.querySelector(${JSON.stringify(selector)});
    if (!row) return false;
    const target = row.querySelector("button") ?? row;
    target.click();
    return true;
  })()`);
}

async function clickPlugins(page) {
  return await page.evaluate(`(() => {
    const target = [...document.querySelectorAll('button')].find(
      (entry) => (entry.getAttribute("aria-label") || "") === "Plugins",
    );
    if (!target) return false;
    target.click();
    return true;
  })()`);
}

async function observe(page) {
  return await page.evaluate(`(() => {
    const docks = [...document.querySelectorAll('[data-skill-studio="ca-mode-home"]')];
    const bodyText = document.body ? document.body.innerText : "";
    const guide = document.querySelector('[data-composer-placeholder="true"]')?.textContent ?? null;
    const bootEntries = Array.isArray(window.__DSH_BOOT__?.entries)
      ? window.__DSH_BOOT__.entries.map((entry) => entry && entry.id).filter((id) => typeof id === "string")
      : null;
    const sessions = [...document.querySelectorAll('[data-row-key^="session:"]')].map(
      (entry) => entry.getAttribute("data-row-key").slice("session:".length),
    );
    const pluginCard = document.querySelector('[data-plugin-package="${caPackage}"]');
    const pluginSwitch = pluginCard?.querySelector('button[role="switch"]') ?? null;
    return {
      url: location.href,
      documentLang: document.documentElement.lang,
      caDockCount: docks.length,
      caDockText: docks[0]?.innerText ?? null,
      composerGuideText: guide,
      guideOccurrences: guide === null ? 0 : bodyText.split(${JSON.stringify(caGuide)}).length - 1,
      preset: document.querySelector(".cubgiG_seatLabel")?.textContent ?? null,
      composerPresent: Boolean(document.querySelector('[data-composer-input="true"]')),
      sendButtonPresent: Boolean(document.querySelector('[aria-label="Send message"]')),
      nativeHeadlinePresent: /探索未至之境|Into the Unknown/u.test(bodyText),
      caBootEntryCount:
        bootEntries === null ? null : bootEntries.filter((id) => id === ${JSON.stringify(caPackage)}).length,
      caBootEntries:
        bootEntries === null ? null : bootEntries.filter((id) => id.includes("ca-mode")),
      sessionIds: sessions,
      pluginCardPresent: Boolean(pluginCard),
      pluginStatus: pluginCard?.getAttribute("data-plugin-status") ?? null,
      pluginSwitchChecked: pluginSwitch
        ? pluginSwitch.getAttribute("aria-checked") === "true"
        : null,
      pluginSwitchDisabled: pluginSwitch ? Boolean(pluginSwitch.disabled) : null,
      clientSyncFailure: Boolean(document.querySelector("[data-client-sync-failure]")),
      bodyText: bodyText.slice(0, 2500),
    };
  })()`);
}

async function waitForClientSyncSettled(page, timeoutMs = 30000) {
  return await waitFor(
    async () =>
      await page.evaluate(`(() => {
        const body = document.body ? document.body.innerText : "";
        return !/Syncing plugins on this page/u.test(body) && !document.querySelector("[data-client-sync-failure]");
      })()`),
    timeoutMs,
    500,
  );
}

async function toggleCaBundle(page, enabled) {
  await dismissDialogs(page);
  const clickedPlugins = await clickPlugins(page);
  if (!clickedPlugins) throw new Error("the Plugins sidebar entry was not found");
  const cardReady = await waitFor(
    async () =>
      await page.evaluate(`(() => {
        const card = document.querySelector('[data-plugin-package="${caPackage}"]');
        const control = card?.querySelector('button[role="switch"]');
        if (!card || !control) return false;
        return {
          checked: control.getAttribute("aria-checked") === "true",
          status: card.getAttribute("data-plugin-status"),
        };
      })()`),
    30000,
    500,
  );
  if (!cardReady) throw new Error("the CA Mode bundle card did not appear on the Plugins page");
  await dismissDialogs(page);
  const before = cardReady;
  if (before.checked !== enabled) {
    const clicked = await page.evaluate(`(() => {
      const card = document.querySelector('[data-plugin-package="${caPackage}"]');
      const control = card?.querySelector('button[role="switch"]');
      if (!control) return false;
      control.click();
      return true;
    })()`);
    if (!clicked) throw new Error("the CA Mode bundle switch was not found");
  }
  const changed = await waitFor(
    async () =>
      await page.evaluate(`(() => {
        const card = document.querySelector('[data-plugin-package="${caPackage}"]');
        const control = card?.querySelector('button[role="switch"]');
        if (!card || !control) return null;
        return control.getAttribute("aria-checked") === ${JSON.stringify(String(enabled))} ? {
          checked: true,
          status: card.getAttribute("data-plugin-status"),
        } : null;
      })()`),
    30000,
    500,
  );
  if (!changed)
    throw new Error(`the CA Mode bundle did not become ${enabled ? "enabled" : "disabled"}`);
  await waitForClientSyncSettled(page);
  await sleep(1500);
  await dismissDialogs(page);
  return { before, after: await observe(page) };
}

async function createConversation(page) {
  await dismissDialogs(page);
  const clicked = await clickNewSession(page);
  if (!clicked) throw new Error("the New session button was not found");
  for (let attempt = 0; attempt < 3; attempt += 1) {
    await sleep(1200);
    await dismissDialogs(page);
    const ready = await page.evaluate(
      "Boolean(document.querySelector('[data-composer-input=\"true\"]'))",
    );
    if (ready) return;
  }
}

async function waitForCaDock(page, timeoutMs = 30000) {
  return await waitFor(
    async () => {
      await dismissDialogs(page);
      const observed = await observe(page);
      return observed.caDockCount >= 1 ? observed : null;
    },
    timeoutMs,
    500,
  );
}

async function waitForNativeHome(page, timeoutMs = 45000) {
  return await waitFor(
    async () => {
      await dismissDialogs(page);
      const observed = await observe(page);
      return observed.caDockCount === 0 &&
        observed.composerPresent &&
        observed.preset !== null &&
        observed.preset !== "CA Mode" &&
        observed.sessionIds.length > 0
        ? observed
        : null;
    },
    timeoutMs,
    500,
  );
}

async function waitForCaHomeAbsent(page, timeoutMs = 30000) {
  return await waitFor(
    async () => {
      await dismissDialogs(page);
      const observed = await observe(page);
      return observed.caDockCount === 0 &&
        observed.composerPresent &&
        observed.sessionIds.length > 0
        ? observed
        : null;
    },
    timeoutMs,
    500,
  );
}

async function startHostPage(home, tempRoot, label) {
  const host = new Host(home);
  cleanups.push(() => host.stop());
  const launchUrl = await host.start();
  const page = new BrowserPage(path.join(tempRoot, `chrome-${label}`));
  cleanups.push(() => page.close());
  await page.start(launchUrl);
  await page.waitReady();
  await dismissDialogs(page);
  return { host, page };
}

async function stopHostPage(host, page) {
  await page?.close();
  await host?.stop();
}

function assertStep(id, name, condition, detail) {
  record(id, name, condition, detail);
  return condition;
}

function safeTempRoot(tempRoot) {
  const resolved = path.resolve(tempRoot);
  const tempBase = path.resolve(os.tmpdir());
  if (
    !resolved.startsWith(`${tempBase}${path.sep}`) ||
    !path.basename(resolved).startsWith("ssn-ca-lifecycle-")
  ) {
    throw new Error(`refusing to remove unexpected temp path: ${resolved}`);
  }
  return resolved;
}

async function main() {
  const rawTempRoot = mkdtempSync(path.join(os.tmpdir(), "ssn-ca-lifecycle-"));
  const tempRoot = realpathSync.native(rawTempRoot);
  const home = path.join(tempRoot, "home");
  const projectDir = path.join(tempRoot, "project");
  const pluginBundleDir = path.join(tempRoot, "ca-mode-bundle");
  const workspaceId = "11111111-1111-4111-8111-111111111111";
  for (const directory of [home, projectDir]) mkdirSync(directory, { recursive: true });
  cpSync(pluginDir, pluginBundleDir, { recursive: true });
  writeFileSync(path.join(projectDir, "marker.txt"), "CA-LIFECYCLE-MARKER\n", "utf8");
  mkdirSync(path.join(home, "storages"), { recursive: true });
  writeFileSync(
    path.join(home, "storages", "workspace.json"),
    `${JSON.stringify(
      {
        unit: { name: "workspace", version: 2 },
        global: {
          initialized: true,
          defaultWorkspaceId: workspaceId,
          workspaceIds: [workspaceId],
          archivedSessionIds: [],
          pinnedSessionIds: [],
        },
        tables: {
          workspaces: {
            [workspaceId]: {
              path: realpathSync.native(projectDir),
              title: "ca-project",
              sessionIds: [],
              createdAt: new Date().toISOString(),
              updatedAt: new Date().toISOString(),
            },
          },
        },
      },
      null,
      2,
    )}\n`,
    "utf8",
  );

  let host = null;
  let page = null;
  try {
    const pinnedLauncher = process.env.SSN_DSH_LAUNCHER?.trim() ?? "";
    const launcher =
      pinnedLauncher !== ""
        ? { command: pinnedLauncher, args: [], label: "env-pinned" }
        : findLauncher();
    if (launcher === null) throw new Error("no DSH launcher was found");

    const pluginManager = new PluginManager({
      dshHome: home,
      profile: "skillstudio",
      launcherCommand: launcher.command,
      userDshHome: resolveUserDshHome(),
      pluginDefinitions: [
        {
          id: "ca-mode",
          packageName: caPackage,
          displayName: "CA Mode",
          sourcePath: pluginBundleDir,
          entryId: "skill-studio-ca-mode",
        },
      ],
      pluginSourceMode: "development",
      platform: process.platform,
      log: () => {},
    });
    const profile = await pluginManager.ensureProfile();
    const install = await pluginManager.install("ca-mode");
    assertStep(
      "CA-L01",
      "a fresh isolated DSH profile installs and selects the real ca-mode bundle",
      profile.ok && install.installed && install.bundleSelected,
      {
        profile: "skillstudio",
        launcher: launcher.label,
        installState: install.state,
        installed: install.installed,
        bundleSelected: install.bundleSelected,
        profileCreated: profile.created,
      },
    );
    if (!install.installed || !install.bundleSelected) {
      throw new Error(`ca-mode install failed: ${install.state} ${install.error ?? ""}`);
    }

    let phase = await startHostPage(home, tempRoot, "initial");
    host = phase.host;
    page = phase.page;
    await createConversation(page);
    const initial = await waitForCaDock(page, 45000);
    if (!initial) {
      const failed = await observe(page);
      throw new Error(
        `the CA Mode home did not appear in a real blank Session: ${JSON.stringify(cleanDeep(failed))}`,
      );
    }
    assertStep(
      "CA-L02",
      "the real DSH page loads the ca-mode client entry and shows the CA Mode home",
      initial.caBootEntryCount === 1 &&
        initial.caDockCount === 1 &&
        initial.preset === "CA Mode" &&
        initial.composerGuideText === caGuide &&
        initial.documentLang === "en",
      {
        documentLang: initial.documentLang,
        caBootEntryCount: initial.caBootEntryCount,
        caBootEntries: initial.caBootEntries,
        preset: initial.preset,
        caDockCount: initial.caDockCount,
        caDockText: initial.caDockText,
        composerGuideText: initial.composerGuideText,
        composerPresent: initial.composerPresent,
        nativeHeadlinePresent: initial.nativeHeadlinePresent,
        sessionIds: initial.sessionIds,
      },
    );
    const beforeDisableSessions = initial.sessionIds;

    const disabled = await toggleCaBundle(page, false);
    assertStep(
      "CA-L03",
      "DSH's native Plugins page disables the CA bundle and its client bundle unloads",
      disabled.before.checked === true &&
        disabled.after.pluginSwitchChecked === false &&
        disabled.after.clientSyncFailure === false,
      {
        before: disabled.before,
        afterPluginStatus: disabled.after.pluginStatus,
        afterSwitchChecked: disabled.after.pluginSwitchChecked,
        clientSyncFailure: disabled.after.clientSyncFailure,
      },
    );
    await openSession(page, beforeDisableSessions[0] ?? null);
    await sleep(1200);
    await dismissDialogs(page);
    const nativeAfterDisable = await waitForCaHomeAbsent(page, 30000);
    if (!nativeAfterDisable) {
      const failed = await observe(page);
      throw new Error(
        `CA Mode UI did not disappear after disabling its bundle: ${JSON.stringify(cleanDeep(failed))}`,
      );
    }
    assertStep(
      "CA-L04",
      "after disabling CA Mode live, its Slot contribution disappears and the composer remains usable",
      nativeAfterDisable.caDockCount === 0 &&
        nativeAfterDisable.composerPresent === true &&
        nativeAfterDisable.sendButtonPresent === true &&
        nativeAfterDisable.nativeHeadlinePresent === true &&
        nativeAfterDisable.composerGuideText !== caGuide &&
        nativeAfterDisable.clientSyncFailure === false,
      {
        caDockCount: nativeAfterDisable.caDockCount,
        caDockText: nativeAfterDisable.caDockText,
        composerPresent: nativeAfterDisable.composerPresent,
        sendButtonPresent: nativeAfterDisable.sendButtonPresent,
        composerGuideText: nativeAfterDisable.composerGuideText,
        preset: nativeAfterDisable.preset,
        presetNote:
          "the pre-existing Session still records its original preset id while the disabled bundle's UI contribution is gone",
        nativeHeadlinePresent: nativeAfterDisable.nativeHeadlinePresent,
        sessionIds: nativeAfterDisable.sessionIds,
      },
    );

    const enabled = await toggleCaBundle(page, true);
    assertStep(
      "CA-L05",
      "DSH's native Plugins page re-enables the CA bundle and reloads its client bundle",
      enabled.before.checked === false &&
        enabled.after.pluginSwitchChecked === true &&
        enabled.after.clientSyncFailure === false,
      {
        before: enabled.before,
        afterPluginStatus: enabled.after.pluginStatus,
        afterSwitchChecked: enabled.after.pluginSwitchChecked,
        clientSyncFailure: enabled.after.clientSyncFailure,
      },
    );
    await openSession(page, beforeDisableSessions[0] ?? null);
    await sleep(1200);
    await dismissDialogs(page);
    const caAgain = await waitForCaDock(page, 45000);
    if (!caAgain) {
      const failed = await observe(page);
      throw new Error(
        `the CA Mode home did not return after re-enabling: ${JSON.stringify(cleanDeep(failed))}`,
      );
    }
    assertStep(
      "CA-L06",
      "after re-enabling, the CA Mode home is registered exactly once with no duplicate UI",
      caAgain.caDockCount === 1 &&
        caAgain.guideOccurrences === 1 &&
        caAgain.preset === "CA Mode" &&
        caAgain.composerGuideText === caGuide &&
        caAgain.caDockText?.includes(caSubtitle) === true &&
        caAgain.caDockText?.includes(caTagline) === true &&
        caAgain.clientSyncFailure === false &&
        beforeDisableSessions.every((id) => caAgain.sessionIds.includes(id)),
      {
        caDockCount: caAgain.caDockCount,
        caDockText: caAgain.caDockText,
        guideOccurrences: caAgain.guideOccurrences,
        composerGuideText: caAgain.composerGuideText,
        preset: caAgain.preset,
        caBootEntryCount: caAgain.caBootEntryCount,
        caBootEntries: caAgain.caBootEntries,
        clientSyncFailure: caAgain.clientSyncFailure,
        sessionIds: caAgain.sessionIds,
        priorSessionsRetained: beforeDisableSessions.every((id) => caAgain.sessionIds.includes(id)),
      },
    );

    await stopHostPage(host, page);
    host = null;
    page = null;

    const disabledProfile = await pluginManager.disable("ca-mode");
    assertStep(
      "CA-L07",
      "the native profile selection can disable ca-mode without deleting its dependency",
      disabledProfile.installed === true && disabledProfile.bundleSelected === false,
      {
        installed: disabledProfile.installed,
        bundleSelected: disabledProfile.bundleSelected,
        state: disabledProfile.state,
        dependencySpec: disabledProfile.dependencySpec,
        lastOperation: disabledProfile.lastOperation,
      },
    );

    phase = await startHostPage(home, tempRoot, "native");
    host = phase.host;
    page = phase.page;
    const nativeBoot = await waitFor(
      async () => {
        await dismissDialogs(page);
        const observed = await observe(page);
        return observed.caBootEntryCount === 0 && observed.composerPresent ? observed : null;
      },
      30000,
      500,
    );
    if (!nativeBoot) {
      const failed = await observe(page);
      throw new Error(
        `a clean boot with the CA bundle disabled still loaded it: ${JSON.stringify(cleanDeep(failed))}`,
      );
    }
    await createConversation(page);
    const nativeHome = await waitForNativeHome(page, 45000);
    if (!nativeHome) {
      const failed = await observe(page);
      throw new Error(
        `the native new-Session home did not appear after a clean CA-disabled boot: ${JSON.stringify(cleanDeep(failed))}`,
      );
    }
    assertStep(
      "CA-L08",
      "a clean boot with the CA bundle disabled creates a native Session, restores the native home and keeps Session history",
      nativeBoot.caBootEntryCount === 0 &&
        nativeHome.caDockCount === 0 &&
        nativeHome.composerPresent === true &&
        nativeHome.sendButtonPresent === true &&
        nativeHome.nativeHeadlinePresent === true &&
        nativeHome.preset !== "CA Mode" &&
        nativeHome.composerGuideText !== caGuide &&
        nativeHome.clientSyncFailure === false &&
        beforeDisableSessions.length > 0 &&
        beforeDisableSessions.every((id) => nativeHome.sessionIds.includes(id)),
      {
        caBootEntryCount: nativeBoot.caBootEntryCount,
        caBootEntries: nativeBoot.caBootEntries,
        caDockCount: nativeHome.caDockCount,
        caDockText: nativeHome.caDockText,
        composerGuideText: nativeHome.composerGuideText,
        preset: nativeHome.preset,
        composerPresent: nativeHome.composerPresent,
        sendButtonPresent: nativeHome.sendButtonPresent,
        nativeHeadlinePresent: nativeHome.nativeHeadlinePresent,
        sessionIds: nativeHome.sessionIds,
        priorSessionsRetained: beforeDisableSessions.every((id) =>
          nativeHome.sessionIds.includes(id),
        ),
      },
    );

    await stopHostPage(host, page);
    host = null;
    page = null;

    const enabledProfile = await pluginManager.enable("ca-mode");
    assertStep(
      "CA-L09",
      "the native profile selection can re-enable ca-mode",
      enabledProfile.installed === true && enabledProfile.bundleSelected === true,
      {
        installed: enabledProfile.installed,
        bundleSelected: enabledProfile.bundleSelected,
        state: enabledProfile.state,
        dependencySpec: enabledProfile.dependencySpec,
        lastOperation: enabledProfile.lastOperation,
      },
    );

    phase = await startHostPage(home, tempRoot, "reenabled");
    host = phase.host;
    page = phase.page;
    const reenabledBoot = await waitFor(
      async () => {
        await dismissDialogs(page);
        const observed = await observe(page);
        return observed.caBootEntryCount === 1 && observed.composerPresent ? observed : null;
      },
      30000,
      500,
    );
    if (!reenabledBoot) {
      const failed = await observe(page);
      throw new Error(
        `a clean boot after re-enabling CA Mode did not load exactly one CA entry: ${JSON.stringify(cleanDeep(failed))}`,
      );
    }
    await createConversation(page);
    const reenabledHome = await waitForCaDock(page, 45000);
    if (!reenabledHome) {
      const failed = await observe(page);
      throw new Error(
        `the CA Mode home did not appear after a clean re-enable boot: ${JSON.stringify(cleanDeep(failed))}`,
      );
    }
    assertStep(
      "CA-L10",
      "a clean re-enable boot loads one CA entry and exactly one CA home and keeps Session history",
      reenabledBoot.caBootEntryCount === 1 &&
        reenabledHome.caDockCount === 1 &&
        reenabledHome.guideOccurrences === 1 &&
        reenabledHome.preset === "CA Mode" &&
        reenabledHome.composerGuideText === caGuide &&
        reenabledHome.clientSyncFailure === false &&
        beforeDisableSessions.every((id) => reenabledHome.sessionIds.includes(id)),
      {
        caBootEntryCount: reenabledBoot.caBootEntryCount,
        caBootEntries: reenabledBoot.caBootEntries,
        caDockCount: reenabledHome.caDockCount,
        caDockText: reenabledHome.caDockText,
        guideOccurrences: reenabledHome.guideOccurrences,
        composerGuideText: reenabledHome.composerGuideText,
        preset: reenabledHome.preset,
        clientSyncFailure: reenabledHome.clientSyncFailure,
        sessionIds: reenabledHome.sessionIds,
        priorSessionsRetained: beforeDisableSessions.every((id) =>
          reenabledHome.sessionIds.includes(id),
        ),
      },
    );
    recordNotRun(
      "CA-L11",
      "LocaleSync stop-during-request in a managed page",
      "This standalone real-host lifecycle probe has no C locale bridge (the page is not served under the managed adapter prefix). The deferred-Promise stop/JSON/setLocale/ACK races are covered by dsh/plugins/ca-mode/test/locale-sync.test.ts; the managed locale channel is covered by the real VS Code GUI probe.",
    );
  } finally {
    for (const cleanup of cleanups.reverse()) {
      await Promise.resolve(cleanup()).catch(() => {});
    }
    if (!keep) {
      try {
        rmSync(safeTempRoot(rawTempRoot), {
          recursive: true,
          force: true,
          maxRetries: 5,
          retryDelay: 200,
        });
      } catch (error) {
        console.error(`cleanup failed: ${error instanceof Error ? error.message : String(error)}`);
      }
    } else {
      console.log(`kept temp root: ${tempRoot}`);
    }
  }

  const summary = {
    passed: results.filter((entry) => entry.status === "PASS").length,
    failed: results.filter((entry) => entry.status === "FAIL").length,
    notRun: results.filter((entry) => entry.status === "NOT_RUN").length,
  };
  const evidence = {
    schema: 1,
    kind: "ca-mode-lifecycle-acceptance",
    ...collectEvidenceMeta({
      command: "node scripts/dsh-for-vscode/ca-mode-lifecycle-acceptance.mjs",
      artifacts: ["extensions/dsh-for-vscode/dist"],
    }),
    generatedAt: new Date().toISOString(),
    environment: {
      platform: `${process.platform}-${process.arch}`,
      node: process.version,
      dshInstallDir: "<dsh-install>",
      dshVersion: safeDshVersion(),
      chrome: "headless Chrome",
      pageLanguage: "en-US",
    },
    observations: [
      {
        id: "OBS-HMR-NEW-SESSION",
        status: "UPSTREAM_LIMITATION",
        note: "In DSH 0.3.0-rc.2, creating another Session immediately after disabling the CA bundle live through the native Plugins page (HMR) in the same still-running Host returned: dsh-scope: scope key is already bound to a parent; re-linking requires the binding returned by the original bind. A clean boot with the bundle deselected creates a native Session normally (CA-L08). This acceptance therefore verifies live Slot cleanup/reload, but uses a restart for native-mode and Session-history checks.",
      },
    ],
    summary,
    results: cleanDeep(results),
  };
  mkdirSync(path.dirname(evidencePath), { recursive: true });
  writeFileSync(evidencePath, `${JSON.stringify(evidence, null, 2)}\n`, "utf8");
  console.log(`evidence: ${path.relative(root, evidencePath)}`);
  console.log(
    `CA Mode lifecycle acceptance: ${summary.passed} passed, ${summary.failed} failed, ${summary.notRun} not run`,
  );
  if (summary.failed > 0) process.exitCode = 1;
}

function safeDshVersion() {
  try {
    return JSON.parse(readFileSync(path.join(dshInstallDir, "package.json"), "utf8")).version;
  } catch {
    return null;
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? (error.stack ?? error.message) : String(error));
  process.exitCode = 1;
});

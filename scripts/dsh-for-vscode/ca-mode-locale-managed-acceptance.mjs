/**
 * Real managed-host acceptance for CA Mode managed locale sync lifecycle.
 *
 * This is not a unit test and not a mock of the CA Mode client. It:
 *   1. boots a real `@deepseek-ai/dsh` Web host on an isolated DSH_HOME;
 *   2. installs and selects the real `@skill-studio-next/ca-mode` bundle;
 *   3. starts the real C Local Bridge (`dist/src/transport/local-adapter.js`)
 *      in front of that host with the real C `LocaleSync` state/ack owner;
 *   4. drives a real headless Chrome over CDP into the adapter-served page;
 *   5. holds real locale-state/ACK network traffic in flight while disabling
 *      the CA bundle through DSH's native Plugins page, which disposes the
 *      plugin effect and stops `LocaleSyncRuntime`;
 *   6. verifies that stopped/late-generation responses do not write the DSH
 *      Locale or produce a stale acknowledgement, while a new generation
 *      after re-enable still converges on the next managed revision.
 *
 * Run (Windows/macOS/Linux; Chrome required):
 *   DSH_INSTALL_DIR=/path/to/node_modules/@deepseek-ai/dsh \
 *   DSH_NODE_EXECUTABLE=$(which node) \
 *   CHROME_PATH="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" \
 *   node scripts/dsh-for-vscode/ca-mode-locale-managed-acceptance.mjs
 *
 * `dsh/plugins/ca-mode/lib` and `extensions/dsh-for-vscode/dist` must be built
 * (`pnpm run build:ca-mode-plugin` and `pnpm run build:extension`).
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
  process.env.SSN_CA_LOCALE_EVIDENCE ??
  path.join(extensionDir, "evidence", "ca-mode-lifecycle", "locale-managed.json");
const dshInstallDir = process.env.DSH_INSTALL_DIR;
const dshNode = process.env.DSH_NODE_EXECUTABLE ?? process.execPath;
const chrome =
  process.env.CHROME_PATH ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const keep = process.argv.includes("--keep");
const dshBin = path.join(dshInstallDir ?? "", "lib", "bin.js");
const caPackage = "@skill-studio-next/ca-mode";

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
if (!existsSync(path.join(pluginDir, "lib", "client.js"))) {
  console.error("dsh/plugins/ca-mode/lib/client.js is missing; build the CA plugin first");
  process.exit(2);
}

const { startLocalAdapter } = require(
  path.join(extensionDir, "dist", "src", "transport", "local-adapter.js"),
);
const { authenticateWithLaunchUrl } = require(
  path.join(extensionDir, "dist", "src", "transport", "dsh-auth.js"),
);
const { LocaleSync } = require(path.join(extensionDir, "dist", "src", "locale", "sync.js"));
const { LOCALE_ACK_PATH, LOCALE_STATE_PATH } = require(
  path.join(extensionDir, "dist", "src", "locale", "protocol.js"),
);

const results = [];
let tempRoot = "";
const cleanups = [];
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const STATE_SUFFIX = `/${LOCALE_STATE_PATH}`;
const ACK_SUFFIX = `/${LOCALE_ACK_PATH}`;

function record(id, name, pass, detail = null) {
  const status = pass ? "PASS" : "FAIL";
  results.push({ id, name, status, detail });
  console.log(`${status}  ${id} ${name}`);
}

async function runStep(id, name, fn) {
  const startedAt = Date.now();
  try {
    const detail = await fn();
    const pass = detail?.pass !== false;
    const { pass: _ignored, ...safeDetail } = detail ?? {};
    record(id, name, pass, { ...safeDetail, ms: Date.now() - startedAt });
    return { ok: pass, detail: safeDetail };
  } catch (error) {
    const message = error instanceof Error ? (error.stack ?? error.message) : String(error);
    record(id, name, false, { error: message, ms: Date.now() - startedAt });
    return { ok: false, error: message };
  }
}

function assertCondition(condition, message) {
  if (!condition) throw new Error(message);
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

function run(command, args, options = {}) {
  return new Promise((done, fail) => {
    const child = spawn(command, args, {
      env: { ...process.env, ...options.env },
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => (stdout += chunk));
    child.stderr.on("data", (chunk) => (stderr += chunk));
    const timer = setTimeout(() => {
      child.kill();
      fail(new Error(`command timed out: ${command} ${args.join(" ")}`));
    }, options.timeoutMs ?? 180000);
    child.on("error", (error) => {
      clearTimeout(timer);
      fail(error);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      done({ code: code ?? -1, stdout, stderr });
    });
  });
}

class Host {
  constructor(home, profile) {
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
    this.eventHandlers = new Map();
  }

  async open() {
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
      if (message.id === undefined) {
        if (typeof message.method === "string") {
          for (const handler of this.eventHandlers.get(message.method) ?? []) {
            try {
              handler(message.params ?? {});
            } catch {
              // test harness event listeners are best effort
            }
          }
        }
        return;
      }
      const handler = this.pending.get(message.id);
      if (handler) {
        this.pending.delete(message.id);
        handler(message);
      }
    });
    await this.send("Runtime.enable");
    await this.send("Page.enable");
    await this.send("Network.enable");
  }

  onEvent(method, handler) {
    const list = this.eventHandlers.get(method) ?? [];
    list.push(handler);
    this.eventHandlers.set(method, list);
  }

  async navigate(url) {
    await this.send("Page.navigate", { url });
  }

  send(method, params = {}) {
    return new Promise((done, fail) => {
      const id = this.nextId++;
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

async function waitFor(check, timeoutMs = 30000, intervalMs = 250) {
  const deadline = Date.now() + timeoutMs;
  let last = null;
  while (Date.now() < deadline) {
    last = await check();
    if (last) return last;
    await sleep(intervalMs);
  }
  return null;
}

async function dismissDialogs(page) {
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
      if (!button) return false;
      button.click();
      return true;
    })()`);
    if (!clicked) break;
    await sleep(300);
  }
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
    if (!target) return false;
    target.click();
    return true;
  })()`);
}

async function openSession(page, sessionId) {
  const selector = `[data-row-key="session:${sessionId}"]`;
  return await page.evaluate(`(() => {
    const row = document.querySelector(${JSON.stringify(selector)});
    if (!row) return false;
    (row.querySelector("button") ?? row).click();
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

async function snapshot(page) {
  return await page.evaluate(`(() => {
    const docks = [...document.querySelectorAll('[data-skill-studio="ca-mode-home"]')];
    const bodyText = document.body ? document.body.innerText : "";
    const sessions = [...document.querySelectorAll('[data-row-key^="session:"]')].map((entry) =>
      entry.getAttribute("data-row-key").slice("session:".length),
    );
    const card = document.querySelector('[data-plugin-package="${caPackage}"]');
    const control = card?.querySelector('button[role="switch"]') ?? null;
    return {
      urlPath: location.pathname,
      documentLang: document.documentElement.lang,
      caDockCount: docks.length,
      caDockText: docks[0]?.innerText ?? null,
      composerPresent: Boolean(document.querySelector('[data-composer-input="true"]')),
      pluginCardPresent: Boolean(card),
      pluginStatus: card?.getAttribute("data-plugin-status") ?? null,
      pluginSwitchChecked: control ? control.getAttribute("aria-checked") === "true" : null,
      pluginSwitchDisabled: control ? Boolean(control.disabled) : null,
      clientSyncFailure: Boolean(document.querySelector("[data-client-sync-failure]")),
      sessionIds: sessions,
      noReloadMarker: window.__ssnLocaleNoReloadMarker ?? null,
    };
  })()`);
}

async function waitForClientSyncSettled(page, timeoutMs = 30000) {
  return await waitFor(
    async () =>
      await page.evaluate(`(() => {
        const text = document.body ? document.body.innerText : "";
        return !/Syncing plugins on this page/u.test(text) &&
          !document.querySelector("[data-client-sync-failure]");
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
        return control.getAttribute("aria-checked") === ${JSON.stringify(String(enabled))}
          ? { checked: true, status: card.getAttribute("data-plugin-status") }
          : null;
      })()`),
    30000,
    500,
  );
  if (!changed) {
    throw new Error(`the CA Mode bundle did not become ${enabled ? "enabled" : "disabled"}`);
  }
  await waitForClientSyncSettled(page);
  await sleep(1200);
  await dismissDialogs(page);
  return { before, after: await snapshot(page) };
}

async function createConversation(page) {
  await dismissDialogs(page);
  const clicked = await clickNewSession(page);
  if (!clicked) throw new Error("the New session button was not found");
  for (let attempt = 0; attempt < 4; attempt += 1) {
    await sleep(1000);
    await dismissDialogs(page);
    const ready = await page.evaluate(
      "Boolean(document.querySelector('[data-composer-input=\"true\"]'))",
    );
    if (ready) return;
  }
  throw new Error("the composer did not appear for a new Session");
}

async function waitForCaDock(page, timeoutMs = 30000) {
  return await waitFor(
    async () => {
      await dismissDialogs(page);
      const observed = await snapshot(page);
      return observed.caDockCount === 1 ? observed : null;
    },
    timeoutMs,
    500,
  );
}

async function waitForCaHomeAbsent(page, timeoutMs = 30000) {
  return await waitFor(
    async () => {
      await dismissDialogs(page);
      const observed = await snapshot(page);
      return observed.caDockCount === 0 && observed.composerPresent ? observed : null;
    },
    timeoutMs,
    500,
  );
}

function readDshVersion() {
  try {
    return JSON.parse(readFileSync(path.join(dshInstallDir, "package.json"), "utf8")).version;
  } catch {
    return null;
  }
}

function ackSummary(attempt) {
  return {
    protocolVersion: attempt.protocolVersion,
    revision: attempt.revision,
    requested: attempt.requested,
    active: attempt.active,
    applied: attempt.applied,
    error: attempt.error,
  };
}

async function main() {
  const rawTempRoot = mkdtempSync(path.join(os.tmpdir(), "ssn-ca-locale-managed-"));
  tempRoot = realpathSync.native(rawTempRoot);
  const home = path.join(tempRoot, "home");
  const pluginBundleDir = path.join(tempRoot, "ca-mode-bundle");
  mkdirSync(home, { recursive: true });
  cpSync(pluginDir, pluginBundleDir, { recursive: true });

  const instanceId = "instance-locale-managed-01";
  const token = "ca-locale-01";
  let vscodeLanguage = "zh-cn";
  const localeSync = new LocaleSync({
    getVsCodeLanguage: () => vscodeLanguage,
    getInstanceId: () => instanceId,
    log: () => {},
  });
  localeSync.setBridge(true, instanceId);
  const ackAttempts = [];
  const acceptedAcks = [];
  const bridge = {
    state: () => localeSync.state(),
    ack: (raw) => {
      const answer = localeSync.acceptAck(raw);
      if (raw !== null && typeof raw === "object") ackAttempts.push(ackSummary(raw));
      if (answer.status === 204) {
        acceptedAcks.push({
          revision: raw?.revision,
          requested: raw?.requested,
          active: raw?.active,
          applied: raw?.applied,
        });
      }
      return answer;
    },
  };

  const install = await run(
    dshNode,
    [dshBin, "plugin", "--profile", "web", "add", pluginBundleDir],
    { env: { DSH_HOME: home, ELECTRON_RUN_AS_NODE: "1" } },
  );
  if (install.code !== 0) {
    throw new Error(`plugin add failed: ${install.stderr.slice(-1200)}`);
  }
  const profileManifestPath = path.join(home, "profiles", "web", "package.json");
  const manifest = JSON.parse(readFileSync(profileManifestPath, "utf8"));
  if (!(manifest.dsh?.profile?.bundles ?? []).includes(caPackage)) {
    manifest.dsh = {
      ...(manifest.dsh ?? {}),
      profile: {
        ...(manifest.dsh?.profile ?? {}),
        bundles: [...(manifest.dsh?.profile?.bundles ?? []), caPackage],
      },
    };
    writeFileSync(profileManifestPath, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
  }

  const host = new Host(home, "web");
  cleanups.push(() => host.stop());
  const launchUrl = await host.start();
  const authenticated = await authenticateWithLaunchUrl(launchUrl);
  const adapter = await startLocalAdapter({
    host: {
      authority: authenticated.authority,
      port: authenticated.port,
      cookie: authenticated.cookie,
      source: "ca-locale-managed-acceptance",
    },
    token,
    localeBridge: bridge,
    log: () => {},
  });
  cleanups.push(() => adapter.dispose());

  const page = new BrowserPage(path.join(tempRoot, "chrome-locale-managed"));
  cleanups.push(() => page.close());
  await page.open();

  let fetchMode = "holdStateRequest";
  let heldFilter = null;
  let observedStateGets = 0;
  let observedAckPosts = 0;
  let observedStateResponses = 0;
  const held = [];

  const isLocalePath = (url, suffix) => {
    try {
      return new URL(url).pathname.endsWith(suffix);
    } catch {
      return false;
    }
  };

  page.onEvent("Fetch.requestPaused", (params) => {
    const url = params.request?.url ?? "";
    const method = params.request?.method ?? "";
    const isState = isLocalePath(url, STATE_SUFFIX);
    const isAck = isLocalePath(url, ACK_SUFFIX);
    const stage = typeof params.responseStatusCode === "number" ? "response" : "request";
    if (isState && method === "GET") {
      if (stage === "request") observedStateGets += 1;
      else observedStateResponses += 1;
    }
    if (isAck && method === "POST") observedAckPosts += 1;

    const holdIt =
      (stage === "request" &&
        ((fetchMode === "holdStateRequest" && isState && method === "GET") ||
          (fetchMode === "holdAckRequest" && isAck && method === "POST"))) ||
      (stage === "response" &&
        fetchMode === "holdStateResponse" &&
        isState &&
        method === "GET" &&
        (heldFilter === null || heldFilter(params)));
    if (holdIt) {
      if (fetchMode === "holdStateResponse") fetchMode = "pass";
      held.push({
        requestId: params.requestId,
        url,
        method,
        stage,
        responseStatusCode: params.responseStatusCode ?? null,
        heldAt: Date.now(),
      });
      return;
    }
    const command = stage === "response" ? "Fetch.continueResponse" : "Fetch.continueRequest";
    page.send(command, { requestId: params.requestId }).catch(() => {
      // the request may have been aborted by the lifecycle stop
    });
  });

  const waitForHeld = (predicate, timeoutMs = 20000) =>
    waitFor(async () => held.find((entry) => predicate(entry)) ?? null, timeoutMs, 100);

  const releaseHeld = async (entry) => {
    if (!entry) return { outcome: "missing" };
    const index = held.indexOf(entry);
    if (index >= 0) held.splice(index, 1);
    try {
      if (entry.stage === "response") {
        await page.send("Fetch.continueResponse", { requestId: entry.requestId });
      } else {
        await page.send("Fetch.continueRequest", { requestId: entry.requestId });
      }
      return { outcome: "continued", stage: entry.stage };
    } catch (error) {
      return {
        outcome: "not-delivered",
        stage: entry.stage,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  };

  const releaseHeldResponse = async (entry) => {
    if (!entry) return { outcome: "missing" };
    try {
      await page.send("Fetch.continueResponse", { requestId: entry.requestId });
      return { outcome: "continued", stage: entry.stage };
    } catch (error) {
      return {
        outcome: "not-delivered",
        stage: entry.stage,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  };

  await page.send("Fetch.enable", {
    patterns: [{ urlPattern: `*${STATE_SUFFIX}*`, requestStage: "Request" }],
  });
  await page.navigate(adapter.baseUrl);
  await page.waitReady();
  await page.evaluate('window.__ssnLocaleNoReloadMarker = "alive"');
  const bootSample = await snapshot(page);
  const initialStateRequest = await waitForHeld(
    (entry) => isLocalePath(entry.url, STATE_SUFFIX) && entry.method === "GET",
    10000,
  );
  await createConversation(page);
  const initialCa = await waitForCaDock(page, 45000);
  assertCondition(initialCa, "the CA Mode home did not appear in the managed DSH page");

  const initialDiagnostics = localeSync.diagnostics();
  await runStep(
    "LOC-01",
    "real managed DSH loads CA Mode while the managed locale-state fetch is held in flight",
    async () => {
      const pass =
        initialCa.caDockCount === 1 &&
        initialCa.noReloadMarker === "alive" &&
        initialStateRequest !== null &&
        initialStateRequest.stage === "request" &&
        initialDiagnostics.revision === 1 &&
        initialDiagnostics.language.locale === "zh" &&
        initialDiagnostics.status === "waiting" &&
        acceptedAcks.length === 0 &&
        initialCa.documentLang === "en";
      return {
        pass,
        documentLang: initialCa.documentLang,
        caDockCount: initialCa.caDockCount,
        noReloadMarker: initialCa.noReloadMarker,
        stateGetHeld: initialStateRequest !== null,
        stateGetStage: initialStateRequest?.stage ?? null,
        bridgeState: {
          revision: initialDiagnostics.revision,
          locale: initialDiagnostics.language.locale,
          vscodeLanguage: initialDiagnostics.language.vscodeLanguage,
          status: initialDiagnostics.status,
        },
        acceptedAcks: acceptedAcks.length,
        bootDocumentLang: bootSample.documentLang,
      };
    },
  );

  let sessionIds = initialCa.sessionIds;
  let stateGetCountAfterInitial = observedStateGets;

  await runStep(
    "CA-L11a",
    "stop during an in-flight managed locale-state request aborts it without writing the DSH locale or sending an ACK",
    async () => {
      const disabled = await toggleCaBundle(page, false);
      const released = await releaseHeld(initialStateRequest);
      await sleep(1200);
      await openSession(page, sessionIds[0]);
      await sleep(1000);
      await dismissDialogs(page);
      const nativeAfterDisable = await waitForCaHomeAbsent(page, 30000);
      const stateCountAtStop = observedStateGets;
      await sleep(2600);
      const diagnostics = localeSync.diagnostics();
      const after = await snapshot(page);
      const pass =
        disabled.before.checked === true &&
        disabled.before.status !== "disabled" &&
        disabled.after.pluginSwitchChecked === false &&
        disabled.after.clientSyncFailure === false &&
        disabled.after.noReloadMarker === "alive" &&
        nativeAfterDisable !== null &&
        nativeAfterDisable.caDockCount === 0 &&
        nativeAfterDisable.composerPresent === true &&
        after.documentLang === "en" &&
        observedStateGets === stateCountAtStop &&
        diagnostics.revision === 1 &&
        diagnostics.lastAck === null &&
        diagnostics.status === "waiting" &&
        acceptedAcks.length === 0;
      return {
        pass,
        pluginDisabled: disabled.after.pluginSwitchChecked === false,
        pluginStatus: disabled.after.pluginStatus,
        noReloadMarker: disabled.after.noReloadMarker,
        caDockCountAfterOpenSession: nativeAfterDisable?.caDockCount ?? null,
        documentLangAfterStopAndRelease: after.documentLang,
        released,
        stateGetsBeforeStop: stateCountAtStop,
        stateGetsAfterPollWindow: observedStateGets,
        bridgeRevision: diagnostics.revision,
        bridgeStatus: diagnostics.status,
        bridgeLastAck: diagnostics.lastAck,
        acceptedAcks: acceptedAcks.length,
      };
    },
  );

  await runStep(
    "LOC-02",
    "re-enabling CA Mode starts a new generation that applies the managed locale and acks the exact revision",
    async () => {
      fetchMode = "pass";
      const enabled = await toggleCaBundle(page, true);
      await openSession(page, sessionIds[0]);
      await sleep(1200);
      await dismissDialogs(page);
      const observed = await waitFor(
        async () => {
          const value = await snapshot(page);
          return value.caDockCount === 1 &&
            /^zh(?:-|$)/u.test(value.documentLang) &&
            localeSync.diagnostics().lastAck !== null
            ? value
            : null;
        },
        20000,
        400,
      );
      assertCondition(observed, "the new generation did not apply the managed zh locale");
      const diagnostics = localeSync.diagnostics();
      const rev1Acks = acceptedAcks.filter((entry) => entry.revision === 1);
      const after = await snapshot(page);
      sessionIds = after.sessionIds.length > 0 ? after.sessionIds : sessionIds;
      const pass =
        enabled.before.checked === false &&
        enabled.after.pluginSwitchChecked === true &&
        enabled.after.clientSyncFailure === false &&
        observed.caDockCount === 1 &&
        observed.noReloadMarker === "alive" &&
        /^zh(?:-|$)/u.test(observed.documentLang) &&
        observedStateGets > stateGetCountAfterInitial &&
        diagnostics.revision === 1 &&
        diagnostics.status === "applied" &&
        diagnostics.lastAck?.active === "zh" &&
        diagnostics.lastAck?.applied === true &&
        rev1Acks.length === 1 &&
        ackAttempts.filter((entry) => entry.revision === 1).length === 1;
      stateGetCountAfterInitial = observedStateGets;
      return {
        pass,
        pluginEnabled: enabled.after.pluginSwitchChecked === true,
        noReloadMarker: observed.noReloadMarker,
        caDockCount: observed.caDockCount,
        documentLang: observed.documentLang,
        stateGetsTotal: observedStateGets,
        bridgeRevision: diagnostics.revision,
        bridgeStatus: diagnostics.status,
        bridgeLastAck: diagnostics.lastAck,
        acceptedRevision1Acks: rev1Acks,
        ackAttempts: ackAttempts.map((entry) => ({ ...entry })),
      };
    },
  );

  await runStep(
    "CA-L11c",
    "stop during an in-flight managed locale ACK aborts it without a later ACK or stale poll",
    async () => {
      fetchMode = "holdAckRequest";
      const observedAckBaseline = observedAckPosts;
      vscodeLanguage = "en";
      localeSync.refresh("locale-managed-acceptance-to-en");
      const heldAck = await waitForHeld(
        (entry) => isLocalePath(entry.url, ACK_SUFFIX) && entry.method === "POST",
        20000,
      );
      assertCondition(heldAck !== null, "the managed locale ACK POST was not observed in flight");
      const heldAckIndex = held.indexOf(heldAck);
      if (heldAckIndex >= 0) held.splice(heldAckIndex, 1);
      const beforeStop = await snapshot(page);
      const diagnosticsBeforeStop = localeSync.diagnostics();
      const disabled = await toggleCaBundle(page, false);
      const released = await releaseHeld(heldAck);
      await sleep(800);
      const ackAttemptsAfterRelease = ackAttempts.length;
      const acceptedAfterRelease = acceptedAcks.length;
      const ackPostsAfterRelease = observedAckPosts;
      const stateGetsAfterRelease = observedStateGets;
      await sleep(2600);
      const diagnostics = localeSync.diagnostics();
      await openSession(page, sessionIds[0]);
      await sleep(1000);
      await dismissDialogs(page);
      const nativeAfterDisable = await waitForCaHomeAbsent(page, 30000);
      const after = await snapshot(page);
      const revision2Accepted = acceptedAcks.filter((entry) => entry.revision === 2).length;
      const revision2Attempts = ackAttempts.filter((entry) => entry.revision === 2).length;
      const pass =
        observedAckPosts > observedAckBaseline &&
        beforeStop.documentLang === "en" &&
        diagnosticsBeforeStop.revision === 2 &&
        disabled.before.checked === true &&
        disabled.after.pluginSwitchChecked === false &&
        disabled.after.clientSyncFailure === false &&
        disabled.after.noReloadMarker === "alive" &&
        ackAttempts.length === ackAttemptsAfterRelease &&
        acceptedAcks.length === acceptedAfterRelease &&
        observedAckPosts === ackPostsAfterRelease &&
        observedStateGets === stateGetsAfterRelease &&
        revision2Accepted <= 1 &&
        revision2Attempts <= 1 &&
        diagnostics.revision === 2 &&
        after.documentLang === "en" &&
        nativeAfterDisable?.caDockCount === 0;
      return {
        pass,
        documentLangBeforeStop: beforeStop.documentLang,
        documentLangAfterStop: after.documentLang,
        ackHeldInFlight: heldAck !== null,
        released,
        pluginDisabled: disabled.after.pluginSwitchChecked === false,
        noReloadMarker: disabled.after.noReloadMarker,
        caDockCountAfterOpenSession: nativeAfterDisable?.caDockCount ?? null,
        acceptedRevision2Acks: revision2Accepted,
        revision2AckAttempts: revision2Attempts,
        ackAttemptsBeforeStop: ackAttemptsAfterRelease,
        ackAttemptsAfterPollWindow: ackAttempts.length,
        ackPostsBeforeStop: ackPostsAfterRelease,
        ackPostsAfterPollWindow: observedAckPosts,
        stateGetsBeforeStop: stateGetsAfterRelease,
        stateGetsAfterPollWindow: observedStateGets,
        bridgeRevision: diagnostics.revision,
        bridgeStatus: diagnostics.status,
      };
    },
  );

  // Switch interception to the response stage so the old generation receives a
  // real revision-3 state body while a newer revision-4 generation starts.
  await page.send("Fetch.disable");
  const observedResponseStart = observedStateResponses;
  await page.send("Fetch.enable", {
    patterns: [{ urlPattern: `*${STATE_SUFFIX}*`, requestStage: "Response" }],
  });
  fetchMode = "holdStateResponse";
  heldFilter = () => true;

  await runStep(
    "CA-L11d",
    "stop during an in-flight managed locale-state response aborts the old generation; the re-enabled generation converges on the latest revision",
    async () => {
      vscodeLanguage = "zh-cn";
      localeSync.refresh("locale-managed-acceptance-old-generation");
      const enabled = await toggleCaBundle(page, true);
      const heldResponse = await waitForHeld(
        (entry) => isLocalePath(entry.url, STATE_SUFFIX) && entry.stage === "response",
        20000,
      );
      assertCondition(heldResponse !== null, "the old-generation state response was not held");
      const oldRevision = 3;
      const releasedHeldIndex = held.indexOf(heldResponse);
      if (releasedHeldIndex >= 0) held.splice(releasedHeldIndex, 1);

      vscodeLanguage = "en";
      localeSync.refresh("locale-managed-acceptance-new-generation");
      const disabled = await toggleCaBundle(page, false);
      fetchMode = "pass";
      const reenabled = await toggleCaBundle(page, true);
      await openSession(page, sessionIds[0]);
      await sleep(1000);
      await dismissDialogs(page);
      const converged = await waitFor(
        async () => {
          const value = await snapshot(page);
          const diagnostics = localeSync.diagnostics();
          return value.caDockCount === 1 &&
            value.documentLang === "en" &&
            acceptedAcks.filter((entry) => entry.revision === 4).length === 1 &&
            diagnostics.lastAck?.active === "en"
            ? { value, diagnostics }
            : null;
        },
        20000,
        400,
      );
      assertCondition(
        converged,
        "the new generation did not converge on managed revision 4 after re-enable",
      );

      const releaseOld = await releaseHeldResponse(heldResponse);
      await sleep(1400);
      const after = await snapshot(page);
      const diagnostics = localeSync.diagnostics();
      const oldRevisionAcks = acceptedAcks.filter((entry) => entry.revision === oldRevision);
      const revision4Acks = acceptedAcks.filter((entry) => entry.revision === 4);
      const pass =
        enabled.after.pluginSwitchChecked === true &&
        disabled.after.pluginSwitchChecked === false &&
        reenabled.after.pluginSwitchChecked === true &&
        reenabled.after.clientSyncFailure === false &&
        converged.value.noReloadMarker === "alive" &&
        converged.value.documentLang === "en" &&
        converged.value.caDockCount === 1 &&
        diagnostics.revision === 4 &&
        diagnostics.status === "applied" &&
        diagnostics.lastAck?.active === "en" &&
        diagnostics.lastAck?.applied === true &&
        revision4Acks.length === 1 &&
        oldRevisionAcks.length === 0 &&
        ackAttempts.filter((entry) => entry.revision === oldRevision).length === 0 &&
        after.documentLang === "en" &&
        after.caDockCount === 1;
      return {
        pass,
        heldResponseStage: heldResponse.stage,
        heldResponseRevision: oldRevision,
        releasedOldResponse: releaseOld,
        pluginDisabled: disabled.after.pluginSwitchChecked === false,
        pluginReenabled: reenabled.after.pluginSwitchChecked === true,
        noReloadMarker: after.noReloadMarker,
        caDockCount: after.caDockCount,
        documentLangAfterOldRelease: after.documentLang,
        stateResponsesObserved: observedStateResponses - observedResponseStart,
        bridgeRevision: diagnostics.revision,
        bridgeStatus: diagnostics.status,
        bridgeLastAck: diagnostics.lastAck,
        revision4AcceptedAcks: revision4Acks,
        oldRevisionAcceptedAcks: oldRevisionAcks.length,
        oldRevisionAckAttempts: ackAttempts.filter((entry) => entry.revision === oldRevision)
          .length,
        ackAttempts: ackAttempts.map((entry) => ({ ...entry })),
      };
    },
  );

  return {
    dshVersion: readDshVersion(),
    observed: {
      stateGets: observedStateGets,
      stateResponses: observedStateResponses,
      ackPosts: observedAckPosts,
    },
    acceptedAcks,
    ackAttempts,
    bridgeDiagnostics: localeSync.diagnostics(),
  };
}

let summary = null;
try {
  summary = await main();
} catch (error) {
  const message = error instanceof Error ? (error.stack ?? error.message) : String(error);
  record("LOC-00", "managed locale acceptance harness completed", false, { error: message });
} finally {
  for (const cleanup of cleanups.splice(0).reverse()) {
    try {
      await cleanup();
    } catch {
      // best effort
    }
  }
  if (tempRoot && !keep) {
    const resolved = path.resolve(tempRoot);
    const tempBase = path.resolve(os.tmpdir());
    if (resolved.startsWith(`${tempBase}${path.sep}`)) {
      try {
        rmSync(resolved, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
      } catch (error) {
        console.error(`cleanup failed: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  }
}

const passed = results.filter((entry) => entry.status === "PASS").length;
const failed = results.filter((entry) => entry.status === "FAIL").length;
const evidence = {
  schema: 1,
  kind: "ca-mode-locale-managed-acceptance",
  covers: ["CA-L11", "FND-PR-21-02"],
  ...collectEvidenceMeta({
    command: "node scripts/dsh-for-vscode/ca-mode-locale-managed-acceptance.mjs",
    artifacts: ["extensions/dsh-for-vscode/dist", "dsh/plugins/ca-mode/lib"],
  }),
  generatedAt: new Date().toISOString(),
  environment: {
    platform: `${process.platform}-${process.arch}`,
    node: process.version,
    dshInstallDir: "<dsh-install>",
    dshVersion: summary?.dshVersion ?? null,
    chrome: path.basename(chrome),
    pageLanguage: "en-US",
    layer:
      "real DSH Web host + real C Local Bridge + real C LocaleSync + real CA Mode bundle + headless Chrome",
  },
  summary: {
    passed,
    failed,
    status: failed === 0 ? "PASS" : "FAIL",
  },
  observations: summary?.observed ?? null,
  acceptedAcks: summary?.acceptedAcks ?? [],
  ackAttempts: summary?.ackAttempts ?? [],
  bridgeDiagnostics: summary?.bridgeDiagnostics ?? null,
  results: cleanDeep(results),
};
mkdirSync(path.dirname(evidencePath), { recursive: true });
writeFileSync(evidencePath, `${JSON.stringify(evidence, null, 2)}\n`, "utf8");
console.log("");
console.log(
  `CA Mode managed locale acceptance: ${passed} passed, ${failed} failed -> ${evidence.summary.status}`,
);
console.log(`evidence: ${path.relative(root, evidencePath)}`);
if (failed > 0) process.exitCode = 1;

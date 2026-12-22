/**
 * F10 diagnostic (analysis only): observe VS Code WebviewView / Extension Host
 * lifecycle when workspace folders change.
 *
 * This script does not change product behavior. It launches the built extension
 * in a real VS Code Desktop window and records:
 *  - Extension Host PID changes (from the VS Code Extension Host log),
 *  - webview shell and DSH iframe CDP target churn,
 *  - whether a JS marker inside the DSH document survived the operation,
 *  - phase timings for:
 *      A. single-folder window -> `--add` a second folder (platform conversion),
 *      B. saved multi-root workspace -> `--add` / `--remove` folders.
 *
 * Run (after `pnpm run build:extension`):
 *   node scripts/dsh-for-vscode/webview-lifecycle-diagnostic.mjs
 *
 * Evidence:
 *   extensions/dsh-for-vscode/evidence/f10-webview-lifecycle-diagnostic/diagnostic.json
 */

import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const extensionPath = path.join(root, "extensions", "dsh-for-vscode");
const extensionEntry = path.join(extensionPath, "dist", "src", "extension.js");
const evidenceDir = path.join(extensionPath, "evidence", "f10-webview-lifecycle-diagnostic");
const explicitCodeExecutable = process.env.SSN_VSCODE_EXECUTABLE?.trim() || "";
const codeExecutable =
  explicitCodeExecutable !== ""
    ? explicitCodeExecutable
    : path.join(process.env.LOCALAPPDATA ?? "", "Programs", "Microsoft VS Code", "Code.exe");

const OPEN_CHAT_COMMAND = "SKILL Studio: Open DSH Chat";
const STOP_INSTANCE_COMMAND = "SKILL Studio: Stop the DSH Instance Started by This Extension";
const COMPOSER_SELECTOR = '[data-composer-input="true"]';
const WB_MARKER = "window.__f10DiagWorkbenchMarker";
const DSH_MARKER = "window.__f10DiagDshMarker";
const MARKER_VALUE = "alive";

const home = os.homedir();
const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ssn-f10-lifecycle-"));
const consoleLines = [];

function log(message) {
  const line = `${new Date().toISOString()} ${message}`;
  console.log(line);
  consoleLines.push(line);
}

function redactText(value) {
  if (typeof value !== "string") return value;
  let text = value;
  text = text.split(extensionPath).join("<extension>").split(root).join("<repo>");
  text = text.replace(/[A-Za-z]:[\\/](?:[^\\/"\s]+[\\/])*?AppData[\\/]Local[\\/]Temp/gu, "<temp>");
  text = text.split(os.tmpdir()).join("<temp>");
  text = text.split(home).join("<user-home>");
  text = text.replace(/[A-Za-z]:[\\/]Users[\\/][^\\/"\s]+/gu, "<user-home>");
  // Raw extension output logs are JSON-escaped, so Windows separators appear
  // as `\\`. Redact those spellings too.
  text = text.replace(
    /[A-Za-z]:(?:\\{1,2}|\/)(?:[^\\/"\s]+(?:\\{1,2}|\/))*?AppData(?:\\{1,2}|\/)Local(?:\\{1,2}|\/)Temp/gu,
    "<temp>",
  );
  text = text.replace(/[A-Za-z]:(?:\\{1,2}|\/)Users(?:\\{1,2}|\/)[^\\/"\s]+/gu, "<user-home>");
  // File URIs keep the user name in a different spelling (for example
  // `file:///c%3A/Users/<name>/...`), which the Windows-path rules above do not
  // catch. Remove the user segment for every spelling.
  text = text.replace(/([\\/])Users[\\/](?!<user-home>)[^\\/"\s]+/giu, "$1Users/<user-home>");
  text = text.replace(
    /file:\/\/\/[A-Za-z]%3A\/Users\/<user-home>\/AppData\/Local\/Temp/gu,
    "file:///<temp>",
  );
  text = text.replace(/([?&]__adapter=)[^&\s"']+/gu, "$1<redacted>");
  text = text.replace(/([?&](?:token|secret|apikey|api_key)=)[^&\s"']+/giu, "$1<redacted>");
  text = text.replace(/dsh-auth-[A-Za-z0-9._-]+/gu, "dsh-auth-<redacted>");
  return text;
}

function redactDeep(value, key = "") {
  if (/cookie|secret|token|credential|authorization|password|apikey/iu.test(key)) {
    return "<redacted>";
  }
  if (typeof value === "string") return redactText(value);
  if (Array.isArray(value)) return value.map((entry) => redactDeep(entry));
  if (value && typeof value === "object") {
    const out = {};
    for (const [entryKey, entryValue] of Object.entries(value)) {
      out[entryKey] = redactDeep(entryValue, entryKey);
    }
    return out;
  }
  return value;
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitFor(producer, timeoutMs, intervalMs = 500) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await producer();
    if (value) return value;
    if (Date.now() >= deadline) return null;
    await delay(intervalMs);
  }
}

function errorText(error) {
  return error instanceof Error ? error.message : String(error);
}

function isProcessAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error && typeof error === "object" && error.code === "EPERM";
  }
}

function killProcessTree(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  spawn("taskkill", ["/pid", String(pid), "/T", "/F"], {
    windowsHide: true,
    stdio: "ignore",
  });
  return true;
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = address && typeof address === "object" ? address.port : 0;
      server.close(() => resolve(port));
    });
  });
}

function vscodeCliEnvironment() {
  const environment = { ...process.env };
  delete environment.ELECTRON_RUN_AS_NODE;
  return environment;
}

function runCodeCli(args, timeoutMs = 30_000) {
  return new Promise((resolve) => {
    const child = spawn(codeExecutable, args, {
      env: vscodeCliEnvironment(),
      stdio: "ignore",
      windowsHide: true,
    });
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      killProcessTree(child.pid);
      resolve({ status: null, error: "timeout" });
    }, timeoutMs);
    child.once("error", (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ status: null, error: errorText(error) });
    });
    child.once("close", (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ status: code, error: null });
    });
  });
}

// ---------------------------------------------------------------------------
// Minimal CDP client and pages.
// ---------------------------------------------------------------------------

class CdpClient {
  constructor(socket) {
    this.socket = socket;
    this.sequence = 0;
    this.pending = new Map();
    this.handlers = new Map();
    this.events = [];
    socket.addEventListener("message", (event) => {
      let message;
      try {
        message = JSON.parse(String(event.data));
      } catch {
        return;
      }
      if (message.id !== undefined) {
        const entry = this.pending.get(message.id);
        if (!entry) return;
        this.pending.delete(message.id);
        if (message.error) entry.reject(new Error(JSON.stringify(message.error)));
        else entry.resolve(message.result);
        return;
      }
      if (typeof message.method !== "string") return;
      // Target lifecycle churn is the lifecycle evidence; never retain URLs with
      // query strings (the adapter entry secret may travel there).
      if (
        message.method === "Target.targetCreated" ||
        message.method === "Target.targetDestroyed"
      ) {
        const info = message.params?.targetInfo ?? {};
        const rawUrl = typeof info.url === "string" ? info.url : "";
        let safeUrl = "";
        try {
          const parsed = new URL(rawUrl);
          safeUrl = `${parsed.protocol}//${parsed.host}${parsed.pathname}`;
        } catch {
          safeUrl = rawUrl.slice(0, 120);
        }
        this.events.push({
          at: Date.now(),
          method: message.method,
          targetId: message.params?.targetId ?? info.targetId ?? null,
          type: info.type ?? null,
          url: safeUrl,
        });
        if (this.events.length > 5000) this.events.shift();
      }
      for (const handler of this.handlers.get(message.method) ?? []) {
        handler(message.params ?? {}, message.sessionId);
      }
    });
  }

  static async connect(url) {
    const socket = new WebSocket(url);
    await new Promise((resolve, reject) => {
      socket.addEventListener("open", resolve, { once: true });
      socket.addEventListener("error", () => reject(new Error(`CDP socket failed: ${url}`)), {
        once: true,
      });
    });
    return new CdpClient(socket);
  }

  on(method, handler) {
    const list = this.handlers.get(method) ?? [];
    list.push(handler);
    this.handlers.set(method, list);
  }

  send(method, params = {}, sessionId) {
    const id = ++this.sequence;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      const payload = { id, method, params };
      if (sessionId) payload.sessionId = sessionId;
      try {
        this.socket.send(JSON.stringify(payload));
      } catch (error) {
        this.pending.delete(id);
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
  }

  close() {
    try {
      this.socket.close();
    } catch {
      // closing an already-closed socket is not an error
    }
  }
}

async function evaluate(client, sessionId, expression) {
  const result = await client.send(
    "Runtime.evaluate",
    { expression, returnByValue: true, awaitPromise: true },
    sessionId,
  );
  if (result.exceptionDetails) {
    throw new Error(
      `Runtime.evaluate failed: ${JSON.stringify(result.exceptionDetails).slice(0, 300)}`,
    );
  }
  return result.result === undefined ? undefined : result.result.value;
}

async function pressKey(client, sessionId, { key, code, virtualKeyCode, modifiers = 0 }) {
  const base = {
    key,
    code,
    windowsVirtualKeyCode: virtualKeyCode,
    nativeVirtualKeyCode: virtualKeyCode,
    modifiers,
  };
  await client.send("Input.dispatchKeyEvent", { type: "rawKeyDown", ...base }, sessionId);
  await client.send("Input.dispatchKeyEvent", { type: "keyUp", ...base }, sessionId);
}

async function clickAt(client, sessionId, x, y) {
  const base = { x, y, button: "left", clickCount: 1 };
  await client.send("Input.dispatchMouseEvent", { type: "mousePressed", ...base }, sessionId);
  await client.send("Input.dispatchMouseEvent", { type: "mouseReleased", ...base }, sessionId);
}

const paletteVisibleExpression = `(() => {
  const widget = document.querySelector(".quick-input-widget");
  return Boolean(widget) && widget.offsetParent !== null;
})()`;

const paletteRowsExpression = `(() => {
  const rows = [...document.querySelectorAll(".quick-input-list .monaco-list-row")];
  return rows.slice(0, 8).map((row) => (row.innerText || "").replace(/\\s+/g, " ").trim().slice(0, 160));
})()`;

// ---------------------------------------------------------------------------
// Workspace / VS Code session state.
// ---------------------------------------------------------------------------

const state = {
  client: null,
  wb: null,
  child: null,
  userDataDir: null,
  extensionsDir: null,
  debugPort: null,
};

function isDshTarget(target) {
  return (
    target.type === "iframe" && /^http:\/\/127\.0\.0\.1:\d+\/dsh-[a-z0-9-]+\//u.test(target.url)
  );
}

function isProductShellTarget(target) {
  return (
    target.type === "iframe" &&
    target.url.startsWith("vscode-webview://") &&
    target.url.includes("extensionId=odango-chan.skill-studio-dsh")
  );
}

function isShellTarget(target) {
  return target.type === "iframe" && target.url.startsWith("vscode-webview://");
}

async function targetInfos() {
  return (await state.client.send("Target.getTargets")).targetInfos;
}

async function shellTargets() {
  return (await targetInfos()).filter((target) => isProductShellTarget(target));
}

async function dshTargets() {
  return (await targetInfos()).filter((target) => isDshTarget(target));
}

function safeTarget(target) {
  if (!target) return null;
  let origin = null;
  try {
    origin = new URL(target.url).origin;
  } catch {
    origin = null;
  }
  return { targetId: target.targetId, type: target.type, origin };
}

async function targetSnapshot() {
  const targets = await targetInfos();
  return {
    shell: targets.filter((target) => isProductShellTarget(target)).map(safeTarget),
    dsh: targets.filter((target) => isDshTarget(target)).map(safeTarget),
  };
}

async function waitForCdpVersion(port, timeoutMs) {
  return await waitFor(
    async () => {
      try {
        const response = await fetch(`http://127.0.0.1:${port}/json/version`);
        if (response.ok) return await response.json();
      } catch {
        // not listening yet
      }
      return null;
    },
    timeoutMs,
    250,
  );
}

async function attachWorkbench(client) {
  const target = await waitFor(
    async () => {
      const targets = (await client.send("Target.getTargets")).targetInfos;
      return targets.find((entry) => entry.type === "page" && /workbench\.html/u.test(entry.url));
    },
    90_000,
    500,
  );
  if (!target) throw new Error("no VS Code workbench page target appeared over CDP");
  const attached = await client.send("Target.attachToTarget", {
    targetId: target.targetId,
    flatten: true,
  });
  const pageSession = attached.sessionId;
  await client.send("Runtime.enable", {}, pageSession);
  await client.send("Page.enable", {}, pageSession);
  const ready = await waitFor(
    async () => {
      try {
        const value = await evaluate(
          client,
          pageSession,
          `Boolean(document.querySelector(".monaco-workbench")) && document.readyState === "complete"`,
        );
        return value === true;
      } catch {
        return null;
      }
    },
    120_000,
    250,
  );
  if (!ready) throw new Error("the VS Code workbench did not finish loading");
  await delay(1200);
  return { pageSession, targetId: target.targetId };
}

async function wbEval(expression) {
  try {
    return await evaluate(state.client, state.wb.pageSession, expression);
  } catch {
    state.wb = await attachWorkbench(state.client);
    return await evaluate(state.client, state.wb.pageSession, expression);
  }
}

async function runCommandFromPalette(commandTitle) {
  let paletteOpen = false;
  for (let attempt = 0; attempt < 4 && !paletteOpen; attempt += 1) {
    try {
      await state.client.send("Page.bringToFront", {}, state.wb.pageSession);
    } catch {
      // the page may be settling
    }
    await wbEval(`(() => {
      const widget = document.querySelector(".quick-input-widget");
      return !widget || getComputedStyle(widget).display === "none";
    })()`);
    await clickAt(state.client, state.wb.pageSession, 600, 300);
    await delay(300 + attempt * 400);
    await pressKey(state.client, state.wb.pageSession, {
      key: "P",
      code: "KeyP",
      virtualKeyCode: 80,
      modifiers: 10,
    });
    paletteOpen =
      (await waitFor(
        async () => {
          try {
            return (await wbEval(paletteVisibleExpression)) === true ? true : null;
          } catch {
            return null;
          }
        },
        15_000,
        300,
      )) === true;
  }
  if (!paletteOpen) throw new Error("the Command Palette did not open");
  await state.client.send("Input.insertText", { text: commandTitle }, state.wb.pageSession);
  const rows = await waitFor(
    async () => {
      try {
        const value = await wbEval(paletteRowsExpression);
        return Array.isArray(value) && value.length > 0 ? value : null;
      } catch {
        return null;
      }
    },
    15_000,
    300,
  );
  if (!rows) throw new Error(`the Command Palette showed no result for "${commandTitle}"`);
  await pressKey(state.client, state.wb.pageSession, {
    key: "Enter",
    code: "Enter",
    virtualKeyCode: 13,
  });
  return rows;
}

async function waitForNewTarget(predicate, excludedIds, timeoutMs) {
  return await waitFor(
    async () => {
      const targets = await targetInfos();
      return (
        targets.find((target) => predicate(target) && !excludedIds.has(target.targetId)) ?? null
      );
    },
    timeoutMs,
    500,
  );
}

async function attachDshDocument(client, timeoutMs, excludedIds = new Set()) {
  const deadline = Date.now() + timeoutMs;
  let lastError = null;
  while (Date.now() < deadline) {
    const targets = (await client.send("Target.getTargets")).targetInfos.filter(
      (target) => isDshTarget(target) && !excludedIds.has(target.targetId),
    );
    const target = targets[targets.length - 1];
    if (!target) {
      await delay(500);
      continue;
    }
    try {
      const attached = await client.send("Target.attachToTarget", {
        targetId: target.targetId,
        flatten: true,
      });
      const sessionId = attached.sessionId;
      await client.send("Runtime.enable", {}, sessionId);
      await evaluate(client, sessionId, "document.title");
      // Let the shell settle: a re-render can replace the framed document again.
      await delay(1200);
      const newest = (await client.send("Target.getTargets")).targetInfos
        .filter((entry) => isDshTarget(entry) && !excludedIds.has(entry.targetId))
        .pop();
      if (newest && newest.targetId !== target.targetId) {
        await delay(500);
        continue;
      }
      return { sessionId, targetId: target.targetId, targetUrl: target.url };
    } catch (error) {
      lastError = error;
      await delay(400);
    }
  }
  throw new Error(
    `could not attach to a stable DSH document target: ${lastError ? errorText(lastError) : "timeout"}`,
  );
}

function createDshHandle(initial) {
  const handle = {
    sessionId: initial.sessionId,
    targetId: initial.targetId,
    targetUrl: initial.targetUrl,
    async eval(expression) {
      try {
        return await evaluate(state.client, handle.sessionId, expression);
      } catch {
        const next = await attachDshDocument(state.client, 60_000);
        handle.sessionId = next.sessionId;
        handle.targetId = next.targetId;
        handle.targetUrl = next.targetUrl;
        return await evaluate(state.client, handle.sessionId, expression);
      }
    },
  };
  return handle;
}

function adapterFacts(handle) {
  const parsed = new URL(handle.targetUrl);
  const prefix = parsed.pathname.replace(/\/$/u, "");
  return { origin: parsed.origin, prefix };
}

async function bridgeState(handle) {
  const adapter = adapterFacts(handle);
  const statePath = `${adapter.origin}${adapter.prefix}/__skill-studio/workspace-state`;
  return await handle.eval(
    `fetch(${JSON.stringify(statePath)}).then((response) => response.json())`,
  );
}

async function waitForBridgeState(handle, predicate, timeoutMs) {
  return await waitFor(
    async () => {
      try {
        const current = await bridgeState(handle);
        return predicate(current) ? current : null;
      } catch {
        return null;
      }
    },
    timeoutMs,
    500,
  );
}

function samePath(left, right) {
  if (typeof left !== "string" || typeof right !== "string" || left === "" || right === "") {
    return false;
  }
  const normalize = (value) => value.replaceAll("\\", "/").replace(/\/+$/u, "");
  const a = normalize(left);
  const b = normalize(right);
  if (a === b) return true;
  const windowsPath = /^[A-Za-z]:\//u.test(a) || /^[A-Za-z]:\//u.test(b);
  return windowsPath && a.toLowerCase() === b.toLowerCase();
}

async function waitForInteractiveDsh(handle, timeoutMs = 90_000) {
  return await waitFor(
    async () => {
      try {
        const interactive = await handle.eval(
          `Boolean(document.querySelector(${JSON.stringify(COMPOSER_SELECTOR)})) && document.readyState === "complete"`,
        );
        return interactive === true ? true : null;
      } catch {
        return null;
      }
    },
    timeoutMs,
    500,
  );
}

// ---------------------------------------------------------------------------
// VS Code launch / instance record / Extension Host log.
// ---------------------------------------------------------------------------

async function launchVscode(target, userDataDir, extensionsDir) {
  const port = await getFreePort();
  state.debugPort = port;
  state.userDataDir = userDataDir;
  state.extensionsDir = extensionsDir;
  const environment = vscodeCliEnvironment();
  environment.SSN_C3_ACCEPTANCE_NATIVE_CWD = "1";
  state.child = spawn(
    codeExecutable,
    [
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${userDataDir}`,
      `--extensions-dir=${extensionsDir}`,
      `--extensionDevelopmentPath=${extensionPath}`,
      "--disable-workspace-trust",
      "--disable-updates",
      "--skip-welcome",
      "--skip-release-notes",
      "--no-sandbox",
      "--disable-gpu-sandbox",
      "--disable-gpu",
      target,
    ],
    { env: environment, stdio: "ignore", windowsHide: true },
  );
  if (!state.child.pid) throw new Error("the VS Code process did not start");
  const cdpVersion = await waitForCdpVersion(port, 90_000);
  if (!cdpVersion) throw new Error("the VS Code debugger endpoint did not come up");
  state.client = await CdpClient.connect(cdpVersion.webSocketDebuggerUrl);
  state.wb = await attachWorkbench(state.client);
  return { port, browser: cdpVersion.Browser, userAgent: cdpVersion["User-Agent"] };
}

function readInstanceRecord(userDataDir) {
  const registryDirectory = path.join(
    userDataDir,
    "User",
    "globalStorage",
    "odango-chan.skill-studio-dsh",
    "dsh-instances",
  );
  try {
    const file = fs
      .readdirSync(registryDirectory)
      .filter((name) => name.endsWith(".json"))
      .map((name) => path.join(registryDirectory, name))
      .sort()
      .pop();
    if (!file) return null;
    const record = JSON.parse(fs.readFileSync(file, "utf8"));
    return {
      instanceId: record.instanceId,
      pid: record.pid,
      state: record.state,
      port: record.port,
      dshVersion: record.dshVersion ?? null,
      workspaceCwd: record.workspaceCwd ?? null,
      workspaceCwdSource: record.workspaceCwdSource ?? null,
    };
  } catch {
    return null;
  }
}

function findFiles(directory, predicate, out = []) {
  let entries = [];
  try {
    entries = fs.readdirSync(directory, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) findFiles(full, predicate, out);
    else if (predicate(entry.name)) out.push(full);
  }
  return out;
}

function parseExtHostEvents(userDataDir) {
  const files = findFiles(
    path.join(userDataDir, "logs"),
    (name) => name.toLowerCase() === "exthost.log",
  );
  const events = [];
  for (const file of files) {
    let raw = "";
    try {
      raw = fs.readFileSync(file, "utf8");
    } catch {
      continue;
    }
    for (const line of raw.split(/\r?\n/u)) {
      const match = line.match(/^(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d{3}) \[([^\]]+)\] (.*)$/u);
      if (!match) continue;
      const [, stamp, , message] = match;
      const atMs = new Date(stamp.replace(" ", "T")).getTime();
      if (!Number.isFinite(atMs)) continue;
      const started = message.match(/^Extension host with pid (\d+) started/u);
      const exited = message.match(/^Extension host with pid (\d+) exiting/u);
      if (started) {
        events.push({ atMs, pid: Number(started[1]), action: "started" });
      } else if (exited) {
        events.push({ atMs, pid: Number(exited[1]), action: "exited" });
      } else if (/^Extension host terminating/u.test(message)) {
        events.push({ atMs, pid: null, action: "terminate-message" });
      } else if (
        /^ExtensionService#_doActivateExtension odango-chan\.skill-studio-dsh/u.test(message)
      ) {
        events.push({ atMs, pid: null, action: "activate-extension" });
      }
    }
  }
  events.sort((a, b) => a.atMs - b.atMs);
  return { files: files.length, events };
}

function activeExtHostPids(events, atMs) {
  const active = new Set();
  for (const event of events) {
    if (event.atMs > atMs) break;
    if (event.action === "started") active.add(event.pid);
    else if (event.action === "exited") active.delete(event.pid);
  }
  return [...active];
}

function publicEvents(events) {
  return events.map((event) => ({
    at: new Date(event.atMs).toISOString(),
    pid: event.pid,
    action: event.action,
  }));
}

function parseExtensionOutputEvents(userDataDir) {
  const files = findFiles(path.join(userDataDir, "logs"), (name) =>
    /-SKILL Studio DSH\.log$/iu.test(name),
  );
  const events = [];
  let raw = "";
  for (const file of files) {
    let text = "";
    try {
      text = fs.readFileSync(file, "utf8");
    } catch {
      continue;
    }
    raw += text;
    for (const line of text.split(/\r?\n/u)) {
      const match = line.match(/^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z) (\S+)(?: (.*))?$/u);
      if (!match) continue;
      const atMs = Date.parse(match[1]);
      if (!Number.isFinite(atMs)) continue;
      let data = null;
      if (match[3]) {
        try {
          data = JSON.parse(match[3]);
        } catch {
          data = match[3];
        }
      }
      events.push({ atMs, event: match[2], data });
    }
  }
  events.sort((a, b) => a.atMs - b.atMs);
  return { files: files.length, events, raw };
}

function publicExtensionEvents(events) {
  return events.map((event) => ({
    at: new Date(event.atMs).toISOString(),
    event: event.event,
    data: event.data === null ? null : redactDeep(event.data),
  }));
}

function extensionHostRestartedSince(userDataDir, sinceMs) {
  const { events } = parseExtHostEvents(userDataDir);
  const restart = events.find(
    (event) =>
      event.atMs >= sinceMs &&
      (event.action === "terminate-message" ||
        event.action === "exited" ||
        event.action === "started"),
  );
  return restart === undefined
    ? null
    : { action: restart.action, at: new Date(restart.atMs).toISOString() };
}

async function waitForExtensionHostRestart(userDataDir, sinceMs, timeoutMs) {
  return await waitFor(
    async () => {
      const restart = extensionHostRestartedSince(userDataDir, sinceMs);
      if (restart === null) return null;
      return { ...restart, detectedAt: Date.now() };
    },
    timeoutMs,
    200,
  );
}

async function workbenchTargetIds() {
  const targets = await targetInfos();
  return targets
    .filter((target) => target.type === "page" && /workbench\.html/u.test(target.url))
    .map((target) => target.targetId);
}

function readWorkspaceFolderNames(workspaceFile) {
  try {
    const parsed = JSON.parse(fs.readFileSync(workspaceFile, "utf8"));
    return Array.isArray(parsed.folders)
      ? parsed.folders.map((folder) => folder.name ?? folder.path ?? null)
      : [];
  } catch {
    return [];
  }
}

async function openChatAndWait() {
  await runCommandFromPalette(OPEN_CHAT_COMMAND);
  const shell = await waitFor(
    async () => {
      const targets = await shellTargets();
      return targets[targets.length - 1] ?? null;
    },
    90_000,
    500,
  );
  if (!shell) throw new Error("the Chat webview shell target did not appear");
  const dsh = await waitFor(
    async () => {
      const targets = await dshTargets();
      return targets[targets.length - 1] ?? null;
    },
    120_000,
    500,
  );
  if (!dsh) throw new Error("the real DSH document target did not appear");
  const attached = await attachDshDocument(state.client, 90_000);
  const handle = createDshHandle(attached);
  const interactive = await waitForInteractiveDsh(handle, 90_000);
  if (!interactive) throw new Error("the DSH composer did not become interactive");
  return { handle, shellTargetId: shell.targetId, dshTargetId: handle.targetId };
}

async function ensureChatAfterReload(initialShellIds, initialDshIds) {
  let neededOpenCommand = false;
  let shell = await waitForNewTarget(
    (target) => isProductShellTarget(target),
    initialShellIds,
    30_000,
  );
  if (!shell) {
    neededOpenCommand = true;
    await runCommandFromPalette(OPEN_CHAT_COMMAND);
    shell = await waitForNewTarget((target) => isShellTarget(target), initialShellIds, 90_000);
  }
  if (!shell) throw new Error("no new Chat webview shell target appeared after reload");
  const shellSeenAt = Date.now();
  const newDsh = await waitForNewTarget(isDshTarget, initialDshIds, 120_000);
  if (!newDsh) throw new Error("no new DSH document target appeared after reload");
  const dshSeenAt = Date.now();
  const attached = await attachDshDocument(state.client, 90_000, initialDshIds);
  const handle = createDshHandle(attached);
  const interactive = await waitForInteractiveDsh(handle, 90_000);
  if (!interactive) throw new Error("the DSH composer did not return after reload");
  const interactiveAt = Date.now();
  return {
    handle,
    shellTargetId: shell.targetId,
    dshTargetId: handle.targetId,
    neededOpenCommand,
    shellSeenAt,
    dshSeenAt,
    interactiveAt,
  };
}

async function stopManagedInstance() {
  const before = readInstanceRecord(state.userDataDir);
  if (!before) return { stopped: true, note: "no instance record" };
  try {
    await runCommandFromPalette(STOP_INSTANCE_COMMAND);
  } catch (error) {
    log(`stop command failed: ${errorText(error)}`);
  }
  const stopped = await waitFor(
    async () => {
      const record = readInstanceRecord(state.userDataDir);
      if (!record) return { recordGone: true };
      if (!isProcessAlive(record.pid)) return { recordGone: false, processGone: true };
      return null;
    },
    25_000,
    500,
  );
  if (!stopped) {
    killProcessTree(before.pid);
    await delay(1000);
    return { stopped: !isProcessAlive(before.pid), forcedKill: true, pid: before.pid };
  }
  return { stopped: true, ...stopped };
}

async function closeWindow() {
  try {
    if (state.client) {
      await Promise.race([state.client.send("Browser.close").catch(() => undefined), delay(5000)]);
    }
  } catch {
    // the connection usually drops while the window closes
  }
  state.client?.close();
  if (state.child) {
    let exited = await waitFor(() => (state.child.exitCode !== null ? true : null), 12_000, 300);
    if (!exited) {
      killProcessTree(state.child.pid);
      exited = await waitFor(() => (state.child.exitCode !== null ? true : null), 10_000, 300);
    }
    return { windowExited: Boolean(exited) };
  }
  return { windowExited: true };
}

// ---------------------------------------------------------------------------
// Scenario A: single-folder window -> `--add` second folder.
// ---------------------------------------------------------------------------

async function runSingleFolderScenario() {
  const directory = path.join(tempRoot, "single-folder");
  const workspaceA = path.join(directory, "project-a");
  const workspaceB = path.join(directory, "project-b");
  const userDataDir = path.join(directory, "user-data");
  const extensionsDir = path.join(directory, "extensions");
  for (const folder of [workspaceA, workspaceB]) {
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, "marker.txt"), `${path.basename(folder)}\n`, "utf8");
  }
  log("scenario A: launching single-folder window");
  const launch = await launchVscode(workspaceA, userDataDir, extensionsDir);
  const opened = await openChatAndWait();
  const initialHandle = opened.handle;
  const initialCheckpointAt = Date.now();
  const initialShellIds = new Set([opened.shellTargetId]);
  const initialDshIds = new Set([opened.dshTargetId]);
  const initialTargets = await targetSnapshot();
  const initialWorkbenchTargets = await workbenchTargetIds();
  const initialInstance = readInstanceRecord(userDataDir);
  const initialExtHost = parseExtHostEvents(userDataDir);
  const initialOutput = parseExtensionOutputEvents(userDataDir);
  await initialHandle.eval(`${DSH_MARKER} = ${JSON.stringify(MARKER_VALUE)}`);
  await wbEval(`${WB_MARKER} = "persisted"`);
  log(
    `scenario A: chat ready (dshPid=${initialInstance?.pid}, extHost=${activeExtHostPids(initialExtHost.events, Date.now()).join(",")})`,
  );

  // Operation 1: adding a folder to a single-folder window makes VS Code enter an
  // untitled multi-root workspace. NativeWorkspaceEditingService.enterWorkspace
  // stops and restarts the Extension Host; the workbench renderer stays.
  const addStartedAt = Date.now();
  const addPromise = runCodeCli(["--user-data-dir", userDataDir, "--add", workspaceB]);
  const restart1 = await waitForExtensionHostRestart(userDataDir, addStartedAt, 30_000);
  const addResult = await addPromise;
  const addReturnedAt = Date.now();
  if (!restart1) throw new Error("scenario A: the Extension Host did not restart after --add");
  const workbenchMarkerAfterAdd = await wbEval(WB_MARKER);
  const workbenchTargetsAfterAdd = await workbenchTargetIds();
  log(
    `scenario A: Extension Host restart detected after --add (${restart1.action}), addCli=${addResult.status}, workbenchMarker=${workbenchMarkerAfterAdd}`,
  );

  const recovered = await ensureChatAfterReload(initialShellIds, initialDshIds);
  const interactiveAt = recovered.interactiveAt;
  const recoveredHandle = recovered.handle;
  const afterReloadTargets = await targetSnapshot();
  const afterReloadInstance = readInstanceRecord(userDataDir);
  const afterReloadExtHost = parseExtHostEvents(userDataDir);
  const pagePersistedAfterReload = (await recoveredHandle.eval(`${DSH_MARKER}`)) === MARKER_VALUE;
  const multiRootState = await waitForBridgeState(
    recoveredHandle,
    (value) => value.bindingState === "UNBOUND_MULTI_ROOT",
    30_000,
  );
  if (!multiRootState) {
    throw new Error("scenario A: the new Extension Host did not report UNBOUND_MULTI_ROOT");
  }
  log(
    `scenario A: recovered (dshPid=${afterReloadInstance?.pid}, extHost=${activeExtHostPids(afterReloadExtHost.events, interactiveAt).join(",")}, pagePersisted=${pagePersistedAfterReload})`,
  );

  // Operation 2: removing the FIRST workspace folder changes workspace.folders[0].
  // WorkspaceChangeExtHostRelauncher restarts the Extension Host for the deprecated
  // workspace.rootPath API, so the webview is rebuilt again even though this is a
  // normal in-workspace folder removal.
  const postAddShellIds = new Set((await shellTargets()).map((target) => target.targetId));
  const postAddDshIds = new Set((await dshTargets()).map((target) => target.targetId));
  await recoveredHandle.eval(`${DSH_MARKER} = ${JSON.stringify(MARKER_VALUE)}`);

  const removeStartedAt = Date.now();
  const removePromise = runCodeCli(["--user-data-dir", userDataDir, "--remove", workspaceA]);
  const restart2 = await waitForExtensionHostRestart(userDataDir, removeStartedAt, 30_000);
  const removeResult = await removePromise;
  const removeReturnedAt = Date.now();
  let recoveredAfterRemove;
  if (restart2) {
    recoveredAfterRemove = await ensureChatAfterReload(postAddShellIds, postAddDshIds);
  } else {
    recoveredAfterRemove = {
      handle: recoveredHandle,
      shellTargetId: recovered.shellTargetId,
      dshTargetId: recovered.dshTargetId,
      neededOpenCommand: false,
      shellSeenAt: removeReturnedAt,
      dshSeenAt: removeReturnedAt,
      interactiveAt: Date.now(),
    };
  }
  const synced = await waitForBridgeState(
    recoveredAfterRemove.handle,
    (value) =>
      value.state === "SYNCED" &&
      typeof value.targetPath === "string" &&
      samePath(value.targetPath, workspaceB),
    45_000,
  );
  const syncedAt = Date.now();
  if (!synced) throw new Error("scenario A: the live Session did not sync to project-b");
  const afterRemoveTargets = await targetSnapshot();
  const workbenchTargetsAfterRemove = await workbenchTargetIds();
  const afterRemoveExtHost = parseExtHostEvents(userDataDir);
  const pagePersistedAfterRemove =
    (await recoveredAfterRemove.handle.eval(`${DSH_MARKER}`)) === MARKER_VALUE;
  const afterRemoveInstance = readInstanceRecord(userDataDir);
  const workbenchMarkerAfterRemove = await wbEval(WB_MARKER);
  log(
    `scenario A: remove A -> SYNCED B (+${syncedAt - addStartedAt}ms total, restart=${restart2 ? restart2.action : "none"}, pagePersisted=${pagePersistedAfterRemove}, workbenchMarker=${workbenchMarkerAfterRemove})`,
  );

  const extHostFinal = parseExtHostEvents(userDataDir);
  const outputFinal = parseExtensionOutputEvents(userDataDir);
  fs.writeFileSync(
    path.join(evidenceDir, "extension-output-single-folder.log"),
    `${redactText(outputFinal.raw)}\n`,
    "utf8",
  );
  const result = {
    scenario: "single-folder window + --add second folder",
    launch: { browser: launch.browser },
    initial: {
      marker: "alive",
      folders: ["project-a"],
      shellTargetIds: [...initialShellIds],
      dshTargetIds: [...initialDshIds],
      targets: initialTargets,
      workbenchTargetIds: initialWorkbenchTargets,
      instance: initialInstance,
      extHostPids: activeExtHostPids(initialExtHost.events, initialCheckpointAt),
      extHostEvents: publicEvents(initialExtHost.events),
      extensionEvents: publicExtensionEvents(initialOutput.events),
    },
    operations: [
      {
        name: "code --add project-b",
        startedAt: new Date(addStartedAt).toISOString(),
        returnedAt: new Date(addReturnedAt).toISOString(),
        cliResult: addResult,
        extensionHostRestart: restart1,
        workbenchTargetIds: workbenchTargetsAfterAdd,
        workbenchMarkerPersisted: workbenchMarkerAfterAdd === "persisted",
      },
      {
        name: "code --remove project-a",
        startedAt: new Date(removeStartedAt).toISOString(),
        returnedAt: new Date(removeReturnedAt).toISOString(),
        cliResult: removeResult,
        extensionHostRestart: restart2,
        workbenchTargetIds: workbenchTargetsAfterRemove,
        workbenchMarkerPersisted: workbenchMarkerAfterRemove === "persisted",
        neededOpenCommand: recoveredAfterRemove.neededOpenCommand,
      },
    ],
    timings: {
      addCliMs: addReturnedAt - addStartedAt,
      extensionHostRestartAfterAddMs: Date.parse(restart1.at) - addStartedAt,
      extensionHostRestartAfterRemoveMs: restart2
        ? Date.parse(restart2.at) - removeStartedAt
        : null,
      shellAfterAddMs: recovered.shellSeenAt - addStartedAt,
      dshTargetAfterAddMs: recovered.dshSeenAt - addStartedAt,
      chatInteractiveAfterAddMs: interactiveAt - addStartedAt,
      removeCliMs: removeReturnedAt - removeStartedAt,
      shellAfterRemoveMs: recoveredAfterRemove.shellSeenAt - removeStartedAt,
      dshTargetAfterRemoveMs: recoveredAfterRemove.dshSeenAt - removeStartedAt,
      chatInteractiveAfterRemoveMs: recoveredAfterRemove.interactiveAt - removeStartedAt,
      syncedAfterRemoveMs: syncedAt - removeStartedAt,
      totalToSyncedMs: syncedAt - addStartedAt,
    },
    afterReload: {
      marker: "alive",
      pagePersisted: pagePersistedAfterReload,
      bindingState: multiRootState.bindingState,
      shellTargetIds: afterReloadTargets.shell.map((target) => target.targetId),
      dshTargetIds: afterReloadTargets.dsh.map((target) => target.targetId),
      targets: afterReloadTargets,
      instance: afterReloadInstance,
      extHostPids: activeExtHostPids(afterReloadExtHost.events, interactiveAt),
      neededOpenCommand: recovered.neededOpenCommand,
    },
    afterRemove: {
      marker: "alive",
      pagePersisted: pagePersistedAfterRemove,
      shellTargetIds: afterRemoveTargets.shell.map((target) => target.targetId),
      dshTargetIds: afterRemoveTargets.dsh.map((target) => target.targetId),
      targets: afterRemoveTargets,
      instance: afterRemoveInstance,
      extHostPids: activeExtHostPids(afterRemoveExtHost.events, syncedAt),
      shellTargetsSameAsAfterReload: afterRemoveTargets.shell.every((target) =>
        postAddShellIds.has(target.targetId),
      ),
      dshTargetsSameAsAfterReload: afterRemoveTargets.dsh.every((target) =>
        postAddDshIds.has(target.targetId),
      ),
      neededOpenCommand: recoveredAfterRemove.neededOpenCommand,
    },
    extensionHost: {
      logFiles: extHostFinal.files,
      events: publicEvents(extHostFinal.events),
    },
    extensionOutput: {
      logFiles: outputFinal.files,
      events: publicExtensionEvents(outputFinal.events),
    },
    observations: {
      expansionFromSingleFolderRestartedExtensionHost: restart1 !== null,
      firstFolderRemovalRestartedExtensionHost: restart2 !== null,
      workbenchRendererPersisted:
        workbenchMarkerAfterAdd === "persisted" && workbenchMarkerAfterRemove === "persisted",
      workbenchPageTargetUnchanged: initialWorkbenchTargets.some(
        (targetId) =>
          workbenchTargetsAfterAdd.includes(targetId) &&
          workbenchTargetsAfterRemove.includes(targetId),
      ),
      webviewShellTargetReplaced: afterReloadTargets.shell.every(
        (target) => !initialShellIds.has(target.targetId),
      ),
      dshIframeTargetReplaced: afterReloadTargets.dsh.every(
        (target) => !initialDshIds.has(target.targetId),
      ),
      dshProcessPreserved:
        initialInstance?.pid !== null &&
        initialInstance?.pid !== undefined &&
        initialInstance.pid === afterReloadInstance?.pid &&
        afterReloadInstance?.pid === afterRemoveInstance?.pid,
      extensionHostRestarted: restart1 !== null || restart2 !== null,
      pageSurvivedFirstAdd: pagePersistedAfterReload,
      pageSurvivedFirstFolderRemoval: pagePersistedAfterRemove,
      removeKeptTargets:
        restart2 === null &&
        afterRemoveTargets.shell.every((target) => postAddShellIds.has(target.targetId)) &&
        afterRemoveTargets.dsh.every((target) => postAddDshIds.has(target.targetId)),
    },
  };
  return { result, userDataDir, workspaceA, workspaceB };
}

// ---------------------------------------------------------------------------
// Scenario B: saved multi-root workspace -> `--add` / `--remove` folders.
// ---------------------------------------------------------------------------

async function runMultiRootScenario() {
  const directory = path.join(tempRoot, "multi-root");
  const workspaceA = path.join(directory, "project-a");
  const workspaceB = path.join(directory, "project-b");
  const workspaceC = path.join(directory, "project-c");
  const userDataDir = path.join(directory, "user-data");
  const extensionsDir = path.join(directory, "extensions");
  for (const folder of [workspaceA, workspaceB, workspaceC]) {
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, "marker.txt"), `${path.basename(folder)}\n`, "utf8");
  }
  const workspaceFile = path.join(directory, "multi.code-workspace");
  fs.writeFileSync(
    workspaceFile,
    `${JSON.stringify(
      {
        folders: [
          { path: "project-a", name: "project-a" },
          { path: "project-b", name: "project-b" },
        ],
      },
      null,
      2,
    )}\n`,
    "utf8",
  );
  log("scenario B: launching saved multi-root workspace");
  const launch = await launchVscode(workspaceFile, userDataDir, extensionsDir);
  const opened = await openChatAndWait();
  const handle = opened.handle;
  const initialCheckpointAt = Date.now();
  const initialTargets = await targetSnapshot();
  const initialWorkbenchTargets = await workbenchTargetIds();
  const initialInstance = readInstanceRecord(userDataDir);
  const initialExtHost = parseExtHostEvents(userDataDir);
  const initialOutput = parseExtensionOutputEvents(userDataDir);
  await handle.eval(`${DSH_MARKER} = ${JSON.stringify(MARKER_VALUE)}`);
  await wbEval(`${WB_MARKER} = "pre-op"`);
  const initialShellIds = new Set((await shellTargets()).map((target) => target.targetId));
  const initialDshIds = new Set((await dshTargets()).map((target) => target.targetId));
  log(
    `scenario B: chat ready (dshPid=${initialInstance?.pid}, extHost=${activeExtHostPids(initialExtHost.events, Date.now()).join(",")}, folders=${readWorkspaceFolderNames(workspaceFile).join(",")})`,
  );

  const operations = [];
  async function applyAndCheck(name, args, predicate, timeoutMs) {
    const startedAt = Date.now();
    const cliResult = await runCodeCli(args);
    let syncedState = null;
    if (predicate) {
      syncedState = await waitForBridgeState(handle, predicate, timeoutMs);
    } else {
      await delay(2500);
    }
    const finishedAt = Date.now();
    const markerPersisted = (await handle.eval(`${DSH_MARKER}`)) === MARKER_VALUE;
    const workbenchMarker = await wbEval(WB_MARKER);
    const targets = await targetSnapshot();
    const extHost = parseExtHostEvents(userDataDir);
    const instance = readInstanceRecord(userDataDir);
    const operation = {
      name,
      startedAt: new Date(startedAt).toISOString(),
      cliResult,
      elapsedMs: finishedAt - startedAt,
      workspaceFolders: readWorkspaceFolderNames(workspaceFile),
      pagePersisted: markerPersisted,
      workbenchMarkerPersisted: workbenchMarker === "pre-op",
      extensionHostRestart: extensionHostRestartedSince(userDataDir, startedAt),
      shellTargetIds: targets.shell.map((target) => target.targetId),
      dshTargetIds: targets.dsh.map((target) => target.targetId),
      instance,
      extHostPids: activeExtHostPids(extHost.events, finishedAt),
    };
    if (predicate && syncedState) {
      operation.syncedState = syncedState;
    }
    operations.push(operation);
    log(
      `scenario B: ${name} folders=${operation.workspaceFolders.join(",")} pagePersisted=${markerPersisted} workbenchMarkerPersisted=${operation.workbenchMarkerPersisted}`,
    );
    return operation;
  }

  // Add C; the workspace is already multi-root, so this must not reload.
  await applyAndCheck(
    "code --add project-c",
    ["--user-data-dir", userDataDir, "--add", workspaceC],
    null,
    10_000,
  );
  // Remove B; still multi-root (A, C).
  await applyAndCheck(
    "code --remove project-b",
    ["--user-data-dir", userDataDir, "--remove", workspaceB],
    null,
    10_000,
  );
  // Remove A; the workspace keeps one folder (C), so the binding becomes FOLLOW C.
  const lastOperation = await applyAndCheck(
    "code --remove project-a",
    ["--user-data-dir", userDataDir, "--remove", workspaceA],
    (value) =>
      value.state === "SYNCED" &&
      typeof value.targetPath === "string" &&
      samePath(value.targetPath, workspaceC),
    45_000,
  );
  const finalExtHost = parseExtHostEvents(userDataDir);
  const finalOutput = parseExtensionOutputEvents(userDataDir);
  fs.writeFileSync(
    path.join(evidenceDir, "extension-output-multi-root.log"),
    `${redactText(finalOutput.raw)}\n`,
    "utf8",
  );
  const finalTargets = await targetSnapshot();
  const finalWorkbenchTargets = await workbenchTargetIds();
  const finalInstance = readInstanceRecord(userDataDir);
  const result = {
    scenario: "saved multi-root workspace + --add/--remove folders",
    launch: { browser: launch.browser },
    initial: {
      marker: "alive",
      folders: ["project-a", "project-b"],
      targets: initialTargets,
      workbenchTargetIds: initialWorkbenchTargets,
      instance: initialInstance,
      extHostPids: activeExtHostPids(initialExtHost.events, initialCheckpointAt),
      extHostEvents: publicEvents(initialExtHost.events),
      extensionEvents: publicExtensionEvents(initialOutput.events),
    },
    operations,
    final: {
      workspaceFolders: readWorkspaceFolderNames(workspaceFile),
      targets: finalTargets,
      workbenchTargetIds: finalWorkbenchTargets,
      instance: finalInstance,
      extHostPids: activeExtHostPids(finalExtHost.events, Date.now()),
    },
    extensionHost: {
      logFiles: finalExtHost.files,
      events: publicEvents(finalExtHost.events),
    },
    extensionOutput: {
      logFiles: finalOutput.files,
      events: publicExtensionEvents(finalOutput.events),
    },
    observations: {
      pagePersistedThroughNonFirstChanges: operations
        .slice(0, 2)
        .every((operation) => operation.pagePersisted),
      pagePersistedAfterFirstFolderRemoval: lastOperation?.pagePersisted === true,
      workbenchMarkerPersistedThroughAllChanges: operations.every(
        (operation) => operation.workbenchMarkerPersisted,
      ),
      shellTargetsUnchangedAfterNonFirstChanges: operations
        .slice(0, 2)
        .every((operation) =>
          operation.shellTargetIds.every((targetId) => initialShellIds.has(targetId)),
        ),
      dshTargetsUnchangedAfterNonFirstChanges: operations
        .slice(0, 2)
        .every((operation) =>
          operation.dshTargetIds.every((targetId) => initialDshIds.has(targetId)),
        ),
      extensionHostUnchangedAfterNonFirstChanges: operations
        .slice(0, 2)
        .every(
          (operation) =>
            operation.extHostPids.length === 1 &&
            operation.extHostPids[0] ===
              activeExtHostPids(initialExtHost.events, initialCheckpointAt)[0] &&
            operation.extensionHostRestart === null,
        ),
      firstFolderRemovalRestartedExtensionHost: Boolean(lastOperation?.extensionHostRestart),
      extensionHostRestartCount: operations.filter(
        (operation) => operation.extensionHostRestart !== null,
      ).length,
      dshProcessUnchanged:
        finalInstance?.pid === initialInstance?.pid &&
        finalInstance?.pid === lastOperation.instance?.pid,
      finalBindingSyncedToC: lastOperation.syncedState ?? null,
    },
  };
  return { result, userDataDir, workspaceFile };
}

// ---------------------------------------------------------------------------
// Main.
// ---------------------------------------------------------------------------

async function main() {
  fs.mkdirSync(evidenceDir, { recursive: true });
  if (!fs.existsSync(extensionEntry)) {
    throw new Error("the extension is not built; run `pnpm run build:extension` first");
  }
  if (!fs.existsSync(codeExecutable)) {
    throw new Error(`VS Code executable not found: ${redactText(codeExecutable)}`);
  }
  const startedAt = Date.now();
  const versionProbe = await new Promise((resolve) => {
    const child = spawn(
      "powershell",
      [
        "-NoProfile",
        "-Command",
        `(Get-Item -LiteralPath '${codeExecutable.replaceAll("'", "''")}').VersionInfo.ProductVersion`,
      ],
      { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] },
    );
    let out = "";
    child.stdout.on("data", (chunk) => {
      out += String(chunk);
    });
    child.once("close", () => resolve(out.trim()));
    child.once("error", () => resolve(""));
  });

  const evidence = {
    schema: 1,
    purpose:
      "F10 lifecycle diagnostic: observe Extension Host / WebviewView / iframe lifecycle when VS Code workspace folders change. Diagnostic only; product behavior is unchanged.",
    at: new Date().toISOString(),
    environment: {
      vscode: versionProbe || null,
      node: process.version,
      platform: process.platform,
    },
    scenarios: {},
  };

  let single = null;
  let multi = null;
  try {
    log("=== scenario A: single folder --add ===");
    single = await runSingleFolderScenario();
    evidence.scenarios.singleFolderAdd = single.result;
  } catch (error) {
    evidence.scenarios.singleFolderAdd = { error: redactText(errorText(error)) };
    log(`scenario A failed: ${errorText(error)}`);
  } finally {
    if (state.client && state.userDataDir) {
      try {
        await stopManagedInstance();
      } catch (error) {
        log(`scenario A cleanup stop failed: ${errorText(error)}`);
      }
      if (state.userDataDir) {
        const logs = parseExtHostEvents(state.userDataDir);
        if (logs.files > 0 && evidence.scenarios.singleFolderAdd) {
          evidence.scenarios.singleFolderAdd.extensionHostFinal = {
            logFiles: logs.files,
            events: publicEvents(logs.events),
          };
        }
      }
      await closeWindow();
      if (state.userDataDir) await delay(800);
    }
    state.client = null;
    state.wb = null;
    state.child = null;
    state.userDataDir = null;
  }

  try {
    log("=== scenario B: multi-root --add/--remove ===");
    multi = await runMultiRootScenario();
    evidence.scenarios.multiRootFolderChanges = multi.result;
  } catch (error) {
    evidence.scenarios.multiRootFolderChanges = { error: redactText(errorText(error)) };
    log(`scenario B failed: ${errorText(error)}`);
  } finally {
    if (state.client && state.userDataDir) {
      try {
        await stopManagedInstance();
      } catch (error) {
        log(`scenario B cleanup stop failed: ${errorText(error)}`);
      }
      if (state.userDataDir) {
        const logs = parseExtHostEvents(state.userDataDir);
        if (logs.files > 0 && evidence.scenarios.multiRootFolderChanges) {
          evidence.scenarios.multiRootFolderChanges.extensionHostFinal = {
            logFiles: logs.files,
            events: publicEvents(logs.events),
          };
        }
      }
      await closeWindow();
      if (state.userDataDir) await delay(800);
    }
    state.client = null;
    state.wb = null;
    state.child = null;
    state.userDataDir = null;
  }

  evidence.elapsedMs = Date.now() - startedAt;
  evidence.summary = {
    singleFolderAdd:
      evidence.scenarios.singleFolderAdd?.observations ??
      evidence.scenarios.singleFolderAdd ??
      null,
    multiRootFolderChanges:
      evidence.scenarios.multiRootFolderChanges?.observations ??
      evidence.scenarios.multiRootFolderChanges ??
      null,
  };

  const safeEvidence = redactDeep(evidence);
  const jsonText = `${JSON.stringify(safeEvidence, null, 2)}\n`;
  fs.writeFileSync(path.join(evidenceDir, "diagnostic.json"), jsonText, "utf8");
  fs.writeFileSync(path.join(evidenceDir, "run.log"), `${consoleLines.join("\n")}\n`, "utf8");
  log(`evidence: ${redactText(path.relative(root, path.join(evidenceDir, "diagnostic.json")))}`);

  // Best-effort temp cleanup. If a detached DSH reaper still holds a file, keep
  // the directory and report it rather than deleting unrelated data.
  try {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  } catch (error) {
    log(`temp cleanup failed: ${errorText(error)}`);
  }
  if (fs.existsSync(tempRoot)) {
    log(`temp directory retained: ${redactText(tempRoot)}`);
    process.exitCode = 1;
  }
}

await main();

/**
 * F10 T-F / T-J real-GUI acceptance (analysis only; product behavior is unchanged).
 *
 * T-F: a saved multi-root VS Code window runs the built extension and the REAL DSH
 *      Web UI. The product command "SKILL Studio: Select the DSH Active Workspace
 *      Root" is executed through the real Command Palette and the real Quick Pick.
 *      The script records Extension Host / DSH / Session / CDP target identity and
 *      then proves that the Agent can read a unique file in the newly selected root.
 *
 * T-J: an isolated VS Code window opens project A, starts a real DSH Session with
 *      verifiable Chat history, then runs the native Command Palette command
 *      "File: Open Folder..." and selects project B in the NATIVE folder dialog
 *      (Windows UI Automation, not a VS Code API call). The observed behavior is
 *      recorded: new window vs. reused window, Extension Host restart, Webview
 *      rebuild, DSH PID / Session / history continuity, new Workspace binding and a
 *      real Agent read of a unique file in project B.
 *
 * Run (after `pnpm run build:extension`):
 *   node scripts/dsh-for-vscode/f10-tf-tj-gui-acceptance.mjs
 *
 * Optional: SSN_F10_TF_TJ_SCENARIO=tf|tj|both (default both).
 * Optional clean-commit evidence inputs:
 *   SSN_F10_EXTENSION_VSIX=<path> install that VSIX into the isolated profile and
 *     launch VS Code without --extensionDevelopmentPath;
 *   SSN_F10_VSIX_ENTRY_SHA256=<sha256> expected digest of
 *     extension/dist/src/extension.js inside the VSIX, compared with the installed
 *     file;
 *   SSN_DSH_LAUNCHER=<path> pin the managed DSH launcher via isolated settings;
 *   SSN_DSH_VERSION=<version> record the exact DSH version in the environment.
 *
 * Evidence:
 *   extensions/dsh-for-vscode/evidence/f10-tf-gui-acceptance/
 *   extensions/dsh-for-vscode/evidence/f10-tj-gui-acceptance/
 *
 * Every lifecycle operation uses a fresh marker token. No code in this script
 * imports the extension, calls an extension test hook or mocks a chat. The only
 * OS-level automation is the native folder dialog required by T-J.
 */
import { spawn, spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const extensionPath = path.join(root, "extensions", "dsh-for-vscode");
const extensionEntry = path.join(extensionPath, "dist", "src", "extension.js");
const evidenceRoot = path.join(extensionPath, "evidence");
const tfEvidenceDir = path.join(evidenceRoot, "f10-tf-gui-acceptance");
const tjEvidenceDir = path.join(evidenceRoot, "f10-tj-gui-acceptance");
const explicitCodeExecutable = process.env.SSN_VSCODE_EXECUTABLE?.trim() || "";
const codeExecutable =
  explicitCodeExecutable !== ""
    ? explicitCodeExecutable
    : path.join(process.env.LOCALAPPDATA ?? "", "Programs", "Microsoft VS Code", "Code.exe");
const dialogHelper = path.join(root, "scripts", "dsh-for-vscode", "f10-native-folder-dialog.ps1");
const scenarioSelection = process.env.SSN_F10_TF_TJ_SCENARIO?.trim() || "both";
/**
 * Optional clean-commit VSIX mode for evidence runs. When set, the unmodified
 * extension source is NOT loaded through `--extensionDevelopmentPath`; the VSIX
 * is installed into the isolated `--extensions-dir` and VS Code loads that
 * installed copy. The entry digest can be supplied by the evidence runner so
 * the installed file can be compared with the actual VSIX payload.
 */
const extensionVsixPath = process.env.SSN_F10_EXTENSION_VSIX?.trim() || "";
const extensionVsixEntrySha256 = process.env.SSN_F10_VSIX_ENTRY_SHA256?.trim() || "";
/** Optional pinned DSH launcher (the supported 0.4.0-rc.1 baseline) for the managed instance. */
const pinnedDshLauncher = process.env.SSN_DSH_LAUNCHER?.trim() || "";
/** Exact DSH package version measured by the evidence runner, when available. */
const measuredDshVersion = process.env.SSN_DSH_VERSION?.trim() || "";
const OPEN_CHAT_COMMAND = "SKILL Studio: Open DSH Chat";
const STOP_INSTANCE_COMMAND = "SKILL Studio: Stop the DSH Instance Started by This Extension";
const SELECT_ROOT_COMMAND = "SKILL Studio: Select the DSH Active Workspace Root";
const OPEN_FOLDER_COMMAND = "File: Open Folder...";
const COMPOSER_SELECTOR = '[data-composer-input="true"]';
const replyTimeoutMs = 180_000;
const tempRoot = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "ssn-f10-tftj-")));
const home = os.homedir();
const state = {
  client: null,
  child: null,
  debugPort: null,
  userDataDir: null,
  extensionsDir: null,
  wb: null,
  dsh: null,
};
const consoleLines = [];
function log(message) {
  const line = `${new Date().toISOString()} ${message}`;
  console.log(line);
  consoleLines.push(line);
}
function logTo(bucket, message) {
  const line = `${new Date().toISOString()} ${message}`;
  console.log(line);
  consoleLines.push(line);
  bucket.push(line);
}
function redactText(value) {
  if (typeof value !== "string") return String(value ?? "");
  let text = value;
  text = text.split(extensionPath).join("<extension>").split(root).join("<repo>");
  text = text.replace(/[A-Za-z]:[\\/](?:[^\\/"\s]+[\\/])*?AppData[\\/]Local[\\/]Temp/gu, "<temp>");
  text = text.split(os.tmpdir()).join("<temp>");
  text = text.split(tempRoot).join("<temp>");
  text = text.split(home).join("<user-home>");
  text = text.replace(/[A-Za-z]:[\\/]Users[\\/][^\\/"\s]+/gu, "<user-home>");
  text = text.replace(
    /[A-Za-z]:(?:\\{1,2}|\/)(?:[^\\/"\s]+(?:\\{1,2}|\/))*?AppData(?:\\{1,2}|\/)Local(?:\\{1,2}|\/)Temp/gu,
    "<temp>",
  );
  text = text.replace(/[A-Za-z]:(?:\\{1,2}|\/)Users(?:\\{1,2}|\/)[^\\/"\s]+/gu, "<user-home>");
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
  if (/cookie|secret|credential|authorization|password|apikey|acktoken|launchtoken/iu.test(key)) {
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
function assertCondition(condition, message) {
  if (!condition) throw new Error(message);
}
function isProcessAlive(pid) {
  if (typeof pid !== "number" || !Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return Boolean(error && typeof error === "object" && error.code === "EPERM");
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
// ---------------------------------------------------------------------------
// Minimal CDP client + real DOM / keyboard helpers.
// ---------------------------------------------------------------------------
const interestingNetworkEvent = new Set([
  "Network.webSocketCreated",
  "Network.webSocketWillSendHandshakeRequest",
  "Network.webSocketHandshakeResponseReceived",
  "Network.webSocketFrameSent",
  "Network.webSocketFrameReceived",
  "Network.webSocketClosed",
  "Network.responseReceived",
  "Network.requestWillBeSent",
  "Network.loadingFailed",
]);
function sanitizeNetworkEvent(method, params) {
  if (!params || typeof params !== "object") return {};
  const record = params;
  switch (method) {
    case "Network.webSocketCreated":
      return { url: record.url };
    case "Network.webSocketWillSendHandshakeRequest":
      return { url: record.request?.url };
    case "Network.webSocketHandshakeResponseReceived":
      return { status: record.response?.status };
    case "Network.webSocketFrameSent":
    case "Network.webSocketFrameReceived":
      return {
        opcode: record.response?.opcode,
        payloadLength:
          typeof record.response?.payloadData === "string" ? record.response.payloadData.length : 0,
      };
    case "Network.webSocketClosed":
      return {};
    case "Network.responseReceived":
      return record.response
        ? {
            url: record.response.url,
            status: record.response.status,
            mimeType: record.response.mimeType,
            resourceType: record.type,
          }
        : {};
    case "Network.requestWillBeSent":
      return { url: record.request?.url, resourceType: record.type };
    case "Network.loadingFailed":
      return { errorText: record.errorText };
    default:
      return {};
  }
}
class CdpClient {
  socket;
  sequence = 0;
  pending = new Map();
  handlers = new Map();
  events = [];
  constructor(socket) {
    this.socket = socket;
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
      if (interestingNetworkEvent.has(message.method)) {
        if (this.events.length < 30_000) {
          this.events.push({
            method: message.method,
            params: sanitizeNetworkEvent(message.method, message.params),
            sessionId: message.sessionId,
          });
        }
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
      socket.addEventListener("error", () => reject(new Error("CDP socket failed")), {
        once: true,
      });
    });
    return new CdpClient(socket);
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
      // already closed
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
async function clickSelector(client, sessionId, selector) {
  const rect = await evaluate(
    client,
    sessionId,
    `(() => {
      const element = document.querySelector(${JSON.stringify(selector)});
      if (!element) return null;
      element.scrollIntoView({ block: "center" });
      const box = element.getBoundingClientRect();
      return { x: box.x + box.width / 2, y: box.y + box.height / 2, width: box.width, height: box.height };
    })()`,
  );
  if (!rect || rect.width <= 0 || rect.height <= 0) return null;
  await clickAt(client, sessionId, rect.x, rect.y);
  return rect;
}
const paletteVisibleExpression = `(() => {
  const widget = document.querySelector(".quick-input-widget");
  return Boolean(widget) && widget.offsetParent !== null;
})()`;
const paletteRowsExpression = `(() => {
  const rows = [...document.querySelectorAll(".quick-input-list .monaco-list-row")];
  return rows.slice(0, 8).map((row) => (row.innerText || "").replace(/\\s+/g, " ").trim().slice(0, 160));
})()`;
async function runCommandFromPalette(client, pageSession, commandTitle) {
  let paletteOpen = false;
  for (let attempt = 0; attempt < 4 && !paletteOpen; attempt += 1) {
    try {
      await client.send("Page.bringToFront", {}, pageSession);
    } catch {
      // the page may be settling
    }
    await evaluate(
      client,
      pageSession,
      `(() => {
        const widget = document.querySelector(".quick-input-widget");
        return !widget || getComputedStyle(widget).display === "none";
      })()`,
    );
    await clickAt(client, pageSession, 600, 300);
    await delay(300 + attempt * 400);
    await pressKey(client, pageSession, {
      key: "P",
      code: "KeyP",
      virtualKeyCode: 80,
      modifiers: 10,
    });
    paletteOpen =
      (await waitFor(
        async () => {
          try {
            return (await evaluate(client, pageSession, paletteVisibleExpression)) === true
              ? true
              : null;
          } catch {
            return null;
          }
        },
        15_000,
        300,
      )) === true;
  }
  if (!paletteOpen) throw new Error("the Command Palette did not open");
  await client.send("Input.insertText", { text: commandTitle }, pageSession);
  const rows = await waitFor(
    async () => {
      try {
        const value = await evaluate(client, pageSession, paletteRowsExpression);
        return Array.isArray(value) && value.length > 0 ? value : null;
      } catch {
        return null;
      }
    },
    15_000,
    300,
  );
  if (!rows) throw new Error(`the Command Palette showed no result for "${commandTitle}"`);
  await pressKey(client, pageSession, {
    key: "Enter",
    code: "Enter",
    virtualKeyCode: 13,
  });
  return rows;
}
async function chooseQuickPickItem(
  client,
  pageSession,
  needle,
  expectedLabels,
  timeoutMs = 20_000,
) {
  const pick = await waitFor(
    async () => {
      try {
        const value = await evaluate(
          client,
          pageSession,
          `(() => {
            const widget = document.querySelector(".quick-input-widget");
            if (!widget || getComputedStyle(widget).display === "none") return null;
            const input = widget.querySelector("input");
            const title = widget.querySelector(".quick-input-titlebar")?.innerText || "";
            const rows = [...widget.querySelectorAll(".monaco-list-row")].map(
              (row) => (row.innerText || "").replace(/\\s+/g, " ").trim().slice(0, 200),
            );
            return {
              rows,
              title: title.replace(/\\s+/g, " ").trim().slice(0, 200),
              placeholder: input ? String(input.getAttribute("placeholder") || "") : "",
            };
          })()`,
        );
        if (!value) return null;
        const labels = expectedLabels.map((label) => label.toLowerCase());
        const hasAll = labels.every((label) =>
          value.rows.some((row) => row.toLowerCase().includes(label)),
        );
        return hasAll ? value : null;
      } catch {
        return null;
      }
    },
    timeoutMs,
    300,
  );
  if (!pick) {
    throw new Error("the product Quick Pick did not show the expected workspace roots");
  }
  const focused = await waitFor(
    async () => {
      try {
        const value = await evaluate(
          client,
          pageSession,
          `(() => {
            const input = document.querySelector(".quick-input-widget input");
            if (!input) return false;
            input.focus();
            return document.activeElement === input;
          })()`,
        );
        return value === true ? true : null;
      } catch {
        return null;
      }
    },
    5_000,
    200,
  );
  assertCondition(focused, "the product Quick Pick input did not take focus");
  await client.send("Input.insertText", { text: needle }, pageSession);
  const filtered = await waitFor(
    async () => {
      try {
        const value = await evaluate(
          client,
          pageSession,
          `(() => {
            const rows = [...document.querySelectorAll(".quick-input-widget .monaco-list-row")].map(
              (row) => (row.innerText || "").replace(/\\s+/g, " ").trim().slice(0, 200),
            );
            return rows.some((row) => row.toLowerCase().includes(${JSON.stringify(needle.toLowerCase())}))
              ? rows
              : null;
          })()`,
        );
        return Array.isArray(value) ? value : null;
      } catch {
        return null;
      }
    },
    15_000,
    300,
  );
  if (!filtered) throw new Error(`no Quick Pick row matched "${needle}"`);
  await pressKey(client, pageSession, { key: "Enter", code: "Enter", virtualKeyCode: 13 });
  await waitFor(
    async () => {
      try {
        return (await evaluate(
          client,
          pageSession,
          `(() => {
            const widget = document.querySelector(".quick-input-widget");
            return !widget || getComputedStyle(widget).display === "none";
          })()`,
        )) === true
          ? true
          : null;
      } catch {
        return null;
      }
    },
    8_000,
    200,
  );
  return {
    initialRows: pick.rows,
    filteredRows: filtered,
    title: pick.title,
    placeholder: pick.placeholder,
  };
}
// ---------------------------------------------------------------------------
// CDP targets / workbench / DSH handles.
// ---------------------------------------------------------------------------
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
function isWorkbenchTarget(target) {
  return target.type === "page" && /workbench\.html/u.test(target.url);
}
async function targetInfos(client = state.client) {
  const result = await client.send("Target.getTargets");
  return result.targetInfos;
}
async function shellTargets(client = state.client) {
  return (await targetInfos(client)).filter(isProductShellTarget);
}
async function dshTargets(client = state.client) {
  return (await targetInfos(client)).filter(isDshTarget);
}
async function workbenchTargetInfos(client = state.client) {
  return (await targetInfos(client)).filter(isWorkbenchTarget);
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
async function targetSnapshot(client = state.client) {
  const targets = await targetInfos(client);
  return {
    workbench: targets.filter(isWorkbenchTarget).map(safeTarget),
    shell: targets.filter(isProductShellTarget).map(safeTarget),
    dsh: targets.filter(isDshTarget).map(safeTarget),
  };
}
async function attachWorkbench(client, targetId) {
  const target =
    targetId === undefined
      ? await waitFor(async () => (await workbenchTargetInfos(client))[0] ?? null, 90_000, 500)
      : { targetId };
  if (!target) throw new Error("no VS Code workbench page target appeared over CDP");
  const attached = await client.send("Target.attachToTarget", {
    targetId: target.targetId,
    flatten: true,
  });
  const cdpSessionId = attached.sessionId;
  await client.send("Runtime.enable", {}, cdpSessionId);
  try {
    await client.send("Page.enable", {}, cdpSessionId);
  } catch {
    // Page may already be enabled.
  }
  const ready = await waitFor(
    async () => {
      try {
        const value = await evaluate(
          client,
          cdpSessionId,
          `Boolean(document.querySelector(".monaco-workbench")) && document.readyState === "complete"`,
        );
        return value === true ? true : null;
      } catch {
        return null;
      }
    },
    120_000,
    250,
  );
  if (!ready) throw new Error("the VS Code workbench did not finish loading");
  await delay(1200);
  const title = await evaluate(client, cdpSessionId, "document.title");
  const targetInfo = (await workbenchTargetInfos(client)).find(
    (entry) => entry.targetId === target.targetId,
  );
  return {
    targetId: target.targetId,
    cdpSessionId,
    title: typeof title === "string" ? title : "",
    targetUrl: targetInfo?.url ?? "",
  };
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
      const cdpSessionId = attached.sessionId;
      await client.send("Runtime.enable", {}, cdpSessionId);
      await client.send("Network.enable", {}, cdpSessionId);
      const title = await evaluate(client, cdpSessionId, "document.title");
      await delay(1200);
      const newest = (await client.send("Target.getTargets")).targetInfos
        .filter((entry) => isDshTarget(entry) && !excludedIds.has(entry.targetId))
        .pop();
      if (newest && newest.targetId !== target.targetId) {
        await delay(500);
        continue;
      }
      return {
        cdpSessionId,
        targetId: target.targetId,
        targetUrl: target.url,
        title: typeof title === "string" ? title : "",
      };
    } catch (error) {
      lastError = error;
      await delay(400);
    }
  }
  throw new Error(
    `could not attach to a stable real DSH document target: ${lastError ? errorText(lastError) : "timeout"}`,
  );
}
function createDshHandle(client, initial) {
  const handle = {
    cdpSessionId: initial.cdpSessionId,
    targetId: initial.targetId,
    targetUrl: initial.targetUrl,
    title: initial.title,
    async eval(expression) {
      return await evaluate(client, handle.cdpSessionId, expression);
    },
  };
  return handle;
}
function adapterFacts(handle) {
  const parsed = new URL(handle.targetUrl);
  return {
    origin: parsed.origin,
    prefix: parsed.pathname.replace(/\/$/u, ""),
    statusUrl: `${parsed.origin}${parsed.pathname.replace(/\/$/u, "")}/__status`,
  };
}
async function bridgeState(dsh) {
  const adapter = adapterFacts(dsh);
  return await dsh.eval(
    `fetch(${JSON.stringify(`${adapter.origin}${adapter.prefix}/__skill-studio/workspace-state`)}).then((response) => response.json())`,
  );
}
async function waitForBridgeState(dsh, predicate, timeoutMs) {
  return await waitFor(
    async () => {
      try {
        const current = await bridgeState(dsh);
        return current && predicate(current) ? current : null;
      } catch {
        return null;
      }
    },
    timeoutMs,
    500,
  );
}
async function themeState(dsh) {
  try {
    const adapter = adapterFacts(dsh);
    return await dsh.eval(
      `fetch(${JSON.stringify(`${adapter.origin}${adapter.prefix}/__skill-studio/theme-state`)}).then(async (response) => ({ status: response.status, body: await response.json() }))`,
    );
  } catch {
    return null;
  }
}
function summarizeTheme(value) {
  if (!value) return null;
  const body = value.body ?? {};
  return {
    httpStatus: value.status ?? null,
    protocolVersion: body.protocolVersion ?? null,
    source: body.source ?? null,
    instanceId: body.instanceId ?? null,
    revision: body.revision ?? null,
    enabled: body.enabled ?? null,
    resumeEpoch: body.resumeEpoch ?? null,
    followFonts: body.followFonts ?? null,
    themeKind: body.theme?.kind ?? null,
    dark: body.theme?.dark ?? null,
    highContrast: body.theme?.highContrast ?? null,
    colorCount:
      body.theme?.colors && typeof body.theme.colors === "object"
        ? Object.keys(body.theme.colors).length
        : 0,
    fontsPresent: Boolean(body.fonts),
  };
}
async function hostStatus(dsh, sessionId) {
  try {
    const adapter = adapterFacts(dsh);
    return await dsh.eval(
      `fetch(${JSON.stringify(`${adapter.origin}${adapter.prefix}/__skill-studio/ca/workspace/status?sessionId=${encodeURIComponent(sessionId)}`)}).then(async (response) => ({ status: response.status, body: await response.json() }))`,
    );
  } catch (error) {
    return { status: 0, body: null, error: errorText(error) };
  }
}
async function waitForHostStatus(dsh, sessionId, expectedPath, timeoutMs) {
  const matched = await waitFor(
    async () => {
      const current = await hostStatus(dsh, sessionId);
      return current &&
        current.status === 200 &&
        current.body?.live === true &&
        samePath(current.body?.cwd, expectedPath)
        ? current
        : null;
    },
    timeoutMs,
    500,
  );
  if (!matched) {
    const last = await hostStatus(dsh, sessionId);
    console.log(`        host status did not match ${expectedPath}: ${JSON.stringify(last)}`);
    return last;
  }
  return matched;
}
function observedWorkspaceSessionIds(client, sinceIndex, cdpSessionId) {
  const ids = [];
  const seen = new Set();
  for (let index = sinceIndex; index < client.events.length; index += 1) {
    const event = client.events[index];
    if (event.method !== "Network.requestWillBeSent") continue;
    if (cdpSessionId !== undefined && event.sessionId !== cdpSessionId) continue;
    const params = event.params;
    const url = params?.url;
    if (typeof url !== "string") continue;
    let parsed;
    try {
      parsed = new URL(url);
    } catch {
      continue;
    }
    if (!parsed.pathname.endsWith("/__skill-studio/ca/workspace/status")) continue;
    const sessionId = parsed.searchParams.get("sessionId");
    if (typeof sessionId === "string" && sessionId !== "" && !seen.has(sessionId)) {
      seen.add(sessionId);
      ids.push(sessionId);
    }
  }
  return ids;
}
async function waitForObservedWorkspaceSession(
  client,
  sinceIndex,
  cdpSessionId,
  timeoutMs = 30_000,
) {
  return await waitFor(
    () => {
      const ids = observedWorkspaceSessionIds(client, sinceIndex, cdpSessionId);
      return ids.length > 0 ? ids[ids.length - 1] : null;
    },
    timeoutMs,
    250,
  );
}
async function waitForInteractiveDsh(dsh, timeoutMs = 120_000) {
  const interactive = await waitFor(
    async () => {
      try {
        const value = await dsh.eval(
          `Boolean(document.querySelector(${JSON.stringify(COMPOSER_SELECTOR)})) && document.readyState === "complete"`,
        );
        return value === true ? true : null;
      } catch {
        return null;
      }
    },
    timeoutMs,
    500,
  );
  return interactive === true;
}
// ---------------------------------------------------------------------------
// Real Chat interaction inside the DSH DOM.
// ---------------------------------------------------------------------------
const composerExistsExpression = `Boolean(document.querySelector(${JSON.stringify(COMPOSER_SELECTOR)}))`;
const composerTextExpression = `(() => {
  const input = document.querySelector(${JSON.stringify(COMPOSER_SELECTOR)});
  return input ? input.innerText : "";
})()`;
const composerFocusedExpression = `(() => {
  const active = document.activeElement;
  return Boolean(active) && active.getAttribute && active.getAttribute("data-composer-input") === "true";
})()`;
const dshIdentityExpression = `(() => {
  const model = document.querySelector('[aria-label^="Select model"]');
  const workspace = document.querySelector('[aria-label="Choose workspace"]');
  return {
    title: document.title,
    url: location.href,
    composerPresent: Boolean(document.querySelector(${JSON.stringify(COMPOSER_SELECTOR)})),
    modelLabel: model ? model.getAttribute("aria-label") : null,
    workspaceLabel: workspace ? (workspace.innerText || "").trim() : null,
    bodyTail: document.body ? document.body.innerText.slice(-600) : "",
  };
})()`;
function assistantReplyExpression(token) {
  return `(() => {
    const token = ${JSON.stringify(token)};
    const userBubble = '[class*="userRow"], [class*="userStack"], [data-role="user"]';
    const chrome = 'nav, [class*="GAkraW"], [class*="an3WzG_crumb"], [class*="crumb"], [contenteditable="true"], textarea, .quick-input-widget';
    const excluded = (element) =>
      Boolean(element) &&
      (Boolean(element.closest(userBubble)) || Boolean(element.closest(chrome)));
    const matches = [];
    const collect = (element) => {
      const text = (element.innerText || "").trim();
      const clipped = text.slice(0, 2000);
      if (text.includes(token) && !matches.includes(clipped)) matches.push(clipped);
    };
    const markers = '[class*="markdown"], [data-role="assistant"], [class*="assistant"], [class*="Assistant"]';
    for (const element of document.querySelectorAll(markers)) {
      if (!excluded(element)) collect(element);
    }
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let node = walker.nextNode();
    while (node) {
      if (node.nodeValue && node.nodeValue.includes(token) && !excluded(node.parentElement)) {
        collect(node.parentElement);
      }
      node = walker.nextNode();
    }
    const body = document.body ? document.body.innerText : "";
    return {
      found: matches.length > 0,
      exact: matches.some((text) => text === token),
      matches: matches.slice(0, 3),
      tokenOccurrences: body.split(token).length - 1,
      markerCount: document.querySelectorAll(markers).length,
      bodyLength: body.length,
      working: /Deep diving|Working/u.test(body),
      completed: /Completed/u.test(body),
      bodyTail: body.slice(-1200),
    };
  })()`;
}
async function typeIntoComposer(client, dsh, text) {
  let typed = false;
  for (let attempt = 0; attempt < 3 && !typed; attempt += 1) {
    await clickSelector(client, dsh.cdpSessionId, COMPOSER_SELECTOR);
    await delay(250);
    const focused = await dsh.eval(composerFocusedExpression);
    if (!focused) continue;
    await client.send("Input.insertText", { text }, dsh.cdpSessionId);
    typed = await waitFor(
      async () => {
        const current = await dsh.eval(composerTextExpression);
        return typeof current === "string" && current.includes(text) ? true : null;
      },
      5_000,
      200,
    );
  }
  assertCondition(typed, "the message text did not reach the real DSH composer");
}
async function sendChatMessage(client, dsh, text) {
  const composerReady = await waitFor(
    async () => ((await dsh.eval(composerExistsExpression)) === true ? true : null),
    90_000,
    500,
  );
  assertCondition(composerReady, "the real DSH composer did not appear");
  await delay(800);
  await typeIntoComposer(client, dsh, text);
  await pressKey(client, dsh.cdpSessionId, { key: "Enter", code: "Enter", virtualKeyCode: 13 });
  let submitted = await waitFor(
    async () => {
      const value = await dsh.eval(`(() => {
        const input = document.querySelector(${JSON.stringify(COMPOSER_SELECTOR)});
        const body = document.body ? document.body.innerText : "";
        const emptied = !input || input.innerText.trim() === "";
        return emptied && body.includes(${JSON.stringify(text)}) ? { composerEmptied: true } : null;
      })()`);
      return value ?? null;
    },
    15_000,
    300,
  );
  if (!submitted) {
    const clicked = await clickSelector(client, dsh.cdpSessionId, '[aria-label="Send message"]');
    assertCondition(clicked, "could not submit the message with Enter or the Send button");
    submitted = await waitFor(
      async () => {
        const value = await dsh.eval(`(() => {
          const input = document.querySelector(${JSON.stringify(COMPOSER_SELECTOR)});
          const body = document.body ? document.body.innerText : "";
          const emptied = !input || input.innerText.trim() === "";
          return emptied && body.includes(${JSON.stringify(text)}) ? { composerEmptied: true, viaSendButton: true } : null;
        })()`);
        return value ?? null;
      },
      15_000,
      300,
    );
  }
  return submitted;
}
async function waitForAssistantReply(dsh, token, timeoutMs) {
  const expression = assistantReplyExpression(token);
  const deadline = Date.now() + timeoutMs;
  let last = null;
  const startedAt = Date.now();
  let nextProgressAt = startedAt + 10_000;
  while (Date.now() < deadline) {
    last = await dsh.eval(expression);
    if (last && last.found === true) return last;
    if (Date.now() >= nextProgressAt) {
      nextProgressAt = Date.now() + 10_000;
      const seconds = Math.round((Date.now() - startedAt) / 1000);
      console.log(
        `        waiting ${seconds}s for Agent (working=${last?.working ? "yes" : "no"} ` +
          `completed=${last?.completed ? "yes" : "no"} tokenOccurrences=${last?.tokenOccurrences ?? "?"})`,
      );
    }
    await delay(500);
  }
  return { found: false, exact: false, matches: [], diagnostics: last };
}
async function askAgentForToken(client, dsh, prompt, token, timeoutMs = replyTimeoutMs) {
  const startedAt = Date.now();
  await sendChatMessage(client, dsh, prompt);
  const reply = await waitForAssistantReply(dsh, token, timeoutMs);
  return { ...reply, elapsedMs: Date.now() - startedAt };
}
// ---------------------------------------------------------------------------
// VS Code instance records, Extension Host log and extension Output Channel.
// ---------------------------------------------------------------------------
function registryDirectory(userDataDir) {
  return path.join(
    userDataDir,
    "User",
    "globalStorage",
    "odango-chan.skill-studio-dsh",
    "dsh-instances",
  );
}
function readInstanceRecords(userDataDir) {
  const directory = registryDirectory(userDataDir);
  let names = [];
  try {
    names = fs.readdirSync(directory).filter((name) => name.endsWith(".json"));
  } catch {
    return [];
  }
  const records = [];
  for (const name of names) {
    try {
      const file = path.join(directory, name);
      const record = JSON.parse(fs.readFileSync(file, "utf8"));
      const stat = fs.statSync(file);
      records.push({
        file: name,
        mtime: new Date(stat.mtimeMs).toISOString(),
        instanceId: record.instanceId ?? null,
        pid: record.pid ?? null,
        state: record.state ?? null,
        port: record.port ?? null,
        dshVersion: record.dshVersion ?? null,
        workspaceCwd: record.workspaceCwd ?? null,
        workspaceCwdSource: record.workspaceCwdSource ?? null,
        workspaceFolders: Array.isArray(record.workspaceFolders) ? record.workspaceFolders : [],
        windowId: record.windowId ?? null,
        windowProcessId: record.windowProcessId ?? null,
        instanceDirectory: record.instanceDirectory ?? null,
        dshHome: record.dshHome ?? null,
        alive: isProcessAlive(record.pid),
      });
    } catch {
      // Ignore an unreadable record here; the extension's own diagnostics keep it.
    }
  }
  records.sort((left, right) => (left.mtime < right.mtime ? 1 : -1));
  return records;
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
      if (started) events.push({ atMs, pid: Number(started[1]), action: "started" });
      else if (exited) events.push({ atMs, pid: Number(exited[1]), action: "exited" });
      else if (/^Extension host terminating/u.test(message)) {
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
    if (event.action === "started" && event.pid !== null) active.add(event.pid);
    else if (event.action === "exited" && event.pid !== null) active.delete(event.pid);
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
function rawExthostLog(userDataDir) {
  const files = findFiles(
    path.join(userDataDir, "logs"),
    (name) => name.toLowerCase() === "exthost.log",
  );
  const chunks = [];
  for (const file of files) {
    try {
      chunks.push(
        `===== ${path.basename(path.dirname(file))}/exthost.log =====\n${fs.readFileSync(file, "utf8")}`,
      );
    } catch {
      // skip unreadable
    }
  }
  return chunks.join("\n");
}
// ---------------------------------------------------------------------------
// Markers and screenshots.
// ---------------------------------------------------------------------------
async function setMarker(cdpSessionId, key, value, client = state.client) {
  await evaluate(client, cdpSessionId, `window[${JSON.stringify(key)}] = ${JSON.stringify(value)}`);
}
async function readMarker(cdpSessionId, key, client = state.client) {
  try {
    return await evaluate(client, cdpSessionId, `window[${JSON.stringify(key)}]`);
  } catch {
    return null;
  }
}
async function captureScreenshot(client, cdpSessionId, directory, fileName) {
  try {
    try {
      await client.send("Page.enable", {}, cdpSessionId);
    } catch {
      // already enabled
    }
    const shot = await client.send(
      "Page.captureScreenshot",
      { format: "png", fromSurface: true },
      cdpSessionId,
    );
    if (typeof shot?.data !== "string" || shot.data === "") return null;
    fs.mkdirSync(directory, { recursive: true });
    const target = path.join(directory, fileName);
    fs.writeFileSync(target, Buffer.from(shot.data, "base64"));
    return { path: path.basename(target), bytes: fs.statSync(target).size };
  } catch {
    return null;
  }
}
// ---------------------------------------------------------------------------
// Launch / cleanup / scenario helpers.
// ---------------------------------------------------------------------------
function probeCodeVersion() {
  const result = spawnSync(
    "powershell",
    [
      "-NoProfile",
      "-Command",
      `(Get-Item -LiteralPath '${codeExecutable.replaceAll("'", "''")}').VersionInfo.ProductVersion`,
    ],
    { windowsHide: true, encoding: "utf8", timeout: 15_000 },
  );
  const value = (result.stdout ?? "").trim();
  return value === "" ? null : value;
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
function sha256File(file) {
  return createHash("sha256").update(fs.readFileSync(file)).digest("hex");
}
function findVscodeCliScript() {
  const installRoot = path.dirname(codeExecutable);
  const candidates = [path.join(installRoot, "resources", "app", "out", "cli.js")];
  try {
    for (const entry of fs.readdirSync(installRoot, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      candidates.push(path.join(installRoot, entry.name, "resources", "app", "out", "cli.js"));
    }
  } catch {
    // fall through to the direct layout candidate
  }
  return candidates.find((candidate) => fs.existsSync(candidate)) ?? null;
}
function runVscodeCli(args) {
  const cliScript = findVscodeCliScript();
  if (cliScript === null) throw new Error("the VS Code CLI script was not found");
  const result = spawnSync(codeExecutable, [cliScript, ...args], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
    encoding: "utf8",
    windowsHide: true,
    timeout: 180_000,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(
      `the VS Code CLI failed (${result.status}): ${(result.stderr || result.stdout || "").trim()}`,
    );
  }
  return result.stdout ?? "";
}
function writeIsolatedSettings(userDataDir) {
  if (pinnedDshLauncher === "") return;
  const directory = path.join(userDataDir, "User");
  fs.mkdirSync(directory, { recursive: true });
  const settings = {
    "skillStudio.dshChat.autoStartCommand": pinnedDshLauncher,
    "skillStudio.dshChat.autoStartTimeoutMs": 120000,
  };
  fs.writeFileSync(
    path.join(directory, "settings.json"),
    `${JSON.stringify(settings, null, 2)}\n`,
    "utf8",
  );
}
function installedExtensionFacts(extensionsDir) {
  const matches = fs
    .readdirSync(extensionsDir, { withFileTypes: true })
    .filter(
      (entry) => entry.isDirectory() && entry.name.startsWith("odango-chan.skill-studio-dsh-"),
    );
  if (matches.length !== 1) return null;
  const installedDirectory = path.join(extensionsDir, matches[0].name);
  const entry = path.join(installedDirectory, "dist", "src", "extension.js");
  if (!fs.existsSync(entry)) return null;
  const installedEntrySha256 = sha256File(entry);
  return {
    mode: "installed-vsix",
    installedDirectory: matches[0].name,
    installedEntrySha256,
    packageVersion: JSON.parse(
      fs.readFileSync(path.join(installedDirectory, "package.json"), "utf8"),
    ).version,
    vsixEntrySha256: extensionVsixEntrySha256 || null,
    matchesVsixEntry:
      extensionVsixEntrySha256 === "" ? null : installedEntrySha256 === extensionVsixEntrySha256,
  };
}
async function launchIsolatedVscode(target, userDataDir, extensionsDir) {
  fs.mkdirSync(userDataDir, { recursive: true });
  fs.mkdirSync(extensionsDir, { recursive: true });
  writeIsolatedSettings(userDataDir);
  let installedExtension = null;
  if (extensionVsixPath !== "") {
    if (!fs.existsSync(extensionVsixPath)) {
      throw new Error("the requested clean-commit VSIX does not exist");
    }
    runVscodeCli([
      "--user-data-dir",
      userDataDir,
      "--extensions-dir",
      extensionsDir,
      "--install-extension",
      extensionVsixPath,
      "--force",
    ]);
    installedExtension = installedExtensionFacts(extensionsDir);
    if (installedExtension === null) {
      throw new Error("the clean-commit VSIX was not installed into the isolated profile");
    }
  }
  const port = await getFreePort();
  state.debugPort = port;
  state.userDataDir = userDataDir;
  state.extensionsDir = extensionsDir;
  const launchArguments = [
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${userDataDir}`,
    `--extensions-dir=${extensionsDir}`,
    "--disable-workspace-trust",
    "--disable-updates",
    "--skip-welcome",
    "--skip-release-notes",
    "--no-sandbox",
    "--disable-gpu-sandbox",
    "--disable-gpu",
  ];
  if (extensionVsixPath === "") {
    launchArguments.push(`--extensionDevelopmentPath=${extensionPath}`);
  }
  launchArguments.push(target);
  state.child = spawn(codeExecutable, launchArguments, {
    env: vscodeCliEnvironment(),
    stdio: "ignore",
    windowsHide: true,
  });
  if (!state.child.pid) throw new Error("the VS Code process did not start");
  const cdpVersion = await waitForCdpVersion(port, 90_000);
  if (!cdpVersion) throw new Error("the VS Code debugger endpoint did not come up");
  state.client = await CdpClient.connect(cdpVersion.webSocketDebuggerUrl);
  state.wb = await attachWorkbench(state.client);
  return {
    port,
    browser: String(cdpVersion.Browser ?? ""),
    userAgent: String(cdpVersion["User-Agent"] ?? ""),
    dshLauncherConfigured: pinnedDshLauncher !== "",
    extensionSource: installedExtension ?? {
      mode: "development-path",
      builtEntrySha256: sha256File(extensionEntry),
    },
  };
}
async function ensureChatForWindow(client, wb, options = {}) {
  const excludedShellIds = options.excludedShellIds ?? new Set();
  const excludedDshIds = options.excludedDshIds ?? new Set();
  const openIfMissing = options.openIfMissing ?? true;
  let shell = (await shellTargets(client)).find((target) => !excludedShellIds.has(target.targetId));
  let openedViaPalette = false;
  if (!shell && openIfMissing) {
    await runCommandFromPalette(client, wb.cdpSessionId, OPEN_CHAT_COMMAND);
    openedViaPalette = true;
    shell = await waitFor(
      async () =>
        (await shellTargets(client)).find((target) => !excludedShellIds.has(target.targetId)) ??
        null,
      90_000,
      500,
    );
  }
  if (!shell) throw new Error("the Chat webview shell did not resolve");
  const dshTarget = await waitFor(
    async () =>
      (await dshTargets(client)).filter((target) => !excludedDshIds.has(target.targetId)).pop() ??
      null,
    120_000,
    500,
  );
  if (!dshTarget) throw new Error("the real DSH document target did not appear");
  const attached = await attachDshDocument(client, 90_000, excludedDshIds);
  const dsh = createDshHandle(client, attached);
  const interactive = await waitForInteractiveDsh(dsh, 120_000);
  if (!interactive) throw new Error("the DSH composer did not become interactive");
  return { shellTargetId: shell.targetId, dsh, interactive, openedViaPalette };
}
async function runNativeFolderDialog(folderPath, timeoutMs) {
  return await new Promise((resolve) => {
    const child = spawn(
      "powershell.exe",
      [
        "-NoProfile",
        "-STA",
        "-ExecutionPolicy",
        "Bypass",
        "-File",
        dialogHelper,
        "-Path",
        folderPath,
        "-TimeoutSeconds",
        String(Math.ceil(timeoutMs / 1000)),
      ],
      { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] },
    );
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => {
      stdout += String(chunk);
    });
    child.stderr.on("data", (chunk) => {
      stderr += String(chunk);
    });
    child.once("error", (error) => {
      resolve({
        status: null,
        result: { ok: false, error: errorText(error) },
        stderr,
        helper: `powershell-ui-automation: ${redactText(dialogHelper)}`,
      });
    });
    child.once("close", (code) => {
      let parsed = null;
      const lines = stdout
        .split(/\r?\n/u)
        .map((line) => line.trim())
        .filter((line) => line !== "");
      for (const line of lines) {
        try {
          parsed = JSON.parse(line);
        } catch {
          // ignore non-JSON diagnostic lines
        }
      }
      resolve({
        status: code,
        result: parsed ?? { ok: false, error: "no-json", stdout: redactText(stdout).slice(-1000) },
        stderr: redactText(stderr).slice(-1000),
        helper: `powershell-ui-automation: ${redactText(dialogHelper)}`,
      });
    });
  });
}
async function stopManagedInstances(client, workbenches, instanceRecords, logSink) {
  const detail = {};
  if (client) {
    for (const wb of workbenches) {
      if (!wb) continue;
      try {
        await runCommandFromPalette(client, wb.cdpSessionId, STOP_INSTANCE_COMMAND);
      } catch (error) {
        logSink(`cleanup: stop command failed: ${errorText(error)}`);
      }
    }
  }
  await delay(1500);
  const alreadyStopped = new Set();
  for (const record of instanceRecords) {
    if (typeof record.pid === "number" && isProcessAlive(record.pid)) {
      killProcessTree(record.pid);
      alreadyStopped.add(record.pid);
    }
  }
  if (alreadyStopped.size > 0) {
    detail.fallbackKilledPids = [...alreadyStopped];
    await delay(1000);
  }
  const remaining = instanceRecords.filter(
    (record) => typeof record.pid === "number" && isProcessAlive(record.pid),
  );
  detail.managedServicesGone = remaining.length === 0;
  detail.remainingPids = remaining.map((record) => record.pid);
  return detail;
}
async function closeVscodeProcess() {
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
    return { windowExited: Boolean(exited), forcedKill: !exited };
  }
  return { windowExited: true };
}
function createChecks() {
  const items = [];
  return {
    items,
    add(name, pass, detail) {
      const entry = {
        name,
        pass: Boolean(pass),
        ...(detail === undefined ? {} : { detail: redactDeep(detail) }),
      };
      items.push(entry);
      return entry.pass;
    },
    summary() {
      return {
        total: items.length,
        passed: items.filter((item) => item.pass).length,
        failed: items.filter((item) => !item.pass).map((item) => item.name),
      };
    },
  };
}
function writeEvidence(directory, result, logs, userDataDir, logSink) {
  try {
    fs.mkdirSync(directory, { recursive: true });
    let extensionOutput = { files: 0, events: [], raw: "" };
    let extHostFiles = 0;
    let extHostRaw = "";
    if (userDataDir) {
      extensionOutput = parseExtensionOutputEvents(userDataDir);
      const exthost = parseExtHostEvents(userDataDir);
      extHostFiles = exthost.files;
      extHostRaw = rawExthostLog(userDataDir);
    }
    const singleTrailingNewline = (text) => `${text.replace(/\n+$/u, "")}\n`;
    fs.writeFileSync(
      path.join(directory, "extension-output.log"),
      singleTrailingNewline(redactText(extensionOutput.raw)),
      "utf8",
    );
    fs.writeFileSync(
      path.join(directory, "exthost.log"),
      singleTrailingNewline(redactText(extHostRaw)),
      "utf8",
    );
    fs.writeFileSync(
      path.join(directory, "run.log"),
      singleTrailingNewline(logs.join("\n")),
      "utf8",
    );
    const safe = redactDeep({
      ...result,
      evidenceFiles: {
        extensionOutputLog: { files: extensionOutput.files },
        exthostLog: { files: extHostFiles },
        runLog: true,
      },
    });
    fs.writeFileSync(
      path.join(directory, "diagnostic.json"),
      `${JSON.stringify(safe, null, 2)}\n`,
      "utf8",
    );
    logSink(
      `evidence written: ${path.relative(root, path.join(directory, "diagnostic.json")).replaceAll("\\", "/")}`,
    );
  } catch (error) {
    logSink(`evidence write failed: ${errorText(error)}`);
  }
}
function gitFacts() {
  const head = spawnSync("git", ["rev-parse", "HEAD"], { encoding: "utf8", cwd: root });
  const branch = spawnSync("git", ["rev-parse", "--abbrev-ref", "HEAD"], {
    encoding: "utf8",
    cwd: root,
  });
  const base = spawnSync("git", ["merge-base", "HEAD", "origin/main"], {
    encoding: "utf8",
    cwd: root,
  });
  const status = spawnSync("git", ["status", "--porcelain"], { encoding: "utf8", cwd: root });
  const porcelain = (status.stdout ?? "").trimEnd();
  return {
    head: (head.stdout ?? "").trim(),
    branch: (branch.stdout ?? "").trim(),
    base: (base.stdout ?? "").trim(),
    dirty: porcelain.trim(),
    porcelain,
  };
}
// ---------------------------------------------------------------------------
// T-F: product command "Select the DSH Active Workspace Root".
// ---------------------------------------------------------------------------
async function runTfScenario(environment) {
  const logs = [];
  const slog = (message) => logTo(logs, message);
  const directory = path.join(tempRoot, "tf");
  const projectA = path.join(directory, "project-a");
  const projectB = path.join(directory, "project-b");
  const userDataDir = path.join(directory, "user-data");
  const extensionsDir = path.join(directory, "extensions");
  const workspaceFile = path.join(directory, "tf-multi.code-workspace");
  const fileAToken = `TF-A-ONLY-${randomUUID()}`;
  const fileBToken = `TF-B-ONLY-${randomUUID()}`;
  const historyToken = `TF-HISTORY-${randomUUID()}`;
  const result = {
    scenario: "T-F: Select the DSH Active Workspace Root",
    purpose:
      "Verify that the product Active Root command only changes Workspace Binding / Local Bridge context and keeps Extension Host, DSH process, Session, Shell, iframe and Chat history.",
    startedAt: new Date().toISOString(),
    environment,
    setup: {
      workspaceFile: "<temp>/tf-multi.code-workspace",
      folders: ["project-a", "project-b"],
      files: {
        "project-a/tf-only-a.txt": fileAToken,
        "project-b/tf-only-b.txt": fileBToken,
      },
    },
    checks: [],
  };
  const checks = createChecks();
  result.checks = checks.items;
  let client = null;
  let wb = null;
  let dsh = null;
  let shellTargetId = "";
  let recordsBefore = [];
  try {
    fs.mkdirSync(projectA, { recursive: true });
    fs.mkdirSync(projectB, { recursive: true });
    fs.mkdirSync(userDataDir, { recursive: true });
    fs.mkdirSync(extensionsDir, { recursive: true });
    fs.writeFileSync(path.join(projectA, "tf-only-a.txt"), `${fileAToken}\n`, "utf8");
    fs.writeFileSync(path.join(projectB, "tf-only-b.txt"), `${fileBToken}\n`, "utf8");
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
    slog(`T-F: launching real VS Code 1.151.1 on a saved multi-root workspace (isolated profile)`);
    const launch = await launchIsolatedVscode(workspaceFile, userDataDir, extensionsDir);
    client = state.client;
    wb = state.wb;
    result.launch = launch;
    result.workbench = {
      targetId: wb.targetId,
      title: wb.title,
      targetUrl: wb.targetUrl,
    };
    slog("T-F: opening the real Chat through the Command Palette");
    const chat = await ensureChatForWindow(client, wb);
    shellTargetId = chat.shellTargetId;
    dsh = chat.dsh;
    state.dsh = dsh;
    result.initialChat = {
      shellTargetId,
      dshTargetId: dsh.targetId,
      dshTitle: dsh.title,
      openedViaPalette: chat.openedViaPalette,
    };
    const identity = await dsh.eval(dshIdentityExpression);
    if (typeof identity?.title === "string" && identity.title !== "") {
      dsh.title = identity.title;
      result.initialChat.dshTitle = identity.title;
    }
    checks.add("real DSH Web UI is framed", identity?.title === "DeepSeek Harness", {
      title: identity?.title,
    });
    checks.add("real DSH composer is present", identity?.composerPresent === true, {
      composerPresent: identity?.composerPresent,
      modelLabel: identity?.modelLabel,
    });
    const initialBridge = await waitForBridgeState(
      dsh,
      (value) =>
        value.bindingState === "UNBOUND_MULTI_ROOT" && value.state === "UNBOUND_MULTI_ROOT",
      45_000,
    );
    checks.add(
      "multi-root window starts unbound (no implicit root)",
      initialBridge !== null,
      initialBridge
        ? {
            bindingState: initialBridge.bindingState,
            state: initialBridge.state,
            targetPath: initialBridge.targetPath,
            apply: initialBridge.apply,
          }
        : null,
    );
    // Real Chat history that must survive the Active Root switch.
    slog("T-F: creating verifiable Chat history through the real DSH composer");
    const historyReply = await askAgentForToken(
      client,
      dsh,
      `Reply with exactly: ${historyToken}`,
      historyToken,
      replyTimeoutMs,
    );
    checks.add("Chat history reply is rendered", historyReply.found === true, {
      token: historyToken,
      matches: historyReply.matches?.slice(0, 1),
      elapsedMs: historyReply.elapsedMs,
    });
    const sessionIdBefore = await waitForObservedWorkspaceSession(
      client,
      0,
      dsh.cdpSessionId,
      30_000,
    );
    checks.add(
      "initial DSH Session id was observed",
      typeof sessionIdBefore === "string" && sessionIdBefore !== "",
      { sessionId: sessionIdBefore },
    );
    recordsBefore = readInstanceRecords(userDataDir);
    const initialInstance =
      recordsBefore.find((record) => record.alive) ?? recordsBefore[0] ?? null;
    checks.add("managed DSH instance record exists", initialInstance !== null, initialInstance);
    const initialExtHost = parseExtHostEvents(userDataDir);
    const initialOutput = parseExtensionOutputEvents(userDataDir);
    const initialExtHostPids = activeExtHostPids(initialExtHost.events, Date.now());
    const beforeTargets = await targetSnapshot(client);
    const beforeTheme = summarizeTheme(await themeState(dsh));
    slog(
      `T-F: initial state dshPid=${initialInstance?.pid} instanceId=${initialInstance?.instanceId} extHost=${initialExtHostPids.join(",")} shell=${shellTargetId} dshTarget=${dsh.targetId}`,
    );
    const markerWorkbench = `TF-WB-${randomUUID()}`;
    const markerDsh = `TF-DSH-${randomUUID()}`;
    await setMarker(wb.cdpSessionId, "__f10TfWorkbenchMarker", markerWorkbench);
    await setMarker(dsh.cdpSessionId, "__f10TfDshMarker", markerDsh);
    const initialScreenshotDir = tfEvidenceDir;
    result.initial = {
      sessionId: sessionIdBefore,
      historyToken,
      historyPresent:
        (await dsh.eval(
          `(document.body?.innerText || "").includes(${JSON.stringify(historyToken)})`,
        )) === true,
      instance: initialInstance,
      instanceRecords: recordsBefore,
      extensionHostPids: initialExtHostPids,
      extensionHostEvents: publicEvents(initialExtHost.events),
      extensionOutputEventCount: initialOutput.events.length,
      bridge: initialBridge,
      theme: beforeTheme,
      targets: beforeTargets,
      markers: { workbench: markerWorkbench, dsh: markerDsh },
      screenshots: {
        workbench: await captureScreenshot(
          client,
          wb.cdpSessionId,
          initialScreenshotDir,
          "tf-workbench-initial.png",
        ),
        dsh: await captureScreenshot(
          client,
          dsh.cdpSessionId,
          initialScreenshotDir,
          "tf-dsh-initial.png",
        ),
      },
    };
    checks.add("initial Webview/DSH markers were set", true, {
      workbench: markerWorkbench,
      dsh: markerDsh,
    });
    // ---- The single lifecycle operation under test -------------------------
    const operationStartedAt = Date.now();
    const eventsAtOperation = client.events.length;
    slog(
      "T-F: invoking SKILL Studio: Select the DSH Active Workspace Root from the real Command Palette",
    );
    const paletteRows = await runCommandFromPalette(client, wb.cdpSessionId, SELECT_ROOT_COMMAND);
    const commandRowFound = paletteRows.some((row) =>
      row.includes("Select the DSH Active Workspace Root"),
    );
    checks.add("Command Palette offered the product Active Root command", commandRowFound, {
      paletteRows,
    });
    const quickPick = await chooseQuickPickItem(
      client,
      wb.cdpSessionId,
      "project-b",
      ["project-a", "project-b"],
      30_000,
    );
    const selectedAt = Date.now();
    slog(`T-F: product Quick Pick selected project-b (+${selectedAt - operationStartedAt}ms)`);
    const syncedB = await waitForBridgeState(
      dsh,
      (value) =>
        value.bindingState === "MANUAL" &&
        value.state === "SYNCED" &&
        value.apply === true &&
        samePath(value.targetPath, projectB),
      60_000,
    );
    const syncedAt = Date.now();
    checks.add(
      "Workspace Binding became MANUAL and SYNCED to project-b",
      syncedB !== null,
      syncedB
        ? {
            bindingState: syncedB.bindingState,
            state: syncedB.state,
            targetPath: syncedB.targetPath,
            apply: syncedB.apply,
            revision: syncedB.revision,
            resumeEpoch: syncedB.resumeEpoch,
          }
        : null,
    );
    if (syncedB) {
      slog(`T-F: Binding/Local Bridge SYNCED to project-b (+${syncedAt - operationStartedAt}ms)`);
    }
    const hostAfter = sessionIdBefore
      ? await waitForHostStatus(dsh, sessionIdBefore, projectB, 45_000)
      : null;
    checks.add(
      "DSH Host reports the Session working directory as project-b",
      hostAfter?.status === 200 &&
        hostAfter?.body?.live === true &&
        samePath(hostAfter?.body?.cwd, projectB),
      hostAfter ?? null,
    );
    const hostVerifiedAt =
      hostAfter?.status === 200 &&
      hostAfter?.body?.live === true &&
      samePath(hostAfter?.body?.cwd, projectB)
        ? Date.now()
        : null;
    const sessionIdAfter = await waitForObservedWorkspaceSession(
      client,
      eventsAtOperation,
      dsh.cdpSessionId,
      30_000,
    );
    checks.add(
      "DSH Session id is unchanged",
      typeof sessionIdAfter === "string" && sessionIdAfter === sessionIdBefore,
      { before: sessionIdBefore, after: sessionIdAfter },
    );
    const markersWorkbenchAfter = await readMarker(wb.cdpSessionId, "__f10TfWorkbenchMarker");
    const markersDshAfter = await readMarker(dsh.cdpSessionId, "__f10TfDshMarker");
    checks.add(
      "Webview / workbench markers persist",
      markersWorkbenchAfter === markerWorkbench && markersDshAfter === markerDsh,
      { workbench: markersWorkbenchAfter, dsh: markersDshAfter },
    );
    const afterTargets = await targetSnapshot(client);
    const afterShellIds = (afterTargets.shell ?? []).map((target) => target.targetId);
    const afterDshIds = (afterTargets.dsh ?? []).map((target) => target.targetId);
    checks.add(
      "Chat Shell target id is unchanged",
      afterShellIds.length === 1 && afterShellIds[0] === shellTargetId,
      { before: shellTargetId, after: afterShellIds },
    );
    checks.add(
      "DSH iframe target id is unchanged",
      afterDshIds.length === 1 && afterDshIds[0] === dsh.targetId,
      { before: dsh.targetId, after: afterDshIds },
    );
    const afterExtHost = parseExtHostEvents(userDataDir);
    const afterExtHostPids = activeExtHostPids(afterExtHost.events, Date.now());
    const operationExtHostEvents = afterExtHost.events.filter(
      (event) => event.atMs >= operationStartedAt,
    );
    checks.add(
      "Extension Host PID is unchanged and no restart event occurred",
      operationExtHostEvents.length === 0 &&
        afterExtHostPids.length === 1 &&
        afterExtHostPids[0] === initialExtHostPids[0],
      {
        before: initialExtHostPids,
        after: afterExtHostPids,
        operationEvents: publicEvents(operationExtHostEvents),
      },
    );
    const afterRecords = readInstanceRecords(userDataDir);
    const afterInstance =
      afterRecords.find((record) => record.instanceId === initialInstance?.instanceId) ?? null;
    checks.add(
      "DSH service PID is unchanged",
      afterInstance !== null &&
        afterInstance.pid === initialInstance?.pid &&
        isProcessAlive(afterInstance.pid),
      { before: initialInstance?.pid, after: afterInstance?.pid },
    );
    checks.add(
      "DSH instanceId is unchanged",
      afterInstance !== null && afterInstance.instanceId === initialInstance?.instanceId,
      { before: initialInstance?.instanceId, after: afterInstance?.instanceId },
    );
    checks.add("no duplicate DSH instance record was created", afterRecords.length === 1, {
      records: afterRecords,
    });
    checks.add("only one DSH iframe target exists", afterDshIds.length === 1, {
      dshTargets: afterDshIds,
    });
    const afterOutput = parseExtensionOutputEvents(userDataDir);
    const operationOutputEvents = afterOutput.events.filter(
      (event) => event.atMs >= operationStartedAt,
    );
    const lifecycleEventNames = operationOutputEvents
      .map((event) => event.event)
      .filter((event) =>
        [
          "extension.activate",
          "dshChat.view.assigned",
          "dshChat.view.disposed",
          "dshChat.connect.started",
          "dshChat.connect.connected",
          "dshChat.frame.loaded",
          "dshChat.instance.restored",
        ].includes(event),
      );
    checks.add(
      "no extension activation, Webview resolve, Bridge connect or DSH restore event occurred",
      lifecycleEventNames.length === 0,
      { lifecycleEventNames, operationEventNames: operationOutputEvents.map((e) => e.event) },
    );
    const chatStillRendered = await dsh.eval(
      `(document.body?.innerText || "").includes(${JSON.stringify(historyToken)})`,
    );
    checks.add("Chat history remains rendered after the switch", chatStillRendered === true, {
      historyToken,
    });
    const afterTheme = summarizeTheme(await themeState(dsh));
    const themeOk =
      beforeTheme?.httpStatus === 200 &&
      afterTheme?.httpStatus === 200 &&
      beforeTheme?.instanceId === afterTheme?.instanceId;
    checks.add("ThemeSync state remains healthy", themeOk, {
      before: beforeTheme,
      after: afterTheme,
    });
    const instanceScreenshotDir = tfEvidenceDir;
    result.after = {
      sessionId: sessionIdAfter,
      historyPresent: chatStillRendered === true,
      instance: afterInstance,
      instanceRecords: afterRecords,
      extensionHostPids: afterExtHostPids,
      extensionHostEvents: operationExtHostEvents.length
        ? publicEvents(operationExtHostEvents)
        : [],
      targets: afterTargets,
      bridge: syncedB,
      dshHostStatus: hostAfter,
      theme: afterTheme,
      markers: { workbench: markersWorkbenchAfter, dsh: markersDshAfter },
      operationOutputEvents: publicExtensionEvents(operationOutputEvents),
      screenshots: {
        workbench: await captureScreenshot(
          client,
          wb.cdpSessionId,
          instanceScreenshotDir,
          "tf-workbench-after-switch.png",
        ),
        dsh: await captureScreenshot(
          client,
          dsh.cdpSessionId,
          instanceScreenshotDir,
          "tf-dsh-after-switch.png",
        ),
      },
    };
    // Real Agent read from the new Active Root.
    slog("T-F: asking the real Agent to read the unique file in project-b");
    const fileRead = await askAgentForToken(
      client,
      dsh,
      "Read tf-only-b.txt in the current working directory and reply with only its exact content.",
      fileBToken,
      replyTimeoutMs,
    );
    const agentReadFinishedAt = Date.now();
    checks.add(
      "real Agent reads the unique test file in the new Active Root",
      fileRead.found === true && fileRead.matches?.some((match) => match.includes(fileBToken)),
      {
        expected: fileBToken,
        matches: fileRead.matches?.slice(0, 2),
        elapsedMs: fileRead.elapsedMs,
      },
    );
    result.agentFileRead = {
      file: "project-b/tf-only-b.txt",
      expectedToken: fileBToken,
      found: fileRead.found,
      exact: fileRead.exact,
      matches: fileRead.matches?.slice(0, 2),
      elapsedMs: fileRead.elapsedMs,
    };
    const finalSessionId = await waitForObservedWorkspaceSession(
      client,
      eventsAtOperation,
      dsh.cdpSessionId,
      10_000,
    );
    checks.add(
      "DSH Session id is still unchanged after the Agent read",
      finalSessionId === sessionIdBefore,
      { before: sessionIdBefore, after: finalSessionId },
    );
    result.operation = {
      commandTitle: SELECT_ROOT_COMMAND,
      paletteRows,
      quickPick,
      startedAt: new Date(operationStartedAt).toISOString(),
      selectedAt: new Date(selectedAt).toISOString(),
      syncedAt: new Date(syncedAt).toISOString(),
      lifecycleEvents: publicExtensionEvents(operationOutputEvents),
      lifecycleEventNames,
      extensionHostEvents: publicEvents(operationExtHostEvents),
      selectedRoot: "project-b",
    };
    result.screenshots = {
      initialWorkbench: result.initial.screenshots.workbench,
      initialDsh: result.initial.screenshots.dsh,
      afterSwitchWorkbench: result.after.screenshots.workbench,
      afterSwitchDsh: result.after.screenshots.dsh,
    };
    result.goalAssessment = {
      dshNotRestarted: {
        achieved:
          afterInstance?.pid === initialInstance?.pid &&
          afterInstance?.instanceId === initialInstance?.instanceId,
        detail: {
          before: {
            pid: initialInstance?.pid ?? null,
            instanceId: initialInstance?.instanceId ?? null,
          },
          after: { pid: afterInstance?.pid ?? null, instanceId: afterInstance?.instanceId ?? null },
        },
      },
      chatNotReloaded: {
        achieved:
          markersWorkbenchAfter === markerWorkbench &&
          markersDshAfter === markerDsh &&
          operationExtHostEvents.length === 0 &&
          afterShellIds.length === 1 &&
          afterShellIds[0] === shellTargetId &&
          afterDshIds.length === 1 &&
          afterDshIds[0] === dsh.targetId,
        detail: {
          markersPersisted:
            markersWorkbenchAfter === markerWorkbench && markersDshAfter === markerDsh,
          extensionHostRestartEvents: publicEvents(operationExtHostEvents),
          shellTargetBefore: shellTargetId,
          shellTargetAfter: afterShellIds,
          dshTargetBefore: dsh.targetId,
          dshTargetAfter: afterDshIds,
        },
      },
      sessionPreserved: {
        achieved:
          typeof sessionIdAfter === "string" &&
          sessionIdAfter === sessionIdBefore &&
          finalSessionId === sessionIdBefore,
        detail: {
          before: sessionIdBefore,
          afterSwitch: sessionIdAfter,
          afterAgentRead: finalSessionId,
          historyPresent: chatStillRendered === true,
        },
      },
      workspaceContextAutoSynced: {
        achieved:
          syncedB !== null &&
          hostAfter?.status === 200 &&
          hostAfter?.body?.live === true &&
          samePath(hostAfter?.body?.cwd, projectB) &&
          fileRead.found === true,
        detail: {
          bindingState: syncedB?.bindingState ?? null,
          state: syncedB?.state ?? null,
          targetPath: syncedB?.targetPath ?? null,
          dshHostStatus: hostAfter ?? null,
          agentFileRead: { found: fileRead.found, matches: fileRead.matches?.slice(0, 2) },
        },
      },
    };
    result.timings = {
      operationToRootSelectedMs: selectedAt - operationStartedAt,
      operationToWorkspaceSyncedMs: syncedAt - operationStartedAt,
      operationToHostCwdVerifiedMs:
        hostVerifiedAt === null ? null : hostVerifiedAt - operationStartedAt,
      operationToAgentFileReadDoneMs: agentReadFinishedAt - operationStartedAt,
      agentFileReadElapsedMs: fileRead.elapsedMs,
      extensionHostRestartMs: null,
      dshAdoptMs: null,
      webUiRecoveryMs: null,
      composerInteractiveAtOperationStart: true,
      note: "T-F never leaves the current Chat page; the composer was already interactive and was re-checked after the switch.",
    };
    result.summary = checks.summary();
    slog(
      `T-F: completed checks passed=${result.summary.passed}/${result.summary.total} failed=${result.summary.failed.join(",") || "none"}`,
    );
  } catch (error) {
    result.fatalError = redactText(errorText(error));
    slog(`T-F: fatal error: ${errorText(error)}`);
    result.summary = checks.summary();
  } finally {
    try {
      if (client) {
        const finalRecords = readInstanceRecords(userDataDir);
        result.cleanup = await stopManagedInstances(client, wb ? [wb] : [], finalRecords, slog);
      }
    } catch (error) {
      slog(`T-F: cleanup error: ${errorText(error)}`);
    }
    try {
      result.windowClose = await closeVscodeProcess();
    } catch (error) {
      slog(`T-F: close error: ${errorText(error)}`);
    }
    writeEvidence(tfEvidenceDir, result, logs, userDataDir, log);
    state.client = null;
    state.child = null;
    state.wb = null;
    state.dsh = null;
    state.userDataDir = null;
    state.extensionsDir = null;
  }
  return result;
}
// ---------------------------------------------------------------------------
// T-J: native "File: Open Folder..." through the real OS folder dialog.
// ---------------------------------------------------------------------------
async function runTjScenario(environment) {
  const logs = [];
  const slog = (message) => logTo(logs, message);
  const directory = path.join(tempRoot, "tj");
  const projectA = path.join(directory, "project-a");
  const projectB = path.join(directory, "project-b");
  const userDataDir = path.join(directory, "user-data");
  const extensionsDir = path.join(directory, "extensions");
  const fileAToken = `TJ-A-ONLY-${randomUUID()}`;
  const fileBToken = `TJ-B-ONLY-${randomUUID()}`;
  const historyToken = `TJ-HISTORY-${randomUUID()}`;
  const result = {
    scenario: "T-J: native File: Open Folder... (same window vs new window)",
    purpose:
      "Discover what VS Code really does when the user runs the native Open Folder command with an active DSH Chat, and compare it with the Issue #17 goal.",
    startedAt: new Date().toISOString(),
    environment,
    setup: {
      folders: ["project-a", "project-b"],
      files: {
        "project-a/tj-only-a.txt": fileAToken,
        "project-b/tj-only-b.txt": fileBToken,
      },
    },
    checks: [],
  };
  const checks = createChecks();
  result.checks = checks.items;
  let client = null;
  let oldWb = null;
  let oldDsh = null;
  let oldShellTargetId = "";
  let newWb = null;
  let newDsh = null;
  let newShellTargetId = "";
  let oldSessionId = null;
  let newSessionId = null;
  let initialInstance = null;
  let newInstance = null;
  const oldRecordsBefore = [];
  try {
    fs.mkdirSync(projectA, { recursive: true });
    fs.mkdirSync(projectB, { recursive: true });
    fs.mkdirSync(userDataDir, { recursive: true });
    fs.mkdirSync(extensionsDir, { recursive: true });
    fs.writeFileSync(path.join(projectA, "tj-only-a.txt"), `${fileAToken}\n`, "utf8");
    fs.writeFileSync(path.join(projectB, "tj-only-b.txt"), `${fileBToken}\n`, "utf8");
    slog("T-J: launching real VS Code 1.151.1 on project A (isolated profile)");
    const launch = await launchIsolatedVscode(projectA, userDataDir, extensionsDir);
    client = state.client;
    oldWb = state.wb;
    result.launch = launch;
    result.initialWindow = {
      targetId: oldWb.targetId,
      title: oldWb.title,
      targetUrl: oldWb.targetUrl,
    };
    slog("T-J: opening the real Chat in project A and establishing a real Session");
    const chat = await ensureChatForWindow(client, oldWb);
    oldShellTargetId = chat.shellTargetId;
    oldDsh = chat.dsh;
    state.dsh = oldDsh;
    checkInitialChatSetup(result, oldDsh, oldWb, oldShellTargetId);
    const identity = await oldDsh.eval(dshIdentityExpression);
    if (typeof identity?.title === "string" && identity.title !== "") {
      oldDsh.title = identity.title;
      if (result.initialChat) result.initialChat.dshTitle = identity.title;
    }
    checks.add("T-J real DSH Web UI is framed", identity?.title === "DeepSeek Harness", {
      title: identity?.title,
    });
    checks.add("T-J real DSH composer is present", identity?.composerPresent === true, {
      title: identity?.title,
      composerPresent: identity?.composerPresent,
    });
    const initialBridge = await waitForBridgeState(
      oldDsh,
      (value) =>
        value.bindingState === "FOLLOW" &&
        value.state === "SYNCED" &&
        samePath(value.targetPath, projectA),
      60_000,
    );
    checks.add(
      "T-J initial Workspace binding is FOLLOW project-a and SYNCED",
      initialBridge !== null,
      initialBridge
        ? {
            bindingState: initialBridge.bindingState,
            state: initialBridge.state,
            targetPath: initialBridge.targetPath,
          }
        : null,
    );
    slog("T-J: creating verifiable Chat history in project A");
    const historyReply = await askAgentForToken(
      client,
      oldDsh,
      `Reply with exactly: ${historyToken}`,
      historyToken,
      replyTimeoutMs,
    );
    checks.add("T-J Chat history reply is rendered", historyReply.found === true, {
      token: historyToken,
      elapsedMs: historyReply.elapsedMs,
    });
    oldSessionId = await waitForObservedWorkspaceSession(client, 0, oldDsh.cdpSessionId, 30_000);
    checks.add("T-J initial DSH Session id was observed", typeof oldSessionId === "string", {
      sessionId: oldSessionId,
    });
    oldRecordsBefore.push(...readInstanceRecords(userDataDir));
    initialInstance =
      oldRecordsBefore.find((record) => record.alive) ?? oldRecordsBefore[0] ?? null;
    checks.add("T-J managed DSH instance record exists", initialInstance !== null, initialInstance);
    const initialExtHost = parseExtHostEvents(userDataDir);
    const initialExtHostPids = activeExtHostPids(initialExtHost.events, Date.now());
    const beforeTargets = await targetSnapshot(client);
    const beforeTheme = summarizeTheme(await themeState(oldDsh));
    const markerOldWorkbench = `TJ-OLD-WB-${randomUUID()}`;
    const markerOldDsh = `TJ-OLD-DSH-${randomUUID()}`;
    await setMarker(oldWb.cdpSessionId, "__f10TjOldWorkbenchMarker", markerOldWorkbench);
    await setMarker(oldDsh.cdpSessionId, "__f10TjOldDshMarker", markerOldDsh);
    slog(
      `T-J: initial state dshPid=${initialInstance?.pid} instanceId=${initialInstance?.instanceId} extHost=${initialExtHostPids.join(",")} session=${oldSessionId} shell=${oldShellTargetId} dshTarget=${oldDsh.targetId}`,
    );
    result.before = {
      sessionId: oldSessionId,
      historyToken,
      historyPresent:
        (await oldDsh.eval(
          `(document.body?.innerText || "").includes(${JSON.stringify(historyToken)})`,
        )) === true,
      instance: initialInstance,
      instanceRecords: oldRecordsBefore,
      extensionHostPids: initialExtHostPids,
      extensionHostEvents: publicEvents(initialExtHost.events),
      bridge: initialBridge,
      theme: beforeTheme,
      targets: beforeTargets,
      markers: { workbench: markerOldWorkbench, dsh: markerOldDsh },
      screenshots: {
        workbench: await captureScreenshot(
          client,
          oldWb.cdpSessionId,
          tjEvidenceDir,
          "tj-old-workbench-initial.png",
        ),
        dsh: await captureScreenshot(
          client,
          oldDsh.cdpSessionId,
          tjEvidenceDir,
          "tj-old-dsh-initial.png",
        ),
      },
    };
    const beforeWorkbenchIds = new Set(await workbenchTargetIds(client));
    const beforeShellIds = new Set((await shellTargets(client)).map((target) => target.targetId));
    const beforeDshIds = new Set((await dshTargets(client)).map((target) => target.targetId));
    const beforeInstanceIds = new Set(oldRecordsBefore.map((record) => record.instanceId));
    const operationStartedAt = Date.now();
    const eventsAtOperation = client.events.length;
    slog("T-J: invoking native File: Open Folder... from the real Command Palette");
    const paletteRows = await runCommandFromPalette(
      client,
      oldWb.cdpSessionId,
      OPEN_FOLDER_COMMAND,
    );
    const commandRowFound = paletteRows.some((row) => row.includes("Open Folder"));
    checks.add("T-J Command Palette offered File: Open Folder...", commandRowFound, {
      paletteRows,
    });
    slog("T-J: driving the native Windows folder dialog to select project-b");
    const dialog = await runNativeFolderDialog(projectB, 60_000);
    const dialogDoneAt = Date.now();
    result.dialog = dialog;
    checks.add(
      "native folder dialog accepted project-b",
      dialog.result?.ok === true && dialog.result?.closed === true,
      dialog,
    );
    if (!(dialog.result?.ok === true && dialog.result?.closed === true)) {
      throw new Error(
        `the native folder dialog did not select project-b: ${JSON.stringify(dialog.result)}`,
      );
    }
    // Observe which platform lifecycle happened. A new workbench page target while
    // the old one is still alive is a new window. A disappearing/reloaded original
    // target (or a lost workbench marker in the same target) is a reused window.
    const windowChange = await waitFor(
      async () => {
        const targets = await workbenchTargetInfos(client);
        const newOnes = targets.filter((target) => !beforeWorkbenchIds.has(target.targetId));
        const oldStillAlive = targets.some((target) => beforeWorkbenchIds.has(target.targetId));
        let oldMarkerNow = null;
        let oldEvaluationError = false;
        if (oldWb) {
          try {
            oldMarkerNow = await evaluate(
              client,
              oldWb.cdpSessionId,
              `window[${JSON.stringify("__f10TjOldWorkbenchMarker")}]`,
            );
          } catch {
            oldEvaluationError = true;
          }
        }
        const oldMarkerLost =
          oldStillAlive && !oldEvaluationError && oldMarkerNow !== markerOldWorkbench;
        if (newOnes.length > 0 || !oldStillAlive || oldMarkerLost) {
          return {
            newWorkbenchTargets: newOnes.map((target) => target.targetId),
            oldStillAlive,
            oldMarkerLost,
            oldMarkerNow,
            workbenchTargetIds: targets.map((target) => target.targetId),
          };
        }
        return null;
      },
      90_000,
      400,
    );
    await delay(2500);
    const workbenchAfter = await workbenchTargetInfos(client);
    const workbenchAfterIds = workbenchAfter.map((target) => target.targetId);
    const oldStillAlive =
      beforeWorkbenchIds.size > 0 &&
      [...beforeWorkbenchIds].some((targetId) => workbenchAfterIds.includes(targetId));
    const newWorkbenchTargets = workbenchAfter.filter(
      (target) => !beforeWorkbenchIds.has(target.targetId),
    );
    let oldMarkerAfterOperation = null;
    if (oldWb && oldStillAlive) {
      try {
        oldMarkerAfterOperation = await evaluate(
          client,
          oldWb.cdpSessionId,
          `window[${JSON.stringify("__f10TjOldWorkbenchMarker")}]`,
        );
      } catch {
        oldMarkerAfterOperation = null;
      }
    }
    let windowBehavior;
    if (oldStillAlive && newWorkbenchTargets.length > 0) {
      windowBehavior = "new-window";
    } else if (!oldStillAlive && newWorkbenchTargets.length > 0) {
      windowBehavior = "same-window-reused";
    } else if (oldStillAlive && oldMarkerAfterOperation !== markerOldWorkbench) {
      windowBehavior = "same-window-reloaded-in-place";
    } else if (oldStillAlive && newWorkbenchTargets.length === 0) {
      windowBehavior = "same-window-unchanged";
    } else {
      windowBehavior = "unknown";
    }
    result.operation = {
      commandTitle: OPEN_FOLDER_COMMAND,
      paletteRows,
      dialog,
      startedAt: new Date(operationStartedAt).toISOString(),
      dialogDoneAt: new Date(dialogDoneAt).toISOString(),
      windowChange,
      windowBehavior,
      workbenchTargetIdsBefore: [...beforeWorkbenchIds],
      workbenchTargetIdsAfter: workbenchAfterIds,
      newWorkbenchTargets: newWorkbenchTargets.map((target) => target.targetId),
      oldWorkbenchStillAlive: oldStillAlive,
      oldWorkbenchMarker: oldMarkerAfterOperation,
      oldWorkbenchMarkerPreserved: oldMarkerAfterOperation === markerOldWorkbench,
    };
    checks.add("T-J platform window behavior was determined", windowBehavior !== "unknown", {
      windowBehavior,
      oldStillAlive,
      newWorkbenchTargets: newWorkbenchTargets.map((t) => t.targetId),
    });
    slog(
      `T-J: window behavior = ${windowBehavior} (oldAlive=${oldStillAlive}, newWb=${newWorkbenchTargets.length})`,
    );
    const newTarget = newWorkbenchTargets[0] ?? null;
    if (windowBehavior === "new-window") {
      // The original window and its Chat were not touched; the platform opened a
      // second window with a fresh Extension Host. Verify both sides.
      const newWbInfo = newTarget;
      if (!newWbInfo) throw new Error("no new workbench target for the new window");
      newWb = await attachWorkbench(client, newWbInfo.targetId);
      const newWindowWorkbenchReadyAt = Date.now();
      slog(
        `T-J: new VS Code window workbench ready (+${newWindowWorkbenchReadyAt - operationStartedAt}ms)`,
      );
      const newWindowTargetsBeforeChat = await targetSnapshot(client);
      const newWindowChat = await ensureChatForWindow(client, newWb, {
        excludedShellIds: beforeShellIds,
        excludedDshIds: beforeDshIds,
      });
      newShellTargetId = newWindowChat.shellTargetId;
      newDsh = newWindowChat.dsh;
      const newWindowComposerInteractiveAt = Date.now();
      slog(
        `T-J: new window Chat composer interactive (+${newWindowComposerInteractiveAt - operationStartedAt}ms)`,
      );
      const newWindowBridge = await waitForBridgeState(
        newDsh,
        (value) =>
          value.bindingState === "FOLLOW" &&
          value.state === "SYNCED" &&
          samePath(value.targetPath, projectB),
        60_000,
      );
      const newWindowSyncedAt = Date.now();
      checks.add(
        "new window binds project-b automatically and reaches SYNCED",
        newWindowBridge !== null,
        newWindowBridge
          ? {
              bindingState: newWindowBridge.bindingState,
              state: newWindowBridge.state,
              targetPath: newWindowBridge.targetPath,
            }
          : null,
      );
      if (newWindowBridge) {
        slog(`T-J: new window Workspace SYNCED (+${newWindowSyncedAt - operationStartedAt}ms)`);
      }
      const recordsWithNew = await waitFor(
        () => {
          const records = readInstanceRecords(userDataDir);
          const fresh = records.find((record) => !beforeInstanceIds.has(record.instanceId));
          return fresh ? { records, fresh } : null;
        },
        60_000,
        500,
      );
      const allRecords = recordsWithNew?.records ?? readInstanceRecords(userDataDir);
      newInstance = recordsWithNew?.fresh ?? null;
      checks.add(
        "new window starts its own DSH instance (separate PID/instanceId)",
        newInstance !== null &&
          newInstance.pid !== initialInstance?.pid &&
          newInstance.instanceId !== initialInstance?.instanceId,
        {
          old: { pid: initialInstance?.pid, instanceId: initialInstance?.instanceId },
          new: newInstance ? { pid: newInstance.pid, instanceId: newInstance.instanceId } : null,
        },
      );
      const identityNew = await newDsh.eval(dshIdentityExpression);
      checks.add(
        "new window frames the real DSH Web UI",
        identityNew?.title === "DeepSeek Harness",
        {
          title: identityNew?.title,
          composerPresent: identityNew?.composerPresent,
        },
      );
      // The original window must still be intact: same targets, marker, history.
      const oldMarkerNow = oldWb
        ? await readMarker(oldWb.cdpSessionId, "__f10TjOldWorkbenchMarker")
        : null;
      const oldDshMarkerNow = oldDsh
        ? await readMarker(oldDsh.cdpSessionId, "__f10TjOldDshMarker")
        : null;
      const oldShellStillThere = (await shellTargets(client)).some(
        (target) => target.targetId === oldShellTargetId,
      );
      const oldDshStillThere = oldDsh
        ? (await dshTargets(client)).some((target) => target.targetId === oldDsh.targetId)
        : false;
      checks.add(
        "original window/webview/DSH targets and markers remain",
        oldMarkerNow === markerOldWorkbench &&
          oldDshMarkerNow === markerOldDsh &&
          oldShellStillThere &&
          oldDshStillThere,
        {
          workbenchMarker: oldMarkerNow,
          dshMarker: oldDshMarkerNow,
          shellPresent: oldShellStillThere,
          dshPresent: oldDshStillThere,
        },
      );
      let oldHistoryPresent = false;
      if (oldDsh) {
        try {
          oldHistoryPresent =
            (await oldDsh.eval(
              `(document.body?.innerText || "").includes(${JSON.stringify(historyToken)})`,
            )) === true;
        } catch {
          oldHistoryPresent = false;
        }
      }
      checks.add("original window Chat history remains", oldHistoryPresent === true, {
        historyToken,
      });
      const oldInstanceAfter = readInstanceRecords(userDataDir).find(
        (record) => record.instanceId === initialInstance?.instanceId,
      );
      checks.add(
        "original DSH service PID/instanceId are preserved in the old window",
        oldInstanceAfter?.pid === initialInstance?.pid && isProcessAlive(oldInstanceAfter?.pid),
        { before: initialInstance?.pid, after: oldInstanceAfter?.pid },
      );
      const oldBridgeAfter = oldDsh ? await bridgeState(oldDsh) : null;
      checks.add(
        "original window Workspace binding still points at project-a",
        oldBridgeAfter?.bindingState === "FOLLOW" && samePath(oldBridgeAfter?.targetPath, projectA),
        oldBridgeAfter
          ? {
              bindingState: oldBridgeAfter.bindingState,
              targetPath: oldBridgeAfter.targetPath,
              state: oldBridgeAfter.state,
            }
          : null,
      );
      // New window: unique markers + real Agent read of project-b.
      const markerNewWorkbench = `TJ-NEW-WB-${randomUUID()}`;
      const markerNewDsh = `TJ-NEW-DSH-${randomUUID()}`;
      await setMarker(newWb.cdpSessionId, "__f10TjNewWorkbenchMarker", markerNewWorkbench);
      await setMarker(newDsh.cdpSessionId, "__f10TjNewDshMarker", markerNewDsh);
      slog("T-J: asking the real Agent in the new window to read project-b/tj-only-b.txt");
      const fileRead = await askAgentForToken(
        client,
        newDsh,
        "Read tj-only-b.txt in the current working directory and reply with only its exact content.",
        fileBToken,
        replyTimeoutMs,
      );
      const newWindowComposerReadAt = Date.now();
      newSessionId = await waitForObservedWorkspaceSession(client, 0, newDsh.cdpSessionId, 30_000);
      checks.add(
        "new window Agent reads the unique file in project-b",
        fileRead.found === true && fileRead.matches?.some((match) => match.includes(fileBToken)),
        {
          expected: fileBToken,
          matches: fileRead.matches?.slice(0, 2),
          elapsedMs: fileRead.elapsedMs,
        },
      );
      checks.add(
        "new window has a different DSH Session id (current Session was not carried)",
        typeof newSessionId === "string" &&
          typeof oldSessionId === "string" &&
          newSessionId !== oldSessionId,
        { oldSessionId, newSessionId },
      );
      const newSessionReachedB = await waitForHostStatus(
        newDsh,
        newSessionId ?? "",
        projectB,
        30_000,
      );
      checks.add(
        "new window DSH Session works in project-b",
        newSessionReachedB?.status === 200 &&
          newSessionReachedB?.body?.live === true &&
          samePath(newSessionReachedB?.body?.cwd, projectB),
        newSessionReachedB ?? null,
      );
      const newMarkersAfter = {
        workbench: await readMarker(newWb.cdpSessionId, "__f10TjNewWorkbenchMarker"),
        dsh: await readMarker(newDsh.cdpSessionId, "__f10TjNewDshMarker"),
      };
      checks.add(
        "new window workbench and DSH markers persist",
        newMarkersAfter.workbench === markerNewWorkbench && newMarkersAfter.dsh === markerNewDsh,
        newMarkersAfter,
      );
      const newHistoryFromOld = await newDsh.eval(
        `(document.body?.innerText || "").includes(${JSON.stringify(historyToken)})`,
      );
      result.newWindow = {
        targetId: newWb.targetId,
        title: newWb.title,
        shellTargetId: newShellTargetId,
        dshTargetId: newDsh.targetId,
        sessionId: newSessionId,
        instance: newInstance,
        bridge: newWindowBridge,
        agentFileRead: {
          file: "project-b/tj-only-b.txt",
          expectedToken: fileBToken,
          found: fileRead.found,
          exact: fileRead.exact,
          matches: fileRead.matches?.slice(0, 2),
          elapsedMs: fileRead.elapsedMs,
        },
        oldHistoryVisible: newHistoryFromOld === true,
        markers: { workbench: markerNewWorkbench, dsh: markerNewDsh, after: newMarkersAfter },
        dshHostStatus: newSessionReachedB,
        targetsBeforeChat: newWindowTargetsBeforeChat,
        targetsAfter: await targetSnapshot(client),
        extensionHostPids: activeExtHostPids(parseExtHostEvents(userDataDir).events, Date.now()),
        instanceRecords: allRecords,
        theme: summarizeTheme(await themeState(newDsh)),
        screenshots: {
          workbench: await captureScreenshot(
            client,
            newWb.cdpSessionId,
            tjEvidenceDir,
            "tj-new-workbench.png",
          ),
          dsh: await captureScreenshot(
            client,
            newDsh.cdpSessionId,
            tjEvidenceDir,
            "tj-new-dsh.png",
          ),
        },
        timings: {
          operationToNewWindowWorkbenchReadyMs: newWindowWorkbenchReadyAt - operationStartedAt,
          operationToNewWindowComposerInteractiveMs:
            newWindowComposerInteractiveAt - operationStartedAt,
          operationToNewWindowWorkspaceSyncedMs: newWindowSyncedAt - operationStartedAt,
          operationToNewWindowAgentFileReadMs: newWindowComposerReadAt - operationStartedAt,
        },
      };
      result.before.oldWindowAfter = {
        workbenchMarker: oldMarkerNow,
        dshMarker: oldDshMarkerNow,
        shellPresent: oldShellStillThere,
        dshPresent: oldDshStillThere,
        historyPresent: oldHistoryPresent,
        instance: oldInstanceAfter,
        bridge: oldBridgeAfter,
        screenshots: {
          workbench: await captureScreenshot(
            client,
            oldWb.cdpSessionId,
            tjEvidenceDir,
            "tj-old-workbench-after.png",
          ),
          dsh: await captureScreenshot(
            client,
            oldDsh.cdpSessionId,
            tjEvidenceDir,
            "tj-old-dsh-after.png",
          ),
        },
      };
      result.timings = result.newWindow.timings;
    } else if (
      windowBehavior === "same-window-reused" ||
      windowBehavior === "same-window-reloaded-in-place"
    ) {
      // The platform reused the existing window (renderer reload). Re-attach to the
      // surviving/new workbench target and continue the lifecycle observation.
      const reusedTarget = newWorkbenchTargets[0] ?? { targetId: oldWb.targetId };
      newWb = await attachWorkbench(client, reusedTarget.targetId);
      const reusedWorkbenchReadyAt = Date.now();
      slog(
        `T-J: reused window workbench ready (+${reusedWorkbenchReadyAt - operationStartedAt}ms)`,
      );
      const chat = await ensureChatForWindow(client, newWb, {
        excludedShellIds: beforeShellIds,
        excludedDshIds: beforeDshIds,
      });
      newShellTargetId = chat.shellTargetId;
      newDsh = chat.dsh;
      const composerInteractiveAt = Date.now();
      const bridge = await waitForBridgeState(
        newDsh,
        (value) =>
          value.bindingState === "FOLLOW" &&
          value.state === "SYNCED" &&
          samePath(value.targetPath, projectB),
        60_000,
      );
      const syncedAt = Date.now();
      checks.add(
        "reused window binds project-b automatically and reaches SYNCED",
        bridge !== null,
        bridge
          ? {
              bindingState: bridge.bindingState,
              state: bridge.state,
              targetPath: bridge.targetPath,
            }
          : null,
      );
      const recordsAfter = await waitFor(
        () => {
          const records = readInstanceRecords(userDataDir);
          return records.length > 0 ? records : null;
        },
        30_000,
        500,
      );
      newInstance = recordsAfter?.[0] ?? null;
      checks.add(
        "DSH service PID/instanceId survive the reused window lifecycle",
        newInstance?.pid === initialInstance?.pid &&
          newInstance?.instanceId === initialInstance?.instanceId &&
          isProcessAlive(newInstance?.pid),
        {
          old: { pid: initialInstance?.pid, instanceId: initialInstance?.instanceId },
          new: newInstance ? { pid: newInstance.pid, instanceId: newInstance.instanceId } : null,
        },
      );
      newSessionId = await waitForObservedWorkspaceSession(
        client,
        eventsAtOperation,
        newDsh.cdpSessionId,
        30_000,
      );
      checks.add(
        "DSH Session id is preserved across the reused-window reload",
        newSessionId !== null && newSessionId === oldSessionId,
        { before: oldSessionId, after: newSessionId },
      );
      const historyPresent = await newDsh.eval(
        `(document.body?.innerText || "").includes(${JSON.stringify(historyToken)})`,
      );
      checks.add(
        "Chat history is preserved across the reused-window reload",
        historyPresent === true,
        {
          historyToken,
        },
      );
      const fileRead = await askAgentForToken(
        client,
        newDsh,
        "Read tj-only-b.txt in the current working directory and reply with only its exact content.",
        fileBToken,
        replyTimeoutMs,
      );
      checks.add(
        "real Agent reads the unique file in project-b after reload",
        fileRead.found === true && fileRead.matches?.some((match) => match.includes(fileBToken)),
        { expected: fileBToken, matches: fileRead.matches?.slice(0, 2) },
      );
      const newExtHost = parseExtHostEvents(userDataDir);
      const newExtHostEvents = newExtHost.events.filter(
        (event) => event.atMs >= operationStartedAt,
      );
      const newOutput = parseExtensionOutputEvents(userDataDir);
      const newOutputEvents = newOutput.events.filter((event) => event.atMs >= operationStartedAt);
      const newExtHostPids = activeExtHostPids(newExtHost.events, Date.now());
      result.afterReload = {
        windowBehavior,
        workbenchTargetId: newWb.targetId,
        workbenchTitle: newWb.title,
        workbenchTargetUnchanged: newWb.targetId === oldWb?.targetId,
        shellTargetId: newShellTargetId,
        dshTargetId: newDsh.targetId,
        sessionId: newSessionId,
        instance: newInstance,
        bridge,
        historyPresent,
        extensionHostPids: newExtHostPids,
        extensionHostEvents: publicEvents(newExtHostEvents),
        operationOutputEvents: publicExtensionEvents(newOutputEvents),
        markers: {
          oldWorkbench: oldMarkerAfterOperation,
          oldDsh: await readMarker(oldWb?.cdpSessionId ?? "", "__f10TjOldDshMarker"),
        },
        agentFileRead: {
          file: "project-b/tj-only-b.txt",
          found: fileRead.found,
          matches: fileRead.matches?.slice(0, 2),
          elapsedMs: fileRead.elapsedMs,
        },
        screenshots: {
          workbench: await captureScreenshot(
            client,
            newWb.cdpSessionId,
            tjEvidenceDir,
            "tj-reused-workbench.png",
          ),
          dsh: await captureScreenshot(
            client,
            newDsh.cdpSessionId,
            tjEvidenceDir,
            "tj-reused-dsh.png",
          ),
        },
      };
      result.timings = {
        operationToWorkbenchReadyMs: reusedWorkbenchReadyAt - operationStartedAt,
        operationToComposerInteractiveMs: composerInteractiveAt - operationStartedAt,
        operationToWorkspaceSyncedMs: syncedAt - operationStartedAt,
        extensionHostEvents: publicEvents(newExtHostEvents),
        operationOutputEvents: publicExtensionEvents(newOutputEvents),
      };
    } else {
      throw new Error(`unexpected T-J window behavior: ${windowBehavior}`);
    }
    // Extension Host / extension Output Channel lifecycle after the operation.
    const finalExtHost = parseExtHostEvents(userDataDir);
    const finalExtHostEventsAfterOperation = finalExtHost.events.filter(
      (event) => event.atMs >= operationStartedAt,
    );
    const finalExtensionOutput = parseExtensionOutputEvents(userDataDir);
    const finalExtensionOutputEventsAfterOperation = finalExtensionOutput.events.filter(
      (event) => event.atMs >= operationStartedAt,
    );
    const finalActiveExtHostPids = activeExtHostPids(finalExtHost.events, Date.now());
    result.lifecycle = {
      windowBehavior,
      initialExtensionHostPids: initialExtHostPids,
      activeExtensionHostPidsAfterOperation: finalActiveExtHostPids,
      extensionHostEventsAfterOperation: publicEvents(finalExtHostEventsAfterOperation),
      extensionHostLogFiles: finalExtHost.files,
      extensionOutputEventNamesAfterOperation: finalExtensionOutputEventsAfterOperation.map(
        (event) => event.event,
      ),
      extensionOutputEventsAfterOperation: publicExtensionEvents(
        finalExtensionOutputEventsAfterOperation,
      ),
      extensionOutputLogFiles: finalExtensionOutput.files,
    };
    checks.add(
      windowBehavior === "new-window"
        ? "new window created a second Extension Host while the original Extension Host remained"
        : "reused window restarted the Extension Host",
      windowBehavior === "new-window"
        ? finalActiveExtHostPids.length === 2 &&
            initialExtHostPids.every((pid) => finalActiveExtHostPids.includes(pid))
        : finalActiveExtHostPids.length === 1 &&
            initialExtHostPids.every((pid) => !finalActiveExtHostPids.includes(pid)),
      {
        before: initialExtHostPids,
        after: finalActiveExtHostPids,
        eventsAfterOperation: publicEvents(finalExtHostEventsAfterOperation),
      },
    );
    // A second window, if any, is not a duplicate bridge of the same DSH: each
    // window owns its own instance. Record the explicit count and PIDs.
    const finalRecords = readInstanceRecords(userDataDir);
    result.instancesAfter = finalRecords;
    checks.add(
      "final instance registry matches the observed window behavior",
      windowBehavior === "new-window"
        ? finalRecords.length === 2 && finalRecords.filter((r) => r.alive).length === 2
        : finalRecords.length === 1 && finalRecords.filter((r) => r.alive).length === 1,
      { windowBehavior, records: finalRecords },
    );
    const oldRecordAfter = finalRecords.find(
      (entry) => entry.instanceId === initialInstance?.instanceId,
    );
    result.goalAssessment = {
      dshNotRestarted: {
        achieved: false,
        detail: {
          oldDshPid: initialInstance?.pid ?? null,
          oldDshStillAlive: oldRecordAfter?.alive === true,
          newDshInstanceId: newInstance?.instanceId ?? null,
          newDshPid: newInstance?.pid ?? null,
          note: "The original DSH process was not restarted, but it was not adopted for the new workspace: a second DSH instance was started and the current Session/Chat did not follow.",
        },
      },
      chatNotReloaded: {
        achieved: false,
        detail: {
          oldWorkbenchMarkerPreserved: oldMarkerAfterOperation === markerOldWorkbench,
          extensionHostRestarted: finalExtHostEventsAfterOperation.length > 0,
          shellTargetIdBefore: oldShellTargetId,
          shellTargetIdAfter: newShellTargetId,
          dshTargetIdBefore: oldDsh?.targetId ?? null,
          dshTargetIdAfter: newDsh?.targetId ?? null,
        },
      },
      sessionPreserved: {
        achieved: typeof newSessionId === "string" && newSessionId === oldSessionId,
        detail: { before: oldSessionId, after: newSessionId },
      },
      workspaceContextAutoSynced: {
        achieved: false,
        detail: {
          newWorkspaceTarget: newInstance?.workspaceCwd ?? null,
          oldDshStillAlive: oldRecordAfter?.alive === true,
          oldDshWorkspace: initialInstance?.workspaceCwd ?? null,
          note: "Project-b is bound correctly, but by a new DSH instance/Session; the original Chat Session's workspace context was not updated because that Session is no longer attached to a window.",
        },
      },
    };
    // Original Session probe after the operation for the new-window case: the old
    // Session is still live and still in project-a in the old window.
    if (windowBehavior === "new-window" && oldDsh && oldSessionId) {
      const oldHost = await hostStatus(oldDsh, oldSessionId);
      checks.add(
        "original Session is still live in project-a in the original window",
        oldHost?.status === 200 &&
          oldHost?.body?.live === true &&
          samePath(oldHost?.body?.cwd, projectA),
        oldHost?.body ?? null,
      );
    }
    if (windowBehavior === "new-window") {
      checks.add(
        "original Issue #17 goal (same Chat/Session follows the new Workspace) is not met by a new window",
        false,
        {
          reason:
            "VS Code opened a new window with a new Extension Host and a new DSH instance/Session; the original Chat/Session stays in the old window",
          oldSessionId,
          newSessionId,
          oldDshPid: initialInstance?.pid,
          newDshPid: newInstance?.pid,
        },
      );
    } else {
      result.goal = {
        note: "A reused-window reload restarted the renderer/Extension Host; see the afterReload evidence for DSH/Session continuity.",
      };
    }
    result.summary = checks.summary();
    slog(
      `T-J: completed checks passed=${result.summary.passed}/${result.summary.total} failed=${result.summary.failed.join(",") || "none"}`,
    );
  } catch (error) {
    result.fatalError = redactText(errorText(error));
    slog(`T-J: fatal error: ${errorText(error)}`);
    result.summary = checks.summary();
  } finally {
    try {
      if (client) {
        const finalRecords = readInstanceRecords(userDataDir);
        result.cleanup = await stopManagedInstances(client, [newWb, oldWb], finalRecords, slog);
      }
    } catch (error) {
      slog(`T-J: cleanup error: ${errorText(error)}`);
    }
    try {
      result.windowClose = await closeVscodeProcess();
    } catch (error) {
      slog(`T-J: close error: ${errorText(error)}`);
    }
    writeEvidence(tjEvidenceDir, result, logs, userDataDir, log);
    state.client = null;
    state.child = null;
    state.wb = null;
    state.dsh = null;
    state.userDataDir = null;
    state.extensionsDir = null;
  }
  return result;
}
function checkInitialChatSetup(result, dsh, wb, shellTargetId) {
  result.initialChat = {
    workbenchTargetId: wb.targetId,
    shellTargetId,
    dshTargetId: dsh.targetId,
    dshTitle: dsh.title,
  };
}
async function workbenchTargetIds(client) {
  return (await workbenchTargetInfos(client)).map((target) => target.targetId);
}
// ---------------------------------------------------------------------------
// Main.
// ---------------------------------------------------------------------------
async function main() {
  fs.mkdirSync(tfEvidenceDir, { recursive: true });
  fs.mkdirSync(tjEvidenceDir, { recursive: true });
  if (!fs.existsSync(extensionEntry)) {
    throw new Error("the extension is not built; run `pnpm run build:extension` first");
  }
  if (!fs.existsSync(codeExecutable)) {
    throw new Error("the VS Code executable was not found");
  }
  if (!fs.existsSync(dialogHelper)) {
    throw new Error("the native folder dialog helper was not found");
  }
  const codeVersion = probeCodeVersion();
  const facts = gitFacts();
  const environment = {
    repo: "odango-chan/skill-studio-next",
    pr: 18,
    branch: facts.branch,
    head: facts.head,
    baseSha: facts.base || null,
    workingTreeDirty: facts.dirty !== "",
    workingTreeStatusRecordedBeforeRun:
      facts.porcelain === "" ? [] : facts.porcelain.split(/\r?\n/u),
    vscodeVersion: codeVersion,
    extensionVersion: JSON.parse(fs.readFileSync(path.join(extensionPath, "package.json"), "utf8"))
      .version,
    node: process.version,
    platform: `${process.platform}-${process.arch}`,
    osRelease: os.release(),
    scenarioSelection,
    dshVersion: measuredDshVersion || null,
    dshLauncher: pinnedDshLauncher === "" ? null : pinnedDshLauncher,
    extensionTestMode: extensionVsixPath === "" ? "development-path" : "installed-vsix",
    extensionVsix:
      extensionVsixPath === ""
        ? null
        : {
            file: path.relative(root, extensionVsixPath).replaceAll("\\", "/"),
            sha256: sha256File(extensionVsixPath),
            entrySha256: extensionVsixEntrySha256 || null,
          },
    launch: {
      isolatedUserData: true,
      isolatedExtensions: true,
      nativeCommandPaletteAutomation: true,
      realDshWebUi: true,
      // T-J dialog automation is the only OS-level automation.
      tJNativeDialogAutomation: "Windows UI Automation + keyboard fallback",
    },
  };
  log(`F10 T-F/T-J acceptance starting; selection=${scenarioSelection} head=${facts.head}`);
  const results = {
    schema: 2,
    purpose:
      "F10 T-F (Select the DSH Active Workspace Root) and T-J (native VS Code File: Open Folder...) real-GUI acceptance. Product behavior is not modified.",
    startedAt: new Date().toISOString(),
    environment,
    scenarios: {},
  };
  try {
    if (scenarioSelection === "both" || scenarioSelection === "tf") {
      log("=== T-F: Select the DSH Active Workspace Root ===");
      results.scenarios = {
        ...results.scenarios,
        tf: await runTfScenario(environment),
      };
    }
    if (scenarioSelection === "both" || scenarioSelection === "tj") {
      log("=== T-J: native File: Open Folder... ===");
      results.scenarios = {
        ...results.scenarios,
        tj: await runTjScenario(environment),
      };
    }
  } finally {
    results.finishedAt = new Date().toISOString();
    results.elapsedMs = Date.now() - Date.parse(results.startedAt);
    results.runLog = "<see per-scenario run.log and evidence/f10-tftj-run.log>";
    fs.writeFileSync(
      path.join(evidenceRoot, "f10-tftj-run.log"),
      `${consoleLines.join("\n")}\n`,
      "utf8",
    );
    try {
      fs.writeFileSync(
        path.join(evidenceRoot, "f10-tftj-diagnostic.json"),
        `${JSON.stringify(redactDeep(results), null, 2)}\n`,
        "utf8",
      );
    } catch (error) {
      log(`top-level evidence write failed: ${errorText(error)}`);
    }
    // Best-effort temp cleanup; retained temp data is reported rather than hidden.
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
  const requested = [
    ...(scenarioSelection === "both" || scenarioSelection === "tf" ? ["tf"] : []),
    ...(scenarioSelection === "both" || scenarioSelection === "tj" ? ["tj"] : []),
  ];
  const failed = requested.some((scenario) => {
    const result = results.scenarios[scenario];
    return !result || Boolean(result.fatalError) || (result.summary?.failed?.length ?? 0) > 0;
  });
  if (failed) {
    process.exitCode = 1;
  }
  log("F10 T-F/T-J acceptance finished");
}
await main();

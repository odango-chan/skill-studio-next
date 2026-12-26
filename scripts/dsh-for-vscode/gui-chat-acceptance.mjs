/**
 * FD-C-01 / C2 GUI acceptance: real UI automation against a real VS Code window.
 *
 * This is the authoritative T01/T04 evidence layer for the DSH Chat. It does not
 * import the extension, does not call its test hooks and does not mock a chat: it
 * launches the downloaded VS Code Desktop, drives the *real* workbench through the
 * Chrome DevTools Protocol (keyboard automation for the Command Palette), reaches
 * the webview shell and the REAL DeepSeek Harness Web UI it frames, types a
 * message into the real DSH composer with real input events, submits it, and waits
 * for an actual Agent reply rendered in the DSH DOM.
 *
 * What it proves (each item becomes one evidence step):
 *
 *   GUI.03  the Chat is opened by a real user action (Ctrl+Shift+P + palette text)
 *   GUI.04  the Chat webview shell frames the loopback adapter URL, and the framed
 *           document is the real DSH Web UI (document title, model label, composer)
 *   GUI.05  a message is typed into the real DSH composer and submitted by Enter
 *   GUI.06  the real Agent reply is visible in the DSH DOM (`FD-C-01-C2-GUI-OK`)
 *   GUI.07  the Chat<->DSH transport used HTTP + WebSocket, loopback only
 *   GUI.08  optional: does the Agent run a trivial shell tool (honest BLOCKED if an
 *           approval prompt blocks it)
 *   GUI.11  A -> B VS Code workspace folder change syncs the same live Session;
 *           the DSH process and Chat history survive the Extension Host reload
 *   GUI.12  B -> C VS Code workspace folder change syncs the same live Session
 *   GUI.13  a DSH-native workingDirectory.set outside the bridge enters MANUAL;
 *           a later VS Code switch does not overwrite it
 *   GUI.14  Restore Follow re-syncs the latest workspace and the Agent reads it
 *   GUI.15  two visible VS Code windows keep independent DSH instances/bindings
 *
 * The model/credentials come from the user's own read-only configuration, wired by
 * the managed instance the extension starts; no credential is read or written here.
 *
 * Evidence: extensions/dsh-for-vscode/evidence/gui-chat.json
 * Run: `pnpm run build:extension && node scripts/dsh-for-vscode/gui-chat-acceptance.mjs`
 */

import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { collectEvidenceMeta, summarizeEvidenceStatuses } from "./evidence-meta.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const extensionPath = path.join(root, "extensions", "dsh-for-vscode");
const extensionEntry = path.join(extensionPath, "dist", "src", "extension.js");
const evidenceOverride = process.env.SSN_GUI_EVIDENCE?.trim() || "";
const evidencePath =
  evidenceOverride === ""
    ? path.join(extensionPath, "evidence", "gui-chat.json")
    : path.resolve(root, evidenceOverride);
const vscodeCachePath = path.join(os.tmpdir(), "skill-studio-next-vscode-cache");
const vscodeVersion = process.env.SSN_VSCODE_VERSION?.trim() || "1.150.0";
const explicitCodeExecutable = process.env.SSN_VSCODE_EXECUTABLE?.trim() || "";
const screenshotOverride = process.env.SSN_GUI_SCREENSHOT_DIR?.trim() || "";
const screenshotDir = screenshotOverride === "" ? null : path.resolve(root, screenshotOverride);
const tempPrefix = "ssn-c2-gui-";
let ownedTempRoot = null;
const pinnedLauncher = process.env.SSN_DSH_LAUNCHER ?? "";
/** Optional display-language and theme for the isolated VS Code user data. */
const vscodeLocale = process.env.SSN_GUI_VSCODE_LOCALE?.trim() || "";
const vscodeColorTheme = process.env.SSN_GUI_COLOR_THEME?.trim() || "";
/** Optional pre-provisioned extensions dir (for example a language pack). */
const explicitExtensionsDir = process.env.SSN_GUI_EXTENSIONS_DIR?.trim() || "";
/** Optional CA Mode home/locale probe for the CA foundation acceptance. */
const caProbe = process.env.SSN_GUI_CA_PROBE === "1";
/** Stop after the CA probe, keeping the rest of the matrix NOT_RUN. */
const caOnly = process.env.SSN_GUI_CA_ONLY === "1";
/** Optional deep CA-Hero probes against the real VS Code Webview (preset/draft/Session/Settings). */
const caHeroDeep = process.env.SSN_GUI_CA_HERO_DEEP === "1";
/** Stop after the new-Session/Session-switch probe so its extra live Session does not alter later steps. */
const caHeroDeepOnly = process.env.SSN_GUI_CA_HERO_DEEP_ONLY === "1";
/**
 * The managed instance record normally carries the probed DSH version. Some
 * launcher shapes cannot answer `--version`, so an acceptance runner that
 * measured the installed package can pass the exact version explicitly.
 */
const measuredDshVersion = process.env.SSN_DSH_VERSION?.trim() || null;

const replyToken = "FD-C-01-C2-GUI-OK";
const toolToken = "FD-C-01-TOOL-OK";
const replyPrompt = `Reply with exactly: ${replyToken}`;
const toolPrompt = `Run the shell command echo ${toolToken} and tell me its output.`;

const openChatCommand = "SKILL Studio: Open DSH Chat";
const stopInstanceCommand = "SKILL Studio: Stop the DSH Instance Started by This Extension";

const composerSelector = '[data-composer-input="true"]';
const sendButtonSelector = '[aria-label="Send message"]';

const replyTimeoutMs = 180_000;
const toolTimeoutMs = 90_000;

/** Every acceptance item, in reporting order. */
const STEP_DEFINITIONS = [
  { id: "GUI.00", name: "the built extension entry point is present", required: true },
  {
    id: "GUI.01",
    name: `the real VS Code ${vscodeVersion} executable is located`,
    required: true,
  },
  {
    id: "GUI.02",
    name: "a real VS Code Desktop window runs the extension under development, CDP attached",
    required: true,
  },
  {
    id: "GUI.03",
    name: "DSH Chat is opened by real keyboard automation (Command Palette)",
    required: true,
  },
  {
    id: "GUI.04",
    name: "the Chat Webview shell frames the REAL DSH Web UI from the loopback adapter",
    required: true,
  },
  {
    id: "GUI.16",
    name: "CA Mode entry contribution and managed locale follow are visible in the real VS Code host",
    required: false,
  },
  {
    id: "GUI.17",
    name: "the official headline layer preserves the native shell and composer state across CA/Standard preset switches",
    required: false,
  },
  {
    id: "GUI.18",
    name: "a new Session and Session switching keep the official CA headline scoped to the CA blank home",
    required: false,
  },
  {
    id: "GUI.19",
    name: "the CA Hero follows the DSH Chinese locale and the real narrow VS Code Webview viewport without layout loss",
    required: false,
  },
  {
    id: "GUI.05",
    name: "a message is typed into the REAL DSH composer and submitted with a real key event",
    required: true,
  },
  { id: "GUI.06", name: "the REAL Agent reply is rendered in the DSH UI", required: true },
  {
    id: "GUI.07",
    name: "the Chat<->DSH transport is HTTP + WebSocket, loopback only",
    required: true,
  },
  { id: "GUI.08", name: "optional: the Agent runs a trivial tool command", required: false },
  {
    id: "GUI.11",
    name: "A -> B folder change syncs the live Session without restarting DSH; Chat history is preserved",
    required: true,
  },
  {
    id: "GUI.12",
    name: "B -> C folder change syncs the live Session without restarting DSH; Chat history is preserved",
    required: true,
  },
  {
    id: "GUI.13",
    name: "a DSH-native workingDirectory.set outside the bridge enters MANUAL and a VS Code switch does not overwrite it",
    required: true,
  },
  {
    id: "GUI.14",
    name: "MANUAL survives a VS Code switch; Restore Follow syncs the latest workspace",
    required: true,
  },
  {
    id: "GUI.15",
    name: "two visible VS Code windows keep independent DSH instances and workspace bindings",
    required: true,
  },
  {
    id: "GUI.09",
    name: "cleanup: managed instance stopped, window closed, temp data removed",
    required: false,
  },
  { id: "GUI.10", name: "the evidence contains no credential material", required: true },
];

const stepById = new Map(STEP_DEFINITIONS.map((definition) => [definition.id, definition]));
const results = new Map();
const startedAt = Date.now();

// ---------------------------------------------------------------------------
// Redaction: the evidence file must never contain a credential or user path.
// ---------------------------------------------------------------------------

const home = os.homedir();
const tempRootPath = os.tmpdir();

function redactText(value) {
  if (typeof value !== "string") return value;
  let text = value;
  text = text.split(extensionPath).join("<extension>").split(root).join("<repo>");
  // Long/short Windows temp forms before the home split, so a managed instance's
  // DSH_HOME becomes `<temp>\...` instead of a partially redacted home path.
  text = text.replace(/[A-Za-z]:[\\/](?:[^\\/"\s]+[\\/])*?AppData[\\/]Local[\\/]Temp/gu, "<temp>");
  text = text.split(tempRootPath).join("<temp>");
  text = text.split(home).join("<user-home>");
  text = text.replace(/[A-Za-z]:[\\/]Users[\\/][^\\/"\s]+/gu, "<user-home>");
  text = text.replace(/([?&]__adapter=)[^&\s"']+/gu, "$1<redacted>");
  text = text.replace(/([?&](?:token|secret|apikey|api_key)=)[^&\s"']+/giu, "$1<redacted>");
  text = text.replace(/dsh-auth-[A-Za-z0-9._-]+/gu, "dsh-auth-<redacted>");
  return text;
}

const secretKeyPattern = /cookie|secret|token|credential|authorization|password|apikey/iu;
/** Keys that carry the non-sensitive acceptance token on purpose. */
const safeTokenKeys = new Set(["expectedToken", "exactTokenMatch", "toolToken"]);

function redactDeep(value, key = "") {
  if (secretKeyPattern.test(key) && !safeTokenKeys.has(key)) return "<redacted>";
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

/** Problems that would mean the evidence itself leaks a credential. */
function findCredentialLeaks(text) {
  const leaks = [];
  if (/([?&]__adapter=)(?!<redacted>)[^&\s"]+/u.test(text)) leaks.push("adapter-secret");
  if (/([?&](?:token|secret)=)(?!<redacted>)[^&\s"']+/iu.test(text)) leaks.push("launch-token");
  if (/dsh-auth-(?!<redacted>)/u.test(text)) leaks.push("session-cookie");
  if (text.includes(home)) leaks.push("user-home-path");
  if (/[A-Za-z]:[\\/]Users[\\/](?!<user-home>)/u.test(text)) leaks.push("user-home-path");
  if (text.includes(root)) leaks.push("repo-path");
  if (/"(?:cookie|password|launchToken|authorization)"\s*:/iu.test(text))
    leaks.push("secret-field");
  return leaks;
}

// ---------------------------------------------------------------------------
// Small utilities.
// ---------------------------------------------------------------------------

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function errorText(error) {
  return redactText(error instanceof Error ? error.message : String(error));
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

function runProcess(command, args, options = {}) {
  return spawnSync(command, args, {
    windowsHide: true,
    timeout: options.timeoutMs ?? 30_000,
    encoding: "utf8",
    ...options,
  });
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
  runProcess("taskkill", ["/pid", String(pid), "/T", "/F"], { timeoutMs: 15_000 });
  return true;
}

function findCodeExecutable(directory, version) {
  const stack = [directory];
  while (stack.length > 0) {
    const current = stack.pop();
    let entries = [];
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) stack.push(full);
      else if (entry.name === "Code.exe") {
        // A versioned archive directory must match the requested version; an
        // older cached 1.150.0 build must never be reported as a 1.151.1 run.
        if (current.includes(version)) return full;
      }
    }
  }
  return null;
}

async function getFreePort() {
  return await new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = address && typeof address === "object" ? address.port : 0;
      server.close(() => resolve(port));
    });
  });
}

// ---------------------------------------------------------------------------
// Minimal CDP client: browser-level WebSocket + flattened sessions.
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

/** Keep only the facts the acceptance needs; never keep payloads or headers. */
function sanitizeNetworkEvent(method, params) {
  if (!params || typeof params !== "object") return {};
  switch (method) {
    case "Network.webSocketCreated":
      return { url: params.url };
    case "Network.webSocketWillSendHandshakeRequest":
      return { url: params.request?.url };
    case "Network.webSocketHandshakeResponseReceived":
      return { status: params.response?.status };
    case "Network.webSocketFrameSent":
    case "Network.webSocketFrameReceived":
      return {
        opcode: params.response?.opcode,
        payloadLength:
          typeof params.response?.payloadData === "string" ? params.response.payloadData.length : 0,
      };
    case "Network.webSocketClosed":
      return {};
    case "Network.responseReceived":
      return params.response
        ? {
            url: params.response.url,
            status: params.response.status,
            mimeType: params.response.mimeType,
            resourceType: params.type,
          }
        : {};
    case "Network.requestWillBeSent":
      return { url: params.request?.url, resourceType: params.type };
    case "Network.loadingFailed":
      return { errorText: params.errorText };
    default:
      return {};
  }
}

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
      if (interestingNetworkEvent.has(message.method)) {
        if (this.events.length < 20_000) {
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
      `Runtime.evaluate failed: ${JSON.stringify(result.exceptionDetails).slice(0, 400)}`,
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

// ---------------------------------------------------------------------------
// DOM expressions used by the acceptance.
// ---------------------------------------------------------------------------

const paletteVisibleExpression = `(() => {
  const widget = document.querySelector(".quick-input-widget");
  return Boolean(widget) && widget.offsetParent !== null;
})()`;

const paletteRowsExpression = `(() => {
  const rows = [...document.querySelectorAll(".quick-input-list .monaco-list-row")];
  return rows.slice(0, 8).map((row) => (row.innerText || "").replace(/\\s+/g, " ").trim().slice(0, 160));
})()`;

const composerExistsExpression = `Boolean(document.querySelector(${JSON.stringify(composerSelector)}))`;

const composerTextExpression = `(() => {
  const input = document.querySelector(${JSON.stringify(composerSelector)});
  return input ? input.innerText : "";
})()`;

const composerFocusedExpression = `(() => {
  const active = document.activeElement;
  return Boolean(active) && active.getAttribute && active.getAttribute("data-composer-input") === "true";
})()`;

const dshIdentityExpression = `(() => {
  const model = document.querySelector('[aria-label^="Select model"]');
  const workspace = document.querySelector('[aria-label="Choose workspace"]');
  const preset = document.querySelector('[aria-label="Choose workspace"]')
    ? null
    : document.querySelector('[class*="seat"]');
  return {
    title: document.title,
    url: location.href,
    composerPresent: Boolean(document.querySelector(${JSON.stringify(composerSelector)})),
    modelLabel: model ? model.getAttribute("aria-label") : null,
    workspaceLabel: workspace ? (workspace.innerText || "").trim() : null,
    presetLabel: preset ? (preset.innerText || "").trim().slice(0, 80) : null,
    bodyTail: document.body ? document.body.innerText.slice(-600) : "",
  };
})()`;

/**
 * Find an assistant message that renders a token outside the user bubble.
 *
 * The primary evidence is the assistant markdown renderer; the text-node fallback
 * keeps the assertion honest for tool cards or step renderers that do not use it.
 * A token echoed inside the user bubble or the chat chrome (sidebar/crumb/input)
 * never counts as an Agent reply.
 */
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
    // Fallback: any text node holding the token, outside the user bubble/chrome.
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

function toolOutcomeExpression(token) {
  return `(() => {
    const token = ${JSON.stringify(token)};
    const userBubble = '[class*="userRow"], [class*="userStack"], [data-role="user"]';
    const chrome = 'nav, [class*="GAkraW"], [class*="an3WzG_crumb"], [class*="crumb"], [contenteditable="true"], textarea';
    const matches = [];
    for (const element of document.querySelectorAll('[class*="markdown"], [class*="tool"], [class*="Tool"], [data-tool]')) {
      if (element.closest(userBubble) || element.closest(chrome)) continue;
      const text = (element.innerText || "").trim();
      if (text.includes(token)) matches.push(text.slice(0, 1200));
    }
    const approval = [];
    for (const element of document.querySelectorAll('button, [role="button"], [class*="approval"], [class*="Approval"]')) {
      const label = ((element.innerText || "") + " " + (element.getAttribute("aria-label") || "")).trim();
      if (/^(allow|approve|allow once|run|deny)/iu.test(label)) approval.push(label.slice(0, 80));
    }
    const body = document.body ? document.body.innerText : "";
    if (/approval required|needs? approval|requires approval|permission to run|waiting for approval/iu.test(body)) {
      approval.push("body:approval-required");
    }
    return {
      found: matches.length > 0,
      matches: matches.slice(0, 3),
      approvalHints: [...new Set(approval)].slice(0, 6),
      bodyTail: body.slice(-1200),
    };
  })()`;
}

// ---------------------------------------------------------------------------
// Evidence steps.
// ---------------------------------------------------------------------------

function recordStep(id, status, detail = null, error = null, ms = null) {
  const definition = stepById.get(id);
  const entry = {
    id,
    name: definition ? definition.name : id,
    required: definition ? definition.required : true,
    status,
  };
  if (ms !== null) entry.ms = ms;
  if (detail !== null && detail !== undefined) entry.detail = redactDeep(detail);
  if (error !== null && error !== undefined) entry.error = redactText(error);
  results.set(id, entry);
  const suffix = entry.error ? `: ${entry.error}` : "";
  console.log(`${status}  ${id} ${entry.name}${suffix}`);
  if (entry.detail && status === "PASS") {
    console.log(`        ${redactText(JSON.stringify(entry.detail)).slice(0, 400)}`);
  }
}

async function runStep(id, fn) {
  const startedStepAt = Date.now();
  try {
    const detail = await fn();
    recordStep(id, "PASS", detail ?? null, null, Date.now() - startedStepAt);
    return { ok: true, detail };
  } catch (error) {
    recordStep(id, "FAIL", null, errorText(error), Date.now() - startedStepAt);
    return { ok: false, error: errorText(error) };
  }
}

function assertCondition(condition, message) {
  if (!condition) throw new Error(message);
}

// ---------------------------------------------------------------------------
// VS Code launch and workbench attach.
// ---------------------------------------------------------------------------

const state = {
  client: null,
  child: null,
  pageSession: null,
  shellTargetUrl: null,
  dsh: null,
  tempRoot: null,
  workspace: null,
  userDataDir: null,
  extensionsDir: null,
  browserFacts: null,
  instanceRecord: null,
  workspaceB: null,
  workspaceC: null,
  secondWindow: null,
  aborted: false,
};

async function locateCodeExecutable() {
  if (explicitCodeExecutable !== "") {
    return { path: explicitCodeExecutable, source: "env" };
  }
  const found = findCodeExecutable(vscodeCachePath, vscodeVersion);
  if (found) return { path: found, source: "download-cache" };
  // Fall back to the same helper the Extension Host script uses; only if the
  // cached archive is missing. @vscode/test-electron is already a devDependency.
  const testElectron = await import("@vscode/test-electron");
  const executable = await testElectron.downloadAndUnzipVSCode({
    version: vscodeVersion,
    cachePath: vscodeCachePath,
  });
  return { path: executable, source: "downloaded" };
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
  assertCondition(target, "no VS Code workbench page target appeared over CDP");
  const attached = await client.send("Target.attachToTarget", {
    targetId: target.targetId,
    flatten: true,
  });
  const pageSession = attached.sessionId;
  await client.send("Runtime.enable", {}, pageSession);
  await client.send("Page.enable", {}, pageSession);
  await client.send("Network.enable", {}, pageSession);
  // Auto-attach child frames (webviews) to the workbench page so target churn is
  // observable; the DSH document itself is attached explicitly below.
  await client.send(
    "Target.setAutoAttach",
    { autoAttach: true, waitForDebuggerOnStart: false, flatten: true },
    pageSession,
  );
  const ready = await waitFor(
    async () => {
      const value = await evaluate(
        client,
        pageSession,
        `Boolean(document.querySelector(".monaco-workbench")) && document.readyState === "complete"`,
      );
      return value === true;
    },
    120_000,
    500,
  );
  assertCondition(ready, "the VS Code workbench did not finish loading");
  await delay(2500);
  const title = await evaluate(client, pageSession, "document.title");
  return { pageSession, targetUrl: target.url, title };
}

async function runCommandFromPalette(client, pageSession, commandTitle, options = {}) {
  let paletteOpen = false;
  for (let attempt = 0; attempt < 3 && !paletteOpen; attempt += 1) {
    // The window can briefly lose focus while VS Code reloads the Extension
    // Host after a workspace-folder change; bring the real workbench forward.
    try {
      await client.send("Page.bringToFront", {}, pageSession);
    } catch {
      // the page may be settling; the click below still targets it
    }
    // Move DOM focus out of any webview/iframe into the workbench editor first.
    await clickAt(client, pageSession, 600, 300);
    await delay(300 + attempt * 500);
    await pressKey(client, pageSession, {
      key: "P",
      code: "KeyP",
      virtualKeyCode: 80,
      modifiers: 10,
    });
    paletteOpen = await waitFor(
      async () => await evaluate(client, pageSession, paletteVisibleExpression),
      15_000,
      300,
    );
  }
  assertCondition(paletteOpen === true, "the Command Palette did not open from Ctrl+Shift+P");
  await client.send("Input.insertText", { text: commandTitle }, pageSession);
  const rows = await waitFor(
    async () => {
      const value = await evaluate(client, pageSession, paletteRowsExpression);
      return Array.isArray(value) && value.length > 0 ? value : null;
    },
    15_000,
    300,
  );
  assertCondition(rows, `the Command Palette showed no result for "${commandTitle}"`);
  if (
    typeof options.requiredText === "string" &&
    !rows.some((row) => row.includes(options.requiredText))
  ) {
    // The extension's static command contributions may still be loading on a
    // slow machine. Close the palette without executing an unrelated fuzzy match.
    await pressKey(client, pageSession, { key: "Escape", code: "Escape", virtualKeyCode: 27 });
    return rows;
  }
  await pressKey(client, pageSession, {
    key: "Enter",
    code: "Enter",
    virtualKeyCode: 13,
  });
  return rows;
}

function isDshTarget(target) {
  return (
    target.type === "iframe" && /^http:\/\/127\.0\.0\.1:\d+\/dsh-[a-z0-9-]+\//u.test(target.url)
  );
}

async function waitForShellTarget(client, timeoutMs) {
  return await waitFor(
    async () => {
      const targets = (await client.send("Target.getTargets")).targetInfos;
      return (
        targets.find(
          (entry) => entry.type === "iframe" && entry.url.startsWith("vscode-webview://"),
        ) ?? null
      );
    },
    timeoutMs,
    500,
  );
}

/**
 * Attach to the REAL DSH document target.
 *
 * The shell re-renders once the extension finishes connecting, which replaces the
 * framed document (and its CDP target). Wait for a target, attach, and prove the
 * session works; retry against a newer target when the old one is gone.
 */
async function attachDshDocument(client, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  let lastError = null;
  while (Date.now() < deadline) {
    const targets = (await client.send("Target.getTargets")).targetInfos.filter(isDshTarget);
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
      await client.send("Network.enable", {}, sessionId);
      const title = await evaluate(client, sessionId, "document.title");
      // Let the shell settle: if a newer DSH target replaced this one, re-attach.
      await delay(1200);
      const newest = (await client.send("Target.getTargets")).targetInfos.filter(isDshTarget).pop();
      if (newest && newest.targetId !== target.targetId) {
        await delay(500);
        continue;
      }
      return { sessionId, targetUrl: target.url, title };
    } catch (error) {
      lastError = error;
      await delay(400);
    }
  }
  throw new Error(
    `could not attach to a stable real DSH document target: ${lastError ? String(lastError) : "timeout"}`,
  );
}

/** A DSH document handle whose evaluate() re-attaches after target churn. */
function createDshHandle(client, initial) {
  const handle = {
    sessionId: initial.sessionId,
    targetUrl: initial.targetUrl,
    title: initial.title,
    async eval(expression) {
      try {
        return await evaluate(client, handle.sessionId, expression);
      } catch {
        const next = await attachDshDocument(client, 60_000);
        handle.sessionId = next.sessionId;
        handle.targetUrl = next.targetUrl;
        handle.title = next.title;
        return await evaluate(client, handle.sessionId, expression);
      }
    },
  };
  return handle;
}

function adapterFacts(dsh) {
  const parsed = new URL(dsh.targetUrl);
  const prefix = parsed.pathname.replace(/\/$/u, "");
  return {
    origin: parsed.origin,
    prefix,
    statusUrl: `${parsed.origin}${prefix}/__status`,
    documentPath: `${prefix}/`,
  };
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

function vscodeCliEnvironment() {
  const environment = { ...process.env };
  // Electron treats Code.exe as Node when this is inherited, which prevents the
  // CLI from reaching the already-running window.
  delete environment.ELECTRON_RUN_AS_NODE;
  return environment;
}

function addWorkspaceFolder(folder) {
  const result = spawnSync(
    state.codeExecutable,
    ["--user-data-dir", state.userDataDir, "--add", folder],
    {
      env: vscodeCliEnvironment(),
      encoding: "utf8",
      timeout: 30_000,
      windowsHide: true,
    },
  );
  return {
    status: result.status,
    error: result.error ? errorText(result.error) : null,
    stderr: result.stderr ? redactText(result.stderr).slice(-500) : "",
  };
}

async function bridgeState(dsh = state.dsh, adapter = state.adapter) {
  const statePath = `${adapter.prefix}/__skill-studio/workspace-state`;
  return await dsh.eval(`fetch(${JSON.stringify(statePath)}).then((response) => response.json())`);
}

async function nativeWorkingDirectory(targetPath) {
  const pathName = `${state.adapter.prefix}/__skill-studio/ca/acceptance/native-working-directory`;
  return await state.dsh.eval(
    `fetch(${JSON.stringify(pathName)}, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: ${JSON.stringify(JSON.stringify({ path: targetPath }))},
    }).then(async (response) => ({ status: response.status, body: await response.json() }))`,
  );
}

async function waitForBridgeState(predicate, timeoutMs = 30_000, label = "workspace state") {
  return await waitFor(
    async () => {
      const current = await bridgeState();
      return predicate(current) ? current : null;
    },
    timeoutMs,
    500,
  ).then((value) => {
    if (value === null)
      throw new Error(`${label} did not reach the expected state in ${timeoutMs} ms`);
    return value;
  });
}

/**
 * Read the Session id the CA-mode runtime reports in its Host status requests.
 *
 * The DSH page itself does not expose a Session id to DOM automation, but its
 * bridge poll embeds the current id in the Host status URL. Reading that URL
 * from CDP network facts compares the real live Session before and after a
 * VS Code workspace switch without adding any product diagnostic endpoint.
 */
function observedWorkspaceSessionIds(client, sinceIndex = 0) {
  const ids = [];
  const seen = new Set();
  for (let index = sinceIndex; index < client.events.length; index += 1) {
    const event = client.events[index];
    if (event.method !== "Network.requestWillBeSent") continue;
    const url = event.params?.url;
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

async function waitForObservedWorkspaceSession(client, sinceIndex, timeoutMs = 20_000) {
  return await waitFor(
    () => {
      const ids = observedWorkspaceSessionIds(client, sinceIndex);
      return ids.length > 0 ? ids[ids.length - 1] : null;
    },
    timeoutMs,
    250,
  );
}

async function waitForInteractiveDsh(timeoutMs = 30_000) {
  return await waitFor(
    async () => {
      try {
        const interactive = await state.dsh.eval(
          `Boolean(document.querySelector(${JSON.stringify(composerSelector)})) && document.readyState === "complete"`,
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

async function captureScreenshot(client, sessionId, fileName) {
  if (screenshotDir === null) return null;
  fs.mkdirSync(screenshotDir, { recursive: true });
  try {
    await client.send("Page.enable", {}, sessionId);
  } catch {
    // Page may already be enabled for this target.
  }
  const shot = await client.send(
    "Page.captureScreenshot",
    { format: "png", fromSurface: true },
    sessionId,
  );
  if (typeof shot?.data !== "string" || shot.data === "") return null;
  const target = path.join(screenshotDir, fileName);
  fs.writeFileSync(target, Buffer.from(shot.data, "base64"));
  return {
    path: path.relative(root, target).replaceAll("\\", "/"),
    bytes: fs.statSync(target).size,
  };
}

async function captureDshScreenshot(fileName) {
  if (screenshotDir === null || state.dsh === null) return null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      return await captureScreenshot(state.client, state.dsh.sessionId, fileName);
    } catch {
      if (attempt === 0) await state.dsh.eval("true").catch(() => undefined);
    }
  }
  return null;
}

async function removeWorkspaceFolder(label) {
  const paletteRows = await runCommandFromPalette(
    state.client,
    state.pageSession,
    "Remove Folder from Workspace",
  );
  assertCondition(
    paletteRows.some((row) => row.includes("Remove Folder from Workspace")),
    "the Command Palette row was not the Remove Folder command",
  );
  const quickPickReady = await waitFor(
    async () => {
      const value = await evaluate(
        state.client,
        state.pageSession,
        `(() => {
          const widget = document.querySelector(".quick-input-widget");
          if (!widget || getComputedStyle(widget).display === "none") return null;
          const input = widget.querySelector("input");
          if (!input || !String(input.placeholder || "").toLowerCase().includes("workspace folder")) {
            return null;
          }
          const rows = [...widget.querySelectorAll(".monaco-list-row")].map(
            (row) => row.textContent || "",
          );
          return rows.length > 0 ? { rows } : null;
        })()`,
      );
      return value;
    },
    15_000,
    300,
  );
  assertCondition(quickPickReady, "the Remove Folder quick pick did not open");
  const focused = await waitFor(
    async () =>
      (await evaluate(
        state.client,
        state.pageSession,
        `(() => {
          const input = document.querySelector(".quick-input-widget input");
          if (!input) return false;
          input.focus();
          return document.activeElement === input;
        })()`,
      )) === true,
    5_000,
    200,
  );
  assertCondition(focused, "the Remove Folder quick pick input did not take focus");
  await state.client.send("Input.insertText", { text: label }, state.pageSession);
  const filtered = await waitFor(
    async () => {
      const value = await evaluate(
        state.client,
        state.pageSession,
        `(() => {
          const rows = [...document.querySelectorAll(".quick-input-widget .monaco-list-row")].map(
            (row) => row.textContent || "",
          );
          return rows.some((row) => row.includes(${JSON.stringify(label)})) ? rows : null;
        })()`,
      );
      return value;
    },
    10_000,
    250,
  );
  assertCondition(filtered, `no workspace folder named ${label} appeared in the quick pick`);
  await pressKey(state.client, state.pageSession, {
    key: "Enter",
    code: "Enter",
    virtualKeyCode: 13,
  });
  await waitFor(
    async () =>
      (await evaluate(
        state.client,
        state.pageSession,
        `(() => {
          const widget = document.querySelector(".quick-input-widget");
          return !widget || getComputedStyle(widget).display === "none";
        })()`,
      )) === true,
    5_000,
    200,
  );
  await delay(800);
}

async function ensureDshChat() {
  let lastError = null;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const targets = (await state.client.send("Target.getTargets")).targetInfos;
      if (!targets.some(isDshTarget)) {
        await runCommandFromPalette(state.client, state.pageSession, openChatCommand);
      }
      const shell = await waitForShellTarget(state.client, 30_000);
      assertCondition(shell, "the Chat webview shell did not resolve");
      const attached = await attachDshDocument(state.client, 60_000);
      state.dsh = createDshHandle(state.client, attached);
      state.adapter = adapterFacts(state.dsh);
      return state.dsh;
    } catch (error) {
      lastError = error;
      await delay(2_000);
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

async function askAgentForToken(prompt, token) {
  await sendChatMessage(state.dsh, prompt);
  const reply = await waitForAssistantReply(state.dsh, token, replyTimeoutMs, true);
  assertCondition(reply && reply.found === true, `the Agent did not return ${token}`);
  return reply;
}

/** Read the extension's own instance record (no credential) for cleanup facts. */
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
      authority: record.authority,
      dshHome: record.dshHome,
      instanceDirectory: record.instanceDirectory,
      dshVersion: record.dshVersion ?? null,
      workspaceCwd: record.workspaceCwd ?? null,
      workspaceCwdSource: record.workspaceCwdSource ?? null,
    };
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Real chat interaction inside the DSH DOM.
// ---------------------------------------------------------------------------

async function typeIntoComposer(dsh, text) {
  let typed = false;
  for (let attempt = 0; attempt < 3 && !typed; attempt += 1) {
    await clickSelector(state.client, dsh.sessionId, composerSelector);
    await delay(250);
    const focused = await dsh.eval(composerFocusedExpression);
    if (!focused) continue;
    await state.client.send("Input.insertText", { text }, dsh.sessionId);
    typed = await waitFor(
      async () => {
        const current = await dsh.eval(composerTextExpression);
        return typeof current === "string" && current.includes(text);
      },
      5_000,
      200,
    );
  }
  assertCondition(typed, "the message text did not reach the real DSH composer");
}

async function sendChatMessage(dsh, text) {
  const composerReady = await waitFor(
    async () => await dsh.eval(composerExistsExpression),
    90_000,
    500,
  );
  assertCondition(composerReady === true, "the real DSH composer did not appear");
  await delay(800);
  await typeIntoComposer(dsh, text);
  // Enter submits in the DSH composer; Shift+Enter would insert a newline.
  await pressKey(state.client, dsh.sessionId, {
    key: "Enter",
    code: "Enter",
    virtualKeyCode: 13,
  });
  let submitted = await waitFor(
    async () => {
      const value = await dsh.eval(`(() => {
        const input = document.querySelector(${JSON.stringify(composerSelector)});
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
    const clicked = await clickSelector(state.client, dsh.sessionId, sendButtonSelector);
    assertCondition(clicked, "could not submit the message with Enter or the Send button");
    submitted = await waitFor(
      async () => {
        const value = await dsh.eval(`(() => {
          const input = document.querySelector(${JSON.stringify(composerSelector)});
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
  const replyStartedAt = Date.now();
  let last = null;
  let nextProgressAt = replyStartedAt + 10_000;
  while (Date.now() < deadline) {
    last = await dsh.eval(expression);
    if (last && last.found === true) return last;
    if (Date.now() >= nextProgressAt) {
      nextProgressAt = Date.now() + 10_000;
      const seconds = Math.round((Date.now() - replyStartedAt) / 1000);
      console.log(
        `        GUI.06 waiting ${seconds}s (working=${last?.working ? "yes" : "no"} ` +
          `completed=${last?.completed ? "yes" : "no"} ` +
          `tokenOccurrences=${last ? last.tokenOccurrences : "?"} ` +
          `markers=${last ? last.markerCount : "?"} bodyLength=${last ? last.bodyLength : "?"})`,
      );
    }
    await delay(500);
  }
  return { found: false, exact: false, matches: [], diagnostics: last };
}

async function runToolCall(dsh) {
  await sendChatMessage(dsh, toolPrompt);
  const expression = toolOutcomeExpression(toolToken);
  const deadline = Date.now() + toolTimeoutMs;
  let last = null;
  let approvalHints = [];
  while (Date.now() < deadline) {
    last = await dsh.eval(expression);
    if (last && Array.isArray(last.approvalHints) && last.approvalHints.length > 0) {
      approvalHints = last.approvalHints;
    }
    if (last && last.found === true) {
      return { status: "PASS", detail: { matches: last.matches, bodyTail: last.bodyTail } };
    }
    await delay(1000);
  }
  if (approvalHints.length > 0) {
    return {
      status: "BLOCKED",
      detail: {
        reason: "the Agent asked for tool/permission approval that this script must not click",
        approvalHints,
        bodyTail: last ? last.bodyTail : "",
      },
    };
  }
  return {
    status: "NOT_RUN",
    detail: {
      reason: "no tool output or approval prompt was observed within the timeout",
      bodyTail: last ? last.bodyTail : "",
    },
  };
}

// ---------------------------------------------------------------------------
// Transport evidence.
// ---------------------------------------------------------------------------

function transportFacts(client, dsh, adapter) {
  const sessionId = dsh.sessionId;
  const events = client.events.filter((entry) => entry.sessionId === sessionId);
  const of = (method) => events.filter((entry) => entry.method === method);
  const responses = of("Network.responseReceived")
    .map((entry) => entry.params)
    .filter((entry) => typeof entry.url === "string");
  const adapterResponses = responses.filter((entry) => entry.url.startsWith(adapter.origin));
  const statuses = {};
  for (const entry of adapterResponses) {
    statuses[entry.status] = (statuses[entry.status] ?? 0) + 1;
  }
  const apiResponses = adapterResponses.filter((entry) =>
    new URL(entry.url).pathname.startsWith(`${adapter.prefix}/api/`),
  );
  const documentResponses = adapterResponses.filter((entry) => entry.resourceType === "Document");
  const eventStreams = adapterResponses.filter((entry) => entry.resourceType === "EventSource");
  const samples = adapterResponses.slice(0, 8).map((entry) => ({
    status: entry.status,
    resourceType: entry.resourceType,
    mimeType: entry.mimeType,
    path: new URL(entry.url).pathname.replace(adapter.prefix, "<adapter-prefix>"),
  }));
  const wsCreated = of("Network.webSocketCreated");
  const framesSent = of("Network.webSocketFrameSent").length;
  const framesReceived = of("Network.webSocketFrameReceived").length;
  const handshakes = of("Network.webSocketWillSendHandshakeRequest").length;
  return {
    sessionId,
    adapterOrigin: adapter.origin,
    adapterPrefix: "<adapter-prefix>",
    http: {
      responses: adapterResponses.length,
      statuses,
      apiResponses: apiResponses.length,
      documentResponses: documentResponses.length,
      eventStreams: eventStreams.length,
      samples,
    },
    webSocket: {
      created: wsCreated.length,
      handshakes,
      framesSent,
      framesReceived,
    },
  };
}

// ---------------------------------------------------------------------------
// Cleanup.
// ---------------------------------------------------------------------------

async function stopManagedInstance() {
  const detail = {};
  const recordBeforeStop = readInstanceRecord(state.userDataDir);
  if (recordBeforeStop) {
    detail.instanceId = recordBeforeStop.instanceId;
    detail.servicePid = recordBeforeStop.pid;
    detail.port = recordBeforeStop.port;
    detail.stateBeforeStop = recordBeforeStop.state;
  }
  // 1. Stop through the extension's own command, from the real Command Palette.
  if (state.client && state.pageSession) {
    try {
      await runCommandFromPalette(state.client, state.pageSession, stopInstanceCommand);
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
      if (stopped) detail.stopCommand = stopped;
      else detail.stopCommand = { recordGone: false, processGone: false };
    } catch (error) {
      detail.stopCommand = { error: errorText(error) };
    }
  } else {
    detail.stopCommand = { error: "no CDP session to run the stop command" };
  }
  // 2. Fallback: kill only the PET process this run's registry identified.
  const record = readInstanceRecord(state.userDataDir);
  const pids = [record?.pid, recordBeforeStop?.pid].filter(
    (pid) => Number.isInteger(pid) && pid > 0,
  );
  const killed = [];
  for (const pid of new Set(pids)) {
    if (!isProcessAlive(pid)) continue;
    killProcessTree(pid);
    killed.push(pid);
    await delay(1000);
  }
  if (killed.length > 0) {
    detail.fallbackKilledPids = killed;
    detail.processGoneAfterFallback = killed.every((pid) => !isProcessAlive(pid));
  }
  // 3. Prove the managed service is gone.
  const finalRecord = readInstanceRecord(state.userDataDir);
  detail.managedServiceGone = !finalRecord || !isProcessAlive(finalRecord.pid);
  return detail;
}

async function closeWindow() {
  const detail = {};
  if (state.client) {
    try {
      await Promise.race([state.client.send("Browser.close").catch(() => undefined), delay(5000)]);
    } catch {
      // the connection usually drops while the window closes
    }
    state.client.close();
  }
  if (state.child) {
    let exited = await waitFor(() => (state.child.exitCode !== null ? true : null), 12_000, 300);
    if (!exited) {
      killProcessTree(state.child.pid);
      exited = await waitFor(() => (state.child.exitCode !== null ? true : null), 10_000, 300);
      detail.forcedKill = true;
    }
    detail.windowExited = Boolean(exited);
  } else {
    detail.windowExited = true;
  }
  return detail;
}

function removeTempData() {
  if (process.env.SSN_GUI_KEEP_TEMP === "1") {
    return { removed: false, note: "kept because SSN_GUI_KEEP_TEMP=1" };
  }
  if (!state.tempRoot) return { removed: true, note: "no temp directory was created" };
  for (let attempt = 0; attempt < 4; attempt += 1) {
    // Fail closed: never recursively remove a caller-supplied or redirected path.
    try {
      const target = state.tempRoot;
      if (
        ownedTempRoot === null ||
        target !== ownedTempRoot.path ||
        !path.isAbsolute(target) ||
        path.dirname(target) !== ownedTempRoot.parent ||
        !path.basename(target).startsWith(tempPrefix) ||
        path.basename(target).length <= tempPrefix.length
      ) {
        return { removed: false, note: "cleanup refused: unowned temporary directory" };
      }
      const identity = fs.lstatSync(target);
      if (
        !identity.isDirectory() ||
        identity.isSymbolicLink() ||
        identity.dev !== ownedTempRoot.dev ||
        identity.ino !== ownedTempRoot.ino ||
        fs.realpathSync(target) !== target
      ) {
        return { removed: false, note: "cleanup refused: temporary directory identity changed" };
      }
    } catch {
      return { removed: false, note: "cleanup refused: cannot verify temporary directory" };
    }
    try {
      fs.rmSync(state.tempRoot, { recursive: true, force: true });
    } catch {
      // a detached reaper can briefly hold a file; retry
    }
    if (!fs.existsSync(state.tempRoot)) return { removed: true, attempts: attempt + 1 };
    spawnSync(process.execPath, ["-e", "setTimeout(() => {}, 500)"], { windowsHide: true });
  }
  return { removed: !fs.existsSync(state.tempRoot) };
}

async function runCleanupStep() {
  const detail = {};
  const startedCleanupAt = Date.now();
  try {
    Object.assign(detail, await stopManagedInstance());
    Object.assign(detail, await closeWindow());
    if (state.secondWindow) {
      const second = state.secondWindow;
      try {
        if (second.client) {
          await Promise.race([
            second.client.send("Browser.close").catch(() => undefined),
            delay(3_000),
          ]);
        }
      } catch {
        // the second window may already be gone
      }
      second.client?.close();
      if (second.child && second.child.exitCode === null) {
        const exited = await waitFor(
          () => (second.child.exitCode !== null ? true : null),
          8_000,
          250,
        );
        if (!exited) killProcessTree(second.child.pid);
      }
      detail.secondWindowClosed = true;
    }
    Object.assign(detail, removeTempData());
    const ok =
      detail.windowExited === true &&
      detail.removed === true &&
      detail.managedServiceGone !== false;
    recordStep("GUI.09", ok ? "PASS" : "BLOCKED", detail, null, Date.now() - startedCleanupAt);
  } catch (error) {
    recordStep("GUI.09", "FAIL", detail, errorText(error), Date.now() - startedCleanupAt);
  }
}

// ---------------------------------------------------------------------------
// Main acceptance run.
// ---------------------------------------------------------------------------

async function runAcceptance() {
  let heroDeepSessionStep = null;
  const builtStep = await runStep("GUI.00", async () => {
    assertCondition(
      fs.existsSync(extensionEntry),
      "the extension is not built; run `pnpm run build:extension` first",
    );
    return { entry: "<extension>/dist/src/extension.js" };
  });
  if (!builtStep.ok) return;

  const codeStep = await runStep("GUI.01", async () => {
    const located = await locateCodeExecutable();
    assertCondition(fs.existsSync(located.path), "the VS Code executable does not exist");
    state.codeExecutable = located.path;
    return {
      executable: redactText(located.path),
      source: located.source,
      version: vscodeVersion,
    };
  });
  if (!codeStep.ok) return;

  const launchStep = await runStep("GUI.02", async () => {
    const tempParent = fs.realpathSync(os.tmpdir());
    state.tempRoot = fs.mkdtempSync(path.join(tempParent, tempPrefix));
    const identity = fs.lstatSync(state.tempRoot);
    ownedTempRoot = {
      path: state.tempRoot,
      parent: tempParent,
      dev: identity.dev,
      ino: identity.ino,
    };
    state.workspace = path.join(state.tempRoot, "project-a");
    state.workspaceB = path.join(state.tempRoot, "project-b");
    state.workspaceC = path.join(state.tempRoot, "project-c");
    state.userDataDir = path.join(state.tempRoot, "user-data");
    state.extensionsDir =
      explicitExtensionsDir === ""
        ? path.join(state.tempRoot, "extensions")
        : path.resolve(explicitExtensionsDir);
    for (const folder of [state.workspace, state.workspaceB, state.workspaceC]) {
      fs.mkdirSync(folder, { recursive: true });
    }
    fs.writeFileSync(path.join(state.workspace, "marker.txt"), "PROJECT-A-MARKER\n", "utf8");
    fs.writeFileSync(path.join(state.workspaceB, "marker.txt"), "PROJECT-B-MARKER\n", "utf8");
    fs.writeFileSync(path.join(state.workspaceC, "marker.txt"), "PROJECT-C-MARKER\n", "utf8");
    // Optional pinned DSH launcher (verified baseline series) for this isolated
    // VS Code profile; otherwise the extension resolves the installed DSH.
    if (pinnedLauncher !== "" || vscodeLocale !== "" || vscodeColorTheme !== "") {
      const settingsDirectory = path.join(state.userDataDir, "User");
      fs.mkdirSync(settingsDirectory, { recursive: true });
      fs.writeFileSync(
        path.join(settingsDirectory, "settings.json"),
        JSON.stringify(
          {
            ...(pinnedLauncher === ""
              ? {}
              : {
                  "skillStudio.dshChat.autoStartCommand": pinnedLauncher,
                  "skillStudio.dshChat.autoStartTimeoutMs": 120000,
                }),
            ...(vscodeColorTheme === "" ? {} : { "workbench.colorTheme": vscodeColorTheme }),
          },
          null,
          2,
        ),
        "utf8",
      );
    }

    const port = await getFreePort();
    state.debugPort = port;
    const childEnvironment = { ...process.env };
    delete childEnvironment.ELECTRON_RUN_AS_NODE;
    childEnvironment.SSN_C3_ACCEPTANCE_NATIVE_CWD = "1";
    state.child = spawn(
      state.codeExecutable,
      [
        `--remote-debugging-port=${port}`,
        `--user-data-dir=${state.userDataDir}`,
        `--extensions-dir=${state.extensionsDir}`,
        `--extensionDevelopmentPath=${extensionPath}`,
        "--disable-workspace-trust",
        "--disable-updates",
        "--skip-welcome",
        "--skip-release-notes",
        "--no-sandbox",
        "--disable-gpu-sandbox",
        "--disable-gpu",
        ...(vscodeLocale === "" ? [] : [`--locale=${vscodeLocale}`]),
        state.workspace,
      ],
      { env: childEnvironment, stdio: "ignore", windowsHide: true },
    );
    assertCondition(state.child.pid, "the VS Code process did not start");

    const cdpVersion = await waitForCdpVersion(port, 90_000);
    assertCondition(cdpVersion, "the VS Code debugger endpoint did not come up");
    state.browserFacts = {
      browser: cdpVersion.Browser,
      userAgent: cdpVersion["User-Agent"],
    };
    state.client = await CdpClient.connect(cdpVersion.webSocketDebuggerUrl);
    const attached = await attachWorkbench(state.client);
    state.pageSession = attached.pageSession;
    return {
      debugPort: port,
      workbench: { title: attached.title, url: attached.targetUrl },
      browser: cdpVersion.Browser,
      electron: cdpVersion["User-Agent"],
    };
  });
  if (!launchStep.ok) return;

  const chatStep = await runStep("GUI.03", async () => {
    let rows = [];
    let attempts = 0;
    const deadline = Date.now() + 90_000;
    while (Date.now() < deadline) {
      attempts += 1;
      try {
        rows = await runCommandFromPalette(state.client, state.pageSession, openChatCommand, {
          requiredText: "Open DSH Chat",
        });
      } catch {
        rows = [];
      }
      if (rows.some((row) => row.includes("Open DSH Chat"))) break;
      await delay(1500);
    }
    assertCondition(
      rows.some((row) => row.includes("Open DSH Chat")),
      `the Command Palette did not offer "${openChatCommand}" after ${attempts} attempts`,
    );
    const shellTarget = await waitForShellTarget(state.client, 90_000);
    assertCondition(shellTarget, "the DSH Chat webview did not load after opening it");
    state.shellTargetUrl = shellTarget.url;
    return { paletteRows: rows, attempts, webviewTargetLoaded: true };
  });
  if (!chatStep.ok) return;

  const frameStep = await runStep("GUI.04", async () => {
    const attached = await attachDshDocument(state.client, 150_000);
    state.dsh = createDshHandle(state.client, attached);
    const adapter = adapterFacts(state.dsh);
    state.adapter = adapter;
    state.instanceRecord = readInstanceRecord(state.userDataDir);

    // The DSH React UI hydrates after the document load event; wait for the real
    // composer to render instead of racing hydration (observed slower when the
    // user's provider plugin is loaded).
    let identity = await state.dsh.eval(dshIdentityExpression);
    const composerDeadline = Date.now() + 45_000;
    while (identity?.composerPresent !== true && Date.now() < composerDeadline) {
      await delay(500);
      identity = await state.dsh.eval(dshIdentityExpression);
    }
    assertCondition(
      identity && identity.title === "DeepSeek Harness",
      `the framed document is not the DSH Web UI (title ${identity ? identity.title : "none"})`,
    );
    assertCondition(
      identity.composerPresent === true,
      "the real DSH composer is not present in the framed document",
    );
    const frameUrl = new URL(state.dsh.targetUrl);
    assertCondition(
      frameUrl.hostname === "127.0.0.1",
      `the DSH frame is not loopback (${frameUrl.hostname})`,
    );

    // Read the Chat shell's own iframe element: it must frame the loopback adapter.
    const shellFrame = await readShellFrameElement();
    if (shellFrame) {
      const src = new URL(shellFrame.src);
      assertCondition(src.hostname === "127.0.0.1", "the shell frames a non-loopback URL");
      assertCondition(
        src.pathname.startsWith(`${adapter.prefix}/`),
        "the shell frame URL does not point at the loopback adapter",
      );
    }

    return {
      shellWebviewTarget: state.shellTargetUrl,
      dshFrame: {
        title: identity.title,
        origin: frameUrl.origin,
        path: `${adapter.prefix}/`,
        adapterSecret: "<redacted>",
      },
      shellFrameElement: shellFrame
        ? { src: shellFrame.src, sandbox: shellFrame.sandbox }
        : { note: "shell iframe element was not readable over CDP" },
      dshModel: identity.modelLabel,
      dshWorkspace: identity.workspaceLabel,
      composerPresent: identity.composerPresent,
      instance: state.instanceRecord
        ? {
            instanceId: state.instanceRecord.instanceId,
            servicePid: state.instanceRecord.pid,
            port: state.instanceRecord.port,
            state: state.instanceRecord.state,
            dshHome: state.instanceRecord.dshHome,
            dshVersion: state.instanceRecord.dshVersion ?? measuredDshVersion,
            workspaceCwd: state.instanceRecord.workspaceCwd ?? null,
            workspaceCwdSource: state.instanceRecord.workspaceCwdSource ?? null,
          }
        : null,
    };
  });
  if (!frameStep.ok) return;

  if (caProbe) {
    await runStep("GUI.16", async () => {
      const expectedLocale = vscodeLocale.toLowerCase().startsWith("zh")
        ? "zh"
        : vscodeLocale === ""
          ? null
          : "en";
      let lastObserved = null;
      const observed = await waitFor(async () => {
        const value = await state.dsh.eval(`(async () => {
          const prefix = ${JSON.stringify(state.adapter?.prefix ?? "")};
          const state = await fetch(prefix + "/__skill-studio/locale-state", {
            headers: { accept: "application/json" },
          }).then((response) => response.json()).catch(() => null);
          const headlineSlot = document.querySelector('[data-slot="conversation.hero.headline"]');
          const caHeadline = document.querySelector('[data-skill-studio="ca-mode-headline"]');
          const previewBadge = [...document.querySelectorAll("span")].find((element) =>
            /^(Preview|预览)$/u.test((element.textContent || "").trim()),
          );
          const bodyText = document.body?.innerText || "";
          return {
            documentLang: document.documentElement.lang,
            bridgeLocale: state?.locale ?? null,
            bridgeVscodeLanguage: state?.vscodeLanguage ?? null,
            bridgeRevision: state?.revision ?? null,
            preset:
              document.querySelector(".cubgiG_seatLabel")?.textContent ??
              document.querySelector('button[class*="_seat"]')?.textContent?.trim() ??
              null,
            hasCaHome: Boolean(caHeadline),
            homeText: caHeadline?.innerText ?? "",
            headlineSlotCount: document.querySelectorAll('[data-slot="conversation.hero.headline"]').length,
            headlineSlotOwnedByCaMode:
              headlineSlot?.getAttribute("data-plugin") === "@skill-studio-next/ca-mode",
            previewBadgeText: previewBadge ? previewBadge.textContent.trim() : null,
            themeSource: document.documentElement.dataset.dsThemeSource ?? null,
            bodyBackground: getComputedStyle(document.body).backgroundColor,
            headlineColor: caHeadline ? getComputedStyle(caHeadline).color : null,
            nativeHeadlineStillVisible: /探索未至之境|Into the Unknown/u.test(bodyText),
            conversationHeaderPresent: Boolean(document.querySelector('[data-slot="conversation.header"]')),
            guideText: document.querySelector('[data-composer-placeholder="true"]')?.textContent ?? "",
            composerPresent: Boolean(document.querySelector('[data-composer-input="true"]')),
          };
        })()`);
        lastObserved = value;
        if (!value?.hasCaHome || value.bridgeLocale === null) return null;
        if (expectedLocale !== null && value.bridgeLocale !== expectedLocale) return null;
        if (value.bridgeLocale === "zh" && value.documentLang !== "zh-CN") return null;
        if (value.bridgeLocale === "en" && value.documentLang !== "en") return null;
        if (value.headlineSlotCount !== 1 || value.previewBadgeText === null) return null;
        return value;
      }, 30_000);
      assertCondition(
        observed,
        `the CA Mode home or managed locale bridge did not become observable: ${JSON.stringify(lastObserved)}`,
      );
      const expectedZh =
        observed.documentLang.toLowerCase().startsWith("zh") || observed.bridgeLocale === "zh";
      assertCondition(
        observed.headlineSlotOwnedByCaMode &&
          observed.homeText.includes(expectedZh ? "CA 模式" : "CA Mode"),
        `the official conversation.hero.headline layer did not render the CA title: ${JSON.stringify(observed)}`,
      );
      assertCondition(
        observed.homeText.includes(expectedZh ? "从意图到执行" : "From Intent to Execution"),
        `the official headline layer did not render the CA subtitle: ${JSON.stringify(observed)}`,
      );
      assertCondition(
        observed.previewBadgeText !== null && observed.nativeHeadlineStillVisible === false,
        `the native Preview badge or headline semantics regressed: ${JSON.stringify(observed)}`,
      );
      assertCondition(
        observed.conversationHeaderPresent && observed.composerPresent,
        `the native conversation header or composer is missing: ${JSON.stringify(observed)}`,
      );
      const dshScreenshot = await captureDshScreenshot("ca-home-dsh.png");
      const workbenchScreenshot = await captureScreenshot(
        state.client,
        state.pageSession,
        "ca-home-workbench.png",
      );
      return {
        ...observed,
        expectedLocale,
        expectedTitle: expectedZh ? "CA 模式" : "CA Mode",
        expectedSubtitle: expectedZh ? "从意图到执行" : "From Intent to Execution",
        screenshots: { dsh: dshScreenshot, workbench: workbenchScreenshot },
        note: "DSH official conversation.hero.headline HOC wraps only the standalone blank-home headline; the native preview badge, conversation header, Workspace controls and composer remain.",
      };
    });
  }
  if (caProbe && caHeroDeep) {
    const heroPreset = await runStep("GUI.17", async () => {
      const facts = async () =>
        await state.dsh.eval(`(() => {
          const slot = document.querySelector('[data-slot="conversation.hero.headline"]');
          const own = document.querySelector('[data-skill-studio="ca-mode-headline"]');
          const badge = [...document.querySelectorAll("span")].find((element) =>
            /^(Preview|预览|预览版)$/u.test((element.textContent || "").trim()),
          );
          const composer = document.querySelector('[data-composer-input="true"]');
          return {
            slotText: slot ? slot.innerText : null,
            caHeadlinePresent: Boolean(own),
            previewBadge: badge ? badge.textContent.trim() : null,
            headerPresent: Boolean(document.querySelector('[data-slot="conversation.header"]')),
            composerPresent: Boolean(composer),
            composerText: composer ? composer.innerText : null,
            sameComposerNode:
              Boolean(window.__ssnHeroDeepComposer) && window.__ssnHeroDeepComposer === composer,
            sameHeaderNode:
              Boolean(window.__ssnHeroDeepHeader) &&
              window.__ssnHeroDeepHeader === document.querySelector('[data-slot="conversation.header"]'),
          };
        })()`);
      const preset = async (label, expectedCa) => {
        const opened = await state.dsh.eval(`(() => {
          const seat = [...document.querySelectorAll("button")].find((button) =>
            button.getAttribute("aria-haspopup") === "menu" && button.className.includes("seat"));
          if (!seat) return null;
          const current = (seat.textContent || "").trim();
          seat.click();
          return current;
        })()`);
        assertCondition(opened !== null, "the agent preset trigger was not found");
        const picked = await waitFor(
          async () =>
            await state.dsh.eval(`(() => {
              const item = [...document.querySelectorAll('[role="menuitem"]')].find((entry) =>
                (entry.textContent || "").trim().startsWith(${JSON.stringify(label)}));
              if (!item) return false;
              item.click();
              return true;
            })()`),
          10_000,
          200,
        );
        assertCondition(picked === true, `the ${label} agent preset was not offered`);
        await waitFor(
          async () =>
            await state.dsh.eval(`(() => {
              const slot = document.querySelector('[data-slot="conversation.hero.headline"]');
              if (!slot) return false;
              const caLayer = Boolean(document.querySelector('[data-skill-studio="ca-mode-headline"]'));
              return ${expectedCa ? "caLayer && slot.innerText.includes('CA Mode')" : "!caLayer && slot.innerText.trim() !== ''"};
            })()`),
          15_000,
          250,
        );
      };
      const before = await facts();
      const identity = async () =>
        await state.dsh.eval(`(() => {
          let current = null;
          try {
            current = JSON.parse(localStorage.getItem("dsh.sessions.current") || "null")?.sessionId ?? null;
          } catch {
            current = "parse-error";
          }
          return {
            current,
            rows: [...document.querySelectorAll('[data-row-key^="session:"]')].map((element) =>
              element.getAttribute("data-row-key")),
          };
        })()`);
      const identityBefore = await identity();
      assertCondition(
        before.caHeadlinePresent &&
          before.slotText.includes("CA Mode") &&
          before.previewBadge === "Preview",
        `the CA headline was not visible before the preset switch: ${JSON.stringify(before)}`,
      );
      await state.dsh.eval(`(() => {
        window.__ssnHeroDeepComposer = document.querySelector('[data-composer-input="true"]');
        window.__ssnHeroDeepHeader = document.querySelector('[data-slot="conversation.header"]');
        return Boolean(window.__ssnHeroDeepComposer && window.__ssnHeroDeepHeader);
      })()`);
      await typeIntoComposer(state.dsh, "CA hero draft probe (not sent)");
      await preset("Standard mode", false);
      const standard = await facts();
      assertCondition(
        standard.caHeadlinePresent === false &&
          standard.slotText.trim() !== "" &&
          standard.previewBadge === "Preview",
        `the ordinary DSH blank home did not return: ${JSON.stringify(standard)}`,
      );
      assertCondition(
        standard.headerPresent && standard.composerPresent && standard.sameComposerNode === true,
        `the native header or composer identity was lost across the preset switch: ${JSON.stringify(standard)}`,
      );
      assertCondition(
        standard.composerText.includes("CA hero draft probe"),
        `the composer draft was lost across the preset switch: ${JSON.stringify(standard)}`,
      );
      await preset("CA Mode", true);
      const restored = await facts();
      assertCondition(
        restored.caHeadlinePresent &&
          restored.slotText.includes("From Intent to Execution") &&
          restored.previewBadge === "Preview" &&
          restored.headerPresent &&
          restored.sameComposerNode === true &&
          restored.sameHeaderNode === true,
        `the CA headline or native shell did not survive switching back: ${JSON.stringify(restored)}`,
      );
      assertCondition(
        restored.composerText.includes("CA hero draft probe"),
        `the composer draft was lost after switching back: ${JSON.stringify(restored)}`,
      );
      await clickSelector(state.client, state.dsh.sessionId, composerSelector);
      await pressKey(state.client, state.dsh.sessionId, {
        key: "a",
        code: "KeyA",
        virtualKeyCode: 65,
        modifiers: 2,
      });
      await pressKey(state.client, state.dsh.sessionId, {
        key: "Backspace",
        code: "Backspace",
        virtualKeyCode: 8,
      });
      const cleared = await waitFor(
        async () => {
          const text = await state.dsh.eval(composerTextExpression);
          return typeof text === "string" && text.trim() === "" ? true : null;
        },
        5_000,
        200,
      );
      assertCondition(cleared === true, "the preset-switch draft probe could not be cleared");
      const identityAfter = await identity();
      return { before, standard, restored, cleared: true, identityBefore, identityAfter };
    });
    if (!heroPreset.ok) return;
    heroDeepSessionStep = async () => {
      const rows = async () =>
        await state.dsh.eval(`(() =>
          [...document.querySelectorAll('[data-row-key^="session:"]')].map((element) =>
            element.getAttribute("data-row-key")))()`);
      const headline = async () =>
        await state.dsh.eval(`(() => {
          const slot = document.querySelector('[data-slot="conversation.hero.headline"]');
          const own = document.querySelector('[data-skill-studio="ca-mode-headline"]');
          const badge = [...document.querySelectorAll("span")].find((element) =>
            /^(Preview|预览|预览版)$/u.test((element.textContent || "").trim()),
          );
          return {
            text: slot ? slot.innerText : null,
            caHeadlinePresent: Boolean(own),
            previewBadge: badge ? badge.textContent.trim() : null,
            headerPresent: Boolean(document.querySelector('[data-slot="conversation.header"]')),
            composerPresent: Boolean(document.querySelector('[data-composer-input="true"]')),
          };
        })()`);
      const switchTo = async (sessionId, expectCa) => {
        const selector = `[data-row-key="session:${sessionId}"]`;
        const clicked = await state.dsh.eval(`(() => {
          const row = document.querySelector(${JSON.stringify(selector)});
          if (!row) return false;
          row.click();
          return true;
        })()`);
        if (clicked !== true) {
          const rowKeys = await rows();
          assertCondition(
            false,
            `the Session row for ${sessionId} was not found; rows=${JSON.stringify(rowKeys)}; beforeRows=${JSON.stringify(beforeRows)}`,
          );
        }
        const settled = await waitFor(
          async () =>
            await state.dsh.eval(`(() => {
              const caLayer = Boolean(document.querySelector('[data-skill-studio="ca-mode-headline"]'));
              return ${expectCa ? "caLayer" : "!caLayer"};
            })()`),
          15_000,
          200,
        );
        assertCondition(settled === true, `the Session did not switch to ${sessionId}`);
      };
      const beforeRows = await rows();
      assertCondition(
        beforeRows.length === 1 && beforeRows[0].startsWith("session:"),
        `expected exactly one sidebar Session before New Session: ${JSON.stringify(beforeRows)}`,
      );
      const beforeId = beforeRows[0].slice("session:".length);
      const clicked = await state.dsh.eval(`(() => {
        const button = document.querySelector('button[class*="_newSession"]');
        if (!button) return false;
        button.click();
        return true;
      })()`);
      assertCondition(clicked === true, "no New Session control was found");
      const afterRows = await waitFor(
        async () => {
          const current = await rows();
          return current.length > beforeRows.length ? current : null;
        },
        20_000,
        250,
      ).catch(() => null);
      if (afterRows === null) {
        const diagnostic = await state.dsh.eval(`(() => ({
          rawCurrent: localStorage.getItem("dsh.sessions.current"),
          rowKeys: [...document.querySelectorAll('[data-row-key^="session:"]')].map((element) =>
            element.getAttribute("data-row-key")),
          bodyHead: (document.body?.innerText ?? "").slice(0, 500),
          newSessionButtons: [...document.querySelectorAll('button[class*="_newSession"]')].map((button) => {
            const box = button.getBoundingClientRect();
            return {
              text: (button.textContent || "").trim().slice(0, 80),
              disabled: button.disabled,
              width: box.width,
              height: box.height,
              x: box.x,
              y: box.y,
            };
          }),
          dialogs: [...document.querySelectorAll('[role="dialog"]')].map((dialog) =>
            (dialog.textContent || "").slice(0, 200)),
          url: location.href,
        }))()`);
        assertCondition(
          false,
          `New Session did not select a new Session: ${JSON.stringify({ beforeId, beforeRows, diagnostic })}`,
        );
      }
      const afterKey = afterRows.find((key) => !beforeRows.includes(key));
      assertCondition(
        typeof afterKey === "string" && afterKey.startsWith("session:"),
        `New Session did not add a sidebar Session row: ${JSON.stringify({ beforeRows, afterRows })}`,
      );
      const afterId = afterKey.slice("session:".length);
      const created = await headline();
      assertCondition(
        created.caHeadlinePresent &&
          created.text.includes("CA Mode") &&
          created.previewBadge === "Preview" &&
          created.headerPresent &&
          created.composerPresent,
        `the new CA Session did not show the official hero: ${JSON.stringify(created)}`,
      );
      await switchTo(beforeId, false);
      const restoredOld = await headline();
      const restoredOldHasReply = await state.dsh.eval(
        `document.body.innerText.includes(${JSON.stringify(replyToken)})`,
      );
      assertCondition(
        restoredOld.caHeadlinePresent === false &&
          restoredOld.headerPresent &&
          restoredOld.composerPresent &&
          restoredOldHasReply === true,
        `switching back to the original conversation lost its native shell/history: ${JSON.stringify({ restoredOld, restoredOldHasReply })}`,
      );
      return {
        beforeId,
        createdSessionId: afterId,
        beforeRowCount: beforeRows.length,
        afterRowCount: afterRows.length,
        created,
        restoredOld,
        restoredOldHasReply,
      };
    };
    if (caOnly) {
      await runStep("GUI.19", async () => {
        const measure = async () =>
          await state.dsh.eval(`(() => {
            const root = document.documentElement;
            const headline = document.querySelector('[data-skill-studio="ca-mode-headline"]');
            const badge = [...document.querySelectorAll("span")].find((el) =>
              /^(Preview|预览|预览版)$/u.test((el.textContent ?? "").trim()),
            );
            const composer = document.querySelector('[data-composer-input="true"]');
            const box = (element) => {
              if (!element) return null;
              const rect = element.getBoundingClientRect();
              return {
                x: rect.x,
                y: rect.y,
                width: rect.width,
                height: rect.height,
                right: rect.right,
                bottom: rect.bottom,
              };
            };
            return {
              lang: root.lang,
              themeSource: root.dataset.dsThemeSource ?? null,
              bodyBackground: getComputedStyle(document.body).backgroundColor,
              titleColor: headline ? getComputedStyle(headline).color : null,
              headlineText: headline ? headline.innerText : null,
              badgeText: badge ? badge.textContent.trim() : null,
              headlineBox: box(headline),
              badgeBox: box(badge),
              composerBox: box(composer),
              innerWidth: window.innerWidth,
              scrollWidth: root.scrollWidth,
              headerPresent: Boolean(document.querySelector('[data-slot="conversation.header"]')),
              composerPresent: Boolean(composer),
            };
          })()`);
        const clickText = async (text) =>
          await state.dsh.eval(`(() => {
            const button = [...document.querySelectorAll("button")].find((element) =>
              (element.textContent || "").trim() === ${JSON.stringify(text)});
            if (!button) return false;
            button.click();
            return true;
          })()`);
        const initial = await measure();
        const workbenchWidthBefore = await evaluate(
          state.client,
          state.pageSession,
          "window.innerWidth",
        );
        assertCondition(
          initial.lang === "en" && initial.headlineText === "CA Mode\nFrom Intent to Execution",
          `the initial English CA hero was not observable: ${JSON.stringify(initial)}`,
        );
        assertCondition(
          initial.innerWidth <= 400 &&
            initial.scrollWidth <= initial.innerWidth &&
            initial.headlineBox !== null &&
            initial.headlineBox.right <= initial.innerWidth &&
            initial.badgeBox !== null &&
            initial.badgeBox.right <= initial.innerWidth &&
            initial.composerBox !== null &&
            initial.composerBox.right <= initial.innerWidth,
          `the narrow real VS Code Webview clipped the hero or overflowed: ${JSON.stringify(initial)}`,
        );
        const opened = await clickSelector(
          state.client,
          state.dsh.sessionId,
          'button[aria-label="Account menu"]',
        );
        let settingsVia = null;
        const settingsVisible = async () =>
          await state.dsh.eval(`(() => [...document.querySelectorAll("button")].some((button) =>
            (button.textContent || "").trim() === "Close"))()`);
        if (opened !== null) {
          const pickedSettings = await waitFor(
            async () =>
              await state.dsh.eval(`(() => {
                const item = [...document.querySelectorAll('[role="menuitem"]')].find((element) =>
                  (element.textContent || "").trim().startsWith("Settings"));
                if (!item) return false;
                item.click();
                return true;
              })()`),
            3_000,
            150,
          ).catch(() => null);
          if (pickedSettings === true) {
            const visible = await waitFor(settingsVisible, 3_000, 150).catch(() => null);
            if (visible === true) settingsVia = "account-menu";
          }
        }
        if (settingsVia === null) {
          await pressKey(state.client, state.dsh.sessionId, {
            key: ",",
            code: "Comma",
            virtualKeyCode: 188,
            modifiers: 3,
          });
          const visible = await waitFor(settingsVisible, 10_000, 200).catch(() => null);
          if (visible === true) settingsVia = "shortcut";
        }
        if (settingsVia === null) {
          const diagnostic = await state.dsh.eval(`(() => ({
            menuItems: [...document.querySelectorAll('[role="menuitem"]')].map((element) =>
              (element.textContent || "").trim().slice(0, 120)),
            bodyHead: (document.body?.innerText ?? "").slice(0, 400),
            accountButtons: document.querySelectorAll('button[aria-label="Account menu"]').length,
          }))()`);
          assertCondition(
            false,
            `the DSH Settings surface did not open: ${JSON.stringify(diagnostic)}`,
          );
        }
        const generalReady = await waitFor(
          async () =>
            await state.dsh.eval(`(() => {
              const button = [...document.querySelectorAll("button")].find((element) =>
                (element.textContent || "").trim() === "General");
              if (!button) return false;
              button.click();
              return true;
            })()`),
          10_000,
          200,
        ).catch(() => null);
        assertCondition(generalReady === true, "the DSH Settings General section was not found");
        const englishButton = await state.dsh.eval(`(() => {
          const button = [...document.querySelectorAll("button")].find((element) =>
            (element.textContent || "").trim() === "English");
          if (!button) return false;
          button.click();
          return true;
        })()`);
        assertCondition(englishButton === true, "the DSH Language control was not found");
        const pickedChinese = await waitFor(
          async () =>
            await state.dsh.eval(`(() => {
              const item = [...document.querySelectorAll('[role="menuitem"]')].find((element) =>
                (element.textContent || "").trim() === "中文");
              if (!item) return false;
              item.click();
              return true;
            })()`),
          8_000,
          200,
        );
        assertCondition(pickedChinese === true, "the DSH Chinese language option was not found");
        const chineseApplied = await waitFor(
          async () =>
            await state.dsh.eval(`(() => {
              const headline = document.querySelector('[data-skill-studio="ca-mode-headline"]');
              return (
                document.documentElement.lang.toLowerCase().startsWith("zh") &&
                Boolean(headline) &&
                headline.innerText.includes("CA 模式") &&
                headline.innerText.includes("从意图到执行")
              );
            })()`),
          10_000,
          200,
        );
        assertCondition(chineseApplied === true, "the DSH Chinese locale did not reach the hero");
        const chinese = await measure();
        assertCondition(
          chinese.headlineText.includes("CA 模式\n从意图到执行") &&
            chinese.badgeText !== null &&
            chinese.headerPresent &&
            chinese.composerPresent,
          `the Chinese CA hero lost its badge or native shell: ${JSON.stringify(chinese)}`,
        );
        const chineseButton = await clickText("中文");
        assertCondition(chineseButton === true, "the DSH Chinese language control was not found");
        const pickedEnglish = await waitFor(
          async () =>
            await state.dsh.eval(`(() => {
              const item = [...document.querySelectorAll('[role="menuitem"]')].find((element) =>
                (element.textContent || "").trim() === "English");
              if (!item) return false;
              item.click();
              return true;
            })()`),
          8_000,
          200,
        );
        assertCondition(pickedEnglish === true, "the DSH English language option was not found");
        const englishApplied = await waitFor(
          async () =>
            await state.dsh.eval(`(() => {
              const headline = document.querySelector('[data-skill-studio="ca-mode-headline"]');
              return (
                document.documentElement.lang === "en" &&
                Boolean(headline) &&
                headline.innerText.includes("CA Mode") &&
                headline.innerText.includes("From Intent to Execution")
              );
            })()`),
          10_000,
          200,
        );
        assertCondition(
          englishApplied === true,
          "the DSH English locale did not return the hero copy",
        );
        const closed = await state.dsh.eval(`(() => {
          const button = [...document.querySelectorAll("button")].find((element) =>
            /^(Close|关闭)$/u.test((element.textContent || "").trim()));
          if (!button) return false;
          button.click();
          return true;
        })()`);
        assertCondition(closed === true, "the DSH Settings Close control was not found");
        await delay(300);
        const afterEnglish = await measure();
        assertCondition(
          afterEnglish.headlineText === "CA Mode\nFrom Intent to Execution" &&
            afterEnglish.headerPresent &&
            afterEnglish.composerPresent,
          `the English CA hero was lost after closing Settings: ${JSON.stringify(afterEnglish)}`,
        );
        return { initial, chinese, afterEnglish, workbenchWidthBefore };
      });
    }
  }
  if (caProbe && caOnly) return;

  const sendStep = await runStep("GUI.05", async () => {
    const submitted = await sendChatMessage(state.dsh, replyPrompt);
    assertCondition(submitted, "the message was typed but not submitted to the real DSH chat");
    const conversation = await state.dsh.eval(`(() => {
      const body = document.body ? document.body.innerText : "";
      return {
        chatVisible: /Chat/u.test(body),
        workingIndicatorSeen: /Deep diving|Working/u.test(body),
        userMessageVisible: body.includes(${JSON.stringify(replyPrompt)}),
        bodyTail: body.slice(-800),
      };
    })()`);
    return {
      composerSelector,
      prompt: replyPrompt,
      submittedVia: submitted.viaSendButton ? "send-button" : "enter-key",
      composerEmptied: true,
      conversation,
    };
  });

  const replyStep = await runStep("GUI.06", async () => {
    assertCondition(sendStep.ok, "the message was not sent, so no Agent reply can exist");
    const repliedAt = Date.now();
    const reply = await waitForAssistantReply(state.dsh, replyToken, replyTimeoutMs);
    const diagnostics = reply.diagnostics
      ? {
          tokenOccurrences: reply.diagnostics.tokenOccurrences,
          markerCount: reply.diagnostics.markerCount,
          bodyLength: reply.diagnostics.bodyLength,
          working: reply.diagnostics.working,
          completed: reply.diagnostics.completed,
          bodyTail: reply.diagnostics.bodyTail,
        }
      : null;
    state.replyDiagnostics = diagnostics;
    assertCondition(
      reply && reply.found === true,
      `no assistant reply containing ${replyToken} appeared within ${replyTimeoutMs} ms; ` +
        `last observed DSH DOM: ${JSON.stringify(diagnostics)}`,
    );
    const elapsedMs = Date.now() - repliedAt;
    const exact = reply.exact === true;
    return {
      expectedToken: replyToken,
      replyText: reply.matches[0] ?? "",
      exactTokenMatch: exact,
      assistantMatches: reply.matches.length,
      elapsedMs,
      conversationTail: reply.bodyTail,
    };
  });

  await runStep("GUI.07", async () => {
    const adapter = state.adapter;
    assertCondition(adapter, "no adapter facts were collected");
    const facts = transportFacts(state.client, state.dsh, adapter);
    let adapterStatus = null;
    try {
      const response = await fetch(adapter.statusUrl);
      adapterStatus = { httpStatus: response.status, body: await response.json() };
    } catch (error) {
      adapterStatus = { error: errorText(error) };
    }
    const statusOk = Boolean(adapterStatus?.body && adapterStatus.body.ok === true);
    const stats = statusOk ? adapterStatus.body.stats : null;
    const wsFrames = facts.webSocket.framesSent + facts.webSocket.framesReceived;
    const httpOk = facts.http.responses > 0 && (facts.http.statuses["200"] ?? 0) > 0;
    const wsOk = Boolean(stats && (stats.webSocketOpens ?? 0) > 0) || wsFrames > 0;
    const loopbackOnly =
      new URL(adapter.origin).hostname === "127.0.0.1" &&
      typeof adapterStatus.body.upstream === "string" &&
      adapterStatus.body.upstream.startsWith("127.0.0.1:");
    assertCondition(httpOk, "no HTTP response through the loopback adapter was observed");
    assertCondition(
      wsOk,
      "no WebSocket activity through the loopback adapter was observed (adapter stats + frames)",
    );
    assertCondition(loopbackOnly, "the DSH transport is not loopback only");
    return {
      adapterOrigin: adapter.origin,
      adapterPrefix: "<adapter-prefix>",
      upstreamAuthority: adapterStatus.body.upstream,
      adapterStatus: stats,
      http: facts.http,
      webSocket: facts.webSocket,
      loopbackOnly,
      websocketCounter: stats ? (stats.webSocketOpens ?? 0) : null,
      httpCounter: stats ? (stats.apiRequests ?? 0) : null,
    };
  });

  if (replyStep.ok) {
    const toolStartedAt = Date.now();
    try {
      const tool = await runToolCall(state.dsh);
      recordStep("GUI.08", tool.status, tool.detail, null, Date.now() - toolStartedAt);
    } catch (error) {
      recordStep("GUI.08", "FAIL", null, errorText(error), Date.now() - toolStartedAt);
    }
  } else {
    recordStep("GUI.08", "NOT_RUN", { reason: "the main reply step did not pass" }, null, 0);
  }

  if (!replyStep.ok) return;

  if (heroDeepSessionStep !== null) {
    const deepSession = await runStep("GUI.18", heroDeepSessionStep);
    if (!deepSession.ok) return;
    if (caHeroDeepOnly) return;
  }

  await runStep("GUI.11", async () => {
    const initial = await waitForBridgeState(
      (value) =>
        value.state === "SYNCED" &&
        typeof value.targetPath === "string" &&
        samePath(value.targetPath, state.workspace),
      45_000,
      "initial project A workspace state",
    );
    const initialRecord = readInstanceRecord(state.userDataDir);
    assertCondition(initialRecord, "the initial managed DSH instance record is missing");
    const sessionIdBefore = await waitForObservedWorkspaceSession(state.client, 0, 20_000);
    assertCondition(
      sessionIdBefore,
      "no Host status request carrying the initial DSH Session id was observed",
    );
    const initialWorkbenchScreenshot = await captureScreenshot(
      state.client,
      state.pageSession,
      "f10-workbench-initial.png",
    );
    const initialDshScreenshot = await captureDshScreenshot("f10-dsh-initial.png");
    await state.dsh.eval(`window.__ssnC3GuiNoReload = "alive"`);

    const switchStartedAt = Date.now();
    const eventsAtSwitch = state.client.events.length;
    const added = addWorkspaceFolder(state.workspaceB);
    assertCondition(added.status === 0, `VS Code --add B failed: ${added.error ?? added.stderr}`);
    await ensureDshChat();
    await waitForBridgeState(
      (value) => value.bindingState === "UNBOUND_MULTI_ROOT" && value.apply === false,
      30_000,
      "multi-root state after adding B",
    );
    await removeWorkspaceFolder("project-a");
    await ensureDshChat();
    const syncedB = await waitForBridgeState(
      (value) =>
        value.state === "SYNCED" &&
        typeof value.targetPath === "string" &&
        samePath(value.targetPath, state.workspaceB),
      45_000,
      "project B workspace state",
    );
    const syncedElapsedMs = Date.now() - switchStartedAt;
    const interactive = await waitForInteractiveDsh(30_000);
    assertCondition(
      interactive === true,
      "the DSH Chat did not return to an interactive composer after A -> B",
    );
    const interactiveElapsedMs = Date.now() - switchStartedAt;
    const sessionIdAfter = await waitForObservedWorkspaceSession(
      state.client,
      eventsAtSwitch,
      20_000,
    );
    assertCondition(
      sessionIdAfter,
      "no Host status request carrying the live DSH Session id was observed after the switch",
    );
    assertCondition(sessionIdAfter === sessionIdBefore, "the DSH Session id changed during A -> B");
    const workbenchScreenshot = await captureScreenshot(
      state.client,
      state.pageSession,
      "f10-workbench-after-switch-b.png",
    );
    const dshScreenshot = await captureDshScreenshot("f10-dsh-after-switch-b.png");
    const afterRecord = readInstanceRecord(state.userDataDir);
    const pageAlive = await state.dsh.eval(`window.__ssnC3GuiNoReload === "alive"`);
    const chatStillRendered = await state.dsh.eval(
      `(document.body?.innerText || "").includes(${JSON.stringify(replyToken)})`,
    );
    assertCondition(afterRecord?.pid === initialRecord.pid, "DSH was restarted during A -> B");
    assertCondition(chatStillRendered === true, "the earlier Chat reply disappeared after A -> B");
    const reply = await askAgentForToken(
      "Read marker.txt in the current working directory and reply with only its exact content.",
      "PROJECT-B-MARKER",
    );
    return {
      initialTarget: initial.targetPath,
      finalTarget: syncedB.targetPath,
      finalState: syncedB.state,
      revision: syncedB.revision,
      dshPidBefore: initialRecord.pid,
      dshPidAfter: afterRecord.pid,
      webviewPagePersisted: pageAlive,
      webviewRebuilt: pageAlive === false,
      chatStillRendered,
      sessionIdBefore,
      sessionIdAfter,
      sessionPreserved: sessionIdAfter === sessionIdBefore,
      recovery: {
        switchStartedAt: new Date(switchStartedAt).toISOString(),
        syncedElapsedMs,
        interactiveElapsedMs,
        interactive: true,
      },
      screenshots: {
        initialWorkbench: initialWorkbenchScreenshot,
        initialDsh: initialDshScreenshot,
        afterSwitchWorkbench: workbenchScreenshot,
        afterSwitchDsh: dshScreenshot,
      },
      marker: reply.matches[0] ?? "",
      addResult: added,
    };
  });

  await runStep("GUI.12", async () => {
    const before = readInstanceRecord(state.userDataDir);
    const added = addWorkspaceFolder(state.workspaceC);
    assertCondition(added.status === 0, `VS Code --add C failed: ${added.error ?? added.stderr}`);
    await ensureDshChat();
    await waitForBridgeState(
      (value) => value.bindingState === "UNBOUND_MULTI_ROOT" && value.apply === false,
      30_000,
      "multi-root state after adding C",
    );
    await removeWorkspaceFolder("project-b");
    await ensureDshChat();
    const syncedC = await waitForBridgeState(
      (value) =>
        value.state === "SYNCED" &&
        typeof value.targetPath === "string" &&
        samePath(value.targetPath, state.workspaceC),
      45_000,
      "project C workspace state",
    );
    const after = readInstanceRecord(state.userDataDir);
    const pageAlive = await state.dsh.eval(`window.__ssnC3GuiNoReload === "alive"`);
    const chatStillRendered = await state.dsh.eval(
      `(document.body?.innerText || "").includes(${JSON.stringify(replyToken)})`,
    );
    assertCondition(before?.pid === after?.pid, "DSH was restarted during B -> C");
    assertCondition(chatStillRendered === true, "the earlier Chat reply disappeared after B -> C");
    const reply = await askAgentForToken(
      "Read marker.txt in the current working directory and reply with only its exact content.",
      "PROJECT-C-MARKER",
    );
    return {
      finalTarget: syncedC.targetPath,
      finalState: syncedC.state,
      revision: syncedC.revision,
      dshPidBefore: before.pid,
      dshPidAfter: after.pid,
      webviewPagePersisted: pageAlive,
      chatStillRendered,
      marker: reply.matches[0] ?? "",
      addResult: added,
    };
  });

  await runStep("GUI.13", async () => {
    const nativeSet = await nativeWorkingDirectory(state.workspace);
    assertCondition(
      nativeSet.status === 200 && nativeSet.body?.ok === true,
      `the acceptance-only native workingDirectory.set failed: ${JSON.stringify(nativeSet)}`,
    );
    const manual = await waitForBridgeState(
      (value) => value.manual === true && value.state === "MANUAL" && value.apply === false,
      40_000,
      "MANUAL after the native workingDirectory.set",
    );
    const added = addWorkspaceFolder(state.workspaceB);
    assertCondition(added.status === 0, `VS Code --add B failed: ${added.error ?? added.stderr}`);
    await ensureDshChat();
    await waitForBridgeState(
      (value) => value.bindingState === "UNBOUND_MULTI_ROOT",
      30_000,
      "multi-root state after adding B while MANUAL",
    );
    await removeWorkspaceFolder("project-c");
    await ensureDshChat();
    const afterSwitch = await waitForBridgeState(
      (value) =>
        value.manual === true &&
        value.state === "MANUAL" &&
        value.apply === false &&
        value.bindingState === "FOLLOW",
      40_000,
      "MANUAL preserved after switching VS Code to B",
    );
    const reply = await askAgentForToken(
      "Read marker.txt in the current working directory and reply with only its exact content.",
      "PROJECT-A-MARKER",
    );
    return {
      nativeSet,
      manualRevision: manual.revision,
      afterSwitchRevision: afterSwitch.revision,
      afterSwitchTarget: afterSwitch.targetPath,
      markerAfterManual: reply.matches[0] ?? "",
    };
  });

  await runStep("GUI.14", async () => {
    await runCommandFromPalette(
      state.client,
      state.pageSession,
      "Restore DSH Workspace Root Following",
    );
    const followed = await waitForBridgeState(
      (value) =>
        value.manual === false &&
        value.apply === true &&
        value.state === "SYNCED" &&
        typeof value.targetPath === "string" &&
        samePath(value.targetPath, state.workspaceB),
      45_000,
      "Restore Follow synchronization to B",
    );
    const reply = await askAgentForToken(
      "Read marker.txt in the current working directory and reply with only its exact content.",
      "PROJECT-B-MARKER",
    );
    return {
      target: followed.targetPath,
      state: followed.state,
      resumeEpoch: followed.resumeEpoch,
      marker: reply.matches[0] ?? "",
    };
  });

  await runStep("GUI.15", async () => {
    const workspaceD = path.join(state.tempRoot, "project-d");
    const secondUserData = path.join(state.tempRoot, "user-data-second");
    const secondExtensions = path.join(state.tempRoot, "extensions-second");
    fs.mkdirSync(workspaceD, { recursive: true });
    fs.writeFileSync(path.join(workspaceD, "marker.txt"), "PROJECT-D-MARKER\n", "utf8");
    const port = await getFreePort();
    const environment = {
      ...vscodeCliEnvironment(),
      SSN_C3_ACCEPTANCE_NATIVE_CWD: "1",
    };
    const child = spawn(
      state.codeExecutable,
      [
        `--remote-debugging-port=${port}`,
        `--user-data-dir=${secondUserData}`,
        `--extensions-dir=${secondExtensions}`,
        `--extensionDevelopmentPath=${extensionPath}`,
        "--disable-workspace-trust",
        "--disable-updates",
        "--skip-welcome",
        "--skip-release-notes",
        "--no-sandbox",
        "--disable-gpu-sandbox",
        "--disable-gpu",
        workspaceD,
      ],
      { env: environment, stdio: "ignore", windowsHide: true },
    );
    state.secondWindow = { child, client: null, pid: child.pid ?? null };
    const version = await waitForCdpVersion(port, 90_000);
    assertCondition(version, "the second VS Code window did not expose CDP");
    const client = await CdpClient.connect(version.webSocketDebuggerUrl);
    state.secondWindow.client = client;
    const attached = await attachWorkbench(client);
    await runCommandFromPalette(client, attached.pageSession, openChatCommand);
    await waitForShellTarget(client, 90_000);
    const dshTarget = await attachDshDocument(client, 150_000);
    const secondDsh = createDshHandle(client, dshTarget);
    const secondAdapter = adapterFacts(secondDsh);
    const secondState = await waitFor(
      async () => {
        const current = await bridgeState(secondDsh, secondAdapter);
        return current.state === "SYNCED" &&
          typeof current.targetPath === "string" &&
          samePath(current.targetPath, workspaceD)
          ? current
          : null;
      },
      60_000,
      500,
    );
    assertCondition(secondState, "the second window did not sync its own workspace");
    const firstRecord = readInstanceRecord(state.userDataDir);
    const secondRecord = readInstanceRecord(secondUserData);
    assertCondition(secondRecord, "the second window produced no managed instance record");
    assertCondition(
      firstRecord?.instanceId !== secondRecord.instanceId,
      "both windows used the same DSH instance",
    );
    assertCondition(firstRecord?.pid !== secondRecord.pid, "both windows used the same DSH PID");
    const firstState = await bridgeState();
    const firstPid = readInstanceRecord(state.userDataDir)?.pid ?? null;
    const detail = {
      first: {
        instanceId: firstRecord?.instanceId ?? null,
        pid: firstPid,
        target: firstState.targetPath,
        state: firstState.state,
      },
      second: {
        instanceId: secondRecord.instanceId,
        pid: secondRecord.pid,
        target: secondState.targetPath,
        state: secondState.state,
      },
      distinctInstances: firstRecord?.instanceId !== secondRecord.instanceId,
      distinctPids: firstRecord?.pid !== secondRecord.pid,
    };
    try {
      await runCommandFromPalette(client, attached.pageSession, stopInstanceCommand);
      await delay(2000);
    } catch {
      // cleanup below still closes the second window if Stop is unavailable
    }
    return detail;
  });
}

/** Read the Chat shell's own `<iframe id="frame">` through the webview document. */
async function readShellFrameElement() {
  const targets = (await state.client.send("Target.getTargets")).targetInfos.filter(
    (target) => target.type === "iframe" && target.url.startsWith("vscode-webview://"),
  );
  for (const target of targets.reverse()) {
    let sessionId = null;
    try {
      const attached = await state.client.send("Target.attachToTarget", {
        targetId: target.targetId,
        flatten: true,
      });
      sessionId = attached.sessionId;
      await state.client.send("Runtime.enable", {}, sessionId);
      const frame = await evaluate(
        state.client,
        sessionId,
        `(() => {
          const all = [...document.querySelectorAll("iframe")];
          const element =
            document.getElementById("frame") ||
            all.find((entry) => (entry.getAttribute("src") || "").startsWith("http://127.0.0.1:"));
          if (!element) return null;
          return {
            src: element.getAttribute("src") || "",
            sandbox: element.getAttribute("sandbox") || "",
            frameCount: all.length,
          };
        })()`,
      );
      if (frame && typeof frame.src === "string" && frame.src.startsWith("http://127.0.0.1:")) {
        return frame;
      }
    } catch {
      // a webview target that is not the shell; try the next one
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Evidence assembly.
// ---------------------------------------------------------------------------

function fillMissingSteps() {
  // GUI.10 is recorded after the other steps, once the evidence is assembled.
  const missing = STEP_DEFINITIONS.filter(
    (definition) => definition.id !== "GUI.10" && !results.has(definition.id),
  );
  for (const definition of missing) {
    recordStep(
      definition.id,
      "NOT_RUN",
      { reason: "a previous required step failed or the run ended early" },
      null,
      0,
    );
  }
}

function buildEvidence(extraStep = null) {
  const stepEntries = STEP_DEFINITIONS.map((definition) => results.get(definition.id)).filter(
    Boolean,
  );
  if (extraStep) stepEntries.push(extraStep);
  const statusSummary = summarizeEvidenceStatuses(stepEntries.map((entry) => entry.status));
  const requiredFailures = stepEntries.filter(
    (entry) => entry.required && entry.status === "FAIL",
  ).length;
  const requiredBlocked = stepEntries.filter(
    (entry) => entry.required && entry.status === "BLOCKED",
  ).length;
  // IR-05: FAIL > PARTIAL (any BLOCKED/NOT_RUN/PARTIAL) > PASS. A required
  // BLOCKED step is therefore PARTIAL, never the whole run marked PASS.
  const status = statusSummary.status;
  const claim = {
    chatOpenedByRealKeyboardAutomation: statusOf("GUI.03") === "PASS",
    realDshDocumentFramedInChatWebview: statusOf("GUI.04") === "PASS",
    userMessageTypedIntoCdsComposer: statusOf("GUI.05") === "PASS",
    realAgentReplyVisibleInDshUi:
      statusOf("GUI.06") === "PASS" && results.get("GUI.06")?.detail?.exactTokenMatch === true,
    httpTransportThroughLoopbackAdapter: statusOf("GUI.07") === "PASS",
    webSocketTransportThroughLoopbackAdapter: statusOf("GUI.07") === "PASS",
    loopbackOnly: statusOf("GUI.07") === "PASS",
  };
  return {
    schema: 1,
    slice: "FD-C-01 / C2",
    layer: `real VS Code ${vscodeVersion} Desktop window + CDP keyboard/mouse automation + real DSH Web UI (loopback adapter, user's model config)`,
    at: new Date().toISOString(),
    environment: {
      vscode: vscodeVersion,
      platform: `${process.platform}-${process.arch}`,
      node: process.version,
      extensionPath: "<extension>",
      codeExecutable: state.codeExecutable ? redactText(state.codeExecutable) : null,
      browser: state.browserFacts ? state.browserFacts.browser : null,
      electron: state.browserFacts ? state.browserFacts.userAgent : null,
      build: "dist built by `pnpm run build:extension` before this run",
      dshVersion: state.instanceRecord?.dshVersion ?? measuredDshVersion,
      dshVersionSource:
        state.instanceRecord?.dshVersion !== null && state.instanceRecord?.dshVersion !== undefined
          ? "instance-record"
          : measuredDshVersion !== null
            ? "SSN_DSH_VERSION"
            : null,
      pinnedLauncher: pinnedLauncher !== "",
    },
    ...collectEvidenceMeta({ command: "pnpm run test:extension-gui" }),
    summary: {
      ...statusSummary,
      requiredFailures,
      requiredBlocked,
      status,
      ms: Date.now() - startedAt,
    },
    claim,
    steps: stepEntries,
  };
}

function statusOf(id) {
  const entry = results.get(id);
  return entry ? entry.status : "NOT_RUN";
}

function writeEvidence(evidence) {
  fs.mkdirSync(path.dirname(evidencePath), { recursive: true });
  fs.writeFileSync(evidencePath, `${JSON.stringify(evidence, null, 2)}\n`, "utf8");
}

// ---------------------------------------------------------------------------
// Entry point.
// ---------------------------------------------------------------------------

try {
  await runAcceptance();
} catch (error) {
  console.error(`FATAL  ${errorText(error)}`);
} finally {
  await runCleanupStep();
  fillMissingSteps();
}

// GUI.10 runs last: scan the serialized evidence for credential material.
const provisional = redactDeep(buildEvidence());
const serialized = JSON.stringify(provisional, null, 2);
const leaks = findCredentialLeaks(serialized);
const leakStep = {
  id: "GUI.10",
  name: stepById.get("GUI.10").name,
  required: true,
  status: leaks.length === 0 ? "PASS" : "FAIL",
  detail: {
    checkedPatterns: [
      "adapter entry secret",
      "launch token",
      "session cookie",
      "user home path",
      "repository path",
      "secret field",
    ],
    leaks,
    evidenceBytes: Buffer.byteLength(serialized, "utf8"),
  },
  ms: 0,
};
recordStep(
  "GUI.10",
  leakStep.status,
  leakStep.detail,
  leaks.length === 0 ? null : `credential material leaked into evidence: ${leaks.join(", ")}`,
  0,
);

const finalEvidence = redactDeep(buildEvidence());
writeEvidence(finalEvidence);
const summary = finalEvidence.summary;
console.log("");
console.log(
  `C2 GUI chat acceptance: ${summary.passed} passed, ${summary.failed} failed, ` +
    `${summary.blocked} blocked, ${summary.notRun} not run -> ${summary.status}`,
);
console.log(`Evidence: ${path.relative(root, evidencePath)}`);
if (summary.requiredFailures > 0) process.exitCode = 1;

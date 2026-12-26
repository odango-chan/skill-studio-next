#!/usr/bin/env node
/**
 * Issue #32 Phase 1: real dual-window VS Code Shared Host harness.
 *
 * One real pinned DSH Host is started with the shipped B plugins installed into
 * its disposable profile. Two real VS Code 1.150.0 windows, each with its own
 * User Data, extensions directory, Extension Host, CDP endpoint, workspace and
 * production LocalAdapter, activate the real SKILL Studio extension. A test-only
 * fixture extension injects the same Host authority/cookie into both live
 * managers through the extension's existing test hooks; production Host
 * ownership and startup code are not modified.
 *
 * This gate proves only Phase 1: real dual-window wiring, real Chat Webviews,
 * real workspace adoption and bridge acknowledgement, and a real typed draft in
 * both composers. Concurrent prompts, isolation assertions, lifecycle recovery,
 * configuration isolation and performance remain later phases.
 */

import { spawn, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { zstdDecompressSync } from "node:zlib";
import { downloadAndUnzipVSCode } from "@vscode/test-electron";
import { writeInstanceIdentityOverlay } from "../../extensions/dsh-for-vscode/dist/src/instance/config-overlay.js";
import { MANAGED_PROFILE } from "../../extensions/dsh-for-vscode/dist/src/instance/contracts.js";
import {
  buildDshWebArgs,
  DshHostProcess,
} from "../../extensions/dsh-for-vscode/dist/src/instance/launcher.js";
import {
  isProbeFailed,
  probeWindowsListener,
} from "../../extensions/dsh-for-vscode/dist/src/instance/probes.js";
import {
  isBootDocumentEntryLoaded,
  PluginManager,
} from "../../extensions/dsh-for-vscode/dist/src/plugins/plugin-manager.js";
import {
  authenticateWithLaunchUrl,
  request as dshRequest,
} from "../../extensions/dsh-for-vscode/dist/src/transport/dsh-auth.js";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const extensionPath = path.join(repoRoot, "extensions/dsh-for-vscode");
const fixturePath = path.join(repoRoot, "scripts/dsh-for-vscode/fixtures/shared-host-injection");
const launcher = process.env.SSN_DSH_LAUNCHER?.trim() || "";
const vscodeVersion = process.env.SSN_VSCODE_VERSION?.trim() || "1.150.0";
const explicitCodeExecutable = process.env.SSN_VSCODE_EXECUTABLE?.trim() || "";
const evidencePath =
  process.env.SSN_SHARED_HOST_VSCODE_EVIDENCE_PATH?.trim() ||
  path.join(repoRoot, "artifacts/shared-host-vscode-window-poc/evidence.json");
const evidenceDirectory = path.dirname(evidencePath);
const keepTempOnSuccess = process.env.SSN_SHARED_HOST_VSCODE_KEEP_TEMP === "1";
const windowSessionBootstrapEnabled =
  process.env.SSN_SHARED_HOST_VSCODE_DISABLE_WINDOW_SESSION_BOOTSTRAP !== "1";
const productExtensionId = "odango-chan.skill-studio-dsh";
const fixtureConfigEnv = "SSN_SHARED_HOST_VSCODE_CONFIG";
const composerSelector = '[data-composer-input="true"]';
const openChatCommand = "SKILL Studio: Open DSH Chat";
const draftText = "Shared Host Phase 1 draft: not sent.";

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function progress(message) {
  process.stderr.write(`[shared-host-vscode] ${message}\n`);
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitFor(fn, timeoutMs, intervalMs, label) {
  const deadline = Date.now() + timeoutMs;
  let lastError = null;
  for (;;) {
    try {
      const value = await fn();
      if (value) return value;
    } catch (error) {
      lastError = error;
    }
    if (Date.now() >= deadline) {
      const suffix = lastError instanceof Error ? `: ${lastError.message}` : "";
      throw new Error(`${label} timed out after ${timeoutMs} ms${suffix}`);
    }
    await delay(intervalMs);
  }
}

async function dshApiCall(host, method, args) {
  const response = await fetch(`http://${host.authority}/api/${method}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      cookie: host.cookie,
    },
    body: JSON.stringify({
      type: "client-request",
      rpcId: randomUUID(),
      method,
      payload: { args },
    }),
  });
  const text = await response.text();
  let parsed = null;
  try {
    parsed = JSON.parse(text);
  } catch {
    // The error below includes the raw status and a bounded body.
  }
  assert(
    response.ok && parsed?.result?.ok === true,
    `DSH API ${method} failed (HTTP ${response.status}): ${text.slice(0, 1000)}`,
  );
  return parsed.result.value;
}

async function createWindowSession(host, workspacePath) {
  const workspace = await dshApiCall(host, "workspace/create", {
    request: { path: workspacePath },
  });
  const session = await dshApiCall(host, "session/create", {
    request: { workspaceId: workspace.workspace.workspaceId },
  });
  return {
    workspaceId: workspace.workspace.workspaceId,
    sessionId: session.sessionId,
  };
}

function readJson(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch {
    return null;
  }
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

function isAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function processMemory(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return null;
  const result = spawnSync(
    "powershell.exe",
    [
      "-NoProfile",
      "-Command",
      `$p=Get-Process -Id ${pid} -ErrorAction SilentlyContinue; if($p){ [pscustomobject]@{workingSet64=$p.WorkingSet64;privateMemorySize64=$p.PrivateMemorySize64}|ConvertTo-Json -Compress }`,
    ],
    { encoding: "utf8", windowsHide: true },
  );
  if (result.status !== 0 || !result.stdout || result.stdout.trim() === "") return null;
  try {
    const parsed = JSON.parse(result.stdout.trim());
    return {
      workingSet64: Number(parsed.workingSet64),
      privateMemorySize64: Number(parsed.privateMemorySize64),
    };
  } catch {
    return null;
  }
}

function sanitizedHostEnvironment(dshHome) {
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (/(?:key|token|secret|password|passwd|credential|cookie|auth)/iu.test(key)) {
      delete env[key];
    }
  }
  env.DSH_HOME = dshHome;
  // Deliberately invalid and non-secret: satisfies the first-run credential
  // presence check without ever allowing a model request to succeed.
  env.DEEPSEEK_API_KEY = "shared-host-poc-placeholder-not-a-real-key";
  return env;
}

function vscodeChildEnvironment(configPath) {
  const env = { ...process.env, [fixtureConfigEnv]: configPath };
  delete env.ELECTRON_RUN_AS_NODE;
  // Round-3 startup probe: when the perf driver asks for product-side P01–P10
  // marks, give each VS Code window its own JSONL sink derived from its fixture
  // config. Without SSN_STARTUP_PROBE_DIR the probe stays disabled.
  const probeDir = process.env.SSN_STARTUP_PROBE_DIR?.trim() || "";
  if (probeDir !== "") {
    const label = path
      .basename(configPath)
      .replace(/^fixture-config-/u, "")
      .replace(/\.json$/u, "");
    env.SSN_STARTUP_PROBE_PATH = path.join(probeDir, `startup-${label}.jsonl`);
  } else {
    delete env.SSN_STARTUP_PROBE_PATH;
  }
  return env;
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      server.close(() => resolve(port));
    });
  });
}

function isPortListening(port) {
  return new Promise((resolve) => {
    const socket = net.connect({ host: "127.0.0.1", port });
    let settled = false;
    const done = (value) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(value);
    };
    socket.setTimeout(1000, () => done(false));
    socket.on("connect", () => done(true));
    socket.on("error", () => done(false));
  });
}

function writeJsonAtomic(filePath, value) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const temporary = `${filePath}.${process.pid}.tmp`;
  fs.writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, "utf8");
  fs.renameSync(temporary, filePath);
}

class CdpClient {
  constructor(socket) {
    this.socket = socket;
    this.sequence = 0;
    this.pending = new Map();
    this.closed = false;
    socket.addEventListener("message", (event) => {
      let message;
      try {
        message = JSON.parse(String(event.data));
      } catch {
        return;
      }
      if (message.id === undefined) return;
      const entry = this.pending.get(message.id);
      if (!entry) return;
      this.pending.delete(message.id);
      clearTimeout(entry.timer);
      if (message.error) entry.reject(new Error(JSON.stringify(message.error)));
      else entry.resolve(message.result);
    });
    socket.addEventListener("close", () => {
      this.closed = true;
      for (const entry of this.pending.values()) {
        clearTimeout(entry.timer);
        entry.reject(new Error("CDP connection closed"));
      }
      this.pending.clear();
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

  send(method, params = {}, sessionId, timeoutMs = 30_000) {
    if (this.closed) return Promise.reject(new Error("CDP connection is closed"));
    const id = ++this.sequence;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP ${method} timed out after ${timeoutMs} ms`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      const payload = { id, method, params };
      if (sessionId) payload.sessionId = sessionId;
      try {
        this.socket.send(JSON.stringify(payload));
      } catch (error) {
        clearTimeout(timer);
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
      `Runtime.evaluate failed: ${JSON.stringify(result.exceptionDetails).slice(0, 500)}`,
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

async function rectOf(client, sessionId, expression) {
  const rect = await evaluate(client, sessionId, expression);
  if (!rect || rect.width <= 0 || rect.height <= 0) return null;
  return rect;
}

async function clickSelector(client, sessionId, selector) {
  const rect = await rectOf(
    client,
    sessionId,
    `(() => {
      const element = document.querySelector(${JSON.stringify(selector)});
      if (!element) return null;
      element.scrollIntoView({ block: "center", inline: "center" });
      const box = element.getBoundingClientRect();
      return { x: box.x + box.width / 2, y: box.y + box.height / 2, width: box.width, height: box.height };
    })()`,
  );
  if (!rect) return null;
  await clickAt(client, sessionId, rect.x, rect.y);
  return rect;
}

function buttonRectExpression(text, exact = true) {
  return `(() => {
    const text = ${JSON.stringify(text)};
    const exact = ${exact ? "true" : "false"};
    const buttons = [...document.querySelectorAll("button")];
    const element = buttons.find((button) => {
      const label = ((button.getAttribute("aria-label") || button.innerText || button.textContent || "").replace(/\\s+/gu, " ").trim());
      return exact ? label === text : label.includes(text);
    });
    if (!element) return null;
    element.scrollIntoView({ block: "center", inline: "center" });
    const box = element.getBoundingClientRect();
    return { x: box.x + box.width / 2, y: box.y + box.height / 2, width: box.width, height: box.height, disabled: Boolean(element.disabled) };
  })()`;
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
    `CDP endpoint ${port}`,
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
    "VS Code workbench target",
  );
  const attached = await client.send("Target.attachToTarget", {
    targetId: target.targetId,
    flatten: true,
  });
  const pageSession = attached.sessionId;
  await client.send("Runtime.enable", {}, pageSession);
  await client.send("Page.enable", {}, pageSession);
  await client.send("Network.enable", {}, pageSession);
  await waitFor(
    async () =>
      (await evaluate(
        client,
        pageSession,
        `Boolean(document.querySelector(".monaco-workbench")) && document.readyState === "complete"`,
      )) === true,
    120_000,
    500,
    "VS Code workbench readiness",
  );
  await delay(1500);
  return { pageSession, targetUrl: target.url };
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
  for (let attempt = 0; attempt < 3 && !paletteOpen; attempt += 1) {
    try {
      await client.send("Page.bringToFront", {}, pageSession);
    } catch {
      // the page may still be settling
    }
    await clickAt(client, pageSession, 600, 300);
    await delay(300 + attempt * 500);
    await pressKey(client, pageSession, {
      key: "P",
      code: "KeyP",
      virtualKeyCode: 80,
      modifiers: 10,
    });
    paletteOpen = await waitFor(
      async () => (await evaluate(client, pageSession, paletteVisibleExpression)) === true,
      15_000,
      300,
      "Command Palette open",
    ).catch(() => false);
  }
  assert(paletteOpen, "the Command Palette did not open from Ctrl+Shift+P");
  await client.send("Input.insertText", { text: commandTitle }, pageSession);
  const rows = await waitFor(
    async () => {
      const value = await evaluate(client, pageSession, paletteRowsExpression);
      return Array.isArray(value) && value.length > 0 ? value : null;
    },
    15_000,
    300,
    `Command Palette results for ${commandTitle}`,
  );
  await pressKey(client, pageSession, { key: "Enter", code: "Enter", virtualKeyCode: 13 });
  return rows;
}

async function runNativeFolderDialog(folderPath, timeoutMs) {
  const dialogHelper = path.join(
    repoRoot,
    "scripts",
    "dsh-for-vscode",
    "f10-native-folder-dialog.ps1",
  );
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
        result: { ok: false, error: error instanceof Error ? error.message : String(error) },
        stderr,
      });
    });
    child.once("close", (code) => {
      let parsed = null;
      for (const line of stdout.split(/\r?\n/u).map((value) => value.trim())) {
        if (line === "") continue;
        try {
          parsed = JSON.parse(line);
        } catch {
          // ignore non-JSON diagnostics
        }
      }
      resolve({
        status: code,
        result: parsed ?? { ok: false, error: "no-json", stdout: stdout.slice(-1000) },
        stderr: stderr.slice(-1000),
      });
    });
  });
}

function isProductShellTarget(target) {
  return (
    target.type === "iframe" &&
    target.url.startsWith("vscode-webview://") &&
    target.url.includes(`extensionId=${productExtensionId}`)
  );
}

async function waitForShellTarget(client, timeoutMs) {
  return await waitFor(
    async () => {
      const targets = (await client.send("Target.getTargets")).targetInfos;
      return targets.find(isProductShellTarget) ?? null;
    },
    timeoutMs,
    500,
    "DSH Chat webview shell target",
  );
}

/**
 * Find the real Chat shell document among VS Code's webview targets.
 *
 * The target carrying `extensionId` is not necessarily the document with the
 * product's `<iframe id="frame">`; VS Code exposes a wrapper target too. Scan
 * all vscode-webview iframe targets (newest first) and return the origin of the
 * first loopback frame URL found.
 */
async function readShellFrameOrigin(client) {
  const targets = (await client.send("Target.getTargets")).targetInfos.filter(
    (target) => target.type === "iframe" && target.url.startsWith("vscode-webview://"),
  );
  for (const target of targets.reverse()) {
    try {
      const attached = await client.send("Target.attachToTarget", {
        targetId: target.targetId,
        flatten: true,
      });
      const sessionId = attached.sessionId;
      await client.send("Runtime.enable", {}, sessionId);
      const src = await evaluate(
        client,
        sessionId,
        `(() => document.getElementById("frame")?.getAttribute("src") || null)()`,
      );
      if (typeof src === "string" && src.startsWith("http://127.0.0.1:")) {
        return new URL(src).origin;
      }
    } catch {
      // a webview target that is not the product shell; try the next one
    }
  }
  return null;
}

function isDshTargetForOrigin(target, origin) {
  if (target.type !== "iframe") return false;
  try {
    return new URL(target.url).origin === origin;
  } catch {
    return false;
  }
}

async function attachDshDocument(client, expectedOrigin, timeoutMs) {
  return await waitFor(
    async () => {
      const targets = (await client.send("Target.getTargets")).targetInfos.filter((target) =>
        isDshTargetForOrigin(target, expectedOrigin),
      );
      const target = targets[targets.length - 1];
      if (!target) return null;
      try {
        const attached = await client.send("Target.attachToTarget", {
          targetId: target.targetId,
          flatten: true,
        });
        const sessionId = attached.sessionId;
        await client.send("Runtime.enable", {}, sessionId);
        await client.send("Page.enable", {}, sessionId);
        await client.send("Network.enable", {}, sessionId);
        const title = await evaluate(client, sessionId, "document.title");
        return {
          sessionId,
          targetId: target.targetId,
          origin: new URL(target.url).origin,
          title,
        };
      } catch {
        return null;
      }
    },
    timeoutMs,
    500,
    `real DSH document for ${expectedOrigin}`,
  );
}

function createDshHandle(client, initial, expectedOrigin) {
  const handle = {
    sessionId: initial.sessionId,
    origin: initial.origin,
    title: initial.title,
    async eval(expression) {
      try {
        return await evaluate(client, handle.sessionId, expression);
      } catch {
        const next = await attachDshDocument(client, expectedOrigin, 60_000);
        handle.sessionId = next.sessionId;
        handle.origin = next.origin;
        handle.title = next.title;
        return await evaluate(client, handle.sessionId, expression);
      }
    },
  };
  return handle;
}

async function captureScreenshot(client, sessionId, filePath) {
  try {
    await client.send("Page.enable", {}, sessionId).catch(() => {});
    const result = await client.send(
      "Page.captureScreenshot",
      { format: "png", fromSurface: true },
      sessionId,
    );
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, Buffer.from(result.data, "base64"));
    return filePath;
  } catch {
    return null;
  }
}

async function waitForComposer(dsh, timeoutMs) {
  return await waitFor(
    async () =>
      (await dsh.eval(`Boolean(document.querySelector(${JSON.stringify(composerSelector)}))`)) ===
      true,
    timeoutMs,
    500,
    "real DSH composer",
  );
}

async function dismissOptionalGetStartedModal(dsh) {
  const modal = await waitFor(
    async () =>
      await dsh.eval(`(() => {
        const dialog = document.querySelector('[role="dialog"]');
        if (!dialog) return null;
        const text = dialog.innerText || "";
        const close = dialog.querySelector('button[aria-label="Close"]');
        if (!close) return null;
        return {
          known: text.includes("Sign in to your DeepSeek account") && text.includes("Add API Key"),
          close: (() => {
            const box = close.getBoundingClientRect();
            return { x: box.x + box.width / 2, y: box.y + box.height / 2, width: box.width, height: box.height };
          })(),
          text: text.slice(0, 500),
        };
      })()`),
    8_000,
    250,
    "optional Get started modal",
  ).catch(() => null);
  if (!modal) return { present: false, dismissed: false };
  if (!modal.known || !modal.close) return { present: true, dismissed: false, text: modal.text };
  await clickAt(dsh.client, dsh.sessionId, modal.close.x, modal.close.y);
  await waitFor(
    async () => (await dsh.eval(`Boolean(document.querySelector('[role="dialog"]'))`)) === false,
    10_000,
    250,
    "Get started modal dismissal",
  );
  return { present: true, dismissed: true };
}

async function clickNamedButton(dsh, name, exact = true) {
  const rect = await waitFor(
    async () => {
      const value = await rectOf(dsh.client, dsh.sessionId, buttonRectExpression(name, exact));
      return value && !value.disabled ? value : null;
    },
    30_000,
    300,
    `button ${name}`,
  );
  await clickAt(dsh.client, dsh.sessionId, rect.x, rect.y);
}

async function adoptWorkspace(dsh, directory) {
  const previousSessionId = await currentSessionId(dsh);
  await clickNamedButton(dsh, "Add workspace");
  const dialogPredicate = async () =>
    (await dsh.eval(`(() => {
      const dialogs = [...document.querySelectorAll('[role="dialog"]')];
      return dialogs.some((dialog) => (dialog.innerText || "").includes("Select Workspace Directory"));
    })()`)) === true;
  try {
    await waitFor(dialogPredicate, 5_000, 250, "Select Workspace Directory dialog");
  } catch {
    // Some webview/pointer combinations do not deliver the synthetic mouse
    // press to React. A DOM click on the same accessible button is a narrow
    // fallback; it still drives the real shipped UI and creates a real Session.
    await dsh
      .eval(`(() => {
        const button = [...document.querySelectorAll("button")].find((entry) => {
          const label = (entry.getAttribute("aria-label") || entry.textContent || "")
            .replace(/\\s+/gu, " ")
            .trim();
          return label === "Add workspace";
        });
        if (!button) return false;
        button.click();
        return true;
      })()`)
      .catch(() => false);
    try {
      await waitFor(dialogPredicate, 30_000, 300, "Select Workspace Directory dialog");
    } catch (error) {
      const diagnostics = await dsh.eval(`(() => {
        const buttons = [...document.querySelectorAll("button")].map((button) => ({
          label: button.getAttribute("aria-label"),
          text: (button.textContent || "").replace(/\\s+/gu, " ").trim().slice(0, 120),
          disabled: Boolean(button.disabled),
        }));
        const dialogs = [...document.querySelectorAll('[role="dialog"]')].map((dialog) => ({
          text: (dialog.textContent || "").replace(/\\s+/gu, " ").trim().slice(0, 1500),
          buttons: [...dialog.querySelectorAll("button")].map((button) => ({
            label: button.getAttribute("aria-label"),
            text: (button.textContent || "").replace(/\\s+/gu, " ").trim().slice(0, 120),
          })),
        }));
        return {
          title: document.title,
          dialogs,
          buttons: buttons.slice(0, 80),
          bodyTail: (document.body?.textContent || "").replace(/\\s+/gu, " ").slice(-2000),
        };
      })()`);
      throw new Error(
        `${error instanceof Error ? error.message : String(error)}; diagnostics=${JSON.stringify(diagnostics).slice(0, 6000)}`,
      );
    }
  }
  await clickNamedButton(dsh, "Edit path");
  await waitFor(
    async () =>
      (await dsh.eval(
        `Boolean(document.querySelector('[role="dialog"] input[aria-label="Edit path"]'))`,
      )) === true,
    10_000,
    250,
    "workspace path input",
  );
  const inputSelector = '[role="dialog"] input[aria-label="Edit path"]';
  await clickSelector(dsh.client, dsh.sessionId, inputSelector);
  await pressKey(dsh.client, dsh.sessionId, {
    key: "A",
    code: "KeyA",
    virtualKeyCode: 65,
    modifiers: 2,
  });
  await dsh.client.send("Input.insertText", { text: directory }, dsh.sessionId);
  const entered = await dsh.eval(
    `document.querySelector(${JSON.stringify(inputSelector)})?.value || ""`,
  );
  if (entered !== directory) {
    await dsh.eval(`(() => {
      const input = document.querySelector(${JSON.stringify(inputSelector)});
      if (!input) return false;
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
      setter.call(input, ${JSON.stringify(directory)});
      input.dispatchEvent(new Event("input", { bubbles: true }));
      return true;
    })()`);
  }
  await pressKey(dsh.client, dsh.sessionId, { key: "Enter", code: "Enter", virtualKeyCode: 13 });
  await waitFor(
    async () =>
      (await dsh.eval(`Boolean(document.querySelector(${JSON.stringify(inputSelector)}))`)) ===
      false,
    30_000,
    250,
    "workspace path acceptance",
  );
  await clickNamedButton(dsh, "Open");
  await waitFor(
    async () =>
      (await dsh.eval(`(() => {
        const dialog = document.querySelector('[role="dialog"]');
        return !dialog || !dialog.innerText.includes("Select Workspace Directory");
      })()`)) === true,
    30_000,
    300,
    "workspace picker close",
  );
  await waitForComposer(dsh, 30_000);
  await waitFor(
    async () => {
      const current = await currentSessionId(dsh);
      return typeof current === "string" && current !== "" && current !== previousSessionId
        ? current
        : null;
    },
    60_000,
    500,
    `new Session selection after adopting ${directory}`,
  );
  return await dsh.eval(`(() => {
    const raw = localStorage.getItem("dsh.sessions.current");
    if (!raw) return null;
    try { return JSON.parse(raw)?.sessionId ?? null; } catch { return null; }
  })()`);
}

async function typeDraft(dsh, text) {
  await waitFor(
    async () =>
      (await dsh.eval(`(() => {
        const input = document.querySelector(${JSON.stringify(composerSelector)});
        return Boolean(
          input &&
          input.getAttribute("contenteditable") === "true" &&
          input.getAttribute("aria-disabled") !== "true"
        );
      })()`)) === true,
    30_000,
    200,
    "composer editable",
  );
  const composerRect = await waitFor(
    async () =>
      await rectOf(
        dsh.client,
        dsh.sessionId,
        `(() => {
          const input = document.querySelector(${JSON.stringify(composerSelector)});
          if (!input) return null;
          input.scrollIntoView({ block: "center", inline: "center" });
          const box = input.getBoundingClientRect();
          return { x: box.x + box.width / 2, y: box.y + box.height / 2, width: box.width, height: box.height };
        })()`,
      ),
    30_000,
    300,
    "composer rect",
  );
  await clickAt(dsh.client, dsh.sessionId, composerRect.x, composerRect.y);
  await waitFor(
    async () =>
      (await dsh.eval(`(() => {
        const active = document.activeElement;
        return Boolean(active && active.getAttribute && active.getAttribute("data-composer-input") === "true");
      })()`)) === true,
    10_000,
    250,
    "composer focus",
  );
  let reached = false;
  let lastError = null;
  for (let attempt = 0; attempt < 3 && !reached; attempt += 1) {
    if (attempt > 0) {
      const retryRect = await rectOf(
        dsh.client,
        dsh.sessionId,
        `(() => {
          const input = document.querySelector(${JSON.stringify(composerSelector)});
          if (!input) return null;
          input.scrollIntoView({ block: "center", inline: "center" });
          const box = input.getBoundingClientRect();
          return { x: box.x + box.width / 2, y: box.y + box.height / 2, width: box.width, height: box.height };
        })()`,
      );
      if (retryRect) await clickAt(dsh.client, dsh.sessionId, retryRect.x, retryRect.y);
      await waitFor(
        async () =>
          (await dsh.eval(`(() => {
            const active = document.activeElement;
            return Boolean(active && active.getAttribute && active.getAttribute("data-composer-input") === "true");
          })()`)) === true,
        5_000,
        200,
        "composer refocus",
      ).catch(() => {});
    }
    await dsh.client.send("Input.insertText", { text }, dsh.sessionId);
    try {
      reached = await waitFor(
        async () =>
          (await dsh.eval(`(() => {
            const input = document.querySelector(${JSON.stringify(composerSelector)});
            return Boolean(input && (input.innerText || "").includes(${JSON.stringify(text)}));
          })()`)) === true,
        3_000,
        200,
        "draft text in composer",
      );
    } catch (error) {
      lastError = error;
    }
  }
  if (!reached) {
    const diagnostic = await dsh
      .eval(`(() => {
      const input = document.querySelector(${JSON.stringify(composerSelector)});
      return {
        text: input ? (input.innerText || "").slice(0, 500) : null,
        disabled: input ? input.getAttribute("aria-disabled") : null,
        active: document.activeElement ? document.activeElement.outerHTML.slice(0, 500) : null,
      };
    })()`)
      .catch(() => null);
    throw new Error(
      `draft text in composer timed out after 3 attempts${lastError instanceof Error ? `: ${lastError.message}` : ""}; diagnostic=${JSON.stringify(diagnostic)}`,
    );
  }
  return reached;
}

async function currentSessionId(dsh) {
  return await dsh.eval(`(() => {
    const raw = localStorage.getItem("dsh.sessions.current");
    if (!raw) return null;
    try {
      return JSON.parse(raw)?.sessionId ?? null;
    } catch {
      return null;
    }
  })()`);
}

async function waitForStableWorkspaceSession(window, workspace, timeoutMs = 90_000) {
  try {
    return await waitFor(
      async () => {
        const state = readJson(window.stateFile);
        const sync = state?.workspaceSync;
        const current = await currentSessionId(window.dsh).catch(() => null);
        if (
          !sync ||
          !current ||
          sync.dshSessionId !== current ||
          !samePath(sync.dshPath, workspace)
        ) {
          return null;
        }
        const catalogue = readWorkspaceCatalogue(state.host?.dshHome ?? "");
        const entry = catalogue.find((candidate) => samePath(candidate.path, workspace));
        if (!entry?.sessionIds.includes(current)) return null;
        return state;
      },
      timeoutMs,
      500,
      `stable workspace Session for window ${window.label}`,
    );
  } catch (error) {
    const state = readJson(window.stateFile);
    const current = await currentSessionId(window.dsh).catch(() => null);
    const catalogue = readWorkspaceCatalogue(state?.host?.dshHome ?? "");
    throw new Error(
      `${error instanceof Error ? error.message : String(error)}; diagnostic=${JSON.stringify({
        window: window.label,
        currentSessionId: current,
        workspaceSync: state?.workspaceSync ?? null,
        catalogue,
      }).slice(0, 5000)}`,
    );
  }
}

async function clearComposer(dsh) {
  await waitFor(
    async () =>
      (await dsh.eval(`(() => {
        const input = document.querySelector(${JSON.stringify(composerSelector)});
        return Boolean(
          input &&
          input.getAttribute("contenteditable") === "true" &&
          input.getAttribute("aria-disabled") !== "true"
        );
      })()`)) === true,
    30_000,
    200,
    "composer editable for clearing",
  );
  await waitFor(
    async () => (await clickSelector(dsh.client, dsh.sessionId, composerSelector)) !== null,
    30_000,
    300,
    "composer for clearing",
  );
  await pressKey(dsh.client, dsh.sessionId, {
    key: "A",
    code: "KeyA",
    virtualKeyCode: 65,
    modifiers: 2,
  });
  await pressKey(dsh.client, dsh.sessionId, {
    key: "Backspace",
    code: "Backspace",
    virtualKeyCode: 8,
  });
  await waitFor(
    async () =>
      (await dsh.eval(`(() => {
        const input = document.querySelector(${JSON.stringify(composerSelector)});
        return !input || (input.innerText || "").trim() === "";
      })()`)) === true,
    10_000,
    200,
    "composer clear",
  );
}

async function installPromptObserver(dsh) {
  await dsh.eval(`(() => {
    if (window.__ssnSharedHostPocObserver) return true;
    const originalFetch = window.fetch.bind(window);
    const records = [];
    window.__ssnSharedHostPocObserver = { records };
    window.fetch = async (...args) => {
      const response = await originalFetch(...args);
      try {
        const input = args[0];
        const rawUrl = typeof input === "string" ? input : input && input.url ? input.url : "";
        const url = new URL(rawUrl, location.href);
        if (url.pathname.endsWith("/api/session/prompt")) {
          let requestBody = null;
          try {
            requestBody = args[1] && typeof args[1].body === "string" ? args[1].body : null;
          } catch {
            requestBody = null;
          }
          let responseBody = null;
          try {
            responseBody = await response.clone().json();
          } catch {
            responseBody = null;
          }
          records.push({
            at: Date.now(),
            path: url.pathname,
            requestBody,
            status: response.status,
            responseBody,
          });
        }
      } catch {
        // Observation must never break the real browser request.
      }
      return response;
    };
    return true;
  })()`);
}

async function promptRecords(dsh) {
  return (await dsh.eval(`window.__ssnSharedHostPocObserver?.records?.slice(-50) ?? []`)) ?? [];
}

async function submitPrompt(dsh, text, timeoutMs = 60_000) {
  await installPromptObserver(dsh);
  await clearComposer(dsh);
  await typeDraft(dsh, text);
  const submittedAt = Date.now();
  await pressKey(dsh.client, dsh.sessionId, {
    key: "Enter",
    code: "Enter",
    virtualKeyCode: 13,
  });
  let record = await waitFor(
    async () =>
      (await promptRecords(dsh)).find(
        (entry) => typeof entry.requestBody === "string" && entry.requestBody.includes(text),
      ) ?? null,
    8_000,
    200,
    `prompt admission request for ${text}`,
  ).catch(() => null);
  if (!record) {
    const sendRect = await rectOf(
      dsh.client,
      dsh.sessionId,
      buttonRectExpression("Send message", true),
    ).catch(() => null);
    if (sendRect && !sendRect.disabled) {
      await clickAt(dsh.client, dsh.sessionId, sendRect.x, sendRect.y);
    }
    record = await waitFor(
      async () =>
        (await promptRecords(dsh)).find(
          (entry) => typeof entry.requestBody === "string" && entry.requestBody.includes(text),
        ) ?? null,
      timeoutMs,
      250,
      `prompt admission request for ${text}`,
    );
  }
  let wire;
  try {
    wire = JSON.parse(record.requestBody);
  } catch {
    wire = null;
  }
  const payload = wire?.payload?.args?.request ?? wire?.request ?? wire;
  assert(record.status === 200, `prompt admission returned HTTP ${record.status}`);
  assert(
    record.responseBody?.result?.ok === true,
    `prompt admission failed: ${JSON.stringify(record.responseBody)}`,
  );
  assert(
    record.responseBody.result.value?.accepted === true,
    "Host did not acknowledge prompt admission",
  );
  assert(
    typeof payload?.sessionId === "string" && payload.sessionId !== "",
    `prompt wire payload has no sessionId: ${JSON.stringify(wire).slice(0, 1200)}`,
  );
  await waitFor(
    async () =>
      (await dsh.eval(`(() => {
        const input = document.querySelector(${JSON.stringify(composerSelector)});
        return Boolean(
          input &&
          input.getAttribute("contenteditable") === "true" &&
          input.getAttribute("aria-disabled") !== "true"
        );
      })()`)) === true,
    30_000,
    200,
    `composer idle after prompt ${text}`,
  );
  return {
    prompt: text,
    requestId: typeof payload.requestId === "string" ? payload.requestId : null,
    sessionId: payload.sessionId,
    status: record.status,
    accepted: true,
    submittedAt,
    observedAt: record.at,
  };
}

function decompressZstdFrames(buffer) {
  const parts = [];
  let offset = 0;
  while (offset < buffer.length) {
    const start = offset;
    if (buffer.length - offset < 4 || buffer.readUInt32LE(offset) !== 4247762216) break;
    offset += 4;
    if (offset >= buffer.length) break;
    const descriptor = buffer.readUInt8(offset);
    offset += 1;
    if ((descriptor & 24) !== 0) break;
    const contentSizeFlag = descriptor >>> 6;
    const singleSegment = (descriptor & 32) !== 0;
    const checksum = (descriptor & 4) !== 0;
    const dictionaryFlag = descriptor & 3;
    const dictionaryBytes = dictionaryFlag === 3 ? 4 : dictionaryFlag;
    const contentSizeBytes = contentSizeFlag === 0 ? (singleSegment ? 1 : 0) : 1 << contentSizeFlag;
    offset += (singleSegment ? 0 : 1) + dictionaryBytes + contentSizeBytes;
    let complete = false;
    let torn = false;
    for (;;) {
      if (buffer.length - offset < 3) {
        torn = true;
        break;
      }
      const blockHeader = buffer.readUIntLE(offset, 3);
      offset += 3;
      const lastBlock = (blockHeader & 1) !== 0;
      const blockType = (blockHeader >>> 1) & 3;
      const blockSize = blockHeader >>> 3;
      if (blockType === 3) {
        torn = true;
        break;
      }
      const payloadBytes = blockType === 1 ? 1 : blockSize;
      if (buffer.length - offset < payloadBytes) {
        torn = true;
        break;
      }
      offset += payloadBytes;
      if (lastBlock) {
        complete = true;
        break;
      }
    }
    if (!complete) break;
    if (checksum) {
      if (buffer.length - offset < 4) break;
      offset += 4;
    }
    try {
      parts.push(zstdDecompressSync(buffer.subarray(start, offset)));
    } catch {
      break;
    }
    if (torn) break;
  }
  return Buffer.concat(parts).toString("utf8");
}

function readDshSessionLogs(dshHome) {
  const root = path.join(dshHome, "sessions");
  const result = new Map();
  if (!fs.existsSync(root)) return result;
  const files = [];
  const pending = [root];
  while (pending.length > 0) {
    const directory = pending.pop();
    let entries;
    try {
      entries = fs.readdirSync(directory, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const fullPath = path.join(directory, entry.name);
      if (entry.isDirectory()) pending.push(fullPath);
      else if (
        entry.isFile() &&
        /^session(?:\.v[1-9][0-9]*)?\.jsonl(?:\.zstd)?$/u.test(entry.name)
      ) {
        files.push(fullPath);
      }
    }
  }
  for (const filePath of files) {
    let text;
    try {
      const raw = fs.readFileSync(filePath);
      text = filePath.endsWith(".zstd") ? decompressZstdFrames(raw) : raw.toString("utf8");
    } catch {
      continue;
    }
    const firstLine = text.split(/\r?\n/u).find((line) => line.trim() !== "");
    if (!firstLine) continue;
    let header;
    try {
      header = JSON.parse(firstLine);
    } catch {
      continue;
    }
    if (header?.type !== "session" || typeof header.id !== "string") continue;
    const previous = result.get(header.id);
    result.set(header.id, {
      id: header.id,
      cwd: typeof header.cwd === "string" ? header.cwd : (previous?.cwd ?? null),
      files: [...(previous?.files ?? []), path.relative(root, filePath).replaceAll("\\", "/")],
      text: `${previous?.text ?? ""}\n${text}`,
    });
  }
  return result;
}

function readWorkspaceCatalogue(dshHome) {
  const data = readJson(path.join(dshHome, "storages", "workspace.json"));
  const workspaces = data?.tables?.workspaces;
  if (!workspaces || typeof workspaces !== "object") return [];
  return Object.values(workspaces).map((workspace) => ({
    path: typeof workspace.path === "string" ? workspace.path : null,
    title: typeof workspace.title === "string" ? workspace.title : null,
    sessionIds: Array.isArray(workspace.sessionIds)
      ? workspace.sessionIds.filter((id) => typeof id === "string")
      : [],
  }));
}

async function sendC3Open(window, filePath) {
  const state = readJson(window.stateFile);
  const context = state?.bridgeContext;
  assert(
    context?.instanceId && context.nonce && context.source && context.frameOrigin,
    `window ${window.label} has no live bridge context`,
  );
  const requestId = `p2-c3-${randomUUID()}`;
  const message = {
    type: "ca/editor.open",
    protocolVersion: "1.0",
    requestId,
    instanceId: context.instanceId,
    nonce: context.nonce,
    source: context.source,
    frameOrigin: context.frameOrigin,
    target: { uri: pathToFileURL(filePath).href, line: 1, column: 1 },
  };
  await window.dsh.eval(`window.parent.postMessage(${JSON.stringify(message)}, "*"); true`);
  const updated = await waitFor(
    async () => {
      const current = readJson(window.stateFile);
      return current?.bridgeLastResult?.requestId === requestId ? current : null;
    },
    30_000,
    250,
    `C3 bridge result for window ${window.label}`,
  );
  assert(
    updated.bridgeLastResult.ok === true,
    `C3 editor bridge refused window ${window.label}'s file: ${String(updated.bridgeLastResult.error)}`,
  );
  await waitFor(
    async () => {
      const current = readJson(window.stateFile);
      return samePath(current?.activeEditorPath, filePath) ? current : null;
    },
    20_000,
    250,
    `active editor routing for window ${window.label}`,
  );
  return { requestId, ok: true, activeEditorPath: filePath };
}

async function runPhase2Scenario(options) {
  const { windows, host, workspaceA, workspaceA2, workspaceB, timeline, result } = options;
  const a = windows.a;
  const b = windows.b;
  const token = randomUUID().slice(0, 8);
  const prompts = {
    a1: `SSN-P2-A1-${token}`,
    b1: `SSN-P2-B1-${token}`,
    a2: `SSN-P2-A2-${token}`,
    concurrentA: `SSN-P2-CONCURRENT-A-${token}`,
    concurrentB: `SSN-P2-CONCURRENT-B-${token}`,
    interleavedA1: `SSN-P2-INTERLEAVED-A1-${token}`,
    interleavedB: `SSN-P2-INTERLEAVED-B-${token}`,
    interleavedA2: `SSN-P2-INTERLEAVED-A2-${token}`,
  };
  result.prompts = [];
  result.checks = {};

  await installPromptObserver(a.dsh);
  await installPromptObserver(b.dsh);
  // Let both clients' Session selection settle before treating it as the
  // business-state baseline. This is also the isolation gate: a newly opened
  // window must not select another window's active Session and move its cwd.
  const stableA = await waitForStableWorkspaceSession(a, workspaceA, 30_000);
  const stableB = await waitForStableWorkspaceSession(b, workspaceB, 30_000);
  const a1Session = stableA.workspaceSync.dshSessionId;
  const b1Session = stableB.workspaceSync.dshSessionId;
  assert(a1Session && b1Session && a1Session !== b1Session, "Phase 2 initial Sessions are invalid");
  result.preSwitchSessions = {
    a1: a1Session,
    b1: b1Session,
    aWorkspaceSync: {
      state: stableA.workspaceSync.state,
      dshPath: stableA.workspaceSync.dshPath,
      dshSessionId: stableA.workspaceSync.dshSessionId,
    },
    bWorkspaceSync: {
      state: stableB.workspaceSync.state,
      dshPath: stableB.workspaceSync.dshPath,
      dshSessionId: stableB.workspaceSync.dshSessionId,
    },
  };
  result.initialSessions = { a1: a1Session, b1: b1Session };
  timeline.push({
    at: new Date().toISOString(),
    event: "phase2.initial-sessions",
    detail: result.initialSessions,
  });

  const firstA1 = await submitPrompt(a.dsh, prompts.a1);
  assert(firstA1.sessionId === a1Session, "A1 prompt did not route to A1 Session");
  result.prompts.push({ window: "a", phase: "initial-a1", ...firstA1 });
  const firstB1 = await submitPrompt(b.dsh, prompts.b1);
  assert(firstB1.sessionId === b1Session, "B1 prompt did not route to B1 Session");
  result.prompts.push({ window: "b", phase: "initial-b1", ...firstB1 });

  // A adopts A2 through the real DSH Workspace picker. This changes A's
  // Host-global Workspace catalogue membership and A's client-local Session
  // selection; B's VS Code workspace binding and selected Session must not move.
  await a.client.send("Page.bringToFront", {}, a.pageSession).catch(() => {});
  await adoptWorkspace(a.dsh, workspaceA2);
  const switched = await waitFor(
    async () => {
      const state = readJson(a.stateFile);
      const sync = state?.workspaceSync;
      return sync &&
        typeof sync.dshSessionId === "string" &&
        sync.dshSessionId !== a1Session &&
        samePath(sync.dshPath, workspaceA2)
        ? state
        : null;
    },
    150_000,
    500,
    "A2 Session/cwd after DSH Workspace switch",
  );
  const a2Session = await currentSessionId(a.dsh);
  assert(a2Session && a2Session !== a1Session, "A did not switch to a new A2 Session");
  assert(
    switched.workspaceSync.dshSessionId === a2Session,
    "A2 state-file Session does not match A's client-local current Session",
  );
  const bAfterSwitch = readJson(b.stateFile);
  assert(
    (await currentSessionId(b.dsh)) === b1Session,
    "A's Workspace switch changed B's client-local current Session",
  );
  assert(
    samePath(bAfterSwitch?.workspaceSync?.targetPath, workspaceB) &&
      samePath(bAfterSwitch?.workspaceSync?.dshPath, workspaceB) &&
      bAfterSwitch?.workspaceSync?.dshSessionId === b1Session,
    "A's Workspace switch changed B's Workspace/cwd/Session projection",
  );
  result.afterWorkspaceSwitch = {
    aSession: a2Session,
    bSession: b1Session,
    aWorkspaceSync: {
      state: switched.workspaceSync.state,
      dshPath: switched.workspaceSync.dshPath,
      dshSessionId: switched.workspaceSync.dshSessionId,
      targetPath: switched.workspaceSync.targetPath,
    },
    bWorkspaceSync: {
      state: bAfterSwitch.workspaceSync.state,
      dshPath: bAfterSwitch.workspaceSync.dshPath,
      dshSessionId: bAfterSwitch.workspaceSync.dshSessionId,
      targetPath: bAfterSwitch.workspaceSync.targetPath,
    },
  };
  timeline.push({
    at: new Date().toISOString(),
    event: "phase2.workspace-switch",
    detail: result.afterWorkspaceSwitch,
  });

  const a2Label = path.basename(workspaceA2);
  const bSeesA2 = await waitFor(
    async () =>
      (await b.dsh.eval(
        `(document.body?.textContent || "").includes(${JSON.stringify(a2Label)})`,
      )) === true,
    30_000,
    500,
    "A2 Workspace label in B's Host-global Workspace catalogue UI",
  );
  result.bSeesA2WorkspaceLabel = bSeesA2;

  const secondA2 = await submitPrompt(a.dsh, prompts.a2);
  assert(secondA2.sessionId === a2Session, "A2 prompt did not route to A2 Session");
  result.prompts.push({ window: "a", phase: "a2", ...secondA2 });

  const concurrentStartedAt = Date.now();
  const [concurrentA, concurrentB] = await Promise.all([
    submitPrompt(a.dsh, prompts.concurrentA),
    submitPrompt(b.dsh, prompts.concurrentB),
  ]);
  assert(
    concurrentA.sessionId === a2Session && concurrentB.sessionId === b1Session,
    "concurrent prompts did not route to their originating Sessions",
  );
  result.concurrent = {
    startedAt: concurrentStartedAt,
    finishedAt: Date.now(),
    a: concurrentA,
    b: concurrentB,
  };
  result.prompts.push(
    { window: "a", phase: "concurrent", ...concurrentA },
    { window: "b", phase: "concurrent", ...concurrentB },
  );

  const interleavedA1 = await submitPrompt(a.dsh, prompts.interleavedA1);
  assert(interleavedA1.sessionId === a2Session, "first interleaved A prompt routed incorrectly");
  const interleavedB = await submitPrompt(b.dsh, prompts.interleavedB);
  assert(interleavedB.sessionId === b1Session, "interleaved B prompt routed incorrectly");
  const interleavedA2 = await submitPrompt(a.dsh, prompts.interleavedA2);
  assert(interleavedA2.sessionId === a2Session, "second interleaved A prompt routed incorrectly");
  result.interleaved = {
    aFirst: interleavedA1,
    b: interleavedB,
    aSecond: interleavedA2,
  };
  result.prompts.push(
    { window: "a", phase: "interleaved", ...interleavedA1 },
    { window: "b", phase: "interleaved", ...interleavedB },
    { window: "a", phase: "interleaved", ...interleavedA2 },
  );

  const expected = [
    { sessionId: a1Session, prompt: prompts.a1, window: "a" },
    { sessionId: b1Session, prompt: prompts.b1, window: "b" },
    { sessionId: a2Session, prompt: prompts.a2, window: "a" },
    { sessionId: a2Session, prompt: prompts.concurrentA, window: "a" },
    { sessionId: b1Session, prompt: prompts.concurrentB, window: "b" },
    { sessionId: a2Session, prompt: prompts.interleavedA1, window: "a" },
    { sessionId: b1Session, prompt: prompts.interleavedB, window: "b" },
    { sessionId: a2Session, prompt: prompts.interleavedA2, window: "a" },
  ];
  const logs = await waitFor(
    async () => {
      const current = readDshSessionLogs(host.dshHome);
      return expected.every((entry) => current.get(entry.sessionId)?.text.includes(entry.prompt))
        ? current
        : null;
    },
    45_000,
    500,
    "persisted Session history for all admitted prompts",
  );
  const sessionEvidence = {};
  for (const [id, windowLabel, workspace] of [
    [a1Session, "a", workspaceA],
    [a2Session, "a", workspaceA2],
    [b1Session, "b", workspaceB],
  ]) {
    const log = logs.get(id);
    assert(log, `no persisted Session log found for ${id}`);
    assert(
      samePath(log.cwd, workspace),
      `Session ${id} cwd is ${String(log.cwd)}, expected ${workspace}`,
    );
    const own = expected.filter((entry) => entry.sessionId === id);
    const foreign = expected.filter((entry) => entry.sessionId !== id);
    const ownFound = own
      .filter((entry) => log.text.includes(entry.prompt))
      .map((entry) => entry.prompt);
    const foreignFound = foreign
      .filter((entry) => log.text.includes(entry.prompt))
      .map((entry) => entry.prompt);
    assert(ownFound.length === own.length, `Session ${id} is missing its own persisted prompts`);
    assert(foreignFound.length === 0, `Session ${id} contains another Session's prompt`);
    sessionEvidence[id] = {
      window: windowLabel,
      workspace,
      cwd: log.cwd,
      files: log.files,
      ownPromptsFound: ownFound.length,
      foreignPromptsFound: foreignFound.length,
    };
  }
  result.sessionHistory = sessionEvidence;

  const catalogue = await waitFor(
    async () => {
      const entries = readWorkspaceCatalogue(host.dshHome);
      const hasA1 = entries.some(
        (entry) => samePath(entry.path, workspaceA) && entry.sessionIds.includes(a1Session),
      );
      const hasA2 = entries.some(
        (entry) => samePath(entry.path, workspaceA2) && entry.sessionIds.includes(a2Session),
      );
      const hasB1 = entries.some(
        (entry) => samePath(entry.path, workspaceB) && entry.sessionIds.includes(b1Session),
      );
      return hasA1 && hasA2 && hasB1 ? entries : null;
    },
    30_000,
    500,
    "Host-global Workspace catalogue with A1/A2/B1 Sessions",
  );
  result.workspaceCatalogue = catalogue;

  const clientSelections = {
    a: await currentSessionId(a.dsh),
    b: await currentSessionId(b.dsh),
  };
  assert(clientSelections.a === a2Session, "A's client current Session is not A2");
  assert(clientSelections.b === b1Session, "B's client current Session changed");
  result.clientSelections = clientSelections;

  // C3: send one real shell-origin ca/editor.open from each window's DSH page
  // using that window's own EditorBridge context. This exercises the production
  // shell origin check + per-window EditorBridge routing; ca-mode itself does
  // not implement the B-side editor client hook (existing HOST.C3.08 blocker).
  const aMarker = path.join(workspaceA, "marker.txt");
  const bMarker = path.join(workspaceB, "marker.txt");
  const c3A = await sendC3Open(a, aMarker);
  const aEditorAfterC3A = readJson(a.stateFile)?.activeEditorPath ?? null;
  const bEditorAfterC3A = readJson(b.stateFile)?.activeEditorPath ?? null;
  assert(
    samePath(aEditorAfterC3A, aMarker),
    "A's C3 bridge did not open the file in A's own editor",
  );
  assert(!samePath(bEditorAfterC3A, aMarker), "A's C3 bridge routed a file into B's editor");
  const c3B = await sendC3Open(b, bMarker);
  const aEditorAfterC3B = readJson(a.stateFile)?.activeEditorPath ?? null;
  const bEditorAfterC3B = readJson(b.stateFile)?.activeEditorPath ?? null;
  assert(
    samePath(bEditorAfterC3B, bMarker),
    "B's C3 bridge did not open the file in B's own editor",
  );
  assert(samePath(aEditorAfterC3B, aMarker), "B's C3 bridge changed A's active editor");
  result.c3EditorBridge = {
    a: c3A,
    b: c3B,
    aEditorAfterAOpen: aEditorAfterC3A,
    bEditorAfterAOpen: bEditorAfterC3A,
    aEditorAfterBOpen: aEditorAfterC3B,
    bEditorAfterBOpen: bEditorAfterC3B,
    bClientHook: "BLOCKED_CA_MODE_HAS_NO_EDITOR_HOOK",
  };
  timeline.push({
    at: new Date().toISOString(),
    event: "phase2.c3-routing",
    detail: { a: c3A, b: c3B },
  });

  result.checks = {
    s00PreSwitchStableIsolation: Boolean(
      stableA.workspaceSync.dshSessionId === a1Session &&
        stableB.workspaceSync.dshSessionId === b1Session &&
        samePath(stableA.workspaceSync.dshPath, workspaceA) &&
        samePath(stableB.workspaceSync.dshPath, workspaceB),
    ),
    s01ThreeRealProjectsAndSessions: true,
    s02IndependentInitialSessions: a1Session !== b1Session,
    s03AWorkspaceSwitchToA2: Boolean(a2Session && a2Session !== a1Session),
    s04BSessionCwdHistoryUnchanged: Boolean(
      (await currentSessionId(b.dsh)) === b1Session &&
        samePath(bAfterSwitch.workspaceSync.dshPath, workspaceB) &&
        sessionEvidence[b1Session].foreignPromptsFound === 0,
    ),
    s05ConcurrentPromptAdmission: Boolean(
      concurrentA.accepted &&
        concurrentB.accepted &&
        concurrentA.sessionId === a2Session &&
        concurrentB.sessionId === b1Session,
    ),
    s06InterleavedPromptAdmission: Boolean(
      interleavedA1.accepted &&
        interleavedB.accepted &&
        interleavedA2.accepted &&
        interleavedA1.sessionId === a2Session &&
        interleavedB.sessionId === b1Session &&
        interleavedA2.sessionId === a2Session,
    ),
    s07HostGlobalWorkspaceCatalogue: Boolean(
      catalogue.some(
        (entry) => samePath(entry.path, workspaceA2) && entry.sessionIds.includes(a2Session),
      ),
    ),
    s08ClientCurrentSelectionIsolated: Boolean(
      clientSelections.a === a2Session && clientSelections.b === b1Session && bSeesA2,
    ),
    s09C3EditorBridgeRoutesToOriginatingWindow: Boolean(
      c3A.ok && c3B.ok && samePath(aEditorAfterC3B, aMarker) && samePath(bEditorAfterC3B, bMarker),
    ),
    s10ActualCwdAndHistoryScoped: Boolean(
      sessionEvidence[a1Session].cwd &&
        sessionEvidence[a2Session].cwd &&
        sessionEvidence[b1Session].cwd &&
        Object.values(sessionEvidence).every(
          (entry) => entry.foreignPromptsFound === 0 && entry.ownPromptsFound > 0,
        ),
    ),
  };
  assert(Object.values(result.checks).every(Boolean), "one or more Phase 2 checks failed");
  result.modelResponses = "NOT_RUN";
  result.toolExecution = "NOT_RUN";
  result.reasonNoModel = "disposable DSH_HOME uses only a non-secret invalid placeholder key";
  result.status = "PASS";
  return result;
}

async function runPhase3Scenario(options) {
  const { windows, host, timeline, result, codeExecutable } = options;
  const a = windows.a;
  const b = windows.b;
  const token = randomUUID().slice(0, 8);
  const beforeA = await currentSessionId(a.dsh);
  const beforeB = await currentSessionId(b.dsh);
  const oldA = {
    mainPid: a.mainPid,
    extensionHostPid: a.extensionHostPid,
    adapterPort: a.adapterPort,
  };
  result.steps = { beforeA, beforeB, oldA };
  result.checks = {};

  await installPromptObserver(b.dsh);
  await closeWindow(a, timeline);
  const aClosed = {
    mainExited: a.exited,
    extensionHostAlive: isAlive(oldA.extensionHostPid),
    adapterPortClosed: oldA.adapterPort ? !(await isPortListening(oldA.adapterPort)) : null,
    hostStillListening: await isPortListening(host.port),
    hostStillAlive: isAlive(host.servicePid),
  };
  result.steps.aClosed = aClosed;
  const bAfterClose = await submitPrompt(b.dsh, `SSN-P3-B-AFTER-A-CLOSE-${token}`);
  const bSessionAfterClose = await currentSessionId(b.dsh);
  result.steps.bAfterClose = { ...bAfterClose, currentSessionId: bSessionAfterClose };

  await reopenWindow(a, { timeline, codeExecutable });
  await connectChatWindow(a, timeline);
  let restored = false;
  try {
    await waitFor(
      async () => ((await currentSessionId(a.dsh)) === beforeA ? true : null),
      60_000,
      500,
      `window ${a.label} Session restore after reopen`,
    );
    restored = true;
  } catch {
    restored = false;
  }
  const aAfterReopen = await currentSessionId(a.dsh);
  const bAfterReopen = await currentSessionId(b.dsh);
  const aStateAfterReopen = readJson(a.stateFile);
  await a.client.send("Page.bringToFront", {}, a.pageSession).catch(() => {});
  const aPromptAfterReopen = await submitPrompt(a.dsh, `SSN-P3-A-AFTER-REOPEN-${token}`);
  const bPromptAfterReopen = await submitPrompt(b.dsh, `SSN-P3-B-AFTER-REOPEN-${token}`);
  const hostAfter = {
    authority: host.authority,
    instanceId: host.instanceId,
    servicePid: host.servicePid,
    port: host.port,
    listening: await isPortListening(host.port),
    servicePidAlive: isAlive(host.servicePid),
  };
  const l01 = Boolean(
    aClosed.mainExited &&
      !aClosed.extensionHostAlive &&
      aClosed.adapterPortClosed &&
      bAfterClose.accepted &&
      bAfterClose.sessionId === beforeB,
  );
  const l02 = Boolean(
    a.extensionHostPid &&
      a.extensionHostPid !== oldA.extensionHostPid &&
      a.mainPid !== oldA.mainPid &&
      aStateAfterReopen?.host?.authority === host.authority &&
      hostAfter.listening &&
      hostAfter.servicePidAlive &&
      hostAfter.servicePid === host.servicePid,
  );
  const l03 = Boolean(
    restored && aAfterReopen === beforeA && aPromptAfterReopen.sessionId === beforeA,
  );
  const l04 = Boolean(
    bAfterReopen === beforeB &&
      bSessionAfterClose === beforeB &&
      bPromptAfterReopen.sessionId === beforeB,
  );
  let l05 = false;
  try {
    const reloadFacts = await reloadWindowForPhase3(a, timeline);
    await delay(3000);
    await connectChatWindow(a, timeline);
    let reloadRestored = false;
    try {
      await waitFor(
        async () => ((await currentSessionId(a.dsh)) === beforeA ? true : null),
        60_000,
        500,
        `window ${a.label} Session restore after Reload Window`,
      );
      reloadRestored = true;
    } catch {
      reloadRestored = false;
    }
    const aAfterReload = await currentSessionId(a.dsh);
    const bAfterReload = await currentSessionId(b.dsh);
    const aPromptAfterReload = await submitPrompt(a.dsh, `SSN-P3-A-AFTER-RELOAD-${token}`);
    const bPromptAfterReload = await submitPrompt(b.dsh, `SSN-P3-B-AFTER-RELOAD-${token}`);
    l05 = Boolean(
      reloadRestored &&
        reloadFacts.current.mainPid === reloadFacts.previous.mainPid &&
        reloadFacts.current.extensionHostPid !== reloadFacts.previous.extensionHostPid &&
        aAfterReload === beforeA &&
        bAfterReload === beforeB &&
        aPromptAfterReload.sessionId === beforeA &&
        bPromptAfterReload.sessionId === beforeB &&
        (await isPortListening(host.port)) &&
        isAlive(host.servicePid),
    );
    result.steps.reload = {
      previous: reloadFacts.previous,
      current: reloadFacts.current,
      restored: reloadRestored,
      aAfterReload,
      bAfterReload,
      aPromptAfterReload,
      bPromptAfterReload,
      hostStillListening: await isPortListening(host.port),
      hostStillAlive: isAlive(host.servicePid),
    };
  } catch (error) {
    result.steps.reload = {
      error: error instanceof Error ? error.message : String(error),
    };
  }
  let l13 = false;
  try {
    const beforeA13 = await currentSessionId(a.dsh);
    const beforeB13 = await currentSessionId(b.dsh);
    const memoryBefore = {
      host: processMemory(host.servicePid),
      aMain: processMemory(a.mainPid),
      aExtensionHost: processMemory(a.extensionHostPid),
      bMain: processMemory(b.mainPid),
      bExtensionHost: processMemory(b.extensionHostPid),
    };
    const cycles = [];
    for (let cycle = 1; cycle <= 3; cycle += 1) {
      const previous = {
        aMainPid: a.mainPid,
        aExtensionHostPid: a.extensionHostPid,
        bMainPid: b.mainPid,
        bExtensionHostPid: b.extensionHostPid,
        bSession: await currentSessionId(b.dsh),
      };
      const reloadFacts = await reloadWindowForPhase3(a, timeline);
      await delay(1500);
      await connectChatWindow(a, timeline);
      let restored = false;
      try {
        await waitFor(
          async () => ((await currentSessionId(a.dsh)) === beforeA13 ? true : null),
          60_000,
          500,
          `window ${a.label} Session restore after repeated reload ${cycle}`,
        );
        restored = true;
      } catch {
        restored = false;
      }
      const aSession = await currentSessionId(a.dsh);
      const bSession = await currentSessionId(b.dsh);
      cycles.push({
        cycle,
        previous,
        current: reloadFacts.current,
        restored,
        aSession,
        bSession,
        bSame: bSession === beforeB13,
        hostAlive: isAlive(host.servicePid),
        hostListening: await isPortListening(host.port),
      });
      if (!restored || bSession !== beforeB13) break;
    }
    const memoryAfter = {
      host: processMemory(host.servicePid),
      aMain: processMemory(a.mainPid),
      aExtensionHost: processMemory(a.extensionHostPid),
      bMain: processMemory(b.mainPid),
      bExtensionHost: processMemory(b.extensionHostPid),
    };
    const bPromptAfterRepeatedReload = await submitPrompt(
      b.dsh,
      `SSN-P3-B-AFTER-REPEATED-RELOAD-${token}`,
    );
    const aPromptAfterRepeatedReload = await submitPrompt(
      a.dsh,
      `SSN-P3-A-AFTER-REPEATED-RELOAD-${token}`,
    );
    l13 = Boolean(
      cycles.length === 3 &&
        cycles.every(
          (cycle) =>
            cycle.restored &&
            cycle.bSame &&
            cycle.hostAlive &&
            cycle.hostListening &&
            cycle.current.extensionHostPid !== cycle.previous.aExtensionHostPid &&
            cycle.current.mainPid === cycle.previous.aMainPid,
        ) &&
        bPromptAfterRepeatedReload.sessionId === beforeB13 &&
        aPromptAfterRepeatedReload.sessionId === beforeA13,
    );
    result.steps.repeatedReload = {
      beforeA13,
      beforeB13,
      memoryBefore,
      memoryAfter,
      cycles,
      bPromptAfterRepeatedReload,
      aPromptAfterRepeatedReload,
    };
  } catch (error) {
    result.steps.repeatedReload = {
      error: error instanceof Error ? error.message : String(error),
    };
  }
  let l09 = false;
  try {
    const beforeA9 = await currentSessionId(a.dsh);
    const beforeB9 = await currentSessionId(b.dsh);
    const oldB = {
      mainPid: b.mainPid,
      extensionHostPid: b.extensionHostPid,
      adapterPort: b.adapterPort,
    };
    await closeWindow(b, timeline);
    const bClosed = {
      mainExited: b.exited,
      extensionHostAlive: isAlive(oldB.extensionHostPid),
      adapterPortClosed: oldB.adapterPort ? !(await isPortListening(oldB.adapterPort)) : null,
      hostStillListening: await isPortListening(host.port),
      hostStillAlive: isAlive(host.servicePid),
    };
    const aPromptAfterBClose = await submitPrompt(a.dsh, `SSN-P3-A-AFTER-B-CLOSE-${token}`);
    await reopenWindow(b, { timeline, codeExecutable });
    await connectChatWindow(b, timeline);
    let bRestored = false;
    try {
      await waitFor(
        async () => ((await currentSessionId(b.dsh)) === beforeB9 ? true : null),
        60_000,
        500,
        `window ${b.label} Session restore after alternating reopen`,
      );
      bRestored = true;
    } catch {
      bRestored = false;
    }
    const bAfterReopen = await currentSessionId(b.dsh);
    const aPromptAfterBReopen = await submitPrompt(a.dsh, `SSN-P3-A-AFTER-B-REOPEN-${token}`);
    const bPromptAfterBReopen = await submitPrompt(b.dsh, `SSN-P3-B-AFTER-B-REOPEN-${token}`);
    l09 = Boolean(
      bClosed.mainExited &&
        !bClosed.extensionHostAlive &&
        bClosed.adapterPortClosed &&
        bClosed.hostStillListening &&
        bClosed.hostStillAlive &&
        aPromptAfterBClose.sessionId === beforeA9 &&
        bRestored &&
        bAfterReopen === beforeB9 &&
        aPromptAfterBReopen.sessionId === beforeA9 &&
        bPromptAfterBReopen.sessionId === beforeB9 &&
        b.extensionHostPid !== oldB.extensionHostPid &&
        b.mainPid !== oldB.mainPid,
    );
    result.steps.alternatingCloseReopen = {
      beforeA9,
      beforeB9,
      oldB,
      bClosed,
      aPromptAfterBClose,
      bRestored,
      bAfterReopen,
      aPromptAfterBReopen,
      bPromptAfterBReopen,
      newB: {
        mainPid: b.mainPid,
        extensionHostPid: b.extensionHostPid,
        adapterPort: b.adapterPort,
      },
    };
  } catch (error) {
    result.steps.alternatingCloseReopen = {
      error: error instanceof Error ? error.message : String(error),
    };
  }
  let l10 = false;
  try {
    const beforeA10 = await currentSessionId(a.dsh);
    const beforeB10 = await currentSessionId(b.dsh);
    const oldA10 = {
      mainPid: a.mainPid,
      extensionHostPid: a.extensionHostPid,
      adapterPort: a.adapterPort,
    };
    const oldB10 = {
      mainPid: b.mainPid,
      extensionHostPid: b.extensionHostPid,
      adapterPort: b.adapterPort,
    };
    await closeWindow(a, timeline);
    await closeWindow(b, timeline);
    const closed = {
      aExited: a.exited,
      bExited: b.exited,
      aExtensionHostAlive: isAlive(oldA10.extensionHostPid),
      bExtensionHostAlive: isAlive(oldB10.extensionHostPid),
      hostStillListening: await isPortListening(host.port),
      hostStillAlive: isAlive(host.servicePid),
    };
    await Promise.all([
      reopenWindow(a, { timeline, codeExecutable }),
      reopenWindow(b, { timeline, codeExecutable }),
    ]);
    await Promise.all([connectChatWindow(a, timeline), connectChatWindow(b, timeline)]);
    let restoredA10 = false;
    let restoredB10 = false;
    try {
      await Promise.all([
        waitFor(
          async () => ((await currentSessionId(a.dsh)) === beforeA10 ? true : null),
          90_000,
          500,
          "window a Session restore after simultaneous start",
        ),
        waitFor(
          async () => ((await currentSessionId(b.dsh)) === beforeB10 ? true : null),
          90_000,
          500,
          "window b Session restore after simultaneous start",
        ),
      ]);
      restoredA10 = true;
      restoredB10 = true;
    } catch {
      restoredA10 = (await currentSessionId(a.dsh)) === beforeA10;
      restoredB10 = (await currentSessionId(b.dsh)) === beforeB10;
    }
    const aAfterSimultaneous = await currentSessionId(a.dsh);
    const bAfterSimultaneous = await currentSessionId(b.dsh);
    const [aPromptAfterSimultaneous, bPromptAfterSimultaneous] = await Promise.all([
      submitPrompt(a.dsh, `SSN-P3-A-AFTER-SIMULTANEOUS-START-${token}`),
      submitPrompt(b.dsh, `SSN-P3-B-AFTER-SIMULTANEOUS-START-${token}`),
    ]);
    l10 = Boolean(
      closed.aExited &&
        closed.bExited &&
        !closed.aExtensionHostAlive &&
        !closed.bExtensionHostAlive &&
        closed.hostStillListening &&
        closed.hostStillAlive &&
        restoredA10 &&
        restoredB10 &&
        aAfterSimultaneous === beforeA10 &&
        bAfterSimultaneous === beforeB10 &&
        aPromptAfterSimultaneous.sessionId === beforeA10 &&
        bPromptAfterSimultaneous.sessionId === beforeB10 &&
        a.mainPid !== oldA10.mainPid &&
        b.mainPid !== oldB10.mainPid &&
        a.mainPid !== b.mainPid &&
        a.extensionHostPid !== b.extensionHostPid,
    );
    result.steps.simultaneousStart = {
      beforeA10,
      beforeB10,
      oldA10,
      oldB10,
      closed,
      restoredA10,
      restoredB10,
      aAfterSimultaneous,
      bAfterSimultaneous,
      aPromptAfterSimultaneous,
      bPromptAfterSimultaneous,
      newA: {
        mainPid: a.mainPid,
        extensionHostPid: a.extensionHostPid,
        adapterPort: a.adapterPort,
      },
      newB: {
        mainPid: b.mainPid,
        extensionHostPid: b.extensionHostPid,
        adapterPort: b.adapterPort,
      },
    };
  } catch (error) {
    result.steps.simultaneousStart = {
      error: error instanceof Error ? error.message : String(error),
    };
  }
  let l06 = false;
  try {
    const beforeA6 = await currentSessionId(a.dsh);
    const beforeB6 = await currentSessionId(b.dsh);
    const oldA6 = {
      mainPid: a.mainPid,
      extensionHostPid: a.extensionHostPid,
      adapterPort: a.adapterPort,
    };
    const closeRows = await runCommandFromPalette(a.client, a.pageSession, "Close Workspace");
    await delay(1500);
    const closeState = await reconnectWorkbenchAfterFolderChange(a, timeline, "close-workspace");
    const bPromptAfterCloseFolder = await submitPrompt(
      b.dsh,
      `SSN-P3-B-AFTER-CLOSE-FOLDER-${token}`,
    );
    const bSessionAfterCloseFolder = await currentSessionId(b.dsh);
    const previousEhBeforeOpen = closeState?.extensionHostPid ?? a.extensionHostPid;
    const dialogPromise = runNativeFolderDialog(a.workspace, 60_000);
    const openRows = await runCommandFromPalette(a.client, a.pageSession, "File: Open Folder...");
    const dialog = await dialogPromise;
    await delay(1500);
    await reconnectWorkbenchAfterFolderChange(a, timeline, "open-folder", previousEhBeforeOpen);
    await delay(1500);
    await connectChatWindow(a, timeline);
    let restored = false;
    try {
      await waitFor(
        async () => ((await currentSessionId(a.dsh)) === beforeA6 ? true : null),
        60_000,
        500,
        `window ${a.label} Session restore after Open Folder`,
      );
      restored = true;
    } catch {
      restored = false;
    }
    const aAfterOpenFolder = await currentSessionId(a.dsh);
    const bAfterOpenFolder = await currentSessionId(b.dsh);
    const aPromptAfterOpenFolder = await submitPrompt(a.dsh, `SSN-P3-A-AFTER-OPEN-FOLDER-${token}`);
    const bPromptAfterOpenFolder = await submitPrompt(b.dsh, `SSN-P3-B-AFTER-OPEN-FOLDER-${token}`);
    l06 = Boolean(
      closeRows.some((row) => row.includes("Close Workspace")) &&
        openRows.some((row) => row.includes("Open Folder")) &&
        dialog.result?.ok === true &&
        dialog.result?.closed === true &&
        restored &&
        bPromptAfterCloseFolder.sessionId === beforeB6 &&
        bSessionAfterCloseFolder === beforeB6 &&
        aAfterOpenFolder === beforeA6 &&
        bAfterOpenFolder === beforeB6 &&
        aPromptAfterOpenFolder.sessionId === beforeA6 &&
        bPromptAfterOpenFolder.sessionId === beforeB6 &&
        a.mainPid === oldA6.mainPid &&
        a.extensionHostPid !== oldA6.extensionHostPid &&
        (await isPortListening(host.port)) &&
        isAlive(host.servicePid),
    );
    result.steps.openCloseFolder = {
      beforeA6,
      beforeB6,
      oldA6,
      closeRows,
      openRows,
      dialog,
      restored,
      aAfterOpenFolder,
      bAfterOpenFolder,
      bPromptAfterCloseFolder,
      bSessionAfterCloseFolder,
      aPromptAfterOpenFolder,
      bPromptAfterOpenFolder,
      newA: {
        mainPid: a.mainPid,
        extensionHostPid: a.extensionHostPid,
        adapterPort: a.adapterPort,
      },
    };
  } catch (error) {
    result.steps.openCloseFolder = {
      error: error instanceof Error ? error.message : String(error),
    };
  }
  let l08 = false;
  try {
    const previous = {
      mainPid: a.mainPid,
      extensionHostPid: a.extensionHostPid,
      adapterPort: a.adapterPort,
    };
    writeJsonAtomic(a.controlFile, {
      id: randomUUID(),
      action: "dispose-adapter",
    });
    const disposed = await waitFor(
      async () => {
        const state = readJson(a.stateFile);
        const event = state?.events?.find((entry) => entry.event === "test-disposed-adapter");
        return event ? { state, event } : null;
      },
      15_000,
      250,
      `adapter disposal event for window ${a.label}`,
    );
    const adapterPortClosed = previous.adapterPort
      ? !(await isPortListening(previous.adapterPort))
      : null;
    const bPromptAfterAdapterDispose = await submitPrompt(
      b.dsh,
      `SSN-P3-B-AFTER-ADAPTER-DISPOSE-${token}`,
    );
    const bSessionAfterAdapterDispose = await currentSessionId(b.dsh);
    l08 = Boolean(
      adapterPortClosed &&
        bPromptAfterAdapterDispose.accepted &&
        bPromptAfterAdapterDispose.sessionId === beforeB &&
        bSessionAfterAdapterDispose === beforeB &&
        (await isPortListening(host.port)) &&
        isAlive(host.servicePid),
    );
    result.steps.adapterDispose = {
      previous,
      event: disposed.event,
      adapterPortClosed,
      bPromptAfterAdapterDispose,
      bSessionAfterAdapterDispose,
      hostStillListening: await isPortListening(host.port),
      hostStillAlive: isAlive(host.servicePid),
    };
  } catch (error) {
    result.steps.adapterDispose = {
      error: error instanceof Error ? error.message : String(error),
    };
  }
  let l07 = false;
  try {
    let bPromptDuringEhCrash = null;
    const crashFacts = await crashExtensionHostForPhase3(a, timeline, async () => {
      bPromptDuringEhCrash = await submitPrompt(b.dsh, `SSN-P3-B-DURING-EH-CRASH-${token}`);
      return bPromptDuringEhCrash;
    });
    const bAfterEhCrash = await currentSessionId(b.dsh);
    const bPromptAfterEhCrash = await submitPrompt(b.dsh, `SSN-P3-B-AFTER-EH-CRASH-${token}`);
    l07 = Boolean(
      crashFacts.observed.aExtensionHostAlive === false &&
        bAfterEhCrash === beforeB &&
        bPromptDuringEhCrash?.sessionId === beforeB &&
        bPromptAfterEhCrash.sessionId === beforeB &&
        (await isPortListening(host.port)) &&
        isAlive(host.servicePid),
    );
    result.steps.ehCrash = {
      previous: crashFacts.previous,
      killExitCode: crashFacts.killExitCode,
      observed: crashFacts.observed,
      bAfterEhCrash,
      bPromptDuringEhCrash,
      bPromptAfterEhCrash,
      hostStillListening: await isPortListening(host.port),
      hostStillAlive: isAlive(host.servicePid),
    };
  } catch (error) {
    result.steps.ehCrash = {
      error: error instanceof Error ? error.message : String(error),
    };
  }
  let l11Observed = false;
  try {
    const hostPid =
      Number.isInteger(host.servicePid) && host.servicePid > 0 ? host.servicePid : host.wrapperPid;
    const before = {
      servicePid: host.servicePid,
      wrapperPid: host.wrapperPid,
      port: host.port,
      listening: await isPortListening(host.port),
      serviceAlive: isAlive(host.servicePid),
    };
    const killed = spawnSync("taskkill", ["/PID", String(hostPid), "/F"], {
      windowsHide: true,
      stdio: "ignore",
    });
    await waitFor(
      async () => (!(await isPortListening(host.port)) ? true : null),
      15_000,
      250,
      "shared Host port close after abnormal exit",
    );
    await delay(1500);
    const bProbe = await b.dsh
      .eval(`(async () => {
        const startedAt = Date.now();
        try {
          const result = await Promise.race([
            fetch("api/session/list", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({
                type: "client-request",
                rpcId: crypto.randomUUID(),
                method: "session/list",
                payload: { args: { _request: {} } },
              }),
            }).then(async (response) => ({
              status: response.status,
              body: (await response.text()).slice(0, 300),
            })),
            new Promise((resolve) => setTimeout(() => resolve({ timeout: true }), 3000)),
          ]);
          return { ...result, elapsedMs: Date.now() - startedAt };
        } catch (error) {
          return { error: String(error), elapsedMs: Date.now() - startedAt };
        }
      })()`)
      .catch((error) => ({
        evalError: error instanceof Error ? error.message : String(error),
      }));
    const after = {
      listening: await isPortListening(host.port),
      serviceAlive: isAlive(host.servicePid),
      wrapperAlive: isAlive(host.wrapperPid),
    };
    l11Observed = Boolean(
      killed.status === 0 &&
        !after.listening &&
        !after.serviceAlive &&
        bProbe &&
        bProbe.status !== 200 &&
        bProbe.timeout !== true,
    );
    result.steps.hostAbnormalExit = {
      hostPid,
      before,
      killExitCode: killed.status,
      bProbe,
      after,
      observation: l11Observed
        ? "shared Host was killed; B request failed and no Host auto-restart was observed"
        : "Host abnormal-exit behavior was not fully observed",
    };
  } catch (error) {
    result.steps.hostAbnormalExit = {
      error: error instanceof Error ? error.message : String(error),
    };
  }
  result.steps.afterReopen = {
    restored,
    aCurrentSessionId: aAfterReopen,
    bCurrentSessionId: bAfterReopen,
    aPromptAfterReopen,
    bPromptAfterReopen,
    aWorkspaceSync: aStateAfterReopen?.workspaceSync ?? null,
    hostAfter,
  };
  result.checks = {
    l01CloseA_BSurvivesAndContinuesRealRequest: l01,
    l02ReopenA_NewExtensionHostSameSharedHost: l02,
    l03ReopenA_RestoresOwnSessionAndAcceptsPrompt: l03,
    l04BUnaffectedByAReopen: l04,
    l05ReloadA: l05,
    l06OpenCloseFolderA: l06,
    l07ExtensionHostAbnormalExit: l07,
    l08AdapterAbnormalExit: l08,
    l09AlternatingCloseReopen: l09,
    l10SimultaneousStart: l10,
    l11HostAbnormalExit: l11Observed ? "FAIL" : "NOT_RUN",
    l12LastWindowExit: "NOT_RUN",
    l13RepeatedReloadAndMemoryGrowth: l13,
  };
  result.notRun = [
    {
      id: "L12",
      reason: "last-window Host reaper semantics are harness-owned and not modeled in this run",
    },
  ];
  const basicLifecyclePassed = Boolean(
    l01 && l02 && l03 && l04 && l05 && l06 && l07 && l08 && l09 && l10 && l13,
  );
  result.status = basicLifecyclePassed ? (l11Observed ? "FAIL" : "PARTIAL") : "FAIL";
  return result;
}

// ------------------------------------------------------ round-3 startup perf

function probePathFor(label) {
  const dir = process.env.SSN_STARTUP_PROBE_DIR?.trim() || "";
  return dir === "" ? null : path.join(dir, `startup-${label}.jsonl`);
}

function readProbeMarks(label) {
  const file = probePathFor(label);
  if (file === null) return [];
  try {
    return fs
      .readFileSync(file, "utf8")
      .split(/\r?\n/u)
      .filter((line) => line.trim() !== "")
      .map((line) => JSON.parse(line));
  } catch {
    return [];
  }
}

async function waitForProbePoint(label, point, afterMs, timeoutMs, labelText) {
  return await waitFor(
    async () => {
      const hit = readProbeMarks(label).find(
        (mark) => mark.point === point && typeof mark.at === "number" && mark.at >= afterMs,
      );
      return hit ?? null;
    },
    timeoutMs,
    200,
    labelText,
  );
}

/**
 * Round-3 startup performance driver: uses the already-running shared-Host
 * windows from Phase 1 and performs the three "hot" lifecycle scenarios —
 * VS Code Reload, Open Folder and Reconnect to a running DSH — while the
 * product-side P01–P10 probe (and its C01 connect-request boundary) records
 * its own timestamps. Harness timeline events stay separate.
 */
async function runStartupPerfScenario(options) {
  const { windows, timeline } = options;
  const a = windows.a;
  const result = { reload: null, openFolder: null, reconnect: null };

  // 1) VS Code Reload — new Extension Host, same shared Host + same Session.
  try {
    const triggerAt = Date.now();
    timeline.push({ at: new Date().toISOString(), event: "perf.reload.trigger" });
    const reloadFacts = await reloadWindowForPhase3(a, timeline);
    await connectChatWindow(a, timeline);
    await waitForProbePoint(a.label, "P09", triggerAt, 120_000, "P09 after Reload Window");
    await waitForProbePoint(a.label, "P10", triggerAt, 30_000, "P10 after Reload Window").catch(
      () => null,
    );
    timeline.push({
      at: new Date().toISOString(),
      event: "perf.reload.complete",
      detail: {
        mainPidSame: reloadFacts.current.mainPid === reloadFacts.previous.mainPid,
        extensionHostChanged:
          reloadFacts.current.extensionHostPid !== reloadFacts.previous.extensionHostPid,
      },
    });
    result.reload = { triggerAt };
  } catch (error) {
    result.reload = { error: error instanceof Error ? error.message : String(error) };
    timeline.push({
      at: new Date().toISOString(),
      event: "perf.reload.failed",
      detail: { error: result.reload.error },
    });
    throw error;
  }

  // 2) Open Folder — Close Workspace then the real native folder dialog.
  try {
    const triggerAt = Date.now();
    timeline.push({ at: new Date().toISOString(), event: "perf.open-folder.trigger" });
    const closeRows = await runCommandFromPalette(a.client, a.pageSession, "Close Workspace");
    await delay(1500);
    const closeState = await reconnectWorkbenchAfterFolderChange(
      a,
      timeline,
      "perf-close-workspace",
    );
    const previousEhBeforeOpen = closeState?.extensionHostPid ?? a.extensionHostPid;
    const dialogPromise = runNativeFolderDialog(a.workspace, 60_000);
    const openRows = await runCommandFromPalette(a.client, a.pageSession, "File: Open Folder...");
    const dialog = await dialogPromise;
    await delay(1500);
    await reconnectWorkbenchAfterFolderChange(
      a,
      timeline,
      "perf-open-folder",
      previousEhBeforeOpen,
    );
    await delay(1500);
    await connectChatWindow(a, timeline);
    await waitForProbePoint(a.label, "P09", triggerAt, 180_000, "P09 after Open Folder");
    await waitForProbePoint(a.label, "P10", triggerAt, 30_000, "P10 after Open Folder").catch(
      () => null,
    );
    timeline.push({
      at: new Date().toISOString(),
      event: "perf.open-folder.complete",
      detail: {
        closeCommand: closeRows.some((row) => row.includes("Close Workspace")),
        openCommand: openRows.some((row) => row.includes("Open Folder")),
        dialogOk: dialog.result?.ok === true,
      },
    });
    result.openFolder = { triggerAt };
  } catch (error) {
    result.openFolder = { error: error instanceof Error ? error.message : String(error) };
    timeline.push({
      at: new Date().toISOString(),
      event: "perf.open-folder.failed",
      detail: { error: result.openFolder.error },
    });
    throw error;
  }

  // 3) Reconnect to the already-running DSH (same Extension Host + Host).
  try {
    const triggerAt = Date.now();
    timeline.push({ at: new Date().toISOString(), event: "perf.reconnect.trigger" });
    const rows = await runCommandFromPalette(a.client, a.pageSession, "Reconnect DSH Chat");
    await waitForProbePoint(a.label, "C01", triggerAt, 30_000, "C01 after Reconnect DSH Chat");
    await waitForProbePoint(a.label, "P09", triggerAt, 90_000, "P09 after Reconnect DSH Chat");
    await waitForProbePoint(
      a.label,
      "P10",
      triggerAt,
      30_000,
      "P10 after Reconnect DSH Chat",
    ).catch(() => null);
    timeline.push({
      at: new Date().toISOString(),
      event: "perf.reconnect.complete",
      detail: { paletteRows: rows },
    });
    result.reconnect = { triggerAt };
  } catch (error) {
    result.reconnect = { error: error instanceof Error ? error.message : String(error) };
    timeline.push({
      at: new Date().toISOString(),
      event: "perf.reconnect.failed",
      detail: { error: result.reconnect.error },
    });
    throw error;
  }
  return result;
}

async function startSharedHost(tempRoot, timeline) {
  const dshHome = path.join(tempRoot, "shared-dsh-home");
  const profilesDirectory = path.join(dshHome, "profiles");
  const instanceDirectory = path.join(tempRoot, "shared-host-instance");
  fs.mkdirSync(profilesDirectory, { recursive: true });
  fs.mkdirSync(instanceDirectory, { recursive: true });
  fs.writeFileSync(
    path.join(dshHome, "settings.yaml"),
    "ui-settings-general:\n  welcomeNoticeVersion: '2026-09-28.1'\n",
    "utf8",
  );
  const env = sanitizedHostEnvironment(dshHome);
  const caModeTracePath = path.join(tempRoot, "ca-mode-trace.jsonl");
  env.SSN_CA_MODE_TRACE_PATH = caModeTracePath;
  const definitions = [
    {
      id: "dsh-theme",
      packageName: "@skill-studio-next/dsh-theme",
      displayName: "SKILL Studio Theme",
      sourcePath: path.join(extensionPath, "resources/b-plugins/dsh-theme"),
      entryId: "skill-studio-theme",
    },
    {
      id: "ca-mode",
      packageName: "@skill-studio-next/ca-mode",
      displayName: "CA Mode",
      sourcePath: path.join(extensionPath, "resources/b-plugins/ca-mode"),
      entryId: "skill-studio-ca-mode",
    },
  ];
  for (const definition of definitions) {
    assert(
      fs.existsSync(definition.sourcePath),
      `missing built plugin bundle ${definition.sourcePath}`,
    );
  }
  const pluginManager = new PluginManager({
    dshHome,
    profile: MANAGED_PROFILE,
    launcherCommand: launcher,
    userDshHome: path.join(tempRoot, "unused-user-dsh-home"),
    pluginDefinitions: definitions,
    pluginSourceMode: "production",
    log: (event, data) => {
      if (event.includes("failed") || event.includes("refused")) {
        timeline.push({
          at: new Date().toISOString(),
          event: `host.${event}`,
          detail: data ?? null,
        });
      }
    },
    platform: process.platform,
  });
  const installed = await pluginManager.ensureDefaultPlugins();
  assert(installed.chatUsable, `shared Host profile bootstrap failed: ${installed.summary}`);
  const failedPlugins = installed.statuses.filter((status) => status.state === "failed");
  assert(
    failedPlugins.length === 0,
    `shared Host plugin installation failed: ${failedPlugins
      .map((status) => `${status.id}: ${status.error ?? status.reason ?? "unknown"}`)
      .join("; ")}`,
  );
  timeline.push({
    at: new Date().toISOString(),
    event: "host.profile-prepared",
    detail: {
      summary: installed.summary,
      statuses: installed.statuses.map((status) => ({
        id: status.id,
        state: status.state,
        installed: status.installed,
        bundleSelected: status.bundleSelected,
        error: status.error,
      })),
    },
  });
  progress("host profile prepared with both B plugins");

  const host = new DshHostProcess({
    platform: process.platform,
    env,
    log: (event) => {
      if (event === "dshHost.launched") timeline.push({ at: new Date().toISOString(), event });
    },
  });
  const instanceId = randomUUID();
  try {
    const identityPatch = writeInstanceIdentityOverlay(instanceDirectory);
    const launched = await host.start({
      launcher: { command: launcher, args: [], label: "pinned-dsh-cli" },
      args: buildDshWebArgs({
        profile: MANAGED_PROFILE,
        patchPaths: [identityPatch],
        extraArgs: ["--trusted-host", "shared-host-poc.invalid"],
      }),
      timeoutMs: 180_000,
      dshHome,
      instanceId,
      instanceDirectory,
      cwd: tempRoot,
    });
    timeline.push({
      at: new Date().toISOString(),
      event: "host.launched",
      detail: { port: launched.port, wrapperPid: launched.pid },
    });
    progress(`host launched on loopback port ${launched.port}`);
    const authenticated = await authenticateWithLaunchUrl(launched.url, {
      timeoutMs: 10_000,
      retries: 12,
    });
    assert(
      authenticated.authority === `127.0.0.1:${launched.port}`,
      "DSH authentication authority mismatch",
    );
    timeline.push({
      at: new Date().toISOString(),
      event: "host.authenticated",
      detail: { authority: authenticated.authority, port: authenticated.port },
    });

    const listener = await probeWindowsListener(launched.port);
    const servicePid = listener && !isProbeFailed(listener) ? listener.pid : null;
    const bootResponse = await dshRequest(`http://${authenticated.authority}/`, {
      headers: { host: authenticated.authority, cookie: authenticated.cookie },
      timeoutMs: 10_000,
    }).catch(() => null);
    const bootDocument = bootResponse?.status === 200 ? bootResponse.body : null;
    const loadedStatuses = [];
    for (const status of installed.statuses) {
      const verified = await pluginManager.verifyLoaded(status.id, bootDocument);
      loadedStatuses.push(verified ?? status);
    }
    const caMode = loadedStatuses.find((status) => status.id === "ca-mode");
    assert(
      caMode?.loadedInBoot === true,
      "ca-mode was not present in the shared Host boot document",
    );
    assert(
      isBootDocumentEntryLoaded(bootDocument, "@skill-studio-next/dsh-theme"),
      "dsh-theme was not present in the shared Host boot document",
    );
    timeline.push({
      at: new Date().toISOString(),
      event: "host.plugins-verified",
      detail: {
        caMode: caMode?.state ?? null,
        theme: loadedStatuses.find((status) => status.id === "dsh-theme")?.state ?? null,
      },
    });
    progress("real Host boot document verified both B plugins loaded");

    return {
      host,
      dshHome,
      instanceId,
      authority: authenticated.authority,
      port: authenticated.port,
      cookie: authenticated.cookie,
      wrapperPid: launched.pid,
      servicePid,
      profile: MANAGED_PROFILE,
      dshVersion: "0.2.2-rc.5",
      caModeTracePath,
      pluginStatuses: loadedStatuses,
    };
  } catch (error) {
    if (host.retainsContext) {
      const stopped = await host.stop().catch(() => null);
      timeline.push({
        at: new Date().toISOString(),
        event: "host.failed-cleanup",
        detail: {
          stopped: stopped?.stopped ?? false,
          reason: stopped?.reason ?? null,
        },
      });
    }
    throw error;
  }
}

async function launchWindow(options) {
  const { label, workspace, tempRoot, host, timeline, windows, codeExecutable } = options;
  const userDataDir = path.join(tempRoot, `vscode-user-${label}`);
  const extensionsDir = path.join(tempRoot, `vscode-extensions-${label}`);
  const stateFile = path.join(tempRoot, `fixture-state-${label}.json`);
  const controlFile = path.join(tempRoot, `fixture-control-${label}.json`);
  const configPath = path.join(tempRoot, `fixture-config-${label}.json`);
  fs.mkdirSync(path.join(userDataDir, "User"), { recursive: true });
  fs.mkdirSync(extensionsDir, { recursive: true });
  fs.writeFileSync(
    path.join(userDataDir, "User", "settings.json"),
    `${JSON.stringify(
      {
        "skillStudio.dshChat.autoReveal": false,
        "skillStudio.dshChat.autoStartTimeoutMs": 120000,
        "workbench.secondarySideBar.defaultVisibility": "hidden",
        "workbench.startupEditor": "none",
      },
      null,
      2,
    )}\n`,
    "utf8",
  );
  const window = {
    label,
    workspace,
    userDataDir,
    extensionsDir,
    stateFile,
    controlFile,
    configPath,
    cdpPort: null,
    mainPid: null,
    extensionHostPid: null,
    client: null,
    pageSession: null,
    dsh: null,
    adapterOrigin: null,
    adapterPort: null,
    adapterSecretFingerprint: null,
    sessionId: null,
    bootstrapSessionId: host.bootstrapSessions?.[label]?.sessionId ?? null,
    screenshotDsh: null,
    screenshotWorkbench: null,
    workspaceSync: null,
    view: null,
    shellFrameOrigin: null,
    draftRoundTripped: false,
    child: null,
    exited: false,
    exitCode: null,
  };
  windows[label] = window;
  fs.writeFileSync(
    configPath,
    `${JSON.stringify(
      {
        host: {
          instanceId: host.instanceId,
          authority: host.authority,
          port: host.port,
          cookie: host.cookie,
          source: "launch-token",
          wrapperPid: host.wrapperPid,
          servicePid: host.servicePid,
          dshHome: host.dshHome,
          dshVersion: host.dshVersion,
          profile: host.profile,
          plugins: host.pluginStatuses,
          workspaceCwd: tempRoot,
        },
        window: {
          id: label,
          label,
          stateFile,
          controlFile,
          bootstrapSessionId: host.bootstrapSessions?.[label]?.sessionId ?? null,
        },
      },
      null,
      2,
    )}\n`,
    { encoding: "utf8", mode: 0o600 },
  );

  const port = await getFreePort();
  window.cdpPort = port;
  const args = [
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${userDataDir}`,
    `--extensions-dir=${extensionsDir}`,
    `--extensionDevelopmentPath=${extensionPath}`,
    `--extensionDevelopmentPath=${fixturePath}`,
    "--disable-workspace-trust",
    "--disable-updates",
    "--skip-welcome",
    "--skip-release-notes",
    "--no-sandbox",
    "--disable-gpu-sandbox",
    "--disable-gpu",
    "--disable-background-timer-throttling",
    "--disable-renderer-backgrounding",
    "--disable-backgrounding-occluded-windows",
    `--folder-uri=${pathToFileURL(workspace).href}`,
  ];
  const child = spawn(codeExecutable, args, {
    env: vscodeChildEnvironment(configPath),
    stdio: "ignore",
    windowsHide: true,
  });
  window.child = child;
  window.mainPid = child.pid ?? null;
  child.on("exit", (code) => {
    window.exited = true;
    window.exitCode = code;
  });
  timeline.push({
    at: new Date().toISOString(),
    event: `window.${label}.spawned`,
    detail: { mainPid: window.mainPid, cdpPort: port, workspace },
  });
  progress(`window ${label} spawned (main pid ${window.mainPid}, cdp ${port})`);
  assert(window.mainPid, `window ${label} did not spawn a VS Code process`);

  const cdpVersion = await waitForCdpVersion(port, 120_000);
  window.browserFacts = {
    browser: cdpVersion.Browser ?? null,
    userAgent: cdpVersion["User-Agent"] ?? null,
  };
  window.client = await CdpClient.connect(cdpVersion.webSocketDebuggerUrl);
  const attached = await attachWorkbench(window.client);
  window.pageSession = attached.pageSession;
  timeline.push({
    at: new Date().toISOString(),
    event: `window.${label}.workbench-ready`,
    detail: { mainPid: window.mainPid, cdpPort: port },
  });

  const state = await waitFor(
    async () => {
      const current = readJson(stateFile);
      if (!current) return null;
      if (current.error) throw new Error(`fixture activation failed: ${current.error}`);
      return current.injected === true ? current : null;
    },
    120_000,
    250,
    `fixture injection for window ${label}`,
  );
  window.extensionHostPid = state.extensionHostPid;
  window.adapterSecretFingerprint = state.view?.adapterPrefixFingerprint ?? null;
  timeline.push({
    at: new Date().toISOString(),
    event: `window.${label}.fixture-injected`,
    detail: { extensionHostPid: window.extensionHostPid },
  });
  progress(`window ${label} fixture injected into Extension Host ${window.extensionHostPid}`);
  return { window, state };
}

async function reopenWindow(window, options) {
  const { timeline, codeExecutable } = options;
  const previousState = readJson(window.stateFile);
  const previousManager = previousState?.manager ?? {};
  const previousExtensionHostPid = window.extensionHostPid;
  const previousMainPid = window.mainPid;
  writeJsonAtomic(window.stateFile, {
    schema: 1,
    windowId: window.label,
    injected: false,
    manager: previousManager,
  });
  window.client?.close();
  window.client = null;
  window.pageSession = null;
  window.dsh = null;
  window.child = null;
  window.mainPid = null;
  window.extensionHostPid = null;
  window.exited = false;
  window.exitCode = null;
  window.adapterOrigin = null;
  window.adapterPort = null;
  window.adapterSecretFingerprint = null;
  window.shellFrameOrigin = null;
  window.workspaceSync = null;
  window.view = null;
  window.draftRoundTripped = false;
  window.screenshotDsh = null;
  window.screenshotWorkbench = null;
  window.finalState = null;

  const port = await getFreePort();
  window.cdpPort = port;
  const args = [
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${window.userDataDir}`,
    `--extensions-dir=${window.extensionsDir}`,
    `--extensionDevelopmentPath=${extensionPath}`,
    `--extensionDevelopmentPath=${fixturePath}`,
    "--disable-workspace-trust",
    "--disable-updates",
    "--skip-welcome",
    "--skip-release-notes",
    "--no-sandbox",
    "--disable-gpu-sandbox",
    "--disable-gpu",
    "--disable-background-timer-throttling",
    "--disable-renderer-backgrounding",
    "--disable-backgrounding-occluded-windows",
    `--folder-uri=${pathToFileURL(window.workspace).href}`,
  ];
  const child = spawn(codeExecutable, args, {
    env: vscodeChildEnvironment(window.configPath),
    stdio: "ignore",
    windowsHide: true,
  });
  window.child = child;
  window.mainPid = child.pid ?? null;
  child.on("exit", (code) => {
    window.exited = true;
    window.exitCode = code;
  });
  timeline.push({
    at: new Date().toISOString(),
    event: `window.${window.label}.reopened-spawned`,
    detail: { mainPid: window.mainPid, cdpPort: port },
  });
  progress(`window ${window.label} respawned (main pid ${window.mainPid}, cdp ${port})`);
  assert(window.mainPid, `reopened window ${window.label} did not spawn`);
  const cdpVersion = await waitForCdpVersion(port, 120_000);
  window.browserFacts = {
    browser: cdpVersion.Browser ?? null,
    userAgent: cdpVersion["User-Agent"] ?? null,
  };
  window.client = await CdpClient.connect(cdpVersion.webSocketDebuggerUrl);
  const attached = await attachWorkbench(window.client);
  window.pageSession = attached.pageSession;
  const state = await waitFor(
    async () => {
      const current = readJson(window.stateFile);
      if (!current) return null;
      if (current.error) throw new Error(`fixture activation failed: ${current.error}`);
      return current.injected === true &&
        Number.isInteger(current.extensionHostPid) &&
        current.extensionHostPid !== previousExtensionHostPid
        ? current
        : null;
    },
    120_000,
    250,
    `reopened fixture injection for window ${window.label}`,
  );
  window.extensionHostPid = state.extensionHostPid;
  window.adapterSecretFingerprint = state.view?.adapterPrefixFingerprint ?? null;
  timeline.push({
    at: new Date().toISOString(),
    event: `window.${window.label}.reopened-fixture-injected`,
    detail: {
      previousMainPid,
      previousExtensionHostPid,
      mainPid: window.mainPid,
      extensionHostPid: window.extensionHostPid,
    },
  });
  progress(`window ${window.label} reopened Extension Host ${window.extensionHostPid}`);
  return window;
}

async function reloadWindowForPhase3(window, timeline) {
  const previous = {
    mainPid: window.mainPid,
    extensionHostPid: window.extensionHostPid,
    adapterPort: window.adapterPort,
  };
  try {
    await runCommandFromPalette(window.client, window.pageSession, "Developer: Reload Window");
  } catch (error) {
    timeline.push({
      at: new Date().toISOString(),
      event: `window.${window.label}.reload-command-ended`,
      detail: { message: error instanceof Error ? error.message : String(error) },
    });
  }
  await delay(1500);
  window.client?.close();
  window.client = null;
  window.pageSession = null;
  window.dsh = null;
  window.adapterOrigin = null;
  window.adapterPort = null;
  window.adapterSecretFingerprint = null;
  window.shellFrameOrigin = null;
  window.workspaceSync = null;
  window.view = null;
  window.draftRoundTripped = false;
  window.screenshotDsh = null;
  window.screenshotWorkbench = null;

  const cdpVersion = await waitForCdpVersion(window.cdpPort, 120_000);
  window.browserFacts = {
    browser: cdpVersion.Browser ?? null,
    userAgent: cdpVersion["User-Agent"] ?? null,
  };
  window.client = await CdpClient.connect(cdpVersion.webSocketDebuggerUrl);
  const attached = await attachWorkbench(window.client);
  window.pageSession = attached.pageSession;
  const state = await waitFor(
    async () => {
      const current = readJson(window.stateFile);
      if (!current) return null;
      if (current.error) throw new Error(`fixture activation failed: ${current.error}`);
      return current.injected === true &&
        Number.isInteger(current.extensionHostPid) &&
        current.extensionHostPid !== previous.extensionHostPid
        ? current
        : null;
    },
    120_000,
    250,
    `reloaded fixture injection for window ${window.label}`,
  );
  window.extensionHostPid = state.extensionHostPid;
  window.adapterOrigin = state.view?.adapterOrigin ?? null;
  window.adapterPort = state.view?.adapterPort ?? null;
  window.adapterSecretFingerprint = state.view?.adapterPrefixFingerprint ?? null;
  timeline.push({
    at: new Date().toISOString(),
    event: `window.${window.label}.reloaded`,
    detail: {
      previous,
      mainPid: window.mainPid,
      extensionHostPid: window.extensionHostPid,
      adapterPort: window.adapterPort,
    },
  });
  progress(`window ${window.label} reloaded Extension Host ${window.extensionHostPid}`);
  return {
    previous,
    current: {
      ...previous,
      extensionHostPid: window.extensionHostPid,
      adapterPort: window.adapterPort,
    },
  };
}

async function crashExtensionHostForPhase3(window, timeline, onAfterTermination = null) {
  const previous = {
    mainPid: window.mainPid,
    extensionHostPid: window.extensionHostPid,
    adapterPort: window.adapterPort,
  };
  const killed = spawnSync("taskkill", ["/PID", String(previous.extensionHostPid), "/F"], {
    windowsHide: true,
    stdio: "ignore",
  });
  await waitFor(
    async () => (!isAlive(previous.extensionHostPid) ? true : null),
    15_000,
    250,
    `Extension Host ${previous.extensionHostPid} termination`,
  );
  await delay(2500);
  const duringCrash = typeof onAfterTermination === "function" ? await onAfterTermination() : null;
  const observed = {
    aWindowExited: window.exited,
    aMainPidAlive: isAlive(window.mainPid),
    cdpPortListening: await isPortListening(window.cdpPort),
    aExtensionHostAlive: isAlive(previous.extensionHostPid),
  };
  timeline.push({
    at: new Date().toISOString(),
    event: `window.${window.label}.extension-host-crashed`,
    detail: {
      previous,
      killExitCode: killed.status,
      observed,
    },
  });
  progress(`window ${window.label} Extension Host crashed (main alive=${observed.aMainPidAlive})`);
  return {
    previous,
    killExitCode: killed.status,
    duringCrash,
    observed,
  };
}

async function reconnectWorkbenchAfterFolderChange(window, timeline, label, previousEh = null) {
  window.client?.close();
  window.client = null;
  window.pageSession = null;
  window.dsh = null;
  window.adapterOrigin = null;
  window.adapterPort = null;
  window.adapterSecretFingerprint = null;
  window.shellFrameOrigin = null;
  window.workspaceSync = null;
  window.view = null;
  const cdpVersion = await waitForCdpVersion(window.cdpPort, 120_000);
  window.browserFacts = {
    browser: cdpVersion.Browser ?? null,
    userAgent: cdpVersion["User-Agent"] ?? null,
  };
  window.client = await CdpClient.connect(cdpVersion.webSocketDebuggerUrl);
  const attached = await attachWorkbench(window.client);
  window.pageSession = attached.pageSession;
  let state = null;
  if (Number.isInteger(previousEh)) {
    state = await waitFor(
      async () => {
        const current = readJson(window.stateFile);
        if (!current) return null;
        if (current.error) throw new Error(`fixture activation failed: ${current.error}`);
        return current.injected === true &&
          Number.isInteger(current.extensionHostPid) &&
          current.extensionHostPid !== previousEh
          ? current
          : null;
      },
      120_000,
      250,
      `folder-change fixture injection for window ${window.label}`,
    );
    window.extensionHostPid = state.extensionHostPid;
    window.adapterOrigin = state.view?.adapterOrigin ?? null;
    window.adapterPort = state.view?.adapterPort ?? null;
    window.adapterSecretFingerprint = state.view?.adapterPrefixFingerprint ?? null;
  } else {
    await delay(2000);
    state = readJson(window.stateFile);
    if (Number.isInteger(state?.extensionHostPid)) {
      window.extensionHostPid = state.extensionHostPid;
    }
    if (state?.view !== undefined) {
      window.adapterOrigin = state.view?.adapterOrigin ?? null;
      window.adapterPort = state.view?.adapterPort ?? null;
      window.adapterSecretFingerprint = state.view?.adapterPrefixFingerprint ?? null;
    }
  }
  timeline.push({
    at: new Date().toISOString(),
    event: `window.${window.label}.${label}-reconnected`,
    detail: {
      mainPid: window.mainPid,
      extensionHostPid: window.extensionHostPid,
      adapterPort: window.adapterPort,
    },
  });
  return state;
}

async function connectChatWindow(window, timeline) {
  const label = window.label;
  const rows = await runCommandFromPalette(window.client, window.pageSession, openChatCommand);
  timeline.push({
    at: new Date().toISOString(),
    event: `window.${label}.reopen-open-chat-command`,
    detail: { paletteRows: rows },
  });
  const adapterState = await waitFor(
    async () => {
      const current = readJson(window.stateFile);
      if (!current) return null;
      if (current.error) throw new Error(`fixture error: ${current.error}`);
      return current.view?.adapterOrigin ? current : null;
    },
    120_000,
    250,
    `reopened adapter ready for window ${label}`,
  );
  window.adapterOrigin = adapterState.view.adapterOrigin;
  window.adapterPort = adapterState.view.adapterPort;
  window.adapterSecretFingerprint = adapterState.view.adapterPrefixFingerprint;
  await waitForShellTarget(window.client, 120_000);
  const dshTarget = await attachDshDocument(window.client, window.adapterOrigin, 150_000);
  window.dsh = createDshHandle(window.client, dshTarget, window.adapterOrigin);
  window.dsh.client = window.client;
  await waitFor(
    async () => (await window.dsh.eval("document.title")).includes("DeepSeek Harness"),
    60_000,
    500,
    `reopened real DSH title for window ${label}`,
  ).catch(async (error) => {
    const observed = await window.dsh
      .eval(
        `(() => ({ title: document.title, url: location.href, text: (document.body?.innerText ?? "").slice(0, 500) }))()`,
      )
      .catch(() => null);
    throw new Error(
      `${error instanceof Error ? error.message : String(error)}; observed=${JSON.stringify(observed)}`,
    );
  });
  await waitForComposer(window.dsh, 90_000);
  await dismissOptionalGetStartedModal(window.dsh);
  await window.client.send("Page.bringToFront", {}, window.pageSession).catch(() => {});
  timeline.push({
    at: new Date().toISOString(),
    event: `window.${label}.reopened-chat-connected`,
    detail: { adapterOrigin: window.adapterOrigin, dshOrigin: window.dsh.origin },
  });
  progress(`window ${label} reopened real Chat Webview connected`);
  return window;
}

async function driveWindow(window, timeline) {
  const label = window.label;
  const rows = await runCommandFromPalette(window.client, window.pageSession, openChatCommand);
  timeline.push({
    at: new Date().toISOString(),
    event: `window.${label}.open-chat-command`,
    detail: { paletteRows: rows },
  });
  const adapterState = await waitFor(
    async () => {
      const current = readJson(window.stateFile);
      if (!current) return null;
      if (current.error) throw new Error(`fixture error: ${current.error}`);
      return current.view?.adapterOrigin ? current : null;
    },
    120_000,
    250,
    `adapter ready for window ${label}`,
  );
  window.adapterOrigin = adapterState.view.adapterOrigin;
  window.adapterPort = adapterState.view.adapterPort;
  window.adapterSecretFingerprint = adapterState.view.adapterPrefixFingerprint;
  timeline.push({
    at: new Date().toISOString(),
    event: `window.${label}.adapter-ready`,
    detail: { adapterPort: window.adapterPort, adapterOrigin: window.adapterOrigin },
  });
  progress(`window ${label} adapter ready on ${window.adapterOrigin}`);

  // The shell target can be replaced once the adapter becomes ready and the
  // production Chat view re-renders its state. Attach only after that point.
  const shellTarget = await waitForShellTarget(window.client, 120_000);
  timeline.push({
    at: new Date().toISOString(),
    event: `window.${label}.shell-target`,
    detail: { targetType: shellTarget.type },
  });

  const frameOrigin = await waitFor(
    async () => await readShellFrameOrigin(window.client),
    10_000,
    300,
    `optional shell iframe origin for window ${label}`,
  ).catch(() => null);
  window.shellFrameOrigin = frameOrigin;
  if (frameOrigin !== null) {
    assert(
      frameOrigin === window.adapterOrigin,
      `window ${label} shell frames ${frameOrigin}, expected its adapter ${window.adapterOrigin}`,
    );
  }

  const dshTarget = await attachDshDocument(window.client, window.adapterOrigin, 150_000);
  window.dsh = createDshHandle(window.client, dshTarget, window.adapterOrigin);
  window.dsh.client = window.client;
  timeline.push({
    at: new Date().toISOString(),
    event: `window.${label}.dsh-target`,
    detail: { origin: window.adapterOrigin, title: dshTarget.title },
  });
  progress(`window ${label} real DSH Webview attached at its adapter origin`);
  await waitFor(
    async () => (await window.dsh.eval("document.title")).includes("DeepSeek Harness"),
    60_000,
    500,
    `real DSH title for window ${label}`,
  );
  await waitForComposer(window.dsh, 90_000);
  timeline.push({
    at: new Date().toISOString(),
    event: `window.${label}.composer-visible`,
  });
  const modal = await dismissOptionalGetStartedModal(window.dsh);
  timeline.push({
    at: new Date().toISOString(),
    event: `window.${label}.modal-check`,
    detail: modal,
  });
  await window.client.send("Page.bringToFront", {}, window.pageSession).catch(() => {});
  let pageSessionId;
  if (window.bootstrapSessionId) {
    // The shared-Host POC binds this window's own blank Session through DSH's
    // native session/create API and the production adapter's resume entry. This
    // prevents DSH's fresh-origin default navigation from reusing another
    // window's recent blank Session.
    await waitFor(
      async () =>
        (await currentSessionId(window.dsh)) === window.bootstrapSessionId ? true : null,
      30_000,
      250,
      `window-scoped bootstrap Session for window ${label}`,
    );
    pageSessionId = window.bootstrapSessionId;
    timeline.push({
      at: new Date().toISOString(),
      event: `window.${label}.workspace-prebound`,
      detail: { pageSessionId },
    });
    progress(`window ${label} opened its pre-bound window Session`);
  } else {
    pageSessionId = await adoptWorkspace(window.dsh, window.workspace);
    timeline.push({
      at: new Date().toISOString(),
      event: `window.${label}.workspace-adopted`,
      detail: { pageSessionId },
    });
    progress(`window ${label} workspace adopted via real picker`);
  }

  const syncedState = await waitFor(
    async () => {
      const current = readJson(window.stateFile);
      if (!current) return null;
      const sync = current.workspaceSync;
      if (
        sync &&
        sync.state === "SYNCED" &&
        samePath(sync.targetPath, window.workspace) &&
        samePath(sync.dshPath, window.workspace) &&
        typeof sync.dshSessionId === "string" &&
        sync.dshSessionId !== "" &&
        sync.dshSessionId === pageSessionId
      ) {
        return current;
      }
      return null;
    },
    150_000,
    500,
    `workspace bridge SYNCED for window ${label}`,
  ).catch((error) => {
    const current = readJson(window.stateFile);
    throw new Error(
      `${error instanceof Error ? error.message : String(error)}; fixture=${JSON.stringify({
        view: current?.view ?? null,
        manager: current?.manager ?? null,
        workspaceSync: current?.workspaceSync ?? null,
        workspaceBinding: current?.workspaceBinding ?? null,
        themeSync: current?.themeSync ?? null,
      }).slice(0, 5000)}`,
    );
  });
  progress(`window ${label} workspace bridge SYNCED`);
  window.sessionId = syncedState.workspaceSync.dshSessionId;
  window.workspaceSync = {
    state: syncedState.workspaceSync.state,
    targetPath: syncedState.workspaceSync.targetPath,
    dshPath: syncedState.workspaceSync.dshPath,
    dshSessionId: syncedState.workspaceSync.dshSessionId,
    bridgeConnected: syncedState.workspaceSync.bridgeConnected,
    lastResult: syncedState.workspaceSync.lastResult,
  };
  window.view = {
    rendered: syncedState.view?.rendered ?? null,
    frameLoaded: syncedState.view?.frameLoaded ?? null,
    connected: syncedState.view?.connected ?? null,
    adapterPort: syncedState.view?.adapterPort ?? null,
    adapterOrigin: syncedState.view?.adapterOrigin ?? null,
  };
  window.draftRoundTripped = await typeDraft(window.dsh, draftText);
  timeline.push({
    at: new Date().toISOString(),
    event: `window.${label}.draft-typed`,
    detail: { draftRoundTripped: window.draftRoundTripped },
  });
  await window.dsh.eval("true").catch(() => {});
  window.screenshotDsh = await captureScreenshot(
    window.client,
    window.dsh.sessionId,
    path.join(evidenceDirectory, `window-${label}-dsh.png`),
  );
  window.screenshotWorkbench = await captureScreenshot(
    window.client,
    window.pageSession,
    path.join(evidenceDirectory, `window-${label}-workbench.png`),
  );
  timeline.push({
    at: new Date().toISOString(),
    event: `window.${label}.screenshots-captured`,
    detail: { dsh: Boolean(window.screenshotDsh), workbench: Boolean(window.screenshotWorkbench) },
  });
  return readJson(window.stateFile);
}

async function closeWindow(window, timeline) {
  if (!window) return;
  try {
    if (window.client && !window.client.closed) {
      await window.client.send("Browser.close", {}, undefined, 5000).catch(() => {});
    }
  } catch {
    // fall through to process termination
  }
  const deadline = Date.now() + 15_000;
  while (!window.exited && Date.now() < deadline) await delay(250);
  if (!window.exited && window.mainPid) {
    spawnSync("taskkill", ["/PID", String(window.mainPid), "/T", "/F"], {
      windowsHide: true,
      stdio: "ignore",
    });
    const forceDeadline = Date.now() + 10_000;
    while (!window.exited && Date.now() < forceDeadline) await delay(250);
  }
  window.client?.close();
  timeline.push({
    at: new Date().toISOString(),
    event: `window.${window.label}.closed`,
    detail: { exited: window.exited, exitCode: window.exitCode, mainPid: window.mainPid },
  });
}

function sanitizeWindowEvidence(window) {
  return {
    label: window.label,
    workspace: window.workspace,
    userDataDir: window.userDataDir,
    extensionsDir: window.extensionsDir,
    cdpPort: window.cdpPort,
    mainPid: window.mainPid,
    extensionHostPid: window.extensionHostPid,
    adapterPort: window.adapterPort,
    adapterOrigin: window.adapterOrigin,
    adapterSecretFingerprint: window.adapterSecretFingerprint,
    shellFrameOrigin: window.shellFrameOrigin,
    dshTargetOrigin: window.dsh ? window.dsh.origin : null,
    view: window.view,
    workspaceSync: window.workspaceSync,
    sessionId: window.sessionId,
    bootstrapSessionId: window.bootstrapSessionId,
    draftRoundTripped: window.draftRoundTripped,
    finalState: window.finalState ?? null,
    screenshots: {
      dsh: window.screenshotDsh ? path.basename(window.screenshotDsh) : null,
      workbench: window.screenshotWorkbench ? path.basename(window.screenshotWorkbench) : null,
    },
  };
}

function forceKillOwnedHost(hostBundle) {
  const forced = [];
  for (const pid of [hostBundle?.wrapperPid, hostBundle?.servicePid]) {
    if (Number.isInteger(pid) && isAlive(pid)) {
      const killed = spawnSync("taskkill", ["/PID", String(pid), "/T", "/F"], {
        windowsHide: true,
        stdio: "ignore",
      });
      forced.push({ pid, exitCode: killed.status });
    }
  }
  return forced;
}

function computePhase1Checks(host, windows) {
  const a = windows.a;
  const b = windows.b;
  return {
    oneSharedHost: Boolean(host),
    twoRealWindows: Boolean(a?.mainPid && b?.mainPid && a.mainPid !== b.mainPid),
    distinctUserData: Boolean(a && b && a.userDataDir !== b.userDataDir),
    distinctExtensionHostPids: Boolean(
      a?.extensionHostPid && b?.extensionHostPid && a.extensionHostPid !== b.extensionHostPid,
    ),
    distinctAdapterOrigins: Boolean(
      a?.adapterOrigin && b?.adapterOrigin && a.adapterOrigin !== b.adapterOrigin,
    ),
    sameHostAuthority: Boolean(
      a?.adapterOrigin &&
        b?.adapterOrigin &&
        host &&
        a.extensionHostPid &&
        b.extensionHostPid &&
        readJson(a.stateFile)?.host?.authority === host.authority &&
        readJson(b.stateFile)?.host?.authority === host.authority,
    ),
    realChatFramesOwnAdapter: Boolean(
      a?.dsh?.origin === a?.adapterOrigin &&
        b?.dsh?.origin === b?.adapterOrigin &&
        a?.view?.frameLoaded === true &&
        b?.view?.frameLoaded === true,
    ),
    bothDshDocumentsLoaded: Boolean(
      a?.dsh?.origin === a?.adapterOrigin && b?.dsh?.origin === b?.adapterOrigin,
    ),
    bothWorkspaceBridgesSynced: Boolean(
      a?.sessionId &&
        b?.sessionId &&
        a?.workspaceSync?.state === "SYNCED" &&
        b?.workspaceSync?.state === "SYNCED" &&
        samePath(a?.workspaceSync?.dshPath, a.workspace) &&
        samePath(b?.workspaceSync?.dshPath, b.workspace),
    ),
    bothDraftsRoundTripped: Boolean(a?.draftRoundTripped && b?.draftRoundTripped),
  };
}

/**
 * Same two-window/VS Code/probe harness, but each window has its own DSH Host.
 * The shape mirrors computePhase1Checks so the same summary script can read it.
 */
function computeIndependentPhase1Checks(hostA, hostB, windows) {
  const a = windows.a;
  const b = windows.b;
  return {
    twoIndependentHosts: Boolean(
      hostA &&
        hostB &&
        hostA.instanceId !== hostB.instanceId &&
        hostA.authority !== hostB.authority,
    ),
    twoRealWindows: Boolean(a?.mainPid && b?.mainPid && a.mainPid !== b.mainPid),
    distinctUserData: Boolean(a && b && a.userDataDir !== b.userDataDir),
    distinctExtensionHostPids: Boolean(
      a?.extensionHostPid && b?.extensionHostPid && a.extensionHostPid !== b.extensionHostPid,
    ),
    distinctAdapterOrigins: Boolean(
      a?.adapterOrigin && b?.adapterOrigin && a.adapterOrigin !== b.adapterOrigin,
    ),
    eachWindowOwnHostAuthority: Boolean(
      a?.adapterOrigin &&
        b?.adapterOrigin &&
        hostA &&
        hostB &&
        a.extensionHostPid &&
        b.extensionHostPid &&
        readJson(a.stateFile)?.host?.authority === hostA.authority &&
        readJson(b.stateFile)?.host?.authority === hostB.authority,
    ),
    realChatFramesOwnAdapter: Boolean(
      a?.dsh?.origin === a?.adapterOrigin &&
        b?.dsh?.origin === b?.adapterOrigin &&
        a?.view?.frameLoaded === true &&
        b?.view?.frameLoaded === true,
    ),
    bothDshDocumentsLoaded: Boolean(
      a?.dsh?.origin === a?.adapterOrigin && b?.dsh?.origin === b?.adapterOrigin,
    ),
    bothWorkspaceBridgesSynced: Boolean(
      a?.sessionId &&
        b?.sessionId &&
        a?.workspaceSync?.state === "SYNCED" &&
        b?.workspaceSync?.state === "SYNCED" &&
        samePath(a?.workspaceSync?.dshPath, a.workspace) &&
        samePath(b?.workspaceSync?.dshPath, b.workspace),
    ),
    bothDraftsRoundTripped: Boolean(a?.draftRoundTripped && b?.draftRoundTripped),
  };
}

function buildEvidence(options) {
  const {
    status,
    startedAt,
    timeline,
    host,
    windows,
    error,
    failureStep,
    vscodeFacts,
    phase = "Phase 1",
    phase2 = null,
    phase3 = null,
    extraChecks = {},
    requireExtra = false,
    phase1Checks = null,
  } = options;
  const a = windows.a;
  const b = windows.b;
  const checks = phase1Checks ?? computePhase1Checks(host, windows);
  const allChecks = { ...checks, ...extraChecks };
  const required = Object.values(allChecks);
  const hasRequiredExtra = !requireExtra || Object.keys(extraChecks).length > 0;
  return {
    kind: "shared-host-real-vscode-window-poc",
    schema: 1,
    phase,
    status: status === "PASS" && hasRequiredExtra && required.every(Boolean) ? "PASS" : "FAIL",
    at: new Date().toISOString(),
    startedAt,
    elapsedMs: Date.now() - startedAt,
    commit: process.env.GITHUB_SHA ?? null,
    environment: {
      platform: `${process.platform}-${process.arch}`,
      node: process.version,
      vscodeVersion,
      vscodeExecutable: vscodeFacts.executableSource ?? null,
      browser: vscodeFacts.browser ?? null,
    },
    host: host
      ? {
          instanceId: host.instanceId,
          authority: host.authority,
          port: host.port,
          wrapperPid: host.wrapperPid,
          servicePid: host.servicePid,
          dshHome: host.dshHome,
          dshVersion: host.dshVersion,
          profile: host.profile,
          bootstrapSessions: host.bootstrapSessions ?? null,
          plugins: host.pluginStatuses.map((plugin) => ({
            id: plugin.id,
            state: plugin.state,
            loadedInBoot: plugin.loadedInBoot,
          })),
        }
      : null,
    windows: {
      a: a ? sanitizeWindowEvidence(a) : null,
      b: b ? sanitizeWindowEvidence(b) : null,
    },
    checks: allChecks,
    phase2,
    phase3,
    failure: error
      ? {
          step: failureStep ?? null,
          message: error instanceof Error ? error.message : String(error),
        }
      : null,
    timeline,
    notes: [
      "This harness injects the shared Host through a test-only VS Code fixture extension; no production Host ownership/startup code is changed.",
      phase2
        ? "Phase 2 verifies prompt admission and persisted Session/cwd/history scope; model responses and tool execution remain NOT_RUN without valid model credentials."
        : "Prompt model responses and tool execution are not part of Phase 1.",
      "Adapter URLs/secrets, launch URL, and DSH cookie are intentionally omitted from evidence.",
    ],
  };
}

async function main() {
  if (process.platform !== "win32") throw new Error("This real dual-window POC is Windows-only.");
  if (!launcher || !fs.existsSync(launcher)) {
    throw new Error("SSN_DSH_LAUNCHER must point to the installed pinned DSH launcher.");
  }
  const startedAt = Date.now();
  const timeline = [];
  const windows = {};
  const phase2Enabled = process.env.SSN_SHARED_HOST_VSCODE_PHASE2 === "1";
  const phase3Enabled = process.env.SSN_SHARED_HOST_VSCODE_PHASE3 === "1";
  // Same harness, same probe, same VS Code: one DSH Host per window instead of
  // one shared Host. Used only for the architecture performance comparison.
  const independentMode = process.env.SSN_SHARED_HOST_VSCODE_INDEPENDENT === "1";
  let hostBundle = null;
  let hostBundleB = null;
  let tempRoot = null;
  let phase2Evidence = null;
  let phase3Evidence = null;
  let phase1ChecksBeforePerf = null;
  let evidenceStatus = "FAIL";
  let failureError = null;
  let failureStep = null;
  const vscodeFacts = {};
  let keepTemp = false;

  try {
    let phaseIncomplete = false;
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ssn-shared-host-vscode-"));
    const workspaceA = path.join(tempRoot, "project-a");
    const workspaceA2 = path.join(tempRoot, "project-a-two");
    const workspaceB = path.join(tempRoot, "project-b");
    for (const [workspace, marker] of [
      [workspaceA, "SHARED-HOST-PROJECT-A\n"],
      [workspaceA2, "SHARED-HOST-PROJECT-A2\n"],
      [workspaceB, "SHARED-HOST-PROJECT-B\n"],
    ]) {
      fs.mkdirSync(workspace, { recursive: true });
      fs.writeFileSync(path.join(workspace, "marker.txt"), marker, "utf8");
    }
    timeline.push({ at: new Date().toISOString(), event: "harness.started", detail: { tempRoot } });
    failureStep = "host.start";
    if (independentMode) {
      hostBundle = await startSharedHost(path.join(tempRoot, "independent-host-a"), timeline);
      hostBundleB = await startSharedHost(path.join(tempRoot, "independent-host-b"), timeline);
      failureStep = "host.window-session-bootstrap";
      hostBundle.bootstrapSessions = windowSessionBootstrapEnabled
        ? { a: await createWindowSession(hostBundle, workspaceA) }
        : {};
      hostBundleB.bootstrapSessions = windowSessionBootstrapEnabled
        ? { b: await createWindowSession(hostBundleB, workspaceB) }
        : {};
    } else {
      hostBundle = await startSharedHost(tempRoot, timeline);
      failureStep = "host.window-session-bootstrap";
      hostBundle.bootstrapSessions = windowSessionBootstrapEnabled
        ? {
            a: await createWindowSession(hostBundle, workspaceA),
            b: await createWindowSession(hostBundle, workspaceB),
          }
        : {};
    }
    timeline.push({
      at: new Date().toISOString(),
      event: "host.window-sessions-created",
      detail: independentMode
        ? { a: hostBundle.bootstrapSessions.a, b: hostBundleB.bootstrapSessions.b }
        : hostBundle.bootstrapSessions,
    });
    progress(
      windowSessionBootstrapEnabled
        ? "created window-scoped DSH Sessions through native workspace/session APIs"
        : "window-scoped Session bootstrap disabled for the control experiment",
    );
    failureStep = "vscode.executable";
    let codeExecutable = explicitCodeExecutable;
    if (codeExecutable === "") {
      delete process.env.ELECTRON_RUN_AS_NODE;
      codeExecutable = await downloadAndUnzipVSCode({
        version: vscodeVersion,
        cachePath: path.join(os.tmpdir(), "skill-studio-next-vscode-cache"),
      });
      vscodeFacts.executableSource = "downloaded-v1.150.0-cache";
    } else {
      assert(fs.existsSync(codeExecutable), "SSN_VSCODE_EXECUTABLE does not exist");
      vscodeFacts.executableSource = "explicit";
    }

    failureStep = "window.a.launch";
    const launchedA = await launchWindow({
      label: "a",
      workspace: workspaceA,
      tempRoot,
      host: hostBundle,
      timeline,
      windows,
      codeExecutable,
    });
    vscodeFacts.browser = launchedA.window.browserFacts?.browser ?? null;
    failureStep = "window.a.drive";
    await driveWindow(launchedA.window, timeline);

    failureStep = "window.b.launch";
    const launchedB = await launchWindow({
      label: "b",
      workspace: workspaceB,
      tempRoot,
      host: independentMode ? hostBundleB : hostBundle,
      timeline,
      windows,
      codeExecutable,
    });
    failureStep = "window.b.drive";
    await driveWindow(launchedB.window, timeline);

    failureStep = "checks";
    const stateA = readJson(windows.a.stateFile);
    const stateB = readJson(windows.b.stateFile);
    assert(windows.a.mainPid !== windows.b.mainPid, "the two VS Code main PIDs collided");
    assert(
      windows.a.extensionHostPid && windows.b.extensionHostPid,
      "one of the real Extension Host PIDs is missing",
    );
    assert(
      windows.a.extensionHostPid !== windows.b.extensionHostPid,
      "the two Extension Host PIDs collided",
    );
    assert(
      windows.a.adapterOrigin !== windows.b.adapterOrigin,
      "the two windows used the same adapter origin",
    );
    if (independentMode) {
      assert(
        stateA?.host?.authority === hostBundle.authority &&
          stateB?.host?.authority === hostBundleB.authority,
        "the windows are not attached to their own Host authorities",
      );
      assert(
        stateA?.host?.instanceId === hostBundle.instanceId &&
          stateB?.host?.instanceId === hostBundleB.instanceId &&
          hostBundle.instanceId !== hostBundleB.instanceId,
        "the windows do not each own a distinct Host instance",
      );
    } else {
      assert(
        stateA?.host?.authority === hostBundle.authority &&
          stateB?.host?.authority === hostBundle.authority,
        "the windows are not attached to the same Host authority",
      );
      assert(
        stateA?.host?.instanceId === hostBundle.instanceId &&
          stateB?.host?.instanceId === hostBundle.instanceId,
        "the windows are not attached to the same Host instance",
      );
    }
    assert(windows.a.draftRoundTripped, "window A did not receive the typed draft");
    assert(windows.b.draftRoundTripped, "window B did not receive the typed draft");
    if (independentMode) {
      phase1ChecksBeforePerf = computeIndependentPhase1Checks(hostBundle, hostBundleB, windows);
    }
    if (process.env.SSN_SHARED_HOST_VSCODE_PERF === "1") {
      failureStep = "startup-perf";
      if (!independentMode) phase1ChecksBeforePerf = computePhase1Checks(hostBundle, windows);
      await runStartupPerfScenario({ windows, timeline, codeExecutable });
    }
    if (phase3Enabled) {
      failureStep = "phase3";
      phase3Evidence = {
        status: "RUNNING",
        checks: {},
        steps: {},
      };
      await runPhase3Scenario({
        windows,
        host: hostBundle,
        timeline,
        result: phase3Evidence,
        codeExecutable,
      });
      if (phase3Evidence.status !== "PASS") phaseIncomplete = true;
    }
    if (phase2Enabled) {
      failureStep = "phase2";
      phase2Evidence = {
        status: "RUNNING",
        checks: {},
        prompts: [],
        modelResponses: "NOT_RUN",
        toolExecution: "NOT_RUN",
      };
      await runPhase2Scenario({
        windows,
        host: hostBundle,
        workspaceA,
        workspaceA2,
        workspaceB,
        timeline,
        result: phase2Evidence,
      });
    }
    evidenceStatus = phaseIncomplete ? "FAIL" : "PASS";
  } catch (error) {
    failureError = error;
    keepTemp = true;
    timeline.push({
      at: new Date().toISOString(),
      event: "harness.failed",
      detail: {
        step: failureStep,
        message: error instanceof Error ? error.message : String(error),
      },
    });
    for (const [label, window] of Object.entries(windows)) {
      try {
        const finalState = readJson(window.stateFile);
        window.finalState = finalState
          ? {
              view: finalState.view ?? null,
              manager: finalState.manager ?? null,
              workspaceSync: finalState.workspaceSync ?? null,
              workspaceBinding: finalState.workspaceBinding ?? null,
              themeSync: finalState.themeSync ?? null,
            }
          : null;
        if (window.dsh) {
          window.screenshotDsh = await captureScreenshot(
            window.client,
            window.dsh.sessionId,
            path.join(evidenceDirectory, `window-${label}-failure-dsh.png`),
          );
        }
        if (window.pageSession) {
          window.screenshotWorkbench = await captureScreenshot(
            window.client,
            window.pageSession,
            path.join(evidenceDirectory, `window-${label}-failure-workbench.png`),
          );
        }
      } catch {
        // failure capture is best effort
      }
    }
  } finally {
    const cleanup = [];
    for (const label of ["b", "a"]) {
      if (windows[label]) {
        await closeWindow(windows[label], timeline).catch(() => {});
        cleanup.push({
          window: label,
          mainPid: windows[label].mainPid,
          mainExited: windows[label].exited,
          extensionHostAlive: isAlive(windows[label].extensionHostPid),
          adapterPortClosed: windows[label].adapterPort
            ? !(await isPortListening(windows[label].adapterPort))
            : null,
        });
      }
    }
    for (const bundle of [hostBundle, hostBundleB]) {
      if (!bundle?.host) continue;
      try {
        if (bundle.host.retainsContext) {
          const stopped = await bundle.host.stop();
          cleanup.push({
            host: {
              stopped: stopped.stopped,
              reason: stopped.reason ?? null,
              serviceGone: stopped.serviceGone ?? null,
            },
          });
          if (!stopped.stopped) {
            keepTemp = true;
            cleanup.push({ hostForceKill: forceKillOwnedHost(bundle) });
          }
        }
      } catch (error) {
        cleanup.push({ host: { stopError: String(error) } });
        cleanup.push({ hostForceKill: forceKillOwnedHost(bundle) });
        keepTemp = true;
      }
    }
    timeline.push({ at: new Date().toISOString(), event: "harness.cleanup", detail: cleanup });
    const evidence = buildEvidence({
      status: evidenceStatus,
      startedAt,
      timeline,
      host: hostBundle,
      windows,
      error: failureError,
      failureStep,
      vscodeFacts,
      phase: phase3Enabled ? "Phase 3" : phase2Enabled ? "Phase 2" : "Phase 1",
      phase2: phase2Evidence,
      phase3: phase3Evidence,
      extraChecks: phase2Enabled ? (phase2Evidence?.checks ?? {}) : {},
      requireExtra: phase2Enabled,
      phase1Checks: phase1ChecksBeforePerf,
    });
    evidence.cleanup = cleanup;
    if (independentMode) {
      evidence.mode = "independent-host";
      evidence.hostB = hostBundleB
        ? {
            instanceId: hostBundleB.instanceId,
            authority: hostBundleB.authority,
            port: hostBundleB.port,
            wrapperPid: hostBundleB.wrapperPid,
            servicePid: hostBundleB.servicePid,
            dshHome: hostBundleB.dshHome,
            dshVersion: hostBundleB.dshVersion,
            profile: hostBundleB.profile,
            bootstrapSessions: hostBundleB.bootstrapSessions ?? null,
          }
        : null;
    }
    evidence.tempRoot = tempRoot;
    evidence.tempRetained = keepTemp || keepTempOnSuccess;
    const caModeTracePath = hostBundle?.caModeTracePath ?? null;
    if (caModeTracePath && fs.existsSync(caModeTracePath)) {
      evidence.caModeTrace = fs
        .readFileSync(caModeTracePath, "utf8")
        .split(/\r?\n/u)
        .filter((line) => line.trim() !== "")
        .slice(-400)
        .map((line) => {
          try {
            return JSON.parse(line);
          } catch {
            return { parseError: true, line: line.slice(0, 500) };
          }
        });
    }
    if (evidence.status !== "PASS") evidenceStatus = "FAIL";
    try {
      writeJsonAtomic(evidencePath, evidence);
      process.stdout.write(`${JSON.stringify(evidence, null, 2)}\n`);
      process.stdout.write(`Evidence: ${evidencePath}\n`);
    } catch (error) {
      process.stderr.write(`Could not write evidence: ${String(error)}\n`);
    }
    if (!keepTemp && !keepTempOnSuccess && tempRoot) {
      fs.rmSync(tempRoot, { recursive: true, force: true });
    } else if (tempRoot) {
      process.stderr.write(`Temporary POC directory retained: ${tempRoot}\n`);
    }
  }
  if (failureError) {
    process.stderr.write(
      `${failureError instanceof Error ? failureError.message : String(failureError)}\n`,
    );
    process.exitCode = 1;
  } else if (evidenceStatus !== "PASS") {
    process.exitCode = 1;
  }
}

main().catch((error) => {
  process.stderr.write(
    `${error instanceof Error ? error.stack || error.message : String(error)}\n`,
  );
  process.exitCode = 1;
});

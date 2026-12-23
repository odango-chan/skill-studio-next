/**
 * Real DSH integration acceptance for C3 Workspace Binding.
 *
 * It does not mock DSH, the Local Bridge or the B bundle:
 *   1. boots a real `@deepseek-ai/dsh` Web host on an isolated DSH_HOME;
 *   2. installs the real `@skill-studio-next/ca-mode` workspace bridge bundle;
 *   3. starts C's real LocalAdapter + WorkspaceBinding + WorkspaceSync in front;
 *   4. drives a real headless Chrome through the bridge-served DSH page;
 *   5. runs a real Agent chat in project A, switches the workspace to B without
 *      restarting DSH or reloading the page, continues the same Session and
 *      asks the Agent to read a file that exists in both projects with
 *      different contents;
 *   6. verifies multi-root, manual override/resume, invalid root and bridge
 *      disconnect/reconnect behaviour.
 *
 * Run (Windows/macOS/Linux; Chrome required):
 *   DSH_INSTALL_DIR=/path/to/node_modules/@deepseek-ai/dsh \
 *   DSH_NODE_EXECUTABLE=$(which node) \
 *   CHROME_PATH="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" \
 *   node scripts/dsh-for-vscode/workspace-managed-acceptance.mjs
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

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const extensionDir = path.join(root, "extensions", "dsh-for-vscode");
const pluginDir = path.join(root, "dsh", "plugins", "ca-mode");
const evidencePath =
  process.env.SSN_WORKSPACE_EVIDENCE ??
  path.join(extensionDir, "evidence", "workspace-managed.json");
const dshInstallDir = process.env.DSH_INSTALL_DIR;
const dshNode = process.env.DSH_NODE_EXECUTABLE ?? process.execPath;
const chrome =
  process.env.CHROME_PATH ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const dshBin = path.join(dshInstallDir ?? "", "lib", "bin.js");
const keep = process.argv.includes("--keep");
const skipChat = process.env.SSN_C3_SKIP_CHAT === "1";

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

const { startLocalAdapter } = require(
  path.join(extensionDir, "dist", "src", "transport", "local-adapter.js"),
);
const { authenticateWithLaunchUrl } = require(
  path.join(extensionDir, "dist", "src", "transport", "dsh-auth.js"),
);
const configOverlay = require(
  path.join(extensionDir, "dist", "src", "instance", "config-overlay.js"),
);
const { WorkspaceBinding } = require(
  path.join(extensionDir, "dist", "src", "workspace", "workspace-binding.js"),
);
const { WorkspaceSync } = require(path.join(extensionDir, "dist", "src", "workspace", "sync.js"));
const { isBootDocumentEntryLoaded } = require(
  path.join(extensionDir, "dist", "src", "plugins", "plugin-manager.js"),
);
const { PluginManager } = require(
  path.join(extensionDir, "dist", "src", "plugins", "plugin-manager.js"),
);
const { findLauncher } = require(path.join(extensionDir, "dist", "src", "instance", "launcher.js"));

const COMPOSER = '[data-composer-input="true"]';
const SEND_BUTTON = '[aria-label="发送消息"], [aria-label="Send message"]';
const results = [];
const cleanups = [];
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

function record(id, name, status, detail) {
  results.push({ id, name, status, detail });
  console.log(`${status}  ${id} ${name}`);
}

function cleanText(value) {
  if (typeof value !== "string") return value;
  let text = value;
  for (const [needle, replacement] of [
    [root, "<repo>"],
    [os.homedir(), "<user-home>"],
    [dshInstallDir, "<dsh-install>"],
    [os.tmpdir(), "<temp>"],
  ]) {
    if (typeof needle === "string" && needle !== "") {
      text = text.split(needle).join(replacement);
    }
  }
  return text
    .replace(/([?&]__adapter=)[^&\s"']+/gu, "$1<redacted>")
    .replace(/([?&]token=)[^&\s"']+/gu, "$1<redacted>")
    .replace(/dsh-auth-[A-Za-z0-9._-]+/gu, "dsh-auth-<redacted>");
}

function cleanDeep(value, key = "") {
  if (
    typeof value === "string" &&
    /cookie|secret|token|credential|authorization|password|apikey/iu.test(key)
  ) {
    return "<redacted>";
  }
  if (typeof value === "string") return cleanText(value);
  if (Array.isArray(value)) return value.map((entry) => cleanDeep(entry));
  if (value && typeof value === "object") {
    const out = {};
    for (const [entryKey, entryValue] of Object.entries(value)) {
      out[entryKey] = cleanDeep(entryValue, entryKey);
    }
    return out;
  }
  return value;
}

function samePath(left, right) {
  if (typeof left !== "string" || typeof right !== "string" || left === "" || right === "") {
    return false;
  }
  const canonical = (value) => {
    const declared = path.resolve(value);
    let resolved;
    try {
      resolved = realpathSync.native(declared);
    } catch {
      try {
        resolved = path.join(realpathSync.native(path.dirname(declared)), path.basename(declared));
      } catch {
        resolved = declared;
      }
    }
    return process.platform === "win32" ? resolved.toLowerCase() : resolved;
  };
  return canonical(left) === canonical(right);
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
  constructor(home, options = {}) {
    this.home = home;
    this.profile = options.profile ?? "web";
    this.patchPaths = options.patchPaths ?? [];
    this.child = null;
    this.stderr = "";
    this.stdout = "";
  }
  async start() {
    const args = [dshBin, "--profile", this.profile];
    for (const patch of this.patchPaths) args.push("--patch", patch);
    args.push("--host", "127.0.0.1", "--no-open", "--port", "0");
    this.child = spawn(dshNode, args, {
      env: { ...process.env, DSH_HOME: this.home, ELECTRON_RUN_AS_NODE: "1" },
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
    let stderr = "";
    this.stderr = stderr;
    this.child.stderr.setEncoding("utf8");
    this.child.stderr.on("data", (chunk) => {
      stderr += chunk;
      this.stderr = stderr;
    });
    const url = await new Promise((done, fail) => {
      let buffer = "";
      const timer = setTimeout(
        () => fail(new Error(`DSH web did not print a URL: ${stderr}`)),
        90000,
      );
      this.child.stdout.setEncoding("utf8");
      this.child.stdout.on("data", (chunk) => {
        buffer += chunk;
        this.stdout = buffer;
        const match = /dsh web:\s*(http:\/\/127\.0\.0\.1:\d+\/\?token=\S+)/u.exec(buffer);
        if (match?.[1]) {
          clearTimeout(timer);
          done(match[1]);
        }
      });
      this.child.on("close", (code) => {
        clearTimeout(timer);
        fail(new Error(`DSH exited before printing a URL (code ${code}): ${stderr}`));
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

function assistantReplyExpression(token) {
  return `(() => {
    const token = ${JSON.stringify(token)};
    const userBubble = '[class*="userRow"], [class*="userStack"], [data-role="user"]';
    const chrome = 'nav, [class*="crumb"], [contenteditable="true"], textarea';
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
      working: /Deep diving|Working/u.test(body),
      completed: /Completed/u.test(body),
    };
  })()`;
}

async function waitFor(check, timeoutMs, intervalMs = 500) {
  const deadline = Date.now() + timeoutMs;
  let last = null;
  while (Date.now() < deadline) {
    last = await check();
    if (last) return last;
    await sleep(intervalMs);
  }
  return last;
}

async function waitForSync(sync, predicate, timeoutMs = 25000) {
  return await waitFor(
    async () => {
      const diagnostics = sync.diagnostics();
      return predicate(diagnostics) ? diagnostics : null;
    },
    timeoutMs,
    500,
  );
}

async function typeAndSend(page, text) {
  const ready = await waitFor(
    async () => await page.evaluate(`Boolean(document.querySelector(${JSON.stringify(COMPOSER)}))`),
    90000,
    500,
  );
  if (!ready) throw new Error("the DSH composer did not appear");
  await page.evaluate(`(() => {
    const input = document.querySelector(${JSON.stringify(COMPOSER)});
    input?.focus();
  })()`);
  await page.send("Input.insertText", { text });
  const inserted = await waitFor(
    async () =>
      (
        await page.evaluate(`(() => {
        const input = document.querySelector(${JSON.stringify(COMPOSER)});
        return input ? input.innerText : "";
      })()`)
      )?.includes(text),
    5000,
    200,
  );
  if (!inserted) throw new Error("the message did not reach the DSH composer");
  const clicked = await page.evaluate(`(() => {
    const button = document.querySelector(${JSON.stringify(SEND_BUTTON)});
    if (!button) return false;
    button.click();
    return true;
  })()`);
  if (!clicked) {
    await page.send("Input.dispatchKeyEvent", {
      type: "rawKeyDown",
      key: "Enter",
      code: "Enter",
      windowsVirtualKeyCode: 13,
      nativeVirtualKeyCode: 13,
    });
    await page.send("Input.dispatchKeyEvent", {
      type: "keyUp",
      key: "Enter",
      code: "Enter",
      windowsVirtualKeyCode: 13,
      nativeVirtualKeyCode: 13,
    });
  }
  const submitted = await waitFor(
    async () =>
      await page.evaluate(`(() => {
        const input = document.querySelector(${JSON.stringify(COMPOSER)});
        const body = document.body ? document.body.innerText : "";
        return (!input || input.innerText.trim() === "") && body.includes(${JSON.stringify(text)});
      })()`),
    15000,
    300,
  );
  if (!submitted) throw new Error("the message was not submitted");
}

async function waitForReply(page, token, timeoutMs = 180000, requireExact = false) {
  const found = await waitFor(
    async () => {
      const sample = await page.evaluate(assistantReplyExpression(token));
      if (sample?.found !== true) return null;
      if (requireExact && sample.exact !== true) return null;
      return sample;
    },
    timeoutMs,
    1000,
  );
  if (!found) {
    const tail = await page.evaluate(`document.body ? document.body.innerText.slice(-1200) : ""`);
    throw new Error(`no Assistant reply with ${token}; body tail: ${String(tail)}`);
  }
  return found;
}

async function readHostStatus(page, adapter, sessionId) {
  const pathName = `${adapter.prefix}/__skill-studio/ca/workspace/status?sessionId=${encodeURIComponent(sessionId)}`;
  return await page.evaluate(
    `fetch(${JSON.stringify(pathName)}).then((response) => response.json())`,
  );
}

async function postHostSet(page, adapter, body) {
  const pathName = `${adapter.prefix}/__skill-studio/ca/workspace/set`;
  return await page.evaluate(
    `fetch(${JSON.stringify(pathName)}, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: ${JSON.stringify(JSON.stringify(body))},
    }).then(async (response) => ({ status: response.status, body: await response.json() }))`,
  );
}

async function postNativeCwd(page, adapter, sessionId, targetPath) {
  const pathName = `${adapter.prefix}/__skill-studio/ca/acceptance/native-working-directory`;
  return await page.evaluate(
    `fetch(${JSON.stringify(pathName)}, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: ${JSON.stringify(JSON.stringify({ sessionId, path: targetPath }))},
    }).then(async (response) => ({ status: response.status, body: await response.json() }))`,
  );
}

async function main() {
  const tempRoot = mkdtempSync(path.join(os.tmpdir(), "ssn-c3-workspace-"));
  const home = path.join(tempRoot, "home");
  const instanceDir = path.join(tempRoot, "instance");
  const pluginBundleDir = path.join(tempRoot, "ca-mode-bundle");
  const workspaceA = path.join(tempRoot, "project-a");
  const workspaceB = path.join(tempRoot, "project-b");
  const workspaceC = path.join(tempRoot, "project-c");
  const workspaceInvalid = path.join(tempRoot, "project-invalid");
  for (const directory of [
    home,
    instanceDir,
    workspaceA,
    workspaceB,
    workspaceC,
    workspaceInvalid,
  ]) {
    mkdirSync(directory, { recursive: true });
  }
  // Install from a temp COPY of the bundle. The profile dependency is a local
  // link; deleting the temp profile must never be able to follow that link back
  // into the repository's plugin source directory.
  cpSync(pluginDir, pluginBundleDir, { recursive: true });
  writeFileSync(path.join(workspaceA, "marker.txt"), "PROJECT-A-MARKER\n", "utf8");
  writeFileSync(path.join(workspaceB, "marker.txt"), "PROJECT-B-MARKER\n", "utf8");
  writeFileSync(path.join(workspaceC, "marker.txt"), "PROJECT-C-MARKER\n", "utf8");
  writeFileSync(path.join(workspaceInvalid, "marker.txt"), "PROJECT-INVALID-MARKER\n", "utf8");

  let host = null;
  let adapter = null;
  let page = null;
  try {
    const pinnedLauncher = process.env.SSN_DSH_LAUNCHER ?? "";
    const launcher =
      pinnedLauncher !== ""
        ? { command: pinnedLauncher, args: [], label: "env-pinned" }
        : findLauncher();
    if (launcher === null) throw new Error("no DSH launcher was found");
    // Use the C extension's own native PluginManager, exactly as the managed
    // instance does: bootstrap the profile, install the local ca-mode bundle and
    // select it in the profile's bundle list.
    const pluginLogs = [];
    const pluginManager = new PluginManager({
      dshHome: home,
      profile: "skillstudio",
      launcherCommand: launcher.command,
      userDshHome: configOverlay.resolveUserDshHome(),
      pluginDefinitions: [
        {
          id: "ca-mode",
          packageName: "@skill-studio-next/ca-mode",
          displayName: "CA Mode",
          sourcePath: pluginBundleDir,
          entryId: "skill-studio-ca-mode",
        },
      ],
      pluginSourceMode: "development",
      log: (event, data) => pluginLogs.push({ event, data: data ?? null }),
    });
    const profile = await pluginManager.ensureProfile();
    if (!profile.ok) {
      throw new Error(`profile bootstrap failed: ${profile.error ?? "unknown"}`);
    }
    const install = await pluginManager.install("ca-mode");
    if (!install.installed) {
      console.error("PLUGIN_INSTALL_FAILED", JSON.stringify({ install, pluginLogs }, null, 2));
      throw new Error(
        `ca-mode install failed: ${install.state} ${install.reason ?? "unknown"} ${install.error ?? ""}`,
      );
    }
    const credentialsPatch = configOverlay.writeCredentialsOverlay({
      instanceDirectory: instanceDir,
    });
    const modelPatches = configOverlay.findUserModelPatches();
    const patchPaths = [...(credentialsPatch === null ? [] : [credentialsPatch]), ...modelPatches];
    record(
      "C3.00",
      "isolated DSH profile, ca-mode bundle and user model/credential overlays are ready",
      "PASS",
      {
        profile: "skillstudio",
        launcher: launcher.label,
        caModePluginState: install.state,
        credentialsOverlayApplied: credentialsPatch !== null,
        modelPatchCount: modelPatches.length,
      },
    );

    // Enable only the acceptance-only native working-directory seam on the real
    // DSH Host. The product route never registers without this explicit flag.
    process.env.SSN_C3_ACCEPTANCE_NATIVE_CWD = "1";
    host = new Host(home, { profile: "skillstudio", patchPaths });
    cleanups.push(() => host.stop());
    const launchUrl = await host.start();
    const authenticated = await authenticateWithLaunchUrl(launchUrl);
    const bootResponse = await fetch(`http://${authenticated.authority}/`, {
      headers: { cookie: authenticated.cookie },
    });
    const bootHtml = await bootResponse.text();
    const caModeBootEntry = isBootDocumentEntryLoaded(bootHtml, "@skill-studio-next/ca-mode");
    record(
      "C3.00b",
      "the controlled DSH boot document serves the ca-mode client entry",
      caModeBootEntry === true ? "PASS" : "FAIL",
      { caModeBootEntry },
    );
    const instanceId = "c3-acceptance-instance";
    const binding = new WorkspaceBinding({
      folders: [
        {
          uri: pathToFileUrl(workspaceA),
          fsPath: workspaceA,
          name: "project-a",
          scheme: "file",
        },
      ],
      log: () => {},
    });
    const sync = new WorkspaceSync({ binding, log: () => {} });
    sync.setBridge(true, instanceId);
    const createAdapter = async (preferredPort) =>
      await startLocalAdapter({
        host: {
          authority: authenticated.authority,
          port: authenticated.port,
          cookie: authenticated.cookie,
          source: "c3-acceptance",
        },
        token: "abcdefgh1234",
        preferredPort,
        workspaceBridge: {
          state: () => sync.state(),
          ack: (raw) => sync.acceptAck(raw),
        },
        log: () => {},
      });
    adapter = await createAdapter();
    cleanups.push(() => adapter.dispose());
    page = new BrowserPage(path.join(tempRoot, "chrome"));
    cleanups.push(() => page.close());
    await page.start(adapter.baseUrl);
    await page.waitReady();
    await page.evaluate(`window.__ssnC3NoReloadMarker = "alive"`);

    const initial = await waitForSync(
      sync,
      (diagnostics) =>
        diagnostics.state === "SYNCED" &&
        diagnostics.dshWorkspace.path !== null &&
        samePath(diagnostics.dshWorkspace.path, workspaceA),
      30000,
    );
    if (!initial) {
      let pageText = "";
      try {
        pageText = await page.evaluate(
          `document.body ? document.body.innerText.slice(0, 2000) : ""`,
        );
      } catch {
        pageText = "<unreadable>";
      }
      throw new Error(
        `initial workspace sync did not reach SYNCED: ${JSON.stringify(sync.diagnostics())}\nDSH stderr: ${host.stderr.slice(-4000)}\nDSH page: ${pageText}`,
      );
    }
    const initialSession = initial.dshWorkspace.sessionId;
    const initialPid = host.child?.pid ?? null;
    const initialAdapterPort = adapter.port;
    const initialStatus = await readHostStatus(page, adapter, initialSession);
    record("C3-01", "single-root workspace auto-binds and DSH reads back project A", "PASS", {
      bindingState: initial.bindingState,
      state: initial.state,
      sessionId: initialSession,
      hostReadBack: initialStatus,
    });

    let replyA = null;
    if (!skipChat) {
      await typeAndSend(page, "Reply with exactly: C3-PROJECT-A-OK");
      replyA = await waitForReply(page, "C3-PROJECT-A-OK", 180000, true);
      record("C3-01b", "a real Agent chat works in project A", "PASS", {
        exact: replyA.exact,
        matches: replyA.matches,
      });
    }

    // A -> B without stopping DSH, reloading the page or creating a Session.
    binding.updateFolders([
      { uri: pathToFileUrl(workspaceB), fsPath: workspaceB, name: "project-b", scheme: "file" },
    ]);
    sync.refresh("acceptance-a-to-b");
    const switched = await waitForSync(
      sync,
      (diagnostics) =>
        diagnostics.state === "SYNCED" &&
        diagnostics.dshWorkspace.path !== null &&
        samePath(diagnostics.dshWorkspace.path, workspaceB) &&
        diagnostics.dshWorkspace.verified === true,
      30000,
    );
    if (!switched) {
      throw new Error(`A->B did not reach SYNCED: ${JSON.stringify(sync.diagnostics())}`);
    }
    const statusB = await readHostStatus(page, adapter, initialSession);
    const markerAlive = await page.evaluate(`window.__ssnC3NoReloadMarker === "alive"`);
    const chatStillRendered = await page.evaluate(
      `(document.body?.innerText || "").includes("C3-PROJECT-A-OK")`,
    );
    record("C3-02", "A -> B updates the active DSH Session without restarting DSH", "PASS", {
      sessionIdBefore: initialSession,
      sessionId: switched.dshWorkspace.sessionId,
      sessionPreserved: switched.dshWorkspace.sessionId === initialSession,
      dshPidPreserved: (host.child?.pid ?? null) === initialPid,
      dshPidBefore: initialPid,
      dshPidAfter: host.child?.pid ?? null,
      adapterPortPreserved: adapter.port === initialAdapterPort,
      adapterPortBefore: initialAdapterPort,
      adapterPortAfter: adapter.port,
      pageNotReloaded: markerAlive,
      chatStillRendered,
      hostReadBack: statusB,
    });

    // Real Agent reads a file in the current working directory. Both projects
    // contain marker.txt with different contents, so the reply proves which
    // directory the Agent actually used.
    let replyB = null;
    if (!skipChat) {
      await typeAndSend(
        page,
        "Read the file marker.txt in the current working directory and reply with only the file's exact content and nothing else.",
      );
      replyB = await waitForReply(page, "PROJECT-B-MARKER", 180000, true);
      record("C3-02b", "the same Session's real Agent reads project B, not project A", "PASS", {
        exact: replyB.exact,
        matches: replyB.matches,
        sessionId: sync.diagnostics().dshWorkspace.sessionId,
        sessionPreserved: sync.diagnostics().dshWorkspace.sessionId === initialSession,
      });
    }

    // Continuous switching: A -> B -> C without waiting between revisions.
    // The old B state is retained for a delayed-request probe after C wins.
    const staleState = sync.state().body;
    binding.updateFolders([
      { uri: pathToFileUrl(workspaceA), fsPath: workspaceA, name: "project-a", scheme: "file" },
    ]);
    sync.refresh("acceptance-b-to-a");
    const backA = await waitForSync(
      sync,
      (diagnostics) =>
        diagnostics.state === "SYNCED" &&
        diagnostics.dshWorkspace.path !== null &&
        samePath(diagnostics.dshWorkspace.path, workspaceA),
      30000,
    );
    binding.updateFolders([
      { uri: pathToFileUrl(workspaceC), fsPath: workspaceC, name: "project-c", scheme: "file" },
    ]);
    sync.refresh("acceptance-a-to-b-again");
    const backC = await waitForSync(
      sync,
      (diagnostics) =>
        diagnostics.state === "SYNCED" &&
        diagnostics.dshWorkspace.path !== null &&
        samePath(diagnostics.dshWorkspace.path, workspaceC),
      30000,
    );
    record(
      "C3-03",
      "continuous A -> B -> C switching ends on the current VS Code workspace",
      backA && backC ? "PASS" : "FAIL",
      {
        backA: backA?.dshWorkspace.path ?? null,
        final: sync.diagnostics().dshWorkspace.path,
        finalSessionId: sync.diagnostics().dshWorkspace.sessionId,
      },
    );

    let replyC = null;
    if (!skipChat) {
      await typeAndSend(
        page,
        "Read the file marker.txt in the current working directory and reply with only the file's exact content and nothing else.",
      );
      replyC = await waitForReply(page, "PROJECT-C-MARKER", 180000, true);
      record("C3-03b", "the same Session's real Agent reads the final project C", "PASS", {
        exact: replyC.exact,
        matches: replyC.matches,
        sessionId: sync.diagnostics().dshWorkspace.sessionId,
        sessionPreserved: sync.diagnostics().dshWorkspace.sessionId === initialSession,
      });
    }

    // A delayed request derived from the old B revision must not put DSH back
    // on A after C has already been acknowledged.
    const staleSet = await postHostSet(page, adapter, {
      protocolVersion: staleState.protocolVersion,
      source: "ca-mode",
      instanceId: staleState.instanceId,
      bridgeGeneration: staleState.bridgeGeneration,
      revision: staleState.revision,
      revisionIssuedAt: staleState.revisionIssuedAt,
      ackToken: staleState.ackToken,
      resumeEpoch: staleState.resumeEpoch,
      sessionId: initialSession,
      path: workspaceA,
    });
    const afterStale = await readHostStatus(page, adapter, initialSession);
    record(
      "C3-03c",
      "a delayed old-revision Host set is refused and cannot move DSH back to A",
      staleSet.status === 409 &&
        staleSet.body?.error === "stale-revision" &&
        samePath(afterStale.cwd, workspaceC)
        ? "PASS"
        : "FAIL",
      {
        staleStatus: staleSet.status,
        staleError: staleSet.body?.error ?? null,
        hostCwdAfterStale: afterStale.cwd,
        expectedCwd: workspaceC,
        currentRevision: sync.diagnostics().revision,
      },
    );

    // Multi-root: never auto-pick root[0]; only an explicit selection syncs.
    binding.updateFolders([
      { uri: pathToFileUrl(workspaceA), fsPath: workspaceA, name: "project-a", scheme: "file" },
      { uri: pathToFileUrl(workspaceB), fsPath: workspaceB, name: "project-b", scheme: "file" },
    ]);
    sync.refresh("acceptance-multi-root");
    const multi = sync.diagnostics();
    const multiStatus = await readHostStatus(page, adapter, initialSession);
    binding.selectActiveRoot(pathToFileUrl(workspaceB));
    sync.resumeFollowing("acceptance-select-root");
    sync.refresh("acceptance-select-root");
    const selected = await waitForSync(
      sync,
      (diagnostics) =>
        diagnostics.state === "SYNCED" &&
        diagnostics.dshWorkspace.path !== null &&
        samePath(diagnostics.dshWorkspace.path, workspaceB),
      25000,
    );
    record(
      "C3-07",
      "multi-root stays UNBOUND_MULTI_ROOT until an explicit active root is selected",
      multi.state === "UNBOUND_MULTI_ROOT" && multi.apply === false && selected ? "PASS" : "FAIL",
      {
        multiState: multi.state,
        multiApply: multi.apply,
        hostCwdBeforeSelection: multiStatus,
        selectedState: selected?.state ?? sync.diagnostics().state,
      },
    );

    // C-side MANUAL protocol through the real Local Bridge: a manual ack blocks
    // automatic following; a VS Code change must not overwrite it; resume works.
    const manualState = sync.state().body;
    const manualAck = {
      protocolVersion: "1.0",
      source: "ca-mode",
      instanceId,
      revision: manualState.revision,
      ackToken: manualState.ackToken,
      status: "manual",
      sessionId: initialSession,
      cwd: workspaceB,
      targetPath: manualState.targetPath,
      external: { cwd: workspaceB, at: Date.now() },
      verified: false,
      reason: "external-cwd-change",
      error: null,
      pluginVersion: "0.1.0",
    };
    const ackResponse = await fetch(
      `${adapter.origin}${adapter.prefix}/__skill-studio/workspace-state/ack`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-skill-studio-adapter": adapter.secret,
        },
        body: JSON.stringify(manualAck),
      },
    );
    const manualObserved = await waitForSync(
      sync,
      (diagnostics) => diagnostics.state === "MANUAL" && diagnostics.manual === true,
      5000,
    );
    binding.updateFolders([
      { uri: pathToFileUrl(workspaceA), fsPath: workspaceA, name: "project-a", scheme: "file" },
    ]);
    sync.refresh("acceptance-vscode-change-while-manual");
    await sleep(2500);
    const afterManualChange = sync.diagnostics();
    const hostAfterManual = await readHostStatus(page, adapter, initialSession);
    sync.resumeFollowing("acceptance-resume-follow");
    sync.refresh("acceptance-resume-follow");
    const resumed = await waitForSync(
      sync,
      (diagnostics) =>
        diagnostics.state === "SYNCED" &&
        diagnostics.dshWorkspace.path !== null &&
        samePath(diagnostics.dshWorkspace.path, workspaceA),
      25000,
    );
    record(
      "C3-04/05/06",
      "MANUAL blocks a VS Code change without overwriting DSH; resume follows current VS Code",
      ackResponse.status === 204 &&
        manualObserved !== null &&
        afterManualChange.manual === true &&
        afterManualChange.apply === false &&
        samePath(hostAfterManual.cwd, workspaceB) &&
        resumed !== null
        ? "PASS"
        : "FAIL",
      {
        ackStatus: ackResponse.status,
        manualState: manualObserved?.state ?? null,
        afterVSCodeChange: {
          state: afterManualChange.state,
          manual: afterManualChange.manual,
        },
        hostCwdAfterVSCodeChange: hostAfterManual.cwd,
        resumedState: resumed?.state ?? sync.diagnostics().state,
        resumedCwd: sync.diagnostics().dshWorkspace.path,
      },
    );

    const nativeSet = await postNativeCwd(page, adapter, initialSession, workspaceB);
    const nativeManual = await waitForSync(
      sync,
      (diagnostics) =>
        diagnostics.state === "MANUAL" &&
        diagnostics.manual === true &&
        diagnostics.manualSource === "dsh" &&
        diagnostics.dshWorkspace.path !== null &&
        samePath(diagnostics.dshWorkspace.path, workspaceB),
      30000,
    );
    binding.updateFolders([
      { uri: pathToFileUrl(workspaceC), fsPath: workspaceC, name: "project-c", scheme: "file" },
    ]);
    sync.refresh("acceptance-vscode-change-after-native-cd");
    await sleep(2500);
    const afterSwitch = sync.diagnostics();
    const hostAfterSwitch = await readHostStatus(page, adapter, initialSession);
    sync.resumeFollowing("acceptance-follow-native-cd");
    sync.refresh("acceptance-follow-native-cd");
    const followed = await waitForSync(
      sync,
      (diagnostics) =>
        diagnostics.state === "SYNCED" &&
        diagnostics.dshWorkspace.path !== null &&
        samePath(diagnostics.dshWorkspace.path, workspaceC),
      30000,
    );
    record(
      "C3-04d",
      "a native DSH workingDirectory.set outside the C3 bridge enters MANUAL; VS Code switches do not overwrite it and FOLLOW re-syncs the latest workspace",
      nativeSet.status === 200 &&
        nativeManual !== null &&
        afterSwitch.state === "MANUAL" &&
        afterSwitch.manual === true &&
        samePath(hostAfterSwitch.cwd, workspaceB) &&
        followed !== null
        ? "PASS"
        : "FAIL",
      {
        nativeSet,
        manualState: nativeManual?.state ?? null,
        manualSource: nativeManual?.manualSource ?? null,
        manualCwd: nativeManual?.dshWorkspace.path ?? null,
        afterVSCodeChange: {
          state: afterSwitch.state,
          manual: afterSwitch.manual,
          apply: afterSwitch.apply,
        },
        hostCwdAfterVSCodeChange: hostAfterSwitch.cwd,
        followedCwd: followed?.dshWorkspace.path ?? null,
        followedRevision: followed?.revision ?? null,
        followedAck: followed?.lastAck?.status ?? null,
        sessionId: followed?.dshWorkspace.sessionId ?? initialSession,
      },
    );

    // Invalid root: delete an active root, keep the DSH Session directory and
    // never fall back to home or another root.
    binding.updateFolders([
      {
        uri: pathToFileUrl(workspaceInvalid),
        fsPath: workspaceInvalid,
        name: "project-invalid",
        scheme: "file",
      },
    ]);
    sync.refresh("acceptance-invalid-bind");
    const invalidBound = await waitForSync(
      sync,
      (diagnostics) =>
        diagnostics.state === "SYNCED" &&
        diagnostics.dshWorkspace.path !== null &&
        samePath(diagnostics.dshWorkspace.path, workspaceInvalid),
      25000,
    );
    rmSync(workspaceInvalid, { recursive: true, force: true });
    sync.refresh("acceptance-invalid-delete");
    await sleep(1000);
    const invalid = sync.diagnostics();
    const hostInvalid = await readHostStatus(page, adapter, initialSession);
    record(
      "C3-08",
      "a deleted active root keeps the current DSH workspace and reports the failure",
      invalidBound !== null &&
        invalid.state === "SYNC_FAILED" &&
        invalid.apply === false &&
        samePath(hostInvalid.cwd, workspaceInvalid)
        ? "PASS"
        : "FAIL",
      {
        invalidBoundState: invalidBound?.state ?? null,
        state: invalid.state,
        reason: invalid.reason,
        apply: invalid.apply,
        dshCwd: invalid.dshWorkspace.path,
        hostReadBack: hostInvalid,
      },
    );
    binding.updateFolders([
      { uri: pathToFileUrl(workspaceA), fsPath: workspaceA, name: "project-a", scheme: "file" },
    ]);
    sync.refresh("acceptance-recover-valid");
    const recovered = await waitForSync(
      sync,
      (diagnostics) =>
        diagnostics.state === "SYNCED" &&
        diagnostics.dshWorkspace.path !== null &&
        samePath(diagnostics.dshWorkspace.path, workspaceA),
      25000,
    );
    record(
      "C3-08b",
      "a restored valid root syncs again without a restart",
      recovered ? "PASS" : "FAIL",
      {
        state: sync.diagnostics().state,
        cwd: sync.diagnostics().dshWorkspace.path,
      },
    );

    // Bridge disconnect and reconnect on the same DSH host. The page stays on
    // the same adapter origin/prefix; C invalidates the revision and resyncs.
    const oldPrefix = adapter.prefix;
    const oldPort = adapter.port;
    adapter.dispose();
    sync.setBridge(false, null);
    const disconnected =
      sync.state().status === 503 && sync.diagnostics().bridge.connected === false;
    await sleep(1200);
    adapter = await createAdapter(oldPort);
    sync.setBridge(true, instanceId);
    sync.refresh("acceptance-bridge-reconnect");
    const reconnected = await waitForSync(
      sync,
      (diagnostics) =>
        diagnostics.state === "SYNCED" &&
        diagnostics.dshWorkspace.path !== null &&
        samePath(diagnostics.dshWorkspace.path, workspaceA),
      30000,
    );
    const markerAfterReconnect = await page.evaluate(`window.__ssnC3NoReloadMarker === "alive"`);
    record(
      "C3-11",
      "a bridge disconnect is reported and the same DSH Session resyncs after reconnect",
      disconnected && reconnected !== null && adapter.prefix === oldPrefix && markerAfterReconnect
        ? "PASS"
        : "FAIL",
      {
        disconnectedReported: disconnected,
        reconnectedState: reconnected?.state ?? sync.diagnostics().state,
        sameAdapterPrefix: adapter.prefix === oldPrefix,
        pageNotReloaded: markerAfterReconnect,
        sessionId: sync.diagnostics().dshWorkspace.sessionId,
        dshPidPreserved: (host.child?.pid ?? null) === initialPid,
      },
    );

    record(
      "C3-10",
      "Chat and Session stay alive across workspace switches",
      switched !== null &&
        (skipChat || replyB?.found === true) &&
        switched.dshWorkspace.sessionId === initialSession &&
        (host.child?.pid ?? null) === initialPid
        ? "PASS"
        : "FAIL",
      {
        sessionIdBefore: initialSession,
        sessionIdAfter: sync.diagnostics().dshWorkspace.sessionId,
        sessionPreserved: sync.diagnostics().dshWorkspace.sessionId === initialSession,
        dshPidBefore: initialPid,
        dshPidAfter: host.child?.pid ?? null,
        adapterPortPreserved: adapter.port === oldPort,
        pageNotReloaded: markerAfterReconnect,
      },
    );

    record("C3-09", "two VS Code windows keep independent workspace bindings", "NOT_RUN", {
      reason:
        "a second real VS Code window is not launched by this headless DSH/Local Bridge acceptance; each window owns its own Extension Host, instance id, adapter and WorkspaceSync state.",
    });
    record(
      "C3-12",
      "DSH without the dynamic workspace interface reports BLOCKED, never success",
      "NOT_RUN",
      {
        reason:
          "both tested real DSH versions (0.2.2-rc.5 and the installed 0.3.0-rc.2) provide ctx.workingDirectory; the unsupported branch is exercised by Host/runtime unit tests with an explicit missing-service response.",
      },
    );
  } finally {
    for (const cleanup of cleanups.reverse()) {
      await Promise.resolve(cleanup()).catch(() => {});
    }
    if (!keep) {
      try {
        rmSync(tempRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
      } catch {
        // A still-exiting child can hold a file on Windows; the harness result is
        // already recorded and this cleanup must not mask it.
      }
    }
  }

  const requiredFailed = results.filter(
    (entry) => entry.status === "FAIL" && entry.id !== "C3-09" && entry.id !== "C3-12",
  ).length;
  const summary = {
    passed: results.filter((entry) => entry.status === "PASS").length,
    failed: results.filter((entry) => entry.status === "FAIL").length,
    notRun: results.filter((entry) => entry.status === "NOT_RUN").length,
    requiredFailed,
  };
  const evidence = {
    schema: 1,
    kind: "c3-workspace-managed-acceptance",
    generatedAt: new Date().toISOString(),
    environment: {
      platform: `${process.platform}-${process.arch}`,
      node: process.version,
      dshInstallDir: "<dsh-install>",
      dshVersion: safeDshVersion(),
      chrome: `headless ${process.platform === "win32" ? "Chrome" : "Chrome"}`,
    },
    summary,
    results: cleanDeep(results),
  };
  mkdirSync(path.dirname(evidencePath), { recursive: true });
  writeFileSync(evidencePath, `${JSON.stringify(evidence, null, 2)}\n`, "utf8");
  console.log(`evidence: ${path.relative(root, evidencePath)}`);
  console.log(
    `C3 workspace acceptance: ${summary.passed} passed, ${summary.failed} failed, ${summary.notRun} not run`,
  );
  if (requiredFailed > 0) process.exitCode = 1;
}

function pathToFileUrl(filePath) {
  const normalized = path.resolve(filePath).replaceAll("\\", "/");
  return `file://${normalized.startsWith("/") ? "" : "/"}${normalized}`;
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

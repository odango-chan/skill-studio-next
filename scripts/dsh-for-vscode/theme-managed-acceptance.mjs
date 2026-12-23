/**
 * Real DSH managed-theme integration acceptance (B-line managed mode).
 *
 * This is not a unit test and not a mock. It:
 *   1. boots a REAL `@deepseek-ai/dsh` 0.2.2-rc.5 Web host on an isolated DSH_HOME;
 *   2. installs the REAL `@skill-studio-next/dsh-theme` bundle and selects it;
 *   3. starts the REAL C Local Bridge (`dist/src/transport/local-adapter.js`) in
 *      front of that host, with a ThemeSync-shaped state/ack channel;
 *   4. drives a real headless Chrome over CDP into the bridge-served DSH page;
 *   5. verifies the DSH theme tokens, the body typography variables, live
 *      Light↔Dark updates without reload, stale/invalid state refusal, sync-off
 *      restoration, high contrast and standalone isolation;
 *   6. records B's real acks (status, revision, token count, typography).
 *
 * Run (macOS/Linux; Chrome required):
 *   PATH="/tmp/ssn-bin:$PATH" \
 *   DSH_INSTALL_DIR=/path/to/node_modules/@deepseek-ai/dsh \
 *   DSH_NODE_EXECUTABLE=$(which node) \
 *   CHROME_PATH="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" \
 *   node scripts/dsh-for-vscode/theme-managed-acceptance.mjs --keep
 *
 * `pnpm` must be on PATH (DSH plugin install uses it).
 */

import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const extensionDir = path.join(root, "extensions", "dsh-for-vscode");
const pluginDir = path.join(root, "dsh/plugins/dsh-theme");
const evidenceDir = path.join(extensionDir, "evidence");
const evidenceName = process.env.SSN_THEME_EVIDENCE ?? "theme-managed.json";
const packageName = "@skill-studio-next/dsh-theme";
const dshInstallDir = process.env.DSH_INSTALL_DIR;
const dshNode = process.env.DSH_NODE_EXECUTABLE ?? process.execPath;
const chrome =
  process.env.CHROME_PATH ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const keep = process.argv.includes("--keep");

if (!dshInstallDir) {
  console.error("DSH_INSTALL_DIR is required");
  process.exit(2);
}
if (!existsSync(chrome)) {
  console.error(`Chrome was not found at ${chrome}; set CHROME_PATH to a Chromium executable`);
  process.exit(2);
}
const dshBin = path.join(dshInstallDir, "lib", "bin.js");
const { startLocalAdapter } = require(
  path.join(extensionDir, "dist", "src", "transport", "local-adapter.js"),
);
const { authenticateWithLaunchUrl } = require(
  path.join(extensionDir, "dist", "src", "transport", "dsh-auth.js"),
);
// Use C's real wire constants and ack validator so the harness cannot drift
// from the product contract; B's parser is exercised by the real bundle.
const {
  parseThemeAck,
  THEME_BRIDGE_PROTOCOL_VERSION: C_PROTOCOL_VERSION,
  THEME_BRIDGE_SOURCE: C_BRIDGE_SOURCE,
} = require(path.join(extensionDir, "dist", "src", "theme", "protocol.js"));

const results = [];
let tempRoot = "";
const cleanups = [];
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const sameColor = (left, right) => String(left ?? "").toLowerCase() === String(right).toLowerCase();

function record(id, name, pass, detail) {
  results.push({ id, name, status: pass ? "PASS" : "FAIL", detail });
  console.log(`${pass ? "PASS" : "FAIL"}  ${id} ${name}`);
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
  constructor(home) {
    this.home = home;
    this.child = null;
  }

  async start() {
    this.child = spawn(
      dshNode,
      [dshBin, "--profile", "web", "--host", "127.0.0.1", "--no-open", "--port", "0"],
      {
        env: { ...process.env, DSH_HOME: this.home, ELECTRON_RUN_AS_NODE: "1" },
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true,
      },
    );
    let stderr = "";
    this.child.stderr.setEncoding("utf8");
    this.child.stderr.on("data", (chunk) => (stderr += chunk));
    const url = await new Promise((done, fail) => {
      let buffer = "";
      const timer = setTimeout(
        () => fail(new Error(`DSH web did not print a URL: ${stderr}`)),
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

  async start(url, cookie) {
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
    if (cookie) {
      const [name, ...rest] = String(cookie).split("=");
      const value = rest.join("=");
      await this.send("Network.setCookie", {
        name,
        value,
        domain: "127.0.0.1",
        path: "/",
        httpOnly: true,
        sameSite: "Lax",
      });
    }
    await this.send("Page.navigate", { url });
    return this;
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
    if (result.exceptionDetails)
      throw new Error(`evaluate failed: ${JSON.stringify(result.exceptionDetails)}`);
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

  async waitFor(expression, predicate, timeoutMs = 8000) {
    const deadline = Date.now() + timeoutMs;
    let last = null;
    while (Date.now() < deadline) {
      last = await this.evaluate(expression);
      if (predicate(last)) return last;
      await sleep(250);
    }
    throw new Error(`condition not met; last=${JSON.stringify(last)}`);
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

const SAMPLE = `(() => {
  const body = document.body;
  if (!body) return null;
  const style = getComputedStyle(body);
  const read = (name) => style.getPropertyValue(name).trim();
  return {
    brandPrimary: read("--dsw-alias-brand-primary"),
    bgBase: read("--dsw-alias-bg-base"),
    bgLayer2: read("--dsw-alias-bg-layer-2"),
    labelPrimary: read("--dsw-alias-label-primary"),
    contentFontSize: body.style.getPropertyValue("--dsh-content-font-size"),
    codeFontSize: body.style.getPropertyValue("--dsh-code-font-size"),
    textFontFamily: body.style.getPropertyValue("--dsh-font-family-text"),
    codeFontFamily: body.style.getPropertyValue("--dsh-font-family-code"),
    preference: document.documentElement.dataset.dsThemeSource || "",
    marker: window.__ssnNoReloadMarker ?? null,
  };
})()`;

function lightColors() {
  return {
    "editor.background": "#ffffff",
    "sideBar.background": "#f3f3f3",
    "editorWidget.background": "#f7f9f8",
    foreground: "#1f1f1f",
    "button.background": "#087e72",
    "button.foreground": "#ffffff",
    focusBorder: "#31a795",
    descriptionForeground: "#6f6f6f",
  };
}

function darkColors() {
  return {
    "editor.background": "#15171b",
    "sideBar.background": "#1b1e24",
    "editorWidget.background": "#101418",
    foreground: "#e6ebf2",
    "button.background": "#2fb39c",
    "button.foreground": "#0b1714",
    focusBorder: "#2fb39c",
    descriptionForeground: "#98a4b3",
  };
}

function fonts(uiFamily, uiSize, codeFamily, codeSize) {
  return {
    ui: { family: uiFamily, size: uiSize },
    code: { family: codeFamily, size: codeSize },
    terminal: { family: "Menlo, monospace", size: 13 },
  };
}

function wireState({
  revision,
  ackToken,
  kind,
  colors,
  fontBlock,
  enabled = true,
  resumeEpoch = 0,
}) {
  const dark = kind === "dark" || kind === "high-contrast";
  const highContrast = kind === "high-contrast" || kind === "high-contrast-light";
  return {
    protocolVersion: C_PROTOCOL_VERSION,
    source: C_BRIDGE_SOURCE,
    instanceId: "instance-managed-01",
    revision,
    ackToken,
    enabled,
    resumeEpoch,
    followFonts: true,
    theme: { kind, dark, highContrast, colors },
    fonts: enabled ? fontBlock : null,
  };
}

/** Read the measured DSH version; ASAR paths need the env override. */
function readDshVersion() {
  try {
    return JSON.parse(readFileSync(path.join(dshInstallDir, "package.json"), "utf8")).version;
  } catch {
    return null;
  }
}

async function main() {
  tempRoot = mkdtempSync(path.join(os.tmpdir(), "ssn-theme-managed-"));
  const home = path.join(tempRoot, "home");
  mkdirSync(home, { recursive: true });
  const acks = [];
  const ackAttempts = [];
  let failNextAck = false;
  const served = [];
  const state = {
    revision: 1,
    ackToken: randomBytes(16).toString("hex"),
    enabled: true,
    kind: "light",
    colors: lightColors(),
    fontBlock: fonts("Inter, system-ui", 13, "Fira Code, monospace", 15),
    resumeEpoch: 0,
    instanceId: "instance-managed-01",
  };
  const bridge = {
    state: () =>
      state.revision === 0
        ? { status: 503, body: { status: "waiting" } }
        : {
            status: 200,
            body: wireState({
              revision: state.revision,
              ackToken: state.ackToken,
              kind: state.kind,
              colors: state.colors,
              fontBlock: state.fontBlock,
              enabled: state.enabled,
              resumeEpoch: state.resumeEpoch,
            }),
          },
    ack: (raw) => {
      ackAttempts.push(raw);
      if (failNextAck) {
        failNextAck = false;
        return { status: 500, body: { error: "transient-ack-failure" } };
      }
      acks.push(raw);
      const parsed = parseThemeAck(raw, {
        instanceId: state.instanceId,
        revision: state.revision,
        ackToken: state.ackToken,
      });
      if (!parsed.ok) {
        return {
          status:
            parsed.reason === "stale-revision" || parsed.reason === "instance-mismatch" ? 409 : 400,
          body: { error: parsed.reason },
        };
      }
      return { status: 204, body: null };
    },
    noteServed: (revision) => served.push(revision),
  };

  const install = await run(dshNode, [dshBin, "plugin", "--profile", "web", "add", pluginDir], {
    env: { DSH_HOME: home, ELECTRON_RUN_AS_NODE: "1" },
  });
  if (install.code !== 0) throw new Error(`plugin add failed: ${install.stderr.slice(-800)}`);
  const profileManifestPath = path.join(home, "profiles", "web", "package.json");
  const manifest = JSON.parse(readFileSync(profileManifestPath, "utf8"));
  if (!(manifest.dsh?.profile?.bundles ?? []).includes(packageName)) {
    manifest.dsh = {
      ...(manifest.dsh ?? {}),
      profile: {
        ...(manifest.dsh?.profile ?? {}),
        bundles: [...(manifest.dsh?.profile?.bundles ?? []), packageName],
      },
    };
    writeFileSync(profileManifestPath, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
  }

  const host = new Host(home);
  cleanups.push(() => host.stop());
  const launchUrl = await host.start();
  const authenticated = await authenticateWithLaunchUrl(launchUrl);
  const adapter = await startLocalAdapter({
    host: {
      authority: authenticated.authority,
      port: authenticated.port,
      cookie: authenticated.cookie,
      source: "managed-acceptance",
    },
    token: "abcdefgh1234",
    themeBridge: bridge,
    log: () => {},
  });
  cleanups.push(() => adapter.dispose());

  const page = new BrowserPage(path.join(tempRoot, "chrome-managed"));
  cleanups.push(() => page.close());
  await page.start(adapter.baseUrl);
  await page.waitReady();
  await page.evaluate(`window.__ssnNoReloadMarker = "alive"`);

  // M.02: managed layer applied from VS Code facts. Typography is written only
  // by managed mode, so waiting for it avoids passing on the standalone brand
  // layer that looks similar in plain DSH.
  const first = await page.waitFor(
    SAMPLE,
    (sample) => sample?.contentFontSize === "13px" && sample?.bgBase === "#ffffff",
  );
  record(
    "M.02",
    "managed Light applies VS Code surface + brand through overrideTokens",
    first.bgLayer2 === "#f7f9f8" &&
      sameColor(first.brandPrimary, "#087e72") &&
      first.labelPrimary === "#1f1f1f",
    first,
  );

  // M.03: typography applied on B-owned body variables, UI and code separate.
  const typeOk =
    first.contentFontSize === "13px" &&
    first.codeFontSize === "15px" &&
    first.textFontFamily === '"Inter", system-ui' &&
    first.codeFontFamily === '"Fira Code", monospace';
  record("M.03", "UI/code typography applied independently on DSH body variables", typeOk, first);

  // M.04: ack for the exact revision, not inferred by C.
  const ackFor = (revision) => acks.find((ack) => ack?.revision === revision);
  const firstAckDeadline = Date.now() + 8000;
  let ack1 = ackFor(1);
  while (ack1 === undefined && Date.now() < firstAckDeadline) {
    await sleep(250);
    ack1 = ackFor(1);
  }
  record(
    "M.04",
    "B acknowledges the exact revision with a real token count",
    ack1?.status === "applied" && ack1?.tokens?.applied > 80 && ack1?.mode === "managed",
    ack1
      ? { status: ack1.status, tokens: ack1.tokens?.applied, typography: ack1.typography }
      : null,
  );

  // M.05: live Light → Dark without reload.
  state.revision = 2;
  state.ackToken = randomBytes(16).toString("hex");
  state.kind = "dark";
  state.colors = darkColors();
  const dark = await page.waitFor(SAMPLE, (sample) => sample?.bgLayer2 === "#101418");
  const noReload = dark.marker === "alive";
  record(
    "M.05",
    "live Light→Dark updates the same document (no reload, marker survives)",
    noReload && dark.bgBase === "#15171b" && sameColor(dark.brandPrimary, "#2fb39c"),
    { ...dark, noReload },
  );

  // M.06: live font change without reload.
  state.revision = 3;
  state.ackToken = randomBytes(16).toString("hex");
  state.fontBlock = fonts("Iosevka Aile, system-ui", 16, "Iosevka, monospace", 12);
  const fonted = await page.waitFor(SAMPLE, (sample) => sample?.codeFontSize === "12px");
  record(
    "M.06",
    "live font family/size change applies without reload",
    fonted.marker === "alive" &&
      fonted.contentFontSize === "16px" &&
      fonted.codeFontFamily === '"Iosevka", monospace',
    fonted,
  );

  // M.07: invalid state from the bridge is refused (stays on revision 3).
  const invalid = {
    ...wireState({
      revision: 4,
      ackToken: randomBytes(16).toString("hex"),
      kind: "light",
      colors: lightColors(),
      fontBlock: state.fontBlock,
    }),
    unexpected: true,
  };
  const originalState = bridge.state;
  bridge.state = () => ({ status: 200, body: invalid });
  await sleep(2600);
  const afterInvalid = await page.evaluate(SAMPLE);
  record(
    "M.07",
    "invalid managed state is refused and the applied theme is untouched",
    afterInvalid.bgLayer2 === "#101418" && ackFor(4) === undefined,
    { bgLayer2: afterInvalid.bgLayer2, ackFor4: Boolean(ackFor(4)) },
  );
  bridge.state = originalState;

  // M.08: stale revision is ignored.
  const acksBeforeStale = acks.length;
  const stale = wireState({
    revision: 2,
    ackToken: randomBytes(16).toString("hex"),
    kind: "light",
    colors: lightColors(),
    fontBlock: state.fontBlock,
  });
  bridge.state = () => ({ status: 200, body: stale });
  await sleep(2600);
  const afterStale = await page.evaluate(SAMPLE);
  record(
    "M.08",
    "a stale revision cannot roll the theme back or add an ack",
    afterStale.bgLayer2 === "#101418" && acks.length === acksBeforeStale,
    { bgLayer2: afterStale.bgLayer2, newAcks: acks.length - acksBeforeStale },
  );
  bridge.state = originalState;

  // M.09: sync-off restores typography and the standalone brand layer.
  state.revision = 4;
  state.ackToken = randomBytes(16).toString("hex");
  state.enabled = false;
  const disabled = await page.waitFor(
    SAMPLE,
    (sample) =>
      sample?.contentFontSize === "14px" &&
      sample?.codeFontSize === "11px" &&
      (sameColor(sample?.brandPrimary, "#2FB39C") || sameColor(sample?.brandPrimary, "#087E72")),
    10000,
  );
  record(
    "M.09",
    "sync-off restores the B-written typography and returns to the standalone brand layer",
    disabled.contentFontSize === "14px" &&
      disabled.codeFontSize === "11px" &&
      ackFor(4)?.status === "disabled",
    disabled,
  );

  // M.10: re-enable re-applies the current VS Code appearance.
  state.revision = 5;
  state.ackToken = randomBytes(16).toString("hex");
  state.enabled = true;
  state.kind = "dark";
  state.colors = darkColors();
  const reenabled = await page.waitFor(
    SAMPLE,
    (sample) => sample?.contentFontSize === "16px",
    10000,
  );
  record(
    "M.10",
    "re-enabling sync re-applies the current revision",
    reenabled.bgLayer2 === "#101418" && ackFor(5)?.status === "applied",
    reenabled,
  );

  // M.11: high contrast defers every managed rule to the host contrast colours.
  state.revision = 6;
  state.ackToken = randomBytes(16).toString("hex");
  state.kind = "high-contrast";
  state.colors = {
    "editor.background": "#000000",
    "editorWidget.background": "#111111",
    foreground: "#ffffff",
    contrastBorder: "#ffffff",
    contrastActiveBorder: "#ffffff",
    focusBorder: "#ffa500",
    "button.background": "#ffa500",
    "button.foreground": "#000000",
  };
  const highContrast = await page.waitFor(
    SAMPLE,
    (sample) => sample?.brandPrimary === "#ffa500",
    10000,
  );
  record(
    "M.11",
    "High Contrast Dark defers tokens to the host contrast colours",
    highContrast.bgBase === "#000000" &&
      highContrast.bgLayer2 === "#111111" &&
      sameColor(highContrast.brandPrimary, "#ffa500"),
    highContrast,
  );

  // M.12: a direct (unbridged) DSH page stays standalone.
  state.revision = 7;
  state.ackToken = randomBytes(16).toString("hex");
  state.kind = "light";
  state.colors = lightColors();
  await page.waitFor(SAMPLE, (sample) => sameColor(sample?.brandPrimary, "#087e72"), 10000);
  const direct = new BrowserPage(path.join(tempRoot, "chrome-direct"));
  cleanups.push(() => direct.close());
  await direct.start(`http://${authenticated.authority}/`, authenticated.cookie);
  await direct.waitReady();
  const standalone = await direct.waitFor(SAMPLE, (sample) => sample?.brandPrimary !== "", 10000);
  record(
    "M.12",
    "a direct DSH page is not managed: standalone brand only, no managed typography",
    standalone.contentFontSize === "14px" &&
      standalone.codeFontSize === "11px" &&
      standalone.textFontFamily === "" &&
      (sameColor(standalone.brandPrimary, "#087E72") ||
        sameColor(standalone.brandPrimary, "#2FB39C")),
    standalone,
  );

  // M.13: two bridge-served pages with different states stay isolated.
  const secondAdapter = await startLocalAdapter({
    host: {
      authority: authenticated.authority,
      port: authenticated.port,
      cookie: authenticated.cookie,
      source: "managed-acceptance-2",
    },
    token: "ijklmnop5678",
    themeBridge: {
      state: () => ({
        status: 200,
        body: wireState({
          revision: 1,
          ackToken: randomBytes(16).toString("hex"),
          kind: "light",
          colors: { ...lightColors(), "editorWidget.background": "#222222" },
          fontBlock: fonts("Georgia, serif", 14, "Source Code Pro, monospace", 13),
        }),
      }),
      ack: () => ({ status: 204, body: null }),
      noteServed: () => {},
    },
    log: () => {},
  });
  cleanups.push(() => secondAdapter.dispose());
  const second = new BrowserPage(path.join(tempRoot, "chrome-second"));
  cleanups.push(() => second.close());
  await second.start(secondAdapter.baseUrl);
  await second.waitReady();
  const secondSample = await second.waitFor(
    SAMPLE,
    (sample) => sample?.contentFontSize === "14px",
    10000,
  );
  const firstStill = await page.evaluate(SAMPLE);
  record(
    "M.13",
    "two controlled DSH pages keep independent managed state",
    secondSample.contentFontSize === "14px" &&
      secondSample.textFontFamily === '"Georgia", serif' &&
      secondSample.bgLayer2 === "#222222" &&
      firstStill.contentFontSize === "16px" &&
      firstStill.bgLayer2 === "#f7f9f8",
    { second: secondSample, first: firstStill },
  );

  // M.14: a temporary 404 must not disable synchronisation until reload. B
  // retains the last good layer, keeps a slow discovery poll, and re-applies
  // when the bridge route returns.
  bridge.state = () => ({ status: 404, body: { error: "not-found" } });
  await sleep(4500);
  const absent = await page.evaluate(SAMPLE);
  const absentMarker = absent.marker;
  bridge.state = originalState;
  state.revision = 8;
  state.ackToken = randomBytes(16).toString("hex");
  state.fontBlock = fonts("Inter, system-ui", 13, "Fira Code, monospace", 15);
  const recovered = await page.waitFor(
    SAMPLE,
    (sample) => sample?.contentFontSize === "13px",
    15000,
  );
  record(
    "M.14",
    "a temporary 404 keeps the last layer and recovers without reload",
    absentMarker === "alive" &&
      absent.contentFontSize === "16px" &&
      recovered.marker === "alive" &&
      recovered.codeFontSize === "15px" &&
      ackFor(8)?.status === "applied",
    { absent, recovered, ack8: ackFor(8)?.status },
  );

  // M.15: a failed ack post is retried on the next poll with the exact original
  // payload (status, tokens, typography, errors and ack token).
  state.revision = 9;
  state.ackToken = randomBytes(16).toString("hex");
  state.fontBlock = fonts("Inter, system-ui", 13, "Fira Code, monospace", 15);
  failNextAck = true;
  await page.waitFor(SAMPLE, (sample) => sample?.contentFontSize === "13px", 10000);
  const ackDeadline = Date.now() + 10000;
  while (Date.now() < ackDeadline && ackAttempts.filter((ack) => ack?.revision === 9).length < 2) {
    await sleep(250);
  }
  const revision9Attempts = ackAttempts.filter((ack) => ack?.revision === 9);
  const retriedAck = revision9Attempts[1];
  record(
    "M.15",
    "an ack retry preserves the exact original application evidence",
    revision9Attempts.length >= 2 &&
      JSON.stringify(revision9Attempts[0]) === JSON.stringify(retriedAck) &&
      retriedAck?.status === "applied" &&
      retriedAck?.tokens?.applied > 80 &&
      Array.isArray(retriedAck?.typography?.applied?.sizes),
    {
      attempts: revision9Attempts.length,
      identical: JSON.stringify(revision9Attempts[0]) === JSON.stringify(retriedAck),
      status: retriedAck?.status,
      tokens: retriedAck?.tokens?.applied,
      typography: retriedAck?.typography,
    },
  );

  return {
    dshVersion: process.env.SSN_DSH_VERSION ?? readDshVersion(),
    servedRevisions: [...new Set(served)],
    ackRevisions: acks.map((ack) => ({
      revision: ack?.revision,
      status: ack?.status,
      tokens: ack?.tokens?.applied,
    })),
    ackAttempts: ackAttempts.map((ack) => ({
      revision: ack?.revision,
      status: ack?.status,
      tokens: ack?.tokens?.applied,
    })),
  };
}

let summary = null;
try {
  summary = await main();
} catch (error) {
  record("M.00", "acceptance harness completed", false, { error: String(error?.stack ?? error) });
} finally {
  for (const cleanup of cleanups.splice(0).reverse()) {
    try {
      await cleanup();
    } catch {
      // best effort
    }
  }
  if (tempRoot && !keep) rmSync(tempRoot, { recursive: true, force: true });
}

const passed = results.filter((result) => result.status === "PASS").length;
const failed = results.length - passed;
const evidence = {
  schema: 1,
  generatedAt: new Date().toISOString(),
  environment: {
    platform: `${process.platform}-${process.arch}`,
    node: process.version,
    dsh: summary?.dshVersion ?? null,
    chrome: path.basename(chrome),
    layer: `real DSH ${summary?.dshVersion ?? "unknown"} + real Local Bridge + real B bundle + headless Chrome`,
  },
  summary: { passed, failed, status: failed === 0 ? "PASS" : "FAIL" },
  results,
  ackRevisions: summary?.ackRevisions ?? [],
  ackAttempts: summary?.ackAttempts ?? [],
};
mkdirSync(evidenceDir, { recursive: true });
const target = path.join(evidenceDir, evidenceName);
const serialized = `${JSON.stringify(evidence, null, 2)}\n`;
writeFileSync(target, serialized, "utf8");
// Hash the FINAL bytes (the digest is a sidecar, so there is no circularity)
// and publish it next to the artifact for independent verification.
const sha = createHash("sha256").update(readFileSync(target)).digest("hex");
writeFileSync(`${target}.sha256`, `${sha}  ${path.basename(target)}\n`, "utf8");
console.log("");
console.log(
  `Theme managed acceptance: ${passed} passed, ${failed} failed -> ${evidence.summary.status}`,
);
console.log(`Evidence: ${path.relative(root, target)} sha256=${sha}`);
if (failed > 0) process.exitCode = 1;

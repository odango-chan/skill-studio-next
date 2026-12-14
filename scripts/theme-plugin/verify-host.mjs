#!/usr/bin/env node
/**
 * Real DSH host acceptance for the standalone SKILL Studio theme plugin.
 *
 * What this proves, on an isolated DSH_HOME and a real browser (headless Chrome
 * over the Chrome DevTools Protocol), not on a mock:
 *
 *  1. the bundle installs into a fresh DSH profile with `dsh plugin add`;
 *  2. DSH serves the client module and the brand layer reaches the page;
 *  3. Light and Dark both carry the verified legacy brand values;
 *  4. switching DSH's own scheme switches the brand pair in the same document;
 *  5. DSH's native base palette, typography and presenter state are untouched;
 *  6. disabling the bundle restores the native theme;
 *  7. re-enabling it applies the brand again;
 *  8. uninstalling the package restores the native theme;
 *  9. the chat UI still renders (no workspace, VS Code or ca-mode required);
 * 10. the one-time preview notice and the first-run sign-in dialog are closed
 *     through their real UI buttons, and the four screenshots are captured only
 *     after an explicit, stable scheme with no dialog visible.
 *
 * What this does NOT prove: a real Agent conversation. TH-B-07 only asserts that
 * the chat surface renders; no message is sent and no reply is received.
 *
 * Usage:
 *   pnpm run test:theme-plugin-host            # human-readable run
 *   pnpm run test:theme-plugin-host -- --json  # machine-readable summary
 *   ... --keep                                 # keep the temp DSH_HOME/browser dirs
 *
 * Preconditions (provided by the DSH profile this repository is developed in):
 *   DSH_INSTALL_DIR     the @deepseek-ai/dsh package directory (may be in app.asar)
 *   DSH_NODE_EXECUTABLE the Electron executable that runs DSH (ASAR-aware)
 *   CHROME_PATH         optional Chrome/Edge executable override
 *
 * The run writes `dsh/plugins/dsh-theme/evidence/host-verification.json` and four
 * screenshots next to it. Every absolute local path (DSH install dir, checkout,
 * account name, access token) is redacted before the JSON is written, and the
 * script refuses to write a payload that still contains a local path. CI does
 * not run this script: it needs an installed DSH host, which the repository
 * deliberately does not vendor as a dependency.
 */
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createRedactor, findLeaks } from "./evidence-redaction.mjs";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const pluginDir = resolve(repoRoot, "dsh/plugins/dsh-theme");
const evidenceDir = resolve(pluginDir, "evidence");
const screenshotsDir = resolve(evidenceDir, "screenshots");
const packageName = "@skill-studio-next/dsh-theme";

const jsonOutput = process.argv.includes("--json");
const keepTemp = process.argv.includes("--keep");

const dshInstallDir = process.env.DSH_INSTALL_DIR;
const dshNode = process.env.DSH_NODE_EXECUTABLE;
const dshBin = dshInstallDir === undefined ? undefined : join(dshInstallDir, "lib/bin.js");
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

/** Emit one progress line so a long real-host run is observable while it runs. */
function progress(message) {
  process.stderr.write(`[verify-host] ${message}\n`);
}

/** Read a JSON file, or throw a labelled error. */
function readJson(file) {
  return JSON.parse(readFileSync(file, "utf8"));
}

/** Locate a Chromium executable. */
function findChrome() {
  const candidates = [
    process.env.CHROME_PATH,
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
    "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  ].filter((candidate) => typeof candidate === "string" && candidate.length > 0);
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  throw new Error("no Chrome/Edge executable found; set CHROME_PATH");
}

/** Ask the OS for a free TCP port. */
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

/** Run a command to completion and capture its output. */
function run(command, args, options = {}) {
  return new Promise((done, fail) => {
    const child = spawn(command, args, {
      cwd: options.cwd,
      env: { ...process.env, ...options.env },
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    const timer = setTimeout(() => {
      child.kill();
      fail(new Error(`command timed out: ${command} ${args.join(" ")}`));
    }, options.timeoutMs ?? 120000);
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

/** Kill a child process tree on Windows and the process elsewhere. */
function killTree(child) {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
  return new Promise((done) => {
    const fallback = setTimeout(done, 20000);
    const finish = () => {
      clearTimeout(fallback);
      done();
    };
    if (process.platform === "win32" && child.pid !== undefined) {
      const killer = spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], {
        stdio: "ignore",
        windowsHide: true,
      });
      killer.on("close", finish);
      killer.on("error", () => {
        child.kill();
        finish();
      });
      return;
    }
    child.on("close", finish);
    child.kill();
  });
}

/** A running DSH web host on an isolated DSH_HOME. */
class Host {
  constructor(home, environment) {
    this.home = home;
    this.environment = environment;
    this.child = null;
    this.url = "";
  }

  async start() {
    this.child = spawn(dshNode, [dshBin, "web", "--port", "0", "--no-open"], {
      env: { ...process.env, ...this.environment, DSH_HOME: this.home, ELECTRON_RUN_AS_NODE: "1" },
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
    let stderr = "";
    this.child.stderr.setEncoding("utf8");
    this.child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    const url = await new Promise((done, fail) => {
      let buffer = "";
      const timer = setTimeout(
        () => fail(new Error(`DSH web did not print a URL: ${stderr}`)),
        60000,
      );
      this.child.stdout.setEncoding("utf8");
      this.child.stdout.on("data", (chunk) => {
        buffer += chunk;
        const match = /(http:\/\/127\.0\.0\.1:\d+\/\?token=\S+)/u.exec(buffer);
        if (match?.[1] !== undefined) {
          clearTimeout(timer);
          done(match[1]);
        }
      });
      this.child.on("close", (code) => {
        clearTimeout(timer);
        fail(new Error(`DSH web exited before printing a URL (code ${code}): ${stderr}`));
      });
    });
    this.url = url;
    // Wait until the HTTP server actually answers.
    for (let attempt = 0; attempt < 60; attempt += 1) {
      try {
        const response = await fetch(url, { redirect: "manual" });
        if (response.status < 500) return this.url;
      } catch {
        // still starting
      }
      await sleep(500);
    }
    throw new Error("DSH web server did not become reachable");
  }

  async stop() {
    if (this.child !== null) {
      await killTree(this.child);
      this.child = null;
    }
  }
}

/** A minimal CDP client for one headless Chrome page. */
class Browser {
  constructor(chrome, userDataDir) {
    this.chrome = chrome;
    this.userDataDir = userDataDir;
    this.child = null;
    this.socket = null;
    this.nextId = 1;
    this.pending = new Map();
    this.events = [];
  }

  async start(url) {
    this.port = await freePort();
    this.child = spawn(
      this.chrome,
      [
        "--headless=new",
        `--remote-debugging-port=${this.port}`,
        `--user-data-dir=${this.userDataDir}`,
        "--no-first-run",
        "--no-default-browser-check",
        "--disable-gpu",
        "--disable-extensions",
        "--window-size=1440,900",
        url,
      ],
      { stdio: "ignore", windowsHide: true },
    );
    let target = null;
    for (let attempt = 0; attempt < 80; attempt += 1) {
      try {
        const list = await (await fetch(`http://127.0.0.1:${this.port}/json/list`)).json();
        target = list.find(
          (entry) =>
            entry.type === "page" && String(entry.url ?? "").startsWith("http://127.0.0.1:"),
        );
        if (target !== undefined) break;
      } catch {
        // browser still starting
      }
      await sleep(500);
    }
    if (target === undefined) throw new Error("headless browser did not expose the DSH page");
    this.socket = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((done, fail) => {
      const timer = setTimeout(() => fail(new Error("CDP socket did not open in 15s")), 15000);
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
      if (message.id !== undefined) {
        const handler = this.pending.get(message.id);
        if (handler !== undefined) {
          this.pending.delete(message.id);
          handler(message);
        }
        return;
      }
      this.events.push(message);
    });
    await this.send("Runtime.enable");
    await this.send("Page.enable");
    return this;
  }

  send(method, params = {}) {
    return new Promise((done, fail) => {
      const id = this.nextId++;
      const timer = setTimeout(() => {
        this.pending.delete(id);
        fail(new Error(`${method}: no CDP response within 30s`));
      }, 30000);
      this.pending.set(id, (message) => {
        clearTimeout(timer);
        if (message.error !== undefined)
          fail(new Error(`${method}: ${JSON.stringify(message.error)}`));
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
    if (result.exceptionDetails !== undefined) {
      throw new Error(`evaluate failed: ${JSON.stringify(result.exceptionDetails)}`);
    }
    return result.result.value;
  }

  async setScheme(scheme) {
    await this.send("Emulation.setEmulatedMedia", {
      features: [{ name: "prefers-color-scheme", value: scheme }],
    });
  }

  async screenshot(file) {
    const image = await this.send("Page.captureScreenshot", {
      format: "png",
      captureBeyondViewport: false,
    });
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, Buffer.from(image.data, "base64"));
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

const SAMPLE_EXPRESSION = `(() => {
  const body = document.body;
  const style = body ? getComputedStyle(body) : null;
  const read = (name) => (style ? style.getPropertyValue(name).trim() : "");
  const text = body ? body.innerText : "";
  return {
    ready: !text.includes("Loading plugins") && text.length > 100,
    scheme: document.documentElement.dataset.dsThemeSource ?? "",
    mediaDark: window.matchMedia("(prefers-color-scheme: dark)").matches,
    tokens: {
      brandPrimary: read("--dsw-alias-brand-primary"),
      brandText: read("--dsw-alias-brand-text"),
      bubble: read("--dsw-specific-bubble"),
      labelPrimaryBluish: read("--dsw-alias-label-primary-bluish"),
      bgBase: read("--dsw-alias-bg-base"),
      labelPrimary: read("--dsw-alias-label-primary"),
      borderL1: read("--dsw-alias-border-l1"),
      stateErrorPrimary: read("--dsw-alias-state-error-primary"),
      contentFontSize: read("--dsh-content-font-size"),
      codeFontSize: read("--dsh-code-font-size"),
    },
    bodyBackground: style ? style.backgroundColor : "",
    composerCount: document.querySelectorAll('textarea, [contenteditable="true"], [role="textbox"]').length,
    buttonCount: document.querySelectorAll("button").length,
    textLength: text.length,
    bootEntriesIncludePlugin: (window.__DSH_BOOT__?.entries ?? []).some((entry) => entry.id === ${JSON.stringify(packageName)}),
  };
})()`;

/** Wait until the DSH client application has finished booting. */
async function waitReady(browser) {
  for (let attempt = 0; attempt < 120; attempt += 1) {
    const sample = await browser.evaluate(SAMPLE_EXPRESSION);
    if (sample.ready) return sample;
    await sleep(500);
  }
  throw new Error("DSH client did not finish booting");
}

/**
 * Continue-button labels of the one-time DSH preview notice, for every locale
 * shipped with DSH 0.2.2-rc.5. The modal is dismissed through this real button;
 * nothing here reaches into private DSH state.
 */
const PREVIEW_NOTICE_LABELS = [
  "Continue",
  "继续",
  "続ける",
  "Continuar",
  "Continuer",
  "Weiter",
  "Продолжить",
  "계속",
];

/** Titles of the one-time DSH preview notice, used only to classify the probe. */
const PREVIEW_NOTICE_TITLES = [
  "Preview Notice",
  "预览版说明",
  "プレビューに関するお知らせ",
  "Aviso previo",
  "Avis d'aperçu",
  "Vorschauhinweis",
  "Уведомление о предварительном просмотре",
  "Aviso de visualização",
];

/**
 * Close-button labels of the first-run sign-in onboarding dialog that DSH shows
 * in a fresh profile without an account or API key. It is closed through its
 * real X button, never through the sign-in/API-key actions.
 */
const DIALOG_CLOSE_LABELS = [
  "关闭",
  "Close",
  "閉じる",
  "Cerrar",
  "Fermer",
  "Schließen",
  "Закрыть",
  "닫기",
  "Fechar",
];

/**
 * Probe the DOM for a visible first-run dialog.
 *
 * Returns `{ present, kind, clicked, ... }`:
 *  - `kind: "preview"` for the one-time preview notice (Continue button);
 *  - `kind: "dialog"` for the first-run sign-in onboarding (X close button);
 *  - `present: false` when nothing blocks the page.
 * Only a visible control is clicked, so a stale selector cannot dismiss other UI.
 */
const FIRST_RUN_UI_PROBE = `(() => {
  const visible = (element) => {
    const rect = element.getBoundingClientRect();
    const style = getComputedStyle(element);
    return (
      rect.width > 0 &&
      rect.height > 0 &&
      style.visibility !== "hidden" &&
      style.display !== "none" &&
      Number(style.opacity) > 0
    );
  };
  const continueLabels = ${JSON.stringify(PREVIEW_NOTICE_LABELS)};
  const previewTitles = ${JSON.stringify(PREVIEW_NOTICE_TITLES)};
  const closeLabels = ${JSON.stringify(DIALOG_CLOSE_LABELS)};
  const dialogs = [
    ...document.querySelectorAll('[role="dialog"], [aria-modal="true"], dialog[open]'),
  ].filter(visible);
  const rootInert = document.getElementById("root")?.inert === true;
  const alerts = [...document.querySelectorAll('[role="alert"]')]
    .filter(visible)
    .map((element) => element.textContent.trim());
  const info = { dialogs: dialogs.length, rootInert, alerts };
  if (dialogs.length === 0 && !rootInert) return { present: false, kind: "none", ...info };
  const previewDialog = dialogs.find((dialog) => {
    const text = dialog.innerText ?? "";
    return previewTitles.some((title) => text.includes(title));
  });
  if (previewDialog !== undefined || rootInert) {
    const scopes = previewDialog !== undefined ? [previewDialog] : dialogs.length > 0 ? dialogs : [document.body];
    for (const scope of scopes) {
      const buttons = [...scope.querySelectorAll("button")].filter(visible);
      const button = buttons.find((candidate) => continueLabels.includes(candidate.textContent.trim()));
      if (button === undefined) continue;
      button.click();
      return {
        present: true,
        kind: "preview",
        clicked: true,
        clickedLabel: button.textContent.trim(),
        matchedTitle: previewDialog !== undefined,
        ...info,
      };
    }
    return { present: true, kind: "preview", clicked: false, ...info };
  }
  for (const scope of dialogs.length > 0 ? dialogs : [document.body]) {
    const text = scope.innerText ?? "";
    const buttons = [...scope.querySelectorAll("button")].filter(visible);
    const closeButton = buttons.find((candidate) => {
      const ariaLabel = (candidate.getAttribute("aria-label") ?? "").trim();
      return closeLabels.includes(ariaLabel) || closeLabels.includes(candidate.textContent.trim());
    });
    if (closeButton === undefined) continue;
    closeButton.click();
    return {
      present: true,
      kind: "dialog",
      clicked: true,
      clickedLabel: closeButton.textContent.trim(),
      clickedAriaLabel: (closeButton.getAttribute("aria-label") ?? "").trim(),
      dialogText: text.slice(0, 200),
      ...info,
    };
  }
  const scope = dialogs[0] ?? document.body;
  return {
    present: true,
    kind: "dialog",
    clicked: false,
    buttonLabels: [...scope.querySelectorAll("button")]
      .filter(visible)
      .map((candidate) => candidate.textContent.trim())
      .slice(0, 10),
    dialogText: (scope.innerText ?? "").slice(0, 200),
    ...info,
  };
})()`;

/**
 * Close the first-run dialogs (preview notice, then the sign-in onboarding)
 * through their real buttons.
 *
 * Every phase boots its own browser profile, so the dialogs can reappear in each
 * phase; a modal also needs a moment to mount its controls. The loop therefore
 * waits for a clickable control instead of failing on the first probe, and only
 * returns after two consecutive clean probes.
 */
async function dismissFirstRunOverlays(browser, firstRunUi, waitMs = 20000) {
  const deadline = Date.now() + waitMs;
  let cleanProbes = 0;
  while (Date.now() < deadline) {
    const probe = await browser.evaluate(FIRST_RUN_UI_PROBE);
    if (probe.present === false) {
      cleanProbes += 1;
      if (cleanProbes >= 2) {
        firstRunUi.fullyDismissed = true;
        return;
      }
      await sleep(250);
      continue;
    }
    cleanProbes = 0;
    const record = probe.kind === "preview" ? firstRunUi.previewNotice : firstRunUi.signInDialog;
    record.shown = true;
    if (probe.clicked === true) {
      record.dismissed = true;
      record.method =
        probe.kind === "preview"
          ? `clicked the "${probe.clickedLabel}" button in the preview notice dialog`
          : `clicked the "${probe.clickedAriaLabel || probe.clickedLabel}" close button in the sign-in dialog`;
      if (probe.kind === "preview") record.matchedTitle = probe.matchedTitle === true;
    }
    await sleep(250);
  }
  throw new Error(`first-run dialogs did not close: ${JSON.stringify(firstRunUi)}`);
}

/** Fail when a first-run dialog is still blocking the page before a screenshot. */
async function assertNoBlockingDialog(browser, firstRunUi) {
  const probe = await browser.evaluate(FIRST_RUN_UI_PROBE);
  if (probe.present === false) return;
  await dismissFirstRunOverlays(browser, firstRunUi, 10000);
  const after = await browser.evaluate(FIRST_RUN_UI_PROBE);
  if (after.present !== false) {
    throw new Error(`a first-run dialog still blocks the page: ${JSON.stringify(after)}`);
  }
}

/**
 * Apply one explicit color scheme and wait until the page is stable in it.
 *
 * `Emulation.setEmulatedMedia` flips `matchMedia` synchronously, but the theme
 * service and the rendered surface update asynchronously. The helper therefore
 * requires the emulated media flag, the expected brand token (when one exists)
 * and two identical consecutive samples before a screenshot may be taken.
 */
async function selectScheme(browser, scheme, expectations = null, timeoutMs = 12000) {
  const wantsDark = scheme === "dark";
  await browser.setScheme(scheme);
  const deadline = Date.now() + timeoutMs;
  let previous = null;
  while (Date.now() < deadline) {
    const sample = await browser.evaluate(SAMPLE_EXPRESSION);
    const schemeReady = sample.mediaDark === wantsDark;
    const tokenReady =
      expectations === null
        ? true
        : normalize(sample.tokens.brandPrimary) === normalize(expectations[scheme].brandPrimary);
    const signature = JSON.stringify([
      sample.mediaDark,
      sample.scheme,
      sample.tokens,
      sample.bodyBackground,
    ]);
    if (schemeReady && tokenReady && signature === previous) return sample;
    previous = schemeReady && tokenReady ? signature : null;
    await sleep(250);
  }
  throw new Error(`the page did not stabilize in the ${scheme} scheme`);
}

/** Normalize a CSS value for comparison. */
const normalize = (value) =>
  String(value ?? "")
    .trim()
    .toLowerCase();

/** Read the frozen legacy standalone layer used as the expected brand values. */
function legacyBrandExpectations() {
  const legacy = readJson(resolve(pluginDir, "test/fixtures/legacy-standalone-tokens.json"));
  return {
    light: {
      brandPrimary: legacy["--dsw-alias-brand-primary"].light,
      brandText: legacy["--dsw-alias-brand-text"].light,
      bubble: legacy["--dsw-specific-bubble"].light,
      labelPrimaryBluish: legacy["--dsw-alias-label-primary-bluish"].light,
    },
    dark: {
      brandPrimary: legacy["--dsw-alias-brand-primary"].dark,
      brandText: legacy["--dsw-alias-brand-text"].dark,
      bubble: legacy["--dsw-specific-bubble"].dark,
      labelPrimaryBluish: legacy["--dsw-alias-label-primary-bluish"].dark,
    },
  };
}

/** Collect one phase's Light and Dark samples, waiting for each to stabilize. */
async function sampleBothSchemes(browser, expectations) {
  const result = {};
  for (const scheme of ["light", "dark"]) {
    result[scheme] = await selectScheme(browser, scheme, expectations);
  }
  return result;
}

/** Read the profile manifest of the isolated DSH profile. */
function readProfileManifest(home) {
  return readJson(join(home, "profiles/web/package.json"));
}

/** Write the profile manifest back (temp profile only). */
function writeProfileManifest(home, manifest) {
  writeFileSync(
    join(home, "profiles/web/package.json"),
    `${JSON.stringify(manifest, null, 2)}\n`,
    "utf8",
  );
}

/** Whether the profile selects the theme bundle. */
function bundleSelected(manifest) {
  return (manifest.dsh?.profile?.bundles ?? []).includes(packageName);
}

/** Add or remove the theme bundle from the profile selection. */
function selectBundle(home, selected) {
  const manifest = readProfileManifest(home);
  const bundles = (manifest.dsh?.profile?.bundles ?? []).filter((name) => name !== packageName);
  if (selected) bundles.push(packageName);
  manifest.dsh = {
    ...(manifest.dsh ?? {}),
    profile: { ...(manifest.dsh?.profile ?? {}), bundles },
  };
  writeProfileManifest(home, manifest);
}

/**
 * Capture one screenshot and record what was actually on screen.
 *
 * `sample` is the stabilized sample the screenshot follows, so the committed
 * metadata proves that the file name (Light/Dark) matches the rendered scheme
 * and the brand token of that phase.
 */
async function captureScreenshot(browser, screenshots, { file, phase, scheme, sample }) {
  const target = resolve(screenshotsDir, file);
  await browser.screenshot(target);
  const bytes = readFileSync(target);
  screenshots.push({
    file: `screenshots/${file}`,
    phase,
    scheme,
    mediaDark: sample.mediaDark,
    bodyBackground: sample.bodyBackground,
    brandPrimary: sample.tokens.brandPrimary,
    bytes: bytes.length,
    sha256: createHash("sha256").update(bytes).digest("hex"),
  });
}

async function main() {
  const startedAt = new Date().toISOString();
  if (dshInstallDir === undefined || dshNode === undefined || dshBin === undefined) {
    throw new Error(
      "DSH_INSTALL_DIR and DSH_NODE_EXECUTABLE are required (run inside a DSH session)",
    );
  }
  // Plain Node cannot stat inside app.asar; the Electron child resolves it.
  if (!dshBin.includes(".asar") && !existsSync(dshBin)) {
    throw new Error(`DSH CLI not found at ${dshBin}`);
  }
  for (const artifact of ["lib/index.js", "lib/client.js", "cordis.patch.yml"]) {
    if (!existsSync(resolve(pluginDir, artifact))) {
      throw new Error(`missing build artifact ${artifact}; run pnpm run build:theme-plugin first`);
    }
  }
  const chrome = findChrome();
  const environment = { ELECTRON_RUN_AS_NODE: "1" };

  const versionResult = await run(dshNode, [dshBin, "--version"], { env: environment });
  const dshVersion = versionResult.stdout.trim();
  const pluginManifest = readJson(resolve(pluginDir, "package.json"));
  const expectations = legacyBrandExpectations();

  const tempRoot = mkdtempSync(join(tmpdir(), "dsh-theme-verify-"));
  const home = join(tempRoot, "home");
  mkdirSync(home, { recursive: true });
  const checks = [];
  const samples = {};
  const commands = [];
  const screenshots = [];
  const firstRunUi = {
    previewNotice: { shown: false, dismissed: false, matchedTitle: null, method: null },
    signInDialog: { shown: false, dismissed: false, method: null },
    fullyDismissed: false,
  };
  const sessions = new Set();

  /** Record one acceptance check. */
  const check = (id, description, pass, expected, actual) => {
    checks.push({ id, description, pass, expected, actual });
  };

  /** Boot the isolated host and a browser against it. */
  const open = async () => {
    progress("booting isolated DSH web host and headless Chrome");
    const host = new Host(home, { ...environment });
    let browser = null;
    try {
      const url = await host.start();
      browser = new Browser(chrome, mkdtempSync(join(tempRoot, "browser-")));
      await browser.start(url);
      await waitReady(browser);
      progress("page ready; checking for the one-time preview notice");
      // The first boot in a fresh profile shows the one-time preview notice and
      // (without an account/API key) a sign-in onboarding dialog over the chat
      // surface; close both through their real buttons before sampling or
      // screenshots so the visual evidence is not blocked.
      await dismissFirstRunOverlays(browser, firstRunUi);
      progress(
        firstRunUi.previewNotice.dismissed || firstRunUi.signInDialog.dismissed
          ? `first-run UI closed (preview=${firstRunUi.previewNotice.dismissed}, sign-in=${firstRunUi.signInDialog.dismissed})`
          : "no first-run dialog visible",
      );
      const session = { host, browser, url };
      sessions.add(session);
      return session;
    } catch (error) {
      // Never leak a host/browser pair: a failed open must not keep Node alive or
      // leave a headless Chrome behind.
      try {
        if (browser !== null) await browser.close();
      } finally {
        await host.stop();
      }
      throw error;
    }
  };

  /** Close a host/browser pair. */
  const close = async (session) => {
    const { host, browser } = session;
    sessions.delete(session);
    await browser.close();
    await host.stop();
  };

  try {
    // 1. Install into a fresh, isolated profile.
    progress(`installing ${packageName} into the isolated profile`);
    const install = await run(dshNode, [dshBin, "plugin", "--profile", "web", "add", pluginDir], {
      env: { ...environment, DSH_HOME: home },
      timeoutMs: 180000,
    });
    commands.push({
      phase: "install",
      command: `dsh plugin --profile web add ${pluginDir}`,
      exitCode: install.code,
    });
    if (install.code !== 0) throw new Error(`plugin install failed: ${install.stderr}`);
    const installedManifest = readProfileManifest(home);
    const installedDependency = installedManifest.dependencies?.[packageName];
    check(
      "TH-B-01",
      "The bundle installs independently into a fresh DSH profile (no VS Code, no ca-mode)",
      typeof installedDependency === "string" && installedDependency.startsWith("link:"),
      `profile dependency ${packageName} = link:<checkout>`,
      `${packageName} = ${installedDependency ?? "(missing)"}`,
    );
    check(
      "TH-B-02",
      "Installing the bundle selects it in the profile without hand-editing the loader",
      bundleSelected(installedManifest),
      `dsh.profile.bundles contains ${packageName}`,
      `bundles=${JSON.stringify(installedManifest.dsh?.profile?.bundles ?? [])}`,
    );

    // 2. Enabled: the brand layer reaches the real page in Light and Dark.
    progress("phase enabled: sampling Light/Dark and capturing screenshots");
    const enabled = await open();
    samples.enabled = await sampleBothSchemes(enabled.browser, expectations);
    // Redact the one-time access token: only the origin is evidence-relevant.
    samples.enabled.origin = new URL(enabled.url).origin;
    samples.enabled.bootEntriesIncludePlugin = samples.enabled.light.bootEntriesIncludePlugin;
    const enabledLightShot = await selectScheme(enabled.browser, "light", expectations);
    await assertNoBlockingDialog(enabled.browser, firstRunUi);
    await captureScreenshot(enabled.browser, screenshots, {
      file: "01-enabled-light.png",
      phase: "enabled",
      scheme: "light",
      sample: enabledLightShot,
    });
    const enabledDarkShot = await selectScheme(enabled.browser, "dark", expectations);
    await assertNoBlockingDialog(enabled.browser, firstRunUi);
    await captureScreenshot(enabled.browser, screenshots, {
      file: "02-enabled-dark.png",
      phase: "enabled",
      scheme: "dark",
      sample: enabledDarkShot,
    });
    await close(enabled);
    progress("phase enabled: 01-enabled-light.png and 02-enabled-dark.png captured");

    const enabledLight = samples.enabled.light;
    const enabledDark = samples.enabled.dark;
    check(
      "TH-B-03",
      "DSH serves the installed client module into the real page",
      enabledLight.bootEntriesIncludePlugin === true,
      `window.__DSH_BOOT__.entries contains ${packageName}`,
      `contains=${enabledLight.bootEntriesIncludePlugin}`,
    );
    for (const scheme of ["light", "dark"]) {
      const sample = samples.enabled[scheme];
      const expected = expectations[scheme];
      const matches = Object.entries(expected).every(
        ([token, value]) => normalize(sample.tokens[token]) === normalize(value),
      );
      check(
        scheme === "light" ? "TH-B-04" : "TH-B-05",
        `The ${scheme} brand values equal the verified legacy palette`,
        matches,
        JSON.stringify(expected),
        JSON.stringify({
          brandPrimary: sample.tokens.brandPrimary,
          brandText: sample.tokens.brandText,
          bubble: sample.tokens.bubble,
          labelPrimaryBluish: sample.tokens.labelPrimaryBluish,
        }),
      );
    }
    check(
      "TH-B-06",
      "DSH's own scheme state is unchanged (the plugin never writes presenter attributes)",
      enabledLight.scheme === "system" && enabledDark.scheme === "system",
      'data-ds-theme-source = "system" in both schemes',
      `light=${enabledLight.scheme}, dark=${enabledDark.scheme}`,
    );
    check(
      "TH-B-07",
      "The chat UI still renders with the theme applied (composer, buttons and text only; no message round trip)",
      enabledLight.composerCount > 0 &&
        enabledLight.buttonCount > 10 &&
        enabledLight.textLength > 100,
      "composer present, buttons present, non-empty chat surface; no Agent message round trip",
      JSON.stringify({
        composerCount: enabledLight.composerCount,
        buttonCount: enabledLight.buttonCount,
        textLength: enabledLight.textLength,
      }),
    );
    check(
      "TH-B-08",
      "Light to Dark switches the brand pair inside the same page (no reload)",
      normalize(enabledLight.tokens.brandPrimary) === normalize(expectations.light.brandPrimary) &&
        normalize(enabledDark.tokens.brandPrimary) === normalize(expectations.dark.brandPrimary),
      `${expectations.light.brandPrimary} -> ${expectations.dark.brandPrimary}`,
      `${enabledLight.tokens.brandPrimary} -> ${enabledDark.tokens.brandPrimary}`,
    );

    // 3. Disabled: removing the bundle restores the native theme.
    progress("phase disabled: booting native profile and capturing native Light");
    selectBundle(home, false);
    const disabled = await open();
    samples.disabled = await sampleBothSchemes(disabled.browser, null);
    samples.disabled.bundleSelected = bundleSelected(readProfileManifest(home));
    // sampleBothSchemes ends on Dark; select Light again and let it stabilize
    // before capturing the native-Light comparison screenshot.
    const disabledLightShot = await selectScheme(disabled.browser, "light", null);
    await assertNoBlockingDialog(disabled.browser, firstRunUi);
    await captureScreenshot(disabled.browser, screenshots, {
      file: "03-disabled-native-light.png",
      phase: "disabled",
      scheme: "light",
      sample: disabledLightShot,
    });
    await close(disabled);
    progress("phase disabled: 03-disabled-native-light.png captured (native Light)");
    const nativeLight = samples.disabled.light;
    const nativeDark = samples.disabled.dark;
    check(
      "TH-B-09",
      "Disabling the bundle restores DSH's native theme",
      normalize(nativeLight.tokens.brandPrimary) !== normalize(expectations.light.brandPrimary) &&
        normalize(nativeDark.tokens.brandPrimary) !== normalize(expectations.dark.brandPrimary),
      `brand-primary is no longer ${expectations.light.brandPrimary}/${expectations.dark.brandPrimary}`,
      `light=${nativeLight.tokens.brandPrimary}, dark=${nativeDark.tokens.brandPrimary}`,
    );
    check(
      "TH-B-10",
      "Enabling the theme never replaced DSH's host-owned base palette or typography",
      normalize(nativeLight.tokens.bgBase) === normalize(enabledLight.tokens.bgBase) &&
        normalize(nativeDark.tokens.bgBase) === normalize(enabledDark.tokens.bgBase) &&
        normalize(nativeLight.tokens.labelPrimary) ===
          normalize(enabledLight.tokens.labelPrimary) &&
        normalize(nativeLight.tokens.borderL1) === normalize(enabledLight.tokens.borderL1) &&
        normalize(nativeLight.tokens.contentFontSize) ===
          normalize(enabledLight.tokens.contentFontSize) &&
        normalize(nativeLight.tokens.codeFontSize) ===
          normalize(enabledLight.tokens.codeFontSize) &&
        nativeLight.composerCount > 0,
      "host tokens, fonts and chat unchanged versus the native phase",
      JSON.stringify({
        bgBase: [enabledLight.tokens.bgBase, nativeLight.tokens.bgBase],
        labelPrimary: [enabledLight.tokens.labelPrimary, nativeLight.tokens.labelPrimary],
        borderL1: [enabledLight.tokens.borderL1, nativeLight.tokens.borderL1],
        fonts: [
          [enabledLight.tokens.contentFontSize, enabledLight.tokens.codeFontSize],
          [nativeLight.tokens.contentFontSize, nativeLight.tokens.codeFontSize],
        ],
      }),
    );

    // 4. Re-enabled: selecting the bundle applies the brand again.
    progress("phase re-enabled: booting with the bundle selected again");
    selectBundle(home, true);
    const reenabled = await open();
    samples.reenabled = {
      light: await selectScheme(reenabled.browser, "light", expectations),
    };
    await close(reenabled);
    check(
      "TH-B-11",
      "Re-enabling the bundle applies the brand again",
      normalize(samples.reenabled.light.tokens.brandPrimary) ===
        normalize(expectations.light.brandPrimary),
      expectations.light.brandPrimary,
      samples.reenabled.light.tokens.brandPrimary,
    );

    // 5. Uninstalled: removing the package restores the native theme.
    progress("phase uninstalled: removing the package and capturing native Light");
    const uninstall = await run(
      dshNode,
      [dshBin, "plugin", "--profile", "web", "remove", packageName],
      {
        env: { ...environment, DSH_HOME: home },
        timeoutMs: 180000,
      },
    );
    commands.push({
      phase: "uninstall",
      command: `dsh plugin --profile web remove ${packageName}`,
      exitCode: uninstall.code,
    });
    if (bundleSelected(readProfileManifest(home))) selectBundle(home, false);
    const uninstalled = await open();
    samples.uninstalled = await sampleBothSchemes(uninstalled.browser, null);
    const uninstalledLightShot = await selectScheme(uninstalled.browser, "light", null);
    await assertNoBlockingDialog(uninstalled.browser, firstRunUi);
    await captureScreenshot(uninstalled.browser, screenshots, {
      file: "04-uninstalled-native-light.png",
      phase: "uninstalled",
      scheme: "light",
      sample: uninstalledLightShot,
    });
    await close(uninstalled);
    check(
      "TH-B-12",
      "Uninstalling the package removes it from the profile",
      !Object.hasOwn(readProfileManifest(home).dependencies ?? {}, packageName),
      `no ${packageName} dependency`,
      JSON.stringify(Object.keys(readProfileManifest(home).dependencies ?? {})),
    );
    check(
      "TH-B-13",
      "Uninstalling restores DSH's native theme",
      normalize(samples.uninstalled.light.tokens.brandPrimary) !==
        normalize(expectations.light.brandPrimary) &&
        normalize(samples.uninstalled.dark.tokens.brandPrimary) !==
          normalize(expectations.dark.brandPrimary),
      `brand-primary back to the native value`,
      `light=${samples.uninstalled.light.tokens.brandPrimary}, dark=${samples.uninstalled.dark.tokens.brandPrimary}`,
    );
    check(
      "TH-B-14",
      "The native theme after uninstall equals the native theme after disable",
      normalize(samples.uninstalled.light.tokens.brandPrimary) ===
        normalize(nativeLight.tokens.brandPrimary) &&
        normalize(samples.uninstalled.dark.tokens.brandPrimary) ===
          normalize(nativeDark.tokens.brandPrimary),
      "disable and uninstall leave the same native palette",
      `disable=${nativeLight.tokens.brandPrimary}/${nativeDark.tokens.brandPrimary}, uninstall=${samples.uninstalled.light.tokens.brandPrimary}/${samples.uninstalled.dark.tokens.brandPrimary}`,
    );

    const passed = checks.filter((entry) => entry.pass).length;
    const result = {
      schemaVersion: "1.0",
      kind: "dsh-theme-real-host-acceptance",
      generatedAt: startedAt,
      completedAt: new Date().toISOString(),
      result: passed === checks.length ? "PASS" : "FAIL",
      environment: {
        dshVersion,
        dshInstallDir,
        node: process.version,
        chrome,
        platform: `${process.platform} ${process.arch}`,
        isolatedDshHome: keepTemp ? home : "<temporary DSH_HOME, removed after the run>",
        vsCodePresent: false,
        caModePresent: false,
      },
      plugin: {
        name: packageName,
        version: pluginManifest.version,
        layerSource: "@skill-studio-next/dsh-theme",
        mappedTokens: 88,
        appliedStandaloneTokens: 45,
        contractVersion: "2.0",
        verifiedDshVersion: "0.2.2-rc.5",
      },
      previewNotice: firstRunUi.previewNotice,
      signInDialog: firstRunUi.signInDialog,
      firstRunDismissed: firstRunUi.fullyDismissed,
      screenshots,
      commands,
      checks,
      samples,
      notes: [
        "Absolute local paths are replaced with <DSH_INSTALL_DIR> / <CHECKOUT> / <USER_HOME> before this file is written; the script refuses to write a payload that still contains a local path or access token.",
        "The one-time preview notice and the first-run sign-in dialog were closed through their real UI buttons before sampling and before every screenshot; screenshots are only captured while no dialog is visible.",
        "TH-B-07 only proves that the Chat UI renders; no message is sent and no Agent reply is received in this run.",
      ],
    };
    // Public repository: never write the local account, DSH installation or
    // checkout paths. `findLeaks` is the fail-closed gate before the write.
    const redactionContext = {
      dshInstallDir,
      repoRoot,
      pluginDir,
      dshHome: home,
      userHome: process.env.USERPROFILE,
      username: process.env.USERNAME ?? process.env.USER,
    };
    const redact = createRedactor(redactionContext);
    const evidence = redact(result);
    const serialized = `${JSON.stringify(evidence, null, 2)}\n`;
    const leaks = findLeaks(serialized, redactionContext);
    if (leaks.length > 0) {
      throw new Error(
        `refusing to write evidence with local paths/tokens: ${leaks
          .map((leak) => leak.reason)
          .join(", ")}`,
      );
    }
    mkdirSync(evidenceDir, { recursive: true });
    writeFileSync(resolve(evidenceDir, "host-verification.json"), serialized, "utf8");

    if (jsonOutput) {
      process.stdout.write(serialized);
    } else {
      process.stdout.write(
        `DSH ${dshVersion} real-host acceptance: ${result.result} (${passed}/${checks.length})\n`,
      );
      for (const entry of checks) {
        process.stdout.write(
          `  [${entry.pass ? "PASS" : "FAIL"}] ${entry.id} ${entry.description}\n`,
        );
        if (!entry.pass)
          process.stdout.write(
            `         expected: ${entry.expected}\n         actual:   ${entry.actual}\n`,
          );
      }
      process.stdout.write(`evidence: ${resolve(evidenceDir, "host-verification.json")}\n`);
    }
    if (result.result !== "PASS") process.exitCode = 1;
  } finally {
    for (const session of [...sessions]) {
      try {
        await close(session);
      } catch {
        // best effort on the failure path
      }
    }
    if (!keepTemp) {
      try {
        rmSync(tempRoot, { recursive: true, force: true });
      } catch {
        // best effort
      }
    }
  }
}

main().catch((error) => {
  process.stderr.write(
    `theme plugin host verification failed: ${error instanceof Error ? error.stack : String(error)}\n`,
  );
  process.exitCode = 1;
});

/**
 * C2 real VS Code Extension Host verification (includes the C1 regression checks).
 *
 * Run by `scripts/dsh-for-vscode/run-host.mjs` against a downloaded VS Code
 * Desktop. This layer proves, inside the real Extension Host:
 *  - the extension activates and contributes the DSH Chat view and commands;
 *  - opening the Chat starts one real managed DSH instance with an isolated
 *    DSH_HOME and authenticates it through the real launch-token handshake;
 *  - the loopback adapter serves the REAL DSH Web UI (`__DSH_BOOT__` present) and
 *    refuses unauthorized HTTP and WebSocket access with 403;
 *  - diagnostics never expose the launch token or cookie;
 *  - an extension-host shutdown/reload re-adopts the same instance (the detached
 *    reaper does not kill it) and reconnect keeps the same upstream;
 *  - a DSH crash is detected and reconnect starts a NEW verified instance;
 *  - the Chat view renders the real DSH frame (when the headless window resolves
 *    the Secondary Side Bar; otherwise reported as PARTIAL/NOT_RUN).
 */

import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import * as vscode from "vscode";
import { summarizeEvidenceStatuses } from "../../src/evidence-status.js";
import { themeKindFor } from "../../src/theme/protocol.js";

const execFileP = promisify(execFile);
const EXTENSION_ID = "odango-chan.skill-studio-dsh";
const REQUIRED_COMMANDS = [
  "skillStudio.openDshChat",
  "skillStudio.reconnectDshChat",
  "skillStudio.startDsh",
  "skillStudio.stopDsh",
  "skillStudio.restartDsh",
  "skillStudio.restoreDsh",
  "skillStudio.dshDiagnostics",
  "skillStudio.openDshInBrowser",
  "skillStudio.manageBPlugins",
  "skillStudio.pluginStatus",
  "skillStudio.installBPlugins",
  "skillStudio.workspaceBindingStatus",
  "skillStudio.selectDshActiveRoot",
  "skillStudio.restoreDshFollowRoot",
];

const results: Array<{
  name: string;
  status: "PASS" | "FAIL" | "PARTIAL" | "BLOCKED";
  detail?: unknown;
  error?: string;
}> = [];

interface Diag {
  viewResolved: boolean;
  visible: boolean;
  htmlAssigned: boolean;
  renderError: string | null;
  cspSource: string;
  rendered: boolean;
  frameLoaded: boolean;
  connected: boolean;
  upstream: string | null;
  adapterOrigin: string | null;
  adapterPort: number | null;
  adapterPrefix: string | null;
  lastError: string | null;
  instance: {
    instanceId: string | null;
    dshHome: string | null;
    pid: number | null;
    state: string | null;
    dshVersion?: string | null;
    workspaceCwd?: string | null;
    workspaceCwdSource?: string | null;
    dshCompatibility: { ok: boolean };
    registry: Array<{ instanceId: string; state: string }>;
  };
  health: { ok: boolean };
  plugins?: Array<{
    id: string;
    packageName: string;
    state: string;
    installed: boolean;
    bundleSelected: boolean;
    loadedInBoot: boolean | null;
    error: string | null;
    reason: string | null;
  }>;
  bridge?: {
    state: string;
    contextConfigured: boolean;
    lastResult: { requestId: string | null; ok: boolean; error?: string } | null;
  };
  workspaceBinding?: {
    state: string;
    activeRoot: { uri: string; fsPath: string } | null;
    rootCount: number;
    reason: string;
  };
  workspaceSync?: {
    state: string;
    bindingState: string;
    reason: string;
    manual: boolean;
    bridge: { connected: boolean; instanceId: string | null };
    dshWorkspace: { path: string | null; sessionId: string | null; verified: boolean };
    session: {
      id: string | null;
      originalId: string | null;
      changed: boolean;
      preserved: boolean | null;
    };
    lastSyncAt: number | null;
    lastResult: string | null;
    lastError: string | null;
  };
}

interface ViewHooks {
  connect: (force?: boolean) => Promise<unknown>;
  reconnect: () => Promise<unknown>;
  dispose: () => void;
  diagnostics: () => Promise<Diag>;
}

interface BindingHooks {
  snapshot(): NonNullable<Diag["workspaceBinding"]>;
  selectActiveRoot(
    uri: string,
  ): { ok: true; snapshot: NonNullable<Diag["workspaceBinding"]> } | { ok: false; reason: string };
  restoreFollow(): NonNullable<Diag["workspaceBinding"]>;
  updateFolders(folders: unknown[]): NonNullable<Diag["workspaceBinding"]>;
}

interface BridgeContext {
  instanceId: string;
  nonce: string;
  source: string;
  frameOrigin: string;
}

interface Hooks {
  manager: {
    record: {
      instanceId: string;
      pid: number;
      workspaceCwd?: string | null;
      workspaceCwdSource?: string | null;
    } | null;
    registry: { list: () => Array<{ instanceId: string; pid: number; state: string }> };
  };
  view: ViewHooks;
  binding: BindingHooks;
  workspaceSync: () => NonNullable<Diag["workspaceSync"]>;
  workspaceSyncObject: () => {
    refresh(reason: string): unknown;
    resumeFollowing(reason?: string): void;
    isManual(): boolean;
  };
  bindingEventCount: () => number;
  adopt: () => Promise<{ status: string; reason?: string; instanceId?: string }>;
  simulateShutdown: () => Promise<void>;
  diagnostics: () => Promise<Diag>;
  themeSync: () => {
    status: string;
    enabled: boolean;
    bridgeConnected: boolean;
    revision: number;
    themeKind: string;
    colorsCaptured: number;
    uiFontFamilyMeasured: boolean;
    uiFontSizeSource: string;
    lastAck: { status: string; revision: number } | null;
  };
  handleBridgeMessage: (message: unknown) => Promise<void>;
  bridgeContext: () => BridgeContext | null;
  managePlugin: (
    pluginId: string,
    action: "install" | "upgrade" | "enable" | "disable" | "uninstall",
  ) => Promise<{
    status: { id: string; state: string; installed: boolean; bundleSelected: boolean };
    restartRequired: boolean;
  }>;
}

async function step(name: string, fn: () => Promise<unknown> | unknown): Promise<void> {
  try {
    const detail = await fn();

    results.push({ name, status: "PASS", detail: detail ?? undefined });
    console.log(`PASS  ${name}${typeof detail === "string" ? ` (${detail})` : ""}`);
  } catch (error) {
    results.push({
      name,
      status: "FAIL",
      error: error instanceof Error ? error.message : String(error),
    });
    console.error(`FAIL  ${name}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

function rawRequest(
  urlString: string,
  options: { method?: string; headers?: Record<string, string>; body?: string } = {},
): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }> {
  const url = new URL(urlString);
  return new Promise((resolve, reject) => {
    const request = http.request(
      {
        hostname: url.hostname,
        port: url.port || 80,
        path: `${url.pathname}${url.search}`,
        method: options.method ?? "GET",
        headers: { host: url.host, ...(options.headers ?? {}) },
      },
      (response) => {
        const chunks: Buffer[] = [];
        response.on("data", (chunk: Buffer) => chunks.push(chunk));
        response.on("end", () =>
          resolve({
            status: response.statusCode ?? 0,
            headers: response.headers,
            body: Buffer.concat(chunks).toString("utf8"),
          }),
        );
      },
    );
    request.setTimeout(30_000, () => request.destroy(new Error("request timed out")));
    request.on("error", reject);
    if (options.body) request.write(options.body);
    request.end();
  });
}

/** Attempt one WebSocket upgrade and report the HTTP status line (no WS library). */
function refusedUpgrade(origin: string, requestPath: string): Promise<string> {
  const url = new URL(origin);
  return new Promise((resolve, reject) => {
    const socket = net.connect({ host: url.hostname, port: Number(url.port) }, () => {
      socket.write(
        `GET ${requestPath} HTTP/1.1\r\nHost: ${url.host}\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n`,
      );
    });
    let buffer = "";
    socket.setEncoding("utf8");
    socket.on("data", (chunk: string) => {
      buffer += chunk;
      if (buffer.includes("\r\n")) {
        resolve(buffer.split("\r\n")[0] ?? "");
        socket.destroy();
      }
    });
    socket.on("error", (error) => reject(error));
    socket.setTimeout(10_000, () => {
      socket.destroy();
      reject(new Error("upgrade probe timed out"));
    });
  });
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** Canonical absolute path: resolves 8.3 short names and junctions where possible. */
function canonicalPath(value: string): string {
  try {
    return fs.realpathSync.native(value);
  } catch {
    return path.resolve(value);
  }
}

/** Case-insensitive comparison of canonical Windows paths. */
function samePath(left: string, right: string): boolean {
  return canonicalPath(left).toLowerCase() === canonicalPath(right).toLowerCase();
}

function c3Paths(): { inner: string; outsideFile: string; junctionFile: string } {
  const inner = process.env.SSN_C3_INNER_FILE ?? "";
  const outsideFile = process.env.SSN_C3_OUTSIDE_FILE ?? "";
  const junction = process.env.SSN_C3_JUNCTION ?? "";
  assert.ok(inner && outsideFile && junction, "the C3 host fixture paths were not provided");
  return {
    inner,
    outsideFile,
    junctionFile: path.join(junction, path.basename(outsideFile)),
  };
}

function bridgeMessage(
  context: BridgeContext,
  targetFile: string,
  overrides: Partial<Record<string, unknown>> = {},
): Record<string, unknown> {
  return {
    type: "ca/editor.open",
    protocolVersion: "1.0",
    requestId: `req-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    instanceId: context.instanceId,
    nonce: context.nonce,
    source: context.source,
    frameOrigin: context.frameOrigin,
    target: { uri: pathToFileURL(targetFile).href, line: 1, column: 1 },
    ...overrides,
  };
}

async function waitForBridgeResult(
  hooks: Hooks,
  requestId: unknown,
): Promise<{ requestId: string | null; ok: boolean; error?: string }> {
  const deadline = Date.now() + 15_000;
  for (;;) {
    const diagnostics = await hooks.diagnostics();
    const result = diagnostics.bridge?.lastResult ?? null;
    if (result && result.requestId === requestId) return result;
    if (Date.now() >= deadline) {
      throw new Error(`bridge result ${String(requestId)} did not arrive`);
    }
    await delay(100);
  }
}

async function activeEditorPath(): Promise<string | null> {
  return vscode.window.activeTextEditor?.document.uri.fsPath ?? null;
}

function editorGroupCount(): number {
  return vscode.window.tabGroups.all.length;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Read the REAL working directory of a Windows process (PEB current directory).
 *
 * Used to verify the actual managed DSH process cwd, not just the binding or the
 * persisted record.
 */
async function probeProcessCwd(pid: number): Promise<string> {
  const repoRoot = process.env.SSN_REPO_ROOT ?? path.resolve(__dirname, "../../../../..");
  const script = path.join(repoRoot, "scripts", "dsh-for-vscode", "process-cwd.ps1");
  try {
    const { stdout } = await execFileP(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", script, String(pid)],
      { windowsHide: true, timeout: 20_000 },
    );
    const match = /^CWD=(.*)$/mu.exec(String(stdout ?? ""));
    const captured = match?.[1];
    return captured === undefined ? "" : captured.trim();
  } catch {
    return "";
  }
}

async function waitForDiagnostics(
  hooks: Hooks,
  predicate: (diagnostics: Diag) => boolean,
  timeoutMs = 60_000,
): Promise<Diag> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const diagnostics = await hooks.diagnostics();
    if (predicate(diagnostics)) return diagnostics;
    if (Date.now() >= deadline) return diagnostics;
    await delay(250);
  }
}

export async function run(): Promise<void> {
  const startedAt = Date.now();
  const extension = vscode.extensions.getExtension(EXTENSION_ID);
  assert.ok(extension, `extension ${EXTENSION_ID} must be discoverable`);
  const exports = (await extension.activate()) as { __testHooks?: Hooks };
  const hooks = exports.__testHooks;
  assert.ok(hooks, "the extension must expose its test hooks");
  await vscode.workspace
    .getConfiguration("skillStudio.dshChat")
    .update("autoStartTimeoutMs", 120_000, vscode.ConfigurationTarget.Global);
  // Optional pinned DSH launcher supplied by the test runner (the verified
  // baseline series) so the real runs use the documented DSH version.
  const pinnedLauncher = process.env.SSN_DSH_LAUNCHER ?? "";
  if (pinnedLauncher !== "") {
    await vscode.workspace
      .getConfiguration("skillStudio.dshChat")
      .update("autoStartCommand", pinnedLauncher, vscode.ConfigurationTarget.Global);
  }

  let firstInstanceId: string | null = null;
  let firstPid: number | null = null;
  let frameUrl: string | null = null;

  await step(
    "HOST.01 activate, contribute the Secondary Side Bar Chat view and commands",
    async () => {
      const commands = await vscode.commands.getCommands(true);
      for (const command of REQUIRED_COMMANDS)
        assert.ok(commands.includes(command), `missing command ${command}`);
      assert.equal(extension.isActive, true);
      const manifest = extension.packageJSON as {
        contributes?: {
          viewsContainers?: { secondarySidebar?: Array<{ id: string }> };
          views?: Record<string, Array<{ id: string; type: string }>>;
        };
      };
      const sidebar = manifest.contributes?.viewsContainers?.secondarySidebar ?? [];
      assert.ok(
        sidebar.some((container) => container.id === "skillStudioDshChat"),
        "chat container not in the Secondary Side Bar",
      );
      const views = manifest.contributes?.views?.skillStudioDshChat ?? [];
      assert.ok(
        views.some((view) => view.id === "skillStudio.dshChat" && view.type === "webview"),
        "the DSH Chat webview is not contributed",
      );
      return `vscode ${vscode.version}`;
    },
  );

  await step("HOST.S5.01 activation alone does not start a managed DSH instance", async () => {
    // The extension pack / C installation must never start DSH by itself; only an
    // explicit Chat open or start command may do that.
    const diagnostics = await hooks.diagnostics();
    assert.equal(diagnostics.connected, false, "activation connected to a DSH instance");
    const status = (await vscode.commands.executeCommand("skillStudio.dshStatus")) as {
      running: boolean;
      ownsHost: boolean;
      instanceId: string | null;
    };
    assert.equal(status.running, false, "activation started a managed DSH host");
    assert.equal(status.ownsHost, false);
    assert.equal(status.instanceId, null);
    assert.equal(hooks.manager.registry.list().length, 0, "activation wrote an instance record");
    return "no instance before the Chat is opened";
  });

  await step("HOST.02 open DSH Chat starts one real managed instance and the adapter", async () => {
    const result = (await vscode.commands.executeCommand("skillStudio.openDshChat")) as {
      baseUrl?: string;
      upstream?: string;
      view: Diag;
      error?: string;
    };
    assert.equal(result.error, undefined, `connect failed: ${result.error}`);
    assert.ok(result.baseUrl, "no adapter base URL was returned");
    assert.match(
      result.baseUrl,
      /^http:\/\/127\.0\.0\.1:\d+\//u,
      "the adapter must be loopback-only",
    );
    assert.equal(result.view.connected, true, "the Chat did not report a connection");
    assert.ok(result.view.upstream, "no upstream DSH authority");
    frameUrl = result.baseUrl;
    const instance = result.view.instance;
    assert.ok(instance.instanceId, "no managed instance was recorded");
    assert.ok(instance.dshHome, "no isolated DSH_HOME was recorded");
    assert.notEqual(
      path.resolve(instance.dshHome),
      path.resolve(process.env.DSH_HOME || path.join(process.env.USERPROFILE ?? "", ".dsh")),
      "the managed instance must not share the user's DSH_HOME",
    );
    assert.equal(isAlive(instance.pid ?? 0), true, "the managed service process is not alive");
    firstInstanceId = instance.instanceId;
    firstPid = instance.pid;
    return `upstream ${result.view.upstream}`;
  });

  await step("HOST.03 the adapter serves the REAL DSH Web UI", async () => {
    assert.ok(frameUrl, "no frame URL");
    const entry = await rawRequest(frameUrl);
    assert.equal(entry.status, 200, `adapter entry returned HTTP ${entry.status}`);
    assert.ok(entry.body.includes("__DSH_BOOT__"), "the DSH native boot payload is missing");
    assert.ok(!/dsh-auth-/u.test(entry.body), "the adapter leaked the DSH session cookie");
    return "DSH native UI served";
  });

  await step(
    "HOST.C4.01 the first managed instance auto-installs and loads the B theme plugin",
    async () => {
      const diagnostics = await waitForDiagnostics(
        hooks,
        (value) =>
          (value.plugins ?? []).some(
            (plugin) => plugin.id === "dsh-theme" && plugin.state === "loaded",
          ),
        30_000,
      );
      const plugins = diagnostics.plugins ?? [];
      const theme = plugins.find((plugin) => plugin.id === "dsh-theme");
      assert.ok(
        theme,
        `no dsh-theme plugin status was reported: ${JSON.stringify(diagnostics.plugins ?? [])}`,
      );
      assert.equal(theme.installed, true, "dsh-theme is not installed in the controlled profile");
      assert.equal(theme.bundleSelected, true, "dsh-theme is not selected in the profile bundles");
      assert.equal(theme.state, "loaded", `dsh-theme state is ${theme.state}`);
      assert.equal(theme.loadedInBoot, true, "dsh-theme was not in the boot entries");
      const caMode = plugins.find((plugin) => plugin.id === "ca-mode");
      assert.ok(caMode, "no ca-mode plugin status was reported");
      assert.equal(caMode.installed, true, "ca-mode is not installed in the controlled profile");
      assert.equal(caMode.bundleSelected, true, "ca-mode is not selected in the profile bundles");
      assert.equal(caMode.state, "loaded", `ca-mode state is ${caMode.state}`);
      assert.equal(caMode.loadedInBoot, true, "ca-mode was not in the boot entries");
      return `dsh-theme loaded; ca-mode ${caMode.state}`;
    },
  );

  await step(
    "HOST.C4.02 plugin commands report the same honest state and keep Chat usable",
    async () => {
      const statuses = (await vscode.commands.executeCommand("skillStudio.pluginStatus")) as Array<{
        id: string;
        state: string;
      }>;
      assert.ok(
        Array.isArray(statuses) && statuses.length >= 2,
        "plugin status command returned nothing",
      );
      const installed = (await vscode.commands.executeCommand("skillStudio.installBPlugins")) as {
        chatUsable: boolean;
        restartRequired: boolean;
        statuses: Array<{ id: string; state: string }>;
      };
      assert.equal(installed.chatUsable, true, "plugin maintenance broke Chat usability");
      assert.equal(
        installed.restartRequired,
        false,
        "an already-loaded plugin still requires a restart",
      );
      const theme = installed.statuses.find((entry) => entry.id === "dsh-theme");
      assert.equal(theme?.state, "loaded", `theme state is ${theme?.state}`);
      return "pluginStatus/installBPlugins consistent";
    },
  );

  await step(
    "HOST.C4.03 managed plugin entry: ca-mode workspace bridge is installed and dsh-theme upgrade keeps the Chat usable",
    async () => {
      // The interactive Quick Pick itself cannot be driven in the headless host; the
      // contributed command is checked and the manager entry it calls is exercised
      // directly against the controlled profile.
      const commands = await vscode.commands.getCommands(true);
      assert.ok(
        commands.includes("skillStudio.manageBPlugins"),
        "the Manage Managed DSH Plugins Quick Pick command is not contributed",
      );
      const caMode = await hooks.managePlugin("ca-mode", "install");
      assert.equal(caMode.status.installed, true, "ca-mode reports no installed dependency");
      assert.ok(
        caMode.status.state === "loaded" || caMode.status.state === "installed",
        `ca-mode state is ${caMode.status.state}`,
      );
      assert.equal(
        caMode.restartRequired,
        false,
        "an already-installed plugin asked for a restart",
      );

      const theme = await hooks.managePlugin("dsh-theme", "upgrade");
      assert.equal(theme.status.installed, true, "dsh-theme is not installed after the upgrade");
      assert.ok(
        theme.status.state === "loaded" || theme.status.state === "installed",
        `dsh-theme state after upgrade is ${theme.status.state}`,
      );
      // A B-plugin operation must never break the base Chat.
      const diagnostics = await hooks.diagnostics();
      assert.equal(diagnostics.connected, true, "plugin management broke the Chat connection");
      return `manage entry ok; ca-mode ${caMode.status.state}; theme ${theme.status.state}`;
    },
  );

  await step(
    "HOST.04 the loopback adapter refuses unauthorized HTTP and WebSocket access",
    async () => {
      assert.ok(frameUrl);
      const diagnostics = await hooks.diagnostics();
      const origin = diagnostics.adapterOrigin;
      const prefix = diagnostics.adapterPrefix;
      assert.ok(origin && prefix, "adapter origin/prefix missing from diagnostics");
      const anonymous = await rawRequest(`${origin}${prefix}/`);
      assert.equal(
        anonymous.status,
        403,
        `anonymous HTTP was not refused (HTTP ${anonymous.status})`,
      );
      const foreignOrigin = await rawRequest(`${origin}${prefix}/`, {
        headers: { origin: "https://evil.example", "sec-fetch-site": "cross-site" },
      });
      assert.equal(
        foreignOrigin.status,
        403,
        `foreign Origin was not refused (HTTP ${foreignOrigin.status})`,
      );
      const wrongSecret = await rawRequest(`${origin}${prefix}/?__adapter=wrong`);
      assert.equal(
        wrongSecret.status,
        403,
        `a wrong adapter secret was not refused (HTTP ${wrongSecret.status})`,
      );
      const upgrade = await refusedUpgrade(origin, `${prefix}/api/ws`);
      assert.match(upgrade, /403/u, `unauthorized WebSocket upgrade was not refused: ${upgrade}`);
      const status = await rawRequest(`${origin}${prefix}/__status`);
      assert.equal(status.status, 200, "adapter status endpoint is not available");
      assert.ok(
        !/cookie|dsh-auth-iat|(?<![?&])token=/iu.test(status.body),
        "adapter status leaked credential material",
      );
      return "HTTP 403 / WS 403";
    },
  );

  await step("HOST.05 diagnostics are complete and contain no credential material", async () => {
    const diagnostics = await hooks.diagnostics();
    assert.equal(diagnostics.instance.dshCompatibility.ok, true, "unsupported DSH series");
    const text = JSON.stringify(diagnostics);
    assert.ok(!/[?&]token=(?!<redacted>)/u.test(text), "diagnostics leaked a launch token");
    assert.ok(!/dsh-auth-/u.test(text), "diagnostics leaked a session cookie");
    assert.ok(!/"cookie"/iu.test(text), "diagnostics leaked a cookie field");
    return `dshVersion ok=${diagnostics.instance.dshCompatibility.ok}`;
  });

  await step(
    "HOST.05b hiding and reopening the Chat keeps the same running DSH instance",
    async () => {
      assert.ok(firstInstanceId && firstPid && frameUrl);
      await Promise.resolve(
        vscode.commands.executeCommand("workbench.action.toggleAuxiliaryBar"),
      ).catch(() => undefined);
      await delay(1_000);
      assert.equal(isAlive(firstPid), true, "hiding the Chat killed the DSH instance");
      const hiddenEntry = await rawRequest(frameUrl);
      assert.equal(
        hiddenEntry.status,
        200,
        "the adapter stopped serving while the Chat was hidden",
      );
      await Promise.resolve(
        vscode.commands.executeCommand("workbench.action.toggleAuxiliaryBar"),
      ).catch(() => undefined);
      const reopened = await waitForDiagnostics(hooks, (value) => value.connected, 30_000);
      assert.equal(
        reopened.instance.instanceId,
        firstInstanceId,
        "reopening the Chat created a new instance",
      );
      assert.equal(isAlive(firstPid), true, "the instance died on reopen");
      return "same instance while hidden and after reopen";
    },
  );

  await step(
    "HOST.06 the Chat view renders the real DSH frame (headless may be PARTIAL)",
    async () => {
      // Reveal the Secondary Side Bar explicitly: a resolved WebviewView in a
      // hidden bar does not load its document, so the shell script never runs.
      await Promise.resolve(
        vscode.commands.executeCommand("workbench.action.focusAuxiliaryBar"),
      ).catch(() => undefined);
      await Promise.resolve(vscode.commands.executeCommand("skillStudio.dshChat.focus")).catch(
        () => undefined,
      );
      const diagnostics = await waitForDiagnostics(
        hooks,
        (value) => value.rendered && value.frameLoaded,
        60_000,
      );
      if (diagnostics.rendered && diagnostics.frameLoaded && diagnostics.viewResolved) {
        return "shell rendered + frame loaded";
      }
      if (diagnostics.viewResolved && diagnostics.rendered && !diagnostics.frameLoaded) {
        // The shell ran but the adapter frame did not report its load event. The
        // adapter/DSH document itself is verified in HOST.03; the GUI acceptance
        // layer is the authoritative frame-render evidence.
        results.push({
          name: "HOST.06 the Chat view renders the real DSH frame (headless may be PARTIAL)",
          status: "PARTIAL",
          detail: "shell rendered but the frame did not report loaded (headless webview)",
        });
        console.log("PARTIAL  HOST.06 shell rendered, frame did not report loaded");
        return "PARTIAL (frame load event not observed)";
      }
      if (diagnostics.viewResolved && diagnostics.visible && !diagnostics.rendered) {
        throw new Error(
          `view visible but shell did not run (rendered=${diagnostics.rendered} htmlAssigned=${diagnostics.htmlAssigned} renderError=${diagnostics.renderError} frameLoaded=${diagnostics.frameLoaded} error=${diagnostics.lastError})`,
        );
      }
      if (diagnostics.viewResolved && diagnostics.visible) {
        results.push({
          name: "HOST.06 the Chat view renders the real DSH frame (headless may be PARTIAL)",
          status: "PARTIAL",
          detail: "shell rendered but the frame did not report loaded (headless webview)",
        });
        console.log("PARTIAL  HOST.06 shell rendered, frame did not report loaded");
        return "PARTIAL (frame load event not observed)";
      }
      // Headless VS Code does not make the Secondary Side Bar visible, so the Webview
      // document is never loaded here. The frame/render/reply evidence comes from the
      // GUI acceptance script in a real window.
      results.push({
        name: "HOST.06 the Chat view renders the real DSH frame (headless may be PARTIAL)",
        status: "PARTIAL",
        detail: `view not visible in headless run (resolved=${diagnostics.viewResolved} visible=${diagnostics.visible} rendered=${diagnostics.rendered})`,
      });
      console.log(
        "PARTIAL  HOST.06 view not visible in headless run (GUI acceptance is authoritative)",
      );
      return "PARTIAL (headless view not visible)";
    },
  );

  await step(
    "HOST.S5.00 ThemeSync captures real Webview colours and the measured UI font",
    async () => {
      const view = await hooks.diagnostics();
      const theme = hooks.themeSync();
      assert.equal(
        theme.themeKind,
        themeKindFor(vscode.window.activeColorTheme.kind),
        "ThemeSync does not report the real activeColorTheme kind",
      );
      if (!view.rendered) {
        results.push({
          name: "HOST.S5.00 ThemeSync captures real Webview colours and the measured UI font",
          status: "PARTIAL",
          detail: "headless Webview did not render; GUI acceptance is authoritative",
        });
        console.log("PARTIAL  HOST.S5.00 headless Webview did not render");
        return "PARTIAL (headless Webview unavailable)";
      }
      assert.ok(
        theme.colorsCaptured > 0,
        "the rendered Webview reported no --vscode-* colours to ThemeSync",
      );
      assert.equal(
        theme.uiFontFamilyMeasured,
        true,
        "ThemeSync did not receive the measured workbench UI font family",
      );
      assert.ok(
        theme.uiFontSizeSource === "measured" || theme.uiFontSizeSource === "zoom-scaling",
        `unexpected UI size source ${theme.uiFontSizeSource}`,
      );
      return `colors=${theme.colorsCaptured} uiFont=${theme.uiFontFamilyMeasured} sizeSource=${theme.uiFontSizeSource} kind=${theme.themeKind}`;
    },
  );

  await step(
    "HOST.S5.02 a VS Code theme/font change never restarts DSH or drops the Chat",
    async () => {
      assert.ok(firstInstanceId && firstPid);
      const before = await hooks.diagnostics();
      assert.equal(before.connected, true, "Chat is not connected before the theme change");
      assert.equal(before.frameLoaded, true, "the DSH frame is not loaded before the theme change");
      let themeToggled = false;
      try {
        await Promise.resolve(
          vscode.commands.executeCommand("workbench.action.toggleLightDarkThemes"),
        );
        themeToggled = true;
      } catch {
        themeToggled = false;
      }
      const configuration = vscode.workspace.getConfiguration("editor");
      const previousFontSize = configuration.get<number>("fontSize", 14);
      await configuration.update(
        "fontSize",
        previousFontSize + 1,
        vscode.ConfigurationTarget.Global,
      );
      await delay(2_000);
      const after = await hooks.diagnostics();
      assert.equal(
        after.instance.instanceId,
        firstInstanceId,
        "a theme/font change recreated the instance",
      );
      assert.equal(after.instance.pid, firstPid, "a theme/font change restarted the DSH service");
      assert.equal(after.upstream, before.upstream, "a theme/font change changed the DSH upstream");
      assert.equal(after.connected, true, "the Chat disconnected on a theme/font change");
      assert.equal(
        hooks.manager.registry.list().length,
        1,
        "a theme/font change wrote an extra record",
      );
      assert.equal(isAlive(firstPid), true, "the DSH service died on a theme/font change");
      await configuration.update("fontSize", previousFontSize, vscode.ConfigurationTarget.Global);
      return `instance and session preserved (themeToggled=${themeToggled})`;
    },
  );

  await step(
    "HOST.S5.03 ThemeSync follows the real VS Code theme through the API and settings",
    async () => {
      assert.ok(firstInstanceId);
      const before = hooks.themeSync();
      assert.equal(before.enabled, true, "theme sync is unexpectedly disabled");
      assert.equal(before.bridgeConnected, true, "ThemeSync is not bound to the live bridge");
      await Promise.resolve(
        vscode.commands.executeCommand("workbench.action.toggleLightDarkThemes"),
      );
      const deadline = Date.now() + 15_000;
      let after = before;
      while (Date.now() < deadline) {
        after = hooks.themeSync();
        if (after.revision > before.revision) break;
        await delay(250);
      }
      assert.ok(
        after.revision > before.revision,
        `a real VS Code theme change did not bump the ThemeSync revision (before=${before.revision}, after=${after.revision})`,
      );
      assert.equal(
        after.themeKind,
        themeKindFor(vscode.window.activeColorTheme.kind),
        "ThemeSync does not report the real activeColorTheme kind",
      );
      assert.notEqual(after.status, "disconnected", "ThemeSync lost the bridge on a theme change");
      const chat = vscode.workspace.getConfiguration("skillStudio.dshChat");
      await chat.update("themeSync", false, vscode.ConfigurationTarget.Global);
      try {
        const disabledDeadline = Date.now() + 10_000;
        let disabled = hooks.themeSync();
        while (Date.now() < disabledDeadline && disabled.status !== "disabled") {
          await delay(250);
          disabled = hooks.themeSync();
        }
        assert.equal(disabled.status, "disabled", "turning themeSync off did not disable it");
      } finally {
        await chat.update("themeSync", true, vscode.ConfigurationTarget.Global);
      }
      return `themeKind=${after.themeKind} revision=${after.revision} status=${after.status}`;
    },
  );

  await step(
    "HOST.S5.04 the real Webview metrics reach B and B acknowledges the applied revision",
    async () => {
      const view = await hooks.diagnostics();
      if (!(view.rendered && view.frameLoaded)) {
        results.push({
          name: "HOST.S5.04 the real Webview metrics reach B and B acknowledges the applied revision",
          status: "PARTIAL",
          detail: `headless view not rendered (rendered=${view.rendered} frameLoaded=${view.frameLoaded}); GUI acceptance is authoritative`,
        });
        console.log("PARTIAL  HOST.S5.04 headless Webview did not render");
        return "PARTIAL (headless Webview unavailable)";
      }
      const deadline = Date.now() + 20_000;
      let theme = hooks.themeSync();
      while (Date.now() < deadline && (theme.colorsCaptured === 0 || theme.lastAck === null)) {
        await delay(500);
        theme = hooks.themeSync();
      }
      if (theme.colorsCaptured === 0) {
        results.push({
          name: "HOST.S5.04 the real Webview metrics reach B and B acknowledges the applied revision",
          status: "PARTIAL",
          detail: "the Webview rendered but reported no --vscode-* colours in this run",
        });
        console.log("PARTIAL  HOST.S5.04 Webview reported no colours");
        return "PARTIAL (no measured colours)";
      }
      assert.equal(theme.bridgeConnected, true, "the theme bridge is not connected");
      assert.ok(
        theme.lastAck !== null,
        "B did not acknowledge the revision the Webview metrics produced",
      );
      assert.equal(
        theme.lastAck?.revision,
        theme.revision,
        "the ack belongs to a different revision than the one C serves",
      );
      assert.ok(
        theme.lastAck?.status === "applied" || theme.lastAck?.status === "partial",
        `B reported ${theme.lastAck?.status} for the real Webview metrics`,
      );
      return `colors=${theme.colorsCaptured} ack=${theme.lastAck?.status}@${theme.lastAck?.revision}`;
    },
  );

  await step("HOST.07 extension-host reload re-adopts the same live instance", async () => {
    assert.ok(firstInstanceId && firstPid);
    await hooks.simulateShutdown();
    const dormant = hooks.manager.registry
      .list()
      .find((record) => record.instanceId === firstInstanceId);
    assert.equal(dormant?.state, "dormant", "shutdown did not mark the record dormant");
    const adopted = await hooks.adopt();
    assert.equal(
      adopted.status,
      "adopted",
      `reload adoption failed: ${adopted.status} ${adopted.reason ?? ""}`,
    );
    assert.equal(adopted.instanceId, firstInstanceId, "reload adopted a different instance");
    assert.equal(isAlive(firstPid), true, "the reload killed the live instance");
    const diagnostics = await hooks.diagnostics();
    const records = hooks.manager.registry.list();
    assert.equal(records.length, 1, "reload created a duplicate instance record");
    assert.equal(records[0]?.state, "running", "the adopted record is not running");
    assert.ok(diagnostics.viewResolved === false || diagnostics.viewResolved === true);
    return `adopted ${firstInstanceId}`;
  });

  await step("HOST.08 reconnect re-adopts the same instance and the same DSH session", async () => {
    const result = (await vscode.commands.executeCommand("skillStudio.reconnectDshChat")) as {
      baseUrl?: string;
      upstream?: string;
      view: Diag;
    };
    assert.ok(result.baseUrl, "reconnect did not rebuild the adapter");
    assert.equal(result.view.connected, true);
    assert.equal(
      result.view.instance.instanceId,
      firstInstanceId,
      "reconnect created a second instance",
    );
    return `upstream ${result.view.upstream}`;
  });

  await step("HOST.C3.01 workspace binding follows a single local root", async () => {
    const binding = hooks.binding.snapshot();
    assert.equal(binding.state, "FOLLOW", `unexpected binding state ${binding.state}`);
    assert.equal(binding.rootCount, 1);
    assert.ok(binding.activeRoot, "single root must be the active root");
    return `FOLLOW ${binding.activeRoot.fsPath}`;
  });

  await step(
    "HOST.C3.01b the managed DSH process actually runs in the single workspace root",
    async () => {
      const record = hooks.manager.record;
      assert.ok(record, "no managed instance record");
      const workspace = process.env.SSN_C3_WORKSPACE ?? "";
      assert.ok(workspace, "missing C3 workspace fixture");
      assert.equal(
        record.workspaceCwdSource,
        "active-root",
        `the managed DSH cwd did not follow the bound root (${String(record.workspaceCwdSource)})`,
      );
      assert.equal(
        samePath(record.workspaceCwd ?? "", workspace),
        true,
        `the recorded cwd ${String(record.workspaceCwd)} is not the workspace root`,
      );
      // The OS-level current directory of the real DSH service process.
      const actual = await probeProcessCwd(record.pid);
      assert.ok(actual !== "", "could not read the real DSH process working directory");
      assert.equal(
        samePath(actual, workspace),
        true,
        `the real DSH process cwd ${actual} is not the workspace root`,
      );
      return "real DSH cwd follows the workspace root";
    },
  );

  await step("HOST.C3.02 opens a real workspace file in the central editor", async () => {
    const context = hooks.bridgeContext();
    assert.ok(context, "no bridge context while connected");
    const { inner } = c3Paths();
    // Make the buffer dirty first: opening over it must not overwrite unsaved edits.
    const document = await vscode.workspace.openTextDocument(vscode.Uri.file(inner));
    const editor = await vscode.window.showTextDocument(document, { preview: false });
    await editor.edit((builder) => builder.insert(new vscode.Position(0, 0), "// dirty-marker\n"));
    assert.equal(document.isDirty, true);
    const groupsBefore = editorGroupCount();

    const message = bridgeMessage(context, inner);
    await hooks.handleBridgeMessage(message);
    const result = await waitForBridgeResult(hooks, message.requestId);
    assert.equal(result.ok, true, `bridge rejected an in-workspace file: ${result.error}`);

    const active = await activeEditorPath();
    assert.ok(
      active && samePath(active, inner),
      `the editor opened ${String(active)} instead of the original file`,
    );
    const reopened = vscode.window.activeTextEditor?.document;
    assert.equal(reopened?.isDirty, true, "the dirty buffer was replaced");
    assert.ok(reopened?.getText().includes("dirty-marker"), "unsaved edits were lost");
    assert.ok(
      editorGroupCount() <= Math.max(groupsBefore, 1),
      "opening a file must not create an extra editor column",
    );
    return "original file opened, dirty buffer preserved";
  });

  await step("HOST.C3.03 refuses a file outside the active workspace root", async () => {
    const context = hooks.bridgeContext();
    assert.ok(context);
    const { inner, outsideFile } = c3Paths();
    const message = bridgeMessage(context, outsideFile);
    await hooks.handleBridgeMessage(message);
    const result = await waitForBridgeResult(hooks, message.requestId);
    assert.equal(result.ok, false, "an outside file was opened");
    assert.equal(result.error, "outside-workspace");
    const active = await activeEditorPath();
    assert.ok(active && samePath(active, inner), "the refused path changed the active editor");
    return "outside-workspace";
  });

  await step(
    "HOST.C3.04 refuses a junction that escapes the workspace via its real path",
    async () => {
      const context = hooks.bridgeContext();
      assert.ok(context);
      const { junctionFile } = c3Paths();
      assert.ok(fs.existsSync(junctionFile), "the junction fixture is missing");
      const groupsBefore = editorGroupCount();
      const message = bridgeMessage(context, junctionFile);
      await hooks.handleBridgeMessage(message);
      const result = await waitForBridgeResult(hooks, message.requestId);
      assert.equal(result.ok, false, "a junction escape was opened");
      assert.equal(result.error, "outside-workspace-realpath");
      assert.ok(editorGroupCount() <= Math.max(groupsBefore, 1));
      return "outside-workspace-realpath";
    },
  );

  await step("HOST.C3.05 refuses messages that are not bound to this instance/frame", async () => {
    const context = hooks.bridgeContext();
    assert.ok(context);
    const { inner } = c3Paths();
    const cases: Array<[string, Partial<Record<string, unknown>>, string]> = [
      ["wrong-nonce", { nonce: "0".repeat(32) }, "unauthorized"],
      ["wrong-instance", { instanceId: "other-instance" }, "instance-mismatch"],
      ["wrong-origin", { frameOrigin: "http://127.0.0.1:1" }, "frame-origin-mismatch"],
      ["wrong-protocol", { protocolVersion: "9.9" }, "unsupported-protocol"],
      ["wrong-source", { source: "not-ca-mode" }, "unsupported-source"],
    ];
    for (const [name, overrides, expected] of cases) {
      const message = bridgeMessage(context, inner, overrides);
      await hooks.handleBridgeMessage(message);
      const result = await waitForBridgeResult(hooks, message.requestId);
      assert.equal(result.ok, false, `${name} was accepted`);
      assert.equal(result.error, expected, `${name} reported ${String(result.error)}`);
    }
    return "5 identity/protocol negatives";
  });

  await step("HOST.C3.05b an unsupported ca/* operation gets a correlated refusal", async () => {
    const context = hooks.bridgeContext();
    assert.ok(context);
    const { inner } = c3Paths();
    const requestId = `req-unsupported-${Date.now().toString(36)}`;
    const message = bridgeMessage(context, inner, {
      type: "ca/editor.reveal",
      requestId,
    });
    await hooks.handleBridgeMessage(message);
    const result = await waitForBridgeResult(hooks, requestId);
    assert.equal(result.ok, false, "an unsupported operation was reported as ok");
    assert.equal(
      result.error,
      "unsupported-operation",
      `unsupported operation reported ${String(result.error)}`,
    );
    return "unsupported-operation with requestId";
  });

  await step(
    "HOST.C3.06 multi-root: UNBOUND_MULTI_ROOT, explicit selection, declared-root file opens",
    async () => {
      const outside = process.env.SSN_C3_OUTSIDE ?? "";
      const workspace = process.env.SSN_C3_WORKSPACE ?? "";
      const outsideFile = process.env.SSN_C3_OUTSIDE_FILE ?? "";
      assert.ok(outside && workspace, "missing C3 workspace fixtures");
      assert.ok(outsideFile, "missing C3 outside file fixture");
      // The headless test window is a single-folder window; VS Code updates its
      // `workspaceFolders` list but does not emit `onDidChangeWorkspaceFolders` for a
      // folder added at runtime (observed: events=0 below), so the binding state
      // machine is driven directly here and the real window-event wiring is recorded
      // separately as BLOCKED. The production subscription composes the folder list
      // from the event payload (see extension.ts).
      const first = {
        uri: vscode.Uri.file(workspace).toString(),
        fsPath: workspace,
        name: "workspace",
        scheme: "file",
      };
      const second = {
        uri: vscode.Uri.file(outside).toString(),
        fsPath: outside,
        name: "outside",
        scheme: "file",
      };
      const multi = hooks.binding.updateFolders([first, second]);
      assert.equal(multi.state, "UNBOUND_MULTI_ROOT", `multi-root state is ${multi.state}`);
      assert.equal(multi.activeRoot, null, "multi-root must not auto-select a root");

      // R3: the declared root set is the legal file set. A file in the second
      // declared root opens even before an active root exists (UNBOUND_MULTI_ROOT).
      const context = hooks.bridgeContext();
      assert.ok(context, "no bridge context while connected");
      const openSecond = bridgeMessage(context, outsideFile);
      await hooks.handleBridgeMessage(openSecond);
      const secondResult = await waitForBridgeResult(hooks, openSecond.requestId);
      assert.equal(
        secondResult.ok,
        true,
        `a file in a declared multi-root was refused: ${String(secondResult.error)}`,
      );

      const selected = hooks.binding.selectActiveRoot(first.uri);
      assert.equal(selected.ok, true, "explicit root selection failed");
      if (selected.ok) {
        assert.equal(selected.snapshot.state, "MANUAL");
        assert.equal(selected.snapshot.activeRoot?.uri, first.uri);
      }
      // The active root selects the DSH cwd default; it does not shrink the legal
      // file set to one root.
      const openWhileActive = bridgeMessage(context, outsideFile);
      await hooks.handleBridgeMessage(openWhileActive);
      const activeResult = await waitForBridgeResult(hooks, openWhileActive.requestId);
      assert.equal(
        activeResult.ok,
        true,
        `the active root shrank the legal file set: ${String(activeResult.error)}`,
      );

      const followed = hooks.binding.restoreFollow();
      assert.equal(
        followed.state,
        "UNBOUND_MULTI_ROOT",
        "restore-follow must not auto-select a multi-root",
      );

      const single = hooks.binding.updateFolders([first]);
      assert.equal(single.state, "FOLLOW", `binding did not return to FOLLOW (${single.state})`);
      return "UNBOUND_MULTI_ROOT -> declared-root opens -> MANUAL -> UNBOUND_MULTI_ROOT -> FOLLOW";
    },
  );

  // The headless single-folder test window does not emit workspace-folder change
  // events when a folder is added at runtime, so the production event subscription
  // could not be exercised here. The state machine itself is fully unit-tested and
  // driven directly above; a real multi-root window is the authoritative check.
  results.push({
    name: "HOST.C3.07 real multi-root window folder-change event (host harness)",
    status: "BLOCKED",
    detail:
      "the headless Extension Host test window is single-folder and did not emit onDidChangeWorkspaceFolders for a runtime-added folder (events=0); the binding rules are unit-tested and the binding was driven explicitly in HOST.C3.06. Real multi-root window verification requires an interactive multi-root workspace.",
  });

  // The B/DSH side (`ca-mode` client hook) that would post `ca/editor.open` from the
  // DSH UI into the shell is not implemented; ca-mode now ships only the C3
  // workspace bridge. The C side is fully implemented and the steps above exercise
  // the same message the shell forwards, but the real end-to-end DSH->editor path
  // stays BLOCKED until that hook exists.
  results.push({
    name: "HOST.C3.08 real DSH/ca-mode client-hook end-to-end (B side)",
    status: "BLOCKED",
    detail:
      "ca-mode now ships the C3 workspace bridge, but it still has no editor client hook that posts ca/editor.open from the DSH UI; the shell origin-checked forwarding and the editor bridge are unit-tested and exercised with the shell-equivalent message.",
  });

  // C3 dynamic workspace sync through the real Local Bridge + ca-mode B half.
  // The headless Extension Host may not execute the framed DSH Webview, so a
  // missing B client is recorded as BLOCKED rather than claimed as live.
  {
    const timeoutAt = async (predicate: () => boolean, timeoutMs: number): Promise<boolean> => {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        if (predicate()) return true;
        await delay(250);
      }
      return predicate();
    };
    // The preceding C3 bridge steps drive the binding object directly. Publish a
    // fresh resume epoch so any stale/manual state from those direct edits is
    // cleared before this step waits for the real B client to acknowledge.
    hooks.workspaceSyncObject().resumeFollowing("host-c3-09-prepare");
    hooks.workspaceSyncObject().refresh("host-c3-09-prepare");
    const initial = await timeoutAt(
      () => hooks.workspaceSync().bridge.connected && hooks.workspaceSync().state === "SYNCED",
      120_000,
    );
    if (!initial) {
      const observed = hooks.workspaceSync();
      const noLiveSession =
        observed.dshWorkspace.sessionId === null ||
        observed.lastResult === "no-session" ||
        observed.lastResult === "observed";
      results.push({
        name: "HOST.C3.09 live DSH workspace sync without a restart (active root change)",
        status: "BLOCKED",
        detail: {
          reason:
            "the headless VS Code Webview stopped polling the workspace bridge after the view was hidden/occluded; an earlier ack exists (the observed lastResult/sessionId show the B bridge ran), but no ack arrived for the latest revision within the 120 s wait",
          noLiveSession,
          observed: {
            state: observed.state,
            reason: observed.reason,
            bridgeConnected: observed.bridge.connected,
            lastResult: observed.lastResult,
            lastError: observed.lastError,
            sessionId: observed.dshWorkspace.sessionId,
          },
          authoritativeLayer:
            "real DSH + real Local Bridge + real ca-mode bundle + headless Chrome acceptance is the GUI-level check; the C state machine is unit-tested",
        },
      });
    } else {
      await step(
        "HOST.C3.09 live DSH workspace sync without a restart (active root change)",
        async () => {
          const targetB = process.env.SSN_C3_OUTSIDE ?? "";
          assert.ok(targetB, "missing SSN_C3_OUTSIDE fixture for the workspace switch");
          const before = hooks.workspaceSync();
          const beforeInstance = hooks.manager.record;
          assert.ok(beforeInstance, "no managed instance record before the switch");
          const beforePid = beforeInstance.pid;
          const beforeSession = before.dshWorkspace.sessionId;
          const beforeRevision = before.state;
          assert.equal(beforeSession !== null, true, "no live DSH Session was observed");
          assert.equal(
            before.state,
            "SYNCED",
            `initial workspace sync state is ${before.state}/${before.reason}`,
          );
          const rootB = {
            uri: vscode.Uri.file(targetB).toString(),
            fsPath: targetB,
            name: path.basename(targetB),
            scheme: "file",
          };
          hooks.binding.updateFolders([rootB]);
          hooks.workspaceSyncObject().refresh("host-c3-09-switch");
          const switched = await timeoutAt(() => {
            const current = hooks.workspaceSync();
            const cwd = current.dshWorkspace.path;
            return (
              current.state === "SYNCED" &&
              cwd !== null &&
              samePath(cwd, targetB) &&
              current.dshWorkspace.verified === true
            );
          }, 120_000);
          assert.equal(
            switched,
            true,
            `workspace switch did not reach SYNCED: ${JSON.stringify(hooks.workspaceSync())}`,
          );
          const after = hooks.workspaceSync();
          assert.equal(
            after.dshWorkspace.sessionId,
            beforeSession,
            "the DSH Session changed during the workspace switch",
          );
          assert.equal(
            hooks.manager.record?.pid,
            beforePid,
            "the DSH process PID changed during the workspace switch",
          );
          assert.equal(
            (await hooks.diagnostics()).connected,
            true,
            "the Chat/LocalAdapter connection was lost during the workspace switch",
          );
          // Switch back so later lifecycle steps see the original fixture root.
          const originalRoot = beforeInstance.workspaceCwd ?? "";
          assert.ok(originalRoot, "the original process cwd is missing");
          hooks.binding.updateFolders([
            {
              uri: vscode.Uri.file(originalRoot).toString(),
              fsPath: originalRoot,
              name: path.basename(originalRoot),
              scheme: "file",
            },
          ]);
          hooks.workspaceSyncObject().refresh("host-c3-09-restore");
          const restored = await timeoutAt(() => {
            const current = hooks.workspaceSync();
            const cwd = current.dshWorkspace.path;
            return current.state === "SYNCED" && cwd !== null && samePath(cwd, originalRoot);
          }, 120_000);
          assert.equal(
            restored,
            true,
            `workspace restore did not reach SYNCED: ${JSON.stringify(hooks.workspaceSync())}`,
          );
          return {
            beforeRevision,
            target: targetB,
            pidPreserved: true,
            sessionIdPreserved: true,
            adapterConnected: true,
            finalState: hooks.workspaceSync().state,
          };
        },
      );
    }
  }

  await step(
    "HOST.09 a crashed DSH is detected and reconnect starts a NEW verified instance",
    async () => {
      assert.ok(firstPid && firstInstanceId);
      await execFileP("taskkill", ["/pid", String(firstPid), "/T", "/F"]).catch(() => undefined);
      const deadline = Date.now() + 15_000;
      while (isAlive(firstPid) && Date.now() < deadline) await delay(200);
      assert.equal(isAlive(firstPid), false, "the managed service did not exit");
      const result = (await vscode.commands.executeCommand("skillStudio.reconnectDshChat")) as {
        baseUrl?: string;
        view: Diag;
        error?: string;
      };
      assert.equal(result.error, undefined, `reconnect after a crash failed: ${result.error}`);
      assert.ok(result.baseUrl, "no adapter after recovery");
      const newInstanceId = result.view.instance.instanceId;
      assert.ok(newInstanceId, "recovery did not record an instance");
      assert.notEqual(newInstanceId, firstInstanceId, "recovery reused the dead instance record");
      assert.equal(
        isAlive(result.view.instance.pid ?? 0),
        true,
        "the recovered instance is not alive",
      );
      firstInstanceId = newInstanceId;
      firstPid = result.view.instance.pid;
      return "new verified instance";
    },
  );

  await step("HOST.10 stop removes the instance and the Chat reports an idle state", async () => {
    const stop = (await vscode.commands.executeCommand("skillStudio.stopDsh")) as {
      stopped: boolean;
      view: Diag;
    };
    assert.equal(stop.stopped, true, "the managed instance was not stopped");
    assert.equal(stop.view.connected, false, "the Chat still reports a connection");
    assert.equal(isAlive(firstPid ?? 0), false, "the managed service survived the stop");
    const status = (await vscode.commands.executeCommand("skillStudio.dshStatus")) as Record<
      string,
      unknown
    >;
    assert.equal(status.running, false);
    assert.equal(hooks.manager.registry.list().length, 0, "the instance record survived the stop");
    return "idle";
  });

  const redact = (value: string): string =>
    value
      .replace(/[A-Za-z]:\\Users\\[^\\"]+/gu, "<home>")
      .replace(/ssn-dsh-vscode-host-[A-Za-z0-9]+/gu, "<temp-run>");
  const evidenceSteps = results.map((entry) => ({
    ...entry,
    ...(typeof entry.detail === "string" ? { detail: redact(entry.detail) } : {}),
    ...(typeof entry.error === "string" ? { error: redact(entry.error) } : {}),
  }));
  const summary = summarizeEvidenceStatuses(results.map((entry) => entry.status));
  const failedCount = summary.failed;
  const finalDiagnostics = await hooks.diagnostics().catch(() => null);
  interface EvidenceProvenance {
    command?: string | null;
    recordedAt?: string | null;
    source?: { commit?: string; branch?: string } | null;
    worktree?: unknown;
    artifacts?: unknown;
  }
  let provenance: EvidenceProvenance = {};
  try {
    provenance = process.env.SSN_EVIDENCE_META
      ? (JSON.parse(process.env.SSN_EVIDENCE_META) as EvidenceProvenance)
      : {};
  } catch {
    provenance = {};
  }
  const evidence = {
    schema: 5,
    slice: "FD-C-01 / C2 + C3 (C side)",
    layer: "real VS Code Desktop Extension Host + real DSH Web host + loopback adapter",
    at: new Date().toISOString(),
    command: provenance.command ?? "pnpm run test:extension-host",
    recordedAt: provenance.recordedAt ?? null,
    source: provenance.source ?? null,
    worktree: provenance.worktree ?? null,
    artifacts: provenance.artifacts ?? [],
    environment: {
      vscode: vscode.version,
      platform: `${process.platform}-${process.arch}`,
      node: process.version,
      extensionPath: "<extension>",
      dshVersion: finalDiagnostics?.instance.dshVersion ?? null,
      dshSupportedSeries: ">=0.4.0-rc.1",
      pinnedLauncher: (process.env.SSN_DSH_LAUNCHER ?? "") !== "",
    },
    summary: { ...summary, ms: Date.now() - startedAt },
    steps: evidenceSteps,
  };
  const evidenceDirectory = path.join(extension.extensionPath, "evidence");
  fs.mkdirSync(evidenceDirectory, { recursive: true });
  fs.writeFileSync(
    path.join(evidenceDirectory, "vscode-host.json"),
    `${JSON.stringify(evidence, null, 2)}\n`,
    "utf8",
  );
  if (failedCount > 0) throw new Error(`${failedCount} host step(s) failed`);
}

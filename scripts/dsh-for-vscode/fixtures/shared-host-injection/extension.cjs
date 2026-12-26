/**
 * Test-only Shared DSH Host injection fixture for Issue #32 Phase 1.
 *
 * The fixture activates the real SKILL Studio extension, waits for its initial
 * (non-starting) adoption attempt, then replaces the live manager's lifecycle
 * methods with shared-Host answers. The production Chat view, LocalAdapter,
 * EditorBridge, WorkspaceSync, ThemeSync and LocaleSync remain untouched and
 * still execute the real transport/webview paths.
 *
 * This file is not packaged into the extension and is loaded only by the POC
 * harness through a second --extensionDevelopmentPath argument. The Host
 * cookie comes from a disposable harness config file and is never written to
 * state/evidence/log output.
 */

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const vscode = require("vscode");

const PRODUCT_EXTENSION_ID = "odango-chan.skill-studio-dsh";
const CONFIG_ENV = "SSN_SHARED_HOST_VSCODE_CONFIG";

function readJson(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch {
    return null;
  }
}

function fingerprint(value) {
  return typeof value === "string" && value !== ""
    ? crypto.createHash("sha256").update(value).digest("hex").slice(0, 16)
    : null;
}

function writeJsonAtomic(filePath, value) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const serialized = `${JSON.stringify(value, null, 2)}\n`;
  const temporary = `${filePath}.${process.pid}.tmp`;
  fs.writeFileSync(temporary, serialized, "utf8");
  try {
    fs.renameSync(temporary, filePath);
  } catch {
    // Windows can reject a rename while the harness is reading the destination.
    // The state file is a polling test channel: a direct write is safe because a
    // reader that sees a torn JSON document simply retries on its next poll.
    fs.writeFileSync(filePath, serialized, "utf8");
    try {
      fs.rmSync(temporary, { force: true });
    } catch {
      // best effort cleanup of the temporary file
    }
  }
}

function safeWorkspaceSnapshot(binding) {
  try {
    const snapshot = binding.snapshot();
    return {
      state: snapshot.state,
      rootCount: snapshot.rootCount,
      activeRoot: snapshot.activeRoot ? snapshot.activeRoot.fsPath : null,
    };
  } catch {
    return null;
  }
}

async function activate(context) {
  const configPath = process.env[CONFIG_ENV];
  if (!configPath) return {};
  const config = readJson(configPath);
  if (!config?.host || !config.window?.stateFile) {
    throw new Error("shared-host fixture config is missing or invalid");
  }
  const stateFile = config.window.stateFile;
  const events = [];
  let lastControlId = null;
  const startedAt = Date.now();
  const pushEvent = (event, detail) => {
    events.push({
      at: new Date().toISOString(),
      elapsedMs: Date.now() - startedAt,
      event,
      ...(detail === undefined ? {} : { detail }),
    });
    if (events.length > 100) events.shift();
  };

  let product;
  let hooks;
  let manager;
  let view;
  let patchSummary = null;
  let fatalError = null;
  try {
    product = vscode.extensions.getExtension(PRODUCT_EXTENSION_ID);
    if (!product) throw new Error(`product extension ${PRODUCT_EXTENSION_ID} was not discovered`);
    const exports = await product.activate();
    hooks = exports?.__testHooks;
    if (!hooks?.manager || !hooks.view) {
      throw new Error("product extension did not expose the expected test hooks");
    }
    manager = hooks.manager;
    view = hooks.view;
    await hooks.activationAdoption;
    if (manager.record !== null || manager.ownsHost || view.adapter !== null) {
      throw new Error(
        "product extension had already started/connected a Host before the shared-host injection",
      );
    }
    pushEvent("product-activated-and-inert");

    const previousState = readJson(stateFile) || {};
    const previousManager = previousState.manager || {};
    const host = config.host;
    const record = {
      schema: 1,
      instanceId: host.instanceId,
      pid: host.servicePid ?? host.wrapperPid ?? 0,
      processCreationTime: null,
      executablePath: null,
      serviceCommandLine: null,
      instanceDirectory: host.instanceDirectory ?? null,
      service: null,
      authority: host.authority,
      port: host.port,
      launcherPid: host.wrapperPid ?? null,
      launcher: "shared-host-poc",
      commandFingerprint: "shared-host-poc",
      dshHome: host.dshHome,
      profile: host.profile,
      activeSessionId:
        typeof previousManager.activeSessionId === "string" &&
        previousManager.activeSessionId !== ""
          ? previousManager.activeSessionId
          : typeof config.window.bootstrapSessionId === "string" &&
              config.window.bootstrapSessionId !== ""
            ? config.window.bootstrapSessionId
            : null,
      adapterPort:
        Number.isInteger(previousManager.adapterPort) && previousManager.adapterPort > 0
          ? previousManager.adapterPort
          : undefined,
      windowId: config.window.id,
      workspaceCwd: host.workspaceCwd ?? null,
      workspaceCwdSource: "shared-host-poc",
      startedAt: new Date(startedAt).toISOString(),
      heartbeatAt: new Date().toISOString(),
      state: "running",
      cleanupReason: null,
      stopRequestedAt: null,
      stopRequestedReason: null,
      lastStopAttempt: null,
      dshVersion: host.dshVersion,
      extensionVersion: String(context.extension?.packageJson?.version ?? "0.0.0"),
      workspaceKey: "shared-host-poc",
      workspaceFolders: (vscode.workspace.workspaceFolders ?? []).map((folder) =>
        folder.uri.toString(),
      ),
      windowProcessId: process.pid,
    };

    const hostInfo = {
      instanceId: host.instanceId,
      authority: host.authority,
      port: host.port,
      started: false,
    };

    manager.record = record;
    manager.hostInfo = hostInfo;
    manager.ownsHost = false;
    manager.plugins = Array.isArray(host.plugins) ? host.plugins : [];
    manager.dshVersion = host.dshVersion ?? null;
    manager.initialize = async () => {};
    manager.adopt = async () => ({
      status: "adopted",
      instanceId: host.instanceId,
    });
    manager.ensureInstance = async () => hostInfo;
    manager.getRecentlyAuthenticatedInstance = () => null;
    manager.authenticate = async () => ({
      port: host.port,
      authority: host.authority,
      cookie: host.cookie,
      source: "launch-token",
    });
    manager.touchRecord = async (patch) => {
      if (manager.record === null) return null;
      manager.record = { ...manager.record, ...patch };
      return manager.record;
    };
    manager.stop = async () => ({
      instanceId: host.instanceId,
      pid: record.pid || null,
      action: "leave",
      status: "unknown",
      reason: "shared-host-not-owned",
      killed: false,
      cleaned: false,
      exitConfirmed: false,
      killExitCode: null,
    });
    manager.dispose = async () => {};
    manager.browserUrl = () => `http://${host.authority}/`;
    manager.status = () => ({
      ownsHost: false,
      instanceId: host.instanceId,
      pid: record.pid || null,
      authority: host.authority,
      port: host.port,
      state: "running",
      dshHome: host.dshHome,
      dshVersion: host.dshVersion ?? null,
      running: true,
      lastError: null,
      workspaceCwd: record.workspaceCwd ?? null,
      workspaceCwdSource: "shared-host-poc",
    });
    manager.workspaceStatus = () => {
      const folders = vscode.workspace.workspaceFolders ?? [];
      const activeRoot = folders.length === 1 ? folders[0].uri.fsPath : null;
      return {
        activeRoot,
        activeRootState: activeRoot ? "ACTIVE_ROOT_VALID" : "UNBOUND",
        activeRootError: null,
        cwd: activeRoot,
        cwdSource: activeRoot ? "shared-host-poc" : null,
        processCwdDiffers: false,
      };
    };
    manager.workspaceProcessCwdDiffers = () => false;
    manager.pluginStatuses = async () => manager.plugins;
    manager.installBPlugins = async () => ({
      statuses: manager.plugins,
      chatUsable: true,
      summary: "shared-host fixture: plugins are managed by the shared Host harness",
      restartRequired: false,
    });
    manager.managePlugin = async (pluginId) => ({
      status: {
        id: pluginId,
        packageName: pluginId,
        displayName: pluginId,
        state: "unsupported",
        installed: false,
        bundleSelected: false,
        dependencySpec: null,
        loaderRowPresent: null,
        loadedInBoot: null,
        lastOperation: "shared-host-fixture",
        error: "plugin management is not exposed by the test-only shared-host fixture",
        reason: "shared-host-fixture",
      },
      restartRequired: false,
    });
    manager.diagnostics = async () => ({
      ownsHost: false,
      instanceId: host.instanceId,
      pid: record.pid || null,
      authority: host.authority,
      port: host.port,
      state: "running",
      dshHome: host.dshHome,
      dshVersion: host.dshVersion ?? null,
      running: true,
      lastError: null,
      workspaceCwd: record.workspaceCwd ?? null,
      workspaceCwdSource: "shared-host-poc",
      platform: `${process.platform}-${process.arch}`,
      extensionVersion: record.extensionVersion,
      workspaceKey: record.workspaceKey,
      windowId: config.window.id,
      windowSessionId: vscode.env.sessionId,
      windowIdentitySource: "shared-host-fixture",
      workspace: manager.workspaceStatus(),
      dshCompatibility: {
        ok: true,
        series: host.dshVersion ?? null,
        source: "shared-host-fixture",
      },
      host: { authority: host.authority, port: host.port },
      instance: {
        instanceId: host.instanceId,
        owner: "shared-host-poc",
        pid: record.pid || null,
        port: host.port,
        authority: host.authority,
        workspaceCwd: record.workspaceCwd ?? null,
        activeSessionId: record.activeSessionId ?? null,
        state: "running",
        dshHome: host.dshHome,
        profile: host.profile,
        dshVersion: host.dshVersion ?? null,
        extensionVersion: record.extensionVersion,
      },
      registry: [],
      registryCorruptions: [],
      plugins: manager.plugins,
    });

    patchSummary = {
      sameHostInstanceId: host.instanceId,
      ownsHost: false,
      injectedAt: new Date().toISOString(),
      initialManagerWasInert: true,
    };
    pushEvent("shared-host-injected", { instanceId: host.instanceId, port: host.port });

    const snapshot = () => {
      const currentRecord = manager.record || record;
      const workspaceSync =
        typeof hooks.workspaceSync === "function" ? hooks.workspaceSync() : null;
      const workspaceSyncOwner =
        typeof hooks.workspaceSyncObject === "function" ? hooks.workspaceSyncObject() : null;
      const themeSync = typeof hooks.themeSync === "function" ? hooks.themeSync() : null;
      return {
        schema: 1,
        windowId: config.window.id,
        label: config.window.label ?? config.window.id,
        extensionHostPid: process.pid,
        extensionHostStartedAt: new Date(startedAt).toISOString(),
        vscodeVersion: vscode.version,
        workspace: (vscode.workspace.workspaceFolders ?? []).map((folder) => folder.uri.fsPath),
        injected: true,
        injectedAt: patchSummary.injectedAt,
        host: {
          instanceId: host.instanceId,
          authority: host.authority,
          port: host.port,
          servicePid: host.servicePid ?? null,
          wrapperPid: host.wrapperPid ?? null,
          dshHome: host.dshHome,
          dshVersion: host.dshVersion ?? null,
          profile: host.profile,
        },
        manager: {
          ownsHost: manager.ownsHost,
          instanceId: currentRecord.instanceId,
          activeSessionId: currentRecord.activeSessionId ?? null,
          adapterPort: currentRecord.adapterPort ?? null,
          workspaceCwd: currentRecord.workspaceCwd ?? null,
          dshVersion: manager.dshVersion,
        },
        view: {
          resolved: Boolean(view.webview),
          visible: Boolean(view.visible),
          rendered: Boolean(view.rendered),
          frameLoaded: Boolean(view.frameLoaded),
          connected: Boolean(view.adapter) && Boolean(view.hostInfo),
          adapterPort: view.adapter ? view.adapter.port : null,
          adapterOrigin: view.adapter ? view.adapter.origin : null,
          adapterPrefixFingerprint: fingerprint(view.adapter ? view.adapter.prefix : null),
          hostAuthority: view.hostInfo ? view.hostInfo.authority : null,
          htmlAssigned: Boolean(view.htmlAssigned),
          renderError: view.renderError ?? null,
          lastError: view.lastError ?? null,
        },
        workspaceSync: workspaceSync
          ? {
              state: workspaceSync.state,
              targetPath: workspaceSync.targetPath,
              bridgeConnected: workspaceSync.bridge.connected,
              dshPath: workspaceSync.dshWorkspace.path,
              dshSessionId: workspaceSync.dshWorkspace.sessionId,
              sessionVerified: workspaceSync.dshWorkspace.verified,
              lastResult: workspaceSync.lastResult,
              lastError: workspaceSync.lastError,
              lastSyncAt: workspaceSync.lastSyncAt,
              revision: workspaceSync.revision,
              bridgeGeneration: workspaceSyncOwner?.bridgeGeneration ?? null,
              manual: workspaceSync.manual,
            }
          : null,
        themeSync: themeSync
          ? {
              status: themeSync.status,
              enabled: themeSync.enabled,
              bridgeConnected: themeSync.bridgeConnected,
              revision: themeSync.revision,
              themeKind: themeSync.themeKind,
              lastAck: themeSync.lastAck,
            }
          : null,
        workspaceBinding: safeWorkspaceSnapshot(hooks.binding),
        bridgeContext: typeof hooks.bridgeContext === "function" ? hooks.bridgeContext() : null,
        bridgeLastResult: view.lastBridgeResult ?? null,
        activeEditorPath: vscode.window.activeTextEditor?.document.uri.fsPath ?? null,
        events: events.slice(-100),
        error: fatalError,
      };
    };

    const flush = () => {
      try {
        writeJsonAtomic(stateFile, snapshot());
      } catch (error) {
        fatalError = `state write failed: ${String(error)}`;
      }
    };
    const interval = setInterval(flush, 250);
    const controlInterval = config.window.controlFile
      ? setInterval(() => {
          const control = readJson(config.window.controlFile);
          if (!control || control.id === lastControlId) return;
          lastControlId = control.id;
          if (control.action === "dispose-adapter") {
            const beforePort = view?.adapter?.port ?? null;
            try {
              view?.adapter?.dispose?.();
              pushEvent("test-disposed-adapter", { beforePort, disposed: true });
            } catch (error) {
              pushEvent("test-disposed-adapter", {
                beforePort,
                error: error instanceof Error ? error.message : String(error),
              });
            }
            flush();
          }
        }, 200)
      : null;
    context.subscriptions.push({
      dispose: () => {
        clearInterval(interval);
        if (controlInterval !== null) clearInterval(controlInterval);
        flush();
        pushEvent("fixture-disposed");
        flush();
      },
    });
    flush();
    return { injected: true, windowId: config.window.id, stateFile };
  } catch (error) {
    fatalError = error instanceof Error ? error.message : String(error);
    pushEvent("fixture-failed", { error: fatalError });
    try {
      writeJsonAtomic(stateFile, {
        schema: 1,
        windowId: config.window?.id ?? null,
        extensionHostPid: process.pid,
        injected: false,
        error: fatalError,
        events,
      });
    } catch {
      // best effort; activation will surface the original error below
    }
    throw error;
  }
}

function deactivate() {}

module.exports = { activate, deactivate };

/**
 * SKILL Studio for VS Code: extension entry point (C1 + C2 slices).
 *
 * Wiring:
 *  - one identity-verified managed DSH instance per VS Code window (`instance/`);
 *  - the real DSH Chat in the Secondary Side Bar, framed through an authenticated
 *    loopback adapter (`chat/` + `transport/`);
 *  - commands for open / reconnect / restart / stop / diagnostics.
 *
 * The Chat must always show the real DSH Web UI; nothing here implements a chat
 * renderer or an agent loop.
 */

import * as vscode from "vscode";
import { DshChatView } from "./chat/chat-view.js";
import type { ChatVisibilityPreference } from "./chat/startup-visibility.js";
import {
  chatVisibilityKey,
  hiddenForWorkspace,
  shouldRevealChatOnStartup,
} from "./chat/startup-visibility.js";
import type { DshHostManager } from "./instance/host-manager.js";
import type { ManagedPluginAction } from "./instance/manager.js";
import { DshInstanceManager } from "./instance/manager.js";
import type { WindowIdentity } from "./instance/window-identity.js";
import { deriveWindowIdentity } from "./instance/window-identity.js";
import { LocaleSync } from "./locale/sync.js";
import type { PluginResourceMode } from "./plugins/bundled-plugin-path.js";
import { resolveBundledPluginPath } from "./plugins/bundled-plugin-path.js";
import type { PluginDefinition } from "./plugins/plugin-manager.js";
import { SharedHostClient } from "./shared-host/client.js";
import { SharedHostWindowManager } from "./shared-host/window-manager.js";
import { THEME_METRICS_REQUEST } from "./theme/protocol.js";
import { ThemeSync } from "./theme/sync.js";
import type { AuthenticatedHost } from "./transport/dsh-auth.js";
import { authenticateWithLaunchUrl } from "./transport/dsh-auth.js";
import { WorkspaceSync } from "./workspace/sync.js";
import type { WorkspaceRoot } from "./workspace/workspace-binding.js";
import { WorkspaceBinding } from "./workspace/workspace-binding.js";

/** Output channel name; all structured lifecycle events go here. */
const OUTPUT_CHANNEL = "SKILL Studio DSH";
let activeShutdown: (() => Promise<void>) | null = null;

/** Keys whose values must never reach the log. */
const REDACTED_KEY = /token|cookie|secret|credential|authorization|password|apikey/iu;
/** A launch URL query token (never logged, never shown). */
const URL_TOKEN = /([?&](?:token|__adapter)=)[^&\s"']+/giu;

function redactString(value: string): string {
  return value.replace(URL_TOKEN, "$1<redacted>");
}

/** Build the structured logger backed by the output channel. */
function createLogger(
  output: vscode.OutputChannel,
): (event: string, data?: Record<string, unknown>) => void {
  return (event, data) => {
    const stamp = new Date().toISOString();
    if (data === undefined) {
      output.appendLine(`${stamp} ${event}`);
      return;
    }
    const safe: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(data)) {
      if (REDACTED_KEY.test(key)) {
        safe[key] = "<redacted>";
        continue;
      }
      safe[key] = typeof value === "string" ? redactString(value) : value;
    }
    output.appendLine(`${stamp} ${event} ${JSON.stringify(safe)}`);
  };
}

function workspaceFolderFacts(): { folders: string[]; fsPaths: string[] } {
  const folders = vscode.workspace.workspaceFolders ?? [];
  return {
    folders: folders.map((folder) => folder.uri.toString()),
    fsPaths: folders
      .filter((folder) => folder.uri.scheme === "file")
      .map((folder) => folder.uri.fsPath),
  };
}

/** Map VS Code workspace folders to the binding's plain-root facts. */
function workspaceRoots(): WorkspaceRoot[] {
  return (vscode.workspace.workspaceFolders ?? []).map((folder) => ({
    uri: folder.uri.toString(),
    fsPath: folder.uri.fsPath,
    name: folder.name,
    scheme: folder.uri.scheme,
  }));
}

/**
 * fsPath of the bound active workspace root, or null when the binding has none.
 *
 * A multi-root window before an explicit selection answers null
 * (`UNBOUND_MULTI_ROOT`): the DSH cwd must then be the managed neutral directory,
 * never `workspaceFolders[0]` and never the user's home directory.
 */
function activeWorkspaceRoot(binding: WorkspaceBinding): string | null {
  const snapshot = binding.snapshot();
  return snapshot.activeRoot !== null && snapshot.activeRoot.scheme === "file"
    ? snapshot.activeRoot.fsPath
    : null;
}

/** The contributed `skillStudio.dshChat` settings, read live at call time. */
function dshChatConfig(): vscode.WorkspaceConfiguration {
  return vscode.workspace.getConfiguration("skillStudio.dshChat");
}

/** VS Code Extension Mode -> the plugin resource resolution rule. */
function pluginResourceMode(context: vscode.ExtensionContext): PluginResourceMode {
  return context.extensionMode === vscode.ExtensionMode.Development ? "development" : "production";
}

/** The two B plugins the controlled DSH profile manages (C4). */
function bPluginDefinitions(extensionPath: string, mode: PluginResourceMode): PluginDefinition[] {
  return [
    {
      id: "dsh-theme",
      packageName: "@skill-studio-next/dsh-theme",
      displayName: "SKILL Studio Theme",
      sourcePath: resolveBundledPluginPath(extensionPath, "dsh-theme", mode),
      entryId: "skill-studio-theme",
    },
    {
      id: "ca-mode",
      packageName: "@skill-studio-next/ca-mode",
      displayName: "CA Mode",
      sourcePath: resolveBundledPluginPath(extensionPath, "ca-mode", mode),
      entryId: "skill-studio-ca-mode",
    },
  ];
}

export function createManager(
  context: vscode.ExtensionContext,
  log: (event: string, data?: Record<string, unknown>) => void,
  getActiveWorkspaceRoot: () => string | null = () => null,
  windowIdentity: WindowIdentity = deriveWindowIdentity({
    logUriPath: context.logUri?.fsPath ?? null,
    sessionId: vscode.env.sessionId,
    ipcHook: process.env.VSCODE_IPC_HOOK ?? null,
    mainPid: process.env.VSCODE_PID ?? null,
  }),
): DshInstanceManager {
  const folders = workspaceFolderFacts();
  const pluginMode = pluginResourceMode(context);
  return new DshInstanceManager({
    extensionPath: context.extensionPath,
    globalStoragePath: context.globalStorageUri.fsPath,
    windowId: windowIdentity.id,
    windowSessionId: windowIdentity.sessionId,
    windowIdentitySource: windowIdentity.source,
    legacyWindowId: windowIdentity.legacyWindowId ?? undefined,
    windowProcessId: process.pid,
    workspaceFolders: folders.folders,
    getActiveWorkspaceRoot,
    extensionVersion: String(context.extension.packageJSON.version ?? "0.0.0"),
    secretStore: {
      get: async (key) => context.secrets.get(key),
      store: async (key, value) => {
        await context.secrets.store(key, value);
      },
      delete: async (key) => {
        await context.secrets.delete(key);
      },
    },
    log,
    // The contributed settings must actually reach the manager (the earlier wiring
    // omitted them, so autoStartCommand / autoStartTimeoutMs / stopOnExit were dead).
    getAutoStartCommand: () => {
      const value = dshChatConfig().get("autoStartCommand", "");
      return typeof value === "string" ? value : "";
    },
    getAutoStartTimeoutMs: () => {
      const value = Number(dshChatConfig().get("autoStartTimeoutMs", 45_000));
      return Number.isFinite(value) && value > 0 ? value : 45_000;
    },
    getStopOnExit: () => {
      const value = dshChatConfig().get<boolean>("stopOnExit", true);
      return value !== false;
    },
    // DSH-native Session Cookie bootstrap for the real Web UI; no Studio-owned auth system.
    redeemLaunchToken: async (launchUrl) => authenticateWithLaunchUrl(launchUrl),
    // C4: only the independent B plugins shipped/side-loaded with this extension.
    pluginDefinitions: bPluginDefinitions(context.extensionPath, pluginMode),
    pluginSourceMode: pluginMode,
  });
}

/** Extension activation. */
export async function activate(context: vscode.ExtensionContext): Promise<Record<string, unknown>> {
  const output = vscode.window.createOutputChannel(OUTPUT_CHANNEL);
  context.subscriptions.push(output);
  const log = createLogger(output);
  const windowIdentity = deriveWindowIdentity({
    logUriPath: context.logUri?.fsPath ?? null,
    sessionId: vscode.env.sessionId,
    ipcHook: process.env.VSCODE_IPC_HOOK ?? null,
    mainPid: process.env.VSCODE_PID ?? null,
  });
  log("extension.activate", {
    extensionVersion: context.extension.packageJSON.version,
    vscodeVersion: vscode.version,
    platform: `${process.platform}-${process.arch}`,
    sessionId: vscode.env.sessionId,
    windowId: windowIdentity.id,
    windowIdentitySource: windowIdentity.source,
    windowLogSession: windowIdentity.logSession,
    windowLogWindow: windowIdentity.logWindow,
    windowMainPid: windowIdentity.mainPid,
    windowIdentityReloadStable: windowIdentity.reloadStable,
  });
  if (windowIdentity.source !== "vscode-log-uri") {
    log("extension.window-identity.fallback", {
      reason:
        windowIdentity.logSession !== null
          ? "main-process-run-marker-unavailable"
          : "window-log-path-unavailable",
      source: windowIdentity.source,
    });
  }

  const binding = new WorkspaceBinding({
    folders: workspaceRoots(),
    log: (event, data) => log(event, data),
  });
  const sharedHostEnabled = dshChatConfig().get<boolean>("sharedHostEnabled", false) === true;
  let manager: DshHostManager;
  if (sharedHostEnabled) {
    const pluginMode = pluginResourceMode(context);
    const client = new SharedHostClient({
      extensionPath: context.extensionPath,
      globalStoragePath: context.globalStorageUri.fsPath,
      extensionVersion: String(context.extension.packageJSON.version ?? "0.0.0"),
      pluginDefinitions: bPluginDefinitions(context.extensionPath, pluginMode),
      pluginSourceMode: pluginMode,
      autoStartCommand: (() => {
        const value = dshChatConfig().get("autoStartCommand", "");
        return typeof value === "string" ? value : "";
      })(),
      autoStartTimeoutMs: (() => {
        const value = Number(dshChatConfig().get("autoStartTimeoutMs", 45_000));
        return Number.isFinite(value) && value > 0 ? value : 45_000;
      })(),
      windowId: windowIdentity.id,
      windowProcessId: process.pid,
      log,
    });
    manager = new SharedHostWindowManager({
      globalStoragePath: context.globalStorageUri.fsPath,
      windowId: windowIdentity.id,
      windowSessionId: windowIdentity.sessionId,
      windowIdentitySource: windowIdentity.source,
      windowProcessId: process.pid,
      workspaceFolders: workspaceFolderFacts().folders,
      getActiveWorkspaceRoot: () => activeWorkspaceRoot(binding),
      extensionVersion: String(context.extension.packageJSON.version ?? "0.0.0"),
      client,
      log,
    });
    log("extension.shared-host.enabled", {
      protocol: "shared-host-v1",
      windowId: windowIdentity.id,
      supervisorScript: "supervisor.js",
    });
  } else {
    // The default/rollback path follows the binding's active root as the real
    // per-window DSH process cwd.
    manager = createManager(context, log, () => activeWorkspaceRoot(binding), windowIdentity);
  }
  // C3: the dynamic workspace channel. It never restarts the instance; it
  // serves the binding's current revision through the existing Local Bridge.
  const workspaceSync = new WorkspaceSync({
    binding,
    log: (event, data) => log(event, data),
  });
  // C ThemeSync: one instance per Extension Host (per VS Code window). It owns
  // only VS Code facts and the ack bookkeeping; B owns every DSH token/rule.
  const themeSync = new ThemeSync({
    getThemeKind: () => vscode.window.activeColorTheme.kind,
    getConfiguration: (section) => vscode.workspace.getConfiguration(section),
    getInstanceId: () => manager.record?.instanceId ?? null,
    log: (event, data) => log(event, data),
  });
  // C locale channel: the VS Code display language is a per-window fact. It is
  // read when the Extension Host activates (a language change reloads VS Code),
  // then served through the existing Local Bridge. No DSH restart or iframe
  // rebuild follows from a language change.
  const localeSync = new LocaleSync({
    getVsCodeLanguage: () => vscode.env.language,
    getInstanceId: () => manager.record?.instanceId ?? null,
    log: (event, data) => log(event, data),
  });
  let bindingEventCount = 0;
  context.subscriptions.push(
    vscode.workspace.onDidChangeWorkspaceFolders((event) => {
      // The callback may run before `workspace.workspaceFolders` reflects the new
      // list, so compose the new set from the event payload instead of re-reading it.
      const next = new Map<string, WorkspaceRoot>();
      for (const root of workspaceRoots()) next.set(root.uri, root);
      for (const folder of event.removed) next.delete(folder.uri.toString());
      for (const folder of event.added) {
        next.set(folder.uri.toString(), {
          uri: folder.uri.toString(),
          fsPath: folder.uri.fsPath,
          name: folder.name,
          scheme: folder.uri.scheme,
        });
      }
      const previousRoot = binding.snapshot().activeRoot?.fsPath ?? null;
      const snapshot = binding.updateFolders([...next.values()]);
      bindingEventCount += 1;
      log("workspaceBinding.folders-changed", { ...snapshot, bindingEventCount });
      void handleWorkspaceBindingChange(
        "folders-changed",
        previousRoot,
        snapshot.activeRoot?.fsPath ?? null,
      );
    }),
  );
  // Activation adoption: an extension-host reload must re-adopt the live instance
  // before the Chat view resolves. This never starts a host.
  const activationStartedAt = Date.now();
  const activationAdoption = manager
    .adopt()
    .then((result) => {
      log("extension.activation-adoption", {
        ...result,
        elapsedMs: Date.now() - activationStartedAt,
      });
      return result;
    })
    .catch((error: unknown) => {
      log("extension.activation-adoption-failed", { error: String(error) });
      return { status: "error", reason: String(error) };
    });

  // A hidden event can be emitted while Open Folder tears down the old window.
  // It belongs to the old workspace, not the destination. Only honor a saved
  // hidden preference when reloading the same workspace in this logical window.
  const visibilityKey = chatVisibilityKey(windowIdentity.id);
  const folderUris = (vscode.workspace.workspaceFolders ?? []).map((folder) =>
    folder.uri.toString(),
  );
  const workspaceKey = vscode.workspace.workspaceFile?.toString() ?? JSON.stringify(folderUris);
  const previousVisibility = context.globalState.get<ChatVisibilityPreference>(visibilityKey);
  const workspaceChanged = previousVisibility?.workspaceKey !== workspaceKey;
  let previouslyHidden = hiddenForWorkspace(previousVisibility, workspaceKey);
  const saveVisibility = (): void => {
    const save = context.globalState.update(visibilityKey, {
      workspaceKey,
      hidden: previouslyHidden,
    });
    void Promise.resolve(save).catch((error: unknown) => {
      log("extension.chat.visibility-save-failed", { error: String(error) });
    });
  };
  // Record the destination even when VS Code has not resolved the DSH view yet.
  if (workspaceChanged) saveVisibility();
  const view = new DshChatView({
    context,
    manager,
    binding,
    log,
    output,
    activationAdoption,
    onVisibilityChanged: (visible) => {
      const hidden = !visible;
      if (previouslyHidden === hidden) return;
      previouslyHidden = hidden;
      saveVisibility();
    },
    authenticate: async (): Promise<AuthenticatedHost | null> => {
      const host = await manager.authenticate();
      return host
        ? {
            port: host.port,
            authority: host.authority,
            cookie: host.cookie,
            source: host.source ?? "launch-token",
          }
        : null;
    },
    getAdapterPort: () =>
      Number(vscode.workspace.getConfiguration("skillStudio.dshChat").get("adapterPort", 0)),
    themeSync,
    workspaceSync,
    localeSync,
  });
  context.subscriptions.push(view.register());
  const requestThemeMetrics = (): void => {
    view.postMessage({ type: THEME_METRICS_REQUEST });
  };
  context.subscriptions.push(
    vscode.window.onDidChangeActiveColorTheme((theme) => {
      themeSync.setThemeKind(theme.kind);
      // The Webview re-resolves its --vscode-* values on the same repaint; ask it
      // to report after that repaint instead of caching colours in the host.
      setTimeout(requestThemeMetrics, 120);
    }),
    vscode.workspace.onDidChangeConfiguration((event) => {
      const affectsTheme =
        event.affectsConfiguration("skillStudio.dshChat.themeSync") ||
        event.affectsConfiguration("skillStudio.dshChat.themeFollowFonts") ||
        event.affectsConfiguration("editor.fontFamily") ||
        event.affectsConfiguration("editor.fontSize") ||
        event.affectsConfiguration("terminal.integrated.fontFamily") ||
        event.affectsConfiguration("terminal.integrated.fontSize") ||
        event.affectsConfiguration("window.zoomLevel");
      if (!affectsTheme) return;
      themeSync.refreshConfiguration();
      requestThemeMetrics();
    }),
    vscode.window.onDidChangeWindowState((state) => {
      if (state.focused) {
        requestThemeMetrics();
        // A workspace root deleted/restored on disk does not emit a workspace
        // folder event; re-check on focus so recovery is observable.
        workspaceSync.refresh("window-focus");
      }
    }),
  );
  let beginShutdown: (() => Promise<void>) | null = null;
  const ensureShutdown = (): Promise<void> => {
    if (beginShutdown !== null) return beginShutdown();
    // The view and sync owners are registered before this point; dispose them
    // before releasing the shared-host lease so the adapter socket closes first.
    view.dispose();
    themeSync.dispose();
    workspaceSync.dispose();
    localeSync.dispose();
    const shutdown = manager.dispose().catch((error: unknown) => {
      log("extension.shutdown-failed", { error: String(error) });
    });
    beginShutdown = () => shutdown;
    activeShutdown = beginShutdown;
    return shutdown;
  };
  // Shutdown: dispose the adapter, then hand the instance to the detached reaper
  // (per-window mode) or release the shared-host lease (shared-host mode).
  context.subscriptions.push({
    dispose: () => {
      void ensureShutdown();
    },
  });
  activeShutdown = () => ensureShutdown();

  // Reveal the Secondary Side Bar container first; focusing the auxiliary bar is
  // required because revealing a container alone leaves the view collapsed when the
  // bar is hidden.
  const revealChat = async (): Promise<void> => {
    try {
      await vscode.commands.executeCommand("workbench.action.focusAuxiliaryBar");
    } catch (error) {
      log("extension.open-chat.auxiliary-bar-failed", { error: String(error) });
    }
    try {
      await vscode.commands.executeCommand("workbench.view.extension.skillStudioDshChat");
    } catch (error) {
      log("extension.open-chat.container-failed", { error: String(error) });
    }
  };

  /**
   * React to a changed binding by serving the new revision through the Local
   * Bridge. Normal workspace switches never restart DSH or reload the Chat.
   */
  async function handleWorkspaceBindingChange(
    reason: string,
    previousRoot: string | null,
    nextRoot: string | null,
  ): Promise<void> {
    const diagnostics = workspaceSync.refresh(reason);
    const root = diagnostics.root;
    if (
      root !== null &&
      (root.state === "ACTIVE_ROOT_INVALID" || root.state === "ACTIVE_ROOT_INACCESSIBLE")
    ) {
      log("extension.workspace.root-unusable", {
        reason,
        state: root.state,
        error: root.reason,
      });
      vscode.window.showWarningMessage(
        `SKILL Studio: the bound DSH workspace root is no longer usable (${root.state}: ${
          root.reason ?? "unknown"
        }). DSH keeps its current workspace; it is not restarted or switched to another root. ` +
          "Restore the folder or select another active root.",
      );
      return;
    }
    if (diagnostics.state === "UNSUPPORTED_WORKSPACE") {
      log("extension.workspace.unsupported", {
        reason,
        state: diagnostics.state,
        detail: diagnostics.reason,
      });
      vscode.window.showWarningMessage(
        `SKILL Studio: this workspace cannot be followed dynamically (${diagnostics.reason}). ` +
          "DSH keeps its current workspace and is not restarted.",
      );
      return;
    }
    if (
      diagnostics.manual &&
      nextRoot !== null &&
      nextRoot !== previousRoot &&
      nextRoot !== diagnostics.dshWorkspace.path
    ) {
      // A DSH-side manual workspace choice is never silently overwritten.
      log("extension.workspace.manual-root-change", { reason });
      const choice = await vscode.window.showInformationMessage(
        "SKILL Studio: the VS Code workspace changed while DSH is on a manually chosen workspace. " +
          "Sync DSH to the current VS Code workspace, or keep the DSH workspace?",
        "Sync to VS Code Workspace",
        "Keep DSH Workspace",
      );
      if (choice === "Sync to VS Code Workspace") {
        workspaceSync.resumeFollowing("workspace-sync-confirmed");
        workspaceSync.refresh("workspace-sync-confirmed");
      }
    }
  }

  context.subscriptions.push(
    vscode.commands.registerCommand("skillStudio.openDshChat", async () => {
      await revealChat();
      const result = await view.connect({ reason: "command-open" });
      return { ...result, view: await view.diagnostics() };
    }),
    vscode.commands.registerCommand("skillStudio.reconnectDshChat", async () => {
      await revealChat();
      return { ...(await view.reconnect()), view: await view.diagnostics() };
    }),
    vscode.commands.registerCommand("skillStudio.restartDsh", async () => {
      await revealChat();
      return { ...(await view.restart()), view: await view.diagnostics() };
    }),
    vscode.commands.registerCommand("skillStudio.startDsh", async () => {
      await revealChat();
      try {
        const result = await view.connect({ reason: "command-start", force: true });
        if (result.error) throw new Error(result.error);
        vscode.window.showInformationMessage(
          `Managed DSH is at ${result.upstream ?? "127.0.0.1"}.`,
        );
        return { ...result, view: await view.diagnostics() };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        log("extension.command.start-failed", { error: message });
        vscode.window.showErrorMessage(`SKILL Studio: could not start DSH: ${message}`);
        throw error;
      }
    }),
    vscode.commands.registerCommand("skillStudio.stopDsh", async () => {
      const result = await view.stopManagedHost();
      if (result.stopped) {
        vscode.window.showInformationMessage(
          "The DSH instance started by SKILL Studio has been stopped.",
        );
      } else if (result.reason === "never-started") {
        vscode.window.showInformationMessage("No managed DSH instance is running for this window.");
      } else {
        // Never report a stop that was not proven: the instance and its record
        // are kept so the user can retry Stop.
        vscode.window.showWarningMessage(
          `SKILL Studio could not confirm that the DSH instance stopped (${result.reason}). ` +
            "The instance, its record and its launch token are kept; use Stop again to retry.",
        );
      }
      return { ...result, view: await view.diagnostics() };
    }),
    vscode.commands.registerCommand("skillStudio.restoreDsh", async () => {
      await revealChat();
      return {
        ...(await view.connect({ reason: "command-restore", force: true })),
        view: await view.diagnostics(),
      };
    }),
    vscode.commands.registerCommand("skillStudio.dshDiagnostics", async () => {
      const diagnostics = await view.diagnostics();
      output.appendLine(JSON.stringify(diagnostics, null, 2));
      output.show(true);
      return diagnostics;
    }),
    vscode.commands.registerCommand("skillStudio.openDshInBrowser", async () => {
      const url = view.browserUrl();
      if (!url) {
        vscode.window.showErrorMessage("SKILL Studio: no managed DSH instance is running.");
        return false;
      }
      await vscode.env.openExternal(vscode.Uri.parse(url));
      return true;
    }),
    vscode.commands.registerCommand("skillStudio.dshStatus", () => manager.status()),
    vscode.commands.registerCommand("skillStudio.dshShowStatus", () => {
      output.appendLine(JSON.stringify(manager.status(), null, 2));
      output.show(true);
      return manager.status();
    }),
    vscode.commands.registerCommand("skillStudio.dshTestManager", () => manager),
    vscode.commands.registerCommand("skillStudio.dshTestView", () => view),
    vscode.commands.registerCommand("skillStudio.workspaceBindingStatus", () => ({
      ...binding.snapshot(),
      workspaceSync: workspaceSync.diagnostics(),
      dsh: manager.workspaceStatus(),
      localBridge: {
        running: view.adapter !== null,
        port: view.adapter?.port ?? null,
        upstream: view.hostInfo?.authority ?? null,
      },
      dshProcess: {
        instanceId: manager.record?.instanceId ?? null,
        pid: manager.record?.pid ?? null,
        state: manager.record?.state ?? null,
        ownsHost: manager.ownsHost,
      },
    })),
    vscode.commands.registerCommand("skillStudio.selectDshActiveRoot", async () => {
      const roots = workspaceRoots();
      if (roots.length === 0) {
        vscode.window.showInformationMessage(
          "SKILL Studio: open a folder to bind the DSH workspace.",
        );
        return binding.snapshot();
      }
      const picked = await vscode.window.showQuickPick(
        roots.map((root) => ({ label: root.name, description: root.fsPath, uri: root.uri })),
        { title: "Select the DSH active workspace root" },
      );
      if (!picked) return binding.snapshot();
      const result = binding.selectActiveRoot(picked.uri);
      if (!result.ok) {
        vscode.window.showWarningMessage(
          `SKILL Studio: workspace root not found (${result.reason}).`,
        );
        return binding.snapshot();
      }
      workspaceSync.resumeFollowing("manual-root-selection");
      workspaceSync.refresh("manual-root-selection");
      return result.snapshot;
    }),
    vscode.commands.registerCommand("skillStudio.restoreDshFollowRoot", async () => {
      const snapshot = binding.restoreFollow();
      workspaceSync.resumeFollowing("restore-follow");
      const diagnostics = workspaceSync.refresh("restore-follow");
      if (snapshot.state === "UNBOUND_MULTI_ROOT") {
        vscode.window.showInformationMessage(
          "SKILL Studio: this multi-root window has no explicit active root. " +
            "Select one with 'Select the DSH Active Workspace Root'; DSH keeps its current workspace meanwhile.",
        );
      }
      return { ...snapshot, workspaceSync: diagnostics };
    }),
    vscode.commands.registerCommand("skillStudio.pluginStatus", () => manager.pluginStatuses()),
    vscode.commands.registerCommand("skillStudio.resumeThemeFollowing", () => {
      const epoch = themeSync.resumeFollowing();
      requestThemeMetrics();
      vscode.window.showInformationMessage(
        "SKILL Studio: the DSH Chat will follow this window's VS Code theme and fonts again.",
      );
      return { resumeEpoch: epoch, status: themeSync.diagnostics() };
    }),
    vscode.commands.registerCommand("skillStudio.themeSyncStatus", async () => {
      const diagnostics = themeSync.diagnostics();
      const report = {
        ...diagnostics,
        // The plugin states explain "no ack": B may be missing, disabled or not
        // loaded in the controlled profile. They are diagnostics, not a control
        // path for ThemeSync.
        plugins: await manager.pluginStatuses(),
      };
      output.appendLine(JSON.stringify(report, null, 2));
      output.show(true);
      return report;
    }),
    vscode.commands.registerCommand("skillStudio.toggleThemeSync", async () => {
      const config = vscode.workspace.getConfiguration("skillStudio.dshChat");
      const next = config.get<boolean>("themeSync", true) === false;
      await config.update("themeSync", next, vscode.ConfigurationTarget.Global);
      themeSync.refreshConfiguration();
      requestThemeMetrics();
      vscode.window.showInformationMessage(
        next
          ? "SKILL Studio: the DSH Chat now follows the VS Code theme and fonts."
          : "SKILL Studio: theme sync is off; the DSH Chat uses its standalone SKILL Studio theme.",
      );
      return { themeSync: next, status: themeSync.diagnostics() };
    }),
    vscode.commands.registerCommand("skillStudio.installBPlugins", async () => {
      const result = await manager.installBPlugins();
      if (result.restartRequired) {
        vscode.window.showInformationMessage(
          "SKILL Studio: B plugin installed into the controlled DSH profile; restart the managed DSH to load it.",
        );
      }
      return result;
    }),
    // The simplest discoverable entry (R4): VS Code native Quick Pick over the two
    // B plugins in THIS window's controlled DSH profile. No separate management page.
    vscode.commands.registerCommand("skillStudio.manageBPlugins", async () => {
      const statuses = await manager.pluginStatuses();
      if (statuses.length === 0) {
        vscode.window.showInformationMessage(
          "SKILL Studio: open DSH Chat first; the managed B plugins live in this window's controlled DSH profile.",
        );
        return statuses;
      }
      const picked = await vscode.window.showQuickPick(
        statuses.map((status) => ({
          label: status.displayName,
          description: status.state,
          detail: `${status.packageName}${status.reason ? ` — ${status.reason}` : ""}`,
          pluginId: status.id,
        })),
        {
          title: "SKILL Studio: Managed DSH Plugins",
          placeHolder: "Choose a plugin to manage in this window's controlled DSH profile",
        },
      );
      if (!picked) return statuses;
      const status = statuses.find((entry) => entry.id === picked.pluginId);
      if (!status) return statuses;
      if (status.state === "PENDING_POC") {
        vscode.window.showInformationMessage(
          `SKILL Studio: ${status.displayName} is not implemented yet (PENDING_POC); nothing was installed.`,
        );
        return statuses;
      }
      const actions: Array<{ label: string; description: string; action: ManagedPluginAction }> =
        [];
      if (status.state === "not-installed" || status.state === "failed") {
        actions.push({
          label: "Install or Repair",
          description: "install the local B plugin bundle into the controlled profile",
          action: "install",
        });
      }
      if (status.installed && status.bundleSelected) {
        actions.push({
          label: "Disable",
          description: "keep it installed but stop loading it",
          action: "disable",
        });
      }
      if (status.installed && !status.bundleSelected) {
        actions.push({
          label: "Enable",
          description: "load it again in the controlled profile",
          action: "enable",
        });
      }
      actions.push(
        {
          label: "Upgrade",
          description: "re-link the local B plugin bundle",
          action: "upgrade",
        },
        {
          label: "Uninstall",
          description: "remove it from the controlled profile",
          action: "uninstall",
        },
      );
      const chosen = await vscode.window.showQuickPick(actions, {
        title: `${status.displayName} (${status.state})`,
        placeHolder: "Choose an action",
      });
      if (!chosen) return statuses;
      const result = await manager.managePlugin(status.id, chosen.action);
      if (result.restartRequired) {
        const choice = await vscode.window.showInformationMessage(
          `SKILL Studio: ${status.displayName} is now ${result.status.state}. Restart the managed DSH to apply it.`,
          "Restart DSH",
          "Later",
        );
        if (choice === "Restart DSH") {
          await revealChat();
          await view.restart();
        }
      } else {
        vscode.window.showInformationMessage(
          `SKILL Studio: ${status.displayName} is now ${result.status.state}.`,
        );
      }
      return await manager.pluginStatuses();
    }),
  );

  // Request the contributed view once, after provider/command registration.
  // Do not await it: resolving the view may itself wait for extension activation.
  // The view paints its shell before connection/adoption and owns the connect path.
  if (
    shouldRevealChatOnStartup({
      enabled: dshChatConfig().get<boolean>("autoReveal", true),
      testHost: context.extensionMode === vscode.ExtensionMode.Test,
      visible: view.visible,
      previouslyHidden,
    })
  ) {
    log("extension.chat.startup-reveal", { windowId: windowIdentity.id, workspaceChanged });
    // Use the same secondary-sidebar/container reveal path as the manual command.
    const reveal = revealChat();
    void Promise.resolve(reveal).catch((error: unknown) => {
      log("extension.chat.startup-reveal-failed", { error: String(error) });
    });
  }

  return {
    manager,
    view,
    binding,
    /** Test hooks consumed by the real Extension Host test suite. */
    __testHooks: {
      manager,
      view,
      binding,
      bindingEventCount: () => bindingEventCount,
      activationAdoption,
      status: () => manager.status(),
      diagnostics: () => view.diagnostics(),
      ensureInstance: () => manager.ensureInstance(),
      adopt: () => manager.adopt(),
      connect: (force?: boolean) => view.connect({ reason: "test", force }),
      stop: (reason?: string) => manager.stop(reason ?? "stop-command"),
      restart: () => view.restart(),
      handleBridgeMessage: (message: unknown) => view.handleMessage(message),
      bridgeContext: () => view.bridgeContext(),
      workspaceStatus: () => manager.workspaceStatus(),
      workspaceProcessCwdDiffers: () => manager.workspaceProcessCwdDiffers(),
      workspaceSync: () => workspaceSync.diagnostics(),
      workspaceSyncObject: () => workspaceSync,
      activeWorkspaceRoot: () => activeWorkspaceRoot(binding),
      plugins: () => manager.pluginStatuses(),
      installBPlugins: () => manager.installBPlugins(),
      themeSync: () => themeSync.diagnostics(),
      managePlugin: (pluginId: string, action: ManagedPluginAction) =>
        manager.managePlugin(pluginId, action),
      simulateShutdown: async () => {
        view.dispose();
        await manager.dispose();
      },
    },
  };
}

/** Extension shutdown: the registered subscription disposes adapter and instance. */
export async function deactivate(): Promise<void> {
  // VS Code awaits this function during normal shutdown: release the shared-host
  // lease here instead of fire-and-forget so the last window can stop its Host.
  if (activeShutdown !== null) await activeShutdown().catch(() => {});
}

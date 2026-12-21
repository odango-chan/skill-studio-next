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
import type { ManagedPluginAction } from "./instance/manager.js";
import { DshInstanceManager } from "./instance/manager.js";
import type { PluginResourceMode } from "./plugins/bundled-plugin-path.js";
import { resolveBundledPluginPath } from "./plugins/bundled-plugin-path.js";
import type { PluginDefinition } from "./plugins/plugin-manager.js";
import { THEME_METRICS_REQUEST } from "./theme/protocol.js";
import { ThemeSync } from "./theme/sync.js";
import type { AuthenticatedHost } from "./transport/dsh-auth.js";
import { authenticateWithLaunchUrl } from "./transport/dsh-auth.js";
import type { WorkspaceRoot } from "./workspace/workspace-binding.js";
import { WorkspaceBinding } from "./workspace/workspace-binding.js";

/** Output channel name; all structured lifecycle events go here. */
const OUTPUT_CHANNEL = "SKILL Studio DSH";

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

/** The two independent B plugins the controlled DSH profile manages (C4). */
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
      sourcePath: null,
      placeholder: true,
    },
  ];
}

export function createManager(
  context: vscode.ExtensionContext,
  log: (event: string, data?: Record<string, unknown>) => void,
  getActiveWorkspaceRoot: () => string | null = () => null,
): DshInstanceManager {
  const folders = workspaceFolderFacts();
  const pluginMode = pluginResourceMode(context);
  return new DshInstanceManager({
    extensionPath: context.extensionPath,
    globalStoragePath: context.globalStorageUri.fsPath,
    windowId: String(vscode.env.sessionId),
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
    isTrusted: () => vscode.workspace.isTrusted,
    // C2: the real DSH launch-token handshake; never writes the token anywhere.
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
  log("extension.activate", {
    extensionVersion: context.extension.packageJSON.version,
    vscodeVersion: vscode.version,
    platform: `${process.platform}-${process.arch}`,
    sessionId: vscode.env.sessionId,
    isTrusted: vscode.workspace.isTrusted,
  });

  const binding = new WorkspaceBinding({
    folders: workspaceRoots(),
    log: (event, data) => log(event, data),
  });
  // The manager follows the binding's active root as the real DSH cwd.
  const manager = createManager(context, log, () => activeWorkspaceRoot(binding));
  // C ThemeSync: one instance per Extension Host (per VS Code window). It owns
  // only VS Code facts and the ack bookkeeping; B owns every DSH token/rule.
  const themeSync = new ThemeSync({
    getThemeKind: () => vscode.window.activeColorTheme.kind,
    getConfiguration: (section) => vscode.workspace.getConfiguration(section),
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
      const snapshot = binding.updateFolders([...next.values()]);
      bindingEventCount += 1;
      log("workspaceBinding.folders-changed", { ...snapshot, bindingEventCount });
      void maybeRestartForWorkspaceRoot("folders-changed");
    }),
  );
  // Activation adoption: an extension-host reload must re-adopt the live instance
  // before the Chat view resolves. This never starts a host.
  const activationAdoption = manager
    .initialize()
    .then(() => manager.adopt())
    .then((result) => {
      log("extension.activation-adoption", { ...result });
      return result;
    })
    .catch((error: unknown) => {
      log("extension.activation-adoption-failed", { error: String(error) });
      return { status: "error", reason: String(error) };
    });

  const view = new DshChatView({
    context,
    manager,
    binding,
    log,
    output,
    activationAdoption,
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
      if (state.focused) requestThemeMetrics();
    }),
  );
  // Shutdown: dispose the adapter, then hand the instance to the detached reaper.
  context.subscriptions.push({
    dispose: () => {
      view.dispose();
      themeSync.dispose();
      void manager.dispose();
    },
  });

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
   * Apply a changed active root to the managed DSH.
   *
   * DSH exposes no dynamic workspace-sync interface, so a changed active root only
   * takes effect when the managed DSH is started in it. Restarting drops the
   * current DSH session, so the user is asked first; otherwise the pending state
   * stays visible as `manager.workspaceStatus().restartRequired`.
   */
  const maybeRestartForWorkspaceRoot = async (reason: string): Promise<void> => {
    const workspace = manager.workspaceStatus();
    if (
      workspace.activeRootState === "ACTIVE_ROOT_INVALID" ||
      workspace.activeRootState === "ACTIVE_ROOT_INACCESSIBLE"
    ) {
      // Never restart into a neutral directory when the bound root disappeared.
      log("extension.workspace.root-unusable", {
        reason,
        state: workspace.activeRootState,
        error: workspace.activeRootError,
      });
      vscode.window.showWarningMessage(
        `SKILL Studio: the bound DSH workspace root is no longer usable (${workspace.activeRootState}: ${
          workspace.activeRootError ?? "unknown"
        }). DSH will not be restarted in a different directory; restore the folder or select another active root.`,
      );
      return;
    }
    if (!workspace.restartRequired) return;
    log("extension.workspace.restart-required", { reason });
    const choice = await vscode.window.showInformationMessage(
      "SKILL Studio: the DSH active workspace root changed. Restart the managed DSH to run it in the new root?",
      "Restart DSH",
      "Later",
    );
    if (choice !== "Restart DSH") return;
    await revealChat();
    await view.restart();
  };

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
      dsh: manager.workspaceStatus(),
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
      await maybeRestartForWorkspaceRoot("manual-selection");
      return result.snapshot;
    }),
    vscode.commands.registerCommand("skillStudio.restoreDshFollowRoot", async () => {
      const snapshot = binding.restoreFollow();
      await maybeRestartForWorkspaceRoot("restore-follow");
      return snapshot;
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
      workspaceRestartRequired: () => manager.workspaceRestartRequired(),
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
  // Kept exported for VS Code; the actual cleanup is the context subscription.
}

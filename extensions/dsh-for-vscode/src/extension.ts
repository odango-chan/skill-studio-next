/**
 * SKILL Studio for VS Code: extension entry point (C1 slice).
 *
 * This activation wires the managed DSH instance lifecycle to VS Code:
 *
 *  - one isolated, identity-verified DSH instance per VS Code window;
 *  - adoption of this window's own instance after an extension-host reload;
 *  - explicit start / stop / restart / diagnostics commands;
 *  - a detached reaper on shutdown so a real window close cleans up while a reload
 *    keeps the session.
 *
 * The Chat Webview and its loopback adapter are the C2 slice; this entry point
 * already exposes the manager they will consume.
 */

import * as vscode from "vscode";
import { DshInstanceManager } from "./instance/manager.js";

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

export function createManager(
  context: vscode.ExtensionContext,
  log: (event: string, data?: Record<string, unknown>) => void,
): DshInstanceManager {
  const configuration = () => vscode.workspace.getConfiguration("skillStudio.dshChat");
  const folders = workspaceFolderFacts();
  return new DshInstanceManager({
    extensionPath: context.extensionPath,
    globalStoragePath: context.globalStorageUri.fsPath,
    windowId: String(vscode.env.sessionId),
    windowProcessId: process.pid,
    workspaceFolders: folders.folders,
    workspaceFsPaths: folders.fsPaths,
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
    getAutoStartCommand: () => String(configuration().get<string>("autoStartCommand", "")),
    getAutoStartTimeoutMs: () => Number(configuration().get<number>("autoStartTimeoutMs", 45_000)),
    getStopOnExit: () => configuration().get<boolean>("stopOnExit", true) !== false,
    isTrusted: () => vscode.workspace.isTrusted,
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

  const manager = createManager(context, log);
  context.subscriptions.push({ dispose: () => void manager.dispose() });

  const showStatus = (): void => {
    const status = manager.status();
    output.appendLine(JSON.stringify(status, null, 2));
    output.show(true);
  };

  context.subscriptions.push(
    vscode.commands.registerCommand("skillStudio.startDsh", async () => {
      try {
        const host = await manager.ensureInstance();
        vscode.window.showInformationMessage(
          `Managed DSH is ${host.started ? "running" : "adopted"} at ${host.authority}.`,
        );
        return host;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        log("extension.command.start-failed", { error: message });
        vscode.window.showErrorMessage(`SKILL Studio: could not start DSH: ${message}`);
        throw error;
      }
    }),
    vscode.commands.registerCommand("skillStudio.stopDsh", async () => {
      const result = await manager.stop("stop-command");
      vscode.window.showInformationMessage(
        result.action === "kill" || result.action === "cleanup"
          ? "The DSH instance started by SKILL Studio has been stopped."
          : `SKILL Studio refused to stop the DSH instance (${result.reason}).`,
      );
      return result;
    }),
    vscode.commands.registerCommand("skillStudio.restartDsh", async () => manager.restart()),
    vscode.commands.registerCommand("skillStudio.restoreDsh", async () => manager.ensureInstance()),
    vscode.commands.registerCommand("skillStudio.dshDiagnostics", async () => {
      const diagnostics = await manager.diagnostics();
      output.appendLine(JSON.stringify(diagnostics, null, 2));
      output.show(true);
      return diagnostics;
    }),
    vscode.commands.registerCommand("skillStudio.openDshInBrowser", async () => {
      const url = manager.browserUrl();
      if (!url) {
        vscode.window.showErrorMessage("SKILL Studio: no managed DSH instance is running.");
        return false;
      }
      await vscode.env.openExternal(vscode.Uri.parse(url));
      return true;
    }),
    vscode.commands.registerCommand("skillStudio.dshStatus", () => manager.status()),
    vscode.commands.registerCommand("skillStudio.dshShowStatus", () => {
      showStatus();
      return manager.status();
    }),
    vscode.commands.registerCommand("skillStudio.dshTestManager", () => manager),
  );

  // Activation adoption: an extension-host reload must re-adopt the live instance
  // before the Chat view resolves, otherwise the reaper would stop a healthy
  // instance and its session. This never starts a host.
  void manager
    .initialize()
    .then(() => manager.adopt())
    .then((result) => log("extension.activation-adoption", { ...result }))
    .catch((error: unknown) =>
      log("extension.activation-adoption-failed", { error: String(error) }),
    );

  return {
    manager,
    /** Test hooks consumed by the real Extension Host test suite. */
    __testHooks: {
      manager,
      status: () => manager.status(),
      diagnostics: () => manager.diagnostics(),
      ensureInstance: () => manager.ensureInstance(),
      adopt: () => manager.adopt(),
      stop: (reason?: string) => manager.stop(reason ?? "stop-command"),
      restart: () => manager.restart(),
      simulateShutdown: () => manager.dispose(),
    },
  };
}

/** Extension shutdown: hand the instance to the reaper instead of stopping it. */
export async function deactivate(): Promise<void> {
  const channel = vscode.window.createOutputChannel(OUTPUT_CHANNEL);
  try {
    channel.appendLine(`${new Date().toISOString()} extension.deactivate`);
  } finally {
    channel.dispose();
  }
  // The manager subscription's dispose already marks dormant and spawns the reaper.
}

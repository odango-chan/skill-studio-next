/**
 * SKILL Package Explorer (A1) activation entry point.
 *
 * A1 is standalone: the manifest declares no dependency on A2, B or C, and both
 * native views render from the local scan service alone.
 */

import type { Disposable, Event } from "vscode";
import * as vscode from "vscode";
import { createExplorerApi } from "./api";
import { COMMAND_IDS, registerExplorerCommands } from "./commands";
import { PackageExplorerService } from "./service";
import { DependenciesTreeProvider, SkillsTreeProvider } from "./tree";
import type { ExplorerApiV1, ExplorerChange } from "./types";

/** Skills view id contributed by this extension. */
export const SKILLS_VIEW_ID = "skillPackageExplorer.skills";

/** Dependencies view id contributed by this extension. */
export const DEPENDENCIES_VIEW_ID = "skillPackageExplorer.dependencies";

/**
 * Activation surface.
 *
 * `apiVersion`, the read-only methods and `onDidChange` are the versioned public
 * API (v1). `__integration` is explicitly *not* part of API v1: it exists only
 * so the real Extension Host acceptance suite can drive the same service
 * instance that the views use.
 */
export interface PackageExplorerExports extends ExplorerApiV1 {
  readonly apiVersion: 1;
  readonly onDidChange: Event<ExplorerChange>;
  readonly __integration: {
    readonly service: PackageExplorerService;
    readonly skillsProvider: SkillsTreeProvider;
    readonly dependenciesProvider: DependenciesTreeProvider;
    readonly channel: vscode.OutputChannel;
    readonly commandIds: typeof COMMAND_IDS;
  };
}

export function activate(context: vscode.ExtensionContext): PackageExplorerExports {
  const channel = vscode.window.createOutputChannel("SKILL Package Explorer");
  const service = new PackageExplorerService();
  const skillsProvider = new SkillsTreeProvider(service);
  const dependenciesProvider = new DependenciesTreeProvider(service);
  const skillsView = vscode.window.createTreeView(SKILLS_VIEW_ID, {
    treeDataProvider: skillsProvider,
    showCollapseAll: true,
  });
  const dependenciesView = vscode.window.createTreeView(DEPENDENCIES_VIEW_ID, {
    treeDataProvider: dependenciesProvider,
    showCollapseAll: true,
  });
  const api = createExplorerApi(service);

  const refreshViews = (change: ExplorerChange): void => {
    skillsProvider.refresh();
    dependenciesProvider.refresh();
    void change;
  };

  const disposables: Disposable[] = [
    channel,
    service,
    skillsView,
    dependenciesView,
    skillsProvider,
    dependenciesProvider,
    service.onDidChange(refreshViews),
  ];
  context.subscriptions.push(...disposables);

  registerExplorerCommands(context, { service, api, channel });

  // Populate both views from the current workspace without blocking activation.
  void service.refreshAll();

  return {
    ...api,
    apiVersion: 1 as const,
    __integration: {
      service,
      skillsProvider,
      dependenciesProvider,
      channel,
      commandIds: COMMAND_IDS,
    },
  };
}

export function deactivate(): void {
  // Every watcher, timer, tree view, output channel and event emitter is owned
  // by `context.subscriptions` and is disposed by VS Code on deactivation.
}

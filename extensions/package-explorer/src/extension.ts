/**
 * SKILL Package Explorer (A1) activation entry point.
 *
 * A1 is standalone: the manifest declares no dependency on A2, B or C, and both
 * native views render from the local scan service alone.
 */

import type { Disposable } from "vscode";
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
 * Environment gate for the test-only Extension Host seam.
 *
 * Production activation returns only the versioned API v1 object; the
 * integration object (service, providers, channel, command ids) is attached
 * only when the real Extension Host acceptance runner explicitly opts in.
 */
export const TEST_SEAM_ENV = "SKILL_PACKAGE_EXPLORER_TEST_SEAM";

/** Test-only seam consumed by the real Extension Host acceptance suite. */
interface PackageExplorerIntegrationSeam {
  readonly service: PackageExplorerService;
  readonly skillsProvider: SkillsTreeProvider;
  readonly dependenciesProvider: DependenciesTreeProvider;
  readonly channel: vscode.OutputChannel;
  readonly commandIds: typeof COMMAND_IDS;
}

/** Activation surface: the versioned public API v1 only. */
export type PackageExplorerExports = ExplorerApiV1;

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

  if (process.env[TEST_SEAM_ENV] === "1") {
    const integration: PackageExplorerIntegrationSeam = {
      service,
      skillsProvider,
      dependenciesProvider,
      channel,
      commandIds: COMMAND_IDS,
    };
    return { ...api, __integration: integration } as PackageExplorerExports & {
      readonly __integration: PackageExplorerIntegrationSeam;
    };
  }
  return api;
}

export function deactivate(): void {
  // Every watcher, timer, tree view, output channel and event emitter is owned
  // by `context.subscriptions` and is disposed by VS Code on deactivation.
}

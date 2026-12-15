/**
 * Folder-scoped configuration selection for the Package Explorer.
 *
 * This module is deliberately free of `vscode` so the exact slot rules are
 * table-testable. The rules were verified against a real VS Code 1.150.0
 * Extension Host (isolated profiles; see `.agents/tmp/analysis/config-scope-probe.md`):
 *
 * - single folder opened directly (no `.code-workspace`): `.vscode/settings.json`
 *   populates both `workspaceFolderValue` and `workspaceValue`;
 * - multi-root / `.code-workspace`: per-folder `.vscode/settings.json` is
 *   `workspaceFolderValue`, while `.code-workspace` shared `settings` is
 *   `workspaceValue` and must not become every Project's value;
 * - User settings are `globalValue` and are never inherited;
 * - `defaultValue` is never read here; callers apply the contract defaults.
 */

/** The value slots returned by `WorkspaceConfiguration.inspect`. */
export interface InspectedSetting<T> {
  readonly workspaceFolderValue?: T;
  readonly workspaceValue?: T;
  readonly globalValue?: T;
  readonly defaultValue?: T;
}

/**
 * Whether a single `workspaceValue` legitimately belongs to the one Folder.
 * A `.code-workspace` is always treated as shared-workspace scope, even when it
 * contains exactly one folder.
 */
export function workspaceValueIsFolderSetting(
  workspaceFile: unknown,
  folderCount: number,
): boolean {
  return workspaceFile === undefined && folderCount === 1;
}

/**
 * Select the Project-owned value: Folder value first; for a single folder
 * opened directly, the single-folder `workspaceValue` is its Folder setting.
 * Shared workspace values and User-global values are never returned.
 */
export function selectFolderScopedValue<T>(
  inspected: InspectedSetting<T> | undefined,
  directSingleFolder: boolean,
): T | undefined {
  if (inspected === undefined) return undefined;
  if (inspected.workspaceFolderValue !== undefined) return inspected.workspaceFolderValue;
  if (directSingleFolder && inspected.workspaceValue !== undefined) {
    return inspected.workspaceValue;
  }
  return undefined;
}

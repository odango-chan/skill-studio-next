/**
 * Local `file:` Workspace Folder scope (FD-A-01 A1-I1 / D-01, FD-A-02 §3.3).
 *
 * Package Explorer is a local-filesystem, read-only explorer. Only workspace
 * folders whose URI scheme is exactly `file` may be registered, watched,
 * scanned or enumerated. Remote/virtual/untitled folders are ignored instead
 * of being passed to Node's filesystem APIs.
 *
 * This module intentionally has no `vscode` runtime dependency so the same
 * predicate can be unit tested directly and used by both `service.ts` and
 * `api.ts`.
 */

/** Minimal structural shape shared by `vscode.WorkspaceFolder` and test folds. */
export interface WorkspaceFolderScopeLike {
  readonly uri: {
    readonly scheme: string;
  };
}

/** True only for a local `file:` workspace folder. */
export function isLocalFileWorkspaceFolder(folder: WorkspaceFolderScopeLike): boolean {
  return folder.uri.scheme === "file";
}

/** Keep only local `file:` workspace folders, preserving their order. */
export function localFileWorkspaceFolders<T extends WorkspaceFolderScopeLike>(
  folders: readonly T[],
): T[] {
  return folders.filter(isLocalFileWorkspaceFolder);
}

import { describe, expect, it } from "vitest";

import {
  isLocalFileWorkspaceFolder,
  localFileWorkspaceFolders,
} from "../../../extensions/package-explorer/src/workspace-scope";

describe("workspace-scope · local file Workspace Folder boundary", () => {
  it("accepts only file: folders and preserves order while filtering", () => {
    const local = { name: "local", uri: { scheme: "file" } };
    const remote = { name: "remote", uri: { scheme: "vscode-remote" } };
    const folders = [
      local,
      remote,
      { name: "remote-local", uri: { scheme: "file" } },
      { name: "untitled", uri: { scheme: "untitled" } },
      { name: "git", uri: { scheme: "git" } },
    ];

    expect(isLocalFileWorkspaceFolder(local)).toBe(true);
    expect(isLocalFileWorkspaceFolder(remote)).toBe(false);
    expect(localFileWorkspaceFolders(folders).map((folder) => folder.name)).toEqual([
      "local",
      "remote-local",
    ]);
  });

  it("does not extend the boundary to non-file schemes or Home-style folders", () => {
    for (const scheme of ["vscode-remote", "untitled", "git", "vscode-vfs", "file+ssh"]) {
      expect(isLocalFileWorkspaceFolder({ uri: { scheme } }), scheme).toBe(false);
    }
  });
});

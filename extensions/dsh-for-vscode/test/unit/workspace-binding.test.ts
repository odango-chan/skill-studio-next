/**
 * Workspace binding tests (C3 core).
 *
 * These tests encode the Owner decision: no implicit active root, no heuristic
 * MANUAL state, no multi-root auto-pick, and a manual selection survives folder
 * changes while its root still exists. Containment is exercised for both win32 and
 * posix path semantics on any host.
 */

import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  WORKSPACE_BINDING_STATE,
  WorkspaceBinding,
  type WorkspaceRoot,
} from "../../src/workspace/workspace-binding.js";

/** Build one folder fact; `uri` is synthetic unless the test needs a real match. */
function root(
  fsPath: string,
  options: { scheme?: string; name?: string; uri?: string } = {},
): WorkspaceRoot {
  const scheme = options.scheme ?? "file";
  const name = options.name ?? path.basename(fsPath);
  return {
    uri: options.uri ?? `${scheme}://${name}`,
    fsPath,
    name,
    scheme,
  };
}

function bindingWith(folders: readonly WorkspaceRoot[]): WorkspaceBinding {
  return new WorkspaceBinding({ folders, log: () => {} });
}

describe("WorkspaceBinding default rules", () => {
  it("declares the four explicit states with stable wire values", () => {
    expect(WORKSPACE_BINDING_STATE).toEqual({
      FOLLOW: "FOLLOW",
      MANUAL: "MANUAL",
      UNBOUND: "UNBOUND",
      UNBOUND_MULTI_ROOT: "UNBOUND_MULTI_ROOT",
    });
  });

  it("is UNBOUND with no workspace folder", () => {
    const binding = bindingWith([]);
    expect(binding.snapshot()).toEqual({
      state: "UNBOUND",
      activeRoot: null,
      rootCount: 0,
      reason: "no-workspace-folder",
      notes: [],
    });
    expect(binding.containsPath("/any/file.ts")).toBe(false);
  });

  it("FOLLOWs exactly one file root", () => {
    const only = root("/work/project", { uri: "file:///work/project" });
    const binding = bindingWith([only]);
    expect(binding.snapshot()).toEqual({
      state: "FOLLOW",
      activeRoot: only,
      rootCount: 1,
      reason: "single-root-follow",
      notes: [],
    });
  });

  it("is UNBOUND for a single non-file root", () => {
    const remote = root("/remote/work", { scheme: "vscode-remote", uri: "vscode-remote://work" });
    const binding = bindingWith([remote]);
    expect(binding.snapshot()).toEqual({
      state: "UNBOUND",
      activeRoot: null,
      rootCount: 1,
      reason: "unsupported-root-scheme",
      notes: [],
    });
    expect(binding.containsPath("/remote/work/file.ts")).toBe(false);
  });

  it("never auto-selects workspaceFolders[0] in a multi-root window", () => {
    const first = root("/work/one", { uri: "file:///work/one" });
    const second = root("/work/two", { uri: "file:///work/two" });
    const binding = bindingWith([first, second]);
    expect(binding.snapshot()).toEqual({
      state: "UNBOUND_MULTI_ROOT",
      activeRoot: null,
      rootCount: 2,
      reason: "multi-root-needs-explicit-selection",
      notes: ["multi-root-default-active-root:PENDING_OWNER_DECISION"],
    });
    expect(binding.snapshot().activeRoot).not.toEqual(first);
    expect(binding.containsPath("/work/one/file.ts")).toBe(false);
  });

  it("returns defensive copies that cannot mutate the binding", () => {
    const first = root("/work/one", { uri: "file:///work/one" });
    const second = root("/work/two", { uri: "file:///work/two" });
    const binding = bindingWith([first, second]);
    const snapshot = binding.snapshot();
    snapshot.notes.push("tampered");
    if (snapshot.activeRoot !== null) snapshot.activeRoot.fsPath = "/tampered";
    expect(binding.snapshot().notes).toEqual([
      "multi-root-default-active-root:PENDING_OWNER_DECISION",
    ]);
    expect(binding.snapshot().activeRoot).toBeNull();

    const followed = bindingWith([first]);
    const active = followed.snapshot().activeRoot;
    expect(active).toEqual(first);
    if (active !== null) active.name = "tampered";
    expect(followed.snapshot().activeRoot?.name).toBe(first.name);
  });
});

describe("WorkspaceBinding explicit manual selection", () => {
  it("selects a known root in a multi-root window and reports MANUAL", () => {
    const first = root("/work/one", { uri: "file:///work/one" });
    const second = root("/work/two", { uri: "file:///work/two" });
    const binding = bindingWith([first, second]);
    const result = binding.selectActiveRoot(second.uri);
    expect(result).toEqual({
      ok: true,
      snapshot: {
        state: "MANUAL",
        activeRoot: second,
        rootCount: 2,
        reason: "manual-selection",
        notes: [],
      },
    });
  });

  it("rejects an unknown uri without changing the state", () => {
    const first = root("/work/one", { uri: "file:///work/one" });
    const second = root("/work/two", { uri: "file:///work/two" });
    const binding = bindingWith([first, second]);
    const before = binding.snapshot();
    expect(binding.selectActiveRoot("file:///work/unknown")).toEqual({
      ok: false,
      reason: "unknown-root",
    });
    expect(binding.snapshot()).toEqual(before);
  });

  it("reports no-root when there is no workspace folder at all", () => {
    const binding = bindingWith([]);
    expect(binding.selectActiveRoot("file:///work/one")).toEqual({ ok: false, reason: "no-root" });
    expect(binding.snapshot().state).toBe("UNBOUND");
    expect(binding.snapshot().reason).toBe("no-workspace-folder");
  });

  it("turns a single-root FOLLOW into an explicit MANUAL choice", () => {
    const only = root("/work/one", { uri: "file:///work/one" });
    const binding = bindingWith([only]);
    const result = binding.selectActiveRoot(only.uri);
    expect(result.ok).toBe(true);
    expect(result.ok ? result.snapshot.state : null).toBe("MANUAL");
    expect(binding.snapshot().reason).toBe("manual-selection");
  });

  it("allows selecting a non-file root; the editor bridge rejects it later", () => {
    const remote = root("/remote/work", { scheme: "vscode-remote", uri: "vscode-remote://work" });
    const binding = bindingWith([remote]);
    expect(binding.selectActiveRoot(remote.uri).ok).toBe(true);
    expect(binding.snapshot().state).toBe("MANUAL");
    expect(binding.snapshot().activeRoot?.scheme).toBe("vscode-remote");
  });

  it("logs state changes without logging any path", () => {
    const log = vi.fn();
    const first = root("/work/one", { uri: "file:///work/one" });
    const second = root("/work/two", { uri: "file:///work/two" });
    const binding = new WorkspaceBinding({ folders: [first, second], log });
    binding.selectActiveRoot(second.uri);
    expect(log).toHaveBeenLastCalledWith("workspace.binding.selected", {
      state: "MANUAL",
      reason: "manual-selection",
      rootCount: 2,
    });
    expect(JSON.stringify(log.mock.calls)).not.toContain("/work/");
  });
});

describe("WorkspaceBinding folder changes", () => {
  it("re-derives the default rules when no manual selection exists", () => {
    const first = root("/work/one", { uri: "file:///work/one" });
    const second = root("/work/two", { uri: "file:///work/two" });
    const binding = bindingWith([first]);
    const snapshot = binding.updateFolders([first, second]);
    expect(snapshot.state).toBe("UNBOUND_MULTI_ROOT");
    expect(snapshot.activeRoot).toBeNull();
    expect(snapshot.reason).toBe("multi-root-needs-explicit-selection");
    expect(snapshot.notes).toEqual(["multi-root-default-active-root:PENDING_OWNER_DECISION"]);
  });

  it("keeps MANUAL while the selected root still exists", () => {
    const first = root("/work/one", { uri: "file:///work/one" });
    const second = root("/work/two", { uri: "file:///work/two" });
    const third = root("/work/three", { uri: "file:///work/three" });
    const binding = bindingWith([first, second]);
    binding.selectActiveRoot(second.uri);
    const snapshot = binding.updateFolders([second, third]);
    expect(snapshot.state).toBe("MANUAL");
    expect(snapshot.activeRoot).toEqual(second);
    expect(snapshot.reason).toBe("manual-selection");
    expect(snapshot.rootCount).toBe(2);
  });

  it("keeps MANUAL even when the selected root becomes the only folder", () => {
    const first = root("/work/one", { uri: "file:///work/one" });
    const second = root("/work/two", { uri: "file:///work/two" });
    const binding = bindingWith([first, second]);
    binding.selectActiveRoot(second.uri);
    const snapshot = binding.updateFolders([second]);
    expect(snapshot.state).toBe("MANUAL");
    expect(snapshot.activeRoot).toEqual(second);
    expect(snapshot.reason).toBe("manual-selection");
    expect(snapshot.rootCount).toBe(1);
  });

  it("falls back to the default rules with folders-changed when the root disappeared", () => {
    const first = root("/work/one", { uri: "file:///work/one" });
    const second = root("/work/two", { uri: "file:///work/two" });
    const binding = bindingWith([first, second]);
    binding.selectActiveRoot(second.uri);
    const snapshot = binding.updateFolders([first]);
    expect(snapshot.state).toBe("FOLLOW");
    expect(snapshot.activeRoot).toEqual(first);
    expect(snapshot.reason).toBe("folders-changed");
    expect(snapshot.notes).toEqual([]);
  });

  it("falls back to UNBOUND_MULTI_ROOT with folders-changed and no auto-pick", () => {
    const first = root("/work/one", { uri: "file:///work/one" });
    const second = root("/work/two", { uri: "file:///work/two" });
    const third = root("/work/three", { uri: "file:///work/three" });
    const binding = bindingWith([first, second, third]);
    binding.selectActiveRoot(second.uri);
    const snapshot = binding.updateFolders([first, third]);
    expect(snapshot.state).toBe("UNBOUND_MULTI_ROOT");
    expect(snapshot.activeRoot).toBeNull();
    expect(snapshot.reason).toBe("folders-changed");
    expect(snapshot.notes).toEqual(["multi-root-default-active-root:PENDING_OWNER_DECISION"]);
  });

  it("is UNBOUND after a FOLLOW loses every folder", () => {
    const only = root("/work/one", { uri: "file:///work/one" });
    const binding = bindingWith([only]);
    const snapshot = binding.updateFolders([]);
    expect(snapshot.state).toBe("UNBOUND");
    expect(snapshot.activeRoot).toBeNull();
    expect(snapshot.reason).toBe("no-workspace-folder");
  });
});

describe("WorkspaceBinding restoreFollow", () => {
  it("returns a single-root window to FOLLOW", () => {
    const only = root("/work/one", { uri: "file:///work/one" });
    const binding = bindingWith([only]);
    binding.selectActiveRoot(only.uri);
    const snapshot = binding.restoreFollow();
    expect(snapshot.state).toBe("FOLLOW");
    expect(snapshot.activeRoot).toEqual(only);
    expect(snapshot.reason).toBe("single-root-follow");
  });

  it("returns a multi-root window to UNBOUND_MULTI_ROOT without auto-picking", () => {
    const first = root("/work/one", { uri: "file:///work/one" });
    const second = root("/work/two", { uri: "file:///work/two" });
    const binding = bindingWith([first, second]);
    binding.selectActiveRoot(first.uri);
    const snapshot = binding.restoreFollow();
    expect(snapshot.state).toBe("UNBOUND_MULTI_ROOT");
    expect(snapshot.activeRoot).toBeNull();
    expect(snapshot.reason).toBe("multi-root-needs-explicit-selection");
  });
});

describe("WorkspaceBinding containsPath", () => {
  const winRoot = root("C:\\work", { uri: "file:///C:/work" });
  const winBinding = bindingWith([winRoot]);

  it("accepts the root itself and separator-boundary descendants on win32", () => {
    expect(winBinding.containsPath("C:\\work", { platform: "win32" })).toBe(true);
    expect(winBinding.containsPath("C:\\work\\src\\app.ts", { platform: "win32" })).toBe(true);
    expect(winBinding.containsPath("C:\\work\\src\\app.ts", { platform: "win32" })).toBe(true);
  });

  it("rejects a prefix-sharing sibling on win32", () => {
    expect(winBinding.containsPath("C:\\workspace2\\app.ts", { platform: "win32" })).toBe(false);
    expect(winBinding.containsPath("C:\\workspace", { platform: "win32" })).toBe(false);
  });

  it("compares case-insensitively on win32 and normalizes separators", () => {
    expect(winBinding.containsPath("c:\\WORK\\SRC\\App.TS", { platform: "win32" })).toBe(true);
    expect(winBinding.containsPath("C:/work/src/app.ts", { platform: "win32" })).toBe(true);
  });

  it("keeps case sensitivity on posix", () => {
    const posixBinding = bindingWith([root("/work", { uri: "file:///work" })]);
    expect(posixBinding.containsPath("/work/src/app.ts", { platform: "linux" })).toBe(true);
    expect(posixBinding.containsPath("/work/src/app.ts", { platform: "linux" })).toBe(true);
    expect(posixBinding.containsPath("/Work/src/app.ts", { platform: "linux" })).toBe(false);
    expect(posixBinding.containsPath("/work2/app.ts", { platform: "linux" })).toBe(false);
  });

  it("rejects relative, empty and traversal paths", () => {
    const posixBinding = bindingWith([root("/work", { uri: "file:///work" })]);
    expect(posixBinding.containsPath("", { platform: "linux" })).toBe(false);
    expect(posixBinding.containsPath("src/app.ts", { platform: "linux" })).toBe(false);
    expect(posixBinding.containsPath("../work/src/app.ts", { platform: "linux" })).toBe(false);
    expect(winBinding.containsPath("work\\src\\app.ts", { platform: "win32" })).toBe(false);
    expect(winBinding.containsPath("", { platform: "win32" })).toBe(false);
    expect(winBinding.containsPath("C:\\work\\..\\other\\app.ts", { platform: "win32" })).toBe(
      false,
    );
  });

  it("tolerates a trailing separator on the active root", () => {
    const binding = bindingWith([root("C:\\work\\", { uri: "file:///C:/work/" })]);
    expect(binding.containsPath("C:\\work\\src\\app.ts", { platform: "win32" })).toBe(true);
    expect(binding.containsPath("C:\\work", { platform: "win32" })).toBe(true);
  });

  it("uses the host platform by default", () => {
    if (process.platform === "win32") {
      expect(winBinding.containsPath("C:\\work\\src\\app.ts")).toBe(true);
      expect(winBinding.containsPath("C:\\workspace2\\app.ts")).toBe(false);
    } else {
      // A win32 path is not absolute for the posix path API.
      expect(winBinding.containsPath("C:\\work\\src\\app.ts")).toBe(false);
    }
  });

  it("never matches when no active root is bound", () => {
    const first = root("/work/one", { uri: "file:///work/one" });
    const second = root("/work/two", { uri: "file:///work/two" });
    const unbound = bindingWith([]);
    const multi = bindingWith([first, second]);
    expect(unbound.containsPath("/work/one/app.ts", { platform: "linux" })).toBe(false);
    expect(multi.containsPath("/work/one/app.ts", { platform: "linux" })).toBe(false);
  });
});

describe("WorkspaceBinding declared root set", () => {
  it("exposes the declared roots and only file roots as legal editor targets", () => {
    const first = root("C:\\work\\one", { uri: "file:///C:/work/one" });
    const remote = root("C:\\remote", {
      scheme: "vscode-remote",
      uri: "vscode-remote://ssh-remote+box/work",
    });
    const binding = bindingWith([first, remote]);
    expect(binding.roots()).toEqual([first, remote]);
    expect(binding.fileRoots()).toEqual([first]);
    expect(binding.declaredRootFor("C:\\work\\one\\src\\app.ts", { platform: "win32" })).toEqual(
      first,
    );
    expect(binding.declaredRootFor("C:\\work\\two\\app.ts", { platform: "win32" })).toBeNull();
  });

  it("answers the declared-root lookup independently of the active root", () => {
    const first = root("/work/one", { uri: "file:///work/one" });
    const second = root("/work/two", { uri: "file:///work/two" });
    const binding = bindingWith([first, second]);
    // UNBOUND_MULTI_ROOT: no active root, but both declared roots are legal targets.
    expect(binding.snapshot().activeRoot).toBeNull();
    expect(binding.declaredRootFor("/work/one/app.ts", { platform: "linux" })).toEqual(first);
    expect(binding.declaredRootFor("/work/two/src/app.ts", { platform: "linux" })).toEqual(second);
    expect(binding.containsPath("/work/one/app.ts", { platform: "linux" })).toBe(false);

    binding.selectActiveRoot(second.uri);
    expect(binding.snapshot().state).toBe("MANUAL");
    expect(binding.declaredRootFor("/work/one/app.ts", { platform: "linux" })).toEqual(first);
    expect(binding.declaredRootFor("/work/three/app.ts", { platform: "linux" })).toBeNull();
  });

  it("returns defensive copies of the declared roots", () => {
    const first = root("/work/one", { uri: "file:///work/one" });
    const binding = bindingWith([first]);
    const roots = binding.roots();
    const entry = roots[0];
    if (entry === undefined) throw new Error("the declared root is missing");
    entry.fsPath = "/mutated";
    expect(binding.roots()[0]?.fsPath).toBe("/work/one");
  });
});

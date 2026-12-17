/**
 * Editor bridge tests (C3 core).
 *
 * These tests use a real temporary workspace on disk (real `fs.realpath`, real
 * `stat`, a spy for the editor open) so the path policy is exercised end to end:
 * lexical containment, real-path containment (symlink/junction escapes), file
 * existence and the injected opener. No temporary file is ever created by the
 * bridge itself.
 */

import { randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  EditorBridge,
  type EditorOpenDocumentRequest,
  type EditorOpenDocumentResult,
} from "../../src/bridge/editor-bridge.js";
import {
  EDITOR_BRIDGE_PROTOCOL_VERSION,
  EDITOR_OPEN_MESSAGE,
  EDITOR_OPEN_RESULT_MESSAGE,
  type EditorBridgeContext,
} from "../../src/bridge/protocol.js";
import { WorkspaceBinding, type WorkspaceRoot } from "../../src/workspace/workspace-binding.js";

type Cleanup = () => void;

const cleanups: Cleanup[] = [];

afterEach(() => {
  // Reverse order: a junction inside the temp root is removed before the root.
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
});

function removeDirectory(directory: string): void {
  fs.rmSync(directory, { recursive: true, force: true });
}

/** Remove a directory link/junction without ever traversing into its target. */
function removeLink(link: string): void {
  try {
    fs.unlinkSync(link);
    return;
  } catch {
    // Windows junctions can refuse unlink; rmdir removes the reparse point only.
  }
  try {
    fs.rmdirSync(link);
  } catch {
    // The temporary root removal below is the best-effort fallback.
  }
}

interface WorkspaceFixture {
  root: string;
  workspace: string;
  outside: string;
}

function createWorkspace(): WorkspaceFixture {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ssn-c3-bridge-"));
  cleanups.push(() => removeDirectory(root));
  const workspace = path.join(root, "workspace");
  const outside = path.join(root, "outside");
  fs.mkdirSync(workspace, { recursive: true });
  fs.mkdirSync(outside, { recursive: true });
  return { root, workspace, outside };
}

function writeFile(base: string, relative: string, content = "export const ok = true;\n"): string {
  const file = path.join(base, relative);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content, "utf8");
  return file;
}

function fileRoot(fsPath: string): WorkspaceRoot {
  return {
    uri: pathToFileURL(fsPath).href,
    fsPath,
    name: path.basename(fsPath),
    scheme: "file",
  };
}

function remoteRoot(name: string): WorkspaceRoot {
  return {
    uri: `vscode-remote://ssh-remote+${name}/work`,
    fsPath: `/work/${name}`,
    name,
    scheme: "vscode-remote",
  };
}

function makeContext(overrides: Partial<EditorBridgeContext> = {}): EditorBridgeContext {
  return {
    instanceId: "instance-c3",
    nonce: randomBytes(48).toString("hex"),
    source: "ca-mode",
    frameOrigin: "http://127.0.0.1:53566",
    ...overrides,
  };
}

interface BridgeOptions {
  folders?: readonly WorkspaceRoot[];
  context?: EditorBridgeContext | null;
  openDocument?: (request: EditorOpenDocumentRequest) => Promise<EditorOpenDocumentResult>;
  statFile?: (target: string) => Promise<{ isFile(): boolean } | null>;
  realpath?: (target: string) => Promise<string>;
}

function createBridge(options: BridgeOptions = {}) {
  // The request-building context is always concrete; the bridge itself may be wired
  // with `null` to simulate "this window has no controlled instance".
  const context = options.context ?? makeContext();
  const bridgeContext: EditorBridgeContext | null =
    options.context === undefined ? context : options.context;
  const binding = new WorkspaceBinding({ folders: options.folders ?? [], log: () => {} });
  const openDocumentImpl: (
    request: EditorOpenDocumentRequest,
  ) => Promise<EditorOpenDocumentResult> = options.openDocument ?? (async () => ({ ok: true }));
  const realpathImpl: (target: string) => Promise<string> =
    options.realpath ?? ((target) => fs.promises.realpath(target));
  const statFileImpl: (target: string) => Promise<{ isFile(): boolean } | null> =
    options.statFile ??
    (async (target) => {
      try {
        return await fs.promises.stat(target);
      } catch {
        return null;
      }
    });
  const openDocument = vi.fn(openDocumentImpl);
  const realpath = vi.fn(realpathImpl);
  const statFile = vi.fn(statFileImpl);
  const log = vi.fn();
  const bridge = new EditorBridge({
    getContext: () => bridgeContext,
    getBinding: () => binding,
    realpath,
    statFile,
    openDocument,
    log,
  });
  return {
    binding,
    bridge,
    bridgeContext,
    context,
    log,
    openDocument,
    realpath,
    statFile,
  };
}

function openRequest(
  context: EditorBridgeContext,
  uri: string,
  position: { line?: number; column?: number } = {},
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    type: EDITOR_OPEN_MESSAGE,
    protocolVersion: EDITOR_BRIDGE_PROTOCOL_VERSION,
    requestId: "req-c3-1",
    instanceId: context.instanceId,
    nonce: context.nonce,
    source: context.source,
    frameOrigin: context.frameOrigin,
    target: { uri, ...position },
    ...overrides,
  };
}

describe("EditorBridge happy path", () => {
  it("opens a real workspace file through the injected opener", async () => {
    const fixture = createWorkspace();
    const file = writeFile(fixture.workspace, "src/app.ts");
    const uri = pathToFileURL(file).href;
    const sandbox = createBridge({ folders: [fileRoot(fixture.workspace)] });

    const response = await sandbox.bridge.handle(
      openRequest(sandbox.context, uri, { line: 5, column: 2 }),
    );

    expect(response).toEqual({
      type: EDITOR_OPEN_RESULT_MESSAGE,
      protocolVersion: EDITOR_BRIDGE_PROTOCOL_VERSION,
      requestId: "req-c3-1",
      instanceId: sandbox.context.instanceId,
      ok: true,
      opened: { uri, line: 5, column: 2 },
    });
    const realFile = await fs.promises.realpath(file);
    expect(sandbox.openDocument).toHaveBeenCalledTimes(1);
    expect(sandbox.openDocument.mock.calls[0]?.[0]).toEqual({
      // The editor is asked for the resolved path; the response keeps the file URI.
      fsPath: realFile,
      uri,
      line: 5,
      column: 2,
    });
    expect(sandbox.bridge.lastContextState()).toBe("ready");
    expect(sandbox.log).toHaveBeenCalledWith("editor.open.opened", {
      requestId: "req-c3-1",
      line: 5,
      column: 2,
    });
    // Diagnostics must never carry the target path.
    expect(JSON.stringify(sandbox.log.mock.calls)).not.toContain("app.ts");
  });

  it("defaults an absent line and column to 0", async () => {
    const fixture = createWorkspace();
    const file = writeFile(fixture.workspace, "README.md");
    const sandbox = createBridge({ folders: [fileRoot(fixture.workspace)] });
    const response = await sandbox.bridge.handle(
      openRequest(sandbox.context, pathToFileURL(file).href),
    );
    expect(response.opened).toEqual({ uri: pathToFileURL(file).href, line: 0, column: 0 });
    expect(sandbox.openDocument.mock.calls[0]?.[0]).toMatchObject({ line: 0, column: 0 });
  });

  it("opens without a statFile dependency when the host does not provide one", async () => {
    const fixture = createWorkspace();
    const file = writeFile(fixture.workspace, "src/app.ts");
    const context = makeContext();
    const bridge = new EditorBridge({
      getContext: () => context,
      getBinding: () => new WorkspaceBinding({ folders: [fileRoot(fixture.workspace)] }),
      realpath: (target) => fs.promises.realpath(target),
      openDocument: async () => ({ ok: true }),
    });
    const response = await bridge.handle(openRequest(context, pathToFileURL(file).href));
    expect(response.ok).toBe(true);
  });

  it("opens files in any declared root of a multi-root window; the active root stays explicit", async () => {
    const fixture = createWorkspace();
    const first = path.join(fixture.root, "first");
    const second = path.join(fixture.root, "second");
    const firstFile = writeFile(first, "src/first.ts");
    const secondFile = writeFile(second, "src/second.ts");
    const sandbox = createBridge({ folders: [fileRoot(first), fileRoot(second)] });
    expect(sandbox.binding.snapshot().state).toBe("UNBOUND_MULTI_ROOT");
    expect(sandbox.binding.snapshot().activeRoot).toBeNull();

    // A legal multi-root workspace stores legal files in every declared root, so a
    // declared-root file opens even before an active root is chosen.
    const before = await sandbox.bridge.handle(
      openRequest(sandbox.context, pathToFileURL(secondFile).href),
    );
    expect(before.ok).toBe(true);

    expect(sandbox.binding.selectActiveRoot(fileRoot(second).uri).ok).toBe(true);
    const opened = await sandbox.bridge.handle(
      openRequest(sandbox.context, pathToFileURL(secondFile).href),
    );
    expect(opened.ok).toBe(true);
    // The active root selects the DSH cwd default; it does not shrink the legal
    // file set to one root.
    const otherDeclared = await sandbox.bridge.handle(
      openRequest(sandbox.context, pathToFileURL(firstFile).href),
    );
    expect(otherDeclared.ok).toBe(true);
    expect(sandbox.openDocument).toHaveBeenCalledTimes(3);
  });

  it("refuses a file that is in no declared root of a multi-root window", async () => {
    const fixture = createWorkspace();
    const first = path.join(fixture.root, "first");
    const second = path.join(fixture.root, "second");
    writeFile(first, "src/first.ts");
    writeFile(second, "src/second.ts");
    const outsideFile = writeFile(fixture.outside, "secret.txt");
    const sandbox = createBridge({ folders: [fileRoot(first), fileRoot(second)] });
    const response = await sandbox.bridge.handle(
      openRequest(sandbox.context, pathToFileURL(outsideFile).href),
    );
    expect(response).toMatchObject({ ok: false, error: "outside-workspace" });
    expect(response.message).toContain("outside");
    expect(sandbox.openDocument).not.toHaveBeenCalled();
  });

  it("accepts the candidate absolute-path target form", async () => {
    const fixture = createWorkspace();
    const file = writeFile(fixture.workspace, "src/app.ts");
    const sandbox = createBridge({ folders: [fileRoot(fixture.workspace)] });
    const base = openRequest(sandbox.context, pathToFileURL(file).href);
    const response = await sandbox.bridge.handle({
      ...base,
      target: { path: file, line: 2, column: 1 },
    });
    expect(response.ok).toBe(true);
    expect(response.opened).toEqual({ uri: pathToFileURL(file).href, line: 2, column: 1 });
  });
});

describe("EditorBridge context and binding rejections", () => {
  it("rejects everything when this window has no controlled instance", async () => {
    const fixture = createWorkspace();
    const file = writeFile(fixture.workspace, "src/app.ts");
    const sandbox = createBridge({ context: null, folders: [fileRoot(fixture.workspace)] });
    const response = await sandbox.bridge.handle(
      openRequest(sandbox.context, pathToFileURL(file).href),
    );
    expect(response).toEqual({
      type: EDITOR_OPEN_RESULT_MESSAGE,
      protocolVersion: EDITOR_BRIDGE_PROTOCOL_VERSION,
      requestId: "req-c3-1",
      instanceId: null,
      ok: false,
      error: "no-controlled-instance",
      message: "No controlled DSH instance is bound to this window.",
    });
    expect(sandbox.openDocument).not.toHaveBeenCalled();
    expect(sandbox.bridge.lastContextState()).toBe("no-controlled-instance");
  });

  it("rejects a malformed message with no controlled instance", async () => {
    const sandbox = createBridge({ context: null });
    const response = await sandbox.bridge.handle("not a message");
    expect(response).toMatchObject({ ok: false, error: "no-controlled-instance", requestId: "" });
    expect(sandbox.bridgeContext).toBeNull();
  });

  it("rejects an unbound workspace", async () => {
    const fixture = createWorkspace();
    const file = writeFile(fixture.workspace, "src/app.ts");
    const sandbox = createBridge({ folders: [] });
    const response = await sandbox.bridge.handle(
      openRequest(sandbox.context, pathToFileURL(file).href),
    );
    expect(response.error).toBe("workspace-UNBOUND");
    expect(sandbox.openDocument).not.toHaveBeenCalled();
  });

  it("accepts a local file root in a mixed multi-root window without an active selection", async () => {
    const fixture = createWorkspace();
    const file = writeFile(fixture.workspace, "src/app.ts");
    const sandbox = createBridge({
      folders: [fileRoot(fixture.workspace), remoteRoot("remote")],
    });
    expect(sandbox.binding.snapshot().state).toBe("UNBOUND_MULTI_ROOT");
    const response = await sandbox.bridge.handle(
      openRequest(sandbox.context, pathToFileURL(file).href),
    );
    expect(response.ok).toBe(true);
    expect(sandbox.openDocument).toHaveBeenCalledTimes(1);
  });

  it("rejects a window whose only declared root is not a local file root", async () => {
    const fixture = createWorkspace();
    const file = writeFile(fixture.workspace, "src/app.ts");
    const remote = remoteRoot("remote");
    const sandbox = createBridge({ folders: [remote] });
    // The remote root can still be selected as the active root (MANUAL); the editor
    // bridge only opens local `file:` targets, so there is no legal file root.
    const manual = sandbox.binding.selectActiveRoot(remote.uri);
    expect(manual.ok).toBe(true);
    const response = await sandbox.bridge.handle(
      openRequest(sandbox.context, pathToFileURL(file).href),
    );
    expect(response.error).toBe("unsupported-root-scheme");
    expect(sandbox.openDocument).not.toHaveBeenCalled();
  });

  it("rejects an unauthenticated request before the workspace is considered", async () => {
    const fixture = createWorkspace();
    const file = writeFile(fixture.workspace, "src/app.ts");
    const sandbox = createBridge({ folders: [fileRoot(fixture.workspace)] });
    const response = await sandbox.bridge.handle(
      openRequest(sandbox.context, pathToFileURL(file).href, {}, { nonce: "wrong-nonce" }),
    );
    expect(response).toMatchObject({ ok: false, error: "unauthorized" });
    expect(sandbox.openDocument).not.toHaveBeenCalled();
  });

  it("rejects a non-file target uri", async () => {
    const fixture = createWorkspace();
    const sandbox = createBridge({ folders: [fileRoot(fixture.workspace)] });
    const response = await sandbox.bridge.handle(
      openRequest(sandbox.context, "https://example.com/app.ts"),
    );
    expect(response.error).toBe("invalid-target-uri");
    expect(sandbox.openDocument).not.toHaveBeenCalled();
  });
});

describe("EditorBridge path containment", () => {
  it("rejects a target outside the active root before touching the filesystem", async () => {
    const fixture = createWorkspace();
    const outsideFile = writeFile(fixture.outside, "secret.txt");
    const sandbox = createBridge({ folders: [fileRoot(fixture.workspace)] });
    const response = await sandbox.bridge.handle(
      openRequest(sandbox.context, pathToFileURL(outsideFile).href),
    );
    expect(response.error).toBe("outside-workspace");
    expect(sandbox.realpath).not.toHaveBeenCalled();
    expect(sandbox.openDocument).not.toHaveBeenCalled();
    expect(JSON.stringify(sandbox.log.mock.calls)).not.toContain("secret.txt");
  });

  it("rejects a symlink/junction escape only after the real-path check", async (ctx) => {
    const fixture = createWorkspace();
    const target = writeFile(fixture.outside, "secret.txt");
    const link = path.join(fixture.workspace, "escape");
    try {
      // Windows directory junction (works without admin rights); POSIX directory
      // symlink. Environments where this is forbidden skip the test.
      fs.symlinkSync(fixture.outside, link, process.platform === "win32" ? "junction" : "dir");
    } catch {
      ctx.skip();
      return;
    }
    cleanups.push(() => removeLink(link));
    const escapingFile = path.join(link, path.basename(target));

    const sandbox = createBridge({ folders: [fileRoot(fixture.workspace)] });
    const response = await sandbox.bridge.handle(
      openRequest(sandbox.context, pathToFileURL(escapingFile).href),
    );

    expect(response.error).toBe("outside-workspace-realpath");
    // Lexical containment passed, so the realpath checks did run.
    expect(sandbox.realpath).toHaveBeenCalledTimes(2);
    expect(sandbox.statFile).not.toHaveBeenCalled();
    expect(sandbox.openDocument).not.toHaveBeenCalled();
  });

  it("rejects a nonexistent file inside the workspace", async () => {
    const fixture = createWorkspace();
    const missing = path.join(fixture.workspace, "src", "missing.ts");
    const sandbox = createBridge({ folders: [fileRoot(fixture.workspace)] });
    const response = await sandbox.bridge.handle(
      openRequest(sandbox.context, pathToFileURL(missing).href),
    );
    expect(response.error).toBe("path-unresolvable");
    expect(fs.existsSync(missing)).toBe(false);
    expect(sandbox.openDocument).not.toHaveBeenCalled();
  });

  it("rejects a directory target", async () => {
    const fixture = createWorkspace();
    const directory = path.join(fixture.workspace, "src");
    fs.mkdirSync(directory, { recursive: true });
    const sandbox = createBridge({ folders: [fileRoot(fixture.workspace)] });
    const response = await sandbox.bridge.handle(
      openRequest(sandbox.context, pathToFileURL(directory).href),
    );
    expect(response.error).toBe("not-a-file");
    expect(sandbox.openDocument).not.toHaveBeenCalled();
  });

  it("rejects when statFile reports no file", async () => {
    const fixture = createWorkspace();
    const file = writeFile(fixture.workspace, "src/app.ts");
    const sandbox = createBridge({
      folders: [fileRoot(fixture.workspace)],
      statFile: async () => null,
    });
    const response = await sandbox.bridge.handle(
      openRequest(sandbox.context, pathToFileURL(file).href),
    );
    expect(response.error).toBe("not-a-file");
    expect(sandbox.openDocument).not.toHaveBeenCalled();
  });

  it("rejects when statFile throws", async () => {
    const fixture = createWorkspace();
    const file = writeFile(fixture.workspace, "src/app.ts");
    const sandbox = createBridge({
      folders: [fileRoot(fixture.workspace)],
      statFile: async () => {
        throw new Error("stat failed");
      },
    });
    const response = await sandbox.bridge.handle(
      openRequest(sandbox.context, pathToFileURL(file).href),
    );
    expect(response.error).toBe("not-a-file");
    expect(sandbox.openDocument).not.toHaveBeenCalled();
  });

  it("rejects when the active root itself is unresolvable", async () => {
    const fixture = createWorkspace();
    const file = writeFile(fixture.workspace, "src/app.ts");
    const realWorkspace = await fs.promises.realpath(fixture.workspace);
    const sandbox = createBridge({
      folders: [fileRoot(fixture.workspace)],
      realpath: async (target) => {
        if (target === fixture.workspace || target === realWorkspace) {
          throw new Error("root vanished");
        }
        return fs.promises.realpath(target);
      },
    });
    const response = await sandbox.bridge.handle(
      openRequest(sandbox.context, pathToFileURL(file).href),
    );
    expect(response.error).toBe("root-unresolvable");
    expect(sandbox.openDocument).not.toHaveBeenCalled();
  });
});

describe("EditorBridge editor open failures", () => {
  it("propagates a refused open as open-failed", async () => {
    const fixture = createWorkspace();
    const file = writeFile(fixture.workspace, "src/app.ts");
    const sandbox = createBridge({
      folders: [fileRoot(fixture.workspace)],
      openDocument: async () => ({ ok: false, error: "read-only-editor" }),
    });
    const response = await sandbox.bridge.handle(
      openRequest(sandbox.context, pathToFileURL(file).href),
    );
    expect(response).toMatchObject({ ok: false, error: "open-failed:read-only-editor" });
    expect(sandbox.openDocument).toHaveBeenCalledTimes(1);
  });

  it("turns a thrown open failure into open-failed", async () => {
    const fixture = createWorkspace();
    const file = writeFile(fixture.workspace, "src/app.ts");
    const sandbox = createBridge({
      folders: [fileRoot(fixture.workspace)],
      openDocument: async () => {
        throw new Error("boom");
      },
    });
    const response = await sandbox.bridge.handle(
      openRequest(sandbox.context, pathToFileURL(file).href),
    );
    expect(response).toMatchObject({ ok: false, error: "open-failed:boom" });
  });

  it("does not call the opener for any rejection reason", async () => {
    const fixture = createWorkspace();
    const file = writeFile(fixture.workspace, "src/app.ts");
    const outsideFile = writeFile(fixture.outside, "secret.txt");
    const sandbox = createBridge({ folders: [] });
    const reasons = new Set<string>();
    for (const raw of [
      openRequest(sandbox.context, pathToFileURL(file).href),
      openRequest(sandbox.context, pathToFileURL(outsideFile).href),
      openRequest(sandbox.context, "https://example.com/app.ts"),
      openRequest(sandbox.context, pathToFileURL(file).href, {}, { nonce: "wrong" }),
      "not a message",
    ]) {
      const response = await sandbox.bridge.handle(raw);
      expect(response.ok).toBe(false);
      if (response.error !== undefined) reasons.add(response.error);
    }
    // An unbound workspace rejects before any path fact is considered, so both the
    // inside and the outside target report workspace-UNBOUND.
    expect(reasons).toEqual(
      new Set(["workspace-UNBOUND", "invalid-target-uri", "unauthorized", "unsupported-message"]),
    );
    expect(sandbox.openDocument).not.toHaveBeenCalled();
  });
});

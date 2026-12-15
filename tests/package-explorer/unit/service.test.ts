import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

const fixture = vi.hoisted(() => {
  interface FakeFolder {
    readonly name: string;
    readonly uri: {
      readonly scheme: string;
      readonly fsPath: string;
      toString(): string;
    };
  }
  const state = {
    folders: [] as FakeFolder[],
    workspaceFile: undefined as unknown,
    watchers: [] as { base: unknown; pattern: string }[],
  };
  return { state };
});

vi.mock("vscode", () => {
  class EventEmitter<T> {
    private readonly listeners = new Set<(value: T) => void>();
    readonly event = (listener: (value: T) => void) => {
      this.listeners.add(listener);
      return { dispose: () => this.listeners.delete(listener) };
    };
    fire(value: T): void {
      for (const listener of this.listeners) listener(value);
    }
    dispose(): void {
      this.listeners.clear();
    }
  }
  class RelativePattern {
    readonly base: unknown;
    readonly pattern: string;
    constructor(base: unknown, pattern: string) {
      this.base = base;
      this.pattern = pattern;
    }
  }
  return {
    EventEmitter,
    RelativePattern,
    workspace: {
      get workspaceFile() {
        return fixture.state.workspaceFile;
      },
      get workspaceFolders() {
        return fixture.state.folders;
      },
      getConfiguration: () => ({
        inspect: () => ({
          defaultValue: undefined,
          workspaceValue: undefined,
          workspaceFolderValue: undefined,
          globalValue: undefined,
        }),
      }),
      onDidChangeConfiguration: () => ({ dispose: () => undefined }),
      onDidChangeWorkspaceFolders: () => ({ dispose: () => undefined }),
      createFileSystemWatcher: (pattern: { base: unknown; pattern: string }) => {
        fixture.state.watchers.push(pattern);
        return {
          onDidCreate: () => undefined,
          onDidChange: () => undefined,
          onDidDelete: () => undefined,
          dispose: () => undefined,
        };
      },
    },
  };
});

import { PackageExplorerService } from "../../../extensions/package-explorer/src/service";

function fakeFolder(
  scheme: string,
  fsPath: string,
  name = path.basename(fsPath),
): {
  readonly name: string;
  readonly uri: { readonly scheme: string; readonly fsPath: string; toString(): string };
} {
  const uriValue = `${scheme}:///${fsPath.replace(/\\/g, "/")}`;
  return {
    name,
    uri: {
      scheme,
      fsPath,
      toString: () => uriValue,
    },
  };
}

const services: PackageExplorerService[] = [];

afterEach(async () => {
  while (services.length > 0) services.pop()?.dispose();
  fixture.state.folders = [];
  fixture.state.watchers = [];
});

describe("PackageExplorerService · local file Workspace boundary", () => {
  it("registers, watches and scans only local file folders", async () => {
    const localPath = await mkdtemp(path.join(os.tmpdir(), "pkgx-service-local-"));
    try {
      const localFolder = fakeFolder("file", localPath, "local");
      const remoteFolder = fakeFolder("vscode-remote", "/remote/project", "remote");
      fixture.state.folders = [localFolder as never, remoteFolder as never];

      const service = new PackageExplorerService();
      services.push(service);

      // Only one set of watchers is created, and every RelativePattern base is
      // the local folder, never the non-file folder.
      expect(service.listFolders()).toEqual([localFolder]);
      expect(fixture.state.watchers.length).toBe(9);
      for (const watcher of fixture.state.watchers) {
        expect(watcher.base).toBe(localFolder);
      }

      // Non-file folder registration/scan entry points are refused without
      // touching the filesystem or the coordinator.
      expect(await service.ensureSnapshot(remoteFolder as never)).toBeUndefined();
      await service.refreshFolder(remoteFolder as never);
      expect(service.getSnapshot(remoteFolder.uri.toString())).toBeUndefined();

      await service.refreshAll();
      expect(service.getSnapshot(localFolder.uri.toString())?.package.status).toBe("EMPTY");
      expect(service.getSnapshot(remoteFolder.uri.toString())).toBeUndefined();
      expect(fixture.state.watchers.every((watcher) => watcher.base === localFolder)).toBe(true);
    } finally {
      await rm(localPath, { recursive: true, force: true });
    }
  });
});

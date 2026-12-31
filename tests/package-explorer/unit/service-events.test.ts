import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  folders: [] as Array<{
    readonly name: string;
    readonly uri: {
      readonly scheme: string;
      readonly fsPath: string;
      toString(): string;
    };
  }>,
  workspaceFoldersListeners: [] as Array<
    (event: { readonly added: readonly unknown[]; readonly removed: readonly unknown[] }) => void
  >,
  watchers: [] as Array<{
    readonly base: unknown;
    readonly changeHandlers: Array<() => void>;
  }>,
}));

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
    constructor(
      readonly base: unknown,
      readonly pattern: string,
    ) {}
  }
  return {
    EventEmitter,
    RelativePattern,
    workspace: {
      get workspaceFolders() {
        return state.folders;
      },
      workspaceFile: undefined,
      getConfiguration: (_namespace: string, uri: { toString(): string }) => ({
        inspect: (key: string) => {
          const workspaceFolderValue =
            key === "skillsRoot"
              ? "skills"
              : key === "dependencies"
                ? []
                : key === "dependencyLock"
                  ? { version: "skillc.lock/v0.1", entries: [] }
                  : undefined;
          return {
            default: undefined,
            workspaceFolderValue,
            workspaceValue: undefined,
            globalValue: undefined,
            scope: uri.toString(),
          };
        },
      }),
      onDidChangeConfiguration: () => ({ dispose: () => undefined }),
      onDidChangeWorkspaceFolders: (
        listener: (event: {
          readonly added: readonly unknown[];
          readonly removed: readonly unknown[];
        }) => void,
      ) => {
        state.workspaceFoldersListeners.push(listener);
        return {
          dispose: () => {
            const index = state.workspaceFoldersListeners.indexOf(listener);
            if (index >= 0) state.workspaceFoldersListeners.splice(index, 1);
          },
        };
      },
      createFileSystemWatcher: (pattern: { base: unknown; pattern: string }) => {
        const watcher = {
          base: pattern.base,
          changeHandlers: [] as Array<() => void>,
        };
        state.watchers.push(watcher);
        const noop = () => ({ dispose: () => undefined });
        return {
          onDidCreate: noop,
          onDidChange: (handler: () => void) => {
            watcher.changeHandlers.push(handler);
            return { dispose: () => undefined };
          },
          onDidDelete: noop,
          dispose: () => undefined,
        };
      },
    },
  };
});

import { PackageExplorerService } from "../../../extensions/package-explorer/src/service";
import type { ExplorerChange } from "../../../extensions/package-explorer/src/types";

function fakeFolder(
  fsPath: string,
  name = path.basename(fsPath),
): {
  readonly name: string;
  readonly uri: {
    readonly scheme: string;
    readonly fsPath: string;
    toString(): string;
  };
} {
  return {
    name,
    uri: {
      scheme: "file",
      fsPath,
      toString: () => `file:///${fsPath.replace(/\\/g, "/")}`,
    },
  };
}

const temporaryDirectories: string[] = [];
const services: PackageExplorerService[] = [];

afterEach(async () => {
  while (services.length > 0) services.pop()?.dispose();
  state.folders = [];
  state.workspaceFoldersListeners = [];
  state.watchers = [];
  while (temporaryDirectories.length > 0) {
    const directory = temporaryDirectories.pop();
    if (directory !== undefined) await rm(directory, { recursive: true, force: true });
  }
});

async function writeSkill(root: string, skillName: string): Promise<void> {
  const directory = path.join(root, "skills", skillName);
  await mkdir(directory, { recursive: true });
  await writeFile(
    path.join(directory, "SKILL.md"),
    `---\nname: ${skillName}\ndescription: Event isolation fixture.\n---\n`,
    "utf8",
  );
}

async function waitFor(predicate: () => boolean, description: string): Promise<void> {
  const deadline = Date.now() + 10000;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error(`timed out waiting for ${description}`);
}

describe("PackageExplorerService · Project-scoped updated/removed events", () => {
  it("publishes updated only for the changed Project and removed only for the removed Project", async () => {
    const workspace = await mkdtemp(path.join(os.tmpdir(), "pkgx-events-"));
    temporaryDirectories.push(workspace);
    const rootAPath = path.join(workspace, "project-a");
    const rootBPath = path.join(workspace, "project-b");
    await writeSkill(rootAPath, "alpha");
    await writeSkill(rootBPath, "beta");

    const folderA = fakeFolder(rootAPath, "project-a");
    const folderB = fakeFolder(rootBPath, "project-b");
    state.folders = [folderA, folderB];
    const service = new PackageExplorerService();
    services.push(service);
    const events: ExplorerChange[] = [];
    service.onDidChange((change) => events.push(change));

    await service.refreshAll();
    await waitFor(
      () =>
        events.filter((change) => change.reason === "updated").length >= 2 &&
        events.every((change) => change.reason === "updated"),
      "initial updated events for both Projects",
    );
    expect(
      new Set(events.map((change) => `${change.projectUri.toString()}:${change.reason}`)),
    ).toEqual(new Set([`${folderA.uri.toString()}:updated`, `${folderB.uri.toString()}:updated`]));
    events.length = 0;
    const generationBBefore = service.getSnapshot(folderB.uri.toString())?.generation;

    // A new Skill in A triggers only A's watcher/rescan/event.
    await writeSkill(rootAPath, "alpha-two");
    const aWatcher = state.watchers.find((watcher) => watcher.base === folderA);
    expect(aWatcher).toBeDefined();
    for (const handler of aWatcher?.changeHandlers ?? []) handler();
    await waitFor(
      () =>
        events.some(
          (change) =>
            change.reason === "updated" && change.projectUri.toString() === folderA.uri.toString(),
        ),
      "updated event for project-a",
    );
    expect(
      service.getSnapshot(folderA.uri.toString())?.package.skills.map((skill) => skill.name),
    ).toEqual(["alpha", "alpha-two"]);
    expect(service.getSnapshot(folderB.uri.toString())?.generation).toBe(generationBBefore);
    expect(events.every((change) => change.projectUri.toString() === folderA.uri.toString())).toBe(
      true,
    );
    const generationAAfterUpdate = service.getSnapshot(folderA.uri.toString())?.generation;
    events.length = 0;

    // Removing B clears only B's snapshot and sends a single removed event for B.
    state.folders = [folderA];
    for (const listener of state.workspaceFoldersListeners) {
      listener({ added: [], removed: [folderB] });
    }
    await waitFor(
      () => events.some((change) => change.reason === "removed"),
      "removed event for project-b",
    );
    expect(events).toHaveLength(1);
    expect(events[0]?.reason).toBe("removed");
    expect(events[0]?.projectUri.toString()).toBe(folderB.uri.toString());
    expect(service.getSnapshot(folderB.uri.toString())).toBeUndefined();
    expect(await service.readDependenciesForFolder(folderB as never)).toBeUndefined();
    expect(service.getSnapshot(folderA.uri.toString())?.generation).toBe(generationAAfterUpdate);
    expect(service.listFolders()).toEqual([folderA]);
    expect(
      events.some(
        (change) =>
          change.projectUri.toString() === folderA.uri.toString() && change.reason === "removed",
      ),
    ).toBe(false);
  });
});

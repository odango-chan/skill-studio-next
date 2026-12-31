import { realpathSync } from "node:fs";
import { appendFile, cp, mkdir, mkdtemp, rm, symlink } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  commands: new Map<string, (...args: unknown[]) => unknown>(),
  warnings: [] as string[],
  clipboard: "",
  activeDoc: null as string | null,
  lastPreview: false as boolean | undefined,
  reveals: [] as string[],
  openRequests: [] as string[],
  channelLines: [] as string[],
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
  class FakeUri {
    readonly scheme: string;
    readonly fsPath: string;

    constructor(scheme: string, fsPath: string) {
      this.scheme = scheme;
      this.fsPath = fsPath;
    }

    toString(): string {
      return this.scheme === "file"
        ? `file:///${this.fsPath.replace(/\\/g, "/")}`
        : `${this.scheme}:${this.fsPath}`;
    }

    static file(fsPath: string): FakeUri {
      return new FakeUri("file", fsPath);
    }
  }
  class TreeItem {
    id?: string;
    contextValue?: string;
    description?: string;
    tooltip?: unknown;
    iconPath?: unknown;
    resourceUri?: unknown;
    constructor(
      readonly label: unknown,
      readonly collapsibleState: unknown,
    ) {}
  }
  class ThemeIcon {
    constructor(
      readonly id: string,
      readonly color?: unknown,
    ) {}
  }
  class ThemeColor {
    constructor(readonly id: string) {}
  }
  class MarkdownString {
    constructor(readonly value?: string) {}
  }
  return {
    EventEmitter,
    Uri: FakeUri,
    TreeItem,
    TreeItemCollapsibleState: { None: 0, Collapsed: 1, Expanded: 2 },
    ThemeIcon,
    ThemeColor,
    MarkdownString,
    commands: {
      registerCommand: (id: string, handler: (...args: unknown[]) => unknown) => {
        state.commands.set(id, handler);
        return { dispose: () => state.commands.delete(id) };
      },
      executeCommand: async (id: string, ...args: unknown[]) => {
        if (id === "revealInExplorer") {
          const value = args[0] as { fsPath?: string };
          state.reveals.push(value.fsPath ?? String(args[0]));
          return undefined;
        }
        const handler = state.commands.get(id);
        if (handler === undefined) return undefined;
        return await handler(...args);
      },
    },
    window: {
      showWarningMessage: async (message: unknown) => {
        state.warnings.push(String(message));
        return undefined;
      },
      showTextDocument: async (
        document: { uri: { fsPath?: string } },
        options?: { preview?: boolean },
      ) => {
        state.activeDoc = document.uri.fsPath ?? null;
        state.lastPreview = options?.preview;
        return {};
      },
      createOutputChannel: () => ({
        appendLine: (line: string) => state.channelLines.push(String(line)),
        show: () => undefined,
        dispose: () => undefined,
      }),
    },
    workspace: {
      openTextDocument: async (uri: { fsPath?: string }) => {
        const fsPath = uri.fsPath ?? String(uri);
        state.openRequests.push(fsPath);
        return { uri: { fsPath } };
      },
    },
    env: {
      clipboard: {
        writeText: async (value: string) => {
          state.clipboard = String(value);
        },
      },
    },
  };
});

import * as vscode from "vscode";
import { createExplorerApi } from "../../../extensions/package-explorer/src/api";
import {
  COMMAND_IDS,
  registerExplorerCommands,
} from "../../../extensions/package-explorer/src/commands";
import { scanPackage } from "../../../extensions/package-explorer/src/discovery";
import type {
  FolderSnapshot,
  PackageExplorerService,
} from "../../../extensions/package-explorer/src/service";
import {
  DependenciesTreeProvider,
  ExplorerItem,
  type ExplorerNodePayload,
} from "../../../extensions/package-explorer/src/tree";
import type { ScannedDependencyReport } from "../../../extensions/package-explorer/src/types";
import {
  FIXTURE_WORKSPACES,
  readFixtureDependencies,
  readFixtureSettings,
} from "./snapshot-fixtures";

const GOLDEN_DIGEST = "sha256:2fe116aa838cfa3c6b5cd52fd4a535d7b4a15af28e2222bc0681b88c01f05e2f";
const GOLDEN_HEX = GOLDEN_DIGEST.slice("sha256:".length);
const SNAPSHOT_ROOT = `.skill-studio/dependencies/${GOLDEN_HEX}`;

interface Harness {
  readonly projectPath: string;
  readonly folder: vscode.WorkspaceFolder;
  readonly snapshotPath: string;
  readonly outsidePath: string;
  readonly service: PackageExplorerService;
  readonly provider: DependenciesTreeProvider;
  readonly readyAlias: ExplorerItem;
  readonly blockedAlias: ExplorerItem;
  readonly corruptAlias: ExplorerItem;
  readonly snapshotRoot: ExplorerItem;
  readonly schemasDirectory: ExplorerItem;
  readonly snapshotFile: ExplorerItem;
  setFolderCurrent(current: boolean): void;
}

const createdTemporaryDirectories: string[] = [];

beforeEach(() => {
  state.commands.clear();
  state.warnings = [];
  state.clipboard = "sentinel-clipboard";
  state.activeDoc = null;
  state.lastPreview = false;
  state.reveals = [];
  state.openRequests = [];
  state.channelLines = [];
});

afterEach(async () => {
  while (createdTemporaryDirectories.length > 0) {
    const directory = createdTemporaryDirectories.pop();
    if (directory !== undefined) await rm(directory, { recursive: true, force: true });
  }
});

function child(items: readonly ExplorerItem[], label: string): ExplorerItem {
  const found = items.find((item) => String(item.label) === label);
  if (found === undefined) {
    throw new Error(
      `Missing ${label}; available: ${items.map((item) => String(item.label)).join(", ")}`,
    );
  }
  return found;
}

async function createHarness(): Promise<Harness> {
  const workspace = await mkdtemp(path.join(os.tmpdir(), "pkgx-command-snapshot-"));
  createdTemporaryDirectories.push(workspace);
  const projectPath = path.join(workspace, "project");
  const outsidePath = path.join(workspace, "outside");
  await cp(path.join(FIXTURE_WORKSPACES, "root-h-dependencies"), projectPath, {
    recursive: true,
  });
  await mkdir(outsidePath, { recursive: true });
  const canonical = realpathSync.native(projectPath);
  const folder = {
    uri: vscode.Uri.file(canonical) as unknown as vscode.Uri,
    name: "project",
    index: 0,
  } as vscode.WorkspaceFolder;
  const settings = await readFixtureSettings("root-h-dependencies");
  const key = folder.uri.toString();
  let current = true;

  const buildSnapshot = async (): Promise<{
    snapshot: FolderSnapshot;
    report: ScannedDependencyReport;
  }> => {
    const scanned = await scanPackage({
      workspaceFolderPath: canonical,
      workspaceFolderName: folder.name,
      skillsRoot: settings.skillsRoot,
    });
    const report = await readFixtureDependencies("root-h-dependencies", canonical);
    return {
      snapshot: {
        folder,
        key,
        generation: 1,
        scannedAt: 1,
        package: scanned,
        dependencies: report,
        configFingerprint: "commands-test",
      },
      report,
    };
  };

  const initial = await buildSnapshot();
  let lastSnapshot = initial.snapshot;
  const service = {
    listFolders: () => (current ? [folder] : []),
    getSnapshot: (candidate: string) => (current && candidate === key ? lastSnapshot : undefined),
    ensureSnapshot: async (candidate: vscode.WorkspaceFolder) => {
      if (!current || candidate !== folder) return undefined;
      const built = await buildSnapshot();
      lastSnapshot = built.snapshot;
      return built.snapshot;
    },
    readDependenciesForFolder: async (candidate: vscode.WorkspaceFolder) => {
      if (!current || candidate !== folder) return undefined;
      return await readFixtureDependencies("root-h-dependencies", canonical);
    },
    refreshAll: async () => undefined,
    onDidChange: () => ({ dispose: () => undefined }),
  } as unknown as PackageExplorerService;
  const api = createExplorerApi(service);
  const channel = {
    appendLine: (line: string) => state.channelLines.push(String(line)),
    show: () => undefined,
    dispose: () => undefined,
  } as unknown as vscode.OutputChannel;
  const context = {
    subscriptions: [] as Array<{ dispose(): void }>,
  } as unknown as vscode.ExtensionContext;
  registerExplorerCommands(context, { service, api, channel });

  const provider = new DependenciesTreeProvider(service);
  const projectRoot = provider.getChildren()[0];
  if (projectRoot === undefined) throw new Error("Missing dependency Project root");
  const aliases = provider.getChildren(projectRoot);
  const readyAlias = child(aliases, "ready-demo");
  const blockedAlias = child(aliases, "blocked-demo");
  const corruptAlias = child(aliases, "corrupt-demo");
  const snapshotRoot = child(
    provider.getChildren(readyAlias),
    `.skill-studio/dependencies/${GOLDEN_HEX}`,
  );
  const schemasDirectory = child(provider.getChildren(snapshotRoot), "schemas");
  const snapshotFile = child(provider.getChildren(schemasDirectory), "a.json");

  return {
    projectPath: canonical,
    folder,
    snapshotPath: path.join(canonical, ".skill-studio", "dependencies", GOLDEN_HEX),
    outsidePath,
    service,
    provider,
    readyAlias,
    blockedAlias,
    corruptAlias,
    snapshotRoot,
    schemasDirectory,
    snapshotFile,
    setFolderCurrent(next: boolean) {
      current = next;
    },
  };
}

async function execute(command: string, ...args: unknown[]): Promise<unknown> {
  return await vscode.commands.executeCommand(command, ...args);
}

describe("R3 commands · READY snapshot operations", () => {
  it("opens files with preview, reveals directories/files and copies Folder-relative paths", async () => {
    const harness = await createHarness();
    const snapshotFilePath = path.join(harness.snapshotPath, "schemas", "a.json");
    const schemasPath = path.join(harness.snapshotPath, "schemas");

    await execute(COMMAND_IDS.open, harness.snapshotFile);
    expect(state.activeDoc).toBe(snapshotFilePath);
    expect(state.lastPreview).toBe(true);

    await execute(COMMAND_IDS.open, harness.schemasDirectory);
    expect(state.activeDoc).toBe(snapshotFilePath);
    expect(state.openRequests).not.toContain(schemasPath);
    expect(state.warnings.length).toBeGreaterThan(0);

    state.warnings = [];
    await execute(COMMAND_IDS.reveal, harness.snapshotRoot);
    await execute(COMMAND_IDS.reveal, harness.schemasDirectory);
    await execute(COMMAND_IDS.reveal, harness.snapshotFile);
    expect(state.reveals).toEqual([harness.snapshotPath, schemasPath, snapshotFilePath]);

    expect(await execute(COMMAND_IDS.copyRelativePath, harness.snapshotRoot)).toBe(SNAPSHOT_ROOT);
    expect(await execute(COMMAND_IDS.copyRelativePath, harness.schemasDirectory)).toBe(
      `${SNAPSHOT_ROOT}/schemas`,
    );
    expect(await execute(COMMAND_IDS.copyRelativePath, harness.snapshotFile)).toBe(
      `${SNAPSHOT_ROOT}/schemas/a.json`,
    );
    expect(state.clipboard).toBe(`${SNAPSHOT_ROOT}/schemas/a.json`);
  });

  it("allows Inspect on READY, BLOCKED and CORRUPT aliases without raw sources", async () => {
    const harness = await createHarness();
    await execute(COMMAND_IDS.inspectDependency, harness.readyAlias);
    await execute(COMMAND_IDS.inspectDependency, harness.blockedAlias);
    await execute(COMMAND_IDS.inspectDependency, harness.corruptAlias);
    const output = state.channelLines.join("\n");
    expect(output).toContain("alias: ready-demo");
    expect(output).toContain("status: READY");
    expect(output).toContain("alias: blocked-demo");
    expect(output).toContain("status: BLOCKED");
    expect(output).toContain("LOCKED_SNAPSHOT_MISSING");
    expect(output).toContain("alias: corrupt-demo");
    expect(output).toContain("status: CORRUPT");
    expect(output).toContain("LOCKED_SNAPSHOT_CORRUPT");
    expect(output).not.toContain('"upload"');

    for (const alias of [harness.blockedAlias, harness.corruptAlias]) {
      await execute(COMMAND_IDS.open, alias);
      await execute(COMMAND_IDS.reveal, alias);
      const copied = await execute(COMMAND_IDS.copyRelativePath, alias);
      expect(copied).toBeUndefined();
    }
    expect(state.activeDoc).toBeNull();
    expect(state.reveals).toEqual([]);
    expect(state.clipboard).toBe("sentinel-clipboard");
  });
});

describe("R3 commands · old nodes revalidate and fail closed", () => {
  async function expectNoAction(_harness: Harness, operation: () => Promise<void>): Promise<void> {
    const activeBefore = state.activeDoc;
    const revealsBefore = state.reveals.length;
    const opensBefore = state.openRequests.length;
    await operation();
    expect(state.activeDoc).toBe(activeBefore);
    expect(state.reveals).toHaveLength(revealsBefore);
    expect(state.openRequests).toHaveLength(opensBefore);
    expect(state.clipboard).toBe("sentinel-clipboard");
    expect(state.warnings.length).toBeGreaterThan(0);
    state.warnings = [];
  }

  it("refuses a tampered READY snapshot file for Open, Reveal and Copy", async () => {
    const harness = await createHarness();
    await appendFile(path.join(harness.snapshotPath, "schemas", "a.json"), "tampered", "utf8");
    await expectNoAction(harness, async () => {
      await execute(COMMAND_IDS.open, harness.snapshotFile);
    });
    await expectNoAction(harness, async () => {
      await execute(COMMAND_IDS.reveal, harness.snapshotFile);
    });
    await expectNoAction(harness, async () => {
      const copied = await execute(COMMAND_IDS.copyRelativePath, harness.snapshotFile);
      expect(copied).toBeUndefined();
    });

    state.channelLines = [];
    await execute(COMMAND_IDS.inspectDependency, harness.readyAlias);
    expect(state.channelLines.join("\n")).toContain("status: CORRUPT");
    expect(state.channelLines.join("\n")).toContain("LOCKED_SNAPSHOT_CORRUPT");
  });

  it("refuses a deleted READY snapshot file and reports BLOCKED", async () => {
    const harness = await createHarness();
    await rm(path.join(harness.snapshotPath, "schemas", "a.json"), { force: true });
    await expectNoAction(harness, async () => {
      await execute(COMMAND_IDS.open, harness.snapshotFile);
      await execute(COMMAND_IDS.reveal, harness.snapshotFile);
      expect(await execute(COMMAND_IDS.copyRelativePath, harness.snapshotFile)).toBeUndefined();
    });
    state.channelLines = [];
    await execute(COMMAND_IDS.inspectDependency, harness.readyAlias);
    expect(state.channelLines.join("\n")).toContain("status: BLOCKED");
    expect(state.channelLines.join("\n")).toContain("LOCKED_SNAPSHOT_MISSING");
  });

  it("refuses a snapshot directory replaced by a link", async () => {
    const harness = await createHarness();
    await rm(path.join(harness.snapshotPath, "schemas"), { recursive: true, force: true });
    await symlink(
      harness.outsidePath,
      path.join(harness.snapshotPath, "schemas"),
      process.platform === "win32" ? "junction" : "dir",
    );
    await expectNoAction(harness, async () => {
      await execute(COMMAND_IDS.open, harness.snapshotFile);
      await execute(COMMAND_IDS.reveal, harness.schemasDirectory);
      expect(await execute(COMMAND_IDS.copyRelativePath, harness.snapshotRoot)).toBeUndefined();
      expect(await execute(COMMAND_IDS.copyRelativePath, harness.snapshotFile)).toBeUndefined();
    });
  });

  it("rejects a crafted traversal target, an unknown Project and a removed Folder", async () => {
    const harness = await createHarness();
    const traversal = new ExplorerItem("escape", vscode.TreeItemCollapsibleState.None, {
      type: "dependencySnapshotFile",
      folderKey: harness.folder.uri.toString(),
      generation: 1,
      alias: "ready-demo",
      snapshotDigest: GOLDEN_DIGEST,
      relativePath: `${SNAPSHOT_ROOT}/../outside/secret.txt`,
    } as ExplorerNodePayload);
    await expectNoAction(harness, async () => {
      await execute(COMMAND_IDS.open, traversal);
      await execute(COMMAND_IDS.reveal, traversal);
      expect(await execute(COMMAND_IDS.copyRelativePath, traversal)).toBeUndefined();
    });

    const unknownProject = new ExplorerItem("unknown", vscode.TreeItemCollapsibleState.None, {
      type: "dependencySnapshotFile",
      folderKey: vscode.Uri.file(harness.outsidePath).toString(),
      generation: 1,
      alias: "ready-demo",
      snapshotDigest: GOLDEN_DIGEST,
      relativePath: `${SNAPSHOT_ROOT}/schemas/a.json`,
    } as ExplorerNodePayload);
    await expectNoAction(harness, async () => {
      await execute(COMMAND_IDS.open, unknownProject);
      expect(await execute(COMMAND_IDS.copyRelativePath, unknownProject)).toBeUndefined();
    });

    harness.setFolderCurrent(false);
    await expectNoAction(harness, async () => {
      await execute(COMMAND_IDS.open, harness.snapshotFile);
      await execute(COMMAND_IDS.reveal, harness.snapshotRoot);
      expect(await execute(COMMAND_IDS.copyRelativePath, harness.snapshotFile)).toBeUndefined();
    });
  });
});

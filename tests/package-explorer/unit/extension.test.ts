import { afterEach, describe, expect, it, vi } from "vitest";

const fixture = vi.hoisted(() => ({
  registeredCommands: [] as string[],
  registeredTreeViews: [] as string[],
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
  class TreeItem {
    label: unknown;
    collapsibleState: unknown;
    constructor(label: unknown, collapsibleState: unknown) {
      this.label = label;
      this.collapsibleState = collapsibleState;
    }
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
  class RelativePattern {
    constructor(
      readonly base: unknown,
      readonly pattern: string,
    ) {}
  }
  return {
    EventEmitter,
    TreeItem,
    ThemeIcon,
    ThemeColor,
    MarkdownString,
    RelativePattern,
    window: {
      createOutputChannel: () => ({
        name: "SKILL Package Explorer",
        appendLine: () => undefined,
        show: () => undefined,
        dispose: () => undefined,
      }),
      createTreeView: (id: string) => {
        fixture.registeredTreeViews.push(id);
        return { dispose: () => undefined };
      },
    },
    workspace: {
      workspaceFolders: [],
      workspaceFile: undefined,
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
      createFileSystemWatcher: () => ({
        onDidCreate: () => undefined,
        onDidChange: () => undefined,
        onDidDelete: () => undefined,
        dispose: () => undefined,
      }),
    },
    commands: {
      registerCommand: (id: string) => {
        fixture.registeredCommands.push(id);
        return { dispose: () => undefined };
      },
    },
    env: {
      clipboard: {
        writeText: async () => undefined,
      },
    },
  };
});

import {
  activate,
  DEPENDENCIES_VIEW_ID,
  SKILLS_VIEW_ID,
  TEST_SEAM_ENV,
} from "../../../extensions/package-explorer/src/extension";

const contexts: Array<{ subscriptions: Array<{ dispose(): void }> }> = [];

function context(): { subscriptions: Array<{ dispose(): void }> } {
  const value = { subscriptions: [] as Array<{ dispose(): void }> };
  contexts.push(value);
  return value;
}

afterEach(() => {
  delete process.env[TEST_SEAM_ENV];
  while (contexts.length > 0) {
    const current = contexts.pop();
    if (current === undefined) continue;
    for (const disposable of current.subscriptions) disposable.dispose();
  }
  fixture.registeredCommands = [];
  fixture.registeredTreeViews = [];
});

describe("activate() activation surface", () => {
  it("returns only the API v1 object in production (no integration seam)", () => {
    delete process.env[TEST_SEAM_ENV];
    const api = activate(context() as never);

    expect(Object.keys(api).sort()).toEqual([
      "apiVersion",
      "getDependencies",
      "listPackages",
      "listResources",
      "onDidChange",
      "refresh",
      "resolveResource",
    ]);
    expect("__integration" in api).toBe(false);
    expect(api.apiVersion).toBe(1);
    expect(fixture.registeredTreeViews.sort()).toEqual(
      [DEPENDENCIES_VIEW_ID, SKILLS_VIEW_ID].sort(),
    );
    expect(fixture.registeredCommands).toHaveLength(6);
  });

  it("attaches the test-only integration seam only when the Extension Host runner opts in", () => {
    process.env[TEST_SEAM_ENV] = "1";
    const api = activate(context() as never) as ReturnType<typeof activate> & {
      __integration?: {
        service: unknown;
        skillsProvider: unknown;
        dependenciesProvider: unknown;
        channel: unknown;
        commandIds: unknown;
      };
    };

    expect(api.apiVersion).toBe(1);
    expect(api.__integration).toBeDefined();
    expect(api.__integration?.service).toBeDefined();
    expect(api.__integration?.skillsProvider).toBeDefined();
    expect(api.__integration?.dependenciesProvider).toBeDefined();
    expect(api.__integration?.channel).toBeDefined();
    expect(api.__integration?.commandIds).toBeDefined();
  });
});

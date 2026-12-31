import { readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it, vi } from "vitest";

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
  };
});

import * as vscode from "vscode";
import { scanPackage } from "../../../extensions/package-explorer/src/discovery";
import type {
  FolderSnapshot,
  PackageExplorerService,
} from "../../../extensions/package-explorer/src/service";
import {
  DependenciesTreeProvider,
  type ExplorerItem,
  SkillsTreeProvider,
} from "../../../extensions/package-explorer/src/tree";
import type { ScannedDependencyReport } from "../../../extensions/package-explorer/src/types";
import {
  FIXTURE_WORKSPACES,
  readFixtureDependencies,
  readFixtureSettings,
} from "./snapshot-fixtures";

const GOLDEN_DIGEST = "sha256:2fe116aa838cfa3c6b5cd52fd4a535d7b4a15af28e2222bc0681b88c01f05e2f";

async function snapshotFor(
  name: string,
  dependencies?: ScannedDependencyReport,
): Promise<FolderSnapshot> {
  const workspacePath = realpathSync.native(path.join(FIXTURE_WORKSPACES, name));
  const settings = await readFixtureSettings(name);
  const scanned = await scanPackage({
    workspaceFolderPath: workspacePath,
    workspaceFolderName: name,
    skillsRoot: settings.skillsRoot,
  });
  const folder = {
    uri: vscode.Uri.file(workspacePath),
    name,
    index: 0,
  } as vscode.WorkspaceFolder;
  return {
    folder,
    key: folder.uri.toString(),
    generation: 1,
    scannedAt: 1,
    package: scanned,
    dependencies: dependencies ?? (await readFixtureDependencies(name, workspacePath)),
    configFingerprint: "tree-test",
  };
}

function serviceWith(snapshots: FolderSnapshot[]): PackageExplorerService {
  const byKey = new Map(snapshots.map((snapshot) => [snapshot.key, snapshot]));
  return {
    listFolders: () => snapshots.map((snapshot) => snapshot.folder),
    getSnapshot: (key: string) => byKey.get(key),
  } as unknown as PackageExplorerService;
}

function child(items: readonly ExplorerItem[], label: string): ExplorerItem {
  const found = items.find((item) => String(item.label) === label);
  if (found === undefined) {
    throw new Error(
      `Missing tree child ${label}; have ${items.map((item) => String(item.label)).join(", ")}`,
    );
  }
  return found;
}

describe("tree · R2 exact node identity and Skill resource URI", () => {
  it("uses skillPackage for READY and INCOMPLETE Skills and exposes their directory URI", async () => {
    const ready = await snapshotFor("root-a-skills-root");
    const incomplete = await snapshotFor("root-e-incomplete");
    const provider = new SkillsTreeProvider(serviceWith([ready, incomplete]));

    const projectRoot = provider.getChildren()[0];
    expect(projectRoot?.contextValue).toBe("projectRoot");
    const alpha = child(provider.getChildren(projectRoot), "alpha");
    expect(alpha.contextValue).toBe("skillPackage");
    expect(alpha.resourceUri).toBeInstanceOf(vscode.Uri);
    expect((alpha.resourceUri as vscode.Uri).fsPath).toBe(
      path.join(ready.package.physicalRoot, "skills", "alpha"),
    );

    const alphaChildren = provider.getChildren(alpha);
    expect(child(alphaChildren, "SKILL.md").contextValue).toBe("packageResourceFile");
    expect(child(alphaChildren, "SKILL.md").payload.type).toBe("resource");
    expect(child(alphaChildren, "references").contextValue).toBe("packageDirectory");

    const incompleteRoot = provider.getChildren()[1];
    const broken = child(provider.getChildren(incompleteRoot), "broken-frontmatter");
    expect(broken.contextValue).toBe("skillPackage");
    expect(String(broken.description)).toContain("INCOMPLETE");
    expect((broken.resourceUri as vscode.Uri).fsPath).toBe(
      path.join(incomplete.package.physicalRoot, "skills", "broken-frontmatter"),
    );
  });

  it("keeps standalone-root Skill identity as the Folder URI and does not fake a resource", async () => {
    const standalone = await snapshotFor("root-c-standalone");
    const provider = new SkillsTreeProvider(serviceWith([standalone]));
    const projectRoot = provider.getChildren()[0];
    const skill = child(provider.getChildren(projectRoot), "root-c-standalone");
    expect(skill.contextValue).toBe("skillPackage");
    expect((skill.resourceUri as vscode.Uri).toString()).toBe(standalone.folder.uri.toString());
    expect(standalone.package.rootMode).toBe("standalone-root");
    expect(standalone.package.skillsRootPath).toBe(standalone.package.physicalRoot);
  });

  it("uses distinct non-matching context values for project, links and status nodes", async () => {
    const ready = await snapshotFor("root-a-skills-root");
    const synthetic: FolderSnapshot = {
      ...ready,
      package: {
        ...ready.package,
        links: [
          {
            path: path.join(ready.package.physicalRoot, "skills", "alpha", "references", "link"),
            relativePath: "skills/alpha/references/link",
            name: "link",
            skillName: "alpha",
            scope: "skill",
            error: {
              code: "NOT_READABLE",
              message: "link refused",
            },
          },
        ],
      },
    };
    const provider = new SkillsTreeProvider(serviceWith([synthetic]));
    const projectRoot = provider.getChildren()[0];
    expect(projectRoot?.contextValue).toBe("projectRoot");
    const alpha = child(provider.getChildren(projectRoot), "alpha");
    const references = child(provider.getChildren(alpha), "references");
    const link = child(provider.getChildren(references), "link");
    expect(link.contextValue).toBe("diagnosticLink");
    expect(link.payload.type).toBe("link");
    expect(link.resourceUri).toBeUndefined();
  });

  it("uses status for diagnostics and never a broad prefix", async () => {
    const missingRoot = await snapshotFor("root-b-missing-root");
    const provider = new SkillsTreeProvider(serviceWith([missingRoot]));
    const projectRoot = provider.getChildren()[0];
    const status = child(
      provider.getChildren(projectRoot),
      `No Skill was found under ${missingRoot.package.skillsRootPath}`,
    );
    expect(status.contextValue).toBe("status");
    expect(status.payload.type).toBe("status");
  });
});

describe("tree · R3 READY snapshot directories and status-specific aliases", () => {
  it("shows only READY aliases with a real snapshot directory hierarchy", async () => {
    const rootH = await snapshotFor("root-h-dependencies");
    const provider = new DependenciesTreeProvider(serviceWith([rootH]));
    const projectRoot = provider.getChildren()[0];
    expect(projectRoot?.contextValue).toBe("projectRoot");
    const aliases = provider.getChildren(projectRoot);
    expect(aliases.map((item) => String(item.label))).toEqual([
      "ready-demo",
      "blocked-demo",
      "corrupt-demo",
    ]);
    const [ready, blocked, corrupt] = aliases;
    expect(ready?.contextValue).toBe("dependencyReady");
    expect(blocked?.contextValue).toBe("dependencyBlocked");
    expect(corrupt?.contextValue).toBe("dependencyCorrupt");
    expect(provider.getChildren(blocked)).toEqual([]);
    expect(provider.getChildren(corrupt)).toEqual([]);

    const rootDir = child(
      provider.getChildren(ready),
      `.skill-studio/dependencies/${GOLDEN_DIGEST.slice("sha256:".length)}`,
    );
    expect(rootDir.contextValue).toBe("dependencySnapshotDirectory");
    expect(rootDir.payload.type).toBe("dependencySnapshotDirectory");
    expect(rootDir.collapsibleState).toBe(vscode.TreeItemCollapsibleState.Collapsed);
    expect(
      (rootDir.resourceUri as vscode.Uri).fsPath.endsWith(
        path.join(".skill-studio", "dependencies", GOLDEN_DIGEST.slice("sha256:".length)),
      ),
    ).toBe(true);

    const schemas = child(provider.getChildren(rootDir), "schemas");
    expect(schemas.contextValue).toBe("dependencySnapshotDirectory");
    const files = provider.getChildren(schemas);
    expect(files.map((item) => String(item.label))).toEqual(["a.json", "z.json"]);
    for (const file of files) {
      expect(file.contextValue).toBe("dependencySnapshotFile");
      expect(file.payload.type).toBe("dependencySnapshotFile");
      expect(file.resourceUri).toBeInstanceOf(vscode.Uri);
    }
  });

  it("shows project-level invalid dependency configuration without fictional aliases", async () => {
    const orphan = await snapshotFor("root-m-orphan-lock");
    const provider = new DependenciesTreeProvider(serviceWith([orphan]));
    const projectRoot = provider.getChildren()[0];
    expect(projectRoot?.description).toBe("INVALID_PROJECT");
    const children = provider.getChildren(projectRoot);
    expect(children).toHaveLength(1);
    expect(children[0]?.payload.type).toBe("status");
    expect(children[0]?.contextValue).toBe("status");
    expect(String(children[0]?.label)).toContain("ORPHAN_LOCK");
    expect(children.some((item) => String(item.label) === "orphan-demo")).toBe(false);
  });
});

describe("manifest · exact context menu matrix without broad prefix regexes", () => {
  it("maps each command to the specified context values and keeps A1 read-only", () => {
    const pkg = JSON.parse(
      readFileSync(
        path.join(
          path.dirname(fileURLToPath(import.meta.url)),
          "..",
          "..",
          "..",
          "extensions",
          "package-explorer",
          "package.json",
        ),
        "utf8",
      ),
    ) as {
      contributes: {
        menus: {
          "view/item/context": Array<{ command: string; when: string }>;
          "view/title": Array<{ command: string; when: string }>;
          commandPalette: Array<{ command: string; when: string }>;
        };
      };
    };
    const itemMenus = pkg.contributes.menus["view/item/context"];
    expect(itemMenus.some((entry) => entry.when.includes("viewItem =~"))).toBe(false);

    const whenFor = (command: string, view: string) =>
      itemMenus
        .filter((entry) => entry.command === command && entry.when.includes(view))
        .map((entry) => entry.when);
    expect(whenFor("skillPackageExplorer.open", "skillPackageExplorer.skills")).toEqual([
      "view == skillPackageExplorer.skills && viewItem == packageResourceFile",
    ]);
    expect(whenFor("skillPackageExplorer.open", "skillPackageExplorer.dependencies")).toEqual([
      "view == skillPackageExplorer.dependencies && viewItem == dependencySnapshotFile",
    ]);
    expect(whenFor("skillPackageExplorer.inspectSkill", "skillPackageExplorer.skills")).toEqual([
      "view == skillPackageExplorer.skills && (viewItem == skillPackage || viewItem == diagnosticLink)",
    ]);
    expect(
      whenFor("skillPackageExplorer.inspectDependency", "skillPackageExplorer.dependencies"),
    ).toEqual([
      "view == skillPackageExplorer.dependencies && (viewItem == dependencyReady || viewItem == dependencyBlocked || viewItem == dependencyCorrupt || viewItem == dependencyInvalid)",
    ]);
  });
});

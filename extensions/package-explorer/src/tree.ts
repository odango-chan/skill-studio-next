/**
 * Native `TreeView` projections (A1 / I-03).
 *
 * Nodes never cache scan data. Every node carries only the workspace folder
 * key, the generation it was built from and the identity of the thing it points
 * at, so a stale node is detected instead of acting on a vanished file.
 */

import * as vscode from "vscode";

import type { FolderSnapshot, PackageExplorerService } from "./service";
import type { DependencyStatus, ResourceKind, ScannedLink, ScannedResource } from "./types";

/** Grouping of a Skill's resources, in display order. */
export type ResourceGroupKey = "references" | "scripts" | "schemas" | "other";

const RESOURCE_GROUP_ORDER: readonly ResourceGroupKey[] = [
  "references",
  "scripts",
  "schemas",
  "other",
];

const RESOURCE_GROUP_LABELS: Readonly<Record<ResourceGroupKey, string>> = {
  references: "references",
  scripts: "scripts",
  schemas: "schemas",
  other: "Other",
};

/** Identity-only tree payload. */
export type ExplorerNodePayload =
  | { readonly type: "package"; readonly folderKey: string; readonly generation: number }
  | {
      readonly type: "skill";
      readonly folderKey: string;
      readonly generation: number;
      readonly skillName: string;
    }
  | {
      readonly type: "group";
      readonly folderKey: string;
      readonly generation: number;
      readonly scope: "lib" | "output";
    }
  | {
      readonly type: "resourceGroup";
      readonly folderKey: string;
      readonly generation: number;
      readonly skillName: string;
      readonly group: ResourceGroupKey;
    }
  | {
      readonly type: "resource";
      readonly folderKey: string;
      readonly generation: number;
      readonly relativePath: string;
    }
  | {
      readonly type: "link";
      readonly folderKey: string;
      readonly generation: number;
      readonly relativePath: string;
    }
  | {
      readonly type: "status";
      readonly folderKey: string;
      readonly generation: number;
      readonly message: string;
    }
  | {
      readonly type: "dependency";
      readonly folderKey: string;
      readonly generation: number;
      readonly alias: string;
    }
  | {
      readonly type: "dependencyStatus";
      readonly folderKey: string;
      readonly generation: number;
      readonly alias: string;
    }
  | {
      readonly type: "dependencyFile";
      readonly folderKey: string;
      readonly generation: number;
      readonly alias: string;
      readonly path: string;
    };

/** Tree item that keeps the identity payload used by the commands. */
export class ExplorerItem extends vscode.TreeItem {
  readonly payload: ExplorerNodePayload;

  constructor(
    label: string,
    collapsibleState: vscode.TreeItemCollapsibleState,
    payload: ExplorerNodePayload,
  ) {
    super(label, collapsibleState);
    this.payload = payload;
  }
}

function truncate(value: string, limit = 160): string {
  return value.length <= limit ? value : `${value.slice(0, limit - 1)}…`;
}

function resourceIcon(kind: ResourceKind): vscode.ThemeIcon {
  switch (kind) {
    case "SkillEntry":
      return new vscode.ThemeIcon("markdown");
    case "Reference":
      return new vscode.ThemeIcon("book");
    case "Script":
      return new vscode.ThemeIcon("code");
    case "Schema":
      return new vscode.ThemeIcon("json");
    default:
      return new vscode.ThemeIcon("file");
  }
}

function dependencyStatusIcon(status: DependencyStatus): vscode.ThemeIcon {
  switch (status) {
    case "READY":
      return new vscode.ThemeIcon("pass-filled", new vscode.ThemeColor("testing.iconPassed"));
    case "BLOCKED":
      return new vscode.ThemeIcon("circle-slash", new vscode.ThemeColor("errorForeground"));
    case "CORRUPT":
      return new vscode.ThemeIcon("error", new vscode.ThemeColor("errorForeground"));
    default:
      return new vscode.ThemeIcon(
        "warning",
        new vscode.ThemeColor("problemsWarningIcon.foreground"),
      );
  }
}

function groupOf(kind: ResourceKind): ResourceGroupKey | undefined {
  switch (kind) {
    case "Reference":
      return "references";
    case "Script":
      return "scripts";
    case "Schema":
      return "schemas";
    case "Other":
      return "other";
    default:
      return undefined;
  }
}

function packageStatusDescription(snapshot: FolderSnapshot): string {
  const { package: scanned } = snapshot;
  if (scanned.status === "ERROR") return "ERROR";
  if (scanned.status === "EMPTY") return "no Skills";
  const incomplete = scanned.skills.filter((skill) => skill.status === "INCOMPLETE").length;
  const suffix = incomplete > 0 ? `, ${incomplete} incomplete` : "";
  return `${scanned.skills.length} Skill${scanned.skills.length === 1 ? "" : "s"}${suffix}`;
}

/** Build the `TreeItem` of one Project root, shared by both views. */
function createPackageItem(
  service: PackageExplorerService,
  folder: vscode.WorkspaceFolder,
  view: "skills" | "dependencies",
): ExplorerItem {
  const key = folder.uri.toString();
  const snapshot = service.getSnapshot(key);
  const expand =
    service.listFolders().length === 1
      ? vscode.TreeItemCollapsibleState.Expanded
      : vscode.TreeItemCollapsibleState.Collapsed;
  const item = new ExplorerItem(folder.name, expand, {
    type: "package",
    folderKey: key,
    generation: snapshot?.generation ?? -1,
  });
  item.id = `${view}:package:${key}`;
  item.iconPath = new vscode.ThemeIcon("package");
  item.contextValue = "skillPackageExplorer.package";
  item.tooltip = new vscode.MarkdownString(
    [
      `**Project** \`${folder.name}\``,
      "",
      `- Workspace folder: \`${folder.uri.fsPath}\``,
      snapshot === undefined
        ? "- Status: scanning…"
        : `- Status: ${snapshot.package.status} (${packageStatusDescription(snapshot)})`,
      snapshot === undefined ? "" : `- Root mode: ${snapshot.package.rootMode}`,
    ].join("\n"),
  );
  if (snapshot !== undefined) item.description = packageStatusDescription(snapshot);
  return item;
}

function createStatusItem(
  folderKey: string,
  generation: number,
  message: string,
  severity: "info" | "warning" | "error" = "warning",
): ExplorerItem {
  const item = new ExplorerItem(truncate(message), vscode.TreeItemCollapsibleState.None, {
    type: "status",
    folderKey,
    generation,
    message,
  });
  item.contextValue = "skillPackageExplorer.status";
  item.iconPath =
    severity === "error"
      ? new vscode.ThemeIcon("error", new vscode.ThemeColor("errorForeground"))
      : new vscode.ThemeIcon("info", new vscode.ThemeColor("problemsWarningIcon.foreground"));
  item.tooltip = message;
  return item;
}

function createLinkItem(folderKey: string, generation: number, link: ScannedLink): ExplorerItem {
  const item = new ExplorerItem(link.name, vscode.TreeItemCollapsibleState.None, {
    type: "link",
    folderKey,
    generation,
    relativePath: link.relativePath,
  });
  item.id = `link:${folderKey}:${link.relativePath}`;
  item.contextValue = "skillPackageExplorer.link";
  item.description = `${link.error.code} (not followed)`;
  item.iconPath = new vscode.ThemeIcon("link", new vscode.ThemeColor("errorForeground"));
  item.tooltip = new vscode.MarkdownString(
    [
      `**${link.name}**`,
      "",
      `- ${link.scope} scope`,
      `- ${link.error.code}: ${link.error.message}`,
    ].join("\n"),
  );
  return item;
}

function createResourceItem(
  folderKey: string,
  generation: number,
  resource: ScannedResource,
): ExplorerItem {
  const collapsible = vscode.TreeItemCollapsibleState.None;
  const item = new ExplorerItem(resource.name, collapsible, {
    type: "resource",
    folderKey,
    generation,
    relativePath: resource.relativePath,
  });
  item.id = `resource:${folderKey}:${resource.relativePath}`;
  item.contextValue =
    resource.kind === "SkillEntry"
      ? "skillPackageExplorer.skillEntry"
      : "skillPackageExplorer.resource";
  item.iconPath = resourceIcon(resource.kind);
  item.resourceUri = vscode.Uri.file(resource.path);
  item.description = resource.relativePath;
  item.tooltip = new vscode.MarkdownString(
    [
      `**${resource.name}**`,
      "",
      `- Kind: ${resource.kind}`,
      `- Path: \`${resource.relativePath}\``,
      `- Skill: ${resource.skillName ?? "(project level)"}`,
    ].join("\n"),
  );
  return item;
}

/** Skills view: Project → Skill → SKILL.md / references / scripts / schemas / Other. */
export class SkillsTreeProvider implements vscode.TreeDataProvider<ExplorerItem> {
  private readonly emitter = new vscode.EventEmitter<ExplorerItem | undefined>();
  readonly onDidChangeTreeData = this.emitter.event;

  constructor(private readonly service: PackageExplorerService) {}

  refresh(): void {
    this.emitter.fire(undefined);
  }

  dispose(): void {
    this.emitter.dispose();
  }

  getTreeItem(element: ExplorerItem): vscode.TreeItem {
    return element;
  }

  getChildren(element?: ExplorerItem): ExplorerItem[] {
    if (element === undefined) {
      return this.service
        .listFolders()
        .map((folder) => createPackageItem(this.service, folder, "skills"));
    }
    const payload = element.payload;
    const snapshot = this.service.getSnapshot(payload.folderKey);
    if (snapshot === undefined) return [];
    if (payload.generation !== snapshot.generation) return [];
    switch (payload.type) {
      case "package":
        return this.packageChildren(snapshot);
      case "skill":
        return this.skillChildren(snapshot, payload.skillName);
      case "group": {
        const resources = snapshot.package.resources.filter(
          (resource) => resource.scope === payload.scope,
        );
        const links = snapshot.package.links.filter((link) => link.scope === payload.scope);
        return [
          ...resources.map((resource) =>
            createResourceItem(payload.folderKey, snapshot.generation, resource),
          ),
          ...links.map((link) => createLinkItem(payload.folderKey, snapshot.generation, link)),
        ];
      }
      case "resourceGroup":
        return snapshot.package.resources
          .filter(
            (resource) =>
              resource.skillName === payload.skillName && groupOf(resource.kind) === payload.group,
          )
          .map((resource) => createResourceItem(payload.folderKey, snapshot.generation, resource));
      default:
        return [];
    }
  }

  private packageChildren(snapshot: FolderSnapshot): ExplorerItem[] {
    const folderKey = snapshot.key;
    const generation = snapshot.generation;
    const items: ExplorerItem[] = [];
    for (const skill of snapshot.package.skills) {
      const item = new ExplorerItem(skill.name, vscode.TreeItemCollapsibleState.Collapsed, {
        type: "skill",
        folderKey,
        generation,
        skillName: skill.name,
      });
      item.id = `skill:${folderKey}:${skill.name}`;
      item.contextValue = "skillPackageExplorer.skill";
      item.iconPath =
        skill.status === "INCOMPLETE"
          ? new vscode.ThemeIcon("warning", new vscode.ThemeColor("problemsWarningIcon.foreground"))
          : new vscode.ThemeIcon("mortar-board");
      if (skill.status === "INCOMPLETE") item.description = "INCOMPLETE";
      item.tooltip = new vscode.MarkdownString(
        [
          `**Skill** \`${skill.name}\``,
          "",
          `- Status: ${skill.status}`,
          skill.error === null ? "" : `- ${skill.error.code}: ${skill.error.message}`,
        ].join("\n"),
      );
      items.push(item);
    }
    if (snapshot.package.projectLibPath !== null) {
      items.push(
        this.projectGroupItem(folderKey, generation, "lib", snapshot.package.projectLibPath),
      );
    }
    if (snapshot.package.projectOutputPath !== null) {
      items.push(
        this.projectGroupItem(folderKey, generation, "output", snapshot.package.projectOutputPath),
      );
    }
    for (const link of snapshot.package.links) {
      if (link.scope === "package-root") items.push(createLinkItem(folderKey, generation, link));
    }
    if (snapshot.package.error !== null) {
      items.push(
        createStatusItem(
          folderKey,
          generation,
          `${snapshot.package.error.code}: ${snapshot.package.error.message}`,
          "error",
        ),
      );
    } else if (snapshot.package.skills.length === 0) {
      const root = snapshot.package.skillsRootPath ?? "(missing)";
      items.push(
        createStatusItem(folderKey, generation, `No Skill was found under ${root}`, "info"),
      );
    }
    return items;
  }

  private projectGroupItem(
    folderKey: string,
    generation: number,
    scope: "lib" | "output",
    absolutePath: string,
  ): ExplorerItem {
    const item = new ExplorerItem(scope, vscode.TreeItemCollapsibleState.Collapsed, {
      type: "group",
      folderKey,
      generation,
      scope,
    });
    item.id = `${scope}:${folderKey}`;
    item.contextValue = `skillPackageExplorer.${scope}`;
    item.iconPath = new vscode.ThemeIcon("folder-library");
    item.description = vscode.workspace.asRelativePath(absolutePath);
    item.tooltip = new vscode.MarkdownString(`**Project ${scope}**\n\n\`${absolutePath}\``);
    return item;
  }

  private skillChildren(snapshot: FolderSnapshot, skillName: string): ExplorerItem[] {
    const folderKey = snapshot.key;
    const generation = snapshot.generation;
    const skill = snapshot.package.skills.find((candidate) => candidate.name === skillName);
    if (skill === undefined) return [];
    const items: ExplorerItem[] = [];
    const resources = snapshot.package.resources.filter(
      (resource) => resource.skillName === skillName,
    );
    for (const entry of resources.filter((resource) => resource.kind === "SkillEntry")) {
      items.push(createResourceItem(folderKey, generation, entry));
    }
    for (const group of RESOURCE_GROUP_ORDER) {
      const count = resources.filter((resource) => groupOf(resource.kind) === group).length;
      if (count === 0) continue;
      const item = new ExplorerItem(
        RESOURCE_GROUP_LABELS[group],
        vscode.TreeItemCollapsibleState.Collapsed,
        { type: "resourceGroup", folderKey, generation, skillName, group },
      );
      item.id = `group:${folderKey}:${skillName}:${group}`;
      item.contextValue = "skillPackageExplorer.resourceGroup";
      item.iconPath = new vscode.ThemeIcon("folder");
      item.description = String(count);
      items.push(item);
    }
    for (const link of snapshot.package.links) {
      if (link.skillName === skillName) items.push(createLinkItem(folderKey, generation, link));
    }
    if (skill.error !== null) {
      items.push(
        createStatusItem(
          folderKey,
          generation,
          `${skill.error.code}: ${skill.error.message}`,
          skill.status === "INCOMPLETE" ? "warning" : "info",
        ),
      );
    }
    return items;
  }
}

/** Dependencies view: Project → Dependency Alias → Status → Snapshot content. */
export class DependenciesTreeProvider implements vscode.TreeDataProvider<ExplorerItem> {
  private readonly emitter = new vscode.EventEmitter<ExplorerItem | undefined>();
  readonly onDidChangeTreeData = this.emitter.event;

  constructor(private readonly service: PackageExplorerService) {}

  refresh(): void {
    this.emitter.fire(undefined);
  }

  dispose(): void {
    this.emitter.dispose();
  }

  getTreeItem(element: ExplorerItem): vscode.TreeItem {
    return element;
  }

  getChildren(element?: ExplorerItem): ExplorerItem[] {
    if (element === undefined) {
      return this.service
        .listFolders()
        .map((folder) => createPackageItem(this.service, folder, "dependencies"));
    }
    const payload = element.payload;
    const snapshot = this.service.getSnapshot(payload.folderKey);
    if (snapshot === undefined) return [];
    if (payload.generation !== snapshot.generation) return [];
    switch (payload.type) {
      case "package":
        return this.packageChildren(snapshot);
      case "dependency": {
        const dependency = snapshot.dependencies.dependencies.find(
          (candidate) => candidate.alias === payload.alias,
        );
        if (dependency === undefined) return [];
        const items: ExplorerItem[] = [];
        const statusItem = new ExplorerItem(
          dependency.status,
          vscode.TreeItemCollapsibleState.None,
          {
            type: "dependencyStatus",
            folderKey: snapshot.key,
            generation: snapshot.generation,
            alias: payload.alias,
          },
        );
        statusItem.id = `dependencyStatus:${snapshot.key}:${payload.alias}`;
        statusItem.contextValue = "skillPackageExplorer.dependencyStatus";
        statusItem.iconPath = dependencyStatusIcon(dependency.status);
        statusItem.description = dependency.diagnostic?.code ?? dependency.kind ?? "";
        statusItem.tooltip = new vscode.MarkdownString(
          [
            `**${payload.alias}** — ${dependency.status}`,
            "",
            dependency.diagnostic === null
              ? "- Declaration, lock, manifest, files and digest are consistent"
              : `- ${dependency.diagnostic.code}: ${dependency.diagnostic.message}`,
          ].join("\n"),
        );
        items.push(statusItem);
        for (const file of dependency.files) {
          const fileItem = new ExplorerItem(file.path, vscode.TreeItemCollapsibleState.None, {
            type: "dependencyFile",
            folderKey: snapshot.key,
            generation: snapshot.generation,
            alias: payload.alias,
            path: file.path,
          });
          fileItem.id = `dependencyFile:${snapshot.key}:${payload.alias}:${file.path}`;
          fileItem.contextValue = "skillPackageExplorer.dependencyFile";
          fileItem.iconPath = new vscode.ThemeIcon("lock");
          fileItem.description = `${file.size} B`;
          fileItem.tooltip = new vscode.MarkdownString(
            [
              `**${file.path}**`,
              "",
              `- Size: ${file.size} B`,
              `- SHA-256: \`${file.sha256}\``,
            ].join("\n"),
          );
          items.push(fileItem);
        }
        return items;
      }
      default:
        return [];
    }
  }

  private packageChildren(snapshot: FolderSnapshot): ExplorerItem[] {
    const folderKey = snapshot.key;
    const generation = snapshot.generation;
    const dependencies = snapshot.dependencies.dependencies;
    if (dependencies.length === 0) {
      return [
        createStatusItem(
          folderKey,
          generation,
          `No dependency is declared (status ${snapshot.dependencies.status})`,
          snapshot.dependencies.status === "READY" ? "info" : "warning",
        ),
      ];
    }
    const items: ExplorerItem[] = [];
    for (const dependency of dependencies) {
      const item = new ExplorerItem(dependency.alias, vscode.TreeItemCollapsibleState.Collapsed, {
        type: "dependency",
        folderKey,
        generation,
        alias: dependency.alias,
      });
      item.id = `dependency:${folderKey}:${dependency.alias}`;
      item.contextValue = "skillPackageExplorer.dependency";
      item.iconPath = dependencyStatusIcon(dependency.status);
      item.description = dependency.kind ?? "";
      item.tooltip = new vscode.MarkdownString(
        [
          `**Dependency** \`${dependency.alias}\``,
          "",
          `- Status: ${dependency.status}`,
          `- Kind: ${dependency.kind ?? "(invalid)"}`,
          dependency.snapshotDigest === null ? "" : `- Digest: \`${dependency.snapshotDigest}\``,
        ].join("\n"),
      );
      items.push(item);
    }
    for (const diagnostic of snapshot.dependencies.diagnostics) {
      items.push(
        createStatusItem(
          folderKey,
          generation,
          `${diagnostic.code}: ${diagnostic.message}`,
          "error",
        ),
      );
    }
    return items;
  }
}

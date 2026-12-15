/**
 * Native `TreeView` projections (A1 / I-03).
 *
 * Nodes never cache scan data. Every node carries only the workspace folder
 * key, the generation it was built from and the identity of the thing it points
 * at, so a stale node is detected instead of acting on a vanished file.
 */

import path from "node:path";
import * as vscode from "vscode";

import { toRelativePosix } from "./paths";
import type { FolderSnapshot, PackageExplorerService } from "./service";
import type {
  DependencyStatus,
  ResourceKind,
  ScannedIssue,
  ScannedLink,
  ScannedResource,
} from "./types";

/** Legacy grouping key retained for persisted/old payload compatibility. */
export type ResourceGroupKey = "references" | "scripts" | "schemas" | "other";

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
      readonly isDirectory: boolean;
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

function resourceIcon(kind: ResourceKind, isDirectory: boolean): vscode.ThemeIcon {
  if (isDirectory) return new vscode.ThemeIcon("folder");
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

function packageStatusDescription(snapshot: FolderSnapshot): string {
  const { package: scanned } = snapshot;
  if (scanned.status === "ERROR") return "ERROR";
  if (scanned.status === "EMPTY") return "no Skills";
  const incomplete = scanned.skills.filter((skill) => skill.status === "INCOMPLETE").length;
  const suffix = incomplete > 0 ? `, ${incomplete} incomplete` : "";
  const base = `${scanned.skills.length} Skill${scanned.skills.length === 1 ? "" : "s"}${suffix}`;
  return scanned.status === "PARTIAL" ? `PARTIAL, ${base}` : base;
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
      view === "dependencies" && snapshot !== undefined
        ? `- Dependencies: ${snapshot.dependencies.status}`
        : "",
    ].join("\n"),
  );
  if (snapshot !== undefined) {
    const dependencyProjectInvalid = view === "dependencies" && snapshot.dependencies.configInvalid;
    if (dependencyProjectInvalid) {
      // FD-A-01 §3.9: a Project-level dependency configuration failure is shown
      // at the Project root; no fictional alias is created.
      item.description = "INVALID_PROJECT";
      item.iconPath = new vscode.ThemeIcon("warning", new vscode.ThemeColor("errorForeground"));
    } else {
      item.description = packageStatusDescription(snapshot);
    }
  }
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
  const collapsible = resource.isDirectory
    ? vscode.TreeItemCollapsibleState.Collapsed
    : vscode.TreeItemCollapsibleState.None;
  const item = new ExplorerItem(resource.name, collapsible, {
    type: "resource",
    folderKey,
    generation,
    relativePath: resource.relativePath,
    isDirectory: resource.isDirectory,
  });
  item.id = `resource:${folderKey}:${resource.relativePath}`;
  item.contextValue = resource.isDirectory
    ? "skillPackageExplorer.directory"
    : resource.kind === "SkillEntry"
      ? "skillPackageExplorer.skillEntry"
      : "skillPackageExplorer.resource";
  item.iconPath = resourceIcon(resource.kind, resource.isDirectory);
  item.resourceUri = vscode.Uri.file(resource.path);
  item.description = resource.relativePath;
  item.tooltip = new vscode.MarkdownString(
    [
      `**${resource.name}**`,
      "",
      `- Kind: ${resource.kind}`,
      `- Type: ${resource.isDirectory ? "directory" : "file"}`,
      `- Path: \`${resource.relativePath}\``,
      `- Skill: ${resource.skillName ?? "(project level)"}`,
    ].join("\n"),
  );
  return item;
}

function parentRelativePath(relativePath: string): string {
  const parent = path.posix.dirname(relativePath);
  return parent === "." ? "" : parent;
}

/**
 * Directory that owns a link/issue node. Links and issues attach to the
 * closest rendered directory resource; the Skill root itself and the
 * `skillsRoot` container are rendered by the parent view node.
 */
function attachedDirectory(
  relativePath: string,
  skillRootRelative: string,
  directoryPaths: ReadonlySet<string>,
): string | undefined {
  const parent = parentRelativePath(relativePath);
  if (parent === "" || parent === skillRootRelative) return undefined;
  return directoryPaths.has(parent) ? parent : undefined;
}

function directoryPathsOf(snapshot: FolderSnapshot): ReadonlySet<string> {
  return new Set(
    snapshot.package.resources
      .filter((resource) => resource.isDirectory)
      .map((resource) => resource.relativePath),
  );
}

function createIssueItem(folderKey: string, generation: number, issue: ScannedIssue): ExplorerItem {
  return createStatusItem(
    folderKey,
    generation,
    `${issue.error.code}: ${issue.error.message} (${issue.relativePath})`,
    "warning",
  );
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
      case "resource": {
        const resource = snapshot.package.resources.find(
          (candidate) => candidate.relativePath === payload.relativePath && candidate.isDirectory,
        );
        return resource === undefined ? [] : this.directoryChildren(snapshot, resource);
      }
      default:
        return [];
    }
  }

  private packageChildren(snapshot: FolderSnapshot): ExplorerItem[] {
    const folderKey = snapshot.key;
    const generation = snapshot.generation;
    const items: ExplorerItem[] = [];
    for (const skill of snapshot.package.skills) {
      items.push(this.skillItem(folderKey, generation, skill));
    }
    const directoryPaths = directoryPathsOf(snapshot);
    for (const resource of snapshot.package.resources) {
      if (resource.skillName !== null || !resource.isDirectory) continue;
      if (parentRelativePath(resource.relativePath) !== "") continue;
      items.push(createResourceItem(folderKey, generation, resource));
    }
    for (const link of snapshot.package.links) {
      if (link.skillName !== null) continue;
      if (attachedDirectory(link.relativePath, "", directoryPaths) !== undefined) continue;
      items.push(createLinkItem(folderKey, generation, link));
    }
    for (const issue of snapshot.package.issues) {
      if (issue.skillName !== null) continue;
      if (attachedDirectory(issue.relativePath, "", directoryPaths) !== undefined) continue;
      items.push(createIssueItem(folderKey, generation, issue));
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

  private skillItem(
    folderKey: string,
    generation: number,
    skill: FolderSnapshot["package"]["skills"][number],
  ): ExplorerItem {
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
    return item;
  }

  private skillChildren(snapshot: FolderSnapshot, skillName: string): ExplorerItem[] {
    const folderKey = snapshot.key;
    const generation = snapshot.generation;
    const skill = snapshot.package.skills.find((candidate) => candidate.name === skillName);
    if (skill === undefined) return [];
    const skillRootRelative = toRelativePosix(snapshot.package.physicalRoot, skill.path);
    const directoryPaths = directoryPathsOf(snapshot);
    const resources = snapshot.package.resources.filter(
      (resource) => resource.skillName === skillName && resource.relativePath !== skillRootRelative,
    );
    const direct = resources
      .filter((resource) => parentRelativePath(resource.relativePath) === skillRootRelative)
      .sort((left, right) => {
        if (left.kind === "SkillEntry" && right.kind !== "SkillEntry") return -1;
        if (right.kind === "SkillEntry" && left.kind !== "SkillEntry") return 1;
        return left.relativePath < right.relativePath
          ? -1
          : left.relativePath > right.relativePath
            ? 1
            : 0;
      });
    const items: ExplorerItem[] = direct.map((resource) =>
      createResourceItem(folderKey, generation, resource),
    );
    for (const link of snapshot.package.links) {
      if (link.skillName !== skillName) continue;
      if (attachedDirectory(link.relativePath, skillRootRelative, directoryPaths) !== undefined) {
        continue;
      }
      items.push(createLinkItem(folderKey, generation, link));
    }
    for (const issue of snapshot.package.issues) {
      if (issue.skillName !== skillName) continue;
      if (attachedDirectory(issue.relativePath, skillRootRelative, directoryPaths) !== undefined) {
        continue;
      }
      items.push(createIssueItem(folderKey, generation, issue));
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

  private directoryChildren(snapshot: FolderSnapshot, directory: ScannedResource): ExplorerItem[] {
    const folderKey = snapshot.key;
    const generation = snapshot.generation;
    const resources = snapshot.package.resources
      .filter(
        (resource) =>
          resource.relativePath !== directory.relativePath &&
          parentRelativePath(resource.relativePath) === directory.relativePath,
      )
      .sort((left, right) =>
        left.relativePath < right.relativePath
          ? -1
          : left.relativePath > right.relativePath
            ? 1
            : 0,
      );
    const items: ExplorerItem[] = resources.map((resource) =>
      createResourceItem(folderKey, generation, resource),
    );
    for (const link of snapshot.package.links) {
      if (parentRelativePath(link.relativePath) !== directory.relativePath) continue;
      items.push(createLinkItem(folderKey, generation, link));
    }
    for (const issue of snapshot.package.issues) {
      if (parentRelativePath(issue.relativePath) !== directory.relativePath) continue;
      items.push(createIssueItem(folderKey, generation, issue));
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
        statusItem.description = dependency.diagnostic?.code ?? dependency.kind;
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
    // A Project-level configuration failure (orphan Lock, duplicate ids, bad
    // lock version/shape) is shown at the Project root. A single dependency
    // may still be INVALID_PROJECT while the rest of the list stays visible.
    if (snapshot.dependencies.configInvalid) {
      const diagnostic = snapshot.dependencies.diagnostics[0];
      return [
        createStatusItem(
          folderKey,
          generation,
          diagnostic === undefined
            ? "PROJECT_CONFIG_INVALID: dependency configuration is invalid"
            : `${diagnostic.code}: ${diagnostic.message}`,
          "error",
        ),
      ];
    }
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
      item.description = dependency.kind;
      item.tooltip = new vscode.MarkdownString(
        [
          `**Dependency** \`${dependency.alias}\``,
          "",
          `- Status: ${dependency.status}`,
          `- Kind: ${dependency.kind}`,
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

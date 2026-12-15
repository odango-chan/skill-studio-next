/**
 * Native navigation commands (A1 / I-03).
 *
 * Every command re-validates the URI, its existence and its ownership before it
 * acts. A node built from an older generation is refused instead of silently
 * acting on a path that may have moved. Diagnostic link nodes can never be
 * opened, revealed or copied; they support `Inspect` only.
 */

import path from "node:path";
import * as vscode from "vscode";

import { summarizeDependencySource } from "./api";
import { toRelativePosix, walkControlledPath } from "./paths";
import type { FolderSnapshot, PackageExplorerService } from "./service";
import type { ExplorerNodePayload } from "./tree";
import { ExplorerItem } from "./tree";
import type { ExplorerApiV1, ScannedResource } from "./types";
import { ExplorerError } from "./types";

/** Command identifiers contributed by this extension. */
export const COMMAND_IDS = {
  open: "skillPackageExplorer.open",
  reveal: "skillPackageExplorer.reveal",
  copyRelativePath: "skillPackageExplorer.copyRelativePath",
  refresh: "skillPackageExplorer.refresh",
  inspectSkill: "skillPackageExplorer.inspectSkill",
  inspectDependency: "skillPackageExplorer.inspectDependency",
} as const;

/** Dependencies injected into the command handlers. */
export interface CommandContext {
  readonly service: PackageExplorerService;
  readonly api: ExplorerApiV1;
  readonly channel: vscode.OutputChannel;
}

type UriPayload = { readonly type: "uri"; readonly uri: vscode.Uri };

function parseArgument(argument: unknown): ExplorerNodePayload | UriPayload | undefined {
  if (argument instanceof ExplorerItem) return argument.payload;
  if (argument instanceof vscode.Uri) return { type: "uri", uri: argument };
  if (argument !== null && typeof argument === "object") {
    const candidate = argument as { payload?: unknown; uri?: unknown };
    if (candidate.payload !== undefined && typeof candidate.payload === "object") {
      const payload = candidate.payload as { type?: unknown; folderKey?: unknown };
      if (typeof payload.type === "string" && typeof payload.folderKey === "string") {
        return candidate.payload as ExplorerNodePayload;
      }
    }
    if (candidate.uri instanceof vscode.Uri) return { type: "uri", uri: candidate.uri };
  }
  return undefined;
}

function warn(message: string): void {
  void vscode.window.showWarningMessage(`SKILL Package Explorer: ${message}`);
}

interface ResolvedSnapshot {
  readonly snapshot: FolderSnapshot;
}

function resolveSnapshot(
  service: PackageExplorerService,
  payload: ExplorerNodePayload,
): ResolvedSnapshot | undefined {
  const snapshot = service.getSnapshot(payload.folderKey);
  if (snapshot === undefined) {
    warn("this Package has not been scanned yet. Refresh the view and try again.");
    return undefined;
  }
  if (payload.generation !== snapshot.generation) {
    warn("this item is stale because the Package changed. Refresh the view and try again.");
    return undefined;
  }
  return { snapshot };
}

function findResource(snapshot: FolderSnapshot, relativePath: string): ScannedResource | undefined {
  return snapshot.package.resources.find((resource) => resource.relativePath === relativePath);
}

async function assertControlledResourceFile(
  snapshot: FolderSnapshot,
  relativePath: string,
): Promise<boolean> {
  const probe = await walkControlledPath(snapshot.package.physicalRoot, relativePath.split("/"), {
    expect: "file",
    allowMissingFinal: true,
  });
  if (probe.ok && probe.kind === "file") return true;
  if (probe.kind === "missing") {
    warn("the file no longer exists. Refresh the view and try again.");
    return false;
  }
  if (probe.kind === "link") {
    warn("links and junctions are never opened, revealed or copied.");
    return false;
  }
  warn("the target is not a regular, non-link file.");
  return false;
}

async function assertControlledDirectory(
  snapshot: FolderSnapshot,
  absolutePath: string,
): Promise<boolean> {
  const relative = path.relative(snapshot.package.physicalRoot, absolutePath);
  if (relative === "") return true;
  if (path.isAbsolute(relative) || relative.startsWith(`..${path.sep}`) || relative === "..") {
    warn("the directory is outside the Project boundary.");
    return false;
  }
  const probe = await walkControlledPath(snapshot.package.physicalRoot, relative.split(path.sep), {
    expect: "directory",
    allowMissingFinal: true,
  });
  if (probe.ok && probe.kind === "directory") return true;
  if (probe.kind === "missing") {
    warn("the directory no longer exists. Refresh the view and try again.");
    return false;
  }
  if (probe.kind === "link") {
    warn("links and junctions are never opened, revealed or copied.");
    return false;
  }
  warn("the target is not a regular, non-link directory.");
  return false;
}

export function registerExplorerCommands(
  context: vscode.ExtensionContext,
  dependencies: CommandContext,
): void {
  const { service, api, channel } = dependencies;

  const resolveResourcePayload = async (
    argument: unknown,
  ): Promise<{ snapshot: FolderSnapshot; resource: ScannedResource } | undefined> => {
    const parsed = parseArgument(argument);
    if (parsed === undefined) {
      warn("select an item in the SKILL Package Explorer first.");
      return undefined;
    }
    if (parsed.type === "uri") {
      try {
        const resource = await api.resolveResource(parsed.uri);
        if (resource === undefined) {
          warn("the URI is not a resource of a discovered Package.");
          return undefined;
        }
        const snapshot = await findSnapshotForWorkspace(service, resource.workspaceUri);
        const scanned =
          snapshot === undefined ? undefined : findResource(snapshot, resource.relativePath);
        if (snapshot === undefined || scanned === undefined) {
          warn("the URI is not a resource of a discovered Package.");
          return undefined;
        }
        return { snapshot, resource: scanned };
      } catch (error) {
        warn(error instanceof Error ? error.message : String(error));
        return undefined;
      }
    }
    const resolved = resolveSnapshot(service, parsed);
    if (resolved === undefined) return undefined;
    if (parsed.type !== "resource") {
      // Directory-like nodes only expand; they never call showTextDocument.
      return undefined;
    }
    const resource = findResource(resolved.snapshot, parsed.relativePath);
    if (resource === undefined) {
      warn("this resource is no longer part of the Package. Refresh the view and try again.");
      return undefined;
    }
    return { snapshot: resolved.snapshot, resource };
  };

  context.subscriptions.push(
    vscode.commands.registerCommand(COMMAND_IDS.open, async (argument?: unknown) => {
      const target = await resolveResourcePayload(argument);
      if (target === undefined) return;
      if (target.resource.isDirectory) {
        warn("a directory can be expanded, revealed or copied, but not opened as a file.");
        return;
      }
      if (!(await assertControlledResourceFile(target.snapshot, target.resource.relativePath)))
        return;
      try {
        const document = await vscode.workspace.openTextDocument(target.resource.path);
        await vscode.window.showTextDocument(document, { preview: false });
      } catch (error) {
        warn(
          `the file could not be opened: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }),

    vscode.commands.registerCommand(COMMAND_IDS.reveal, async (argument?: unknown) => {
      const uri = await resolveRevealUri(service, api, argument);
      if (uri === undefined) return;
      try {
        await vscode.commands.executeCommand("revealInExplorer", uri);
      } catch (error) {
        warn(
          `the file could not be revealed: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }),

    vscode.commands.registerCommand(COMMAND_IDS.copyRelativePath, async (argument?: unknown) => {
      const relativePath = await resolveRelativePath(service, argument);
      if (relativePath === undefined) return undefined;
      await vscode.env.clipboard.writeText(relativePath);
      // The copied value is also the command result so callers and acceptance
      // tests can observe it without reading the OS clipboard.
      return relativePath;
    }),

    vscode.commands.registerCommand(COMMAND_IDS.refresh, async () => {
      await api.refresh();
    }),

    vscode.commands.registerCommand(COMMAND_IDS.inspectSkill, (argument?: unknown) => {
      const parsed = parseArgument(argument);
      if (parsed === undefined) {
        warn("select a Skill or a link node first.");
        return;
      }
      if (parsed.type === "link") {
        const snapshot = service.getSnapshot(parsed.folderKey);
        if (snapshot === undefined) return;
        const link = snapshot.package.links.find(
          (candidate) => candidate.relativePath === parsed.relativePath,
        );
        if (link === undefined) return;
        channel.appendLine("=== Package Explorer · Link diagnostic ===");
        channel.appendLine(`project: ${snapshot.folder.name}`);
        channel.appendLine(`path: ${link.relativePath}`);
        channel.appendLine(`scope: ${link.scope}`);
        channel.appendLine(`skill: ${link.skillName ?? "(project level)"}`);
        channel.appendLine(`code: ${link.error.code}`);
        channel.appendLine(`message: ${link.error.message}`);
        channel.appendLine("policy: links and junctions are never followed, read or recursed into");
        channel.appendLine("");
        channel.show(true);
        return;
      }
      if (parsed.type !== "skill") {
        warn("Inspect Skill requires a Skill node.");
        return;
      }
      const resolved = resolveSnapshot(service, parsed);
      if (resolved === undefined) return;
      const { snapshot } = resolved;
      const skill = snapshot.package.skills.find(
        (candidate) => candidate.name === parsed.skillName,
      );
      if (skill === undefined) {
        warn("this Skill is no longer part of the Package. Refresh the view and try again.");
        return;
      }
      const resources = snapshot.package.resources.filter(
        (resource) => resource.skillName === skill.name,
      );
      const counts = new Map<string, number>();
      for (const resource of resources) {
        counts.set(resource.kind, (counts.get(resource.kind) ?? 0) + 1);
      }
      channel.appendLine("=== Package Explorer · Skill inspection ===");
      channel.appendLine(`project: ${snapshot.folder.name}`);
      channel.appendLine(`skill: ${skill.name}`);
      channel.appendLine(`status: ${skill.status}`);
      channel.appendLine(`root mode: ${snapshot.package.rootMode}`);
      channel.appendLine(
        `skill path: ${toRelativePosix(snapshot.package.physicalRoot, skill.path)}`,
      );
      channel.appendLine(`resources: ${resources.length}`);
      for (const [kind, count] of [...counts.entries()].sort()) {
        channel.appendLine(`  ${kind}: ${count}`);
      }
      if (skill.error !== null) {
        channel.appendLine(`diagnostic: ${skill.error.code} — ${skill.error.message}`);
      }
      for (const resource of resources) {
        channel.appendLine(`  [${resource.kind}] ${resource.relativePath}`);
      }
      const links = snapshot.package.links.filter((link) => link.skillName === skill.name);
      for (const link of links) {
        channel.appendLine(`  [link:${link.error.code}] ${link.relativePath} (not followed)`);
      }
      channel.appendLine("read-only: no file was created, modified or deleted");
      channel.appendLine("");
      channel.show(true);
    }),

    vscode.commands.registerCommand(COMMAND_IDS.inspectDependency, (argument?: unknown) => {
      const parsed = parseArgument(argument);
      if (parsed === undefined) {
        warn("select a dependency node first.");
        return;
      }
      if (
        parsed.type !== "dependency" &&
        parsed.type !== "dependencyStatus" &&
        parsed.type !== "dependencyFile"
      ) {
        warn("Inspect Dependency requires a Dependencies view node.");
        return;
      }
      const resolved = resolveSnapshot(service, parsed);
      if (resolved === undefined) return;
      const { snapshot } = resolved;
      const dependency = snapshot.dependencies.dependencies.find(
        (candidate) => candidate.alias === parsed.alias,
      );
      if (dependency === undefined) {
        warn("this dependency is no longer declared. Refresh the view and try again.");
        return;
      }
      channel.appendLine("=== Package Explorer · Dependency inspection ===");
      channel.appendLine(`project: ${snapshot.folder.name}`);
      channel.appendLine(`alias: ${dependency.alias}`);
      channel.appendLine(`kind: ${dependency.kind}`);
      channel.appendLine(`source: ${summarizeDependencySource(dependency.source)}`);
      channel.appendLine(`status: ${dependency.status}`);
      channel.appendLine(`snapshot digest: ${dependency.snapshotDigest ?? "(none)"}`);
      channel.appendLine(`resolved revision: ${dependency.resolvedRevision ?? "(none)"}`);
      channel.appendLine(`snapshot files: ${dependency.files.length}`);
      channel.appendLine(
        `snapshot bytes: ${dependency.files.reduce((total, file) => total + file.size, 0)}`,
      );
      if (dependency.diagnostic !== null) {
        channel.appendLine(
          `diagnostic: ${dependency.diagnostic.code} — ${dependency.diagnostic.message}`,
        );
      }
      for (const file of dependency.files) {
        channel.appendLine(`  ${file.path} · ${file.size} B · ${file.sha256}`);
      }
      channel.appendLine("policy: the raw declaration source object is never exposed");
      channel.appendLine("read-only: no snapshot, lock or configuration value was written");
      channel.appendLine("");
      channel.show(true);
    }),
  );
}

async function findSnapshotForWorkspace(
  service: PackageExplorerService,
  workspaceFolderUri: vscode.Uri,
): Promise<FolderSnapshot | undefined> {
  const folder = service.findFolder(workspaceFolderUri);
  if (folder === undefined) return undefined;
  return await service.ensureSnapshot(folder);
}

async function resolveRevealUri(
  service: PackageExplorerService,
  api: ExplorerApiV1,
  argument: unknown,
): Promise<vscode.Uri | undefined> {
  const parsed = parseArgument(argument);
  if (parsed === undefined) {
    warn("select an item in the SKILL Package Explorer first.");
    return undefined;
  }
  if (parsed.type === "uri") {
    try {
      const resource = await api.resolveResource(parsed.uri);
      if (resource === undefined) {
        warn("the URI is not a displayable resource of a discovered Package.");
        return undefined;
      }
      return resource.uri;
    } catch (error) {
      warn(error instanceof Error ? error.message : String(error));
      return undefined;
    }
  }
  const resolved = resolveSnapshot(service, parsed);
  if (resolved === undefined) return undefined;
  const { snapshot } = resolved;
  switch (parsed.type) {
    case "resource": {
      const resource = findResource(snapshot, parsed.relativePath);
      if (resource === undefined) {
        warn("this resource is no longer part of the Package. Refresh the view and try again.");
        return undefined;
      }
      if (resource.isDirectory) {
        if (!(await assertControlledDirectory(snapshot, resource.path))) return undefined;
      } else if (!(await assertControlledResourceFile(snapshot, resource.relativePath))) {
        return undefined;
      }
      return vscode.Uri.file(resource.path);
    }
    case "skill": {
      const skill = snapshot.package.skills.find(
        (candidate) => candidate.name === parsed.skillName,
      );
      if (skill === undefined) return undefined;
      if (!(await assertControlledDirectory(snapshot, skill.path))) return undefined;
      return vscode.Uri.file(skill.path);
    }
    case "group": {
      const directory =
        parsed.scope === "lib"
          ? snapshot.package.projectLibPath
          : snapshot.package.projectOutputPath;
      if (directory === null) return undefined;
      if (!(await assertControlledDirectory(snapshot, directory))) return undefined;
      return vscode.Uri.file(directory);
    }
    case "link":
      warn("links and junctions are never opened, revealed or copied.");
      return undefined;
    default:
      return undefined;
  }
}

async function resolveRelativePath(
  service: PackageExplorerService,
  argument: unknown,
): Promise<string | undefined> {
  const parsed = parseArgument(argument);
  if (parsed === undefined) {
    warn("select an item in the SKILL Package Explorer first.");
    return undefined;
  }
  if (parsed.type === "uri") {
    warn("Copy Relative Path requires a Package item.");
    return undefined;
  }
  const resolved = resolveSnapshot(service, parsed);
  if (resolved === undefined) return undefined;
  const { snapshot } = resolved;
  switch (parsed.type) {
    case "resource": {
      const resource = findResource(snapshot, parsed.relativePath);
      if (resource === undefined) {
        warn("this resource is no longer part of the Package. Refresh the view and try again.");
        return undefined;
      }
      if (resource.isDirectory) {
        if (!(await assertControlledDirectory(snapshot, resource.path))) return undefined;
      } else if (!(await assertControlledResourceFile(snapshot, resource.relativePath))) {
        return undefined;
      }
      // Always relative to the owning workspace folder (canonical root).
      return resource.relativePath;
    }
    case "skill": {
      const skill = snapshot.package.skills.find(
        (candidate) => candidate.name === parsed.skillName,
      );
      if (skill === undefined) return undefined;
      if (!(await assertControlledDirectory(snapshot, skill.path))) return undefined;
      return toRelativePosix(snapshot.package.physicalRoot, skill.path);
    }
    case "group": {
      const directory =
        parsed.scope === "lib"
          ? snapshot.package.projectLibPath
          : snapshot.package.projectOutputPath;
      if (directory === null) return undefined;
      if (!(await assertControlledDirectory(snapshot, directory))) return undefined;
      return toRelativePosix(snapshot.package.physicalRoot, directory);
    }
    case "link":
      warn("links and junctions are never opened, revealed or copied.");
      return undefined;
    default:
      return undefined;
  }
}

/** Exposed for tests: the stable structured failure used by the API. */
export function unsupportedTargetError(message: string): ExplorerError {
  return new ExplorerError("INVALID_PACKAGE", message);
}

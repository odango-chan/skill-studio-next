import { realpathSync } from "node:fs";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, describe, expect, it, vi } from "vitest";
import * as vscode from "vscode";

import { createExplorerApi } from "../../../extensions/package-explorer/src/api";
import { scanPackage } from "../../../extensions/package-explorer/src/discovery";
import type {
  FolderSnapshot,
  PackageExplorerService,
} from "../../../extensions/package-explorer/src/service";
import type {
  ExplorerChange,
  ExplorerErrorCode,
  ScannedDependencyReport,
} from "../../../extensions/package-explorer/src/types";
import { ExplorerError } from "../../../extensions/package-explorer/src/types";

const FIXTURES = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "fixtures",
  "workspaces",
);

// The public API imports `vscode` for Uri construction only. A minimal stub
// keeps these tests deterministic on Windows and Linux without an Extension
// Host; the fake service below builds real scanned snapshots from temp dirs.
vi.mock("vscode", () => {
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

    static parse(value: string): FakeUri {
      const match = /^([A-Za-z][A-Za-z0-9+.-]*):(.*)$/.exec(value);
      return new FakeUri(match?.[1] ?? "file", match?.[2] ?? value);
    }
  }

  return { Uri: FakeUri };
});

const temporaryDirectories: string[] = [];

async function temporaryDirectory(prefix: string): Promise<string> {
  const directory = await mkdtemp(path.join(os.tmpdir(), prefix));
  temporaryDirectories.push(directory);
  return directory;
}

afterEach(async () => {
  while (temporaryDirectories.length > 0) {
    const directory = temporaryDirectories.pop();
    if (directory !== undefined) await rm(directory, { recursive: true, force: true });
  }
});

interface FakeFolderSpec {
  readonly path: string;
  readonly name?: string;
  readonly scheme?: string;
}

interface FakeServiceOptions {
  readonly folders: readonly FakeFolderSpec[];
  readonly dependencies?: ScannedDependencyReport;
}

type FakeService = PackageExplorerService & {
  setFolders(next: readonly FakeFolderSpec[]): void;
  getEnsureSnapshotCalls(): readonly string[];
};

function createFakeService(options: FakeServiceOptions): FakeService {
  let specifications = [...options.folders];
  const ensureSnapshotCalls: string[] = [];
  const buildFolders = (): vscode.WorkspaceFolder[] =>
    specifications.map((entry, index) => ({
      uri:
        entry.scheme === undefined || entry.scheme === "file"
          ? vscode.Uri.file(entry.path)
          : vscode.Uri.parse(`${entry.scheme}:${entry.path}`),
      name: entry.name ?? path.basename(entry.path),
      index,
    })) as unknown as vscode.WorkspaceFolder[];

  const fake = {
    listFolders: () => buildFolders(),
    async ensureSnapshot(folder: vscode.WorkspaceFolder): Promise<FolderSnapshot> {
      ensureSnapshotCalls.push(folder.uri.toString());
      const folderPath = folder.uri.fsPath;
      const scanned = await scanPackage({
        workspaceFolderPath: folderPath,
        workspaceFolderName: folder.name,
        skillsRoot: "skills",
      });
      return {
        folder,
        key: folder.uri.toString(),
        generation: 1,
        scannedAt: 1,
        package: scanned,
        dependencies: options.dependencies ?? {
          projectPath: folderPath,
          status: "READY",
          configInvalid: false,
          dependencies: [],
          diagnostics: [],
        },
        configFingerprint: "unit-test",
      };
    },
    onDidChange: (() => ({ dispose: () => undefined })) as unknown as vscode.Event<ExplorerChange>,
    refreshAll: async () => undefined,
    setFolders(next: readonly FakeFolderSpec[]): void {
      specifications = [...next];
    },
    getEnsureSnapshotCalls(): readonly string[] {
      return [...ensureSnapshotCalls];
    },
  };
  return fake as unknown as FakeService;
}

function projectService(projectPath: string): PackageExplorerService {
  return createFakeService({ folders: [{ path: projectPath }] });
}

interface ProjectFixture {
  readonly workspace: string;
  readonly projectPath: string;
  readonly outsidePath: string;
}

async function createProject(): Promise<ProjectFixture> {
  const workspace = await temporaryDirectory("pkgx-api-");
  const projectPath = path.join(workspace, "project");
  const outsidePath = path.join(workspace, "outside");
  await mkdir(path.join(projectPath, "skills", "alpha", "references"), { recursive: true });
  await mkdir(path.join(projectPath, "skills", "alpha", "scripts"), { recursive: true });
  await mkdir(path.join(projectPath, "lib"), { recursive: true });
  await mkdir(path.join(projectPath, "output"), { recursive: true });
  await mkdir(outsidePath, { recursive: true });
  await writeFile(
    path.join(projectPath, "skills", "alpha", "SKILL.md"),
    "---\nname: alpha\ndescription: API fixture Skill alpha.\n---\n",
    "utf8",
  );
  await writeFile(
    path.join(projectPath, "skills", "alpha", "references", "guide.md"),
    "# guide\n",
    "utf8",
  );
  await writeFile(
    path.join(projectPath, "skills", "alpha", "scripts", "run.py"),
    'print("alpha")\n',
    "utf8",
  );
  await writeFile(path.join(projectPath, "lib", "util.py"), 'print("util")\n', "utf8");
  await writeFile(path.join(projectPath, "output", "report.json"), "{}\n", "utf8");
  // The scan canonicalizes the Folder root with realpath.native (Windows 8.3
  // short paths). Use the canonical paths in the fake workspace too so URI
  // identity comparisons are stable on every platform.
  return {
    workspace: realpathSync.native(workspace),
    projectPath: realpathSync.native(projectPath),
    outsidePath: realpathSync.native(outsidePath),
  };
}

async function expectErrorCode(
  action: () => Promise<unknown>,
  code: ExplorerErrorCode,
): Promise<ExplorerError> {
  let caught: unknown;
  try {
    await action();
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(ExplorerError);
  const explorerError = caught as ExplorerError;
  expect(explorerError.code).toBe(code);
  return explorerError;
}

describe("Explorer API v1 · workspace and Project errors", () => {
  it("returns [] with no workspace and NO_WORKSPACE for explicit targets", async () => {
    const api = createExplorerApi(createFakeService({ folders: [] }));
    const uri = vscode.Uri.file(path.join(os.tmpdir(), "pkgx-api-no-workspace"));

    expect(await api.listPackages()).toEqual([]);
    await expectErrorCode(() => api.listPackages(uri), "NO_WORKSPACE");
    await expectErrorCode(() => api.listResources(uri), "NO_WORKSPACE");
    await expectErrorCode(() => api.getDependencies(uri), "NO_WORKSPACE");
    await expectErrorCode(() => api.resolveResource(uri), "NO_WORKSPACE");
  });

  it("throws UNSUPPORTED_SCHEME for non-file URIs before any workspace lookup", async () => {
    const api = createExplorerApi(createFakeService({ folders: [] }));
    const untitled = vscode.Uri.parse("untitled:scratch");

    await expectErrorCode(() => api.listPackages(untitled), "UNSUPPORTED_SCHEME");
    await expectErrorCode(() => api.listResources(untitled), "UNSUPPORTED_SCHEME");
    await expectErrorCode(() => api.getDependencies(untitled), "UNSUPPORTED_SCHEME");
    await expectErrorCode(() => api.resolveResource(untitled), "UNSUPPORTED_SCHEME");
  });

  it("throws INVALID_PACKAGE for a URI inside a Folder that is not the Project root", async () => {
    const project = await createProject();
    const api = createExplorerApi(projectService(project.projectPath));
    const nonRoot = vscode.Uri.file(path.join(project.projectPath, "skills"));

    await expectErrorCode(() => api.listPackages(nonRoot), "INVALID_PACKAGE");
    await expectErrorCode(() => api.listResources(nonRoot), "INVALID_PACKAGE");
    await expectErrorCode(() => api.getDependencies(nonRoot), "INVALID_PACKAGE");
  });

  it("throws OUTSIDE_WORKSPACE for a URI outside every open Folder", async () => {
    const project = await createProject();
    const api = createExplorerApi(projectService(project.projectPath));
    const outside = vscode.Uri.file(path.join(project.workspace, "elsewhere"));

    await expectErrorCode(() => api.listPackages(outside), "OUTSIDE_WORKSPACE");
    await expectErrorCode(() => api.listResources(outside), "OUTSIDE_WORKSPACE");
    await expectErrorCode(() => api.getDependencies(outside), "OUTSIDE_WORKSPACE");
    await expectErrorCode(() => api.resolveResource(outside), "OUTSIDE_WORKSPACE");
  });

  it("throws NOT_FOUND for a physically deleted Project while listPackages reports ERROR", async () => {
    const project = await createProject();
    const api = createExplorerApi(projectService(project.projectPath));
    const projectUri = vscode.Uri.file(project.projectPath);
    await rm(project.projectPath, { recursive: true, force: true });

    await expectErrorCode(() => api.listResources(projectUri), "NOT_FOUND");
    await expectErrorCode(() => api.getDependencies(projectUri), "NOT_FOUND");
    await expectErrorCode(
      () =>
        api.resolveResource(
          vscode.Uri.file(path.join(project.projectPath, "skills", "alpha", "SKILL.md")),
        ),
      "NOT_FOUND",
    );

    const packages = await api.listPackages();
    expect(packages).toHaveLength(1);
    expect(packages[0]?.status).toBe("ERROR");
    expect(packages[0]?.diagnosticCode).toBe("NOT_FOUND");
    expect(packages[0]?.diagnosticMessage).toBeTruthy();
    expect(packages[0] !== undefined && "skillsRootUri" in packages[0]).toBe(false);
  });
});

describe("Explorer API v1 · strict Project URI identity", () => {
  it("accepts the exact current Folder URI and rejects a physical alias as OUTSIDE_WORKSPACE", async () => {
    const project = await createProject();
    const aliasPath = path.join(project.workspace, "project-alias");
    await symlink(project.projectPath, aliasPath, "junction");
    const service = createFakeService({ folders: [{ path: project.projectPath }] });
    const api = createExplorerApi(service);
    const projectUri = vscode.Uri.file(project.projectPath);
    const aliasUri = vscode.Uri.file(aliasPath);

    const packages = await api.listPackages(projectUri);
    expect(packages).toHaveLength(1);
    expect(packages[0]?.packageUri.fsPath).toBe(project.projectPath);
    expect(await api.listResources(projectUri)).toHaveLength(10);
    expect(await api.getDependencies(projectUri)).toEqual([]);

    await expectErrorCode(() => api.listPackages(aliasUri), "OUTSIDE_WORKSPACE");
    await expectErrorCode(() => api.listResources(aliasUri), "OUTSIDE_WORKSPACE");
    await expectErrorCode(() => api.getDependencies(aliasUri), "OUTSIDE_WORKSPACE");
  });

  it("rejects a removed Folder URI as OUTSIDE_WORKSPACE while other Folders remain", async () => {
    const project = await createProject();
    const service = createFakeService({
      folders: [{ path: project.projectPath }, { path: project.outsidePath }],
    });
    const api = createExplorerApi(service);
    const projectUri = vscode.Uri.file(project.projectPath);

    expect(await api.listPackages(projectUri)).toHaveLength(1);
    service.setFolders([{ path: project.outsidePath }]);

    await expectErrorCode(() => api.listPackages(projectUri), "OUTSIDE_WORKSPACE");
    await expectErrorCode(() => api.listResources(projectUri), "OUTSIDE_WORKSPACE");
    await expectErrorCode(() => api.getDependencies(projectUri), "OUTSIDE_WORKSPACE");

    const remaining = await api.listPackages();
    expect(remaining).toHaveLength(1);
    expect(remaining[0]?.packageUri.fsPath).toBe(project.outsidePath);
  });
});

describe("Explorer API v1 · local file Workspace boundary", () => {
  it("listPackages() enumerates only local file Folders and never scans non-file Folders", async () => {
    const project = await createProject();
    const service = createFakeService({
      folders: [
        { path: project.projectPath },
        { path: "/remote/project", scheme: "vscode-remote", name: "remote" },
      ],
    });
    const api = createExplorerApi(service);

    const packages = await api.listPackages();
    expect(packages).toHaveLength(1);
    expect(packages[0]?.packageUri.fsPath).toBe(project.projectPath);
    expect(service.getEnsureSnapshotCalls()).toEqual([
      vscode.Uri.file(project.projectPath).toString(),
    ]);
    await expectErrorCode(
      () => api.listPackages(vscode.Uri.parse("vscode-remote:/remote/project")),
      "UNSUPPORTED_SCHEME",
    );

    const remoteOnly = createFakeService({
      folders: [{ path: "/remote/project", scheme: "vscode-remote", name: "remote" }],
    });
    expect(await createExplorerApi(remoteOnly).listPackages()).toEqual([]);
    expect(remoteOnly.getEnsureSnapshotCalls()).toEqual([]);
  });
});

describe("Explorer API v1 · missing skillsRoot keeps lib/output", () => {
  it("returns an EMPTY Package whose lib/output directories and files stay resolvable", async () => {
    const fixturePath = realpathSync.native(path.join(FIXTURES, "root-n-missing-root-lib-output"));
    const service = createFakeService({ folders: [{ path: fixturePath }] });
    const api = createExplorerApi(service);

    const packages = await api.listPackages();
    expect(packages).toHaveLength(1);
    expect(packages[0]?.status).toBe("EMPTY");
    expect(packages[0]?.discovery).toBe("configured-root");
    const packageUri = packages[0]?.packageUri;
    expect(packageUri?.fsPath).toBe(fixturePath);
    expect(packageUri).toBeDefined();
    if (packageUri === undefined) return;

    const resources = await api.listResources(packageUri);
    const byPath = new Map(resources.map((resource) => [resource.relativePath, resource]));
    expect([...byPath.keys()].sort()).toEqual([
      "lib",
      "lib/generated",
      "lib/generated/thing.proto",
      "lib/project_util.py",
      "output",
      "output/nested",
      "output/nested/trace.json",
      "output/report.json",
    ]);
    for (const directory of ["lib", "lib/generated", "output", "output/nested"]) {
      const resource = byPath.get(directory);
      expect(resource?.kind).toBe("Other");
      expect(resource?.isDirectory).toBe(true);
      const resolved = await api.resolveResource(resource?.uri ?? vscode.Uri.file(fixturePath));
      expect(resolved?.relativePath).toBe(directory);
      expect(resolved?.isDirectory).toBe(true);
    }
    for (const file of [
      "lib/generated/thing.proto",
      "lib/project_util.py",
      "output/nested/trace.json",
      "output/report.json",
    ]) {
      const resource = byPath.get(file);
      expect(resource?.kind).toBe("Other");
      expect(resource?.isDirectory).toBe(false);
      const resolved = await api.resolveResource(resource?.uri ?? vscode.Uri.file(fixturePath));
      expect(resolved?.relativePath).toBe(file);
      expect(resolved?.isDirectory).toBe(false);
    }
    expect(await api.getDependencies(packageUri)).toEqual([]);
  });
});

describe("Explorer API v1 · Package and Resource projection", () => {
  it("projects PackageInfo without null optional fields and ResourceInfo with real directories", async () => {
    const project = await createProject();
    const api = createExplorerApi(projectService(project.projectPath));
    const projectUri = vscode.Uri.file(project.projectPath);

    const packages = await api.listPackages();
    expect(packages).toHaveLength(1);
    const packageInfo = packages[0];
    expect(packageInfo?.status).toBe("READY");
    expect(packageInfo?.discovery).toBe("configured-root");
    expect(packageInfo?.skillsRootUri?.fsPath.endsWith(path.join("project", "skills"))).toBe(true);
    expect(packageInfo?.diagnosticCode).toBeUndefined();
    expect(packageInfo?.diagnosticMessage).toBeUndefined();
    expect(packageInfo !== undefined && "diagnosticCode" in packageInfo).toBe(false);
    expect(packageInfo !== undefined && "diagnosticMessage" in packageInfo).toBe(false);

    const resources = await api.listResources(projectUri);
    const byPath = new Map(resources.map((resource) => [resource.relativePath, resource]));
    const directories = [
      "skills/alpha",
      "skills/alpha/references",
      "skills/alpha/scripts",
      "lib",
      "output",
    ];
    for (const relativePath of directories) {
      const resource = byPath.get(relativePath);
      expect(resource, `${relativePath} must be listed`).toBeDefined();
      expect(resource?.kind).toBe("Other");
      expect(resource?.isDirectory).toBe(true);
      expect(resource?.uri.fsPath).toBe(path.join(project.projectPath, ...relativePath.split("/")));
      expect(resource?.packageUri.fsPath).toBe(project.projectPath);
      expect(resource?.workspaceUri.fsPath).toBe(project.projectPath);
    }
    expect(byPath.get("skills/alpha/SKILL.md")?.kind).toBe("SkillEntry");
    expect(byPath.get("skills/alpha/SKILL.md")?.isDirectory).toBe(false);
    expect(byPath.get("skills/alpha/references/guide.md")?.kind).toBe("Reference");
    expect(byPath.get("skills/alpha/references/guide.md")?.isDirectory).toBe(false);
    expect(byPath.get("lib/util.py")?.kind).toBe("Other");
    expect(byPath.get("lib/util.py")?.isDirectory).toBe(false);
    expect(resources).toHaveLength(10);

    expect(await api.getDependencies(projectUri)).toEqual([]);
  });

  it("resolves listed directory resources and returns undefined for unlisted paths", async () => {
    const project = await createProject();
    const api = createExplorerApi(projectService(project.projectPath));

    for (const relativePath of [
      "skills/alpha",
      "skills/alpha/references",
      "skills/alpha/scripts",
      "lib",
      "output",
    ]) {
      const resolved = await api.resolveResource(
        vscode.Uri.file(path.join(project.projectPath, ...relativePath.split("/"))),
      );
      expect(resolved, `${relativePath} must resolve`).toBeDefined();
      expect(resolved?.relativePath).toBe(relativePath);
      expect(resolved?.kind).toBe("Other");
      expect(resolved?.isDirectory).toBe(true);
    }

    // The skillsRoot and the Project root are not ResourceInfo entries.
    expect(
      await api.resolveResource(vscode.Uri.file(path.join(project.projectPath, "skills"))),
    ).toBeUndefined();
    expect(await api.resolveResource(vscode.Uri.file(project.projectPath))).toBeUndefined();
    // Missing files and missing directories are not displayable resources.
    expect(
      await api.resolveResource(
        vscode.Uri.file(
          path.join(project.projectPath, "skills", "alpha", "references", "missing.md"),
        ),
      ),
    ).toBeUndefined();
    expect(
      await api.resolveResource(
        vscode.Uri.file(path.join(project.projectPath, "lib", "missing.py")),
      ),
    ).toBeUndefined();
  });
});

describe("Explorer API v1 · resolveResource link classification", () => {
  it("distinguishes internal, outside and dangling links without following them", async () => {
    const project = await createProject();
    const references = path.join(project.projectPath, "skills", "alpha", "references");
    const internalLink = path.join(references, "linked-internal");
    const externalLink = path.join(references, "linked-external");
    const danglingLink = path.join(references, "linked-dangling");
    await symlink(references, internalLink, "junction");
    await symlink(project.outsidePath, externalLink, "junction");
    await symlink(path.join(references, "does-not-exist"), danglingLink, "junction");

    const api = createExplorerApi(projectService(project.projectPath));
    const uriFor = (value: string) => vscode.Uri.file(value);

    await expectErrorCode(() => api.resolveResource(uriFor(internalLink)), "NOT_READABLE");
    await expectErrorCode(
      () => api.resolveResource(uriFor(path.join(internalLink, "guide.md"))),
      "NOT_READABLE",
    );
    await expectErrorCode(() => api.resolveResource(uriFor(externalLink)), "OUTSIDE_WORKSPACE");
    await expectErrorCode(
      () => api.resolveResource(uriFor(path.join(externalLink, "secret.txt"))),
      "OUTSIDE_WORKSPACE",
    );
    await expectErrorCode(() => api.resolveResource(uriFor(danglingLink)), "NOT_READABLE");

    // Valid and valid-but-missing in-workspace paths keep their non-link
    // behavior; a listed file resolves and a missing file is undefined.
    const guide = await api.resolveResource(uriFor(path.join(references, "guide.md")));
    expect(guide?.relativePath).toBe("skills/alpha/references/guide.md");
    expect(guide?.kind).toBe("Reference");
    expect(guide?.isDirectory).toBe(false);
    expect(await api.resolveResource(uriFor(path.join(references, "missing.md")))).toBeUndefined();
  });
});

describe("Explorer API v1 · dependency projection failures", () => {
  it("throws PROJECT_CONFIG_INVALID for a project-level invalid dependency report without hiding resources", async () => {
    const project = await createProject();
    const api = createExplorerApi(
      createFakeService({
        folders: [{ path: project.projectPath }],
        dependencies: {
          projectPath: project.projectPath,
          status: "INVALID_PROJECT",
          configInvalid: true,
          dependencies: [],
          diagnostics: [
            { code: "ORPHAN_LOCK", message: "dependencyLock entry has no declaration" },
          ],
        },
      }),
    );
    const projectUri = vscode.Uri.file(project.projectPath);

    await expectErrorCode(() => api.getDependencies(projectUri), "PROJECT_CONFIG_INVALID");
    const resources = await api.listResources(projectUri);
    expect(resources.length).toBe(10);
  });
});

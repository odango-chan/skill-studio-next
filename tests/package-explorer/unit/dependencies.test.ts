import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, describe, expect, it } from "vitest";

import {
  computeSnapshotDigest,
  readDependencies,
  validateSnapshotPath,
} from "../../../extensions/package-explorer/src/dependencies";
import type { ReadSnapshotFileFn } from "../../../extensions/package-explorer/src/types";

const FIXTURES = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "fixtures",
  "workspaces",
);

const GOLDEN_DIGEST = "sha256:2fe116aa838cfa3c6b5cd52fd4a535d7b4a15af28e2222bc0681b88c01f05e2f";
/** Second published vector: one file, the Compiler v0.1 `mcp-ping` Tool Contract. */
const SECOND_VECTOR_DIGEST =
  "sha256:e767fe5bf3914658691d2502a44fc6ae0027f3499f92f854d6694bea8fd456b7";
const SECOND_VECTOR_CONTENT = Buffer.from(
  "eyJhcGlWZXJzaW9uIjoic2tpbGxjLnRvb2wvdjAuMSIsIm9wZXJhdGlvbnMiOlt7ImVmZmVjdCI6eyJhdXRob3JpdHkiOiJVTlZFUklGSUVEIiwiY2xhc3NpZmljYXRpb24iOiJVTktOT1dOIn0sImlkIjoicGluZyIsImlucHV0U2NoZW1hIjp7InR5cGUiOiJvYmplY3QifX1dfQ==",
  "base64",
);

const temporaryDirectories: string[] = [];

function sha256Of(bytes: Uint8Array): string {
  return `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
}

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

describe("computeSnapshotDigest · published golden vectors", () => {
  it("reproduces sha256:2fe116aa… for the reordered two-file schema bundle", () => {
    const files = [
      { path: "schemas/z.json", bytes: Buffer.from('{"type":"string"}', "utf8") },
      { path: "schemas/a.json", bytes: Buffer.from('{"type":"object"}', "utf8") },
    ];
    expect(computeSnapshotDigest(files)).toBe(GOLDEN_DIGEST);
    // Order of the input array must not matter: framing sorts by UTF-8 bytes.
    expect(computeSnapshotDigest([...files].reverse())).toBe(GOLDEN_DIGEST);
  });

  it("reproduces sha256:e767fe5b… for the single-file mcp-ping vector", () => {
    expect(
      computeSnapshotDigest([{ path: "tool-contract.json", bytes: SECOND_VECTOR_CONTENT }]),
    ).toBe(SECOND_VECTOR_DIGEST);
  });

  it("changes when a single byte changes", () => {
    const original = Buffer.from('{"type":"object"}', "utf8");
    const tampered = Buffer.from(original);
    tampered[2] = 0x74;
    expect(computeSnapshotDigest([{ path: "schemas/a.json", bytes: tampered }])).not.toBe(
      GOLDEN_DIGEST,
    );
  });
});

describe("validateSnapshotPath", () => {
  it("accepts contract paths", () => {
    expect(validateSnapshotPath("schemas/a.json")).toEqual({ ok: true, value: "schemas/a.json" });
    expect(validateSnapshotPath("tool-contract.json").ok).toBe(true);
  });

  it.each([
    ["/absolute", "relative"],
    ["a\\b", "'/' separators"],
    ["C:/x", "':'"],
    ["../x", "'.' or '..'"],
    ["a/./b", "'.' or '..'"],
    ["a//b", "empty segments"],
    ["a/%2e%2e/b".replace("%2e", "."), "'.' or '..'"],
  ])("rejects %s", (value) => {
    expect(validateSnapshotPath(value).ok).toBe(false);
  });

  it("rejects over-long, NFD and non-string values", () => {
    expect(validateSnapshotPath(`${"a".repeat(240)}/file.json`).ok).toBe(false);
    // Exactly at the limit is still accepted.
    expect(validateSnapshotPath(`${"a".repeat(230)}/file.json`).ok).toBe(true);
    expect(validateSnapshotPath("cafe\u0301/x.json").ok).toBe(false);
    expect(validateSnapshotPath(undefined).ok).toBe(false);
    expect(validateSnapshotPath("").ok).toBe(false);
  });
});

describe("readDependencies · fixture project root-h", () => {
  it("resolves READY, BLOCKED and CORRUPT independently without invalidating the project", async () => {
    const settings = JSON.parse(
      await readFile(
        path.join(FIXTURES, "root-h-dependencies", ".vscode", "settings.json"),
        "utf8",
      ),
    ) as Record<string, unknown>;
    const report = await readDependencies({
      projectPath: path.join(FIXTURES, "root-h-dependencies"),
      dependencies: settings["connectionAgent.skillStudio.dependencies"],
      dependencyLock: settings["connectionAgent.skillStudio.dependencyLock"],
    });

    // root-h holds exactly the three declared dependencies; the orphan Lock
    // entry lives in the separate root-m-orphan-lock fixture.
    expect(report.configInvalid).toBe(false);
    expect(report.dependencies.map((entry) => entry.alias)).toEqual([
      "ready-demo",
      "blocked-demo",
      "corrupt-demo",
    ]);
    expect(report.dependencies.some((entry) => entry.alias === "orphan-demo")).toBe(false);
    expect(report.diagnostics).toEqual([]);

    const byAlias = new Map(report.dependencies.map((entry) => [entry.alias, entry]));
    const ready = byAlias.get("ready-demo");
    expect(ready?.status).toBe("READY");
    expect(ready?.snapshotDigest).toBe(GOLDEN_DIGEST);
    expect(ready?.files.map((file) => file.path)).toEqual(["schemas/a.json", "schemas/z.json"]);
    expect(ready?.diagnostic).toBeNull();
    // Internal projection keeps the raw source for declaration/lock
    // comparison; the public API projects a summary string instead.
    expect(ready?.source).toEqual({ type: "upload", upload: "ready-demo" });

    const blocked = byAlias.get("blocked-demo");
    expect(blocked?.status).toBe("BLOCKED");
    expect(blocked?.diagnostic?.code).toBe("LOCKED_SNAPSHOT_MISSING");

    const corrupt = byAlias.get("corrupt-demo");
    expect(corrupt?.status).toBe("CORRUPT");
    expect(corrupt?.diagnostic?.code).toBe("LOCKED_SNAPSHOT_CORRUPT");
    expect(corrupt?.files).toEqual([]);

    // A single BLOCKED/CORRUPT dependency does not turn the Project
    // configuration invalid; the aggregate report status stays CORRUPT.
    expect(report.status).toBe("CORRUPT");
  });
});

describe("readDependencies · fixture project root-m (orphan Lock)", () => {
  async function rootMSettings(): Promise<Record<string, unknown>> {
    return JSON.parse(
      await readFile(path.join(FIXTURES, "root-m-orphan-lock", ".vscode", "settings.json"), "utf8"),
    ) as Record<string, unknown>;
  }

  it("rejects the orphan Lock at Project level without inventing an alias", async () => {
    const settings = await rootMSettings();
    const report = await readDependencies({
      projectPath: path.join(FIXTURES, "root-m-orphan-lock"),
      dependencies: settings["connectionAgent.skillStudio.dependencies"],
      dependencyLock: settings["connectionAgent.skillStudio.dependencyLock"],
    });

    expect(report.configInvalid).toBe(true);
    expect(report.status).toBe("INVALID_PROJECT");
    expect(report.dependencies).toEqual([]);
    expect(report.dependencies.some((entry) => entry.alias === "orphan-demo")).toBe(false);
    // The orphan Lock is the only project-level defect: exactly one
    // ORPHAN_LOCK diagnostic and no fabricated DependencyInfo alias.
    expect(report.diagnostics.map((entry) => entry.code)).toEqual(["ORPHAN_LOCK"]);
  });

  it("would be READY if the same snapshot were declared, proving the snapshot itself is valid", async () => {
    const settings = await rootMSettings();
    const report = await readDependencies({
      projectPath: path.join(FIXTURES, "root-m-orphan-lock"),
      dependencies: [
        {
          id: "orphan-demo",
          kind: "tool-catalog",
          source: { type: "upload", upload: "orphan-demo" },
        },
      ],
      dependencyLock: settings["connectionAgent.skillStudio.dependencyLock"],
    });

    expect(report.configInvalid).toBe(false);
    expect(report.status).toBe("READY");
    expect(report.dependencies).toHaveLength(1);
    expect(report.dependencies[0]?.alias).toBe("orphan-demo");
    expect(report.dependencies[0]?.status).toBe("READY");
    expect(report.dependencies[0]?.snapshotDigest).toBe(
      "sha256:6c28901c03fe3616d685cfc7256b8e1a9eae0e16a08d5e1c9676caf1ae3fbe11",
    );
    expect(report.dependencies[0]?.files.map((file) => file.path)).toEqual(["orphan.json"]);
  });
});

describe("readDependencies · structural conflicts", () => {
  const read = async (name: string, dependencies: unknown, dependencyLock: unknown) =>
    await readDependencies({
      projectPath: path.join(FIXTURES, name),
      dependencies,
      dependencyLock,
    });

  it("reports INVALID_PROJECT for duplicate dependency ids", async () => {
    const settings = JSON.parse(
      await readFile(
        path.join(FIXTURES, "root-i-invalid-project", ".vscode", "settings.json"),
        "utf8",
      ),
    ) as Record<string, unknown>;
    const report = await read(
      "root-i-invalid-project",
      settings["connectionAgent.skillStudio.dependencies"],
      settings["connectionAgent.skillStudio.dependencyLock"],
    );
    expect(report.status).toBe("INVALID_PROJECT");
    expect(report.configInvalid).toBe(true);
    expect(report.dependencies).toEqual([]);
    expect(report.diagnostics.some((entry) => entry.code === "DUPLICATE_DEPENDENCY_ID")).toBe(true);
  });

  it("reports INVALID_PROJECT for duplicate ids inside the lock", async () => {
    const lockEntry = {
      id: "dup-lock",
      kind: "schema-bundle",
      source: { type: "upload", upload: "dup-lock" },
      snapshotDigest: GOLDEN_DIGEST,
      files: [{ path: "schemas/a.json", size: 17, sha256: `sha256:${"a".repeat(64)}` }],
    };
    const report = await read("root-j-bad-lock", [], {
      version: "skillc.lock/v0.1",
      entries: [lockEntry, lockEntry],
    });
    expect(report.status).toBe("INVALID_PROJECT");
    expect(report.configInvalid).toBe(true);
    expect(report.dependencies).toEqual([]);
    expect(report.diagnostics.some((entry) => entry.code === "DUPLICATE_DEPENDENCY_ID")).toBe(true);
  });

  it("reports INVALID_PROJECT for an unsupported lock version", async () => {
    const report = await read("root-j-bad-lock", [], { version: "skillc.lock/v9.9", entries: [] });
    expect(report.status).toBe("INVALID_PROJECT");
    expect(report.configInvalid).toBe(true);
    expect(report.dependencies).toEqual([]);
    expect(report.diagnostics.some((entry) => entry.code === "DEPENDENCY_LOCK_INVALID")).toBe(true);
  });

  it("reports INVALID_PROJECT for an unusable lock shape", async () => {
    const report = await read("root-j-bad-lock", [], {
      version: "skillc.lock/v0.1",
      entries: "not-an-array",
    });
    expect(report.status).toBe("INVALID_PROJECT");
    expect(report.configInvalid).toBe(true);
    expect(report.dependencies).toEqual([]);
    expect(report.diagnostics.some((entry) => entry.code === "DEPENDENCY_LOCK_INVALID")).toBe(true);
  });

  it("reports READY when nothing is declared", async () => {
    const report = await read("root-j-bad-lock", [], { version: "skillc.lock/v0.1", entries: [] });
    expect(report.status).toBe("READY");
    expect(report.configInvalid).toBe(false);
    expect(report.dependencies).toEqual([]);
  });

  it("reports BLOCKED for a declaration without a lock entry", async () => {
    const report = await read(
      "root-j-bad-lock",
      [{ id: "unlocked", kind: "schema-bundle", source: { type: "upload", upload: "x" } }],
      { version: "skillc.lock/v0.1", entries: [] },
    );
    // A single BLOCKED dependency is a legal per-dependency state.
    expect(report.configInvalid).toBe(false);
    expect(report.status).toBe("BLOCKED");
    expect(report.dependencies).toHaveLength(1);
    expect(report.dependencies[0]?.status).toBe("BLOCKED");
    expect(report.dependencies[0]?.diagnostic?.code).toBe("DEPENDENCY_UNLOCKED");
  });

  it("reports BLOCKED for an unpinned git revision", async () => {
    const declaration = { id: "git-demo", kind: "tool-catalog", source: { type: "git" } };
    const report = await read("root-j-bad-lock", [declaration], {
      version: "skillc.lock/v0.1",
      entries: [
        {
          ...declaration,
          resolvedRevision: "abc123",
          snapshotDigest: GOLDEN_DIGEST,
          files: [{ path: "schemas/a.json", size: 17, sha256: `sha256:${"a".repeat(64)}` }],
        },
      ],
    });
    expect(report.configInvalid).toBe(false);
    expect(report.status).toBe("BLOCKED");
    expect(report.dependencies).toHaveLength(1);
    expect(report.dependencies[0]?.status).toBe("BLOCKED");
    expect(report.dependencies[0]?.diagnostic?.code).toBe("GIT_REVISION_NOT_PINNED");
  });

  it("reports INVALID_PROJECT when the lock source differs from the declaration", async () => {
    const declaration = { id: "source-demo", kind: "schema-bundle", source: { type: "upload" } };
    const report = await read("root-j-bad-lock", [declaration], {
      version: "skillc.lock/v0.1",
      entries: [
        {
          id: "source-demo",
          kind: "schema-bundle",
          source: { type: "git" },
          snapshotDigest: GOLDEN_DIGEST,
          files: [{ path: "schemas/a.json", size: 17, sha256: `sha256:${"a".repeat(64)}` }],
        },
      ],
    });
    // A source/kind mismatch is a single per-dependency INVALID_PROJECT, not a
    // project-level configuration failure.
    expect(report.configInvalid).toBe(false);
    expect(report.status).toBe("INVALID_PROJECT");
    expect(report.dependencies).toHaveLength(1);
    expect(report.dependencies[0]?.status).toBe("INVALID_PROJECT");
    expect(report.dependencies[0]?.diagnostic?.code).toBe("LOCK_SOURCE_MISMATCH");
    expect(report.diagnostics).toEqual([]);
  });

  it("rejects a declared dependency together with an orphan Lock at Project level", async () => {
    const declared = {
      id: "declared-demo",
      kind: "schema-bundle",
      source: { type: "upload", upload: "declared-demo" },
    };
    const report = await read("root-j-bad-lock", [declared], {
      version: "skillc.lock/v0.1",
      entries: [
        {
          ...declared,
          snapshotDigest: GOLDEN_DIGEST,
          files: [{ path: "schemas/a.json", size: 17, sha256: `sha256:${"a".repeat(64)}` }],
        },
        {
          id: "orphan-demo",
          kind: "tool-catalog",
          source: { type: "upload", upload: "orphan-demo" },
          snapshotDigest: `sha256:${"b".repeat(64)}`,
          files: [{ path: "orphan.json", size: 2, sha256: `sha256:${"c".repeat(64)}` }],
        },
      ],
    });
    // An orphan Lock entry invalidates the whole project projection; no
    // declared or orphan alias is returned and no fictional alias is invented.
    expect(report.configInvalid).toBe(true);
    expect(report.status).toBe("INVALID_PROJECT");
    expect(report.dependencies).toEqual([]);
    expect(report.dependencies.some((entry) => entry.alias === "orphan-demo")).toBe(false);
    expect(report.diagnostics.map((entry) => entry.code)).toEqual(["ORPHAN_LOCK"]);
  });
});

describe("readDependencies · snapshot metadata limits", () => {
  interface BuildOptions {
    readonly files: unknown;
    readonly digest?: string;
  }

  async function buildProject(options: BuildOptions): Promise<{
    projectPath: string;
    dependencies: unknown;
    dependencyLock: unknown;
  }> {
    const projectPath = await temporaryDirectory("pkgx-deps-");
    await mkdir(path.join(projectPath, ".skill-studio", "dependencies"), { recursive: true });
    const declaration = { id: "limit-demo", kind: "schema-bundle", source: { type: "upload" } };
    return {
      projectPath,
      dependencies: [declaration],
      dependencyLock: {
        version: "skillc.lock/v0.1",
        entries: [
          {
            ...declaration,
            snapshotDigest: options.digest ?? GOLDEN_DIGEST,
            files: options.files,
          },
        ],
      },
    };
  }

  async function reportOf(options: BuildOptions) {
    const project = await buildProject(options);
    return await readDependencies({
      projectPath: project.projectPath,
      dependencies: project.dependencies,
      dependencyLock: project.dependencyLock,
    });
  }

  async function statusOf(options: BuildOptions): Promise<string> {
    const report = await reportOf(options);
    return report.dependencies[0]?.status ?? "missing";
  }

  const sha = `sha256:${"a".repeat(64)}`;

  it("rejects a snapshot with more than 512 files", async () => {
    const files = Array.from({ length: 513 }, (_, index) => ({
      path: `f${index}.json`,
      size: 1,
      sha256: sha,
    }));
    expect(await statusOf({ files })).toBe("INVALID_PROJECT");
  });

  it("rejects a file above 2 MiB and a total above 16 MiB", async () => {
    expect(
      await statusOf({ files: [{ path: "big.json", size: 2 * 1024 * 1024 + 1, sha256: sha }] }),
    ).toBe("INVALID_PROJECT");
    const files = Array.from({ length: 9 }, (_, index) => ({
      path: `f${index}.json`,
      size: 2 * 1024 * 1024,
      sha256: sha,
    }));
    expect(await statusOf({ files })).toBe("INVALID_PROJECT");
  });

  it("rejects duplicated, absolute, colon and traversal snapshot paths", async () => {
    for (const badPath of ["a.json", "/abs.json", "c:/x.json", "../x.json", "a/b\\c.json"]) {
      const files =
        badPath === "a.json"
          ? [
              { path: "a.json", size: 1, sha256: sha },
              { path: "a.json", size: 1, sha256: sha },
            ]
          : [{ path: badPath, size: 1, sha256: sha }];
      expect(await statusOf({ files })).toBe("INVALID_PROJECT");
    }
  });

  it("rejects a non-contract digest and an empty file list", async () => {
    expect(
      await statusOf({ files: [{ path: "a.json", size: 1, sha256: sha }], digest: "sha256:short" }),
    ).toBe("INVALID_PROJECT");
    expect(await statusOf({ files: [] })).toBe("INVALID_PROJECT");
  });

  it("reports BLOCKED when the store directory is missing", async () => {
    const files = [{ path: "a.json", size: 1, sha256: sha }];
    const report = await reportOf({ files });
    expect(report.configInvalid).toBe(false);
    expect(report.status).toBe("BLOCKED");
    expect(report.dependencies).toHaveLength(1);
    expect(report.dependencies[0]?.status).toBe("BLOCKED");
    expect(report.dependencies[0]?.diagnostic?.code).toBe("LOCKED_SNAPSHOT_MISSING");
  });
});

describe("readDependencies · manifest and byte verification", () => {
  it("reports CORRUPT when stored snapshot bytes disagree with the lock", async () => {
    const projectPath = path.join(FIXTURES, "root-h-dependencies");
    const settings = JSON.parse(
      await readFile(path.join(projectPath, ".vscode", "settings.json"), "utf8"),
    ) as {
      "connectionAgent.skillStudio.dependencyLock": {
        readonly version: string;
        readonly entries: readonly { readonly id?: unknown }[];
      };
    };
    const lock = settings["connectionAgent.skillStudio.dependencyLock"];
    // root-h now holds three lock entries; scope the lock to corrupt-demo so
    // the other entries are not treated as orphan Lock entries.
    const corruptEntry = lock.entries.find((entry) => entry.id === "corrupt-demo");
    expect(corruptEntry).toBeDefined();
    const report = await readDependencies({
      projectPath,
      dependencies: [
        {
          id: "corrupt-demo",
          kind: "schema-bundle",
          source: { type: "upload", upload: "corrupt-demo" },
        },
      ],
      dependencyLock: {
        version: lock.version,
        entries: corruptEntry === undefined ? [] : [corruptEntry],
      },
    });
    expect(report.configInvalid).toBe(false);
    expect(report.status).toBe("CORRUPT");
    expect(report.dependencies).toHaveLength(1);
    expect(report.dependencies[0]?.status).toBe("CORRUPT");
    expect(report.dependencies[0]?.diagnostic?.code).toBe("LOCKED_SNAPSHOT_CORRUPT");
  });

  it("reports CORRUPT when the manifest inventory disagrees with the lock", async () => {
    const projectPath = await temporaryDirectory("pkgx-manifest-inventory-");
    const digestDirectory = path.join(
      projectPath,
      ".skill-studio",
      "dependencies",
      GOLDEN_DIGEST.slice(7),
    );
    await mkdir(digestDirectory, { recursive: true });
    const declaration = {
      id: "manifest-demo",
      kind: "schema-bundle",
      source: { type: "upload", upload: "manifest-demo" },
    };
    const sha = `sha256:${"a".repeat(64)}`;
    await writeFile(
      path.join(digestDirectory, "manifest.json"),
      JSON.stringify({
        version: "skillc.snapshot-store/v0.1",
        snapshotDigest: GOLDEN_DIGEST,
        files: [{ path: "schemas/other.json", size: 17, sha256: sha }],
      }),
      "utf8",
    );
    const report = await readDependencies({
      projectPath,
      dependencies: [declaration],
      dependencyLock: {
        version: "skillc.lock/v0.1",
        entries: [
          {
            ...declaration,
            snapshotDigest: GOLDEN_DIGEST,
            files: [{ path: "schemas/a.json", size: 17, sha256: sha }],
          },
        ],
      },
    });
    expect(report.configInvalid).toBe(false);
    expect(report.status).toBe("CORRUPT");
    expect(report.dependencies).toHaveLength(1);
    expect(report.dependencies[0]?.status).toBe("CORRUPT");
    expect(report.dependencies[0]?.diagnostic?.code).toBe("LOCKED_SNAPSHOT_CORRUPT");
  });

  it("reports BLOCKED when a locked file is missing from the store", async () => {
    const projectPath = await temporaryDirectory("pkgx-missing-file-");
    const digestDirectory = path.join(
      projectPath,
      ".skill-studio",
      "dependencies",
      GOLDEN_DIGEST.slice(7),
    );
    await mkdir(digestDirectory, { recursive: true });
    const sha = `sha256:${"a".repeat(64)}`;
    await writeFile(
      path.join(digestDirectory, "manifest.json"),
      JSON.stringify({
        version: "skillc.snapshot-store/v0.1",
        snapshotDigest: GOLDEN_DIGEST,
        files: [{ path: "only.json", size: 1, sha256: sha }],
      }),
      "utf8",
    );
    const declaration = { id: "missing-file", kind: "schema-bundle", source: { type: "upload" } };
    const report = await readDependencies({
      projectPath,
      dependencies: [declaration],
      dependencyLock: {
        version: "skillc.lock/v0.1",
        entries: [
          {
            ...declaration,
            snapshotDigest: GOLDEN_DIGEST,
            files: [{ path: "only.json", size: 1, sha256: sha }],
          },
        ],
      },
    });
    expect(report.configInvalid).toBe(false);
    expect(report.status).toBe("BLOCKED");
    expect(report.dependencies).toHaveLength(1);
    expect(report.dependencies[0]?.status).toBe("BLOCKED");
    expect(report.dependencies[0]?.diagnostic?.code).toBe("LOCKED_SNAPSHOT_MISSING");
  });
});

describe("readDependencies · controlled snapshot path and actual size safety", () => {
  const DIGEST = `sha256:${"b".repeat(64)}`;

  interface DeclaredFile {
    readonly path: string;
    readonly size: number;
    readonly sha256: string;
  }

  async function makeStoreProject(files: readonly DeclaredFile[]): Promise<{
    projectPath: string;
    storeDir: string;
    dependencies: unknown;
    dependencyLock: unknown;
  }> {
    const projectPath = await temporaryDirectory("pkgx-store-");
    const storeDir = path.join(projectPath, ".skill-studio", "dependencies", DIGEST.slice(7));
    await mkdir(storeDir, { recursive: true });
    const declaration = {
      id: "dep",
      kind: "schema-bundle",
      source: { type: "upload", upload: "dep" },
    };
    await writeFile(
      path.join(storeDir, "manifest.json"),
      JSON.stringify({
        version: "skillc.snapshot-store/v0.1",
        snapshotDigest: DIGEST,
        files,
      }),
      "utf8",
    );
    return {
      projectPath,
      storeDir,
      dependencies: [declaration],
      dependencyLock: {
        version: "skillc.lock/v0.1",
        entries: [{ ...declaration, snapshotDigest: DIGEST, files }],
      },
    };
  }

  it("fails closed when .skill-studio is a symlink", async () => {
    const content = Buffer.from("{}", "utf8");
    const declared = [{ path: "a.json", size: content.length, sha256: sha256Of(content) }];
    const source = await makeStoreProject(declared);
    await writeFile(path.join(source.storeDir, "a.json"), content);
    const linkedProject = await temporaryDirectory("pkgx-store-skill-studio-link-");
    await symlink(
      path.join(source.projectPath, ".skill-studio"),
      path.join(linkedProject, ".skill-studio"),
      "junction",
    );
    const report = await readDependencies({
      projectPath: linkedProject,
      dependencies: source.dependencies,
      dependencyLock: source.dependencyLock,
    });
    expect(report.configInvalid).toBe(false);
    expect(report.status).toBe("CORRUPT");
    expect(report.dependencies[0]?.diagnostic?.code).toBe("LOCKED_SNAPSHOT_CORRUPT");
  });

  it("fails closed when a snapshot directory component is a symlink", async () => {
    const content = Buffer.from("{}", "utf8");
    const declared = [{ path: "schemas/a.json", size: content.length, sha256: sha256Of(content) }];
    const project = await makeStoreProject(declared);
    const external = await temporaryDirectory("pkgx-store-schemas-external-");
    await writeFile(path.join(external, "a.json"), content);
    await symlink(external, path.join(project.storeDir, "schemas"), "junction");
    const report = await readDependencies({
      projectPath: project.projectPath,
      dependencies: project.dependencies,
      dependencyLock: project.dependencyLock,
    });
    expect(report.configInvalid).toBe(false);
    expect(report.status).toBe("CORRUPT");
    expect(report.dependencies[0]?.diagnostic?.code).toBe("LOCKED_SNAPSHOT_CORRUPT");
  });

  it("fails closed when a nested snapshot file parent is a symlink", async () => {
    const content = Buffer.from("{}", "utf8");
    const declared = [
      { path: "schemas/nested/a.json", size: content.length, sha256: sha256Of(content) },
    ];
    const project = await makeStoreProject(declared);
    await mkdir(path.join(project.storeDir, "schemas"), { recursive: true });
    const external = await temporaryDirectory("pkgx-store-nested-external-");
    await writeFile(path.join(external, "a.json"), content);
    await symlink(external, path.join(project.storeDir, "schemas", "nested"), "junction");
    const report = await readDependencies({
      projectPath: project.projectPath,
      dependencies: project.dependencies,
      dependencyLock: project.dependencyLock,
    });
    expect(report.configInvalid).toBe(false);
    expect(report.status).toBe("CORRUPT");
    expect(report.dependencies[0]?.diagnostic?.code).toBe("LOCKED_SNAPSHOT_CORRUPT");
  });

  it("rejects an actual file larger than the declared size before reading its content", async () => {
    const content = Buffer.from("{}", "utf8");
    const declared = [{ path: "a.json", size: 1, sha256: sha256Of(content) }];
    const project = await makeStoreProject(declared);
    await writeFile(path.join(project.storeDir, "a.json"), Buffer.alloc(2 * 1024 * 1024 + 1, 0x61));
    const report = await readDependencies({
      projectPath: project.projectPath,
      dependencies: project.dependencies,
      dependencyLock: project.dependencyLock,
    });
    expect(report.configInvalid).toBe(false);
    expect(report.status).toBe("CORRUPT");
    expect(report.dependencies[0]?.diagnostic?.code).toBe("LOCKED_SNAPSHOT_CORRUPT");
  });

  it("rejects an actual size that differs from the lock declaration", async () => {
    const content = Buffer.from("{}", "utf8");
    const declared = [{ path: "a.json", size: 1, sha256: sha256Of(content) }];
    const project = await makeStoreProject(declared);
    await writeFile(path.join(project.storeDir, "a.json"), content);
    const report = await readDependencies({
      projectPath: project.projectPath,
      dependencies: project.dependencies,
      dependencyLock: project.dependencyLock,
    });
    expect(report.configInvalid).toBe(false);
    expect(report.status).toBe("CORRUPT");
    expect(report.dependencies[0]?.diagnostic?.code).toBe("LOCKED_SNAPSHOT_CORRUPT");
  });

  it("maps an unreadable snapshot manifest deterministically to CORRUPT", async () => {
    const content = Buffer.from("{}", "utf8");
    const declared = [{ path: "a.json", size: content.length, sha256: sha256Of(content) }];
    const project = await makeStoreProject(declared);
    await writeFile(path.join(project.storeDir, "a.json"), content);
    const readSnapshotFile: ReadSnapshotFileFn = async (filePath) => {
      if (path.basename(filePath) === "manifest.json") {
        throw Object.assign(new Error("EACCES: permission denied"), { code: "EACCES" });
      }
      return await readFile(filePath);
    };
    const report = await readDependencies({
      projectPath: project.projectPath,
      dependencies: project.dependencies,
      dependencyLock: project.dependencyLock,
      readSnapshotFile,
    });
    expect(report.configInvalid).toBe(false);
    expect(report.status).toBe("CORRUPT");
    expect(report.dependencies[0]?.status).toBe("CORRUPT");
    expect(report.dependencies[0]?.diagnostic?.code).toBe("LOCKED_SNAPSHOT_CORRUPT");
    expect(report.dependencies[0]?.diagnostic?.message).toContain("manifest could not be read");
  });

  it("maps an unreadable snapshot file deterministically to CORRUPT", async () => {
    const content = Buffer.from("{}", "utf8");
    const declared = [{ path: "schemas/a.json", size: content.length, sha256: sha256Of(content) }];
    const project = await makeStoreProject(declared);
    await mkdir(path.join(project.storeDir, "schemas"), { recursive: true });
    await writeFile(path.join(project.storeDir, "schemas", "a.json"), content);
    const readSnapshotFile: ReadSnapshotFileFn = async (filePath) => {
      if (filePath.endsWith(path.join("schemas", "a.json"))) {
        throw Object.assign(new Error("EACCES: permission denied"), { code: "EACCES" });
      }
      return await readFile(filePath);
    };
    const report = await readDependencies({
      projectPath: project.projectPath,
      dependencies: project.dependencies,
      dependencyLock: project.dependencyLock,
      readSnapshotFile,
    });
    expect(report.configInvalid).toBe(false);
    expect(report.status).toBe("CORRUPT");
    expect(report.dependencies[0]?.status).toBe("CORRUPT");
    expect(report.dependencies[0]?.diagnostic?.code).toBe("LOCKED_SNAPSHOT_CORRUPT");
    expect(report.dependencies[0]?.diagnostic?.message).toContain("is unreadable");
  });

  it("maps a missing snapshot file deterministically to BLOCKED / LOCKED_SNAPSHOT_MISSING", async () => {
    const content = Buffer.from("{}", "utf8");
    const declared = [{ path: "a.json", size: content.length, sha256: sha256Of(content) }];
    const project = await makeStoreProject(declared);
    await writeFile(path.join(project.storeDir, "a.json"), content);
    const readSnapshotFile: ReadSnapshotFileFn = async (filePath) => {
      if (path.basename(filePath) === "a.json") {
        throw Object.assign(new Error("ENOENT: no such file"), { code: "ENOENT" });
      }
      return await readFile(filePath);
    };
    const report = await readDependencies({
      projectPath: project.projectPath,
      dependencies: project.dependencies,
      dependencyLock: project.dependencyLock,
      readSnapshotFile,
    });
    expect(report.configInvalid).toBe(false);
    expect(report.status).toBe("BLOCKED");
    expect(report.dependencies[0]?.status).toBe("BLOCKED");
    expect(report.dependencies[0]?.diagnostic?.code).toBe("LOCKED_SNAPSHOT_MISSING");
  });

  it("reports CORRUPT when the snapshot store path exists but is not a readable directory", async () => {
    const projectPath = await temporaryDirectory("pkgx-store-not-directory-");
    const digestDirectory = path.join(
      projectPath,
      ".skill-studio",
      "dependencies",
      GOLDEN_DIGEST.slice(7),
    );
    await mkdir(path.dirname(digestDirectory), { recursive: true });
    await writeFile(digestDirectory, "not a directory\n", "utf8");
    const declaration = { id: "not-dir-demo", kind: "schema-bundle", source: { type: "upload" } };
    const report = await readDependencies({
      projectPath,
      dependencies: [declaration],
      dependencyLock: {
        version: "skillc.lock/v0.1",
        entries: [
          {
            ...declaration,
            snapshotDigest: GOLDEN_DIGEST,
            files: [{ path: "a.json", size: 2, sha256: sha256Of(Buffer.from("{}")) }],
          },
        ],
      },
    });
    expect(report.configInvalid).toBe(false);
    expect(report.status).toBe("CORRUPT");
    expect(report.dependencies[0]?.status).toBe("CORRUPT");
    expect(report.dependencies[0]?.diagnostic?.code).toBe("LOCKED_SNAPSHOT_CORRUPT");
  });
});

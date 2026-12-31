import { realpathSync } from "node:fs";
import { cp, mkdir, mkdtemp, readdir, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, describe, expect, it } from "vitest";

import {
  classifyResource,
  parseSkillFrontmatter,
  scanPackage,
} from "../../../extensions/package-explorer/src/discovery";
import type {
  ReadDirectoryFn,
  ScannedPackage,
} from "../../../extensions/package-explorer/src/types";

const FIXTURES = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "fixtures",
  "workspaces",
);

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

async function scanFixture(name: string, skillsRoot: string | undefined): Promise<ScannedPackage> {
  const workspacePath = path.join(FIXTURES, name);
  return await scanPackage({
    workspaceFolderPath: workspacePath,
    workspaceFolderName: name,
    skillsRoot,
  });
}

function relativePaths(scanned: ScannedPackage): string[] {
  return scanned.resources.map((resource) => resource.relativePath).sort();
}

function canonicalPath(value: string): string {
  return realpathSync.native(value);
}

/**
 * Deterministic `readDirectory` seam: fail with EACCES for the chosen paths and
 * delegate everything else to the real filesystem. This works on Windows and
 * POSIX without chmod/ACL side effects.
 */
function failingReadDirectory(failingPaths: readonly string[]): ReadDirectoryFn {
  const blocked = new Set(failingPaths.map((entry) => path.resolve(entry)));
  return async (directoryPath) => {
    if (blocked.has(path.resolve(directoryPath))) {
      throw Object.assign(new Error("EACCES: permission denied"), { code: "EACCES" });
    }
    return await readdir(directoryPath);
  };
}

/** Create a valid Skill at `<root>/skills/<name>/SKILL.md` (or a custom directory). */
async function writeSkillDirectory(
  root: string,
  name: string,
  relativeDirectory = `skills/${name}`,
): Promise<string> {
  const skillDirectory = path.join(root, ...relativeDirectory.split("/"));
  await mkdir(skillDirectory, { recursive: true });
  await writeFile(
    path.join(skillDirectory, "SKILL.md"),
    `---\nname: ${name}\ndescription: Discovery diagnostic fixture ${name}.\n---\n`,
    "utf8",
  );
  return skillDirectory;
}

describe("parseSkillFrontmatter", () => {
  it("accepts name and description, including folded and quoted values", () => {
    expect(parseSkillFrontmatter("---\nname: alpha\ndescription: hello\n---\n")).toEqual({
      ok: true,
      name: "alpha",
      description: "hello",
    });
    expect(
      parseSkillFrontmatter('---\nname: "alpha"\ndescription: >\n  folded\n  value\n---\n'),
    ).toEqual({ ok: true, name: "alpha", description: "folded value" });
  });

  it("rejects a missing fence, an unterminated fence and missing fields", () => {
    expect(parseSkillFrontmatter("# no frontmatter\n").ok).toBe(false);
    expect(parseSkillFrontmatter("---\nname: alpha\n").ok).toBe(false);
    expect(parseSkillFrontmatter("---\ndescription: only\n---\n").ok).toBe(false);
    expect(parseSkillFrontmatter("---\nname: alpha\n---\n").ok).toBe(false);
    expect(parseSkillFrontmatter("---\nnot a key value line\n---\n").ok).toBe(false);
  });

  it("rejects boolean, number, array and object values for name and description", () => {
    for (const text of [
      "---\nname: true\ndescription: ok\n---\n",
      "---\nname: 42\ndescription: ok\n---\n",
      "---\nname: alpha\ndescription: false\n---\n",
      "---\nname: alpha\ndescription: 3.14\n---\n",
      "---\nname: alpha\ndescription: null\n---\n",
      "---\nname: alpha\ndescription: [a, b]\n---\n",
      "---\nname: alpha\ndescription: {kind: x}\n---\n",
      "---\nname: alpha\ndescription:\n  - one\n---\n",
      "---\nname: alpha\ndescription:\n  nested: value\n---\n",
    ]) {
      expect(parseSkillFrontmatter(text).ok).toBe(false);
    }
  });

  it("accepts quoted or block scalar strings that look like other YAML types", () => {
    expect(parseSkillFrontmatter('---\nname: "42"\ndescription: "true"\n---\n')).toEqual({
      ok: true,
      name: "42",
      description: "true",
    });
    expect(
      parseSkillFrontmatter("---\nname: literal\ndescription: |\n  line one\n  line two\n---\n"),
    ).toEqual({ ok: true, name: "literal", description: "line one\nline two" });
  });
});

describe("classifyResource", () => {
  it("applies the design priority order", () => {
    expect(classifyResource("SKILL.md", "skill", true)).toBe("SkillEntry");
    expect(classifyResource("other/deep.proto", "skill", false)).toBe("Schema");
    expect(classifyResource("references/notes.proto", "skill", false)).toBe("Schema");
    expect(classifyResource("schemas/nested/schema.json", "skill", false)).toBe("Schema");
    expect(classifyResource("references/deep/inner.md", "skill", false)).toBe("Reference");
    expect(classifyResource("scripts/nested/tool.py", "skill", false)).toBe("Script");
    expect(classifyResource("tests/test_alpha.py", "skill", false)).toBe("Other");
    expect(classifyResource("notes.txt", "skill", false)).toBe("Other");
  });

  it("keeps Project-level lib and output files as Other", () => {
    expect(classifyResource("generated/thing.proto", "lib", false)).toBe("Other");
    expect(classifyResource("schemas/a.json", "lib", false)).toBe("Other");
    expect(classifyResource("references/a.md", "output", false)).toBe("Other");
    expect(classifyResource("scripts/a.py", "output", false)).toBe("Other");
    expect(classifyResource("references/a.md", "package-root", false)).toBe("Other");
  });
});

describe("scanPackage · root-a standard skills root", () => {
  it("discovers every Skill with the documented status", async () => {
    const scanned = await scanFixture("root-a-skills-root", "skills");
    expect(scanned.status).toBe("READY");
    expect(scanned.rootMode).toBe("configured-root");
    expect(scanned.error).toBeNull();
    expect(scanned.skills.map((skill) => [skill.name, skill.status])).toEqual([
      ["alpha", "READY"],
      ["beta", "READY"],
    ]);
  });

  it("classifies resources and keeps the Project ownership", async () => {
    const scanned = await scanFixture("root-a-skills-root", "skills");
    const byPath = new Map(scanned.resources.map((resource) => [resource.relativePath, resource]));
    expect(byPath.get("skills/alpha/SKILL.md")?.kind).toBe("SkillEntry");
    expect(byPath.get("skills/alpha/SKILL.md")?.skillName).toBe("alpha");
    expect(byPath.get("skills/alpha/references/guide.md")?.kind).toBe("Reference");
    expect(byPath.get("skills/alpha/scripts/run.py")?.kind).toBe("Script");
    expect(byPath.get("skills/alpha/schemas/alpha.schema.json")?.kind).toBe("Schema");
    expect(byPath.get("skills/alpha/other/deep.proto")?.kind).toBe("Schema");
    expect(byPath.get("skills/alpha/other/notes.txt")?.kind).toBe("Other");
    expect(byPath.get("skills/alpha/tests/test_alpha.py")?.kind).toBe("Other");
    expect(byPath.get("skills/beta/references/notes.proto")?.kind).toBe("Schema");
    expect(byPath.get("skills/beta/references/deep/inner.md")?.kind).toBe("Reference");
    expect(byPath.get("skills/beta/schemas/nested/schema.json")?.kind).toBe("Schema");
    expect(byPath.get("skills/beta/scripts/nested/tool.py")?.kind).toBe("Script");
    expect(byPath.get("lib/project_util.py")?.kind).toBe("Other");
    expect(byPath.get("lib/project_util.py")?.isDirectory).toBe(false);
    expect(byPath.get("lib/project_util.py")?.skillName).toBeNull();
    expect(byPath.get("lib/generated/thing.proto")?.kind).toBe("Other");
    expect(byPath.get("output/report.json")?.kind).toBe("Other");
    expect(byPath.get("output/report.json")?.isDirectory).toBe(false);
    expect(byPath.get("output/report.json")?.skillName).toBeNull();
    // Real directories are resources too and always classify as Other, even
    // when their name matches a file-classification rule such as references/.
    expect(byPath.get("skills/alpha/SKILL.md")?.isDirectory).toBe(false);
    expect(byPath.get("skills/alpha/references/guide.md")?.isDirectory).toBe(false);
    expect(byPath.get("skills/alpha")?.kind).toBe("Other");
    expect(byPath.get("skills/alpha")?.isDirectory).toBe(true);
    expect(byPath.get("skills/alpha")?.skillName).toBe("alpha");
    expect(byPath.get("skills/alpha")?.scope).toBe("skill");
    expect(byPath.get("skills/alpha/references")?.kind).toBe("Other");
    expect(byPath.get("skills/alpha/references")?.isDirectory).toBe(true);
    expect(byPath.get("skills/beta/references")?.kind).toBe("Other");
    expect(byPath.get("skills/beta/schemas")?.kind).toBe("Other");
    expect(byPath.get("skills/beta/scripts")?.kind).toBe("Other");
    expect(byPath.get("lib")?.kind).toBe("Other");
    expect(byPath.get("lib")?.isDirectory).toBe(true);
    expect(byPath.get("lib")?.scope).toBe("lib");
    expect(byPath.get("lib/generated")?.kind).toBe("Other");
    expect(byPath.get("output")?.kind).toBe("Other");
    expect(byPath.get("output")?.isDirectory).toBe(true);
    expect(byPath.get("output")?.scope).toBe("output");
  });

  it("projects real directories with Skill, lib and output ownership", async () => {
    const scanned = await scanFixture("root-a-skills-root", "skills");
    const directories = new Map(
      scanned.resources
        .filter((resource) => resource.isDirectory)
        .map((resource) => [resource.relativePath, resource]),
    );
    expect([...directories.keys()].sort()).toEqual([
      "lib",
      "lib/generated",
      "output",
      "skills/alpha",
      "skills/alpha/other",
      "skills/alpha/references",
      "skills/alpha/schemas",
      "skills/alpha/scripts",
      "skills/alpha/tests",
      "skills/beta",
      "skills/beta/references",
      "skills/beta/references/deep",
      "skills/beta/schemas",
      "skills/beta/schemas/nested",
      "skills/beta/scripts",
      "skills/beta/scripts/nested",
      "skills/beta/tests",
    ]);
    const fixtureRoot = canonicalPath(path.join(FIXTURES, "root-a-skills-root"));
    for (const directory of directories.values()) {
      expect(directory.kind).toBe("Other");
      expect(directory.isDirectory).toBe(true);
      expect(directory.path).toBe(path.join(fixtureRoot, ...directory.relativePath.split("/")));
    }
    expect(directories.get("skills/alpha")?.skillName).toBe("alpha");
    expect(directories.get("skills/alpha/other")?.skillName).toBe("alpha");
    expect(directories.get("skills/alpha/references")?.skillName).toBe("alpha");
    expect(directories.get("skills/beta")?.skillName).toBe("beta");
    expect(directories.get("skills/beta/schemas/nested")?.skillName).toBe("beta");
    expect(directories.get("lib")?.skillName).toBeNull();
    expect(directories.get("lib")?.scope).toBe("lib");
    expect(directories.get("lib/generated")?.scope).toBe("lib");
    expect(directories.get("output")?.skillName).toBeNull();
    expect(directories.get("output")?.scope).toBe("output");
    // Excluded directories never become directory resources.
    for (const excluded of ["node_modules", ".venv", "dist", "build", ".skill-studio"]) {
      expect(directories.has(`skills/beta/${excluded}`)).toBe(false);
    }
    expect(directories.has(".git")).toBe(false);
    // Every non-directory entry is a file resource.
    const files = scanned.resources.filter((resource) => !resource.isDirectory);
    expect(files.length).toBe(16);
    expect(scanned.resources.length).toBe(33);
  });

  it("never enumerates excluded directories", async () => {
    const scanned = await scanFixture("root-a-skills-root", "skills");
    for (const resource of scanned.resources) {
      expect(resource.relativePath).not.toMatch(
        /(^|\/)(node_modules|\.venv|dist|build|\.skill-studio|\.git)(\/|$)/,
      );
    }
  });

  it("enumerates exactly the bounded tree", async () => {
    const scanned = await scanFixture("root-a-skills-root", "skills");
    expect(relativePaths(scanned)).toEqual([
      "lib",
      "lib/generated",
      "lib/generated/thing.proto",
      "lib/project_util.py",
      "output",
      "output/report.json",
      "skills/alpha",
      "skills/alpha/SKILL.md",
      "skills/alpha/other",
      "skills/alpha/other/deep.proto",
      "skills/alpha/other/notes.txt",
      "skills/alpha/references",
      "skills/alpha/references/guide.md",
      "skills/alpha/schemas",
      "skills/alpha/schemas/alpha.schema.json",
      "skills/alpha/scripts",
      "skills/alpha/scripts/run.py",
      "skills/alpha/tests",
      "skills/alpha/tests/test_alpha.py",
      "skills/beta",
      "skills/beta/SKILL.md",
      "skills/beta/references",
      "skills/beta/references/deep",
      "skills/beta/references/deep/inner.md",
      "skills/beta/references/notes.proto",
      "skills/beta/schemas",
      "skills/beta/schemas/nested",
      "skills/beta/schemas/nested/schema.json",
      "skills/beta/scripts",
      "skills/beta/scripts/nested",
      "skills/beta/scripts/nested/tool.py",
      "skills/beta/tests",
      "skills/beta/tests/test_beta.py",
    ]);
    expect(scanned.resources.length).toBe(33);
  });
});

describe("scanPackage · discovery root rules", () => {
  it("returns EMPTY when the configured root does not exist", async () => {
    const scanned = await scanFixture("root-b-missing-root", "skills");
    expect(scanned.status).toBe("EMPTY");
    expect(scanned.rootMode).toBe("configured-root");
    expect(scanned.skillsRootPath?.endsWith(path.join("root-b-missing-root", "skills"))).toBe(true);
    expect(scanned.skills).toEqual([]);
    expect(scanned.resources).toEqual([]);
    expect(scanned.links).toEqual([]);
    expect(scanned.issues).toEqual([]);
    expect(scanned.diagnostics).toEqual([]);
    expect(scanned.error).toBeNull();
  });

  it("keeps the Package EMPTY but still projects Project-level lib/output when skillsRoot is missing", async () => {
    const scanned = await scanFixture("root-n-missing-root-lib-output", "skills");

    expect(scanned.status).toBe("EMPTY");
    expect(scanned.rootMode).toBe("configured-root");
    expect(scanned.error).toBeNull();
    expect(scanned.skills).toEqual([]);
    expect(
      scanned.skillsRootPath?.endsWith(path.join("root-n-missing-root-lib-output", "skills")),
    ).toBe(true);
    expect(
      scanned.projectLibPath?.endsWith(path.join("root-n-missing-root-lib-output", "lib")),
    ).toBe(true);
    expect(
      scanned.projectOutputPath?.endsWith(path.join("root-n-missing-root-lib-output", "output")),
    ).toBe(true);
    expect(scanned.issues).toEqual([]);
    expect(scanned.links).toEqual([]);

    expect(relativePaths(scanned)).toEqual([
      "lib",
      "lib/generated",
      "lib/generated/thing.proto",
      "lib/project_util.py",
      "output",
      "output/nested",
      "output/nested/trace.json",
      "output/report.json",
    ]);
    const byPath = new Map(scanned.resources.map((resource) => [resource.relativePath, resource]));
    for (const directory of ["lib", "lib/generated", "output", "output/nested"]) {
      const resource = byPath.get(directory);
      expect(resource?.kind, `${directory} must stay Other`).toBe("Other");
      expect(resource?.isDirectory, `${directory} must be a directory`).toBe(true);
      expect(resource?.skillName).toBeNull();
    }
    for (const file of [
      "lib/generated/thing.proto",
      "lib/project_util.py",
      "output/nested/trace.json",
      "output/report.json",
    ]) {
      const resource = byPath.get(file);
      expect(resource?.kind, `${file} must stay Other`).toBe("Other");
      expect(resource?.isDirectory, `${file} must be a file`).toBe(false);
      expect(resource?.skillName).toBeNull();
    }
    // Every relative path appears exactly once (no duplicated standalone or
    // configured-root scan).
    expect(new Set(relativePaths(scanned)).size).toBe(scanned.resources.length);
  });

  it("uses standalone-root when the folder itself holds SKILL.md", async () => {
    const scanned = await scanFixture("root-c-standalone", "skills");
    expect(scanned.rootMode).toBe("standalone-root");
    expect(scanned.status).toBe("READY");
    expect(scanned.skills.map((skill) => skill.name)).toEqual(["root-c-standalone"]);
    expect(scanned.projectLibPath).toBeNull();
    expect(scanned.projectOutputPath).toBeNull();
    const paths = relativePaths(scanned);
    // The exclusion list of the baseline is fixed (`.git`, `node_modules`,
    // `.venv`, `dist`, `build`, `.skill-studio`), so `.vscode` and its settings
    // file stay visible as `Other` resources of a standalone Skill instead of
    // being hidden.
    expect(paths).toEqual([
      ".vscode",
      ".vscode/settings.json",
      "SKILL.md",
      "lib",
      "lib/inner.py",
      "output",
      "output/out.json",
      "references",
      "references/x.md",
      "schemas",
      "schemas/z.json",
      "scripts",
      "scripts/y.py",
    ]);
    expect(scanned.resources.length).toBe(13);
    const kinds = new Map(
      scanned.resources.map((resource) => [resource.relativePath, resource.kind]),
    );
    expect(kinds.get("SKILL.md")).toBe("SkillEntry");
    expect(kinds.get(".vscode")).toBe("Other");
    expect(kinds.get("lib")).toBe("Other");
    expect(kinds.get("output")).toBe("Other");
    expect(kinds.get("references")).toBe("Other");
    expect(kinds.get("references/x.md")).toBe("Reference");
    expect(kinds.get("scripts")).toBe("Other");
    expect(kinds.get("scripts/y.py")).toBe("Script");
    expect(kinds.get("schemas")).toBe("Other");
    expect(kinds.get("schemas/z.json")).toBe("Schema");
    const directories = scanned.resources
      .filter((resource) => resource.isDirectory)
      .map((resource) => resource.relativePath)
      .sort();
    expect(directories).toEqual([".vscode", "lib", "output", "references", "schemas", "scripts"]);
    const files = scanned.resources.filter((resource) => !resource.isDirectory);
    expect(files.length).toBe(7);
    expect(files.some((resource) => resource.relativePath === "SKILL.md")).toBe(true);
    expect(
      scanned.resources.every(
        (resource) => resource.skillName === "root-c-standalone" && resource.scope === "skill",
      ),
    ).toBe(true);
    // The standalone Skill owns lib/output; no duplicate Project-level groups.
    for (const directory of scanned.resources.filter((resource) => resource.isDirectory)) {
      expect(directory.kind).toBe("Other");
    }
    expect(
      scanned.resources.find((resource) => resource.relativePath === "SKILL.md")?.isDirectory,
    ).toBe(false);
  });

  it("reports PROJECT_CONFIG_INVALID for an illegal explicit root without falling back", async () => {
    const scanned = await scanFixture("root-d-invalid-config", "../outside-root");
    expect(scanned.status).toBe("ERROR");
    expect(scanned.error?.code).toBe("PROJECT_CONFIG_INVALID");
    expect(scanned.skills).toEqual([]);
    expect(scanned.resources).toEqual([]);
  });

  it("honours an explicitly configured .agents/skills root only", async () => {
    const scanned = await scanFixture("root-f-agents-skills", ".agents/skills");
    expect(scanned.rootMode).toBe("configured-root");
    expect(scanned.skills.map((skill) => skill.name)).toEqual(["delta"]);
    expect(relativePaths(scanned).some((entry) => entry.startsWith("skills/ignored-skill"))).toBe(
      false,
    );
  });

  it("does not use .agents/skills when it is not configured", async () => {
    const scanned = await scanFixture("root-f-agents-skills", "skills");
    expect(scanned.skills.map((skill) => skill.name)).toEqual(["ignored-skill"]);
    expect(relativePaths(scanned).some((entry) => entry.startsWith(".agents/"))).toBe(false);
  });
});

describe("scanPackage · INCOMPLETE shapes", () => {
  it("marks missing, mismatched and unparseable frontmatter as INCOMPLETE", async () => {
    const scanned = await scanFixture("root-e-incomplete", "skills");
    expect(scanned.status).toBe("PARTIAL");
    const statuses = new Map(scanned.skills.map((skill) => [skill.name, skill.status]));
    expect(statuses.get("valid-one")).toBe("READY");
    for (const name of [
      "missing-name",
      "missing-description",
      "mismatch",
      "broken-frontmatter",
      "no-entry",
    ]) {
      expect(statuses.get(name)).toBe("INCOMPLETE");
    }
    const codes = new Map(scanned.skills.map((skill) => [skill.name, skill.error?.code]));
    expect(codes.get("mismatch")).toBe("INVALID_PACKAGE");
    expect(codes.get("broken-frontmatter")).toBe("INVALID_PACKAGE");
    expect(codes.get("no-entry")).toBe("INVALID_PACKAGE");
  });
});

describe("scanPackage · multi-root members", () => {
  it("produces one Package per folder", async () => {
    const first = await scanFixture("root-g-multi-root-a", "skills");
    const second = await scanFixture("root-g-multi-root-b", "skills");
    expect(first.skills.map((skill) => skill.name)).toEqual(["one"]);
    expect(second.skills.map((skill) => skill.name)).toEqual(["two"]);
    expect(first.name).toBe("root-g-multi-root-a");
    expect(second.name).toBe("root-g-multi-root-b");
  });
});

describe("scanPackage · typed frontmatter fixture", () => {
  it("accepts real string samples and marks typed non-strings INCOMPLETE", async () => {
    const scanned = await scanFixture("root-k-frontmatter-types", "skills");
    expect(scanned.status).toBe("PARTIAL");
    const statuses = new Map(scanned.skills.map((skill) => [skill.name, skill.status]));
    expect(statuses.get("good")).toBe("READY");
    expect(statuses.get("folded")).toBe("READY");
    expect(statuses.get("block-literal")).toBe("READY");
    for (const name of ["bad-boolean", "bad-number", "bad-array", "bad-object"]) {
      expect(statuses.get(name)).toBe("INCOMPLETE");
    }
  });
});

describe("scanPackage · controlled skillsRoot path safety", () => {
  it("fails closed when an intermediate skillsRoot directory is an external symlink", async () => {
    const workspace = await temporaryDirectory("pkgx-root-link-outside-");
    const projectPath = path.join(workspace, "project");
    const outside = path.join(workspace, "outside");
    await mkdir(path.join(projectPath), { recursive: true });
    await mkdir(path.join(outside, "skills", "outside-skill"), { recursive: true });
    await writeFile(
      path.join(outside, "skills", "outside-skill", "SKILL.md"),
      "---\nname: outside-skill\ndescription: Must never be discovered through a link.\n---\n",
      "utf8",
    );
    await symlink(outside, path.join(projectPath, "linked"), "junction");

    const scanned = await scanPackage({
      workspaceFolderPath: projectPath,
      workspaceFolderName: "project",
      skillsRoot: "linked/skills",
    });
    expect(scanned.status).toBe("ERROR");
    expect(scanned.error?.code).toBe("PROJECT_CONFIG_INVALID");
    expect(scanned.skills).toEqual([]);
    expect(scanned.resources).toEqual([]);
  });

  it("fails closed when an intermediate skillsRoot directory is an internal junction", async () => {
    const workspace = await temporaryDirectory("pkgx-root-junction-internal-");
    const projectPath = path.join(workspace, "project");
    await mkdir(path.join(projectPath, "real", "skills", "inner-skill"), { recursive: true });
    await writeFile(
      path.join(projectPath, "real", "skills", "inner-skill", "SKILL.md"),
      "---\nname: inner-skill\ndescription: Must never be discovered through a junction.\n---\n",
      "utf8",
    );
    await symlink(path.join(projectPath, "real"), path.join(projectPath, "alias"), "junction");

    const scanned = await scanPackage({
      workspaceFolderPath: projectPath,
      workspaceFolderName: "project",
      skillsRoot: "alias/skills",
    });
    expect(scanned.status).toBe("ERROR");
    expect(scanned.error?.code).toBe("PROJECT_CONFIG_INVALID");
    expect(scanned.skills).toEqual([]);
    expect(scanned.resources).toEqual([]);
  });
});

describe("scanPackage · links and junctions are never followed", () => {
  it("reports diagnostic links and never returns their content", async () => {
    const workspace = await temporaryDirectory("pkgx-links-");
    const projectPath = path.join(workspace, "project");
    await cp(path.join(FIXTURES, "root-a-skills-root"), projectPath, { recursive: true });
    const outside = path.join(workspace, "outside");
    await mkdir(outside, { recursive: true });
    await writeFile(path.join(outside, "secret.txt"), "outside\n", "utf8");

    const internalLink = path.join(projectPath, "skills", "alpha", "references", "linked-internal");
    const externalLink = path.join(projectPath, "skills", "beta", "scripts", "linked-external");
    const linkedSkill = path.join(projectPath, "skills", "linked-skill");
    const danglingLink = path.join(projectPath, "skills", "alpha", "references", "linked-dangling");
    await symlink(
      path.join(projectPath, "skills", "alpha", "references"),
      internalLink,
      "junction",
    );
    await symlink(outside, externalLink, "junction");
    await symlink(outside, linkedSkill, "junction");
    await symlink(
      path.join(projectPath, "skills", "alpha", "references", "does-not-exist"),
      danglingLink,
      "junction",
    );

    const scanned = await scanPackage({
      workspaceFolderPath: projectPath,
      workspaceFolderName: "project",
      skillsRoot: "skills",
    });

    // No resource may come from a link, and the linked Skill is not a Skill.
    expect(scanned.resources.some((resource) => resource.relativePath.includes("linked-"))).toBe(
      false,
    );
    expect(scanned.skills.map((skill) => skill.name)).toEqual(["alpha", "beta"]);

    const linkCodes = new Map(scanned.links.map((link) => [link.name, link.error.code]));
    expect(linkCodes.get("linked-internal")).toBe("NOT_READABLE");
    expect(linkCodes.get("linked-external")).toBe("OUTSIDE_WORKSPACE");
    expect(linkCodes.get("linked-skill")).toBe("OUTSIDE_WORKSPACE");
    expect(linkCodes.get("linked-dangling")).toBe("NOT_READABLE");
    expect(scanned.status).toBe("READY");
  });
});

describe("scanPackage · unreadable directory diagnostics", () => {
  it("keeps lib/output readable and reports PARTIAL when lib is unreadable while skillsRoot is missing", async () => {
    const workspace = await temporaryDirectory("pkgx-missing-root-unreadable-lib-");
    const projectPath = path.join(workspace, "project");
    await mkdir(path.join(projectPath, "lib"), { recursive: true });
    await mkdir(path.join(projectPath, "output"), { recursive: true });
    await writeFile(path.join(projectPath, "lib", "hidden.py"), 'print("hidden")\n', "utf8");
    await writeFile(path.join(projectPath, "output", "report.json"), "{}\n", "utf8");
    const physicalProject = canonicalPath(projectPath);

    const scanned = await scanPackage({
      workspaceFolderPath: projectPath,
      workspaceFolderName: "project",
      skillsRoot: "skills",
      readDirectory: failingReadDirectory([path.join(physicalProject, "lib")]),
    });

    expect(scanned.status).toBe("PARTIAL");
    expect(scanned.error).toBeNull();
    expect(scanned.skills).toEqual([]);
    expect(scanned.rootMode).toBe("configured-root");
    expect(scanned.skillsRootPath?.endsWith(path.join("project", "skills"))).toBe(true);

    const resourcePaths = relativePaths(scanned);
    expect(resourcePaths).toContain("lib");
    expect(resourcePaths).not.toContain("lib/hidden.py");
    expect(resourcePaths).toContain("output");
    expect(resourcePaths).toContain("output/report.json");
    expect(scanned.resources.find((resource) => resource.relativePath === "lib")?.isDirectory).toBe(
      true,
    );

    expect(scanned.issues).toHaveLength(1);
    expect(scanned.issues[0]?.relativePath).toBe("lib");
    expect(scanned.issues[0]?.name).toBe("lib");
    expect(scanned.issues[0]?.skillName).toBeNull();
    expect(scanned.issues[0]?.scope).toBe("lib");
    expect(scanned.issues[0]?.error.code).toBe("NOT_READABLE");
    expect(scanned.issues[0]?.error.message).toContain("directory could not be read");
    expect(scanned.diagnostics.map((diagnostic) => diagnostic.code)).toEqual(["NOT_READABLE"]);
  });

  it("returns EMPTY for a truly empty configured root", async () => {
    const workspace = await temporaryDirectory("pkgx-empty-root-");
    const projectPath = path.join(workspace, "project");
    await mkdir(path.join(projectPath, "skills"), { recursive: true });

    const scanned = await scanPackage({
      workspaceFolderPath: projectPath,
      workspaceFolderName: "project",
      skillsRoot: "skills",
    });

    expect(scanned.status).toBe("EMPTY");
    expect(scanned.rootMode).toBe("configured-root");
    expect(scanned.skillsRootPath?.endsWith(path.join("project", "skills"))).toBe(true);
    expect(scanned.error).toBeNull();
    expect(scanned.skills).toEqual([]);
    expect(scanned.resources).toEqual([]);
    expect(scanned.links).toEqual([]);
    expect(scanned.issues).toEqual([]);
    expect(scanned.diagnostics).toEqual([]);
  });

  it("uses standalone-root when the default root is missing and the folder holds SKILL.md", async () => {
    const workspace = await temporaryDirectory("pkgx-standalone-missing-");
    const projectPath = path.join(workspace, "project");
    await mkdir(projectPath, { recursive: true });
    await writeFile(
      path.join(projectPath, "SKILL.md"),
      "---\nname: project\ndescription: Default root is absent; the folder itself is the Skill.\n---\n",
      "utf8",
    );

    const scanned = await scanPackage({
      workspaceFolderPath: projectPath,
      workspaceFolderName: "project",
      skillsRoot: undefined,
    });

    expect(scanned.rootMode).toBe("standalone-root");
    expect(scanned.status).toBe("READY");
    expect(scanned.skills.map((skill) => [skill.name, skill.status])).toEqual([
      ["project", "READY"],
    ]);
    expect(scanned.skillsRootPath).toBe(canonicalPath(projectPath));
    expect(relativePaths(scanned)).toEqual(["SKILL.md"]);
  });

  it("returns ERROR/NOT_READABLE with a distinct message when the configured root is not a directory", async () => {
    const workspace = await temporaryDirectory("pkgx-root-is-file-");
    const projectPath = path.join(workspace, "project");
    await mkdir(projectPath, { recursive: true });
    await writeFile(path.join(projectPath, "skills"), "not a directory\n", "utf8");

    const scanned = await scanPackage({
      workspaceFolderPath: projectPath,
      workspaceFolderName: "project",
      skillsRoot: "skills",
    });

    expect(scanned.status).toBe("ERROR");
    expect(scanned.error?.code).toBe("NOT_READABLE");
    expect(scanned.error?.message).toContain("not a readable directory");
    expect(scanned.error?.message).toContain("expected a directory");
    expect(scanned.error?.message).not.toContain("could not be read");
    expect(scanned.skillsRootPath?.endsWith(path.join("project", "skills"))).toBe(true);
    expect(scanned.skills).toEqual([]);
    expect(scanned.resources).toEqual([]);
  });

  it("returns ERROR/NOT_READABLE when the configured root cannot be listed", async () => {
    const workspace = await temporaryDirectory("pkgx-root-unreadable-");
    const projectPath = path.join(workspace, "project");
    await writeSkillDirectory(projectPath, "alpha");
    const physicalProject = canonicalPath(projectPath);

    const scanned = await scanPackage({
      workspaceFolderPath: projectPath,
      workspaceFolderName: "project",
      skillsRoot: "skills",
      readDirectory: failingReadDirectory([path.join(physicalProject, "skills")]),
    });

    expect(scanned.status).toBe("ERROR");
    expect(scanned.error?.code).toBe("NOT_READABLE");
    expect(scanned.error?.message).toContain("skillsRoot could not be read");
    expect(scanned.error?.message).toContain("EACCES");
    expect(scanned.error?.message).not.toContain("not a readable directory");
    expect(scanned.skillsRootPath).toBe(path.join(physicalProject, "skills"));
    expect(scanned.skills).toEqual([]);
    expect(scanned.resources).toEqual([]);
  });

  it("keeps readable resources and reports PARTIAL when a nested directory cannot be listed", async () => {
    const workspace = await temporaryDirectory("pkgx-nested-unreadable-");
    const projectPath = path.join(workspace, "project");
    const skillDirectory = await writeSkillDirectory(projectPath, "alpha");
    await mkdir(path.join(skillDirectory, "references"), { recursive: true });
    await writeFile(path.join(skillDirectory, "references", "guide.md"), "# guide\n", "utf8");
    await mkdir(path.join(skillDirectory, "scripts"), { recursive: true });
    await writeFile(path.join(skillDirectory, "scripts", "run.py"), 'print("alpha")\n', "utf8");
    const physicalProject = canonicalPath(projectPath);
    const unreadableDirectory = path.join(physicalProject, "skills", "alpha", "references");

    const scanned = await scanPackage({
      workspaceFolderPath: projectPath,
      workspaceFolderName: "project",
      skillsRoot: "skills",
      readDirectory: failingReadDirectory([unreadableDirectory]),
    });

    expect(scanned.status).toBe("PARTIAL");
    expect(scanned.error).toBeNull();
    expect(scanned.skills).toHaveLength(1);
    const alpha = scanned.skills[0];
    expect(alpha?.status).toBe("INCOMPLETE");
    expect(alpha?.error?.code).toBe("NOT_READABLE");
    expect(alpha?.error?.message).toContain("Skill resources could not be read completely");
    expect(alpha?.error?.path).toBe(unreadableDirectory);

    // Readable resources survive; the unreadable directory is itself listed
    // (as a directory resource) but none of its children can be enumerated.
    const resourcePaths = relativePaths(scanned);
    expect(resourcePaths).toContain("skills/alpha");
    expect(resourcePaths).toContain("skills/alpha/SKILL.md");
    expect(resourcePaths).toContain("skills/alpha/references");
    expect(resourcePaths).not.toContain("skills/alpha/references/guide.md");
    expect(resourcePaths).toContain("skills/alpha/scripts");
    expect(resourcePaths).toContain("skills/alpha/scripts/run.py");

    expect(scanned.issues).toHaveLength(1);
    expect(scanned.issues[0]?.relativePath).toBe("skills/alpha/references");
    expect(scanned.issues[0]?.name).toBe("references");
    expect(scanned.issues[0]?.skillName).toBe("alpha");
    expect(scanned.issues[0]?.scope).toBe("skill");
    expect(scanned.issues[0]?.error.code).toBe("NOT_READABLE");
    expect(scanned.issues[0]?.error.message).toContain("directory could not be read");
    expect(scanned.diagnostics).toHaveLength(1);
    expect(scanned.diagnostics[0]?.code).toBe("NOT_READABLE");
  });
});

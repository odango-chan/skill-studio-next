import { cp, mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, describe, expect, it } from "vitest";

import {
  classifyResource,
  parseSkillFrontmatter,
  scanPackage,
} from "../../../extensions/package-explorer/src/discovery";
import type { ScannedPackage } from "../../../extensions/package-explorer/src/types";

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
    expect(scanned.rootMode).toBe("skills-root");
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
    expect(byPath.get("lib/project_util.py")?.skillName).toBeNull();
    expect(byPath.get("lib/generated/thing.proto")?.kind).toBe("Other");
    expect(byPath.get("output/report.json")?.kind).toBe("Other");
    expect(byPath.get("output/report.json")?.skillName).toBeNull();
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
      "lib/generated/thing.proto",
      "lib/project_util.py",
      "output/report.json",
      "skills/alpha/SKILL.md",
      "skills/alpha/other/deep.proto",
      "skills/alpha/other/notes.txt",
      "skills/alpha/references/guide.md",
      "skills/alpha/schemas/alpha.schema.json",
      "skills/alpha/scripts/run.py",
      "skills/alpha/tests/test_alpha.py",
      "skills/beta/SKILL.md",
      "skills/beta/references/deep/inner.md",
      "skills/beta/references/notes.proto",
      "skills/beta/schemas/nested/schema.json",
      "skills/beta/scripts/nested/tool.py",
      "skills/beta/tests/test_beta.py",
    ]);
  });
});

describe("scanPackage · discovery root rules", () => {
  it("returns EMPTY when the configured root does not exist", async () => {
    const scanned = await scanFixture("root-b-missing-root", "skills");
    expect(scanned.status).toBe("EMPTY");
    expect(scanned.rootMode).toBe("skills-root");
    expect(scanned.skills).toEqual([]);
    expect(scanned.resources).toEqual([]);
    expect(scanned.error).toBeNull();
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
    // `.venv`, `dist`, `build`, `.skill-studio`), so `.vscode` stays visible as
    // an `Other` resource of a standalone Skill instead of being hidden.
    expect(paths).toEqual([
      ".vscode/settings.json",
      "SKILL.md",
      "lib/inner.py",
      "output/out.json",
      "references/x.md",
      "schemas/z.json",
      "scripts/y.py",
    ]);
    expect(scanned.resources.length).toBe(7);
    const kinds = new Map(
      scanned.resources.map((resource) => [resource.relativePath, resource.kind]),
    );
    expect(kinds.get("SKILL.md")).toBe("SkillEntry");
    expect(kinds.get("references/x.md")).toBe("Reference");
    expect(kinds.get("scripts/y.py")).toBe("Script");
    expect(kinds.get("schemas/z.json")).toBe("Schema");
    expect(scanned.resources.every((resource) => resource.skillName === "root-c-standalone")).toBe(
      true,
    );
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
    expect(scanned.rootMode).toBe("skills-root");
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
    expect(scanned.status).toBe("INCOMPLETE");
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
    expect(scanned.status).toBe("INCOMPLETE");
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
    await symlink(
      path.join(projectPath, "skills", "alpha", "references"),
      internalLink,
      "junction",
    );
    await symlink(outside, externalLink, "junction");
    await symlink(outside, linkedSkill, "junction");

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
  });
});

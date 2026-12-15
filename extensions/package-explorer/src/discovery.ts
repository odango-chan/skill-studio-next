/**
 * Deterministic Package and Skill discovery (A1 / I-02).
 *
 * Scope rules implemented here:
 * - one open workspace folder is one Project / Package, and at most one
 *   `PackageInfo` is produced per folder;
 * - the discovery root is the configured `skillsRoot` when it is a legal,
 *   existing workspace-relative directory; otherwise a folder that itself is a
 *   real `SKILL.md` directory is treated as `standalone-root`; otherwise the
 *   legal configured (or default) root is used;
 * - a missing root yields `EMPTY`, an illegal explicit root yields
 *   `ERROR` / `PROJECT_CONFIG_INVALID` and never falls back;
 * - only recognized Skills plus the project level `lib` / `output` directories
 *   are enumerated recursively. Home, DSH profiles and the rest of the
 *   workspace are never scanned;
 * - symbolic links and NTFS junctions are never followed, read or recursed
 *   into; they only surface as diagnostic entries.
 */

import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

import {
  classifyLinkTarget,
  EXCLUDED_DIRECTORY_NAMES,
  errorMessage,
  readPathKind,
  resolvePhysicalRoot,
  toRelativePosix,
  validateConfiguredRoot,
} from "./paths";
import type {
  PackageRootMode,
  PackageStatus,
  ResourceKind,
  ResourceScope,
  ScanDiagnostic,
  ScanInput,
  ScannedLink,
  ScannedPackage,
  ScannedResource,
  ScannedSkill,
} from "./types";
import { DEFAULT_SKILLS_ROOT } from "./types";

/** Required Author-facing entry file of one Skill. */
export const SKILL_ENTRY_FILE_NAME = "SKILL.md";

/** Defensive recursion bound; a package is a source tree, not an archive. */
const MAX_WALK_DEPTH = 32;

/** Result of frontmatter parsing. */
export type FrontmatterResult =
  | { readonly ok: true; readonly name: string; readonly description: string }
  | { readonly ok: false; readonly message: string };

/**
 * Parse the minimal YAML frontmatter required by the Skill contract.
 *
 * Only `name` and `description` are contract relevant. Indented continuation
 * lines and block scalars are folded into the previous key so a legitimate
 * multi-line description does not become a false `INCOMPLETE`.
 */
export function parseSkillFrontmatter(text: string): FrontmatterResult {
  const source = text.startsWith("\uFEFF") ? text.slice(1) : text;
  const lines = source.split(/\r\n|\r|\n/);
  if (lines.length === 0 || lines[0]?.trim() !== "---") {
    return { ok: false, message: "SKILL.md must start with a YAML frontmatter fence" };
  }
  let end = -1;
  for (let index = 1; index < lines.length; index += 1) {
    const trimmed = lines[index]?.trim();
    if (trimmed === "---" || trimmed === "...") {
      end = index;
      break;
    }
  }
  if (end < 0) return { ok: false, message: "SKILL.md frontmatter is not terminated" };

  const values = new Map<string, string>();
  let currentKey: string | null = null;
  for (let index = 1; index < end; index += 1) {
    const raw = lines[index] ?? "";
    const trimmed = raw.trim();
    if (trimmed === "") continue;
    const indented = raw.length > 0 && (raw.startsWith(" ") || raw.startsWith("\t"));
    if (indented) {
      if (currentKey === null) {
        return { ok: false, message: `frontmatter line ${index + 1} is unexpectedly indented` };
      }
      const previous = values.get(currentKey) ?? "";
      values.set(currentKey, previous === "" ? trimmed : `${previous} ${trimmed}`);
      continue;
    }
    if (trimmed.startsWith("#")) continue;
    const match = /^([A-Za-z0-9_.-]+)\s*:(.*)$/.exec(raw);
    if (!match || match[1] === undefined) {
      return { ok: false, message: `frontmatter line ${index + 1} is not "key: value"` };
    }
    const key = match[1];
    const value = (match[2] ?? "").trim();
    if (/^[|>][+-]?$/.test(value)) {
      values.set(key, "");
      currentKey = key;
      continue;
    }
    values.set(key, stripYamlQuotes(value));
    currentKey = key;
  }

  const name = (values.get("name") ?? "").trim();
  const description = (values.get("description") ?? "").trim();
  if (name === "") return { ok: false, message: "frontmatter must declare a non-empty name" };
  if (description === "") {
    return { ok: false, message: "frontmatter must declare a non-empty description" };
  }
  return { ok: true, name, description };
}

function stripYamlQuotes(value: string): string {
  if (value.length >= 2) {
    const first = value[0];
    const last = value[value.length - 1];
    if ((first === '"' && last === '"') || (first === "'" && last === "'")) {
      return value.slice(1, -1);
    }
  }
  return value;
}

/**
 * Classify one file that belongs to a Package.
 *
 * Priority is the design order: root `SKILL.md`, any level `.proto`,
 * `schemas/**`, `references/**`, `scripts/**`, then everything else
 * (including `tests/**`).
 */
export function classifyResource(
  relativeToScope: string,
  scope: ResourceScope,
  isSkillEntry: boolean,
): ResourceKind {
  if (isSkillEntry) return "SkillEntry";
  const segments = relativeToScope.split("/");
  const fileName = segments[segments.length - 1] ?? "";
  if (fileName.toLowerCase().endsWith(".proto")) return "Schema";
  const firstSegment = segments[0] ?? "";
  if (firstSegment === "schemas") return "Schema";
  if (firstSegment === "references") return "Reference";
  if (firstSegment === "scripts") return "Script";
  if (scope === "skill" && relativeToScope === SKILL_ENTRY_FILE_NAME) return "SkillEntry";
  return "Other";
}

/** Scan one workspace folder into one Package projection. */
export async function scanPackage(input: ScanInput): Promise<ScannedPackage> {
  const folderPath = path.resolve(input.workspaceFolderPath);
  const folderName = input.workspaceFolderName;
  const folderPhysical = await resolvePhysicalRoot(folderPath);
  if (folderPhysical === undefined) {
    return emptyPackage(folderPath, folderName, {
      code: "INVALID_PACKAGE",
      message: "Workspace folder is not a readable physical directory",
    });
  }

  let rootMode: PackageRootMode = "skills-root";
  let skillsRootPath: string;
  const explicit = input.skillsRoot;

  if (explicit !== undefined) {
    const validation = validateConfiguredRoot(explicit);
    if (!validation.ok) {
      return emptyPackage(folderPath, folderName, {
        code: "PROJECT_CONFIG_INVALID",
        message: `connectionAgent.skillStudio.skillsRoot is invalid: ${validation.reason}`,
        path: explicit,
      });
    }
    const candidate = path.join(folderPhysical, ...validation.value.split("/"));
    const kind = await readPathKind(candidate);
    if (kind === "link") {
      return emptyPackage(folderPath, folderName, {
        code: "PROJECT_CONFIG_INVALID",
        message: "connectionAgent.skillStudio.skillsRoot must not be a symbolic link or junction",
        path: candidate,
      });
    }
    if (kind === "directory") {
      skillsRootPath = candidate;
    } else {
      const standaloneRoot = await detectStandaloneRoot(folderPhysical);
      if (standaloneRoot !== undefined) {
        rootMode = "standalone-root";
        skillsRootPath = standaloneRoot;
      } else {
        skillsRootPath = candidate;
      }
    }
  } else {
    const candidate = path.join(folderPhysical, DEFAULT_SKILLS_ROOT);
    const kind = await readPathKind(candidate);
    if (kind === "directory") {
      skillsRootPath = candidate;
    } else {
      const standaloneRoot = await detectStandaloneRoot(folderPhysical);
      if (standaloneRoot !== undefined) {
        rootMode = "standalone-root";
        skillsRootPath = standaloneRoot;
      } else {
        skillsRootPath = candidate;
      }
    }
  }

  const resources: ScannedResource[] = [];
  const links: ScannedLink[] = [];
  const skills: ScannedSkill[] = [];
  let projectLibPath: string | null = null;
  let projectOutputPath: string | null = null;

  if (rootMode === "standalone-root") {
    // The folder itself is the Skill; project level lib/output must not be
    // enumerated again because they already belong to this Skill's tree.
    const skill = await scanSkillDirectory({
      skillDirectory: skillsRootPath,
      expectedName: folderName,
      folderPhysical,
      resources,
      links,
    });
    if (skill !== undefined) skills.push(skill);
  } else {
    const rootKind = await readPathKind(skillsRootPath);
    if (rootKind !== "directory") {
      return {
        workspaceFolderPath: folderPath,
        physicalRoot: folderPhysical,
        workspaceFolderName: folderName,
        packagePath: folderPath,
        name: folderName,
        status: "EMPTY",
        rootMode,
        skillsRootPath,
        skills: [],
        resources: [],
        links: [],
        projectLibPath: null,
        projectOutputPath: null,
        error: null,
      };
    }
    await scanSkillsRoot({ skillsRootPath, folderPhysical, skills, resources, links });
    projectLibPath = await describeProjectDirectory({
      folderPhysical,
      directoryName: "lib",
      folderPhysicalRoot: folderPhysical,
      links,
    });
    projectOutputPath = await describeProjectDirectory({
      folderPhysical,
      directoryName: "output",
      folderPhysicalRoot: folderPhysical,
      links,
    });
    if (projectLibPath !== null) {
      await walkScope({
        scopeRoot: projectLibPath,
        scope: "lib",
        skillName: null,
        folderPhysical,
        resources,
        links,
      });
    }
    if (projectOutputPath !== null) {
      await walkScope({
        scopeRoot: projectOutputPath,
        scope: "output",
        skillName: null,
        folderPhysical,
        resources,
        links,
      });
    }
  }

  let status: PackageStatus = "READY";
  if (skills.length === 0) status = "EMPTY";
  else if (skills.some((skill) => skill.status === "INCOMPLETE")) status = "INCOMPLETE";

  return {
    workspaceFolderPath: folderPath,
    physicalRoot: folderPhysical,
    workspaceFolderName: folderName,
    packagePath: folderPath,
    name: folderName,
    status,
    rootMode,
    skillsRootPath,
    skills,
    resources,
    links,
    projectLibPath,
    projectOutputPath,
    error: null,
  };
}

function emptyPackage(
  folderPath: string,
  folderName: string,
  error: ScanDiagnostic,
): ScannedPackage {
  return {
    workspaceFolderPath: folderPath,
    physicalRoot: folderPath,
    workspaceFolderName: folderName,
    packagePath: folderPath,
    name: folderName,
    status: "ERROR",
    rootMode: "skills-root",
    skillsRootPath: null,
    skills: [],
    resources: [],
    links: [],
    projectLibPath: null,
    projectOutputPath: null,
    error,
  };
}

/** A folder is a standalone Skill root only when it holds a real `SKILL.md` file. */
async function detectStandaloneRoot(folderPhysical: string): Promise<string | undefined> {
  const entryPath = path.join(folderPhysical, SKILL_ENTRY_FILE_NAME);
  const kind = await readPathKind(entryPath);
  return kind === "file" ? folderPhysical : undefined;
}

async function describeProjectDirectory(options: {
  folderPhysical: string;
  directoryName: string;
  folderPhysicalRoot: string;
  links: ScannedLink[];
}): Promise<string | null> {
  const candidate = path.join(options.folderPhysical, options.directoryName);
  const kind = await readPathKind(candidate);
  if (kind === "directory") return candidate;
  if (kind === "link") {
    options.links.push(
      await makeLink({
        linkPath: candidate,
        name: options.directoryName,
        scope: "package-root",
        skillName: null,
        folderPhysical: options.folderPhysicalRoot,
      }),
    );
  }
  return null;
}

async function scanSkillsRoot(options: {
  skillsRootPath: string;
  folderPhysical: string;
  skills: ScannedSkill[];
  resources: ScannedResource[];
  links: ScannedLink[];
}): Promise<void> {
  const entries = await listDirectoryNames(options.skillsRootPath);
  for (const name of entries) {
    if (EXCLUDED_DIRECTORY_NAMES.has(name.toLowerCase())) continue;
    const candidate = path.join(options.skillsRootPath, name);
    const kind = await readPathKind(candidate);
    if (kind === "link") {
      options.links.push(
        await makeLink({
          linkPath: candidate,
          name,
          scope: "package-root",
          skillName: null,
          folderPhysical: options.folderPhysical,
        }),
      );
      continue;
    }
    if (kind !== "directory") continue;
    const skill = await scanSkillDirectory({
      skillDirectory: candidate,
      expectedName: name,
      folderPhysical: options.folderPhysical,
      resources: options.resources,
      links: options.links,
    });
    if (skill !== undefined) options.skills.push(skill);
  }
}

async function scanSkillDirectory(options: {
  skillDirectory: string;
  expectedName: string;
  folderPhysical: string;
  resources: ScannedResource[];
  links: ScannedLink[];
}): Promise<ScannedSkill | undefined> {
  const entryPath = path.join(options.skillDirectory, SKILL_ENTRY_FILE_NAME);
  const entryKind = await readPathKind(entryPath);

  let skill: ScannedSkill;
  if (entryKind === "link") {
    options.links.push(
      await makeLink({
        linkPath: entryPath,
        name: SKILL_ENTRY_FILE_NAME,
        scope: "skill",
        skillName: options.expectedName,
        folderPhysical: options.folderPhysical,
      }),
    );
    skill = {
      name: options.expectedName,
      path: options.skillDirectory,
      status: "INCOMPLETE",
      error: {
        code: "NOT_READABLE",
        message: "SKILL.md is a symbolic link or junction and was not read",
        path: entryPath,
      },
    };
  } else if (entryKind !== "file") {
    skill = {
      name: options.expectedName,
      path: options.skillDirectory,
      status: "INCOMPLETE",
      error: {
        code: "INVALID_PACKAGE",
        message: "SKILL.md is missing or is not a regular file",
        path: entryPath,
      },
    };
  } else {
    let text: string;
    try {
      text = await readFile(entryPath, "utf8");
    } catch (error) {
      text = "";
      skill = {
        name: options.expectedName,
        path: options.skillDirectory,
        status: "INCOMPLETE",
        error: {
          code: "NOT_READABLE",
          message: `SKILL.md could not be read: ${errorMessage(error)}`,
          path: entryPath,
        },
      };
      await walkScope({
        scopeRoot: options.skillDirectory,
        scope: "skill",
        skillName: options.expectedName,
        folderPhysical: options.folderPhysical,
        resources: options.resources,
        links: options.links,
      });
      return skill;
    }
    const parsed = parseSkillFrontmatter(text);
    if (!parsed.ok) {
      skill = {
        name: options.expectedName,
        path: options.skillDirectory,
        status: "INCOMPLETE",
        error: { code: "INVALID_PACKAGE", message: parsed.message, path: entryPath },
      };
    } else if (parsed.name !== options.expectedName) {
      skill = {
        name: options.expectedName,
        path: options.skillDirectory,
        status: "INCOMPLETE",
        error: {
          code: "INVALID_PACKAGE",
          message: `frontmatter name "${parsed.name}" must equal the Skill directory name "${options.expectedName}"`,
          path: entryPath,
        },
      };
    } else {
      skill = {
        name: options.expectedName,
        path: options.skillDirectory,
        status: "READY",
        error: null,
      };
    }
  }

  await walkScope({
    scopeRoot: options.skillDirectory,
    scope: "skill",
    skillName: options.expectedName,
    folderPhysical: options.folderPhysical,
    resources: options.resources,
    links: options.links,
  });
  return skill;
}

async function listDirectoryNames(directoryPath: string): Promise<string[]> {
  try {
    const entries = await readdir(directoryPath);
    return [...entries].sort((left, right) => (left < right ? -1 : left > right ? 1 : 0));
  } catch {
    return [];
  }
}

async function walkScope(options: {
  scopeRoot: string;
  scope: ResourceScope;
  skillName: string | null;
  folderPhysical: string;
  resources: ScannedResource[];
  links: ScannedLink[];
}): Promise<void> {
  await walkDirectory(options.scopeRoot, options, 0);
}

async function walkDirectory(
  directoryPath: string,
  options: {
    scopeRoot: string;
    scope: ResourceScope;
    skillName: string | null;
    folderPhysical: string;
    resources: ScannedResource[];
    links: ScannedLink[];
  },
  depth: number,
): Promise<void> {
  if (depth > MAX_WALK_DEPTH) return;
  const names = await listDirectoryNames(directoryPath);
  for (const name of names) {
    const candidate = path.join(directoryPath, name);
    const kind = await readPathKind(candidate);
    if (kind === "link") {
      options.links.push(
        await makeLink({
          linkPath: candidate,
          name,
          scope: options.scope,
          skillName: options.skillName,
          folderPhysical: options.folderPhysical,
        }),
      );
      continue;
    }
    if (kind === "directory") {
      if (EXCLUDED_DIRECTORY_NAMES.has(name.toLowerCase())) continue;
      await walkDirectory(candidate, options, depth + 1);
      continue;
    }
    if (kind !== "file") continue;
    const relativeToScope = toRelativePosix(options.scopeRoot, candidate);
    const relativePath = toRelativePosix(options.folderPhysical, candidate);
    options.resources.push({
      kind: classifyResource(
        relativeToScope,
        options.scope,
        options.scope === "skill" && relativeToScope === SKILL_ENTRY_FILE_NAME,
      ),
      path: candidate,
      relativePath,
      name,
      skillName: options.skillName,
      scope: options.scope,
    });
  }
}

async function makeLink(options: {
  linkPath: string;
  name: string;
  scope: ResourceScope;
  skillName: string | null;
  folderPhysical: string;
}): Promise<ScannedLink> {
  const targetClass = await classifyLinkTarget(options.folderPhysical, options.linkPath);
  const error: ScanDiagnostic =
    targetClass === "outside"
      ? {
          code: "OUTSIDE_WORKSPACE",
          message: "Link target resolves outside the workspace folder and was not followed",
          path: options.linkPath,
        }
      : {
          code: "NOT_READABLE",
          message:
            targetClass === "internal"
              ? "Link target is inside the workspace but links are never followed"
              : "Link target cannot be verified and was not followed",
          path: options.linkPath,
        };
  return {
    path: options.linkPath,
    relativePath: toRelativePosix(options.folderPhysical, options.linkPath),
    name: options.name,
    skillName: options.skillName,
    scope: options.scope,
    error,
  };
}

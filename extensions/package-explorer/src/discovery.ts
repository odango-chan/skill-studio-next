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
  walkControlledPath,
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
 * Parse the typed subset of YAML frontmatter required by the Skill contract.
 *
 * Supported subset (deliberately not a general YAML parser):
 * - top-level `key: value` lines;
 * - plain and single/double quoted string scalars;
 * - `|` / `>` block scalars, with indented continuation lines;
 * - indented continuation lines for plain scalars (folded with spaces).
 *
 * For `name` and `description`, values that YAML would type as boolean,
 * number, null, sequence or mapping are rejected. They must be non-empty
 * strings; quoting is the way to express values such as `"true"` or `"42"`.
 * Unknown keys are tolerated and ignored structurally, so this stays a
 * contract-focused reader rather than a claim of general YAML support.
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
  let index = 1;
  while (index < end) {
    const raw = lines[index] ?? "";
    const trimmed = raw.trim();
    if (trimmed === "") {
      index += 1;
      continue;
    }
    if (trimmed.startsWith("#")) {
      index += 1;
      continue;
    }
    if (raw.startsWith(" ") || raw.startsWith("\t")) {
      return { ok: false, message: `frontmatter line ${index + 1} is unexpectedly indented` };
    }
    const match = /^([A-Za-z0-9_.-]+)\s*:(.*)$/.exec(raw);
    if (!match || match[1] === undefined) {
      return { ok: false, message: `frontmatter line ${index + 1} is not "key: value"` };
    }
    const key = match[1];
    const headerValue = (match[2] ?? "").trim();
    index += 1;

    const continuation: string[] = [];
    while (index < end) {
      const next = lines[index] ?? "";
      if (next.trim() === "") {
        continuation.push(next);
        index += 1;
        continue;
      }
      if (next.startsWith(" ") || next.startsWith("\t")) {
        continuation.push(next);
        index += 1;
        continue;
      }
      break;
    }

    if (key !== "name" && key !== "description") continue;

    const nonEmptyContinuation = continuation.filter((line) => line.trim() !== "");
    let value: string;
    if (/^[|>][+-]?$/.test(headerValue)) {
      value = parseYamlBlockScalar(headerValue, continuation);
    } else if (nonEmptyContinuation.length > 0) {
      if (headerValue.startsWith('"') || headerValue.startsWith("'")) {
        return {
          ok: false,
          message: `frontmatter ${key} uses a multi-line quoted scalar outside the supported YAML subset`,
        };
      }
      for (const line of nonEmptyContinuation) {
        const textLine = line.trim();
        if (textLine === "-" || textLine.startsWith("- ")) {
          return {
            ok: false,
            message: `frontmatter ${key} must be a string, not a sequence`,
          };
        }
        if (/^[A-Za-z0-9_.-]+\s*:(\s|$)/.test(textLine)) {
          return {
            ok: false,
            message: `frontmatter ${key} must be a string, not a mapping`,
          };
        }
      }
      const pieces = [
        ...(headerValue === "" ? [] : [headerValue]),
        ...nonEmptyContinuation.map((line) => line.trim()),
      ];
      value = pieces.join(" ");
    } else {
      value = headerValue;
    }

    const parsed = parseYamlStringScalar(value);
    if (!parsed.ok) return { ok: false, message: `frontmatter ${key} ${parsed.message}` };
    const normalized = parsed.value.trim();
    if (normalized === "") {
      return { ok: false, message: `frontmatter ${key} must be a non-empty string` };
    }
    values.set(key, normalized);
  }

  const name = (values.get("name") ?? "").trim();
  const description = (values.get("description") ?? "").trim();
  if (name === "") return { ok: false, message: "frontmatter must declare a non-empty name" };
  if (description === "") {
    return { ok: false, message: "frontmatter must declare a non-empty description" };
  }
  return { ok: true, name, description };
}

function parseYamlBlockScalar(indicator: string, lines: readonly string[]): string {
  const nonEmpty = lines.filter((line) => line.trim() !== "");
  if (nonEmpty.length === 0) return "";
  let indent = Number.POSITIVE_INFINITY;
  for (const line of nonEmpty) {
    const leading = /^(\s*)/.exec(line)?.[1]?.length ?? 0;
    if (leading < indent) indent = leading;
  }
  const cleaned = lines.map((line) => (line.trim() === "" ? "" : line.slice(indent)));
  if (indicator.startsWith("|")) {
    return cleaned.join("\n").trim();
  }
  let value = "";
  for (const line of cleaned) {
    const textLine = line.trim();
    if (textLine === "") {
      if (value !== "" && !value.endsWith("\n")) value += "\n";
      continue;
    }
    if (value === "" || value.endsWith("\n")) value += textLine;
    else value += ` ${textLine}`;
  }
  return value.trim();
}

function isYamlNonStringScalar(value: string): boolean {
  const lower = value.toLowerCase();
  if (
    lower === "true" ||
    lower === "false" ||
    lower === "null" ||
    lower === "~" ||
    lower === "yes" ||
    lower === "no" ||
    lower === "on" ||
    lower === "off"
  ) {
    return true;
  }
  if (/^[+-]?(?:(?:\d[\d_]*(?:\.\d*)?)|(?:\.\d+))(?:[eE][+-]?\d+)?$/.test(value)) return true;
  if (/^[+-]?0[xX][0-9a-fA-F_]+$/.test(value)) return true;
  if (/^[+-]?0[oO][0-7_]+$/.test(value)) return true;
  if (/^[+-]?\.(?:inf|nan)$/i.test(value)) return true;
  return false;
}

function stripPlainYamlComment(value: string): string {
  return value.replace(/\s+#.*$/, "").trim();
}

function parseQuotedYamlString(
  raw: string,
):
  | { readonly ok: true; readonly value: string }
  | { readonly ok: false; readonly message: string } {
  if (raw.startsWith('"')) {
    let escaped = false;
    for (let index = 1; index < raw.length; index += 1) {
      const character = raw[index];
      if (escaped) {
        escaped = false;
        continue;
      }
      if (character === "\\") {
        escaped = true;
        continue;
      }
      if (character === '"') {
        const trailing = raw.slice(index + 1).trim();
        if (trailing !== "" && !trailing.startsWith("#")) {
          return { ok: false, message: "has content after the closing quote" };
        }
        try {
          const parsed: unknown = JSON.parse(raw.slice(0, index + 1));
          if (typeof parsed !== "string") return { ok: false, message: "is not a string" };
          return { ok: true, value: parsed };
        } catch {
          return { ok: false, message: "uses unsupported double-quoted escapes" };
        }
      }
    }
    return { ok: false, message: "has an unterminated double-quoted string" };
  }

  let value = "";
  for (let index = 1; index < raw.length; index += 1) {
    const character = raw[index] ?? "";
    if (character === "'") {
      if (raw[index + 1] === "'") {
        value += "'";
        index += 1;
        continue;
      }
      const trailing = raw.slice(index + 1).trim();
      if (trailing !== "" && !trailing.startsWith("#")) {
        return { ok: false, message: "has content after the closing quote" };
      }
      return { ok: true, value };
    }
    value += character;
  }
  return { ok: false, message: "has an unterminated single-quoted string" };
}

function parseYamlStringScalar(
  raw: string,
):
  | { readonly ok: true; readonly value: string }
  | { readonly ok: false; readonly message: string } {
  const trimmed = raw.trim();
  if (trimmed === "") return { ok: false, message: "must be a non-empty string" };
  if (trimmed.startsWith('"') || trimmed.startsWith("'")) {
    return parseQuotedYamlString(trimmed);
  }
  const plain = stripPlainYamlComment(trimmed);
  if (plain === "") return { ok: false, message: "must be a non-empty string" };
  if (/^[[{]/.test(plain)) {
    return { ok: false, message: "must be a string, not an array or object" };
  }
  if (/^[&*!]/.test(plain)) {
    return { ok: false, message: "uses an unsupported YAML indicator" };
  }
  if (isYamlNonStringScalar(plain)) {
    return { ok: false, message: "must be a string, not a boolean, number, sequence or mapping" };
  }
  return { ok: true, value: plain };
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
  // Project-level lib/output files never take Skill resource semantics.
  if (scope !== "skill") return "Other";
  const segments = relativeToScope.split("/");
  const fileName = segments[segments.length - 1] ?? "";
  if (fileName.toLowerCase().endsWith(".proto")) return "Schema";
  const firstSegment = segments[0] ?? "";
  if (firstSegment === "schemas") return "Schema";
  if (firstSegment === "references") return "Reference";
  if (firstSegment === "scripts") return "Script";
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

  let rootSegments: readonly string[];
  if (explicit !== undefined) {
    const validation = validateConfiguredRoot(explicit);
    if (!validation.ok) {
      return emptyPackage(folderPath, folderName, {
        code: "PROJECT_CONFIG_INVALID",
        message: `connectionAgent.skillStudio.skillsRoot is invalid: ${validation.reason}`,
        path: explicit,
      });
    }
    rootSegments = validation.value.split("/");
  } else {
    rootSegments = [DEFAULT_SKILLS_ROOT];
  }

  const candidate = path.join(folderPhysical, ...rootSegments);
  const rootProbe = await walkControlledPath(folderPhysical, rootSegments, {
    expect: "directory",
    allowMissingFinal: true,
  });
  if (rootProbe.kind === "link") {
    return emptyPackage(folderPath, folderName, {
      code: "PROJECT_CONFIG_INVALID",
      message:
        explicit !== undefined
          ? "connectionAgent.skillStudio.skillsRoot must not traverse a symbolic link or junction"
          : "the skillsRoot discovery path must not traverse a symbolic link or junction",
      path: rootProbe.path,
    });
  }
  if (rootProbe.kind === "invalid" || (explicit !== undefined && rootProbe.kind === "unreadable")) {
    return emptyPackage(folderPath, folderName, {
      code: "PROJECT_CONFIG_INVALID",
      message:
        explicit !== undefined
          ? `connectionAgent.skillStudio.skillsRoot is invalid: ${
              rootProbe.message ?? "invalid path"
            }`
          : `the skillsRoot discovery path is invalid: ${rootProbe.message ?? "invalid path"}`,
      path: rootProbe.path,
    });
  }
  if (rootProbe.ok && rootProbe.kind === "directory") {
    skillsRootPath = rootProbe.path;
  } else {
    const standaloneRoot = await detectStandaloneRoot(folderPhysical);
    if (standaloneRoot !== undefined) {
      rootMode = "standalone-root";
      skillsRootPath = standaloneRoot;
    } else {
      skillsRootPath = candidate;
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

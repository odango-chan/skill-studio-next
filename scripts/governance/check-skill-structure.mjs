#!/usr/bin/env node
// check-skill-structure.mjs — Stage 0 governance check for Git-engineering
// skills under .agents/skills.
//
// CLI (shared contract):
//   node scripts/governance/check-skill-structure.mjs [--root <dir>] [--json] [--quiet]
// Exit codes: 0 = pass (warnings allowed), 1 = violations, 2 = usage/IO/internal error.
//
// This script is read-only and never touches the network.

import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  absoluteFromRel,
  characterLength,
  classifyLinkTarget,
  extractHeadings,
  extractMarkdownLinks,
  fileInfo,
  finding,
  findSectionIds,
  isMainModule,
  listChildDirectories,
  makeReport,
  parseFrontmatter,
  readTextFile,
  resolveRelativeTarget,
  runCli,
  scanPrivacy,
} from './lib.mjs';

const CHECK_NAME = 'skill-structure';
const SKILLS_DIR = '.agents/skills';
const SKILL_ZH_FILE = 'SKILL.md';
const SKILL_EN_FILE = 'SKILL.en.md';

export const REQUIRED_HEADINGS = [
  'Purpose',
  'When to Use',
  'When Not to Use',
  'Inputs',
  'Preconditions',
  'Procedure',
  'Output Contract',
  'Authorization',
  'Failure',
  'Stop',
  'References',
  'Verification',
];

export const REQUIRED_FRONTMATTER_KEYS = ['name', 'description', 'maturity'];
export const MATURITY_VALUES = ['complete', 'skeleton'];
export const MIN_SECTION_IDS = 10;
export const DESCRIPTION_MAX_CHARS = 200;
export const MIN_BODY_CHARS = {
  complete: { zh: 2000, en: 1500 },
  skeleton: { zh: 700, en: 500 },
};
export const SKELETON_ZH_PHRASE = '非生产级骨架';
export const SKELETON_EN_PHRASE = 'not production-ready';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
// SCRIPT_DIR is <repo>/scripts/governance; two directories up is <repo>.
export const DEFAULT_ROOT = path.resolve(SCRIPT_DIR, '..', '..');
export const USAGE = 'Usage: node scripts/governance/check-skill-structure.mjs [--root <dir>] [--json] [--quiet]';

function pushHeadingsCheck(fileLabel, text, violations) {
  const headings = extractHeadings(text);
  for (const token of REQUIRED_HEADINGS) {
    const present = headings.some((heading) => heading.text.toLowerCase().includes(token.toLowerCase()));
    if (!present) {
      violations.push(finding('SKL-010', fileLabel, `missing required heading "${token}"`));
    }
  }
}

function pushSectionIdChecks(fileLabel, text, violations) {
  const ids = findSectionIds(text);
  if (ids.length < MIN_SECTION_IDS) {
    violations.push(finding('SKL-011', fileLabel, `expected at least ${MIN_SECTION_IDS} section markers, found ${ids.length}`));
  }
  const seen = new Set();
  const duplicates = new Set();
  for (const id of ids) {
    if (seen.has(id)) duplicates.add(id);
    seen.add(id);
  }
  for (const id of [...duplicates].sort()) {
    violations.push(finding('SKL-011', fileLabel, `duplicate section marker "${id}"`));
  }
  const expected = ids.map((_, index) => `SEC-${String(index + 1).padStart(3, '0')}`);
  const firstMismatch = ids.findIndex((id, index) => id !== expected[index]);
  if (firstMismatch !== -1) {
    violations.push(
      finding(
        'SKL-011',
        fileLabel,
        `section markers must be sequential from SEC-001; found "${ids[firstMismatch]}" at position ${firstMismatch + 1}, expected "${expected[firstMismatch]}"`,
      ),
    );
  }
}

function pushLinkChecks(root, fileRel, text, violations) {
  // v2 rule: extractMarkdownLinks skips fenced code blocks (``` / ~~~), so only
  // links outside fences — real navigation targets — are resolved here.
  for (const link of extractMarkdownLinks(text)) {
    const target = classifyLinkTarget(link.raw);
    if (target.kind !== 'relative') continue;
    const resolved = resolveRelativeTarget(root, fileRel, target.path);
    if (!resolved.exists) {
      violations.push(finding('SKL-016', fileRel, `line ${link.line}: relative link target not found: ${target.path}`));
    }
  }
}

function checkFrontmatter(root, skillName, skillDirAbs, fileRel, read, violations, warnings) {
  const parsed = parseFrontmatter(read.text);
  const fileLabel = fileRel;
  if (!parsed.ok) {
    violations.push(finding('SKL-002', fileLabel, `invalid or missing frontmatter: ${parsed.error}`));
    return { data: {}, body: read.text, ok: false };
  }
  const data = parsed.data;
  for (const key of REQUIRED_FRONTMATTER_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(data, key)) {
      violations.push(finding('SKL-002', fileLabel, `missing required frontmatter key "${key}"`));
    } else if (key !== 'description' && data[key].trim() === '') {
      // An empty description is reported by SKL-005 instead.
      violations.push(finding('SKL-002', fileLabel, `empty required frontmatter key "${key}"`));
    }
  }
  if (Object.prototype.hasOwnProperty.call(data, 'name') && data.name.trim() !== '' && data.name !== skillName) {
    violations.push(finding('SKL-003', fileLabel, `frontmatter name "${data.name}" does not match directory name "${skillName}"`));
  }
  const maturity = data.maturity;
  if (Object.prototype.hasOwnProperty.call(data, 'maturity') && maturity.trim() !== '' && !MATURITY_VALUES.includes(maturity)) {
    violations.push(finding('SKL-004', fileLabel, `maturity "${maturity}" must be one of: ${MATURITY_VALUES.join(', ')}`));
  }
  if (Object.prototype.hasOwnProperty.call(data, 'description')) {
    const description = data.description.trim();
    const length = characterLength(description);
    if (description === '') {
      violations.push(finding('SKL-005', fileLabel, 'description must be non-empty'));
    } else if (length > DESCRIPTION_MAX_CHARS) {
      violations.push(finding('SKL-005', fileLabel, `description is ${length} characters; maximum is ${DESCRIPTION_MAX_CHARS}`));
    }
  }
  if (!Object.prototype.hasOwnProperty.call(data, 'pair')) {
    warnings.push(finding('SKL-006', fileLabel, 'frontmatter has no "pair" field; pairing is not self-declared'));
  } else {
    const pairValue = data.pair.trim();
    if (pairValue === '') {
      violations.push(finding('SKL-006', fileLabel, 'frontmatter "pair" field is empty'));
    } else {
      const segments = pairValue.split(/[\\/]/);
      if (path.isAbsolute(pairValue) || segments.length !== 1 || pairValue === '.' || pairValue === '..') {
        violations.push(finding('SKL-006', fileLabel, `pair "${pairValue}" must name a file in the same skill directory`));
      } else {
        const pairAbs = path.join(skillDirAbs, pairValue);
        if (!fileInfo(pairAbs).isFile) {
          violations.push(finding('SKL-006', fileLabel, `pair target not found: ${pairValue}`));
        }
      }
    }
  }
  return { data, body: parsed.body, ok: true };
}

/**
 * Run the skill-structure check.
 * @param {{root?: string}} [options]
 */
export function checkSkillStructure(options = {}) {
  const root = path.resolve(options.root ?? DEFAULT_ROOT);
  const violations = [];
  const warnings = [];
  const notes = [];

  const skillsAbs = absoluteFromRel(root, SKILLS_DIR);
  const directories = listChildDirectories(skillsAbs);
  if (!directories.exists) {
    warnings.push(finding('SKL-001', SKILLS_DIR, 'skills directory not found; no skills were checked'));
    notes.push('NO_SKILLS_DIRECTORY: .agents/skills not found; nothing checked');
    return makeReport(CHECK_NAME, root, violations, warnings, notes);
  }

  for (const skillName of directories.names) {
    const skillDirAbs = path.join(skillsAbs, skillName);
    const zhRel = `${SKILLS_DIR}/${skillName}/${SKILL_ZH_FILE}`;
    const enRel = `${SKILLS_DIR}/${skillName}/${SKILL_EN_FILE}`;

    const zhRead = readTextFile(path.join(skillDirAbs, SKILL_ZH_FILE));
    const enRead = readTextFile(path.join(skillDirAbs, SKILL_EN_FILE));

    for (const [fileLabel, read] of [
      [zhRel, zhRead],
      [enRel, enRead],
    ]) {
      if (!read.exists) {
        violations.push(finding('SKL-001', fileLabel, `${path.posix.basename(fileLabel)} not found in skill directory`));
      } else if (!read.ok) {
        violations.push(finding('SKL-001', fileLabel, `${path.posix.basename(fileLabel)} is not valid UTF-8 text`));
      }
    }

    const parsedByLocale = {};
    for (const [locale, fileLabel, read] of [
      ['zh', zhRel, zhRead],
      ['en', enRel, enRead],
    ]) {
      if (!read.ok) continue;

      const parsed = checkFrontmatter(root, skillName, skillDirAbs, fileLabel, read, violations, warnings);
      parsedByLocale[locale] = parsed;

      pushHeadingsCheck(fileLabel, read.text, violations);
      pushSectionIdChecks(fileLabel, read.text, violations);
      pushLinkChecks(root, fileLabel, read.text, violations);

      const maturity = parsed.ok ? parsed.data.maturity : '';
      if (MATURITY_VALUES.includes(maturity)) {
        const limit = MIN_BODY_CHARS[maturity][locale];
        const length = characterLength(parsed.body);
        if (length < limit) {
          const code = maturity === 'complete' ? 'SKL-013' : 'SKL-014';
          violations.push(
            finding(code, fileLabel, `body is ${length} characters; maturity "${maturity}" requires at least ${limit} for ${locale}`),
          );
        }
      }
      if (maturity === 'skeleton') {
        if (locale === 'zh' && !read.text.includes(SKELETON_ZH_PHRASE)) {
          violations.push(finding('SKL-015', fileLabel, `skeleton must state "${SKELETON_ZH_PHRASE}"`));
        }
        if (locale === 'en' && !/not\s+production-ready/i.test(read.text)) {
          violations.push(finding('SKL-015', fileLabel, 'skeleton must state "not production-ready"'));
        }
      }
    }

    // SKL-012: zh/en section-id lists must match in order. Uses the IDs
    // collected independently for each locale (both files must be readable).
    if (zhRead.ok && enRead.ok) {
      const zhIds = findSectionIds(zhRead.text);
      const enIds = findSectionIds(enRead.text);
      const identical = zhIds.length === enIds.length && zhIds.every((id, index) => id === enIds[index]);
      if (!identical) {
        const mismatch = zhIds.findIndex((id, index) => id !== enIds[index]);
        const detail =
          mismatch === -1
            ? `zh has ${zhIds.length} markers, en has ${enIds.length}`
            : `first difference at position ${mismatch + 1}: zh "${zhIds[mismatch] ?? '<none>'}" vs en "${enIds[mismatch] ?? '<none>'}"`;
        violations.push(finding('SKL-012', enRel, `ordered section-id list differs from ${SKILL_ZH_FILE} (${detail})`));
      }
    }
  }

  return makeReport(CHECK_NAME, root, violations, warnings, notes);
}

export {
  classifyLinkTarget,
  extractHeadings,
  extractMarkdownLinks,
  findSectionIds,
  parseFrontmatter,
  scanPrivacy,
};

if (isMainModule(import.meta.url)) {
  process.exitCode = runCli({
    check: CHECK_NAME,
    defaultRoot: DEFAULT_ROOT,
    run: checkSkillStructure,
    usage: USAGE,
  });
}

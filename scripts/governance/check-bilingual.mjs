#!/usr/bin/env node
// check-bilingual.mjs — Stage 0 governance check for the docs/i18n manifest and
// the zh/en document pairs it declares.
//
// CLI (shared contract):
//   node scripts/governance/check-bilingual.mjs [--root <dir>] [--json] [--quiet]
// Exit codes: 0 = pass (warnings allowed), 1 = violations, 2 = usage/IO/internal error.
//
// This check is STRUCTURE-ONLY. Translation semantics require separate human
// review; the report always carries:
//   notes[0] = "STRUCTURE_CHECK_ONLY: translation semantics require separate human review"
//   semantic_check = "not_performed"
//
// This script is read-only and never touches the network.

import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  absoluteFromRel,
  classifyLinkTarget,
  extractMarkdownLinks,
  fileInfo,
  finding,
  findSectionIds,
  isMainModule,
  listChildDirectories,
  makeReport,
  readTextFile,
  relativePosix,
  resolveRelativeTarget,
  runCli,
  scanPrivacy,
  walkFiles,
} from './lib.mjs';

const CHECK_NAME = 'bilingual';

export const MANIFEST_REL = 'docs/i18n/manifest.yaml';
export const SKILLS_DIR = '.agents/skills';
export const SEMANTIC_NOTE = 'STRUCTURE_CHECK_ONLY: translation semantics require separate human review';
export const SEMANTIC_CHECK_VALUE = 'not_performed';
export const REQUIRED_PAIR_KEYS = ['doc_id', 'kind', 'zh', 'en', 'status'];
export const KIND_VALUES = ['doc', 'skill'];
export const STATUS_VALUES = ['complete', 'skeleton'];

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
// SCRIPT_DIR is <repo>/scripts/governance; two directories up is <repo>.
export const DEFAULT_ROOT = path.resolve(SCRIPT_DIR, '..', '..');
export const USAGE = 'Usage: node scripts/governance/check-bilingual.mjs [--root <dir>] [--json] [--quiet]';

/** Error thrown when docs/i18n/manifest.yaml is not parseable by the subset parser. */
export class ManifestParseError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ManifestParseError';
  }
}

function stripYamlQuotes(value) {
  const text = String(value).trim();
  if (text.length >= 2) {
    const first = text[0];
    const last = text[text.length - 1];
    if ((first === '"' && last === '"') || (first === "'" && last === "'")) {
      return text.slice(1, -1);
    }
  }
  return text;
}

/**
 * Parse the small YAML subset used by docs/i18n/manifest.yaml.
 *
 * Supported:
 *   - `#` full-line comments and blank lines
 *   - top-level `key: scalar` lines
 *   - a top-level `pairs:` block whose items are `- key: value` at 2 spaces,
 *     with further keys at 4 spaces
 *
 * Anything else throws ManifestParseError (reported as BIL-000).
 *
 * @param {string} text
 * @returns {{scalars: Record<string, string>, pairs: Array<Record<string, string>>}}
 */
export function parseManifest(text) {
  if (typeof text !== 'string') {
    throw new ManifestParseError('manifest content must be a string');
  }
  const lines = text.split(/\r\n|\r|\n/);
  const scalars = {};
  const pairs = [];
  let inPairs = false;
  let sawPairs = false;
  let currentPair = null;

  for (let index = 0; index < lines.length; index += 1) {
    const raw = lines[index];
    const lineNumber = index + 1;
    const trimmed = raw.trim();
    if (trimmed === '' || trimmed.startsWith('#')) continue;
    if (raw.includes('\t')) {
      throw new ManifestParseError(`line ${lineNumber}: tab indentation is not supported`);
    }
    const indent = raw.length - raw.replace(/^ +/, '').length;

    if (indent === 0) {
      const match = /^([A-Za-z0-9_-]+):(?:[ ]+(.*))?$/.exec(raw);
      if (!match) {
        throw new ManifestParseError(`line ${lineNumber}: expected "key: value" at top level`);
      }
      const key = match[1];
      const value = (match[2] ?? '').trim();
      if (key === 'pairs') {
        if (value !== '') {
          throw new ManifestParseError(`line ${lineNumber}: "pairs" must be a block list, not an inline value`);
        }
        inPairs = true;
        sawPairs = true;
        currentPair = null;
      } else {
        if (value === '') {
          throw new ManifestParseError(`line ${lineNumber}: nested mapping under top-level key "${key}" is not supported`);
        }
        scalars[key] = stripYamlQuotes(value);
        inPairs = false;
      }
      continue;
    }

    if (!inPairs) {
      throw new ManifestParseError(`line ${lineNumber}: indented content outside the "pairs" block`);
    }
    if (indent === 2 && trimmed.startsWith('- ')) {
      const rest = trimmed.slice(2).trim();
      const match = /^([A-Za-z0-9_-]+):[ ]+(.*)$/.exec(rest);
      if (!match) {
        throw new ManifestParseError(`line ${lineNumber}: expected "- key: value" pair item`);
      }
      currentPair = {};
      currentPair[match[1]] = stripYamlQuotes(match[2]);
      pairs.push(currentPair);
      continue;
    }
    if (indent === 4) {
      if (!currentPair) {
        throw new ManifestParseError(`line ${lineNumber}: indented key before any pair item`);
      }
      const match = /^([A-Za-z0-9_-]+):[ ]+(.*)$/.exec(trimmed);
      if (!match) {
        throw new ManifestParseError(`line ${lineNumber}: expected "key: value" inside a pair item`);
      }
      const key = match[1];
      if (Object.prototype.hasOwnProperty.call(currentPair, key)) {
        throw new ManifestParseError(`line ${lineNumber}: duplicate key "${key}" in pair item`);
      }
      currentPair[key] = stripYamlQuotes(match[2]);
      continue;
    }
    throw new ManifestParseError(`line ${lineNumber}: unsupported indentation (${indent} spaces)`);
  }

  if (!sawPairs) {
    throw new ManifestParseError('missing required "pairs:" block');
  }
  return { scalars, pairs };
}

/** Normalize a manifest path to POSIX style without a leading "./". */
export function normalizeManifestPath(value) {
  return String(value).trim().replace(/\\/g, '/').replace(/^\.\//, '');
}

function validateSchema(scalars, pairs, violations) {
  if (Number(scalars.schema_version) !== 1) {
    violations.push(finding('BIL-001', MANIFEST_REL, `schema_version must be 1 (found "${scalars.schema_version ?? ''}")`));
  }
  if (!scalars.authority_locale || scalars.authority_locale.trim() === '') {
    violations.push(finding('BIL-001', MANIFEST_REL, 'authority_locale is required'));
  }
  if (pairs.length === 0) {
    violations.push(finding('BIL-001', MANIFEST_REL, 'pairs list must not be empty'));
  }
  const seenDocIds = new Set();
  pairs.forEach((pair, index) => {
    const label = pair && typeof pair.doc_id === 'string' && pair.doc_id.trim() !== '' ? `pair "${pair.doc_id}"` : `pair #${index + 1}`;
    for (const key of REQUIRED_PAIR_KEYS) {
      const value = pair ? pair[key] : undefined;
      if (typeof value !== 'string' || value.trim() === '') {
        violations.push(finding('BIL-001', MANIFEST_REL, `${label}: missing required field "${key}"`));
      }
    }
    if (pair && typeof pair.kind === 'string' && pair.kind.trim() !== '' && !KIND_VALUES.includes(pair.kind.trim())) {
      violations.push(finding('BIL-001', MANIFEST_REL, `${label}: kind "${pair.kind}" must be one of: ${KIND_VALUES.join(', ')}`));
    }
    if (pair && typeof pair.status === 'string' && pair.status.trim() !== '' && !STATUS_VALUES.includes(pair.status.trim())) {
      violations.push(finding('BIL-001', MANIFEST_REL, `${label}: status "${pair.status}" must be one of: ${STATUS_VALUES.join(', ')}`));
    }
    if (pair && typeof pair.doc_id === 'string' && pair.doc_id.trim() !== '') {
      const docId = pair.doc_id.trim();
      if (seenDocIds.has(docId)) {
        violations.push(finding('BIL-001', MANIFEST_REL, `duplicate doc_id "${docId}"`));
      } else {
        seenDocIds.add(docId);
      }
    }
  });
}

function structurallyValidPairs(pairs) {
  return pairs.filter(
    (pair) =>
      pair &&
      REQUIRED_PAIR_KEYS.every((key) => typeof pair[key] === 'string' && pair[key].trim() !== '') &&
      KIND_VALUES.includes(pair.kind.trim()) &&
      STATUS_VALUES.includes(pair.status.trim()),
  );
}

function pushIdsAndLinksAndPrivacy(root, fileRel, read, violations) {
  const ids = findSectionIds(read.text);
  if (ids.length === 0) {
    violations.push(finding('BIL-003', fileRel, 'no section-id markers found'));
  }
  const seen = new Set();
  const duplicates = new Set();
  for (const id of ids) {
    if (seen.has(id)) duplicates.add(id);
    seen.add(id);
  }
  for (const id of [...duplicates].sort()) {
    violations.push(finding('BIL-004', fileRel, `duplicate section-id "${id}"`));
  }
  const expected = ids.map((_, index) => `SEC-${String(index + 1).padStart(3, '0')}`);
  const firstMismatch = ids.findIndex((id, index) => id !== expected[index]);
  if (firstMismatch !== -1) {
    violations.push(
      finding(
        'BIL-005',
        fileRel,
        `section ids must match SEC-NNN and start at SEC-001; found "${ids[firstMismatch]}" at position ${firstMismatch + 1}, expected "${expected[firstMismatch]}"`,
      ),
    );
  }
  // BIL-010: v2 rule — extractMarkdownLinks skips fenced code blocks (``` / ~~~),
  // so only links outside fences are resolved as navigation targets.
  for (const link of extractMarkdownLinks(read.text)) {
    const target = classifyLinkTarget(link.raw);
    if (target.kind !== 'relative') continue;
    const resolved = resolveRelativeTarget(root, fileRel, target.path);
    if (!resolved.exists) {
      violations.push(finding('BIL-010', fileRel, `line ${link.line}: relative link target not found: ${target.path}`));
    }
  }
  // BIL-011: privacy patterns.
  for (const match of scanPrivacy(read.text)) {
    violations.push(finding('BIL-011', fileRel, `line ${match.line}: ${match.label} detected`));
  }
}

/**
 * Run the bilingual structure check.
 * @param {{root?: string}} [options]
 */
export function checkBilingual(options = {}) {
  const root = path.resolve(options.root ?? DEFAULT_ROOT);
  const violations = [];
  const warnings = [];
  const notes = [SEMANTIC_NOTE];
  const finish = () => makeReport(CHECK_NAME, root, violations, warnings, notes, { semantic_check: SEMANTIC_CHECK_VALUE });

  const manifestAbs = absoluteFromRel(root, MANIFEST_REL);
  const manifestRead = readTextFile(manifestAbs);
  if (!manifestRead.exists) {
    violations.push(finding('BIL-000', MANIFEST_REL, 'manifest file not found'));
    return finish();
  }
  if (!manifestRead.ok) {
    violations.push(finding('BIL-000', MANIFEST_REL, `manifest is not valid UTF-8 text (${manifestRead.error})`));
    return finish();
  }

  let parsed;
  try {
    parsed = parseManifest(manifestRead.text);
  } catch (error) {
    violations.push(finding('BIL-000', MANIFEST_REL, `manifest cannot be parsed: ${error instanceof Error ? error.message : String(error)}`));
    return finish();
  }

  validateSchema(parsed.scalars, parsed.pairs, violations);
  const pairs = structurallyValidPairs(parsed.pairs);
  const zhPaths = new Set();
  const enPaths = new Set();

  for (const pair of pairs) {
    const docId = pair.doc_id.trim();
    const kind = pair.kind.trim();
    const zhRel = normalizeManifestPath(pair.zh);
    const enRel = normalizeManifestPath(pair.en);
    zhPaths.add(zhRel);
    enPaths.add(enRel);

    // BIL-022: doc pairs must have an English path ending with ".en.md".
    if (kind === 'doc' && !enRel.endsWith('.en.md')) {
      violations.push(finding('BIL-022', enRel, `doc pair "${docId}" en path must end with ".en.md"`));
    }

    // BIL-002: both files must exist (and be regular files containing UTF-8 text).
    const zhAbs = absoluteFromRel(root, zhRel);
    const enAbs = absoluteFromRel(root, enRel);
    const zhInfo = fileInfo(zhAbs);
    const enInfo = fileInfo(enAbs);
    if (!zhInfo.isFile) {
      violations.push(finding('BIL-002', zhRel, `manifest pair "${docId}" zh file is missing or not a regular file`));
    }
    if (!enInfo.isFile) {
      violations.push(finding('BIL-002', enRel, `manifest pair "${docId}" en file is missing or not a regular file`));
    }
    const zhRead = zhInfo.isFile ? readTextFile(zhAbs) : { ok: false, exists: zhInfo.exists };
    const enRead = enInfo.isFile ? readTextFile(enAbs) : { ok: false, exists: enInfo.exists };
    if (zhInfo.isFile && !zhRead.ok) {
      violations.push(finding('BIL-002', zhRel, `manifest pair "${docId}" zh file is not valid UTF-8 text`));
    }
    if (enInfo.isFile && !enRead.ok) {
      violations.push(finding('BIL-002', enRel, `manifest pair "${docId}" en file is not valid UTF-8 text`));
    }

    if (zhRead.ok) pushIdsAndLinksAndPrivacy(root, zhRel, zhRead, violations);
    if (enRead.ok) pushIdsAndLinksAndPrivacy(root, enRel, enRead, violations);

    // BIL-003: ordered section-id lists must be identical.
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
        violations.push(finding('BIL-003', enRel, `ordered section-id list differs from zh file (${detail})`));
      }
    }
  }

  // BIL-020: every docs/**/*.md (except *.en.md and AGENTS.md) must be a zh manifest path.
  for (const absFile of walkFiles(absoluteFromRel(root, 'docs'))) {
    if (!absFile.toLowerCase().endsWith('.md')) continue;
    const relPath = relativePosix(root, absFile);
    if (relPath.endsWith('.en.md')) continue;
    if (path.posix.basename(relPath) === 'AGENTS.md') continue;
    if (!zhPaths.has(relPath)) {
      violations.push(finding('BIL-020', relPath, 'document is not registered as a zh path in docs/i18n/manifest.yaml'));
    }
  }

  // BIL-021: every existing .agents/skills/*/SKILL(.en).md must be registered.
  const skillsList = listChildDirectories(absoluteFromRel(root, SKILLS_DIR));
  if (skillsList.exists) {
    for (const skillName of skillsList.names) {
      const zhRel = `${SKILLS_DIR}/${skillName}/SKILL.md`;
      const enRel = `${SKILLS_DIR}/${skillName}/SKILL.en.md`;
      if (fileInfo(absoluteFromRel(root, zhRel)).isFile && !zhPaths.has(zhRel)) {
        violations.push(finding('BIL-021', zhRel, 'skill SKILL.md is not registered as a zh path in docs/i18n/manifest.yaml'));
      }
      if (fileInfo(absoluteFromRel(root, enRel)).isFile && !enPaths.has(enRel)) {
        violations.push(finding('BIL-021', enRel, 'skill SKILL.en.md is not registered as an en path in docs/i18n/manifest.yaml'));
      }
    }
  }

  return finish();
}

export {
  classifyLinkTarget,
  extractMarkdownLinks,
  findSectionIds,
  scanPrivacy,
};

if (isMainModule(import.meta.url)) {
  process.exitCode = runCli({
    check: CHECK_NAME,
    defaultRoot: DEFAULT_ROOT,
    run: checkBilingual,
    usage: USAGE,
  });
}

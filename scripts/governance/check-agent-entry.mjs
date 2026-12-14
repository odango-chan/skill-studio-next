#!/usr/bin/env node
// check-agent-entry.mjs — Stage 0 governance check for the single always-on
// repository entry (root AGENTS.md).
//
// CLI (shared contract):
//   node scripts/governance/check-agent-entry.mjs [--root <dir>] [--json] [--quiet]
// Exit codes: 0 = pass (warnings allowed), 1 = violations, 2 = usage/IO/internal error.
//
// This script is read-only and never touches the network.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  absoluteFromRel,
  classifyLinkTarget,
  countLines,
  extractHeadings,
  extractMarkdownLinks,
  fileInfo,
  finding,
  findSectionIds,
  headingHasToken,
  isMainModule,
  relativePosix,
  walkFiles,
  makeReport,
  readTextFile,
  resolveRelativeTarget,
  runCli,
  scanPrivacy,
} from './lib.mjs';

const CHECK_NAME = 'agent-entry';
const AGENTS_FILE = 'AGENTS.md';
const CLAUDE_FILE = 'CLAUDE.md';

export const MAX_LINES = 100;
export const MAX_BYTES = 6144;
export const AGENT_SECTION_MIN = 5;
export const ROUTE_TABLE_MIN_ROWS = 8;
export const ROUTE_HEADING_TOKEN = '路径与动作路由';
export const PRIVACY_TEXT_EXTENSIONS = new Set([
  '.md',
  '.json',
  '.yaml',
  '.yml',
  '.txt',
  '.log',
  '.mjs',
  '.js',
  '.cjs',
  '.ts',
  '.tsx',
  '.sh',
  '.svg',
  '.html',
  '.css',
  '.xml',
  '.toml',
]);

/**
 * ACT-020 path allowlist.
 *
 * Only deliberately synthetic privacy data is exempt, and only at an exact
 * path: the negative fixture that must embed a fake private workspace URL so
 * the tests can prove ACT-020 catches it. Nothing else is exempt.
 *
 * Test sources (`tests/governance/*.test.mjs`) are deliberately NOT exempt:
 * they are part of the repository-level scan scope, so they assemble synthetic
 * Notion hosts, page IDs and credential-shaped tokens from runtime parts
 * instead of storing a matchable literal. A future exemption needs its own
 * justification and an updated allowlist test; widening a pattern back to a
 * directory tree is a coverage regression, not a convenience.
 *
 * Patterns match the repository-relative POSIX path with path-segment
 * semantics: `*` never crosses a `/` and `**` matches zero or more whole
 * segments, so `tests/governance/fixtures/**` cannot leak into a sibling
 * directory such as `tests/governance/fixtures-extra/`.
 */
export const PRIVACY_SCAN_ALLOWLIST = [
  // Fake private-link fixture: the only file that must contain a synthetic
  // private URL. It is exempt at this exact repository-relative path only;
  // running the check with `--root` on the fixture makes its path `AGENTS.md`,
  // which is not allowlisted, so ACT-020 still fires and the URL is never
  // echoed. Every other fixture file and all test sources stay scanned.
  'tests/governance/fixtures/agent-entry/private-link/AGENTS.md',
];

function matchPathSegment(globSegment, value) {
  const source = globSegment
    .split('*')
    .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('[^/]*');
  return new RegExp(`^${source}$`).test(value);
}

function allowlistPatternMatches(relPath, pattern) {
  const pathSegments = relPath.split('/');
  const patternSegments = pattern.split('/');
  const matchFrom = (patternIndex, pathIndex) => {
    if (patternIndex === patternSegments.length) return pathIndex === pathSegments.length;
    const segment = patternSegments[patternIndex];
    if (segment === '**') {
      for (let next = pathIndex; next <= pathSegments.length; next += 1) {
        if (matchFrom(patternIndex + 1, next)) return true;
      }
      return false;
    }
    if (pathIndex >= pathSegments.length) return false;
    return matchPathSegment(segment, pathSegments[pathIndex]) && matchFrom(patternIndex + 1, pathIndex + 1);
  };
  return matchFrom(0, 0);
}

/** True when a repository-relative POSIX path is exempt from the ACT-020 scan. */
export function isPrivacyScanAllowlisted(relPath) {
  const normalized = String(relPath).split(path.sep).join('/');
  return PRIVACY_SCAN_ALLOWLIST.some((pattern) => allowlistPatternMatches(normalized, pattern));
}

/**
 * Sorted repository-relative POSIX paths of the text files in the ACT-020 scan
 * scope: a walk from the repository root (the shared `walkFiles` helper skips
 * `.git`, `node_modules` and symlinks), filtered by the text extension set and
 * the synthetic-data allowlist.
 */
export function listPrivacyScanFiles(root) {
  const rootAbs = path.resolve(root);
  const found = [];
  for (const absFile of walkFiles(rootAbs)) {
    if (!PRIVACY_TEXT_EXTENSIONS.has(path.extname(absFile).toLowerCase())) continue;
    const relPath = relativePosix(rootAbs, absFile);
    if (isPrivacyScanAllowlisted(relPath)) continue;
    found.push(relPath);
  }
  found.sort();
  return found;
}

/** Required topical headings, matched case-insensitively as substrings. */
export const REQUIRED_HEADINGS = [
  { code: 'ACT-003', token: '项目定位' },
  { code: 'ACT-004', token: '授权与禁令' },
  { code: 'ACT-005', token: '最小上下文' },
  { code: 'ACT-006', token: '文档与语言规则' },
  { code: 'ACT-007', token: '路径与动作路由' },
  { code: 'ACT-008', token: 'Skills 导航' },
  { code: 'ACT-009', token: '验证与停止条件' },
];

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
// SCRIPT_DIR is <repo>/scripts/governance; two directories up is <repo>.
export const DEFAULT_ROOT = path.resolve(SCRIPT_DIR, '..', '..');

export const USAGE = 'Usage: node scripts/governance/check-agent-entry.mjs [--root <dir>] [--json] [--quiet]';

function splitTableRow(line) {
  let value = line.trim();
  if (value.startsWith('|')) value = value.slice(1);
  if (value.endsWith('|')) value = value.slice(0, -1);
  return value.split('|').map((cell) => cell.trim());
}

function isSeparatorRow(line) {
  const trimmed = String(line).trim();
  if (!trimmed.startsWith('|') || !trimmed.includes('-')) return false;
  const cells = splitTableRow(trimmed);
  return cells.length > 0 && cells.every((cell) => /^:?-{3,}:?$/.test(cell));
}

/**
 * Find the markdown route table under the 路径与动作路由 heading.
 * Returns { found: true, header, bodyRows, line } or { found: false, reason }.
 */
export function findRouteTable(text) {
  const lines = String(text).split(/\r\n|\r|\n/);
  let headingIndex = -1;
  let headingLevel = 0;
  for (let index = 0; index < lines.length; index += 1) {
    const match = /^(#{1,6})\s+(.*)$/.exec(lines[index]);
    if (match && match[2].toLowerCase().includes(ROUTE_HEADING_TOKEN.toLowerCase())) {
      headingIndex = index;
      headingLevel = match[1].length;
      break;
    }
  }
  if (headingIndex === -1) {
    return { found: false, reason: `heading containing "${ROUTE_HEADING_TOKEN}" not found` };
  }
  let sectionEnd = lines.length;
  for (let index = headingIndex + 1; index < lines.length; index += 1) {
    const match = /^(#{1,6})\s+/.exec(lines[index]);
    if (match && match[1].length <= headingLevel) {
      sectionEnd = index;
      break;
    }
  }
  for (let index = headingIndex + 1; index < sectionEnd; index += 1) {
    if (!lines[index].trim().startsWith('|')) continue;
    if (index + 1 >= sectionEnd || !isSeparatorRow(lines[index + 1])) continue;
    const header = splitTableRow(lines[index]);
    const bodyRows = [];
    for (let row = index + 2; row < sectionEnd; row += 1) {
      if (!lines[row].trim().startsWith('|')) break;
      if (isSeparatorRow(lines[row])) continue;
      bodyRows.push(lines[row]);
    }
    return { found: true, header, bodyRows, line: index + 1 };
  }
  return { found: false, reason: `no markdown table under heading "${ROUTE_HEADING_TOKEN}"` };
}

/**
 * Run the agent-entry check.
 * @param {{root?: string}} [options]
 */
export function checkAgentEntry(options = {}) {
  const root = path.resolve(options.root ?? DEFAULT_ROOT);
  const violations = [];
  const warnings = [];
  const notes = [];

  const agentsAbs = path.join(root, AGENTS_FILE);
  const agentsRead = readTextFile(agentsAbs);
  if (!agentsRead.exists) {
    violations.push(finding('ACT-001', AGENTS_FILE, 'AGENTS.md not found at repository root'));
    return makeReport(CHECK_NAME, root, violations, warnings, notes);
  }
  if (!agentsRead.ok) {
    violations.push(finding('ACT-001', AGENTS_FILE, `AGENTS.md is not valid UTF-8 text (${agentsRead.error})`));
    return makeReport(CHECK_NAME, root, violations, warnings, notes);
  }

  const text = agentsRead.text;

  // ACT-001: line count, ACT-002: byte size.
  const lineCount = countLines(text);
  if (lineCount > MAX_LINES) {
    violations.push(finding('ACT-001', AGENTS_FILE, `line count ${lineCount} exceeds maximum ${MAX_LINES}`));
  }
  if (agentsRead.bytes > MAX_BYTES) {
    violations.push(finding('ACT-002', AGENTS_FILE, `byte size ${agentsRead.bytes} exceeds maximum ${MAX_BYTES}`));
  }

  // ACT-003..ACT-009: required headings (heading lines only).
  const headings = extractHeadings(text);
  for (const required of REQUIRED_HEADINGS) {
    if (!headings.some((heading) => headingHasToken(heading, required.token))) {
      violations.push(finding(required.code, AGENTS_FILE, `missing required heading containing "${required.token}"`));
    }
  }

  // ACT-010: no root CLAUDE.md (AGENTS.md is the single always-on entry).
  if (fileInfo(path.join(root, CLAUDE_FILE)).exists) {
    violations.push(finding('ACT-010', CLAUDE_FILE, 'root CLAUDE.md must not exist; AGENTS.md is the single always-on entry'));
  }

  // ACT-011: AGT section markers, at least 5, unique, sequential from AGT-001.
  const sectionIds = findSectionIds(text);
  if (sectionIds.length < AGENT_SECTION_MIN) {
    violations.push(finding('ACT-011', AGENTS_FILE, `expected at least ${AGENT_SECTION_MIN} AGT section markers, found ${sectionIds.length}`));
  }
  const seenIds = new Set();
  const duplicateIds = new Set();
  for (const id of sectionIds) {
    if (seenIds.has(id)) duplicateIds.add(id);
    seenIds.add(id);
  }
  for (const id of [...duplicateIds].sort()) {
    violations.push(finding('ACT-011', AGENTS_FILE, `duplicate section marker "${id}"`));
  }
  const expectedIds = sectionIds.map((_, index) => `AGT-${String(index + 1).padStart(3, '0')}`);
  const firstMismatch = sectionIds.findIndex((id, index) => id !== expectedIds[index]);
  if (firstMismatch !== -1) {
    violations.push(
      finding(
        'ACT-011',
        AGENTS_FILE,
        `section markers must be sequential from AGT-001; found "${sectionIds[firstMismatch]}" at position ${firstMismatch + 1}, expected "${expectedIds[firstMismatch]}"`,
      ),
    );
  }

  // ACT-012: route table under 路径与动作路由 with header 路径/动作 and >= 8 rows.
  const routeTable = findRouteTable(text);
  if (routeTable.found) {
    const header = routeTable.header.join(' ');
    if (!header.includes('路径') || !header.includes('动作')) {
      violations.push(finding('ACT-012', AGENTS_FILE, `line ${routeTable.line}: route table header must contain "路径" and "动作"`));
    }
    if (routeTable.bodyRows.length < ROUTE_TABLE_MIN_ROWS) {
      violations.push(
        finding(
          'ACT-012',
          AGENTS_FILE,
          `line ${routeTable.line}: route table has ${routeTable.bodyRows.length} body rows; expected at least ${ROUTE_TABLE_MIN_ROWS}`,
        ),
      );
    }
  } else {
    violations.push(finding('ACT-012', AGENTS_FILE, routeTable.reason));
  }

  // ACT-020: repository-level privacy scan for public text files. The scope is
  // the whole repository walk (text extensions only) with an explicit allowlist
  // for synthetic test fixtures/sources; see listPrivacyScanFiles. Findings carry
  // only code/path/line/label and never echo the matched content.
  for (const relPath of listPrivacyScanFiles(root)) {
    const read = relPath === AGENTS_FILE ? agentsRead : readTextFile(absoluteFromRel(root, relPath));
    if (!read.ok) {
      if (read.exists) {
        violations.push(finding('ACT-020', relPath, `unable to read for privacy scan (${read.error})`));
      }
      continue;
    }
    for (const match of scanPrivacy(read.text)) {
      violations.push(finding('ACT-020', relPath, `line ${match.line}: ${match.label} detected`));
    }
  }

  // ACT-030: relative markdown links in AGENTS.md resolve.
  for (const link of extractMarkdownLinks(text)) {
    const target = classifyLinkTarget(link.raw);
    if (target.kind !== 'relative') continue;
    const resolved = resolveRelativeTarget(root, AGENTS_FILE, target.path);
    if (!resolved.exists) {
      violations.push(finding('ACT-030', AGENTS_FILE, `line ${link.line}: relative link target not found: ${target.path}`));
    }
  }

  return makeReport(CHECK_NAME, root, violations, warnings, notes);
}

export {
  classifyLinkTarget,
  extractHeadings,
  extractMarkdownLinks,
  findSectionIds,
  headingHasToken,
  scanPrivacy,
};

if (isMainModule(import.meta.url)) {
  process.exitCode = runCli({
    check: CHECK_NAME,
    defaultRoot: DEFAULT_ROOT,
    run: checkAgentEntry,
    usage: USAGE,
  });
}

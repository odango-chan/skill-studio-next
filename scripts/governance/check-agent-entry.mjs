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
export const PRIVACY_SCAN_DIRS = ['docs', '.agents', '.github', 'tests/governance/evidence'];
export const PRIVACY_TEXT_EXTENSIONS = new Set(['.md', '.json', '.yaml', '.yml', '.txt', '.log']);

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

  // ACT-020: privacy scan for text deliverables, including publicly committed
  // evidence files and GitHub YAML configs. Test fixtures/source are excluded
  // because deliberately synthetic private URLs belong in negative tests.
  const privacyFiles = [AGENTS_FILE];
  for (const relDir of PRIVACY_SCAN_DIRS) {
    for (const absFile of walkFiles(absoluteFromRel(root, relDir))) {
      if (!PRIVACY_TEXT_EXTENSIONS.has(path.extname(absFile).toLowerCase())) continue;
      privacyFiles.push(relativePosix(root, absFile));
    }
  }
  privacyFiles.sort();
  for (const relPath of privacyFiles) {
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

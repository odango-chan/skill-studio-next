// Shared, dependency-free helpers for the Stage 0 governance checks.
//
// Design constraints (see the Stage 0 pilot task):
//   - Node 18+ compatible ESM only, no npm dependencies.
//   - Read-only: nothing in this module ever writes to the repository.
//   - Deterministic: directory listings are sorted and findings are emitted in
//     a fixed order; no timestamps or random values are produced.
//
// The module is internal plumbing for the three public check scripts:
//   scripts/governance/check-agent-entry.mjs
//   scripts/governance/check-skill-structure.mjs
//   scripts/governance/check-bilingual.mjs

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/** Error class for invalid CLI usage (maps to exit code 2). */
export class UsageError extends Error {
  constructor(message) {
    super(message);
    this.name = 'UsageError';
  }
}

/**
 * True when the module described by `metaUrl` is the process entry point.
 *
 * Both sides are resolved through `fs.realpathSync` before comparing, because
 * `process.argv[1]` keeps the path the caller typed while ESM resolves
 * `import.meta.url` to the physical file. Without this, running a check through
 * a symlinked checkout (or macOS `/tmp` -> `/private/tmp`) silently compared
 * unequal, so the CLI body never ran and the process exited 0 with no output
 * (a fake PASS). Errors while resolving fall back to false rather than throwing.
 */
export function isMainModule(metaUrl) {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    const metaPath = fileURLToPath(metaUrl);
    const entryAbs = fs.realpathSync(path.resolve(entry));
    const metaAbs = fs.realpathSync(metaPath);
    return pathToFileURL(entryAbs).href === pathToFileURL(metaAbs).href;
  } catch {
    return false;
  }
}

/** Build one finding object: { code, path, message }. */
export function finding(code, filePath, message) {
  return { code, path: filePath, message };
}

/** Convert a platform path to a deterministic POSIX-style relative path. */
export function toPosixPath(value) {
  return String(value).split(path.sep).join('/');
}

/** Relative path from root to absPath, POSIX separators. */
export function relativePosix(rootAbs, absPath) {
  const rel = path.relative(rootAbs, absPath);
  if (rel === '') return '.';
  return toPosixPath(rel);
}

/** Join a POSIX-style relative repo path onto an absolute root. */
export function absoluteFromRel(rootAbs, relPosix) {
  return path.join(rootAbs, ...String(relPosix).split('/'));
}

/** Stat without throwing. */
export function fileInfo(absPath) {
  try {
    const stat = fs.statSync(absPath);
    return { exists: true, isFile: stat.isFile(), isDirectory: stat.isDirectory() };
  } catch {
    return { exists: false, isFile: false, isDirectory: false };
  }
}

/**
 * Read a file as strict UTF-8 text.
 * Returns one of:
 *   { ok: true, exists: true, text, bytes }
 *   { ok: false, exists: false, error: 'not found' }
 *   { ok: false, exists: true, isDirectory: true, error }
 *   { ok: false, exists: true, invalidUtf8: true, bytes, error }
 *   { ok: false, exists: true, ioError: true, error }
 */
export function readTextFile(absPath) {
  let buffer;
  try {
    const stat = fs.statSync(absPath);
    if (!stat.isFile()) {
      return { ok: false, exists: true, isDirectory: true, error: 'not a regular file' };
    }
    buffer = fs.readFileSync(absPath);
  } catch (error) {
    if (error && error.code === 'ENOENT') {
      return { ok: false, exists: false, error: 'not found' };
    }
    return {
      ok: false,
      exists: true,
      ioError: true,
      error: error instanceof Error ? error.message : String(error),
    };
  }
  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  } catch {
    return { ok: false, exists: true, invalidUtf8: true, bytes: buffer.length, error: 'not valid UTF-8 text' };
  }
  if (text.charCodeAt(0) === 0xfeff) {
    text = text.slice(1);
  }
  return { ok: true, exists: true, text, bytes: buffer.length };
}

/** Count logical lines (a trailing newline does not create an empty line). */
export function countLines(text) {
  if (text.length === 0) return 0;
  const lines = text.split(/\r\n|\r|\n/);
  if (lines[lines.length - 1] === '') lines.pop();
  return lines.length;
}

/** Count Unicode code points (deterministic character length). */
export function characterLength(text) {
  return [...String(text)].length;
}

/** Sorted list of non-symlink child directories. */
export function listChildDirectories(absDir) {
  let entries;
  try {
    entries = fs.readdirSync(absDir, { withFileTypes: true });
  } catch (error) {
    if (error && error.code === 'ENOENT') {
      return { exists: false, names: [] };
    }
    throw error;
  }
  const names = entries
    .filter((entry) => entry.isDirectory() && !entry.isSymbolicLink())
    .map((entry) => entry.name)
    .sort();
  return { exists: true, names };
}

/** Recursively list regular files under absDir (sorted, symlinks skipped). */
export function walkFiles(absDir) {
  const results = [];
  const visit = (dirAbs) => {
    let entries;
    try {
      entries = fs.readdirSync(dirAbs, { withFileTypes: true });
    } catch (error) {
      if (error && error.code === 'ENOENT') return;
      throw error;
    }
    const sorted = entries.slice().sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const entry of sorted) {
      const childAbs = path.join(dirAbs, entry.name);
      if (entry.isDirectory() && !entry.isSymbolicLink()) {
        if (entry.name === '.git' || entry.name === 'node_modules') continue;
        visit(childAbs);
      } else if (entry.isFile() && !entry.isSymbolicLink()) {
        results.push(childAbs);
      }
    }
  };
  visit(absDir);
  return results;
}

/** All `*.md` files under the given POSIX-relative directories, as sorted rel paths. */
export function listMarkdownFiles(rootAbs, relDirs) {
  const found = [];
  for (const relDir of relDirs) {
    const dirAbs = absoluteFromRel(rootAbs, relDir);
    for (const absFile of walkFiles(dirAbs)) {
      if (absFile.toLowerCase().endsWith('.md')) {
        found.push(relativePosix(rootAbs, absFile));
      }
    }
  }
  found.sort();
  return found;
}

/**
 * Extract markdown link targets of the form `](target)` line by line.
 *
 * v2 (T23 false-positive rollback): fenced code blocks (``` / ~~~) are skipped,
 * because example links inside documentation fences are illustrations, not
 * navigation targets. The v1 implementation scanned raw lines and produced a
 * documented false positive on template placeholders such as
 * `.agents/skills/task-breakdown/SKILL.md` line 198; see
 * `tests/governance/evidence/t23-false-positive.md`.
 *
 * Known remaining limitation (accepted): inline code spans (`...`) are not
 * special-cased, so a `](...)` inside an inline code span is still scanned.
 */
export function extractMarkdownLinks(text) {
  const results = [];
  const lines = String(text).split(/\r\n|\r|\n/);
  let fence = null;
  for (let index = 0; index < lines.length; index += 1) {
    const fenceMatch = /^ {0,3}(`{3,}|~{3,})/.exec(lines[index]);
    if (fence !== null) {
      if (fenceMatch && fenceMatch[1][0] === fence.marker && fenceMatch[1].length >= fence.length) {
        fence = null;
      }
      continue;
    }
    if (fenceMatch) {
      fence = { marker: fenceMatch[1][0], length: fenceMatch[1].length };
      continue;
    }
    const pattern = /\]\(([^)]*)\)/g;
    let match = pattern.exec(lines[index]);
    while (match !== null) {
      results.push({ line: index + 1, raw: match[1] });
      match = pattern.exec(lines[index]);
    }
  }
  return results;
}

/**
 * Classify a raw `](...)` target.
 * Returns { kind: 'empty' | 'anchor' | 'external' | 'relative', path? }.
 */
export function classifyLinkTarget(raw) {
  let target = String(raw).trim();
  if (target === '') return { kind: 'empty' };
  const spaceIndex = target.search(/\s/);
  if (spaceIndex !== -1) target = target.slice(0, spaceIndex);
  if (target.startsWith('<') && target.endsWith('>')) target = target.slice(1, -1).trim();
  if (target === '') return { kind: 'empty' };
  if (target.startsWith('#')) return { kind: 'anchor' };
  if (target.startsWith('//')) return { kind: 'external' };
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(target)) return { kind: 'external' };
  const hashIndex = target.indexOf('#');
  let pathPart = hashIndex === -1 ? target : target.slice(0, hashIndex);
  const queryIndex = pathPart.indexOf('?');
  if (queryIndex !== -1) pathPart = pathPart.slice(0, queryIndex);
  if (pathPart === '') return { kind: 'anchor' };
  try {
    pathPart = decodeURIComponent(pathPart);
  } catch {
    // Keep the raw form; a malformed escape will simply fail the existence check.
  }
  return { kind: 'relative', path: pathPart };
}

/** Resolve a relative markdown target against the source file directory. */
export function resolveRelativeTarget(rootAbs, fromRel, targetPath) {
  const fromAbs = absoluteFromRel(rootAbs, fromRel);
  const targetAbs = path.resolve(path.dirname(fromAbs), targetPath);
  const info = fileInfo(targetAbs);
  return { ...info, absPath: targetAbs, relativePath: relativePosix(rootAbs, targetAbs) };
}

/**
 * All section-id markers in document order.
 *
 * A marker counts only when it is a standalone line (it may be indented, but
 * nothing else may share the line). This keeps the checks deterministic and
 * avoids treating inline *documentation examples* of the marker syntax — e.g.
 * `- Section IDs look like `<!-- section-id: SEC-001 -->`` in AGENTS.md — as
 * real section markers. Every real section marker in this repository is a
 * standalone comment line.
 */
export function findSectionIds(text) {
  const ids = [];
  const pattern = /^\s*<!--\s*section-id:\s*([^\s>]+)\s*-->\s*$/;
  const lines = String(text).split(/\r\n|\r|\n/);
  for (const line of lines) {
    const match = pattern.exec(line);
    if (match) ids.push(match[1]);
  }
  return ids;
}

/** All ATX headings, in document order. */
export function extractHeadings(text) {
  const headings = [];
  const lines = String(text).split(/\r\n|\r|\n/);
  for (let index = 0; index < lines.length; index += 1) {
    const match = /^(#{1,6})\s+(.*)$/.exec(lines[index]);
    if (match) {
      const headingText = match[2].replace(/\s+#+\s*$/, '').trim();
      headings.push({ level: match[1].length, text: headingText, line: index + 1 });
    }
  }
  return headings;
}

/** Case-insensitive "heading line contains token" check. */
export function headingHasToken(heading, token) {
  return heading.text.toLowerCase().includes(String(token).toLowerCase());
}

/**
 * Parse a YAML-subset frontmatter block. The block must start at line 1 with a
 * `---` fence and end at the next `---` fence. Only flat `key: value` lines are
 * supported (comments and blank lines are ignored).
 * Returns { ok: true, data, body } or { ok: false, error, data, body }.
 */
export function parseFrontmatter(text) {
  const lines = String(text).split(/\r\n|\r|\n/);
  const fail = (error, body = String(text)) => ({ ok: false, error, data: {}, body });
  if (lines.length === 0 || lines[0].trim() !== '---') {
    return fail('missing opening frontmatter fence "---"');
  }
  let closeIndex = -1;
  for (let index = 1; index < lines.length; index += 1) {
    if (lines[index].trim() === '---') {
      closeIndex = index;
      break;
    }
  }
  if (closeIndex === -1) {
    return fail('missing closing frontmatter fence "---"');
  }
  const body = lines.slice(closeIndex + 1).join('\n');
  const data = {};
  for (let index = 1; index < closeIndex; index += 1) {
    const rawLine = lines[index];
    const lineNumber = index + 1;
    const trimmed = rawLine.trim();
    if (trimmed === '' || trimmed.startsWith('#')) continue;
    const match = /^([A-Za-z0-9_-]+):(?:[ \t]+(.*))?$/.exec(rawLine);
    if (!match) {
      return fail(`invalid frontmatter line ${lineNumber}: expected "key: value"`, body);
    }
    const key = match[1];
    let value = (match[2] ?? '').trim();
    if (key in data) {
      return fail(`duplicate frontmatter key "${key}" at line ${lineNumber}`, body);
    }
    if (value.length >= 2) {
      const first = value[0];
      const last = value[value.length - 1];
      if ((first === '"' && last === '"') || (first === "'" && last === "'")) {
        value = value.slice(1, -1);
      }
    }
    data[key] = value;
  }
  return { ok: true, data, body };
}

/**
 * Credential / private-URL patterns for the privacy scan.
 *
 * Matching is normalization-first (see `scanPrivacy`): JSON-escaped slashes
 * (`\/`), percent-encoding (`%3A`, `%2F`, ...) and folded/hard-wrapped lines
 * (a URL split over two adjacent lines) are handled before the patterns run, and
 * findings still point at the original 1-based source line.
 *
 * Notion detection is intentionally narrower than "any 32-hex token":
 *   - PRIVATE_NOTION_URL requires a notion host followed by a URL path
 *     (`/...`). A bare domain mention without a path is prose, not a URL. Public
 *     help pages (`/help/...` on notion[.]com or notion[.]so) are documentation,
 *     not private workspace content, and are not flagged. `app[.]notion[.]com/p/`
 *     with an 8+ character id (or a 32-hex id inside the path) stays flagged.
 *   - PRIVATE_NOTION_PAGE_ID: a bare 32-hex page id only counts when the same
 *     logical line carries explicit Notion context (`notion`, `notion_page_id`,
 *     `page_id`/`pageId`, `database_id`/`databaseId`). Arbitrary 32-hex/40-hex
 *     hashes and commit SHAs are deliberately ignored.
 *
 * The patterns never echo matched content back to the caller (only labels and
 * line numbers), so scan output cannot leak the secret it detected. The labels
 * must also stay free of matchable literals: this module is itself inside the
 * repository-level scan scope, so domain literals use the `notion[.]so` /
 * `notion[.]site` style on purpose.
 */
export const PRIVACY_PATTERNS = [
  {
    id: 'PRIVATE_NOTION_URL',
    label: 'private Notion URL (app[.]notion[.]com/p/, notion[.]so, notion[.]com, notion[.]site)',
  },
  {
    id: 'PRIVATE_NOTION_PAGE_ID',
    label: 'bare Notion page ID in an explicit Notion field context',
  },
  {
    id: 'GITHUB_TOKEN',
    label: 'GitHub token-like credential (ghp_)',
    regex: /\bghp_[A-Za-z0-9]{20,}/,
  },
  {
    id: 'GITHUB_PAT',
    label: 'GitHub fine-grained token-like credential (github_pat_)',
    regex: /\bgithub_pat_[A-Za-z0-9_]{20,}/,
  },
  {
    id: 'API_KEY',
    label: 'API-key-like credential (sk-)',
    regex: /\bsk-[A-Za-z0-9_-]{20,}/,
  },
];

// Notion hosts: the private app host plus the legacy/public workspace domains.
const NOTION_HOST_SOURCE = '(?:app\\.notion\\.com|(?:www\\.)?notion\\.(?:so|com|site))';
const NOTION_URL_PATTERN = new RegExp(`\\b${NOTION_HOST_SOURCE}(\\/[^\\s<>"'\`)\\]]*)?`, 'gi');
// Public documentation paths are not private workspace content.
const NOTION_HELP_PATH = /^\/help(?:$|[/?#]|[^\w-])/i;
// app.notion.com private page URLs: /p/<id> or a path ending in a 32-hex id.
const NOTION_APP_PRIVATE_PATH = /^\/p\/[A-Za-z0-9_-]{8,}/;
const NOTION_PATH_PAGE_ID = /(?:^|[-/])[0-9a-fA-F]{32}(?:$|[?#/])/;
// Explicit field/prose context required before a bare 32-hex token counts.
const NOTION_ID_CONTEXT = /(?:notion|page[_-]?id|database[_-]?id)/i;
const HEX32_TOKEN = /(?<![0-9a-fA-F])[0-9a-fA-F]{32}(?![0-9a-fA-F])/;

/** Decode percent-encoding, tolerating malformed input (ASCII pairs only then). */
function decodePercent(text) {
  const value = String(text);
  try {
    return decodeURIComponent(value);
  } catch {
    return value.replace(/%([0-9a-fA-F]{2})/g, (whole, hex) => {
      const code = Number.parseInt(hex, 16);
      return code >= 0x20 && code < 0x7f ? String.fromCharCode(code) : whole;
    });
  }
}

/** Unescape JSON-style escapes: `https:\/\/host\/p\/id` -> `https://host/p/id`. */
function unescapeJsonSlashes(text) {
  return String(text)
    .replace(/\\\//g, '/')
    .replace(/\\u002[fF]/g, '/')
    .replace(/\\u003[aA]/g, ':');
}

/** All normalized views of one logical line; duplicates removed. */
function privacyVariants(text) {
  const variants = new Set([String(text)]);
  const unescaped = unescapeJsonSlashes(text);
  variants.add(unescaped);
  variants.add(decodePercent(text));
  variants.add(decodePercent(unescaped));
  variants.add(unescapeJsonSlashes(decodePercent(text)));
  return [...variants];
}

/** True when the text contains a private Notion URL (public help pages excluded). */
function hasPrivateNotionUrl(text) {
  NOTION_URL_PATTERN.lastIndex = 0;
  let match = NOTION_URL_PATTERN.exec(String(text));
  while (match !== null) {
    const rawPath = match[1] ?? '';
    const host = match[0].slice(0, match[0].length - rawPath.length).toLowerCase();
    match = NOTION_URL_PATTERN.exec(String(text));
    // A bare domain mention without a path is not a URL.
    if (rawPath === '') continue;
    // Public help/documentation pages are not private workspace content.
    if (NOTION_HELP_PATH.test(rawPath)) continue;
    if (host === 'app.notion.com') {
      if (NOTION_APP_PRIVATE_PATH.test(rawPath) || NOTION_PATH_PAGE_ID.test(rawPath)) return true;
      continue;
    }
    return true;
  }
  return false;
}

/** True when a bare 32-hex token appears together with explicit Notion context. */
function hasContextualPageId(text) {
  const value = String(text);
  return NOTION_ID_CONTEXT.test(value) && HEX32_TOKEN.test(value);
}

/** Privacy flags for one logical line: { notionUrl, pageId, credentials }. */
function privacyFlags(text) {
  const flags = { notionUrl: false, pageId: false, credentials: new Set() };
  for (const variant of privacyVariants(text)) {
    if (!flags.notionUrl && hasPrivateNotionUrl(variant)) flags.notionUrl = true;
    if (!flags.pageId && hasContextualPageId(variant)) flags.pageId = true;
    for (const pattern of PRIVACY_PATTERNS) {
      if (!pattern.regex) continue;
      if (pattern.regex.test(variant)) flags.credentials.add(pattern.id);
    }
  }
  return flags;
}

/**
 * Scan text for privacy/credential patterns; returns [{ id, label, line }].
 *
 * Each source line is matched as-is. Adjacent non-blank lines are then also
 * matched as one folded logical line (YAML `>` folding / hard-wrapped URLs);
 * such a finding is only reported when neither component line matches on its
 * own, so folding never duplicates or misattributes a plain single-line match.
 * Reported line numbers always refer to the first original line of the logical
 * line. A private Notion URL takes precedence over the contextual bare page-id
 * rule so one identifier cannot produce two findings.
 */
export function scanPrivacy(text) {
  const matches = [];
  const seen = new Set();
  const record = (id, line) => {
    const key = `${id}:${line}`;
    if (seen.has(key)) return;
    seen.add(key);
    const pattern = PRIVACY_PATTERNS.find((entry) => entry.id === id);
    matches.push({ id, label: pattern ? pattern.label : id, line });
  };
  const recordFlags = (flags, line) => {
    if (flags.notionUrl) {
      record('PRIVATE_NOTION_URL', line);
    } else if (flags.pageId) {
      record('PRIVATE_NOTION_PAGE_ID', line);
    }
    for (const id of [...flags.credentials].sort()) record(id, line);
  };

  const lines = String(text).split(/\r\n|\r|\n/);
  const lineFlags = lines.map((line) => privacyFlags(line));
  for (let index = 0; index < lines.length; index += 1) {
    recordFlags(lineFlags[index], index + 1);
  }

  for (let index = 0; index + 1 < lines.length; index += 1) {
    const first = lines[index].trimEnd();
    const second = lines[index + 1].trimStart();
    // Blank lines cannot be part of a folded logical line.
    if (first === '' || second === '') continue;
    const joined = privacyFlags(`${first}${second}`);
    const joinedWithSpace = privacyFlags(`${first} ${second}`);
    const left = lineFlags[index];
    const right = lineFlags[index + 1];
    const notionUrl = joined.notionUrl || joinedWithSpace.notionUrl;
    const pageId = joined.pageId || joinedWithSpace.pageId;
    if (notionUrl && !left.notionUrl && !right.notionUrl) {
      record('PRIVATE_NOTION_URL', index + 1);
    } else if (pageId && !notionUrl && !left.pageId && !right.pageId && !left.notionUrl && !right.notionUrl) {
      record('PRIVATE_NOTION_PAGE_ID', index + 1);
    }
    for (const id of [...joined.credentials, ...joinedWithSpace.credentials].sort()) {
      if (!left.credentials.has(id) && !right.credentials.has(id)) record(id, index + 1);
    }
  }
  return matches;
}

/** Build the canonical report object shared by all three checks. */
export function makeReport(check, root, violations, warnings, notes = [], extra = {}) {
  return {
    check,
    root,
    ok: violations.length === 0,
    violations,
    warnings,
    notes,
    ...extra,
  };
}

/** Parse the shared CLI contract. Throws UsageError on invalid input. */
export function parseCliArgs(argv, defaultRoot) {
  const options = { root: defaultRoot, json: false, quiet: false, help: false };
  const args = Array.isArray(argv) ? argv : [];
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === '--root') {
      const value = args[index + 1];
      if (value === undefined || value.startsWith('-')) {
        throw new UsageError('--root requires a directory argument');
      }
      index += 1;
      options.root = path.resolve(process.cwd(), value);
      continue;
    }
    if (arg.startsWith('--root=')) {
      const value = arg.slice('--root='.length);
      if (value === '') throw new UsageError('--root requires a directory argument');
      options.root = path.resolve(process.cwd(), value);
      continue;
    }
    if (arg === '--json') {
      options.json = true;
      continue;
    }
    if (arg === '--quiet') {
      options.quiet = true;
      continue;
    }
    if (arg === '--help' || arg === '-h') {
      options.help = true;
      continue;
    }
    throw new UsageError(`unknown argument: ${arg}`);
  }
  return options;
}

/**
 * Run a check with the shared CLI contract.
 * Returns the intended process exit code (0 pass, 1 violations, 2 usage/IO).
 */
export function runCli({ check, defaultRoot, run, usage, argv = process.argv.slice(2), stdout = process.stdout, stderr = process.stderr }) {
  let options;
  try {
    options = parseCliArgs(argv, defaultRoot);
  } catch (error) {
    stderr.write(`ERROR: ${error.message}\n${usage}\n`);
    return 2;
  }
  if (options.help) {
    stdout.write(`${usage}\n`);
    return 0;
  }
  try {
    const stat = fs.statSync(options.root);
    if (!stat.isDirectory()) {
      throw new UsageError(`--root is not a directory: ${options.root}`);
    }
  } catch (error) {
    stderr.write(`ERROR: ${error instanceof Error ? error.message : String(error)}\n`);
    return 2;
  }

  let report;
  try {
    report = run({ root: options.root });
  } catch (error) {
    stderr.write(`ERROR: ${error instanceof Error ? error.message : String(error)}\n`);
    return 2;
  }
  if (
    !report ||
    typeof report !== 'object' ||
    !Array.isArray(report.violations) ||
    !Array.isArray(report.warnings) ||
    !Array.isArray(report.notes)
  ) {
    stderr.write('ERROR: internal error: check returned an invalid report\n');
    return 2;
  }

  const exitCode = report.violations.length > 0 ? 1 : 0;
  if (options.json) {
    stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } else {
    if (!options.quiet) {
      for (const violation of report.violations) {
        stdout.write(`FAIL ${violation.code} ${violation.path}: ${violation.message}\n`);
      }
      for (const warning of report.warnings) {
        stdout.write(`WARN ${warning.code} ${warning.path}: ${warning.message}\n`);
      }
    }
    for (const note of report.notes) {
      stdout.write(`NOTE ${note}\n`);
    }
    stdout.write(`RESULT: ${exitCode === 0 ? 'PASS' : 'FAIL'} (${report.violations.length} violations, ${report.warnings.length} warnings)\n`);
  }
  return exitCode;
}

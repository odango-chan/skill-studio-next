import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {
  assertSnapshotsEqual,
  fixturePath,
  FIXTURES_DIR,
  REPO_ROOT,
  runCheck,
  runRaw,
  SCRIPTS_DIR,
  snapshotTree,
  violationCodes,
  warningCodes,
} from './helpers.mjs';

import {
  checkAgentEntry,
  DEFAULT_ROOT,
  extractMarkdownLinks,
  findRouteTable,
  findSectionIds,
  isPrivacyScanAllowlisted,
  listPrivacyScanFiles,
  MAX_BYTES,
  MAX_LINES,
  PRIVACY_SCAN_ALLOWLIST,
  REQUIRED_HEADINGS,
  scanPrivacy,
} from '../../scripts/governance/check-agent-entry.mjs';

const SCRIPT = 'check-agent-entry.mjs';
const fixture = (name) => fixturePath('agent-entry', name);

// Deliberately synthetic identifiers: they must never correspond to a real
// private page. They exist so the negative tests can prove the scanner catches
// the shapes without publishing private data.
//
// This test source is itself inside the ACT-020 scan scope (test sources are
// NOT allowlisted), so every private-URL / page-ID / credential shape below is
// assembled from runtime parts: the file must not contain a matchable literal.
const NOTION_APP_HOST = ['app', 'notion', 'com'].join('.');
const NOTION_COM_HOST = ['www', 'notion', 'com'].join('.');
const NOTION_SO_HOST = ['www', 'notion', 'so'].join('.');
const NOTION_SO_BARE_HOST = ['notion', 'so'].join('.');
const SYNTHETIC_PAGE_ID = ['0123456789abcdef', '0123456789abcdef'].join('');
const syntheticNotionUrl = (host, pathname) => `https://${host}/${pathname}`;
const SYNTHETIC_PRIVATE_URL = syntheticNotionUrl(NOTION_APP_HOST, `p/${SYNTHETIC_PAGE_ID}`);
const SYNTHETIC_PRIVATE_URL_JSON = SYNTHETIC_PRIVATE_URL.replaceAll('/', '\\/');
const SYNTHETIC_HELP_URL = syntheticNotionUrl(NOTION_COM_HOST, 'help/understanding-block-usage');
const SYNTHETIC_LEGACY_URL = syntheticNotionUrl(NOTION_SO_HOST, '');
const FORTY_HEX_COMMIT = 'a14261a6b7fe36c714cfda5b3ef8328d46754d0b';

/** Temporary repository root that otherwise passes checkAgentEntry. */
function makeRepoCopy() {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'gov-privacy-scan-'));
  fs.cpSync(fixture('valid'), tmpRoot, { recursive: true });
  return tmpRoot;
}

function writeRepoText(tmpRoot, relPath, content) {
  const abs = path.join(tmpRoot, ...relPath.split('/'));
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, content);
}

/** ACT-020 findings of a JSON run. */
function act020(run) {
  return (run.json?.violations ?? []).filter((violation) => violation.code === 'ACT-020');
}

function lineOf(message) {
  const match = /^line (\d+):/.exec(message);
  return match ? Number(match[1]) : null;
}

test('valid fixture passes with the documented JSON contract', () => {
  const run = runCheck(SCRIPT, fixture('valid'));
  assert.equal(run.parseError, null);
  assert.equal(run.status, 0);
  assert.equal(run.stderr, '');

  const json = run.json;
  assert.deepEqual(Object.keys(json), ['check', 'root', 'ok', 'violations', 'warnings', 'notes']);
  assert.equal(json.check, 'agent-entry');
  assert.equal(json.root, path.resolve(fixture('valid')));
  assert.equal(json.ok, true);
  assert.deepEqual(json.violations, []);
  assert.deepEqual(json.warnings, []);
  assert.deepEqual(json.notes, []);
});

test('valid fixture is deterministic across repeated runs', () => {
  const first = runCheck(SCRIPT, fixture('valid'));
  const second = runCheck(SCRIPT, fixture('valid'));
  assert.equal(first.stdout, second.stdout);
});

test('too-long fixture reports ACT-001 for the line limit only', () => {
  const run = runCheck(SCRIPT, fixture('too-long'));
  assert.equal(run.status, 1);
  assert.equal(run.json.ok, false);
  assert.ok(violationCodes(run).includes('ACT-001'));
  assert.ok(!violationCodes(run).includes('ACT-002'));
  assert.ok(run.json.violations.every((violation) => violation.path === 'AGENTS.md'));
});

test('dangling-link fixture reports exactly ACT-030', () => {
  const run = runCheck(SCRIPT, fixture('dangling-link'));
  assert.equal(run.status, 1);
  assert.deepEqual(violationCodes(run), ['ACT-030']);
  assert.match(run.json.violations[0].message, /missing-note\.md/);
});

test('private-link fixture reports exactly ACT-020 and never echoes the URL', () => {
  const run = runCheck(SCRIPT, fixture('private-link'));
  assert.equal(run.status, 1);
  assert.deepEqual(violationCodes(run), ['ACT-020']);
  assert.match(run.json.violations[0].message, /private Notion URL/);
  assert.ok(!run.stdout.includes(NOTION_SO_HOST));
  // The synthetic app-host URL form is blocked without publishing a real page ID.
  const syntheticPrivateUrl = SYNTHETIC_PRIVATE_URL;
  assert.deepEqual(scanPrivacy(syntheticPrivateUrl).map((match) => match.id), ['PRIVATE_NOTION_URL']);
  assert.deepEqual(scanPrivacy(SYNTHETIC_HELP_URL), []);

  // Integration check: Markdown-only scanning must not miss published evidence
  // JSON or GitHub workflow YAML. This temporary fixture contains no real ID.
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'gov-private-evidence-'));
  try {
    fs.cpSync(fixture('valid'), tmpRoot, { recursive: true });
    const evidenceDir = path.join(tmpRoot, 'tests', 'governance', 'evidence');
    const workflowDir = path.join(tmpRoot, '.github', 'workflows');
    fs.mkdirSync(evidenceDir, { recursive: true });
    fs.mkdirSync(workflowDir, { recursive: true });
    fs.writeFileSync(path.join(evidenceDir, 'host.json'), JSON.stringify({ source: syntheticPrivateUrl }));
    fs.writeFileSync(path.join(workflowDir, 'example.yml'), `source: "${syntheticPrivateUrl}"\n`);
    const privacyRun = runCheck(SCRIPT, tmpRoot);
    assert.equal(privacyRun.status, 1);
    const privacyPaths = privacyRun.json.violations
      .filter((violation) => violation.code === 'ACT-020')
      .map((violation) => violation.path);
    assert.deepEqual(privacyPaths, ['.github/workflows/example.yml', 'tests/governance/evidence/host.json']);
    assert.ok(!privacyRun.stdout.includes(syntheticPrivateUrl));
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('P2-06: ACT-020 scans repository-level text files such as root README.md and scripts/', () => {
  const tmpRoot = makeRepoCopy();
  try {
    writeRepoText(tmpRoot, 'README.md', `# demo\n\nInternal page: ${SYNTHETIC_PRIVATE_URL}\n`);
    writeRepoText(tmpRoot, 'scripts/example.mjs', `export const internalPage = '${SYNTHETIC_PRIVATE_URL}';\n`);
    const run = runCheck(SCRIPT, tmpRoot);
    assert.equal(run.status, 1);

    const hits = act020(run);
    assert.deepEqual(
      hits.map((violation) => violation.path),
      ['README.md', 'scripts/example.mjs'],
    );
    for (const hit of hits) {
      assert.match(hit.message, /^line \d+: private Notion URL/);
    }
    // Report must not echo the matched content (URL or page id).
    assert.ok(!run.stdout.includes(SYNTHETIC_PRIVATE_URL));
    assert.ok(!run.stdout.includes(SYNTHETIC_PAGE_ID));
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('P2-06: ACT-020 catches JSON-escaped, percent-encoded and YAML-folded URLs', () => {
  const tmpRoot = makeRepoCopy();
  try {
    // JSON escaped slashes: `https:\/\/<synthetic host>\/p\/<id>`.
    writeRepoText(tmpRoot, 'data/inline.json', `{"source":"${SYNTHETIC_PRIVATE_URL_JSON}"}\n`);
    // Percent encoding of the same synthetic URL (built at runtime).
    writeRepoText(tmpRoot, 'data/encoded.txt', `${encodeURIComponent(SYNTHETIC_PRIVATE_URL)}\n`);
    // YAML folded/hard-wrapped: the synthetic URL is split over two lines.
    writeRepoText(tmpRoot, 'data/folded.yaml', `url: >\n  https://${NOTION_APP_HOST}/p/\n  ${SYNTHETIC_PAGE_ID}\n`);

    const run = runCheck(SCRIPT, tmpRoot);
    assert.equal(run.status, 1);
    const hits = act020(run);
    assert.deepEqual(
      hits.map((violation) => violation.path),
      ['data/encoded.txt', 'data/folded.yaml', 'data/inline.json'],
    );
    assert.deepEqual(
      Object.fromEntries(hits.map((violation) => [violation.path, lineOf(violation.message)])),
      { 'data/encoded.txt': 1, 'data/folded.yaml': 2, 'data/inline.json': 1 },
    );
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('P2-06: arbitrary 32-hex/40-hex hashes are not page IDs; explicit context is', () => {
  // Plain hashes and commit SHAs must never be reported.
  assert.deepEqual(scanPrivacy(SYNTHETIC_PAGE_ID), []);
  assert.deepEqual(scanPrivacy(`commit ${FORTY_HEX_COMMIT}`), []);
  assert.deepEqual(scanPrivacy(`sha256: ${FORTY_HEX_COMMIT}`), []);
  assert.deepEqual(scanPrivacy(`notion_page_id: ${FORTY_HEX_COMMIT}`), []);
  // A bare page ID counts only with explicit Notion field/prose context.
  assert.deepEqual(
    scanPrivacy(`notion_page_id: ${SYNTHETIC_PAGE_ID}`).map((match) => match.id),
    ['PRIVATE_NOTION_PAGE_ID'],
  );
  assert.deepEqual(
    scanPrivacy(`page_id: ${SYNTHETIC_PAGE_ID}`).map((match) => match.id),
    ['PRIVATE_NOTION_PAGE_ID'],
  );
});

test('P2-06: public Notion help pages are not flagged as private workspace URLs', () => {
  for (const url of [
    SYNTHETIC_HELP_URL,
    syntheticNotionUrl(NOTION_SO_BARE_HOST, 'help/understanding-block-usage'),
    syntheticNotionUrl(NOTION_SO_HOST, 'help/guides/understanding-block-usage'),
  ]) {
    assert.deepEqual(scanPrivacy(url), [], `${url} is a public help page`);
  }

  const tmpRoot = makeRepoCopy();
  try {
    writeRepoText(tmpRoot, 'docs/help.md', `See [help](${SYNTHETIC_HELP_URL}).\n`);
    const run = runCheck(SCRIPT, tmpRoot);
    assert.equal(run.status, 0);
    assert.deepEqual(act020(run), []);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('P2-06: ACT-020 allowlist is one exact synthetic fixture path; test sources are scanned', () => {
  // Any additional exemption is a coverage regression: update this assertion
  // together with a written justification when one is genuinely required.
  assert.deepEqual(PRIVACY_SCAN_ALLOWLIST, ['tests/governance/fixtures/agent-entry/private-link/AGENTS.md']);
  assert.equal(isPrivacyScanAllowlisted('tests/governance/fixtures/agent-entry/private-link/AGENTS.md'), true);
  // Test sources must stay in scope; they assemble synthetic values at runtime.
  assert.equal(isPrivacyScanAllowlisted('tests/governance/agent-entry.test.mjs'), false);
  // Other fixture files are normal scanned text again.
  assert.equal(isPrivacyScanAllowlisted('tests/governance/fixtures/agent-entry/private-link/note.md'), false);
  assert.equal(isPrivacyScanAllowlisted('tests/governance/fixtures/agent-entry/valid/AGENTS.md'), false);
  assert.equal(isPrivacyScanAllowlisted('tests/governance/fixtures-extra/synthetic.md'), false);
  assert.equal(isPrivacyScanAllowlisted('tests/governance/nested/agent-entry.test.mjs'), false);
  assert.equal(isPrivacyScanAllowlisted('fixtures/synthetic.md'), false);
  assert.equal(isPrivacyScanAllowlisted('README.md'), false);

  const tmpRoot = makeRepoCopy();
  try {
    // The single exact allowlisted path is exempt at repository level.
    writeRepoText(tmpRoot, 'tests/governance/fixtures/agent-entry/private-link/AGENTS.md', `private: ${SYNTHETIC_PRIVATE_URL}\n`);
    // Test sources and every other fixture path are NOT exempt.
    writeRepoText(tmpRoot, 'tests/governance/synthetic.test.mjs', `const url = '${SYNTHETIC_PRIVATE_URL}';\n`);
    writeRepoText(tmpRoot, 'tests/governance/fixtures/agent-entry/private-link/note.md', `private: ${SYNTHETIC_PRIVATE_URL}\n`);
    writeRepoText(tmpRoot, 'tests/governance/fixtures-extra/synthetic.md', `private: ${SYNTHETIC_PRIVATE_URL}\n`);
    writeRepoText(tmpRoot, 'tests/governance/nested/synthetic.test.mjs', `const url = '${SYNTHETIC_PRIVATE_URL}';\n`);
    writeRepoText(tmpRoot, 'fixtures/synthetic.md', `private: ${SYNTHETIC_PRIVATE_URL}\n`);

    const run = runCheck(SCRIPT, tmpRoot);
    assert.equal(run.status, 1);
    assert.deepEqual(
      act020(run).map((violation) => violation.path),
      [
        'fixtures/synthetic.md',
        'tests/governance/fixtures-extra/synthetic.md',
        'tests/governance/fixtures/agent-entry/private-link/note.md',
        'tests/governance/nested/synthetic.test.mjs',
        'tests/governance/synthetic.test.mjs',
      ],
    );
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('P2-06: governance test sources are actually inside the default ACT-020 scan scope', () => {
  const scanned = new Set(listPrivacyScanFiles(REPO_ROOT));
  const testSources = fs
    .readdirSync(path.join(REPO_ROOT, 'tests', 'governance'))
    .filter((name) => name.endsWith('.test.mjs'))
    .sort();
  assert.equal(testSources.length, 7);
  for (const name of testSources) {
    assert.ok(scanned.has(`tests/governance/${name}`), `test source not scanned: ${name}`);
  }
  // Coverage boundary: only the one synthetic fixture URL is exempt; the rest
  // of the fixture tree is scanned.
  assert.ok(!scanned.has('tests/governance/fixtures/agent-entry/private-link/AGENTS.md'));
  assert.ok(scanned.has('tests/governance/fixtures/agent-entry/private-link/note.md'));
  assert.ok(scanned.has('tests/governance/fixtures/agent-entry/valid/AGENTS.md'));
  // The test helpers are scanned too.
  assert.ok(scanned.has('tests/governance/helpers.mjs'));
});

test('P2-06: the default repository root has zero privacy violations', () => {
  const run = runRaw(SCRIPT, ['--json']);
  assert.equal(run.status, 0);
  const json = JSON.parse(run.stdout);
  assert.deepEqual(json.violations, []);
  assert.deepEqual(act020({ json }), []);
});

test('P3-11: a symlinked checkout path still runs the check instead of silently exiting 0', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gov-symlink-'));
  try {
    // Directory symlink to the real repository checkout: `process.argv[1]` keeps
    // the symlinked path while ESM resolves import.meta.url to the real file.
    const linkedRoot = path.join(tmpDir, 'repo-link');
    fs.symlinkSync(REPO_ROOT, linkedRoot, 'dir');
    const linkedScript = path.join(linkedRoot, 'scripts', 'governance', SCRIPT);

    const jsonRun = spawnSync(process.execPath, [linkedScript, '--root', fixture('dangling-link'), '--json'], {
      encoding: 'utf8',
    });
    assert.equal(jsonRun.status, 1, `expected exit 1 via symlinked dir, got ${jsonRun.status} (stdout: ${jsonRun.stdout})`);
    const json = JSON.parse(jsonRun.stdout);
    assert.equal(json.check, 'agent-entry');
    assert.deepEqual(json.violations.map((violation) => violation.code), ['ACT-030']);

    const humanRun = spawnSync(process.execPath, [linkedScript, '--root', fixture('dangling-link')], {
      encoding: 'utf8',
    });
    assert.equal(humanRun.status, 1);
    assert.match(humanRun.stdout, /^FAIL ACT-030 AGENTS\.md: /m);
    assert.match(humanRun.stdout, /RESULT: FAIL/);

    // Same guarantee for a symlink to the script file itself.
    const linkedFile = path.join(tmpDir, 'check-agent-entry.mjs');
    fs.symlinkSync(path.join(REPO_ROOT, 'scripts', 'governance', SCRIPT), linkedFile, 'file');
    const fileRun = spawnSync(process.execPath, [linkedFile, '--root', fixture('dangling-link'), '--json'], {
      encoding: 'utf8',
    });
    assert.equal(fileRun.status, 1, `expected exit 1 via symlinked file, got ${fileRun.status}`);
    assert.deepEqual(JSON.parse(fileRun.stdout).violations.map((violation) => violation.code), ['ACT-030']);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('claude-md fixture reports exactly ACT-010', () => {
  const run = runCheck(SCRIPT, fixture('claude-md'));
  assert.equal(run.status, 1);
  assert.deepEqual(violationCodes(run), ['ACT-010']);
});

test('human output prints one line per finding and a summary line', () => {
  const failing = runRaw(SCRIPT, ['--root', fixture('dangling-link'), '--quiet']);
  assert.equal(failing.status, 1);
  assert.equal(failing.stdout, 'RESULT: FAIL (1 violations, 0 warnings)\n');

  const loud = runRaw(SCRIPT, ['--root', fixture('dangling-link')]);
  const lines = loud.stdout.trim().split('\n');
  assert.match(lines[0], /^FAIL ACT-030 AGENTS\.md: /);
  assert.equal(lines[lines.length - 1], 'RESULT: FAIL (1 violations, 0 warnings)');

  const passing = runRaw(SCRIPT, ['--root', fixture('valid'), '--quiet']);
  assert.equal(passing.status, 0);
  assert.equal(passing.stdout, 'RESULT: PASS (0 violations, 0 warnings)\n');
});

test('usage and IO errors exit with code 2 and print nothing on stdout', () => {
  const missingRoot = runRaw(SCRIPT, ['--root', path.join(FIXTURES_DIR, 'does-not-exist')]);
  assert.equal(missingRoot.status, 2);
  assert.equal(missingRoot.stdout, '');
  assert.match(missingRoot.stderr, /ERROR:/);

  const unknownFlag = runRaw(SCRIPT, ['--nope']);
  assert.equal(unknownFlag.status, 2);
  assert.match(unknownFlag.stderr, /unknown argument/);
});

test('findSectionIds only counts standalone marker lines (inline examples do not count)', () => {
  const text = [
    '<!-- section-id: AGT-001 -->',
    '- 正式文档使用 `<!-- section-id: SEC-001 -->` 作为示例；',
    '  <!-- section-id: AGT-002 -->',
    'text <!-- section-id: SEC-002 --> trailing',
  ].join('\n');
  assert.deepEqual(findSectionIds(text), ['AGT-001', 'AGT-002']);
});

test('extractMarkdownLinks extracts links outside code fences', () => {
  const text = '[a](b.md)\n[c](https://example.com/x)\n[d](#anchor)\n[e](folder/f.md#sec-1)';
  assert.deepEqual(
    extractMarkdownLinks(text).map((link) => link.raw),
    ['b.md', 'https://example.com/x', '#anchor', 'folder/f.md#sec-1'],
  );
});

test('scanPrivacy ignores the ordinary word "Notion" but matches the private URL domain', () => {
  assert.deepEqual(scanPrivacy('Notion 原生文档评审流程不受影响'), []);
  const matches = scanPrivacy(`internal: ${SYNTHETIC_LEGACY_URL}`);
  assert.equal(matches.length, 1);
  assert.equal(matches[0].id, 'PRIVATE_NOTION_URL');
});

test('scanPrivacy detects credential-shaped tokens without echoing them', () => {
  // Token prefixes are assembled at runtime so this scanned test source never
  // contains a matchable credential literal.
  const githubPrefix = ['g', 'hp_'].join('');
  const apiKeyPrefix = ['s', 'k-'].join('');
  const fakeToken = `${githubPrefix}${'a'.repeat(24)}`;
  const matches = scanPrivacy(`token=${fakeToken}`);
  assert.ok(matches.some((match) => match.id === 'GITHUB_TOKEN'));
  assert.ok(!JSON.stringify(matches).includes(fakeToken));
  assert.deepEqual(scanPrivacy(`${apiKeyPrefix}short`), []);
  assert.ok(scanPrivacy(`${apiKeyPrefix}${'x'.repeat(20)}`).some((match) => match.id === 'API_KEY'));
});

test('findRouteTable finds the fixture route table with 8 body rows', () => {
  const text = fs.readFileSync(path.join(fixture('valid'), 'AGENTS.md'), 'utf8');
  const table = findRouteTable(text);
  assert.equal(table.found, true);
  assert.ok(table.header.join(' ').includes('路径'));
  assert.ok(table.header.join(' ').includes('动作'));
  assert.equal(table.bodyRows.length, 8);
});

test('constants match the documented contract', () => {
  assert.equal(MAX_LINES, 100);
  assert.equal(MAX_BYTES, 6144);
  assert.deepEqual(
    REQUIRED_HEADINGS.map((heading) => heading.code),
    ['ACT-003', 'ACT-004', 'ACT-005', 'ACT-006', 'ACT-007', 'ACT-008', 'ACT-009'],
  );
  assert.equal(DEFAULT_ROOT, REPO_ROOT);
});

test('checkAgentEntry is exported as a pure report builder', () => {
  const report = checkAgentEntry({ root: fixture('valid') });
  assert.equal(report.check, 'agent-entry');
  assert.equal(report.ok, true);
  assert.deepEqual(report.violations, []);
  assert.deepEqual(warningCodes({ json: report }), []);
});

test('governance checks never write to the repository', () => {
  // 1) Static guard: no write-capable fs API may appear in the checker sources.
  for (const name of ['lib.mjs', 'check-agent-entry.mjs', 'check-skill-structure.mjs', 'check-bilingual.mjs']) {
    const source = fs.readFileSync(path.join(SCRIPTS_DIR, name), 'utf8');
    assert.doesNotMatch(
      source,
      /\b(writeFileSync|writeFile|appendFileSync|appendFile|createWriteStream|mkdirSync|mkdir|rmSync|rmdirSync|unlinkSync|unlink|renameSync|copyFileSync|copyFile)\s*\(/,
      `${name} must not use write-capable filesystem APIs`,
    );
  }

  // 2) Behavioural guard: run every check against a temporary copy and prove
  //    the copied tree is byte-for-byte unchanged.
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gov-readonly-'));
  try {
    const copiedFixtures = path.join(tmpDir, 'fixtures');
    fs.cpSync(FIXTURES_DIR, copiedFixtures, { recursive: true });
    const before = snapshotTree(copiedFixtures);
    runCheck(SCRIPT, path.join(copiedFixtures, 'agent-entry', 'valid'));
    runCheck('check-skill-structure.mjs', path.join(copiedFixtures, 'skills', 'valid'));
    runCheck('check-bilingual.mjs', path.join(copiedFixtures, 'bilingual', 'valid'));
    const after = snapshotTree(copiedFixtures);
    assertSnapshotsEqual(after, before, 'temporary fixture copy');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  // 3) Behavioural guard on the real repository: the owned script/test scopes
  //    must be unchanged after running each check with its default root.
  const scopeBefore = {
    scripts: snapshotTree(SCRIPTS_DIR),
    tests: snapshotTree(path.join(REPO_ROOT, 'tests', 'governance')),
  };
  runRaw(SCRIPT, []);
  runRaw('check-skill-structure.mjs', []);
  runRaw('check-bilingual.mjs', []);
  const scopeAfter = {
    scripts: snapshotTree(SCRIPTS_DIR),
    tests: snapshotTree(path.join(REPO_ROOT, 'tests', 'governance')),
  };
  assertSnapshotsEqual(scopeAfter.scripts, scopeBefore.scripts, 'scripts/governance');
  assertSnapshotsEqual(scopeAfter.tests, scopeBefore.tests, 'tests/governance');
});

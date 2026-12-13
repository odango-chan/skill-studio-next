import assert from 'node:assert/strict';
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
  MAX_BYTES,
  MAX_LINES,
  REQUIRED_HEADINGS,
  scanPrivacy,
} from '../../scripts/governance/check-agent-entry.mjs';

const SCRIPT = 'check-agent-entry.mjs';
const fixture = (name) => fixturePath('agent-entry', name);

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
  assert.ok(!run.stdout.includes('www.notion.so'));
  // A synthetic ID proves that the app.notion.com/p/ URL form is blocked without publishing a real page ID.
  const syntheticPrivateUrl = 'https://app.notion.com/p/0123456789abcdef0123456789abcdef';
  assert.deepEqual(scanPrivacy(syntheticPrivateUrl).map((match) => match.id), ['PRIVATE_NOTION_URL']);
  assert.deepEqual(scanPrivacy('https://www.notion.com/help/understanding-block-usage'), []);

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

test('extractMarkdownLinks scans raw lines', () => {
  const text = '[a](b.md)\n[c](https://example.com/x)\n[d](#anchor)\n[e](folder/f.md#sec-1)';
  assert.deepEqual(
    extractMarkdownLinks(text).map((link) => link.raw),
    ['b.md', 'https://example.com/x', '#anchor', 'folder/f.md#sec-1'],
  );
});

test('scanPrivacy ignores the ordinary word "Notion" but matches the private URL domain', () => {
  assert.deepEqual(scanPrivacy('Notion 原生文档评审流程不受影响'), []);
  const matches = scanPrivacy('internal: https://www.notion.so/');
  assert.equal(matches.length, 1);
  assert.equal(matches[0].id, 'PRIVATE_NOTION_URL');
});

test('scanPrivacy detects credential-shaped tokens without echoing them', () => {
  const fakeToken = `ghp_${'a'.repeat(24)}`;
  const matches = scanPrivacy(`token=${fakeToken}`);
  assert.ok(matches.some((match) => match.id === 'GITHUB_TOKEN'));
  assert.ok(!JSON.stringify(matches).includes(fakeToken));
  assert.deepEqual(scanPrivacy('sk-short'), []);
  assert.ok(scanPrivacy(`sk-${'x'.repeat(20)}`).some((match) => match.id === 'API_KEY'));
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

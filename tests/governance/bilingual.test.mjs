import assert from 'node:assert/strict';
import test from 'node:test';

import {
  assertSnapshotsEqual,
  fixturePath,
  runCheck,
  runRaw,
  snapshotTree,
  violationCodes,
} from './helpers.mjs';

import {
  checkBilingual,
  KIND_VALUES,
  MANIFEST_REL,
  normalizeManifestPath,
  parseManifest,
  REQUIRED_PAIR_KEYS,
  SEMANTIC_CHECK_VALUE,
  SEMANTIC_NOTE,
  STATUS_VALUES,
} from '../../scripts/governance/check-bilingual.mjs';

const SCRIPT = 'check-bilingual.mjs';
const fixture = (name) => fixturePath('bilingual', name);

test('valid fixture passes with the structure-only JSON contract', () => {
  const run = runCheck(SCRIPT, fixture('valid'));
  assert.equal(run.parseError, null);
  assert.equal(run.status, 0);

  const json = run.json;
  assert.deepEqual(Object.keys(json), ['check', 'root', 'ok', 'violations', 'warnings', 'notes', 'semantic_check']);
  assert.equal(json.check, 'bilingual');
  assert.equal(json.ok, true);
  assert.deepEqual(json.violations, []);
  assert.deepEqual(json.warnings, []);
  assert.deepEqual(json.notes, [SEMANTIC_NOTE]);
  assert.equal(json.semantic_check, 'not_performed');
});

test('the semantic disclaimer is always present and emitted in human mode too', () => {
  assert.equal(SEMANTIC_NOTE, 'STRUCTURE_CHECK_ONLY: translation semantics require separate human review');
  assert.equal(SEMANTIC_CHECK_VALUE, 'not_performed');
  const run = runRaw(SCRIPT, ['--root', fixture('broken-link')]);
  assert.equal(run.status, 1);
  assert.match(run.stdout, /NOTE STRUCTURE_CHECK_ONLY: translation semantics require separate human review/);
});

test('valid fixture is deterministic across repeated runs', () => {
  const first = runCheck(SCRIPT, fixture('valid'));
  const second = runCheck(SCRIPT, fixture('valid'));
  assert.equal(first.stdout, second.stdout);
});

test('missing-en-section fixture reports BIL-003', () => {
  const run = runCheck(SCRIPT, fixture('missing-en-section'));
  assert.equal(run.status, 1);
  assert.deepEqual(violationCodes(run), ['BIL-003']);
  assert.match(run.json.violations[0].message, /section-id list differs/);
});

test('broken-link fixture reports BIL-010', () => {
  const run = runCheck(SCRIPT, fixture('broken-link'));
  assert.equal(run.status, 1);
  assert.deepEqual(violationCodes(run), ['BIL-010']);
  assert.match(run.json.violations[0].message, /missing-page\.md/);
});

test('orphan-doc fixture reports BIL-020 for the unregistered document', () => {
  const run = runCheck(SCRIPT, fixture('orphan-doc'));
  assert.equal(run.status, 1);
  assert.deepEqual(violationCodes(run), ['BIL-020']);
  assert.equal(run.json.violations[0].path, 'docs/governance/orphan.md');
});

test('invalid-manifest fixture reports BIL-000 and still carries the semantic note', () => {
  const run = runCheck(SCRIPT, fixture('invalid-manifest'));
  assert.equal(run.status, 1);
  assert.deepEqual(violationCodes(run), ['BIL-000']);
  assert.deepEqual(run.json.notes, [SEMANTIC_NOTE]);
  assert.equal(run.json.semantic_check, 'not_performed');
});

test('parseManifest parses the documented subset with scalars and ordered pairs', () => {
  const text = [
    '# comment line',
    '',
    'schema_version: 1',
    'authority_locale: "zh-CN"',
    'pairs:',
    '  - doc_id: A',
    '    kind: doc',
    '    zh: docs/a.md',
    '    en: docs/a.en.md',
    '    status: complete',
    '  - doc_id: B',
    '    kind: skill',
    '    zh: .agents/skills/b/skill.md',
    '    en: .agents/skills/b/skill.en.md',
    '    status: skeleton',
  ].join('\n');
  const parsed = parseManifest(text);
  assert.deepEqual(parsed.scalars, { schema_version: '1', authority_locale: 'zh-CN' });
  assert.equal(parsed.pairs.length, 2);
  assert.deepEqual(parsed.pairs.map((pair) => pair.doc_id), ['A', 'B']);
  assert.equal(parsed.pairs[1].kind, 'skill');
  assert.equal(parsed.pairs[1].status, 'skeleton');
});

test('manifest constants match the documented contract', () => {
  assert.equal(MANIFEST_REL, 'docs/i18n/manifest.yaml');
  assert.deepEqual(REQUIRED_PAIR_KEYS, ['doc_id', 'kind', 'zh', 'en', 'status']);
  assert.deepEqual(KIND_VALUES, ['doc', 'skill']);
  assert.deepEqual(STATUS_VALUES, ['complete', 'skeleton']);
  assert.equal(normalizeManifestPath('./docs\\a.md'), 'docs/a.md');
});

test('checkBilingual is exported as a pure report builder', () => {
  const report = checkBilingual({ root: fixture('valid') });
  assert.equal(report.check, 'bilingual');
  assert.equal(report.ok, true);
  assert.deepEqual(report.notes, [SEMANTIC_NOTE]);
  assert.equal(report.semantic_check, SEMANTIC_CHECK_VALUE);
});

test('check runs leave the fixture tree unchanged', () => {
  const before = snapshotTree(fixture('valid'));
  runCheck(SCRIPT, fixture('valid'));
  const after = snapshotTree(fixture('valid'));
  assertSnapshotsEqual(after, before, 'bilingual/valid fixture');
});

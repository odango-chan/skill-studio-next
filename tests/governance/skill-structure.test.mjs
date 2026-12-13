import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import {
  assertSnapshotsEqual,
  fixturePath,
  REPO_ROOT,
  runCheck,
  runRaw,
  snapshotTree,
  violationCodes,
  warningCodes,
} from './helpers.mjs';

import {
  checkSkillStructure,
  DEFAULT_ROOT,
  extractHeadings,
  findSectionIds,
  MIN_BODY_CHARS,
  MIN_SECTION_IDS,
  parseFrontmatter,
  REQUIRED_HEADINGS,
} from '../../scripts/governance/check-skill-structure.mjs';

const SCRIPT = 'check-skill-structure.mjs';
const fixture = (name) => fixturePath('skills', name);

test('valid fixture passes and ignores non-directory entries under .agents/skills', () => {
  const run = runCheck(SCRIPT, fixture('valid'));
  assert.equal(run.parseError, null);
  assert.equal(run.status, 0);

  const json = run.json;
  assert.deepEqual(Object.keys(json), ['check', 'root', 'ok', 'violations', 'warnings', 'notes']);
  assert.equal(json.check, 'skill-structure');
  assert.equal(json.root, path.resolve(fixture('valid')));
  assert.equal(json.ok, true);
  assert.deepEqual(json.violations, []);
  assert.deepEqual(json.warnings, []);
});

test('valid fixture is deterministic across repeated runs', () => {
  const first = runCheck(SCRIPT, fixture('valid'));
  const second = runCheck(SCRIPT, fixture('valid'));
  assert.equal(first.stdout, second.stdout);
});

test('missing-en fixture reports exactly SKL-001 and warns about the missing pair field', () => {
  const run = runCheck(SCRIPT, fixture('missing-en'));
  assert.equal(run.status, 1);
  assert.deepEqual(violationCodes(run), ['SKL-001']);
  assert.ok(warningCodes(run).includes('SKL-006'));
});

test('missing-section fixture reports SKL-010 for both language files', () => {
  const run = runCheck(SCRIPT, fixture('missing-section'));
  assert.equal(run.status, 1);
  assert.deepEqual(violationCodes(run).sort(), ['SKL-010', 'SKL-010']);
  assert.ok(run.json.violations.every((violation) => violation.message.includes('Output Contract')));
});

test('dup-id fixture reports duplicate/out-of-sequence SKL-011 only', () => {
  const run = runCheck(SCRIPT, fixture('dup-id'));
  assert.equal(run.status, 1);
  const codes = violationCodes(run);
  assert.equal(codes.length, 4);
  assert.ok(codes.every((code) => code === 'SKL-011'));
  assert.ok(!codes.includes('SKL-012'));
});

test('bad-skeleton fixture reports exactly SKL-015 for the missing zh skeleton phrase', () => {
  const run = runCheck(SCRIPT, fixture('bad-skeleton'));
  assert.equal(run.status, 1);
  assert.deepEqual(violationCodes(run), ['SKL-015']);
  assert.match(run.json.violations[0].path, /SKILL\.md$/);
  assert.match(run.json.violations[0].message, /非生产级骨架/);
});

test('human output uses the documented FAIL/summary lines', () => {
  const run = runRaw(SCRIPT, ['--root', fixture('bad-skeleton')]);
  assert.equal(run.status, 1);
  assert.match(run.stdout, /^FAIL SKL-015 \.agents\/skills\/skeleton-demo\/SKILL\.md: /m);
  assert.match(run.stdout, /^RESULT: FAIL \(\d+ violations, \d+ warnings\)$/m);
});

test('parseFrontmatter parses the flat YAML subset and reports malformed input', () => {
  const valid = parseFrontmatter(
    ['---', 'name: demo-skill', 'description: "A quoted description"', 'maturity: complete', '---', '# Body', 'text'].join('\n'),
  );
  assert.equal(valid.ok, true);
  assert.equal(valid.data.name, 'demo-skill');
  assert.equal(valid.data.description, 'A quoted description');
  assert.equal(valid.data.maturity, 'complete');
  assert.match(valid.body, /# Body/);

  const missingFence = parseFrontmatter('# no frontmatter');
  assert.equal(missingFence.ok, false);
  assert.match(missingFence.error, /opening frontmatter fence/);

  const unclosed = parseFrontmatter('---\nname: x\n');
  assert.equal(unclosed.ok, false);
  assert.match(unclosed.error, /closing frontmatter fence/);

  const badLine = parseFrontmatter('---\nname: x\nnot a key value\n---\n');
  assert.equal(badLine.ok, false);
  assert.match(badLine.error, /invalid frontmatter line 3/);
});

test('required headings and thresholds match the documented contract', () => {
  assert.equal(REQUIRED_HEADINGS.length, 12);
  assert.deepEqual(REQUIRED_HEADINGS, [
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
  ]);
  assert.equal(MIN_SECTION_IDS, 10);
  assert.deepEqual(MIN_BODY_CHARS, { complete: { zh: 2000, en: 1500 }, skeleton: { zh: 700, en: 500 } });
  assert.equal(DEFAULT_ROOT, REPO_ROOT);
});

test('valid fixture has all required headings, 12 sequential SEC ids and complete-length bodies', () => {
  const zh = fs.readFileSync(path.join(fixture('valid'), '.agents', 'skills', 'demo-skill', 'SKILL.md'), 'utf8');
  const en = fs.readFileSync(path.join(fixture('valid'), '.agents', 'skills', 'demo-skill', 'SKILL.en.md'), 'utf8');

  const zhHeadingText = extractHeadings(zh).map((heading) => heading.text.toLowerCase());
  const enHeadingText = extractHeadings(en).map((heading) => heading.text.toLowerCase());
  for (const token of REQUIRED_HEADINGS) {
    assert.ok(zhHeadingText.some((text) => text.includes(token.toLowerCase())), `zh fixture is missing "${token}"`);
    assert.ok(enHeadingText.some((text) => text.includes(token.toLowerCase())), `en fixture is missing "${token}"`);
  }
  assert.deepEqual(findSectionIds(zh), Array.from({ length: 12 }, (_, index) => `SEC-${String(index + 1).padStart(3, '0')}`));
  assert.deepEqual(findSectionIds(zh), findSectionIds(en));
  assert.ok([...parseFrontmatter(zh).body].length >= 2000);
  assert.ok([...parseFrontmatter(en).body].length >= 1500);
});

test('checkSkillStructure is exported as a pure report builder', () => {
  const report = checkSkillStructure({ root: fixture('valid') });
  assert.equal(report.check, 'skill-structure');
  assert.equal(report.ok, true);
  assert.deepEqual(report.violations, []);
});

test('check runs leave the fixture tree unchanged', () => {
  const before = snapshotTree(fixture('valid'));
  runCheck(SCRIPT, fixture('valid'));
  const after = snapshotTree(fixture('valid'));
  assertSnapshotsEqual(after, before, 'skills/valid fixture');
});

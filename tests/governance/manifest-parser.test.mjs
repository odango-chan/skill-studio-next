import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import { REPO_ROOT, runCheck } from './helpers.mjs';

import { ManifestParseError, parseManifest } from '../../scripts/governance/check-bilingual.mjs';

test('parseManifest returns { scalars, pairs } for the valid fixture manifest', () => {
  const text = fs.readFileSync(path.join(REPO_ROOT, 'tests', 'governance', 'fixtures', 'bilingual', 'valid', 'docs', 'i18n', 'manifest.yaml'), 'utf8');
  const parsed = parseManifest(text);
  assert.deepEqual(parsed.scalars, { schema_version: '1', authority_locale: 'zh-CN' });
  assert.equal(parsed.pairs.length, 1);
  assert.deepEqual(parsed.pairs[0], {
    doc_id: 'FIX-EXAMPLE',
    kind: 'doc',
    zh: 'docs/example.md',
    en: 'docs/example.en.md',
    status: 'complete',
  });
});

test('parseManifest parses the real repository manifest', () => {
  const manifestPath = path.join(REPO_ROOT, 'docs', 'i18n', 'manifest.yaml');
  const parsed = parseManifest(fs.readFileSync(manifestPath, 'utf8'));
  assert.equal(parsed.scalars.schema_version, '1');
  assert.equal(parsed.scalars.authority_locale, 'zh-CN');
  assert.ok(parsed.pairs.length >= 6, `expected at least 6 manifest pairs, got ${parsed.pairs.length}`);
  for (const pair of parsed.pairs) {
    for (const key of ['doc_id', 'kind', 'zh', 'en', 'status']) {
      assert.equal(typeof pair[key], 'string');
      assert.ok(pair[key].length > 0);
    }
    assert.ok(['doc', 'skill'].includes(pair.kind));
    assert.ok(['complete', 'skeleton'].includes(pair.status));
  }
});

test('parseManifest rejects tab indentation', () => {
  assert.throws(() => parseManifest('schema_version: 1\npairs:\n\t- doc_id: X\n'), ManifestParseError);
});

test('parseManifest rejects a missing pairs block', () => {
  assert.throws(() => parseManifest('schema_version: 1\nauthority_locale: zh-CN\n'), /missing required "pairs:"/);
});

test('parseManifest rejects nested mappings that are not the pairs list', () => {
  assert.throws(() => parseManifest('schema_version: 1\nmetadata:\n  nested: value\n'), /nested mapping/);
});

test('parseManifest rejects a malformed pair item', () => {
  assert.throws(() => parseManifest('pairs:\n  - just-a-string\n'), /expected "- key: value"/);
});

test('parseManifest rejects duplicate keys inside one pair', () => {
  assert.throws(
    () => parseManifest('pairs:\n  - doc_id: A\n    doc_id: B\n'),
    /duplicate key "doc_id" in pair item/,
  );
});

test('parseManifest rejects an indented continuation before any pair item', () => {
  assert.throws(() => parseManifest('pairs:\n    kind: doc\n'), /before any pair item/);
});

test('BIL-000 is reported through the CLI for an unparseable manifest', () => {
  const run = runCheck('check-bilingual.mjs', path.join(REPO_ROOT, 'tests', 'governance', 'fixtures', 'bilingual', 'invalid-manifest'));
  assert.equal(run.status, 1);
  assert.deepEqual(run.json.violations.map((violation) => violation.code), ['BIL-000']);
  assert.match(run.json.violations[0].message, /manifest cannot be parsed/);
});

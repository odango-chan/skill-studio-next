import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';

import { extractMarkdownLinks } from '../../scripts/governance/lib.mjs';

const FIXTURE = path.join(import.meta.dirname, 'fixtures', 'link-fences', 'example.md');

test('T23: links inside backtick and tilde fences are ignored', async () => {
  const { readFile } = await import('node:fs/promises');
  const text = await readFile(FIXTURE, 'utf8');
  const links = extractMarkdownLinks(text);
  const targets = links.map((link) => link.raw);
  assert.ok(!targets.includes('../evidence/example.md'), 'backtick-fence placeholder must be ignored');
  assert.ok(!targets.includes('missing-target.md'), 'tilde-fence placeholder must be ignored');
  assert.deepEqual(targets, ['../notes/real.md'], 'only the real link outside fences is extracted');
});

test('T23: extraction still works without any fence', () => {
  const links = extractMarkdownLinks('[a](one.md) and [b](two.md)\nnext line');
  assert.deepEqual(
    links.map((link) => ({ line: link.line, raw: link.raw })),
    [
      { line: 1, raw: 'one.md' },
      { line: 1, raw: 'two.md' },
    ],
  );
});

test('T23: unclosed fence suppresses following lines (fail-safe, no probe link)', () => {
  const links = extractMarkdownLinks('```text\n[probe](missing.md)\n');
  assert.deepEqual(links, []);
});

test('T23: a closing fence re-enables scanning for later real links', () => {
  const links = extractMarkdownLinks('```text\n[probe](missing.md)\n```\n[real](ok.md)\n');
  assert.deepEqual(
    links.map((link) => ({ line: link.line, raw: link.raw })),
    [{ line: 4, raw: 'ok.md' }],
  );
});

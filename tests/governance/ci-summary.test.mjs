// ci-summary.test.mjs — P2-04 regression: the report-only CI helper must write
// $GITHUB_STEP_SUMMARY on the failure path too, under the exact shell flags
// GitHub uses for `shell: bash` steps:
//   bash --noprofile --norc -e -o pipefail
//
// Before the fix, `node ... | tee file` aborted the step as soon as a check
// exited nonzero (set -e + pipefail), so the Step Summary was never written.
// These tests run the helper through that same shell invocation with real
// (intentionally) failing and passing governance checkers.
//
// The tests write only to `fs.mkdtempSync(os.tmpdir())`; nothing under the
// repository is created or modified.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const TESTS_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(TESTS_DIR, '..', '..');
const HELPER = 'scripts/governance/ci-step.sh';
const AGENT_ENTRY_CHECK = 'scripts/governance/check-agent-entry.mjs';

// The helper is a POSIX bash script and uses $GITHUB_STEP_SUMMARY semantics.
const SKIP = process.platform === 'win32' ? 'requires POSIX bash' : false;

const FAILING_ROOT = 'tests/governance/fixtures/agent-entry/too-long';
const PASSING_ROOT = 'tests/governance/fixtures/agent-entry/valid';
const MISSING_ROOT = 'tests/governance/fixtures/agent-entry/does-not-exist';

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ci-summary-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** Run the helper exactly like a GitHub `shell: bash` step would. */
function runCiStep(summaryPath, args) {
  const result = spawnSync(
    'bash',
    ['--noprofile', '--norc', '-e', '-o', 'pipefail', HELPER, ...args],
    {
      cwd: REPO_ROOT,
      encoding: 'utf8',
      env: { ...process.env, GITHUB_STEP_SUMMARY: summaryPath },
    },
  );
  if (result.error) throw result.error;
  return {
    status: result.status,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
  };
}

function readSummary(summaryPath) {
  assert.ok(fs.existsSync(summaryPath), `expected the helper to create ${summaryPath}`);
  return fs.readFileSync(summaryPath, 'utf8');
}

const agentEntryArgs = (root) => [
  '--title',
  'check-agent-entry.mjs',
  '--label',
  'Agent entry check (report-only)',
  '--format',
  'json',
  '--tail-lines',
  '40',
  '--',
  process.execPath,
  AGENT_ENTRY_CHECK,
  '--root',
  root,
  '--json',
];

test('FAIL: summary is still written with FAIL, the raw exit code and diagnostics', { skip: SKIP }, (t) => {
  const summaryPath = path.join(tempDir(t), 'summary.md');
  const run = runCiStep(summaryPath, agentEntryArgs(FAILING_ROOT));

  // The real checker exits 1 on this fixture (ACT-001: 101 lines > 100 max).
  assert.equal(run.status, 1);

  const summary = readSummary(summaryPath);
  assert.match(summary, /\*\*Result: FAIL\*\* \(exit code `1`\)/);
  assert.match(summary, /#### Diagnostics/, 'failure summary must include diagnostics');
  assert.match(summary, /stderr:/);
  // The failing output tail must carry the real violation, not a placeholder.
  assert.match(summary, /"check": "agent-entry"/);
  assert.match(summary, /ACT-001/);
  assert.match(summary, /line count 101 exceeds maximum 100/);
  // It must not be misreported as PASS.
  assert.doesNotMatch(summary, /Result: PASS/);
});

test('PASS: summary keeps the original JSON output and exit code 0', { skip: SKIP }, (t) => {
  const summaryPath = path.join(tempDir(t), 'summary.md');
  const run = runCiStep(summaryPath, agentEntryArgs(PASSING_ROOT));

  assert.equal(run.status, 0);

  const summary = readSummary(summaryPath);
  assert.match(summary, /\*\*Result: PASS\*\* \(exit code `0`\)/);
  assert.match(summary, /#### Output/);
  assert.match(summary, /```json/, 'PASS summary must preserve the JSON fence');
  assert.match(summary, /"check": "agent-entry"/);
  assert.match(summary, /"ok": true/);
});

test('usage/internal error (exit 2) is not swallowed and still summarized', { skip: SKIP }, (t) => {
  const summaryPath = path.join(tempDir(t), 'summary.md');
  const run = runCiStep(summaryPath, agentEntryArgs(MISSING_ROOT));

  // The checker itself reports usage/IO errors with exit code 2; the helper
  // must propagate that status rather than collapsing it to 0 or 1.
  assert.equal(run.status, 2);
  assert.match(run.stderr, /ENOENT/);

  const summary = readSummary(summaryPath);
  assert.match(summary, /\*\*Result: FAIL\*\* \(exit code `2`\)/);
  assert.match(summary, /ENOENT/);
});

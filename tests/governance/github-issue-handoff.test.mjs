import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const skillDir = path.join(root, '.agents/skills/github-issue-handoff');
const read = (relativePath) => fs.readFileSync(path.join(skillDir, relativePath), 'utf8');

const zh = read('SKILL.md');
const en = read('SKILL.en.md');

test('Issue handoff Skill has a complete matching bilingual structure', () => {
  assert.match(zh, /^name: github-issue-handoff$/m);
  assert.match(en, /^name: github-issue-handoff$/m);
  assert.match(zh, /^maturity: complete$/m);
  assert.match(en, /^maturity: complete$/m);
  const sectionIds = (source) => [...source.matchAll(/<!-- section-id: (SEC-\d{3}) -->/g)].map((match) => match[1]);
  assert.deepEqual(sectionIds(en), sectionIds(zh));
  assert.deepEqual(sectionIds(zh), Array.from({ length: 10 }, (_, index) => `SEC-${String(index + 1).padStart(3, '0')}`));
});

test('remote Issue writes require explicit authorization', () => {
  assert.match(zh, /只有用户明确授权创建 Issue 后才调用 GitHub 写操作/);
  assert.match(zh, /创建 Issue 的授权不自动包含编辑/);
  assert.match(en, /only after the user explicitly authorizes Issue creation/i);
  assert.match(en, /does not automatically authorize editing/i);
});

test('Issue contract is self-contained and separates facts from hypotheses', () => {
  assert.match(zh, /CONFIRMED、HYPOTHESIS 或 OPEN_QUESTION/);
  assert.match(zh, /必要约束必须经授权提炼并写入 Issue/);
  const template = fs.readFileSync(path.join(skillDir, 'references/issue-contract-template.md'), 'utf8');
  for (const heading of [
    'Context / Problem',
    'Engineering Baseline',
    'Goal',
    'Findings and Open Questions',
    'Scope',
    'Constraints and Invariants',
    'Dependencies and Sequencing',
    'Acceptance Matrix',
    'Verification Requirements',
    'Authorization and GitHub Boundaries',
    'Final Report Format',
    'Recovery',
  ]) {
    assert.ok(template.includes(heading), `missing Issue contract section: ${heading}`);
  }
});

test('handoff prompt is short and requires a full Issue read and live baseline refresh', () => {
  const prompt = fs.readFileSync(path.join(skillDir, 'references/handoff-prompt-template.md'), 'utf8');
  assert.match(prompt, /完整读取 Issue 正文/);
  assert.match(prompt, /重新核对仓库/);
  assert.match(prompt, /不得发送只有 Issue 链接的提示词/);
  assert.match(en, /Do not copy the entire Issue into the prompt/i);
});

test('recovery protocol re-reads live Issue, PR, branch, commits, diff and CI', () => {
  const recovery = fs.readFileSync(path.join(skillDir, 'references/recovery-protocol.md'), 'utf8');
  for (const token of ['完整 Issue 正文', '关联的 PR', '目标分支最新远端 Head', 'main/base', 'Diff', 'Checks / CI']) {
    assert.ok(recovery.includes(token), `missing recovery source: ${token}`);
  }
  for (const status of ['IMPLEMENTED', 'VERIFIED', 'BLOCKED', 'FAILED', 'NOT_RUN', 'PENDING_REVIEW']) {
    assert.ok(recovery.includes(status), `missing recovery status: ${status}`);
  }
});

test('acceptance report requires real evidence and explicit unverified states', () => {
  const report = fs.readFileSync(path.join(skillDir, 'references/acceptance-report-template.md'), 'utf8');
  for (const token of ['Base SHA', 'Current Head', 'Changed paths', 'Exit code', 'CI', 'PASS', 'FAIL', 'BLOCKED', 'NOT_RUN', 'PENDING_REVIEW', 'Residual risks and unverified items']) {
    assert.ok(report.includes(token), `missing acceptance report field: ${token}`);
  }
});

test('Skill is routed and registered in the bilingual catalog', () => {
  const agents = fs.readFileSync(path.join(root, 'AGENTS.md'), 'utf8');
  const catalog = fs.readFileSync(path.join(root, 'docs/governance/skills.md'), 'utf8');
  const manifest = fs.readFileSync(path.join(root, 'docs/i18n/manifest.yaml'), 'utf8');
  assert.match(agents, /\.agents\/skills\/github-issue-handoff\//);
  assert.match(catalog, /\| `github-issue-handoff` \| complete \|/);
  assert.match(manifest, /doc_id: SKILL-GITHUB-ISSUE-HANDOFF/);
});

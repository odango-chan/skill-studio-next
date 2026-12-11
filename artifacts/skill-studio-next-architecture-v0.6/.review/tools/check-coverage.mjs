// Verify that every backticked candidate id cited by 03-arch-d-coverage.md exists
// in the figure JSON it is attributed to. Tokens that are not ids of any figure
// are treated as plain names (ca-mode, dsh-studio, ...) and skipped.
// Usage: node .review/tools/check-coverage.mjs
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(process.argv[2] ?? 'artifacts/skill-studio-next-architecture-v0.6');
const slugs = {
  1: '01-overall-product-architecture',
  2: '02-a-vscode-extensions',
  3: '03-b-dsh-cordis-plugins',
  4: '04-c-vscode-dsh-integration',
  5: '05-install-and-deployment',
  6: '06-engineering-and-code-organization',
};

const ids = {};
const nameText = {};
for (const [n, slug] of Object.entries(slugs)) {
  const d = JSON.parse(fs.readFileSync(path.join(root, `${slug}.json`), 'utf8'));
  const set = new Set();
  for (const c of d.components ?? []) set.add(c.id);
  for (const node of d.nodes ?? []) set.add(node.id);
  for (const k of d.connections ?? []) set.add(k.id);
  ids[n] = set;
  nameText[n] = JSON.stringify(d, null, 0);
}
const globalIds = new Set(Object.values(ids).flatMap((s) => [...s]));

const md = fs.readFileSync(path.join(root, '03-arch-d-coverage.md'), 'utf8');
const lines = md.split('\n');
let failures = 0;
let checkedRows = 0;
let checkedTokens = 0;

for (const line of lines) {
  const cells = line.split('|').map((x) => x.trim());
  if (cells.length < 6) continue;
  if (!/^ARCH-D-\d{2}$/.test(cells[1])) continue;
  if (!/^图 \d$/.test(cells[2])) continue;
  const fig = cells[2].match(/\d/)[0];
  const mark = cells[3];
  if (!['●', '○', '—'].includes(mark)) continue;
  checkedRows += 1;
  const evidence = cells.slice(4).join('|');
  if (mark !== '—' && evidence.length === 0) {
    failures += 1;
    console.log(`FAIL ${cells[1]} ${cells[2]}: empty evidence`);
    continue;
  }
  for (const m of evidence.matchAll(/`([^`]+)`/g)) {
    const token = m[1];
    if (!globalIds.has(token)) continue;
    checkedTokens += 1;
    if (!ids[fig].has(token)) {
      failures += 1;
      console.log(`FAIL ${cells[1]} ${cells[2]}: id "${token}" is not in figure ${fig}`);
    }
  }
  if (mark === '●') {
    const hasFigureId = [...evidence.matchAll(/`([^`]+)`/g)].some((m) => ids[fig].has(m[1]));
    if (!hasFigureId) {
      failures += 1;
      console.log(`FAIL ${cells[1]} ${cells[2]}: ● has no citable figure id`);
    }
  }
}

// Matrix table cell count sanity: every ADR row must have six marks.
const matrixRows = lines.filter((l) => /^\| ARCH-D-\d{2} \| [●○—] \|/.test(l));
if (matrixRows.length !== 16) {
  failures += 1;
  console.log(`FAIL matrix rows: expected 16, found ${matrixRows.length}`);
}
for (const row of matrixRows) {
  const cells = row.split('|').map((x) => x.trim());
  const marks = cells.slice(2, 8);
  if (marks.length !== 6 || marks.some((m) => !['●', '○', '—'].includes(m))) {
    failures += 1;
    console.log(`FAIL matrix row malformed: ${row.slice(0, 40)}`);
  }
}

console.log(
  JSON.stringify(
    { ok: failures === 0, rows: checkedRows, matrixRows: matrixRows.length, idChecks: checkedTokens, failures },
    null,
    2,
  ),
);
process.exit(failures === 0 ? 0 : 1);

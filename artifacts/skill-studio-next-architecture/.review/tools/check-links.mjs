// Link checker for the architecture deliverable, run against a REAL extracted copy.
// Checks index.html / README.md / six figure HTMLs for relative references that must resolve.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';

const root = path.resolve(process.argv[2] ?? '.');
const figures = [
  '01-overall-product-architecture',
  '02-a-vscode-studio',
  '03-b-dsh-studio',
  '04-vscode-dsh-integration',
  '05-release-and-deployment',
  '06-engineering-and-code-organization',
];

function exactExists(rel, wantDirectory = false) {
  // Verify each path segment with exact-case directory listings (Windows FS is case-insensitive).
  let dir = root;
  const parts = rel.split('/').filter(Boolean);
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    let entries;
    try {
      entries = readdirSync(dir);
    } catch {
      return false;
    }
    if (!entries.includes(part)) return false;
    dir = path.join(dir, part);
    const last = i === parts.length - 1;
    if (last) {
      try {
        return wantDirectory ? statSync(dir).isDirectory() : statSync(dir).isFile();
      } catch { return false; }
    }
  }
  return false;
}

const refs = [];
function addRefs(file, html) {
  const re = /(?:href|src)\s*=\s*"([^"]+)"/g;
  let m;
  while ((m = re.exec(html)) !== null) refs.push({ file, target: m[1] });
}
function addMarkdownRefs(file, md) {
  const re = /\[[^\]]*\]\(([^)]+)\)/g;
  let m;
  while ((m = re.exec(md)) !== null) refs.push({ file, target: m[1] });
}

addRefs('index.html', readFileSync(path.join(root, 'index.html'), 'utf8'));
addMarkdownRefs('README.md', readFileSync(path.join(root, 'README.md'), 'utf8'));
addMarkdownRefs('REMEDIATION-REPORT.md', readFileSync(path.join(root, 'REMEDIATION-REPORT.md'), 'utf8'));
for (const slug of figures) addRefs(`${slug}.html`, readFileSync(path.join(root, `${slug}.html`), 'utf8'));

const problems = [];
let checked = 0;
for (const { file, target } of refs) {
  if (/^(#|https?:|mailto:|data:|javascript:)/.test(target)) continue;
  const clean = target.split('#')[0].split('?')[0];
  if (!clean) continue;
  checked++;
  const rel = clean.replace(/^\.\//, '');
  if (rel.startsWith('/')) {
    problems.push({ file, target, reason: 'absolute-path' });
    continue;
  }
  if (!exactExists(rel, rel.endsWith('/'))) {
    problems.push({ file, target, reason: 'missing-or-wrong-case' });
  }
}
// extra: no non-ASCII file names left in the delivered tree (primary assets).
const nonAscii = [];
(function walk(dir, prefix = '') {
  for (const name of readdirSync(dir)) {
    if (name === '.git') continue;
    const full = path.join(dir, name);
    const rel = prefix ? `${prefix}/${name}` : name;
    if (/[^\x00-\x7F]/.test(name)) nonAscii.push(rel);
    if (statSync(full).isDirectory()) walk(full, rel);
  }
})(root);

// required files present
const required = [
  'index.html', 'README.md', 'REMEDIATION-REPORT.md', '00-design-spec.md',
  'sources/issue-1.md', 'sources/skill-studio-next-README.md', 'sources/README.md',
  'evidence/MANIFEST.json', '.gitattributes',
];
for (const slug of figures) {
  for (const ext of ['html', 'png', 'svg', 'json', 'delivery.json']) required.push(`${slug}.${ext}`);
  for (const kind of ['validate', 'check', 'browser-check', 'finalize', 'finalize-summary']) required.push(`evidence/${slug}.${kind}.json`);
}
const missingRequired = required.filter((rel) => !exactExists(rel));

console.log(JSON.stringify({
  root,
  refsTotal: refs.length,
  refsChecked: checked,
  problems,
  nonAsciiNames: nonAscii,
  missingRequired,
  ok: problems.length === 0 && nonAscii.length === 0 && missingRequired.length === 0,
}, null, 2));

// Verify every local relative reference in the v0.6 delivery tree.
// Usage: node .review/tools/check-links.mjs [root-dir]
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(process.argv[2] ?? 'artifacts/skill-studio-next-architecture-v0.6');
const decode = (u) => decodeURIComponent(u);
let failures = 0;

function walk(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === '.git') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full));
    else out.push(full);
  }
  return out;
}

const files = walk(root);

function refsOf(text, file) {
  const refs = [];
  if (file.endsWith('.html')) {
    for (const m of text.matchAll(/(?:href|src)="([^"#]+)"/g)) refs.push(m[1]);
  }
  if (file.endsWith('.md')) {
    for (const m of text.matchAll(/\]\(([^)\s#]+)(?:#[^)]*)?\)/g)) refs.push(m[1]);
  }
  return refs.filter((u) => !/^https?:/i.test(u) && !u.startsWith('#') && !u.startsWith('mailto:'));
}

for (const file of files) {
  const rel = path.relative(root, file).split(path.sep).join('/');
  if (!/\.(html|md)$/i.test(rel)) continue;
  const text = fs.readFileSync(file, 'utf8');
  const refs = refsOf(text, file);
  const missing = [];
  for (const ref of refs) {
    const target = path.resolve(path.dirname(file), decode(ref));
    if (!fs.existsSync(target)) missing.push(ref);
  }
  if (missing.length) failures += 1;
  console.log(`${rel}: ${refs.length} refs, missing: ${missing.length ? missing.join(', ') : 'none'}`);
}

// Absolute-path and non-ASCII filename checks.
const absolute = [];
const nonAscii = [];
for (const file of files) {
  const rel = path.relative(root, file).split(path.sep).join('/');
  if (/[\u0080-\uffff]/.test(rel)) nonAscii.push(rel);
  if (!/\.(html|md)$/i.test(rel)) continue;
  const text = fs.readFileSync(file, 'utf8');
  for (const m of text.matchAll(/(?:href|src)="([^"#]+)"/g)) {
    if (/^[A-Za-z]:[\\/]/.test(m[1]) || m[1].startsWith('file:')) absolute.push(`${rel} -> ${m[1]}`);
  }
}
if (absolute.length) failures += 1;
if (nonAscii.length) failures += 1;
console.log(`absolute-path refs: ${absolute.length ? absolute.join('; ') : 'none'}`);
console.log(`non-ASCII filenames: ${nonAscii.length ? nonAscii.join(', ') : 'none'}`);
console.log(failures === 0 ? 'RESULT: PASS' : `RESULT: FAIL (${failures})`);
process.exit(failures === 0 ? 0 : 1);

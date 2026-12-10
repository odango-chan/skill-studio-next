import fs from 'node:fs';
import path from 'node:path';

const dir = 'artifacts/skill-studio-next-architecture';
const decode = (u) => decodeURIComponent(u);

function check(file, pattern) {
  const text = fs.readFileSync(path.join(dir, file), 'utf8');
  const refs = [...text.matchAll(pattern)].map((m) => m[1]).filter((u) => !/^https?:/.test(u) && !u.startsWith('#'));
  const missing = refs.filter((r) => !fs.existsSync(path.join(dir, decode(r))));
  console.log(`${file}: ${refs.length} refs, missing: ${missing.length ? missing.join(', ') : 'none'}`);
}

check('index.html', /(?:href|src)="([^"#]+)"/g);
check('README.md', /\]\(([^)#]+)\)/g);

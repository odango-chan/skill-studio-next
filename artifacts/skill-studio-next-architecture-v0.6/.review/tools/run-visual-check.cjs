// Capture real-browser visual-check screenshots for each figure.
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');

const root = process.cwd();
const base = path.join(root, 'artifacts/skill-studio-next-architecture-v0.6');
const archify =
  process.env.ARCHIFY_BIN ||
  path.join(os.homedir(), '.dsh/profiles/desktop/node_modules/@tt-a1i/archify-dsh/skills/archify/bin/archify.mjs');
const slugs = [
  '01-overall-product-architecture',
  '02-a-vscode-extensions',
  '03-b-dsh-cordis-plugins',
  '04-c-vscode-dsh-integration',
  '05-install-and-deployment',
  '06-engineering-and-code-organization',
];

for (const slug of slugs) {
  const html = path.join(base, `${slug}.html`);
  const outDir = path.join(base, 'evidence', 'visual', slug);
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });
  const stdout = execFileSync(process.execPath, [archify, 'visual-check', html, '--require-provenance', '--json', '--out-dir', outDir], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  fs.writeFileSync(path.join(base, 'evidence', 'visual', `${slug}.visual-check.json`), stdout, 'utf8');
  const receipt = JSON.parse(stdout);
  const shot = (receipt.captures || []).screenshots || [];
  console.log(JSON.stringify({ slug, ok: receipt.ok, status: receipt.status, captures: shot.length }));
}
console.log('visual-check done');

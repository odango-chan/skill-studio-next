// Produce the final evidence set for the v0.6 architecture delivery.
// Runs on macOS/Linux or Windows: the Archify CLI path is resolved from the
// DSH profile install (env override: ARCHIFY_BIN).
// Usage: node artifacts/skill-studio-next-architecture-v0.6/.review/tools/run-evidence.cjs
const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const root = process.cwd();
const base = path.join(root, 'artifacts/skill-studio-next-architecture-v0.6');
const archify =
  process.env.ARCHIFY_BIN ||
  path.join(os.homedir(), '.dsh/profiles/desktop/node_modules/@tt-a1i/archify-dsh/skills/archify/bin/archify.mjs');
const figures = [
  ['01-overall-product-architecture', 'architecture'],
  ['02-a-vscode-extensions', 'architecture'],
  ['03-b-dsh-cordis-plugins', 'architecture'],
  ['04-c-vscode-dsh-integration', 'architecture'],
  ['05-install-and-deployment', 'architecture'],
  ['06-engineering-and-code-organization', 'tree'],
];

const dir = (...p) => {
  const d = path.join(base, ...p);
  fs.mkdirSync(d, { recursive: true });
  return d;
};
const run = (args) =>
  execFileSync(process.execPath, [archify, ...args], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const write = (p, text) => {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, text, 'utf8');
};

// Every rerun owns fresh browser evidence directories: an existing receipt bound to older bytes must not be reused.
const finalDir = dir('evidence', 'final');
fs.rmSync(finalDir, { recursive: true, force: true });
fs.mkdirSync(finalDir, { recursive: true });
const bcheckRoot = dir('evidence', 'browser-check');
fs.rmSync(bcheckRoot, { recursive: true, force: true });
fs.mkdirSync(bcheckRoot, { recursive: true });

const out = { generatedAt: new Date().toISOString(), archify, figures: [] };

for (const [slug, type] of figures) {
  const json = path.join(base, `${slug}.json`);
  const html = path.join(base, `${slug}.html`);
  const before = fs.existsSync(html) ? sha(html) : null;
  const record = { slug, type, htmlBefore: before };

  record.finalize = JSON.parse(
    run(['finalize', type, json, html, '--quality', 'showcase', '--json', '--out-dir', finalDir]),
  );
  write(path.join(base, 'evidence', `${slug}.finalize.stdout.json`), JSON.stringify(record.finalize, null, 2) + '\n');

  record.deliver = JSON.parse(run(['deliver', type, json, html, '--quality', 'showcase', '--json']));
  write(path.join(base, 'evidence', `${slug}.deliver.json`), JSON.stringify(record.deliver, null, 2) + '\n');

  record.validate = JSON.parse(run(['validate', type, json, '--quality', 'showcase', '--json']));
  write(path.join(base, 'evidence', `${slug}.validate.json`), JSON.stringify(record.validate, null, 2) + '\n');

  record.check = JSON.parse(run(['check', html, '--require-provenance', '--json']));
  write(path.join(base, 'evidence', `${slug}.check.json`), JSON.stringify(record.check, null, 2) + '\n');

  record.browserCheck = JSON.parse(
    run(['browser-check', html, '--json', '--require-provenance', '--out-dir', path.join(bcheckRoot, slug)]),
  );
  write(path.join(base, 'evidence', `${slug}.browser-check.json`), JSON.stringify(record.browserCheck, null, 2) + '\n');

  record.htmlSha = sha(html);
  record.jsonSha = sha(json);
  record.htmlBytes = fs.statSync(html).size;
  record.jsonBytes = fs.statSync(json).size;
  record.htmlStable = record.htmlBefore === record.htmlSha;
  record.deliveryArtifactSha = record.deliver?.artifact?.sha256;
  record.checkProvenance = record.check?.provenance;
  record.checkOk = record.check?.ok;
  record.validateOk = record.validate?.ok;
  record.browserOk = record.browserCheck?.ok;
  record.finalizeStatus = record.finalize?.status;
  record.deliverOk = record.deliver?.ok;
  out.figures.push(record);
  console.log(
    JSON.stringify({
      slug,
      finalize: record.finalizeStatus,
      deliver: record.deliverOk,
      validate: record.validateOk,
      check: record.checkOk,
      browser: record.browserOk,
      htmlStable: record.htmlStable,
      htmlSha: record.htmlSha.slice(0, 12),
    }),
  );
}

write(path.join(base, 'evidence', 'RUN-RESULTS.json'), JSON.stringify(out, null, 2) + '\n');
console.log('done');

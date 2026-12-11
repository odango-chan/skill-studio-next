// Generate MANIFEST.json, SHA256SUMS.txt and index.html for the v0.6 delivery.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const root = process.cwd();
const base = path.join(root, 'artifacts/skill-studio-next-architecture-v0.6');
const rel = (p) => path.relative(root, p).split(path.sep).join('/');
const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const bytes = (f) => fs.statSync(f).size;

function pngSize(f) {
  const b = fs.readFileSync(f);
  return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
}
function svgViewBox(f) {
  const t = fs.readFileSync(f, 'utf8');
  const m = t.match(/viewBox="([^"]+)"/);
  return m ? m[1] : null;
}

const figures = [
  ['01-overall-product-architecture', '图 1 · SKILL Studio Next 总体产品架构', 'SKILL Studio Next 由哪些职责层组成，如何安装、运行与协作？', 'architecture'],
  ['02-a-vscode-extensions', '图 2 · A · VS Code Extensions', 'A 侧有哪些独立 VS Code Extension，彼此是什么关系？', 'architecture'],
  ['03-b-dsh-cordis-plugins', '图 3 · B · DSH Cordis Plugins', 'B 侧有哪些独立 DSH Cordis Plugin，ca-mode 内部是什么结构？', 'architecture'],
  ['04-c-vscode-dsh-integration', '图 4 · C · VS Code / DSH 集成', 'C 如何在 VS Code 与 DSH 两个宿主之间完成四类跨宿主协作？', 'architecture'],
  ['05-install-and-deployment', '图 5 · 安装与部署架构', '从安装 Extension Pack 到显示真实 DSH Chat 的完整链路是什么？', 'architecture'],
  ['06-engineering-and-code-organization', '图 6 · 工程架构与代码组织', 'Monorepo 的目录边界如何支撑 A / B / C 独立开发与发布？', 'tree'],
];

const manifest = {
  schemaVersion: 1,
  generatedAt: new Date().toISOString(),
  archifyVersion: '3.2.0',
  qualityProfile: 'showcase',
  note: 'sha256 covers the exact committed bytes; PNG/SVG were exported from the same final HTML via the Viewer export menu (Chrome DevTools Protocol), not redrawn.',
  figures: [],
  docs: [],
  evidenceDir: 'artifacts/skill-studio-next-architecture-v0.6/evidence',
};

for (const [slug, title, question, type] of figures) {
  const files = {
    candidate: path.join(base, `${slug}.json`),
    html: path.join(base, `${slug}.html`),
    png: path.join(base, `${slug}.png`),
    svg: path.join(base, `${slug}.svg`),
  };
  const entry = { slug, type, title, question };
  for (const [kind, file] of Object.entries(files)) {
    entry[kind] = { path: rel(file), sha256: sha(file), bytes: bytes(file) };
  }
  entry.png.width = pngSize(files.png).width;
  entry.png.height = pngSize(files.png).height;
  entry.svg.viewBox = svgViewBox(files.svg);
  manifest.figures.push(entry);
}

const cards = figures.map(([slug, title, question]) => {
  const e = manifest.figures.find((x) => x.slug === slug);
  const num = slug.slice(0, 2);
  return `      <article class="card">
        <a class="thumb" href="${slug}.html"><img src="${slug}.png" alt="${title}" loading="lazy" /></a>
        <div class="card-body">
          <h3><span class="num">${num}</span>${title.replace(/^图 \d · /, '')}</h3>
          <p class="q">${question}</p>
          <div class="links">
            <a href="${slug}.html">交互 HTML</a>
            <a href="${slug}.png">PNG ${e.png.width}×${e.png.height}</a>
            <a href="${slug}.svg">SVG</a>
            <a href="${slug}.json">JSON</a>
          </div>
        </div>
      </article>`;
}).join('\n');

const html = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>SKILL Studio Next · v0.6 架构图集</title>
<style>
  :root {
    --bg: #f4f9f6; --panel: #ffffff; --ink: #10231c; --muted: #4b6157;
    --line: #d6e6de; --green: #0f7a5a; --green-soft: #e3f4eb; --green-deep: #0b5c45;
  }
  * { box-sizing: border-box; }
  body { margin: 0; background: var(--bg); color: var(--ink); font-family: "Segoe UI", "Microsoft YaHei", system-ui, sans-serif; }
  header { padding: 40px 28px 24px; max-width: 1240px; margin: 0 auto; }
  .brand { display: flex; align-items: center; gap: 12px; }
  .dot { width: 14px; height: 14px; border-radius: 50%; background: var(--green); box-shadow: 0 0 0 6px var(--green-soft); }
  h1 { font-size: 28px; margin: 0; letter-spacing: .2px; }
  .sub { color: var(--muted); margin: 10px 0 0; font-size: 14px; line-height: 1.7; }
  main { max-width: 1240px; margin: 0 auto; padding: 8px 28px 56px; }
  .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(340px, 1fr)); gap: 20px; margin-top: 22px; }
  .card { background: var(--panel); border: 1px solid var(--line); border-radius: 16px; overflow: hidden; display: flex; flex-direction: column; box-shadow: 0 1px 2px rgba(16,35,28,.04); }
  .thumb { display: block; background: #fff; border-bottom: 1px solid var(--line); }
  .thumb img { display: block; width: 100%; height: auto; }
  .card-body { padding: 16px 18px 18px; }
  .num { display: inline-block; min-width: 26px; padding: 2px 8px; margin-right: 8px; border-radius: 999px; background: var(--green-soft); color: var(--green-deep); font-size: 12px; font-weight: 700; }
  h3 { font-size: 16px; margin: 0 0 8px; line-height: 1.4; }
  .q { color: var(--muted); font-size: 13px; margin: 0 0 14px; line-height: 1.65; min-height: 42px; }
  .links { display: flex; flex-wrap: wrap; gap: 8px; }
  .links a { font-size: 12.5px; text-decoration: none; color: var(--green-deep); background: var(--green-soft); border-radius: 999px; padding: 5px 11px; }
  .links a:hover { background: #d3ecdf; }
  section { margin-top: 40px; }
  h2 { font-size: 18px; margin: 0 0 12px; }
  .panel { background: var(--panel); border: 1px solid var(--line); border-radius: 16px; padding: 20px 22px; }
  .panel ul { margin: 0; padding-left: 20px; color: var(--muted); font-size: 13.5px; line-height: 1.85; }
  .panel a { color: var(--green-deep); }
  footer { max-width: 1240px; margin: 0 auto; padding: 0 28px 48px; color: var(--muted); font-size: 12.5px; }
</style>
</head>
<body>
<header>
  <div class="brand"><span class="dot"></span><h1>SKILL Studio Next · v0.6 架构图集</h1></div>
  <p class="sub">v0.6 目标架构（2026-12-11 设计基线，非实现快照）。六张图的交互 HTML / PNG / SVG 与可编辑 JSON 同目录；自动门禁与真实浏览器检查证据见 <a href="README.md">README</a>、<a href="MANIFEST.json">MANIFEST</a> 与 <a href="evidence/">evidence/</a>。</p>
</header>
<main>
  <div class="grid">
${cards}
  </div>

  <section>
    <h2>阅读顺序与说明</h2>
    <div class="panel">
      <ul>
        <li><a href="README.md">README</a>：每张图回答的问题、跨图一致性、验证记录与待确认项。</li>
        <li><a href="00-design-spec.md">00-design-spec.md</a>：统一编号、术语、颜色与线型语义。</li>
        <li><a href="03-arch-d-coverage.md">03-arch-d-coverage.md</a>：ARCH-D-01～16 覆盖矩阵与逐项指认。</li>
        <li><a href="sources/v0.6-architecture-baseline.md">sources/v0.6-architecture-baseline.md</a>：绘图依据的 v0.6 基线快照。</li>
        <li><a href="MANIFEST.json">MANIFEST.json</a> / <a href="SHA256SUMS.txt">SHA256SUMS.txt</a>：逐字节复核。</li>
      </ul>
    </div>
  </section>

  <section>
    <h2>复核与证据</h2>
    <div class="panel">
      <ul>
        <li>自动门禁：六图均通过 Archify 3.2.0 showcase 的 validate / deliver / check / browser-check；严格 provenance = current，delivery artifact sha256 = 最终 HTML sha256。</li>
        <li>真实浏览器：六图各跑一次 browser-check（多视口、明暗主题）与 visual-check（1440×900 / 2048×1320 浅色截图，另含深色），回执在 <a href="evidence/">evidence/</a>。</li>
        <li>第一轮复核报告：<a href="REVIEW-1.md">REVIEW-1.md</a>（独立复核）、<a href="REVIEW-2.md">REVIEW-2.md</a>（整合复核）。</li>
        <li>第二轮复核报告（2026-12-11 整改后）：<a href="REVIEW-3.md">REVIEW-3.md</a>（独立复核）、<a href="REVIEW-4.md">REVIEW-4.md</a>（整合复核）。</li>
        <li>历史 v0.5 图集保留在目标仓库 <code>archive/architecture-diagrams-20261211</code> 分支的 <code>artifacts/skill-studio-next-architecture/</code>，本目录不覆盖、不复用为 v0.6 图稿。</li>
      </ul>
    </div>
  </section>
</main>
<footer>SKILL Studio Next · v0.6 架构图集 · 生成于 ${new Date().toISOString().slice(0, 10)} · 依据 2026-12-11 已确认设计基线</footer>
</body>
</html>
`;

fs.writeFileSync(path.join(base, 'index.html'), html, 'utf8');

// Hash every deliverable byte after the index is final; then write the manifest and checksum list.
const shaList = [];
for (const f of manifest.figures) {
  for (const k of ['candidate', 'html', 'png', 'svg']) shaList.push(`${f[k].sha256}  ${f[k].path}`);
}
const docs = ['README.md', '00-design-spec.md', '03-arch-d-coverage.md', 'index.html', 'REVIEW-1.md', 'REVIEW-2.md', 'REVIEW-3.md', 'REVIEW-4.md'].filter((d) => fs.existsSync(path.join(base, d)));
manifest.docs = docs;
for (const d of docs) shaList.push(`${sha(path.join(base, d))}  ${rel(path.join(base, d))}`);

fs.writeFileSync(path.join(base, 'MANIFEST.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf8');
fs.writeFileSync(path.join(base, 'SHA256SUMS.txt'), shaList.sort((a, b) => a.localeCompare(b)).join('\n') + '\n', 'utf8');
console.log(JSON.stringify({ ok: true, figures: manifest.figures.length, shaList: shaList.length, docs }));

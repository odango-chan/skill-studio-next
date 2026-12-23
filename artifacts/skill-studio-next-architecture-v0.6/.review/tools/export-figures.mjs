// Export Archify v0.6 figures to high-resolution PNG and light-theme SVG via Chrome DevTools Protocol.
// Usage: node .review/tools/export-figures.mjs [slug-filter]
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, readdirSync, statSync, renameSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const CHROME =
  process.env.CHROME_PATH ||
  (process.platform === 'darwin'
    ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
    : process.platform === 'win32'
      ? 'C:/Program Files/Google/Chrome/Application/chrome.exe'
      : '/usr/bin/google-chrome');
const PORT = 9334;
const root = process.cwd();
const outDir = path.join(root, 'artifacts/skill-studio-next-architecture-v0.6');
const dlDir = path.join(outDir, '.review', 'downloads');
mkdirSync(dlDir, { recursive: true });
for (const entry of readdirSync(dlDir)) {
  rmSync(path.join(dlDir, entry), { force: true });
}

const allFigures = [
  '01-overall-product-architecture',
  '02-a-vscode-extensions',
  '03-b-dsh-cordis-plugins',
  '04-c-vscode-dsh-integration',
  '05-install-and-deployment',
  '06-engineering-and-code-organization',
];
const only = process.argv[2];
const figures = only ? allFigures.filter((slug) => slug.includes(only)) : allFigures;

const profile = mkdtempSync(path.join(tmpdir(), 'archify-export-'));
const chrome = spawn(CHROME, [
  '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
  '--hide-scrollbars', `--user-data-dir=${profile}`,
  `--remote-debugging-port=${PORT}`, 'about:blank',
], { stdio: 'ignore' });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitVersion() {
  for (let i = 0; i < 100; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${PORT}/json/version`);
      if (res.ok) return await res.json();
    } catch {}
    await sleep(200);
  }
  throw new Error('chrome devtools endpoint did not start');
}

const version = await waitVersion();
const ws = new WebSocket(version.webSocketDebuggerUrl);
await new Promise((resolve, reject) => {
  ws.addEventListener('open', resolve, { once: true });
  ws.addEventListener('error', reject, { once: true });
});

let nextId = 1;
const pending = new Map();
const listeners = new Map();
ws.addEventListener('message', (event) => {
  const msg = JSON.parse(event.data);
  if (msg.id && pending.has(msg.id)) {
    const { resolve, reject } = pending.get(msg.id);
    pending.delete(msg.id);
    if (msg.error) reject(new Error(`${msg.error.message}`));
    else resolve(msg.result);
    return;
  }
  if (msg.method) {
    const key = msg.sessionId ? `${msg.sessionId}:${msg.method}` : msg.method;
    for (const fn of listeners.get(key) ?? []) fn(msg.params);
  }
});

function send(method, params = {}, sessionId) {
  const id = nextId++;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
  });
}

function once(sessionId, method) {
  return new Promise((resolve) => {
    const key = `${sessionId}:${method}`;
    const fn = (params) => {
      const list = listeners.get(key) ?? [];
      listeners.set(key, list.filter((f) => f !== fn));
      resolve(params);
    };
    listeners.set(key, [...(listeners.get(key) ?? []), fn]);
  });
}

function snapshot() {
  return new Set(readdirSync(dlDir).filter((f) => !f.endsWith('.crdownload')));
}

async function waitDownload(before, ext, timeoutMs = 60000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const names = readdirSync(dlDir).filter((f) => !f.endsWith('.crdownload') && f.toLowerCase().endsWith('.' + ext));
    const fresh = names.filter((n) => !before.has(n));
    if (fresh.length) {
      const file = path.join(dlDir, fresh[0]);
      try {
        const s1 = statSync(file).size;
        await sleep(400);
        if (statSync(file).size === s1) return file;
      } catch {
        // raced with Chrome cleanup; keep waiting
      }
    }
    await sleep(250);
  }
  throw new Error('download timed out');
}

const results = [];
try {
  await send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: dlDir, eventsEnabled: true });
  for (const slug of figures) {
    const file = path.join(outDir, `${slug}.html`);
    if (!existsSync(file)) throw new Error(`missing artifact ${file}`);
    const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    await send('Page.enable', {}, sessionId);
    await send('Runtime.enable', {}, sessionId);
    const loaded = once(sessionId, 'Page.loadEventFired');
    await send('Page.navigate', { url: pathToFileURL(file).href }, sessionId);
    await loaded;
    await sleep(1600);
    await send('Runtime.evaluate', {
      expression: "document.documentElement.setAttribute('data-theme','light'); 'ok'",
      returnByValue: true,
    }, sessionId);
    await sleep(500);

    const pngBefore = snapshot();
    await send('Runtime.evaluate', {
      expression: "(async()=>{ try { await Archify.exportMenu.run('png'); return 'ok'; } catch(e) { return 'err:'+(e&&e.message||e); } })()",
      awaitPromise: true,
      returnByValue: true,
    }, sessionId);
    const pngFile = await waitDownload(pngBefore, 'png');
    const pngOut = path.join(outDir, `${slug}.png`);
    rmSync(pngOut, { force: true });
    renameSync(pngFile, pngOut);

    const svgBefore = snapshot();
    await send('Runtime.evaluate', {
      expression: "(async()=>{ try { await Archify.exportMenu.run('svg-light'); return 'ok'; } catch(e) { return 'err:'+(e&&e.message||e); } })()",
      awaitPromise: true,
      returnByValue: true,
    }, sessionId);
    const svgFile = await waitDownload(svgBefore, 'svg');
    const svgOut = path.join(outDir, `${slug}.svg`);
    rmSync(svgOut, { force: true });
    renameSync(svgFile, svgOut);

    results.push({
      slug,
      png: path.basename(pngOut),
      pngBytes: statSync(pngOut).size,
      svg: path.basename(svgOut),
      svgBytes: statSync(svgOut).size,
    });
    await send('Target.closeTarget', { targetId });
    console.log(JSON.stringify(results.at(-1)));
  }
} finally {
  try { ws.close(); } catch {}
  chrome.kill();
  await sleep(800);
  try { rmSync(profile, { recursive: true, force: true }); } catch {}
}
console.log(JSON.stringify({ ok: true, count: results.length }, null, 2));

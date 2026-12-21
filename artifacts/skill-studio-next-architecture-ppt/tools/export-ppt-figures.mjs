// Export the PPT-specialized Archify artifact through the same Viewer export
// path used by the v0.6 delivery: svg-light for the 16:9 vector, PNG for the
// title-bearing figure raster.
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, readdirSync, statSync, renameSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const CHROME =
  process.env.CHROME_PATH ||
  (process.platform === 'win32'
    ? 'C:/Program Files/Google/Chrome/Application/chrome.exe'
    : process.platform === 'darwin'
      ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
      : '/usr/bin/google-chrome');

const root = process.cwd();
const outDir = path.join(root, 'artifacts/skill-studio-next-architecture-ppt');
const sourceDir = path.join(outDir, 'evidence', 'sources');
mkdirSync(sourceDir, { recursive: true });
const slug = '01-overall-product-architecture-ppt';
const html = path.join(outDir, `${slug}.html`);
if (!existsSync(html)) throw new Error(`missing artifact ${html}`);

const downloadDir = path.join(outDir, '.review', 'downloads');
mkdirSync(downloadDir, { recursive: true });
for (const entry of readdirSync(downloadDir)) {
  rmSync(path.join(downloadDir, entry), { force: true });
}

const port = 9336;
const profile = mkdtempSync(path.join(tmpdir(), 'archify-ppt-export-'));
const chrome = spawn(CHROME, [
  '--headless=new',
  '--disable-gpu',
  '--no-first-run',
  '--no-default-browser-check',
  '--hide-scrollbars',
  `--user-data-dir=${profile}`,
  `--remote-debugging-port=${port}`,
  'about:blank',
], { stdio: 'ignore' });

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitVersion() {
  for (let i = 0; i < 100; i += 1) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/version`);
      if (res.ok) return await res.json();
    } catch {
      // Chrome is still starting.
    }
    await sleep(200);
  }
  throw new Error('Chrome DevTools endpoint did not start');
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
    if (msg.error) reject(new Error(msg.error.message));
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
  return new Set(readdirSync(downloadDir).filter((name) => !name.endsWith('.crdownload')));
}

async function waitDownload(before, ext, timeoutMs = 60000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const names = readdirSync(downloadDir)
      .filter((name) => !name.endsWith('.crdownload') && name.toLowerCase().endsWith(`.${ext}`));
    const fresh = names.filter((name) => !before.has(name));
    if (fresh.length) {
      const file = path.join(downloadDir, fresh[0]);
      try {
        const size = statSync(file).size;
        await sleep(400);
        if (statSync(file).size === size) return file;
      } catch {
        // Chrome may still be finalizing the download.
      }
    }
    await sleep(250);
  }
  throw new Error(`download timed out for .${ext}`);
}

const results = [];
try {
  await send('Browser.setDownloadBehavior', {
    behavior: 'allow',
    downloadPath: downloadDir,
    eventsEnabled: true,
  });
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  await send('Page.enable', {}, sessionId);
  await send('Runtime.enable', {}, sessionId);
  const loaded = once(sessionId, 'Page.loadEventFired');
  await send('Page.navigate', { url: pathToFileURL(html).href }, sessionId);
  await loaded;
  await sleep(1600);
  await send('Runtime.evaluate', {
    expression: "document.documentElement.setAttribute('data-theme','light'); 'ok'",
    returnByValue: true,
  }, sessionId);
  await sleep(500);

  for (const [format, ext] of [
    ['svg-light', 'svg'],
    ['png', 'png'],
  ]) {
    const before = snapshot();
    const result = await send('Runtime.evaluate', {
      expression: `(async()=>{ try { await Archify.exportMenu.run('${format}'); return 'ok'; } catch(e) { return 'err:'+(e&&e.message||e); } })()`,
      awaitPromise: true,
      returnByValue: true,
    }, sessionId);
    if (result.result?.value !== 'ok') {
      throw new Error(`Viewer export ${format} failed: ${JSON.stringify(result)}`);
    }
    const file = await waitDownload(before, ext);
    const output =
      format === 'png'
        ? path.join(sourceDir, `${slug}-archify-viewer-figure.png`)
        : path.join(outDir, `${slug}.${ext}`);
    rmSync(output, { force: true });
    renameSync(file, output);
    results.push({
      format,
      output: path.basename(output),
      bytes: statSync(output).size,
    });
  }
  await send('Target.closeTarget', { targetId });
} finally {
  try {
    ws.close();
  } catch {
    // Ignore shutdown races.
  }
  chrome.kill();
  await sleep(800);
  try {
    rmSync(profile, { recursive: true, force: true });
  } catch {
    // Best-effort temporary cleanup.
  }
}

console.log(JSON.stringify({ ok: true, source: path.basename(html), results }, null, 2));

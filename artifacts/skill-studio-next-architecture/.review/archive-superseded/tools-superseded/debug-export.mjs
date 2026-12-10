import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, readdirSync, statSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const PORT = 9334;
const root = process.cwd();
const outDir = path.join(root, 'artifacts/skill-studio-next-architecture');
const dlDir = path.join(outDir, '.review', 'downloads-debug');
mkdirSync(dlDir, { recursive: true });
const profile = mkdtempSync(path.join(tmpdir(), 'archify-debug-'));
const chrome = spawn(CHROME, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--hide-scrollbars', `--user-data-dir=${profile}`, `--remote-debugging-port=${PORT}`, 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let version;
for (let i = 0; i < 100; i++) {
  try { const r = await fetch(`http://127.0.0.1:${PORT}/json/version`); if (r.ok) { version = await r.json(); break; } } catch {}
  await sleep(200);
}
if (!version) throw new Error('no devtools');
const ws = new WebSocket(version.webSocketDebuggerUrl);
await new Promise((res, rej) => { ws.addEventListener('open', res, { once: true }); ws.addEventListener('error', rej, { once: true }); });
let nextId = 1; const pending = new Map();
ws.addEventListener('message', (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result); }
});
const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => { const id = nextId++; pending.set(id, { resolve, reject }); ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) })); });

try {
  await send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: dlDir, eventsEnabled: true });
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  await send('Page.enable', {}, sessionId);
  await send('Runtime.enable', {}, sessionId);
  await send('Page.navigate', { url: pathToFileURL(path.join(outDir, process.argv[2] + '.html')).href }, sessionId);
  await sleep(2500);
  await send('Runtime.evaluate', { expression: "document.documentElement.setAttribute('data-theme','light'); 'ok'", returnByValue: true }, sessionId);
  await sleep(500);
  const evalRes = await send('Runtime.evaluate', {
    expression: "(async()=>{ try { await Archify.exportMenu.run('png'); return 'ok'; } catch(e) { return 'err:'+(e&&e.message||e); } })()",
    awaitPromise: true, returnByValue: true,
  }, sessionId);
  console.log('eval:', JSON.stringify(evalRes));
  const state = await send('Runtime.evaluate', { expression: "JSON.stringify({format:document.documentElement.getAttribute('data-last-export-format'),errorFormat:document.documentElement.getAttribute('data-last-export-error-format'),error:document.documentElement.getAttribute('data-last-export-error')})", returnByValue: true }, sessionId);
  console.log('state:', JSON.stringify(state));
  for (let i = 0; i < 20; i++) {
    console.log('files:', readdirSync(dlDir).map((f) => `${f}:${statSync(path.join(dlDir, f)).size}`).join(', '));
    await sleep(500);
  }
} finally {
  try { ws.close(); } catch {}
  chrome.kill();
  await sleep(500);
  try { rmSync(profile, { recursive: true, force: true }); } catch {}
}

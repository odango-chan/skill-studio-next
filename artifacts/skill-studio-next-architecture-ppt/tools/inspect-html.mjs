// Inspect the delivered HTML in a real browser for reader state, cards, and
// geometry. This is diagnostic evidence, not an Archify acceptance gate.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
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
const html = path.join(
  root,
  'artifacts/skill-studio-next-architecture-ppt/01-overall-product-architecture-ppt.html',
);
const port = 9338;
const profile = mkdtempSync(path.join(tmpdir(), 'archify-ppt-inspect-'));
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

try {
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  await send('Page.enable', {}, sessionId);
  await send('Runtime.enable', {}, sessionId);
  await send('Emulation.setDeviceMetricsOverride', {
    width: 1920,
    height: 1080,
    deviceScaleFactor: 1,
    mobile: false,
  }, sessionId);
  const loaded = once(sessionId, 'Page.loadEventFired');
  await send('Page.navigate', { url: pathToFileURL(html).href }, sessionId);
  await loaded;
  await sleep(900);
  const evaluated = await send('Runtime.evaluate', {
    expression: `(() => {
      const cards = document.querySelector('.cards');
      const header = document.querySelector('.header');
      const svg = document.querySelector('.diagram-container svg');
      const text = [...document.querySelectorAll('.diagram-container svg text')].map((el) => {
        const r = el.getBoundingClientRect();
        return {
          text: el.textContent,
          x: Math.round(r.x * 10) / 10,
          y: Math.round(r.y * 10) / 10,
          width: Math.round(r.width * 10) / 10,
          height: Math.round(r.height * 10) / 10,
          fontSize: getComputedStyle(el).fontSize,
        };
      });
      return {
        title: document.querySelector('.header h1')?.textContent?.trim(),
        subtitle: document.querySelector('.header .subtitle')?.textContent?.trim(),
        htmlDataset: { ...document.documentElement.dataset },
        viewport: { width: innerWidth, height: innerHeight },
        scroll: { width: document.documentElement.scrollWidth, height: document.documentElement.scrollHeight },
        headerRect: header?.getBoundingClientRect().toJSON(),
        cards: cards ? {
          display: getComputedStyle(cards).display,
          visibility: getComputedStyle(cards).visibility,
          hidden: cards.hidden,
          children: cards.children.length,
          text: cards.innerText,
          rect: cards.getBoundingClientRect().toJSON(),
        } : null,
        svg: svg ? {
          viewBox: svg.getAttribute('viewBox'),
          rect: svg.getBoundingClientRect().toJSON(),
          textCount: text.length,
        } : null,
        text,
      };
    })()`,
    returnByValue: true,
  }, sessionId);
  console.log(JSON.stringify(evaluated.result.value, null, 2));
  await send('Target.closeTarget', { targetId });
} finally {
  try {
    ws.close();
  } catch {
    // Ignore shutdown races.
  }
  chrome.kill();
  await sleep(700);
  try {
    rmSync(profile, { recursive: true, force: true });
  } catch {
    // Best-effort temporary cleanup.
  }
}

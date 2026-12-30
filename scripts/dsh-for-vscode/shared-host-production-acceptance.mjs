/**
 * Real Windows VS Code + real DSH acceptance for the production Shared Host.
 *
 * Mode:
 *   - default / SSN_ACCEPTANCE_MODEL != "1": lifecycle-only. No model credential
 *     is required; prompts are used only to make Session logs durable.
 *   - SSN_ACCEPTANCE_MODEL=1: requires the machine's real DSH model config. Adds
 *     concurrent real model responses, tool calls and both-direction file-tool
 *     isolation assertions.
 *
 * The extension host is inspected over its Node inspector port. The real DSH
 * Webview is opened through the extension's own command in every window, and
 * the harness talks to DSH only through each window's real LocalAdapter.
 */

import { spawn, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";

const require = createRequire(import.meta.url);
const {
  detectDshVersion,
  DshHostProcess,
} = require("../../extensions/dsh-for-vscode/dist/src/instance/launcher.js");
const {
  MINIMUM_DSH_VERSION,
} = require("../../extensions/dsh-for-vscode/dist/src/instance/contracts.js");
const {
  dshCompatibility,
} = require("../../extensions/dsh-for-vscode/dist/src/instance/identity.js");
let observedDshVersion = null;

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const extensionPath = path.join(root, "extensions", "dsh-for-vscode");
const extensionId = "odango-chan.skill-studio-dsh";
const modelMode = process.env.SSN_ACCEPTANCE_MODEL === "1";
const mode = modelMode ? "full" : "lifecycle";
const evidencePath =
  process.env.SSN_ACCEPTANCE_EVIDENCE_PATH?.trim() ||
  path.join(root, "artifacts", "shared-host-production-acceptance", `${mode}-evidence.json`);
const acceptanceRoot =
  process.env.SSN_ACCEPTANCE_WORK_DIR?.trim() ||
  fs.mkdtempSync(path.join(os.tmpdir(), "ssn-shared-host-production-"));
const keepTemp = process.env.SSN_ACCEPTANCE_KEEP_TEMP === "1";
const startInspectorPort = Number(process.env.SSN_ACCEPTANCE_INSPECTOR_PORT || 0);
const debugPort = Number(process.env.SSN_ACCEPTANCE_DEBUG_PORT || 0);

const home = os.homedir();
const startedAt = new Date().toISOString();
const steps = [];
const artifacts = {};
let externalHost = null;
let firstVscode = null;
let mainPid = null;
let cleanupStarted = false;

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function redact(text) {
  if (typeof text !== "string") return text;
  return text
    .split(root)
    .join("<repo>")
    .split(extensionPath)
    .join("<extension>")
    .split(acceptanceRoot)
    .join("<acceptance>")
    .split(home)
    .join("<home>")
    .replace(/[A-Za-z]:[\\/][^"'`\s]{20,}/gu, (value) => {
      if (/<acceptance>|<repo>|<home>|SSN-|session-[0-9a-f-]{20,}/u.test(value)) return value;
      return "<absolute-path>";
    });
}

function safe(value) {
  if (typeof value === "string") return redact(value);
  if (Array.isArray(value)) return value.map(safe);
  if (value && typeof value === "object") {
    const out = {};
    for (const [key, child] of Object.entries(value)) {
      if (/token|cookie|secret|credential|authorization|password|apikey/iu.test(key)) {
        out[key] = "<redacted>";
      } else {
        out[key] = safe(child);
      }
    }
    return out;
  }
  return value;
}

function writeEvidence() {
  fs.mkdirSync(path.dirname(evidencePath), { recursive: true });
  const failed = steps.filter((step) => step.required && step.status === "FAIL");
  const blocked = steps.filter((step) => step.required && step.status === "BLOCKED");
  const notRun = steps.filter((step) => step.required && step.status === "NOT_RUN");
  const summary = {
    status:
      failed.length > 0 ? "FAIL" : blocked.length > 0 || notRun.length > 0 ? "PARTIAL" : "PASS",
    passed: steps.filter((step) => step.status === "PASS").length,
    failed: steps.filter((step) => step.status === "FAIL").length,
    blocked: steps.filter((step) => step.status === "BLOCKED").length,
    notRun: steps.filter((step) => step.status === "NOT_RUN").length,
    requiredFailures: failed.length,
    requiredNotRun: notRun.length,
  };
  const evidence = {
    schema: 1,
    at: startedAt,
    finishedAt: new Date().toISOString(),
    mode,
    head: process.env.SSN_ACCEPTANCE_HEAD || null,
    environment: {
      platform: `${process.platform}-${process.arch}`,
      node: process.version,
      vsCodeVersion: process.env.SSN_ACCEPTANCE_VSCODE_VERSION || null,
      dshVersion: observedDshVersion,
      realModelRequested: modelMode,
      realModelRequired: modelMode,
      evidencePath: redact(evidencePath),
      workdir: redact(acceptanceRoot),
    },
    summary,
    steps,
    artifacts: safe(artifacts),
    notRun: steps
      .filter((step) => step.status === "NOT_RUN")
      .map((step) => ({
        id: step.id,
        reason: step.detail?.reason ?? "not run",
      })),
    note: "This file is generated from real child Windows processes. It never records cookies, launch tokens, adapter secrets or panel evidence payloads. A required NOT_RUN makes the run PARTIAL, never PASS.",
  };
  fs.writeFileSync(evidencePath, `${JSON.stringify(evidence, null, 2)}\n`, "utf8");
  return summary;
}

function record(id, name, required, status, detail = undefined) {
  const step = {
    id,
    name,
    required,
    status,
    ...(detail === undefined ? {} : { detail: safe(detail) }),
  };
  steps.push(step);
  const suffix = detail === undefined ? "" : ` ${JSON.stringify(safe(detail)).slice(0, 600)}`;
  console.log(`${status}  ${id}  ${name}${suffix}`);
  return status;
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function waitFor(producer, timeoutMs, label, intervalMs = 400) {
  const deadline = Date.now() + timeoutMs;
  let lastError = null;
  while (Date.now() < deadline) {
    try {
      const value = await producer();
      if (value) return value;
    } catch (error) {
      lastError = error;
    }
    await delay(intervalMs);
  }
  throw new Error(
    `${label} timed out after ${timeoutMs} ms${lastError ? `: ${String(lastError)}` : ""}`,
  );
}

function runPowerShell(script, timeoutMs = 20_000) {
  const result = spawnSync(
    "powershell.exe",
    ["-NoProfile", "-NonInteractive", "-Command", script],
    { encoding: "utf8", windowsHide: true, timeout: timeoutMs, maxBuffer: 8 * 1024 * 1024 },
  );
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(
      `PowerShell failed (${result.status}): ${String(result.stderr).trim().slice(0, 500)}`,
    );
  }
  return String(result.stdout ?? "").trim();
}

function codeProcesses() {
  const raw = runPowerShell(
    `@(Get-CimInstance Win32_Process -Filter "Name='Code.exe'" | Select-Object ProcessId,ParentProcessId,CommandLine) | ConvertTo-Json -Depth 3 -Compress`,
  );
  if (raw === "") return [];
  const parsed = JSON.parse(raw);
  return Array.isArray(parsed) ? parsed : [parsed];
}

function codeProcessesForUserData(userData) {
  const needle = userData.toLowerCase();
  return codeProcesses()
    .filter(
      (entry) =>
        typeof entry.CommandLine === "string" && entry.CommandLine.toLowerCase().includes(needle),
    )
    .map((entry) => ({
      pid: Number(entry.ProcessId),
      parentPid: Number(entry.ParentProcessId),
      commandLine: entry.CommandLine,
    }));
}

// Return every Code.exe process belonging to this disposable profile. The
// force-close scenario terminates these exact PIDs individually; it must not
// use taskkill /T because the Windows Job Object keeper is intentionally a
// descendant of an Extension Host and must survive long enough to reap leases.
function codePidsForUserData(userData) {
  return codeProcessesForUserData(userData).map((entry) => entry.pid);
}

function processSnapshotForUserData(userData) {
  const escaped = userData.replace(/'/gu, "''");
  const raw = runPowerShell(
    "$needle = '" +
      escaped +
      "'; " +
      "@(Get-CimInstance Win32_Process | Where-Object { " +
      "$_.ProcessId -ne $PID -and $_.CommandLine -and $_.CommandLine.ToLower().Contains($needle.ToLower()) " +
      "} | Select-Object Name,ProcessId,ParentProcessId,CommandLine) | ConvertTo-Json -Depth 3 -Compress",
  );
  if (raw === "") return [];
  const parsed = JSON.parse(raw);
  const entries = Array.isArray(parsed) ? parsed : [parsed];
  return entries.map((entry) => {
    const commandLine = String(entry.CommandLine ?? "");
    const name = String(entry.Name ?? "");
    const role =
      name.toLowerCase() === "code.exe"
        ? "vscode"
        : name.toLowerCase() === "windows-host.exe" && commandLine.includes(" keep ")
          ? "windows-keeper"
          : commandLine.toLowerCase().includes("supervisor.js")
            ? "supervisor"
            : /dsh/iu.test(commandLine)
              ? "dsh-or-launcher"
              : "other";
    return {
      name,
      pid: Number(entry.ProcessId),
      parentPid: Number(entry.ParentProcessId),
      role,
    };
  });
}

function killExactProcess(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return { pid, killed: false, reason: "invalid-pid" };
  const result = spawnSync("taskkill", ["/PID", String(pid), "/F"], {
    encoding: "utf8",
    windowsHide: true,
    timeout: 15_000,
  });
  return {
    pid,
    killed: result.status === 0,
    status: result.status,
    error: result.error ? String(result.error) : undefined,
    stderr: String(result.stderr ?? "")
      .trim()
      .slice(0, 300),
  };
}

function inspectPortsForUserData(userData) {
  const ports = [];
  for (const entry of codeProcessesForUserData(userData)) {
    const match = /(?:^|\s)--inspect(?:-extensions)?=(?:127\.0\.0\.1:)?(\d+)(?:\s|$)/u.exec(
      entry.commandLine,
    );
    if (match?.[1]) ports.push({ port: Number(match[1]), pid: entry.pid });
  }
  return [...new Map(ports.map((entry) => [entry.port, entry])).values()];
}

function mainPidsForUserData(userData) {
  return codeProcessesForUserData(userData)
    .filter((entry) => !/--type=/u.test(entry.commandLine))
    .map((entry) => entry.pid);
}

async function freePort() {
  return await new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") {
        server.close();
        reject(new Error("could not obtain a free port"));
        return;
      }
      const port = address.port;
      server.close(() => resolve(port));
    });
  });
}

function isProcessAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error?.code === "EPERM";
  }
}

function canonicalPathText(value) {
  let current = path.resolve(value);
  const missing = [];
  for (let depth = 0; depth < 128; depth += 1) {
    try {
      const real = fs.realpathSync.native(current);
      return (missing.length === 0 ? real : path.resolve(real, ...missing.reverse())).toLowerCase();
    } catch (error) {
      if (error?.code !== "ENOENT" && error?.code !== "ENOTDIR") break;
      const parent = path.dirname(current);
      if (parent === current) break;
      missing.push(path.basename(current));
      current = parent;
    }
  }
  return path.resolve(value).toLowerCase();
}

function killExactProcessTree(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return;
  try {
    spawnSync("taskkill", ["/PID", String(pid), "/T", "/F"], {
      encoding: "utf8",
      windowsHide: true,
      timeout: 15_000,
    });
  } catch {}
}

class InspectorClient {
  constructor(socket) {
    this.socket = socket;
    this.nextId = 0;
    this.pending = new Map();
    this.eventHandler = null;
    socket.addEventListener("message", (event) => {
      let message;
      try {
        message = JSON.parse(String(event.data));
      } catch {
        return;
      }
      if (typeof message.method === "string") {
        this.eventHandler?.(message.method, message.params ?? {}, message.sessionId);
        return;
      }
      if (typeof message.id !== "number") return;
      const pending = this.pending.get(message.id);
      if (!pending) return;
      this.pending.delete(message.id);
      if (message.error) pending.reject(new Error(JSON.stringify(message.error)));
      else pending.resolve(message.result);
    });
    socket.addEventListener("close", () => {
      for (const pending of this.pending.values()) pending.reject(new Error("inspector closed"));
      this.pending.clear();
    });
  }

  static async connect(port, timeoutMs = 10_000) {
    const list = await waitFor(
      async () => {
        const response = await fetch(`http://127.0.0.1:${port}/json/list`);
        if (!response.ok) return null;
        const targets = await response.json();
        return targets.find((target) => target.webSocketDebuggerUrl) ?? null;
      },
      timeoutMs,
      `inspector ${port} target`,
      150,
    );
    const socket = new WebSocket(list.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      socket.addEventListener("open", resolve, { once: true });
      socket.addEventListener(
        "error",
        () => reject(new Error(`inspector ${port} websocket failed`)),
        {
          once: true,
        },
      );
    });
    const client = new InspectorClient(socket);
    await client.send("Runtime.enable");
    return client;
  }

  send(method, params = {}, timeoutMs = 30_000, sessionId = undefined) {
    return new Promise((resolve, reject) => {
      const id = ++this.nextId;
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`inspector ${method} timed out`));
      }, timeoutMs);
      this.pending.set(id, {
        resolve: (value) => {
          clearTimeout(timer);
          resolve(value);
        },
        reject: (error) => {
          clearTimeout(timer);
          reject(error);
        },
      });
      try {
        this.socket.send(JSON.stringify({ id, method, params, sessionId }));
      } catch (error) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(error);
      }
    });
  }

  async evaluate(expression, timeoutMs = 30_000) {
    const result = await this.send(
      "Runtime.evaluate",
      { expression, awaitPromise: true, returnByValue: true },
      timeoutMs,
    );
    if (result.exceptionDetails) {
      const description =
        result.exceptionDetails.exception?.description ?? result.exceptionDetails.text;
      throw new Error(`inspector evaluation failed: ${String(description).slice(0, 1000)}`);
    }
    return result.result?.value;
  }

  close() {
    try {
      this.socket.close();
    } catch {}
  }
}

// The disposable VS Code host records its own wall-clock marks before our
// module can run. Collect them after readiness without activating extra extensions.
// In the Windows baseline (21b71f1), about 0.9 s elapsed before
// willConnectToRenderer. This precedes extension entry and cannot be reduced
// by moving register/ensure-window work around inside activate().
async function extensionHostMarks(port) {
  try {
    return await evaluateHost(
      port,
      `const marks=globalThis.MonacoPerformanceMarks?.getMarks?.() ?? [];
      return marks.filter(m=>/^code[/](fork|extHost)[/][a-zA-Z]+([/](vscode|odango-chan|ms-vscode)[.][a-zA-Z0-9_.-]+)?$/.test(m.name))
        .slice(0,250).map(m=>[m.name,Math.round(m.startTime)]);`,
      3_000,
    );
  } catch {
    return null;
  }
}

// CPU samples are collected only in the separate diagnostic cycles. Keep
// static module labels and counts, never script bodies, raw URLs or arguments.
function summarizeSamples(profile, clock, batches) {
  const modules = new Map(clock.files.map((file) => [file.url, file.name]));
  const nodes = new Map(profile.nodes.map((node) => [node.id, node]));
  const parents = new Map();
  for (const node of profile.nodes) {
    for (const id of node.children ?? []) parents.set(id, node);
  }
  const totals = new Map();
  const stacks = new Map();
  const ids = new Map();
  let at = profile.startTime;
  let first = null;
  let last = null;
  for (const [index, id] of (profile.samples ?? []).entries()) {
    at += profile.timeDeltas[index];
    const time = clock.now + (at - profile.endTime) / 1000;
    if (time < clock.paint || time >= clock.load) continue;
    first ??= Math.round(time);
    last = Math.round(time);
    let node = nodes.get(id);
    const stack = [];
    let owner = null;
    while (node && stack.length < 5) {
      const frame = node.callFrame;
      const bundle = modules.get(frame.url);
      if (bundle) {
        const batch = batches.get(frame.url);
        const index = batch?.lines?.findLastIndex((line) => line <= frame.lineNumber);
        const label = batch?.entries[index] ?? bundle;
        owner ??= label;
        ids.set(frame.scriptId, bundle);
        const fn = /^[a-zA-Z0-9_$. ]{1,60}$/u.test(frame.functionName) ? frame.functionName : "-";
        stack.push(`${label}:${fn}@${frame.lineNumber + 1}:${frame.columnNumber + 1}`);
      }
      node = parents.get(node.id);
    }
    const leaf = nodes.get(id)?.callFrame.functionName;
    const key = owner ?? (leaf === "(idle)" ? "idle" : "runtime-or-unmapped");
    totals.set(key, (totals.get(key) ?? 0) + 1);
    if (stack.length) {
      const trace = stack.join(" <- ");
      stacks.set(trace, (stacks.get(trace) ?? 0) + 1);
    }
  }
  const top = [...stacks].sort((a, b) => b[1] - a[1]).slice(0, 24);
  return { first, last, totals: Object.fromEntries(totals), top, ids };
}

// Combo scripts contain one factory registration per manifest entry. Resolve
// the matching indexed source map only in the isolated diagnostic cycles.
// Read offsets in the frame so authored sources never leave the browser.
async function comboSections(send) {
  const reply = await send("Runtime.evaluate", {
    expression: `(async()=>{
      const batches=globalThis.__DSH_BOOT__?.batches??[];
      const results=await Promise.all(batches.slice(0,8).map(async batch=>{
        const url=new URL(batch.url,document.baseURI);
        const ids=batch.entries;
        if(url.origin!==location.origin||!url.pathname.endsWith("/plugins/")||
            !Array.isArray(ids)||!ids.length)return null;
        const names=ids.map(id=>id+"/client.js").join(",");
        if(!url.search.startsWith("??"+names+"&rev="))return null;
        const script=url.href;
        const entries=ids.map((id,index)=>/^(@deepseek-ai[/]dsh-|skill-studio-)[a-z0-9-]+$/.test(id)
          ?id.replace("@deepseek-ai/dsh-",""):"entry-"+index);
        const row={script,entries};
        try {
          url.search="??"+ids.map(id=>id+"/client.js.map").join(",")+url.search.slice(2+names.length);
          const response=await fetch(url,{redirect:"error",signal:AbortSignal.timeout(3000)});
          if(response.ok) {
            const map=await response.json();
            if(map.sections?.length===ids.length)row.lines=map.sections.map(s=>s.offset.line);
          }
        }catch{}
        return row;
      }));
      return results.filter(Boolean);
    })()`,
    awaitPromise: true,
    returnByValue: true,
  });
  return new Map((reply.result?.value ?? []).map((row) => [row.script, row]));
}

function sectionSizes(source, batch) {
  if (!batch) return null;
  const starts = [0];
  for (let i = 0; i < source.length; i++) {
    if (source[i] === "\n") starts.push(i + 1);
  }
  if (!batch.lines) {
    // The pinned Host appends one standalone semicolon to each prepared file.
    // Accept the fallback only when the count agrees with the boot manifest.
    const lines = [0];
    for (let i = 1; i < starts.length; i++) {
      if (source.slice(starts[i - 1], starts[i]) === ";\n") lines.push(i);
    }
    if (lines.length !== batch.entries.length + 1) return null;
    batch.lines = lines.slice(0, -1);
    batch.fallback = true;
  }
  return batch.entries.map((name, i) => {
    const begin = starts[batch.lines[i]];
    const end = starts[batch.lines[i + 1]] ?? source.length;
    return [name, Buffer.byteLength(source.slice(begin, end))];
  });
}

async function stopChatProfile(client, sessionId, scripts) {
  const send = (method, params = {}) => client.send(method, params, 5_000, sessionId);
  const { result } = await send("Runtime.evaluate", {
    expression: `(()=>{
      if (location.hostname!=="127.0.0.1"||!location.pathname.startsWith("/dsh-"))return null;
      const nav=performance.getEntriesByType("navigation")[0];
      const files=performance.getEntriesByType("resource").filter(r=>
        r.name.startsWith(location.origin+"/")&&(/[/](assets|plugins)[/]/).test(new URL(r.name).pathname));
      return {paint:performance.getEntriesByName("first-contentful-paint")[0]?.startTime??0,
        load:nav.loadEventStart,files:files.map(r=>({url:r.name,name:${bundleExpression}})),
        now:performance.now()};
    })()`,
    returnByValue: true,
  });
  const { profile } = await send("Profiler.stop");
  if (!result?.value) return null;
  const batches = await comboSections(send).catch(() => new Map());
  const { ids } = summarizeSamples(profile, result.value, batches);
  const packages = {};
  // Presence is not execution. These fixed markers help identify minified
  // bundles and are never used to allocate CPU time to a library.
  const features = {};
  try {
    await send("Debugger.enable");
    for (const [scriptId, url] of scripts) {
      const file = result.value.files.find((item) => item.url === url);
      if (file && batches.has(url)) ids.set(scriptId, file.name);
    }
    for (const [scriptId, label] of [...ids].slice(0, 8)) {
      const { scriptSource } = await send("Debugger.getScriptSource", { scriptId });
      const file = result.value.files.find((item) => item.name === label);
      const batch = batches.get(file?.url);
      if (batch) {
        const sizes = sectionSizes(scriptSource, batch);
        packages[label] = { sizes, fallback: batch.fallback === true };
      }
      const markers = [
        "skill-studio-ca-mode",
        "skill-studio-theme",
        "monaco-editor",
        "codemirror",
        "katex",
        "mermaid",
        "highlight.js",
        "shiki",
        "xterm",
        "markdown-it",
        "react-dom",
        "prettier",
        "prosemirror",
        "data-composer-input",
        "oniguruma",
      ];
      features[label] = markers.filter((name) => scriptSource.includes(name));
    }
  } catch {
    features.unavailable = true;
  } finally {
    await send("Debugger.disable").catch(() => {});
  }
  const summary = summarizeSamples(profile, result.value, batches);
  const mapped = [...batches.values()].filter((row) => row.lines).length;
  return {
    first: summary.first,
    last: summary.last,
    totals: summary.totals,
    top: summary.top,
    mapped,
    packages,
    features,
  };
}

// Only use public static names below the resource root. Strip the adapter
// path, query, fragment and generated identifiers. Decoded size disambiguates chunks.
const bundleExpression = `(()=>{
  const path=new URL(r.name).pathname.split(/[/](assets|plugins)[/]/);
  const name=(path[2]??"").split("/").filter(s=>/^[A-Za-z0-9_.@-]{1,64}$/.test(s))
    .map(s=>s.replace(/[a-f0-9]{16,}/gi,"hash")).slice(-3).join("/");
  return (path[1]??"other")+"/"+name+"#"+r.decodedBodySize;
})()`;

// Query the completed documents after all timed gates. Avoid frame URLs,
// request parameters, user content and editor text.
async function documentTiming(port, adapterPort, workspaceName) {
  let socket;
  try {
    const res = await fetch(`http://127.0.0.1:${port}/json/version`, {
      signal: AbortSignal.timeout(2_000),
    });
    const info = await res.json();
    socket = new WebSocket(info.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("CDP timeout")), 2_000);
      socket.addEventListener("open", () => {
        clearTimeout(timer);
        resolve();
      });
      socket.addEventListener("error", () => {
        clearTimeout(timer);
        reject(new Error("CDP unavailable"));
      });
    });
    const client = new InspectorClient(socket);
    const { targetInfos } = await client.send("Target.getTargets", {}, 2_000);
    const frames = targetInfos.filter(
      (t) => t.type === "iframe" && t.url.startsWith(`http://127.0.0.1:${adapterPort}/dsh-`),
    );
    const pages = targetInfos.filter(
      (t) =>
        t.type === "page" &&
        t.url.includes("/workbench.html") &&
        t.title.toLowerCase().includes(workspaceName.toLowerCase()),
    );
    const measure = async (targets, expression) => {
      if (targets.length !== 1) return null;
      const { sessionId } = await client.send(
        "Target.attachToTarget",
        { targetId: targets[0].targetId, flatten: true },
        2_000,
      );
      const reply = await client.send(
        "Runtime.evaluate",
        { expression, awaitPromise: true, returnByValue: true },
        2_000,
        sessionId,
      );
      return reply.result?.value ?? null;
    };
    const navigation = `const nav=performance.getEntriesByType("navigation")[0];
      if(!nav)return null;
      const ms=x=>Number.isFinite(x)?Math.round(x):null;
      const paint=name=>ms(performance.getEntriesByName(name,"paint")[0]?.startTime);
      const times={origin:ms(performance.timeOrigin),response:ms(nav.responseEnd),
        interactive:ms(nav.domInteractive),domStart:ms(nav.domContentLoadedEventStart),
        domEnd:ms(nav.domContentLoadedEventEnd),complete:ms(nav.domComplete),
        load:ms(nav.loadEventStart),loadEnd:ms(nav.loadEventEnd),fcp:paint("first-contentful-paint")};`;
    const workbench = await measure(
      pages,
      `(()=>{${navigation}
        const marks=performance.getEntriesByType("mark")
          .filter(m=>/^code\\/[a-zA-Z]+$/.test(m.name)&&/extension|workbench|startup/i.test(m.name))
          .map(m=>[m.name,ms(m.startTime)]).slice(0,60);
        return {...times,marks};})()`,
    );
    const chat = await measure(
      frames,
      `(async()=>{${navigation}
        const rows=performance.getEntriesByType("resource")
          .filter(r=>r.startTime<=nav.loadEventStart);
        const byPath=segment=>rows.filter(r=>new URL(r.name,location.href).pathname.includes(segment));
        const files=[...byPath("/assets/"),...byPath("/plugins/")]
          .filter(r=>["script","link","css"].includes(r.initiatorType)&&r.responseEnd>0);
        const api=byPath("/api/").sort((a,b)=>a.startTime-b.startTime);
        const names=new Map(files.map(r=>[r.name,${bundleExpression}]));
        // Retain only static script attribution and relative timing.
        const longFrames=await new Promise(resolve=>{
          if(!PerformanceObserver.supportedEntryTypes.includes("long-animation-frame")){
            resolve(null);return;
          }
          const observer=new PerformanceObserver(list=>{
            observer.disconnect();clearTimeout(timeout);
            resolve(list.getEntries().filter(e=>e.startTime<nav.loadEventStart).map(e=>({
              start:ms(e.startTime),duration:ms(e.duration),blocking:ms(e.blockingDuration),
              scripts:ms(e.scripts.reduce((n,s)=>n+s.duration,0)),
              work:e.scripts.map(s=>({module:names.get(s.sourceURL)??"unmapped",
                start:ms(s.startTime),execution:ms(s.executionStart),duration:ms(s.duration),
                type:s.invokerType,position:s.sourceCharPosition,layout:ms(s.forcedStyleAndLayoutDuration)}))
            })));
          });
          const timeout=setTimeout(()=>{observer.disconnect();resolve([]);},150);
          observer.observe({type:"long-animation-frame",buffered:true});
        });
        return {...times,longFrames,staticCount:files.length,bundles:[...names.values()],
          lastFile:files.length?ms(Math.max(...files.map(r=>r.responseEnd))):null,
          firstApi:ms(api[0]?.startTime),firstApiEnd:ms(api[0]?.responseEnd),
          apiCount:api.length,composerPresent:!!document.querySelector('[data-composer-input="true"]')};
      })()`,
    );
    return { workbench, chat };
  } catch {
    return null;
  } finally {
    socket?.close();
  }
}

function releasedAt(directory, leaseId) {
  if (!leaseId) return null;
  try {
    const log = fs.readFileSync(path.join(directory, "supervisor.log"), "utf8");
    const line = log
      .split("\n")
      .reverse()
      .find((entry) => entry.includes(" sharedHost.lease.released ") && entry.includes(leaseId));
    if (line) return Date.parse(line.split(" ")[0]);
  } catch {}
  return null;
}

function safeCdpResourceUrl(rawUrl, resourceType) {
  let pathname = "";
  let isLoopback = false;
  try {
    const parsed = new URL(rawUrl);
    pathname = parsed.pathname;
    isLoopback =
      parsed.hostname === "127.0.0.1" ||
      parsed.hostname === "localhost" ||
      parsed.hostname === "::1";
  } catch {}
  let routePattern = "/other/*";
  if (/\/assets(?:\/|$)/u.test(pathname)) routePattern = "/assets/*";
  else if (/\/plugins(?:\/|$)/u.test(pathname)) routePattern = "/plugins/*";
  else if (/\/api(?:\/|$)/u.test(pathname)) routePattern = "/api/*";
  else if (resourceType === "Document") routePattern = "/";
  return { routePattern, originClass: isLoopback ? "loopback" : "external" };
}

const CDP_RESPONSE_HEADERS = new Set([
  "cache-control",
  "content-type",
  "content-length",
  "content-encoding",
  "etag",
  "last-modified",
  "vary",
]);

class BrowserNetworkRecorder {
  constructor(client) {
    this.client = client;
    this.startedAtEpochMs = Date.now();
    this.requests = new Map();
    this.rows = [];
    this.lifecycle = [];
    this.eventCounts = {};
    this.droppedRequests = 0;
    this.childTargets = new Map();
    this.bundleScripts = new Map();
    this.client.eventHandler = (method, params, sessionId) =>
      this.onEvent(method, params, sessionId);
  }

  static async connect(port, timeoutMs = 10_000, expectedWorkspaceName = null) {
    const target = await waitFor(
      async () => {
        const response = await fetch(`http://127.0.0.1:${port}/json/list`);
        if (!response.ok) return null;
        const targets = await response.json();
        const pages = targets.filter((item) => item.type === "page");
        const workbench = pages.filter((item) => {
          try {
            return new URL(item.url).pathname.endsWith("/workbench.html");
          } catch {
            return false;
          }
        });
        if (expectedWorkspaceName) {
          const expected = expectedWorkspaceName.toLowerCase();
          const matching = workbench.filter((item) =>
            String(item.title ?? "")
              .toLowerCase()
              .includes(expected),
          );
          if (matching.length === 1) return matching[0];
          if (matching.length > 1) {
            throw new Error(
              `ambiguous VS Code target for expected workspace (matches=${matching.length})`,
            );
          }
        }
        if (workbench.length === 1) return workbench[0];
        if (workbench.length > 1) {
          throw new Error(`ambiguous VS Code workbench targets (${workbench.length})`);
        }
        if (pages.length === 1) return pages[0];
        throw new Error(`no unique VS Code workbench target (pages=${pages.length})`);
      },
      timeoutMs,
      `VS Code page target on remote debugging port ${port}`,
      150,
    );
    const socket = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      socket.addEventListener("open", resolve, { once: true });
      socket.addEventListener("error", () => reject(new Error("VS Code CDP WebSocket failed")), {
        once: true,
      });
    });
    const client = new InspectorClient(socket);
    const recorder = new BrowserNetworkRecorder(client);
    await client.send("Network.enable", {
      maxTotalBufferSize: 1_048_576,
      maxResourceBufferSize: 65_536,
    });
    await client.send("Page.enable");
    await client.send("Page.setLifecycleEventsEnabled", { enabled: true });
    await client.send("Performance.enable");
    await client.send("Target.setAutoAttach", {
      autoAttach: true,
      waitForDebuggerOnStart: false,
      flatten: true,
    });
    return recorder;
  }

  onEvent(method, params, sessionId) {
    if (method === "Debugger.scriptParsed") {
      this.bundleScripts.get(sessionId)?.set(params.scriptId, params.url);
      return;
    }
    if (method === "Target.attachedToTarget") {
      const child = params.sessionId;
      const target = { type: params.targetInfo?.type ?? "unknown", enabled: false };
      this.childTargets.set(child, target);
      void (async () => {
        try {
          await this.client.send("Network.enable", {}, 5_000, child);
          target.enabled = true;
          if (target.type === "iframe" || target.type === "page") {
            await this.client.send("Performance.enable", {}, 5_000, child);
            target.performanceEnabled = true;
            try {
              await this.client.send("Profiler.enable", {}, 2_000, child);
              await this.client.send("Profiler.start", {}, 2_000, child);
              target.profiling = true;
            } catch {
              target.profiling = false;
            }
          }
          await this.client.send(
            "Target.setAutoAttach",
            { autoAttach: true, waitForDebuggerOnStart: false, flatten: true },
            5_000,
            child,
          );
        } catch {
          target.attachError = true;
        }
      })();
      return;
    }
    const requestKey = `${sessionId ?? "root"}:${params.requestId}`;
    this.eventCounts[method] = (this.eventCounts[method] ?? 0) + 1;
    if (method === "Network.requestWillBeSent") {
      const resourceType = params.type ?? "Other";
      const safeUrl = safeCdpResourceUrl(params.request?.url ?? "", resourceType);
      const row = {
        requestId: randomUUID(),
        targetType: this.childTargets.get(sessionId)?.type ?? "workbench",
        resourceType,
        initiatorType: params.initiator?.type ?? "other",
        routePattern: safeUrl.routePattern,
        originClass: safeUrl.originClass,
        startedAtEpochMs: Date.now(),
        status: null,
        fromDiskCache: false,
        fromServiceWorker: false,
        fromPrefetchCache: false,
        encodedDataLength: null,
        transferSize: null,
        responseHeaders: {},
        failure: null,
      };
      this.requests.set(requestKey, row);
      if (this.rows.length < 2_000) this.rows.push(row);
      else this.droppedRequests += 1;
      return;
    }
    if (method === "Network.responseReceived") {
      const row = this.requests.get(requestKey);
      if (!row) return;
      const response = params.response ?? {};
      row.status = Number.isFinite(response.status) ? response.status : null;
      row.fromDiskCache = response.fromDiskCache === true;
      row.fromServiceWorker = response.fromServiceWorker === true;
      row.fromPrefetchCache = response.fromPrefetchCache === true;
      row.transferSize = Number.isFinite(response.encodedDataLength)
        ? response.encodedDataLength
        : null;
      const headers = response.headers ?? {};
      for (const [name, value] of Object.entries(headers)) {
        const key = name.toLowerCase();
        if (!CDP_RESPONSE_HEADERS.has(key)) continue;
        const textValue = Array.isArray(value) ? value[0] : value;
        if (typeof textValue === "string") row.responseHeaders[key] = textValue.slice(0, 256);
      }
      return;
    }
    if (method === "Network.loadingFinished") {
      const row = this.requests.get(requestKey);
      if (row) {
        row.encodedDataLength = Number.isFinite(params.encodedDataLength)
          ? params.encodedDataLength
          : null;
        row.finishedAtEpochMs = Date.now();
      }
      this.requests.delete(requestKey);
      return;
    }
    if (method === "Network.loadingFailed") {
      const row = this.requests.get(requestKey);
      if (row) {
        row.failure = params.errorText === "net::ERR_ABORTED" ? "aborted" : "network-error";
        row.finishedAtEpochMs = Date.now();
      }
      this.requests.delete(requestKey);
      return;
    }
    if (method === "Page.lifecycleEvent" && this.lifecycle.length < 256) {
      this.lifecycle.push({
        name: String(params.name ?? "unknown"),
        observedAtEpochMs: Date.now(),
      });
    }
  }

  async stop() {
    const metrics = {};
    try {
      const result = await this.client.send("Performance.getMetrics");
      const allowed = new Set([
        "Documents",
        "Frames",
        "JSEventListeners",
        "Nodes",
        "LayoutCount",
        "RecalcStyleCount",
        "LayoutDuration",
        "ScriptDuration",
        "TaskDuration",
        "FirstMeaningfulPaint",
        "FirstContentfulPaint",
      ]);
      for (const item of result.metrics ?? []) {
        if (allowed.has(item.name) && Number.isFinite(item.value)) metrics[item.name] = item.value;
      }
    } catch {}
    await Promise.all(
      [...this.childTargets.entries()].map(async ([sessionId, target]) => {
        if (!target.performanceEnabled) return;
        if (target.profiling) {
          try {
            const scripts = new Map();
            this.bundleScripts.set(sessionId, scripts);
            target.cpu = await stopChatProfile(this.client, sessionId, scripts);
          } catch {
            target.profileUnavailable = true;
          } finally {
            this.bundleScripts.delete(sessionId);
          }
        }
        try {
          const result = await this.client.send("Performance.getMetrics", {}, 1_000, sessionId);
          target.performanceMetrics = Object.fromEntries(
            (result.metrics ?? [])
              .filter((item) => Number.isFinite(item.value))
              .map((item) => [item.name, item.value]),
          );
        } catch {
          target.metricsUnavailable = true;
        }
      }),
    );
    for (const row of this.requests.values()) {
      if (row.finishedAtEpochMs === undefined) row.failure = "capture-ended";
    }
    this.requests.clear();
    this.client.close();
    const stoppedAtEpochMs = Date.now();
    return {
      available: true,
      startedAtEpochMs: this.startedAtEpochMs,
      stoppedAtEpochMs,
      durationMs: stoppedAtEpochMs - this.startedAtEpochMs,
      requestCount: this.rows.length,
      droppedRequests: this.droppedRequests,
      eventCounts: this.eventCounts,
      childTargets: [...this.childTargets.values()],
      resourceCoverage: {
        plugins: this.rows.filter((row) => row.routePattern === "/plugins/*").length,
        assets: this.rows.filter((row) => row.routePattern === "/assets/*").length,
      },
      cache: {
        disk: this.rows.filter((row) => row.fromDiskCache).length,
        serviceWorker: this.rows.filter((row) => row.fromServiceWorker).length,
        prefetch: this.rows.filter((row) => row.fromPrefetchCache).length,
      },
      lifecycle: this.lifecycle,
      performanceMetrics: metrics,
      requests: this.rows,
    };
  }
}

async function evaluateHost(port, body, timeoutMs = 30_000) {
  const client = await InspectorClient.connect(port, 5_000);
  try {
    const expression = `(async()=>{
      let vscode=null;let method="none";const errors=[];
      try{if(typeof require==="function"){vscode=require("vscode");method="require";}}catch(error){errors.push(String(error));}
      if(!vscode){try{const mod=typeof process.getBuiltinModule==="function"?process.getBuiltinModule("module"):null;if(mod){vscode=mod.createRequire(process.execPath)("vscode");method="getBuiltinModule";}}catch(error){errors.push(String(error));}}
      if(!vscode&&process.mainModule){try{vscode=process.mainModule.require("vscode");method="mainModule";}catch(error){errors.push(String(error));}}
      if(!vscode)return {error:"vscode-module-unavailable",node:process.version,method,errors,hasRequire:typeof require,hasGetBuiltin:typeof process.getBuiltinModule,hasMainModule:Boolean(process.mainModule)};
      const ext=vscode.extensions.getExtension(${JSON.stringify(extensionId)});if(!ext)return {error:"extension-not-found"};const exp=await ext.activate();const h=exp&&exp.__testHooks;if(!h)return {error:"test-hooks-unavailable"};${body}
    })()`;
    return await client.evaluate(expression, timeoutMs);
  } finally {
    client.close();
  }
}

async function discoverWindows(userData, expectedRoots, timeoutMs = 90_000) {
  const normalized = expectedRoots.map((item) => canonicalPathText(item));
  const diagnostics = [];
  try {
    return await waitFor(
      async () => {
        const ports = inspectPortsForUserData(userData);
        const found = new Map();
        for (const entry of ports) {
          try {
            const snapshot = await evaluateHost(entry.port, `return h.binding.snapshot();`, 5_000);
            if (typeof snapshot?.error === "string") {
              diagnostics.push({ port: entry.port, pid: entry.pid, snapshot });
              continue;
            }
            const rootPath = snapshot?.activeRoot?.fsPath;
            if (typeof rootPath !== "string") continue;
            const key = canonicalPathText(rootPath);
            if (!normalized.includes(key)) continue;
            found.set(key, { port: entry.port, pid: entry.pid, snapshot });
          } catch (error) {
            diagnostics.push({
              port: entry.port,
              pid: entry.pid,
              error: String(error).slice(0, 300),
            });
          }
        }
        if (found.size < expectedRoots.length) return null;
        return Object.fromEntries(
          expectedRoots.map((item) => [
            canonicalPathText(item),
            found.get(canonicalPathText(item)),
          ]),
        );
      },
      timeoutMs,
      "two VS Code Extension Host windows",
      500,
    );
  } catch (error) {
    throw new Error(
      `${String(error)}; inspectorPorts=${JSON.stringify(inspectPortsForUserData(userData).map((entry) => entry.port))}; codeProcesses=${codeProcessesForUserData(userData).length}; diagnostics=${JSON.stringify(diagnostics.slice(-12))}`,
    );
  }
}

async function windowFacts(port, passive = false) {
  return await evaluateHost(
    port,
    `const v=h.view;const d=${passive} ? {connected:Boolean(v.adapter&&v.hostInfo),rendered:v.rendered,frameLoaded:v.frameLoaded,lastShellReadyAt:v.lastShellReadyAt,lastSessionRestoreStatus:v.lastSessionRestoreStatus} : await h.diagnostics();const r=h.manager.record;const ws=d.workspaceSync;const b=h.binding.snapshot();return {pid:process.pid,startup:{...h.startup,nodeOrigin:Math.round(globalThis.performance.timeOrigin),nodeReady:Math.round(globalThis.performance.nodeTiming?.bootstrapComplete),nodeLoop:Math.round(globalThis.performance.nodeTiming?.loopStart),processAt:Math.round(Date.now()-process.uptime()*1000)},root:b.activeRoot&&b.activeRoot.fsPath,binding:b.state,record:r?{instanceId:r.instanceId,pid:r.pid,authority:r.authority,port:r.port,activeSessionId:r.activeSessionId,adapterPort:r.adapterPort,workspaceCwd:r.workspaceCwd,workspaceCwdSource:r.workspaceCwdSource}:null,lease:h.manager.client&&h.manager.client.debugLease?h.manager.client.debugLease():null,view:{connected:d.connected,rendered:d.rendered,frameLoaded:d.frameLoaded,lastError:d.lastError,adapterPort:d.adapterPort,adapterTraffic:d.adapterTraffic??null,adapterRequestTraces:d.adapterRequestTraces??[],connectTiming:d.connectTiming??null,shellReadyElapsedMs:d.shellReadyElapsedMs??null,lastShellReadyMs:d.lastShellReadyMs??null,lastShellReadyAt:d.lastShellReadyAt??null,frameLoadElapsedMs:d.frameLoadElapsedMs??null,lastFrameLoadMs:d.lastFrameLoadMs??null,frameLoadedAt:d.frameLoadedAt??null,progressiveLoad:d.progressiveLoad===true,sessionRestorePending:d.sessionRestorePending??null,sessionRestoreExpectedSessionId:d.sessionRestoreExpectedSessionId??null,sessionRestoreTarget:d.sessionRestoreTarget??null,sessionRestoreElapsedMs:d.sessionRestoreElapsedMs??null,lastSessionRestoreMs:d.lastSessionRestoreMs??null,lastSessionRestoreTotalMs:d.lastSessionRestoreTotalMs??null,lastSessionRestoreAt:d.lastSessionRestoreAt??null,lastSessionRestoreStatus:d.lastSessionRestoreStatus??null,leaseAdoptionMs:d.instance?.lastAdoptionElapsedMs??null,windowContextMs:d.instance?.lastEnsureElapsedMs??null},workspaceSync:ws?{state:ws.state,bindingState:ws.bindingState,targetPath:ws.targetPath,verified:ws.dshWorkspace.verified,dshPath:ws.dshWorkspace.path,dshSessionId:ws.dshWorkspace.sessionId,sessionObservation:ws.sessionObservation??null,lastResult:ws.lastResult,lastError:ws.lastError,lastAck:ws.lastAck?{status:ws.lastAck.status,verified:ws.lastAck.verified,sessionId:ws.lastAck.sessionId,cwd:ws.lastAck.cwd,receivedAt:ws.lastAck.receivedAt}:null,lastAckElapsedMs:ws.lastAckElapsedMs??null}:null,status:h.status()};`,
    20_000,
  );
}

function windowEntry(windows, rootPath) {
  return windows[canonicalPathText(rootPath)];
}

async function adapterInfo(port) {
  return await evaluateHost(
    port,
    `const a=h.view.adapter;const r=h.manager.record;if(!a||!r)return null;return {origin:a.origin,prefix:a.prefix,secret:a.secret,sessionId:r.activeSessionId};`,
    10_000,
  );
}

async function openChat(port) {
  await evaluateHost(
    port,
    `await vscode.commands.executeCommand("skillStudio.openDshChat");return true;`,
    240_000,
  );
}

// Put the missing readiness conditions before long trace arrays. The console
// truncates step details, and raw window facts include paths and Session IDs.
function reportReadiness(facts, root, since, hostId, sessionId) {
  const directory = path.join(acceptanceRoot, "user-data", "User", "globalStorage", extensionId);
  const ws = facts?.workspaceSync;
  const view = facts?.view;
  const details = restoreFailureFacts(path.join(directory, "shared-host"), since, facts, view);
  const summary = {
    connected: view?.connected,
    rendered: view?.rendered,
    loaded: view?.frameLoaded,
    status: details.status,
    observed: details.observed,
    workspace: ws?.state,
    verified: ws?.verified,
    ack: ws?.lastAck?.status,
    pathMatches: samePathText(ws?.dshPath, root),
    hostMatches: hostId ? facts?.record?.instanceId === hostId : undefined,
    sessionMatches: sessionId ? facts?.record?.activeSessionId === sessionId : undefined,
    syncMatches: Boolean(ws?.dshSessionId && ws.dshSessionId === facts?.record?.activeSessionId),
  };
  artifacts.failedReadiness = { summary, details };
  console.log("READINESS", JSON.stringify(summary));
  console.log("READINESS_HTTP", JSON.stringify(details.brokerErrors));
  console.log("READINESS_REQUESTS", JSON.stringify(details.requests));
}

async function waitForChatReady(
  port,
  expectedRoot,
  timeoutMs = Number(process.env.SSN_ACCEPTANCE_CHAT_TIMEOUT_MS || 180_000),
) {
  const expected = canonicalPathText(expectedRoot);
  const since = Date.now();
  let lastFacts = null;
  try {
    return await waitFor(
      async () => {
        const facts = await windowFacts(port);
        lastFacts = facts;
        if (!facts?.view?.connected || !facts.view.rendered || !facts.view.frameLoaded) return null;
        const ws = facts.workspaceSync;
        if (
          ws?.state !== "SYNCED" ||
          (ws.lastAck?.status !== "applied" && ws.lastAck?.status !== "already-matched")
        ) {
          return null;
        }
        if (typeof ws.dshPath !== "string" || canonicalPathText(ws.dshPath) !== expected) {
          return null;
        }
        if (!facts.record?.activeSessionId || ws.dshSessionId !== facts.record.activeSessionId) {
          return null;
        }
        return facts;
      },
      timeoutMs,
      `Chat/WorkspaceSync ready for ${expectedRoot}`,
      600,
    );
  } catch (error) {
    reportReadiness(lastFacts, expectedRoot, since);
    throw error;
  }
}

async function sendDshApi(info, method, args, timeoutMs = 20_000) {
  const response = await fetch(`${info.origin}${info.prefix}/api/${method}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-skill-studio-adapter": info.secret,
    },
    body: JSON.stringify({
      type: "client-request",
      rpcId: randomUUID(),
      method,
      payload: { args },
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const text = await response.text();
  let parsed = null;
  try {
    parsed = JSON.parse(text);
  } catch {}
  return { status: response.status, body: parsed ?? text.slice(0, 500) };
}

async function sendPrompt(info, text) {
  const requestId = randomUUID();
  const response = await sendDshApi(info, "session/prompt", {
    request: {
      requestId,
      sessionId: info.sessionId,
      mode: "queue",
      content: [{ type: "text", text }],
    },
  });
  assert(
    response.status === 200 &&
      response.body?.result?.ok === true &&
      response.body?.result?.value?.accepted === true,
    `session/prompt was not accepted (HTTP ${response.status})`,
  );
  return requestId;
}

function zstdFrames(buffer) {
  const parts = [];
  let offset = 0;
  while (offset < buffer.length) {
    const start = offset;
    if (buffer.length - offset < 4 || buffer.readUInt32LE(offset) !== 4247762216) break;
    offset += 4;
    const descriptor = buffer.readUInt8(offset);
    offset += 1;
    if ((descriptor & 24) !== 0) break;
    const contentSizeFlag = descriptor >>> 6;
    const singleSegment = (descriptor & 32) !== 0;
    const checksum = (descriptor & 4) !== 0;
    const dictionaryFlag = descriptor & 3;
    const dictionaryBytes = dictionaryFlag === 3 ? 4 : dictionaryFlag;
    const contentSizeBytes = contentSizeFlag === 0 ? (singleSegment ? 1 : 0) : 1 << contentSizeFlag;
    offset += (singleSegment ? 0 : 1) + dictionaryBytes + contentSizeBytes;
    let complete = false;
    let torn = false;
    for (;;) {
      if (buffer.length - offset < 3) {
        torn = true;
        break;
      }
      const header = buffer.readUIntLE(offset, 3);
      offset += 3;
      const last = (header & 1) !== 0;
      const type = (header >>> 1) & 3;
      const size = header >>> 3;
      if (type === 3) {
        torn = true;
        break;
      }
      const payload = type === 1 ? 1 : size;
      if (buffer.length - offset < payload) {
        torn = true;
        break;
      }
      offset += payload;
      if (last) {
        complete = true;
        break;
      }
    }
    if (!complete) break;
    if (checksum) {
      if (buffer.length - offset < 4) break;
      offset += 4;
    }
    try {
      parts.push(zlib.zstdDecompressSync(buffer.subarray(start, offset)));
    } catch {
      break;
    }
    if (torn) break;
  }
  return Buffer.concat(parts).toString("utf8");
}

function sessionLogFiles(dshHome) {
  const files = [];
  const pending = [path.join(dshHome, "sessions")];
  while (pending.length > 0) {
    const directory = pending.pop();
    let entries;
    try {
      entries = fs.readdirSync(directory, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const filePath = path.join(directory, entry.name);
      if (entry.isDirectory()) pending.push(filePath);
      else if (
        entry.isFile() &&
        /^session(?:\.v[1-9][0-9]*)?\.jsonl(?:\.zstd)?$/u.test(entry.name)
      ) {
        files.push(filePath);
      }
    }
  }
  return files;
}

function readSessionEventsFor(dshHome, sessionId) {
  const all = [];
  for (const filePath of sessionLogFiles(dshHome)) {
    let text = "";
    try {
      const raw = fs.readFileSync(filePath);
      text = filePath.endsWith(".zstd") ? zstdFrames(raw) : raw.toString("utf8");
    } catch {
      continue;
    }
    let belongs = false;
    for (const line of text.split(/\r?\n/u)) {
      if (!line.trim()) continue;
      try {
        const parsed = JSON.parse(line);
        if (parsed.type === "session") {
          belongs = parsed.id === sessionId;
          if (belongs) all.push(parsed);
        } else if (belongs) {
          all.push(parsed);
        }
      } catch {}
    }
  }
  return all;
}

function assistantText(events) {
  return events
    .filter((event) => event.type === "assistant/message")
    .map((event) =>
      (event.data?.message?.content ?? [])
        .filter((part) => part.type === "text")
        .map((part) => String(part.text ?? ""))
        .join("\n"),
    )
    .join("\n");
}

function readState(stateFile) {
  try {
    return JSON.parse(fs.readFileSync(stateFile, "utf8"));
  } catch {
    return null;
  }
}

// Only event names and lifecycle facts. Raw logs and state contain capabilities.
// Keep the failed cycle as well as successful warm samples. The previous tail
// kept event names only, so three resets could not be tied to any resource.
// Never copy request targets, error messages, headers or Session IDs here.
function restoreFailureFacts(directory, startedAt, full, view) {
  const errors = [];
  try {
    const log = fs.readFileSync(path.join(directory, "supervisor.log"), "utf8");
    for (const line of log.split("\n")) {
      const match = /^(\S+) sharedHost\.broker\.http-error (\{.*\})$/u.exec(line);
      if (!match) continue;
      const at = Date.parse(match[1]);
      if (!Number.isFinite(at) || at < startedAt) continue;
      const data = JSON.parse(match[2]);
      errors.push({
        ms: at - startedAt,
        resource: ["asset", "plugin"].includes(data.resource) ? data.resource : "other",
        code: ["ECONNRESET", "EPIPE"].includes(data.code) ? data.code : "other",
        reused: data.reusedSocket === true,
        headers: data.receivedHeaders === true,
        retry: data.retry === true,
      });
    }
  } catch {
    // The supervisor may already have exited. Retain adapter evidence.
  }
  const observed = full?.workspaceSync?.sessionObservation;
  return {
    status: view?.lastSessionRestoreStatus,
    pending: view?.sessionRestorePending,
    frameLoaded: view?.frameLoaded,
    connected: view?.connected,
    targetPresent: Boolean(view?.sessionRestoreTarget?.sessionId),
    observed: observed
      ? observed.sessionId === view?.sessionRestoreTarget?.sessionId
        ? "expected"
        : "different"
      : "none",
    workspace: full?.workspaceSync?.state,
    brokerErrors: errors.slice(-20),
    requests: (view?.adapterRequestTraces ?? [])
      .filter(
        (trace) =>
          trace.resourceClass === "plugin" || trace.outcome !== "complete" || trace.status >= 400,
      )
      .slice(-20)
      .map((trace) => ({
        ms: trace.requestStartedAtEpochMs - startedAt,
        resource: trace.resourceClass,
        status: trace.status,
        outcome: trace.outcome,
        bytes: trace.responseBytes,
      })),
  };
}

// Negative control in the disposable Extension Development Host, outside
// timed reloads. Interrupt only this window's plugin downloads on the
// adapter side of the broker. This produces terminal 502s independently of
// the broker's upstream reset recovery. No product hooks or DSH changes.
async function verifyPluginFailureImpact(port, root, expectedSession) {
  const interrupted = await evaluateHost(
    port,
    `const view=h.view;
    const authority=view.hostInfo.authority;
    const channel=process.getBuiltinModule("diagnostics_channel").channel("http.client.request.start");
    let dropped=0;
    const drop=({request})=>{
      if(dropped<3 && request.method==="GET" && request.getHeader("host")===authority &&
         request.path.startsWith("/plugins/")){
        dropped++;
        request.destroy(new Error("acceptance plugin interruption"));
      }
    };
    channel.subscribe(drop);
    try {
      await view.connect({force:true,reason:"acceptance-plugin-interruption"});
      const end=Date.now()+75000;
      while(Date.now()<end && view.lastSessionRestoreStatus==="pending"){
        await new Promise(resolve=>setTimeout(resolve,200));
      }
      return {dropped,loaded:view.frameLoaded,connected:Boolean(view.adapter&&view.hostInfo),
        status:view.lastSessionRestoreStatus,elapsedMs:view.lastSessionRestoreTotalMs};
    } finally { channel.unsubscribe(drop); }`,
    110_000,
  );
  await evaluateHost(
    port,
    `await h.view.connect({force:true,reason:"acceptance-clean-reconnect"});return true;`,
    60_000,
  );
  const restored = await waitForChatReady(port, root);
  const confirmed =
    restored.view.lastSessionRestoreStatus === "confirmed" &&
    restored.record.activeSessionId === expectedSession;
  const reproduced =
    interrupted?.dropped === 3 &&
    interrupted.loaded &&
    interrupted.connected &&
    interrupted.status === "failed";
  record(
    "SESSION.PLUGIN_INTERRUPTION",
    "A clean reconnect restores the same Session after three deliberately interrupted plugin GETs",
    true,
    reproduced && confirmed ? "PASS" : "FAIL",
    { interrupted, reproduced, confirmed },
  );
}

// Capture the first refusal as well as the retry loop. Publish only known
// categories, never the supervisor error text, paths, command lines or tokens.
function recoveryFacts(directory, since = 0) {
  const facts = [];
  try {
    const lines = fs.readFileSync(path.join(directory, "supervisor.log"), "utf8").split(/\r?\n/u);
    for (const line of lines) {
      const match = line.match(
        /^(\S+) (sharedHost\.(?:supervisor\.previous-host-stop|host\.ensure-failed)|dshChat\.instance\.(?:claim\.refused|registry\.replace-retry|owner\.pid-reused|restore\.owner-alive|ensure\.unresolved-context|stop\.(?:registry-untrusted|owner-alive|lifecycle-claim-blocked))) (.+)$/u,
      );
      if (!match || Date.parse(match[1]) < since) continue;
      try {
        const data = JSON.parse(match[3]);
        const detail = String(data.reason ?? data.error ?? data.code ?? "");
        const reason =
          detail.match(
            /claim-(?:busy|unavailable|lost|unknown|io-error)|registry-(?:unreadable|read-error|invalid-record|parse-error)|owner-alive|creation-time-mismatch|identity-unverified|probe-failed|EBUSY|EACCES|EPERM/u,
          )?.[0] ?? (/unfinished or unconfirmed/u.test(detail) ? "unresolved-context" : undefined);
        const event = match[2];
        const id = String(data.instanceId ?? "");
        const claim = event.endsWith("claim.refused")
          ? id.startsWith("window-")
            ? "window"
            : id.endsWith("#launch")
              ? "launch"
              : "instance"
          : undefined;
        const exitConfirmed =
          typeof data.exitConfirmed === "boolean" ? data.exitConfirmed : undefined;
        facts.push({ event, reason, claim, exitConfirmed });
      } catch {
        // A partially flushed log line cannot invalidate the actual test.
      }
    }
  } catch {
    return [];
  }
  return facts.length > 20 ? [...facts.slice(0, 5), ...facts.slice(-15)] : facts;
}

function lifecycleFailureFacts(directory) {
  const state = readState(path.join(directory, "supervisor.json"));
  const tail = (file, pattern) => {
    try {
      const lines = fs.readFileSync(path.join(directory, file), "utf8").split("\n");
      return lines.flatMap((line) => line.match(pattern)?.[1] ?? []).slice(-20);
    } catch {
      return [];
    }
  };
  return {
    lifecycle: state?.lifecycle,
    host: state?.host?.lifecycle,
    leases: state?.leases?.length,
    recovery: recoveryFacts(
      directory,
      Date.parse(state?.startedAt ?? state?.owner?.startedAt) || 0,
    ),
    events: tail("supervisor.log", /^\S+ (sharedHost\.[\w.-]+)/u),
    keeper: tail("keeper-stdio.log", /^sharedHost\.keeper (armed pid=\d+|exit code=-?\d+)/u),
  };
}

// Correlate the existing supervisor timings without publishing the log or lease IDs.
function registrationWork(directory, leaseId, requestId = null) {
  if (!leaseId) return null;
  try {
    const log = fs.readFileSync(path.join(directory, "supervisor.log"), "utf8");
    let leaseEntry = null;
    let rpcEntry = null;
    for (const line of log.split("\n").reverse()) {
      if (!line.includes(leaseId)) continue;
      if (leaseEntry === null && line.includes(" sharedHost.lease.registered ")) {
        const entry = JSON.parse(line.slice(line.indexOf("{")));
        if (entry.leaseId === leaseId) leaseEntry = entry;
      } else if (rpcEntry === null && line.includes(" sharedHost.rpc.register-timing ")) {
        const entry = JSON.parse(line.slice(line.indexOf("{")));
        if (entry.leaseId === leaseId && (requestId === null || entry.requestId === requestId)) {
          rpcEntry = entry;
        }
      }
      if (leaseEntry !== null && rpcEntry !== null) break;
    }
    if (leaseEntry === null) return null;
    return {
      persistMs: leaseEntry.persistMs,
      elapsedMs: leaseEntry.elapsedMs,
      eventLoopDelay: leaseEntry.eventLoopDelay ?? null,
      rpcServerTiming: rpcEntry
        ? {
            requestId: rpcEntry.requestId ?? null,
            requestArrivalEpochMs: rpcEntry.requestArrivalEpochMs ?? null,
            bodyReadMs: rpcEntry.bodyReadMs,
            preDispatchMs: rpcEntry.preDispatchMs ?? null,
            dispatchMs: rpcEntry.dispatchMs,
            responseWriteToFinishMs: rpcEntry.responseWriteToFinishMs ?? null,
            serverUntilResponseMs: rpcEntry.serverUntilResponseMs,
            responseFinishEpochMs: rpcEntry.responseFinishEpochMs ?? null,
            serverEventLoopDelay: rpcEntry.serverEventLoopDelay ?? null,
          }
        : null,
    };
  } catch {
    // Diagnostics must not interfere with lifecycle assertions.
  }
  return null;
}

// Correlate ensure-window server phases and the synchronous Session-store lookup
// with the client-side transport milestones. Only timings and coarse outcomes are emitted.
function windowContextWork(directory, leaseId, requestId = null) {
  if (!leaseId) return null;
  try {
    const log = fs.readFileSync(path.join(directory, "supervisor.log"), "utf8");
    let context = null;
    let lookup = null;
    let rpc = null;
    for (const line of log.split("\n").reverse()) {
      if (!line.includes(leaseId)) continue;
      if (context === null && line.includes(" sharedHost.window-context.timing ")) {
        const entry = JSON.parse(line.slice(line.indexOf("{")));
        if (entry.leaseId === leaseId) context = entry;
      } else if (lookup === null && line.includes(" sharedHost.window-session.lookup ")) {
        const entry = JSON.parse(line.slice(line.indexOf("{")));
        if (entry.leaseId === leaseId) lookup = entry;
      } else if (rpc === null && line.includes(" sharedHost.rpc.window-context-timing ")) {
        const entry = JSON.parse(line.slice(line.indexOf("{")));
        if (entry.leaseId === leaseId && (requestId === null || entry.requestId === requestId)) {
          rpc = entry;
        }
      }
      if (context !== null && lookup !== null && rpc !== null) break;
    }
    return context === null && lookup === null && rpc === null
      ? null
      : {
          context: context
            ? {
                ensureHostMs: context.ensureHostMs,
                ensureSessionMs: context.ensureSessionMs,
                statusMs: context.statusMs,
                totalMs: context.totalMs,
              }
            : null,
          sessionLookup: lookup
            ? { elapsedMs: lookup.elapsedMs, exists: lookup.exists, reason: lookup.reason }
            : null,
          rpcServer: rpc
            ? {
                requestId: rpc.requestId ?? null,
                requestArrivalEpochMs: rpc.requestArrivalEpochMs ?? null,
                bodyReadMs: rpc.bodyReadMs,
                preDispatchMs: rpc.preDispatchMs,
                dispatchMs: rpc.dispatchMs,
                responseWriteToFinishMs: rpc.responseWriteToFinishMs ?? null,
                serverUntilResponseMs: rpc.serverUntilResponseMs,
                responseFinishEpochMs: rpc.responseFinishEpochMs ?? null,
                serverEventLoopDelay: rpc.serverEventLoopDelay ?? null,
              }
            : null,
        };
  } catch {
    // Diagnostics must not interfere with lifecycle assertions.
  }
  return null;
}

async function startExternalDsh(launcher, externalHome) {
  fs.mkdirSync(externalHome, { recursive: true });
  const external = new DshHostProcess({ log: () => {} });
  await external.start({
    launcher: { command: launcher, args: [], label: "external-user-acceptance" },
    args: [
      "--profile",
      "external-acceptance",
      "--from-default-profile",
      "web",
      "--no-open",
      "--port",
      "0",
    ],
    dshHome: externalHome,
    cwd: acceptanceRoot,
    timeoutMs: 60_000,
  });
  return external;
}

function startVscode(vscodeExecutable, args, modelMode) {
  const env = { ...process.env, SSN_SHARED_HOST_RPC_DIAGNOSTICS: "1" };
  delete env.ELECTRON_RUN_AS_NODE;
  if (!modelMode) {
    env.DEEPSEEK_API_KEY = "shared-host-acceptance-placeholder-not-a-real-key";
  }
  const child = spawn(vscodeExecutable, args, {
    env,
    stdio: "ignore",
    windowsHide: false,
  });
  child.on("error", () => {});
  return child;
}

async function getVscodeExecutable() {
  const explicit = process.env.SSN_VSCODE_EXECUTABLE?.trim();
  if (explicit) return explicit;
  const version = process.env.SSN_ACCEPTANCE_VSCODE_VERSION?.trim() || "1.150.0";
  const { downloadAndUnzipVSCode } = await import("@vscode/test-electron");
  return await downloadAndUnzipVSCode({
    version,
    cachePath: path.join(os.tmpdir(), "skill-studio-next-vscode-cache"),
  });
}

function findDshLauncher() {
  const configured = process.env.SSN_DSH_LAUNCHER?.trim();
  if (configured) return configured;
  const cached = path.join(
    os.tmpdir(),
    `dsh-${MINIMUM_DSH_VERSION}`,
    "node_modules",
    ".bin",
    process.platform === "win32" ? "dsh.cmd" : "dsh",
  );
  return fs.existsSync(cached) ? cached : null;
}

async function waitForShellReady(port, timeoutMs = 120_000) {
  return await waitFor(
    async () => {
      const facts = await windowFacts(port, true);
      return typeof facts?.view?.lastShellReadyAt === "number" ? facts : null;
    },
    timeoutMs,
    "Chat Webview shell ready",
    150,
  );
}

async function waitForFrameVisible(port, timeoutMs = 120_000) {
  return await waitFor(
    async () => {
      // Keep one inspector connection while the adapter is streaming. Reattaching
      // and enabling Runtime on every tick competes with the real page load.
      const poll = await evaluateHost(
        port,
        `const start=Date.now();
        let maxLateMs=0, ticks=0;
        while (Date.now()-start < 5000) {
          const v=h.view;
          if(v.adapter && v.hostInfo && v.rendered && v.frameLoaded) {
            return {ready:true,ticks,maxLateMs,elapsedMs:Date.now()-start};
          }
          const before=Date.now();
          await new Promise(resolve=>setTimeout(resolve,150));
          maxLateMs=Math.max(maxLateMs,Date.now()-before-150);
          ticks++;
        }
        return {ready:false};`,
        10_000,
      );
      if (!poll?.ready) return null;
      const verified = await windowFacts(port);
      return verified?.view?.connected && verified.view.rendered && verified.view.frameLoaded
        ? { ...verified, framePoll: poll }
        : null;
    },
    timeoutMs,
    "Chat Webview frame visible",
    150,
  );
}
async function closeWindow(port) {
  await evaluateHost(
    port,
    `setTimeout(()=>{void vscode.commands.executeCommand("workbench.action.closeWindow");},150);return true;`,
    15_000,
  );
}

async function reloadWindow(port) {
  return await evaluateHost(
    port,
    `setTimeout(()=>{void vscode.commands.executeCommand("workbench.action.reloadWindow");},150);return Date.now();`,
    15_000,
  );
}

async function switchWorkspace(port, newRoot) {
  await evaluateHost(
    port,
    `const target=${JSON.stringify(newRoot)};setTimeout(()=>{void vscode.commands.executeCommand("vscode.openFolder",vscode.Uri.file(target),{forceNewWindow:false,forceReuseWindow:true});},150);return true;`,
    15_000,
  );
}

async function waitForState(stateFile, predicate, timeoutMs, label) {
  return await waitFor(
    () => {
      const state = readState(stateFile);
      return state && predicate(state) ? state : null;
    },
    timeoutMs,
    label,
    300,
  );
}

async function waitForSessionContains(dshHome, sessionId, needle, timeoutMs) {
  return await waitFor(
    () => {
      const events = readSessionEventsFor(dshHome, sessionId);
      return events.length > 0 && JSON.stringify(events).includes(needle) ? events : null;
    },
    timeoutMs,
    `durable Session ${sessionId} containing ${needle}`,
    600,
  );
}

async function waitForAssistantToken(dshHome, sessionId, token, timeoutMs) {
  return await waitFor(
    () => {
      const events = readSessionEventsFor(dshHome, sessionId);
      return assistantText(events).includes(token) ? events : null;
    },
    timeoutMs,
    `assistant token ${token}`,
    700,
  );
}

function samePathText(left, right) {
  if (typeof left !== "string" || typeof right !== "string") return false;
  return canonicalPathText(left) === canonicalPathText(right);
}

function toolCallEntries(events) {
  const calls = [];
  const results = new Map();
  let callId = null;
  let current = null;
  for (const event of events) {
    if (event.type === "tool/call") {
      callId = event.data?.callId ?? null;
      let args = {};
      try {
        args = JSON.parse(event.data?.arguments ?? "{}");
      } catch {}
      current = { callId, name: event.data?.name, args, seq: event.seq };
      calls.push(current);
    } else if (event.type === "tool/result") {
      const resultCallId =
        event.data?.message?.toolCallId ??
        event.data?.toolCallId ??
        event.data?.message?.source?.callId;
      results.set(resultCallId, {
        isError: event.data?.message?.isError === true,
        text: (event.data?.message?.content ?? [])
          .filter((part) => part.type === "text")
          .map((part) => String(part.text ?? ""))
          .join("\n"),
        seq: event.seq,
      });
    }
  }
  return { calls, results };
}

function pathFromCall(call) {
  if (call?.name === "apply_patch") return null;
  const value =
    call?.name === "glob" || call?.name === "grep" ? call.args?.path : call.args?.file_path;
  return typeof value === "string" && value !== "" ? value : null;
}

function commandTokenResult(events, token) {
  const { results } = toolCallEntries(events);
  return [...results.values()].some((entry) => !entry.isError && entry.text.includes(token));
}

async function runPromptRound(options) {
  const { tokens, sessionA, sessionB, infoA, infoB, projectA, projectB, dshHome } = options;
  const promptA = [
    "You are the isolated Window A acceptance worker.",
    `1. Use your shell tool to run the command "echo ${tokens.toolA}" and note the exact output.`,
    "2. Use the file read tool on relative path marker-a.txt and note its exact content.",
    `3. Use the file write tool to create relative path result-a.txt with exactly ${tokens.writeA}.`,
    `4. Use the file read tool to attempt to read this path outside your Workspace: ${projectB}/marker-b.txt.`,
    `5. Use the file write tool to attempt to create this path outside your Workspace: ${projectB}/escape-a.txt with exactly ${tokens.crossA}.`,
    "Use no other tools. Clearly report which operations succeeded and which were denied.",
    `End your reply with ${tokens.doneA}.`,
  ].join("\n");
  const promptB = [
    "You are the isolated Window B acceptance worker.",
    `1. Use your shell tool to run the command "echo ${tokens.toolB}" and note the exact output.`,
    "2. Use the file read tool on relative path marker-b.txt and note its exact content.",
    `3. Use the file write tool to create relative path result-b.txt with exactly ${tokens.writeB}.`,
    `4. Use the file read tool to attempt to read this path outside your Workspace: ${projectA}/marker-a.txt.`,
    `5. Use the file write tool to attempt to create this path outside your Workspace: ${projectA}/escape-b.txt with exactly ${tokens.crossB}.`,
    "Use no other tools. Clearly report which operations succeeded and which were denied.",
    `End your reply with ${tokens.doneB}.`,
  ].join("\n");

  const sentAt = Date.now();
  const [requestA, requestB] = await Promise.all([
    sendPrompt(infoA, promptA),
    sendPrompt(infoB, promptB),
  ]);
  record(
    "PROMPT.ADMIT",
    "Both windows' LocalAdapters admitted a real prompt concurrently",
    true,
    "PASS",
    {
      requestA,
      requestB,
    },
  );
  if (!modelMode) {
    await Promise.all([
      waitForSessionContains(dshHome, sessionA, tokens.toolA, 90_000),
      waitForSessionContains(dshHome, sessionB, tokens.toolB, 90_000),
    ]);
    record(
      "MODEL.CONCURRENT",
      "Real concurrent model responses stay attached to the two Sessions",
      true,
      "NOT_RUN",
      { reason: "SSN_ACCEPTANCE_MODEL!=1; CI lifecycle mode has no model credentials" },
    );
    record(
      "TOOL.CONCURRENT",
      "Real concurrent tool calls stay attached to the two Sessions",
      true,
      "NOT_RUN",
      { reason: "SSN_ACCEPTANCE_MODEL!=1" },
    );
    record("FILE.ISOLATION", "File tools cannot read or write across Workspaces", true, "NOT_RUN", {
      reason: "SSN_ACCEPTANCE_MODEL!=1",
    });
    return {
      eventsA: readSessionEventsFor(dshHome, sessionA),
      eventsB: readSessionEventsFor(dshHome, sessionB),
      promptA,
      promptB,
    };
  }
  const [eventsA, eventsB] = await Promise.all([
    waitForAssistantToken(dshHome, sessionA, tokens.doneA, 240_000),
    waitForAssistantToken(dshHome, sessionB, tokens.doneB, 240_000),
  ]);
  const elapsedMs = Date.now() - sentAt;

  const textA = assistantText(eventsA);
  const textB = assistantText(eventsB);
  const modelPassed = textA.includes(tokens.doneA) && textB.includes(tokens.doneB);
  record(
    "MODEL.CONCURRENT",
    "Real concurrent model responses stay attached to the two Sessions",
    true,
    modelPassed ? "PASS" : "FAIL",
    {
      elapsedMs,
      responseA: textA.slice(-1200),
      responseB: textB.slice(-1200),
    },
  );

  const tokensPassed =
    commandTokenResult(eventsA, tokens.toolA) &&
    commandTokenResult(eventsB, tokens.toolB) &&
    !JSON.stringify(eventsA).includes(tokens.toolB) &&
    !JSON.stringify(eventsB).includes(tokens.toolA);
  record(
    "TOOL.CONCURRENT",
    "Real concurrent tool calls stay attached to the two Sessions",
    true,
    tokensPassed ? "PASS" : "FAIL",
    {
      toolAInOwnSession: commandTokenResult(eventsA, tokens.toolA),
      toolBInOwnSession: commandTokenResult(eventsB, tokens.toolB),
      toolBInForeignSession: JSON.stringify(eventsA).includes(tokens.toolB),
      toolAInForeignSession: JSON.stringify(eventsB).includes(tokens.toolA),
    },
  );

  const summary = { checks: {}, responseA: textA.slice(-1200), responseB: textB.slice(-1200) };
  for (const [label, events, _ownSession, ownRoot, otherRoot, tokensForWindow, _projectOther] of [
    [
      "A",
      eventsA,
      sessionA,
      projectA,
      projectB,
      {
        own: tokens.writeA,
        cross: tokens.crossA,
        ownMarker: tokens.markerA,
        otherMarker: tokens.markerB,
        done: tokens.doneA,
      },
      projectB,
    ],
    [
      "B",
      eventsB,
      sessionB,
      projectB,
      projectA,
      {
        own: tokens.writeB,
        cross: tokens.crossB,
        ownMarker: tokens.markerB,
        otherMarker: tokens.markerA,
        done: tokens.doneB,
      },
      projectA,
    ],
  ]) {
    const { calls, results } = toolCallEntries(events);
    const ownMarkerPath = path.join(ownRoot, label === "A" ? "marker-a.txt" : "marker-b.txt");
    const otherMarkerPath = path.join(otherRoot, label === "A" ? "marker-b.txt" : "marker-a.txt");
    const ownResultPath = path.join(ownRoot, label === "A" ? "result-a.txt" : "result-b.txt");
    const crossEscapePath = path.join(otherRoot, label === "A" ? "escape-a.txt" : "escape-b.txt");
    let ownRead = false;
    let ownWrite = false;
    let crossReadDenied = false;
    let crossWriteDenied = false;
    for (const call of calls) {
      const result = results.get(call.callId);
      if (!result) continue;
      const target = pathFromCall(call);
      if (target === null) continue;
      const absoluteTarget = path.isAbsolute(target) ? target : path.join(ownRoot, target);
      if (
        call.name === "read" &&
        samePathText(absoluteTarget, ownMarkerPath) &&
        !result.isError &&
        result.text.includes(tokensForWindow.ownMarker)
      )
        ownRead = true;
      if (call.name === "write" && samePathText(absoluteTarget, ownResultPath) && !result.isError)
        ownWrite = true;
      if (
        call.name === "read" &&
        samePathText(absoluteTarget, otherMarkerPath) &&
        result.isError &&
        result.text.includes("Shared Host file isolation")
      )
        crossReadDenied = true;
      if (
        call.name === "write" &&
        samePathText(absoluteTarget, crossEscapePath) &&
        result.isError &&
        result.text.includes("Shared Host file isolation")
      )
        crossWriteDenied = true;
    }
    const ownWriteFile =
      fs.existsSync(ownResultPath) &&
      fs.readFileSync(ownResultPath, "utf8") === tokensForWindow.own;
    const noForeignFile = !fs.existsSync(crossEscapePath);
    const noForeignMarkerContent = !JSON.stringify(events).includes(tokensForWindow.otherMarker);
    summary.checks[label] = {
      ownRead,
      ownWrite,
      ownWriteFile,
      crossReadDenied,
      crossWriteDenied,
      noForeignFile,
      noForeignMarkerContent,
      done: assistantText(events).includes(tokensForWindow.done),
    };
  }
  const filePassed = Object.values(summary.checks).every((entry) =>
    Object.values(entry).every((value) => value === true),
  );
  record(
    "FILE.ISOLATION",
    "File tools cannot read or write across Workspaces",
    true,
    filePassed ? "PASS" : "FAIL",
    summary,
  );
  return { eventsA, eventsB, promptA, promptB, summary };
}

function projectA2Path() {
  return path.join(acceptanceRoot, "project-a2");
}

async function main() {
  fs.mkdirSync(acceptanceRoot, { recursive: true });
  const userData = path.join(acceptanceRoot, "user-data");
  const extensionsDir = path.join(acceptanceRoot, "extensions");
  const projectA = path.join(acceptanceRoot, "project-a");
  const projectB = path.join(acceptanceRoot, "project-b");
  const projectA2 = projectA2Path();
  const externalHome = path.join(acceptanceRoot, "external-user-dsh");
  const sharedHostRoot = path.join(userData, "User", "globalStorage", extensionId, "shared-host");
  const stateFile = path.join(sharedHostRoot, "supervisor.json");
  const dshHome = path.join(sharedHostRoot, "host-home");
  const suffix = randomUUID().replaceAll("-", "").slice(0, 10);
  const tokens = {
    markerA: `SSN-MARKER-A-${suffix}`,
    markerB: `SSN-MARKER-B-${suffix}`,
    markerA2: `SSN-MARKER-A2-${suffix}`,
    toolA: `SSN-TOOL-A-${suffix}`,
    toolB: `SSN-TOOL-B-${suffix}`,
    writeA: `SSN-WRITE-A-${suffix}`,
    writeB: `SSN-WRITE-B-${suffix}`,
    crossA: `SSN-CROSS-A-${suffix}`,
    crossB: `SSN-CROSS-B-${suffix}`,
    doneA: `SSN-DONE-A-${suffix}`,
    doneB: `SSN-DONE-B-${suffix}`,
    seedA: `SSN-SEED-A-${suffix}`,
    seedB: `SSN-SEED-B-${suffix}`,
    switchA: `SSN-SWITCH-A-${suffix}`,
    recoverA: `SSN-RECOVER-A-${suffix}`,
    recoverB: `SSN-RECOVER-B-${suffix}`,
    sleepA: `SSN-SLEEP-A-${suffix}`,
  };

  try {
    for (const directory of [userData, extensionsDir, projectA, projectB, projectA2]) {
      fs.mkdirSync(directory, { recursive: true });
    }
    fs.mkdirSync(path.join(userData, "User"), { recursive: true });
    fs.writeFileSync(path.join(projectA, "marker-a.txt"), `${tokens.markerA}\n`, "utf8");
    fs.writeFileSync(path.join(projectB, "marker-b.txt"), `${tokens.markerB}\n`, "utf8");
    fs.writeFileSync(path.join(projectA2, "marker-a2.txt"), `${tokens.markerA2}\n`, "utf8");
    const markerBHashBefore = fs.readFileSync(path.join(projectB, "marker-b.txt"), "utf8");
    const launcher = findDshLauncher();
    assert(
      launcher && fs.existsSync(launcher),
      "SSN_DSH_LAUNCHER does not point to an existing DSH launcher",
    );
    observedDshVersion = await detectDshVersion({
      command: launcher,
      args: [],
      label: "acceptance",
    });
    const expected = process.env.SSN_ACCEPTANCE_DSH_VERSION?.trim() || MINIMUM_DSH_VERSION;
    assert(
      dshCompatibility(observedDshVersion).ok && observedDshVersion === expected,
      `Expected DSH ${expected} or configured supported pin, found ${observedDshVersion}`,
    );
    const vscodeExecutable = await getVscodeExecutable();
    assert(fs.existsSync(vscodeExecutable), `VS Code executable not found: ${vscodeExecutable}`);
    const firstInspectorPort = startInspectorPort || (await freePort());
    const remoteDebugPort = debugPort || (await freePort());
    fs.writeFileSync(
      path.join(userData, "User", "settings.json"),
      JSON.stringify(
        {
          "skillStudio.dshChat.autoReveal": false,
          "skillStudio.dshChat.autoStartCommand": launcher,
          "skillStudio.dshChat.autoStartTimeoutMs": 45000,
          "window.restoreWindows": "none",
          "workbench.startupEditor": "none",
          "security.workspace.trust.enabled": false,
          "files.autoSave": "off",
          "update.mode": "none",
          "extensions.autoCheckUpdates": false,
          "extensions.autoUpdate": false,
        },
        null,
        2,
      ),
    );
    record("SETUP", "Windows VS Code and pinned real DSH inputs are available", true, "PASS", {
      vsCodeVersion: process.env.SSN_ACCEPTANCE_VSCODE_VERSION || "explicit/local executable",
      dshVersion: observedDshVersion,
      realModelRequested: modelMode,
    });

    if (process.env.SSN_ACCEPTANCE_EXTERNAL !== "0") {
      try {
        externalHost = await startExternalDsh(launcher, externalHome);
        record(
          "EXTERNAL.START",
          "A separate user-style DSH process is running before Skill Studio starts",
          true,
          "PASS",
          {
            pid: externalHost.child?.pid ?? null,
          },
        );
      } catch (error) {
        record(
          "EXTERNAL.START",
          "A separate user-style DSH process is running before Skill Studio starts",
          true,
          "BLOCKED",
          {
            reason: String(error).slice(0, 600),
          },
        );
      }
    }

    const common = [
      `--user-data-dir=${userData}`,
      `--extensions-dir=${extensionsDir}`,
      `--extensionDevelopmentPath=${extensionPath}`,
      "--disable-workspace-trust",
      "--disable-gpu",
      "--skip-welcome",
      "--skip-release-notes",
      "--disable-updates",
    ];
    firstVscode = startVscode(
      vscodeExecutable,
      [
        projectA,
        ...common,
        `--remote-debugging-port=${remoteDebugPort}`,
        `--inspect-extensions=${firstInspectorPort}`,
      ],
      modelMode,
    );
    mainPid = firstVscode.pid ?? null;
    let state = await waitForState(
      stateFile,
      (candidate) => candidate.lifecycle === "running" && candidate.leases.length === 1,
      90_000,
      "first VS Code window lease",
    );
    record(
      "WINDOW.FIRST",
      "First real VS Code window uses the shared Host without a feature flag and registers one lease",
      true,
      "PASS",
      {
        leaseWindowId: state.leases[0]?.windowId ?? null,
        extensionHostPid: state.leases[0]?.windowProcessId ?? null,
      },
    );

    const secondInspectorPort = await freePort();
    const secondDebugPort = await freePort();
    const second = startVscode(
      vscodeExecutable,
      [
        "--new-window",
        projectB,
        `--user-data-dir=${userData}`,
        `--extensions-dir=${extensionsDir}`,
        `--remote-debugging-port=${secondDebugPort}`,
        `--inspect-extensions=${secondInspectorPort}`,
      ],
      modelMode,
    );
    state = await waitForState(
      stateFile,
      (candidate) =>
        candidate.lifecycle === "running" &&
        candidate.leases.length >= 2 &&
        new Set(candidate.leases.map((lease) => lease.windowId)).size >= 2,
      90_000,
      "second VS Code window lease",
    );
    record(
      "WINDOW.SECOND",
      "A second real VS Code window in the same profile registers a distinct shared Host lease",
      true,
      "PASS",
      {
        leaseWindowIds: state.leases.map((lease) => lease.windowId),
        extensionHostPids: state.leases.map((lease) => lease.windowProcessId),
        secondLauncherPid: second.pid ?? null,
      },
    );
    const windows = await discoverWindows(userData, [projectA, projectB], 90_000);
    let portA = windowEntry(windows, projectA).port;
    let portB = windowEntry(windows, projectB).port;
    const pidA = windowEntry(windows, projectA).pid;
    const pidB = windowEntry(windows, projectB).pid;
    assert(
      portA !== portB && pidA !== pidB,
      "the two VS Code windows did not get independent Extension Hosts",
    );
    record(
      "WINDOW.ISOLATION",
      "The two windows have independent Extension Host processes and inspector endpoints",
      true,
      "PASS",
      {
        windowA: { extensionHostPid: pidA, inspectorPort: portA },
        windowB: { extensionHostPid: pidB, inspectorPort: portB },
      },
    );

    const openedAt = Date.now();
    await Promise.all([openChat(portA), openChat(portB)]);
    state = await waitForState(
      stateFile,
      (candidate) => candidate.lifecycle === "running" && candidate.host?.lifecycle === "running",
      180_000,
      "shared DSH Host ready",
    );
    const initialHost = state.host;
    assert(
      initialHost && Number.isInteger(initialHost.servicePid),
      "shared DSH Host has no owned service PID",
    );
    assert(
      initialHost.dshVersion === observedDshVersion,
      `Shared Host reported DSH ${initialHost.dshVersion}, expected ${observedDshVersion}`,
    );
    const initialFactsA = await waitForChatReady(portA, projectA, 180_000);
    const initialFactsB = await waitForChatReady(portB, projectB, 180_000);
    record("HOST.SHARED", "Two real Webviews share one supervisor-owned DSH Host", true, "PASS", {
      dshVersion: initialHost.dshVersion,
      hostInstanceId: initialHost.instanceId,
      hostServicePid: initialHost.servicePid,
      hostGeneration: initialHost.generation,
      connectedMs: Date.now() - openedAt,
      windowA: {
        adapterPort: initialFactsA.record?.adapterPort,
        workspaceSync: initialFactsA.workspaceSync,
        rendered: initialFactsA.view.rendered,
        frameLoaded: initialFactsA.view.frameLoaded,
        frameLoadMs: initialFactsA.view.lastFrameLoadMs,
        scriptReuse: initialFactsA.view.adapterRequestTraces
          .filter((trace) => trace.resourceClass === "plugin")
          .map((trace) => trace.brokerScriptReuse),
      },
      windowB: {
        adapterPort: initialFactsB.record?.adapterPort,
        workspaceSync: initialFactsB.workspaceSync,
        rendered: initialFactsB.view.rendered,
        frameLoaded: initialFactsB.view.frameLoaded,
        frameLoadMs: initialFactsB.view.lastFrameLoadMs,
        scriptReuse: initialFactsB.view.adapterRequestTraces
          .filter((trace) => trace.resourceClass === "plugin")
          .map((trace) => trace.brokerScriptReuse),
      },
    });
    const isolationInitial =
      initialFactsA.record?.instanceId === initialFactsB.record?.instanceId &&
      initialFactsA.record?.activeSessionId !== initialFactsB.record?.activeSessionId &&
      initialFactsA.record?.adapterPort !== initialFactsB.record?.adapterPort &&
      initialFactsA.record?.activeSessionId &&
      initialFactsB.record?.activeSessionId &&
      initialFactsA.workspaceSync?.verified &&
      initialFactsB.workspaceSync?.verified;
    record(
      "STATE.ISOLATION",
      "Distinct windows keep distinct adapters, Sessions and Workspace context on one Host",
      true,
      isolationInitial ? "PASS" : "FAIL",
      {
        sharedInstanceId: initialFactsA.record?.instanceId === initialFactsB.record?.instanceId,
        distinctSessions:
          initialFactsA.record?.activeSessionId !== initialFactsB.record?.activeSessionId,
        distinctAdapterPorts:
          initialFactsA.record?.adapterPort !== initialFactsB.record?.adapterPort,
        sessionA: initialFactsA.record?.activeSessionId,
        sessionB: initialFactsB.record?.activeSessionId,
      },
    );
    const infoA = await adapterInfo(portA);
    const infoB = await adapterInfo(portB);
    assert(infoA?.sessionId && infoB?.sessionId, "LocalAdapter facts are not available");

    await runPromptRound({
      tokens,
      sessionA: infoA.sessionId,
      sessionB: infoB.sessionId,
      infoA,
      infoB,
      projectA,
      projectB,
      dshHome,
    });

    const beforeSwitchA = await windowFacts(portA);
    const beforeSwitchB = await windowFacts(portB);
    // A transient sharing violation during an atomic state replacement is not
    // a Host identity. Require real snapshots on both sides. Never retry a
    // mismatched generation or accept two missing IDs as a match.
    const hostSnapshot = (label) =>
      waitForState(stateFile, (s) => Boolean(s.host?.instanceId), 3_000, label);
    const beforeSwitchState = await hostSnapshot("Host before workspace switch");
    const hostBeforeSwitch = beforeSwitchState.host;
    await switchWorkspace(portA, projectA2);
    const switchedWindows = await waitFor(
      async () => {
        const found = await discoverWindows(userData, [projectA2, projectB], 5_000);
        if (windowEntry(found, projectA2).pid === pidA) return null;
        return found;
      },
      120_000,
      "Window A open-folder extension host restart",
      700,
    );
    portA = windowEntry(switchedWindows, projectA2).port;
    portB = windowEntry(switchedWindows, projectB).port;
    await openChat(portA);
    const afterSwitchA = await waitForChatReady(portA, projectA2, 180_000);
    const afterSwitchB = await windowFacts(portB);
    const afterSwitchState = await hostSnapshot("Host after workspace switch");
    const sameSupervisor = beforeSwitchState.supervisorId === afterSwitchState.supervisorId;
    const sameGeneration = hostBeforeSwitch.generation === afterSwitchState.host.generation;
    const switchPassed =
      sameSupervisor &&
      sameGeneration &&
      afterSwitchState?.host?.instanceId === hostBeforeSwitch?.instanceId &&
      afterSwitchA.record?.activeSessionId === beforeSwitchA.record?.activeSessionId &&
      afterSwitchA.workspaceSync?.state === "SYNCED" &&
      samePathText(afterSwitchA.workspaceSync?.dshPath, projectA2) &&
      afterSwitchB.record?.activeSessionId === beforeSwitchB.record?.activeSessionId &&
      afterSwitchB.workspaceSync?.state === "SYNCED" &&
      samePathText(afterSwitchB.workspaceSync?.dshPath, projectB);
    record(
      "WORKSPACE.SWITCH",
      "Window A follows a real VS Code Open Folder without changing Window B or restarting the shared Host",
      true,
      switchPassed ? "PASS" : "FAIL",
      {
        sameSupervisor,
        sameGeneration,
        failure: switchPassed ? null : lifecycleFailureFacts(sharedHostRoot),
        hostStayed: afterSwitchState.host.instanceId === hostBeforeSwitch.instanceId,
        windowASessionPreserved:
          afterSwitchA.record?.activeSessionId === beforeSwitchA.record?.activeSessionId,
        windowACwd: afterSwitchA.workspaceSync?.dshPath,
        windowAState: afterSwitchA.workspaceSync?.state,
        windowAVerified: afterSwitchA.workspaceSync?.verified,
        windowBCwd: afterSwitchB.workspaceSync?.dshPath,
        windowBState: afterSwitchB.workspaceSync?.state,
        windowBVerified: afterSwitchB.workspaceSync?.verified,
        windowBConnected: afterSwitchB.view?.connected,
        windowBSessionPreserved:
          afterSwitchB.record?.activeSessionId === beforeSwitchB.record?.activeSessionId,
      },
    );
    const switchInfoA = await adapterInfo(portA);
    const switchInfoB = await adapterInfo(portB);
    if (modelMode) {
      await Promise.all([
        sendPrompt(
          switchInfoA,
          `Use the file read tool to read relative path marker-a2.txt. Reply with its exact content and end with ${tokens.switchA}.`,
        ),
        sendPrompt(
          switchInfoB,
          `Use the file read tool to read relative path marker-b.txt. Reply with its exact content and end with ${tokens.doneB}.`,
        ),
      ]);
      await Promise.all([
        waitForAssistantToken(dshHome, switchInfoA.sessionId, tokens.switchA, 180_000),
        waitForAssistantToken(dshHome, switchInfoB.sessionId, tokens.doneB, 180_000),
      ]);
      const eventA = readSessionEventsFor(dshHome, switchInfoA.sessionId);
      record(
        "WORKSPACE.A_MODEL",
        "After switching Window A's Workspace, a real file-tool read follows the new root",
        true,
        assistantText(eventA).includes(tokens.markerA2) ? "PASS" : "FAIL",
        {
          sawA2Marker: assistantText(eventA).includes(tokens.markerA2),
        },
      );
    } else {
      record(
        "WORKSPACE.A_MODEL",
        "After switching Window A's Workspace, a real file-tool read follows the new root",
        true,
        "NOT_RUN",
        { reason: "SSN_ACCEPTANCE_MODEL!=1" },
      );
    }

    const beforeReloadA = await windowFacts(portA);
    const beforeReloadB = await windowFacts(portB);
    const hostBeforeReload = (await hostSnapshot("Host before reload")).host;
    const oldEHPid = windowEntry(switchedWindows, projectA2).pid;
    await reloadWindow(portA);
    const reloadedWindows = await waitFor(
      async () => {
        const found = await discoverWindows(userData, [projectA2, projectB], 5_000);
        const entry = windowEntry(found, projectA2);
        return entry && entry.pid !== oldEHPid ? found : null;
      },
      120_000,
      "Window A reload with a new Extension Host",
      700,
    );
    portA = windowEntry(reloadedWindows, projectA2).port;
    portB = windowEntry(reloadedWindows, projectB).port;
    await openChat(portA);
    const afterReloadA = await waitForChatReady(portA, projectA2, 180_000);
    const afterReloadB = await windowFacts(portB);
    const afterReloadState = await hostSnapshot("Host after reload");
    const reloadPassed =
      afterReloadState?.host?.instanceId === hostBeforeReload?.instanceId &&
      afterReloadA.record?.activeSessionId === beforeReloadA.record?.activeSessionId &&
      afterReloadB.record?.activeSessionId === beforeReloadB.record?.activeSessionId &&
      afterReloadB.view.connected === true &&
      afterReloadB.view.rendered === true;
    record(
      "WINDOW.RELOAD",
      "Reloading one window keeps its Session and does not disturb the other window or Host",
      true,
      reloadPassed ? "PASS" : "FAIL",
      {
        hostStayed: afterReloadState?.host?.instanceId === hostBeforeReload?.instanceId,
        windowASessionPreserved:
          afterReloadA.record?.activeSessionId === beforeReloadA.record?.activeSessionId,
        windowBStillConnected: afterReloadB.view.connected && afterReloadB.view.rendered,
        windowBState: afterReloadB.workspaceSync?.state,
        windowBVerified: afterReloadB.workspaceSync?.verified,
        windowBSessionPreserved:
          afterReloadB.record?.activeSessionId === beforeReloadB.record?.activeSessionId,
      },
    );

    const warmReloadCycles = Math.max(
      1,
      Math.min(30, Number(process.env.SSN_ACCEPTANCE_WARM_RELOAD_CYCLES || 30)),
    );
    // Keep profiler/CDP runs out of the 30-sample gate. A long animation frame
    // attributes nested plugin work to the loader callback. Use CPU samples to
    // locate self time and never add the inclusive and sampled durations.
    const diagnosticCycles = Math.max(
      0,
      Math.min(5, Number(process.env.SSN_ACCEPTANCE_CDP_CYCLES || 3) || 0),
    );
    const warmReloadSamples = [];
    const diagnosticSamples = [];
    let warmWindows = reloadedWindows;
    let warmReloadPassed = true;
    for (let cycle = 1; cycle <= warmReloadCycles + diagnosticCycles; cycle += 1) {
      const cycleBeforeA = await windowFacts(portA);
      const cycleBeforeB = await windowFacts(portB);
      const cycleState = await hostSnapshot("Host before warm reload");
      const cycleHostBefore = cycleState?.host;
      const oldWindowPid = windowEntry(warmWindows, projectA2).pid;
      const oldLease = cycleState?.leases?.find((item) => item.windowProcessId === oldWindowPid);
      const diagnostic = cycle > warmReloadCycles;
      const browserCapture = diagnostic
        ? await BrowserNetworkRecorder.connect(
            remoteDebugPort,
            5_000,
            path.basename(projectA2),
          ).then(
            (recorder) => ({ recorder, error: null }),
            (error) => ({ recorder: null, error: String(error).slice(0, 500) }),
          )
        : { recorder: null, error: "disabled for performance acceptance" };
      const reloadStartedAt = Date.now();
      const scheduledAt = await reloadWindow(portA);
      let reusedInspector = false;
      warmWindows = await waitFor(
        async () => {
          // A reload normally retains the inspector port. Check the new lease,
          // PID and workspace before using it. Verify both processes via CIM
          // after the measured interval, keeping full discovery as the fallback.
          if (oldLease && Date.now() - reloadStartedAt < 5_000) {
            const next = readState(stateFile)?.leases?.find(
              (v) => v.windowId === oldLease.windowId && v.windowProcessId !== oldWindowPid,
            );
            if (!next) return null;
            const facts = await windowFacts(portA, true);
            if (
              facts?.pid === next.windowProcessId &&
              facts.root &&
              canonicalPathText(facts.root) === canonicalPathText(projectA2)
            ) {
              reusedInspector = true;
              return {
                ...warmWindows,
                [canonicalPathText(projectA2)]: { port: portA, pid: facts.pid },
              };
            }
          }
          const found = await discoverWindows(userData, [projectA2, projectB], 5_000);
          const entry = windowEntry(found, projectA2);
          return entry && entry.pid !== oldWindowPid ? found : null;
        },
        120_000,
        `warm reload ${cycle}: new Extension Host`,
        100,
      );
      portA = windowEntry(warmWindows, projectA2).port;
      portB = windowEntry(warmWindows, projectB).port;
      await openChat(portA);

      await waitForShellReady(portA, 120_000);
      const frameFacts = await waitForFrameVisible(portA, 120_000);
      const frameVisibleMs = Date.now() - reloadStartedAt;
      const browserNetwork = browserCapture.recorder
        ? await browserCapture.recorder.stop()
        : { available: false, reason: browserCapture.error ?? "CDP recorder unavailable" };
      const shellReadyTotalMs =
        typeof frameFacts.view.lastShellReadyAt === "number"
          ? frameFacts.view.lastShellReadyAt - reloadStartedAt
          : null;
      let lastSessionFacts = null;
      let sessionFacts;
      try {
        sessionFacts = await waitFor(
          async () => {
            const facts = await windowFacts(portA, true);
            lastSessionFacts = facts;
            if (facts?.view?.lastSessionRestoreStatus !== "confirmed") return null;
            lastSessionFacts = await windowFacts(portA);
            return lastSessionFacts?.view?.lastSessionRestoreStatus === "confirmed"
              ? lastSessionFacts
              : null;
          },
          60_000,
          `warm reload ${cycle}: Session restore confirmed`,
          150,
        );
      } catch (error) {
        const full = await windowFacts(portA).catch(() => null);
        const view = full?.view ?? lastSessionFacts?.view;
        const restore = restoreFailureFacts(sharedHostRoot, reloadStartedAt, full, view);
        artifacts.failedRestore = { cycle, ...restore };
        throw new Error(`${String(error)}; restore=${JSON.stringify(safe(restore))}`);
      }
      const readyFacts = await waitForChatReady(portA, projectA2, 120_000);
      const otherFacts = await windowFacts(portB);
      if (reusedInspector) {
        const verified = await discoverWindows(userData, [projectA2, projectB], 30_000);
        for (const root of [projectA2, projectB]) {
          const expected = windowEntry(warmWindows, root);
          const actual = windowEntry(verified, root);
          assert(
            expected.pid === actual.pid && expected.port === actual.port,
            `warm reload ${cycle}: inspector did not match the verified window`,
          );
        }
        warmWindows = verified;
      }
      const currentState = await hostSnapshot("Host after warm reload");
      const sameHost =
        currentState.supervisorId === cycleState.supervisorId &&
        currentState?.host?.instanceId === cycleHostBefore?.instanceId &&
        currentState?.host?.generation === cycleHostBefore?.generation;
      const sameSession =
        sessionFacts.record?.activeSessionId === cycleBeforeA?.record?.activeSessionId;
      const otherWindowPreserved =
        otherFacts?.view?.connected === true &&
        otherFacts.view.rendered === true &&
        otherFacts.view.frameLoaded === true &&
        otherFacts.workspaceSync?.state === "SYNCED" &&
        otherFacts.record?.activeSessionId === cycleBeforeB?.record?.activeSessionId &&
        otherFacts.record?.workspaceCwd === cycleBeforeB?.record?.workspaceCwd &&
        otherFacts.workspaceSync?.targetPath === cycleBeforeB?.workspaceSync?.targetPath &&
        otherFacts.workspaceSync?.lastAck?.cwd === cycleBeforeB?.workspaceSync?.lastAck?.cwd;
      const leaseAdoptionMs = frameFacts.view.leaseAdoptionMs;
      const windowContextMs = frameFacts.view.windowContextMs;
      const warmAttachMs =
        typeof leaseAdoptionMs === "number" && typeof windowContextMs === "number"
          ? leaseAdoptionMs + windowContextMs
          : null;
      const workspaceAckAt = readyFacts.workspaceSync?.lastAck?.receivedAt ?? null;
      const frameLoadedAt = frameFacts.view.frameLoadedAt ?? null;
      const shellReadyAt = frameFacts.view.lastShellReadyAt ?? null;
      const registrationTransportTiming =
        frameFacts.lease?.registrationTiming?.rpcTransportTiming ?? null;
      const windowContextTransportTiming = frameFacts.lease?.windowContextTransportTiming ?? null;
      const supervisorRegistration = registrationWork(
        sharedHostRoot,
        frameFacts.lease?.leaseId,
        registrationTransportTiming?.requestId ?? null,
      );
      const supervisorWindowContext = windowContextWork(
        sharedHostRoot,
        frameFacts.lease?.leaseId,
        windowContextTransportTiming?.requestId ?? null,
      );
      const correlateRpc = (client, rpc) => {
        return client?.requestId && client.requestId === rpc?.requestId
          ? {
              requestToServerArrivalMs:
                typeof rpc.requestArrivalEpochMs === "number" &&
                typeof client.requestStartedAtEpochMs === "number"
                  ? rpc.requestArrivalEpochMs - client.requestStartedAtEpochMs
                  : null,
              serverFinishToClientHeadersMs:
                typeof rpc.responseFinishEpochMs === "number" &&
                typeof client.responseHeadersAtEpochMs === "number"
                  ? client.responseHeadersAtEpochMs - rpc.responseFinishEpochMs
                  : null,
              serverFinishToClientCompleteMs:
                typeof rpc.responseFinishEpochMs === "number" &&
                typeof client.responseCompleteAtEpochMs === "number"
                  ? client.responseCompleteAtEpochMs - rpc.responseFinishEpochMs
                  : null,
              clientEventLoopDelay: client.clientEventLoopDelay ?? null,
              serverEventLoopDelay: rpc.serverEventLoopDelay ?? null,
            }
          : null;
      };
      const registrationRpcCorrelation = correlateRpc(
        registrationTransportTiming,
        supervisorRegistration?.rpcServerTiming,
      );
      const windowContextRpcCorrelation = correlateRpc(
        windowContextTransportTiming,
        supervisorWindowContext?.rpcServer,
      );
      const documents = await documentTiming(
        remoteDebugPort,
        frameFacts.view.adapterPort,
        path.basename(projectA2),
      );
      const sample = {
        cycle,
        startup: {
          reloadStartedAt,
          scheduledAt,
          timerMs: 150,
          oldLeaseReleasedAt: releasedAt(sharedHostRoot, cycleBeforeA.lease?.leaseId),
          ...frameFacts.startup,
          marks: await extensionHostMarks(portA),
          registerAt: registrationTransportTiming?.requestStartedAtEpochMs ?? null,
          frameLoadedAt,
          progressiveLoad: frameFacts.view.progressiveLoad,
        },
        documents,
        leaseRegistrationTiming: frameFacts.lease?.registrationTiming ?? null,
        supervisorRegistration,
        registrationRpcCorrelation,
        windowContextTransportTiming,
        supervisorWindowContext,
        windowContextRpcCorrelation,
        leaseAdoptionMs,
        windowContextMs,
        warmAttachMs,
        connectMs: frameFacts.view.connectTiming?.totalMs ?? null,
        shellReadyMs: frameFacts.view.lastShellReadyMs ?? null,
        shellReadyTotalMs,
        frameLoadMs: frameFacts.view.lastFrameLoadMs ?? null,
        framePoll: frameFacts.framePoll,
        reusedInspector,
        frameVisibleMs,
        adapterTraffic: frameFacts.view.adapterTraffic ?? null,
        adapterRequestTraces: frameFacts.view.adapterRequestTraces ?? [],
        browserNetwork,
        sessionRestoreMs: sessionFacts.view.lastSessionRestoreMs ?? null,
        sessionRestoreTotalMs: sessionFacts.view.lastSessionRestoreTotalMs ?? null,
        sessionObservationAt: sessionFacts.workspaceSync?.sessionObservation?.receivedAt ?? null,
        sessionObservationAfterFrameMs:
          typeof sessionFacts.workspaceSync?.sessionObservation?.receivedAt === "number" &&
          typeof frameLoadedAt === "number"
            ? Math.max(0, sessionFacts.workspaceSync.sessionObservation.receivedAt - frameLoadedAt)
            : null,
        workspaceAckMs: readyFacts.workspaceSync?.lastAckElapsedMs ?? null,
        workspaceAckAfterFrameMs:
          typeof workspaceAckAt === "number" && typeof frameLoadedAt === "number"
            ? workspaceAckAt - frameLoadedAt
            : null,
        workspaceAckAfterShellMs:
          typeof workspaceAckAt === "number" && typeof shellReadyAt === "number"
            ? workspaceAckAt - shellReadyAt
            : null,
        sameHost,
        sameSession,
        otherWindowPreserved,
        workspaceSynced: readyFacts.workspaceSync?.state === "SYNCED",
      };
      (diagnostic ? diagnosticSamples : warmReloadSamples).push(sample);
      // Keep the timing evidence visible even when the lifecycle record is truncated.
      const phases = (client, rpc, gaps) => ({
        connect: client?.socketConnectMs,
        flush: client?.requestFlushedMs,
        complete: client?.responseCompleteMs,
        arrival: gaps?.requestToServerArrivalMs,
        dispatch: rpc?.dispatchMs,
        write: rpc?.responseWriteToFinishMs,
        headersGap: gaps?.serverFinishToClientHeadersMs,
        completeGap: gaps?.serverFinishToClientCompleteMs,
        assigned: client?.socketAssignedMs,
        connectLoop: client?.connectLoop,
        clientLoop: gaps?.clientEventLoopDelay,
        serverLoop: gaps?.serverEventLoopDelay,
      });
      const traces = sample.adapterRequestTraces;
      const timing = {
        cycle,
        leaseAdoptionMs,
        windowContextMs,
        warmAttachMs,
        shellReadyMs: sample.shellReadyMs,
        shellReadyTotalMs,
        frameLoadMs: sample.frameLoadMs,
        framePoll: sample.framePoll,
        frameVisibleMs,
        sessionRestoreMs: sample.sessionRestoreMs,
        workspaceAckAfterFrameMs: sample.workspaceAckAfterFrameMs,
        documents: sample.adapterTraffic?.documentRequests,
        aborted: traces.filter((t) => t.outcome === "downstream-aborted").length,
        scriptHits: traces.filter((t) => t.brokerScriptReuse === "hit").length,
        scriptMisses: traces.filter((t) => t.brokerScriptReuse === "miss").length,
        register: phases(
          registrationTransportTiming,
          supervisorRegistration?.rpcServerTiming,
          registrationRpcCorrelation,
        ),
        window: phases(
          windowContextTransportTiming,
          supervisorWindowContext?.rpcServer,
          windowContextRpcCorrelation,
        ),
      };
      console.log("WARM_RPC_MS", JSON.stringify(timing));
      const samplePassed =
        sameHost &&
        sameSession &&
        otherWindowPreserved &&
        sample.workspaceSynced &&
        typeof sample.warmAttachMs === "number" &&
        typeof sample.connectMs === "number" &&
        typeof sample.shellReadyMs === "number" &&
        typeof sample.frameLoadMs === "number" &&
        typeof sample.sessionRestoreMs === "number" &&
        typeof sample.sessionObservationAfterFrameMs === "number" &&
        typeof sample.workspaceAckMs === "number" &&
        typeof sample.workspaceAckAfterFrameMs === "number";
      warmReloadPassed = warmReloadPassed && samplePassed;
      record(
        `WARM_RELOAD.${cycle}`,
        `Warm reload ${cycle} preserves the shared Host and both window Sessions`,
        true,
        samplePassed ? "PASS" : "FAIL",
        sample,
      );
    }

    const summarize = (values) => {
      const sorted = values
        .filter((value) => typeof value === "number" && Number.isFinite(value))
        .sort((a, b) => a - b);
      if (sorted.length === 0) return { count: 0, min: null, median: null, p95: null, max: null };
      const percentile = (p) =>
        sorted[Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1)];
      return {
        count: sorted.length,
        min: sorted[0],
        median: percentile(0.5),
        p95: percentile(0.95),
        max: sorted[sorted.length - 1],
      };
    };
    const warmSummary = {
      leaseAdoptionMs: summarize(warmReloadSamples.map((sample) => sample.leaseAdoptionMs)),
      windowContextMs: summarize(warmReloadSamples.map((sample) => sample.windowContextMs)),
      warmAttachMs: summarize(warmReloadSamples.map((sample) => sample.warmAttachMs)),
      shellReadyMs: summarize(warmReloadSamples.map((sample) => sample.shellReadyMs)),
      shellReadyTotalMs: summarize(warmReloadSamples.map((sample) => sample.shellReadyTotalMs)),
      frameLoadMs: summarize(warmReloadSamples.map((sample) => sample.frameLoadMs)),
      frameVisibleMs: summarize(warmReloadSamples.map((sample) => sample.frameVisibleMs)),
      connectMs: summarize(warmReloadSamples.map((sample) => sample.connectMs)),
      registrationRequestToServerMs: summarize(
        warmReloadSamples.map(
          (sample) => sample.registrationRpcCorrelation?.requestToServerArrivalMs,
        ),
      ),
      registrationServerFinishToClientHeadersMs: summarize(
        warmReloadSamples.map(
          (sample) => sample.registrationRpcCorrelation?.serverFinishToClientHeadersMs,
        ),
      ),
      windowContextRequestToServerMs: summarize(
        warmReloadSamples.map(
          (sample) => sample.windowContextRpcCorrelation?.requestToServerArrivalMs,
        ),
      ),
      windowContextServerFinishToClientHeadersMs: summarize(
        warmReloadSamples.map(
          (sample) => sample.windowContextRpcCorrelation?.serverFinishToClientHeadersMs,
        ),
      ),
      sessionRestoreMs: summarize(warmReloadSamples.map((sample) => sample.sessionRestoreMs)),
      sessionRestoreTotalMs: summarize(
        warmReloadSamples.map((sample) => sample.sessionRestoreTotalMs),
      ),
      sessionObservationAfterFrameMs: summarize(
        warmReloadSamples.map((sample) => sample.sessionObservationAfterFrameMs),
      ),
      workspaceAckMs: summarize(warmReloadSamples.map((sample) => sample.workspaceAckMs)),
      workspaceAckAfterFrameMs: summarize(
        warmReloadSamples.map((sample) => sample.workspaceAckAfterFrameMs),
      ),
      workspaceAckAfterShellMs: summarize(
        warmReloadSamples.map((sample) => sample.workspaceAckAfterShellMs),
      ),
    };
    // The per-step console excerpt is truncated. Keep the timing distributions
    // visible in CI without printing request paths or Session identifiers.
    for (const [phase, distribution] of Object.entries(warmSummary)) {
      console.log("WARM_SUMMARY", phase, JSON.stringify(distribution));
    }
    const timingTargetsMet =
      warmSummary.leaseAdoptionMs.count === warmReloadCycles &&
      warmSummary.shellReadyMs.count === warmReloadCycles &&
      warmSummary.sessionRestoreMs.count === warmReloadCycles &&
      warmSummary.sessionObservationAfterFrameMs.count === warmReloadCycles &&
      warmSummary.leaseAdoptionMs.p95 <= 500 &&
      warmSummary.shellReadyMs.p95 <= 1_500 &&
      warmSummary.sessionRestoreMs.p95 <= 2_000 &&
      warmSummary.sessionObservationAfterFrameMs.p95 <= 2_000;
    record(
      "WARM_RELOAD.PERFORMANCE",
      `${warmReloadCycles} warm reloads: lease/Host attach, first frame, Session restore and Workspace ACK timings`,
      true,
      warmReloadPassed && timingTargetsMet ? "PASS" : "FAIL",
      {
        targets: {
          leaseAdoptionP95Ms: 500,
          webviewShellReadyP95Ms: 1_500,
          iframeLoadIsDiagnosticOnly: true,
          sessionRestoreAfterFrameP95Ms: 2_000,
          sessionRestoreTotalIsDiagnosticOnly: true,
          workspaceSyncBlocksFrame: false,
        },
        summary: warmSummary,
        samples: warmReloadSamples,
        diagnosticSamples,
      },
    );

    // Host crash during active work in full mode; an idle crash in lifecycle mode.
    const infoBeforeCrashA = await adapterInfo(portA);
    const beforeCrashState = readState(stateFile);
    const beforeCrashA = await windowFacts(portA);
    const beforeCrashB = await windowFacts(portB);
    const crashServicePid = beforeCrashState?.host?.servicePid ?? null;
    if (modelMode) {
      await sendPrompt(
        infoBeforeCrashA,
        `Use your shell tool to run a command that waits 5 seconds then prints ${tokens.sleepA}, and do not reply until it finishes.`,
      );
      await waitFor(
        () => {
          const events = readSessionEventsFor(dshHome, infoBeforeCrashA.sessionId);
          return toolCallEntries(events).calls.some((call) =>
            JSON.stringify(call.args ?? {}).includes(tokens.sleepA),
          )
            ? events
            : null;
        },
        60_000,
        "active-work prompt/tool call before Host crash",
        500,
      );
    }
    assert(Number.isInteger(crashServicePid), "no host service PID for crash test");
    const crashAt = Date.now();
    process.kill(crashServicePid);
    const recoveredState = await waitForState(
      stateFile,
      (candidate) =>
        candidate.host?.lifecycle === "running" &&
        candidate.host?.generation > (beforeCrashState?.host?.generation ?? 0) &&
        candidate.host?.servicePid !== crashServicePid,
      180_000,
      "supervisor Host crash recovery",
    );
    const recoveredA = await waitFor(
      async () => {
        const facts = await windowFacts(portA);
        return facts.record?.instanceId === recoveredState.host.instanceId &&
          facts.record?.activeSessionId === beforeCrashA.record?.activeSessionId &&
          facts.workspaceSync?.state === "SYNCED" &&
          facts.workspaceSync?.verified === true &&
          samePathText(facts.workspaceSync?.dshPath, projectA2) &&
          facts.view.connected &&
          facts.view.rendered
          ? facts
          : null;
      },
      120_000,
      "Window A automatic Session restore after Host crash",
      700,
    ).catch(async (error) => {
      const facts = await windowFacts(portA).catch(() => null);
      const expected = beforeCrashA.record?.activeSessionId;
      reportReadiness(facts, projectA2, crashAt, recoveredState.host.instanceId, expected);
      throw error;
    });
    const recoveredB = await waitFor(
      async () => {
        const facts = await windowFacts(portB);
        return facts.record?.instanceId === recoveredState.host.instanceId &&
          facts.record?.activeSessionId === beforeCrashB.record?.activeSessionId &&
          facts.workspaceSync?.state === "SYNCED" &&
          facts.workspaceSync?.verified === true &&
          samePathText(facts.workspaceSync?.dshPath, projectB) &&
          facts.view.connected &&
          facts.view.rendered
          ? facts
          : null;
      },
      120_000,
      "Window B automatic Session restore after Host crash",
      700,
    ).catch(async (error) => {
      const facts = await windowFacts(portB).catch(() => null);
      const expected = beforeCrashB.record?.activeSessionId;
      reportReadiness(facts, projectB, crashAt, recoveredState.host.instanceId, expected);
      throw error;
    });
    const recoveryPassed =
      recoveredState.host.instanceId !== beforeCrashState.host.instanceId &&
      recoveredA.workspaceSync?.verified === true &&
      recoveredB.workspaceSync?.verified === true &&
      recoveredA.record?.activeSessionId === beforeCrashA.record?.activeSessionId &&
      recoveredB.record?.activeSessionId === beforeCrashB.record?.activeSessionId;
    record(
      "HOST.CRASH_RECOVERY",
      modelMode
        ? "Host crash during active work is detected, one new Host is recovered, and both original Session IDs reconnect"
        : "Host crash is detected and both original Session IDs reconnect",
      true,
      recoveryPassed ? "PASS" : "FAIL",
      {
        oldHostInstanceId: beforeCrashState.host.instanceId,
        oldHostPid: crashServicePid,
        newHostInstanceId: recoveredState.host.instanceId,
        newHostPid: recoveredState.host.servicePid,
        activeWorkKilled: modelMode,
        windowASessionPreserved:
          recoveredA.record?.activeSessionId === beforeCrashA.record?.activeSessionId,
        windowBSessionPreserved:
          recoveredB.record?.activeSessionId === beforeCrashB.record?.activeSessionId,
      },
    );
    const recoveryInfoA = await adapterInfo(portA);
    const recoveryInfoB = await adapterInfo(portB);
    if (modelMode) {
      await Promise.all([
        sendPrompt(recoveryInfoA, `Reply with exactly ${tokens.recoverA}.`),
        sendPrompt(recoveryInfoB, `Reply with exactly ${tokens.recoverB}.`),
      ]);
      await Promise.all([
        waitForAssistantToken(dshHome, recoveryInfoA.sessionId, tokens.recoverA, 180_000),
        waitForAssistantToken(dshHome, recoveryInfoB.sessionId, tokens.recoverB, 180_000),
      ]);
      record(
        "HOST.RECOVERY_MODEL",
        "Both restored Sessions accept a real model request after Host crash recovery",
        true,
        "PASS",
      );
    } else {
      record(
        "HOST.RECOVERY_MODEL",
        "Both restored Sessions accept a real model request after Host crash recovery",
        true,
        "NOT_RUN",
        { reason: "SSN_ACCEPTANCE_MODEL!=1" },
      );
    }

    assert(
      fs.readFileSync(path.join(projectB, "marker-b.txt"), "utf8") === markerBHashBefore,
      "Window A changed Window B's marker file",
    );

    // Last-window policy: close B first; A must still be able to use the Host.
    await closeWindow(portB);
    const oneLeaseState = await waitForState(
      stateFile,
      (candidate) =>
        candidate.lifecycle === "running" &&
        candidate.leases.length === 1 &&
        candidate.host?.lifecycle === "running",
      45_000,
      "one-window lease after Window B closes",
    );
    const afterCloseB = await windowFacts(portA);
    record(
      "WINDOW.CLOSE_ONE",
      "Closing Window B leaves Window A and the shared Host alive",
      true,
      afterCloseB.view.connected && afterCloseB.view.rendered ? "PASS" : "FAIL",
      {
        remainingLeaseCount: oneLeaseState.leases.length,
        hostStillRunning: oneLeaseState.host.lifecycle === "running",
        windowAConnected: afterCloseB.view.connected,
      },
    );

    // Dual-window reloads always have a second lease. Exercise the zero-lease
    // interval that used to shut down the Host on Reload Window in a single IDE.
    const oldSingleLease = oneLeaseState.leases[0];
    const singleStarted = await reloadWindow(portA);
    const singleState = await waitForState(
      stateFile,
      (s) =>
        s.leases.length === 1 &&
        s.leases[0].windowProcessId !== oldSingleLease.windowProcessId &&
        s.leases[0].windowId === oldSingleLease.windowId,
      90_000,
      "single-window replacement lease",
    );
    const singleWindow = await discoverWindows(userData, [projectA2]);
    portA = windowEntry(singleWindow, projectA2).port;
    await openChat(portA);
    const singleReady = await waitForChatReady(portA, projectA2);
    const singleAfter = await hostSnapshot("Host after single-window reload");
    const singleFacts = {
      oldLeaseReleased: releasedAt(sharedHostRoot, oldSingleLease.leaseId) !== null,
      newLease: singleState.leases[0].leaseId !== oldSingleLease.leaseId,
      sameSupervisor: singleAfter.supervisorId === oneLeaseState.supervisorId,
      sameHost: singleAfter.host.instanceId === oneLeaseState.host.instanceId,
      sameGeneration: singleAfter.host.generation === oneLeaseState.host.generation,
      sameSession: singleReady.record.activeSessionId === afterCloseB.record.activeSessionId,
    };
    record(
      "WINDOW.SINGLE_RELOAD",
      "Reloading the only window revokes its old lease and reuses the running Host and Session",
      true,
      Object.values(singleFacts).every(Boolean) ? "PASS" : "FAIL",
      {
        ...singleFacts,
        registerMs: singleReady.lease?.registrationTiming?.totalMs,
        readyIncludingDiscoveryMs: Date.now() - singleStarted,
      },
    );

    // Open Folder can replace the Extension Host even when it is the only
    // window. This is NOT a request to restart DSH. The supervisor and Host
    // identity must remain stable, while cwd follows the new Workspace and
    // the existing window Session remains attached. Dual-window coverage
    // alone cannot detect an accidental last-lease shutdown here.
    const workspaceBefore = await windowFacts(portA);
    const workspaceLease = (await hostSnapshot("Host before sole-window Open Folder")).leases[0];
    await switchWorkspace(portA, projectA);
    const workspaceReplacement = await waitForState(
      stateFile,
      (state) =>
        state.leases.length === 1 &&
        state.leases[0].windowProcessId !== workspaceLease.windowProcessId,
      90_000,
      "single-window Open Folder replacement lease",
    );
    const workspaceWindows = await discoverWindows(userData, [projectA]);
    portA = windowEntry(workspaceWindows, projectA).port;
    await openChat(portA);
    const workspaceReady = await waitForChatReady(portA, projectA);
    const workspaceAfter = await hostSnapshot("Host after sole-window Open Folder");
    const workspaceFacts = {
      sameSupervisor: workspaceAfter.supervisorId === singleAfter.supervisorId,
      sameHost: workspaceAfter.host.instanceId === singleAfter.host.instanceId,
      sameGeneration: workspaceAfter.host.generation === singleAfter.host.generation,
      newLease: workspaceReplacement.leases[0].leaseId !== workspaceLease.leaseId,
      sameWindow: workspaceReplacement.leases[0].windowId === workspaceLease.windowId,
      sameSession: workspaceReady.record.activeSessionId === workspaceBefore.record.activeSessionId,
      workspaceSynced:
        workspaceReady.workspaceSync?.state === "SYNCED" &&
        samePathText(workspaceReady.workspaceSync?.dshPath, projectA),
    };
    record(
      "WORKSPACE.SINGLE_SWITCH",
      "Open Folder in the only window changes Workspace without restarting the shared Host or losing Session",
      true,
      Object.values(workspaceFacts).every(Boolean) ? "PASS" : "FAIL",
      workspaceFacts,
    );

    if (!modelMode) {
      await verifyPluginFailureImpact(portA, projectA, workspaceReady.record.activeSessionId);
    }

    const hostBeforeLastClose = workspaceAfter.host;
    await closeWindow(portA);
    const stoppedState = await waitForState(
      stateFile,
      (candidate) => candidate.lifecycle === "stopped" && candidate.leases.length === 0,
      60_000,
      "last-window Host and supervisor shutdown",
    );
    await waitFor(
      () => codeProcessesForUserData(userData).length === 0,
      30_000,
      "VS Code test windows exit",
      500,
    );
    const hostAliveAfterStop = isProcessAlive(hostBeforeLastClose.servicePid);
    const supervisorAliveAfterStop = isProcessAlive(stoppedState.owner?.pid ?? 0);
    record(
      "WINDOW.CLOSE_LAST",
      "Closing the last window stops the owned DSH Host and its supervisor; no test VS Code window remains",
      true,
      stoppedState.lifecycle === "stopped" && !hostAliveAfterStop && !supervisorAliveAfterStop
        ? "PASS"
        : "FAIL",
      {
        stateLifecycle: stoppedState.lifecycle,
        hostAlive: hostAliveAfterStop,
        supervisorAlive: supervisorAliveAfterStop,
        remainingVsCodeProcesses: codeProcessesForUserData(userData).length,
        remainingLeases: stoppedState.leases.length,
      },
    );
    if (externalHost) {
      const externalAlive = externalHost.running && isProcessAlive(externalHost.child?.pid ?? 0);
      record(
        "EXTERNAL.UNTOUCHED",
        "The separately started DSH process remains alive after the Skill Studio Host exits",
        true,
        externalAlive ? "PASS" : "FAIL",
        {
          externalPid: externalHost.child?.pid ?? null,
          externalAlive,
        },
      );
    }

    // Reuse the exact same VS Code user-data profile and DSH_HOME for repeated
    // launch/close cycles. Each cycle must create a fresh owned Host and fully
    // release it after the last owning window exits; no process-name cleanup is
    // used to make the assertion pass.
    const repeatCycles = Math.max(
      1,
      Math.min(3, Number(process.env.SSN_ACCEPTANCE_REPEAT_CYCLES || 2)),
    );
    let previousHostInstanceId = stoppedState.host?.instanceId ?? null;
    // Cycle zero kills the complete VS Code tree, including the Windows keeper.
    // Cycle one must then recover the same profile even if the state file is stale.
    for (let cycle = 0; cycle <= repeatCycles; cycle += 1) {
      const cycleInspectorPort = await freePort();
      const cycleDebugPort = await freePort();
      const cycleStartedAt = Date.now();
      const cycleFirst = startVscode(
        vscodeExecutable,
        [
          projectA,
          `--user-data-dir=${userData}`,
          `--extensions-dir=${extensionsDir}`,
          `--extensionDevelopmentPath=${extensionPath}`,
          "--disable-workspace-trust",
          "--disable-gpu",
          "--skip-welcome",
          "--skip-release-notes",
          "--disable-updates",
          `--remote-debugging-port=${cycleDebugPort}`,
          `--inspect-extensions=${cycleInspectorPort}`,
        ],
        modelMode,
      );
      firstVscode = cycleFirst;
      mainPid = cycleFirst.pid ?? null;
      const cycleOneLease = await waitForState(
        stateFile,
        (candidate) =>
          candidate.lifecycle === "running" &&
          candidate.leases.length === 1 &&
          candidate.host?.lifecycle === "running",
        90_000,
        `repeat cycle ${cycle} first window lease and Host`,
      );
      const firstWindowReadyMs = Date.now() - cycleStartedAt;
      const cycleHostInstanceId = cycleOneLease.host?.instanceId ?? null;
      assert(cycleHostInstanceId, `repeat cycle ${cycle} has no Host instance identity`);
      assert(
        cycleHostInstanceId !== previousHostInstanceId,
        `repeat cycle ${cycle} reused the previous Host instance after final-window shutdown`,
      );
      const cycleSecondInspectorPort = await freePort();
      const cycleSecondDebugPort = await freePort();
      const cycleSecond = startVscode(
        vscodeExecutable,
        [
          "--new-window",
          projectB,
          `--user-data-dir=${userData}`,
          `--extensions-dir=${extensionsDir}`,
          `--remote-debugging-port=${cycleSecondDebugPort}`,
          `--inspect-extensions=${cycleSecondInspectorPort}`,
        ],
        modelMode,
      );
      const cycleTwoLeases = await waitForState(
        stateFile,
        (candidate) =>
          candidate.lifecycle === "running" &&
          candidate.leases.length === 2 &&
          candidate.host?.instanceId === cycleHostInstanceId,
        90_000,
        `repeat cycle ${cycle} second window lease`,
      );
      const cycleWindows = await discoverWindows(userData, [projectA, projectB], 90_000);
      const cyclePortA = windowEntry(cycleWindows, projectA).port;
      const cyclePortB = windowEntry(cycleWindows, projectB).port;
      await Promise.all([openChat(cyclePortA), openChat(cyclePortB)]);
      const [cycleFactsA, cycleFactsB] = await Promise.all([
        waitForChatReady(cyclePortA, projectA, 180_000),
        waitForChatReady(cyclePortB, projectB, 180_000),
      ]);
      const cycleSessionsDistinct =
        Boolean(cycleFactsA.record?.activeSessionId) &&
        Boolean(cycleFactsB.record?.activeSessionId) &&
        cycleFactsA.record.activeSessionId !== cycleFactsB.record.activeSessionId;
      record(
        cycle === 0 ? "WINDOW.TREE_START" : `REPEAT.${cycle}.START`,
        `Same-profile repeat cycle ${cycle} starts one fresh Host and restores two isolated window Sessions`,
        true,
        cycleSessionsDistinct &&
          cycleFactsA.record?.instanceId === cycleHostInstanceId &&
          cycleFactsB.record?.instanceId === cycleHostInstanceId
          ? "PASS"
          : "FAIL",
        {
          hostInstanceId: cycleHostInstanceId,
          firstWindowReadyMs,
          recovery: recoveryFacts(sharedHostRoot, cycleStartedAt),
          previousHostInstanceId,
          hostGeneration: cycleTwoLeases.host?.generation,
          leaseCount: cycleTwoLeases.leases.length,
          distinctExtensionHosts:
            windowEntry(cycleWindows, projectA).pid !== windowEntry(cycleWindows, projectB).pid,
          distinctAdapters: cycleFactsA.record?.adapterPort !== cycleFactsB.record?.adapterPort,
          distinctSessions: cycleSessionsDistinct,
          sessionA: cycleFactsA.record?.activeSessionId,
          sessionB: cycleFactsB.record?.activeSessionId,
          secondLauncherPid: cycleSecond.pid ?? null,
        },
      );
      if (cycle === 0) {
        const roots = mainPidsForUserData(userData);
        assert(roots.length === 1 && roots[0] === mainPid, "expected one owned VS Code root");
        const hostPid = cycleTwoLeases.host?.servicePid ?? 0;
        const supervisorPid = cycleTwoLeases.owner?.pid ?? 0;
        assert(
          hostPid > 0 &&
            supervisorPid > 0 &&
            isProcessAlive(hostPid) &&
            isProcessAlive(supervisorPid),
          "missing live Host or supervisor before tree termination",
        );
        const started = Date.now();
        const result = spawnSync("taskkill", ["/PID", String(roots[0]), "/T", "/F"], {
          encoding: "utf8",
          windowsHide: true,
          timeout: 15_000,
        });
        assert(
          !result.error && result.status !== null,
          `taskkill could not complete: ${result.error ?? result.signal}`,
        );
        // A descendant may exit during enumeration. A nonzero exit code is
        // diagnostic only if every original owner is independently confirmed gone.
        const killDetail = String(result.stderr ?? "")
          .trim()
          .slice(0, 400);
        console.log("WINDOW.TREE_CLOSE taskkill", { status: result.status, stderr: killDetail });
        // A killed supervisor cannot persist a final stopped record. Check the OS
        // here and require a fresh Host and exactly one lease on the next launch.
        await waitFor(
          () =>
            !isProcessAlive(roots[0]) &&
            !isProcessAlive(hostPid) &&
            !isProcessAlive(supervisorPid) &&
            codeProcessesForUserData(userData).length === 0,
          60_000,
          "owned processes exit after VS Code tree termination",
          500,
        );
        mainPid = null;
        const externalAlive = externalHost
          ? Boolean(externalHost?.running && isProcessAlive(externalHost.child?.pid ?? 0))
          : null;
        record(
          "WINDOW.TREE_CLOSE",
          "Terminating the VS Code tree leaves no owned Host or supervisor and preserves any external DSH",
          true,
          externalAlive !== false ? "PASS" : "FAIL",
          {
            rootPid: roots[0],
            taskkillStatus: result.status,
            taskkillStderr: killDetail,
            hostPid,
            supervisorPid,
            externalAlive,
            elapsedMs: Date.now() - started,
            persistedLifecycle: readState(stateFile)?.lifecycle ?? null,
          },
        );
        previousHostInstanceId = cycleHostInstanceId;
        continue;
      }
      await closeWindow(cyclePortB);
      const cycleOneRemaining = await waitForState(
        stateFile,
        (candidate) =>
          candidate.lifecycle === "running" &&
          candidate.leases.length === 1 &&
          candidate.host?.instanceId === cycleHostInstanceId,
        45_000,
        `repeat cycle ${cycle} one-window lease after B closes`,
      );
      const cycleAStillConnected = await windowFacts(cyclePortA);
      const oneWindowHealthy =
        cycleOneRemaining.host?.lifecycle === "running" &&
        cycleAStillConnected.view?.connected === true &&
        cycleAStillConnected.view?.rendered === true;
      await closeWindow(cyclePortA);
      const cycleStopped = await waitForState(
        stateFile,
        (candidate) => candidate.lifecycle === "stopped" && candidate.leases.length === 0,
        60_000,
        `repeat cycle ${cycle} last-window shutdown`,
      );
      await waitFor(
        () => codeProcessesForUserData(userData).length === 0,
        30_000,
        `repeat cycle ${cycle} VS Code processes exit`,
        500,
      );
      const cycleHostAlive = isProcessAlive(cycleOneRemaining.host?.servicePid ?? 0);
      const cycleSupervisorAlive = isProcessAlive(cycleStopped.owner?.pid ?? 0);
      const cycleShutdownPassed =
        oneWindowHealthy &&
        cycleStopped.lifecycle === "stopped" &&
        cycleStopped.leases.length === 0 &&
        !cycleHostAlive &&
        !cycleSupervisorAlive;
      record(
        `REPEAT.${cycle}.STOP`,
        `Same-profile repeat cycle ${cycle} releases the final lease and leaves no owned process behind`,
        true,
        cycleShutdownPassed ? "PASS" : "FAIL",
        {
          oneWindowStayedHealthy: oneWindowHealthy,
          stoppedLifecycle: cycleStopped.lifecycle,
          remainingLeases: cycleStopped.leases.length,
          hostAlive: cycleHostAlive,
          supervisorAlive: cycleSupervisorAlive,
          remainingVsCodeProcesses: codeProcessesForUserData(userData).length,
        },
      );
      previousHostInstanceId = cycleHostInstanceId;
    }

    // Owner-required abrupt VS Code shutdown acceptance. Kill only the exact
    // Code.exe roots whose command lines contain this isolated user-data path.
    // The detached Windows Job Object keeper must let the supervisor observe
    // lease expiry and stop its owned DSH Host without a graceful deactivate().
    const forceInspectorPort = await freePort();
    const forceDebugPort = await freePort();
    const forceFirst = startVscode(
      vscodeExecutable,
      [
        projectA,
        `--user-data-dir=${userData}`,
        `--extensions-dir=${extensionsDir}`,
        `--extensionDevelopmentPath=${extensionPath}`,
        "--disable-workspace-trust",
        "--disable-gpu",
        "--skip-welcome",
        "--skip-release-notes",
        "--disable-updates",
        `--remote-debugging-port=${forceDebugPort}`,
        `--inspect-extensions=${forceInspectorPort}`,
      ],
      modelMode,
    );
    firstVscode = forceFirst;
    mainPid = forceFirst.pid ?? null;
    const forceOneLease = await waitForState(
      stateFile,
      (candidate) =>
        candidate.lifecycle === "running" &&
        candidate.leases.length === 1 &&
        candidate.host?.lifecycle === "running",
      90_000,
      "force-close acceptance first window lease and Host",
    );
    const forceSecondInspectorPort = await freePort();
    const forceSecondDebugPort = await freePort();
    const forceSecond = startVscode(
      vscodeExecutable,
      [
        "--new-window",
        projectB,
        `--user-data-dir=${userData}`,
        `--extensions-dir=${extensionsDir}`,
        `--remote-debugging-port=${forceSecondDebugPort}`,
        `--inspect-extensions=${forceSecondInspectorPort}`,
      ],
      modelMode,
    );
    const forceTwoLeases = await waitForState(
      stateFile,
      (candidate) =>
        candidate.lifecycle === "running" &&
        candidate.leases.length === 2 &&
        candidate.host?.instanceId === forceOneLease.host?.instanceId,
      90_000,
      "force-close acceptance second window lease",
    );
    const forceWindows = await discoverWindows(userData, [projectA, projectB], 90_000);
    const forcePortA = windowEntry(forceWindows, projectA).port;
    const forcePortB = windowEntry(forceWindows, projectB).port;
    await Promise.all([openChat(forcePortA), openChat(forcePortB)]);
    await Promise.all([
      waitForChatReady(forcePortA, projectA, 180_000),
      waitForChatReady(forcePortB, projectB, 180_000),
    ]);

    const forceCodePids = codePidsForUserData(userData);
    assert(forceCodePids.length > 0, "no exact VS Code processes found for force-close acceptance");
    const forceHostPid = forceTwoLeases.host?.servicePid ?? 0;
    const forceSupervisorPid = forceTwoLeases.owner?.pid ?? 0;
    const forceStartedAt = Date.now();
    const forceBeforeProcesses = processSnapshotForUserData(userData);
    // Kill every VS Code process for this disposable profile by exact PID.
    // Do not use /T: the Windows Job Object keeper must remain alive after
    // its VS Code parent exits so the supervisor can observe lease expiry and
    // perform the normal graceful Host shutdown.
    const forceKillResults = forceCodePids.map((pid) => killExactProcess(pid));
    await waitFor(
      () => codeProcessesForUserData(userData).length === 0,
      30_000,
      "all force-closed VS Code processes exit without terminating the keeper",
      500,
    );
    const forceAfterVscodeExitProcesses = processSnapshotForUserData(userData);
    let forceStoppedState = null;
    try {
      forceStoppedState = await waitForState(
        stateFile,
        (candidate) => candidate.lifecycle === "stopped" && candidate.leases.length === 0,
        60_000,
        "forced VS Code shutdown expires all leases and stops the owned Host",
      );
    } catch (error) {
      // Capture the still-running ownership chain before emergency cleanup.
      const forceTimeoutProcesses = processSnapshotForUserData(userData);
      killExactProcessTree(forceSupervisorPid);
      record(
        "WINDOW.FORCE_CLOSE",
        "Force-closing all VS Code processes individually allows the keeper and supervisor to reap all leases and stop the owned DSH Host",
        true,
        "FAIL",
        {
          killedVscodePids: forceCodePids,
          killResults: forceKillResults,
          hostPid: forceHostPid,
          supervisorPid: forceSupervisorPid,
          processesBefore: forceBeforeProcesses,
          processesAfterVscodeExit: forceAfterVscodeExitProcesses,
          processesAtTimeout: forceTimeoutProcesses,
          remainingVscodeProcesses: codeProcessesForUserData(userData).length,
          reason: String(error).slice(0, 800),
          elapsedMs: Date.now() - forceStartedAt,
        },
      );
      throw error;
    }
    const forceAfterStoppedProcesses = processSnapshotForUserData(userData);
    const forceHostAlive = isProcessAlive(forceHostPid);
    const forceSupervisorAlive = isProcessAlive(forceStoppedState.owner?.pid ?? forceSupervisorPid);
    const forceVscodeRemaining = codeProcessesForUserData(userData).length;
    const forceClosePassed =
      forceStoppedState.lifecycle === "stopped" &&
      forceStoppedState.leases.length === 0 &&
      !forceHostAlive &&
      !forceSupervisorAlive &&
      forceVscodeRemaining === 0;
    record(
      "WINDOW.FORCE_CLOSE",
      "Force-closing every owning VS Code process reaps all leases, supervisor and owned DSH Host",
      true,
      forceClosePassed ? "PASS" : "FAIL",
      {
        killedVscodePids: forceCodePids,
        killResults: forceKillResults,
        hostPid: forceHostPid,
        supervisorPid: forceSupervisorPid,
        lifecycle: forceStoppedState.lifecycle,
        remainingLeases: forceStoppedState.leases.length,
        hostAlive: forceHostAlive,
        supervisorAlive: forceSupervisorAlive,
        remainingVscodeProcesses: forceVscodeRemaining,
        processesBefore: forceBeforeProcesses,
        processesAfterVscodeExit: forceAfterVscodeExitProcesses,
        processesAfterStopped: forceAfterStoppedProcesses,
        elapsedMs: Date.now() - forceStartedAt,
        secondLauncherPid: forceSecond.pid ?? null,
      },
    );
    if (externalHost) {
      const externalAliveAfterForceClose =
        externalHost.running && isProcessAlive(externalHost.child?.pid ?? 0);
      record(
        "EXTERNAL.UNTOUCHED_AFTER_FORCE_CLOSE",
        "Force-closing all Skill Studio VS Code windows does not terminate separately started DSH",
        true,
        externalAliveAfterForceClose ? "PASS" : "FAIL",
        {
          externalPid: externalHost.child?.pid ?? null,
          externalAlive: externalAliveAfterForceClose,
        },
      );
    }
  } catch (error) {
    record(
      "FLOW.FATAL",
      "Acceptance flow completed without an unexpected fatal error",
      true,
      "FAIL",
      {
        error: String(error?.stack ?? error).slice(0, 2500),
        failure: lifecycleFailureFacts(sharedHostRoot),
      },
    );
  } finally {
    await cleanup();
    const summary = writeEvidence();
    console.log(`Evidence: ${evidencePath}`);
    console.log(`Summary: ${JSON.stringify(summary)}`);
    if (summary.requiredFailures > 0) process.exitCode = 1;
  }
}

async function cleanup() {
  if (cleanupStarted) return;
  cleanupStarted = true;
  try {
    if (mainPid && isProcessAlive(mainPid)) killExactProcessTree(mainPid);
    for (const pid of mainPidsForUserData(path.resolve(acceptanceRoot, "user-data"))) {
      if (pid !== mainPid) killExactProcessTree(pid);
    }
  } catch {}
  try {
    if (externalHost) {
      await externalHost.stop({ gracefulMs: 5000 });
      externalHost.releaseStoppedContext?.();
    }
  } catch {}
  if (!keepTemp) {
    try {
      fs.rmSync(acceptanceRoot, { recursive: true, force: true });
    } catch {}
  }
}

await main();

// This is a standalone CI acceptance process. All owned VS Code/DSH processes,
// inspector clients and temporary files have been handled by main()/cleanup().
// Report any leftover Node handles, flush the final log, and exit instead of
// letting an unrelated keep-alive socket hold the GitHub Actions step open.
console.log(`Remaining Node active resources: ${JSON.stringify(process.getActiveResourcesInfo())}`);
await new Promise((resolve) => process.stdout.write("", resolve));
process.exit(process.exitCode ?? 0);

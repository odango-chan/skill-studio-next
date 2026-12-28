#!/usr/bin/env node
/**
 * Shared Host RPC transport-only benchmark.
 *
 * This intentionally benchmarks framing, authentication, connection setup and
 * request/response delivery. The dispatch function is a deterministic stub;
 * these results are NOT lifecycle-operation or real VS Code acceptance.
 */
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { mkdtemp, rm } from "node:fs/promises";
import { spawn } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";

const VERSION = 1;
const MAX_FRAME = 64 * 1024;
const REQUEST_TIMEOUT_MS = 5_000;
const COLD_SAMPLES = 100;
const SEQUENTIAL_REQUESTS = 1_000;
const CONCURRENT_REQUESTS_PER_CLIENT = 250;
const capability = randomBytes(32).toString("hex");

function dispatch(method, payload) {
  if (!["register", "renew", "release", "status", "ensureHost"].includes(method)) {
    const error = new Error("unknown method");
    error.code = "METHOD";
    throw error;
  }
  // Keep the same small deterministic payload for both transports.
  return { accepted: true, method, generation: payload?.generation ?? 1 };
}

function percentile(values, p) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * p) - 1)] ?? 0;
}

function summary(values) {
  return {
    samples: values.length,
    p50Ms: Number(percentile(values, 0.50).toFixed(3)),
    p95Ms: Number(percentile(values, 0.95).toFixed(3)),
    minMs: Number(Math.min(...values).toFixed(3)),
    maxMs: Number(Math.max(...values).toFixed(3)),
    meanMs: Number((values.reduce((a, b) => a + b, 0) / values.length).toFixed(3)),
  };
}

function makeMessage(method = "status") {
  return {
    id: randomUUID(),
    version: VERSION,
    capability,
    method,
    payload: { generation: 1 },
  };
}

function validate(message) {
  if (!message || message.version !== VERSION || message.capability !== capability) {
    const error = new Error("unauthorized or incompatible request");
    error.code = "AUTH";
    throw error;
  }
  return dispatch(message.method, message.payload);
}

async function startHttpServer() {
  const server = http.createServer(async (req, res) => {
    if (req.method !== "POST" || req.url !== "/rpc") {
      res.writeHead(404).end();
      return;
    }
    if (req.headers.authorization !== `Bearer ${capability}`) {
      res.writeHead(401).end();
      return;
    }
    let body = "";
    for await (const chunk of req) {
      body += chunk;
      if (Buffer.byteLength(body) > MAX_FRAME) {
        res.writeHead(413).end();
        return;
      }
    }
    try {
      const message = JSON.parse(body);
      const value = validate(message);
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ id: message.id, ok: true, value }));
    } catch (error) {
      res.writeHead(400, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: false, code: error.code ?? "BAD_REQUEST" }));
    }
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  return { server, endpoint: address.port };
}

async function startIpcServer(socketPath) {
  const server = net.createServer((socket) => {
    socket.setEncoding("utf8");
    let buffered = "";
    socket.on("data", (chunk) => {
      buffered += chunk;
      if (Buffer.byteLength(buffered) > MAX_FRAME && !buffered.includes("\n")) {
        socket.destroy();
        return;
      }
      for (;;) {
        const index = buffered.indexOf("\n");
        if (index < 0) break;
        const line = buffered.slice(0, index);
        buffered = buffered.slice(index + 1);
        if (Buffer.byteLength(line) > MAX_FRAME) {
          socket.destroy();
          return;
        }
        try {
          const message = JSON.parse(line);
          const value = validate(message);
          socket.write(JSON.stringify({ id: message.id, ok: true, value }) + "\n");
        } catch (error) {
          socket.write(JSON.stringify({ ok: false, code: error.code ?? "BAD_REQUEST" }) + "\n");
        }
      }
    });
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(socketPath, resolve);
  });
  return server;
}

function connectIpc(endpoint) {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection(endpoint);
    let buffered = "";
    const pending = [];
    socket.setEncoding("utf8");
    socket.once("connect", () => resolve({
      request(message) {
        return new Promise((res, rej) => {
          const timer = setTimeout(() => rej(new Error("IPC request timeout")), REQUEST_TIMEOUT_MS);
          pending.push((error, value) => {
            clearTimeout(timer);
            error ? rej(error) : res(value);
          });
          socket.write(JSON.stringify(message) + "\n");
        });
      },
      close() { socket.destroy(); },
    }));
    socket.once("error", reject);
    socket.on("data", (chunk) => {
      buffered += chunk;
      for (;;) {
        const index = buffered.indexOf("\n");
        if (index < 0) break;
        const line = buffered.slice(0, index);
        buffered = buffered.slice(index + 1);
        const callback = pending.shift();
        if (!callback) continue;
        try {
          const response = JSON.parse(line);
          callback(response.ok ? null : new Error(response.code), response);
        } catch (error) { callback(error); }
      }
    });
    socket.on("close", () => {
      while (pending.length) pending.shift()(new Error("IPC connection closed"));
    });
  });
}

function httpRequest(port, message, agent) {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify(message);
    const req = http.request({
      host: "127.0.0.1", port, path: "/rpc", method: "POST", agent,
      headers: {
        "content-type": "application/json",
        "content-length": Buffer.byteLength(body),
        authorization: `Bearer ${capability}`,
      },
    }, (res) => {
      let data = "";
      res.setEncoding("utf8");
      res.on("data", (chunk) => data += chunk);
      res.on("end", () => {
        try {
          const parsed = JSON.parse(data);
          res.statusCode === 200 ? resolve(parsed) : reject(new Error(parsed.code ?? "HTTP_ERROR"));
        } catch (error) { reject(error); }
      });
    });
    req.setTimeout(REQUEST_TIMEOUT_MS, () => req.destroy(new Error("HTTP request timeout")));
    req.once("error", reject);
    req.end(body);
  });
}

async function measureCold(protocol, endpoint) {
  const samples = [];
  for (let i = 0; i < COLD_SAMPLES; i++) {
    const start = performance.now();
    if (protocol === "http") {
      const agent = new http.Agent({ keepAlive: false });
      try { await httpRequest(endpoint, makeMessage(), agent); } finally { agent.destroy(); }
    } else {
      const client = await connectIpc(endpoint);
      await client.request(makeMessage());
      client.close();
    }
    samples.push(performance.now() - start);
  }
  return summary(samples);
}

async function measurePersistent(protocol, endpoint, count) {
  const samples = [];
  const agent = new http.Agent({ keepAlive: true, maxSockets: 1 });
  const ipc = protocol === "ipc" ? await connectIpc(endpoint) : null;
  try {
    for (let i = 0; i < count; i++) {
      const start = performance.now();
      if (protocol === "http") await httpRequest(endpoint, makeMessage(), agent);
      else await ipc.request(makeMessage());
      samples.push(performance.now() - start);
    }
  } finally {
    agent.destroy();
    ipc?.close();
  }
  return summary(samples);
}

function runWorker(protocol, endpoint, count) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [process.argv[1], "--worker", protocol, String(endpoint), String(count)], {
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, SHARED_HOST_BENCH_CAPABILITY: capability },
    });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", (chunk) => stdout += chunk);
    child.stderr.setEncoding("utf8").on("data", (chunk) => stderr += chunk);
    child.once("error", reject);
    child.once("exit", (code) => {
      if (code !== 0) return reject(new Error(`worker exited ${code}: ${stderr}`));
      try { resolve(JSON.parse(stdout)); } catch (error) { reject(error); }
    });
  });
}

async function worker(protocol, endpoint, count) {
  const token = process.env.SHARED_HOST_BENCH_CAPABILITY;
  const samples = [];
  const agent = new http.Agent({ keepAlive: true, maxSockets: 1 });
  const ipc = protocol === "ipc" ? await connectIpc(endpoint) : null;
  try {
    for (let i = 0; i < count; i++) {
      const message = makeMessage();
      message.capability = token;
      const start = performance.now();
      if (protocol === "http") await httpRequestWithToken(endpoint, message, agent, token);
      else await ipc.request(message);
      samples.push(performance.now() - start);
    }
  } finally {
    agent.destroy();
    ipc?.close();
  }
  process.stdout.write(JSON.stringify(summary(samples)));
}

function httpRequestWithToken(port, message, agent, token) {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify(message);
    const req = http.request({
      host: "127.0.0.1", port, path: "/rpc", method: "POST", agent,
      headers: { "content-type": "application/json", "content-length": Buffer.byteLength(body), authorization: `Bearer ${token}` },
    }, (res) => {
      let data = "";
      res.setEncoding("utf8");
      res.on("data", (chunk) => data += chunk);
      res.on("end", () => {
        try {
          const parsed = JSON.parse(data);
          res.statusCode === 200 ? resolve(parsed) : reject(new Error(parsed.code ?? "HTTP_ERROR"));
        } catch (error) { reject(error); }
      });
    });
    req.setTimeout(REQUEST_TIMEOUT_MS, () => req.destroy(new Error("HTTP request timeout")));
    req.once("error", reject);
    req.end(body);
  });
}

async function main() {
  if (process.argv[2] === "--worker") {
    await worker(process.argv[3], process.platform === "win32" ? process.argv[4] : Number(process.argv[4]), Number(process.argv[5]));
    return;
  }

  const tempDir = process.platform === "win32" ? null : await mkdtemp(path.join(os.tmpdir(), "shared-host-ipc-"));
  const socketPath = process.platform === "win32"
    ? `\\\\.\\pipe\\ssn-shared-host-bench-${process.pid}-${randomUUID()}`
    : path.join(tempDir, "rpc.sock");
  const httpServer = await startHttpServer();
  const ipcServer = await startIpcServer(socketPath);
  const results = {
    benchmark: "shared-host-rpc-transport-only",
    platform: process.platform,
    arch: process.arch,
    node: process.version,
    timestamp: new Date().toISOString(),
    parameters: { coldSamples: COLD_SAMPLES, sequentialRequests: SEQUENTIAL_REQUESTS, concurrentClients: 2, requestsPerClient: CONCURRENT_REQUESTS_PER_CLIENT },
    note: "Synthetic deterministic dispatch. Does not measure real Supervisor lifecycle work or real VS Code reloads.",
    http: {},
    ipc: {},
  };
  try {
    for (const [name, protocol, endpoint] of [["http", "http", httpServer.endpoint], ["ipc", "ipc", socketPath]]) {
      const cold = await measureCold(protocol, endpoint);
      const persistent = await measurePersistent(protocol, endpoint, SEQUENTIAL_REQUESTS);
      const concurrentStart = performance.now();
      const clients = await Promise.all([
        runWorker(protocol, endpoint, CONCURRENT_REQUESTS_PER_CLIENT),
        runWorker(protocol, endpoint, CONCURRENT_REQUESTS_PER_CLIENT),
      ]);
      const concurrentElapsedMs = performance.now() - concurrentStart;
      results[name] = { coldConnection: cold, persistentSequential: persistent, twoProcessConcurrent: {
        elapsedMs: Number(concurrentElapsedMs.toFixed(3)),
        clientA: clients[0], clientB: clients[1],
      }};
    }
  } finally {
    await new Promise((resolve) => httpServer.server.close(resolve));
    await new Promise((resolve) => ipcServer.close(resolve));
    if (tempDir) await rm(tempDir, { recursive: true, force: true });
  }
  process.stdout.write(JSON.stringify(results, null, 2) + "\n");
}

main().catch((error) => {
  process.stderr.write(`${error.stack ?? error}\n`);
  process.exitCode = 1;
});

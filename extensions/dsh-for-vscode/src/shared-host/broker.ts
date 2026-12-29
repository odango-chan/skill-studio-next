/**
 * Loopback data-plane broker for the shared Host.
 *
 * A window's LocalAdapter still owns its origin, per-start secret and route
 * policy. Its "upstream" is this broker, authenticated with only a per-lease
 * capability. The broker replaces that capability with the real DSH
 * browser-session cookie inside the supervisor process and forwards the
 * request to the current Host generation.
 */

import { createHash } from "node:crypto";
import http from "node:http";
import net from "node:net";
import type { Duplex } from "node:stream";
import type { LogSink } from "../instance/contracts.js";
import { SHARED_HOST_BROKER_COOKIE } from "./protocol.js";

export interface BrokerTarget {
  authority: string;
  port: number;
  cookie: string;
  scripts?: PluginScripts;
}

export type BrokerTargetLookup = (incoming: http.IncomingMessage) => BrokerTarget | null;

const HOP_BY_HOP = new Set([
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "proxy-connection",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
]);

const UPSTREAM_TIMEOUT_MS = 120_000;

/** Read the per-window broker capability from the adapter-owned Cookie header. */
export function brokerCapability(incoming: http.IncomingMessage): string {
  const raw = incoming.headers.cookie;
  if (raw === undefined) return "";
  const values = Array.isArray(raw) ? raw : [raw];
  for (const header of values) {
    for (const segment of header.split(";")) {
      const at = segment.indexOf("=");
      if (at < 0) continue;
      if (segment.slice(0, at).trim() !== SHARED_HOST_BROKER_COOKIE) continue;
      return segment.slice(at + 1).trim();
    }
  }
  return "";
}

function requestHeaders(
  incoming: http.IncomingMessage,
  target: BrokerTarget,
): http.OutgoingHttpHeaders {
  const headers: http.OutgoingHttpHeaders = {};
  for (const [rawName, value] of Object.entries(incoming.headers)) {
    if (value === undefined) continue;
    const name = rawName.toLowerCase();
    if (HOP_BY_HOP.has(name) || name === "host" || name === "cookie") continue;
    headers[name] = value;
  }
  // The DSH cookie is authority-bound. It is added only here, after the window
  // adapter has authenticated itself with the separate broker capability.
  headers.host = target.authority;
  headers.cookie = target.cookie;
  return headers;
}

function responseHeaders(incoming: http.IncomingHttpHeaders): http.OutgoingHttpHeaders {
  const headers: http.OutgoingHttpHeaders = {};
  for (const [rawName, value] of Object.entries(incoming)) {
    if (value === undefined) continue;
    const name = rawName.toLowerCase();
    if (HOP_BY_HOP.has(name) || name === "set-cookie") continue;
    headers[name] = value;
  }
  return headers;
}

function unavailable(response: http.ServerResponse): void {
  response.writeHead(503, {
    "content-type": "text/plain; charset=utf-8",
    "cache-control": "no-store",
  });
  response.end("shared DSH Host is unavailable");
}

// Keep DSH bytes and execution order intact. A long loader callback includes
// plugin evaluation; delaying or rewriting that script here can break startup.
// RC1 loads at least nine plugin bundles in a repeatable order. Four entries
// evicted the first scripts before the next reload. Allow more small scripts
// within the original 8 MiB retained limit and four concurrent collectors.
const MAX_SCRIPT_BYTES = 2 * 1024 * 1024;
const MAX_CACHED_BYTES = 8 * 1024 * 1024;
const MAX_SCRIPTS = 16;
const MAX_COLLECTORS = 4;
const SCRIPT_RESULT = "x-ssn-script-reuse";

export class PluginScripts {
  private readonly bodies = new Map<string, Buffer>();
  private collecting = 0;
  private cachedBytes = 0;

  // Always ask the current Host first. Its fresh status, policy and headers
  // decide whether a previous representation of this immutable URL is usable.
  serve(
    request: http.IncomingMessage,
    source: http.IncomingMessage,
    response: http.ServerResponse,
    headers: http.OutgoingHttpHeaders,
  ): boolean {
    const url = request.url ?? "";
    const h = source.headers;
    const req = request.headers;
    if (
      request.method !== "GET" ||
      !url.startsWith("/plugins/") ||
      /(?:[?&])(?:token|secret|session|sessionId|__adapter)=/iu.test(url) ||
      req.authorization ||
      req.range ||
      req["if-none-match"] ||
      req["if-modified-since"] ||
      req["cache-control"] ||
      req.pragma ||
      source.statusCode !== 200 ||
      h["set-cookie"] ||
      h["content-range"] ||
      h["content-length"] ||
      h["content-encoding"] !== "gzip" ||
      h["content-type"] !== "text/javascript; charset=utf-8" ||
      h["cache-control"] !== "public, max-age=31536000, immutable" ||
      h.vary?.toLowerCase() !== "accept-encoding"
    ) {
      return false;
    }

    // The immutable URL (including the full revision query) and Vary field
    // select the representation. A different validator also forces a miss.
    const key = createHash("sha256")
      .update(JSON.stringify([url, req["accept-encoding"], h.etag, h["last-modified"]]))
      .digest("hex");
    const body = this.bodies.get(key);
    if (body) {
      headers[SCRIPT_RESULT] = "hit";
      headers["content-length"] = body.length;
      response.writeHead(200, headers);
      response.end(body);
      source.destroy();
      return true;
    }
    if (this.collecting >= MAX_COLLECTORS) return false;
    this.collecting += 1;
    headers[SCRIPT_RESULT] = "miss";
    const chunks: Buffer[] = [];
    let bytes = 0;
    source.once("close", () => {
      this.collecting -= 1;
    });
    source.on("data", (chunk: Buffer) => {
      bytes += chunk.length;
      if (bytes <= MAX_SCRIPT_BYTES) chunks.push(chunk);
      else chunks.length = 0;
    });
    source.once("end", () => {
      if (!source.complete || !bytes || bytes > MAX_SCRIPT_BYTES) return;
      // Two windows can finish collecting the same immutable revision.
      if (this.bodies.has(key)) return;
      while (this.bodies.size >= MAX_SCRIPTS || this.cachedBytes + bytes > MAX_CACHED_BYTES) {
        const oldest = this.bodies.entries().next();
        if (oldest.done) return;
        this.bodies.delete(oldest.value[0]);
        this.cachedBytes -= oldest.value[1].length;
      }
      this.bodies.set(key, Buffer.concat(chunks, bytes));
      this.cachedBytes += bytes;
    });
    return false;
  }
}

/** Forward one HTTP request to the Host generation current at request time. */
export function handleBrokerHttp(
  incoming: http.IncomingMessage,
  response: http.ServerResponse,
  lookup: BrokerTargetLookup,
  log: LogSink,
): void {
  const target = lookup(incoming);
  if (target === null) {
    unavailable(response);
    return;
  }
  let hostname = "127.0.0.1";
  try {
    hostname = new URL(`http://${target.authority}`).hostname;
  } catch {
    unavailable(response);
    return;
  }
  const resource = incoming.url?.startsWith("/plugins/")
    ? "plugin"
    : incoming.url?.startsWith("/assets/")
      ? "asset"
      : "other";
  const canReplay =
    resource !== "other" &&
    target.scripts !== undefined &&
    incoming.method === "GET" &&
    incoming.headers["transfer-encoding"] === undefined &&
    (incoming.headers["content-length"] ?? "0") === "0" &&
    incoming.headers.range === undefined;

  // A reset before the first response byte can leave a loaded iframe without
  // the plugin that reports its Session. Replay only an empty static GET, once,
  // on a fresh connection. Never replay API calls, HTTP errors or partial replies.
  const forward = (current: BrokerTarget, retry: boolean): void => {
    let receivedHeaders = false;
    const upstream = http.request(
      {
        hostname,
        port: current.port,
        ...(retry ? { agent: false as const } : {}),
        path: incoming.url ?? "/",
        method: incoming.method,
        headers: requestHeaders(incoming, current),
      },
      (upstreamResponse) => {
        receivedHeaders = true;
        const outgoing = responseHeaders(upstreamResponse.headers);
        delete outgoing[SCRIPT_RESULT];
        if (current.scripts && incoming.url?.startsWith("/plugins/")) {
          // A lease, Host or plugin set can change while the Host prepares its reply.
          // Never read a retired table or forward a script from a revoked generation.
          if (lookup(incoming)?.scripts !== current.scripts) {
            upstreamResponse.destroy();
            unavailable(response);
            return;
          }
          if (current.scripts.serve(incoming, upstreamResponse, response, outgoing)) return;
        }
        response.writeHead(
          upstreamResponse.statusCode ?? 502,
          upstreamResponse.statusMessage,
          outgoing,
        );
        upstreamResponse.pipe(response);
        upstreamResponse.on("error", () => response.destroy());
      },
    );
    upstream.setTimeout(UPSTREAM_TIMEOUT_MS, () =>
      upstream.destroy(new Error("shared DSH broker upstream timeout")),
    );
    upstream.on("error", (error) => {
      if (response.writableEnded || response.destroyed) return;
      const code = (error as NodeJS.ErrnoException).code;
      const reset = code === "ECONNRESET" || code === "EPIPE";
      const replay = canReplay && !retry && !receivedHeaders && !response.headersSent && reset;
      log("sharedHost.broker.http-error", {
        resource,
        code: reset ? code : "other",
        reusedSocket: upstream.reusedSocket,
        receivedHeaders,
        retry,
      });
      if (replay) {
        const next = lookup(incoming);
        if (
          !next ||
          next.scripts !== current.scripts ||
          next.authority !== current.authority ||
          next.port !== current.port ||
          next.cookie !== current.cookie
        ) {
          unavailable(response);
          return;
        }
        forward(next, true);
        return;
      }
      if (response.headersSent) {
        response.destroy();
        return;
      }
      response.writeHead(502, {
        "content-type": "text/plain; charset=utf-8",
        "cache-control": "no-store",
      });
      response.end("shared DSH Host did not answer");
    });
    if (retry) upstream.end();
    else incoming.pipe(upstream);
  };
  forward(target, false);
}

/** Forward one authenticated WebSocket handshake to the current Host generation. */
export function handleBrokerUpgrade(
  incoming: http.IncomingMessage,
  socket: Duplex,
  head: Buffer,
  lookup: BrokerTargetLookup,
  log: LogSink,
): void {
  const target = lookup(incoming);
  if (target === null) {
    socket.write("HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n");
    socket.destroy();
    return;
  }
  const headers: Record<string, string | string[]> = {};
  for (const [rawName, value] of Object.entries(incoming.headers)) {
    if (value === undefined) continue;
    const name = rawName.toLowerCase();
    if (
      HOP_BY_HOP.has(name) ||
      name === "host" ||
      name === "cookie" ||
      name === "connection" ||
      name === "upgrade"
    ) {
      continue;
    }
    headers[name] = value;
  }
  headers.host = target.authority;
  headers.cookie = target.cookie;
  headers.connection = "Upgrade";
  headers.upgrade = incoming.headers.upgrade || "websocket";
  const lines = [`GET ${incoming.url ?? "/"} HTTP/1.1`];
  for (const [name, value] of Object.entries(headers)) {
    if (Array.isArray(value)) for (const entry of value) lines.push(`${name}: ${entry}`);
    else lines.push(`${name}: ${value}`);
  }
  let hostname = "127.0.0.1";
  try {
    hostname = new URL(`http://${target.authority}`).hostname;
  } catch {
    socket.destroy();
    return;
  }
  const upstream = net.connect(target.port, hostname, () => {
    upstream.setNoDelay(true);
    upstream.write(`${lines.join("\r\n")}\r\n\r\n`);
    if (head.length > 0) upstream.write(head);
    socket.pipe(upstream);
    upstream.pipe(socket);
  });
  upstream.on("error", (error) => {
    log("sharedHost.broker.upgrade-error", { message: String(error) });
    socket.destroy();
  });
  socket.on("error", () => upstream.destroy());
  socket.on("close", () => upstream.destroy());
}

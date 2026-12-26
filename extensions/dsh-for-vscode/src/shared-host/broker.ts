/**
 * Loopback data-plane broker for the shared Host.
 *
 * A window's LocalAdapter still owns its origin, per-start secret and route
 * policy. Its "upstream" is this broker, authenticated with only a per-lease
 * capability. The broker replaces that capability with the real DSH
 * browser-session cookie inside the supervisor process and forwards the
 * request to the current Host generation.
 */

import http from "node:http";
import net from "node:net";
import type { Duplex } from "node:stream";
import type { LogSink } from "../instance/contracts.js";
import { SHARED_HOST_BROKER_COOKIE } from "./protocol.js";

export interface BrokerTarget {
  authority: string;
  port: number;
  cookie: string;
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
  const upstream = http.request(
    {
      hostname,
      port: target.port,
      path: incoming.url ?? "/",
      method: incoming.method,
      headers: requestHeaders(incoming, target),
    },
    (upstreamResponse) => {
      response.writeHead(
        upstreamResponse.statusCode ?? 502,
        upstreamResponse.statusMessage,
        responseHeaders(upstreamResponse.headers),
      );
      upstreamResponse.pipe(response);
      upstreamResponse.on("error", () => response.destroy());
    },
  );
  upstream.setTimeout(UPSTREAM_TIMEOUT_MS, () =>
    upstream.destroy(new Error("shared DSH broker upstream timeout")),
  );
  upstream.on("error", (error) => {
    log("sharedHost.broker.http-error", { message: String(error) });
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
  incoming.pipe(upstream);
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

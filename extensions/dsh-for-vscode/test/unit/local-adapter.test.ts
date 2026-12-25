/**
 * Loopback adapter tests (C2 transport).
 *
 * A fake DSH host serves the boot marker and echoes every request, and a fake
 * WebSocket echo endpoint stands in for the DSH event stream. Everything runs on
 * loopback with OS-assigned ports; no external network and no real DSH install.
 */

import http, {
  type Server as HttpServer,
  type IncomingHttpHeaders,
  type OutgoingHttpHeaders,
} from "node:http";
import net, { type AddressInfo, type Server as NetServer, type Socket } from "node:net";
import os from "node:os";
import { afterEach, describe, expect, it } from "vitest";
import {
  ADAPTER_SECRET_HEADER,
  ADAPTER_SECRET_PARAM,
  ADAPTER_SECRET_PROTOCOL_PREFIX,
  DSH_SESSION_SELECTION_KEY,
  type LocalAdapter,
  type LocalAdapterOptions,
  SESSION_RESUME_PARAM,
  startLocalAdapter,
} from "../../src/transport/local-adapter.js";

const SESSION_COOKIE = "dsh-auth-test=v1.payload.signature";
const ADAPTER_TOKEN = "abcdefgh1234";
const BROWSER_FETCH_METADATA = {
  "sec-fetch-site": "same-origin",
  "sec-fetch-mode": "cors",
  "sec-fetch-dest": "empty",
} as const;

interface SeenRequest {
  method: string | undefined;
  url: string | undefined;
  headers: IncomingHttpHeaders;
  body: string;
}

interface FakeUpstream {
  host: { authority: string; port: number; cookie: string; source: string };
  requests: SeenRequest[];
  upgrades: IncomingHttpHeaders[];
  close(): Promise<void>;
}

interface HttpResponse {
  status: number;
  headers: IncomingHttpHeaders;
  body: string;
}

type Cleanup = () => void | Promise<void>;

const cleanups: Cleanup[] = [];

afterEach(async () => {
  // Reverse order: the adapter is disposed before the upstream it proxies to.
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

function track(cleanup: Cleanup): void {
  cleanups.push(cleanup);
}

/** One HTTP request without keep-alive, so servers close promptly. */
function makeRequest(
  url: string,
  options: { method?: string; headers?: OutgoingHttpHeaders; body?: string } = {},
): Promise<HttpResponse> {
  return new Promise((resolve, reject) => {
    const client = http.request(
      url,
      { method: options.method ?? "GET", headers: options.headers ?? {}, agent: false },
      (response) => {
        const chunks: Buffer[] = [];
        response.on("data", (chunk: Buffer) => chunks.push(chunk));
        response.on("end", () =>
          resolve({
            status: response.statusCode ?? 0,
            headers: response.headers,
            body: Buffer.concat(chunks).toString("utf8"),
          }),
        );
      },
    );
    client.on("error", reject);
    client.setTimeout(5000, () => client.destroy(new Error("test HTTP request timed out")));
    client.end(options.body);
  });
}

/** The URL for one route under the adapter prefix. */
function routeUrl(adapter: LocalAdapter, route: string): string {
  return `${adapter.origin}${adapter.prefix}${route}`;
}

/** A fake DSH Web host: boot marker on `/`, JSON echo elsewhere, WS echo on upgrade. */
async function startFakeUpstream(): Promise<FakeUpstream> {
  const requests: SeenRequest[] = [];
  const upgrades: IncomingHttpHeaders[] = [];
  const sockets = new Set<Socket>();
  const server = http.createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      const seen: SeenRequest = {
        method: request.method,
        url: request.url,
        headers: request.headers,
        body: Buffer.concat(chunks).toString("utf8"),
      };
      requests.push(seen);
      if ((request.url ?? "/") === "/") {
        response.writeHead(200, {
          "content-type": "text/html; charset=utf-8",
          "set-cookie": "upstream-session=must-be-stripped",
        });
        response.end(
          '<!doctype html><html><head><script>window.__DSH_BOOT__={"entries":[]}</script></head>' +
            '<body><div id="root">real dsh ui</div></body></html>',
        );
        return;
      }
      response.writeHead(200, {
        "content-type": "application/json",
        "set-cookie": "upstream-session=must-be-stripped",
      });
      response.end(JSON.stringify(seen));
    });
  });
  server.on("connection", (socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
  });
  server.on("upgrade", (request, socket) => {
    upgrades.push(request.headers);
    socket.write(
      "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n" +
        "Sec-WebSocket-Accept: fake\r\n\r\n",
    );
    socket.write("hello-from-dsh");
    socket.on("data", (chunk: Buffer) => socket.write(`echo:${chunk.toString()}`));
    socket.on("error", () => {});
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  const authority = `127.0.0.1:${port}`;
  return {
    host: { authority, port, cookie: SESSION_COOKIE, source: "launch-token" },
    requests,
    upgrades,
    close: () => closeHttpServer(server, sockets),
  };
}

async function makeUpstream(): Promise<FakeUpstream> {
  const upstream = await startFakeUpstream();
  track(() => upstream.close());
  return upstream;
}

async function makeAdapter(
  upstream: FakeUpstream,
  options: Partial<LocalAdapterOptions> = {},
): Promise<LocalAdapter> {
  const adapter = await startLocalAdapter({
    host: upstream.host,
    token: ADAPTER_TOKEN,
    log: () => {},
    ...options,
  });
  track(() => adapter.dispose());
  return adapter;
}

async function closeHttpServer(server: HttpServer, sockets: Set<Socket>): Promise<void> {
  for (const socket of sockets) socket.destroy();
  sockets.clear();
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
}

function closeNetServer(server: NetServer): Promise<void> {
  return new Promise((resolve) => server.close(() => resolve()));
}

/** An OS-assigned free loopback port. */
async function freePort(): Promise<number> {
  const server = net.createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  await closeNetServer(server);
  return port;
}

/** First non-internal IPv4 address, when the machine has one. */
function externalIpv4(): string | null {
  for (const entries of Object.values(os.networkInterfaces())) {
    for (const entry of entries ?? []) {
      if (entry.family === "IPv4" && !entry.internal) return entry.address;
    }
  }
  return null;
}

/** Whether a TCP connection to `host:port` succeeds within a short budget. */
function canConnect(port: number, host: string): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.connect({ port, host });
    const timer = setTimeout(() => {
      socket.destroy();
      resolve(false);
    }, 1000);
    socket.on("connect", () => {
      clearTimeout(timer);
      socket.destroy();
      resolve(true);
    });
    socket.on("error", () => {
      clearTimeout(timer);
      resolve(false);
    });
  });
}

/**
 * Send a raw HTTP request and resolve once the peer closes the socket.
 *
 * A refused upgrade is answered with `HTTP/1.1 403 Forbidden` and a socket
 * destroy; an ECONNRESET after that write is the expected refusal.
 */
function rawExchange(
  port: number,
  requestText: string,
): Promise<{ data: string; closed: boolean }> {
  return new Promise((resolve, reject) => {
    const socket = net.connect(port, "127.0.0.1");
    let data = "";
    const timer = setTimeout(() => {
      socket.destroy();
      reject(new Error(`raw exchange timed out; received: ${data}`));
    }, 5000);
    socket.on("connect", () => socket.write(requestText));
    socket.on("data", (chunk: Buffer) => {
      data += chunk.toString();
    });
    socket.on("error", () => {
      // The refusal itself destroys the socket; close still resolves below.
    });
    socket.on("close", () => {
      clearTimeout(timer);
      resolve({ data, closed: true });
    });
  });
}

/** Send an upgrade handshake, wait for the tunnel, then echo one frame. */
async function wsRoundTrip(port: number, handshake: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const socket = net.connect(port, "127.0.0.1");
    let data = "";
    let sentPing = false;
    const timer = setTimeout(() => {
      socket.destroy();
      reject(new Error(`WebSocket tunnel timed out; received: ${data}`));
    }, 5000);
    socket.on("connect", () => socket.write(handshake));
    socket.on("data", (chunk: Buffer) => {
      data += chunk.toString();
      if (!sentPing && data.includes("hello-from-dsh")) {
        sentPing = true;
        socket.write("ping");
      }
      if (data.includes("echo:ping")) {
        clearTimeout(timer);
        socket.destroy();
        resolve(data);
      }
    });
    socket.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });
}

function lastRequest(upstream: FakeUpstream): SeenRequest {
  const seen = upstream.requests.at(-1);
  if (seen === undefined) throw new Error("the fake upstream received no HTTP request");
  return seen;
}

function lastUpgrade(upstream: FakeUpstream): IncomingHttpHeaders {
  const seen = upstream.upgrades.at(-1);
  if (seen === undefined) throw new Error("the fake upstream received no upgrade");
  return seen;
}

describe("startLocalAdapter loopback binding", () => {
  it("binds only 127.0.0.1 on an OS-assigned port and exposes the entry contract", async () => {
    const upstream = await makeUpstream();
    const adapter = await makeAdapter(upstream);
    expect(adapter.origin).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/u);
    expect(adapter.port).toBeGreaterThan(0);
    expect(adapter.prefix).toBe(`/dsh-${ADAPTER_TOKEN}`);
    expect(adapter.baseUrl).toBe(
      `${adapter.origin}${adapter.prefix}/?${ADAPTER_SECRET_PARAM}=${adapter.secret}`,
    );
    expect(adapter.frameUrl).toBe(adapter.baseUrl);
    expect(adapter.statusUrl).toBe(`${adapter.origin}${adapter.prefix}/__status`);
    expect(adapter.secret).toMatch(/^[0-9a-f]{48}$/u);
    expect(adapter.owns(adapter.baseUrl)).toBe(true);
    expect(adapter.owns("http://127.0.0.1:1/dsh-abcdefgh1234/")).toBe(false);
    expect(adapter.owns("not a url")).toBe(false);

    // Never reachable on a LAN interface, even though the port is live on loopback.
    const external = externalIpv4();
    if (external !== null) {
      await expect(canConnect(adapter.port, external)).resolves.toBe(false);
    }
  });

  it("reuses a free preferred port and falls back after the grace period when held", async () => {
    const upstream = await makeUpstream();
    const preferredPort = await freePort();
    const blocker = net.createServer();
    await new Promise<void>((resolve) => blocker.listen(preferredPort, "127.0.0.1", resolve));

    const fallback = await makeAdapter(upstream, {
      preferredPort,
      preferredPortGraceMs: 150,
    });
    expect(fallback.port).not.toBe(preferredPort);
    expect(fallback.origin).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/u);

    await closeNetServer(blocker);
    const stable = await makeAdapter(upstream, { preferredPort, preferredPortGraceMs: 5000 });
    expect(stable.port).toBe(preferredPort);
  });

  it("rejects a malformed adapter route token", async () => {
    const upstream = await makeUpstream();
    await expect(startLocalAdapter({ host: upstream.host, token: "UPPER" })).rejects.toThrow(
      /token/u,
    );
  });
});

describe("shared upstream / isolated window adapters POC", () => {
  it("serves two independent window adapters through one authenticated DSH upstream", async () => {
    const upstream = await makeUpstream();
    const windowA = await makeAdapter(upstream, { token: "windowa123456" });
    const windowB = await makeAdapter(upstream, { token: "windowb123456" });

    // Each Webview gets a distinct loopback origin (port) and adapter secret,
    // while both adapters deliberately forward to the same verified DSH authority
    // and the same DSH-native browser-session cookie.
    expect(windowA.origin).not.toBe(windowB.origin);
    expect(windowA.port).not.toBe(windowB.port);
    expect(windowA.secret).not.toBe(windowB.secret);
    expect(windowA.baseUrl).not.toBe(windowB.baseUrl);

    const [entryA, entryB] = await Promise.all([
      makeRequest(windowA.resumeUrl("session-window-a")),
      makeRequest(windowB.resumeUrl("session-window-b")),
    ]);
    expect(entryA.status).toBe(200);
    expect(entryB.status).toBe(200);
    expect(entryA.body).toContain(DSH_SESSION_SELECTION_KEY);
    expect(entryA.body).toContain("session-window-a");
    expect(entryB.body).toContain(DSH_SESSION_SELECTION_KEY);
    expect(entryB.body).toContain("session-window-b");

    const [apiA, apiB] = await Promise.all([
      makeRequest(routeUrl(windowA, "/api/window-a"), {
        headers: { ...BROWSER_FETCH_METADATA },
      }),
      makeRequest(routeUrl(windowB, "/api/window-b"), {
        headers: { ...BROWSER_FETCH_METADATA },
      }),
    ]);
    expect(apiA.status).toBe(200);
    expect(apiB.status).toBe(200);
    expect(upstream.requests).toHaveLength(2);
    expect(upstream.requests.map((request) => request.headers.cookie)).toEqual([
      SESSION_COOKIE,
      SESSION_COOKIE,
    ]);
    expect(upstream.requests.map((request) => request.headers.host)).toEqual([
      upstream.host.authority,
      upstream.host.authority,
    ]);
    expect(upstream.requests.some((request) => request.url === "/api/window-a")).toBe(true);
    expect(upstream.requests.some((request) => request.url === "/api/window-b")).toBe(true);

    const websocketHandshake = (adapter: LocalAdapter) =>
      [
        `GET ${adapter.prefix}/api/ws HTTP/1.1`,
        `Host: 127.0.0.1:${adapter.port}`,
        "Upgrade: websocket",
        "Connection: Upgrade",
        `Origin: ${adapter.origin}`,
        `Sec-WebSocket-Protocol: ${ADAPTER_SECRET_PROTOCOL_PREFIX}${adapter.secret}`,
        "",
        "",
      ].join("\\r\\n");
    const [wsA, wsB] = await Promise.all([
      wsRoundTrip(windowA.port, websocketHandshake(windowA)),
      wsRoundTrip(windowB.port, websocketHandshake(windowB)),
    ]);
    expect(wsA).toContain("echo:ping");
    expect(wsB).toContain("echo:ping");
    expect(upstream.upgrades).toHaveLength(2);
    expect(upstream.upgrades.every((headers) => headers.cookie === SESSION_COOKIE)).toBe(true);
    expect(upstream.upgrades[0]?.["sec-websocket-protocol"]).toContain(
      ADAPTER_SECRET_PROTOCOL_PREFIX,
    );
    expect(upstream.upgrades[1]?.["sec-websocket-protocol"]).toContain(
      ADAPTER_SECRET_PROTOCOL_PREFIX,
    );

    // Disposing one client adapter must not dispose the other client's listener.
    windowA.dispose();
    const afterDisposeB = await makeRequest(routeUrl(windowB, "/api/window-b-after-a-close"), {
      headers: { ...BROWSER_FETCH_METADATA },
    });
    expect(afterDisposeB.status).toBe(200);
  });
});

describe("access policy", () => {
  it("admits the entry navigation with the one-shot secret and proxies the document", async () => {
    const upstream = await makeUpstream();
    const adapter = await makeAdapter(upstream);

    const refused = await makeRequest(routeUrl(adapter, "/"));
    expect(refused.status).toBe(403);
    expect(refused.body).toBe("adapter access denied");
    expect(refused.headers["access-control-allow-origin"]).toBeUndefined();

    const entry = await makeRequest(adapter.baseUrl);
    expect(entry.status).toBe(200);
    expect(entry.body).toContain("__DSH_BOOT__");
    expect(entry.headers["set-cookie"]).toBeUndefined();
    const seen = lastRequest(upstream);
    expect(seen.method).toBe("GET");
    expect(seen.url).toBe("/");
    expect(seen.headers.host).toBe(upstream.host.authority);
    expect(seen.headers.cookie).toBe(SESSION_COOKIE);
  });

  it("serves the same-origin Session restore bootstrap only for the secret entry", async () => {
    const upstream = await makeUpstream();
    const adapter = await makeAdapter(upstream);
    const resumeUrl = adapter.resumeUrl("session-abc");
    expect(resumeUrl).toBe(`${adapter.baseUrl}&${SESSION_RESUME_PARAM}=session-abc`);

    const response = await makeRequest(resumeUrl);
    expect(response.status).toBe(200);
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.headers["content-security-policy"]).toContain("script-src 'nonce-");
    expect(response.body).toContain(DSH_SESSION_SELECTION_KEY);
    expect(response.body).toContain('{\\"sessionId\\":\\"session-abc\\"}');
    expect(response.body).toContain("location.replace");
    // The real DSH document is not requested and the unmodified entry is the
    // redirect target (no resume marker survives into the DSH document).
    expect(upstream.requests).toHaveLength(0);
    expect(response.body).not.toContain(SESSION_RESUME_PARAM);

    // Without the entry secret, the same marker cannot set the selection.
    const anonymous = await makeRequest(
      `${adapter.origin}${adapter.prefix}/?${SESSION_RESUME_PARAM}=session-abc`,
    );
    expect(anonymous.status).toBe(403);
    // The marker is only accepted on the entry path, never on a proxied API path.
    const wrongPath = await makeRequest(
      `${adapter.origin}${adapter.prefix}/api/echo?${ADAPTER_SECRET_PARAM}=${adapter.secret}&${SESSION_RESUME_PARAM}=session-abc`,
    );
    expect(wrongPath.status).toBe(403);
    const invalid = await makeRequest(`${adapter.baseUrl}&${SESSION_RESUME_PARAM}=bad%2Fid`);
    expect(invalid.status).toBe(400);
    // Invalid/absent ids fall back to the ordinary entry URL.
    expect(adapter.resumeUrl("../bad")).toBe(adapter.baseUrl);
    expect(adapter.resumeUrl(null)).toBe(adapter.baseUrl);
  });

  it("admits a browser-authored request without the secret", async () => {
    const upstream = await makeUpstream();
    const adapter = await makeAdapter(upstream);
    const response = await makeRequest(routeUrl(adapter, "/api/echo"), {
      headers: { ...BROWSER_FETCH_METADATA },
    });
    expect(response.status).toBe(200);
    expect(response.headers["set-cookie"]).toBeUndefined();
    const seen = lastRequest(upstream);
    expect(seen.url).toBe("/api/echo");
    expect(seen.headers.cookie).toBe(SESSION_COOKIE);
    expect(seen.headers.host).toBe(upstream.host.authority);
  });

  it("refuses missing, forged and wrong adapter credentials", async () => {
    const upstream = await makeUpstream();
    const adapter = await makeAdapter(upstream);

    const anonymous = await makeRequest(routeUrl(adapter, "/api/private"));
    expect(anonymous.status).toBe(403);

    const forgedMetadata = await makeRequest(routeUrl(adapter, "/api/private"), {
      headers: { "sec-fetch-site": "same-origin" },
    });
    expect(forgedMetadata.status).toBe(403);

    const wrongSecret = await makeRequest(routeUrl(adapter, "/api/private"), {
      headers: { [ADAPTER_SECRET_HEADER]: "not-the-adapter-secret" },
    });
    expect(wrongSecret.status).toBe(403);

    const admitted = await makeRequest(routeUrl(adapter, "/api/private"), {
      headers: { [ADAPTER_SECRET_HEADER]: adapter.secret },
    });
    expect(admitted.status).toBe(200);
    expect(upstream.requests).toHaveLength(1);
  });

  it("refuses a foreign Origin even with the secret and grants no CORS", async () => {
    const upstream = await makeUpstream();
    const adapter = await makeAdapter(upstream);
    const foreign = await makeRequest(routeUrl(adapter, "/api/private"), {
      headers: {
        ...BROWSER_FETCH_METADATA,
        origin: "https://evil.example",
        [ADAPTER_SECRET_HEADER]: adapter.secret,
      },
    });
    expect(foreign.status).toBe(403);
    expect(foreign.headers["access-control-allow-origin"]).toBeUndefined();
    expect(upstream.requests).toHaveLength(0);
  });

  it("refuses a cross-site fetch even when the secret is presented", async () => {
    const upstream = await makeUpstream();
    const adapter = await makeAdapter(upstream);
    const crossSite = await makeRequest(routeUrl(adapter, "/api/private"), {
      headers: {
        ...BROWSER_FETCH_METADATA,
        "sec-fetch-site": "cross-site",
        [ADAPTER_SECRET_HEADER]: adapter.secret,
      },
    });
    expect(crossSite.status).toBe(403);
    expect(upstream.requests).toHaveLength(0);
  });

  it("forwards method, path, body and safe headers while owning host/cookie/origin", async () => {
    const upstream = await makeUpstream();
    const adapter = await makeAdapter(upstream);
    const response = await makeRequest(routeUrl(adapter, "/api/method?x=1&y=2"), {
      method: "POST",
      headers: {
        ...BROWSER_FETCH_METADATA,
        cookie: "browser-cookie=must-not-reach-upstream",
        origin: adapter.origin,
        referer: "http://webview.invalid/",
        "x-custom": "kept",
        [ADAPTER_SECRET_HEADER]: adapter.secret,
      },
      body: "payload",
    });
    expect(response.status).toBe(200);
    expect(response.headers["set-cookie"]).toBeUndefined();
    const seen = lastRequest(upstream);
    expect(seen.method).toBe("POST");
    expect(seen.url).toBe("/api/method?x=1&y=2");
    expect(seen.body).toBe("payload");
    expect(seen.headers.cookie).toBe(SESSION_COOKIE);
    expect(seen.headers.host).toBe(upstream.host.authority);
    expect(seen.headers["x-custom"]).toBe("kept");
    expect(seen.headers[ADAPTER_SECRET_HEADER]).toBeUndefined();
    expect(seen.headers.origin).toBeUndefined();
    expect(seen.headers.referer).toBeUndefined();
    expect(seen.headers["sec-fetch-site"]).toBeUndefined();
  });

  it("forwards DSH's combined plugin route verbatim", async () => {
    const upstream = await makeUpstream();
    const adapter = await makeAdapter(upstream);
    const route = "/plugins/??a/client.js,b/client.js&rev=1";
    const response = await makeRequest(`${adapter.origin}${adapter.prefix}${route}`, {
      headers: { ...BROWSER_FETCH_METADATA, "sec-fetch-dest": "script" },
    });
    expect(response.status).toBe(200);
    const echoed = JSON.parse(response.body) as { url: string };
    expect(echoed.url).toBe(route);
  });

  it("answers 502 when the authenticated upstream is gone", async () => {
    const port = await freePort();
    const adapter = await startLocalAdapter({
      host: { authority: `127.0.0.1:${port}`, port, cookie: SESSION_COOKIE },
      token: ADAPTER_TOKEN,
      log: () => {},
    });
    track(() => adapter.dispose());
    const response = await makeRequest(adapter.baseUrl);
    expect(response.status).toBe(502);
    expect(response.body).toContain("DSH host is not answering");
  });
});

describe("status and health", () => {
  it("reports upstream health without exposing the session cookie", async () => {
    const upstream = await makeUpstream();
    const adapter = await makeAdapter(upstream);
    const health = await adapter.health();
    expect(health).toMatchObject({ ok: true, status: 200 });
    expect(upstream.requests[0]?.headers.cookie).toBe(SESSION_COOKIE);
    expect(JSON.stringify(health)).not.toContain(SESSION_COOKIE);
  });

  it("exposes counters and upstream facts but never a credential", async () => {
    const upstream = await makeUpstream();
    const adapter = await makeAdapter(upstream);
    await makeRequest(adapter.baseUrl);
    const status = await makeRequest(adapter.statusUrl);
    expect(status.status).toBe(200);
    const report = JSON.parse(status.body) as {
      ok: boolean;
      status: number;
      upstream: string;
      source: string;
      stats: Record<string, number>;
    };
    expect(report.upstream).toBe(upstream.host.authority);
    expect(report.source).toBe("launch-token");
    expect(report.stats.requests).toBeGreaterThanOrEqual(1);
    expect(typeof report.stats.refused).toBe("number");
    expect(adapter.stats().requests).toBeGreaterThanOrEqual(1);
    for (const forbidden of [
      SESSION_COOKIE,
      adapter.secret,
      "dsh-auth",
      "token=",
      ADAPTER_SECRET_PARAM,
    ]) {
      expect(status.body).not.toContain(forbidden);
    }
  });
});

describe("WebSocket tunnel", () => {
  it("refuses a handshake with neither the secret nor an allowed Origin and destroys it", async () => {
    const upstream = await makeUpstream();
    const adapter = await makeAdapter(upstream);
    const raw = await rawExchange(
      adapter.port,
      [
        `GET ${adapter.prefix}/api/ws HTTP/1.1`,
        `Host: 127.0.0.1:${adapter.port}`,
        "Upgrade: websocket",
        "Connection: Upgrade",
        "",
        "",
      ].join("\r\n"),
    );
    expect(raw.data).toContain("403 Forbidden");
    expect(raw.closed).toBe(true);
    expect(upstream.upgrades).toHaveLength(0);
  });

  it("refuses a foreign-Origin handshake even with the secret", async () => {
    const upstream = await makeUpstream();
    const adapter = await makeAdapter(upstream);
    const raw = await rawExchange(
      adapter.port,
      [
        `GET ${adapter.prefix}/api/ws HTTP/1.1`,
        `Host: 127.0.0.1:${adapter.port}`,
        "Upgrade: websocket",
        "Connection: Upgrade",
        "Origin: https://evil.example",
        `Sec-WebSocket-Protocol: ${ADAPTER_SECRET_PROTOCOL_PREFIX}${adapter.secret}`,
        "",
        "",
      ].join("\r\n"),
    );
    expect(raw.data).toContain("403 Forbidden");
    expect(upstream.upgrades).toHaveLength(0);
  });

  it("tunnels an authenticated handshake to the DSH host and echoes frames", async () => {
    const upstream = await makeUpstream();
    const adapter = await makeAdapter(upstream);
    const data = await wsRoundTrip(
      adapter.port,
      [
        `GET ${adapter.prefix}/api/ws HTTP/1.1`,
        `Host: 127.0.0.1:${adapter.port}`,
        "Upgrade: websocket",
        "Connection: Upgrade",
        `Origin: ${adapter.origin}`,
        `Sec-WebSocket-Protocol: ${ADAPTER_SECRET_PROTOCOL_PREFIX}${adapter.secret}`,
        "",
        "",
      ].join("\r\n"),
    );
    expect(data).toContain("101 Switching Protocols");
    expect(data).toContain("hello-from-dsh");
    expect(data).toContain("echo:ping");
    const seen = lastUpgrade(upstream);
    expect(seen.host).toBe(upstream.host.authority);
    expect(seen.cookie).toBe(SESSION_COOKIE);
    expect(seen.origin).toBeUndefined();
    expect(seen["sec-websocket-protocol"]).toContain(
      `${ADAPTER_SECRET_PROTOCOL_PREFIX}${adapter.secret}`,
    );
  });
});

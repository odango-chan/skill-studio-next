/**
 * Local Bridge theme channel (C ThemeSync transport).
 *
 * The controller DSH page is same-origin with the adapter, so its B plugin asks
 * the adapter for the state and posts the ack back there. These tests prove the
 * route is admitted by the same browser-metadata policy as the rest of the DSH
 * document, never reaches the upstream host, and fails closed for a bad ack.
 */

import http, { type IncomingHttpHeaders, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { THEME_ACK_PATH, THEME_STATE_PATH } from "../../src/theme/protocol.js";
import type { ThemeBridge } from "../../src/transport/local-adapter.js";
import { type LocalAdapter, startLocalAdapter } from "../../src/transport/local-adapter.js";

const BROWSER_FETCH_METADATA = {
  "sec-fetch-site": "same-origin",
  "sec-fetch-mode": "cors",
  "sec-fetch-dest": "empty",
} as const;

interface Response {
  status: number;
  headers: IncomingHttpHeaders;
  body: string;
}

const cleanups: Array<() => void | Promise<void>> = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

function track(cleanup: () => void | Promise<void>): void {
  cleanups.push(cleanup);
}

function request(
  url: string,
  options: { method?: string; headers?: Record<string, string>; body?: string } = {},
): Promise<Response> {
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
    client.setTimeout(5000, () => client.destroy(new Error("request timed out")));
    client.end(options.body);
  });
}

async function upstream(): Promise<{ origin: string; hits: string[]; close(): Promise<void> }> {
  const hits: string[] = [];
  const server: Server = http.createServer((req, res) => {
    hits.push(req.url ?? "");
    res.writeHead(200, { "content-type": "text/html" });
    res.end("<html>__DSH_BOOT__</html>");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  return {
    origin: `127.0.0.1:${port}`,
    hits,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

async function adapterWithBridge(bridge: ThemeBridge): Promise<LocalAdapter> {
  const host = await upstream();
  track(() => host.close());
  const adapter = await startLocalAdapter({
    host: {
      authority: host.origin,
      port: Number(host.origin.split(":")[1]),
      cookie: "session=test",
      source: "test",
    },
    token: "abcdefgh1234",
    themeBridge: bridge,
  });
  track(() => adapter.dispose());
  return adapter;
}

function route(adapter: LocalAdapter, path: string): string {
  return `${adapter.origin}${adapter.prefix}/${path}`;
}

describe("local bridge theme channel", () => {
  const state = {
    protocolVersion: "1.0",
    source: "skill-studio-vscode",
    instanceId: "instance-01",
    revision: 3,
    enabled: true,
    resumeEpoch: 0,
    followFonts: true,
    theme: {
      kind: "light",
      dark: false,
      highContrast: false,
      colors: { "editor.background": "#ffffff" },
    },
    fonts: null,
  };

  it("serves the current state to the same-origin DSH page", async () => {
    const served: number[] = [];
    let acks = 0;
    const bridge: ThemeBridge = {
      state: () => ({ status: 200, body: state }),
      ack: () => {
        acks += 1;
        return { status: 204, body: null };
      },
      noteServed: (revision) => served.push(revision),
    };
    const adapter = await adapterWithBridge(bridge);
    const response = await request(route(adapter, THEME_STATE_PATH), {
      headers: BROWSER_FETCH_METADATA,
    });
    expect(response.status).toBe(200);
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(JSON.parse(response.body)).toEqual(state);
    expect(served).toEqual([3]);
    expect(acks).toBe(0);
  });

  it("refuses a request without browser metadata or the adapter secret", async () => {
    const bridge: ThemeBridge = {
      state: () => ({ status: 200, body: state }),
      ack: () => ({ status: 204, body: null }),
      noteServed: () => {},
    };
    const adapter = await adapterWithBridge(bridge);
    const response = await request(route(adapter, THEME_STATE_PATH));
    expect(response.status).toBe(403);
  });

  it("refuses a foreign origin, a cross-site fetch and a wrong adapter secret", async () => {
    const adapter = await adapterWithBridge({
      state: () => ({ status: 200, body: state }),
      ack: () => ({ status: 204, body: null }),
      noteServed: () => {},
    });
    const foreign = await request(route(adapter, THEME_STATE_PATH), {
      headers: { ...BROWSER_FETCH_METADATA, origin: "http://evil.example" },
    });
    expect(foreign.status).toBe(403);
    const crossSite = await request(route(adapter, THEME_STATE_PATH), {
      headers: { ...BROWSER_FETCH_METADATA, "sec-fetch-site": "cross-site" },
    });
    expect(crossSite.status).toBe(403);
    const wrongSecret = await request(route(adapter, THEME_STATE_PATH), {
      headers: { "x-skill-studio-adapter": "not-the-secret" },
    });
    expect(wrongSecret.status).toBe(403);
  });

  it("passes an ack to the bridge and never proxies it to DSH", async () => {
    const host = await upstream();
    track(() => host.close());
    const received: unknown[] = [];
    const adapter = await startLocalAdapter({
      host: {
        authority: host.origin,
        port: Number(host.origin.split(":")[1]),
        cookie: "session=test",
      },
      token: "abcdefgh1234",
      themeBridge: {
        state: () => ({ status: 200, body: state }),
        ack: (raw) => {
          received.push(raw);
          return { status: 204, body: null };
        },
        noteServed: () => {},
      },
    });
    track(() => adapter.dispose());
    const body = JSON.stringify({ protocolVersion: "1.0", revision: 3 });
    const response = await request(route(adapter, THEME_ACK_PATH), {
      method: "POST",
      headers: { ...BROWSER_FETCH_METADATA, "content-type": "application/json" },
      body,
    });
    expect(response.status).toBe(204);
    expect(received).toEqual([JSON.parse(body)]);
    expect(host.hits).toEqual([]);
  });

  it("refuses a malformed ack body and an oversized one", async () => {
    const adapter = await adapterWithBridge({
      state: () => ({ status: 200, body: state }),
      ack: () => ({ status: 400, body: { error: "test" } }),
      noteServed: () => {},
    });
    const malformed = await request(route(adapter, THEME_ACK_PATH), {
      method: "POST",
      headers: { ...BROWSER_FETCH_METADATA, "content-type": "application/json" },
      body: "{not json",
    });
    expect(malformed.status).toBe(400);
    const oversized = await request(route(adapter, THEME_ACK_PATH), {
      method: "POST",
      headers: { ...BROWSER_FETCH_METADATA, "content-type": "application/json" },
      body: `{"x":"${"a".repeat(40 * 1024)}"}`,
    });
    expect(oversized.status).toBe(413);
  });

  it("rejects a wrong method with an explicit Allow header", async () => {
    const adapter = await adapterWithBridge({
      state: () => ({ status: 200, body: state }),
      ack: () => ({ status: 204, body: null }),
      noteServed: () => {},
    });
    const response = await request(route(adapter, THEME_STATE_PATH), {
      method: "POST",
      headers: BROWSER_FETCH_METADATA,
    });
    expect(response.status).toBe(405);
    expect(response.headers.allow).toBe("GET, HEAD");
  });

  it("serves 503 without touching the layer when C has no metrics", async () => {
    const adapter = await adapterWithBridge({
      state: () => ({ status: 503, body: { status: "waiting" } }),
      ack: () => ({ status: 409, body: { error: "no-instance" } }),
      noteServed: () => {
        throw new Error("must not be called for 503");
      },
    });
    const response = await request(route(adapter, THEME_STATE_PATH), {
      headers: BROWSER_FETCH_METADATA,
    });
    expect(response.status).toBe(503);
    expect(JSON.parse(response.body)).toEqual({ status: "waiting" });
  });

  it("answers a bridge failure instead of taking the Chat proxy down", async () => {
    const adapter = await adapterWithBridge({
      state: () => {
        throw new Error("boom");
      },
      ack: () => {
        throw new Error("boom");
      },
      noteServed: () => {},
    });
    const state = await request(route(adapter, THEME_STATE_PATH), {
      headers: BROWSER_FETCH_METADATA,
    });
    expect(state.status).toBe(500);
    expect(JSON.parse(state.body)).toEqual({ error: "theme-state-failed" });
    const ack = await request(route(adapter, THEME_ACK_PATH), {
      method: "POST",
      headers: { ...BROWSER_FETCH_METADATA, "content-type": "application/json" },
      body: "{}",
    });
    expect(ack.status).toBe(500);
    expect(JSON.parse(ack.body)).toEqual({ error: "ack-failed" });
  });
});

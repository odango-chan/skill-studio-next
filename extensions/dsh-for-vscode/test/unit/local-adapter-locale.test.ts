/**
 * Local Bridge locale channel.
 *
 * The controlled DSH page is same-origin with the adapter, so the B ca-mode
 * plugin reads the VS Code display-language state and returns an ack on the
 * existing loopback listener. No locale request reaches the upstream host.
 */

import http, { type IncomingHttpHeaders, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LOCALE_ACK_PATH, LOCALE_STATE_PATH } from "../../src/locale/protocol.js";
import type { LocaleBridge } from "../../src/transport/local-adapter.js";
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

async function adapterWithBridge(bridge: LocaleBridge): Promise<{
  adapter: LocalAdapter;
  hits: string[];
}> {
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
    localeBridge: bridge,
  });
  track(() => adapter.dispose());
  return { adapter, hits: host.hits };
}

describe("LocalAdapter locale bridge", () => {
  it("serves the VS Code language state without reaching upstream", async () => {
    const { adapter, hits } = await adapterWithBridge({
      state: () => ({ status: 200, body: { locale: "zh" } }),
      ack: () => ({ status: 204, body: null }),
    });
    const response = await request(`${adapter.origin}${adapter.prefix}/${LOCALE_STATE_PATH}`, {
      headers: { ...BROWSER_FETCH_METADATA },
    });
    expect(response.status).toBe(200);
    expect(JSON.parse(response.body)).toEqual({ locale: "zh" });
    expect(hits).toEqual([]);
  });

  it("passes an ack to the bridge and never proxies it to DSH", async () => {
    const ack = vi.fn(() => ({ status: 204, body: null }));
    const { adapter, hits } = await adapterWithBridge({
      state: () => ({ status: 200, body: {} }),
      ack,
    });
    const response = await request(`${adapter.origin}${adapter.prefix}/${LOCALE_ACK_PATH}`, {
      method: "POST",
      headers: { ...BROWSER_FETCH_METADATA, "content-type": "application/json" },
      body: JSON.stringify({ applied: true }),
    });
    expect(response.status).toBe(204);
    expect(ack).toHaveBeenCalledWith({ applied: true });
    expect(hits).toEqual([]);
  });

  it("refuses wrong methods and malformed ack bodies", async () => {
    const { adapter } = await adapterWithBridge({
      state: () => ({ status: 200, body: {} }),
      ack: () => ({ status: 204, body: null }),
    });
    const statePost = await request(`${adapter.origin}${adapter.prefix}/${LOCALE_STATE_PATH}`, {
      method: "POST",
      headers: { ...BROWSER_FETCH_METADATA },
      body: "{}",
    });
    expect(statePost.status).toBe(405);
    const badJson = await request(`${adapter.origin}${adapter.prefix}/${LOCALE_ACK_PATH}`, {
      method: "POST",
      headers: { ...BROWSER_FETCH_METADATA, "content-type": "application/json" },
      body: "{not-json",
    });
    expect(badJson.status).toBe(400);
  });
});

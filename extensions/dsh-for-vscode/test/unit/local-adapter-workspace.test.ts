/**
 * Local Bridge workspace channel (C3 transport).
 *
 * The controlled DSH page is same-origin with the adapter, so the B ca-mode
 * plugin reads the desired workspace revision and posts the DSH-side ack to the
 * existing loopback listener. No request on this channel reaches the upstream
 * DSH host and a malformed ack fails closed.
 */

import http, { type IncomingHttpHeaders, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { WorkspaceBridge } from "../../src/transport/local-adapter.js";
import { type LocalAdapter, startLocalAdapter } from "../../src/transport/local-adapter.js";
import {
  WORKSPACE_ACK_PATH,
  WORKSPACE_SESSION_OBSERVED_PATH,
  WORKSPACE_STATE_PATH,
} from "../../src/workspace/protocol.js";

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
    res.writeHead(200, {
      "content-type": "text/html",
      "cache-control": "public, max-age=60",
      etag: '"test-etag"',
      "last-modified": "Mon, 01 Jan 2024 00:00:00 GMT",
      vary: "accept-encoding",
    });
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

async function adapterWithBridge(
  bridge: WorkspaceBridge,
  options: { requestTraceLimit?: number } = {},
): Promise<{ adapter: LocalAdapter; hits: string[] }> {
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
    workspaceBridge: bridge,
    requestTraceLimit: options.requestTraceLimit,
  });
  track(() => adapter.dispose());
  return { adapter, hits: host.hits };
}

describe("LocalAdapter workspace bridge", () => {
  it("serves the state on the existing loopback listener without reaching upstream", async () => {
    const state = { status: 200, body: { apply: true, targetPath: "/work/a" } };
    const bridge: WorkspaceBridge = {
      state: () => state,
      ack: () => ({ status: 204, body: null }),
    };
    const { adapter, hits } = await adapterWithBridge(bridge);
    const response = await request(`${adapter.origin}${adapter.prefix}/${WORKSPACE_STATE_PATH}`, {
      headers: { ...BROWSER_FETCH_METADATA },
    });
    expect(response.status).toBe(200);
    expect(JSON.parse(response.body)).toEqual(state.body);
    expect(hits).toEqual([]);
  });

  it("accepts a browser ack on the same listener and calls the bridge validator", async () => {
    const ack = vi.fn(() => ({ status: 204, body: null }));
    const { adapter, hits } = await adapterWithBridge({
      state: () => ({ status: 503, body: { status: "no-instance" } }),
      ack,
    });
    const response = await request(`${adapter.origin}${adapter.prefix}/${WORKSPACE_ACK_PATH}`, {
      method: "POST",
      headers: { ...BROWSER_FETCH_METADATA, "content-type": "application/json" },
      body: JSON.stringify({ status: "applied" }),
    });
    expect(response.status).toBe(204);
    expect(ack).toHaveBeenCalledWith({ status: "applied" });
    expect(hits).toEqual([]);
  });

  it("accepts the independent Session observation on the same authenticated listener", async () => {
    const sessionObserved = vi.fn(() => ({ status: 204, body: null }));
    const { adapter, hits } = await adapterWithBridge({
      state: () => ({ status: 200, body: {} }),
      ack: () => ({ status: 204, body: null }),
      sessionObserved,
    });
    const response = await request(
      `${adapter.origin}${adapter.prefix}/${WORKSPACE_SESSION_OBSERVED_PATH}`,
      {
        method: "POST",
        headers: { ...BROWSER_FETCH_METADATA, "content-type": "application/json" },
        body: JSON.stringify({ source: "ca-mode", sessionId: "session-1" }),
      },
    );
    expect(response.status).toBe(204);
    expect(sessionObserved).toHaveBeenCalledWith({
      source: "ca-mode",
      sessionId: "session-1",
    });
    expect(hits).toEqual([]);
  });

  it("refuses wrong methods and malformed ack bodies", async () => {
    const { adapter } = await adapterWithBridge({
      state: () => ({ status: 200, body: {} }),
      ack: () => ({ status: 204, body: null }),
    });
    const statePost = await request(`${adapter.origin}${adapter.prefix}/${WORKSPACE_STATE_PATH}`, {
      method: "POST",
      headers: { ...BROWSER_FETCH_METADATA },
      body: "{}",
    });
    expect(statePost.status).toBe(405);
    const ackGet = await request(`${adapter.origin}${adapter.prefix}/${WORKSPACE_ACK_PATH}`, {
      headers: { ...BROWSER_FETCH_METADATA },
    });
    expect(ackGet.status).toBe(405);
    const badJson = await request(`${adapter.origin}${adapter.prefix}/${WORKSPACE_ACK_PATH}`, {
      method: "POST",
      headers: { ...BROWSER_FETCH_METADATA, "content-type": "application/json" },
      body: "{not-json",
    });
    expect(badJson.status).toBe(400);
    const tooLarge = await request(`${adapter.origin}${adapter.prefix}/${WORKSPACE_ACK_PATH}`, {
      method: "POST",
      headers: { ...BROWSER_FETCH_METADATA, "content-type": "application/json" },
      body: `"${"x".repeat(40_000)}"`,
    });
    expect(tooLarge.status).toBe(413);
  });

  it("records bounded upstream timing by document and resource class", async () => {
    const { adapter } = await adapterWithBridge({
      state: () => ({ status: 200, body: {} }),
      ack: () => ({ status: 204, body: null }),
    });
    const document = await request(adapter.baseUrl);
    const asset = await request(`${adapter.origin}${adapter.prefix}/assets/app.js`, {
      headers: { ...BROWSER_FETCH_METADATA },
    });
    const plugin = await request(`${adapter.origin}${adapter.prefix}/plugins/client.js`, {
      headers: { ...BROWSER_FETCH_METADATA },
    });

    expect(document.status).toBe(200);
    expect(asset.status).toBe(200);
    expect(plugin.status).toBe(200);
    const stats = adapter.stats();
    expect(stats.documentRequests).toBe(1);
    expect(stats.documentHeadersMsTotal ?? 0).toBeGreaterThanOrEqual(0);
    expect(stats.documentCompleteMsTotal ?? 0).toBeGreaterThanOrEqual(
      stats.documentHeadersMsTotal ?? 0,
    );
    expect(stats.documentBytes ?? 0).toBeGreaterThan(0);
    expect(stats.assetRequests ?? 0).toBe(1);
    expect(stats.assetBytes ?? 0).toBeGreaterThan(0);
    expect(stats.pluginRequests ?? 0).toBe(1);
    expect(stats.pluginBytes ?? 0).toBeGreaterThan(0);
    expect(stats.upstreamCompleteMsTotal ?? 0).toBeGreaterThanOrEqual(
      stats.upstreamHeadersMsTotal ?? 0,
    );
  });

  it("captures bounded sanitized per-request traces without exposing URLs or credentials", async () => {
    const { adapter } = await adapterWithBridge(
      {
        state: () => ({ status: 200, body: {} }),
        ack: () => ({ status: 204, body: null }),
      },
      { requestTraceLimit: 2 },
    );
    await request(adapter.baseUrl);
    await request(
      `${adapter.origin}${adapter.prefix}/assets/app.js?__adapter=secret-value&sessionId=private-session-id`,
      { headers: { ...BROWSER_FETCH_METADATA } },
    );
    await request(
      `${adapter.origin}${adapter.prefix}/plugins/client.js?revision=private-revision`,
      { headers: { ...BROWSER_FETCH_METADATA } },
    );

    const traces = adapter.requestTraces();
    expect(traces).toHaveLength(2);
    expect(traces.map((trace) => trace.resourceClass)).toEqual(["asset", "plugin"]);
    expect(traces.map((trace) => trace.routePattern)).toEqual(["/assets/*", "/plugins/*"]);
    for (const trace of traces) {
      expect(trace.requestId).toMatch(/^[0-9a-f-]{36}$/u);
      expect(trace.status).toBe(200);
      expect(trace.responseBytes).toBeGreaterThan(0);
      expect(trace.responseHeadersMs).toBeGreaterThanOrEqual(0);
      expect(trace.firstByteMs).toBeGreaterThanOrEqual(trace.responseHeadersMs ?? 0);
      expect(trace.upstreamCompleteMs).toBeGreaterThanOrEqual(trace.firstByteMs ?? 0);
      expect(trace.downstreamCompleteMs).toBeGreaterThanOrEqual(trace.upstreamCompleteMs ?? 0);
      expect(trace.contentType).toBe("text/html");
      expect(trace.cacheControl).toBe("public, max-age=60");
      expect(trace.etag).toBe('"test-etag"');
      expect(trace.lastModified).toBe("Mon, 01 Jan 2024 00:00:00 GMT");
      expect(trace.vary).toBe("accept-encoding");
      expect(trace.cacheObservation).toBe("unknown-at-adapter");
      expect(JSON.stringify(trace)).not.toMatch(
        /secret-value|private-session-id|private-revision|__adapter/iu,
      );
    }
  });

  it("maps a throwing ack handler to 500 instead of crashing the proxy", async () => {
    const { adapter } = await adapterWithBridge({
      state: () => ({ status: 200, body: {} }),
      ack: () => {
        throw new Error("ack exploded");
      },
    });
    const response = await request(`${adapter.origin}${adapter.prefix}/${WORKSPACE_ACK_PATH}`, {
      method: "POST",
      headers: { ...BROWSER_FETCH_METADATA, "content-type": "application/json" },
      body: "{}",
    });
    expect(response.status).toBe(500);
  });
});

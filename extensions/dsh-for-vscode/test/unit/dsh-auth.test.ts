/**
 * Launch-URL authentication tests (C2 transport).
 *
 * A fake DSH host answers the real local-client handshake shape: `GET /?token=…`
 * mints a signed cookie, anything else does not. Everything runs on loopback with
 * OS-assigned ports; no external network and no real DSH install is involved.
 */

import http from "node:http";
import type { AddressInfo, Socket } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { authenticateWithLaunchUrl, DshAuthError } from "../../src/transport/dsh-auth.js";

/** A failure carrying the optional classification the transport sets. */
type CapturedError = Error & { code?: string };

interface FakeRequest {
  url: string;
  headers: http.IncomingHttpHeaders;
}

interface FakeHost {
  port: number;
  authority: string;
  launchUrl: string;
  requests: FakeRequest[];
  close(): Promise<void>;
}

/** One fake DSH Web host: mints `cookies` for the expected launch token. */
async function startFakeHost(
  options: { token?: string; cookies?: string[] } = {},
): Promise<FakeHost> {
  const token = options.token ?? "launch-token-123";
  const cookies = options.cookies ?? ["dsh-auth-test=v1.payload.signed"];
  const requests: FakeRequest[] = [];
  const sockets = new Set<Socket>();
  const server = http.createServer((request, response) => {
    requests.push({ url: request.url ?? "/", headers: request.headers });
    const requestUrl = new URL(request.url ?? "/", "http://fake.invalid");
    if (requestUrl.searchParams.get("token") === token) {
      response.writeHead(303, { location: "./", "set-cookie": cookies });
      response.end();
      return;
    }
    response.writeHead(200, { "content-type": "text/plain; charset=utf-8" });
    response.end("no session cookie minted");
  });
  server.on("connection", (socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  return {
    port,
    authority: `127.0.0.1:${port}`,
    launchUrl: `http://127.0.0.1:${port}/?token=${token}`,
    requests,
    close: async () => {
      for (const socket of sockets) socket.destroy();
      sockets.clear();
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

/** Await a promise that must reject and return its error. */
async function captureError(run: () => Promise<unknown>): Promise<CapturedError> {
  try {
    await run();
  } catch (error) {
    return error as CapturedError;
  }
  throw new Error("expected the operation to reject, but it succeeded");
}

/** A loopback port with no listener, for transport-failure tests. */
async function closedPort(): Promise<number> {
  const server = http.createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  await new Promise<void>((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
  return port;
}

const fakeHosts: FakeHost[] = [];

afterEach(async () => {
  for (const fake of fakeHosts.splice(0)) await fake.close();
});

async function fakeHost(options: { token?: string; cookies?: string[] } = {}): Promise<FakeHost> {
  const fake = await startFakeHost(options);
  fakeHosts.push(fake);
  return fake;
}

describe("authenticateWithLaunchUrl", () => {
  it("redeems a launch URL for the dsh-auth cookie with one plain GET", async () => {
    const fake = await fakeHost({
      token: "launch-token-123",
      cookies: ["other-cookie=ignored", "dsh-auth-test=v1.payload.signature"],
    });
    const host = await authenticateWithLaunchUrl(fake.launchUrl);
    expect(host).toEqual({
      port: fake.port,
      authority: fake.authority,
      cookie: "dsh-auth-test=v1.payload.signature",
      source: "launch-token",
    });
    // One request: the 303 is not followed, and the launch token itself is never
    // sent anywhere else.
    expect(fake.requests).toHaveLength(1);
    expect(fake.requests[0]?.url).toBe("/?token=launch-token-123");
    expect(fake.requests[0]?.headers.host).toBe(fake.authority);
  });

  it("reports an explicit cookie rejection as DSH_AUTH_REJECTED", async () => {
    const fake = await fakeHost({ token: "expected" });
    const error = await captureError(() =>
      authenticateWithLaunchUrl(`http://127.0.0.1:${fake.port}/?token=wrong`, {
        timeoutMs: 500,
        retries: 1,
      }),
    );
    expect(error).toBeInstanceOf(DshAuthError);
    expect(error.code).toBe("DSH_AUTH_REJECTED");
    expect(error.message).toMatch(/cookie/u);
  });

  it("keeps a transport failure distinct as DSH_AUTH_TRANSPORT and leaks no token", async () => {
    const port = await closedPort();
    const error = await captureError(() =>
      authenticateWithLaunchUrl(`http://127.0.0.1:${port}/?token=super-secret-token`, {
        timeoutMs: 250,
        retries: 1,
      }),
    );
    expect(error).toBeInstanceOf(DshAuthError);
    expect(error.code).toBe("DSH_AUTH_TRANSPORT");
    expect(error.message).toMatch(/did not answer/u);
    expect(error.message).not.toContain("super-secret-token");
    expect(error.message).not.toContain("token=");
  });

  it("refuses a non-HTTP launch URL protocol", async () => {
    for (const launchUrl of ["file:///tmp/launch", "ftp://127.0.0.1:1/?token=x"]) {
      const error = await captureError(() => authenticateWithLaunchUrl(launchUrl));
      expect(error.message).toMatch(/protocol/u);
    }
  });

  it("refuses a launch URL that is not loopback", async () => {
    for (const launchUrl of [
      "http://example.com/?token=x",
      "https://10.1.2.3:4242/?token=x",
      "http://127.0.0.1.nip.io:4242/?token=x",
    ]) {
      const error = await captureError(() => authenticateWithLaunchUrl(launchUrl));
      expect(error.message).toMatch(/loopback/u);
      expect(error.code).toBeUndefined();
    }
  });

  it("accepts localhost and IPv6 loopback spellings as loopback hosts", async () => {
    const port = await closedPort();
    for (const hostname of ["localhost", "[::1]"]) {
      const error = await captureError(() =>
        authenticateWithLaunchUrl(`http://${hostname}:${port}/?token=x`, {
          timeoutMs: 250,
          retries: 1,
        }),
      );
      // Reaching the transport layer proves the hostname passed the loopback gate.
      expect(error.code).toBe("DSH_AUTH_TRANSPORT");
      expect(error.message).not.toMatch(/loopback/u);
    }
  });
});

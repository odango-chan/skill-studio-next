/**
 * DSH native launch-URL Session Cookie bootstrap (C2 transport, ported from the verified demo).
 *
 * The DSH Web UI mints a one-shot signed browser-session cookie for its own
 * launch URL (`dsh web: http://127.0.0.1:<port>/?token=…`). A VS Code Webview
 * cannot set that cookie for the DSH origin, so the extension redeems the launch
 * URL for the cookie exactly once and keeps the pair inside the extension host;
 * the loopback adapter in `local-adapter.ts` then presents it upstream.
 *
 * The launch token is the only credential handled here. It is read from the
 * SecretStorage-managed launch URL and never logged, embedded in an error message
 * or written anywhere. The redeemed authority is returned as a fact: the instance
 * manager compares it with the authority it launched, so a redirect or a token
 * answered by a different host fails closed in the caller.
 *
 * Security invariants (ported verbatim from `chat/host.js`):
 *  - only `http:` and `https:` launch URLs are accepted;
 *  - the host must be loopback: `127.0.0.1`, `::1` or `localhost`;
 *  - one plain GET of `pathname + search` with `host: authority`, no redirect
 *    following;
 *  - a transport failure is distinct from an explicit cookie rejection
 *    (`DSH_AUTH_TRANSPORT` vs `DSH_AUTH_REJECTED`) so a busy host is never
 *    mistaken for a rejected token.
 */

import http from "node:http";

/** Default per-attempt request timeout; a freshly spawned host answers slowly. */
const AUTH_REQUEST_TIMEOUT_MS = 10_000;
/** Attempts while a freshly started host is coming up (one attempt = one GET). */
const AUTH_ATTEMPTS = 12;
/** Delay between transport retries. */
const AUTH_RETRY_DELAY_MS = 750;
/** Loopback host names a launch URL may use. */
const LOOPBACK_HOSTS: readonly string[] = ["127.0.0.1", "::1", "localhost"];

/** The authenticated loopback authority and the browser-session cookie for it. */
export interface AuthenticatedHost {
  port: number;
  authority: string;
  cookie: string;
  source: string;
}

export interface AuthenticateOptions {
  /** Per-attempt request timeout in milliseconds. Defaults to 10_000. */
  timeoutMs?: number;
  /** Maximum number of attempts, at least 1. Defaults to 12. */
  retries?: number;
}

export type DshAuthErrorCode = "DSH_AUTH_TRANSPORT" | "DSH_AUTH_REJECTED";

/** Failure of the launch-URL handshake, classified for the caller's policy. */
export class DshAuthError extends Error {
  readonly code: DshAuthErrorCode;

  constructor(code: DshAuthErrorCode, message: string) {
    super(message);
    this.name = "DshAuthError";
    this.code = code;
  }
}

export interface DshHttpResponse {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: string;
}

export interface DshRequestOptions {
  headers?: Record<string, string>;
  timeoutMs?: number;
}

/**
 * Single HTTP GET without redirect following.
 *
 * The response headers are returned as Node parsed them so the caller can inspect
 * `set-cookie`; the body is decoded as UTF-8 text (only the boot marker check uses
 * it).
 */
export function request(
  urlString: string,
  options: DshRequestOptions = {},
): Promise<DshHttpResponse> {
  const url = new URL(urlString);
  const timeoutMs = positiveDuration(options.timeoutMs, AUTH_REQUEST_TIMEOUT_MS);
  return new Promise((resolve, reject) => {
    const headers: http.OutgoingHttpHeaders = { ...(options.headers ?? {}) };
    if (headers.host === undefined) headers.host = url.host;
    const client = http.request(
      {
        hostname: url.hostname,
        port: url.port || 80,
        path: url.pathname + url.search,
        method: "GET",
        headers,
      },
      (response) => {
        // A reset after headers is reported on the response. A stranded GET
        // would block the supervisor tick as well as the adapter health check.
        response.once("error", reject);
        response.once("close", () => {
          if (!response.complete) reject(new Error("incomplete DSH response"));
        });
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
    client.setTimeout(timeoutMs, () => client.destroy(new Error(`timeout after ${timeoutMs} ms`)));
    client.on("error", reject);
    client.end();
  });
}

/**
 * Redeem a launch URL (`dsh web: http://127.0.0.1:<port>/?token=…`) for the
 * browser-session cookie it mints.
 *
 * This is DSH's native local-client Session Cookie bootstrap, not a Studio-owned
 * authentication system. It is DSH's own supported local-client
 * handshake: the `?token=` is bound to the exact authority that printed it, so it
 * proves both the process identity and the authority, and it needs no access to
 * the user's credential document. The returned authority is the URL's authority;
 * validating it against the instance record is the manager's job.
 */
export async function authenticateWithLaunchUrl(
  launchUrl: string,
  options: AuthenticateOptions = {},
): Promise<AuthenticatedHost> {
  const url = new URL(launchUrl);
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error(`unsupported DSH server URL protocol ${url.protocol}`);
  }
  const hostname = stripIpv6Brackets(url.hostname);
  if (!LOOPBACK_HOSTS.includes(hostname)) {
    throw new Error(`the DSH launch URL must point at a loopback host, got ${url.hostname}`);
  }
  const authority = url.host;
  const attempts = positiveInteger(options.retries, AUTH_ATTEMPTS);
  const timeoutMs = positiveDuration(options.timeoutMs, AUTH_REQUEST_TIMEOUT_MS);
  // Retry briefly: a freshly spawned host has printed its URL but may need a
  // moment before it answers, and failing here would strand an otherwise healthy
  // auto-start.
  let response: DshHttpResponse | null = null;
  let lastError: unknown = null;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      response = await request(url.href, { headers: { host: authority }, timeoutMs });
      break;
    } catch (error) {
      lastError = error;
      if (attempt + 1 < attempts) await delay(AUTH_RETRY_DELAY_MS);
    }
  }
  if (response === null) {
    // Transport failure: the host may still be alive but busy/unreachable. This
    // must stay distinguishable from an explicit token rejection, because only the
    // latter is evidence about the token and the former says nothing about the
    // instance (and must never authorise a stop).
    const detail =
      lastError instanceof Error
        ? lastError.message
        : lastError === null
          ? "unknown error"
          : String(lastError);
    throw new DshAuthError(
      "DSH_AUTH_TRANSPORT",
      `the DSH host did not answer at ${authority}: ${detail}`,
    );
  }
  const raw = response.headers["set-cookie"];
  const cookies = Array.isArray(raw) ? raw : raw === undefined ? [] : [raw];
  const cookie = findAuthCookie(cookies);
  if (cookie !== null) {
    return { port: Number(url.port || 80), authority, cookie, source: "launch-token" };
  }
  throw new DshAuthError(
    "DSH_AUTH_REJECTED",
    "the DSH server did not mint a session cookie for its launch URL. " +
      "The launch token is missing, expired, or the process is not a DSH Web host.",
  );
}

/** Return the first `dsh-auth-*` name/value pair from the response cookie list. */
function findAuthCookie(cookies: readonly string[]): string | null {
  for (const entry of cookies) {
    const pair = entry.split(";")[0];
    // The DSH host prefixes the browser-session cookie with `dsh-auth-`. Any other
    // Set-Cookie is ignored, never guessed at.
    if (pair?.startsWith("dsh-auth-")) return pair;
  }
  return null;
}

/** Strip the brackets WHATWG `URL.hostname` keeps around an IPv6 literal. */
function stripIpv6Brackets(hostname: string): string {
  return hostname.replace(/^\[/u, "").replace(/\]$/u, "");
}

/** Coerce an option to a whole number of attempts, never below one. */
function positiveInteger(value: number | undefined, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.max(1, Math.floor(value));
}

/** Coerce an option to a positive millisecond duration. */
function positiveDuration(value: number | undefined, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return fallback;
  return value;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

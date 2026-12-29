/**
 * DSH loopback adapter (C2 transport, ported from the verified demo).
 *
 * The DSH Web UI is a browser application served by the `dsh web` host on loopback.
 * A VS Code Webview cannot set the host's `SameSite` session cookie for the DSH
 * origin, and a plain cross-site iframe navigation is refused by the `/api` fence.
 * The extension therefore runs this adapter in front of the one managed host:
 *
 *   Webview (vscode-webview://) ──iframe──▶ http://127.0.0.1:<adapter>/dsh-<token>/
 *                                                │ inject Host + Cookie,
 *                                                │ drop browser Origin/Sec-Fetch,
 *                                                ▼
 *                                          http://127.0.0.1:<dsh>/  (real UI)
 *
 * ## What this module does NOT do
 *
 *  - It never discovers or probes a host the user started. The only host it talks
 *    to is the one the instance manager launched, verified and authenticated.
 *  - It never reads the DSH credential document or mints a cookie from the signing
 *    secret. The launch token redeemed by `dsh-auth.ts` is the supported
 *    local-client handshake.
 *  - It never rewrites the DSH HTML or injects styles/scripts into it. The DSH
 *    document is proxied byte-for-byte.
 *
 * ## Session restore entry
 *
 * A frame entry may carry `SESSION_RESUME_PARAM`. The adapter then serves one
 * adapter-origin bootstrap page that writes DSH's own localStorage selection
 * pointer and redirects to the unmodified DSH entry. That page renders no chat,
 * creates no Session and never opens a Session log. The secret-bearing entry
 * navigation is still required, and the DSH document itself is never modified.
 *
 * ## Access control (ported verbatim)
 *
 * A random path token is not a sufficient boundary on its own: a token in a URL
 * leaks through history and logs. The adapter enforces independent checks:
 *
 *  1. Bind to `127.0.0.1` only. Never `0.0.0.0`, never a LAN interface.
 *  2. The frame's first document navigation carries the per-start secret in the
 *     URL; every later request must satisfy the browser-authored fetch-metadata
 *     policy or present the per-start secret header (which a cross-origin page
 *     cannot set without a CORS preflight the adapter never answers).
 *  3. A foreign `Origin` is refused outright; the adapter grants no CORS.
 *  4. A WebSocket handshake carries the secret as a sub-protocol token
 *     (`skill-studio-adapter.<secret>`); a handshake with neither a secret nor an
 *     allowed browser `Origin` is refused.
 *  5. `__status` exposes health, the upstream authority and counters — never the
 *     cookie, the launch token or the adapter secret.
 */

import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import http from "node:http";
import net from "node:net";
import { performance } from "node:perf_hooks";
import { isSafeSessionId, type LogSink } from "../instance/contracts.js";
import { LOCALE_ACK_PATH, LOCALE_STATE_PATH } from "../locale/protocol.js";
import { THEME_ACK_PATH, THEME_STATE_PATH } from "../theme/protocol.js";
import {
  WORKSPACE_ACK_PATH,
  WORKSPACE_SESSION_OBSERVED_PATH,
  WORKSPACE_STATE_PATH,
} from "../workspace/protocol.js";
import { request } from "./dsh-auth.js";

/** Header a same-adapter request must carry; a cross-origin page cannot set it. */
export const ADAPTER_SECRET_HEADER = "x-skill-studio-adapter";
/** Query parameter carrying the secret, for the entry navigation. */
export const ADAPTER_SECRET_PARAM = "__adapter";
/** Sub-protocol token prefix carrying the secret on a WebSocket handshake. */
export const ADAPTER_SECRET_PROTOCOL_PREFIX = "skill-studio-adapter.";
/**
 * Optional entry-navigation marker that asks the adapter to write DSH's own
 * persisted Session selection before the real UI boots.
 */
export const SESSION_RESUME_PARAM = "__skill-studio-resume-session";
/**
 * DSH's localStorage key for its main-view Session selection.
 *
 * Verified against both supported 0.2.2-rc.5 and 0.3.0-rc.2: the workspace
 * client rehydrates this snapshot synchronously at module initialisation and
 * reads `{sessionId}` during the initial restore. The bootstrap page can
 * therefore write the same JSON shape before DSH boots on either version.
 */
export const DSH_SESSION_SELECTION_KEY = "dsh.sessions.current";

/** Health probe timeout: the upstream is local and already verified. */
const PROBE_TIMEOUT_MS = 800;
/** Health answers are cached briefly so a chat rerender does not stampede DSH. */
const STATUS_CACHE_MS = 1500;
/** How long one upstream HTTP request may take before it is aborted with a 502. */
const UPSTREAM_TIMEOUT_MS = 120_000;
/** Delay between preferred-port bind retries while a previous host is closing. */
const PORT_RETRY_DELAY_MS = 250;
/** Default preferred-port grace, matching the demo's extension-host reload budget. */
const DEFAULT_PORT_GRACE_MS = 15_000;

/** Hop-by-hop headers that must not be forwarded by a proxy. */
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

/**
 * Headers owned by the adapter. The browser half of a Webview reports a
 * `vscode-webview://` origin, which the DSH fence treats as cross-site; the
 * adapter is the trusted local client, so it presents its own Host/Cookie and
 * omits those browser-origin headers.
 */
const ADAPTER_OWNED = new Set(["host", "cookie", "origin", "referer", ADAPTER_SECRET_HEADER]);

/** Headers a WebSocket handshake must keep when it is tunnelled upstream. */
const WEBSOCKET_FORWARDED_HEADERS: readonly string[] = [
  "sec-websocket-key",
  "sec-websocket-version",
  "sec-websocket-protocol",
  "sec-websocket-extensions",
];

/** `Sec-Fetch-*` describe the browser's own origin; replaced by the adapter. */
function isFetchMetadata(name: string): boolean {
  return name.startsWith("sec-fetch-");
}

/** The authenticated upstream facts the adapter proxies to (C1 `RedeemedHost`). */
export interface AdapterHost {
  authority: string;
  port: number;
  cookie: string;
  /** Present when the manager records how the host was authenticated. */
  source?: string;
}

export interface LocalAdapterOptions {
  host: AdapterHost;
  token: string;
  preferredPort?: number;
  preferredPortGraceMs?: number;
  log?: LogSink;
  /**
   * Optional same-origin theme bridge. The controlled DSH page asks for the
   * current VS Code appearance here, and B's managed runtime posts its
   * application ack back through the same route.
   */
  themeBridge?: ThemeBridge;
  /**
   * Optional same-origin workspace bridge. C serves the desired workspace
   * revision here and records the DSH-side acknowledgement. It rides the same
   * loopback listener as the DSH page; no second port is opened.
   */
  workspaceBridge?: WorkspaceBridge;
  /**
   * Optional same-origin locale bridge. C serves the VS Code display language
   * here and records the B plugin's observed DSH locale acknowledgement.
   */
  localeBridge?: LocaleBridge;
  /**
   * Retain a bounded per-request trace for acceptance diagnostics only.
   * Zero (the default) disables trace collection entirely.
   */
  requestTraceLimit?: number;
}

/** The theme bridge surface the adapter serves (kept `vscode`-free). */
export interface ThemeBridge {
  state(): { status: number; body: unknown };
  ack(raw: unknown): { status: number; body: unknown };
  noteServed(revision: number): void;
}

/** The workspace bridge surface the adapter serves (kept `vscode`-free). */
export interface WorkspaceBridge {
  state(): { status: number; body: unknown };
  ack(raw: unknown): { status: number; body: unknown };
  /** Early Session selection signal; independent of the Workspace read-back ACK. */
  sessionObserved?(raw: unknown): { status: number; body: unknown };
}

/** The locale bridge surface the adapter serves (kept `vscode`-free). */
export interface LocaleBridge {
  state(): { status: number; body: unknown };
  ack(raw: unknown): { status: number; body: unknown };
}

export interface AdapterAccessPolicy {
  secret: string;
  adapterOrigin: string;
  upstreamOrigins: readonly string[];
}

export interface AdapterAccessDecision {
  ok: boolean;
  reason: string;
}

export interface AdapterHealth {
  ok: boolean;
  status: number;
  error?: string;
}

/** Traffic counters are diagnostics, not control flow. */
export type AdapterStats = Record<string, number>;

export interface AdapterRequestTrace {
  requestId: string;
  method: string;
  resourceClass: "document" | "asset" | "plugin" | "api" | "other";
  routePattern: string;
  requestStartedAtEpochMs: number;
  responseHeadersMs: number | null;
  firstByteMs: number | null;
  upstreamCompleteMs: number | null;
  downstreamCompleteMs: number | null;
  status: number | null;
  contentType: string | null;
  contentLength: string | null;
  contentEncoding: string | null;
  cacheControl: string | null;
  etag: string | null;
  lastModified: string | null;
  vary: string | null;
  responseBytes: number;
  concurrentRequestsAtStart: number;
  outcome: "complete" | "upstream-error" | "downstream-aborted";
  cacheObservation: "unknown-at-adapter";
  brokerScriptReuse: "hit" | "miss" | null;
  maxChunkGapMs: number;
  writePauses: number;
  writePauseMs: number;
}

/** The loopback bridge in front of one authenticated DSH host. */
export interface LocalAdapter {
  origin: string;
  port: number;
  prefix: string;
  /** Entry URL carrying the per-start secret; the iframe `src`. */
  baseUrl: string;
  frameUrl: string;
  /**
   * Entry URL that first sets DSH's own persisted selection to `sessionId` in a
   * same-origin bootstrap page and then redirects to the unmodified entry.
   * Invalid/absent ids return the ordinary `baseUrl`.
   */
  resumeUrl(sessionId: string | null | undefined): string;
  statusUrl: string;
  secret: string;
  health(): Promise<AdapterHealth>;
  stats(): AdapterStats;
  /** Sanitized, bounded per-request traces. Empty when collection is disabled. */
  requestTraces(): AdapterRequestTrace[];
  /** True when `url` belongs to this adapter instance. */
  owns(url: string): boolean;
  dispose(): void;
}

/**
 * Decide whether an inbound request belongs to the DSH document this adapter
 * serves.
 *
 * A cookie cannot work: the DSH frame is a cross-site iframe under a
 * `vscode-webview://` document, so Chrome treats the adapter as a third-party
 * site and never sends a `SameSite` cookie on the frame's subresource loads.
 * `Origin` cannot be the primary gate either: a same-origin subresource of the
 * rewritten document reports the *upstream* authority, not the adapter's.
 *
 * What is used is the browser's own fetch metadata, which page script cannot set:
 *
 *  1. `same-origin` / `same-site` / `none` with a complete browser metadata set →
 *     admitted. This is the DSH document loading its own subresources.
 *  2. `cross-site` → refused.
 *  3. No fetch metadata (a non-browser client) → requires the per-start secret
 *     header, which a cross-origin page cannot set without a CORS preflight the
 *     adapter never answers.
 *  4. An `Origin` that is neither the adapter nor the upstream DSH authority is
 *     refused outright; the adapter grants no CORS.
 *  5. A WebSocket handshake cannot set custom headers, so the secret travels as a
 *     sub-protocol token; the browser's own handshake (which always sends an
 *     `Origin` already proven to be this adapter or the DSH document) is admitted
 *     through that origin, exactly as in the demo.
 */
export function checkAdapterAccess(
  incoming: http.IncomingMessage,
  policy: AdapterAccessPolicy,
): AdapterAccessDecision {
  const originValue = firstHeader(incoming.headers.origin).trim();
  if (originValue !== "" && originValue !== "null") {
    const known =
      originValue === policy.adapterOrigin || policy.upstreamOrigins.includes(originValue);
    if (!known) return { ok: false, reason: "foreign-origin" };
  }

  const siteValue = firstHeader(incoming.headers["sec-fetch-site"]).toLowerCase();

  // Fetch metadata is only trustworthy when the *browser* produced it. A raw HTTP
  // client can set `Sec-Fetch-Site` to anything, so a request that is not
  // accompanied by a browser-authored header set could simply claim `same-site`.
  // What separates the two: a real browser always sends `Sec-Fetch-Mode` and
  // `Sec-Fetch-Dest`, and never sends `Sec-Fetch-Site` alone.
  const hasBrowserMetadata =
    (siteValue === "same-origin" || siteValue === "same-site" || siteValue === "none") &&
    incoming.headers["sec-fetch-mode"] !== undefined &&
    incoming.headers["sec-fetch-dest"] !== undefined;

  if (siteValue === "cross-site") return { ok: false, reason: "cross-site" };

  const presented = readAdapterCredential(incoming);
  if (presented !== "" && timingSafeEqualString(presented, policy.secret)) {
    return { ok: true, reason: hasBrowserMetadata ? "secret+browser" : "secret" };
  }
  if (presented !== "") return { ok: false, reason: "wrong-adapter-secret" };

  // No secret: this can only be the frame's own document/subresource loads, which
  // Chrome issues with fetch metadata but without a way to attach a header. Accept
  // them only with a complete browser-authored metadata set, which a raw client
  // would have to forge in full — and keep the per-start secret required for the
  // entry navigation in the server, where it is the actual boundary.
  if (hasBrowserMetadata) return { ok: true, reason: `browser-${siteValue}` };

  // A WebSocket handshake carries no fetch metadata and cannot set custom headers,
  // but a real browser always sends its `Origin`, which was already proven above to
  // be this adapter or the DSH document. An absent origin is refused.
  if (incoming.headers.upgrade !== undefined) {
    if (originValue === "" || originValue === "null") {
      return { ok: false, reason: "upgrade-without-origin" };
    }
    return { ok: true, reason: "upgrade-origin" };
  }
  return { ok: false, reason: "missing-adapter-secret" };
}

/** Read the adapter secret from the header or the `Sec-WebSocket-Protocol`. */
function readAdapterCredential(incoming: http.IncomingMessage): string {
  const header = firstHeader(incoming.headers[ADAPTER_SECRET_HEADER]).trim();
  if (header !== "") return header;
  const protocols = incoming.headers["sec-websocket-protocol"];
  const list = Array.isArray(protocols) ? protocols.join(",") : (protocols ?? "");
  for (const token of list.split(",")) {
    const trimmed = token.trim();
    if (trimmed.startsWith(ADAPTER_SECRET_PROTOCOL_PREFIX)) {
      return trimmed.slice(ADAPTER_SECRET_PROTOCOL_PREFIX.length);
    }
  }
  return "";
}

/** First value of a possibly repeated inbound header, trimmed later by callers. */
function firstHeader(value: string | string[] | undefined): string {
  if (Array.isArray(value)) return value[0] ?? "";
  return value ?? "";
}

/** Constant-time string compare, so a token guess is not measurable. */
function timingSafeEqualString(left: string, right: string): boolean {
  const leftBuffer = Buffer.from(left, "utf8");
  const rightBuffer = Buffer.from(right, "utf8");
  if (leftBuffer.length !== rightBuffer.length) return false;
  return timingSafeEqual(leftBuffer, rightBuffer);
}

/**
 * Rewrite one inbound browser header to what the DSH host expects from a local
 * trusted client.
 */
function rewriteRequestHeaders(
  headers: http.IncomingHttpHeaders,
): Record<string, string | string[]> {
  const out: Record<string, string | string[]> = {};
  for (const [rawName, value] of Object.entries(headers)) {
    if (value === undefined) continue;
    const name = rawName.toLowerCase();
    if (HOP_BY_HOP.has(name) || ADAPTER_OWNED.has(name) || isFetchMetadata(name)) continue;
    out[name] = value;
  }
  return out;
}

/** Drop hop-by-hop and cookie headers from an upstream response. */
function rewriteResponseHeaders(headers: http.IncomingHttpHeaders): http.OutgoingHttpHeaders {
  const out: http.OutgoingHttpHeaders = {};
  for (const [rawName, value] of Object.entries(headers)) {
    if (value === undefined) continue;
    const name = rawName.toLowerCase();
    if (HOP_BY_HOP.has(name)) continue;
    // The adapter owns session state; never let an upstream Set-Cookie leak a
    // second authority into the Webview cookie jar.
    if (name === "set-cookie" || name === "x-ssn-script-reuse") continue;
    out[name] = value;
  }
  return out;
}

/**
 * Start the loopback adapter in front of one authenticated DSH Web host.
 *
 * The returned `baseUrl`/`frameUrl` carry the one-shot secret that admits the
 * first document navigation. It is not a general credential: every later request
 * is checked by browser-set fetch metadata, which page script cannot forge.
 */
export async function startLocalAdapter(options: LocalAdapterOptions): Promise<LocalAdapter> {
  const { host, token } = options;
  const log: LogSink = options.log ?? (() => {});
  const themeBridge = options.themeBridge;
  const workspaceBridge = options.workspaceBridge;
  const localeBridge = options.localeBridge;
  const configuredTraceLimit = options.requestTraceLimit ?? 0;
  const requestTraceLimit = Number.isFinite(configuredTraceLimit)
    ? Math.max(0, Math.min(512, Math.floor(configuredTraceLimit)))
    : 0;
  const requestTraces: AdapterRequestTrace[] = [];
  let activeUpstreamRequests = 0;
  // Reserve the full response size before allowing a script to span socket drains.
  const scriptBudget = 4 * 1024 * 1024;
  let reservedScriptBytes = 0;
  if (!/^[a-z0-9-]{8,64}$/u.test(token)) {
    throw new Error("adapter token must be 8-64 lowercase alphanumeric or dash characters");
  }
  const secret = randomBytes(24).toString("hex");
  const prefix = `/dsh-${token}`;
  const accessPolicy: AdapterAccessPolicy & { adapterOrigin: string; upstreamOrigins: string[] } = {
    secret,
    // The adapter's own origin, plus the upstream DSH authority (which is what a
    // same-origin subresource of the rewritten document reports). Both are filled
    // in once the port is bound.
    adapterOrigin: "",
    upstreamOrigins: [],
  };
  let healthCache: { at: number; value: AdapterHealth } | null = null;
  const counters: AdapterStats = {
    requests: 0,
    assets: 0,
    apiRequests: 0,
    webSocketOpens: 0,
    refused: 0,
    failures: 0,
    upstreamHeadersMsTotal: 0,
    upstreamHeadersMsMax: 0,
    upstreamCompleteMsTotal: 0,
    upstreamCompleteMsMax: 0,
    documentRequests: 0,
    documentHeadersMsTotal: 0,
    documentHeadersMsMax: 0,
    documentCompleteMsTotal: 0,
    documentCompleteMsMax: 0,
    documentBytes: 0,
    assetRequests: 0,
    assetHeadersMsTotal: 0,
    assetHeadersMsMax: 0,
    assetCompleteMsTotal: 0,
    assetCompleteMsMax: 0,
    assetBytes: 0,
    pluginRequests: 0,
    pluginHeadersMsTotal: 0,
    pluginHeadersMsMax: 0,
    pluginCompleteMsTotal: 0,
    pluginCompleteMsMax: 0,
    pluginBytes: 0,
    apiHeadersMsTotal: 0,
    apiHeadersMsMax: 0,
    apiCompleteMsTotal: 0,
    apiCompleteMsMax: 0,
    apiBytes: 0,
    otherRequests: 0,
    otherHeadersMsTotal: 0,
    otherHeadersMsMax: 0,
    otherCompleteMsTotal: 0,
    otherCompleteMsMax: 0,
    otherBytes: 0,
  };
  const bump = (name: string): void => {
    counters[name] = (counters[name] ?? 0) + 1;
  };
  const addTiming = (name: string, value: number): void => {
    counters[name] = (counters[name] ?? 0) + value;
  };
  const maxTiming = (name: string, value: number): void => {
    counters[name] = Math.max(counters[name] ?? 0, value);
  };

  async function health(): Promise<AdapterHealth> {
    if (healthCache !== null && Date.now() - healthCache.at < STATUS_CACHE_MS) {
      return healthCache.value;
    }
    try {
      const response = await request(`http://${host.authority}/`, {
        headers: { cookie: host.cookie },
        timeoutMs: PROBE_TIMEOUT_MS,
      });
      const ok = response.status === 200 && response.body.includes("__DSH_BOOT__");
      const value: AdapterHealth = ok
        ? { ok, status: response.status }
        : { ok, status: response.status, error: `HTTP ${response.status}` };
      healthCache = { at: Date.now(), value };
      return value;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const value: AdapterHealth = { ok: false, status: 0, error: message };
      healthCache = { at: Date.now(), value };
      return value;
    }
  }

  function refuse(response: http.ServerResponse, reason: string): void {
    bump("refused");
    log("adapter.refused", { reason });
    response.writeHead(403, {
      "content-type": "text/plain; charset=utf-8",
      "cache-control": "no-store",
      // Explicitly no CORS: a cross-origin caller must not read this answer.
      vary: "Origin",
    });
    response.end("adapter access denied");
  }

  // Filled once the listener has bound. The server closure only reads it after
  // that point; an early request before the bind therefore fails closed.
  let resumeTargetUrl = "";

  const server = http.createServer((incoming, response) => {
    const parsedUrl = new URL(incoming.url ?? "/", "http://adapter.invalid");
    if (parsedUrl.pathname === `${prefix}/__status`) {
      void health().then((value) => {
        response.writeHead(value.ok ? 200 : 503, {
          "content-type": "application/json; charset=utf-8",
          "cache-control": "no-store",
        });
        // The status payload contains no credential and no cookie: only health,
        // the upstream authority and counters.
        response.end(
          JSON.stringify({
            ok: value.ok,
            status: value.status,
            error: value.error,
            upstream: host.authority,
            source: host.source ?? "managed",
            adapter: "dsh-chat",
            stats: { ...counters },
          }),
        );
      });
      return;
    }
    // Rebuild the request path from the RAW URL. DSH's plugin route is a combined
    // URL of the form `plugins/??a/client.js,b/client.js&rev=…`, and `new URL()`
    // stops `pathname` at the first `?`, so the whole route would land in `search`.
    // Only the adapter's own parameter is removed, textually.
    const { rawPath, rawQuery } = splitRawUrl(incoming.url ?? "/");
    if (rawPath !== prefix && !rawPath.startsWith(`${prefix}/`)) {
      response.writeHead(404, {
        "content-type": "text/plain; charset=utf-8",
        "cache-control": "no-store",
      });
      response.end("not found");
      return;
    }
    const suffix = rawPath.slice(prefix.length) || "/";

    // The frame's own document navigation is the ONE request that cannot pass the
    // fetch-metadata policy: it is a cross-site top-level navigation from a
    // `vscode-webview://` document, so Chrome reports `Sec-Fetch-Site: cross-site`
    // and an opaque `Origin`. It is therefore admitted by the per-start secret in
    // the URL, and only for the entry path. Every subresource the document then
    // loads is same-site and passes the ordinary policy.
    const isEntryNavigation = suffix === "/" || suffix === "/index.html";
    const entrySecret = new URLSearchParams(rawQuery).get(ADAPTER_SECRET_PARAM) ?? "";
    const entryAdmits = isEntryNavigation && timingSafeEqualString(entrySecret, secret);
    if (!entryAdmits) {
      const access = checkAdapterAccess(incoming, accessPolicy);
      if (!access.ok) {
        refuse(response, access.reason);
        return;
      }
    }

    // One-shot Session selection bootstrap. Only the secret-bearing entry
    // navigation may ask for it; the real DSH document is still proxied
    // byte-for-byte after the redirect.
    const requestedResumeSession = new URLSearchParams(rawQuery).get(SESSION_RESUME_PARAM);
    if (requestedResumeSession !== null) {
      if (incoming.method !== "GET" && incoming.method !== "HEAD") {
        response.writeHead(405, {
          allow: "GET, HEAD",
          "content-type": "text/plain; charset=utf-8",
          "cache-control": "no-store",
        });
        response.end("method not allowed");
        return;
      }
      if (!isEntryNavigation || !entryAdmits) {
        refuse(response, "session-resume-requires-entry-secret");
        return;
      }
      if (!isSafeSessionId(requestedResumeSession)) {
        response.writeHead(400, {
          "content-type": "text/plain; charset=utf-8",
          "cache-control": "no-store",
        });
        response.end("invalid session id");
        return;
      }
      if (resumeTargetUrl === "") {
        response.writeHead(503, {
          "content-type": "text/plain; charset=utf-8",
          "cache-control": "no-store",
        });
        response.end("adapter is not ready");
        return;
      }
      serveSessionRestorePage(
        response,
        requestedResumeSession,
        resumeTargetUrl,
        incoming.method === "HEAD",
      );
      bump("requests");
      return;
    }

    // The controlled DSH page's own theme channel. It is same-origin with the
    // page and rides the existing loopback listener; no second port, no CORS and
    // no cross-frame postMessage are involved.
    if (themeBridge !== undefined && suffix === `/${THEME_STATE_PATH}`) {
      if (incoming.method !== "GET" && incoming.method !== "HEAD") {
        response.writeHead(405, {
          allow: "GET, HEAD",
          "content-type": "application/json; charset=utf-8",
          "cache-control": "no-store",
        });
        response.end(JSON.stringify({ error: "method-not-allowed" }));
        return;
      }
      let answer: { status: number; body: unknown };
      try {
        answer = themeBridge.state();
      } catch (error) {
        // A theme-state failure must never take the Chat proxy down.
        log("adapter.theme-state-error", {
          message: error instanceof Error ? error.message : String(error),
        });
        answer = { status: 500, body: { error: "theme-state-failed" } };
      }
      const body = answer.body === null ? null : JSON.stringify(answer.body);
      response.writeHead(answer.status, {
        "content-type": "application/json; charset=utf-8",
        "cache-control": "no-store",
      });
      response.end(incoming.method === "HEAD" ? undefined : (body ?? "null"));
      if (answer.status === 200) {
        const revision = (answer.body as { revision?: unknown } | null)?.revision;
        if (typeof revision === "number") themeBridge.noteServed(revision);
      }
      return;
    }
    if (themeBridge !== undefined && suffix === `/${THEME_ACK_PATH}`) {
      if (incoming.method !== "POST") {
        response.writeHead(405, {
          allow: "POST",
          "content-type": "application/json; charset=utf-8",
          "cache-control": "no-store",
        });
        response.end(JSON.stringify({ error: "method-not-allowed" }));
        return;
      }
      void handleBridgeAck(incoming, response, (raw) => themeBridge.ack(raw), log);
      return;
    }

    // The C3 workspace binding channel. It is same-origin with the page and
    // uses the same admitted loopback listener as the theme channel.
    if (workspaceBridge !== undefined && suffix === `/${WORKSPACE_STATE_PATH}`) {
      if (incoming.method !== "GET" && incoming.method !== "HEAD") {
        response.writeHead(405, {
          allow: "GET, HEAD",
          "content-type": "application/json; charset=utf-8",
          "cache-control": "no-store",
        });
        response.end(JSON.stringify({ error: "method-not-allowed" }));
        return;
      }
      let answer: { status: number; body: unknown };
      try {
        answer = workspaceBridge.state();
      } catch (error) {
        log("adapter.workspace-state-error", {
          message: error instanceof Error ? error.message : String(error),
        });
        answer = { status: 500, body: { error: "workspace-state-failed" } };
      }
      const body = answer.body === null ? null : JSON.stringify(answer.body);
      response.writeHead(answer.status, {
        "content-type": "application/json; charset=utf-8",
        "cache-control": "no-store",
      });
      response.end(incoming.method === "HEAD" ? undefined : (body ?? "null"));
      return;
    }
    if (workspaceBridge !== undefined && suffix === `/${WORKSPACE_ACK_PATH}`) {
      if (incoming.method !== "POST") {
        response.writeHead(405, {
          allow: "POST",
          "content-type": "application/json; charset=utf-8",
          "cache-control": "no-store",
        });
        response.end(JSON.stringify({ error: "method-not-allowed" }));
        return;
      }
      void handleBridgeAck(incoming, response, (raw) => workspaceBridge.ack(raw), log);
      return;
    }

    if (
      workspaceBridge?.sessionObserved !== undefined &&
      suffix === `/${WORKSPACE_SESSION_OBSERVED_PATH}`
    ) {
      if (incoming.method !== "POST") {
        response.writeHead(405, {
          allow: "POST",
          "content-type": "application/json; charset=utf-8",
          "cache-control": "no-store",
        });
        response.end(JSON.stringify({ error: "method-not-allowed" }));
        return;
      }
      const sessionObservedStartedAt = Date.now();
      void handleBridgeAck(
        incoming,
        response,
        (raw) => {
          const answer = workspaceBridge.sessionObserved?.(raw) ?? {
            status: 503,
            body: { error: "session-observer-unavailable" },
          };
          log("adapter.session-observed", {
            status: answer.status,
            elapsedMs: Math.max(0, Date.now() - sessionObservedStartedAt),
          });
          return answer;
        },
        log,
      );
      return;
    }

    // The C↔B display-language channel. It uses the same admitted loopback
    // listener and same-origin metadata policy as theme and workspace.
    if (localeBridge !== undefined && suffix === `/${LOCALE_STATE_PATH}`) {
      if (incoming.method !== "GET" && incoming.method !== "HEAD") {
        response.writeHead(405, {
          allow: "GET, HEAD",
          "content-type": "application/json; charset=utf-8",
          "cache-control": "no-store",
        });
        response.end(JSON.stringify({ error: "method-not-allowed" }));
        return;
      }
      let answer: { status: number; body: unknown };
      try {
        answer = localeBridge.state();
      } catch (error) {
        log("adapter.locale-state-error", {
          message: error instanceof Error ? error.message : String(error),
        });
        answer = { status: 500, body: { error: "locale-state-failed" } };
      }
      const body = answer.body === null ? null : JSON.stringify(answer.body);
      response.writeHead(answer.status, {
        "content-type": "application/json; charset=utf-8",
        "cache-control": "no-store",
      });
      response.end(incoming.method === "HEAD" ? undefined : (body ?? "null"));
      return;
    }
    if (localeBridge !== undefined && suffix === `/${LOCALE_ACK_PATH}`) {
      if (incoming.method !== "POST") {
        response.writeHead(405, {
          allow: "POST",
          "content-type": "application/json; charset=utf-8",
          "cache-control": "no-store",
        });
        response.end(JSON.stringify({ error: "method-not-allowed" }));
        return;
      }
      void handleBridgeAck(incoming, response, (raw) => localeBridge.ack(raw), log);
      return;
    }

    bump("requests");
    const timingBucket =
      suffix === "/" || suffix === "/index.html"
        ? "document"
        : suffix.startsWith("/assets/")
          ? "asset"
          : suffix.startsWith("/plugins/")
            ? "plugin"
            : suffix.startsWith("/api/")
              ? "api"
              : "other";
    bump(`${timingBucket}Requests`);
    if (timingBucket === "asset" || timingBucket === "plugin") bump("assets");
    const requestStartedAt = performance.now();
    const trace: AdapterRequestTrace | null =
      requestTraceLimit === 0
        ? null
        : {
            requestId: randomUUID(),
            method: incoming.method ?? "GET",
            resourceClass: timingBucket,
            routePattern:
              timingBucket === "document"
                ? "/"
                : timingBucket === "asset"
                  ? "/assets/*"
                  : timingBucket === "plugin"
                    ? "/plugins/*"
                    : timingBucket === "api"
                      ? "/api/*"
                      : "/*",
            requestStartedAtEpochMs: Date.now(),
            responseHeadersMs: null,
            firstByteMs: null,
            upstreamCompleteMs: null,
            downstreamCompleteMs: null,
            status: null,
            contentType: null,
            contentLength: null,
            contentEncoding: null,
            cacheControl: null,
            etag: null,
            lastModified: null,
            vary: null,
            responseBytes: 0,
            concurrentRequestsAtStart: activeUpstreamRequests + 1,
            outcome: "complete",
            cacheObservation: "unknown-at-adapter",
            brokerScriptReuse: null,
            maxChunkGapMs: 0,
            writePauses: 0,
            writePauseMs: 0,
          };
    activeUpstreamRequests += 1;
    let traceFinalized = false;
    const finalizeTrace = (outcome: AdapterRequestTrace["outcome"]): void => {
      if (traceFinalized) return;
      traceFinalized = true;
      activeUpstreamRequests = Math.max(0, activeUpstreamRequests - 1);
      if (trace === null) return;
      trace.outcome = outcome;
      if (requestTraceLimit > 0) {
        requestTraces.push(trace);
        if (requestTraces.length > requestTraceLimit) {
          requestTraces.splice(0, requestTraces.length - requestTraceLimit);
        }
      }
    };
    response.once("finish", () => {
      if (trace !== null) {
        trace.downstreamCompleteMs = Math.max(0, Math.round(performance.now() - requestStartedAt));
      }
      finalizeTrace("complete");
    });
    response.once("close", () => {
      if (!response.writableFinished) finalizeTrace("downstream-aborted");
    });
    const headers = rewriteRequestHeaders(incoming.headers);
    headers.host = host.authority;
    headers.cookie = host.cookie;
    const keptQuery = stripAdapterParam(rawQuery);
    const upstreamPath = suffix + (keptQuery === "" ? "" : `?${keptQuery}`);

    const upstream = http.request(
      {
        hostname: "127.0.0.1",
        port: host.port,
        path: upstreamPath,
        method: incoming.method,
        headers,
      },
      (upstreamResponse) => {
        const headersMs = Math.max(0, Math.round(performance.now() - requestStartedAt));
        if (trace !== null) {
          trace.responseHeadersMs = headersMs;
          trace.status = upstreamResponse.statusCode ?? null;
          const responseHeader = (name: string): string | null => {
            const value = upstreamResponse.headers[name];
            const text = Array.isArray(value) ? value[0] : value;
            return typeof text === "string" ? text.slice(0, 256) : null;
          };
          const reuse = responseHeader("x-ssn-script-reuse");
          trace.brokerScriptReuse = reuse === "hit" || reuse === "miss" ? reuse : null;
          trace.contentType = responseHeader("content-type");
          trace.contentLength = responseHeader("content-length");
          trace.contentEncoding = responseHeader("content-encoding");
          trace.cacheControl = responseHeader("cache-control");
          trace.etag = responseHeader("etag");
          trace.lastModified = responseHeader("last-modified");
          trace.vary = responseHeader("vary");
        }
        addTiming("upstreamHeadersMsTotal", headersMs);
        maxTiming("upstreamHeadersMsMax", headersMs);
        addTiming(`${timingBucket}HeadersMsTotal`, headersMs);
        maxTiming(`${timingBucket}HeadersMsMax`, headersMs);
        let responseBytes = 0;
        let lastChunkAt: number | null = null;
        if (trace !== null) {
          // Node pauses the source when the downstream socket applies backpressure.
          let pausedAt: number | null = null;
          upstreamResponse.on("pause", () => {
            if (!response.writableNeedDrain || pausedAt !== null) return;
            pausedAt = performance.now();
            trace.writePauses++;
          });
          response.on("drain", () => {
            if (pausedAt === null) return;
            trace.writePauseMs += Math.round(performance.now() - pausedAt);
            pausedAt = null;
          });
        }
        upstreamResponse.on("data", (chunk: Buffer) => {
          responseBytes += chunk.length;
          if (trace !== null) {
            const now = performance.now();
            if (lastChunkAt === null) {
              trace.firstByteMs = Math.max(0, Math.round(now - requestStartedAt));
            } else {
              trace.maxChunkGapMs = Math.max(trace.maxChunkGapMs, Math.round(now - lastChunkAt));
            }
            lastChunkAt = now;
            trace.responseBytes = responseBytes;
          }
        });
        upstreamResponse.on("end", () => {
          const completeMs = Math.max(0, Math.round(performance.now() - requestStartedAt));
          addTiming("upstreamCompleteMsTotal", completeMs);
          maxTiming("upstreamCompleteMsMax", completeMs);
          addTiming(`${timingBucket}CompleteMsTotal`, completeMs);
          maxTiming(`${timingBucket}CompleteMsMax`, completeMs);
          addTiming(`${timingBucket}Bytes`, responseBytes);
          if (trace !== null) {
            trace.upstreamCompleteMs = completeMs;
            trace.responseBytes = responseBytes;
          }
        });
        // The document is proxied byte-for-byte: no injection, no rewrite.
        response.writeHead(
          upstreamResponse.statusCode ?? 502,
          upstreamResponse.statusMessage,
          rewriteResponseHeaders(upstreamResponse.headers),
        );
        upstreamResponse.on("error", () => response.destroy());
        const size = Number(upstreamResponse.headers["content-length"]);
        if (
          timingBucket !== "plugin" ||
          incoming.method !== "GET" ||
          upstreamResponse.statusCode !== 200 ||
          upstreamResponse.headers["x-ssn-script-reuse"] !== "hit" ||
          !Number.isSafeInteger(size) ||
          size <= 0 ||
          size > 2 * 1024 * 1024 ||
          reservedScriptBytes + size > scriptBudget ||
          response.destroyed
        ) {
          upstreamResponse.pipe(response);
          return;
        }

        // The broker has already verified this complete immutable script. Forward
        // chunks immediately, allowing at most the reserved bytes to queue. A slow
        // Webview cannot make unrelated responses abandon normal backpressure.
        reservedScriptBytes += size;
        response.once("close", () => {
          reservedScriptBytes -= size;
          if (!upstreamResponse.complete) upstreamResponse.destroy();
        });
        upstreamResponse.on("data", (chunk: Buffer) => {
          if (responseBytes > size) {
            upstreamResponse.destroy();
            response.destroy();
            return;
          }
          if (!response.destroyed) response.write(chunk);
        });
        upstreamResponse.once("end", () => {
          if (upstreamResponse.complete && responseBytes === size) response.end();
          else response.destroy();
        });
      },
    );
    upstream.setTimeout(UPSTREAM_TIMEOUT_MS, () =>
      upstream.destroy(new Error("the DSH host did not answer within 120 s")),
    );
    upstream.on("error", (error) => {
      finalizeTrace("upstream-error");
      const message = error instanceof Error ? error.message : String(error);
      bump("failures");
      log("adapter.upstream-error", { message });
      if (response.headersSent) {
        response.destroy();
        return;
      }
      response.writeHead(502, {
        "content-type": "text/plain; charset=utf-8",
        "cache-control": "no-store",
      });
      response.end(`DSH host is not answering: ${message}`);
    });
    incoming.pipe(upstream);
  });

  server.on("upgrade", (incoming, socket, head) => {
    // Same raw-URL reconstruction as the HTTP path, for the same reason: the
    // upgrade URL may carry a combined plugin route whose `??` would be swallowed
    // by `new URL().pathname`.
    const { rawPath, rawQuery } = splitRawUrl(incoming.url ?? "/");
    if (!rawPath.startsWith(`${prefix}/`)) {
      socket.destroy();
      return;
    }
    // A WebSocket upgrade is the same trust boundary as an HTTP request. It
    // carries no fetch metadata and cannot set custom headers, so the adapter
    // secret travels as a sub-protocol token instead.
    const access = checkAdapterAccess(incoming, accessPolicy);
    if (!access.ok) {
      bump("refused");
      log("adapter.upgrade-refused", { reason: access.reason });
      socket.write("HTTP/1.1 403 Forbidden\r\n\r\n");
      socket.destroy();
      return;
    }
    const suffix = rawPath.slice(prefix.length) || "/";
    bump("webSocketOpens");
    const headers = rewriteRequestHeaders(incoming.headers);
    headers.host = host.authority;
    headers.cookie = host.cookie;
    headers.connection = "Upgrade";
    headers.upgrade = incoming.headers.upgrade || "websocket";
    for (const name of WEBSOCKET_FORWARDED_HEADERS) {
      const value = incoming.headers[name];
      if (value !== undefined) headers[name] = value;
    }
    const keptQuery = stripAdapterParam(rawQuery);
    const lines = [`GET ${suffix}${keptQuery === "" ? "" : `?${keptQuery}`} HTTP/1.1`];
    for (const [name, value] of Object.entries(headers)) {
      if (Array.isArray(value)) for (const entry of value) lines.push(`${name}: ${entry}`);
      else lines.push(`${name}: ${value}`);
    }
    const upstream = net.connect(host.port, "127.0.0.1", () => {
      upstream.setNoDelay(true);
      upstream.write(`${lines.join("\r\n")}\r\n\r\n`);
      if (head.length > 0) upstream.write(head);
      socket.pipe(upstream);
      upstream.pipe(socket);
    });
    upstream.on("error", (error) => {
      log("adapter.upgrade-error", {
        message: error instanceof Error ? error.message : String(error),
      });
      socket.destroy();
    });
    socket.on("error", () => upstream.destroy());
    socket.on("close", () => upstream.destroy());
  });

  const listen = (port: number): Promise<net.AddressInfo> =>
    new Promise((resolve, reject) => {
      const onError = (error: Error): void => {
        server.removeListener("error", onError);
        reject(error);
      };
      server.once("error", onError);
      // 127.0.0.1 only: the adapter is a local privileged client and must never be
      // reachable from the LAN.
      server.listen(port, "127.0.0.1", () => {
        server.removeListener("error", onError);
        const address = server.address();
        if (address === null || typeof address === "string") {
          reject(new Error("the adapter bound to a non-TCP address"));
          return;
        }
        resolve(address);
      });
    });

  // A persisted adapter port is what keeps the DSH origin (and therefore its
  // localStorage session pointer) stable across an extension-host restart. During
  // a restart the previous host's listener can still be closing, so `EADDRINUSE`
  // is usually transient: retry the exact port for a short grace period before
  // falling back to an OS-assigned one. Falling back immediately changed the
  // origin and made DSH open a fresh session even though the old one was intact.
  const preferredPort = options.preferredPort;
  let bound: net.AddressInfo | null = null;
  if (typeof preferredPort === "number" && Number.isInteger(preferredPort) && preferredPort > 0) {
    const graceMs =
      typeof options.preferredPortGraceMs === "number" &&
      Number.isFinite(options.preferredPortGraceMs)
        ? options.preferredPortGraceMs
        : DEFAULT_PORT_GRACE_MS;
    const deadline = Date.now() + graceMs;
    let reportedBusy = false;
    for (;;) {
      try {
        bound = await listen(preferredPort);
        break;
      } catch (error) {
        const busy = isAddressInUse(error);
        if (!reportedBusy && busy) {
          reportedBusy = true;
          log("adapter.port-busy", { preferredPort, graceMs });
        }
        if (!busy || Date.now() >= deadline) {
          if (busy) log("adapter.port-busy-fallback", { preferredPort, graceMs });
          bound = await listen(0);
          break;
        }
        await delay(PORT_RETRY_DELAY_MS);
      }
    }
  } else {
    bound = await listen(0);
  }
  if (bound === null) throw new Error("the adapter did not bind a loopback port");

  const adapterOrigin = `http://127.0.0.1:${bound.port}`;
  accessPolicy.adapterOrigin = adapterOrigin;
  accessPolicy.upstreamOrigins = [`http://${host.authority}`];
  const baseUrl = `${adapterOrigin}${prefix}/?${ADAPTER_SECRET_PARAM}=${secret}`;
  resumeTargetUrl = baseUrl;
  return {
    origin: adapterOrigin,
    port: bound.port,
    prefix,
    baseUrl,
    frameUrl: baseUrl,
    resumeUrl(sessionId: string | null | undefined): string {
      if (!isSafeSessionId(sessionId)) return baseUrl;
      return `${baseUrl}&${SESSION_RESUME_PARAM}=${encodeURIComponent(sessionId)}`;
    },
    statusUrl: `${adapterOrigin}${prefix}/__status`,
    secret,
    health,
    stats: () => ({ ...counters }),
    requestTraces: () => requestTraces.map((trace) => ({ ...trace })),
    /** True when `url` belongs to this adapter instance (for diagnostics/tests). */
    owns(url: string): boolean {
      try {
        const parsed = new URL(url);
        return parsed.port === String(bound.port) && parsed.pathname.startsWith(prefix);
      } catch {
        return false;
      }
    },
    dispose(): void {
      try {
        server.closeAllConnections();
      } catch {
        // Older runtimes: close() below still releases the listener.
      }
      try {
        server.close();
      } catch {
        // Already closed: disposing twice is not an error.
      }
    },
  };
}

/** Largest ack body accepted; the real ack is a few hundred bytes. */
const MAX_THEME_ACK_BYTES = 32 * 1024;

/**
 * Read one bounded JSON body and answer with the theme bridge's decision.
 *
 * The ack is diagnostic input, not a control channel: a malformed or oversized
 * body is refused and can never change the theme.
 */
/**
 * Read one bounded JSON body and answer with a bridge's decision.
 *
 * The ack is diagnostic input, not a control channel: a malformed or oversized
 * body is refused and can never change the theme or workspace by itself.
 */
function handleBridgeAck(
  incoming: http.IncomingMessage,
  response: http.ServerResponse,
  handler: (raw: unknown) => { status: number; body: unknown },
  log: LogSink,
): void {
  const chunks: Buffer[] = [];
  let size = 0;
  let finished = false;
  const answer = (status: number, body: unknown): void => {
    if (finished) return;
    finished = true;
    response.writeHead(status, {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    });
    response.end(body === null ? "" : JSON.stringify(body));
  };
  incoming.on("data", (chunk: Buffer) => {
    if (finished) return;
    size += chunk.length;
    if (size > MAX_THEME_ACK_BYTES) {
      answer(413, { error: "body-too-large" });
      incoming.destroy();
      return;
    }
    chunks.push(chunk);
  });
  incoming.on("error", () => {
    if (!finished) {
      finished = true;
      try {
        response.destroy();
      } catch {
        // already closed
      }
    }
  });
  incoming.on("end", () => {
    if (finished) return;
    let raw: unknown;
    try {
      raw = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    } catch {
      answer(400, { error: "invalid-json" });
      return;
    }
    let decision: { status: number; body: unknown };
    try {
      decision = handler(raw);
    } catch {
      // An ack is diagnostic; a handler failure is answered, never thrown.
      log("adapter.ack-error", {});
      decision = { status: 500, body: { error: "ack-failed" } };
    }
    answer(decision.status, decision.body);
  });
}

/**
 * JSON-encode a value for an inline classic script. Escaping `<`/`>` prevents a
 * literal `</script>` (or `<!--`) from terminating the block; U+2028/U+2029 are
 * legal JSON but line terminators in JavaScript.
 */
function scriptString(value: string): string {
  return JSON.stringify(String(value))
    .replaceAll("<", "\\u003c")
    .replaceAll(">", "\\u003e")
    .replaceAll("\u2028", "\\u2028")
    .replaceAll("\u2029", "\\u2029");
}

/**
 * Serve the adapter-origin page that writes DSH's persisted main-view Session
 * selection and then redirects to the unmodified DSH entry URL.
 */
function serveSessionRestorePage(
  response: http.ServerResponse,
  sessionId: string,
  targetUrl: string,
  headOnly: boolean,
): void {
  const nonce = randomBytes(16).toString("base64");
  const storedSelection = JSON.stringify({ sessionId });
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Restoring DSH Session</title>
</head>
<body>
<script nonce="${nonce}">
(function () {
  try {
    window.localStorage.setItem(${scriptString(DSH_SESSION_SELECTION_KEY)}, ${scriptString(storedSelection)});
  } catch (error) {
    // The redirect below still lands on the real DSH UI. A failed restoration is
    // diagnosed from the validated Session observation, never assumed.
  }
  window.location.replace(${scriptString(targetUrl)});
})();
</script>
</body>
</html>`;
  const body = Buffer.from(html, "utf8");
  response.writeHead(200, {
    "content-type": "text/html; charset=utf-8",
    "content-length": body.byteLength,
    "cache-control": "no-store",
    pragma: "no-cache",
    "referrer-policy": "no-referrer",
    "x-content-type-options": "nosniff",
    "content-security-policy": `default-src 'none'; script-src 'nonce-${nonce}'; base-uri 'none'; form-action 'none'`,
  });
  response.end(headOnly ? undefined : body);
}

/** Split a RAW request target into path and query without normalising the tail. */
function splitRawUrl(rawUrl: string): { rawPath: string; rawQuery: string } {
  const queryAt = rawUrl.indexOf("?");
  if (queryAt < 0) return { rawPath: rawUrl, rawQuery: "" };
  return { rawPath: rawUrl.slice(0, queryAt), rawQuery: rawUrl.slice(queryAt + 1) };
}

/** Remove the adapter's own one-shot query parameter, keeping everything else. */
function stripAdapterParam(rawQuery: string): string {
  return rawQuery
    .split("&")
    .filter((part) => part !== "" && !part.startsWith(`${ADAPTER_SECRET_PARAM}=`))
    .join("&");
}

function isAddressInUse(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    (error as { code?: unknown }).code === "EADDRINUSE"
  );
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

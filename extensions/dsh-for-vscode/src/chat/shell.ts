/**
 * DSH Chat Webview shell (C2 slice of FD-C-01) — pure string composition.
 *
 * The shell is a deliberately small, framework-free document whose only content
 * is the **real DSH Chat**, framed from the loopback adapter this extension runs.
 * It owns exactly one content-area overlay (connecting / error / retry) because a
 * second chat renderer, status bar or mock UI would duplicate the DSH client and
 * take pixels from it. There is no header: when the frame is connected, the DSH
 * document is the whole view.
 *
 * ## Kept from the verified old-demo shell
 *
 *  - A single `<iframe>` pointing at the loopback adapter frame URL, which proxies
 *    the real, unmodified DSH Web UI. The shell never re-renders chat, messages,
 *    tool calls or model state.
 *  - One overlay inside the content area with connecting / error / retry. It starts
 *    visible. On the first navigation only, a thin progress line lets DSH paint
 *    through before load. Reconnects must still cover the previous document.
 *  - A strict CSP bound to a per-render nonce: no inline event handlers, no
 *    `unsafe-inline`, framing and connecting restricted to `http://127.0.0.1:*`.
 *  - The verified iframe sandbox attribute set (see `IFRAME_SANDBOX`).
 *  - The state-driven frame: the host may send `{ type: "state", status, url, ... }`
 *    and the page applies it with `textContent` only (never `innerHTML`).
 *  - The host protocol messages the page itself sends: `shell-ready`,
 *    `frame-loaded`, `frame-error` and `retry`.
 *
 * ## Removed in this slice (belongs to the later theme slice)
 *
 *  - The theme payload builder, the `--vscode-*` colour probing, the editor-font
 *    relay, the mutation/repaint observer and every companion message
 *    (`theme-applied`, `metrics`, `theme-state`, `theme-bridge-ready`).
 *  - The `theme` host message and `themeSyncEnabled` plumbing.
 *
 * The shell is a pure string builder: no `vscode` import, no Node import, so the
 * frame/CSP/escaping contract is unit-testable in plain Node.
 *
 * ## Credential rule
 *
 * The frame URL must be the loopback **adapter** URL. The one-shot `?token=`
 * launch URL of `dsh web` must never be embedded in Webview HTML (it is redeemed
 * by the extension process and never handed to the page); `renderShell` rejects
 * it instead of escaping it. The adapter's own entry secret necessarily travels
 * in the frame URL — that is the documented local-client handshake — but no
 * launch token and no cookie ever appear in this document.
 */

/** Message protocol between the Webview shell page and the extension host. */
export const MESSAGE = Object.freeze({
  /** Shell -> host: the page script is running and has acquired the VS Code API. */
  SHELL_READY: "shell-ready",
  /** Shell -> host: the framed DSH document finished loading (the shell rendered). */
  FRAME_LOADED: "frame-loaded",
  /** Shell -> host: an uncaught page error, or a refused frame navigation. */
  FRAME_ERROR: "frame-error",
  /** Host -> shell: connection state; may carry the loopback frame `url`. */
  STATE: "state",
  /** Shell -> host: the measured VS Code colours and workbench UI font. */
  THEME_METRICS: "theme-metrics",
  /** Host -> shell: re-read and post the appearance facts now. */
  THEME_METRICS_REQUEST: "theme-metrics-request",
  /** Shell -> host: the user asked to retry the connection. */
  RETRY: "retry",
  /** Frame -> shell -> host: the controlled DSH client asks to open a workspace file. */
  EDITOR_OPEN: "ca/editor.open",
  /** Host -> shell -> frame: the editor-open result for one `ca/editor.open` request. */
  EDITOR_OPEN_RESULT: "ca/editor.open.result",
} as const);

/** Union of the wire values of `MESSAGE`. */
export type ShellMessageType = (typeof MESSAGE)[keyof typeof MESSAGE];

/** Options for `renderShell`. */
export interface ShellOptions {
  /** Per-render CSP nonce; must be a CSPRNG value of 8-128 URL-safe characters. */
  nonce: string;
  /** `webview.cspSource` of the hosting Webview; may be empty. */
  cspSource: string;
  /** Per-document id echoed by shell-ready to reject stale Webview messages. */
  renderId?: string;
  /** Extension version reported with `shell-ready` (for diagnostics only). */
  version: string;
  /**
   * Loopback adapter frame URL (`http://127.0.0.1:<port>/...`). When omitted the
   * iframe has no `src` and waits for the host's `state` message to supply one.
   */
  frameUrl?: string;
  /** Initial overlay headline. Defaults to the connecting message. */
  title?: string;
  /** Initial overlay detail. Defaults to the connecting detail. */
  detail?: string;
  /** Initial overlay error text; when set the spinner is hidden. */
  error?: string;
  /** Whether the initial overlay shows the retry button. Defaults to false. */
  retryable?: boolean;
  /**
   * VS Code colour ids the shell probes from its own resolved `--vscode-*`
   * variables. C owns this mapping; the shell never defines a palette.
   */
  colorIds?: readonly string[];
}

const DEFAULT_TITLE = "正在连接本机 DSH…";
const DEFAULT_DETAIL = "为这个窗口启动独立 DSH 实例。";
const RETRY_LABEL = "重新连接";
/**
 * The CSP `nonce-source` grammar (`base64-value`): 8-128 characters from
 * `[A-Za-z0-9+/=_-]`. The host generates the nonce with its CSPRNG (hex or
 * base64); anything outside this alphabet is refused so a nonce can never
 * terminate its quoted CSP source or the `nonce` HTML attribute.
 */
const NONCE_PATTERN = /^[A-Za-z0-9+/=_-]{8,128}$/u;
/**
 * `webview.cspSource` is a space-separated CSP source list, not a single origin:
 * real VS Code 1.150 supplies `'self' https://*.vscode-cdn.net`. Accept the
 * characters such a list can contain (letters, digits, `:+./*_'@`, spaces, and a
 * literal trailing `-`) and reject everything that could terminate or escape the
 * directive (`"`, `;`, `<`, `>`, `\`, control characters and newlines).
 */
const CSP_SOURCE_PATTERN = /^[A-Za-z0-9:+./*_'@ -]*$/u;

/**
 * The verified old-demo sandbox attribute set, kept verbatim.
 *
 * `allow-scripts` and `allow-same-origin` are both present because the real DSH
 * client needs scripts and its own origin's storage/cookies, and the adapter
 * handshake depends on it. That combination is only a sandbox escape when the
 * framed document is **same-origin with the embedder** (it could then reach
 * `frameElement` and drop its own sandbox). Here it cannot: the embedder is a
 * `vscode-webview://` document while the framed document is `http://127.0.0.1`,
 * and the CSP below only ever permits `frame-src http://127.0.0.1:*`. There is no
 * `allow-top-navigation`, so the frame cannot navigate the Webview.
 */
const IFRAME_SANDBOX = [
  "allow-scripts",
  "allow-same-origin",
  "allow-forms",
  "allow-downloads",
  "allow-popups",
  "allow-popups-to-escape-sandbox",
  "allow-modals",
].join(" ");

const HTML_ESCAPES: Readonly<Record<string, string>> = Object.freeze({
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
});

/** Escape a string for an HTML text node or a double-quoted attribute value. */
function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/gu, (character) => HTML_ESCAPES[character] ?? character);
}

/**
 * JSON-encode a value as a safe JS string literal for an inline `<script>`.
 *
 * `<` and `>` are escaped so a value containing `</script>` can never terminate
 * the script block early; the two Unicode line separators are escaped because
 * they are line terminators in JavaScript but legal raw characters in JSON.
 */
export function scriptLiteral(value: string): string {
  const encoded = JSON.stringify(String(value));
  if (typeof encoded !== "string") {
    throw new TypeError("scriptLiteral() could not encode the value as a string literal");
  }
  return encoded
    .replaceAll("<", "\\u003c")
    .replaceAll(">", "\\u003e")
    .replaceAll("\u2028", "\\u2028")
    .replaceAll("\u2029", "\\u2029");
}

/**
 * Validate and normalize the loopback frame URL.
 *
 * CSP already restricts framing to `http://127.0.0.1:*`; this validation fails
 * closed at render time with an actionable error instead of producing a page that
 * silently refuses to load its own frame. A one-shot launch URL carrying
 * `?token=` is refused outright: that credential must not enter Webview HTML.
 */
function normalizeFrameUrl(value: string | undefined): string {
  const text = typeof value === "string" ? value.trim() : "";
  if (text === "") return "";
  let parsed: URL;
  try {
    parsed = new URL(text);
  } catch {
    throw new TypeError("renderShell() requires an absolute loopback frameUrl");
  }
  if (parsed.protocol !== "http:") {
    throw new TypeError("renderShell() requires an http loopback frameUrl");
  }
  if (parsed.hostname !== "127.0.0.1") {
    throw new TypeError("renderShell() requires a 127.0.0.1 frameUrl");
  }
  if (parsed.username !== "" || parsed.password !== "") {
    throw new TypeError("renderShell() refuses a frameUrl with embedded credentials");
  }
  for (const key of parsed.searchParams.keys()) {
    if (key.toLowerCase() === "token") {
      throw new TypeError(
        "renderShell() refuses a frameUrl carrying the one-shot `?token=` launch credential; " +
          "pass the loopback adapter URL instead",
      );
    }
  }
  return parsed.href;
}

/** Build the strict Content-Security-Policy for one render. */
function buildCsp(nonce: string, cspSource: string): string {
  const styleSources = [`'nonce-${nonce}'`];
  if (cspSource !== "") styleSources.push(cspSource);
  return [
    "default-src 'none'",
    `style-src ${styleSources.join(" ")}`,
    `script-src 'nonce-${nonce}'`,
    "img-src data: https:",
    // Only the loopback adapter may ever be framed, never an arbitrary origin.
    "frame-src http://127.0.0.1:*",
    "connect-src http://127.0.0.1:*",
    "form-action 'none'",
    "base-uri 'none'",
  ].join("; ");
}

/**
 * Render the complete Webview HTML for the DSH Chat.
 *
 * The page is: the strict CSP, the overlay styles (VS Code theme variables only),
 * one `<iframe>` that carries the real DSH Chat, one overlay for the connection
 * states, and a small script that talks the `MESSAGE` protocol. The initial
 * overlay is rendered server-side (escaped), so a connecting or error state is
 * visible even before the page script runs.
 */
export function renderShell(options: ShellOptions): string {
  const nonce = options.nonce;
  if (typeof nonce !== "string" || !NONCE_PATTERN.test(nonce)) {
    throw new TypeError(
      "renderShell() requires a CSPRNG nonce of 8-128 characters from the CSP base64 alphabet",
    );
  }
  const cspSource = options.cspSource;
  if (typeof cspSource !== "string" || !CSP_SOURCE_PATTERN.test(cspSource)) {
    throw new TypeError("renderShell() received an unsafe webview cspSource");
  }
  const version = typeof options.version === "string" ? options.version : "";
  const renderId = typeof options.renderId === "string" ? options.renderId : nonce;
  if (!NONCE_PATTERN.test(renderId)) {
    throw new TypeError("renderShell() requires a safe per-render id");
  }
  const frameUrl = normalizeFrameUrl(options.frameUrl);
  const title =
    typeof options.title === "string" && options.title !== "" ? options.title : DEFAULT_TITLE;
  const detail = typeof options.detail === "string" ? options.detail : DEFAULT_DETAIL;
  const error = typeof options.error === "string" ? options.error : "";
  const retryable = options.retryable === true;
  const colorIds = Array.isArray(options.colorIds) ? options.colorIds : [];

  const csp = buildCsp(nonce, cspSource);
  const srcAttribute = frameUrl === "" ? "" : ` src="${escapeHtml(frameUrl)}"`;
  const spinnerHidden = error !== "" || retryable ? " hidden" : "";
  const retryHidden = retryable ? "" : " hidden";
  const initialLoad = frameUrl !== "" && error === "" && !retryable;

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<title>DSH Chat</title>
<style nonce="${nonce}">
  /* VS Code injects its default webview styles in @layer vscode-default
     (body { margin: 0; padding: 0 20px; ... }). Unlayered rules win over a layer
     regardless of specificity, so resetting margin/padding here is what reclaims
     the 40px the document otherwise loses on both sides. */
  html, body { height: 100%; margin: 0; padding: 0; }
  body {
    display: flex; flex-direction: column; min-width: 0; overflow: hidden;
    color: var(--vscode-foreground);
    background: var(--vscode-editor-background);
    font-family: var(--vscode-font-family);
    font-size: var(--vscode-font-size);
  }
  /* No header, no status bar: the DSH document is the entire view content. */
  main { position: relative; display: flex; flex: 1 1 auto; min-height: 0; min-width: 0; }
  iframe {
    display: block; flex: 1 1 auto; width: 100%; height: 100%; border: 0;
    background: var(--vscode-editor-background);
  }
  /* The one and only state surface: it overlays the content area, inside <main>,
     and disappears as soon as the frame has loaded. It is never a separate box. */
  .overlay {
    position: absolute; inset: 0; display: none; flex-direction: column;
    align-items: center; justify-content: center; gap: 10px; padding: 16px;
    text-align: center; background: var(--vscode-editor-background); overflow: auto;
  }
  .overlay[data-visible="true"] { display: flex; }
  .overlay p { margin: 0; max-width: 34ch; line-height: 1.5; color: var(--vscode-descriptionForeground); }
  .overlay strong { color: var(--vscode-foreground); font-size: 13px; }
  .overlay pre {
    margin: 0; max-width: 100%; max-height: 45%; overflow: auto; text-align: left;
    padding: 8px; border-radius: 4px; white-space: pre-wrap; overflow-wrap: anywhere;
    background: var(--vscode-textBlockQuote-background); color: var(--vscode-descriptionForeground);
    font-family: var(--vscode-editor-font-family); font-size: 11px;
  }
  .overlay button {
    width: auto; height: auto; padding: 4px 12px; font-size: 12px;
    border: none; border-radius: 4px; cursor: pointer; font-family: inherit; line-height: 1.4;
    color: var(--vscode-button-foreground); background: var(--vscode-button-background);
  }
  .overlay button:hover { background: var(--vscode-button-hoverBackground); }
  .overlay button:focus-visible { outline: 1px solid var(--vscode-focusBorder); outline-offset: -1px; }
  .spinner {
    width: 18px; height: 18px; border-radius: 50%;
    border: 2px solid var(--vscode-descriptionForeground); border-top-color: transparent;
    animation: spin 0.9s linear infinite;
  }
  /* Keep input shielded until load, but let the first document paint through.
     Preserve the status text for assistive technology. */
  .overlay[data-initial-load="true"] {
    background: transparent; padding: 0; overflow: hidden; cursor: progress;
  }
  .overlay[data-initial-load="true"] > :not(.spinner) {
    position: absolute; width: 1px; height: 1px; clip-path: inset(50%);
  }
  .overlay[data-initial-load="true"] .spinner {
    position: absolute; inset: 0 auto auto 0; width: 35%; height: 2px;
    background: var(--vscode-progressBar-background, var(--vscode-focusBorder));
    border: 0; border-radius: 0; animation: progress 1.4s ease-in-out infinite alternate;
  }
  @keyframes progress { to { transform: translateX(185%); } }
  @media (prefers-reduced-motion: reduce) {
    .overlay[data-initial-load="true"] .spinner { animation: none; width: 100%; }
  }
  @keyframes spin { to { transform: rotate(360deg); } }
  @media (prefers-reduced-motion: reduce) { .spinner { animation-duration: 3s; } }
</style>
</head>
<body>
<main>
  <iframe id="frame" title="DeepSeek Harness" sandbox="${IFRAME_SANDBOX}"${srcAttribute}></iframe>
  <div class="overlay" id="overlay" data-visible="true" data-initial-load="${initialLoad}">
    <div class="spinner" id="spinner"${spinnerHidden}></div>
    <strong id="overlay-title">${escapeHtml(title)}</strong>
    <p id="overlay-detail">${escapeHtml(detail)}</p>
    <pre id="overlay-error"${error === "" ? " hidden" : ""}>${escapeHtml(error)}</pre>
    <button class="primary" id="overlay-retry" type="button"${retryHidden}>${RETRY_LABEL}</button>
  </div>
</main>
<script nonce="${nonce}">
  "use strict";
  const vscode = acquireVsCodeApi();
  const frame = document.getElementById("frame");
  const overlay = document.getElementById("overlay");
  const spinner = document.getElementById("spinner");
  const overlayTitle = document.getElementById("overlay-title");
  const overlayDetail = document.getElementById("overlay-detail");
  const overlayError = document.getElementById("overlay-error");
  const overlayRetry = document.getElementById("overlay-retry");
  let frameLoaded = false;
  let currentUrl = frame.getAttribute("src") || "";
  // Exact origin of the framed real DSH document; every frame -> host bridge
  // message must come from this origin and from the frame's own window.
  let currentFrameOrigin = "";
  try {
    if (currentUrl !== "" && currentUrl !== "about:blank") currentFrameOrigin = new URL(currentUrl).origin;
  } catch {
    currentFrameOrigin = "";
  }

  function isLoopbackUrl(value) {
    if (typeof value !== "string" || value === "") return false;
    try {
      const parsed = new URL(value);
      return parsed.protocol === "http:" && parsed.hostname === "127.0.0.1";
    } catch {
      return false;
    }
  }

  // ---- appearance facts (C ThemeSync input) ---------------------------------
  // VS Code owns the theme and exposes it to this Webview as resolved
  // --vscode-* custom properties. Reading them here is what makes a live
  // switch correct: the values are re-resolved on every repaint. The shell does
  // not know a single DSH token or SKILL Studio brand value; it only reports
  // VS Code facts to the extension host, which serves them to the B plugin
  // through the existing local bridge.
  const THEME_COLOR_IDS = ${scriptLiteral(JSON.stringify(colorIds))};
  let themeMetricsTimer = 0;

  function readThemeMetrics() {
    const style = getComputedStyle(document.body);
    const colors = {};
    for (const id of JSON.parse(THEME_COLOR_IDS)) {
      const value = style.getPropertyValue("--vscode-" + String(id).replace(/\\./g, "-")).trim();
      if (value !== "") colors[id] = value;
    }
    const family = style.getPropertyValue("--vscode-font-family").trim();
    const sizeText = style.getPropertyValue("--vscode-font-size").trim();
    const size = Number.parseFloat(sizeText);
    const body = document.body;
    const highContrastHint =
      body.classList.contains("vscode-high-contrast") ||
      body.classList.contains("vscode-high-contrast-light") ||
      (typeof matchMedia === "function" && matchMedia("(forced-colors: active)").matches);
    return {
      colors: colors,
      uiFontFamily: family,
      uiFontSizePx: Number.isFinite(size) && size > 0 ? size : null,
      highContrastHint: highContrastHint,
    };
  }

  function postThemeMetrics() {
    themeMetricsTimer = 0;
    try {
      vscode.postMessage({
        type: ${scriptLiteral(MESSAGE.THEME_METRICS)},
        metrics: readThemeMetrics(),
      });
    } catch (error) {
      frameError("theme metrics failed: " + String(error));
    }
  }

  function scheduleThemeMetrics() {
    if (themeMetricsTimer !== 0) clearTimeout(themeMetricsTimer);
    themeMetricsTimer = setTimeout(postThemeMetrics, 60);
  }

  // A theme or font change repaints this document, which re-resolves every
  // --vscode-* value. Observe the attributes VS Code actually updates; the
  // debounce collapses one repaint into one message.
  try {
    const observer = new MutationObserver(scheduleThemeMetrics);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class", "style", "data-vscode-theme-kind"],
    });
    if (document.body) {
      observer.observe(document.body, {
        attributes: true,
        attributeFilter: ["class", "style", "data-vscode-theme-kind"],
      });
    }
    // VS Code may re-resolve its theme variables by updating a stylesheet in
    // <head> without touching a body attribute; observe the head text too so a
    // live colour change is not missed.
    if (document.head) {
      observer.observe(document.head, {
        childList: true,
        characterData: true,
        subtree: true,
      });
    }
    if (typeof matchMedia === "function") {
      const media = matchMedia("(forced-colors: active)");
      if (typeof media.addEventListener === "function") media.addEventListener("change", scheduleThemeMetrics);
    }
  } catch (error) {
    frameError("theme observer failed: " + String(error));
  }
  window.addEventListener("focus", scheduleThemeMetrics);
  window.addEventListener("resize", scheduleThemeMetrics);
  // First paint: report once the document has its initial VS Code variables.
  scheduleThemeMetrics();

  function showOverlay(title, detail, error, retryable) {
    overlay.dataset.initialLoad = "false";
    overlay.dataset.visible = "true";
    overlayTitle.textContent = title || "";
    overlayDetail.textContent = detail || "";
    overlayError.hidden = !error;
    overlayError.textContent = error || "";
    overlayRetry.hidden = retryable !== true;
    spinner.hidden = retryable === true || Boolean(error);
  }

  function hideOverlay() {
    overlay.dataset.visible = "false";
  }

  function frameError(message) {
    vscode.postMessage({ type: ${scriptLiteral(MESSAGE.FRAME_ERROR)}, message: String(message), renderId: ${scriptLiteral(renderId)} });
  }

  function load(url, label, detail) {
    if (!isLoopbackUrl(url)) {
      // CSP would refuse it anyway; refusing here keeps the state machine honest.
      frameError("refused a non-loopback frame URL");
      return;
    }
    const firstNavigation = currentUrl === "";
    currentUrl = url;
    currentFrameOrigin = new URL(url).origin;
    frameLoaded = false;
    showOverlay(
      label || "正在载入 DSH Chat…",
      detail || "DSH Web UI 正在本机运行。",
      "",
      false
    );
    // Let the real DSH frame paint through the initial overlay. Visibility is
    // not readiness: only the load handler may report FRAME_LOADED, and session
    // restoration is measured separately. Keep retry/error states visible.
    overlay.dataset.initialLoad = String(firstNavigation);
    frame.src = url;
  }

  frame.addEventListener("load", function () {
    const src = frame.getAttribute("src") || "";
    if (src === "" || src === "about:blank") return;
    frameLoaded = true;
    hideOverlay();
    scheduleThemeMetrics();
    vscode.postMessage({ type: ${scriptLiteral(MESSAGE.FRAME_LOADED)}, progressive: overlay.dataset.initialLoad === "true", renderId: ${scriptLiteral(renderId)} });
  });

  overlayRetry.addEventListener("click", function () {
    showOverlay("正在重新连接…", "重新连接这个窗口的 DSH 实例。", "", false);
    vscode.postMessage({ type: ${scriptLiteral(MESSAGE.RETRY)}, renderId: ${scriptLiteral(renderId)} });
  });

  window.addEventListener("message", function (event) {
    const message = event.data;
    if (!message || typeof message.type !== "string") return;

    // ---- frame -> shell -> host -------------------------------------------------
    // Only the framed DSH document may send a ca/* control message to the
    // extension host. The check binds BOTH the source window and its exact loopback
    // origin; a nested/foreign page can never reach the extension host through this
    // path. Unknown ca/* operations are forwarded too, so the host can answer them
    // with an explicit unsupported-operation result instead of silence.
    if (event.source === frame.contentWindow) {
      if (currentFrameOrigin === "" || event.origin !== currentFrameOrigin) return;
      if (message.type.indexOf("ca/") !== 0) return;
      const target = message.target;
      vscode.postMessage({
        type: message.type,
        protocolVersion: message.protocolVersion,
        requestId: message.requestId,
        instanceId: message.instanceId,
        nonce: message.nonce,
        source: message.source,
        frameOrigin: event.origin,
        target:
          target && typeof target === "object"
            ? { uri: target.uri, path: target.path, line: target.line, column: target.column }
            : null,
      });
      return;
    }

    // ---- host -> shell ----------------------------------------------------------
    if (message.type === ${scriptLiteral(MESSAGE.EDITOR_OPEN_RESULT)}) {
      // Deliver the result only back into the framed real DSH document.
      if (currentFrameOrigin !== "" && frame.contentWindow) {
        frame.contentWindow.postMessage(message, currentFrameOrigin);
      }
      return;
    }
    if (message.type === ${scriptLiteral(MESSAGE.THEME_METRICS_REQUEST)}) {
      postThemeMetrics();
      return;
    }
    if (message.type !== ${scriptLiteral(MESSAGE.STATE)}) return;
    if (message.status === "connecting") {
      showOverlay(message.label || "正在连接本机 DSH…", message.detail || "", "", false);
      return;
    }
    if (message.status === "connected") {
      if (typeof message.url === "string" && message.url !== "" && message.url !== currentUrl) {
        load(message.url, message.label, message.detail);
      } else if (frameLoaded) {
        hideOverlay();
      }
      return;
    }
    if (message.status === "error") {
      showOverlay(
        message.label || "无法连接本机 DSH",
        message.detail || "",
        message.error || "",
        message.retryable !== false
      );
    }
  });

  window.addEventListener("error", function (event) {
    vscode.postMessage({
      type: ${scriptLiteral(MESSAGE.FRAME_ERROR)},
      message: String(event.message || "Webview 脚本错误"),
      renderId: ${scriptLiteral(renderId)},
    });
  });

  vscode.postMessage({ type: ${scriptLiteral(MESSAGE.SHELL_READY)}, version: ${scriptLiteral(version)}, renderId: ${scriptLiteral(renderId)} });
</script>
</body>
</html>`;
}

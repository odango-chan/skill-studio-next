import { describe, expect, it } from "vitest";
import type { ShellOptions } from "../../src/chat/shell.js";
import { MESSAGE, renderShell, scriptLiteral } from "../../src/chat/shell.js";

const NONCE = "0123456789abcdef0123456789abcdef";
const CSP_SOURCE = "vscode-webview://test-csp-source";
const FRAME_URL = "http://127.0.0.1:43210/dsh-abc12345/?__adapter=entry-secret";
/** The verified old-demo sandbox set; the shell must keep it verbatim. */
const SANDBOX =
  "allow-scripts allow-same-origin allow-forms allow-downloads allow-popups " +
  "allow-popups-to-escape-sandbox allow-modals";

/** Render with the standard fixture options plus per-test overrides. */
function render(overrides: Partial<ShellOptions> = {}): string {
  return renderShell({ nonce: NONCE, cspSource: CSP_SOURCE, version: "0.1.0", ...overrides });
}

/** The full text of the first match of `pattern`, or a test failure. */
function firstMatch(html: string, pattern: RegExp): string {
  const match = pattern.exec(html);
  if (match === null) throw new Error(`expected the rendered shell to match ${pattern}`);
  return match[0];
}

/** The first capture group of `pattern`, or a test failure. */
function firstGroup(html: string, pattern: RegExp): string {
  const value = pattern.exec(html)?.[1];
  if (value === undefined) throw new Error(`expected the rendered shell to match ${pattern}`);
  return value;
}

/** The Content-Security-Policy declared by the shell's CSP meta element. */
function cspOf(html: string): string {
  return firstGroup(html, /<meta http-equiv="Content-Security-Policy" content="([^"]*)">/u);
}

/** The sources of one CSP directive. */
function directive(csp: string, name: string): string {
  for (const part of csp.split("; ")) {
    const [directiveName, ...sources] = part.split(" ");
    if (directiveName === name) return sources.join(" ");
  }
  throw new Error(`missing CSP directive ${name}`);
}

/** A hostile string exercising every HTML-significant character. */
const HOSTILE = `<script>alert("x&y")</script>'`;
/** The fully escaped form of `HOSTILE`, as it must appear in the HTML. */
const HOSTILE_ESCAPED = "&lt;script&gt;alert(&quot;x&amp;y&quot;)&lt;/script&gt;&#39;";

describe("renderShell content security policy", () => {
  it("binds every style and script tag to the per-render nonce", () => {
    const html = render({ frameUrl: FRAME_URL });
    const csp = cspOf(html);
    expect(firstGroup(csp, /'nonce-([A-Za-z0-9_-]+)'/u)).toBe(NONCE);
    expect(directive(csp, "script-src")).toBe(`'nonce-${NONCE}'`);
    expect(directive(csp, "style-src")).toBe(`'nonce-${NONCE}' ${CSP_SOURCE}`);
    expect(csp).not.toContain("unsafe-inline");

    const tagNonces = [...html.matchAll(/<(?:script|style) nonce="([^"]*)"/gu)].map(
      (match) => match[1],
    );
    expect(tagNonces).toHaveLength(2);
    for (const tagNonce of tagNonces) expect(tagNonce).toBe(NONCE);
    expect(html.match(/<script/gu)).toHaveLength(1);
    expect(html.match(/<style/gu)).toHaveLength(1);
  });

  it("restricts framing and connecting to loopback only", () => {
    const csp = cspOf(render({ frameUrl: FRAME_URL }));
    expect(directive(csp, "default-src")).toBe("'none'");
    expect(directive(csp, "frame-src")).toBe("http://127.0.0.1:*");
    expect(directive(csp, "connect-src")).toBe("http://127.0.0.1:*");
    expect(directive(csp, "img-src")).toBe("data: https:");
    expect(directive(csp, "form-action")).toBe("'none'");
    expect(directive(csp, "base-uri")).toBe("'none'");
  });

  it("accepts the real VS Code cspSource source list in style-src", () => {
    // VS Code 1.150 supplies a space-separated source list, not a single origin.
    const cspSource = "'self' https://*.vscode-cdn.net";
    const html = renderShell({ nonce: NONCE, cspSource, version: "0.1.0" });
    expect(directive(cspOf(html), "style-src")).toBe(`'nonce-${NONCE}' ${cspSource}`);
  });

  it("fails closed on a nonce or cspSource that could inject CSP syntax", () => {
    expect(() => renderShell({ nonce: "'self'", cspSource: CSP_SOURCE, version: "0.1.0" })).toThrow(
      TypeError,
    );
    for (const cspSource of [
      'x"',
      "'self'; script-src *",
      "'self'\nscript-src *",
      "'self' <script>",
      "x\\y",
    ]) {
      expect(() => renderShell({ nonce: NONCE, cspSource, version: "0.1.0" })).toThrow(TypeError);
    }
  });

  it("accepts the base64 nonce alphabet a Webview host may generate", () => {
    // `randomBytes(16).toString("base64")`, which the Chat view supplies, can
    // contain `+`, `/` and `=`; all are legal in a CSP nonce-source.
    const base64Nonce = "AbCd+/ef==";
    const html = renderShell({ nonce: base64Nonce, cspSource: CSP_SOURCE, version: "0.1.0" });
    expect(cspOf(html)).toContain(`'nonce-${base64Nonce}'`);
    expect(html).toContain(`<script nonce="${base64Nonce}">`);
    expect(html).toContain(`<style nonce="${base64Nonce}">`);
  });
});

describe("renderShell iframe", () => {
  it("loads the real DSH Chat from the loopback frame URL with the verified sandbox", () => {
    const html = render({ frameUrl: FRAME_URL });
    const iframe = firstMatch(html, /<iframe id="frame"[^>]*>/u);
    expect(iframe).toContain(`src="${FRAME_URL}"`);
    expect(iframe).toContain(`sandbox="${SANDBOX}"`);
    expect(iframe).not.toContain("allow-top-navigation");
  });

  it("leaves the iframe without a src until the host sends a state URL", () => {
    const iframe = firstMatch(render(), /<iframe id="frame"[^>]*>/u);
    expect(iframe).not.toContain("src=");
  });

  it("escapes the frame URL in the src attribute", () => {
    const frameUrl = "http://127.0.0.1:43210/dsh-abc12345/?__adapter=secret&theme=dark";
    const iframe = firstMatch(render({ frameUrl }), /<iframe id="frame"[^>]*>/u);
    expect(iframe).toContain(
      'src="http://127.0.0.1:43210/dsh-abc12345/?__adapter=secret&amp;theme=dark"',
    );
  });

  it("refuses a non-loopback frame URL or a launch-token URL", () => {
    expect(() => render({ frameUrl: "http://example.com/dsh-abc12345/" })).toThrow(/127\.0\.0\.1/u);
    expect(() => render({ frameUrl: "https://127.0.0.1:43210/dsh-abc12345/" })).toThrow(/http/u);
    expect(() =>
      render({ frameUrl: "http://127.0.0.1:43210/?token=one-shot-launch-secret" }),
    ).toThrow(/token/u);
  });
});

describe("renderShell overlay", () => {
  it("only reveals progressive rendering on the first navigation to a real frame", () => {
    expect(render()).toContain('data-initial-load="false"');
    const html = render({ frameUrl: FRAME_URL });
    expect(html).toContain('data-initial-load="true"');
    expect(html).toContain('const firstNavigation = currentUrl === "";');
    expect(html).toContain("overlay.dataset.initialLoad = String(firstNavigation)");
    expect(html).toContain('overlay.dataset.initialLoad = "false"');
    expect(render({ frameUrl: FRAME_URL, error: "down" })).toContain('data-initial-load="false"');
    expect(render({ frameUrl: FRAME_URL, retryable: true })).toContain('data-initial-load="false"');
  });

  it("starts visible in the connecting state with the spinner and no retry button", () => {
    const html = render({ frameUrl: FRAME_URL });
    expect(html).toContain('id="overlay" data-visible="true"');
    expect(html).toContain("正在连接本机 DSH…");
    expect(html).toContain("为这个窗口启动独立 DSH 实例。");
    const spinner = firstMatch(html, /<div class="spinner" id="spinner"([^>]*)>/u);
    expect(spinner).not.toContain("hidden");
    const retry = firstMatch(html, /<button class="primary" id="overlay-retry"([^>]*)>/u);
    expect(retry).toContain("hidden");
    const error = firstMatch(html, /<pre id="overlay-error"([^>]*)>/u);
    expect(error).toContain("hidden");
  });

  it("escapes the connecting title and detail in the initial HTML", () => {
    const html = render({
      title: `<img src=x onerror="alert(1)">`,
      detail: `"quoted" & <b>bold</b>`,
    });
    expect(html).not.toContain("<img");
    expect(html).not.toContain(HOSTILE);
    expect(html).toContain("&lt;img src=x onerror=&quot;alert(1)&quot;&gt;");
    expect(html).toContain("&quot;quoted&quot; &amp; &lt;b&gt;bold&lt;/b&gt;");
  });

  it("starts visible in the error state with escaped error text and a retry button", () => {
    const html = render({ frameUrl: FRAME_URL, error: HOSTILE, retryable: true });
    expect(html).toContain('id="overlay" data-visible="true"');
    expect(html).not.toContain(HOSTILE);
    expect(html).not.toContain("<script>alert");
    expect(html).toContain(HOSTILE_ESCAPED);
    const error = firstMatch(html, /<pre id="overlay-error"([^>]*)>/u);
    expect(error).not.toContain("hidden");
    const retry = firstMatch(html, /<button class="primary" id="overlay-retry"([^>]*)>/u);
    expect(retry).not.toContain("hidden");
    const spinner = firstMatch(html, /<div class="spinner" id="spinner"([^>]*)>/u);
    expect(spinner).toContain("hidden");
  });
});

describe("scriptLiteral", () => {
  it("round-trips strings through JS/JSON literal semantics", () => {
    const values = [
      "",
      "plain",
      "</script><script>alert(1)</script>",
      "a \"quote\", an 'apostrophe' & <tag>",
      "line\u2028separator\u2029paragraph",
      "backslash \\ and newline \n",
    ];
    for (const value of values) {
      const literal = scriptLiteral(value);
      expect(literal).toBeTypeOf("string");
      expect(JSON.parse(literal)).toBe(value);
    }
  });

  it("cannot break out of the inline script block", () => {
    const literal = scriptLiteral("</script>");
    expect(literal).not.toContain("</script>");
    expect(literal).toBe('"\\u003c/script\\u003e"');
    expect(scriptLiteral("\u2028")).not.toContain("\u2028");
  });
});

describe("renderShell page protocol", () => {
  it("exposes the retry button and every host message type used by the page", () => {
    const html = render({ frameUrl: FRAME_URL, retryable: true });
    expect(html).toContain('id="overlay-retry"');
    for (const type of [
      MESSAGE.SHELL_READY,
      MESSAGE.FRAME_LOADED,
      MESSAGE.FRAME_ERROR,
      MESSAGE.STATE,
      MESSAGE.RETRY,
    ]) {
      expect(html).toContain(`"${type}"`);
    }
    expect(html).toContain(
      `vscode.postMessage({ type: "shell-ready", version: "0.1.0", renderId: "${NONCE}" })`,
    );
    expect(html).toContain(`vscode.postMessage({ type: "retry", renderId: "${NONCE}" })`);
  });

  it("drives the overlay and the frame from host state messages with textContent only", () => {
    const html = render();
    expect(html).not.toContain("innerHTML");
    expect(html).toContain('message.type !== "state"');
    expect(html).toContain("overlayError.textContent = error");
    expect(html).toContain("overlayTitle.textContent = title");
    expect(html).toContain("frame.src = url");
    expect(html).toContain('message.status === "connected"');
    expect(html).toContain('message.status === "error"');
    expect(html).toContain("frameError(");
    expect(html).toContain("isLoopbackUrl(url)");
  });

  it("never embeds a launch token or a cookie in the document", () => {
    const html = render({ frameUrl: FRAME_URL });
    expect(html).not.toMatch(/[?&]token=/u);
    expect(html.toLowerCase()).not.toContain("cookie");
    expect(html).not.toContain("one-shot-launch-secret");
  });

  it("forwards ca/* control messages only from the framed DSH window and its exact origin", () => {
    const html = render({ frameUrl: FRAME_URL });
    // The bridge message and both sides of the origin/window binding are present.
    expect(MESSAGE.EDITOR_OPEN).toBe("ca/editor.open");
    expect(MESSAGE.EDITOR_OPEN_RESULT).toBe("ca/editor.open.result");
    expect(html).toContain("event.source === frame.contentWindow");
    expect(html).toContain("event.origin !== currentFrameOrigin");
    // Any ca/* operation is forwarded (so unknown ones get a correlated refusal);
    // everything else is ignored.
    expect(html).toContain('message.type.indexOf("ca/") !== 0');
    expect(html).toContain("frameOrigin: event.origin");
    expect(html).toContain("currentFrameOrigin = new URL(url).origin");
    // The forwarded payload is an explicit whitelist, never a spread of the
    // untrusted event data.
    expect(html).toContain("target:");
    expect(html).toContain("path: target.path");
    expect(html).not.toContain("...message");
    // The result travels back into the DSH document with an exact target origin.
    expect(html).toContain("frame.contentWindow.postMessage(message, currentFrameOrigin)");
    expect(html).not.toContain('postMessage(message, "*")');
  });
});

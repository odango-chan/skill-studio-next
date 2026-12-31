/**
 * Editor bridge protocol tests (C3 core).
 *
 * The parser is the first trust boundary for the controlled DSH Chat: it must
 * accept exactly one request shape and fail closed with a stable reason for every
 * mutated fact. The nonce is always a large random value, so the constant-time
 * comparison is exercised with realistic secrets.
 */

import { randomBytes } from "node:crypto";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import {
  describeEditorOpenError,
  EDITOR_BRIDGE_PROTOCOL_VERSION,
  EDITOR_BRIDGE_SOURCE,
  EDITOR_OPEN_MESSAGE,
  type EditorBridgeContext,
  isPathWithin,
  parseEditorOpenRequest,
} from "../../src/bridge/protocol.js";

const TARGET_PATH = path.resolve(path.sep, "work", "project", "src", "app.ts");
const TARGET = {
  uri: pathToFileURL(TARGET_PATH).href,
  fsPath: TARGET_PATH,
  line: 3,
  column: 7,
};

function makeContext(overrides: Partial<EditorBridgeContext> = {}): EditorBridgeContext {
  return {
    instanceId: "instance-c3",
    nonce: randomBytes(48).toString("hex"),
    source: EDITOR_BRIDGE_SOURCE,
    frameOrigin: "http://127.0.0.1:53566",
    ...overrides,
  };
}

function request(
  context: EditorBridgeContext,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    type: EDITOR_OPEN_MESSAGE,
    protocolVersion: EDITOR_BRIDGE_PROTOCOL_VERSION,
    requestId: "req-1",
    instanceId: context.instanceId,
    nonce: context.nonce,
    source: EDITOR_BRIDGE_SOURCE,
    frameOrigin: context.frameOrigin,
    target: { ...TARGET },
    ...overrides,
  };
}

/** Change one character so the nonce is wrong but never accidentally equal. */
function tamperedNonce(nonce: string): string {
  const last = nonce.at(-1) ?? "0";
  return `${nonce.slice(0, -1)}${last === "0" ? "1" : "0"}`;
}

describe("parseEditorOpenRequest happy path", () => {
  it("accepts a fully authenticated request and returns an immutable normal form", () => {
    const context = makeContext();
    const parsed = parseEditorOpenRequest(request(context), context);
    expect(parsed).toEqual({
      ok: true,
      request: {
        type: EDITOR_OPEN_MESSAGE,
        protocolVersion: EDITOR_BRIDGE_PROTOCOL_VERSION,
        requestId: "req-1",
        instanceId: context.instanceId,
        nonce: context.nonce,
        source: EDITOR_BRIDGE_SOURCE,
        frameOrigin: context.frameOrigin,
        target: TARGET,
      },
    });
    if (!parsed.ok) throw new Error("the valid request must be accepted");
    expect(Object.isFrozen(parsed.request)).toBe(true);
    expect(Object.isFrozen(parsed.request.target)).toBe(true);
  });

  it("defaults absent line and column to 0", () => {
    const context = makeContext();
    const parsed = parseEditorOpenRequest(
      request(context, { target: { uri: TARGET.uri } }),
      context,
    );
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) throw new Error("the valid request must be accepted");
    expect(parsed.request.target).toEqual({
      uri: TARGET.uri,
      fsPath: TARGET_PATH,
      line: 0,
      column: 0,
    });
  });

  it("accepts the candidate absolute-path target form and normalises it to a file URI", () => {
    const context = makeContext();
    const parsed = parseEditorOpenRequest(
      request(context, { target: { path: TARGET_PATH, line: 3, column: 7 } }),
      context,
    );
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) throw new Error("the candidate path request must be accepted");
    expect(parsed.request.target).toEqual(TARGET);
  });
});

describe("parseEditorOpenRequest message envelope rejections", () => {
  it.each([null, undefined, "text", 42, [], {}])(
    "rejects a non-message payload %# with unsupported-message",
    (raw) => {
      expect(parseEditorOpenRequest(raw, makeContext())).toEqual({
        ok: false,
        reason: "unsupported-message",
      });
    },
  );

  it("rejects another message type", () => {
    const context = makeContext();
    expect(parseEditorOpenRequest(request(context, { type: "ca/editor.save" }), context)).toEqual({
      ok: false,
      reason: "unsupported-message",
    });
  });

  it("rejects an unsupported protocol version", () => {
    const context = makeContext();
    expect(parseEditorOpenRequest(request(context, { protocolVersion: "2.0" }), context)).toEqual({
      ok: false,
      reason: "unsupported-protocol",
    });
    expect(parseEditorOpenRequest(request(context, { protocolVersion: 1 }), context)).toEqual({
      ok: false,
      reason: "unsupported-protocol",
    });
  });

  it("rejects an invalid correlation id and echoes the rejected string", () => {
    const context = makeContext();
    expect(parseEditorOpenRequest(request(context, { requestId: "bad id!" }), context)).toEqual({
      ok: false,
      reason: "invalid-request-id",
      requestId: "bad id!",
    });
    expect(
      parseEditorOpenRequest(request(context, { requestId: "a".repeat(129) }), context),
    ).toMatchObject({ ok: false, reason: "invalid-request-id" });
    expect(parseEditorOpenRequest(request(context, { requestId: 42 }), context)).toEqual({
      ok: false,
      reason: "invalid-request-id",
    });
    expect(parseEditorOpenRequest(request(context, { requestId: "" }), context)).toEqual({
      ok: false,
      reason: "invalid-request-id",
      requestId: "",
    });
  });
});

describe("parseEditorOpenRequest identity rejections", () => {
  it("rejects a missing or empty instance id as unauthenticated", () => {
    const context = makeContext();
    expect(parseEditorOpenRequest(request(context, { instanceId: undefined }), context)).toEqual({
      ok: false,
      reason: "unauthenticated",
      requestId: "req-1",
    });
    expect(parseEditorOpenRequest(request(context, { instanceId: "" }), context)).toMatchObject({
      ok: false,
      reason: "unauthenticated",
    });
    expect(parseEditorOpenRequest(request(context, { instanceId: 7 }), context)).toMatchObject({
      ok: false,
      reason: "unauthenticated",
    });
  });

  it("rejects a foreign instance id", () => {
    const context = makeContext();
    expect(
      parseEditorOpenRequest(request(context, { instanceId: "instance-other" }), context),
    ).toEqual({ ok: false, reason: "instance-mismatch", requestId: "req-1" });
  });

  it("rejects a wrong, empty or missing nonce as unauthorized", () => {
    const context = makeContext();
    expect(
      parseEditorOpenRequest(request(context, { nonce: tamperedNonce(context.nonce) }), context),
    ).toMatchObject({ ok: false, reason: "unauthorized" });
    expect(parseEditorOpenRequest(request(context, { nonce: "" }), context)).toMatchObject({
      ok: false,
      reason: "unauthorized",
    });
    expect(parseEditorOpenRequest(request(context, { nonce: undefined }), context)).toMatchObject({
      ok: false,
      reason: "unauthorized",
    });
    expect(
      parseEditorOpenRequest(request(context, { nonce: randomBytes(48).toString("hex") }), context),
    ).toMatchObject({ ok: false, reason: "unauthorized" });
  });

  it("rejects an empty configured nonce instead of accepting an empty request nonce", () => {
    const context = makeContext({ nonce: "" });
    expect(parseEditorOpenRequest(request(context), context)).toMatchObject({
      ok: false,
      reason: "unauthorized",
    });
  });

  it("only accepts the ca-mode source", () => {
    const context = makeContext();
    expect(
      parseEditorOpenRequest(request(context, { source: "evil-client" }), context),
    ).toMatchObject({ ok: false, reason: "unsupported-source" });
    expect(parseEditorOpenRequest(request(context, { source: undefined }), context)).toMatchObject({
      ok: false,
      reason: "unsupported-source",
    });
    const foreignSource = makeContext({ source: "other-mode" });
    expect(
      parseEditorOpenRequest(request(foreignSource, { source: "other-mode" }), foreignSource),
    ).toMatchObject({ ok: false, reason: "unsupported-source" });
  });

  it("rejects a foreign or missing frame origin", () => {
    const context = makeContext();
    expect(
      parseEditorOpenRequest(request(context, { frameOrigin: "https://evil.example" }), context),
    ).toEqual({ ok: false, reason: "frame-origin-mismatch", requestId: "req-1" });
    expect(
      parseEditorOpenRequest(request(context, { frameOrigin: undefined }), context),
    ).toMatchObject({ ok: false, reason: "frame-origin-mismatch" });
  });
});

describe("parseEditorOpenRequest target rejections", () => {
  it("rejects a missing, non-object or non-string target uri", () => {
    const context = makeContext();
    for (const target of [undefined, null, [], "file:///work/app.ts", { uri: 42 }, {}]) {
      expect(parseEditorOpenRequest(request(context, { target }), context)).toEqual({
        ok: false,
        reason: "invalid-target-uri",
        requestId: "req-1",
      });
    }
  });

  it("rejects a malformed or non-file target uri", () => {
    const context = makeContext();
    for (const uri of [
      "not a url",
      "https://example.com/app.ts",
      "http://127.0.0.1/app.ts",
      "untitled:Untitled-1",
      "file:///work/app.ts?line=3",
      "file:///work/app.ts#L3",
      "file://user:pass@server/app.ts",
      "file://user@server/app.ts",
    ]) {
      expect(parseEditorOpenRequest(request(context, { target: { uri } }), context)).toEqual({
        ok: false,
        reason: "invalid-target-uri",
        requestId: "req-1",
      });
    }
  });

  it("rejects negative, fractional or non-numeric positions", () => {
    const context = makeContext();
    for (const target of [
      { uri: TARGET.uri, line: -1, column: 0 },
      { uri: TARGET.uri, line: 1.5, column: 0 },
      { uri: TARGET.uri, line: "3", column: 0 },
      { uri: TARGET.uri, line: 0, column: -2 },
      { uri: TARGET.uri, line: 0, column: Number.NaN },
      { uri: TARGET.uri, line: 0, column: null },
    ]) {
      expect(parseEditorOpenRequest(request(context, { target }), context)).toEqual({
        ok: false,
        reason: "invalid-target-position",
        requestId: "req-1",
      });
    }
  });

  it("rejects a relative path target and a target with neither uri nor path", () => {
    const context = makeContext();
    for (const target of [{ path: "src/app.ts" }, {}]) {
      expect(parseEditorOpenRequest(request(context, { target }), context)).toEqual({
        ok: false,
        reason: "invalid-target-uri",
        requestId: "req-1",
      });
    }
  });

  it("keeps the documented validation order", () => {
    const context = makeContext();
    // Protocol wins over the invalid correlation id.
    expect(
      parseEditorOpenRequest(
        request(context, { protocolVersion: "9.9", requestId: "bad id!" }),
        context,
      ),
    ).toEqual({ ok: false, reason: "unsupported-protocol" });
    // Correlation id wins over identity.
    expect(
      parseEditorOpenRequest(
        request(context, { requestId: "", instanceId: "instance-other" }),
        context,
      ),
    ).toMatchObject({ ok: false, reason: "invalid-request-id" });
    // Instance wins over nonce.
    expect(
      parseEditorOpenRequest(
        request(context, { instanceId: "instance-other", nonce: "wrong" }),
        context,
      ),
    ).toMatchObject({ ok: false, reason: "instance-mismatch" });
    // Nonce wins over source/origin/target.
    expect(
      parseEditorOpenRequest(
        request(context, { nonce: "wrong", source: "evil", frameOrigin: "https://evil.example" }),
        context,
      ),
    ).toMatchObject({ ok: false, reason: "unauthorized" });
    // Source wins over origin.
    expect(
      parseEditorOpenRequest(
        request(context, { source: "evil", frameOrigin: "https://evil.example" }),
        context,
      ),
    ).toMatchObject({ ok: false, reason: "unsupported-source" });
    // The uri is validated before the position.
    expect(
      parseEditorOpenRequest(
        request(context, { target: { uri: "https://evil.example/app.ts", line: -1 } }),
        context,
      ),
    ).toMatchObject({ ok: false, reason: "invalid-target-uri" });
  });
});

describe("isPathWithin", () => {
  it("requires absolute paths and rejects empty values", () => {
    expect(isPathWithin("", "C:\\work\\app.ts", { platform: "win32" })).toBe(false);
    expect(isPathWithin("C:\\work", "", { platform: "win32" })).toBe(false);
    expect(isPathWithin("C:\\work", "work\\app.ts", { platform: "win32" })).toBe(false);
    expect(isPathWithin("/work", "app.ts", { platform: "linux" })).toBe(false);
    expect(isPathWithin("relative", "/work/app.ts", { platform: "linux" })).toBe(false);
  });

  it("accepts the root and separator-boundary descendants on win32", () => {
    expect(isPathWithin("C:\\work", "C:\\work", { platform: "win32" })).toBe(true);
    expect(isPathWithin("C:\\work", "C:\\work\\src\\app.ts", { platform: "win32" })).toBe(true);
    expect(isPathWithin("C:\\work\\", "C:\\work\\src\\app.ts", { platform: "win32" })).toBe(true);
    expect(isPathWithin("C:\\", "C:\\work\\src\\app.ts", { platform: "win32" })).toBe(true);
  });

  it("rejects prefix-sharing siblings on win32", () => {
    expect(isPathWithin("C:\\w", "C:\\workspace2\\x", { platform: "win32" })).toBe(false);
    expect(isPathWithin("C:\\work", "C:\\workspace\\x", { platform: "win32" })).toBe(false);
  });

  it("is case-insensitive on win32 and case-sensitive on posix", () => {
    expect(isPathWithin("C:\\work", "c:\\WORK\\src\\App.TS", { platform: "win32" })).toBe(true);
    expect(isPathWithin("/work", "/WORK/src/app.ts", { platform: "linux" })).toBe(false);
    expect(isPathWithin("/work", "/work/src/app.ts", { platform: "linux" })).toBe(true);
  });

  it("normalizes separators and traversal segments", () => {
    expect(isPathWithin("C:\\work", "C:/work/src/app.ts", { platform: "win32" })).toBe(true);
    expect(isPathWithin("C:\\work", "C:\\work\\..\\other\\app.ts", { platform: "win32" })).toBe(
      false,
    );
    expect(isPathWithin("/work", "/work/../other/app.ts", { platform: "linux" })).toBe(false);
  });

  it("treats the posix root as containing everything absolute", () => {
    expect(isPathWithin("/", "/etc/hosts", { platform: "linux" })).toBe(true);
    expect(isPathWithin("/work", "/work2/app.ts", { platform: "linux" })).toBe(false);
  });
});

describe("describeEditorOpenError", () => {
  it("maps stable codes to human-readable messages and keeps open-failed detail", () => {
    expect(describeEditorOpenError("unsupported-operation")).toContain("not supported");
    expect(describeEditorOpenError("outside-workspace")).toContain("outside");
    expect(describeEditorOpenError("open-failed:read-only-editor")).toContain("read-only-editor");
    expect(describeEditorOpenError("some-unknown-reason")).toContain("some-unknown-reason");
  });
});

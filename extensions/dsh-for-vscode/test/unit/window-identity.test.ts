import { describe, expect, it } from "vitest";
import { chooseRestorable } from "../../src/instance/identity.js";
import {
  deriveWindowIdentity,
  parseVscodeWindowLogPath,
} from "../../src/instance/window-identity.js";
import { makeRecord } from "./helpers.js";

const LOG_PATH =
  "C:\\Users\\user\\AppData\\Local\\Temp\\user-data\\logs\\20261222T183959\\window1\\exthost\\odango-chan.skill-studio-dsh";

describe("VS Code logical window identity", () => {
  it("parses the window and log-run directory from the extension log URI", () => {
    expect(parseVscodeWindowLogPath(LOG_PATH)).toEqual({
      logSession: "20261222T183959",
      logWindow: "window1",
    });
    expect(parseVscodeWindowLogPath(LOG_PATH.replaceAll("\\", "/"))).toEqual({
      logSession: "20261222T183959",
      logWindow: "window1",
    });
    expect(parseVscodeWindowLogPath("C:\\logs\\window1\\other\\ext")).toBeNull();
    expect(parseVscodeWindowLogPath("")).toBeNull();
    expect(parseVscodeWindowLogPath(null)).toBeNull();
  });

  it("stays stable when only the renderer session id changes across a reload", () => {
    const before = deriveWindowIdentity({
      logUriPath: LOG_PATH,
      sessionId: "renderer-session-before",
      ipcHook: "\\\\.\\pipe\\69d3d469-1.151.1-main-sock",
      mainPid: 66732,
    });
    const after = deriveWindowIdentity({
      logUriPath: LOG_PATH,
      sessionId: "renderer-session-after",
      ipcHook: "\\\\.\\pipe\\69d3d469-1.151.1-main-sock",
      mainPid: 66732,
    });
    expect(before.source).toBe("vscode-log-uri");
    expect(before.reloadStable).toBe(true);
    expect(before.id).toBe(after.id);
    expect(before.logSession).toBe("20261222T183959");
    expect(before.logWindow).toBe("window1");
    expect(before.legacyWindowId).toBe("renderer-session-before");
    expect(after.legacyWindowId).toBe("renderer-session-after");
  });

  it("changes for a different VS Code window but not for a different extension", () => {
    const first = deriveWindowIdentity({
      logUriPath: LOG_PATH,
      sessionId: "s",
      ipcHook: "hook-a",
    });
    const secondWindow = deriveWindowIdentity({
      logUriPath: LOG_PATH.replace("window1", "window2"),
      sessionId: "s",
      ipcHook: "hook-a",
    });
    const sameWindowOtherExtension = deriveWindowIdentity({
      logUriPath: LOG_PATH.replace("odango-chan.skill-studio-dsh", "local.identity-probe"),
      sessionId: "s",
      ipcHook: "hook-a",
    });
    expect(secondWindow.id).not.toBe(first.id);
    expect(sameWindowOtherExtension.id).toBe(first.id);
  });

  it("changes when the main-process run or log run changes", () => {
    const base = deriveWindowIdentity({
      logUriPath: LOG_PATH,
      sessionId: "s",
      ipcHook: "hook-a",
    });
    const otherHook = deriveWindowIdentity({
      logUriPath: LOG_PATH,
      sessionId: "s",
      ipcHook: "hook-b",
    });
    const otherLogRun = deriveWindowIdentity({
      logUriPath: LOG_PATH.replace("20261222T183959", "20261222T184100"),
      sessionId: "s",
      ipcHook: "hook-a",
    });
    expect(otherHook.id).not.toBe(base.id);
    expect(otherLogRun.id).not.toBe(base.id);
  });

  it("fails closed when a reused main-process pid is the only run hint", () => {
    const before = deriveWindowIdentity({
      logUriPath: LOG_PATH,
      sessionId: "renderer-session-before",
      mainPid: 100,
    });
    const after = deriveWindowIdentity({
      logUriPath: LOG_PATH,
      sessionId: "renderer-session-after",
      mainPid: 100,
    });
    expect(before.source).toBe("vscode-session-id");
    expect(before.reloadStable).toBe(false);
    expect(before.mainRun).toBeNull();
    expect(before.mainPid).toBe("100");
    expect(before.id).toBe("renderer-session-before");
    expect(after.id).toBe("renderer-session-after");
    expect(before.id).not.toBe(after.id);
  });

  it("does not treat the same log-run name and window number as cross-restart proof", () => {
    const before = deriveWindowIdentity({
      logUriPath: LOG_PATH,
      sessionId: "renderer-session-before",
    });
    const after = deriveWindowIdentity({
      logUriPath: LOG_PATH,
      sessionId: "renderer-session-after",
    });
    expect(before.logSession).toBe("20261222T183959");
    expect(before.logWindow).toBe("window1");
    expect(after.logSession).toBe(before.logSession);
    expect(after.logWindow).toBe(before.logWindow);
    expect(before.source).toBe("vscode-session-id");
    expect(before.reloadStable).toBe(false);
    expect(after.reloadStable).toBe(false);
    expect(before.id).not.toBe(after.id);
  });

  it("refuses to adopt a previous reload's record when the identity is not reload-stable", () => {
    const before = deriveWindowIdentity({
      logUriPath: LOG_PATH,
      sessionId: "renderer-session-before",
      mainPid: 100,
    });
    const after = deriveWindowIdentity({
      logUriPath: LOG_PATH,
      sessionId: "renderer-session-after",
      mainPid: 100,
    });
    const previous = makeRecord({ windowId: before.id });
    expect(after.reloadStable).toBe(false);
    expect(
      chooseRestorable([previous], {
        windowId: after.id,
        legacyWindowId: after.legacyWindowId ?? undefined,
      }),
    ).toBeNull();
  });

  it("falls back to the renderer session id when VS Code supplies no window log path", () => {
    const identity = deriveWindowIdentity({
      logUriPath: null,
      sessionId: "renderer-session-1",
      ipcHook: "hook-a",
    });
    expect(identity.source).toBe("vscode-session-id");
    expect(identity.reloadStable).toBe(false);
    expect(identity.id).toBe("renderer-session-1");
    expect(identity.legacyWindowId).toBeNull();
    expect(identity.logSession).toBeNull();
    expect(identity.logWindow).toBeNull();
  });
});

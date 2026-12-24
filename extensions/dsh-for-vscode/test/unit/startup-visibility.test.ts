import { describe, expect, it } from "vitest";
import {
  chatVisibilityKey,
  hiddenForWorkspace,
  shouldRevealChatOnStartup,
} from "../../src/chat/startup-visibility.js";

describe("DSH Chat startup visibility", () => {
  const defaults = {
    enabled: true,
    trusted: true,
    testHost: false,
    visible: false,
    previouslyHidden: false,
  };

  it("reveals the DSH view in a fresh trusted window", () => {
    expect(shouldRevealChatOnStartup(defaults)).toBe(true);
  });

  it("does not steal focus from a restored visible view", () => {
    expect(shouldRevealChatOnStartup({ ...defaults, visible: true })).toBe(false);
  });

  it("respects a hidden view when reloading the same workspace", () => {
    const previous = { workspaceKey: "A", hidden: true };
    const previouslyHidden = hiddenForWorkspace(previous, "A");
    expect(shouldRevealChatOnStartup({ ...defaults, previouslyHidden })).toBe(false);
  });

  it("does not let a hidden event during Open Folder suppress the destination", () => {
    const previous = { workspaceKey: "A", hidden: true };
    const previouslyHidden = hiddenForWorkspace(previous, "B");
    expect(shouldRevealChatOnStartup({ ...defaults, previouslyHidden })).toBe(true);
  });

  it("also reveals DSH when switching back to an earlier folder", () => {
    const previous = { workspaceKey: "B", hidden: true };
    const previouslyHidden = hiddenForWorkspace(previous, "A");
    expect(shouldRevealChatOnStartup({ ...defaults, previouslyHidden })).toBe(true);
  });

  it("defaults to reveal on the first activation or after a visible reload", () => {
    expect(hiddenForWorkspace(undefined, "A")).toBe(false);
    expect(hiddenForWorkspace({ workspaceKey: "A", hidden: false }, "A")).toBe(false);
  });

  it("respects opt-out, restricted mode and automated extension-host tests", () => {
    expect(shouldRevealChatOnStartup({ ...defaults, enabled: false })).toBe(false);
    expect(shouldRevealChatOnStartup({ ...defaults, trusted: false })).toBe(false);
    expect(shouldRevealChatOnStartup({ ...defaults, testHost: true })).toBe(false);
  });

  it("scopes the preference by logical window rather than workspace", () => {
    expect(chatVisibilityKey("window-a")).toBe(chatVisibilityKey("window-a"));
    expect(chatVisibilityKey("window-a")).not.toBe(chatVisibilityKey("window-b"));
  });
});

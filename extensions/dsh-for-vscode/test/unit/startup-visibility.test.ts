import { describe, expect, it } from "vitest";
import { chatVisibilityKey, shouldRevealChatOnStartup } from "../../src/chat/startup-visibility.js";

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

  it("respects a hidden view on a reload or native Open Folder", () => {
    expect(shouldRevealChatOnStartup({ ...defaults, previouslyHidden: true })).toBe(false);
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

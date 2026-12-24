/** Startup reveal is a one-shot UI decision, not a process lifecycle action. */
export interface StartupVisibility {
  enabled: boolean;
  trusted: boolean;
  testHost: boolean;
  visible: boolean;
  previouslyHidden: boolean;
}

export function shouldRevealChatOnStartup(state: StartupVisibility): boolean {
  return (
    state.enabled &&
    state.trusted &&
    !state.testHost &&
    !state.visible &&
    !state.previouslyHidden
  );
}

/** A workspace may change while the logical VS Code window remains the same. */
export function chatVisibilityKey(windowId: string): string {
  return `dshChat.hidden.${windowId}`;
}

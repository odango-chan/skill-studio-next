/** Startup reveal is a one-shot UI decision, not a process lifecycle action. */
export interface StartupVisibility {
  enabled: boolean;
  trusted: boolean;
  testHost: boolean;
  visible: boolean;
  previouslyHidden: boolean;
}

export function shouldRevealChatOnStartup(state: StartupVisibility): boolean {
  const { enabled, trusted, testHost, visible, previouslyHidden } = state;
  return enabled && trusted && !testHost && !visible && !previouslyHidden;
}

/** A visibility event from the old folder must not suppress a new folder's reveal. */
export interface ChatVisibilityPreference {
  workspaceKey: string;
  hidden: boolean;
}

export function hiddenForWorkspace(
  previous: ChatVisibilityPreference | undefined,
  workspaceKey: string,
): boolean {
  return previous?.workspaceKey === workspaceKey && previous.hidden === true;
}

/** Store the last workspace and visibility together, isolated by logical window. */
export function chatVisibilityKey(windowId: string): string {
  return `dshChat.visibility.${windowId}`;
}

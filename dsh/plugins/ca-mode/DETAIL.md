# SKILL Studio CA Mode

CA Mode is the DSH-native authoring surface for core-network Skills. This
first phase adds the plugin's identity, the CA Agent preset, localized entry
copy and managed display-language synchronization.

## What it provides

- **CA Agent preset.** The `ca` preset runs on DSH's native Agent, Session,
  tool and permission services. It is selectable from the new-session Agent
  preset control and can hold a real conversation. While this bundle is
  selected it is also the new-session default; a user profile can override
  that default, and disabling the bundle restores the shipped one.
- **Localized entry copy.** The plugin registers a DSH locale namespace with
  Simplified Chinese and English dictionaries. In a blank Session using the
  CA preset, the composer guide and a compact subtitle/tagline follow the
  active DSH locale.
- **Managed language sync.** In the VS Code-controlled managed instance, the
  extension serves `vscode.env.language` through the existing loopback
  adapter. The plugin applies the mapped DSH locale through the official
  `ctx.locale` service and acknowledges the observed locale. Standalone DSH
  keeps its own locale because no bridge route is present.
- **Existing C3 workspace bridge.** The workspace channel remains unchanged.
  It still requires no extra port, restart, Session or iframe rebuild.

## Pinned-version limitations

The pinned DeepSeek Harness `0.3.0-rc.2` exposes no official Slot for the main
new-session headline. The only `headline` input is on an embedded Conversation
Factory occurrence, not the main home used by the new-session page. Replacing
`Into the Unknown` with the CA Mode title therefore remains blocked upstream;
this bundle does not use DOM/CSS injection, source patches or a shadowed
`main` panel to work around that gap.

The same pinned version stores user-declared Agent Preset metadata as plain
strings and localizes only shipped preset ids. The `ca` preset therefore
carries the English fallback name and description; its Chinese copy is not
claimed until the upstream preset API supports localized metadata.

## Scope

This phase does not implement the CA knowledge store, the full Skill author
engine, execution evidence collection, or product buttons for capabilities
that do not exist. The plugin never replaces DSH's native Agent loop,
Session, tools, permissions, filesystem or terminal.

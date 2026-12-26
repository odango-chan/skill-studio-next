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
  CA preset, the composer guide and (only on an eligible stable 0.4.0+ build)
  the CA Mode hero title/subtitle follow the active DSH locale through the
  official `conversation.input.placeholder` and `conversation.hero.headline`
  slots.
- **Managed language sync.** In the VS Code-controlled managed instance, the
  extension serves `vscode.env.language` through the existing loopback
  adapter. The plugin applies the mapped DSH locale through the official
  `ctx.locale` service and acknowledges the observed locale. Standalone DSH
  keeps its own locale because no bridge route is present.
- **Existing C3 workspace bridge.** The workspace channel remains unchanged.
  It still requires no extra port, restart, Session or iframe rebuild.

## DSH version requirement

DeepSeek Harness `0.4.0-alpha.1` first declared the root-scoped
`conversation.hero.headline` HOC Slot. This bundle registers one layer in that
Slot only when **both** runtime facts hold: the boot release is a stable
`0.4.0` or newer (prereleases, including `0.4.0-alpha.1`, are ineligible), and
`slots.inject("conversation.hero.headline", ...)` actually sees the official
declaration. When eligible, the layer replaces only the standalone blank-home
headline with the localized CA Mode title and subtitle, while the native
Preview badge, conversation header, Workspace controls and Composer remain
DSH-owned. It never shadows `main.conversation` or calls `conversation.content`
for the Hero.

The Slot is absent in `0.2.2-rc.5`, `0.3.0-rc.4` and `0.3.0-rc.5`; on those
versions, and on prerelease/newer builds that omit the declaration, the layer
is never registered and the shipped headline remains. There is no DOM/CSS
injection, upstream source patch or private-interface fallback.
`SUPPORTED_DSH_SERIES` / `VERIFIED_DSH_VERSION` remain unchanged; a real
stable-0.4.0 VS Code Webview acceptance and separate DSH-series support upgrade
are still required.

DSH currently stores user-declared Agent Preset metadata as plain strings and
localizes only shipped preset ids. The `ca` preset therefore carries the
English fallback name and description; its Chinese copy is not claimed until
the upstream preset API supports localized metadata.

## Scope

This phase does not implement the CA knowledge store, the full Skill author
engine, execution evidence collection, or product buttons for capabilities
that do not exist. The plugin never replaces DSH's native Agent loop,
Session, tools, permissions, filesystem or terminal.

# SKILL Studio theme

Applies the verified SKILL Studio brand palette to DeepSeek Harness.

## What it does

The plugin registers one theme override layer through DSH's official
`ctx.theme.overrideTokens` API. The layer carries the SKILL Studio brand colours
for both DSH schemes, so DSH's built-in Light / Dark switch keeps working without
re-applying anything. Disabling or uninstalling the plugin disposes the layer and
DSH returns to its native theme.

## Scope

- **Brand-owned tokens only.** The layer maps 45 tokens: 19 brand rules and 26
  brand-owned neutral rules (user bubble, toolbar, cards, selectors, markdown
  chrome, interactive washes). The full 88-rule mapping from the legacy product
  is kept in `src/contract.ts`; its 43 host-context rules are not applied here
  because standalone DSH owns its own surfaces.
- **DSH keeps its base theme.** Canvas, text, borders, semantic state colours and
  typography are never overridden. The plugin writes no CSS, no presenter
  attributes (`data-ds-dark-theme`, `data-ds-theme-source`, `color-scheme`) and
  no font settings.
- **No VS Code.** The plugin does not read or require an editor, `ca-mode`,
  `dsh-for-vscode`, or the SKILL Studio VS Code extension.

## Usage

Install the bundle in DSH and restart the profile. The brand layer applies on
page load; switch DSH's appearance between Light and Dark to see the matching
brand values.

## Limits

- High-contrast resolution exists in the contract for a future managed (editor
  driven) integration; standalone DSH has no high-contrast scheme, so this
  plugin does not exercise that path.
- Managed context mapping, the VS Code bridge protocol, nonce/origin checks and
  font synchronization are intentionally out of scope for this plugin.

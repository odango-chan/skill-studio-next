# SKILL Studio theme

Applies the verified SKILL Studio brand palette to DeepSeek Harness.

## What it does

The plugin registers one theme override layer through DSH's official
`ctx.theme.overrideTokens` API. The layer carries the SKILL Studio brand colours
for both DSH schemes, so DSH's built-in Light / Dark switch keeps working without
re-applying anything. Disabling or uninstalling the plugin disposes the layer and
DSH returns to its native theme.

## Scope

- **Standalone: brand-owned tokens only.** The layer maps 45 tokens: 19 brand
  rules and 26 brand-owned neutral rules (user bubble, toolbar, cards,
  selectors, markdown chrome, interactive washes). The full 88-rule mapping from
  the legacy product is kept in `src/contract.ts`; its 43 host-context rules are
  not applied in plain DSH because DSH owns its own surfaces.
- **Managed (C-line): full contract layer.** When the page is served through the
  SKILL Studio for VS Code local bridge, the plugin validates one revision,
  resolves the 88 rules from the VS Code colours, defers every rule to the host
  in high contrast, follows the scheme through `ctx.theme.setTheme`, and writes
  the verified DSH body typography variables from the measured UI font and the
  `editor.*` / `terminal.integrated.*` settings.
- **Owned writes are restored.** Preference and typography values are
  snapshotted before the first write and restored on sync-off/dispose; a newer
  user choice is never overwritten. A typography variable whose inline value no
  longer equals B's last write has been taken over by the presenter or the
  user, so B releases ownership instead of restoring its old snapshot. No CSS is
  injected and no presenter attribute (`data-ds-dark-theme`,
  `data-ds-theme-source`, `color-scheme`) is written.
- **Acks carry observed results.** The colour scheme is read back after
  `setTheme`; a missing API, a refused id or a no-op write reports `partial` with
  a `preference:*` error. Ack retries reuse the exact payload that was built when
  the revision was applied, so dropped tokens, typography, clamping and errors
  are never lost. At most one ack request is in flight.
- **No VS Code dependency.** The plugin never imports `vscode`; managed mode is
  discovered from the page's same-origin bridge route and is inert in plain DSH.

## Usage

Install the bundle in DSH and restart the profile. The brand layer applies on
page load; switch DSH's appearance between Light and Dark to see the matching
brand values.

## Limits

- Standalone DSH has no high-contrast scheme; the high-contrast path is exercised
  only by the managed integration.
- Managed mode requires the C-line local bridge route; it never scans ports,
  reads a global profile or calls the VS Code extension.
- A 404 on that route is retried at a slower discovery interval rather than
  disabling synchronisation until reload; `link` reports `managed`,
  `reconnecting` or `disconnected` alongside the `standalone`/managed mode.
- The DSH colour preference is durable settings data in the managed instance. The
  plugin restores its snapshot on sync-off/pagehide/dispose; a hard kill can
  leave the managed instance's preference at the last followed scheme (the
  user's own DSH profile is never touched).

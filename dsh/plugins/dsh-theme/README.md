# @skill-studio-next/dsh-theme

Standalone DeepSeek Harness theme plugin. It applies the verified SKILL Studio
brand palette through the official `ctx.theme.overrideTokens` API and restores
DSH's native theme when disabled or uninstalled.

- Contract and provenance: [`src/contract.ts`](./src/contract.ts)
- Plugin behaviour: [`src/client.ts`](./src/client.ts)
- Migration matrix and real-host evidence: [`evidence/`](./evidence/)
- Plugin detail shown in DSH: [`DETAIL.md`](./DETAIL.md)

## Build

```bash
pnpm run build:theme-plugin          # regenerate lib/index.js and lib/client.js
pnpm run build:theme-plugin --check  # fail when committed artifacts are stale

# Package-level entry (same script, run from this package's workspace directory).
# This is the entry CI verifies with `pnpm run check:theme-plugin-package`.
pnpm --filter @skill-studio-next/dsh-theme run build            # regenerate
pnpm --filter @skill-studio-next/dsh-theme run build --check    # freshness check
```

The build uses the repository's existing `typescript` devDependency; there is no
second toolchain and the package has no runtime dependencies.

## Test

```bash
pnpm run test            # contract + plugin lifecycle (vitest)
pnpm run check           # typecheck, tests, Biome, existing checks, artifact freshness
pnpm run test:theme-plugin-host   # real DSH host acceptance (local, Windows)
```

## Install in DSH

The package is a DSH bundle: `dsh.bundle.patch` inserts one Loader row and
`dsh.client` publishes `./client` to the browser. A local profile installs it
like any other plugin:

```bash
dsh plugin --profile web add <absolute path to this directory>
```

Then add `@skill-studio-next/dsh-theme` to the profile's `dsh.profile.bundles`
list and restart the profile. Removing it from that list disables the theme;
`dsh plugin --profile web remove @skill-studio-next/dsh-theme` uninstalls it.

## Managed mode (C-line)

The same plugin also supports a managed appearance when the DSH page is served
through the SKILL Studio for VS Code local bridge. It discovers the bridge from
the page path (no config, no port, no companion plugin), fetches one validated
revision from the same-origin `__skill-studio/theme-state` route, resolves the
full contract layer from the VS Code colours, follows the VS Code light/dark/HC
scheme through `ctx.theme.setTheme`, and maps the measured UI font plus the
`editor.*` / `terminal.integrated.*` fonts onto DSH's verified body typography
variables. Every owned preference/font value is snapshotted and restored when
sync is disabled or the page/plugin is disposed, and a user's manual DSH
preference or font change wins over automatic following until a resume.

- No new port, companion plugin, Theme Manager or shared runtime.
- The bridge state is untrusted input: strict field/colour/font validation,
  monotonic revisions and a per-revision ack token.
- The ack reports observed results only: a missing, refused or no-op
  `setTheme` makes the revision `partial`, never `applied`. A failed ack post is
  retried with the exact original payload (token, typography, dropped tokens,
  errors and override flags).
- The DSH preference is durable settings data owned by the managed instance;
  the plugin records the original value and restores it on sync-off/dispose
  unless the user chose a newer value.
- A property whose inline value was changed after B wrote it has been handed to
  DSH Presenter or the user; B releases it instead of restoring over it.
- Plain DSH stays standalone: no bridge route means the brand layer only. A
  bridge-prefixed page whose route temporarily 404s keeps a slow discovery poll,
  so the bridge can come back without a reload.

## Scope

This is the B-line product. It does not depend on VS Code, `ca-mode` or
`dsh-for-vscode` at build/runtime; the optional managed mode is discovered from
the page's bridge route and is inert in plain DSH.

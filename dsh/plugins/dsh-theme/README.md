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

## Scope

This is the B-line product. It does not depend on VS Code, `ca-mode` or
`dsh-for-vscode`, and it does not implement the managed bridge (C-line).

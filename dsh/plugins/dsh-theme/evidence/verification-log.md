# Real DSH host verification log (B-line DSH Theme)

Every result below comes from a real command against a real DSH `0.2.2-rc.5`
host and a real Chromium page. Nothing is mocked and no result is copied from the
legacy repository.

## Environment

| Item | Value |
| --- | --- |
| Host | DeepSeek Harness Desktop, `@deepseek-ai/dsh` `0.2.2-rc.5` (same release the legacy token mapping was verified against) |
| Host isolation | Temporary `DSH_HOME`; profile `web` initialized from the shipped template; the user's `desktop` profile was not touched |
| Browser | Headless Google Chrome via the DevTools Protocol (screenshot + computed-style reads) |
| Node | `v24.18.0` |
| OS | Windows (`win32 x64`) |
| VS Code / `ca-mode` / `dsh-for-vscode` | **not installed and not required** |
| Plugin under test | `@skill-studio-next/dsh-theme` `0.1.0`, layer source `@skill-studio-next/dsh-theme` |
| Date | 2026-12-14 (Asia/Shanghai) |

## Commands

| Command | Exit code | Result |
| --- | --- | --- |
| `pnpm install --frozen-lockfile` | 0 | Lockfile consistent; the plugin adds no dependency |
| `pnpm run check` | 0 | Typecheck + 30 vitest tests (4 files) + Biome 41 files + `build:smoke` + A-line `check:theme` (19 tests) + `check:theme-plugin` |
| `node scripts/theme-plugin/build-theme-plugin.mjs --check` | 0 | `lib/index.js` and `lib/client.js` are up to date with `src/` |
| `node scripts/theme-plugin/verify-host.mjs` | 0 | **14/14 real-host acceptance checks PASS** |
| `pnpm run check:governance` | 1 | 59 pass / 1 fail / 3 skipped; the only failure is the Windows `EPERM` `symlinkSync` in `tests/governance/agent-entry.test.mjs:316`, reproduced on a clean `main@cc0eee2` worktree (environment limitation, unrelated to this diff). Governance is report-only. |

## Acceptance checks (real host)

| ID | Check | Result |
| --- | --- | --- |
| TH-B-01 | The bundle installs independently into a fresh DSH profile (no VS Code, no ca-mode) | PASS |
| TH-B-02 | Installing the bundle selects it in the profile without hand-editing the loader | PASS |
| TH-B-03 | DSH serves the installed client module into the real page (`window.__DSH_BOOT__.entries` contains the package) | PASS |
| TH-B-04 | The Light brand values equal the verified legacy palette | PASS |
| TH-B-05 | The Dark brand values equal the verified legacy palette | PASS |
| TH-B-06 | DSH's own scheme state is unchanged (`data-ds-theme-source` stays `system`; the plugin never writes presenter attributes) | PASS |
| TH-B-07 | The chat UI still renders with the theme applied | PASS |
| TH-B-08 | Light → Dark switches the brand pair inside the same page (no reload) | PASS |
| TH-B-09 | Disabling the bundle restores DSH's native theme | PASS |
| TH-B-10 | Enabling the theme never replaced DSH's host-owned base palette or typography | PASS |
| TH-B-11 | Re-enabling the bundle applies the brand again | PASS |
| TH-B-12 | Uninstalling the package removes it from the profile | PASS |
| TH-B-13 | Uninstalling restores DSH's native theme | PASS |
| TH-B-14 | The native theme after uninstall equals the native theme after disable | PASS |

Machine-readable evidence, including expected/actual values for every check, is
[`host-verification.json`](./host-verification.json).

## Token samples (computed CSS custom properties on the live page)

Values are read with `getComputedStyle(document.body).getPropertyValue(...)`.

| Token | Theme Light | Theme Dark | Native Light (bundle disabled) | Native Dark (bundle disabled) |
| --- | --- | --- | --- | --- |
| `--dsw-alias-brand-primary` | `#087E72` | `#2FB39C` | `#0f1115` | `#f9fafb` |
| `--dsw-alias-brand-text` | `#0B7165` | `#7FD9C4` | `#0f1115` | `#f9fafb` |
| `--dsw-specific-bubble` | `#F0F6F4` | `#1F3A35` | `#edf3fe` | `#2c2c2e` |
| `--dsw-alias-label-primary-bluish` | `#0B7165` | `#7FD9C4` | `#0e3074` | `#f9fafb` |
| `--dsw-alias-bg-base` (host-owned) | `#fff` | `#151517` | `#fff` | `#151517` |
| `--dsw-alias-label-primary` (host-owned) | `#0f1115` | `#f9fafb` | `#0f1115` | `#f9fafb` |
| `--dsw-alias-border-l1` (host-owned) | `#0000000a` | `#ffffff0f` | `#0000000a` | `#ffffff0f` |
| `--dsh-content-font-size` | `14px` | `14px` | `14px` | `14px` |
| `--dsh-code-font-size` | `11px` | `11px` | `11px` | `11px` |

The brand rows change with the plugin; the host-owned rows are identical with
and without it. The Light/Dark brand values are exactly the values in the frozen
legacy fixture (`test/fixtures/legacy-standalone-tokens.json`).

## Screenshots

Real headless-Chrome captures of the isolated host:

| File | State |
| --- | --- |
| [`screenshots/01-enabled-light.png`](./screenshots/01-enabled-light.png) | Bundle enabled, DSH Light |
| [`screenshots/02-enabled-dark.png`](./screenshots/02-enabled-dark.png) | Bundle enabled, DSH Dark |
| [`screenshots/03-disabled-native-light.png`](./screenshots/03-disabled-native-light.png) | Bundle disabled, native Light |
| [`screenshots/04-uninstalled-native-light.png`](./screenshots/04-uninstalled-native-light.png) | Package uninstalled, native Light |

## What the run proves

- The plugin is independently installable, selectable, re-selectable and
  uninstallable in a plain DSH profile; it needs no VS Code, `ca-mode`,
  `dsh-for-vscode` or extension pack.
- The brand layer reaches the page through the official `ctx.theme.overrideTokens`
  API (the client module is present in the boot graph and the brand tokens change
  while DSH's presenter attributes do not).
- Light and Dark are the verified legacy palette, and switching DSH's own scheme
  switches the pair in the same document.
- DSH's base palette, typography and chat UI are unaffected.
- Disable and uninstall both return the native theme, and they agree with each
  other.

## NOT_RUN

- Managed (VS Code embedded) path, bridge protocol, nonce/origin checks, managed
  high-contrast application and font synchronization: **NOT_RUN**, out of scope
  for B (C-line).
- CI execution of the real-host script: **NOT_RUN** — the repository does not
  vendor a DSH installation as a dependency; the script is a local/Windows
  acceptance tool (`pnpm run test:theme-plugin-host`).
- Marketplace/publish/tag/merge: **NOT_RUN** (task boundary).
- Independent review / APPROVE: **NOT_RUN** (author is not the approver).

## Reproduce

```bash
pnpm install --frozen-lockfile
pnpm run check
pnpm run build:theme-plugin
pnpm run test:theme-plugin-host
```

`verify-host.mjs` requires `DSH_INSTALL_DIR` and `DSH_NODE_EXECUTABLE` (present
inside a DSH session) and a Chrome/Edge executable (`CHROME_PATH` optional). It
creates a temporary `DSH_HOME`, installs the local package, boots the real host,
drives it with headless Chrome, and removes the temporary profile unless
`--keep` is passed.

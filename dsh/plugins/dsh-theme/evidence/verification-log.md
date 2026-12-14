# Real DSH host verification log (B-line DSH Theme)

Every result below comes from a real command against a real DSH `0.2.2-rc.5`
host and a real Chromium page. Nothing is mocked and no result is copied from the
legacy repository. The machine-readable record is
[`host-verification.json`](./host-verification.json).

## Environment

| Item | Value |
| --- | --- |
| Host | DeepSeek Harness Desktop, `@deepseek-ai/dsh` `0.2.2-rc.5` (same release the legacy token mapping was verified against) |
| Host isolation | Temporary `DSH_HOME`; profile `web` initialized from the shipped template; the user's profile was not touched |
| Browser | Headless Google Chrome via the DevTools Protocol (screenshot + computed-style reads) |
| Node | `v24.18.0` |
| OS | Windows (`win32 x64`) |
| VS Code / `ca-mode` / `dsh-for-vscode` | **not installed and not required** |
| Plugin under test | `@skill-studio-next/dsh-theme` `0.1.0`, layer source `@skill-studio-next/dsh-theme` |
| Run window | 2026-12-14 16:32:29 – 16:33:30 (Asia/Shanghai) |

Absolute local paths (DSH installation directory, checkout path, account
directory) are removed from this file and from `host-verification.json`; see
[Public evidence redaction](#public-evidence-redaction).

## Commands

| Command | Exit code | When (Asia/Shanghai) | Result |
| --- | --- | --- | --- |
| `pnpm install --frozen-lockfile` | 0 | 2026-12-14 16:34 | Lockfile consistent; the plugin adds no dependency |
| `pnpm run check` | 0 | 2026-12-14 16:39:51 – 16:40:06 | Typecheck + 31 vitest tests (4 files) + Biome 41 files + `build:smoke` + A-line `check:theme` (19 tests) + `check:theme-plugin` + `check:theme-plugin-package` + `check:theme-plugin-evidence` |
| `pnpm run check:theme-plugin-package` | 0 | 2026-12-14 16:34 | The package's own `build` entry (`pnpm --filter @skill-studio-next/dsh-theme run build --check`) resolves and reports fresh artifacts |
| `pnpm run check:theme-plugin-evidence` | 0 | 2026-12-14 16:34 | Committed evidence has placeholders intact and no local paths or access tokens; the sanitizer's negative tests pass |
| `pnpm run test:theme-plugin-host` | 0 | 2026-12-14 16:32:29 – 16:33:30 | **14/14 real-host acceptance checks PASS** |
| `pnpm run check:governance` | 1 | 2026-12-14 16:35 | 59 pass / 1 fail / 3 skipped; the only failure is the Windows `EPERM` `symlinkSync` in `tests/governance/agent-entry.test.mjs:316`, a host-permission limitation unrelated to this change. Governance is report-only. |

## Acceptance checks (real host)

| ID | Check | Result |
| --- | --- | --- |
| TH-B-01 | The bundle installs independently into a fresh DSH profile (no VS Code, no ca-mode) | PASS |
| TH-B-02 | Installing the bundle selects it in the profile without hand-editing the loader | PASS |
| TH-B-03 | DSH serves the installed client module into the real page (`window.__DSH_BOOT__.entries` contains the package) | PASS |
| TH-B-04 | The Light brand values equal the verified legacy palette | PASS |
| TH-B-05 | The Dark brand values equal the verified legacy palette | PASS |
| TH-B-06 | DSH's own scheme state is unchanged (`data-ds-theme-source` stays `system`; the plugin never writes presenter attributes) | PASS |
| TH-B-07 | The chat UI still renders with the theme applied — composer, buttons and non-empty text only; **no message is sent and no Agent reply is received** | PASS |
| TH-B-08 | Light → Dark switches the brand pair inside the same page (no reload) | PASS |
| TH-B-09 | Disabling the bundle restores DSH's native theme | PASS |
| TH-B-10 | Enabling the theme never replaced DSH's host-owned base palette or typography | PASS |
| TH-B-11 | Re-enabling the bundle applies the brand again | PASS |
| TH-B-12 | Uninstalling the package removes it from the profile | PASS |
| TH-B-13 | Uninstalling restores DSH's native theme | PASS |
| TH-B-14 | The native theme after uninstall equals the native theme after disable | PASS |

Expected/actual values for every check are in
[`host-verification.json`](./host-verification.json).

## Screenshots

The run closes the first-run DSH dialogs through their real buttons before
sampling and before every screenshot: the one-time preview notice
(`预览版说明` / `Preview Notice`, via its `继续` / `Continue` button) and the
sign-in onboarding dialog (`开始使用` / `Get started`, via its `关闭` / `Close`
X button). It then explicitly selects the target scheme, waits until the
emulated `prefers-color-scheme`, the brand token and two consecutive samples are
stable, and re-checks that no dialog is visible before capturing. Each file's
recorded `scheme`, `mediaDark` and `brandPrimary` therefore match the rendered
picture in `host-verification.json`.

| File | State | Rendered evidence |
| --- | --- | --- |
| [`screenshots/01-enabled-light.png`](./screenshots/01-enabled-light.png) | Bundle enabled, DSH Light | `mediaDark=false`, background `rgb(255, 255, 255)`, brand-primary `#087E72` |
| [`screenshots/02-enabled-dark.png`](./screenshots/02-enabled-dark.png) | Bundle enabled, DSH Dark | `mediaDark=true`, background `rgb(21, 21, 23)`, brand-primary `#2FB39C` |
| [`screenshots/03-disabled-native-light.png`](./screenshots/03-disabled-native-light.png) | Bundle disabled, native Light | `mediaDark=false`, background `rgb(255, 255, 255)`, brand-primary `#0f1115` |
| [`screenshots/04-uninstalled-native-light.png`](./screenshots/04-uninstalled-native-light.png) | Package uninstalled, native Light | `mediaDark=false`, background `rgb(255, 255, 255)`, brand-primary `#0f1115` |

| File | SHA-256 | Bytes |
| --- | --- | --- |
| `01-enabled-light.png` | `261c2a53e00e3ae6f493dae132f8620c4010570ab2a4fb5cc1b09a5d617a9a84` | 39721 |
| `02-enabled-dark.png` | `23753e689d76627c24e2c366bb07f583d1eb804692940f6fc0e30375fecf7c2d` | 39319 |
| `03-disabled-native-light.png` | `97d2a23f09c6980cacc3102dd80f57505a8d0d494e31523c6490e9dd5d075e7f` | 39616 |
| `04-uninstalled-native-light.png` | `8c9f1da4310aa313517005db33fe4b781545d5c0744581831ecba7b6e276296c` | 39576 |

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

## What the run proves

- The plugin is independently installable, selectable, re-selectable and
  uninstallable in a plain DSH profile; it needs no VS Code, `ca-mode`,
  `dsh-for-vscode` or extension pack.
- The brand layer reaches the page through the official `ctx.theme.overrideTokens`
  API (the client module is present in the boot graph and the brand tokens change
  while DSH's presenter attributes do not).
- Light and Dark are the verified legacy palette, and switching DSH's own scheme
  switches the pair in the same document.
- DSH's base palette, typography and chat surface are unaffected.
- Disable and uninstall both return the native theme, and they agree with each
  other.
- The screenshots are unobstructed, explicitly Light or Dark, and agree with the
  token samples recorded next to them.

## Public evidence redaction

`scripts/theme-plugin/verify-host.mjs` redacts every evidence value before it
writes `host-verification.json`, then fails closed (`findLeaks`) if any local
path or access token is still present:

| Original value | Placeholder |
| --- | --- |
| DSH installation directory (the `@deepseek-ai/dsh` package inside the desktop app bundle) | `<DSH_INSTALL_DIR>` |
| Repository checkout path | `<CHECKOUT>` |
| Plugin directory | `<CHECKOUT>/dsh/plugins/dsh-theme` |
| Account directory / user name | `<USER_HOME>` / `<USER>` |
| One-time DSH web access token | `<REDACTED_TOKEN>` |

Real exit codes, the DSH version, the token samples, the expected/actual values
and the check results are preserved. `pnpm run check:theme-plugin-evidence`
audits the committed files without needing an installed DSH host and includes a
negative test that proves the audit fails on an unredacted path.

### Public-history residue (disclosed, not rewritten)

The public Git history still contains an earlier revision of
`host-verification.json` in commit `d6a7e7f57e71d1d0a8f7d980f4d8e517cdacdf5e`
with the machine's absolute DSH install path, checkout path and account
directory. This remediation sanitizes the working tree and every future write;
it does **not** rewrite Git history. Removing that residue from history needs an
Owner decision (history rewrite/force-push) and is explicitly out of scope here.

## NOT_RUN

- Real Agent conversation round trip (send a message and receive an Agent
  reply): **NOT_RUN** — TH-B-07 only asserts that the Chat UI renders; no
  credential/model round trip is part of this run.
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

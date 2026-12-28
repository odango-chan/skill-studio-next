# CA Mode Hero — official `conversation.hero.headline` evidence

> **Current-head gate (2026-12-26, later decision).** The client now requires
> both a stable DSH release at or above `0.4.0` (prereleases are ineligible) and
> the runtime-declared official `conversation.hero.headline` Slot. Therefore
> `0.4.0-alpha.1` no longer activates the custom Hero. The alpha.1 Webview runs
> below were recorded **before this gate** and remain historical compatibility
> evidence only; they are not acceptance for the current head. A real stable
> `0.4.0` build is not available, so current-head real-Webview acceptance is
> **NOT_RUN**. The same gate leaves the current `0.2.2` / `0.3.0` UI native.

Recorded 2026-12-26 on Windows. Product bundle:
`@skill-studio-next/ca-mode` 0.1.0 (worktree branch
`feat/ca-mode-rc5-hero-20261226`, base
`perf/dsh-startup-plugin-bootstrap-20261225`). Host: real VS Code Desktop
1.151.1, real `@deepseek-ai/dsh` **0.4.0-alpha.1** passed with
`SSN_DSH_LAUNCHER` (the extension still declares its supported series as
`0.2.2`; see “Deployment boundary” below).

## Upstream source evidence

Repository `deepseek-ai/deepseek-harness` (master at
`e018ed8b99…`, 2026-12-23):

- Commit **`8af1ae3c028acecac0f35b4dcd74133e486f3c09`**
  `feat(web): greet signed-in accounts on the blank home (#10275)`.
  Author date `2026-12-13T22:42:37-08:00`; commit date
  `2026-12-14T06:42:37Z`. It added
  `'conversation.hero.headline': { kind: 'hoc'; scope: 'root'; inline: true }`
  and wrapped the standalone hero headline in `EmptyHero.tsx`.
- `git tag --contains 8af1ae3c028acecac0f35b4dcd74133e486f3c09` returned only
  `dsh-v0.4.0-alpha.1`. The official release was created
  `2026-12-23T13:11:00Z`, published `2026-12-23T13:50:08Z`; the npm
  `0.4.0-alpha.1` packages were published `2026-12-23T14:38:31Z`.
- The slot is absent from `dsh-v0.3.0-alpha.1` through
  `dsh-v0.3.0-rc.5`, `dsh-v0.2.2-rc.5`, and the installed DSH Desktop
  runtime package (app exe file version `0.3.0.0`,
  `resources/app.asar/dsh/package.json` → `@deepseek-ai/dsh-desktop-runtime`
  `0.3.0-rc.4`, `@deepseek-ai/dsh-client-ui-conversation` `0.3.0-rc.4`).
- Official slot documentation: `docs/subsystems/slots.md`, and
  `packages/client/ui-conversation/README.md` in that tag: a root-scoped HOC
  Slot around the **standalone blank home's default headline text**; omitting
  `children` replaces that text; the preview badge still follows; an owner
  `headline` and embedded occurrences render outside the Slot.

## Implementation

- `dsh/plugins/ca-mode/src/client.ts` registers one HOC layer with
  `id: skill-studio-ca-mode-headline`, `order: -100`, in
  `conversation.hero.headline`. A lower order makes it outermost, so the
  shipped `account-greeting` layer cannot replace the CA title while CA mode
  is active.
- The layer returns the wrapped `children` unchanged whenever the current
  main-view Session is not the CA blank home. When active it renders the
  localized title and subtitle inside the Slot; the native preview badge,
  `conversation.header`, Workspace controls, Composer and Session shell are
  not touched.
- The plugin no longer registers `main.conversation`, never calls
  `conversation.content`, and no longer contributes the title through
  `conversation.input.dock`. The existing composer guide slot
  (`conversation.input.placeholder`) is unchanged.
- `pnpm exec vitest run dsh/plugins/ca-mode/test`: **105/105 PASS**.
  `pnpm run typecheck`: PASS. `pnpm run build:extension`: PASS.
  `pnpm run check:ca-mode-plugin`: PASS.

## Real VS Code Webview acceptance

All files below are the redacted evidence emitted by
`scripts/dsh-for-vscode/gui-chat-acceptance.mjs`; the script was extended
with opt-in deep probes (`SSN_GUI_CA_HERO_DEEP=1`). `GUI.10` (credential
redaction) passed in every run.

| Evidence file | Result | Coverage |
| --- | --- | --- |
| `vscode-full-en.json` | **17 PASS / 0 FAIL / 0 NOT_RUN** | Full existing real-VS-Code run: CA Hero (GUI.16), first message + real streaming reply (GUI.05/06, token `FD-C-01-C2-GUI-OK`, 3.1 s), tool call (GUI.08), A→B→C workspace switches (GUI.11/12), native-cwd MANUAL and restore (GUI.13/14), two independent windows (GUI.15) |
| `vscode-full-deep-session.json` | **14 PASS / 0 FAIL**; 6 later steps intentionally NOT_RUN | Adds GUI.17 preset/draft checks and GUI.18 New Session + Session switch, then stops (`SSN_GUI_CA_HERO_DEEP_ONLY=1`) before the later workspace checks |
| `vscode-hero-deep.json` | **10 PASS / 0 FAIL**; later message/workspace steps NOT_RUN (CA-only mode) | GUI.16, GUI.17 and GUI.19 in the real VS Code Webview |
| `vscode-hero-light.json` | **8 PASS / 0 FAIL** | `SSN_GUI_COLOR_THEME=Default Light Modern`: GUI.16 `themeSource=light`, body `rgb(255,255,255)`, headline `rgb(59,59,59)` |
| `vscode-hero-dark.json` | **8 PASS / 0 FAIL** | `SSN_GUI_COLOR_THEME=Default Dark Modern`: GUI.16 `themeSource=dark`, body `rgb(31,31,31)`, headline `rgb(204,204,204)` |

### What the deep probes proved

- **Official Slot only.** GUI.16: `headlineSlotCount=1`,
  `headlineSlotOwnedByCaMode=true`, home text
  `CA Mode\nFrom Intent to Execution`, preview badge `Preview`,
  `nativeHeadlineStillVisible=false`, `conversationHeaderPresent=true`,
  composer present. The real VS Code Webview DOM shows
  `[data-plugin="@skill-studio-next/ca-mode"][data-slot="conversation.hero.headline"]`.
- **Preset switch / no rebuild / draft.** GUI.17: switching the same blank
  Session to Standard shows the native DSH headline (`Into the Unknown` in this
  run; the signed-in account-greeting layer is allowed to show its own native
  text) with the preview badge; switching back shows the CA title. The
  `composer` and `conversation.header` DOM node identities are the same before
  and after, and the unsent draft `CA hero draft probe (not sent)` survives
  both switches.
- **New Session / Session switch.** GUI.18 (after a real message and reply):
  clicking New Session created a second blank Session showing the CA Hero;
  switching back to the original conversation removes the CA headline, keeps
  the native header/composer and the real reply history. (DSH 0.4 prunes an
  unstarted blank Session when switching away, so the test stops at the
  verified switch-back and does not rely on that blank row.)
- **Chinese.** GUI.19 switched DSH's own Language setting from English to
  中文 inside the real VS Code Webview: `document.lang=zh-CN`, headline
  `CA 模式\n从意图到执行`, badge `预览版`, header + composer present. It then
  switches back to English and verifies the English copy again.
- **Narrow.** The real Webview was 290 CSS px wide (`workbenchWidthBefore=1440`).
  With the English CA title: `innerWidth=290`, `scrollWidth=290`,
  headline right 172.66, badge right 241.45, composer right 263.60. No
  horizontal overflow; title, subtitle, preview badge, header and composer all
  fit at the real narrow width.

## Deployment boundary / not counted

- The extension tree still declares `SUPPORTED_DSH_SERIES = "0.2.2"` and
  `dsh-theme` still declares `VERIFIED_DSH_VERSION = "0.2.2-rc.5"`. This PR does
  **not** silently bump the supported series. The 0.4.0-alpha.1 results above
  were obtained by pinning `SSN_DSH_LAUNCHER` to the official 0.4.0-alpha.1
  CLI and were recorded before the current-head version gate. On the currently
  declared 0.2.2 series the version is ineligible and the Slot is also absent,
  so this bundle does not register its HOC layer and the shipped headline
  stays. The current gate also keeps prereleases such as 0.4.0-alpha.1 native;
  even on stable 0.4.0+ the Slot must actually be declared at runtime. There is
  no `main.conversation` fallback. A deliberate DSH-series upgrade and a new
  real stable-0.4.0 Webview/plugin-lifecycle acceptance remain required before
  this can be called the production Hero.
- A real VS Code display-language run (`SSN_GUI_VSCODE_LOCALE=zh-cn` plus a
  language pack) still reported `vscode.env.language=en`; it is **not** used as
  Chinese evidence. The Chinese evidence above comes from DSH's own Language
  setting in the real Webview.
- Plugin disable/enable/uninstall in the real VS Code Webview is **NOT_RUN** in
  this commit. A separate manual real-DSH 0.4 browser probe observed that
  disabling the bundle removes the CA title and restores the native headline
  while keeping the header/composer; re-enable and uninstall were not
  completed, so they are not claimed as PASS. PR #34 stays Draft.


## Addendum — DSH 0.4.0.RC1 minimum

The original report above records the earlier stable-only gate and its historical
acceptance status. Following the DSH `0.4.0.RC1` release, the active CA Mode
Hero gate is updated: the minimum is now **DSH 0.4.0.RC1 inclusive**. The client
accepts both `0.4.0.RC1` and SemVer `0.4.0-rc.1` spellings, as well as every
later prerelease or stable version by SemVer precedence. Versions below RC1
remain native. The independent runtime declaration check for the official
`conversation.hero.headline` Slot is retained; version alone never causes a
registration when the Slot is absent. Unit coverage includes RC0/alpha refusal,
RC1 acceptance, later RC acceptance, and stable releases. This addendum
supersedes the earlier stable-only rule above for the current PR head; the
historical results and timestamps are not rewritten.

# CA Mode Foundation — real-host evidence

Date: 2026-12-23

Branch: `feat/ca-mode-foundation-locale-20261223`

Base: `ff861fc580e7326f5389a34316dc36baea4afbab` (`main`, PR #18 merged)

Implementation commits:

- `3c08de6` feat(ca-mode): add CA foundation, locale sync and entry copy
- `5f39cf6` test(ca-mode): allow a focused CA home GUI probe

Environment:

- Windows 11 (win32-x64)
- VS Code 1.150.0 Desktop (Extension Development Host)
- DeepSeek Harness 0.3.0-rc.2 (real Web/Dashboard host)
- Node.js 24.18.0
- Screen evidence was captured through Chrome DevTools Protocol from the real
  VS Code workbench and from a standalone real DSH Web host; no mock HTML or
  static page was used for the screenshots.

## Scope delivered

- CA Mode plugin identity, install/load metadata, localized plugin title and
  description, icon and detail document.
- `ca` Agent Preset, selectable and the new-session default while the bundle is
  selected. It composes the DSH-native persona, filesystem, search, terminal,
  web, todo, ask-user, present and compaction tools.
- Managed locale channel on the existing loopback adapter:
  `vscode.env.language` → C LocaleSync → existing Local Bridge → DSH
  `ctx.locale.setLocale()` → B plugin. The B side acknowledges the observed
  locale. Standalone DSH has no bridge route and keeps its own locale.
- A single DSH locale namespace (`skillStudio.caMode`) with `zh` and `en`
  dictionaries. In a blank Session using CA preset it contributes the
  localized subtitle, tagline and composer guide through official Slots.
- Existing C3 workspace bridge and ThemeSync are reused unchanged in purpose;
  no extra port, daemon, Companion, restart or iframe rebuild was added.

## Upstream API findings (pinned DSH 0.3.0-rc.2)

Verified from the installed package and live client service:

- Client locale service provides `getLocale`, `setLocale`, `register`, `bind`,
  `addLanguage`, `subscribe` and `getSnapshot`.
- `conversation.hero.frame` is an HOC layer. The available hero slots are
  `conversation.hero.brand.mark`, `conversation.hero.workspace`,
  `conversation.hero.agentPreset` and `conversation.hero.options`.
- There is **no** official main-home headline Slot. The
  `conversation.content` Factory accepts `headline` only for an embedded
  occurrence; `ConversationMainPanel` does not expose it for the main home.
- User-declared Agent Preset metadata is typed as plain strings. The client
  display fold localizes only the shipped preset ids.

The implementation therefore uses only official routes. It does not patch DSH,
inject CSS/DOM or shadow the shipped `main` conversation panel.

Consequence:

- The CA Mode subtitle, tagline and guide are delivered in both languages.
- The native new-session headline (`Into the Unknown` / `探索未至之境`) is
  still present. **The requirement to replace that headline with
  `CA 模式` / `CA Mode` is not met in this pinned version.** This is the
  principal blocked acceptance item.
- The CA Agent preset displays `CA Mode` in both languages. Localized preset
  metadata is also blocked by the pinned Agent Preset schema.

## Automated checks

| Command | Result |
|---|---|
| `pnpm exec tsc --noEmit -p tsconfig.json` | PASS (exit 0) |
| `pnpm exec tsc --noEmit -p extensions/dsh-for-vscode/tsconfig.json` | PASS (exit 0) |
| `pnpm exec vitest run` | PASS — 49 files passed, 1 skipped; 701 passed, 5 skipped (706) |
| `pnpm run check:ca-mode-plugin` | PASS |
| `pnpm run build:extension` | PASS |
| Biome on all changed source files | PASS |

`pnpm run lint` at the repository root is blocked in this local environment by
pre-existing nested Biome root configurations under
`.agents/worktrees/*/biome.json`; changed files were checked separately. This
is a workspace-local condition, not a failure of the changed files.

## Real-host evidence

### Real VS Code 1.150.0 + managed DSH 0.3.0-rc.2

English Dark, full C2/C3 regression and CA probe:

```text
PASS  GUI.16 CA Mode entry contribution and managed locale follow are visible in the real VS Code host
      documentLang=en
      bridgeLocale=en
      bridgeVscodeLanguage=en
      preset=CA Mode
      hasCaHome=true
      headlineStillNative=true
C2 GUI chat acceptance: 17 passed, 0 failed, 0 blocked, 0 not run -> PASS
```

The underlying evidence has `worktree.dirty=false`. The real Agent completed
the chat request and the tool request in the same run, and C3 A→B→C,
MANUAL/Restore Follow and two-window isolation passed.

English Light, focused CA probe:

```text
PASS  GUI.16 CA Mode entry contribution and managed locale follow are visible in the real VS Code host
      documentLang=en / bridgeLocale=en / preset=CA Mode / hasCaHome=true
      headlineStillNative=true
C2 GUI chat acceptance: 8 passed, 0 failed, 0 blocked, 9 not run -> PARTIAL
```

The focused run intentionally marks the unrelated C2/C3 steps `NOT_RUN`.

Evidence files:

- `gui-en-dark.json` — full clean-worktree run, 17/17.
- `gui-en-light.json` — focused CA probe, 8 passed / 9 not run.
- `screenshots/ca-home-en-dark.png` — real VS Code Secondary Side Bar.
- `screenshots/ca-home-en-light.png` — real VS Code Secondary Side Bar.

### Real standalone DSH 0.3.0-rc.2

The same real DSH Web host was opened directly (no C adapter):

| Browser locale / DSH language | `<html lang>` | Preset | CA copy | Native headline |
|---|---|---|---|---|
| `zh-CN` | `zh-CN` | `CA Mode` | Chinese | `探索未至之境` (unchanged) |
| `en-US` | `en` | `CA Mode` | English | `Into the Unknown` (unchanged) |

This proves the B plugin follows DSH's native locale in standalone mode. It
also shows that the locale bridge is only required for the managed override;
the standalone page still runs the CA copy and preset.

### Normal DSH (no CA Mode bundle)

Plain `web` profile, no CA Mode bundle:

```text
htmlLang=zh-CN
preset=标准模式
ca-dock absent
native headline=探索未至之境
```

Evidence: `screenshots/plain-dsh-zh.png`.

### C3 Workspace and CA Agent (real DSH host)

`workspace-managed-acceptance.mjs` against real DSH 0.3.0-rc.2:

```text
C3 workspace acceptance: 16 passed, 0 failed, 2 not run
```

The two `NOT_RUN` items are the pre-existing `C3-09` headless two-window case
and `C3-12` unsupported-kind case; the GUI run covers two-window isolation.
Evidence: `dsh-0.3.0-workspace-and-ca-agent.json`.

## Acceptance matrix status

| ID | Status | Notes |
|---|---|---|
| CA-01 | PASS | Real DSH boot and real VS Code run loaded the bundle/preset. |
| CA-02 | PASS | Real CA Agent chat and tool call in the GUI run; real C3 Agent chat also passed. |
| CA-03 | **FAIL** | Chinese copy/guide show, but the required main headline is still `探索未至之境`; preset label is English `CA Mode`. |
| CA-04 | **FAIL** | English copy/guide show, but the required main headline is still `Into the Unknown`; preset label is not localized. |
| CA-05 | **NOT_RUN** | A Chinese VS Code display-language run was attempted with a language pack; the harness still reported `vscode.env.language=en`. No Chinese managed-host claim is made. |
| CA-06 | **FAIL** | Real English managed locale sync and CA copy passed; the required headline replacement did not. |
| CA-07 | NOT_RUN | A real VS Code display-language change with reload was not executed. |
| CA-08 | PASS | Standalone DSH followed its native locale for both Chinese and English. |
| CA-09 | NOT_RUN | English fallback is unit-tested for unsupported tags; no real host run. |
| CA-10 | PASS | Plain DSH profile kept the native home and standard preset; no CA dock. |
| CA-11 | PARTIAL | English Dark and English Light passed the CA probe. High-contrast and Chinese themes were not run. |
| CA-12 | NOT_RUN | Real narrow Secondary Side Bar screenshot exists, but there is no programmatic no-overflow/no-obscuring assertion. |
| CA-13 | PASS | C3 real-host run 16/0/2; GUI C3 regression passed. |
| CA-14 | NOT_RUN | A language change during a live Session with history preservation was not executed. |
| CA-15 | NOT_RUN | Real GUI disable/uninstall followed by native-home restoration was not executed. |
| CA-16 | PARTIAL | Real two-window workspace/instance isolation passed; per-window locale isolation was not executed. |

## Next upstream changes needed

1. Add an official main-home headline Slot (or pass `headline` to the main
   `conversation.content` occurrence) and render the localized CA title in the
   blank home.
2. Let a user-declared Agent Preset carry localized name/description data
   resolved by `ctx.locale`.

Until those exist, do not describe the full CA Mode homepage or localized
preset metadata as delivered.

## Review boundary

This evidence was produced by the implementing agent. It is not an independent
review or approval. Screenshot files are committed for human visual review;
the implementing model does not accept images, so it did not inspect their
rendered appearance. DOM facts, real-host command output and artifact files
are included for the independent reviewer.

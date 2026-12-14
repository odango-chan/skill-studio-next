# SKILL Studio Theme

A standalone, dependency-free VS Code color theme extension. It is the first
installable product of SKILL Studio Next and does not require DSH, a DSH
plugin, a language extension, or any other SKILL Studio extension.

## Included

- **SKILL Studio Light** (`uiTheme: vs`) — a light workbench and editor theme:
  activity bar, side bar, tabs, panels, status bar, inputs, buttons, lists,
  terminal palette, diff and git decoration colors.
- **Syntax highlighting** for YAML/Python/JSON/Markdown via `tokenColors`
  (comments, keywords, strings, numbers, functions, types, tags, punctuation,
  Markdown headings, quotes, links and lists).
- **Semantic highlighting** via `semanticHighlighting: true` and standard
  `semanticTokenColors` (`function`, `method`, `class`, `parameter`, `property`,
  `keyword`, `string`, `number`, `comment`, ...). SKILL-specific semantic token
  selectors are preserved from the legacy theme as passive rules: they only take
  effect if a language server emits them, and nothing in this extension depends
  on such a server.
- **Markdown Preview surface tokens** (`textLink.*`, `textBlockQuote.*`,
  `textCodeBlock.background`, `textPreformat.*`, `textSeparator.*`) so the native
  built-in Markdown Preview keeps readable links, quotes, tables and code blocks.
  No custom preview CSS and no renderer are shipped.

## Install / select / remove

```sh
code --install-extension skill-studio-theme-0.1.0.vsix
```

Then run **Preferences: Color Theme** and select **SKILL Studio Light**.
Uninstalling the extension from the Extensions view removes the theme; other
color themes continue to work normally. VS Code's own theme selection,
switching and removal mechanisms are used; this package adds no theme manager.

The extension has no `main`/`browser` entry point, no activation events, no
runtime dependencies and no network access. It is a declarative
`contributes.themes` package only.

## Scope

- Light theme only. No dark theme is declared because the legacy SKILL Studio
  theme shipped exactly one validated color theme; a second palette has not been
  designed or validated.
- No font family or font size changes.
- No CSS overrides of the workbench or of the Markdown Preview.
- No file icon theme, no DSH theme, no cross-host theme synchronization, and no
  shared theme runtime. Those are separate follow-up work.
- Code snippets and controls keep VS Code's native geometry; this theme only
  supplies colors.

## Provenance

The color contract is migrated from the validated legacy SKILL Studio VS Code
theme:

- Repository: `odango-chan/ca-skill-studio-demo`
- Commit: `9505e9f9` (last commit on the archived demo `main` at migration time)
- Path: `extensions/skill-studio-theme/themes/skill-studio-light-color-theme.json`

The legacy palette traces to the established light Procedure Designer tokens
(canvas `#F5F7FB`, text `#20314A`, accent `#0C8E7B`, blue `#317DC0`, border
`#E1E7EF`). The brand icon colors (`#0C8E7B`, `#087E72`, `#F0F6F4`, `#A7D8CD`)
were used as references only; they did not replace the validated theme tokens.

Every legacy workbench color, token-color rule and semantic token color is kept
verbatim. The only additions are seven native Markdown Preview/text tokens
derived from the legacy preview CSS fallbacks; they are listed in
`evidence/migration-matrix.md` and are marked `PENDING_VISUAL_CONFIRMATION`
until a human confirms them in a real VS Code window.

The legacy package also shipped a file icon theme, a Theia shell icon overlay
and a Markdown Preview stylesheet. Those are **not** migrated: the icon theme is
a separate contribution type and the Theia overlay/stylesheet are non-native or
custom-UI mechanisms outside this task's scope.

## Verification

```sh
pnpm run check:theme          # manifest, theme JSON, paths, provenance, negatives
pnpm run test:theme-package   # real VSIX packaging + archive content checks
pnpm run test:theme-host      # isolated install/list/uninstall + native theme loading
```

Evidence is recorded in [`evidence/`](evidence/):

- [`evidence/migration-matrix.md`](evidence/migration-matrix.md) — KEEP / ADAPT /
  REMOVE / DEFER matrix, legacy source commit and blob, behavior differences.
- [`evidence/verification-log.md`](evidence/verification-log.md) — real command
  results, TH-01 / TH-02 / TH-08 status, component exceptions and `NOT_RUN` items.
- [`evidence/screenshots/`](evidence/screenshots/) — screenshots from a real
  VS Code 1.150.0 window with an isolated profile and the VSIX installed. They
  are not mocks and not legacy screenshots.

Known pending visual confirmation:

- This VS Code 1.150.0 window does not render a bottom Status Bar (host layout
  behavior; `workbench.statusBar.visible` is true). Status Bar colors stay in the
  theme and are covered by static assertions, but no Status Bar screenshot exists.
- The seven adapted native Markdown Preview/text tokens are
  `PENDING_VISUAL_CONFIRMATION` until a human confirms the final rendering.


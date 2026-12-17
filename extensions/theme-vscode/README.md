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
- **Native Markdown Preview styling** through the official
  `markdown.previewStyles` contribution. The bundled static
  `styles/markdown-preview.css` uses active VS Code `--vscode-*` theme tokens
  for layout, accent-colored H1/H2 headings, links and quotes. Table headers
  use the native chat information notice tint: 6% of the active focus border
  color mixed into the chat/input background, falling back to editor background;
  high-contrast modes keep host/system contrast surfaces. Table columns adapt
  to their content using the same intrinsic sizing rule and readable minimum
  for every column, independent of position. Header and body share subgrid
  tracks, and wider tables scroll inside their own container.
- **Markdown Preview code syntax** — the built-in Renderer uses Highlight.js
  for fenced code blocks. The Preview stylesheet maps its `hljs-*` token roles
  to the active host's terminal ANSI and text semantic tokens. This is separate
  from editor TextMate/semantic highlighting. A small, explicit set of comment,
  punctuation and type foregrounds was deepened after real-host contrast findings;
  no token scopes or semantic selectors were added or removed.
  The built-in Renderer, copy controls and navigation remain unchanged.

## Install / select / remove

```sh
code --install-extension skill-studio-theme-0.1.7.vsix
```

Then run **Preferences: Color Theme** and select **SKILL Studio Light**.
Uninstalling the extension from the Extensions view removes the theme; other
color themes continue to work normally. VS Code's own theme selection,
switching and removal mechanisms are used; this package adds no theme manager.

The extension has no `main`/`browser` entry point, no activation events, no
runtime dependencies and no network access. It is declarative: it contributes
one native Color Theme and one static Markdown Preview stylesheet only.

## Scope

- Light theme only. No dark theme is declared because the legacy SKILL Studio
  theme shipped exactly one validated color theme; a second palette has not been
  designed or validated.
- No font family or global body font-size/line-height overrides. Inline code
  sizing remains relative to the user's configured Markdown Preview font size.
- No CSS overrides of the VS Code Workbench or Editor. Markdown Preview CSS is
  scoped to the built-in Preview webview through the official contribution point.
- No file icon theme, no DSH theme, no cross-host theme synchronization, and no
  shared theme runtime. Those are separate follow-up work.
- Workbench and Editor controls keep VS Code's native geometry. The Preview
  stylesheet changes only Markdown reading layout and presentation; code-copy
  controls, link navigation and editor/preview synchronization remain native.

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

All 134 legacy color keys and all 16 TextMate rules / 26 semantic selectors are retained. A narrowly scoped, evidence-backed override set adjusts 14 existing UI/terminal colors and three syntax foreground roles for Light readability; all other legacy values remain unchanged. The seven native Markdown Preview/text tokens remain, and eight explicit bright ANSI foreground tokens complete the terminal palette. The validator records these exact approved exceptions and rejects unlisted drift. The seven additions are listed in
`evidence/migration-matrix.md` and remain `PENDING_VISUAL_CONFIRMATION` until
real-host screenshots are reviewed.

The legacy package also shipped a file icon theme and a Theia shell icon overlay.
The icon theme remains deferred as a separate contribution type, and the Theia
overlay remains out of scope. The legacy Markdown Preview stylesheet is the
visual reference for the new native Preview CSS; it has been adapted to current
host tokens and the official VS Code contribution point.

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
  results, TH-01 / TH-02 / TH-08 / TH-10 status, component exceptions and `NOT_RUN` items.
- [`evidence/visual-audit-matrix.md`](evidence/visual-audit-matrix.md) — full Workbench,
  Editor, Markdown Preview, interaction-state and contrast-risk coverage matrix.
- [`evidence/screenshots/`](evidence/screenshots/) — screenshots from a real
  VS Code 1.150.0 window with an isolated profile and the VSIX installed. They
  are not mocks and not legacy screenshots.

Known pending visual confirmation (candidate 0.1.6; see the current visual audit matrix):

- This VS Code 1.150.0 window does not render a bottom Status Bar (host layout
  behavior; `workbench.statusBar.visible` is true). Status Bar colors stay in the
  theme and are covered by static assertions, but no Status Bar screenshot exists.
- The seven adapted native Markdown Preview/text tokens are consumed by the
  bundled stylesheet. The new accent-tinted table header and Highlight.js token
  mapping also require real-host screenshots across SKILL Studio Light, a
  built-in Dark theme and an available High Contrast theme (TH-10).



## 0.1.7 contrast remediation

Candidate 0.1.7 applies the measured Light-only contrast corrections recorded in
`evidence/contrast-remediation-0.1.7.md`. It does not introduce a Dark theme,
change the renderer, or alter B/C. Real-host screenshots for 0.1.7 are still
required; the 0.1.6 acceptance set remains the before-state baseline.

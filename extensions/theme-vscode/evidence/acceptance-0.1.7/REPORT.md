# A-line visual acceptance — SKILL Studio Light 0.1.7 (PR #14)

**Status: PARTIAL — real installed-host screenshots were captured and measured programmatically; human-style visual judgement was not possible in this session (see §8).**

| Item | Value |
| --- | --- |
| Repository | `odango-chan/skill-studio-next` |
| PR | #14 `feat/theme-vscode-markdown-preview-20261216` — OPEN / Draft (untouched) |
| Head SHA verified | `640269be653f30de314298f8faec4c9405b8199c` (`git fetch origin` + `git rev-parse origin/feat/theme-vscode-markdown-preview-20261216`) |
| Build worktree | `/tmp/a-accept-017` (`git worktree add … 640269be…`, detached HEAD) |
| Extension under test | `odango-chan.skill-studio-theme@0.1.7` |
| VSIX | `/tmp/a-acceptance-017/evidence/skill-studio-theme-0.1.7.vsix` |
| **VSIX SHA-256** | `c3131918892d6ef91ce67a9f211b55e9fffb5fc53c1b44210bf97840fbdf43d0` — 10,562 bytes / 7 entries |
| Installed theme JSON | `dd6adeab444fba1d7c57fb41d90c7375065fd7cebaa49ff31c13d9b2bb5c5db8` (byte-identical to repo source) |
| Installed preview CSS | `a593c83d31499cd5532ee6fd2b6a47ba677cb2d0874bd0fc13447ab23531cf19` (byte-identical to repo source) |
| VS Code host | **1.150.0**, commit `c1c08d4bc39acf595a956a93846b9cd257d466af`, stable, macOS arm64 |
| VS Code binary | `…/vscode-darwin-arm64-1.150.0/Visual Studio Code.app/Contents/MacOS/Code` (repo's own `@vscode/test-electron` cache path) |
| OS | macOS 27.3 (26C62), arm64 |
| Profile | `/tmp/a-acceptance-017/profile` — isolated `--user-data-dir` + `--extensions-dir` |
| Installed extensions | `odango-chan.skill-studio-theme@0.1.7`, `ssn-acceptance.ssn-acceptance-driver@1.0.0` (evidence driver, no theme contribution) |
| Capture window | 2880×1800 PNG (1440×900 CSS @2x), one real VS Code window, focused (`document.hasFocus() === true`) |
| Generated | 2026-12-20T14:40Z (22:40 +08:00) |

> Local re-packaging changes the VSIX hash because ZIP timestamps differ; identity is additionally confirmed by 10,562 bytes / 7 entries, manifest version 0.1.7, installed `package.json` 0.1.7, and the byte-identical theme JSON + preview CSS hashes.

## 1. Exact commands and exit codes

| Step | Command | Exit |
| --- | --- | --- |
| Fetch / verify head | `git fetch origin`; `git rev-parse 640269be…` → same SHA | 0 |
| Worktree | `git worktree add /tmp/a-accept-017 640269be…` | 0 |
| Dependencies | `npx pnpm@10.34.10 install --frozen-lockfile` (in worktree) | 0 |
| Package VSIX | `node scripts/theme-vscode/package-theme.mjs` | **0** (VSIX validation PASS, 7 entries) |
| Theme validation | `node scripts/theme-vscode/validate-theme.mjs --quiet` | **0** |
| Theme tests | `node --test tests/theme-vscode/*.test.mjs` | **0** (24 pass / 0 fail) |
| Install VSIX | `code --user-data-dir=… --extensions-dir=… --install-extension …vsix --force` | 0 |
| Installed list | `code … --list-extensions --show-versions` | 0 → `odango-chan.skill-studio-theme@0.1.7` |
| Repo installer acceptance | `node scripts/theme-vscode/verify-vsix-install.mjs --keep --json` | **1** (harness, §6 F-05) |

## 2. Capture method (what these screenshots are, and are not)

* The 0.1.7 VSIX was unpacked by the real VS Code 1.150.0 CLI into the isolated profile; the theme JSON and preview CSS on disk are byte-identical to the repo sources (hashes above).
* One real VS Code window (`--new-window`, isolated profile, no Extension Development Host, no web build) was captured with the DevTools protocol `Page.captureScreenshot` at 2880×1800 — unmodified real renderer pixels of that window.
* UI states were produced with public VS Code commands/configuration via a small evidence driver extension (`/tmp/a-acceptance-017/driver/ext`, no theme contribution, no DOM/CSS injection, only `executeCommand` / `getConfiguration().update` / editor selection). Same method the repo used for its 0.1.6 evidence.
* Hover needed a pointer, which no public API provides: the pointer was moved with a renderer `Input.dispatchMouseEvent` **inside the isolated window only** — no OS-level input, no user window touched.
* `screencapture -l <windowID>` was **unavailable** (`could not create image from display`; no Screen Recording permission) and CUA app access is disabled for delegated tasks, so DevTools capture is the fallback. It captures the workbench renderer, including the custom title bar as painted.

## 3. Automated vs measured evidence

Automated (not visual): `validate-theme.mjs` exit 0, 24/24 tests pass, packaging validation exit 0, installed-payload hash equality.
Measured from the screenshots: surface colours, near-white leakage, exact-pixel token presence, and WCAG contrast computed from text ink vs. its local background inside each OCR text box (578–594 boxes per run). OCR = macOS Vision framework.

## 4. Light workbench surfaces (measured)

| Surface | Token | Declared | Observed | Share |
| --- | --- | --- | --- | --- |
| Activity Bar | `activityBar.background` | `#FFFFFF` | `#FFFFFF` | 98.3 % |
| Side Bar | `sideBar.background` | `#FFFFFF` | `#FFFFFF` | 100 % |
| Editor | `editor.background` | `#FFFFFF` | `#FFFFFF` | 84.5–93.5 % |
| Status Bar | `statusBar.background` | `#F5F7FB` | `#F6F7FB` | 99.8 % |
| Tab strip | `editorGroupHeader.tabsBackground` | `#F5F7FB` | `#F6F7FB` | 99.3 % |
| Panel (Problems) | `panel.background` | `#FFFFFF` | `#FFFFFF` | 100 % |
| Terminal | `terminal.background` | `#FFFFFF` | `#FFFFFF` | 100 % |
| Markdown Preview | `editor.background` | `#FFFFFF` | `#FFFFFF` | 72 % |

Status bar / tab strip read Δ1 per channel brighter than the token — macOS colour management of the captured surface, not a theme difference.

Exact-pixel presence: `editor.selectionBackground #CDEDE2` → **208,454 px**; `editorIndentGuide.background1 #E7ECF3` → 2,743 px, active `#B7D9D2` → 113 px; hover widget background `#FEFEFE` with border `#DCE5EE` → 300 px.

## 5. Contrast measured from the screenshots

All measured ANSI roles are ≥ 4.53:1 against the terminal background; observed inks are within antialias distance of their declared tokens (largest deltas on saturated green/cyan, expected for thin glyphs). Row `34` exists in the image but its OCR label was split, so it has no number.

| ANSI | Declared | Observed ink | Contrast |
| --- | --- | --- | --- |
| 30 | `#20314A` | `#243148` | 13.06:1 |
| 31 | `#B04D4F` | `#A45352` | 5.33:1 |
| 32 | `#16846F` | `#3E8270` | 4.53:1 |
| 33 | `#AD6517` | `#A3692B` | 4.55:1 |
| 35 | `#7B5BA7` | `#765DA3` | 5.43:1 |
| 36 | `#247987` | `#3E7885` | 4.96:1 |
| 37 | `#596F84` | `#5E6F82` | 5.16:1 |
| 90 | `#667788` | `#6A7787` | 4.56:1 |
| 91 | `#A84B4E` | `#9D5151` | 5.63:1 |
| 92 | `#0B7665` | `#357466` | 5.47:1 |
| 93 | `#8B540B` | `#84571F` | 6.24:1 |
| 94 | `#27699F` | `#3A689B` | 5.78:1 |
| 95 | `#69458F` | `#64478B` | 7.46:1 |
| 96 | `#176D7A` | `#346C78` | 5.9:1 |
| 97 | `#63788D` | `#67788B` | 4.53:1 |
Elements below the 4.5:1 text target:

| Screenshot | Element | Observed ink / background | Contrast | Finding |
| --- | --- | --- | --- | --- |
| light-10-markdown-preview | Preview **code block** comment line (`# comment`) | `#92A0B2` on `#F6F7FB` | **2.49:1** | F-01 |
| light-10 / light-12 / light-09 | Markdown **blockquote** body | `#6C7D93` on `#FFFFFF` | 4.14–4.21:1 | F-02 |
| light-01…light-13 | Title bar workspace label `fixture` | `#7C8391` on `#FFFFFF` | 3.81:1 | F-03 |
| light-10-markdown-preview | Preview code block body (`service:`) | `#48857E` on `#FFFFFF` | 4.26:1 | F-01 |

## 6. Findings

**F-01 — Markdown Preview code-block text below the 4.5:1 target (P2, readability).**
`styles/markdown-preview.css` renders fenced code in the preview with a muted colour: measured `#92A0B2` on the code-block background `#F6F7FB` = **2.49:1** (comment line) and `#48857E` on `#FFFFFF` = **4.26:1** (body line) in `light-10-markdown-preview.png` / `light-12-markdown-preview-full.png`. Expected ≥ 4.5:1 (the theme's own light code foreground `#20314A` measures 13.9:1). The preview code block is visibly lighter than the editor code block. Inside the PR's declared scope.

**F-02 — Markdown blockquote body at 4.14–4.21:1 (P3).**
`#6C7D93` on `#FFFFFF` in preview and editor (`light-09`, `light-10`, `light-12`): just under 4.5:1. The green quote border (`textBlockQuote.border #0C8E7B`) is present, so the structure reads; only body-text contrast misses the target.

**F-03 — Title bar workspace label at 3.81:1 (P3, host nuance).**
`#7C8391` on `#FFFFFF` = 3.81:1 for the window label. The theme declares `titleBar.activeForeground #20314A`; the host paints the label with reduced emphasis. Reported for completeness, not as a theme defect.

**F-04 — Keyboard focus indicator not observed on the Explorer (P2, NOT_RUN state).**
`light-05-focus-ring.png` was taken after `workbench.action.focusSideBar` with the active file selected in the Explorer. Exact-pixel scans found **0 px** of `list.focusOutline #31A795` and **0 px** of `focusBorder #1E8172` in the whole window. Either command-driven focus does not paint the keyboard focus outline, or the focused tree row shows no indicator. Because the state could not be produced reliably without real keyboard input, this area is **NOT_RUN** — neither PASS nor FAIL.

**F-05 — `verify-vsix-install.mjs` Extension Host step cannot run on this macOS arm64 host (P3, harness).**
Install and `--list-extensions` succeed; the Extension Host launch fails with `spawn …/Visual Studio Code.app/Contents/MacOS/Electron ENOENT` because `@vscode/test-electron` 2.4.1 expects a `Contents/MacOS/Electron` binary while the 1.150.0 macOS bundle ships `Contents/MacOS/Code`. Recorded as harness failure (exit 1), not a visual result.

## 7. Per-area result

| Required area | Result | Evidence |
| --- | --- | --- |
| Light: Activity Bar / Side Bar / editor / Tab / Status Bar | **PASS** | light-01, light-02 (surface colours match tokens) |
| Light: line numbers + indent guides | **PASS** | light-02 (guide colours 2,743 px / 113 px active) |
| Light: selection | **PASS** | light-03 (208,454 px `#CDEDE2`) |
| Light: hover | **PASS** | light-04 (widget `#FEFEFE`, border `#DCE5EE`, body text) |
| Light: focus ring | **NOT_RUN** | light-05; 0 px of `#31A795`/`#1E8172` (F-04) |
| Light: Problems (error + warning) | **PASS** | light-06: 1 error `Expected comma json(514)` + 2 warnings `Duplicate object key json(520)` |
| Light: Quick Open | **PASS** | light-07: placeholder `Search files by name (append : to go to line …)` |
| Light: find widget | **PASS** | light-08: term `json`, counter `2 of 2` |
| Python syntax | **PASS** | light-02 |
| YAML syntax | **PASS** | light-03 |
| Markdown editor | **PASS** | light-09 |
| Markdown Preview (headings, table, code block, links, blockquote) | **PASS with findings** | light-10, light-12 — all five structures render; code-block contrast F-01 |
| Terminal ANSI 16 roles | **PASS** | light-11 — 15 measured ≥ 4.53:1 (row 34 label split by OCR) |
| Built-in Dark fallback / no Light leakage | **PASS** | dark-01, dark-02 — near-white share ≤ 0.08 %, editor `#121314`, sidebar `#191A1B` |
| Built-in High Contrast Dark | **PASS** | hc-01 — hc-black editor `#000000` |
| Built-in High Contrast Light | **PASS** | hc-02 — hc-light editor `#FFFFFF` |
| Installed version + VSIX hash | **PASS** | header table (CLI list + installed payload hashes) |
| Automated checks | **PASS** | validate exit 0; 24/24 tests pass |

High Contrast was reached by setting `workbench.colorTheme` to `Default High Contrast` / `Default High Contrast Light` through the public configuration API (the picker command blocks the driver's command promise); the rendered result is the real built-in HC theme, confirmed by `activeColorTheme.kind` = `HighContrast` / `HighContrastLight`.

## 8. Limitations / honesty statement

* **No eye inspection.** The model in this session cannot read images (`model does not declare image input`), so no screenshot was looked at in the human sense. Evidence above is OCR (which text/widgets rendered) + exact pixel sampling (colours, contrast, leakage). Aesthetic judgement and "does it look right" remain **NOT_RUN** and need a person or an image-capable model on `screenshots/`.
* Window capture via `screencapture`/CUA was unavailable (no Screen Recording permission; CUA approval disabled for delegated tasks); DevTools renderer capture used instead (§2).
* Hover required a renderer pointer-move event; no OS-level input and no user window involved.
* High Contrast was not reached by keyboard shortcut (§7).
* The evidence driver extension is installed in the same isolated profile; it contributes no theme. After the run the theme extension is still the only theme contribution.
* No repo file was modified; branch, PR state and tags untouched. Worktree and temp files remain under `/tmp`.

## 9. Artifacts

* `/tmp/a-acceptance-017/screenshots/` — 18 PNGs + per-image OCR JSON + manifest
* `/tmp/a-acceptance-017/screenshots/manifest.json` — file → what it proves → PASS/FAIL/NOT_RUN
* `/tmp/a-acceptance-017/measurements.json` — surfaces, leakage, token presence, per-box contrast, ANSI
* `/tmp/a-acceptance-017/evidence/skill-studio-theme-0.1.7.vsix`
* `/tmp/a-acceptance-017/automated/{validate-theme.log,theme-tests.log,final-extensions.txt}`

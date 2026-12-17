# VS Code Theme · Full Visual Audit Matrix

Date: 2026-12-17  
Repository: `odango-chan/skill-studio-next`  
PR: [#14](https://github.com/odango-chan/skill-studio-next/pull/14)  
Audit head: `b7d1a7a03c376d9bbb7b13f6e045ecb135603cd2`  
Candidate: `odango-chan.skill-studio-theme@0.1.6`

## Status semantics

- `PASS (static)`: source/config/test assertions exist; not a visual acceptance.
- `PASS (host smoke)`: the current CI ran the real VS Code Extension Host/install lifecycle.
- `PARTIAL`: some implementation or historical screenshot exists, but current-version visual evidence is incomplete.
- `NOT_RUN`: no current, relevant visual evidence has been collected.
- `NEEDS_REVIEW`: static screening indicates a possible readability/accessibility issue requiring real-host review.

## A. Workbench and editor surfaces

| Area / state | Current evidence | Status | Required follow-up |
| --- | --- | --- | --- |
| Activity Bar / Side Bar | Theme JSON + migration assertions; legacy screenshot coverage is partial | PARTIAL | Capture current 0.1.6 Light with active/inactive icons and selected row |
| Explorer / Lists | Theme JSON contains list/side bar tokens | PARTIAL | Check hover, focus, selected, inactive and nested rows |
| Editor background / caret / selection | YAML/Python historical Host screenshots; theme JSON | PARTIAL | Re-capture current Light; inspect selection, find match, current line and multi-cursor |
| Editor Tabs | Active/inactive tab tokens exist | NEEDS_REVIEW | Inspect active, inactive, dirty, preview and tab hover states |
| Breadcrumb | Token exists; static contrast pair is 2.95:1 against editor background | NEEDS_REVIEW | Inspect real foreground/background and small-text readability |
| Status Bar | Tokens and static assertions exist; CI host layout did not render a bottom Status Bar | PARTIAL | Use a VS Code window with visible Status Bar and capture it |
| Quick Open / Command Palette | Not covered by current screenshot set | NOT_RUN | Inspect input, placeholder, match highlights, active row and description |
| Settings / Dropdown / Quick Pick | Not covered by current screenshot set | NOT_RUN | Inspect field labels, values, hover, focus, disabled and validation states |
| Hover / Editor Widget | Color tokens exist; no comprehensive current screenshots | PARTIAL | Inspect hover cards, parameter hints, completion docs and focus outline |
| Notifications / Progress / Buttons | Theme token families exist; current visual set incomplete | PARTIAL | Inspect info/warning/error notification and button hierarchy |

## B. Language and editor semantics

| Area | Current evidence | Status | Required follow-up |
| --- | --- | --- | --- |
| YAML | Historical Light screenshot; 16 TextMate rules retained | PARTIAL | Re-capture current Light with keys, scalar values, booleans, strings, comments, anchors |
| Python | Historical Light screenshot; TextMate + 26 semantic selectors retained | PARTIAL | Re-capture decorators, imports, types, functions, parameters, properties, strings, comments |
| JSON | Rules and fixture exist; current visual screenshot absent | NOT_RUN | Check keys, strings, numbers, booleans, null, punctuation |
| Markdown in editor | Theme rules retained; Preview is a separate renderer path | PARTIAL | Inspect headings, emphasis, links, quote, list, inline code and invalid syntax |
| Semantic highlighting | Static theme selectors and host rule count exist | PARTIAL | Compare representative semantic token scopes against TextMate fallback |
| Terminal ANSI | ANSI tokens exist; no current Terminal screenshot | NOT_RUN | Inspect all 16 ANSI roles on dark/light terminal surfaces |
| Diff / Git decorations | Added/deleted/modified token families exist | NOT_RUN | Inspect inline and side-by-side diff, minimap, SCM resource states |

## C. Native Markdown Preview (PR #14)

| Area / state | Current evidence | Status | Required follow-up |
| --- | --- | --- | --- |
| H1/H2 accent, H3 marker, H4-H6 hierarchy | User-confirmed prior visual baseline; CSS regression tests | PARTIAL | Reconfirm in current 0.1.6 Light |
| Body / font family / font size / line height | CSS avoids overriding global body font settings | PASS (static) | Test user Preview font settings in real Host |
| Links / hover / keyboard focus | CSS maps host link/focus tokens; native renderer retained | PARTIAL | Click link, keyboard focus, hover and return navigation |
| Blockquotes | CSS consumes quote surface/border tokens | PARTIAL | Inspect Light, built-in Dark and High Contrast |
| Inline code / fenced code | Highlight.js roles map to host ANSI/text/Git tokens; YAML/Python fixtures exist | PARTIAL | Inspect all token roles in Light/Dark/High Contrast |
| Tables / header tint | 0.1.6 CSS uses focusBorder 6% mixed with Chat/input surface | PARTIAL | Compare directly with native Chat information notice |
| Table widths / shared tracks | 0.1.5 owner confirmed width acceptable; CSS Grid + Subgrid retained in 0.1.6 | PARTIAL | Recheck 2/3/4/8 columns and content-driven sizing |
| GFM alignment / escaped pipes | Fixture and static selectors exist | PARTIAL | Verify actual left/center/right alignment and escaped pipe |
| Wide table local scroll | Chromium reproduction and static assertions exist | PARTIAL | Confirm scroll stays inside table in actual Preview |
| Long document / page overflow | Chromium reproduction reports no body overflow at narrow viewport | PARTIAL | Check narrow Preview and long tables in actual Host |
| User `markdown.styles` override | Contribution ordering documented; no current user-override evidence | NOT_RUN | Add a user stylesheet and prove it overrides extension CSS |
| Copy code / navigation / editor-preview sync | Native renderer is retained; current smoke opens Preview | PARTIAL | Exercise copy, link navigation and source/preview synchronization |

## D. Interaction and accessibility states

| State | Current evidence | Status | Required follow-up |
| --- | --- | --- | --- |
| Hover | Partial token coverage only | NOT_RUN | Inspect list, tab, link, button and table row hover |
| Focus-visible | Focus tokens exist; Find Widget historical screenshot | PARTIAL | Keyboard traverse all key controls and confirm visible focus |
| Selected / active | Editor and list tokens exist | PARTIAL | Compare selection contrast and active-row hierarchy |
| Disabled | `disabledForeground` exists; selected static pairing 2.67:1 | NEEDS_REVIEW | Confirm disabled semantics are still distinguishable without looking enabled |
| Error / warning / info | Problems historical screenshot; current token pairs screened | PARTIAL | Inspect text and icon use at actual sizes |
| Forced colors / High Contrast | CSS contains forced-colors fallback and host HC selector | PASS (static) | Actual High Contrast window screenshot and focus inspection |
| Reduced / narrow viewport | Chromium layout reproduction only | PARTIAL | Actual Preview window at narrow width |

## E. Contrast screening

The following ratios are computed from the current theme JSON using the paired foreground/background tokens. They are a triage aid, not a complete WCAG audit: actual component surfaces, font size/weight, opacity, icon usage and non-text semantics can change the applicable criterion.

| Foreground token | Background token | Ratio | Triage |
| --- | --- | ---: | --- |
| `editorLineNumber.foreground` | `editor.background` | 2.37:1 | NEEDS_REVIEW |
| `tab.inactiveForeground` | `tab.inactiveBackground` | 2.85:1 | NEEDS_REVIEW |
| `breadcrumb.foreground` | `editor.background` | 2.95:1 | NEEDS_REVIEW |
| `disabledForeground` | `input.background` | 2.67:1 | NEEDS_REVIEW; disabled text has separate applicability |
| `descriptionForeground` | `editorWidget.background` | 4.17:1 | NEEDS_REVIEW |
| `errorForeground` | `editor.background` | 4.10:1 | NEEDS_REVIEW for normal-sized text |
| `editorInfo.foreground` | `editor.background` | 4.35:1 | NEEDS_REVIEW for normal-sized text |
| `focusBorder` | `editor.background` | 2.96:1 | NEEDS_REVIEW for non-text focus indication |
| `textLink.foreground` | `editor.background` | 4.96:1 | Meets 4.5:1 text reference |
| `statusBar.foreground` | `statusBar.background` | 8.24:1 | Meets 4.5:1 text reference |

Do not globally recolor tokens solely to satisfy these preliminary ratios. First verify the real component pairing and intended semantic role. Preserve the 134 inherited legacy Workbench colors unless a specific visible issue is reproduced and a minimal change is approved by evidence.

## F. Evidence baseline and completion gates

- Current candidate: 0.1.6; current VSIX 10110 bytes; CSS 11924 bytes.
- Windows VS Code 1.150.0 CI Host install/theme switch/uninstall: PASS.
- Windows and Ubuntu CI: PASS; 23 theme tests: PASS.
- Existing screenshots are historical evidence; they do not prove all 0.1.6 visual states.
- No current 0.1.6 screenshot set covers Light + built-in Dark + High Contrast + user Markdown overrides.
- TH-02 remains PARTIAL. TH-10 remains PARTIAL.
- A Dark is not shipped. Markdown Preview adapting to another host theme does not create an A Dark product.
- No changes to B DSH Theme or C integration are included in this audit.

Completion requires: current-version real-host screenshots, user font/stylesheet override checks, actual GFM/copy/link interaction checks, Status Bar capture where available, and disposition of each NEEDS_REVIEW contrast item. Until then, retain PARTIAL/NOT_RUN rather than promoting the theme to visual PASS.

## G. 0.1.7 remediation delta (implementation candidate; not yet host-verified)

The tables above are the 0.1.6 before-state findings. They are intentionally retained as historical evidence. Candidate 0.1.7 changes the exact token values listed in `evidence/migration-matrix.md` and `evidence/contrast-remediation-0.1.7.md`.

- 0.1.7 target contrast calculations are guarded by `tests/theme-vscode/theme.test.mjs`.
- No 0.1.7 real-host screenshots exist yet. Re-capture the changed Workbench text, Activity Bar, focus, Python/JSON syntax and Terminal ANSI 16-colour grid before promoting any item to visual PASS.
- Bright ANSI no longer relies on host fallback; actual rendered Bright ANSI colors still require a real VS Code 1.151.0 Terminal screenshot.
- F-05 is addressed in source by adding explicit Bright ANSI roles. F-01 through F-04 and F-06 are implementation candidates pending host revalidation. F-07 remains unchanged as an intentional High Contrast host-surface exception.
- TH-02 / TH-10 remain PARTIAL. Owner acceptance remains NOT_RUN.


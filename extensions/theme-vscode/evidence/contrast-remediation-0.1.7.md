# SKILL Studio Light · 0.1.7 Contrast Remediation

Date: 2026-12-17  
Repository: `odango-chan/skill-studio-next`  
PR: #14 (OPEN / Draft)  
Before-state: 0.1.6, evidence commit `2f8846eceeda27898eee1abe5cb28505b60520a2`  
Candidate: 0.1.7  
Status: implementation candidate; real-host re-capture NOT_RUN

## Scope and decisions

This patch addresses measured 0.1.6 Light findings F-01–F-04 and F-06, and removes the F-05 Bright ANSI host fallback. It does not alter the Markdown Preview renderer/CSS, B DSH Theme, C integration, or the intentional High Contrast F-07 host-surface exception.

The 0.1.6 acceptance screenshots are preserved as immutable before-state evidence. The new 0.1.7 values are not declared visually accepted until DSH re-installs the 0.1.7 VSIX and re-captures the affected real-host scenes.

## Exact token changes

### Existing UI / terminal tokens

| Token | 0.1.6 | 0.1.7 candidate | Measured role |
| --- | --- | --- | --- |
| `descriptionForeground` | `#697E97` | `#596F84` | ordinary small UI text |
| `activityBar.inactiveForeground` | `#8FA0B4` | `#667788` | non-text icon |
| `focusBorder` | `#31A795` | `#1E8172` | focus boundary |
| `editorLineNumber.foreground` | `#9AAABD` | `#596F84` | ordinary text |
| `tab.inactiveForeground` | `#8296A8` | `#596F84` | ordinary text |
| `input.placeholderForeground` | `#9BAABC` | `#596F84` | ordinary text |
| `sideBarSectionHeader.foreground` | `#697E97` | `#596F84` | ordinary text |
| `panelTitle.inactiveForeground` | `#8296A8` | `#596F84` | ordinary text |
| `breadcrumb.foreground` | `#8798AB` | `#596F84` | ordinary text |
| `textLink.activeForeground` | `#317DC0` | `#286CA8` | ordinary link text |
| `terminal.ansiRed` | `#C65D5D` | `#B04D4F` | ANSI text |
| `terminal.ansiBlue` | `#317DC0` | `#286CA8` | ANSI text |
| `terminal.ansiCyan` | `#278A98` | `#247987` | ANSI text |
| `terminal.ansiWhite` | `#F5F7FB` | `#596F84` | ANSI text |

### Added Bright ANSI roles

| Token | 0.1.7 candidate | Contrast on `#FFFFFF` |
| --- | --- | ---: |
| `terminal.ansiBrightBlack` | `#667788` | 4.61:1 |
| `terminal.ansiBrightRed` | `#A84B4E` | 5.55:1 |
| `terminal.ansiBrightGreen` | `#0B7665` | 5.54:1 |
| `terminal.ansiBrightYellow` | `#8B540B` | 6.23:1 |
| `terminal.ansiBrightBlue` | `#27699F` | 5.82:1 |
| `terminal.ansiBrightMagenta` | `#69458F` | 7.37:1 |
| `terminal.ansiBrightCyan` | `#176D7A` | 5.99:1 |
| `terminal.ansiBrightWhite` | `#63788D` | 4.56:1 |

### Syntax foregrounds

| Role | 0.1.6 | 0.1.7 candidate | Contrast on `#FFFFFF` |
| --- | --- | --- | ---: |
| TextMate / Semantic comment | `#8FA0B4` | `#596F84` | 5.21:1 |
| TextMate punctuation | `#75889D` | `#5D7287` | 4.97:1 |
| TextMate / Semantic type family | `#317DC0` | `#27699F` | 5.82:1 |

No token scopes, semantic selectors, syntax-rule ordering or token metadata are added/removed. Existing 134 legacy color keys remain present. Thirteen of those legacy values have explicit approved overrides; the already-adapted `textLink.activeForeground` is tracked separately. The validator allows only those exact overrides and the eight documented Bright ANSI additions; all other legacy color drift remains an error.

## Candidate contrast calculations

| Measured role | Background | Candidate foreground | Ratio | Target |
| --- | --- | --- | ---: | ---: |
| Line number | `#FFFFFF` | `#596F84` | 5.21:1 | 4.5:1 |
| Inactive Tab | `#F5F7FB` | `#596F84` | 4.86:1 | 4.5:1 |
| Breadcrumb | `#FCFDFF` | `#596F84` | 5.12:1 | 4.5:1 |
| Description / placeholder | `#FFFFFF` | `#596F84` | 5.21:1 | 4.5:1 |
| Side Bar section header | `#FBFCFE` | `#596F84` | 5.07:1 | 4.5:1 |
| Panel title inactive | `#FFFFFF` | `#596F84` | 5.21:1 | 4.5:1 |
| Activity Bar inactive icon | `#FFFFFF` | `#667788` | 4.61:1 | 3:1 |
| Focus border | `#FFFFFF` | `#1E8172` | 4.73:1 | 3:1 |
| Link hover | `#FFFFFF` | `#286CA8` | 5.53:1 | 4.5:1 |
| Comment | `#FFFFFF` | `#596F84` | 5.21:1 | 4.5:1 |
| Punctuation | `#FFFFFF` | `#5D7287` | 4.97:1 | 4.5:1 |
| Type | `#FFFFFF` | `#27699F` | 5.82:1 | 4.5:1 |

All 16 normal + Bright ANSI foregrounds are statically guarded at >=4.5:1 against the Light terminal background. Ratios are calculated from declared colors and measured 0.1.6 surfaces; they are not screenshots and do not establish host rendering acceptance.

## Regression / verification

- Theme color count: 141 → 149 (seven existing Preview/text additions + eight Bright ANSI additions).
- Legacy color keys: 134 retained; 13 legacy values overridden plus one pre-existing adapted Preview/link value.
- TextMate rules: 16 retained; three existing foreground values updated.
- Semantic selectors: 26 retained; five existing foreground values updated.
- Version: 0.1.7.
- Automated checks added for exact override maps and role-specific contrast thresholds.
- Required after CI: package the 0.1.7 VSIX, install it into a clean VS Code 1.151.0 Profile, re-capture affected Workbench / Editor / Terminal scenes, and verify the visual roles remain distinct and readable.
- Required manual review: inspect bright ANSI hue/brightness distinction and confirm the muted Workbench hierarchy remains balanced.

## Explicit non-changes

- No new Dark Theme product.
- No changes to Markdown Preview CSS.
- No changes to disabledForeground, errorForeground, editorInfo.foreground or warning colors.
- No changes to B / DSH Theme or C / dsh-for-vscode.
- No changes to F-07 High Contrast table header.
- No merge, Ready conversion, tag, release or publication.

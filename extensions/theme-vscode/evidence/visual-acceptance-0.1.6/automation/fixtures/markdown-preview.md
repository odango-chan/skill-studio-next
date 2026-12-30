# SKILL Studio Light Markdown Preview Acceptance

This document is a deterministic, real-host visual acceptance fixture for the
SKILL Studio Theme 0.1.6 Markdown Preview stylesheet. It is rendered by VS
Code's built-in Markdown extension and contributes no scripts or external
resources of its own.

The paragraph also exercises inline **bold text**, *italic text*,
~~strikethrough text~~, `inline code`, and a [link to the table section](#table-alignment-and-escaped-pipes).
An [external documentation link](https://code.visualstudio.com/api/extension-guides/markdown-extension)
is present for hover and navigation checks.

## Heading level 2

### Heading level 3

#### Heading level 4

##### Heading level 5

###### Heading level 6

Heading levels 1 and 2 must use the same green accent. Level 3 carries the
focus-border marker, while levels 4 through 6 keep the editor foreground and
remain distinguishable by size and weight.

## Blockquotes and lists

> A blockquote uses the theme's quote surface and border. The text must remain
> readable in SKILL Studio Light, built-in Dark, and Dark High Contrast.

Unordered list:

- first item with `inline code`
- second item with a [local anchor](#link-target)
  - nested item one
  - nested item two
- third item with **bold** and *italic*

Ordered list:

1. first ordered item
2. second ordered item
3. third ordered item with `A | B`

## Code blocks

### Python

```python
from dataclasses import dataclass


@dataclass(frozen=True)
class ThemeCheck:
    name: str
    expected: str
    blocking: bool = False


CHECKS = [
    ThemeCheck("editor.background", "#FFFFFF"),
    ThemeCheck("editorCursor.foreground", "#087E72", blocking=True),
    ThemeCheck("editor.selectionBackground", "#CDEDE2"),
]


def describe(check: ThemeCheck) -> str:
    """Return a short verdict for the visual acceptance fixture."""
    verdict = "PASS" if check.expected.startswith("#") else "UNKNOWN"
    return f"{check.name}: {verdict} ({check.expected})"
```

### YAML

```yaml
# Highlighting sample: comment, keys, strings, booleans, numbers and lists.
procedure: skill-studio-light-visual-acceptance
version: 1
enabled: true
retries: 3
threshold: 0.75
tags:
  - theme
  - vscode
  - "standalone"
phases:
  precondition:
    - name: profile_is_clean
      expect: "no other theme extension installed"
  operation:
    - name: open_markdown_preview
      shortcut: "Ctrl+K V"
  postcondition:
    - name: verdict
      value: PENDING_VISUAL_CONFIRMATION
```

## Table alignment and escaped pipes

| Left aligned | Center aligned | Right aligned |
| :--- | :---: | ---: |
| Precondition | contract | 1 |
| Operation | procedure | 20 |
| Observation | evidence | 300 |
| Postcondition | verdict | 4000 |
| Escaped pipe | `A \| B` | 50000 |
| Escaped literal | A \| B | 50000 |

## Content-driven column widths

| Status | Language / framework | Notes |
| :---: | :--- | :--- |
| Yes | Go `net/http` with `golang.org/x/net/http2/h2c` | A short status value must stay compact while the long framework cell takes the extra width. |
| Yes | Python `hypercorn` with Quart and FastAPI | Another explanatory note that is deliberately longer than the status cell. |
| No | Python `uvicorn` and FastAPI defaults | Only HTTP/1.1 is supported unless TLS and HTTP/2 are configured. |
| Yes | Nginx and Envoy | Explicit h2c must be enabled. |

## Wide table and long content

| Field | Purpose | Example value | Notes |
| --- | --- | --- | --- |
| schemaReference | Demonstrates a long identifier and a naturally wide column | `urn:skill-studio:schemas:procedure:2026:revision:00000000000000000001` | This cell intentionally contains enough text to exercise wrapping without forcing the whole Preview page to scroll horizontally. |
| operationDescription | Verifies the second column can contain explanatory prose | A deterministic operation with preconditions, an explicit action, and an observable postcondition | Wide tables should scroll horizontally inside the table only. |
| evidenceReference | Checks that links and inline code coexist inside table cells | [VS Code Markdown extension guide](https://code.visualstudio.com/api/extension-guides/markdown-extension) | The table should continue to grow vertically as rows are added. |
| semanticFamily | Exercises a long unbroken token | `theme.markdown.preview.table.header.color.mix.agentsChatInput.background.00000000000000000001` | Long unbroken tokens must wrap without pushing the page wider than the window. |

## Eight-column table

| Field | Type | Scope | Status | Owner | Source | Updated | Notes |
| --- | --- | --- | --- | --- | --- | --- | --- |
| schema | ProtoBuf | NAS | Active | Codec | Registry | Today | Long tables scroll inside their own frame. |
| procedure | YAML | Application | Active | Platform | Fixture | Today | Short values stay in their own columns. |
| observation | Markdown | Evidence | Review | Quality | Screenshot | Today | Alignment is checked against the header row. |
| postcondition | JSON | Acceptance | Planned | Owner | Manual | Tomorrow | The last cell intentionally contains extra prose to test wrapping. |

## Long paragraph and overflow checks

This paragraph contains a deliberately long unbroken identifier:
`skill-studio-theme-markdown-preview-visual-acceptance-0-1-6-column-width-and-overflow-fixture-00000000000000000000000000000001`.
The identifier must wrap inside the content column without creating a
horizontal scrollbar on the whole Preview page. The next paragraph contains a
long natural-language sentence to force multiple wrapped lines in a normal
wide viewport:

The built-in Markdown renderer remains responsible for parsing, syntax
highlighting, code-copy actions, link navigation, and editor-preview
synchronization; the theme extension contributes only a static stylesheet that
consumes active host theme variables, so every color, border, focus ring, and
surface must follow the currently active theme rather than a hard-coded
palette. User font settings and user `markdown.styles` contributions must
continue to be respected.

## Repetition for long-document scrolling

### Repetition block 1

The quick brown fox jumps over the lazy dog while the visual acceptance
operator records heading hierarchy, body rhythm, table alignment, code colors,
and focus visibility. This block exists to make the document long enough to
scroll while preserving the native renderer.

### Repetition block 2

The quick brown fox jumps over the lazy dog while the visual acceptance
operator records heading hierarchy, body rhythm, table alignment, code colors,
and focus visibility. This block exists to make the document long enough to
scroll while preserving the native renderer.

### Repetition block 3

The quick brown fox jumps over the lazy dog while the visual acceptance
operator records heading hierarchy, body rhythm, table alignment, code colors,
and focus visibility. This block exists to make the document long enough to
scroll while preserving the native renderer.

### Repetition block 4

The quick brown fox jumps over the lazy dog while the visual acceptance
operator records heading hierarchy, body rhythm, table alignment, code colors,
and focus visibility. This block exists to make the document long enough to
scroll while preserving the native renderer.

### Repetition block 5

The quick brown fox jumps over the lazy dog while the visual acceptance
operator records heading hierarchy, body rhythm, table alignment, code colors,
and focus visibility. This block exists to make the document long enough to
scroll while preserving the native renderer.

### Repetition block 6

The quick brown fox jumps over the lazy dog while the visual acceptance
operator records heading hierarchy, body rhythm, table alignment, code colors,
and focus visibility. This block exists to make the document long enough to
scroll while preserving the native renderer.

### Repetition block 7

The quick brown fox jumps over the lazy dog while the visual acceptance
operator records heading hierarchy, body rhythm, table alignment, code colors,
and focus visibility. This block exists to make the document long enough to
scroll while preserving the native renderer.

### Repetition block 8

The quick brown fox jumps over the lazy dog while the visual acceptance
operator records heading hierarchy, body rhythm, table alignment, code colors,
and focus visibility. This block exists to make the document long enough to
scroll while preserving the native renderer.

## Link target

This is the target section for the local anchor link at the top of the
document. Reaching this section demonstrates native Preview link navigation.

## Final checks

- H1 through H6 hierarchy is visible.
- Table headers and body cells share column tracks.
- Escaped pipes render as literal pipe characters.
- Python and YAML code blocks use coordinated token colors.
- Code-copy and link-navigation remain native VS Code behavior.
- Long documents scroll without making the whole page overflow.

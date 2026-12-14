# SKILL Studio Light · Visual Check

This native VS Code Markdown Preview is rendered by the built-in Markdown
extension. The color theme only supplies VS Code tokens: no preview CSS, no
custom renderer and no extra extension are installed.

## Workbench surface

- **Light surfaces** keep the validated canvas `#F5F7FB`, accent `#0C8E7B`
  and text `#20314A`.
- Inline code such as `SKILL.md` uses the editor foreground and preview
  `textCodeBlock` / `textPreformat` tokens.
- Links use the native `textLink.foreground` token.

> A blockquote should stay readable and keep the green accent border from
> `textBlockQuote.border`.

| Phase | Check | Expected token |
| --- | --- | --- |
| Precondition | contract | `textPreformat` |
| Operation | procedure | `textCodeBlock` |
| Observation | evidence | `textLink` |
| Postcondition | verdict | `textLink.activeForeground` |

```yaml
id: skill-studio-light-visual-check
phases:
  - precondition: check_workspace
  - operation: open_theme_preview
  - observation: read_table_and_quote
  - postcondition: confirm_verdict
```

1. Open the theme picker with `Ctrl+K Ctrl+T`.
2. Select **SKILL Studio Light**.
3. Confirm the editor, side bar, status bar and this Preview stay readable.

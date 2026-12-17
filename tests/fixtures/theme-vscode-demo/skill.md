# SKILL Studio Light · Markdown Preview Check

This preview is rendered by VS Code's built-in Markdown Renderer. The A theme
extension contributes a static stylesheet through `markdown.previewStyles`.
It follows the active host theme tokens and leaves the renderer, navigation,
copy controls and the user's Markdown font settings alone.

## Workbench surface

- **Light surfaces** keep the validated canvas, accent and text from the existing
  SKILL Studio Light Color Theme JSON.
- Inline code such as `SKILL.md` uses the native editor font and the theme's
  `textPreformat` / `textCodeBlock` tokens.
- [Links keep the native navigation behavior](https://code.visualstudio.com/).

> A blockquote should use the theme's existing quote surface and border tokens,
> while remaining readable when the active host theme changes.

## GFM alignment and escaped pipes

| Left aligned | Center aligned | Right aligned |
| :--- | :---: | ---: |
| Precondition | contract | 1 |
| Operation | procedure | 20 |
| Observation | evidence | 300 |
| Postcondition | verdict | 4000 |
| Escaped pipe | `A \| B` | 50000 |

## Two-column glossary layout

| Term | Explanation |
| --- | --- |
| NAS | 5G non-access stratum signalling between UE and AMF |
| EPD | Extended protocol discriminator |
| SHT | Security header type |
| payload_id | Correlates a request and its PTI |

## Compact middle column (reported h2c layout)

This is a visual regression fixture, not a protocol support reference.

| **语言/框架** | **是否支持 h2c** | **备注** |
| --- | --- | --- |
| Go `net/http` + `golang.org/x/net/http2/h2c` | ✅ | 推荐，最简单 |
| Python `hypercorn`（Quart/FastAPI） | ✅ | 注意不要用 uvicorn 默认 |
| Python `h2`（底层库） | ✅ | 可控但需自己写循环 |
| Node `http2.createServer` | ✅ | 明文 h2c 可用 |
| Python `uvicorn` / `FastAPI` 默认 | ❌ | 只支持 HTTP/1.1（或 TLS 下 h2） |
| Nginx / Envoy | ✅ | 需显式开启 h2c |

## Status in first column

| 状态 | 语言/框架 | 备注 |
| --- | --- | --- |
| ✅ | Go `net/http` + `golang.org/x/net/http2/h2c` | 推荐，最简单 |
| ❌ | Python `uvicorn` / `FastAPI` 默认 | 只支持 HTTP/1.1（或 TLS 下 h2） |

## Wide table and long content

| Field | Purpose | Example value | Notes |
| --- | --- | --- | --- |
| schemaReference | Demonstrates a long identifier and a naturally wide column | `urn:skill-studio:schemas:procedure:2026:revision:00000000000000000001` | This cell intentionally contains enough text to exercise wrapping without forcing the whole Preview page to scroll horizontally. |
| operationDescription | Verifies the second column can contain explanatory prose | A deterministic operation with preconditions, an explicit action and an observable postcondition | Wide tables should scroll horizontally inside the table only. |
| evidenceReference | Checks that links and inline code coexist inside table cells | [VS Code Markdown extension guide](https://code.visualstudio.com/api/extension-guides/markdown-extension) | The table should continue to grow vertically as rows are added. |

## Eight-column local-scroll layout

| Field | Type | Scope | Status | Owner | Source | Updated | Notes |
| --- | --- | --- | --- | --- | --- | --- | --- |
| schema | ProtoBuf | NAS | Active | Codec | Registry | Today | Long tables scroll inside their own frame. |

## Code and lists

```yaml
id: skill-studio-light-visual-check
phases:
  - precondition: check_workspace
  - operation: open_theme_preview
  - observation: read_table_and_quote
  - postcondition: confirm_verdict
```

```python
from dataclasses import dataclass

# Highlighting sample: comment, keyword, type, function, string and number.
@dataclass
class Session:
    state: str = "active"
    retry_limit: int = 3

def is_ready(session: Session) -> bool:
    return session.state == "active" and session.retry_limit > 0
```

1. Open the theme picker with `Ctrl+K Ctrl+T`.
2. Select **SKILL Studio Light**.
3. Confirm the editor, links, tables, code and this Preview remain readable.

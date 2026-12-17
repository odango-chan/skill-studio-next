# 缺陷与观察

本文件只记录本轮真实宿主证据发现的问题；没有实施整改。严重度按本轮的
验收影响约定：

- **P0**：崩溃、数据丢失、阻断性功能失效。
- **P1**：在必需场景中造成明显不可读或不可操作。
- **P2**：可测量的视觉 / 对比度缺口，通常仍可辨认；建议在视觉验收前处理。
- **P3**：边缘观察、覆盖缺口或轻微不一致。

## P0

无。

## P1

### F-01 Terminal ANSI white 在 Light 终端背景上实际不可见

- **实际表现**：真实 Terminal 截图中 `ANSI 37 White` 与 `ANSI 97 Bright White`
  的色块在白色终端背景上几乎消失；`ANSI 37` / `ANSI 97` 标签仍可见。
  主题定义 `terminal.ansiWhite = #F5F7FB`，终端背景为 `#FFFFFF`，静态对比度
  约 **1.07:1**；Bright White 由宿主回退，未由主题定义。
- **复现步骤**：打开集成 Terminal，运行
  `powershell -NoProfile -ExecutionPolicy Bypass -File .\ansi.ps1`，观察
  `ANSI 37` / `ANSI 97` 行。
- **截图**：[`screenshots/light/terminal-ansi-16.png`](screenshots/light/terminal-ansi-16.png)、
  [`screenshots/light/terminal-selection.png`](screenshots/light/terminal-selection.png)。
- **预期**：16 个 ANSI 前背景角色在主题声明的终端背景上均应可辨；如果 Bright
  角色不随主题提供，也应明确其宿主回退行为并保证可读。
- **影响范围**：Light 主题的终端输出；使用 ANSI white / bright white 文本的
  CLI、脚本和测试输出。
- **建议整改方向**：把 `terminal.ansiWhite` 调整到与白色终端背景有足够对比的
  值；评估是否需要显式定义 8 个 bright ANSI token，或在设计结论中明确回退策略。

## P2

### F-02 多个普通 UI 文本角色低于 4.5:1

| 项目 | 前景 / 背景 | 对比度 | 证据 |
| --- | --- | ---: | --- |
| 行号 | `editorLineNumber.foreground` / `editor.background` | 2.37:1 | [`editor-yaml-selection.png`](screenshots/light/editor-yaml-selection.png) |
| 非活动 Tab 文本 | `tab.inactiveForeground` / `tab.inactiveBackground` | 2.85:1 | [`tab-inactive-hover.png`](screenshots/light/tab-inactive-hover.png) |
| Breadcrumb | `breadcrumb.foreground` / `breadcrumb.background` | 2.90:1 | [`breadcrumb-hover.png`](screenshots/light/breadcrumb-hover.png) |
| Description | `descriptionForeground` / `editor.background` | 4.17:1 | [`settings-ui.png`](screenshots/light/settings-ui.png) |
| 输入占位符 | `input.placeholderForeground` / `input.background` | 2.37:1 | [`quick-open.png`](screenshots/light/quick-open.png) |
| 侧栏 section header | `sideBarSectionHeader.foreground` / `sideBarSectionHeader.background` | 4.07:1 | [`workbench-explorer-tabs-statusbar.png`](screenshots/light/workbench-explorer-tabs-statusbar.png) |
| 非活动面板标题 | `panelTitle.inactiveForeground` / `panel.background` | 3.05:1 | [`problems-error-warning.png`](screenshots/light/problems-error-warning.png) |

- **实际表现**：真实截图中上述文本可辨认，但明显浅于正文；非活动 Tab 与
  Breadcrumb 在浅色背景上尤其弱。它们是普通字号文本，不是大文本或纯图标。
- **复现步骤**：打开多个 Tab；在 Explorer 中查看 breadcrumb；打开设置搜索的
  description；打开 Quick Open；在问题面板查看非活动标签。
- **预期**：普通文本按 4.5:1（WCAG AA）复核；如设计上不适用，需要明确记录
  用途和例外依据。
- **影响范围**：Light 主题的常见 Workbench 文本；低视力用户和强光环境。
- **建议整改方向**：仅针对已确认的实际配对加深前景或调整表面；不要为了
  “补对比度”而批量改写 141 项颜色。修正后重跑本目录的
  [`contrast-ratios.py`](automation/contrast-ratios.py) 与真实截图。

### F-03 非文本图标与焦点指示接近或低于 3:1

| 项目 | 前景 / 背景 | 对比度 | 角色 |
| --- | --- | ---: | --- |
| Activity Bar 非活动图标 | `activityBar.inactiveForeground` / `activityBar.background` | 2.67:1 | 图标（非文本） |
| 焦点边框 | `focusBorder` / `editor.background` | 2.96:1 | 非文本焦点指示 |

- **实际表现**：Activity Bar 非活动图标可见但较浅；键盘焦点环在真实截图中可见，
  但比值比 3:1 非文本阈值低 0.04。
- **复现步骤**：查看 Activity Bar；在 Explorer 行、Settings 控件或 Preview 链接上
  用键盘聚焦，观察焦点环。
- **截图**：[`activitybar-hover.png`](screenshots/light/activitybar-hover.png)、
  [`focus-explorer-row.png`](screenshots/light/focus-explorer-row.png)、
  [`markdown-preview/light/link-focus-visible.png`](markdown-preview/light/link-focus-visible.png)。
- **预期**：非文本图标 / 焦点指示 ≥ 3:1；焦点环在浅色表面和选中行上都清晰。
- **影响范围**：低视力用户的键盘操作和图标识别。
- **建议整改方向**：确认实际背景后增加 `focusBorder` / 非活动图标对比度；
  不建议把所有 Token 一起加深，避免破坏活动状态层次。

### F-04 编辑器语法角色中的 comment / punctuation / type 对比度不足

- **实际表现**：Python / JSON 真实编辑器中，comment（2.67:1）、punctuation
  （3.64:1）、type（4.35:1）低于普通代码文本的 4.5:1 参考；string、number、
  keyword、function、parameter 的角色对比度更高（4.60 / 4.52 / 5.39 / 5.53 /
  5.21:1）。代码角色之间仍可区分。
- **复现步骤**：打开 [`automation/fixtures/acceptance.py`](automation/fixtures/acceptance.py)
  与 `acceptance.json`，查看注释、括号标点和类型名。
- **截图**：[`editor-python-semantic.png`](screenshots/light/editor-python-semantic.png)、
  [`editor-json.png`](screenshots/light/editor-json.png)。
- **预期**：代码文本在 Light 背景上至少有可设计论证的对比度；如果注释 / 标点
  作为次要信息有意弱化，需要记录例外。
- **影响范围**：Python / YAML / JSON / Markdown 编辑器的语法可读性，尤其是长时
  间阅读和低视力用户。
- **建议整改方向**：优先处理 comment；标点和 type 可结合使用频率和设计意图
  决定是否调整。不要改动 TextMate / Semantic Token 结构，只评估值。

## P3

### F-05 主题只定义 8 个 ANSI foreground token，bright 8 角色由宿主回退

- **实际表现**：主题 JSON 的 Terminal ANSI 只包含 `ansiBlack`–`ansiWhite`；
  `ansiBright*` 未定义。真实截图中的 bright 8 角色来自 VS Code 宿主默认值，
  因此不保证与 SKILL Studio 的颜色体系一致；本轮亮色在 Light 下可见，
  但 Bright White 与 ANSI White 一样在白色背景上消失。
- **证据**：[`screenshots/light/terminal-ansi-16.png`](screenshots/light/terminal-ansi-16.png)、
  [`terminal-selection.png`](screenshots/light/terminal-selection.png)。
- **影响范围**：使用 bright ANSI 的 Terminal 输出、主题一致性。
- **建议整改方向**：如希望 16 色完整属于主题，补充 bright ANSI 角色；若保持
  宿主回退，在设计结论中明确记录。

### F-06 链接 hover 色与部分 token 在“作为普通文本”时低于 4.5:1

- `textLink.activeForeground` 在白色背景上为 4.35:1，作为普通链接文本的 hover
  状态略低于 4.5:1；`errorForeground` 4.10:1、`editorInfo.foreground` 4.35:1
  若被用作普通文本也不足，但在本轮实际界面中主要用于错误 / 信息图标，
  作为非文本角色满足 3:1。
- **证据**：`contrast-ratios.json`、[`markdown-preview/light/link-hover.png`](markdown-preview/light/link-hover.png)、
  [`notifications-info-warning-error.png`](screenshots/light/notifications-info-warning-error.png)、
  [`problems-error-warning.png`](screenshots/light/problems-error-warning.png)。
- **建议**：核实这些 token 的所有实际使用位置；若只用于图标 / 边界，保留
  非文本判断；若存在正文用途，按文本处理。

### F-07 High Contrast 表头与原生 Chat 信息框背景不完全一致（P3）

- **实际表现**：Default High Contrast 下 Preview 表头背景取样为
  `#000000`（CSS 的 `.vscode-high-contrast` 分支使用 `editor.background`），
  原生 Chat setup / information notice 背景取样为 `#0E0801`；最大通道差
  14/255。Light 下完全一致（`#F3FAF9`），Dark 下相差 1 个 RGB 单位。
- **原因**：0.1.6 的 High Contrast 规则有意使用宿主对比表面，而不是沿用
  Light / Dark 的 Chat input 混色规则。
- **影响范围**：High Contrast 下表头与 Chat 信息框的微小色差；不影响文本
  可读性或表头列宽。不是 SKILL Studio Light 的失败。
- **建议**：如果 Owner 要求 HC 也逐值对齐 Chat info，需要明确采用哪个宿主
  表面；否则在设计中保留并解释该高对比例外。

## 本轮已验证通过（不是缺陷）

- **表头颜色对齐原生 Chat 信息框**：Light 中表头与 Chat setup / information
  notice 取样背景均为 `#F3FAF9`；Dark 中表头 `(33,37,40)` 与 Chat info
  `(33,38,41)` 仅差 1 个像素级单位，视觉一致；High Contrast 的表头
  `#000000` 与 Chat info `#0E0801` 有轻微差异，见 F-07。详见
  [`markdown-preview/light/table-alignment.png`](markdown-preview/light/table-alignment.png)、
  [`screenshots/light/chat-info-disabled-send.png`](screenshots/light/chat-info-disabled-send.png)。
- **表头与正文共享列宽**：UIA 逐行比较 3/4/8 列表格，表头与正文单元格的 X 与
  width 一致；详见 `measurements.json` 的 `table*-alignment`。
- **内容自适应列宽**：三列表格在 1875×1125 下为约 106 / 431 / 575 px 物理宽度，
  短状态列明显小于长说明列。
- **宽表格局部滚动**：1200×900 窄窗口中 8 列表格容器宽约 689px，而可访问
  单元格向右延伸到约 1305px；表格只在自己的容器内横向溢出。详见
  `measurements.json` 的 `narrow-eight-column-table`。
- **用户 Preview 字体**：把 `markdown.preview.fontFamily` 设为 Consolas、
  `fontSize` 设为 20 后，H1 边界高度从 60 变为 147（UIA）；截图可见字体与
  行高变化，扩展 CSS 未覆盖用户设置。
- **用户 `markdown.styles`**：用户样式将 H1 变为红色、H2 变为蓝色、
  blockquote 变为浅黄色；截图确认用户样式在扩展贡献之后生效。
- **代码复制**：点击原生 `Copy code block` 后剪贴板包含完整 Python fenced code；
  `measurements.json.code-copy-clipboard = true`。
- **链接导航**：点击内部 anchor 后 Preview 滚动到表格区域；
  `measurements.json.link-navigation = true`。
- **Status Bar**：1875×1125 物理分辨率截图中可见；旧证据未显示状态栏属于
  历史 / 捕获条件，不应作为当前 0.1.6 结论。
- **Dark / High Contrast 宿主适配**：内置 Dark 2026 与 Default High Contrast
  下 Preview CSS 使用宿主变量；H1/H2、表格、代码和用户样式测试均有真实截图。
  这两种环境不是 SKILL Studio Dark 交付。
- **无其他主题插件干扰**：`environment.json.otherThemeExtensions` 为空。

## 不属于产品缺陷的对照观察

- **预览页 Ctrl+End 后的大段空白**：在关闭主题扩展的对照运行中同样出现，
  因此按 VS Code 宿主的 Preview 滚动行为记录，不归因于本主题 CSS。
- **Python 解释器提示**：早期环境中的 “invalid Python interpreter” 通知来自
  隔离 Profile 的 Python 扩展状态；选择有效解释器后消失，最终证据中不再出现。
  它不是主题缺陷。
- **Dark / High Contrast 的重复截图哈希**：`validation-report.json` 记录的
  5 条重复内容分别为 Dark / HC 的 Status Bar hover、Dark / HC 的括号匹配，
  以及 HC 的链接 hover。它们是宿主主题没有产生额外像素变化，不是缺失截图；
  对应状态仍保留在真实截图中。 
- **旧证据中的 Status Bar 缺失**：本轮在 DPI-aware 物理像素捕获下可见，
  详见 [`environment.md`](environment.md)；旧截图仍保留为历史，不删除。

## 待办

- Owner / 独立复核者确认 F-01、F-02、F-03、F-04 的处置优先级；本轮未整改。
- 确认是否需要补充 Bright ANSI、OS `forced-colors`、Light High Contrast。
- 由 Owner 做最终用户验收；本轮不宣称用户验收通过。

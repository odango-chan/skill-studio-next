# 交互状态报告

本轮在真实 VS Code 窗口中通过公开命令、设置、鼠标和键盘输入采集了交互
状态。所有截图均来自 0.1.6 的真实宿主；状态与截图对应关系见
[`screenshot-manifest.json`](screenshot-manifest.json)。本报告只覆盖本轮实际
执行的代表性状态，不等同于对每个可聚焦控件的穷尽键盘遍历。

## Hover

| 对象 | 真实操作 | 证据 | 观察 |
| --- | --- | --- | --- |
| Activity Bar 非活动图标 | 鼠标悬停 Search 图标 | [`screenshots/light/activitybar-hover.png`](screenshots/light/activitybar-hover.png) | Light 下出现 hover 反馈；图标与背景关系可辨 |
| Explorer 文件 | 鼠标悬停 `README.md` 行 | [`screenshots/light/explorer-file-hover.png`](screenshots/light/explorer-file-hover.png) | 行 hover 背景出现，未改变选择状态 |
| 非活动 Editor Tab | 鼠标悬停 `acceptance.py` Tab | [`screenshots/light/tab-inactive-hover.png`](screenshots/light/tab-inactive-hover.png) | 非活动 Tab 的 hover 与活动 Tab 层级可区分 |
| Breadcrumb | 鼠标悬停路径最后一段 | [`screenshots/light/breadcrumb-hover.png`](screenshots/light/breadcrumb-hover.png) | 路径可见；hover 反馈较克制 |
| Status Bar 项 | 鼠标悬停 `Ln 1, Col 1` | [`screenshots/light/statusbar-hover.png`](screenshots/light/statusbar-hover.png) | Light 下出现 hover 状态；Dark / High Contrast 的宿主状态下未产生像素变化，见下文 |
| Preview 内部链接 | 鼠标悬停 anchor link | [`markdown-preview/light/link-hover.png`](markdown-preview/light/link-hover.png) | 链接色变化可见；High Contrast 宿主未产生额外色差 |
| Preview 表格行 | 鼠标悬停长表格的数据行 | [`markdown-preview/light/table-row-hover.png`](markdown-preview/light/table-row-hover.png) | 行背景 hover 出现 |
| 代码复制按钮 | 鼠标悬停在 Python fenced code | [`markdown-preview/light/code-copy.png`](markdown-preview/light/code-copy.png) | 原生 `Copy code block` 按钮出现，点击后剪贴板得到代码 |
| Hover Widget | 触发 Pylance class hover | [`screenshots/light/hover-widget-python.png`](screenshots/light/hover-widget-python.png) | Hover 卡片出现；`measurements.json.python-hover-widget = true` |
| Completion Widget | 触发 Pylance 建议 | [`screenshots/light/completion-widget-python.png`](screenshots/light/completion-widget-python.png) | Suggest 列表出现；`measurements.json.python-completion-widget = true` |

## Focus-visible

| 场景 | 真实操作 | 证据 | 观察 |
| --- | --- | --- | --- |
| Explorer 行 | 点击树项后用方向键移动焦点 | [`screenshots/light/focus-explorer-row.png`](screenshots/light/focus-explorer-row.png) | 焦点行出现；`measurements.json.explorer-focus-visible` 记录当前元素 |
| Preview 链接 | 点击 Preview 内容后用 Tab 进入链接 | [`markdown-preview/light/link-focus-visible.png`](markdown-preview/light/link-focus-visible.png) | 可聚焦链接出现焦点环；focusBorder 对比度问题见 contrast-report |
| Find 输入 | 选中 `name` 后打开 Find | [`screenshots/light/editor-find-matches.png`](screenshots/light/editor-find-matches.png) | Find 输入框聚焦，查询值 `name`，显示匹配计数 |
| Quick Open / Command Palette | 原生 Quick Input 打开 | [`screenshots/light/quick-open.png`](screenshots/light/quick-open.png)、[`screenshots/light/command-palette.png`](screenshots/light/command-palette.png) | 输入区域、列表和当前行可辨 |
| Quick Pick | 原生 `showQuickPick` | [`screenshots/light/quick-pick.png`](screenshots/light/quick-pick.png) | 当前行高亮，description / detail 可辨 |
| Settings 下拉 | 点击原生 ComboBox | [`screenshots/light/settings-dropdown.png`](screenshots/light/settings-dropdown.png) | 当前主题和其他主题列在原生列表中 |

### 键盘焦点可见性说明

Light 下 `focusBorder = #31A795` 在白色表面上的静态对比度为 2.96:1，低于
非文本焦点指示的 3:1 参考；真实截图中焦点环仍然可见，但属于边界值，已登记
为 [F-03](findings.md)。键盘操作没有导致焦点丢失到不可见的控件；测试中
Explorer 行、Preview 链接和 Find 输入均有可观察的焦点反馈。

## Selected / Active

| 场景 | 证据 | 观察 |
| --- | --- | --- |
| 编辑器选区 | [`screenshots/light/editor-yaml-selection.png`](screenshots/light/editor-yaml-selection.png) | YAML 选区、当前行和语法色同时可见 |
| Explorer 行选中 | [`screenshots/light/workbench-explorer-tabs-statusbar.png`](screenshots/light/workbench-explorer-tabs-statusbar.png) | 文件树选中行、活动 Tab、breadcrumb、Status Bar 同屏 |
| 活动/非活动 Tab | [`screenshots/light/workbench-explorer-tabs-statusbar.png`](screenshots/light/workbench-explorer-tabs-statusbar.png)、[`tab-inactive-hover.png`](screenshots/light/tab-inactive-hover.png) | 活动 Tab 与非活动 Tab 层级可辨；非活动文字对比度偏低 |
| Quick Pick 当前行 | [`screenshots/light/quick-pick.png`](screenshots/light/quick-pick.png) | 第一项为当前高亮项 |
| 终端选区 | [`screenshots/light/terminal-selection.png`](screenshots/light/terminal-selection.png) | `terminal.selectAll` 后选区可见 |
| Preview 表格行/表头 | [`markdown-preview/light/table-alignment.png`](markdown-preview/light/table-alignment.png) | 表头与数据行层级可见 |

## Disabled

| 对象 | 证据 | 观察 |
| --- | --- | --- |
| Chat Send | [`screenshots/light/chat-info-disabled-send.png`](screenshots/light/chat-info-disabled-send.png) | Copilot 未登录状态下 Send 按钮为 disabled；UIA `IsEnabled = false` |
| SCM Pull | [`screenshots/light/scm-changes.png`](screenshots/light/scm-changes.png) | 无可用远端时 Pull 为 disabled；UIA `IsEnabled = false` |

Disabled 控件按 WCAG 1.4.3 属于文字对比度例外；`disabledForeground` 在白色
背景上为 2.67:1，仍有可见的禁用状态，但不宜再降低。该结论只针对 Disabled
角色，不用于普通文本。

## Error / Warning / Information

| 状态 | 证据 | 观察 |
| --- | --- | --- |
| 通知 info / warning / error | [`screenshots/light/notifications-info-warning-error.png`](screenshots/light/notifications-info-warning-error.png) | 三种通知同时可见；正文使用通知前景，图标使用状态色 |
| Problems 错误 / 警告 | [`screenshots/light/problems-error-warning.png`](screenshots/light/problems-error-warning.png) | JSON trailing comma 错误、settings schema 警告；错误/警告图标与计数可见 |
| 编辑器语法错误 | [`screenshots/light/editor-yaml-selection.png`](screenshots/light/editor-yaml-selection.png) 等 | 诊断波浪线 / 问题指示可见；具体 token 仍按角色判定 |

`errorForeground` 4.10:1、`editorInfo.foreground` 4.35:1 作为错误 / 信息图标满足
3:1 非文本参考；若被用作普通文本则低于 4.5:1。本轮截图中未看到它们被用作
大段正文。Warning 图标 / 文本色 4.52:1，满足普通文本参考。

## Dark / High Contrast 宿主差异

- 内置 Dark 2026 / Default High Contrast 下，Status Bar 的 `Ln/Col` hover
  没有产生额外像素变化（与对应初始画面哈希相同）。这是宿主状态栏 hover
  行为，不是 SKILL Studio Light token 的结果。
- High Contrast 下，Preview 链接 hover 没有产生额外颜色变化；High Contrast
  不支持 / 不区分该 hover 色时，仍不影响链接目标跳转。
- Dark 2026 / High Contrast 下，JSON 括号匹配截图都与普通 JSON 画面相同；
  编辑器括号高亮依赖宿主主题 / 语法配置，SKILL Studio 的
  `editorBracketHighlight` 颜色在这两种宿主环境中不生效。
- 这些差异不改变本轮对 SKILL Studio Light 的结论；不把内置 Dark / High
  Contrast 当作 SKILL Studio Dark 交付。

## 未覆盖 / 限制

- 未对每个可聚焦控件做穷尽键盘遍历，也未做屏幕阅读器测试。
- 未测试 OS `forced-colors` 模式和 Light High Contrast；需要时作为后续扩展
  测试。
- 本轮未做鼠标拖拽、滚动吸附、触摸或高缩放等交互；现有证据以任务列出的
  代表性状态为准。

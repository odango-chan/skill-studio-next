# 完整验收矩阵

候选：`odango-chan.skill-studio-theme@0.1.6`  
产品 Head：`26812bd88e66a3dfa2f37db9a52db538be292908`  
真实宿主：VS Code 1.151.0（Windows x64）  
截图逐项索引：[`screenshot-manifest.json`](screenshot-manifest.json)  
完整截图清单：[`screenshot-index.md`](screenshot-index.md)（由 manifest 生成）

## 状态约定

| 状态 | 含义 |
| --- | --- |
| `PASS` | 当前环境有真实截图与/或 UI Automation 结构证据，未发现该项目的阻断问题 |
| `PARTIAL` | 主要行为有真实证据，但存在已记录的对比度 / 宿主差异 / 覆盖缺口 |
| `FAIL` | 真实证据显示该项目未达到任务的验收目标 |
| `NOT_RUN` | 本轮未执行，必须给出原因 |
| `BLOCKED` | 因环境限制无法执行，必须给出原因 |

`PASS (host)` 表示使用 VS Code 内置主题采集，用来验证扩展不破坏宿主适配；
它不是 SKILL Studio Dark / High Contrast 已交付的声明。SKILL Studio 0.1.6
只发行 Light。

## A/B/C. Light · Workbench、Editor、Terminal / Diff / SCM、Preview、交互

| 范围 / 项目 | 状态 | 证据与说明 |
| --- | --- | --- |
| Activity Bar 选中/非活动图标 | `PASS` | [`workbench-explorer-tabs-statusbar.png`](screenshots/light/workbench-explorer-tabs-statusbar.png)、[`activitybar-hover.png`](screenshots/light/activitybar-hover.png) |
| Side Bar / Explorer | `PASS` | 同上；Explorer 可见 |
| 文件树选中 | `PASS` | [`workbench-explorer-tabs-statusbar.png`](screenshots/light/workbench-explorer-tabs-statusbar.png) |
| 文件树 hover | `PASS` | [`explorer-file-hover.png`](screenshots/light/explorer-file-hover.png) |
| Editor Tabs · Active / Inactive | `PASS` | [`workbench-explorer-tabs-statusbar.png`](screenshots/light/workbench-explorer-tabs-statusbar.png) |
| Editor Tabs · 非活动 Tab hover | `PASS` | [`tab-inactive-hover.png`](screenshots/light/tab-inactive-hover.png)；非活动文字对比度见 F-02 |
| Breadcrumb | `PARTIAL` | [`breadcrumb-hover.png`](screenshots/light/breadcrumb-hover.png)；2.90:1，F-02 |
| Status Bar | `PASS` | [`workbench-explorer-tabs-statusbar.png`](screenshots/light/workbench-explorer-tabs-statusbar.png)、[`statusbar-hover.png`](screenshots/light/statusbar-hover.png)；8.24:1 |
| Quick Open | `PASS` | [`quick-open.png`](screenshots/light/quick-open.png)；占位符对比度见 F-02 |
| Command Palette | `PASS` | [`command-palette.png`](screenshots/light/command-palette.png) |
| Settings | `PASS` | [`settings-ui.png`](screenshots/light/settings-ui.png)；description 4.17:1，F-02 |
| Dropdown | `PASS` | [`settings-dropdown.png`](screenshots/light/settings-dropdown.png) |
| Quick Pick | `PASS` | [`quick-pick.png`](screenshots/light/quick-pick.png) |
| Extensions 身份列表 / 详情 | `PASS` | [`extensions-identity-0.1.6.png`](screenshots/light/extensions-identity-0.1.6.png)、[`extensions-detail-0.1.6.png`](screenshots/light/extensions-detail-0.1.6.png)；详情页显示 Version 0.1.6 |
| 原生主题选择器 | `PASS` | [`theme-picker.png`](screenshots/light/theme-picker.png)；列表含 SKILL Studio Light |
| Chat 信息框 / disabled Send | `PASS` | [`chat-info-disabled-send.png`](screenshots/light/chat-info-disabled-send.png) |
| Notification / buttons | `PASS` | [`notifications-info-warning-error.png`](screenshots/light/notifications-info-warning-error.png) |
| Hover Widget | `PASS` | [`hover-widget-python.png`](screenshots/light/hover-widget-python.png)；UIA tooltip 存在 |
| Completion Widget | `PASS` | [`completion-widget-python.png`](screenshots/light/completion-widget-python.png)；UIA Suggest 列表存在 |
| Error / Warning / Information 提示 | `PASS` | [`notifications-info-warning-error.png`](screenshots/light/notifications-info-warning-error.png)、[`problems-error-warning.png`](screenshots/light/problems-error-warning.png)；角色区分见 contrast-report |
| YAML 编辑器 | `PASS` | [`editor-yaml-selection.png`](screenshots/light/editor-yaml-selection.png) |
| Python 编辑器 | `PASS` | [`editor-python-semantic.png`](screenshots/light/editor-python-semantic.png) |
| JSON 编辑器 | `PASS` | [`editor-json.png`](screenshots/light/editor-json.png) |
| Markdown 源编辑器 | `PASS` | [`editor-markdown-source.png`](screenshots/light/editor-markdown-source.png) |
| 编辑器背景 / 当前行 / 选区 | `PASS` | [`editor-yaml-selection.png`](screenshots/light/editor-yaml-selection.png)；选区实际可见 |
| 编辑器光标 | `PASS` | [`editor-cursor.png`](screenshots/light/editor-cursor.png)；solid caret 位于空行，颜色来自 Active Theme |
| 行号 | `PARTIAL` | 同上；2.37:1，F-02 |
| 搜索匹配 / Find 控件 | `PASS` | [`editor-find-matches.png`](screenshots/light/editor-find-matches.png)；查询值来自选区 seed |
| 括号匹配 | `PASS` | [`editor-bracket-match.png`](screenshots/light/editor-bracket-match.png) |
| 缩进参考线 | `PASS` | [`editor-yaml-selection.png`](screenshots/light/editor-yaml-selection.png)、[`editor-python-semantic.png`](screenshots/light/editor-python-semantic.png) |
| YAML / Python / JSON / Markdown 语法高亮 | `PASS` | 四个编辑器截图；语法角色可区分 |
| Semantic Highlighting | `PASS` | [`editor-python-semantic.png`](screenshots/light/editor-python-semantic.png)；Pylance 参数色 5.21:1，实际出现 |
| Comment / String / Number / Boolean / Function / Type / Parameter / Decorator | `PASS`（角色覆盖）/ `PARTIAL`（对比度） | Python 与 JSON 截图；comment / punctuation / type 对比度见 F-04 |
| Terminal ANSI 16 色 | `FAIL` | [`terminal-ansi-16.png`](screenshots/light/terminal-ansi-16.png)；ANSI white / bright white 在白色背景不可见，F-01 |
| Terminal 普通文本 | `PASS` | [`terminal-ansi-16.png`](screenshots/light/terminal-ansi-16.png) |
| Terminal 选区 | `PASS` | [`terminal-selection.png`](screenshots/light/terminal-selection.png) |
| Git Diff Added / Removed / Modified | `PASS` | [`diff-inline.png`](screenshots/light/diff-inline.png)、[`diff-side-by-side.png`](screenshots/light/diff-side-by-side.png) |
| Inline Diff | `PASS` | [`diff-inline.png`](screenshots/light/diff-inline.png) |
| Side-by-side Diff | `PASS` | [`diff-side-by-side.png`](screenshots/light/diff-side-by-side.png) |
| SCM 文件状态 | `PASS` | [`scm-changes.png`](screenshots/light/scm-changes.png)；M/A/D 和 disabled Pull |
| 文件变更装饰 | `PASS` | [`explorer-git-decorations.png`](screenshots/light/explorer-git-decorations.png) |
| Preview H1 / H2 绿色一致 | `PASS` | [`markdown-preview/light/headings-body.png`](markdown-preview/light/headings-body.png)；两者同为 textLink 绿色 |
| Preview H3 标识 | `PASS` | 同上；H3 左侧使用 focusBorder 标记 |
| Preview H4–H6 层级 | `PASS` | 同上；UIA 与截图可见层级 |
| Preview 正文 / 粗斜体 / 删除线 / 链接 / 引用 / 列表 | `PASS` | [`headings-body.png`](markdown-preview/light/headings-body.png) |
| Preview 行内代码 | `PASS` | 同上 |
| Preview Python 代码块 | `PASS` | [`code-python.png`](markdown-preview/light/code-python.png) |
| Preview YAML 代码块 | `PASS` | [`code-yaml.png`](markdown-preview/light/code-yaml.png)；最终截图含 YAML 代码 |
| 表头颜色 vs 原生 Chat 信息框 | `PASS` | Light 实际取样均为 `#F3FAF9`；[`table-alignment.png`](markdown-preview/light/table-alignment.png) 与 [`chat-info-disabled-send.png`](screenshots/light/chat-info-disabled-send.png) |
| 表头 / 正文列宽严格对齐 | `PASS` | `measurements.json.table*-alignment`，header/body X 与 width 一致 |
| 列宽按内容自适应 | `PASS` | 三列表格 106 / 431 / 575 px；详见 [`content-driven-columns.png`](markdown-preview/light/content-driven-columns.png) |
| 宽表格只在自身区域滚动 | `PASS` | `measurements.json.narrow-eight-column-table`；[`narrow-eight-column-table.png`](markdown-preview/light/narrow-eight-column-table.png) |
| GFM 左 / 中 / 右对齐 | `PASS` | [`table-alignment.png`](markdown-preview/light/table-alignment.png) |
| 转义竖线 | `PASS` | 同上；`A \| B` 在表头/正文中呈字面量 |
| 超长文本 / 长文档 | `PASS` | [`long-document.png`](markdown-preview/light/long-document.png)、[`wide-table.png`](markdown-preview/light/wide-table.png) |
| 代码复制 | `PASS` | [`code-copy.png`](markdown-preview/light/code-copy.png)、[`code-copy-after-click.png`](markdown-preview/light/code-copy-after-click.png)；`measurements.json.code-copy-clipboard = true` |
| 链接 hover / 跳转 | `PASS`（跳转）/ `PARTIAL`（hover 对比度） | [`link-hover.png`](markdown-preview/light/link-hover.png)、[`link-navigation.png`](markdown-preview/light/link-navigation.png)；`link-navigation = true`，F-06 |
| 用户 Preview 字体 | `PASS` | [`user-font-settings.png`](markdown-preview/light/user-font-settings.png)；H1 高度 60 → 147 |
| 用户 `markdown.styles` 覆盖 | `PASS` | [`markdown-styles-override.png`](markdown-preview/light/markdown-styles-override.png)；H1/H2/quote 颜色改变 |
| Hover | `PASS` | Activity Bar、Explorer、Tab、Breadcrumb、Status Bar、链接、表格行、复制按钮；见 interaction-report |
| Focus-visible | `PASS`（可见）/ `PARTIAL`（对比度） | [`focus-explorer-row.png`](screenshots/light/focus-explorer-row.png)、[`markdown-preview/light/link-focus-visible.png`](markdown-preview/light/link-focus-visible.png)；F-03 |
| Selected / Active | `PASS` | 见 interaction-report；选区、文件树、Tab、Quick Pick、终端选区 |
| Disabled | `PASS` | Chat Send、SCM Pull；disabledForeground 2.67:1，属于 Disabled 例外 |
| Error | `PASS` | Problems/通知错误图标 4.10:1（非文本 3:1）；F-06 记录若作为正文的不足 |
| Warning | `PASS` | 4.52:1 |
| Information | `PASS` | 信息图标 4.35:1（非文本 3:1）；F-06 记录若作为正文的不足 |
| 对比度筛查（Light Token） | `FAIL` | 行号、非活动 Tab、Breadcrumb、Description、占位符、侧栏 header、非活动面板标题、焦点边框、Activity Bar 非活动图标、终端 ANSI、部分语法角色；详见 [`contrast-report.md`](contrast-report.md) |
| OS `forced-colors` 模式 | `NOT_RUN` | 本轮未开启 Windows 强制颜色模式；仅在代码中保留 static 规则 |
| Light High Contrast | `NOT_RUN` | 本轮只采集内置 Dark 2026 与 Default High Contrast；Light HC 未单独测试 |

## D. Dark 2026 与 Default High Contrast 宿主适配

| 项目 | Dark 2026 | Default High Contrast | 说明 |
| --- | --- | --- | --- |
| Workbench / Editor / Terminal / SCM 基线 | `PASS (host)` | `PASS (host)` | 同一套场景真实采集；颜色属于 VS Code 内置主题 |
| Preview H1/H2、H3、H4–H6 | `PASS (host)` | `PASS (host)` | 使用宿主 textLink/focusBorder，不是 SKILL Light 绿色 |
| Preview 表格 / 对齐 / 内容列宽 / 窄视口局部滚动 | `PASS (host)` | `PASS (host)` | `measurements.json` 中三套环境都有表格测量 |
| Preview 代码块（Python / YAML） | `PASS (host)` | `PASS (host)` | 使用宿主 ANSI/Terminal token |
| 用户 Preview 字体 / `markdown.styles` | `PASS (host)` | `PASS (host)` | 只验证用户设置优先级，不改变 CSS |
| 代码复制 / 链接跳转 | `PASS (host)` | `PASS (host)` | 原生 Renderer 行为 |
| 表头 vs 原生 Chat 信息框 | `PASS (host)` | `PARTIAL (host)` | Dark: 表头与 Chat info 取样相差 1 个 RGB 单位；HC: 表头 `#000000` vs Chat info `#0E0801`，高对比 CSS 有意使用宿主对比表面，F-07 |
| Status Bar hover | `PARTIAL (host)` | `PARTIAL (host)` | 真实截图与初始状态哈希相同，宿主未给出额外像素变化 |
| Preview 链接 hover | `PASS (host)` | `PARTIAL (host)` | HC 中未观察到额外 hover 色差，宿主行为 |
| 括号匹配视觉 | `PARTIAL (host)` | `PARTIAL (host)` | Dark / HC 中匹配高亮截图与普通 JSON 画面相同，宿主行为 |
| 内置 Dark / HC 是否为 SKILL Studio 交付 | `NOT_RUN` / 不适用 | `NOT_RUN` / 不适用 | SKILL Studio 0.1.6 不发行 Dark / High Contrast |

## E. 本轮未完成的验收

| 项 | 状态 | 原因 |
| --- | --- | --- |
| Owner / 用户最终视觉验收 | `NOT_RUN` | 本轮只采集证据；需要 Owner 实际查看截图并决定对比度项处置 |
| 独立 ChatGPT 复核 | `NOT_RUN` | 证据交接材料已准备；本环境不能代替独立复核结论 |
| P0–P3 Findings 处置 / 整改 | `NOT_RUN` | 本轮严格禁止修改产品实现 |
| OS `forced-colors`、Light High Contrast | `NOT_RUN` | 未开启 / 未单独采集；不把 static 规则当作视觉 PASS |
| 每个可聚焦控件的穷尽键盘遍历 | `NOT_RUN` | 本轮以任务列出的代表性 Hover / Focus / Selected / Disabled 状态为准 |

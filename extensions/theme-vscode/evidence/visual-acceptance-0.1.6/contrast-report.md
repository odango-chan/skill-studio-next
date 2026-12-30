# 对比度报告

本报告基于真实截图、当前 Light 主题 JSON 与
[`contrast-ratios.json`](contrast-ratios.json) 计算。角色不同，适用阈值不同：

- 普通文本：WCAG AA 4.5:1；
- 大文本：3:1；
- 图标 / 非文本边界 / 焦点指示：3:1；
- Disabled 状态：不按普通文本 4.5:1 要求，但仍应可辨。

背景为截图中平坦表面的实际取样值；前景为截图中实际可见的 Active Theme
Token。截图经过 Windows ClearType / 合成抗锯齿，单个像素可能混合，因此
对比度按主题 Token 的声明颜色计算，而不是从一个抗锯齿边缘像素直接取值；
截图用于确认对应 UI 中确实使用了该配对。不存在“源码有 Token 就判视觉
PASS”的结论。

## 1. 任务指定项目

| 项目 | 角色 | 前景色 | 背景色 | 对比度 | 实际表现 | 结论 |
| --- | --- | --- | --- | ---: | --- | --- |
| 行号 | 普通文本 | `#9AAABD`（`editorLineNumber.foreground`） | `#FFFFFF` | **2.37:1** | 编辑器中可见但明显偏浅；活动行号更深 | **FAIL**（4.5:1） |
| 非活动 Tab | 普通文本 | `#8296A8`（`tab.inactiveForeground`） | `#F5F7FB`（`tab.inactiveBackground`） | **2.85:1** | 非活动标签与活动标签层级可辨，但文字偏浅 | **FAIL**（4.5:1） |
| Breadcrumb | 普通文本 | `#8798AB`（`breadcrumb.foreground`） | `#FCFDFF`（`breadcrumb.background`） | **2.90:1** | 路径可见；hover / focus 状态可辨 | **FAIL**（4.5:1） |
| Description | 普通文本 | `#697E97`（`descriptionForeground`） | `#FFFFFF`（Settings 表面） | **4.17:1** | 设置说明文字略低于 AA | **FAIL**（4.5:1，临界） |
| Disabled | Disabled | `#8FA0B4`（`disabledForeground`） | `#FFFFFF` | **2.67:1** | Chat Send / SCM Pull 为 disabled；仍能与 enabled 区分 | **PASS（Disabled 例外）**；不再降低 |
| Error | 图标 / 非文本；若作为正文 | `#C65D5D`（`errorForeground`） | `#FFFFFF` | **4.10:1** | Problems / 通知中的错误图标可辨；通知正文使用 `notifications.foreground` | **PASS（图标 3:1）**；若正文使用则不足 4.5 |
| Information | 图标 / 非文本；若作为正文 | `#317DC0`（`editorInfo.foreground`） | `#FFFFFF` | **4.35:1** | 信息图标可辨；本轮未见大段信息正文使用该 Token | **PASS（图标 3:1）**；若正文使用则不足 4.5 |
| Focus Border | 非文本焦点指示 | `#31A795`（`focusBorder`） | `#FFFFFF` | **2.96:1** | 焦点环真实可见，但比 3:1 低 0.04 | **FAIL（边界）** |
| 链接 | 普通文本 | `#087E72`（`textLink.foreground`） | `#FFFFFF` | **4.96:1** | Preview / 文本链接清晰 | **PASS** |
| Status Bar | 普通文本 | `#354C66`（`statusBar.foreground`） | `#F5F7FB`（`statusBar.background`） | **8.24:1** | Status Bar 在真实截图中清晰可见 | **PASS** |

对应截图：行号见
[`editor-yaml-selection.png`](screenshots/light/editor-yaml-selection.png)；
非活动 Tab、Breadcrumb、Status Bar 见
[`workbench-explorer-tabs-statusbar.png`](screenshots/light/workbench-explorer-tabs-statusbar.png)；
Description 见 [`settings-ui.png`](screenshots/light/settings-ui.png)；
Disabled 见 [`chat-info-disabled-send.png`](screenshots/light/chat-info-disabled-send.png)
与 [`scm-changes.png`](screenshots/light/scm-changes.png)；
Error / Information / Warning 见
[`notifications-info-warning-error.png`](screenshots/light/notifications-info-warning-error.png)
与 [`problems-error-warning.png`](screenshots/light/problems-error-warning.png)；
Focus Border 见
[`focus-explorer-row.png`](screenshots/light/focus-explorer-row.png)；
链接见 [`markdown-preview/light/headings-body.png`](markdown-preview/light/headings-body.png)。

## 2. 补充观察（Light）

| 项目 | 角色 | 前景 / 背景 | 对比度 | 结论 |
| --- | --- | --- | ---: | --- |
| Warning | 普通文本 / 图标 | `#AD6517` / `#FFFFFF` | 4.52:1 | PASS |
| H1 / H2 标题 | 大文本 | `#087E72` / `#FFFFFF` | 4.96:1 | PASS（大文本 3:1） |
| Link hover / active | 普通文本 | `#317DC0` / `#FFFFFF` | 4.35:1 | 不足 4.5；见 F-06 |
| Activity Bar 非活动图标 | 图标 | `#8FA0B4` / `#FFFFFF` | 2.67:1 | FAIL（3:1），F-03 |
| 输入占位符 | 普通文本 | `#9BAABC` / `#FFFFFF` | 2.37:1 | FAIL（4.5:1），F-02 |
| 侧栏 section header | 普通文本 | `#697E97` / `#FBFCFE` | 4.07:1 | FAIL（4.5:1），F-02 |
| 非活动面板标题 | 普通文本 | `#8296A8` / `#FFFFFF` | 3.05:1 | FAIL（4.5:1），F-02 |

## 3. Terminal ANSI

主题定义的前 8 个 ANSI foreground 角色如下；背景为
`terminal.background = #FFFFFF`。Bright 8 角色主题未定义，实际由 VS Code
宿主回退，见 [F-05](findings.md)。

| ANSI 角色 | 前景色 | 背景色 | 对比度 | 结论 |
| --- | --- | --- | ---: | --- |
| Black | `#20314A` | `#FFFFFF` | 13.13:1 | PASS |
| Red | `#C65D5D` | `#FFFFFF` | 4.10:1 | 不足 4.5 |
| Green | `#16846F` | `#FFFFFF` | 4.60:1 | PASS |
| Yellow | `#AD6517` | `#FFFFFF` | 4.52:1 | PASS（临界） |
| Blue | `#317DC0` | `#FFFFFF` | 4.35:1 | 不足 4.5 |
| Magenta | `#7B5BA7` | `#FFFFFF` | 5.39:1 | PASS |
| Cyan | `#278A98` | `#FFFFFF` | 4.06:1 | 不足 4.5 |
| White | `#F5F7FB` | `#FFFFFF` | **1.07:1** | **FAIL，接近不可见** |

真实截图：[`terminal-ansi-16.png`](screenshots/light/terminal-ansi-16.png)、
[`terminal-selection.png`](screenshots/light/terminal-selection.png)。

## 4. 编辑器语法角色

编辑器中实际出现的 TextMate / Semantic Token 对应颜色：

| 角色 | 前景色 | 背景色 | 对比度 | 结论 |
| --- | --- | --- | ---: | --- |
| Comment | `#8FA0B4` | `#FFFFFF` | 2.67:1 | 不足 4.5，F-04 |
| Punctuation | `#75889D` | `#FFFFFF` | 3.64:1 | 不足 4.5，F-04 |
| Type | `#317DC0` | `#FFFFFF` | 4.35:1 | 不足 4.5，F-04 |
| String | `#16846F` | `#FFFFFF` | 4.60:1 | PASS |
| Number / Boolean | `#AD6517` | `#FFFFFF` | 4.52:1 | PASS（临界） |
| Keyword | `#7B5BA7` | `#FFFFFF` | 5.39:1 | PASS |
| Function | `#286CA8` | `#FFFFFF` | 5.53:1 | PASS |
| Parameter（semantic） | `#596F84` | `#FFFFFF` | 5.21:1 | PASS |

对应截图：
[`editor-python-semantic.png`](screenshots/light/editor-python-semantic.png)、
[`editor-json.png`](screenshots/light/editor-json.png)、
[`editor-yaml-selection.png`](screenshots/light/editor-yaml-selection.png)。

## 5. Markdown Preview 表头与原生 Chat 信息框

方法：在同一窗口分别抓取原生 Chat 侧栏的 setup / information notice 和
Markdown Preview 的表头区域，比较平坦背景的 RGB 取样。

| 环境 | 表头背景取样 | 原生 Chat 信息框背景取样 | 结论 |
| --- | --- | --- | --- |
| SKILL Studio Light | RGB `(243, 250, 249)` = `#F3FAF9` | RGB `(243, 250, 249)` = `#F3FAF9` | **PASS，完全一致** |
| Dark 2026（内置） | RGB `(33, 37, 40)` = `#212528` | RGB `(33, 38, 41)` = `#212629` | **PASS（视觉一致；相差 1 个 RGB 单位）** |
| Default High Contrast（内置） | RGB `(0, 0, 0)` = `#000000`（`.vscode-high-contrast` 使用 `editor.background`） | RGB `(14, 8, 1)` = `#0E0801` | **PARTIAL（host）**：接近但不完全一致，最大通道差 14/255；高对比 CSS 有意使用宿主对比表面；记为 P3 观察，不是 Light 主题的失败 |

Light 证据：
[`markdown-preview/light/table-alignment.png`](markdown-preview/light/table-alignment.png)
与 [`screenshots/light/chat-info-disabled-send.png`](screenshots/light/chat-info-disabled-send.png)。
Dark 证据：
[`markdown-preview/dark/table-alignment.png`](markdown-preview/dark/table-alignment.png)
与 [`screenshots/dark/chat-info-disabled-send.png`](screenshots/dark/chat-info-disabled-send.png)。

表头与正文的列宽、GFM 对齐、局部滚动不是对比度项；其真实证据见
[`measurements.json`](measurements.json) 与
[`acceptance-matrix.md`](acceptance-matrix.md)。

High Contrast 的表头色是 `.vscode-high-contrast` 规则显式改为
`editor.background` 的结果，而原生 Chat information notice 在 HC 下使用
`#0E0801` 的宿主表面。该差异是有意的对比度表面适配，但与 0.1.6 “表头
颜色与原生 Chat 信息框一致”的目标并非逐值一致；由 Owner 决定是否在 HC
也做逐值对齐。详见 [F-07](findings.md)。

## 6. 判断边界

- 不把所有 Token 都按普通文本 4.5:1 判断；Error / Information 在本轮实际
  主要作为图标使用，按非文本 3:1 判断，并单独记录“若作为正文”的不足。
- Disabled 状态按 Disabled 例外判断，但记录其仍可辨。
- 不因“Token 存在”或“CI 通过”宣布视觉 PASS；本报告结论来自真实截图 +
  Token 配对 + 角色分类。
- 未单独测试 OS `forced-colors` 模式；未把 Dark / High Contrast 的内置
  主题作为 SKILL Studio Dark 交付。

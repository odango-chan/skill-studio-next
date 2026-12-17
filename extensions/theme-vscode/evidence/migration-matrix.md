# SKILL Studio Light · 迁移矩阵（KEEP / ADAPT / REMOVE / DEFER）

本文件记录 `extensions/theme-vscode` 对本仓之外已验证旧主题资源的真实迁移依据。
所有结论都可以用仓库内文件复核。

## 1. 旧资源来源

| 项 | 值 |
| --- | --- |
| 旧工程 | `odango-chan/ca-skill-studio-demo`（公开仓库） |
| 旧 HEAD | `9505e9f9bc4359be4438f2c5c39c49f93f9f785a` |
| 旧扩展目录 | `extensions/skill-studio-theme/` |
| 旧主题文件 | `extensions/skill-studio-theme/themes/skill-studio-light-color-theme.json` |
| 旧主题 Git blob | `0d9a6e1bffb20f7422056338a68fa3ffc86b4b58` |
| 本仓迁移基线 fixture | `tests/theme-vscode/fixtures/legacy-skill-studio-light-color-theme.json` |
| Fixture Git blob | `0d9a6e1bffb20f7422056338a68fa3ffc86b4b58`（与旧 blob 完全一致） |

旧扩展还包含 `icons/`（文件图标主题）、`styles/markdown-preview.css`，以及
Theia 侧 shell icon 映射；这些在旧 README / ADR 中有记录，但不属于 VS Code
原生 Color Theme 必需内容。

## 2. 迁移分类

### KEEP（逐字保留，验证过的视觉资源）

| 资源 | 数量 | 说明 |
| --- | --- | --- |
| 主题身份 | 1 | `name: "SKILL Studio Light"`、`type: "light"`、`semanticHighlighting: true` |
| Workbench / Editor 颜色 | 134 | 全部逐字保留：Activity Bar、Side Bar、List、Editor、Tab、Widget、Panel、Status Bar、Input、Button、Progress、Scrollbar、Breadcrumb、Terminal、Git、Diff、Minimap、Notifications、Quick Input 等 |
| 语法高亮 `tokenColors` | 16 条规则 | comment / keyword / string / number / function / type / variable / tag / punctuation / Markdown heading/bold/italic/link/quote/list / invalid，逐字保留 |
| 语义高亮 `semanticTokenColors` | 26 项 | 标准 semantic token（function/method/class/parameter/property/keyword/string/number/comment 等）逐字保留；`skill*` 选择器也逐字保留为**被动规则**——只有未来语言服务发出这些类型时才生效，本扩展不依赖任何语言服务 |
| 无运行时入口的独立性 | — | 旧扩展即无 `main` / `browser` / activationEvents / dependencies，本扩展延续该属性 |

颜色与 token 规则的逐字一致性由 `tests/theme-vscode/theme.test.mjs` 对 fixture
做 deep-equal + 逐 key 断言，不是人工目测。

### ADAPT（按当前 VS Code 原生机制调整）

| 新 Key | 值 | 来源 / 调整理由 |
| --- | --- | --- |
| `textLink.foreground` | `#087E72` | 旧 `markdown-preview.css` 的 `--vscode-textLink-foreground` fallback 就是 `#087e72`，旧 Manifest 没有声明该 workbench token |
| `textLink.activeForeground` | `#317DC0` | 旧 preview CSS 的 active link fallback `#317dc0` |
| `textSeparator.foreground` | `#E1E7EF` | 旧 preview CSS 使用 `--vscode-panel-border` 的 `#e1e7ef` 作为分隔线 |
| `textBlockQuote.background` | `#FBFCFE` | 旧 preview CSS 引用 blockquote 背景；取旧调色板的 `#FBFCFE`（旧 `sideBarSectionHeader.background` / `minimap.background` 同值） |
| `textBlockQuote.border` | `#0C8E7B` | 旧 preview CSS 的 focus border fallback `#0c8e7b` |
| `textCodeBlock.background` | `#F5F7FB` | 旧 canvas token `#F5F7FB`，对应旧 preview 中 code block 的浅色块 |
| `textPreformat.foreground` | `#20314A` | 旧 preview 正文/正文文字 token `#20314A` |

以上 7 个值全部来自旧资源中已经存在的颜色，没有引入新色相。Markdown Preview 的
静态样式表现通过 `contributes["markdown.previewStyles"]` 注册，使用当前宿主的
`--vscode-*` Token，不复制十六进制颜色，不固定字体、字号或行高；VS Code 原生
Markdown Renderer 继续负责渲染。真实 Host 的 Light / Dark / High Contrast 视觉截图
仍需按 TH-10 补齐后才能冻结。

Manifest 适配：

- `name` 使用合法 VS Code 扩展名 `skill-studio-theme`，发布者 `odango-chan`，扩展 ID `odango-chan.skill-studio-theme`。
- `version` 从旧 `0.1.0` 起步；`engines.vscode` 从旧 `^1.88.0` 对齐本仓基线 `^1.100.0`。
- 为 vsce 打包增加 `LICENSE`、`repository`；移除旧 `files` 字段（vsce 不允许同时使用 `files` 与 `.vscodeignore`），改用 `.vscodeignore` 排除 `evidence/**`。
- 主题路径保持 `./themes/skill-studio-light-color-theme.json`。
- Markdown Preview 样式通过 `contributes["markdown.previewStyles"]` 指向
  `./styles/markdown-preview.css`；仅影响原生 Preview Webview，不增加扩展运行时入口。

### ADAPT（Markdown Preview 样式迁移）

| 资源 | 处理 | 理由 |
| --- | --- | --- |
| 旧 `styles/markdown-preview.css` | 以 `extensions/theme-vscode/styles/markdown-preview.css` 重新实现 | 保留旧版版心、引用、代码和链接的版式意图；H1/H2 使用宿主 `textLink.foreground`，H3 使用深色正文与 `focusBorder` 左侧标识；表头使用与原生 Chat 信息提示框相同的混色规则：宿主 focusBorder 6% 与 Chat/input 背景混合（Preview 缺失相关 Token 时回退至 editor.background），不增加主题色、不写死色值，高对比模式回到宿主/系统对比表面；表格使用 CSS Grid + Subgrid 共享列轨道：全部列采用相同的内容自适应轨道 `minmax(84px, auto)`，不按列位置设置不同宽度或上限；单元格最小 84px；表头与正文共享列轨道保持对齐，超宽表格仅在自身容器内滚动；保留 GFM 文本对齐，不固定字体/字号/行高、不触碰代码复制按钮；Markdown Preview 的围栏代码使用内置 Highlight.js，静态 CSS 将 `hljs-*` 语义映射到当前宿主 Terminal ANSI / Text / Git 颜色 Token；编辑器 `tokenColors` 与 `semanticTokenColors` 不变；通过官方 `markdown.previewStyles` 加载，用户 `markdown.styles` 可覆盖。 |

### REMOVE（旧实现中不迁移的非原生/无效机制）

| 旧内容 | 处理 | 理由 |
| --- | --- | --- |
| `contributes.iconThemes` + `icons/*.svg` 文件图标主题 | 不迁移 | 属于另一个 VS Code contribution 类型，不是 Color Theme；本轮范围只交付独立 Color Theme |
| Theia shell icon overlay / `site/icons.mjs` 映射 | 不迁移 | 非 VS Code 原生机制，属于旧 Theia 宿主定制 |
| Theia 内置插件预加载 / 默认 preferences | 不迁移 | 旧宿主构建机制，与独立 VSIX 无关 |
| `files` 字段 | 移除 | 与 `.vscodeignore` 冲突，vsce 直接报错 |

### DEFER（后续 B/C 或独立主题工作）

| 内容 | 后续归属 |
| --- | --- |
| DSH Cordis Theme Plugin | B 线 |
| VS Code ↔ DSH 主题同步 | C 线 |
| DSH Chat 字体映射、UI 圆角整改 | B/C 后续 |
| Dark 主题 | 旧版只有一套经过验证的 Light；未设计/验证 Dark，本轮不造新配色 |
| 文件图标主题 | 可作为独立 contribution 的后续项，本轮不打包 |
| `skill*` 语义 token 的真正来源（语言服务） | A 线语言扩展后续工作 |

## 3. 与旧主题的行为差异

| 行为 | 旧版 | 本版 |
| --- | --- | --- |
| 安装方式 | VSIX（IDE Host workflow artifact） | 标准 `vsce package` 独立 VSIX，可 `code --install-extension` |
| Workbench/Editor 颜色 | 134 项 | 134 项逐字保留 |
| 语法/语义高亮 | 16 条 + 26 项 | 逐字保留 |
| 文件图标 | 随同一扩展交付 | 不随本扩展交付（DEFER） |
| Theia shell icon | 支持 | 不支持（REMOVE） |
| Markdown Preview | 原生 Renderer + 旧 preview CSS | 原生 Renderer + 7 个原生 Token + 消费宿主 Token 的静态 Preview CSS |
| 字体 / 圆角 | 不修改 | 不修改（与旧版一致） |
| VS Code 版本 | `^1.88.0` | `^1.100.0`（本仓基线） |


### ADAPT (0.1.7 · measured Light contrast remediation)

| Area | Existing token / role | Before | 0.1.7 candidate | Reason |
| --- | --- | --- | --- | --- |
| UI text | `descriptionForeground`, `editorLineNumber.foreground`, `tab.inactiveForeground`, `breadcrumb.foreground`, `input.placeholderForeground`, `sideBarSectionHeader.foreground`, `panelTitle.inactiveForeground` | muted blue-gray values below 4.5:1 on measured Light surfaces | `#596F84` | Real VS Code 1.151.0 screenshots identified these as ordinary small text |
| Activity Bar | `activityBar.inactiveForeground` | `#8FA0B4` | `#667788` | Non-text icon measured below 3:1 |
| Focus | `focusBorder` | `#31A795` | `#1E8172` | Focus ring below 3:1 on white; remains green |
| Link hover | `textLink.activeForeground` | `#317DC0` | `#286CA8` | Hover text measured 4.35:1 |
| Terminal ANSI | Red / Blue / Cyan / White | 4.10 / 4.35 / 4.06 / 1.07:1 | `#B04D4F` / `#286CA8` / `#247987` / `#596F84` | Keep all normal ANSI foreground roles readable on Light terminal background |
| Terminal Bright ANSI | Eight roles previously inherited from host | host-dependent | Explicit eight-role palette | Avoid host fallback; all roles target at least 4.5:1 on Light terminal background |
| TextMate | Comment / Type / Punctuation | 2.67 / 4.35 / 3.64:1 | `#596F84` / `#27699F` / `#5D7287` | Preserve scopes and role distinction while correcting measured readability |
| Semantic | Comment / Namespace / Type / Class / Property | comment/type family low contrast | explicit deeper foregrounds | Keep selectors and metadata; update only foreground values |

These are candidate values computed against the measured Light surfaces. They do not replace the required 0.1.7 real-host re-capture and Owner review.

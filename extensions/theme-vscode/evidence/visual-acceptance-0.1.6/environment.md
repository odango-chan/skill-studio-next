# 环境与候选身份

日期：2026-12-17（Asia/Shanghai）。本轮为真实 VS Code GUI 的证据采集，
不修改主题实现，不合并 PR。

## 1. 工程基线

| 项 | 值 |
| --- | --- |
| 仓库 | `odango-chan/skill-studio-next` |
| PR | [#14](https://github.com/odango-chan/skill-studio-next/pull/14)，OPEN / Draft |
| 分支 | `feat/theme-vscode-markdown-preview-20261216` |
| 采集时的产品 Head | `26812bd88e66a3dfa2f37db9a52db538be292908` |
| 设计依据（只读参考） | FD-THEME-01 v0.11、`visual-audit-matrix.md`、`verification-log.md` |
| 候选 | `odango-chan.skill-studio-theme@0.1.6` |
| 本地 VSIX | 10186 bytes / 7 entries；manifest 版本 0.1.6；实际 SHA-256 见 `environment.json` |
| 安装后 manifest | `displayName = "SKILL Studio Theme"`，版本 0.1.6 |
| 安装后 Theme JSON | 141 个颜色、16 条 token 规则、26 项 semantic token |
| 安装后 Preview CSS | 11924 bytes；SHA-256 见 `environment.json` |

本地 VSIX 由当前分支 Head 重新打包。`vsce` 的 ZIP 时间戳会让本地 SHA-256 与
CI artifact 的 SHA-256 不同；版本号、7 个 entry、主题 JSON / CSS 字节数、
安装后版本和真实 VS Code 安装结果共同确认身份。没有使用旧版本截图。

## 2. 真实宿主

| 项 | 值 |
| --- | --- |
| OS | Windows 11 专业版，Windows NT 10.0.26300.0，x64 |
| VS Code | **1.151.0**，commit `b0a88f1ae0e77a6c2f8c67a67ff4f514ab307a97`，x64 |
| VS Code 变化 | 会话开始时本机为 1.150.0；在本轮正式采集前自动更新到 1.151.0。本目录全部截图来自 1.151.0 运行窗口 |
| 显示 | 主显示器 1920×1200，系统缩放 125%（物理像素）；辅助显示器 3200×1800 |
| 窗口 | 1875×1125 物理像素（1500×900 逻辑像素）；窄视口场景为 1200×900 |
| 隔离 profile | `%TEMP%\ssn-visualaccept-0.1.6` |
| 隔离工作区 | `C:\ssn-visualaccept-workspace` |
| 当前主题 | `SKILL Studio Light` |
| 其他主题插件 | 无（`environment.json.otherThemeExtensions = []`） |
| 其他扩展 | Go、Makefile Tools、Pylance、Python、Python Debugger、Python Environments、Vue；均不是主题插件 |

VS Code 1.151.0 的 `code --version` 与运行中隐藏窗口的 Extension Host
`vscode.version` 均为 1.151.0，环境文件记录了 CLI 版本和运行版本的一致性。
该运行窗口由正常 `code` CLI 启动，不是 Extension Development Host。

### 状态栏

`workbench.statusBar.visible = true`，真实窗口在 1875×1125 物理分辨率下
渲染了底部状态栏（Git、问题计数、语言模式、编码、行尾、行列等）。因此本轮
有 Status Bar 真实截图；历史截图未显示状态栏是历史采集条件，不是本轮结论。

## 3. 主题环境

1. **SKILL Studio Light**：当前发行主题，Light 类型，使用主题 JSON 中的绿色品牌色。
2. **Dark 2026**：VS Code 内置 Dark 主题，用于验证 Preview CSS 在宿主 Dark
   下的适配。它不是 SKILL Studio Dark，也不表示 A Dark 已交付。
3. **Default High Contrast**：VS Code 内置 Dark High Contrast 主题
   （主题选择器显示名称为 `Dark High Contrast`，持久化设置值为
   `Default High Contrast`），用于验证高对比度宿主适配。

Dark 和 High Contrast 的 Workbench 颜色属于 VS Code 宿主主题；在这两种
环境中，SKILL Studio 的 141 个 Light 颜色不会生效。本轮只在这两种环境验证
Markdown Preview CSS 对宿主变量的适配，不把它们记为 SKILL Studio Dark 交付。

### Preview 基线与用户配置

| 配置 | 基线 | 用户覆盖测试 |
| --- | --- | --- |
| `markdown.preview.fontFamily` | 默认（`-apple-system, BlinkMacSystemFont, 'Segoe WPC', 'Segoe UI', system-ui, 'Ubuntu', 'Droid Sans', sans-serif`） | `Consolas` |
| `markdown.preview.fontSize` | 14 | 20 |
| `markdown.preview.lineHeight` | 1.6 | 不变 |
| `markdown.styles` | `[]` | `./acceptance-override.css` |

用户样式文件 [acceptance-override.css](automation/fixtures/acceptance-override.css)
把 H1 设为红色、H2 设为蓝色、blockquote 设为浅黄色，用于验证用户样式是否
在扩展贡献之后生效。该测试只使用用户 `markdown.styles` 设置，不修改扩展 CSS。

### Chat 对照

真实 Chat 侧栏显示原生 Copilot setup / information notice（未登录 Copilot）。
本轮用该信息框的背景作为 VS Code 原生 Chat 信息提示框的实际对照，并与
Markdown Preview 表头背景做像素取样比较；详见
[contrast-report.md](contrast-report.md)。

## 4. 采集方式

- 主题 VSIX 由当前 Head 重新打包、安装到隔离 profile。
- 证据专用驱动扩展安装到同一个隔离 profile；它不是产品扩展，不进入 VSIX。
- 使用公开 VS Code 命令、设置、Quick Input、Settings UI、真实鼠标和键盘、
  Webview 交互驱动状态。
- 使用 DPI-aware `PrintWindow`（`PW_RENDERFULLCONTENT`）抓取真实窗口；
  1875×1125 和 1200×900 均为原始像素，不裁剪、不缩放、不修改颜色。
- 使用 Windows OCR、UI Automation、截图像素取样辅助复核；原始 PNG 保留给
  Owner / 独立复核者做人工观感确认。
- 截图对应的场景、主题、状态、尺寸、时间和 SHA-256 见
  [`screenshot-manifest.json`](screenshot-manifest.json)；表格列宽、窄视口、
  字体高度、复制 / 链接等结构测量见 [`measurements.json`](measurements.json)。
- 本轮共 144 张 PNG：Light 50、Dark 2026 47、Default High Contrast 47；
  含 3 张 `editor.cursorBlinking = solid` 的 Editor cursor 补充截图。

## 5. 本轮边界

- 本轮只采集证据，不修改 Theme Color JSON、TextMate / Semantic Token、
  Markdown Preview CSS、插件 manifest、其他产品线或设计结论。
- 不合并 PR，不把 Draft 转为 Ready，不打 Tag，不发布。
- 不把“安装了扩展 / Token 存在 / CI 通过”当作视觉 PASS；逐项状态见
  [`acceptance-matrix.md`](acceptance-matrix.md)。
- 未单独测试 OS `forced-colors` 模式、Light High Contrast 主题、屏幕阅读器
  或不同 DPI / zoom 组合；需要时作为后续扩展测试。
- 视觉结论仍有 Owner 人工观感确认和独立复核待办；详见
  [`findings.md`](findings.md) 和 [`README.md`](README.md)。

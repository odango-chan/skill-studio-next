# SKILL Studio Theme 0.1.6 · 真实 VS Code 视觉验收证据

本目录是 `odango-chan.skill-studio-theme@0.1.6` 在真实 VS Code 宿主窗口中的
视觉证据采集结果。它不是产品实现，也不修改主题 JSON、TextMate / Semantic
Token、Markdown Preview CSS 或扩展 manifest。

## 基线

| 项 | 值 |
| --- | --- |
| 仓库 | `odango-chan/skill-studio-next` |
| PR | [#14](https://github.com/odango-chan/skill-studio-next/pull/14)，OPEN / Draft |
| 分支 | `feat/theme-vscode-markdown-preview-20261216` |
| 采集时的产品 Head | `26812bd88e66a3dfa2f37db9a52db538be292908` |
| 扩展 ID / 版本 | `odango-chan.skill-studio-theme@0.1.6` |
| VSIX | 10186 bytes / 7 entries；实际哈希见 [`environment.json`](environment.json) |
| 真实宿主 | VS Code 1.151.0，commit `b0a88f1ae0e77a6c2f8c67a67ff4f514ab307a97`，Windows x64 |

> 本机 VS Code 在采集会话期间由 1.150.0 自动更新到 1.151.0。**本目录的
> 全部截图都来自 1.151.0 运行窗口**；旧 `extensions/theme-vscode/evidence/screenshots/`
> 和历史验证记录不属于本轮新证据，也没有被拿来冒充 0.1.6 的当前画面。
>
> VSIX 的 ZIP 时间戳使每次本地重新打包的 SHA-256 不同；因此以 10186 bytes / 7
> entries、manifest 版本、主题 JSON / CSS 字节数和安装后版本 0.1.6 共同确认身份。
> CI 产物哈希与本地重新打包哈希的差异已在 `environment.json` 中注明。

## 证据结构

| 路径 | 内容 |
| --- | --- |
| [`environment.json`](environment.json) | 主机、VS Code、扩展、VSIX、显示与截图计数 |
| [`screenshot-manifest.json`](screenshot-manifest.json) | 每张截图的场景、主题、状态、尺寸、时间与 SHA-256 |
| [`screenshot-index.md`](screenshot-index.md) | 由 manifest 生成的人类可读截图清单 |
| [`measurements.json`](measurements.json) | 真实 UIA 结构测量：表格列、窄窗口、字体高度、复制/链接等 |
| [`contrast-ratios.json`](contrast-ratios.json) | Light Token 的 WCAG 对比度计算数据 |
| [`validation-report.json`](validation-report.json) | 证据完整性校验结果；`ok=true` |
| [`screenshots/light`](screenshots/light) | SKILL Studio Light 的 Workbench / Editor / Terminal / Diff / SCM / 交互 |
| [`screenshots/dark`](screenshots/dark) | 内置 Dark 2026 的宿主适配基线 |
| [`screenshots/high-contrast`](screenshots/high-contrast) | 内置 Default High Contrast 的宿主适配基线 |
| [`markdown-preview/light`](markdown-preview/light) | SKILL Studio Light 的 Markdown Preview 场景 |
| [`markdown-preview/dark`](markdown-preview/dark) | 内置 Dark 2026 的 Markdown Preview 宿主适配 |
| [`markdown-preview/high-contrast`](markdown-preview/high-contrast) | 内置 High Contrast 的 Markdown Preview 宿主适配 |
| [`acceptance-matrix.md`](acceptance-matrix.md) | 完整逐项验收矩阵与证据索引 |
| [`contrast-report.md`](contrast-report.md) | 角色区分的对比度报告 |
| [`interaction-report.md`](interaction-report.md) | Hover / Focus-visible / Selected / Disabled / 状态提示报告 |
| [`findings.md`](findings.md) | P0–P3 缺陷、复现证据与整改方向 |
| [`independent-review-handoff.md`](independent-review-handoff.md) | 给独立 ChatGPT 复核者的范围、清单和复现命令 |
| [`automation`](automation) | 仅用于证据采集的驱动扩展、夹具、脚本与分析工具 |

Dark 和 High Contrast 使用 VS Code 内置主题；它们只用于验证扩展在真实宿主
主题下的 Markdown Preview 适配，**不表示 SKILL Studio 已交付 Dark 或 High
Contrast 主题**。

本轮共 **144** 张 PNG：Light 50、Dark 2026 47、Default High Contrast 47；
其中 3 张是 `editor.cursorBlinking = solid` 的 Editor cursor 补充截图。
全部条目在 [`screenshot-manifest.json`](screenshot-manifest.json) 中带版本
`0.1.6`、场景、状态、尺寸和 SHA-256。

## 采集方法

1. 从当前产品 Head 重新打包 0.1.6 VSIX，并安装到隔离的 `user-data-dir` /
   `extensions-dir`。
2. 安装证据专用驱动扩展。该扩展只调用公开 VS Code 命令、设置和 UI，不向
   Workbench 注入 DOM / CSS，也不进入产品打包。
3. 正常启动真实 VS Code 窗口（不是 Extension Development Host），打开唯一
   的临时工作区 `C:\ssn-visualaccept-workspace`。
4. 通过真实的鼠标、键盘、Quick Input、Settings UI 和 Webview 交互驱动状态。
5. 用 DPI-aware `PrintWindow` 抓取窗口，保存 1875×1125 原始 PNG（窄窗口
   场景为 1200×900），不裁剪、不改色、不缩放。
6. 使用 Windows OCR、UI Automation 和截图像素取样复核可见文字、结构、尺寸和
   颜色；原始截图仍保留给人工复核。

## 复现

在仓库根目录的 PR 分支上执行：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\extensions\theme-vscode\evidence\visual-acceptance-0.1.6\automation\capture.ps1 -ReuseProfile -ThemeSet All -KeepWindowOpen
```

首次使用可在没有隔离 Profile 时省略 `-ReuseProfile`。脚本会复制本机已安装
扩展、安装主题 / 驱动 / Pylance，并重新创建隔离工作区。脚本需要：

- Windows 10/11；
- 真实安装的 VS Code 与 `code` CLI；
- Node.js（打包 VSIX）与 Marketplace 网络（首次安装 Pylance）；
- 可交互的桌面会话（鼠标、键盘、Webview 实际渲染）。

证据分析 / 校验：

```powershell
$py = "$env:USERPROFILE\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\python\python.exe"
& $py .\extensions\theme-vscode\evidence\visual-acceptance-0.1.6\automation\contrast-ratios.py
& $py .\extensions\theme-vscode\evidence\visual-acceptance-0.1.6\automation\validate-evidence.py
```

`contrast-ratios.py` 只计算主题 Token 的 WCAG 比值；视觉结论仍须结合
`contrast-report.md` 和真实截图。`validate-evidence.py` 校验清单、存在性、
尺寸、SHA-256、重复内容与 YAML Preview 截图是否为空。

`validation-report.json` 当前为 `ok=true`、0 errors；其中 5 条重复哈希记录
对应内置 Dark / High Contrast 的宿主交互状态（Status Bar hover、括号匹配、
High Contrast 链接 hover），是宿主主题没有产生额外像素变化，不是缺图。

## 限制

- 本轮是证据采集，不实施整改；PR 保持 OPEN / Draft。
- 视觉复核使用了 OCR、UIA 结构测量与像素取样，仍需要 Owner / 独立人工做最终
  观感确认。
- 未单独测试 Windows `forced-colors`（操作系统强制颜色）模式，也未单独测试
  “Light High Contrast”；High Contrast 证据来自内置
  `Default High Contrast` 主题。
- 未把“扩展已安装 / Token 存在 / CI 通过”当作视觉 PASS；具体状态见
  `acceptance-matrix.md`。
- 预览页在 `Ctrl+End` 后出现的空白尾部在关闭主题扩展的对照运行中同样出现，
  作为 VS Code 宿主行为记录，不作为本主题缺陷。

## 独立复核入口

请独立复核者按 [`acceptance-matrix.md`](acceptance-matrix.md) 逐项对照
[`screenshot-manifest.json`](screenshot-manifest.json)，重点检查
[`findings.md`](findings.md) 的对比度项和
[`markdown-preview`](markdown-preview) 的 Light / Dark / High Contrast 对照。
本轮不修改设计结论，也不以本目录替代 Owner 的用户验收。
复核交接说明见 [`independent-review-handoff.md`](independent-review-handoff.md)。

# SKILL Studio Light · 验证记录

本文件按时间追加各轮真实验证；每节分别记录对应分支、Head、命令与证据。
历史截图和历史运行结果不自动代表后续代码版本；未执行项必须显式标记
`NOT_RUN`。

## 1. 环境

| 项 | 值 |
| --- | --- |
| 日期（本地 Asia/Shanghai） | 2026-12-14 |
| 实施基线 `main` | `93e7f67b38070dc198fc9b54e329ce35c59c22fa`（PR #5 合并后） |
| 功能分支 | `feat/theme-vscode-20261214` |
| OS | Windows（x64，DPI 120，显示器工作区 1536×912） |
| Node.js | `v24.18.0` |
| pnpm | `10.34.10` |
| VS Code（真实主机验证） | `1.150.0`，commit `c1c08d4bc39acf595a956a93846b9cd257d466af` |
| 隔离 Profile | 每次运行新建 `%TEMP%\ssn-theme-*`；运行后删除 |
| 扩展 ID / 版本 | `odango-chan.skill-studio-theme` / `0.1.0` |

## 2. 静态检查与打包

| 命令 | 退出码 | 结果 |
| --- | --- | --- |
| `pnpm install --frozen-lockfile` | 0 | Lockfile 一致；干净安装后 Windows Biome native binary 可执行（E2E 复验） |
| `pnpm run check` | 0 | typecheck + vitest（4 tests）+ Biome（24 files）+ `build:smoke` + `check:theme`（19 tests）全部通过 |
| `node scripts/theme-vscode/validate-theme.mjs --json` | 0 | `ok: true`；1 套主题、141 个颜色、16 条 token 规则、26 项 semantic token；旧 fixture 134 色全部保留 + 7 个记录在案的 ADAPT token；旧 fixture 的 Git blob / SHA-256 被强校验 |
| `node --test tests/theme-vscode/*.test.mjs` | 0 | 19 pass / 0 fail；含缺主题文件、路径逃逸、错误 label/uiTheme、非法 hex、丢旧 token、未登记新 token、语法/语义 token 被改、加入 `main`/dependencies、Manifest/Theme JSON 非法、网络资源、缺 README/打包排除规则、旧 fixture 缺失/漂移等 17 个负例 |
| `pnpm run test:theme-package` | 0 | `vsce` 真实打包成功；VSIX 6 个 entry、6807 bytes；打包内 theme JSON 与仓库源文件逐字节一致；Manifest 无 `main`；`evidence/**` 未进入 VSIX |
| 同一命令重复执行 | 0 | 退出码和 entry 内容稳定；VSIX 字节级 SHA256 每次不同（`vsce` zip 时间戳），因此不把 SHA256 当作可复现构建哈希 |

打包限制：`vsce` 4.1.1；未签名（`@vscode/vsce-sign` 的 install script 被 pnpm 忽略），
本 Demo 不发布 Marketplace，`*.vsix` 由 `.gitignore` 排除。

## 3. 真实 VS Code 安装 / 切换 / 卸载（TH-01）

命令：

```text
node scripts/theme-vscode/verify-vsix-install.mjs --json
```

隔离 Profile 中只用真实 VS Code CLI 安装**主题 VSIX**；Test Host 所需的
`tests/fixtures/theme-vscode-host` 只提供测试入口，不含产品代码，不构成主题依赖。

| 步骤 | 实际结果 |
| --- | --- |
| 1. 干净 Profile 安装 VSIX | `Extension 'skill-studio-theme-0.1.0.vsix' was successfully installed.` |
| 2. 出现在原生扩展列表 | `--list-extensions --show-versions` 输出 `odango-chan.skill-studio-theme@0.1.0` |
| 3. 安装后的 payload | 解包目录 `odango-chan.skill-studio-theme-0.1.0`；安装后的 Manifest 仍只有 1 个 `contributes.themes`，无 `main`；安装后的 theme JSON 颜色数 141、token 规则 16 |
| 4. 原生主题加载 + 切换 | Extension Host 中 `getExtension()` 可发现；`isActive === false`（声明式主题不需要激活入口）；把 `workbench.colorTheme` 设为 `SKILL Studio Light` 后 `activeColorTheme.kind === Light`；再切到内置 `Dark 2026` 后 `kind === Dark` |
| 5. 卸载 | `--uninstall-extension` 成功；扩展列表为空 |
| 6. 卸载后不影响其他主题 | 卸载后 Extension Host 再次启动：主题扩展不可发现；仍可选内置 `Dark 2026` 且 `kind === Dark` |
| 7. 不依赖 DSH / B / C | Manifest 无 `main`/`browser`/activationEvents/dependencies；Profile 中只有主题 VSIX（Test Host 为测试 fixture）；未启动 DSH |

事实 JSON 关键字段（该次运行的 VSIX SHA256 只用于定位本次产物，不代表可复现哈希；
机器可读的脱敏副本见 [`host-verification.json`](host-verification.json)）：

```json
{
  "vsixBytes": 6807,
  "installedExtensions": ["odango-chan.skill-studio-theme@0.1.0"],
  "installedThemeColorCount": 141,
  "installedThemeTokenRuleCount": 16,
  "extensionHost": "PASS",
  "uninstalled": true,
  "installedDirectoryCleanup": "leftover-files-cleaned-by-vscode-on-next-start",
  "extensionHostAfterUninstall": "PASS"
}
```

说明：Windows 上卸载后 VS Code 保留了扩展文件目录并把注册表清空（CLI 列表为空），
VS Code 会在下一次启动时清理该目录；这不影响“卸载后主题不可用/其他主题正常”的结论。

宿主测试的 API 限制：VS Code 公开 API 只暴露 `activeColorTheme.kind`
（Light/Dark/HighContrast），不暴露主题 label。因此自动断言证明的是
“设置被写入 + 对应 light/dark 主题成为 active”；主题身份另外由截图 04（原生列表
含 **SKILL Studio Light**）与 `inspect().globalValue` 提供证据。未使用私有 API。

Windows CLI 路径处理：`verify-vsix-install.mjs` 不再通过 `.cmd` + shell 拼接，
而是用 `Code.exe` + `ELECTRON_RUN_AS_NODE=1` 直接调用真实 `cli.js`。已手工用包含
空格的 profile 路径验证安装/列表成功（`--extensions-dir`、`--user-data-dir`）。
残余限制：Extension Host 启动依赖 `@vscode/test-electron`，其 `launchArgs` 由上游以
shell 拼接，`%TEMP%` 路径含空格时宿主测试不保证；CI 与默认 Windows TEMP/仓库路径
均无空格，本轮不把该上游限制当作产品缺陷。

**TH-01 状态：`PASS`（真实 VS Code 1.150.0，隔离 Profile）。**

## 4. 真实截图与视觉检查（TH-02）

截图来自真实 VS Code 窗口（隔离 Profile，已安装 VSIX），不是旧截图或网页 mock。
生成命令：

```text
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/theme-vscode/capture-evidence.ps1
```

该命令使用 `PrintWindow` 直接截取窗口；UI 状态由已安装的 evidence-only driver 扩展
通过公开 VS Code 命令/设置驱动（不改 DOM、不注入 CSS），窗口标题为普通
`theme-vscode-demo - Visual Studio Code`，不是 Extension Development Host。

| 截图 | 覆盖点 |
| --- | --- |
| [01-editor-yaml-selection-light.png](screenshots/01-editor-yaml-selection-light.png) | YAML 语法高亮、当前行、绿色选中区域、Activity Bar、Side Bar、Explorer、Tab、Minimap |
| [02-editor-python-syntax-light.png](screenshots/02-editor-python-syntax-light.png) | Python 语法/语义高亮：注释、关键字、字符串、数字、函数、类型、decorator |
| [03-markdown-preview-light.png](screenshots/03-markdown-preview-light.png) | 原生 Markdown Preview：标题、正文、引用、表格、行内代码、代码块；与 Source 左右对照（PR #14 新 CSS 前的历史基线，不作为 TH-10 视觉证据） |
| [04-native-theme-picker.png](screenshots/04-native-theme-picker.png) | 原生 `Preferences: Color Theme` 列表中出现并选中 **SKILL Studio Light** |
| [05-problems-error-warning.png](screenshots/05-problems-error-warning.png) | JSON 语法错误（Trailing comma）+ `.vscode/settings.json` schema warning；Problems 面板、Explorer 错误/警告徽标 |
| [06-find-widget-focus.png](screenshots/06-find-widget-focus.png) | 编辑器内 Find 控件获得焦点时的 focus border |
| [07-built-in-dark-theme-switch.png](screenshots/07-built-in-dark-theme-switch.png) | 切到内置 `Dark 2026` 后的真实窗口，用于证明主题切换由 VS Code 原生机制完成 |

截图内固定区域采样（`PrintWindow` 抓取，采样均避开文字/图标；原值见
[sampled-colors.json](screenshots/sampled-colors.json)）：

| 采样点 | 截图值 | 主题 token / 说明 |
| --- | --- | --- |
| `editor.background` | `#FFFFFF` | 主题 `editor.background` 同为 `#FFFFFF` |
| `sideBar.background` | `#FFFFFF` | 主题 `sideBar.background` 同为 `#FFFFFF` |
| `activityBar.background` | `#FFFFFF` | 主题 `activityBar.background` 同为 `#FFFFFF` |
| `markdown.preview.background` | `#FFFFFF` | 原生 Preview 使用 editor 背景 |
| `dark.editor.background` | `#121314` | 内置 `Dark 2026` 的值，不是本主题 token（用于切换对比） |

宿主环境中的 `workbench.statusBar.visible` 解析为 `true`（见
[environment.json](screenshots/environment.json)），但这台 VS Code 1.150.0 的窗口
**没有渲染底部 Status Bar**（同一窗口的欢迎页也没有；非主题导致）。因此本轮没有
Status Bar 的真实截图，**不做视觉 PASS 声明**。

### TH-02 逐项状态

| 检查点 | 状态 | 依据 / 说明 |
| --- | --- | --- |
| 编辑器背景、前景、光标 | `PASS` | 截图 01/02/03；光标颜色 `#087E72` 由主题 JSON 提供，静态断言覆盖 |
| 当前行与选中区域 | `PASS` | 截图 01：当前行 `#F7FAFC`、选中区域 `#CDEDE2` |
| 语法高亮 | `PASS` | 截图 01/02/03；16 条 token 规则逐字保留 |
| 语义高亮 | `PASS`（映射）/ `PENDING_VISUAL_CONFIRMATION`（Screenshot 证据） | 26 项 semanticTokenColors 逐字保留；当前 Profile 未安装语言服务，截图不能独立证明每个 semantic token 的实际着色 |
| 侧边栏与 Workbench | `PASS` | 截图 01/05/06；Activity Bar、Explorer、Tab、Editor Group 颜色可见 |
| Status Bar | `PENDING_VISUAL_CONFIRMATION` | 本机 VS Code 1.150.0 窗口未渲染 Status Bar；颜色只在主题 JSON/静态断言中确认 |
| Markdown 正文、引用、表格、代码块 | `PASS`（旧基线可读性）/ `PENDING_VISUAL_CONFIRMATION`（PR #14 新 CSS 的最终视觉） | 截图 03 是 PR #14 前历史基线；7 个 ADAPT preview token 和新 CSS 仍需 TH-10 真实窗口确认 |
| 错误、警告、焦点 | `PASS` | 截图 05（错误 + 警告）、06（焦点） |

### 组件例外与视觉偏差

1. **Status Bar 未出现在截图中**：宿主窗口自身的布局行为；`workbench.statusBar.visible`
   为 true。主题仍保留旧版全部 Status Bar 颜色 token，但视觉验收待人工确认。
2. **7 个 ADAPT preview/text token**：`textLink.foreground`、`textLink.activeForeground`、
   `textSeparator.foreground`、`textBlockQuote.background`、`textBlockQuote.border`、
   `textCodeBlock.background`、`textPreformat.foreground`。值来自旧资源，但“在当前
   VS Code 原生 Preview 中的最终观感”未冻结 → `PENDING_VISUAL_CONFIRMATION`。
3. **Explorer 的 `U` 标记**：截图工作区是仓库内 fixture 目录，文件相对仓库是
   untracked；这是真实 Git 装饰（顺便验证 `gitDecoration` 颜色），不是主题异常。
4. **通知浮层**：早期截图曾捕获到 VS Code 的通知 toast；最终截图前用原生
   `notifications.clearAll` 清理，最终 7 张截图无干扰浮层。
5. **未见 Dark 主题**：旧版只有一套经过验证的 Light 主题，本轮不造 Dark 配色。

## 5. 独立性与范围（TH-08 对齐）

| 检查 | 结果 |
| --- | --- |
| 独立安装/卸载 | `PASS`（TH-01 步骤 1/5） |
| 无 TypeScript `main` 入口 | `PASS`（Manifest 与安装后 Manifest 均为 `undefined`） |
| 无 activationEvents | `PASS`（`test:theme-host` 断言 `isActive === false`） |
| 无运行时依赖 | `PASS`（Manifest 无 dependencies；VSIX 只含 manifest/theme/README/LICENSE） |
| 不依赖 DSH / dsh-theme / ca-mode / dsh-for-vscode / package-explorer / skill-python / extension-pack | `PASS`（validator THM-009 扫描 + 安装测试 Profile） |
| 不新增 Theme Manager / 共享 Theme Runtime / 额外扩展 | `PASS`（只有 `extensions/theme-vscode`；evidence helper 只在测试 fixture 中） |
| 不强制全局字体/字号、不改 Workbench | `PASS`（无 body 字体覆盖、无 Workbench CSS；PR #14 仅增加官方 `markdown.previewStyles` 静态样式贡献） |
| Markdown Preview 保持原生 | `PASS`（内置 Markdown Renderer 不变；PR #14 仅通过官方 `markdown.previewStyles` 贡献 CSS） |

## 6. F-01 对齐（根级检查覆盖产品 Workspace）

| 检查 | 位置 |
| --- | --- |
| Manifest 合法性、theme JSON / Preview CSS 合法性、引用路径 | `scripts/theme-vscode/validate-theme.mjs` + `tests/theme-vscode/theme.test.mjs`（PR #14 增加 THM-022 CSS 路径、宿主 Token、外部资源和硬编码色值检查） |
| 负例（能真实发现资源缺失/Manifest 引用错误） | 19 个 `node:test` 用例中的 17 个负例 |
| 独立 VSIX 打包 + 包内资源 | `scripts/theme-vscode/package-theme.mjs`（真实 `vsce` + ZIP 中央目录/内容校验；PR #14 对 Theme JSON 与 Preview CSS 逐字节核对） |
| VS Code 原生主题加载 | `scripts/theme-vscode/verify-vsix-install.mjs` + `tests/theme-vscode/host-test/*.cjs` |
| pnpm Workspace / CI 兼容 | 根 `package.json` 新增 `check:theme`、`test:theme-package`、`test:theme-host`；`pnpm run check` 已包含 `check:theme`；`foundation-check.yml` 增加 theme packaging 与 Windows 安装验收步骤 |

## 7. 未执行 / NOT_RUN

- `NOT_RUN`：VS Code Marketplace 发布、签名、Draft→Ready、合并、Tag。按任务边界禁止。
- `NOT_RUN`：DSH Theme、跨宿主同步、DSH Chat 字体/圆角映射。本轮范围外。
- `PARTIAL`：`pnpm run check:governance` 退出码 1。59 pass / 1 fail / 3 skipped；
  唯一失败是 `tests/governance/agent-entry.test.mjs` 里创建目录符号链接时报
  `EPERM`（当前 Windows 账号无 symlink 权限）。已在 `main@93e7f67` 的独立
  worktree 上重跑同一测试，得到同样的 EPERM，确认属于环境限制、与 Theme diff
  无关；其余治理检查通过。未伪造 PASS。
- `PENDING_VISUAL_CONFIRMATION`：Status Bar 截图、7 个 ADAPT preview/text token、
  语义高亮的逐 token 视觉证据（需要语言服务）。

## 8. A 线原生 Markdown Preview 样式实现（PR #14 · TH-10）

| 项 | 值 |
| --- | --- |
| 日期 | 2026-12-16 |
| 基线 | `main@10bcabb67a4caa2d7d8163e0ed8e08cc414b0711` |
| 分支 | `feat/theme-vscode-markdown-preview-20261216` |
| 已验证 Head | `e8e579eab2eae0d1c4458258ff32c6bbeeb7f072` |
| PR | [#14 · Native Markdown Preview styling](https://github.com/odango-chan/skill-studio-next/pull/14)，OPEN / Draft |
| CI | [TypeScript Foundation run](https://github.com/odango-chan/skill-studio-next/actions/runs/49748583235) PASS；[governance-check](https://github.com/odango-chan/skill-studio-next/actions/runs/49748583248) PASS |

本轮实际验证：

- Windows + Ubuntu：strict typecheck、unit tests、Biome、VS Code test build、重复检查、Theme Plugin artifact freshness / package / evidence redaction 全部 PASS。
- `node --test tests/theme-vscode/*.test.mjs`：23 pass / 0 fail。
- `pnpm run test:theme-package`：真实 `vsce` 打包 PASS；VSIX 7 entries / 8538 bytes；其中包含 `extension/styles/markdown-preview.css`（4350 bytes）；Theme JSON 与 Preview CSS 均逐字节核对。
- Windows 真实 VS Code Extension Host：PASS；安装后的扩展 Manifest 声明 `markdown.previewStyles`，CSS 文件存在且使用当前宿主 Token；测试实际打开 VS Code 内置 Markdown Preview Webview。
- Windows 真实 VS Code 安装 / 主题切换 / 卸载验收：PASS；安装后的 Preview CSS 为 4350 bytes；主题扩展保持声明式，卸载后主题不可用且内置主题仍可用。
- `.gitattributes` 为 CSS 固定 LF，避免 Windows autocrlf 导致跨平台验证差异。

**TH-10 状态：`PARTIAL`。** 已证明官方 Preview 样式贡献注册、VSIX 包含 CSS、安装后资源存在、真实 Host 成功打开内置 Preview；但尚未取得 PR #14 新 CSS 的真实窗口截图 / computed-style 证据，也未完成 SKILL Studio Light、内置 Dark、High Contrast 对照，以及用户 `markdown.styles` 覆盖、Preview 字体设置、表格横向溢出、代码复制与链接导航的视觉验收。截图 03 是 PR #14 前历史基线，不作为本轮新 CSS 的视觉证据。不得将 TH-10 标记为完整 PASS。

VS Code 当前上游实现将扩展贡献的 `previewStyles` 放在 `markdown.styles` 用户样式之前：
[documentRenderer.ts](https://github.com/microsoft/vscode/blob/main/extensions/markdown-language-features/src/preview/documentRenderer.ts#L236-L245)。
本 CSS 不使用 `!important`；用户覆盖优先级已有源码依据，但仍未在真实 Host 中做计算样式验证。

本轮未修改 `main`，未合并 PR，未转 Ready，未打 Tag 或发布。

## 9. 首轮用户视觉验收问题修正（PR #14 · VSIX 0.1.1）

| 项 | 值 |
| --- | --- |
| 日期 | 2026-12-16 |
| 分支 | `feat/theme-vscode-markdown-preview-20261216` |
| Head | `55f4b101d3d4023b3d6f917858d0df3801876b85` |
| PR | [#14 · Native Markdown Preview styling](https://github.com/odango-chan/skill-studio-next/pull/14)，OPEN / Draft |
| Windows CI | [TypeScript Foundation run](https://github.com/odango-chan/skill-studio-next/actions/runs/49752667658) PASS |
| Governance | [governance-check](https://github.com/odango-chan/skill-studio-next/actions/runs/49752667633) PASS |
| 用户反馈 | H1/H2 标题颜色仍像正文黑色；表格右侧存在未填满的空白区域。 |

本轮根因与修正：

- H1/H2 原规则明确使用 `--vscode-editor-foreground`，因此 Markdown Preview 没有呈现旧版设计中的主题强调色。候选 0.1.1 改为使用当前宿主 `--vscode-textLink-foreground`；H3 保留 `--vscode-focusBorder` 左侧强调线。颜色仍来自活动宿主，不新增第二套色板。
- 表格原规则沿用旧版 `width: max-content; min-width: 100%; max-width: 100%`。候选 0.1.1 改为 `width: 100%`，并保留表格自身 `overflow-x: auto`、单元格宽度约束和 GFM 对齐，不改变页面正文宽度与 Preview 字体设置。
- `tests/theme-vscode/theme.test.mjs` 增加 H1/H2 强调色 Token 与表格 100% 宽度的回归断言；测试总数仍为 23。

实际验证：

- Windows + Ubuntu CI：PASS；strict typecheck、unit tests、Biome、VS Code test build、重复检查、Theme Plugin 检查、VSIX 打包和安装验收均通过。
- `node --test tests/theme-vscode/*.test.mjs`：23 pass / 0 fail。
- VSIX：`skill-studio-theme-0.1.1.vsix`，7 entries / 8563 bytes；内含 `styles/markdown-preview.css`（4446 bytes）。
- Windows 真实 VS Code 1.150.0 Host：安装列表确认 `odango-chan.skill-studio-theme@0.1.1`；141 个主题颜色；Preview CSS 4446 bytes；Extension Host PASS；卸载后 Extension Host PASS。
- 机器可读 Host 证据已更新为本轮 0.1.1 实际运行结果，见 `host-verification.json`。

**TH-10 仍为 `PARTIAL`。** CI 和静态回归断言证明 CSS 规则与包内资源正确，但不证明最终像素布局。仍需用户在真实窗口验收 H1/H2 颜色、表格右侧空白是否消失，以及 Light / Dark / High Contrast、用户字体设置、`markdown.styles` 覆盖、表格滚动和代码复制 / 链接导航。未取得这些视觉证据前不得标记 TH-10 PASS。

本轮未修改 `main`，未合并 PR，未转 Ready，未打 Tag 或发布。

## 10. 第二轮用户视觉验收整改（PR #14 · VSIX 0.1.2）

| 项 | 值 |
| --- | --- |
| 日期 | 2026-12-16 |
| 分支 | `feat/theme-vscode-markdown-preview-20261216` |
| 代码 Head | `2fe42aa31b8d819500db678513f68bf18f2ab947` |
| 格式修正 Head | `7df1f3bdb47457d2dfc80715ccde05aaa3561030` |
| PR | [#14 · Native Markdown Preview styling](https://github.com/odango-chan/skill-studio-next/pull/14)，OPEN / Draft |
| Windows + Ubuntu CI | [TypeScript Foundation run](https://github.com/odango-chan/skill-studio-next/actions/runs/49758560055) PASS |
| Governance | [governance-check](https://github.com/odango-chan/skill-studio-next/actions/runs/49758560139) PASS |
| 用户反馈 | 用户截图确认 H1/H2 已显示绿色；两列表格的外层边框铺满版心，但内部表格网格仍收缩在左侧，右侧留白。 |

### 根因

0.1.1 将外层 `table` 设置为 `display: block; width: 100%; overflow-x: auto`，外层滚动容器因此铺满版心；但浏览器为其内部 `thead/tbody` 生成的匿名表格网格仍按 max-content 宽度收缩。列数较少的两列表格不会自动扩展到容器宽度，所以只把外层设为 100% 不足以解决问题。

### 0.1.2 修正

- 外层 `table` 继续作为宽表格的局部横向滚动容器。
- `thead`、`tbody`、`tfoot` 显式设为同宽的 `display: table; width: 100%; table-layout: fixed` 表格网格，避免匿名网格按内容宽度收缩。
- 表头和正文使用同一列宽算法，首列统一为 16%，确保表头与每行正文严格对齐；GFM 的单元格文本左/中/右对齐属性继续生效。
- 8 列及以上的表格，每列设置 112px 内容宽度；外层容器负责横向滚动，不把滚动扩散到整个 Preview 页面。
- 在内置 Markdown Preview fixture 中新增两列术语表和八列宽表格，覆盖本轮用户截图对应场景及局部滚动场景。
- 在主题单测和真实 Host 检查中增加 row-group 网格、首列比例和宽表格规则断言。

### 独立布局复现

使用本地 Chromium 144，以与 VS Code Preview 相同的 HTML 表格结构和候选 CSS 做布局检查：

- 两列表格：外层宽度约 891.7px，表头与正文网格均约 889.7px；第一列约 170px，第二列约 719px。
- 三列表格：表头与正文网格均约 889.7px；三列分别约 170px、360px、360px。
- 九列表格：内部网格约 1260px；外层可视宽度约 890px，`scrollWidth` 大于 `clientWidth`，横向滚动局限于表格容器。

以上是浏览器布局复现，不替代用户在实际 VS Code 窗口中的最终视觉验收。

### 实际验证

- Windows + Ubuntu CI：strict typecheck、23 项主题单测、Biome、VS Code test build、重复检查、Theme Plugin artifact freshness / package / evidence redaction、VSIX 打包全部 PASS。
- `node --test tests/theme-vscode/*.test.mjs`：23 pass / 0 fail。
- VSIX：`skill-studio-theme-0.1.2.vsix`，7 entries / 9009 bytes；内含 `styles/markdown-preview.css`（5535 bytes）。
- VS Code 1.150.0 Windows 真实 Host：扩展 `odango-chan.skill-studio-theme@0.1.2` 被发现；141 个主题颜色；Preview CSS 5535 bytes；Extension Host PASS；卸载后 Extension Host PASS。
- 真实安装、主题切换、卸载验收：PASS；卸载后扩展列表确认移除。
- 本地 VSIX SHA-256：`beee4d1030723984409758bcafeb8d964c43ff2cf48642ce3a080234f94f106d`。

**TH-10 仍为 `PARTIAL`。** 用户已确认 0.1.1 的标题绿色正确，但本轮表格网格修正尚待用户在真实 VS Code Preview 中验收。仍需补充 Light / Dark / High Contrast 对照、用户 `markdown.styles` 覆盖、Preview 字体设置、GFM 对齐、宽表格局部滚动、代码复制和链接导航的视觉证据。不得仅凭 CI、VSIX 或本地 Chromium 复现将 TH-10 标记为完整 PASS。

本轮未修改 `main`，未合并 PR，未转 Ready，未打 Tag 或发布。

## 11. 第三轮 Markdown Preview 视觉规范补强（PR #14 · VSIX 0.1.3）

| 项 | 值 |
| --- | --- |
| 日期 | 2026-12-16 |
| 分支 | `feat/theme-vscode-markdown-preview-20261216` |
| 基线 Head | `8b5dc0e6a1cb7ee8158561801f2c3ba6a91a2cca` |
| PR | [#14 · Native Markdown Preview styling](https://github.com/odango-chan/skill-studio-next/pull/14)，OPEN / Draft |
| 候选版本 | `0.1.3` |
| 验证状态 | Windows / Ubuntu CI、VSIX 打包、Windows 真实 Host 安装/卸载 PASS；用户视觉验收仍待补，TH-10 PARTIAL |

### 设计与实现

- 标题层级保持明确：H1/H2 使用当前宿主强调色；H3 使用宿主正文色和粗体，保留 `focusBorder` 左侧标识；H4–H6 继续继承宿主正文色与原生字号层级。
- 表格表头由中性浅底调整为浅品牌色：使用 CSS `color-mix()` 将当前宿主 `textLink.foreground` 与 `editor.background` 混合 7%；不增加 Color Theme JSON Token、不复制十六进制色板。High Contrast 使用宿主对比表面，强制颜色模式使用系统 Canvas / CanvasText。
- 代码高亮机制经核对：VS Code 内置 Markdown Renderer 的 fenced code 使用 Highlight.js，而不是编辑器的 TextMate `tokenColors` / `semanticTokenColors`。本轮为 Preview 的 `hljs-*` 类补充宿主 Token 映射，使用 Terminal ANSI、文本和 Git 语义颜色；编辑器现有 16 条 TextMate 规则、26 项语义规则及 141 个主题颜色保持不变。
- Markdown Preview fixture 增加 Python 与 YAML 代码块，覆盖注释、关键字、类型、函数、字符串和数字；主题单测与真实 Host 静态检查补充表头 tint、High Contrast、Preview 语法映射断言。
- 本轮不改 Markdown Renderer、解析器、语言扩展、复制按钮、链接导航或用户字体设置；不修改 B DSH Theme、C 集成和 `main`。

### CI 与真实 Host 验证（2026-12-16）

- TypeScript Foundation candidate：[run 49765369480](https://github.com/odango-chan/skill-studio-next/actions/runs/49765369480)；Windows 与 Ubuntu jobs 全部 PASS，包括 strict typecheck、23 项主题单测、Biome、VS Code test build、重复检查、Theme Plugin freshness/package/evidence redaction、VSIX packaging。
- Governance：[run 49765369364](https://github.com/odango-chan/skill-studio-next/actions/runs/49765369364) PASS。
- VSIX：`skill-studio-theme-0.1.3.vsix`，7 entries / 9866 bytes；SHA-256 `722dea95551316ba40cca223694d4314aeaac84161fb42a1a94b8587b6d69edf`；内含 Markdown Preview CSS 10399 bytes。
- Windows VS Code 1.150.0 真实 Host：安装列表 `odango-chan.skill-studio-theme@0.1.3`；141 个主题颜色、16 条 TextMate token 规则；Extension Host PASS；卸载后 Extension Host PASS；卸载状态确认 true。
- GitHub Actions 手工验收包：[artifact 16982723276](https://github.com/odango-chan/skill-studio-next/actions/runs/49765369480)，保留至 2026-12-23；已核对 ZIP 内含上述 0.1.3 VSIX。
- 以上只证明包构建、宿主安装/切换/卸载与静态样式接入；不代表表头色感、代码语法辨识或 Light/Dark/High Contrast 的最终视觉验收通过。

### 验证边界

- 代码、测试和 VSIX 由 PR #14 后续 CI 验证；实际 VS Code Light / Dark / High Contrast 视觉仍须人工复验。
- 需要重点确认浅绿色表头是否足够克制、Python/YAML 代码块的关键语法角色是否清楚、Dark 与 High Contrast 下对比是否充分，以及用户 `markdown.styles` 覆盖仍然生效。
- TH-10 保持 `PARTIAL`，不能以 CSS 静态断言、CI 或本地布局复现代替真实窗口验收。
- 本轮未合并、未转 Ready、未打 Tag、未发布。

## 12. 第四轮 Markdown Preview 自适应列宽试验（PR #14 · VSIX 0.1.4）

| 项 | 值 |
| --- | --- |
| 日期 | 2026-12-16 |
| 分支 | `feat/theme-vscode-markdown-preview-20261216` |
| 验证 Head | `4903a65cf6bc230f128dee3982349a03ea7d8a9c` |
| PR | [#14 · Native Markdown Preview styling](https://github.com/odango-chan/skill-studio-next/pull/14)，OPEN / Draft |
| 候选版本 | `0.1.4` |
| 验证状态 | Windows / Ubuntu CI、23 项主题单测、VSIX 打包、Windows VS Code 1.150.0 真实 Host、安装/主题切换/卸载及 Governance 全部 PASS；TH-10 等待用户真实窗口视觉复验 |

### 设计与实现

- 移除按列数设置的首列 16% 与 8 列以上每列 112px 固定宽度规则。
- 表格改用 CSS Grid；`thead`、`tbody`、`tfoot` 与各 `tr` 使用 Subgrid，共享同一列轨道，保证表头与正文对齐。
- 首列按内容宽度收缩，最大 28ch；三列及以上时第二列也按内容宽度收缩，最大 36ch；其余列弹性分配，最小 104px；单元格最小 84px。
- 两列表格的第二列填充剩余空间；单列情况填满可用宽度；超宽表格仅在自身容器内横向滚动，不引起 Preview 页面级横向溢出。
- 保留原生 Markdown Renderer、表格语义、GFM 左/中/右对齐、主题 Token、用户 Preview 字体设置与 `markdown.styles` 覆盖优先级；未增加运行时依赖或新的色板。
- 主题单测与 Host 静态检查覆盖 Grid/Subgrid、软宽度上限、2/3/4/8 列样例和局部滚动规则。

### 独立 Chromium 144 布局复现

在与 VS Code Markdown Preview 相同的原生 HTML 表格结构中验证：

- 800px 窗口：两列表格列宽约 133px / 593px；三列表格约 112px / 91px / 523px；四列表格约 156px / 280px / 145px / 145px。
- 八列表格列宽为 84px、84px 及六列各 104px；内部内容宽度约 792px，大于可视宽度约 726px，横向滚动局限于表格。
- 420px 窄窗口：两列表格约 133px / 213px；四列和八列表格仅在自身容器内滚动，页面 body 的 scrollWidth 约 380px，小于 420px 视口宽度。
- 逐列对比确认表头与正文的 X 坐标及宽度一致；Chromium accessibility snapshot 仍暴露 table / rowgroup / row / columnheader / cell 语义。

以上是独立浏览器布局复现，不替代用户在实际 VS Code 窗口中的最终视觉验收。

### CI 与真实 Host 验证（2026-12-16）

- TypeScript Foundation candidate：[run 49775307417](https://github.com/odango-chan/skill-studio-next/actions/runs/49775307417)；Windows 与 Ubuntu jobs 全部 PASS，包括 strict typecheck、23 项主题单测、Biome、VS Code test build、重复检查、Theme Plugin freshness/package/evidence redaction、VSIX packaging。
- Governance：[run 49775307429](https://github.com/odango-chan/skill-studio-next/actions/runs/49775307429) PASS。
- VSIX：`skill-studio-theme-0.1.4.vsix`，7 entries / 10125 bytes；SHA-256 `6982fceea1c6f1f87387fe3dfee449d29e0ea993411c61438679e4f0031ec448`；内含 Markdown Preview CSS 12395 bytes。
- Windows VS Code 1.150.0 真实 Host：安装列表 `odango-chan.skill-studio-theme@0.1.4`；141 个主题颜色、16 条 TextMate token 规则；Preview CSS 12395 bytes；Extension Host PASS；安装/主题切换/卸载 PASS；卸载后 Extension Host PASS，`uninstalled=true`。
- GitHub Actions 验收包：[artifact 16986862897](https://github.com/odango-chan/skill-studio-next/actions/runs/49775307417)，保留至 2026-12-23；ZIP 大小 9794 bytes，内含 0.1.4 VSIX。

### 验证边界

- 0.1.4 的工程、包和真实 Host 安装/卸载检查通过，但这不等于表格列宽观感已被用户验收。
- 请在实际 VS Code Preview 中检查两列/三列/四列/八列样例、不同窗口宽度、表头/正文对齐、GFM 对齐、局部横向滚动和页面无横向溢出。
- 仍需确认 Light / Dark / High Contrast 下的整体观感，以及用户 `markdown.styles`、Preview 字体设置、代码复制和链接导航无回归。
- **TH-10 保持 `PARTIAL`**；本轮未合并、未转 Ready、未打 Tag、未发布。

## 13. 第五轮 Markdown Preview 列宽对称化（PR #14 · VSIX 0.1.5）

- 日期：2026-12-17；整改基线 `6ab263eec99a1ed894a21e98c8c267876c2876ac`。
- Owner 在 0.1.4 使用中报告：三列 h2c 对照表中，仅有状态图标的中间列反而最宽。
- 取消首列 28ch、第二列 36ch 和其余列 1fr 的位置相关策略。所有列使用同一
  `minmax(84px, auto)` 轨道，先按内容自适应，剩余空间再自然分配；不按状态词、
  图标或列序号做特殊处理。保留共享 Subgrid、局部横向滚动及原有表头色、代码高亮。
- 新增原报告表格及状态列换位样例；更新主题单测、真实 Host 静态断言、打包候选版本。
- 本地 Node v24.24.0：`node scripts/theme-vscode/validate-theme.mjs --quiet` PASS；
  `node --test tests/theme-vscode/*.test.mjs` 23 PASS / 0 FAIL；
  更新的打包及 Host 脚本 `node --check` PASS。
- 本地未安装可运行的 Chromium / VS Code / vsce；真实布局、Host 和 VSIX 打包在本地
  均为 NOT_RUN，等待本轮 CI / 实际 VS Code 窗口确认。静态检查不代表布局观感验收。
- TH-10 保持 PARTIAL；不合并、转 Ready、发布或打 Tag。

## 14. 第六轮 Markdown Preview 表头色与原生 Chat 对齐（PR #14 · VSIX 0.1.6）

- 日期：2026-12-17；整改基线 `53e16ca478927929bb62f40e217fcac026a20bf9`。
- 0.1.5 CI 已通过（Windows / Ubuntu、打包、真实 VS Code Host 安装/切换/卸载），
  [run 49949754954](https://github.com/odango-chan/skill-studio-next/actions/runs/49949754954)；
  Owner 已在实际 Preview 窗口确认列宽可接受，本轮不再更改布局。
- Owner 发现表头与原生 Copilot 信息框存在色差。经核对 VS Code 1.150.0
  [chatInputNotice.css](https://github.com/microsoft/vscode/blob/1.150.0/src/vs/workbench/contrib/chat/browser/widget/input/media/chatInputNotice.css)，
  信息框使用 `focusBorder` 的 6% 与 Chat/input 背景色混合。
- 表头静态 CSS 改为相同规则；Preview 缺失 Chat/input 背景 Token 时回退到 editor.background。
  不改主题 JSON、H1/H2、链接、高对比覆盖、列宽或其他样式。
- 本地校验与 23 项主题单测 PASS；更新的脚本语法检查 PASS。
  本地真实宿主和视觉复验 NOT_RUN；本轮 CI 及 Owner 实际窗口确认待补。
- TH-10 仍为 PARTIAL；保持 PR OPEN / Draft，不合并、转 Ready、发布或打 Tag。

## 15. 第七轮全场景视觉一致性审计与证据校准（PR #14 · VSIX 0.1.6）

| 项 | 值 |
| --- | --- |
| 日期 | 2026-12-17 |
| 审计基线 | PR #14 Head `b7d1a7a03c376d9bbb7b13f6e045ecb135603cd2` |
| 候选版本 | `0.1.6` |
| 审计范围 | VS Code Workbench、Editor、TextMate/Semantic、Markdown Preview、Search/Problems/Terminal/Diff/SCM、交互状态 |
| 结论 | 未发现需要推翻现有 Light 视觉体系的证据；发现证据版本滞后、场景覆盖缺口及若干对比度风险项 |

### 本轮核实的 0.1.6 真实 CI / Host 证据

- TypeScript Foundation：[run 49951048132](https://github.com/odango-chan/skill-studio-next/actions/runs/49951048132)；Windows / Ubuntu 均 PASS。Windows job 的严格类型检查、主题单测、Biome、VS Code test build、重复检查、主题插件新鲜度/打包/证据脱敏、VSIX 打包、真实 Extension Host smoke、安装/主题切换/卸载全部 PASS。
- Governance：[run 49951048192](https://github.com/odango-chan/skill-studio-next/actions/runs/49951048192) PASS。
- VSIX：`skill-studio-theme-0.1.6.vsix`，7 entries / 10110 bytes；SHA-256 `1e5210b46bd6fd0a9d197102b7262bafb2705bd70fc3d3fb26957dc0c36f03ed`；Markdown Preview CSS 11924 bytes。
- Windows VS Code 1.150.0 Host：安装版本 `odango-chan.skill-studio-theme@0.1.6`；141 个主题颜色、16 条 TextMate 规则；Extension Host PASS；卸载后 Extension Host PASS；`uninstalled=true`。
- Actions artifact：[17068108951](https://github.com/odango-chan/skill-studio-next/actions/runs/49951048132)，ZIP 9776 bytes，SHA-256 `68fcb81ad314a671da3037a75a77e4caafbac3af6b296f60f2ce8db38cf8c34a`，截至 2026-12-24 可用。
- `host-verification.json` 已按上述可追溯证据更新。该 Host smoke 证明安装、主题贡献、Preview Webview 打开及卸载路径，不等于已完成全部视觉截图验收。

### 全场景视觉矩阵

详细矩阵见 [visual-audit-matrix.md](./visual-audit-matrix.md)。现有截图覆盖编辑器 YAML/Python、旧版 Markdown Preview、主题选择器、Problems、Find Focus 和内置 Dark 切换；截图集尚未覆盖 0.1.6 Preview 最终样式、High Contrast、Terminal、Diff、SCM、Quick Pick/Command Palette、Status Bar 可见画面及全部交互状态。旧截图仅作为历史证据，不得当作 0.1.6 最终视觉验收。

### 对比度风险筛查（静态 Token 配对，不是完整 WCAG 合规结论）

按当前主题 JSON 中的实际前景/背景 Token 配对计算：

| 前景 / 背景 Token | 对比度 | 筛查 |
| --- | ---: | --- |
| `editorLineNumber.foreground` / `editor.background` | 2.37:1 | 弱对比，需结合实际字号/用途检查 |
| `tab.inactiveForeground` / `tab.inactiveBackground` | 2.85:1 | 弱对比，建议人工复核 |
| `breadcrumb.foreground` / `editor.background` | 2.95:1 | 弱对比，建议人工复核 |
| `disabledForeground` / `input.background` | 2.67:1 | Disabled 语义允许弱化，但需确认仍可辨识 |
| `descriptionForeground` / `editorWidget.background` | 4.17:1 | 接近 AA，普通文本需复核 |
| `errorForeground` / `editor.background` | 4.10:1 | 普通文本场景略低；图标/非文本用途另判 |
| `editorInfo.foreground` / `editor.background` | 4.35:1 | 普通文本场景略低 |
| `focusBorder` / `editor.background` | 2.96:1 | 焦点指示器边界风险，需在实际控件边界检查 |
| `textLink.foreground` / `editor.background` | 4.96:1 | 通过普通文本参考值 |
| `statusBar.foreground` / `statusBar.background` | 8.24:1 | 通过普通文本参考值 |

上述仅为静态配对筛查：不同组件可能使用不同真实背景、字号、粗细、透明度和非文本语义；不能直接据此改色或宣称整套主题通过/不通过 WCAG。后续只对真实可见且影响可读性的组件提出最小修正，不破坏旧版 134 项颜色逐字继承，任何变更需补真实 Host 对照。

### 当前结论与后续动作

1. PR #14 当前包版本为 0.1.6；此前 Host JSON 停留在 0.1.4，已校准。
2. README、迁移矩阵及历史 Round 记录保留其当时版本事实；不得将历史数据改写成当前结果。
3. 需要用户在实际 VS Code 窗口完成 0.1.6 的 Light / 内置 Dark / High Contrast、Preview 字体和 `markdown.styles` 覆盖、GFM 对齐、复制/链接、Status Bar 等人工检查。
4. 自动化/视觉补测矩阵已单独建立；未执行的场景保持 `NOT_RUN` / `PARTIAL`。
5. TH-02 仍 PARTIAL；TH-10 仍 PARTIAL。未发行 A Dark；不修改 B/C，不合并、不转 Ready、不打 Tag、不发布。

本轮不调整 141 项颜色、16 条 TextMate 规则或 Preview CSS 色值；对比度筛查项作为待人工核验风险登记。

### 0.1.6 证据包再校准（审计矩阵 / README 同步后）

- 最新文档同步提交后重新运行 [Foundation run 49958945172](https://github.com/odango-chan/skill-studio-next/actions/runs/49958945172)：Windows / Ubuntu PASS；23 项主题单测 PASS；VSIX 打包 PASS；Windows 真实 Extension Host、安装/主题切换/卸载 PASS；Governance [run 49958945385](https://github.com/odango-chan/skill-studio-next/actions/runs/49958945385) PASS。
- 该次重新打包的 0.1.6 VSIX 为 10186 bytes / 7 entries，SHA-256 `279bb36563aebf24bb88884698d493bd68602fe8902453be1c003a54dc610ac3`；Markdown Preview CSS 11924 bytes。
- 当前 Actions artifact：[17072412758](https://github.com/odango-chan/skill-studio-next/actions/runs/49958945172)，ZIP 9856 bytes，SHA-256 `bc8ccf3788c9f45e9d4520baf615494616e65d516e89b55cdb11e83a26438343`，截至 2026-12-24 可用。
- `host-verification.json` 以本次真实 Host job 的日志、VSIX hash 和 artifact id 校准。此后若仅更新 evidence/Markdown 文档，不改变 VSIX 内容；如修改 README、主题 CSS、manifest 或其他打包资源，必须重新生成 VSIX 并再次校准其哈希。
- 仍仅证明 CI / 包 / Host 生命周期，不代表 Light / Dark / High Contrast 等人工视觉检查完成。TH-02 / TH-10 保持 PARTIAL。

## 16. 0.1.7 Light contrast remediation implementation

- Baseline: 0.1.6 real-host evidence collected in VS Code 1.151.0, 144 PNGs, evidence commit `2f8846eceeda27898eee1abe5cb28505b60520a2`.
- Scope: F-01 through F-04, plus F-06 link-hover and the additional ANSI Red / Blue / Cyan findings. F-05 Bright ANSI host fallback is resolved in source by explicit theme tokens. F-07 High Contrast table surface remains an intentional P3 host-specific exception; no change in this patch.
- Theme candidate bumped to `0.1.7`. The 0.1.6 screenshots remain immutable before-state evidence.
- 13 legacy UI/terminal color values plus the pre-existing adapted `textLink.activeForeground` value were explicitly adjusted based on measured component roles; all 134 legacy color keys remain present. Three TextMate foregrounds and five semantic foreground values were adjusted; no scopes/selectors were added, removed or reordered. Eight Bright ANSI color tokens were added.
- Candidate target ratios on the recorded Light surfaces: UI text 4.86–5.21:1; Activity Bar inactive icon 4.61:1; focus border 4.73:1; comment 5.21:1; punctuation 4.97:1; type 5.82:1; ANSI normal and bright palette 4.56–13.13:1. These are static candidate calculations, not host acceptance.
- Added regression tests assert the exact approved legacy override set, all 16 ANSI roles >=4.5:1 on `terminal.background`, measured ordinary UI text >=4.5:1, icon/focus >=3:1, and measured syntax roles >=4.5:1.
- Real VS Code 1.151.0 re-capture, visual color-role review and Owner acceptance remain NOT_RUN until the new VSIX is installed and the targeted scenarios are recaptured.
- PR #14 remains OPEN / Draft; no merge, Ready conversion, tag or release.


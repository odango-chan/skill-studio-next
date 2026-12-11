# SKILL Studio Next 架构图集 · v0.6

> 目标架构设计稿 · 六张图 + 总览页 + 统一设计规范 + ARCH-D 覆盖矩阵 + 验证证据
> 依据：2026-12-11 已确认的 v0.6 设计基线（`sources/v0.6-architecture-baseline.md`）
> 生成日期：2026-12-11 · 语言：中文为主，产品 / 技术名保留英文
> 状态：**目标架构，非实现快照**。目标仓库 `main` 当前只有 README 与品牌资产，产品实现尚未开始。

## 1. 这是什么

本目录是 `odango-chan/skill-studio-next` 仓库的 v0.6 架构图重绘交付物：六张独立图、一张总览页，以及可复现的验证证据。

- 入口页面：[`index.html`](index.html)（浏览器打开；含六图缩略图、阅读顺序、复核与证据链接）
- 每张图同时提供：可交互 HTML、高清 PNG、浅色主题 SVG、可编辑 JSON
- 六图使用同一套编号、术语、颜色与线型口径（见 [`00-design-spec.md`](00-design-spec.md)）
- 本目录**不覆盖** v0.5 历史交付：v0.5 图集保留在目标仓库 `archive/architecture-diagrams-20261211` 分支的 `artifacts/skill-studio-next-architecture/`

与 v0.5 的关键区别：v0.5 图稿基于 Issue #1 讨论稿（`DSH Cordis Plugin Bundle`、`DSH Companion`、A/B 产品线）；v0.6 基线已确认新的三层结构 —— A 三个独立 VS Code Extension、B 两个独立 DSH Cordis Plugin、C 单一 DSH for VS Code Extension，再加只做组合安装的 Extension Pack。**v0.5 图稿没有作为 v0.6 图稿复用。**

## 2. 文件清单

| 编号 | 主题 | 交互 HTML | 高清 PNG | SVG |
|---|---|---|---|---|
| 图 1 | 总体产品架构 | [`01-overall-product-architecture.html`](01-overall-product-architecture.html) | `01-overall-product-architecture.png`（3972×3888） | `01-overall-product-architecture.svg` |
| 图 2 | A · VS Code Extensions | [`02-a-vscode-extensions.html`](02-a-vscode-extensions.html) | `02-a-vscode-extensions.png`（4728×2984） | `02-a-vscode-extensions.svg` |
| 图 3 | B · DSH Cordis Plugins | [`03-b-dsh-cordis-plugins.html`](03-b-dsh-cordis-plugins.html) | `03-b-dsh-cordis-plugins.png`（3924×3450） | `03-b-dsh-cordis-plugins.svg` |
| 图 4 | C · VS Code / DSH 集成 | [`04-c-vscode-dsh-integration.html`](04-c-vscode-dsh-integration.html) | `04-c-vscode-dsh-integration.png`（4014×3210） | `04-c-vscode-dsh-integration.svg` |
| 图 5 | 安装与部署架构 | [`05-install-and-deployment.html`](05-install-and-deployment.html) | `05-install-and-deployment.png`（2688×3588） | `05-install-and-deployment.svg` |
| 图 6 | 工程架构与代码组织 | [`06-engineering-and-code-organization.html`](06-engineering-and-code-organization.html) | `06-engineering-and-code-organization.png`（3006×2686） | `06-engineering-and-code-organization.svg` |
| 总览 | 整套架构图总览页 | [`index.html`](index.html) | — | — |

辅助文件：

- [`00-design-spec.md`](00-design-spec.md)：图集统一设计规范（编号、术语、颜色、线型、每图边界约定）。
- [`03-arch-d-coverage.md`](03-arch-d-coverage.md)：ARCH-D-01～16 覆盖矩阵 + 逐项指认 + 一致性抽检 + NOT_VERIFIED 清单。
- [`MANIFEST.json`](MANIFEST.json) / [`SHA256SUMS.txt`](SHA256SUMS.txt)：逐字节复核清单（json / html / png / svg / 文档）。
- [`sources/`](sources/)：v0.6 基线快照与目标仓库 README 快照。
- `evidence/`：`finalize` / `deliver` / `validate` / `check` / `browser-check` 回执、真实浏览器截图与 `RUN-RESULTS.json`。
- [`.review/tools/`](.review/tools/)：PNG / SVG 导出、证据采集、总览与 MANIFEST 生成脚本（非交付主文件）。
- [`REVIEW-1.md`](REVIEW-1.md)：第一轮独立复核报告；[`REVIEW-2.md`](REVIEW-2.md)：第二轮整合复核报告。

## 3. 每张图的阅读说明

### 图 1 · 总体产品架构

**回答**：SKILL Studio Next 由哪些职责层组成，如何安装、运行与协作？

- 顶部玫红是 **SKILL Studio Extension Pack**：完整安装入口 = A 侧所需 Extensions + C，只做组合安装（虚线），不包含 B。
- 左侧青蓝为 **A · VS Code Extensions** 边界，含 Package Explorer、Skill Python、VS Code Theme 三个独立 Extension；A 只与 VS Code 宿主发生关系，不连 DSH。
- 右上琥珀为 **C · DSH for VS Code**：一个可独立安装、独立使用的 VS Code Extension，不是独立 Manager 产品。
- 下方为 **受控 DSH 实例**（由 C 创建 / 启动 / 管理，每窗口独立 DSH_HOME / Profile），内含 B 的两块翠绿独立 Plugin：`ca-mode` 与 `dsh-theme`；旁边独立边界是**外部 DSH 实例（ARCH-D-16：不受 C 管理）**，没有任何连线。
- 线型图例：虚线 = 安装 / 组合安装；实线 = 运行 / 结构依赖；绿色强调线 = 关键交互（Chat 请求 / 回复、受控实例的创建与管理）。

### 图 2 · A · VS Code Extensions

**回答**：A 侧有哪些独立 VS Code Extension，彼此是什么关系？

- 三个青蓝节点是三个独立 VS Code Extension：Package Explorer、Skill Python、VS Code Theme；各自独立安装 / 启用 / 卸载，没有总括的 A 插件。
- 绿色强调线 `Skill Python → Package Explorer`：Skill Python 通过 Package Explorer 的**公开扩展接口**协作，方向不可反转；Package Explorer 不装 Skill Python 也能独立只读使用。
- 底部是 VS Code 原生 API 与 Theme Contribution；本地 Package / Resource 文件由 Package Explorer 只读浏览。
- 卡片明确：A 不依赖 DSH 或 C；VS Code Theme 使用 VS Code 原生 Theme Contribution，不与 DSH 主题引擎合并。

### 图 3 · B · DSH Cordis Plugins

**回答**：B 侧有哪些独立 DSH Cordis Plugin，ca-mode 内部是什么结构？

- 只有两个独立 Plugin 边界：`ca-mode` 与 `dsh-theme`；可独立安装、升级、启用、卸载，不强制绑定版本，也不要求组合发行。
- `ca-mode` 内含：Host Half（DSH 侧可选集成接口）、Client Half（Studio UI 执行面）、DSH Studio UI、Source Workbench、Preview / Inspector、Agent Preset、Authoring Skills、Knowledge。
- `dsh-theme` 独立负责 DSH 原生主题注册与应用，与 ca-mode 分开安装；不承担 VS Code 主题。
- 底部为 DSH Host 原生能力（Cordis Plugin API、Workspace / File、Agent / Session、Theme Capability）。
- 图中**没有第三个 Studio / Companion Plugin，也没有 Bundle**；卡片明确不创建 `dsh-studio`、独立 Companion Plugin、B 侧组合发行 Bundle。

### 图 4 · C · VS Code / DSH 集成

**回答**：C 如何在 VS Code 与 DSH 两个宿主之间完成四类跨宿主协作？

- 左侧 VS Code 宿主：VS Code Workspace、VS Code Theme / Font 偏好、VS Code Editor API。
- 中间是 C 的内部模块：Workspace Binding、Theme / Font Mapping、DSH Chat UI、受控实例管理、Editor Bridge、Local Bridge。
- 右侧受控 DSH Host 与 `ca-mode · Host Half`；Host 是 C 创建的实例。
- 四类数据流方向（与基线一致，不可画反）：
  - **Chat 请求 / 回复**：双向（DSH Chat UI → Local Bridge ↔ ca-mode Host Half / DSH Host，绿色强调线成对出现）。
  - **Workspace 上下文**：VS Code → DSH（Workspace → Workspace Binding → Local Bridge → 受控 DSH Host）。
  - **Theme / Font 偏好**：VS Code → DSH（VS Code Theme / Font → Theme / Font Mapping → Local Bridge → 受控 DSH Host）。
  - **文件打开请求**：DSH → VS Code 中央编辑器（ca-mode Host Half → Editor Bridge → VS Code Editor API）。
- 卡片说明：C 是单个 VS Code Extension；Local Bridge 属 C 内部、不是消息总线；受控实例原则 ARCH-D-16；Workspace / Session、两套主题引擎、 VS Code Chat 与 DSH Chat 三组对象都不合并。

### 图 5 · 安装与部署架构

**回答**：从安装 Extension Pack 到显示真实 DSH Chat 的完整链路是什么？

- 安装链 1→6：① 安装 Extension Pack → ② VS Code 安装 A 侧 Extensions + C → ③ 创建当前窗口专属 DSH_HOME / Profile → ④ 分别安装 ca-mode 与 dsh-theme → ⑤ 启动受控 DSH 实例 → ⑥ 建立 Local Bridge 并显示真实 DSH Chat。
- Extension Pack 只安装 A + C，不安装 B；B 由 C 在受控实例中用 DSH 原生机制分别安装。
- 右侧「VS Code 窗口 2（独立隔离）」展示每窗口隔离；底部「外部 DSH（不受 C 管理）」边界没有任何连线，表示 ARCH-D-16 边界。

### 图 6 · 工程架构与代码组织

**回答**：Monorepo 的目录边界如何支撑 A / B / C 独立开发与发布？

- `extensions/`：A 三个 Extension（package-explorer / skill-python / theme-vscode）、C（dsh-for-vscode）、完整安装入口（extension-pack）。
- `dsh/plugins/`：只有 `ca-mode/`（host / client / agent）与 `dsh-theme/`；没有 dsh-studio、companion 或 bundle 目录。
- `packages/` 只放真实需要共享的内部代码；不预建通用包，不建立独立跨宿主契约 Package。
- 根级 `release/`、`scripts/`、`tests/`；本图是目录边界示意，不要求创建尚未存在的目录或代码。

## 4. 相对 v0.5 图稿修复的架构差异

| # | v0.5 图稿（Issue #1 讨论稿） | v0.6 图集（已确认基线） |
|---|---|---|
| 1 | A 是「VS Code Studio」产品线，含 Extension Pack 作为 A 内安装包 | A 是三个独立 VS Code Extension；Extension Pack = A 侧所需 Extensions + C，属完整安装入口，不在 A 内部 |
| 2 | B 是「DSH Studio」，含 `DSH Cordis Plugin Bundle` 与 `skill-studio Cordis Plugin` | B 只有两个独立 Plugin：`ca-mode`（含 Host Half / Client Half / Studio UI / 作者资源）与 `dsh-theme`；无 Bundle |
| 3 | 有独立的 `DSH Companion` Plugin | 不再创建独立 Companion Plugin；DSH 侧 Studio 集成能力属于 `ca-mode` Host Half |
| 4 | 有 `CA Mode` 作为 Bundle 提供的资源 | `ca-mode` 内包含 Agent Preset / Authoring Skills / Knowledge / Studio UI / Source Workbench / Preview / Inspector |
| 5 | DSH for VS Code 是「可选集成」，职责含 Process Manager / Chat View / Local Bridge | C 是可独立安装、独立使用的 VS Code Extension，负责创建 / 启动 / 管理自有 DSH 实例、每窗口独立 DSH_HOME / Profile、真实 DSH Chat、Local Bridge、Workspace Binding、Theme / Font Mapping、Editor Bridge |
| 6 | 主题同步方向为 Companion → Theme（可选） | Theme / Font 偏好方向明确为 **VS Code → DSH**；文件打开请求为 **DSH → VS Code 中央编辑器** |
| 7 | Workspace / Session 不合并的说明较模糊 | 图 4 卡片明确三组不合并；Local Bridge 明确属于 C 内部 |
| 8 | 图 5 是发行与部署，发行入口由 A 承接 | 图 5 改为六步安装链：Pack → A+C → 窗口专属 Profile → 分别安装两个 Plugin → 启动受控实例 → Local Bridge + 真实 Chat |
| 9 | 目录含 `extensions/core`、`dsh/bundles`、`dsh/plugins/dsh-companion` | 目录为 `extensions/<五个目录>`、`dsh/plugins/{ca-mode,dsh-theme}`；无 bundle / companion 目录 |
| 10 | 存在跨宿主契约 Package 讨论 | 明确不建立独立跨宿主契约 Package 或消息总线；跨进程消息运行时校验 |

## 5. 跨图一致性复核

复核方式：六图候选 JSON 与最终 HTML 的严格回执、跨图文本扫描、真实浏览器截图逐图目视，以及两轮独立复核。

| 检查项 | 结论 | 依据 |
|---|---|---|
| A / B / C 是否独立 | 通过 | 图 1 / 2 / 3 / 4 / 5 均将 A、B、C 作为可独立安装单元；图 1 无 A ↔ B 运行依赖 |
| Extension Pack 是否仅含 A + C | 通过 | 图 1 `pack` 虚线只连 A 三扩展与 C；图 5 ①→②；图 6 `extension-pack/` |
| B 侧是否只有两个独立 Plugin | 通过 | 图 1 / 3 / 5 / 6；无 dsh-studio / companion / bundle 节点或目录 |
| C 是否只管理自己创建的 DSH | 通过 | 图 1 受控实例边界 + 外部 DSH 无连线；图 4 卡片；图 5 外部 DSH 边界 + 卡片 |
| 图 4 数据方向是否正确 | 通过 | Chat 双向成对；Workspace / 偏好均为 VS Code → DSH；文件打开请求为 DSH → VS Code |
| 图 5 安装链是否准确 | 通过 | 1→6 顺序单向；Pack 不装 B；C 分别安装两个 Plugin；每窗口隔离 |
| 图 6 是否符合 TypeScript Monorepo | 通过 | pnpm Workspaces / TypeScript Strict；`packages/` 克制；目录边界与基线一致 |
| 六图是否统一且无旧架构残留 | 通过 | 统一标题 / 副标题 / 术语 / 颜色 / 线型；候选 JSON 无 `DSH Companion`、`dsh-studio`、`Cordis Plugin Bundle` 节点；v0.5 图稿未复用 |

## 6. ARCH-D 覆盖

ARCH-D-01～16 的覆盖矩阵、逐项指认、逐图语义抽检与 NOT_VERIFIED 清单见 [`03-arch-d-coverage.md`](03-arch-d-coverage.md)。

- `ARCH-D-16` 由任务提示词明确命名；`ARCH-D-01～15` 因执行环境无法访问 Notion，按 2026-12-11 已确认基线逐条推导编号，需在验收时复核编号对应关系（不影响图面语义）。
- 本图集不关闭、不修改任何 Notion 历史 Finding。

## 7. 验证记录（真实执行）

验证工具：Archify **3.2.0**（固定版本，未升级；`finalize` 回执中的 3.2.0 → 3.3.5 只是更新提示）。全部命令在目标仓库根目录执行。

### 7.1 每图门禁

| 图 | finalize | validate | deliver | check（严格 provenance） | browser-check | visual-check | 最终 HTML SHA-256（前 12 位） |
|---|---|---|---|---|---|---|---|
| 图 1 | PASS | PASS 9/9 | PASS | PASS，provenance=current | PASS | PASS | `d0ee9f271359` |
| 图 2 | PASS | PASS 9/9 | PASS | PASS，provenance=current | PASS | PASS | `5dea18a95bda` |
| 图 3 | PASS | PASS 9/9 | PASS | PASS，provenance=current | PASS | PASS | `68f8cb89477d` |
| 图 4 | PASS | PASS 9/9 | PASS | PASS，provenance=current | PASS | PASS | `9764cc3f2792` |
| 图 5 | PASS | PASS 9/9 | PASS | PASS，provenance=current | PASS | PASS | `51be0f98449b` |
| 图 6 | PASS | PASS 9/9 | PASS | PASS，provenance=current | PASS | PASS | `6190c9292408` |

- 最终 `finalize` 回执（含四类门禁）：`evidence/final/<slug>.finalize.json` 与 `evidence/<slug>.finalize.stdout.json`
- 独立 `deliver` / `validate` / `check` / `browser-check` 回执：`evidence/<slug>.deliver.json`、`evidence/<slug>.validate.json`、`evidence/<slug>.check.json`、`evidence/<slug>.browser-check.json`
- 回执汇总：`evidence/RUN-RESULTS.json`（每图 `deliveryArtifactSha == htmlSha`，`provenance=current`）
- `deliver` 的 artifact SHA-256 与最终 HTML SHA-256 完全一致（见 RUN-RESULTS.json `deliveryArtifactSha`）。
- 证据有效范围：仅 `evidence/final/<slug>.finalize*.json`、`evidence/<slug>.finalize.stdout.json`、`evidence/<slug>.deliver|validate|check|browser-check.json`、`evidence/browser-check/`、`evidence/visual/` 属于最终证据；这些回执的 artifact sha 与当前 HTML 一致。中间整改回执已于 2026-12-11 18:27（Asia/Shanghai）清理，不在交付树中。

### 7.2 真实浏览器证据

- `browser-check`：真实 Chrome，覆盖多视口（1440×900 / 1600×1000 / 1920×1080 / 2048×1320）与明暗主题；containment / readability / themeStates / viewerChrome 全部 pass。
- `visual-check`：真实 Chrome 截图，1440×900 与 2048×1320 的浅色 / 深色共 4 张 / 图，另含 `*.visual-check.html` 检查页；回执在 `evidence/visual/`。
- 图 1 的 visual-check 回执记录：`minimumProjectedNodeTextPx = 7.50`（未低于 Archify 7.5px 目标），`overflowX=false`，纵向滚动可接受。
- 图面可直接在浏览器打开检查：`index.html` 或任一 `<slug>.html`（离线、无本地外部依赖）。

### 7.3 导出说明

- PNG / SVG 由最终 HTML 的 Viewer 导出（`Archify.exportMenu.run('png')` / `svg-light`），不是独立重绘；导出脚本见 `.review/tools/export-figures.mjs`。
- PNG 尺寸：图 1 3972×3888、图 2 4728×2984、图 3 3924×3450、图 4 4014×3210、图 5 2688×3588、图 6 3006×2686。
- SVG 浅色主题，含内嵌样式；可直接缩放查看。
- `SHA256SUMS.txt` 覆盖六图的 JSON / HTML / PNG / SVG，以及全部交付文档（README、00-design-spec、03-arch-d-coverage、index.html、两轮复核报告）；`MANIFEST.json` 覆盖六图四类文件与文档清单。`MANIFEST.json` / `SHA256SUMS.txt` 自身不含自哈希（避免自引用）。不安装 Archify 也可复核。
- 回执文件中的 `path` / `root` 是 Archify 记录的生成环境绝对路径，仅用于定位生成输入 / 输出，不构成浏览或复核依赖；复核以回执内 `artifact.sha256` 与实际文件字节为准。

### 7.4 未执行的检查（NOT_RUN）

- 未在 Notion 中核对 ARCH-D 原始编号表（Notion 不可访问）。
- 未关闭 / 修改任何 Notion 历史 Finding。
- 未验证具体 DSH Plugin 安装 / 卸载 API 形态、Package Explorer 公开接口签名（基线未定义，图集不虚构）。
- 未在本任务中创建图 6 所示的目录或代码（本任务范围只改图稿与交付文档）。

## 8. 待确认项

1. **ARCH-D-01～15 的编号映射**：执行环境无法访问 Notion，编号按基线逐条推导；请 ChatGPT 在验收时核对原表（`ARCH-D-16` 已由提示词明确）。
2. **DSH Chat UI 的物理承载细节**：图 4 按 C 职责「提供真实 DSH Chat UI」画为 C 内嵌视图；VS Code webview 与 DSH 侧页面的物理边界待设计细化。
3. **DSH Plugin 安装 / 卸载的具体 API 形态**：基线只确认「DSH 原生机制」，图集不虚构命令或接口。
4. **包名 / 目录名是否最终确定**：图 6 的 `extensions/<name>/` 与 `dsh/plugins/<name>/` 为基线建议结构，实施时以实际工程决定为准。
5. **A 侧 `…` 其他 Extension**：基线只说 A 是多个独立 Extension，本图集只画已明确的三个，不虚构第四个。

## 9. Git 交付范围

- 分支：`docs/architecture-diagrams-v06-20261211`（从最新 `main` 创建）
- 提交范围：仅 `artifacts/skill-studio-next-architecture-v0.6/`；不修改产品代码、不修改 Notion、不合并、不打 Tag、不发布。
- 历史 v0.5 交付：保留在 `archive/architecture-diagrams-20261211` 分支（`review/architecture-diagrams-remediation-20261210` 为其来源），本目录不覆盖。
- Draft PR：由交付流程创建并保持 OPEN / Draft。

## 10. 如何查看

1. 双击 `index.html` 或任一 `<slug>.html`，即可在浏览器离线查看（无需服务器）。
2. 交互图支持：明暗主题、Live / Still 动效、节点搜索、聚焦与关系查看；右上角「导出」可再次导出 PNG / SVG。
3. 需要无交互素材时，使用同目录同名 PNG / SVG。
4. 需要追溯设计依据时阅读 `sources/v0.6-architecture-baseline.md`；需要统一口径时阅读 `00-design-spec.md`；需要逐项核对时阅读 `03-arch-d-coverage.md`。

# SKILL Studio Next 架构图集 · v0.6

> 目标架构设计稿 · 六张图 + 总览页 + 统一设计规范 + ARCH-D-01～16 覆盖矩阵 + 验证证据
> 依据：2026-12-11 已确认的 v0.6 设计基线（`sources/v0.6-architecture-baseline.md`）与 2026-12-11 正式 ADR 编号表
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
| 图 1 | 总体产品架构 | [`01-overall-product-architecture.html`](01-overall-product-architecture.html) | `01-overall-product-architecture.png`（3954×3438） | `01-overall-product-architecture.svg` |
| 图 2 | A · VS Code Extensions | [`02-a-vscode-extensions.html`](02-a-vscode-extensions.html) | `02-a-vscode-extensions.png`（4728×2984） | `02-a-vscode-extensions.svg` |
| 图 3 | B · DSH Cordis Plugins | [`03-b-dsh-cordis-plugins.html`](03-b-dsh-cordis-plugins.html) | `03-b-dsh-cordis-plugins.png`（3924×3450） | `03-b-dsh-cordis-plugins.svg` |
| 图 4 | C · VS Code / DSH 集成 | [`04-c-vscode-dsh-integration.html`](04-c-vscode-dsh-integration.html) | `04-c-vscode-dsh-integration.png`（4002×3330） | `04-c-vscode-dsh-integration.svg` |
| 图 5 | 安装与部署架构 | [`05-install-and-deployment.html`](05-install-and-deployment.html) | `05-install-and-deployment.png`（3990×2868） | `05-install-and-deployment.svg` |
| 图 6 | 工程架构与代码组织 | [`06-engineering-and-code-organization.html`](06-engineering-and-code-organization.html) | `06-engineering-and-code-organization.png`（3006×2686） | `06-engineering-and-code-organization.svg` |
| 总览 | 整套架构图总览页 | [`index.html`](index.html) | — | — |

辅助文件：

- [`00-design-spec.md`](00-design-spec.md)：图集统一设计规范（编号、术语、颜色、线型、每图边界约定）。
- [`03-arch-d-coverage.md`](03-arch-d-coverage.md)：ARCH-D-01～16 正式编号表 + 六图覆盖矩阵 + 逐项指认 + 一致性抽检 + NOT_VERIFIED 清单。
- [`MANIFEST.json`](MANIFEST.json) / [`SHA256SUMS.txt`](SHA256SUMS.txt)：逐字节复核清单（json / html / png / svg / 文档）。
- [`sources/`](sources/)：v0.6 基线快照与目标仓库 README 快照。
- `evidence/`：`finalize` / `deliver` / `validate` / `check` / `browser-check` 回执、真实浏览器截图与 `RUN-RESULTS.json`。
- [`.review/tools/`](.review/tools/)：PNG / SVG 导出、证据采集、覆盖矩阵指认校验、总览与 MANIFEST 生成脚本（非交付主文件）。
- [`REVIEW-1.md`](REVIEW-1.md) / [`REVIEW-2.md`](REVIEW-2.md)：第一轮独立复核与整合复核（历史结论，保留原文）。
- [`REVIEW-3.md`](REVIEW-3.md) / [`REVIEW-4.md`](REVIEW-4.md)：第二轮（本轮）独立复核与整合复核。

## 3. 每张图的阅读说明

### 图 1 · 总体产品架构

**回答**：SKILL Studio Next 由哪些职责层组成，如何安装、运行与协作？

- 顶部玫红是 **SKILL Studio Extension Pack**：完整安装入口 = A 侧所需 Extensions + C，只做组合安装（虚线），不包含 B。
- 左侧青蓝为 **A · VS Code Extensions** 边界，含 Package Explorer、Skill Python、VS Code Theme 三个独立 Extension；A 只与 VS Code 宿主发生关系，不连 DSH。
- 右上琥珀为 **C · DSH for VS Code**：一个可独立安装、独立使用的 VS Code Extension，不是独立 Manager 产品；内部负责受控实例管理、Local Bridge 与真实 DSH Chat UI。
- 下方为 **受控 DSH 实例**（由 C 创建 / 启动 / 管理，每窗口独立 DSH_HOME / Profile），其中的 **受控 DSH Web Host** 承载 DSH 原生 Chat / Session / Agent；**普通 Chat 请求 / 回复直接连到 DSH Web Host**，不经过 `ca-mode`。
- `ca-mode` 与 `dsh-theme` 是受控实例内两个并列的 **B 侧独立 Plugin**：`ca-mode` 提供 Studio 作者体验与 DSH 侧 Studio 集成接口，`dsh-theme` 负责 DSH 原生主题。
- 左下独立边界是**外部 DSH 实例（ARCH-D-16：不受 C 管理）**，没有任何连线。
- 线型图例：虚线 = 安装 / 组合安装；实线 = 运行 / 结构依赖；绿色强调线 = 关键交互（普通 Chat 请求 / 回复、受控实例的创建与管理）。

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
- 右侧为 DSH Host 原生能力（Cordis Plugin API、Workspace / File、Agent / Session、Theme Capability）。
- 图中**没有第三个 Studio / Companion Plugin，也没有 Bundle**；卡片明确不创建 `dsh-studio`、独立 Companion Plugin、B 侧组合发行 Bundle。

### 图 4 · C · VS Code / DSH 集成

**回答**：C 如何在 VS Code 与 DSH 两个宿主之间完成四类跨宿主协作？

- 左侧 VS Code 宿主：VS Code Workspace、VS Code Theme / Font 偏好、VS Code Editor API。
- 中间是 C 的内部模块：Workspace Binding、Theme / Font Mapping、DSH Chat UI、受控实例管理、Editor Bridge、Local Bridge。
- 右侧受控 DSH Host：**受控 DSH Web Host**（DSH 原生 Chat / Session / Agent）与 **`ca-mode · Host Half`**（B 侧 Plugin，DSH 侧 Studio 集成接口）。
- 四类数据流方向（与正式 ADR 一致，不可画反）：
  - **普通 DSH Chat 请求 / 回复**：双向（DSH Chat UI ↔ Local Bridge ↔ 受控 DSH Web Host 的 DSH 原生 Chat / Agent，绿色强调线两跳成对出现）。
  - **Workspace 上下文**：VS Code → C → DSH（Workspace → Workspace Binding → Local Bridge → ca-mode Host Half / DSH 侧集成接口）。
  - **Theme / Font 偏好**：VS Code → C → DSH（VS Code Theme / Font → Theme / Font Mapping → Local Bridge → 受控 DSH Web Host，由独立 `dsh-theme` Plugin 应用）。
  - **文件打开请求**：DSH → VS Code 中央编辑器（ca-mode Host Half → Editor Bridge → VS Code Editor API）。
- `ca-mode Host Half` 只承担 Studio 跨宿主集成接口与文件打开请求，**不是普通 Chat 的默认处理节点**；`dsh_host` 与 `ca_host` 同处受控 DSH Host 边界，`dsh-host-to-ca` 表达「承载 Host Half」。
- 卡片说明：C 是单个 VS Code Extension；Local Bridge 属 C 内部、不是消息总线、不建跨宿主契约 Package；受控实例原则 ARCH-D-16；Workspace / Session、两套主题引擎、VS Code Chat 与 DSH Chat 三组对象都不合并。

### 图 5 · 安装与部署架构

**回答**：从安装 Extension Pack 到显示真实 DSH Chat 的完整链路是什么？

- 六步安装链保持不变，按两个阶段紧凑排版：**阶段 1**（上排，左→右）① 安装 Extension Pack → ② VS Code 安装 A 侧 Extensions + C → ③ 创建当前窗口专属 DSH_HOME / Profile；**阶段 2**（下排，右→左）④ 分别安装 ca-mode 与 dsh-theme → ⑤ 启动受控 DSH 实例 → ⑥ 建立 Local Bridge 并显示真实 DSH Chat。
- 箭头方向即依赖方向：④ 由 ③ 引出，⑤、⑥ 依次依赖前一步；两阶段边界与步骤序号保证阅读顺序，不产生逆向依赖。顺序说明：先在窗口专属 Profile 中装配 B 侧 Plugin（④），再启动受控实例（⑤），与 ARCH-D-14“C 创建受控实例、在隔离 Profile 中分别安装 B 侧 Plugin”的语义一致（安装发生在实例启动前，不是相反）。
- Extension Pack 只安装 A + C，不安装 B；B 由 C 在受控实例中用 DSH 原生机制分别安装。
- 右侧「VS Code 窗口 2（独立隔离）」以侧面示意展示每窗口隔离；左下「外部 DSH（不受 C 管理）」边界没有任何连线，表示 ARCH-D-16 边界。
- 紧凑排版的目的：在 1440×900 阅读视口中不再整体缩小，六步内容与顺序未删减（见 §7.4 实测）。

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
| 8 | 图 5 是发行与部署，发行入口由 A 承接 | 图 5 为六步安装链：Pack → A+C → 窗口专属 Profile → 分别安装两个 Plugin → 启动受控实例 → Local Bridge + 真实 Chat；第二轮改为两阶段紧凑排版 |
| 9 | 目录含 `extensions/core`、`dsh/bundles`、`dsh/plugins/dsh-companion` | 目录为 `extensions/<五个目录>`、`dsh/plugins/{ca-mode,dsh-theme}`；无 bundle / companion 目录 |
| 10 | 存在跨宿主契约 Package 讨论 | 明确不建立独立跨宿主契约 Package 或消息总线；跨进程消息运行时校验 |

## 5. 跨图一致性复核

复核方式：六图候选 JSON 与最终 HTML 的严格回执、跨图文本扫描、真实浏览器截图回执与自动测量（**未做人工目视签收**，见 §7.5），以及两轮独立复核。

| 检查项 | 结论 | 依据 |
|---|---|---|
| A / B / C 是否独立 | 通过 | 图 1 / 2 / 3 / 4 / 5 均将 A、B、C 作为可独立安装单元；图 1 无 A ↔ B 运行依赖 |
| 普通 Chat 是否走 DSH 原生路径 | 通过 | 图 1 `chat-request` / `chat-reply` 连 `c` ↔ `host`（受控 DSH Web Host）；图 4 两跳 `chat_ui → bridge → dsh_host` 与回程；均不经 `ca_mode` / `ca_host` |
| `ca-mode Host Half` 是否被误用为普通 Chat 入口 | 通过 | 图 1 / 图 4 中 `ca-mode` 只作为 B 侧 Plugin 出现；图 4 `ca_host` 共三条边——`dsh_host → ca_host`（承载 Host Half）、`bridge → ca_host`（Workspace 上下文 → DSH 集成接口）、`ca_host → editor_bridge`（文件打开请求），均无 Chat 标签，不在 Chat 链路上 |
| Extension Pack 是否仅含 A + C | 通过 | 图 1 `pack` 虚线只连 A 三扩展与 C；图 5 ①→②；图 6 `extension-pack/` |
| B 侧是否只有两个独立 Plugin | 通过 | 图 1 / 3 / 5 / 6；无 dsh-studio / companion / bundle 节点或目录 |
| C 是否只管理自己创建的 DSH | 通过 | 图 1 受控实例边界 + 外部 DSH 无连线；图 4 卡片；图 5 外部 DSH 边界 + 卡片 |
| 图 4 四类数据方向是否正确 | 通过 | Chat 双向两跳成对；Workspace / 偏好均为 VS Code → DSH；文件打开请求为 DSH → VS Code |
| 图 5 安装链是否准确 | 通过 | 两阶段 1→6 单向；Pack 不装 B；C 分别安装两个 Plugin；每窗口隔离 |
| 图 6 是否符合 TypeScript Monorepo | 通过 | pnpm Workspaces / TypeScript Strict；`packages/` 克制；目录边界与基线一致 |
| 六图是否统一且无旧架构残留 | 通过 | 统一标题 / 副标题 / 术语 / 颜色 / 线型；候选 JSON 无 `DSH Companion`、`dsh-studio`、`Cordis Plugin Bundle` 节点；v0.5 图稿未复用 |

## 6. ARCH-D 覆盖

按 2026-12-11 **正式 ADR 编号表**核验 `ARCH-D-01`～`ARCH-D-16`：16 项覆盖矩阵、逐项指认（节点 / 边界 / 连线 / 卡片）、旧推理编号 → 正式编号追溯表与 NOT_VERIFIED 清单见 [`03-arch-d-coverage.md`](03-arch-d-coverage.md)。

- 覆盖标记：`●` 图中直接表达（可指认 JSON 节点 / 边界 / 连线 / 标签）；`○` 仅卡片或节点文字间接表达；`—` 不涉及。
- `ARCH-D-16`（C 只管理自己创建的 DSH 受控实例，不发现 / 不连接 / 不接管 / 不修改 / 不停止外部 DSH）继续保留：图 1 / 图 5 以独立边界 + 0 连线表达，图 4 以卡片表达。
- [`.review/tools/check-coverage.mjs`](.review/tools/check-coverage.mjs) 自动核对**可指认性**：16 行矩阵、56 条逐项指认、145 处候选 JSON id 引用，0 失败（2026-12-11 实测）；该脚本只校验“引用的 id 是否真属于该图”，卡片语义是否支撑结论仍以人工复核为准。
- 本图集不关闭、不修改任何 Notion 历史 Finding；也不访问 Notion（正式编号表已由 2026-12-11 基线提供）。

## 7. 验证记录（真实执行）

验证工具：Archify **3.2.0**（固定版本，未升级；`finalize` 回执中的 3.2.0 → 3.3.5 只是更新提示）。全部命令在目标仓库根目录执行。

### 7.1 每图门禁

| 图 | finalize | validate | deliver | check（严格 provenance） | browser-check | visual-check | 最终 HTML SHA-256（前 12 位） |
|---|---|---|---|---|---|---|---|
| 图 1 | PASS | PASS 9/9 | PASS | PASS，provenance=current | PASS | PASS | `2200617937cc` |
| 图 2 | PASS | PASS 9/9 | PASS | PASS，provenance=current | PASS | PASS | `5dea18a95bda` |
| 图 3 | PASS | PASS 9/9 | PASS | PASS，provenance=current | PASS | PASS | `68f8cb89477d` |
| 图 4 | PASS | PASS 9/9 | PASS | PASS，provenance=current | PASS | PASS | `ce53ac441e3c` |
| 图 5 | PASS | PASS 9/9 | PASS | PASS，provenance=current | PASS | PASS | `769b7f9ed6bf` |
| 图 6 | PASS | PASS 9/9 | PASS | PASS，provenance=current | PASS | PASS | `6190c9292408` |

- 最终 `finalize` 回执（含四类门禁）：`evidence/final/<slug>.finalize.json` 与 `evidence/<slug>.finalize.stdout.json`
- 独立 `deliver` / `validate` / `check` / `browser-check` 回执：`evidence/<slug>.deliver.json`、`evidence/<slug>.validate.json`、`evidence/<slug>.check.json`、`evidence/<slug>.browser-check.json`
- 回执汇总：`evidence/RUN-RESULTS.json`（每图 `deliveryArtifactSha == htmlSha`，`provenance=current`）
- 本轮最终证据批次：`RUN-RESULTS.json.generatedAt = 2026-12-11T15:08:22Z`；六图 `htmlStable` 均为 `true`（图 1 / 4 / 5 的源已在本批次前定稿；图 2 / 3 / 6 未改源文件），即“重跑门禁后 HTML 逐字节不变”。
- 证据有效范围：仅 `evidence/final/`、`evidence/<slug>.finalize.stdout.json`、`evidence/<slug>.deliver|validate|check|browser-check.json`、`evidence/browser-check/`、`evidence/visual/` 属于最终证据；这些回执的 artifact sha 与当前 HTML 一致。

### 7.2 真实浏览器证据

- `browser-check`：真实 Chrome，覆盖多视口（1440×900 / 1600×1000 / 1920×1080 / 2048×1320）与明暗主题；containment / readability / themeStates / viewerChrome 全部 pass。
- `visual-check`：真实 Chrome 截图，1440×900 与 2048×1320 的浅色 / 深色共 4 张 / 图，另含 `*.visual-check.html` 检查页；回执在 `evidence/visual/`。截图受渲染环境影响，只作时点证据，**不作逐字节回归基线**（图稿未变时截图字节也可能不同）。
- 图面可直接在浏览器打开检查：`index.html` 或任一 `<slug>.html`（离线、无本地外部依赖）。

### 7.3 导出说明

- PNG / SVG 由最终 HTML 的 Viewer 导出（`Archify.exportMenu.run('png')` / `svg-light`），不是独立重绘；导出脚本见 `.review/tools/export-figures.mjs`。
- PNG 尺寸：图 1 3954×3438、图 2 4728×2984、图 3 3924×3450、图 4 4002×3330、图 5 3990×2868、图 6 3006×2686。
- SVG 浅色主题，含内嵌样式；`viewBox` 分别为图 1 `0 0 1214 968`、图 2 `0 0 1078 568`、图 3 `0 0 1204 972`、图 4 `0 0 1230 932`、图 5 `0 0 1226 778`、图 6 `0 0 1399 1165`。
- `SHA256SUMS.txt` 覆盖六图的 JSON / HTML / PNG / SVG，以及全部交付文档（README、00-design-spec、03-arch-d-coverage、index.html、REVIEW-1～4）；`MANIFEST.json` 覆盖六图四类文件与文档清单。`MANIFEST.json` / `SHA256SUMS.txt` 自身不含自哈希（避免自引用）。不安装 Archify 也可复核。
- 回执文件中的 `path` / `root` 是 Archify 记录的生成环境绝对路径，仅用于定位生成输入 / 输出，不构成浏览或复核依赖；复核以回执内 `artifact.sha256` 与实际文件字节为准。

### 7.4 图 5 可读性实测（1440×900 视口）

| 指标 | 整改前 | 整改后 |
|---|---|---|
| SVG 画布（viewBox） | 1240×1616（纵横比 0.77） | 1226×778（纵横比 1.58） |
| PNG | 2688×3588（0.75） | 3990×2868（1.39） |
| 1440×900 视口是否纵向滚动 | 是（`overflowY=true`，`readerOverflow=authored`） | 否（`overflowY=false`，完整一屏可见） |
| 节点 / 边界文字最小投影字号（nonEdge） | 7.50 px | 7.97 px |
| 连线标签最小投影字号（edge） | 6.67 px | 7.50 px |
| 全图最小文字投影字号 | 6.67 px | 7.50 px |
| 1440×900 视口内 SVG 渲染高度 | 1348 px | 730 px（约 0.54，高度减约 46%） |

> 说明：以上为 `browser-check` / `visual-check` 回执中的自动测量值；本轮环境无法做“人眼目视签收”，详见 §7.5 与 `REVIEW-3.md` / `REVIEW-4.md` 的 NOT_RUN 声明。

### 7.5 本轮证据与清单重建

- 2026-12-11 第二轮整改重新生成：图 1 / 4 / 5 的候选 JSON、HTML、PNG、SVG、四类门禁回执、浏览器截图；图 2 / 3 / 6 未改源文件，重跑门禁后 HTML 逐字节不变（全六图 `htmlStable=true`），仅回执时间戳与 delivery provenance 更新为当前批次。
- `MANIFEST.json` / `SHA256SUMS.txt` / `index.html` 在全部交付文档（含 `REVIEW-3.md`、`REVIEW-4.md`）定稿后由 `.review/tools/gen-delivery.cjs` 统一重建；重建后用 `sha256sum -c` 与 `check-links.mjs` 全量复核。
- **未执行的检查（NOT_RUN）**：
  - 未在 Notion 中核对 ARCH-D 原始编号表：本轮使用 2026-12-11 正式编号表，**不需要访问 Notion**。
  - 未关闭 / 修改任何 Notion 历史 Finding。
  - 未验证具体 DSH Plugin 安装 / 卸载 API 形态、Package Explorer 公开接口签名（基线未定义，图集不虚构）。
  - 未在本任务中创建图 6 所示的目录或代码（本任务范围只改图稿与交付文档）。
  - 未做 PNG / SVG 与 HTML 的像素级 diff；同源依据为 Viewer 导出脚本 + visual-check 回执的 `artifact.sha256`。
  - 未做人工目视签收：本轮执行环境没有可用的图像通道，视觉结论仅来自真实浏览器截图回执与自动测量；人工签收留给 Owner。

## 8. 待确认项

1. **DSH Chat UI 的物理承载细节**：图 4 按 C 职责「提供真实 DSH Chat UI」画为 C 内嵌视图；VS Code webview 与 DSH 侧页面的物理边界待设计细化。
2. **DSH Plugin 安装 / 卸载的具体 API 形态**：基线只确认「DSH 原生机制」，图集不虚构命令或接口。
3. **包名 / 目录名是否最终确定**：图 6 的 `extensions/<name>/` 与 `dsh/plugins/<name>/` 为基线建议结构，实施时以实际工程决定为准。
4. **A 侧 `…` 其他 Extension**：基线只说 A 是多个独立 Extension，本图集只画已明确的三个，不虚构第四个。
5. **DSH for VS Code 最终 Extension ID**：正式 ADR 明确「待工程设计确定」，图集不写死 Extension ID。
6. **图 3 既有边界措辞（已知 P2，本轮未改）**：「DSH Host（DSH 原生能力 · 由用户自己的 DSH 实例提供）」指“插件所运行的 DSH 实例”，在本轮术语中应理解为“受控实例或用户自建实例”。为控制改动范围，图 3 源文件与导出物保持不变，待 Owner 决定是否下一轮统一。
7. **图 1 中 C 的“运行于 VS Code 宿主”以节点 tag 表达（已知表达取舍）**：A 三个 Extension 使用「运行于」连线，C 因左侧走廊已用于「受控实例管理」绿色强调线而未单独画线；该关系由 `c` 节点 tag「运行于 VS Code 宿主」与 C 边界标签表达。

## 9. Git 交付范围

- 分支：`docs/architecture-diagrams-v06-20261211`（Draft PR #2 的现有分支）
- 提交范围：仅 `artifacts/skill-studio-next-architecture-v0.6/`；不修改产品代码、不修改 Notion、不合并、不转 Ready、不打 Tag、不发布。
- 本轮为增量提交（不新建 PR、不推倒重画六图）：仅图 1 / 4 / 5 的源与导出物、覆盖矩阵、设计规范相关小节、README、MANIFEST / SHA256SUMS / index、evidence 与两份新复核报告发生变化。
- 历史 v0.5 交付：保留在 `archive/architecture-diagrams-20261211` 分支（`review/architecture-diagrams-remediation-20261210` 为其来源），本目录不覆盖。
- Draft PR：保持 OPEN / Draft，等待 Owner 最终验收。

## 10. 如何查看

1. 双击 `index.html` 或任一 `<slug>.html`，即可在浏览器离线查看（无需服务器）。
2. 交互图支持：明暗主题、Live / Still 动效、节点搜索、聚焦与关系查看；右上角「导出」可再次导出 PNG / SVG。
3. 需要无交互素材时，使用同目录同名 PNG / SVG。
4. 需要追溯设计依据时阅读 `sources/v0.6-architecture-baseline.md`；需要统一口径时阅读 `00-design-spec.md`；需要逐项核对时阅读 `03-arch-d-coverage.md`。

## 11. 第二轮整改记录（2026-12-11）

| 项 | 整改内容 | 落点 |
|---|---|---|
| P1-01 普通 Chat 路径 | 图 1 Chat 请求 / 回复改连 `host`（受控 DSH Web Host，DSH 原生 Chat / Session / Agent），不再连 `ca_mode`；图 4 Chat 两跳改为 `chat_ui → bridge → dsh_host` 与回程，`ca_host` 只保留 Studio 集成接口与文件打开请求 | `01-overall-product-architecture.json`、`04-c-vscode-dsh-integration.json` |
| P1-02 ARCH-D 编号 | `03-arch-d-coverage.md` 整表重建为 2026-12-11 正式 16 项编号，逐项指认到 JSON；删除“由提示词推导 / 待 Notion 核验”旧说明 | `03-arch-d-coverage.md`、`00-design-spec.md` §8、本 README §6 |
| P2 图 5 可读性 | 六步链改为两阶段紧凑排版（3+3），窗口 2 侧面示意，外部 DSH 保持独立无连线；纵向明显压缩 | `05-install-and-deployment.json` |
| 视觉一致性 | 图 1 缩短 C 边界标签、统一六步节点高度、图 5 阶段边界；未做全面换肤 | 图 1 / 图 5 候选 JSON |
| 证据重建 | 图 1 / 4 / 5 重跑 finalize / deliver / validate / check / browser-check / visual-check / PNG / SVG；六图统一重建 MANIFEST / SHA256SUMS / index | `evidence/`、`MANIFEST.json`、`SHA256SUMS.txt`、`index.html` |
| 复核 | 新增第二轮独立复核与整合复核，保留 REVIEW-1 / 2 原文 | `REVIEW-3.md`、`REVIEW-4.md` |
| REVIEW-3 整改 | 修正 `ARCH-D-15` 图 6 无有效指认（改为 —，并把 D-15 收敛为图 1 / 图 4 的卡片证据）；修正 README 对 `ca_host` 三条边的表述；按 REVIEW-3 收紧矩阵定义与 `htmlStable`、`check-coverage` 表述 | `03-arch-d-coverage.md`、`README.md` |

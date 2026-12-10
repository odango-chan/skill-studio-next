# SKILL Studio Next 架构图集

> 目标架构，非实现快照 · 依据 Issue #1《总体产品架构与 Demo First 原则》讨论结论重绘
> 版本：2026-12-10 定向整改版（D01–D08）· Archify 3.2.0（未升级）· 中文为主，产品 / 技术名保留英文

## 1. 这是什么

本目录是 `odango-chan/skill-studio-next` Issue #1 及讨论结论的**架构图交付物**，共六张独立图 + 一张总览页 + 一份整改验证报告。

- 入口页面：[index.html](index.html)（浏览器打开；含六图缩略图、颜色说明、整改结果与一致性结论）
- 每张图同时提供：可交互 HTML、高清 PNG、浅色主题 SVG
- 所有图统一标注 **「目标架构（Issue #1 设计基线，非实现快照）」**
- 所有文件名均为 ASCII，ZIP 解压后链接仍有效；不依赖任何本机绝对路径
- **不修改** Issue #1、旧仓架构文档、原图或代码；原 Issue 的 Mermaid 讨论稿保留在来源快照中

Issue #1 本身是讨论稿，且新仓 README 明确 “product implementation has not started”。因此本图集统一标注为**目标架构，非实现快照**；图中颜色只表达产品归属，不表达实现状态。

## 2. 阅读顺序与各图职责

建议按 1 → 6 阅读；每张图也可独立阅读。

| 顺序 | 图 | 主题 | 回答的问题 | 职责 |
|---|---|---|---|---|
| 1 | 图 1 | [总体产品架构](01-overall-product-architecture.html) | SKILL Studio 到底由什么组成？发行入口有哪几类？ | 给出 A / B 两条产品线、三类发行 / 安装入口（完整产品发行入口、VS Code Extension Pack、DSH 原生 Bundle / Plugin）、CA Mode 与 Bundle 的层次、可选集成与本地共享文件的总图 |
| 2 | 图 2 | [A · VS Code Studio 产品架构](02-a-vscode-studio.html) | VS Code 产品线有哪些扩展，彼此是什么关系？ | 说明 A 完整交付的四个单元、Extension Pack 的“安装组合”关系、Skill Python → Package Explorer 的运行时接口依赖、主题与 VS Code Host 的边界 |
| 3 | 图 3 | [B · DSH Studio 产品架构](03-b-dsh-studio.html) | DSH Studio 内部是什么结构？ | 说明 B 的 Bundle → Cordis Plugin → Host / Client 三层边界，以及 Bundle 内 CA Mode 资源与 DSH 原生 Agent / Theme 能力的关系 |
| 4 | 图 4 | [VS Code ↔ DSH 集成架构](04-vscode-dsh-integration.html) | 两个独立产品如何在 VS Code 中协同？ | 说明 DSH for VS Code 的内部模块、四类通信、Process Manager 的进程生命周期职责、Companion 的 DSH Host 侧职责与待核验部署接口 |
| 5 | 图 5 | [发行与部署架构](05-release-and-deployment.html) | 最终产品如何交付和安装？ | 说明完整发行组合的内容、两套原生安装机制（VSIX / DSH Plugin·Bundle）、两套主题独立安装、Companion 不纳入核心必装集合 |
| 6 | 图 6 | [工程架构与代码组织](06-engineering-and-code-organization.html) | 一个 Monorepo 如何支撑 A、B 独立开发和发布？ | 说明 Monorepo / pnpm Workspaces / TypeScript-first 的目录组织、独立 Package 与发行边界、Bundle 内部不拆包、Companion 物理归属待核验 |

## 3. 文件清单

| 图 | 交互 HTML | 高清 PNG | SVG | 设计源数据 |
|---|---|---|---|---|
| 图 1 总体产品架构 | [01-overall-product-architecture.html](01-overall-product-architecture.html) | [01-overall-product-architecture.png](01-overall-product-architecture.png)（3744×4170） | [01-overall-product-architecture.svg](01-overall-product-architecture.svg) | [01-overall-product-architecture.json](01-overall-product-architecture.json) |
| 图 2 A · VS Code Studio | [02-a-vscode-studio.html](02-a-vscode-studio.html) | [02-a-vscode-studio.png](02-a-vscode-studio.png)（3792×2574） | [02-a-vscode-studio.svg](02-a-vscode-studio.svg) | [02-a-vscode-studio.json](02-a-vscode-studio.json) |
| 图 3 B · DSH Studio | [03-b-dsh-studio.html](03-b-dsh-studio.html) | [03-b-dsh-studio.png](03-b-dsh-studio.png)（4014×2712） | [03-b-dsh-studio.svg](03-b-dsh-studio.svg) | [03-b-dsh-studio.json](03-b-dsh-studio.json) |
| 图 4 VS Code ↔ DSH 集成 | [04-vscode-dsh-integration.html](04-vscode-dsh-integration.html) | [04-vscode-dsh-integration.png](04-vscode-dsh-integration.png)（4002×3198） | [04-vscode-dsh-integration.svg](04-vscode-dsh-integration.svg) | [04-vscode-dsh-integration.json](04-vscode-dsh-integration.json) |
| 图 5 发行与部署 | [05-release-and-deployment.html](05-release-and-deployment.html) | [05-release-and-deployment.png](05-release-and-deployment.png)（2652×2852） | [05-release-and-deployment.svg](05-release-and-deployment.svg) | [05-release-and-deployment.json](05-release-and-deployment.json) |
| 图 6 工程架构与代码组织 | [06-engineering-and-code-organization.html](06-engineering-and-code-organization.html) | [06-engineering-and-code-organization.png](06-engineering-and-code-organization.png)（3168×2692） | [06-engineering-and-code-organization.svg](06-engineering-and-code-organization.svg) | [06-engineering-and-code-organization.json](06-engineering-and-code-organization.json) |
| 总览 | [index.html](index.html) | — | — | — |

辅助文件：

- [00-design-spec.md](00-design-spec.md)：图集统一设计规范（编号、术语、颜色、状态口径、连线语义）。
- [REMEDIATION-REPORT.md](REMEDIATION-REPORT.md)：本轮 D01–D08 整改结果、逐图与交叉验证、Archify 证据、未解决问题。
- `sources/issue-1.md`：Issue #1 正文快照（含原始 Mermaid 讨论稿，保持原样）。
- `sources/skill-studio-next-README.md`、`sources/README.md`：来源仓库与抓取说明。
- `<slug>.delivery.json`：每张图与最终 HTML 对应的 Archify deliver 回执（`provenance = current`）。
- `evidence/`：每图最新的 validate / deliver / check / browser-check 证据。
- `.review/tools/export-figures.mjs`：PNG / SVG 导出脚本（ASCII 文件名）。
- `.review/archive-superseded/`：历史回执，已标记 **SUPERSEDED**，不得用于证明当前交付物。

## 4. 最新 Archify 验证证据位置

- 目录：[`evidence/`](evidence/)
- 每张图四类证据（以图 1 为例）：
  - [`evidence/01-overall-product-architecture.validate.json`](evidence/01-overall-product-architecture.validate.json) — 9 项校验与 composition 结果
  - [`01-overall-product-architecture.delivery.json`](01-overall-product-architecture.delivery.json) — deliver 回执（根目录，与 HTML 同目录，供严格 provenance 检查）
  - [`evidence/01-overall-product-architecture.check.json`](evidence/01-overall-product-architecture.check.json) — 严格检查，`provenance = current`
  - [`evidence/01-overall-product-architecture.browser-check.json`](evidence/01-overall-product-architecture.browser-check.json) — 真实浏览器检查（多视口、明暗主题、可读性）
  - [`evidence/01-overall-product-architecture.finalize.json`](evidence/01-overall-product-architecture.finalize.json) / [...finalize-summary.json](evidence/01-overall-product-architecture.finalize-summary.json) — 一次 finalize 中四类门禁的完整回执
- Archify 版本：**3.2.0（保持不升级）**。回执中的 update 提示只是检查结果，本轮未更新 Archify。
- 路径无关完整性清单：[`evidence/MANIFEST.json`](evidence/MANIFEST.json) — 记录每张图 `json / html / png / svg` 的 sha256 与字节数，不安装 Archify 也可逐字节复核。
- 说明：回执 JSON 的 `path` / `root` 字段是 Archify 输出的**生成环境本机绝对路径**，不代表交付物运行依赖；独立复核时以回执内 `artifact.sha256` 与文件内容为准（可用 `sha256sum <html>` 比对），或按第 11 节在任意目录重新生成证据。
- Archify 的 `provenance` 校验绑定**生成时输出文件的绝对路径与文件身份**：把仓库 clone 到其他路径后直接执行 `check --require-provenance` 会返回 `provenance-invalid`（这是 Archify 机制，不是文件损坏）。本目录交付的证据是在生成工作副本上取得的 `current` 结果，且 `<slug>.delivery.json` 中的 sha256 与仓库内 HTML 字节完全一致（已用远端 clone 逐图验证）。复核者按第 11 节重跑 `finalize` 即可在本地路径重建 `provenance=current` 的证据，并应得到相同的 HTML 哈希（六图已重复运行验证输出确定）。

## 5. 组件边界与主要依赖关系

### 5.1 产品与发行单元

- `A · VS Code Studio`：VS Code 侧独立产品线。A 完整交付 = **Package Explorer、Skill Python、VS Code Theme、VS Code Extension Pack**。
- `B · DSH Studio`：DSH 侧独立产品线。B 完整交付 = **DSH Cordis Plugin Bundle、DSH Theme**。
- `SKILL Studio = A + B`：**A 是完整产品主发行入口**，承接 A / B 发行单元与各自原生安装说明；A、B 不互为运行时依赖。

### 5.2 三类入口必须分开

1. **完整产品发行入口（A 承接）**：提供 A + B 发行单元与原生安装说明，不是跨生态安装器。
2. **VS Code Extension Pack**：只组合安装 A 内 VS Code Extensions；不是 A+B 完整产品发行器，不安装 DSH 插件。
3. **DSH 原生 Bundle / Plugin 安装入口**：B 的发行单元（DSH Cordis Plugin Bundle / DSH Theme）按 DSH 原生机制安装。

### 5.3 B 内部层次与 CA Mode

- `B` → `DSH Cordis Plugin Bundle`（交付容器与发行单元）→ `skill-studio Cordis Plugin` → `Host Half` / `Client Half`。
- `CA Mode 资源`（Agent Preset、Authoring Skills、Knowledge）位于 Bundle 内，与 Cordis Plugin 同级，**不是第三个并列插件 / 发行单元**。
- `CA Mode` 是 DSH 原生 Agent 作者模式，使用 DSH 原生 Agent 能力，**不依赖 VS Code、VS Code Chat 或 DSH Companion**。
- `DSH Theme` 属于 B，但保持独立 DSH 原生插件边界；独立发布为**目标形态**。

### 5.4 集成边界（图 4）

- `DSH for VS Code` 是单个 VS Code Extension，内部模块：Chat View / Invoker、Process Manager、Local Bridge、Workspace Binding、Editor Bridge。
- `Process Manager`：只管理本地 DSH 实例的**进程生命周期**（启动、停止、连接），不承担插件部署管理。
- `DSH Companion`：**属于 DSH Host 侧集成能力**，不是 CA Mode；安装 / 部署遵循 DSH 原生插件机制，**具体部署接口与物理打包边界待核验**；不假定 DSH Web UI / Server 是插件安装管理接口。
- Local Bridge 只做最小 UI 转发与控制消息，不是独立服务、消息总线或认证平台。
- 严格区分：`VS Code Workspace`、`DSH Workspace / Session`、`Local Project Files`。

### 5.5 发行与部署（图 5）

- A：VS Code 原生 **Extension / VSIX** 机制安装；Pack 只组合 A 内扩展。
- B：DSH 原生 **Plugin / Bundle** 机制安装。
- 两套主题独立发布、独立安装；完整 A+B 组合发行时均提供，**不强制启用、不强制同步**。
- `DSH Companion` 物理打包边界待核验：保留逻辑职责，**暂不确定为独立 DSH Plugin Package**，不纳入 A+B 核心必装集合，不预设目录 / 独立打包方式 / 安装接口。
- 轻量发行组合记录只记录发行单元、版本与原生安装说明，不是安装管理服务。

### 5.6 工程组织（图 6）

- 一个 `skill-studio-next` Monorepo，pnpm Workspaces 统一工作区；`extensions/`（A）与 `dsh/`（B）分别承载两侧组件。
- 每个可独立发布 / 安装的 Extension、Plugin、Bundle 有独立 Package 边界、依赖声明、构建与打包入口。
- `TypeScript-first` 只约束程序代码；SKILL Markdown / YAML / Python / JSON Schema 保留原生格式。
- Bundle 内部 Cordis Plugin、Host / Client、CA Mode 资源默认不拆独立 Package。
- 目录树**不写死** `dsh/plugins/dsh-companion/`：Companion 逻辑职责保留，物理归属待核验。

## 6. 本轮整改（2026-12-10）与结果

只修正评审发现的问题，保留原视觉风格、布局与已通过的架构决策；未新增组件、插件、依赖或中间件。详细证据见 [REMEDIATION-REPORT.md](REMEDIATION-REPORT.md)。

| 编号 | 整改内容 | 结果 |
|---|---|---|
| D01 | 图 1 修正 A 主发行入口：区分完整产品发行入口 / VS Code Extension Pack / DSH 原生 Bundle·Plugin 安装入口；Extension Pack 不安装 DSH 插件 | PASS |
| D02 | 图 1 明确 CA Mode 与 Bundle 关系：Bundle 提供 CA Mode 资源（Agent Preset / Authoring Skills / Knowledge），CA Mode 使用 DSH 原生 Agent 能力，不是独立插件或第三发行单元 | PASS |
| D03 | 图 4 分离 Process Manager 与 Companion：PM 只管本地 DSH 实例进程生命周期；Companion 属 DSH Host 侧能力，安装 / 部署遵循 DSH 原生插件机制，不虚构部署 API，不把 Web UI Server 当安装管理接口 | PASS |
| D04 | 图 5 补齐 DSH Theme 发行关系：A / B 完整交付明确、两套主题均独立发布 / 安装、组合发行都提供、不强制启用或同步 | PASS |
| D05 | Companion 物理边界暂不冻结：保留逻辑职责与 DSH Host 集成关系；不确定为独立 Package、不纳入核心必装；图 5 / 图 6 标注「物理打包边界待核验」，图 6 移除确定的 `dsh/plugins/dsh-companion/` | PASS |
| D06 | 统一 ASCII 文件名并修复 index.html / README / 六张 HTML 内部引用；执行真实 ZIP 解压后的资源链接检查 | PASS |
| D07 | 重新执行六图 Archify validate / deliver / check / browser-check；旧回执归档并标记 SUPERSEDED；删除 `.crdownload` 与临时下载目录 | PASS |
| D08 | 更新 README 与总览页：阅读顺序、各图职责、组件边界、整改结果、待核验问题、文件清单、证据位置 | PASS |
| T01 | 纠正 Archify 节点类型语义：完整产品 / 发行入口由 `security` 改为 `cloud`，A、B 产品线之外的可选集成面由 `messagebus` 改为 `external`，并以 `icon` = `flag` / `neutral` 取代盾牌与总线角标；同步修订设计规范类型映射 | PASS |
| T02 | 图 1 发行箭头 `dist-to-a` 标签由「A 发行单元（VSIX）」改为「A 内组合安装入口」，避免被读成 Extension Pack 就是 A 的全部发行物 | PASS |
| T03 | 整改报告 NOT_VERIFIED 数量摘要由 4 项修正为 5 项（以 §7 实际表格为准，未删除任何待核验事项） | PASS |

> T01–T03 是 2026-12-10 最后一轮定点修订，只重新生成图 1 / 图 4 / 图 5；图 2、图 3、图 6 未改动。

## 7. 当前待核验问题

1. **Companion 物理打包边界**：旧仓 Theme Bridge、Cordis Plugin Bundle 与 Companion 的物理边界尚未核验；暂不确定为独立 DSH Plugin Package，不纳入 A+B 核心必装集合。
2. **Companion 安装 / 部署接口**：遵循 DSH 原生插件机制，但具体接口未核实；不虚构部署 API，不假定 DSH Web UI Server 是插件安装管理接口。
3. **DSH Theme 独立发布边界**：旧仓有主题应用代码，独立发布仍属目标形态。
4. **A 主发行入口的协调机制**：“发行入口提供 A+B 发行物与各自原生安装说明”已确认；“是否能进一步一步式安装”仍待验证，图集不画跨生态安装器。
5. **Bundle 内部清单**：Issue 说明以旧仓实际设计和代码核对为准；新仓当前只有 README，尚无实现，图 3 是目标结构。

## 8. 跨图一致性复核

| 检查项 | 结论 | 依据 |
|---|---|---|
| A、B 是否仍可独立开发、独立使用 | PASS | 图 1 / 2 / 3 / 5 均把 A、B 作为独立产品线；无 A ↔ B 运行时依赖边 |
| A+B 是否表达为完整产品目标形态，A 为主发行入口 | PASS | 图 1 顶部完整产品 + 发行入口（A 承接）；图 5 完整发行组合 |
| 三类入口是否分开、Pack 是否未充当跨生态安装器 | PASS | 图 1 三类入口节点 / tag；图 2 / 5 Pack 只连 A 内扩展 |
| CA Mode 与 Cordis Plugin / Bundle 层次是否正确 | PASS | 图 1 Bundle → CA Mode 资源边；图 3 Bundle 内 CA Mode 资源边界 |
| 两套主题是否都包含在完整发行形态中 | PASS | 图 1 / 2 / 3 / 5 均含 VS Code Theme 与 DSH Theme；图 5 标注独立安装 / 不同步 |
| Process Manager 与 Companion 部署职责是否分离 | PASS | 图 4 PM 只连 DSH 实例进程生命周期；Companion 安装 / 部署标注待核验 |
| Companion 逻辑职责与物理边界是否混淆 | PASS | 图 4 / 5 / 6 保留逻辑职责并标注物理边界待核验 |
| 是否错误引入认证体系或消息总线 | PASS | 六图 JSON 均不使用 `security` / `messagebus` 节点类型（Archify 3.2.0 枚举含这两个值，本图集按语义弃用）；无认证 / 消息总线节点，卡片仅声明“不建设” |
| 节点类型语义是否与组件职责相符 | PASS | 青蓝 `frontend` = A、翠绿 `backend` = B、琥珀 `cloud` = 完整产品 / 发行组合、石板灰 `external` = 本地宿主与可选集成面、紫 `database` = 本地文件 / 发行记录 |
| 未定义插件是否用省略号且无连线 | PASS | 省略号节点均 0 条连线 |
| 是否将设计目标误画为已实现能力 | PASS | 所有图副标题「目标架构，非实现快照」+ tag / sublabel 标注 |
| 编号、标题、术语是否一致 | PASS | 标题统一 `图 N · …`；关键术语全文一致 |
| 颜色是否只表达产品归属 | PASS | 图 1–5 青蓝 A、翠绿 B、琥珀完整产品 / 发行组合、紫文件 / 记录、石板灰宿主与可选集成面；图 6 按层级深度着色 |

## 9. Issue #1 与原图的差异 / 矛盾清单

以下差异只**记录**，不自行修改架构；绘制时以 Issue #1 最新确认的设计原则为准。

1. **状态差异**：Issue #1 自称讨论稿、原五图“仍属于评审稿，尚未冻结”；本任务按已讨论形成的设计基线处理，统一标注“目标架构，非实现快照”。
2. **命名差异（IDE Bridge / Editor Bridge）**：图集统一采用 `Editor Bridge`。
3. **图 4 Mermaid 语义易误读**：Issue 图 4 的 `COMP --> THEME` 易被读成“Companion 控制主题”；正文明确 Companion 不承担主题引擎，图 4 按“主题同步（可选）”表达。
4. **五图 vs 六图**：Issue 原有五张图，本任务要求第六张工程架构图；图 6 依据 Issue 的“仓库与代码组织架构（Monorepo 讨论稿）”与“工程技术架构”章节合成。
5. **命名差异（VS Code Companion / DSH Companion）**：图集统一采用 `DSH Companion`。
6. **Bundle 内部清单依据旧仓**：Issue 说明 Bundle 内部插件清单“以旧仓库实际设计和代码核对为准”；新仓当前只有 README、尚无实现，图 3 是目标结构。
7. **DSH Theme 目标形态**：Issue 指出旧仓有主题应用代码但“独立发布边界尚未完成”；图 1 / 3 / 4 / 5 标注“独立发布：目标形态”。
8. **A 主发行入口的协调机制待确认**：图 5 按“发行入口提供 A+B 发行物与各自原生安装说明”绘制，不画跨生态安装器。
9. **集成能力状态混合**：图 4 不把待验证能力画成已实现：Workspace Binding、Editor Bridge 标“目标能力”，主题同步标“可选”。
10. **Package Explorer 的接口边界**：图 2 用“接口依赖”表达 Skill Python → Package Explorer，与 Pack 的“安装组合”分开。
11. **（D05）Companion 物理边界待核验**：保留逻辑职责与 DSH Host 集成关系，但图 5 / 图 6 标注「物理打包边界待核验」；图 6 目录树移除确定的 `dsh/plugins/dsh-companion/`。

## 10. 如何查看

1. 直接双击 `index.html` 或六张 HTML 任一，即可在浏览器离线查看（无需服务器）。
2. 交互图支持：明暗主题、Live / Still 动效、节点搜索、聚焦与关系查看；右上角“导出”可再次导出 PNG / SVG。
3. 需要无交互素材时，使用同目录同名 PNG / SVG。
4. 需要追溯来源时，阅读 `sources/issue-1.md`；需要统一设计口径时，阅读 `00-design-spec.md`。
5. 需要复核整改与验证证据时，阅读 `REMEDIATION-REPORT.md` 与 `evidence/`。

## 11. 如何复现验证与素材导出

在仓库根目录执行（Archify 路径按本机安装位置替换；版本固定 3.2.0）：

```bash
ARCHIFY=<archify>/bin/archify.mjs
BASE=artifacts/skill-studio-next-architecture
for slug in 01-overall-product-architecture 02-a-vscode-studio 03-b-dsh-studio \
            04-vscode-dsh-integration 05-release-and-deployment 06-engineering-and-code-organization; do
  type=architecture
  [ "$slug" = "06-engineering-and-code-organization" ] && type=tree
  node "$ARCHIFY" finalize "$type" "$BASE/$slug.json" "$BASE/$slug.html" \
    --quality showcase --json --out-dir "$BASE/evidence"
done
node "$BASE/.review/tools/export-figures.mjs"
```

## 12. 验证记录摘要

- **图稿**：六张最终 HTML 均通过 Archify showcase `validate` / `deliver` / `check` / `browser-check` 四类门禁，严格 provenance 检查 `provenance = current`。
- **PNG**：由最终 HTML 的 Viewer 导出，宽度 2652–4014 px。
- **SVG**：浅色主题导出，可独立缩放查看；已渲染检查。
- **目视检查**：六张最终 PNG 逐张目视检查；六张 SVG 渲染为对照页后目视检查。
- **链接检查**：在真实 ZIP 解压目录中检查 index.html / README / 六图内部引用，全部可解析。
- **一致性扫描**：候选数据中 `IDE Bridge` 0 次、`VS Code Companion` 0 次；省略号节点均无连线；六图 JSON 中 `security` / `messagebus` 节点类型 0 次（仅 Archify 自带样式表保留这两个 kind 的 CSS 规则）；图 1 `dist-to-a` 旧标签「A 发行单元（VSIX）」0 次；图 6 不含 `dsh-companion/` 目录。
- **未做**：未修改任何代码、Issue、旧仓架构文档或原图；未新增插件、模块、依赖或技术能力；未升级 Archify。

# SKILL Studio Next 架构图 · 统一设计规范（内部基线）

> 本文件约束六张图的编号、术语、配色、图例与状态口径；最终交付说明见 `README.md`。
> 来源：`sources/issue-1.md`（Issue #1 正文快照，2026-12-10）与 `sources/skill-studio-next-README.md`。
> 本文件不修改架构决策，只把 Issue #1 已形成的讨论结论转成图稿约束。

## 1. 图集清单

| 编号 | 文件 | 回答的问题 |
|---|---|---|
| 图 1 | `01-overall-product-architecture.html` | SKILL Studio 到底由什么组成？ |
| 图 2 | `02-a-vscode-studio.html` | A · VS Code Studio 有哪些扩展，彼此是什么关系？ |
| 图 3 | `03-b-dsh-studio.html` | B · DSH Studio 内部是什么结构？ |
| 图 4 | `04-vscode-dsh-integration.html` | 两个独立产品如何在 VS Code 中协同？ |
| 图 5 | `05-release-and-deployment.html` | 最终产品如何交付和安装？ |
| 图 6 | `06-engineering-and-code-organization.html` | 一个 Monorepo 如何支撑 A、B 独立开发和发布？ |

总览页：`index.html`。每张图标题统一为 `图 N · <标题>`，与总览页、README 完全一致。

## 2. 状态口径

- 全部六图都是**目标架构设计稿**，不是实现快照。仓库 README 明确 "product implementation has not started"；Issue #1 本身是“讨论稿”，五图“仍属于评审稿，尚未冻结”。
- 图中统一副标题：`目标架构（Issue #1 设计基线，非实现快照）`。
- 颜色只表达产品归属，不表达实现状态。
- 已知属于目标/待验证的组件，用 `tag` 或 `sublabel` 文字标注，例如 DSH Theme 的“独立发布：目标形态”。
- 不把设计目标画成已实现；发现差异仅在 README 的“架构矛盾清单”记录，不改架构。

## 3. 颜色与图例（Archify 语义类型 → 本图集含义）

| Archify type | 色系 | 全集含义 | 图例文案 |
|---|---|---|---|
| `frontend` | 青蓝 | A · VS Code Studio | `A · VS Code Studio` |
| `backend` | 翠绿 | B · DSH Studio | `B · DSH Studio` |
| `messagebus` | 琥珀 | 可选集成（非核心依赖） | `可选集成（非核心依赖）` |
| `external` | 石板灰 | 本地宿主 / 原生平台 | `本地宿主 / 原生平台` |
| `database` | 紫 | 本地文件资产 / 发行组合记录 | 按图写作 `本地共享文件资产` 或 `轻量发行组合记录` |
| `security` | 玫红 | 完整产品（A+B） | `完整产品（A + B）` |

派生图例按实际使用类型裁剪；图 4 不使用 A/B 色，全部可选集成组件用 `messagebus`，避免把可选集成误读为 A 或 B 的必需组成。

图 6 是仓库 / 模块层级树，使用 Archify `tree` 类型；颜色表达层级深度，A / B 归属由 `extensions/core`（A）与 `dsh/bundles`（B）分支及文本标识表达，不强行套用产品色块。其余五图使用 `architecture` 类型并遵守上述颜色归属。

## 4. 术语表（全图一致）

### 产品与产品线

- `SKILL Studio`：最终完整产品；`A + B` 组合交付，`A` 为主发行入口，但 A、B 无运行时相互依赖。
- `完整产品发行入口`：由 A 承接的发行入口；完整产品发行包含 A、B 的发行单元及各自原生安装说明，不是跨生态安装器。
- `A · VS Code Studio`：VS Code 侧独立产品线，可独立开发、安装、使用；A 完整交付 = Package Explorer、Skill Python、VS Code Theme、VS Code Extension Pack。
- `B · DSH Studio`：DSH 侧独立产品线，可独立开发、安装、使用；B 完整交付 = DSH Cordis Plugin Bundle、DSH Theme。
- `Demo First`：本地 Demo 原则；仅本机 loopback，不建认证体系、不建消息总线、不做跨生态安装器、不做旧版兼容。

### A · VS Code Studio（图 2）

- `Package Explorer`：独立只读 VS Code Extension；提供 Package / Resource 浏览、导航与基础接口。
- `Skill Python`：独立 VS Code Extension；SKILL 领域专用，**不是通用 Python IDE**，不负责 Python Runtime 或 Procedure 执行。
- `VS Code Theme`：独立 VS Code 主题扩展。
- `VS Code Extension Pack`：只组合安装 A 内 VS Code Extensions 的安装包；不是 A+B 完整产品发行器，不安装 DSH 插件。
- `…`：其他 VS Code Extensions（按需定义，不绘制依赖）。

### B · DSH Studio（图 3）

- `DSH Cordis Plugin Bundle`：B 的 DSH 原生交付容器。
- `skill-studio Cordis Plugin`：Bundle 内的 Cordis Plugin，含 `Host Half` 与 `Client Half` 两个执行面。
- `Host Half`（skill-studio-host）：Host 侧注册与生命周期。
- `Client Half`（skill-studio-client）：Studio UI。
- `Studio UI`：StudioHome、Workspace / Skill Navigator、Source、Preview。
- `CA Mode`：DSH 原生 Agent 作者模式，不是独立 Agent，不依赖 VS Code。
- `CA Mode 资源`：Agent Preset、Authoring Skills（如 `ca-skill-author`）、Knowledge / 公共规范；由 `DSH Cordis Plugin Bundle` 提供，不是独立插件，也不是与 Cordis Plugin 并列的第三个发行单元。
- `CA Mode Agent Preset`：CA Mode 的 Agent 配置，由 Bundle 提供/注册；CA Mode 使用 DSH 原生 Agent 能力。
- `ca-skill-author`：随 Bundle 提供的 Authoring Skill。
- `Knowledge`：CA Mode 使用的 Knowledge / 公共规范资源。
- `DSH Theme`：B 的正式交付内容，但保持独立 DSH Native Plugin 边界（独立发布：目标形态）；独立安装、不强制启用。
- `…`：其他 DSH Plugins / Agent 资源（按需定义）。

### 集成（图 4）

- `DSH for VS Code`：可选 VS Code Extension；内含以下内部模块，不是多个独立产品。
- `DSH Chat View / Invoker`：承载真实 DSH Web UI 的侧栏视图与调用入口；不是 Copilot Chat Participant / Language Model Provider。
- `Process Manager`：只管理本地 DSH 实例的进程生命周期（启动、停止、连接）；不承担 Companion 的插件部署管理。
- `Local Bridge`：VS Code Extension 内部的最小 UI 转发与控制消息模块；不是独立服务、不是消息总线。
- `Workspace Binding`：把 VS Code Workspace 上下文传递/映射给 DSH（目标能力）。
- `Editor Bridge`：接收 DSH 打开文件请求并调用 VS Code Editor API（目标能力）。
- `Theme Sync`：可选把 VS Code 主题状态传给 DSH Theme。
- `DSH Companion`：属于 DSH Host 侧集成能力；与 CA Mode 职责不同，不承担主题引擎。其安装 / 部署遵循 DSH 原生插件机制，**具体部署接口与物理打包边界待核验**；图稿不虚构部署 API，不假定 DSH Web UI / Server 是插件安装管理接口。
- `DSH Theme`：独立 DSH 原生主题插件；Companion 不兼任主题引擎。
- 三类对象严格区分：`VS Code Workspace`、`DSH Workspace / Session`、`Local Project Files`。

### 发行（图 5）

- `完整发行入口`：A 侧承接的 A+B 组合发行说明入口；不是跨生态安装器，也不是 VS Code Extension Pack。
- `轻量发行组合记录`：记录发行单元、版本、原生安装方式；不是安装管理服务。
- 两套原生机制：VS Code Extension / VSIX vs DSH Plugin / Bundle。
- 完整 A+B 组合发行时，两套主题均提供（A 的 VS Code Theme、B 的 DSH Theme）；两套主题独立安装、独立启用；组合发行不强制启用或同步。
- `DSH Companion`：保留 DSH Host 侧逻辑职责，但**物理打包边界待核验**；暂不确定为独立 DSH Plugin Package，不纳入 A+B 核心必装集合，不预设目录 / 独立打包方式 / 安装接口。

### 工程（图 6）

- `Monorepo`、`pnpm Workspaces`、`TypeScript-first`。
- 目录：`extensions/core`、`extensions/optional`、`dsh/bundles`、`dsh/plugins`、`packages`、`release`、`scripts`、`tests`。
- `TypeScript-first` 只约束程序代码；SKILL 产物保留 Markdown / YAML / Python / JSON Schema 原生格式。
- 独立 Package、独立构建、独立发行；不预建通用 `common` / `utils` / `framework` 大包。
- 目录树不写死 `dsh/plugins/dsh-companion/`：DSH Companion 的逻辑职责保留，物理归属待核验（见 D05）。

## 5. 连线语义与变体

- 实线 `default`：组成、运行、读取等直接关系。
- 强调线 `emphasis`：主路径/主入口（图 1 发行、图 4 UI 通信、图 5 主发行）。
- 虚线 `dashed`：安装组合、可选集成、按需部署、记录引用。
- 玫红线 `security`：完整产品组合或边界提示（仅在有明确含义时使用）。
- 所有连线必须有标签或由两端完全蕴含；图 7 类关系分别表达：
  1. 安装 / 组合关系；
  2. 运行时接口依赖；
  3. 部署 / 运行位置；
  4. 消息 / 上下文传递方向；
  5. 文件访问。
- 不为 `…` 绘制任何依赖、调用或部署箭头。

## 6. Issue #1 矛盾与待确认项（只记录，不改架构）

1. Issue #1 自称讨论稿、五图未冻结；任务按“已讨论形成的结论”绘制，故图稿标注目标设计、非实现快照。
2. 图 4 文字一处写 `IDE Bridge`，其余写 `Editor Bridge`；图集统一采用 `Editor Bridge`，并记录命名差异。
3. Issue 图 4 Mermaid 中 `COMP --> THEME` 容易被读成 Companion 控制主题；正文明确 Companion 不承担主题引擎。图稿按“Theme Sync 可选流经 Companion 到 DSH Theme API”表达。
4. Issue 只有五张图，任务要求第六张工程架构图；图 6 依据 Issue 的 Monorepo / 工程技术架构章节合成，不是对既有图的复刻。
5. Issue 提到 `VS Code Companion` 一处，其余为 `DSH Companion`；图集统一采用 `DSH Companion`。
6. Issue 对 Bundle 内部清单说明“以旧仓实际设计和代码核对为准”，图 3 的 Studio UI 子项来自 Issue 图 3 的旧仓核对结论；新仓当前只有 README，尚无实现，故图 3 是目标结构。
7. Issue 图 5 §7 指出 DSH Theme 独立发布边界“尚未完成”，属目标形态；图 3、图 5 标注“独立发布：目标形态”。
8. “A 主发行入口如何协调 B 的部署”在 Issue 前文列为待确认，后文图 5 结论为“发行入口提供 A+B 发行物与各自原生安装说明”。图 5 按后者绘制；是否进一步一步式安装仍待验证。
9. Issue 的 A 图 2 中 Package Explorer 提供“基础扩展接口”，Skill Python 依赖该接口；图 2 用“接口依赖”表达，与 Pack 的“安装组合”分开。
10. 图 4 集成能力状态表区分已实现与待验证；本图集不把待验证能力画成已实现，图 4 对 Workspace Binding / Editor Bridge 标“目标能力”。
11. **（2026-12-10 整改 D05）Companion 物理边界待核验**：尚未完成旧仓 Theme Bridge、Cordis Plugin Bundle 与 Companion 的物理边界核验。图集保留 Companion 的逻辑职责与 DSH Host 集成关系，但不将其确定为独立 DSH Plugin Package，不纳入 A+B 核心必装集合，图 5 / 图 6 标注“物理打包边界待核验”。
12. **（2026-12-10 整改 D01/D02）三类入口与 CA Mode 层次**：图 1 明确区分完整产品发行入口（A 承接）、VS Code Extension Pack、DSH 原生 Bundle / Plugin 安装入口；CA Mode 资源由 Bundle 提供，与 Cordis Plugin 是不同层次组成部分，不是第三个发行单元。

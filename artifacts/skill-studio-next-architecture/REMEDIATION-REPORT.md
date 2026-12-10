# SKILL Studio Next 架构图 · 整改与验证报告

> 日期：2026-12-10（Asia/Shanghai）
> 范围：`artifacts/skill-studio-next-architecture/` 六张架构图定向整改（D01–D08）+ 最后一轮定点修订（T01–T03）
> 状态口径：目标架构，非实现快照；Archify 固定 3.2.0（未升级）
> 结论：**六张图全部通过 Archify showcase 四类门禁；D01–D08 与 T01–T03 全部 PASS；5 项架构内容按任务要求保留为 NOT_VERIFIED（待核验，非缺陷）。**

## 1. 交付物

- 目录：`artifacts/skill-studio-next-architecture/`（本文所在目录）
- 入口：[index.html](index.html)
- 阅读说明：[README.md](README.md)
- 设计规范：[00-design-spec.md](00-design-spec.md)
- 六图：HTML / PNG / SVG / JSON 各六份（ASCII 同名）
- 证据：[evidence/](evidence/)（每图 validate / deliver / check / browser-check）
- 历史回执：`.review/archive-superseded/`（标记 SUPERSEDED）

## 2. 整改项逐项结果

| 编号 | 整改要求 | 修改位置 | 结果 | 证据 |
|---|---|---|---|---|
| D01 | 图 1 区分完整产品发行入口 / VS Code Extension Pack / DSH 原生 Bundle·Plugin 安装入口；A 是主发行入口；Extension Pack 不是 A+B 发行器、不安装 DSH 插件 | `01-overall-product-architecture.json`（新增 `dist` 发行入口节点、重定义 Pack 与 B 边界 label、重连 release→dist→A/B、更新卡片） | **PASS** | `01-overall-product-architecture.html` + `evidence/01-*.check.json` |
| D02 | 图 1 明确 CA Mode 与 Bundle 关系：Bundle 提供 CA Mode 资源；CA Mode 使用 DSH 原生 Agent 能力；CA Mode 与 Cordis Plugin 是不同层次；与图 3 一致 | `01-overall-product-architecture.json`（CA Mode sublabel / tag、`bundle→ca` “提供 CA 资源”边、`ca→dsh_host` “使用 DSH 原生 Agent 能力”边、卡片） | **PASS** | 同上；图 3 未改动，`03-*.json` |
| D03 | 图 4 分离 Process Manager 与 Companion：PM 只负责本地 DSH 实例启动 / 停止 / 连接；Companion 属 DSH Host 侧集成能力，安装部署遵循 DSH 原生插件机制；不假定 Web UI Server 是插件安装接口；不虚构部署 API | `04-vscode-dsh-integration.json`（PM sublabel 与 `pm→web` 标签改为进程生命周期；Web UI 加 tag；Companion sublabel/tag 标注 DSH Host 侧与待核验；合并 bridge↔comp 双向箭头为单条“控制消息 / 上下文”；卡片新增职责分离说明） | **PASS** | `04-vscode-dsh-integration.html` + `evidence/04-*.check.json` |
| D04 | 图 5 补齐 DSH Theme 发行关系：A 完整交付四项、B 完整交付两项；两套主题独立发布 / 安装；完整 A+B 组合发行均提供；不强制启用 / 同步 | `05-release-and-deployment.json`（record 节点新增 `record→vtheme` / `record→dtheme` 边与标签；主题 tag 改为“独立发布 / 安装 / 不强制启用”；A/B 边界 label 标注完整交付；卡片显式列出 A / B 完整交付内容） | **PASS** | `05-release-and-deployment.html` + `evidence/05-*.check.json` |
| D05 | Companion 物理边界暂不冻结：保留逻辑职责与 DSH Host 集成；不确定为独立 DSH Plugin Package；不纳入 A+B 核心必装；图 5 / 6 标注“物理打包边界待核验”；图 6 移除 `dsh/plugins/dsh-companion/` | `05-*.json`（Companion tag = 物理打包边界待核验、不纳入核心必装；`companion→dsh_host` 标注按 DSH 原生机制部署待核验）；`06-*.json`（删除 `dsh_companion` 节点、`plugins/` sublabel 改为“已确认的独立 DSH Plugin Packages”、新增“待核验：DSH Companion 的物理归属”卡片） | **PASS** | `05-*.html`、`06-*.html` + `evidence/05-*.check.json`、`evidence/06-*.check.json` |
| D06 | ASCII 文件名；修复 index.html / README / 六张 HTML 内部引用；保留中文显示标题；ZIP 解压后可浏览；不依赖绝对路径；执行真实解压链接检查 | 12 个 PNG/SVG 由中文名改为 ASCII 同名；重写 `index.html`、`README.md`；六图 HTML 经 Archify 生成，无本地外部引用；`sources/` 全 ASCII；`.review` 内部文件名全 ASCII | **PASS** | 第 5 节真实 ZIP 解压链接检查 |
| D07 | 每图保留与最终 HTML 对应的最新 validate / deliver / check / browser-check 证据；provenance = current；旧回执归档并标记 superseded；删除 `.crdownload`；不删除原始快照与必要历史依据；不升级 Archify | 六图重跑 `finalize`（validate+deliver+check+browser-check）→ `evidence/`；根目录 `<slug>.delivery.json` 与最终 HTML 同哈希；旧 `.review/fig*` 归档到 `.review/archive-superseded/` 并写 `SUPERSEDED.md`；删除 `downloads/`、`downloads-debug/`、`*.crdownload`、旧总览截图 | **PASS** | 第 4 节；`evidence/*.check.json` 的 `provenance = current` |
| D08 | README 同步阅读顺序、各图职责、组件边界与依赖、八项整改结果、待核验问题、每图文件、证据位置；总览页可显示六缩略图并打开 HTML / PNG / SVG | 重写 `README.md`（12 节）；重写 `index.html`（六图卡片 + 整改表 + 一致性表 + 待核验 + 证据链接） | **PASS** | `README.md`、`index.html`、第 5 节链接检查 |

## 2.1 最后一轮定点修订（T01–T03，2026-12-10）

独立复核发现三个问题，本轮只做定点修订，不重新设计、不重画六张图。受影响并重新生成的只有图 1 / 图 4 / 图 5；图 2、图 3、图 6 未改动（其 HTML 哈希在本轮前后完全一致）。

### T01 纠正 Archify 节点类型语义

Archify 3.2.0 的 `componentType` 枚举只有 7 个值：`frontend`、`backend`、`database`、`cloud`、`security`、`messagebus`、`external`（依据固定版本源码 `archify/schemas/common.schema.json` 的 `$defs.componentType`，以及 `archify/references/authoring-contract.md` 的 “Schema lookup” 一节）。因此不存在 “generic component / module” 这类未经 Archify 定义的类型，只能在这 7 个值里选语义最贴近的一个。

原稿把 `security` 用于「完整产品 / 发行入口」、把 `messagebus` 用于「可选集成」组件，会让图形使用盾牌与消息总线符号。本任务明确不建设认证体系，也不建设消息总线，故全部纠正：

| 图 | 节点 ID | 节点 | 旧类型 | 新类型 | 新角标 `icon` |
|---|---|---|---|---|---|
| 图 1 | `release` | SKILL Studio 完整产品 | `security` | `cloud` | `flag` |
| 图 1 | `dist` | 完整产品发行入口（A 承接） | `security` | `cloud` | `flag` |
| 图 1 | `vsc_ext` | DSH for VS Code | `messagebus` | `external` | `neutral` |
| 图 1 | `companion` | DSH Companion | `messagebus` | `external` | `neutral` |
| 图 1 | `opt_more` | 其他可选增强 | `messagebus` | `external` | `neutral` |
| 图 4 | `pm` | Process Manager | `messagebus` | `external` | `neutral` |
| 图 4 | `chat` | DSH Chat View / Invoker | `messagebus` | `external` | `neutral` |
| 图 4 | `wb` | Workspace Binding | `messagebus` | `external` | `neutral` |
| 图 4 | `eb` | Editor Bridge | `messagebus` | `external` | `neutral` |
| 图 4 | `bridge` | Local Bridge | `messagebus` | `external` | `neutral` |
| 图 4 | `comp` | DSH Companion | `messagebus` | `external` | `neutral` |
| 图 5 | `entry` | SKILL Studio 完整发行入口（A 承接） | `security` | `cloud` | `flag` |
| 图 5 | `vsc_ext` | DSH for VS Code | `messagebus` | `external` | `neutral` |
| 图 5 | `opt_more` | 其他可选增强 | `messagebus` | `external` | `neutral` |
| 图 5 | `comp` | DSH Companion | `messagebus` | `external` | `neutral` |

类型依据与取舍：

- **`security` → `cloud`（完整产品 / 发行入口）**：`security` 的图形语义是安全设施（盾牌），与本图集「不建设认证体系」直接冲突，必须弃用。`cloud` 是 7 个值里唯一既不绑定 A（`frontend`）、也不绑定 B（`backend`）、不绑定数据（`database`）、不绑定宿主（`external`）的“产品 / 交付物层”中性类型；Archify 官方 showcase 示例 `examples/archify-repo-grid.architecture.json` 正是把产物 `HTML artifact` 标为 `cloud`，可证该类型可承载交付物层级而不限于云服务。角标改用 `flag`（发布 / 交付标记），不再出现云朵或盾牌符号。
- **`messagebus` → `external`（可选集成）**：`messagebus` 的图形语义是消息总线 / 中间件，与「不建设消息总线」冲突，必须弃用。可选集成组件（DSH for VS Code 及其内部模块、DSH Companion、其他可选增强）都在 A、B 产品线之外，归入 `external`（“本图集边界之外的对象”），由**区域边界 label + 节点 `tag` / `sublabel` + 图例文案**表达「可选、非核心依赖」，这正是任务要求的替代表达方式。
- **不把节点简单改成 `frontend` / `backend`**：本图集 `frontend` = A、`backend` = B 是全局颜色语义（`index.html` 统一色例）。若把 DSH for VS Code 或 Companion 标成 `frontend` / `backend`，等于把它们误标为 A / B 的产品组成，与「A、B 独立、可选集成不属核心」的架构结论冲突。图 4 因此不使用 A/B 色。
- **角标可单独指定**：Archify `nodeIcon` 枚举含 `neutral` / `flag`；`references/authoring-contract.md` 的 “Node icons” 明确 `icon` 只替换角标，不改变类型、颜色与图例分组（且 `renderSemanticSigil` 的色调取自节点类型而非角标）。故本轮用 `icon` 去掉会误导的符号，同时保持类型语义正确。
- **图例文案重命名是 Archify 支持的机制**：`references/authoring-contract.md` 的 “Legend contract” 说明 `meta.legend.entries.<type>.label` 只改读者措辞、不改拓扑，官方示例即用该机制为域内含义重命名某个类型。本图集据此为图 1 / 图 4 / 图 5 各自写明该类型的读者含义。
- 未自行发明任何类型；六图 JSON 中 `security` / `messagebus` 节点类型用量均为 **0**（Archify 自带样式表里仍保留这两个 kind 的 CSS 规则，不属于图稿语义）。

### T02 图 1 发行箭头标签

| 位置 | 修改前 | 修改后 |
|---|---|---|
| `01-overall-product-architecture.json` 连线 `dist-to-a`（`dist` → `pack`） | `A 发行单元（VSIX）` | **`A 内组合安装入口`** |

原因：完整产品发行入口连接 VS Code Extension Pack 时，旧文字容易被读成「Extension Pack 就是 A 的全部发行物」。改后语义为：完整产品发行入口由 A 承接，A 包含多个独立发行单元，VS Code Extension Pack 只是 A 内部的**组合安装入口**，不负责安装 DSH 插件；A+B 完整发行组合仍由图 5 表达。未改动其他发行关系，未重新布局。

### T03 整改报告 NOT_VERIFIED 数量

本报告摘要原写「4 项架构内容保留为 NOT_VERIFIED」，而 §7 实际列出 5 项。以实际表格为准，摘要已改为 **5 项**；未删除任何待核验事项。README §7 与总览页本来即列 5 条、无数字冲突，本节一并核对确认。

### 本轮未改动项

- 图 2 / 图 3 / 图 6 的 JSON、HTML、PNG、SVG 与证据均未重新生成（HTML 哈希与上一轮一致）。
- 未改动任何已确认的架构决策、组件职责、连线关系、区域边界与布局；三图 SVG 的 `viewBox` 与节点几何位置在本轮前后完全相同（见第 3 节）。
- 未升级 Archify（仍为 3.2.0），未新增依赖。

| 图 | validate | deliver | check（strict） | browser-check | provenance | artifact SHA-256（前 12 位） | 目视检查 |
|---|---|---|---|---|---|---|---|
| 图 1 总体产品架构 | PASS 9/9 | PASS | PASS 9/9，0 交叉，errors 0 | PASS | current | `98eaeffd3a85` | PASS（PNG + SVG） |
| 图 2 A · VS Code Studio | PASS 9/9 | PASS | PASS 9/9，0 交叉，errors 0 | PASS | current | `981de093faf2` | PASS（PNG + SVG） |
| 图 3 B · DSH Studio | PASS 9/9 | PASS | PASS 9/9，0 交叉，errors 0 | PASS | current | `893161119fac` | PASS（PNG + SVG） |
| 图 4 VS Code ↔ DSH 集成 | PASS 9/9 | PASS | PASS 9/9，0 交叉，errors 0 | PASS | current | `71a02d129191` | PASS（PNG + SVG） |
| 图 5 发行与部署 | PASS 9/9 | PASS | PASS 9/9，0 交叉，errors 0 | PASS | current | `d749b9fed903` | PASS（PNG + SVG） |
| 图 6 工程架构与代码组织 | PASS 9/9 | PASS | PASS 9/9，0 交叉，errors 0 | PASS | current | `96def5c31f34` | PASS（PNG + SVG） |

> 本轮定点修订只重新生成图 1 / 图 4 / 图 5，故其 artifact SHA-256 已更新（`98eaeffd3a85` / `71a02d129191` / `d749b9fed903`）；图 2 / 图 3 / 图 6 的 `finalize` 未重跑，HTML 哈希与上一轮保持 `981de093faf2` / `893161119fac` / `96def5c31f34` 不变。

补充说明：

- `browser-check` 覆盖 1440×900、1600×1000、1920×1080、2048×1320 四个浅色视口 + 1440×900、2048×1320 深色主题；containment / readability / themeStates / viewerChrome 均 pass。
- `desktop-readability` 硬下限 6px 全部满足（图 4 最低 6.05px、图 5 最低 6.09px，为边缘值但仍通过）；Archify 的 legacy “目标 7.5px” 是软目标，六图均未达到（整改前亦然），不构成门禁失败。
- 每图 PNG 由最终 HTML Viewer 导出；尺寸：图 1 3744×4170、图 2 3792×2574、图 3 4014×2712、图 4 4002×3198、图 5 2652×2852、图 6 3168×2692。SVG viewBox：图 1 1144×1212、图 2 1160×680、图 3 1234×726、图 4 1230×888、图 5 1222×1248、图 6 1480×1168。

## 4. Archify 最终验证结果

- 版本：**3.2.0**（本轮未升级；回执中 3.3.5 的 update 提示只是检查结果）。
- 六图最终 HTML 的 `finalize` 回执（含四类门禁）：`evidence/<slug>.finalize.json`、`evidence/<slug>.finalize-summary.json`。
- 独立 `validate` 回执：`evidence/<slug>.validate.json`（9 项静态检查，composition showcase pass）。
- 独立 `check --require-provenance` 回执：`evidence/<slug>.check.json`（`provenance = current`，`deliveryReceiptId` 指向根目录 `<slug>.delivery.json`）。
- 独立 `browser-check` 回执：`evidence/<slug>.browser-check.json`（真实 Chrome，多视口 / 明暗主题）。
- 根目录 `<slug>.delivery.json` 的 `artifact.sha256` 与最终 HTML 一致（见第 3 节）。
- 历史回执均在 `.review/archive-superseded/`，其 `SUPERSEDED.md` 明确“不得用于证明当前交付物”。
- 路径无关完整性清单：`evidence/MANIFEST.json` 记录每图 `json / html / png / svg` 的 sha256 与字节数，不安装 Archify 也可逐字节复核。
- 说明：回执 JSON 的 `path` / `root` 字段是 Archify 输出的生成环境本机绝对路径，仅用于记录生成时输入 / 输出位置，不构成浏览或复核依赖；复核以回执内 `artifact.sha256` 与文件内容为准，或按第 9 节在任意目录重新生成。
- Archify `provenance` 校验绑定生成时输出文件的绝对路径与文件身份：将仓库 clone 到其他路径后直接 `check --require-provenance` 会返回 `provenance-invalid`（Archify 机制，非文件损坏）。本轮交付证据在生成工作副本上为 `current`；已用远端 clone 验证六图 HTML 字节与回执 sha256 完全一致，复核者重跑 `finalize` 可在本地路径重建 `current` 证据并得到相同哈希。

## 5. 文件链接与真实 ZIP 解压检查

检查方式：把交付目录打包为 ZIP → 解压到独立临时目录 → 在解压目录执行 `.review/tools/check-links.mjs`（按路径段做大小写精确存在性检查）。

| 检查项 | 结果 |
|---|---|
| `index.html` 的 6 个缩略图 `src` 与 HTML / PNG / SVG 链接 | PASS |
| `index.html` 的 README / REPORT / sources / evidence 链接 | PASS |
| `README.md` 的相对链接（图、文件、证据、回溯链接） | PASS |
| `REMEDIATION-REPORT.md` 的相对链接 | PASS |
| 六张图 HTML 内部本地引用（应无外部本地依赖） | PASS（六图 HTML 为自包含，无本地资源引用） |
| 交付树中非 ASCII 文件名 | PASS（0 个） |
| 必需文件清单（index / README / REPORT / 6×(html,png,svg,json,delivery) / 6×5 evidence / sources / spec） | PASS |
| 绝对路径依赖（`href` / `src` 中出现本机绝对路径） | PASS（0 个） |

> 说明：Windows 文件系统大小写不敏感，因此 check-links 逐段读取目录项做精确名称比较，确保解压后名称与引用完全一致。

## 6. 交叉一致性检查（任务第四节）

| # | 检查项 | 结果 | 依据 |
|---|---|---|---|
| 1 | 六张图逐图检查 | PASS | 第 3 节 + 六张 PNG / SVG 目视 |
| 2 | 六张图交叉一致性检查 | PASS | 第 6 节各条 + README §8 |
| 3 | 图 1 与图 2 / 3 / 4 / 5 / 6 的层级关系 | PASS | 图 1 A/B 分层与图 2/3 一致；图 1 可选集成、图 4 集成、图 5 发行、图 6 目录不矛盾 |
| 4 | 发行关系 / 依赖关系 / 运行时关系未混淆 | PASS | 图 1 入口边、图 2 安装组合 vs 接口依赖、图 4 四类通信、图 5 两套原生安装机制分开 |
| 5 | 完整产品是否同时包含两套主题 | PASS | 图 1 / 2 / 3 / 5；图 5 `record→vtheme`、`record→dtheme` 及卡片清单 |
| 6 | CA Mode 是否不依赖 VS Code | PASS | 图 1 `ca` 仅连 `bundle`、`dsh_host`；图 3 卡片明确不依赖 VS Code / Companion；无 VS Code 节点连入 CA Mode |
| 7 | Companion 逻辑职责与物理打包边界是否没有混淆 | PASS | 图 4 sublabel + tag；图 5 tag / 卡片；图 6 移除目录并加待核验卡片 |
| 8 | 所有文件链接 | PASS | 第 5 节真实解压检查 |
| 9 | 六图重新执行 validate / deliver / check / browser-check | PASS | 第 4 节 |
| 10 | 最终 PNG / SVG 目视检查 | PASS | 6 张 PNG 逐张 + 6 张 SVG 渲染对照页逐张 |

## 7. 未解决问题 / NOT_VERIFIED

以下项**不是本轮整改失败**，而是按任务要求明确保留为“待核验”，图稿已以 tag / sublabel / 卡片标注，不算缺陷：

| # | 项目 | 状态 | 说明 |
|---|---|---|---|
| 1 | DSH Companion 的物理打包边界（是否独立 DSH Plugin Package、目录、打包方式） | **NOT_VERIFIED**（按 D05 暂缓） | 旧仓 Theme Bridge / Cordis Plugin Bundle / Companion 物理边界未核验；图 5 / 6 已标注 |
| 2 | DSH Companion 的具体安装 / 部署接口 | **NOT_VERIFIED** | 遵循 DSH 原生插件机制，但具体 API 未核实；未虚构，未把 Web UI Server 当安装接口 |
| 3 | DSH Theme 独立发布边界 | **NOT_VERIFIED** | 旧仓有主题代码但独立发布未完成；图中标“目标形态” |
| 4 | A 主发行入口能否进一步一步式安装 B | **NOT_VERIFIED** | 已确认“发行入口提供 A+B 发行物与各自原生安装说明”；一步式安装未验证，未画跨生态安装器 |
| 5 | Bundle 内部插件清单与旧仓实际实现的逐项核对 | **NOT_VERIFIED** | 新仓尚无实现；图 3 为目标结构，清单以旧仓核对为准 |

无 FAIL 项。

## 8. Git 交付与工作区核验

- 目标仓库：`odango-chan/skill-studio-next`
- 临时分支：`review/architecture-diagrams-remediation-20261210`（基于最新 `origin/main` 新建）
- 基线提交：`ed6239c`（`chore: initialize repository`）
- 提交范围：仅 `artifacts/skill-studio-next-architecture/` 下本交付目录
- Commit Message：`docs(architecture): refine six architecture diagrams`
- 约束：不合并 main、不建 PR、不打 Tag、不发布、不修改 Issue #1 / Google Docs / 产品代码
- 核验方法（推送后执行）：
  - `git status --short` 仅显示交付目录；
  - `git rev-parse main origin/main` 保持基线不变；
  - 远端 `main` 的 commit SHA 与推送前一致；
  - 目标临时分支 HEAD 指向本次提交。
- 实际核验结果（推送后执行）：
  - 远端 `main` 推送前后均为 **`ed6239c708d6fc1889c3b48018cda81a11c0be62`**（未改变）；
  - 临时分支已推送，`main` 未被合并、未创建 PR、未创建 Tag / Release；
  - 远端分支独立 clone 到其他目录后，六张 HTML 的 SHA-256 与各自 `<slug>.delivery.json` 记录完全一致（`*.gitattributes` 为 `* -text`，保证 checkout 不做 EOL 转换）；
  - 远端 clone 上执行 `.review/tools/check-links.mjs`：86 个相对引用全部解析，0 非 ASCII 文件名，0 缺失必需文件；
  - Archify `check --require-provenance` 在远端 clone 上因路径绑定返回 `provenance-invalid`，属 Archify 机制（见第 4 节说明），不影响字节级独立复核。

> 最终 Commit SHA 与远端分支 URL 见任务最终回复。

### 8.1 最后一轮定点修订（T01–T03）的提交

- 前置基线：本章上一轮提交 `8ac685c`（`docs(architecture): record artifact manifest and provenance scope`）之上，未覆盖任何他人提交。
- 本轮提交：单一逻辑提交，只包含本轮实际修改的文件，不重新提交全部文件：
  - 3 张图的 JSON / HTML / PNG / SVG / `<slug>.delivery.json`（图 1、图 4、图 5）；
  - `evidence/` 下这 3 图的 validate / check / browser-check / finalize / finalize-summary，以及 `evidence/MANIFEST.json`；
  - `.review/archive-superseded/` 新增 `fig1-r4/`、`fig4-r6/`、`fig5-r4/` 与 `SUPERSEDED.md` 更新（旧证据归档，未删除历史）；
  - `00-design-spec.md`、`README.md`、`REMEDIATION-REPORT.md`、`index.html`。
- 未纳入本轮提交：图 2 / 图 3 / 图 6 的任何文件（内容与哈希均未变）。
- 约束复核：未修改 `main`、未创建 PR、未合并、未创建 Tag / Release、未修改 Issue #1、未触碰旧仓库。

## 9. 复现命令

在仓库根目录执行（Archify 3.2.0；路径按本机安装位置替换）：

```bash
ARCHIFY=<archify>/bin/archify.mjs
BASE=artifacts/skill-studio-next-architecture
for slug in 01-overall-product-architecture 02-a-vscode-studio 03-b-dsh-studio \
            04-vscode-dsh-integration 05-release-and-deployment 06-engineering-and-code-organization; do
  type=architecture
  [ "$slug" = "06-engineering-and-code-organization" ] && type=tree
  node "$ARCHIFY" finalize "$type" "$BASE/$slug.json" "$BASE/$slug.html" \
    --quality showcase --json --out-dir "$BASE/evidence"
  node "$ARCHIFY" validate "$type" "$BASE/$slug.json" --quality showcase --json > "$BASE/evidence/$slug.validate.json"
  node "$ARCHIFY" check "$BASE/$slug.html" --require-provenance --json > "$BASE/evidence/$slug.check.json"
done
node "$BASE/.review/tools/export-figures.mjs"
# 真实 ZIP 解压链接检查
node "$BASE/.review/tools/check-links.mjs" <extracted-dir>
```

# PR #24 第二轮评审问题响应矩阵

> 状态：DRAFT · 日期：2026-12-09
> 评审基线：PR #24 Head `8c906319ea083013a8fd40550f7ef11ce6ba479f`（本轮整改前）
> 关联：[总体架构](总体架构.md) · [Package Explorer 设计](package-explorer-extension.md) · [Skill Python 设计](skill-python-extension.md) · [Dependency 契约](dependency-contract.md) · [公共 API](extension-api.md) · [Extension 打包](extension-packaging.md) · [Demo Gate](demo-gates.md) · [ADR-0004](../decisions/ADR-0004-两扩展拆分与旧Studio依赖契约恢复.md)

## 0. 证据来源与编号说明

本矩阵逐项回应可核验的评审记录，**不虚构缺失编号**：

1. **第二轮独立评审（本轮整改依据）**：结论 CHANGES_REQUESTED，问题编号为 **R01–R08**（本任务说明中逐项列出）。可访问记录中**没有 P1、P3 或 QUESTION 条目**；因此本矩阵不编造这些编号。若评审方另有未公开的 P1/P3/QUESTION，需要评审方补发原始记录后再逐项回应。
2. **PR #24 已持久化的历史评审评论**（GitHub issue comments，时间为 2026-12-09 06:33–06:43 UTC）：
   - Independent Review 1（设计评审）：P2-01～P2-05，后一轮 re-review 标记 PASS；
   - Independent Review 2（集成评审）：P2-01～P2-04，后一轮 re-review 标记 PASS。
   上述 PASS 发生在**旧架构**（Package Explorer 依赖 DSH Core/Workspace Bridge、Skill Python 负责 Procedure 生成）下。负责人随后确认 D1/D2/D3 新决策，本轮按新架构重新判定这些 P2 的状态；历史 PASS 不再视为当前架构的通过结论。
3. 处理状态严格使用：**FIXED / DEFERRED / BLOCKED_EXTERNAL_INPUT / OUT_OF_SCOPE / NEEDS_OWNER_DECISION**。

> 说明：矩阵“原文件与行号”列按评审基线 `8c90631` 的**历史文件名**记录；本轮已将 `F01 Workspace & Skill Explorer.md` 改名为 `F01 DSH Workspace & Skill Navigator.md`、`F07 Package Lifecycle.md` 改名为 `F07 Package & Dependency Lifecycle.md`。历史路径保留原名以便对照基线。

## 1. 第二轮评审 R01–R08

| 编号 | 原始问题（摘要） | 原文件与行号（8c90631） | 本次处理方式 | 状态 | 证据 | 影响 Demo | 需负责人决策 |
|---|---|---|---|---|---|---|---|
| R01 | Dependency 旧契约未真实恢复：`skillc.project/v0.1`、`skillc.lock/v0.1`、`connectionAgent.skillStudio.*`、Snapshot Manifest、Digest、目录布局、Source Identity、Version/Revision、Add/Refresh/Update Lock/Remove 语义均含糊；并把旧实现没有的 rebuildable cache、Remove GC、原子 Update Lock、`generated/python` 摘要覆盖写成既有能力 | `docs/architecture/package-explorer-extension.md` 第 255–266 行；`docs/FD/F07 Package Lifecycle.md` 第 55–78 行；`docs/SR/SR-008-Package导入导出与示例.md` 第 50–62 行 | 新建 [dependency-contract.md](dependency-contract.md)，从旧仓源码/测试逐项恢复：配置键、声明/Lock 格式、Source Identity、Manifest、`skillc/snapshot/v1` 算法、目录布局、状态/诊断码、Add/Refresh/Update Lock/Remove 真实语义；单列“旧能力 vs NEW DESIGN”表；删除虚构能力并标记为后续增强；明确 `skillc.lock/v0.1` ≠ Compiler Lock ≠ Runtime SchemaRegistry；复核修正：`LOCK_SOURCE_MISMATCH` / `ORPHAN_LOCK` 在旧实现不可达（被项目校验提前拒绝），Lock/声明不一致为 `INVALID_PROJECT`，仅 Snapshot 内容破损为 `CORRUPT` | **FIXED**（含复核修正） | 旧仓 `ca-skill-studio-demo@9505e9f9…`：`dependency-snapshot.mjs`、`dependency-service.mjs`、`project-configuration.mjs`、`contract-acquisition.mjs`、`dependency-catalog-projection.mjs`、`docs/architecture/dependency-and-interface-package.md`；Golden vectors 见 dependency-contract.md §6.1，证据索引见 §11 | Gate 3/4 的契约基础；不影响 Gate 1/2 | 否 |
| R02 | Dependency 是 Project 级（Workspace Folder），不是 Skill 级；`getDependencies(packageUri)` 与 `onDidChangeDependencies` 作用域错误；需处理 multi-root | `docs/architecture/package-explorer-extension.md` 第 206–212 行；`docs/FD/F07 Package Lifecycle.md` 第 21–32 行；`docs/SR/SR-008-Package导入导出与示例.md` 第 15 行 | API 改为 Project 级：`getProject(projectUri?)`、`getDependencies(projectUri?)`、Project 级 `onDidChangeDependencies`；multi-root 省略 projectUri 时返回 undefined、不猜测；Skill 右键导入写入所属 Project；F07/SR-008 同步 | **FIXED** | [extension-api.md](extension-api.md) §3；[dependency-contract.md](dependency-contract.md) §2；旧仓 `project-configuration.mjs` 第 12–23 行 | Gate 3 | 否 |
| R03 | 最小公共 API 不完整：缺 Project Context、Project Dependencies、Provider 唯一标识/节点类型/子节点/TreeItem/更新/Dispose/错误隔离、版本检查；共享 TS Package 未定义 | `docs/architecture/package-explorer-extension.md` 第 197–249 行 | 新建 [extension-api.md](extension-api.md)：完整 TypeScript API v1、Project 级模型、Provider 契约、生命周期、5s 超时与原错误隔离、dispose 规则、能力对照表；定义 `packages/skill-studio-contracts`（共享模型/校验/摘要，不是第三个 Extension）；明确不暴露写能力 | **FIXED** | [extension-api.md](extension-api.md) §2–§7 | Gate 1/2/3 | 否 |
| R04 | Extension ID 与激活机制未固定（`to be finalized`）；`extensionDependencies`/`extensionPack`/`onView`/Commands/activitybar/views/menus 未核对；离线 VSIX 顺序未说明；Windows 行为未验证 | `docs/architecture/package-explorer-extension.md` 第 118、199 行；`docs/architecture/总体架构.md` §2.1 | 新建 [extension-packaging.md](extension-packaging.md)：固定 `odango-chan.skill-package-explorer` / `odango-chan.skill-python` / `odango-chan.skill-studio-pack`；给出三份 manifest 骨架与精确贡献点；区分 `extensionDependencies` 与 `extensionPack`；明确离线 VSIX 安装顺序；给出 Windows 验证矩阵；启用/禁用通过 Extensions 视图验证，不使用不存在的 `--enable-extension`，也不把非持久 `--disable-extension` 当作禁用验证；现有 `odango-chan.skill-studio` 0.4.0 为并行 DSH 产品线不占用 | **FIXED**（设计固定；Windows 实测属于 Gate 1/2 实施证据，本轮不宣称已测） | [extension-packaging.md](extension-packaging.md)；`publisher/name/engines` 证据来自现有分支 `feat/vscode-ui-round` 的 `vscode-extension/package.json` | Gate 2 | 否 |
| R05 | 只读语义需精确：UI/API 只读与编辑器强制只读的边界、Snapshot 完整性/fail closed、强制只读方案与代价 | `docs/architecture/package-explorer-extension.md` 第 144–152 行（基线已声明“不使文件只读”，但未给出强制只读方案/代价与 Snapshot fail-closed 细节） | [package-explorer-extension.md](package-explorer-extension.md) §5 明确“只读 = UI/API 只读 + 完整性校验，不是 URI 不可编辑”；列出强制只读的三种后续方案与代价（NEW DESIGN）；Snapshot 由 Dependency Service 管理、Digest 校验、损坏 fail closed、不得当有效依赖 | **FIXED** | [package-explorer-extension.md](package-explorer-extension.md) §5；[dependency-contract.md](dependency-contract.md) §6.3/§7.1 | Gate 1/3 | 否 |
| R06 | Library 与导入入口来源不清：入口、资源来源、Project Scope 混在一起；凭空假定 Library Catalog；未核对旧实现实际资源来源 | `docs/architecture/package-explorer-extension.md` 第 230–240、308–315 行；`docs/FD/F07 Package Lifecycle.md` 第 80–90 行；`docs/SR/SR-008-Package导入导出与示例.md` 第 64–89 行 | 保留两处入口（标题菜单 `view/title` + Skill 右键 `view/item/context`），均由 Skill Python 贡献、同一命令；区分入口/来源/Project Scope；核对旧仓无 Library Catalog 服务实现，首轮 Gate 4 使用本地 Schema Fixture；完整 Library Catalog 标为后续能力，不阻塞 Demo | **FIXED**（Library Catalog 本身 **DEFERRED**） | [package-explorer-extension.md](package-explorer-extension.md) §8；[skill-python-extension.md](skill-python-extension.md) §8；旧仓获取路径证据见 dependency-contract.md §3.3 | Gate 2/4 | 否 |
| R07 | Schema 导入只应做原始内容层：不得规定 Python 输出文件集合、`generated/python/` 目录契约、Procedure 导入生成模块、自动 Capability/Callable，也不得虚构 Schema 语义身份/Owner 权限 | `docs/architecture/package-explorer-extension.md` 第 317–323、331–336 行；`docs/FD/F07 Package Lifecycle.md` 第 108–145 行；`docs/SR/SR-008-Package导入导出与示例.md` 第 112–147 行 | 本轮只定义：OpenAPI 3.x / JSON Schema YAML/JSON、原字节保留、本地 `$ref` 闭包、写既有 `schema-bundle` kind + `upload` source 的 Dependency Snapshot、Digest 校验、失败关闭、Package Explorer 刷新；`generated/python/`、Python 消费资源、Schema→Capability/Callable、Schema→Procedure **全部 DEFERRED**；不虚构身份或 Owner 授权 | **FIXED**（生成部分 **DEFERRED**） | [skill-python-extension.md](skill-python-extension.md) §5；[dependency-contract.md](dependency-contract.md) §8；[demo-gates.md](demo-gates.md) Gate 4 | Gate 4 | 否 |
| R08 | 父级架构和文档未同步：Issue #20/#23 冲突；F04.02 旧 DSH 往返式 Schema 导入；F05/SR-003 旧 DSH Host LSP；F01/F07/SR-002/SR-008 职责与索引；总体架构 Core/IDE Bridge 三单元冲突；FD/SR 索引、README、修订记录、PR 描述未更新 | Issue #20 body “Design amendment” 段；Issue #23 body；`docs/FD/F04 CA Mode Authoring System.md` 第 23–33、102–113 行；`docs/FD/F05 Language Services.md` 第 13–15、25–27 行；`docs/SR/SR-003-Python语言服务与诊断.md` 第 19–21 行；`docs/architecture/总体架构.md` 第 12–16 行；FD/SR 索引；`docs/README.md` | 更新总体架构为 A/B 两条产品线并删除 A 对 DSH Core/IDE Bridge 的运行时依赖；F04.02 改为 Skill Python Importer + Dependency Snapshot，旧 DSH 往返式段落标 SUPERSEDED；F05/SR-003 拆分 DSH Client 与 Skill Python 两个语言服务轨道；F01/F07/SR-002/SR-008 同步职责；更新 FD/SR 索引、README、功能树、修订记录、Issue #20/#23、PR 描述 | **FIXED**（含复核 M5 修正） | 见本文 §3 交付文件清单；Issue/PR 更新见 §4；复核整改见 §7 | 全部 Gate 的可追溯性 | 否 |

**R 系列结论：** 8 项全部处理（R01/R04/R05 及 R08 的部分表述在第二轮独立复核后做了补充修正，见 §7）。其中 R04 的 Windows 实测、R06 的 Library Catalog、R07 的生成能力属于实施/Gate/延期项，不是设计遗漏；状态已在对应行注明。

## 2. 历史评审 P2 项的重新判定

> 历史记录中只有 P2 编号；无 P1/P3/QUESTION。

| 历史编号 | 原始问题（摘要） | 原文件与行号（8c90631） | 新架构下的判定 | 状态 | 说明 |
|---|---|---|---|---|---|
| Review 1 · P2-01 | Workspace Bridge 契约需要 create-directory/rename/delete/staging/rollback/version guard 等能力族 | `docs/architecture/package-explorer-extension.md`（旧版本 Workspace Bridge 章节） | 新架构不存在 DSH Workspace Bridge；Package Explorer 直接使用 VS Code `workspace.fs` 与 Workspace API。该问题前提消失 | **OUT_OF_SCOPE** | 不是删除有效设计，而是 A 产品线不再包含 Bridge；B 的 Bridge 仍为目标概念（总体架构 §3.2），具体契约需 B 侧另立设计，不作为 A 依赖 |
| Review 1 · P2-02 | Python-first Demo 需要格式中立的发现规则，不得从 `.py` 推断 Python Skill 或假定 procedure.py | 同上（格式检测章节） | Package Explorer 只按配置的 Skill root 发现含 `SKILL.md` 的目录；Python 特定标签/模板/检查等待正式 Skill/Runtime 元数据；不按 `.py` 推断 | **DEFERRED** | 依赖外部正式契约（ca-runtime-next / 中央 Skill 规范）提供格式判别；本轮不冻结 |
| Review 1 · P2-03 | Core-managed Skill root 不得硬编码，DSH 模式须从 Core Bridge 获取 | 同上（Skill root 章节） | 新架构没有 DSH Core/Bridge；A 使用显式配置的 VS Code Workspace 内 Skill root；DSH `.agents/skills` 只属于 B | **OUT_OF_SCOPE** | B 的 Profile Skill root 规则继续由 SR-002 管理 |
| Review 1 · P2-04 | 包元数据要求需明确：name/description 必填，name 与目录名一致；缺字段是 INCOMPLETE 不是隐藏 | F07 第 34–51 行；SR-008 第 17–26 行 | Package Explorer §6 明确 INCOMPLETE 可见；Skill Schema 要求 `SKILL.md` + frontmatter `name`/`description` 必填、name 与目录名一致 | **FIXED** | 见 package-explorer-extension.md §6 |
| Review 1 · P2-05 | ZIP 根选择需要确定性歧义规则 | F07 ZIP 章节 | 本轮有限 Demo 不含 ZIP 导入（Gate 1–4 无需 ZIP）；F07 保留确定性规则供后续实现，不作为本轮验收 | **DEFERRED** | 不是设计错误；范围外延后 |
| Review 2 · P2-01 | 父 Issue #20 未列出 Package Explorer | Issue #20 | 已更新 #20：两个独立 Extension + Pack、安装/运行位置、只读边界、无 DSH Bridge、Pack 仅安装分组 | **FIXED** | Issue #20 已编辑（见 §4） |
| Review 2 · P2-02 | 总体架构把 Package Explorer 归给 DSH Client Plugin | `docs/architecture/总体架构.md` 第 12–16 行 | 总体架构 §0/§2 明确 A/B 两条产品线；Package Explorer 属 A 独立 Extension；DSH Client Plugin 属 B | **FIXED** | 见 总体架构.md |
| Review 2 · P2-03 | StudioHome 可能重复 Package Explorer | `docs/architecture/总体架构.md`；F01 | StudioHome 明确为 B 的 Session 快捷入口，不拥有完整树/Dependencies/Build Artifacts/包生命周期；A 的 Package Explorer 不依赖 DSH | **FIXED** | 见 总体架构 §3.3、package-explorer-extension.md §1 |
| Review 2 · P2-04 | 跨界面文件导航需与父 IDE Bridge 对齐 | `docs/architecture/总体架构.md` | A 不建立 Package Explorer 与 DSH 的 IDE Bridge；A 内部导航直接使用 VS Code 原生 editor；B 的 IDE Bridge 概念保留在 B，但不再作为 A 的依赖 | **OUT_OF_SCOPE** | 若未来打通 B↔A，另立设计 |

## 3. 本轮交付文件（与 R08 对应）

新增：

- `docs/architecture/dependency-contract.md`
- `docs/architecture/extension-api.md`
- `docs/architecture/skill-python-extension.md`
- `docs/architecture/extension-packaging.md`
- `docs/architecture/demo-gates.md`
- `docs/architecture/review-response-pr24.md`（本文）
- `docs/decisions/ADR-0004-两扩展拆分与旧Studio依赖契约恢复.md`

重写/更新：

- `docs/architecture/package-explorer-extension.md`
- `docs/architecture/总体架构.md`
- `docs/FD/F01 DSH Workspace & Skill Navigator.md`（由 `F01 Workspace & Skill Explorer.md` 改名）
- `docs/FD/F04 CA Mode Authoring System.md`（F04.02 Schema 导入所有权与 SUPERSEDED 标注）
- `docs/FD/F05 Language Services.md`
- `docs/FD/F07 Package & Dependency Lifecycle.md`（由 `F07 Package Lifecycle.md` 改名）
- `docs/SR/SR-002-PythonSkill工作区与源码编辑.md`
- `docs/SR/SR-003-Python语言服务与诊断.md`
- `docs/SR/SR-008-Package导入导出与示例.md`
- `docs/FD/FD 总索引.md`
- `docs/SR/SR 总索引.md`
- `docs/README.md`
- `docs/design/00-existing-capability-inventory.md`
- `docs/design/01-product-functional-reorganization.md`
- `docs/architecture/旧Studio功能迁移盘点.md`
- `docs/治理/功能树与需求追踪基线.md`
- `docs/治理/修订记录.md`
- Issue #20、Issue #23、PR #24 描述

## 4. 外部记录更新与验证

| 项 | 位置 | 状态 |
|---|---|---|
| 父 Issue #20 职责与三单元更新 | GitHub Issue #20 | 本轮更新；见 `gh issue view 20` |
| 子 Issue #23 设计更新 | GitHub Issue #23 | 本轮更新；含 ID、API、Dependency 契约、Demo Gate 指针 |
| PR #24 描述 | GitHub PR #24 body | 本轮更新；与实际修改文件一致 |
| PR #24 状态 | GitHub PR #24 | 保持 OPEN / Draft；未合并、未转 Ready、未 APPROVE、未发布、未打 Tag |
| Windows VS Code Desktop 实测 | Gate 1–4 | **DEFERRED 到实施阶段**；本轮 docs-only，不提供伪造证据 |

## 5. 是否影响 Demo

| Gate | 影响 | 说明 |
|---|---|---|
| Gate 1 Package Explorer 独立运行 | 不受 R01–R08 阻塞 | 设计已固定 ID/视图/只读命令/API 版本检查 |
| Gate 2 Skill Python 集成 | 不受阻塞（R04 实测属 Gate 1/2 自身验收） | 安装顺序、菜单入口、Provider 注册、Python DSL 验证方法已定义 |
| Gate 3 Dependency 读取 | 依赖 R01/R02 设计完成 | 契约与 Project Scope 已固定；实施只需按契约构造 fixture |
| Gate 4 Schema 原始导入 | 依赖 R06/R07 设计完成 | 只做原始内容层，不依赖 Library Catalog 或生成能力 |

## 6. 本轮不处理的事项（明确）

- 任何 Extension 代码实现、VSIX 构建、Windows 实测（属于后续实施与 Gate）。
- Schema Python Generator、`generated/python/`、Schema→Capability/Callable、Schema→Procedure。
- AI Authoring Service、模型调用、Provider Key、Procedure Generator、DSH CA 模式运行时集成。
- Library Catalog 服务实现。
- ca-runtime-next PR #16 语法冻结；仍为 Draft 候选。
- 合并、Ready、GitHub APPROVE、发布、Tag。

## 7. 第二轮独立复核整改记录（提交前自检）

在此之前另做了一轮独立只读复核，结论为 **NO（需先修）**。以下问题已在同一提交前修复：

| 复核编号 | 问题 | 修正 | 状态 |
|---|---|---|---|
| BLOCKER B1 | 诊断码/状态映射与旧实现不符：`LOCK_SOURCE_MISMATCH` / `ORPHAN_LOCK` 在旧 resolver 中不可达；Lock/声明不一致被错映射为 `CORRUPT` | [dependency-contract.md](dependency-contract.md) §7.1 改为“旧项目校验提前拒绝 → `PROJECT_CONFIG_INVALID` / `INVALID_PROJECT`”；`CORRUPT` 仅表示已锁定 Snapshot 的 Manifest/字节/摘要不一致；同步 F07/PE/API/Gate 3/SR-008 | **FIXED** |
| BLOCKER B2 | `--enable-extension` 不存在；`--disable-extension` 不持久，不能用于禁用验证 | [extension-packaging.md](extension-packaging.md) §7/§8 改为 Extensions 视图 Disable/Enable + Reload Window；明确 CLI 语义限制 | **FIXED** |
| MAJOR M1 | multi-root “显式选择 Project” 无落地机制，读取 undefined 与写入 fail 两套语义混用 | [extension-api.md](extension-api.md) §3.1 定义读取/写入分场景规则；PE 树按 Workspace Folder 分 Project；导入无活动 Project 时 QuickPick、取消 BLOCKED；同步 F07/SR-008/Gate 3 | **FIXED** |
| MAJOR M2 | `revealInFiles` / `copyRelativePath` 无菜单入口，Gate 1 G1-06 不可执行 | [extension-packaging.md](extension-packaging.md) §3 增加 `view/item/context` 菜单；PE §7 定义基于当前 TreeView selection 的行为；G1-06 更新方法 | **FIXED** |
| MAJOR M3 | F04.02 旧 Host 往返 `$ref` 语义与 Skill Python Importer 相反 | F04.02 删除旧 Host 往返细节并指向 Importer；Importer 统一为“闭包根=入口目录、合法递归按访问集去重、仅不可解析/越界拒绝”；同步 F07/SR-008/Gate 4 | **FIXED** |
| MAJOR M4 | B 产品线宿主形态仅写 DSH Web，未列 VS Code 0.4.0 扩展；三处“VS Code 右侧 DSH Chat”含混 | [总体架构.md](总体架构.md) §0 列出 B 的两个载体与阶段；F01/F07/SR-008 Procedure 责任处按载体表述 | **FIXED** |
| MAJOR M5 | R08 过早 FIXED：00 盘点仍写 Skill Python “作者功能”；SR-002 ZIP 仍指向 A 的 SR-008；功能树 ZIP 状态过期 | 三处已修正（Skill Python 只做语言服务/Preview；B 的 ZIP 另立 SR 且 DEFERRED；功能树 ZIP 标 DEFERRED） | **FIXED** |
| MINOR | source 字段校验夸大、interface-release 行号、命名来源表述、Update Lock 失效归因、Refresh 的 interface-zip 例外、旧 AI 设置键、staging 十六进制说明、API 自相矛盾、Provider 注册后刷新、证据指针、P2-01 Bridge 载体、Gate 前置措辞、PE 非目标恢复 | 已按复核意见逐项修正 | **FIXED** |
| 复检 MAJOR-1 | multi-root 规则仍四处不一致（API JSDoc、PE 树图、contract “fail”、Gate 前置、SR-008 AC） | 统一 API JSDoc 与 §3.1；PE 树图加 multi-root/Project 根说明；contract 区分读取 `undefined` 与写入 BLOCKED；Gate 2/3 前置改为“最小能力可用”；SR-008 AC 同步 | **FIXED** |
| 复检 MAJOR-2 | Lock `snapshotDigest` 被篡改时的期望未按旧实现区分 | Gate 3 G3-07 拆为：非法格式 → INVALID_PROJECT；合法但目录缺失 → BLOCKED；合法但内容不匹配 → CORRUPT；Lock/声明不一致 → INVALID_PROJECT；contract §7.1 补对应映射 | **FIXED** |
| 复检 MINOR | extension-api 孤立代码围栏、诊断码表头、PE 菜单覆盖、F04 历史 UI 标注、PR body/Issue 精度 | 已逐项修正 | **FIXED** |

## 8. 修订记录

| 日期 | 版本 | 修改 | 原因 |
|---|---|---|---|
| 2026-12-09 | 0.1.0 | 建立 R01–R08 与历史 P2 的逐项响应矩阵、交付文件清单与外部记录状态 | PR #24 第二轮评审 CHANGES_REQUESTED |
| 2026-12-09 | 0.2.0 | 增加第二轮独立复核整改记录；修正 R01/R04/R05 的表述与证据指针 | 复核结论 NO 的 BLOCKER/MAJOR/MINOR 整改 |

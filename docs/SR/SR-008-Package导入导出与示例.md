# SR-008：Skill Package 导入与 Project Dependency Service

> 版本：0.2.0 · 状态：DRAFT · 修订日期：2026-12-09
> 产品线：A（SKILL Studio VS Code Extension Suite）
> 功能设计：[F07 Package & Dependency Lifecycle](../FD/F07%20Package%20%26%20Dependency%20Lifecycle.md)
> 总体设计：[Package Explorer 与 Skill Python Extension 拆分](../architecture/package-explorer-extension.md)
> 权威契约：[Studio Dependency 契约](../architecture/dependency-contract.md)、[公共 Extension API](../architecture/extension-api.md)

本 SR 定义 A 产品线中的 Skill Package 浏览、Schema / 外部契约导入与 Project 级 Dependency 生命周期。ZIP / 模板 / 示例导入导出**不在本 SR 的本轮验收范围**，标记为 DEFERRED（见 §9）。

## 1. 目标与产品线归属

- **Package Explorer**（`odango-chan.skill-package-explorer`）：独立、只读的基础 VS Code Extension。提供 Activity Bar 入口、Skills / Dependencies 视图、资源导航和公共 API。不执行导入、写入、生成、Lock 修改或 Dependency 生命周期操作。
- **Skill Python**（`odango-chan.skill-python`）：独立功能 VS Code Extension，`extensionDependencies` 依赖 Package Explorer。承载 Schema Importer（原始内容层）、首期 Dependency Service、Python DSL 语言服务与 Python Preview。
- **SKILL Studio Pack**（`odango-chan.skill-studio-pack`）：VS Code Extension Pack，仅组合安装 Package Explorer 与 Skill Python，无业务逻辑。

两个 Extension 的维护源码与测试均为 TypeScript；**都没有 DSH 运行时依赖**（不依赖 DSH Client / Core / Session / Profile / Workspace Bridge）。Procedure 由用户或未来 B 产品线的 DSH Chat 的 CA 模式维护，不由这两个 Extension 生成。

## 2. 单元责任边界

| 能力 | Package Explorer | Skill Python |
|---|---|---|
| Skills / Dependencies 只读视图 | 是 | 注册补充只读 Provider |
| 打开 / Reveal / Copy Relative Path | 是（导航） | 使用共享导航 API |
| 读取 Dependency 声明 / Lock / Snapshot | 是（直接按契约读取） | 是 |
| Import 菜单入口 | 只提供 View ID / `contextValue` | 用原生 Commands / Menus 贡献 |
| Schema / OpenAPI 原始内容导入 | 否 | 是（Importer） |
| Snapshot 创建 / Digest / Manifest | 否 | 是（Dependency Service） |
| Add / Refresh / Update Lock / Remove | 否 | 是（Dependency Service） |
| Python DSL 语言服务 / Python Preview | 否 | 是 |
| 生成 / 修改 Procedure | 否 | 否（用户 / CA 模式负责） |
| 任意文件 CRUD | 否 | 否 |
| ZIP / 模板 / 示例导入导出 | 否 | **DEFERRED**（不在 Gate 1–4） |

Package Explorer 自己读取语言无关的 Dependency 契约；没有 Skill Python 时只读浏览与 Dependency 读取仍然工作。Skill Python 缺失时两处 Import 菜单不出现。

## 3. Skill Package 形态

- Skill Package 是 Workspace 中真实存在的目录；ZIP 只是后续导入/导出的传输格式（DEFERRED）。
- Demo 使用显式配置的 Skill root（`connectionAgent.skillStudio.skillsRoot`），不假设 DSH 专用的 `.agents/skills` 路径，不递归扫描整个 Workspace。
- 根目录必须有 `SKILL.md`；frontmatter 的 `name` / `description` 必填，`name` 为 kebab-case 且与目录名一致；缺字段或名称不一致的包可见但标记 INCOMPLETE。
- 建议的 Procedure 入口为 `scripts/procedure.py`。该路径有 ca-runtime-next PR #9 的历史目录证据，但 PR #9 使用旧作者 API 且已关闭未合并；新路径仍需 ca-runtime-next / 中央 Skill Package 契约正式接受。
- 新版作者语法以 ca-runtime-next PR #16 的 Draft 候选为准；PR #15 是不同的运行时实现原型。不得混用 `@node(entry=True)` / `bind=` 原型语法与 PR #16 AST 赋值捕获语法。
- 本轮不要求新包包含 `scripts/contract.py`、`scripts/when.py` 或 `procedure.pyi`；这些文件是否必需由正式契约决定。

建议的 Demo 目录：

```text
<configured-skill-root>/
└── <skill-name>/
    ├── SKILL.md
    ├── schemas/             # 仅 Skill 自有 Schema
    ├── references/
    ├── scripts/
    │   └── procedure.py     # 候选路径；用户 / CA 模式维护
    └── tests/
```

## 4. Package Explorer 只读边界

- 独立 Activity Bar View Container；VS Code 原生 Files Explorer 保留。
- 两者展示同一 Workspace 的真实文件，不维护镜像或影子副本。
- Package Explorer 只读展示 Skills、Dependencies 和已注册的补充资源。
- 文件通过中央原生编辑器打开后可正常编辑保存；Package Explorer 本身不写文件。
- 不提供 New / Import / Update / Remove / Generate / Validate / Build 等业务操作。
- 不提供任意文件/目录新增、删除、重命名、移动。
- 提供版本化 Project 级只读 API v1：Project Context、Dependency 读取、补充 ResourceProvider 注册与资源导航（见 [extension-api.md](../architecture/extension-api.md)）。
- 功能 Extension 自己贡献命令及标题/右键菜单，不修改 Package Explorer 核心。

## 5. Dependency 契约（引用 dependency-contract.md）

Dependency 的完整格式、字段、Digest 算法与证据见 [dependency-contract.md](../architecture/dependency-contract.md)。本 SR 只约束职责与验收，不复制第二份契约，也不新造 Lock 文件名、Manifest schema 或 Snapshot 布局。

### 5.1 三个必须区分的对象

| 对象 | 归属 | 本 SR 关系 |
|---|---|---|
| Studio Project / Dependency / Lock | 本仓两个 Extension | 使用的契约（`connectionAgent.skillStudio.*`、`skillc.project/v0.1`、`skillc.lock/v0.1`、`.skill-studio/dependencies/`） |
| Compiler 派生 Interface Dependency Lock | CA Skill Compiler | 不使用、不转换、不冒充 |
| Runtime SchemaRegistry | ca-runtime-next / Host | 不使用、不复制；Snapshot 不是 Runtime admission |

### 5.2 Scope

- Dependency 属于 **Project / Workspace Folder**，不是 Skill 私有依赖。
- 配置写入目标 Workspace Folder（resource scope）；禁止回退到 User Settings / `globalState` / `workspaceState`。
- multi-root：Skills/Dependencies 树按 Workspace Folder 显示 Project 根；省略 `projectUri` 的读取 API 在无活动 Project 时返回 `undefined`（不猜测）；写入/导入必须显式选择 Project，无活动 Project 时 QuickPick，取消则 `BLOCKED`。
- Skill 右键发起的导入写入该 Skill 所属 Project 的声明与 Lock。

### 5.3 本轮恢复的能力（真实语义）

- 声明 + Lock + **不可变 Snapshot** + `skillc/snapshot/v1` Digest，目录 `.skill-studio/dependencies/<digest>/`。
- 读取时完整性校验与 fail closed：`READY` / `BLOCKED` / `CORRUPT` / `INVALID_PROJECT`。
- Add / Refresh / Update Lock / Remove 的真实语义，含 `UNCERTAIN`、Refresh 只观察、Remove 不回收 Snapshot。
- 读取、语言服务、校验与解析期间**禁止网络**：缺失即 `BLOCKED`，不得用远端最新内容替换。

**明确不得写成已有能力（旧实现没有；如未来需要，必须标 NEW DESIGN / DEFERRED 并另立 SR）：**

- 独立 rebuildable dependency cache 与 cache 分离；
- Remove 自动 GC 未引用 Snapshot；
- 设置对 / Update Lock 原子事务；
- `generated/python/` 或生成文件进入 Snapshot digest；
- Schema Python 生成。

以上如未来需要，必须标为 **NEW DESIGN** 并另立 SR。

### 5.4 生命周期语义

1. **Add / Update Lock**：显式用户确认 → 校验 alias / kind / source → 先写不可变 Snapshot（staging + rename）→ 再写设置对；部分写入失败返回 `UNCERTAIN`，绝不报告 `READY`。
2. **Refresh**：只观察 same source identity，返回 `{status, changed, candidateLock}`；不写文件、不改设置、不改 Lock；版本漂移只报告，用户显式 Update Lock 才应用。
3. **Remove**：显式确认；只移除声明与 Lock entry；**不删除 Snapshot、不做 GC**；部分失败 → `UNCERTAIN`。
4. **读取**：只消费已锁定 Snapshot；损坏/缺失/摘要不匹配 fail closed。

## 6. Import 入口、来源与 Project Scope

Package Explorer 不实现 Importer。两处 Import 入口均由 Skill Python 用 VS Code 原生 contribution points 贡献，调用同一个命令 `skillPython.importResource`：

1. Package Explorer 标题菜单：`contributes.menus["view/title"]`，`when: view == skillPackageExplorer.skills`（或 `...dependencies`）。
2. Skill 包右键菜单：`contributes.menus["view/item/context"]`，`when: view == skillPackageExplorer.skills && viewItem == skillPackage`。

必须区分三件事：

| 概念 | 含义 |
|---|---|
| Importer 入口 | 菜单/命令出现位置；由 Skill Python 贡献 |
| 资源来源 | 本轮 Demo 使用**本地 Schema Fixture**；不假定存在 Library Catalog 服务 |
| Project Dependency Scope | 导入结果写入 Project 级 Dependency / Lock / Snapshot，不是 Skill 私有文件 |

**Library Catalog：** 旧仓没有可核验的完整 Library Catalog 服务实现。本轮保留两处菜单入口设计，首轮 Gate 4 用本地 fixture 完成；完整 Library Catalog 标记为**后续能力（DEFERRED）**，不作为 Gate 1–4 的前置条件，也不虚构其接口。详见 [package-explorer-extension.md](../architecture/package-explorer-extension.md) §8。

## 7. Schema / OpenAPI 原始内容导入（Gate 4）

Demo 支持：

- OpenAPI 3.x YAML / JSON；
- JSON Schema YAML / JSON；
- Importer 能安全解析的相对 / 本地 `$ref` 闭包（闭包根 = 入口文件所在目录）；合法自引用/递归按访问集去重后允许，无法解析或超出支持方言的引用拒绝。

导入流程：

1. 用户通过两处 Import 入口之一选择本地 Schema 文件 / 目录（fixture）。
2. 读取原始字节并解析受支持的引用闭包；首版不联网获取远程引用。
3. 预览来源、文件清单、引用闭包、目标 Dependency 与 Project Scope。
4. 校验路径安全、引用可解析、摘要与既有契约结构。
5. 通过 Dependency Service 写入既有 `schema-bundle` kind + `upload` source 的不可变 Dependency Snapshot，并更新 Project 声明 / Lock。
6. Package Explorer 读取更新后的声明 / Lock / Snapshot 并刷新只读视图。

规则：

- **导入目标是 Project 级 Dependency Snapshot，不是 Skill 的 `schemas/`。** `schemas/` 仅存放 Skill 自己拥有和维护的 Schema。
- 保留原始内容、相对路径与来源，不把外部 Schema 复制到 Skill 包内。
- 失败或引用越界时 fail closed，不留下可被当作有效依赖的半成品 Snapshot；设置对部分失败必须报告 `UNCERTAIN`，不得报告成功。
- Schema-only Dependency 只提供 Schema；OpenAPI operation 不自动等于 Capability / Callable，不隐含 Owner 信任、Runtime Grant 或执行权限。

**明确 DEFERRED：** Schema → Python 消费资源、`generated/python/`、Schema → Capability / Callable、Schema → Procedure，全部不属于本 SR，不属于 Gate 4。

## 8. Procedure 责任

- Procedure 由用户直接编辑真实工作区，或未来由 B 产品线的 DSH Chat（DSH Web 右侧 Studio/Chat，或 `odango-chan.skill-studio` 0.4.0 VS Code 扩展的 Secondary Side Bar DSH Chat）的 CA 模式生成 / 修改。
- Package Explorer 只展示 Procedure 文件；Skill Python 只提供语言服务与只读 Python Preview。
- 两个 Extension 都不生成、不覆盖、不删除 Procedure；删除 AI Authoring Service、模型调用接口、Provider Key 管理、AI Procedure Generator、Procedure 自动生成服务与 CA 模式运行时集成。
- CA 模式后续实现不属于本 PR，且不阻塞本轮 Demo。

## 9. ZIP / 模板 / 示例（DEFERRED）

以下能力**不在 Gate 1–4**，不属于本 SR 本轮验收，标记为后续设计与实施：

- 从模板创建 Skill Package；
- 目录 / ZIP 导入导出与整包迁移；
- 示例（Examples）加载、替换与回滚；
- ZIP 根选择歧义、路径穿越、symlink 越界、重复规范化路径、特殊文件与资源上限的确定性拒绝规则；
- 导入过程不执行 Python、不运行 tests、不安装第三方依赖（作为后续实现必须遵守的约束保留）。

## 10. 验收条件（对齐 Gate 3 / Gate 4）

| AC | 内容 | 对应 Gate |
|---|---|---|
| AC-008-01 | Package Explorer 单独安装时 Skills / Dependencies 可只读浏览；不存在导入、写入、更新、删除或生成命令 | Gate 1 |
| AC-008-02 | Skill Python 安装后 `extensionDependencies` 生效，并能通过公共 API 注册补充只读 Provider | Gate 2 |
| AC-008-03 | 两处 Import 入口均由 Skill Python 贡献、调用同一命令；未安装 Skill Python 时入口不出现 | Gate 2 |
| AC-008-04 | 手工 legacy fixture 可展示 READY / BLOCKED / CORRUPT；篡改 Snapshot 字节/Manifest 后 fail closed；Lock 来源/声明不一致按 INVALID_PROJECT 处理而不是 CORRUPT | Gate 3 |
| AC-008-05 | Dependency 按 Project / Workspace Folder 解析；multi-root 无活动 Project 时读取返回 `undefined`、不猜测；写入/导入必须显式选择 Project（取消则 BLOCKED），不回退到 User Settings | Gate 3 |
| AC-008-06 | Refresh 不修改 Lock；Update Lock 必须显式操作；Remove 不自动 GC | Gate 3 |
| AC-008-07 | 合成 OpenAPI fixture 经 Importer 写入既有 `schema-bundle` + `upload` Snapshot，保留原始内容与本地 `$ref` 闭包 | Gate 4 |
| AC-008-08 | 导入失败或引用缺失时不留下可被当作有效依赖的半成品 Snapshot；设置对部分失败报告 `UNCERTAIN`，不得报告成功 | Gate 4 |
| AC-008-09 | 导入不生成 Python、不生成 Procedure、不复制到 Skill 自有 `schemas/` | Gate 4 |
| AC-008-10 | 两个 Extension 源码与测试均为 TypeScript；无 DSH 运行时依赖；Procedure 不生成 | Gate 1–4 |

上述 AC 当前全部 **NOT_RUN**；仅设计定义，未实施、未在 Windows VS Code Desktop 实测，不得标记 PASS。

## 11. 引用与证据

- [dependency-contract.md](../architecture/dependency-contract.md) §11（旧仓 `ca-skill-studio-demo@9505e9f9…` 源码与测试证据）
- [package-explorer-extension.md](../architecture/package-explorer-extension.md) §8（Import 入口与责任）
- [extension-api.md](../architecture/extension-api.md)（Project 级只读 API v1）
- [skill-python-extension.md](../architecture/skill-python-extension.md)（Importer 与 Dependency Service 设计）
- [extension-packaging.md](../architecture/extension-packaging.md)（ID、manifest、VSIX 顺序）
- [demo-gates.md](../architecture/demo-gates.md)（Gate 1–4）
- [review-response-pr24.md](../architecture/review-response-pr24.md)（R01/R02/R06/R07 响应）

## 12. 修订记录

| 日期 | 版本 | 修订者/模型 | 章节 | 修改 | 原因 | 关联 |
|---|---|---|---|---|---|---|
| 2026-12-09 | 0.2.0 | DeepSeek Harness | 全文 | 标题与范围对齐 A 产品线：Package Explorer 只读；Skill Python 承载 Importer 与 Dependency Service；Dependency 改为引用权威契约并删除旧实现并不存在的后续增强能力承诺；Schema 原始内容导入 Gate 4；两处菜单入口；Library Catalog 无证据 → 本地 fixture、后置；ZIP/模板/示例 DEFERRED；Procedure 归用户/CA 模式；验收对齐 Gate 3/4 | PR #24 第二轮评审 R01/R02/R06/R07/R08 |

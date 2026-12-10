# F07 Package & Dependency Lifecycle

> 版本：0.3.0 · 状态：DRAFT · 日期：2026-12-09
> 总体设计：[Package Explorer 与 Skill Python Extension 拆分](../architecture/package-explorer-extension.md)
> 权威契约：[Studio Dependency 契约](../architecture/dependency-contract.md)、[公共 Extension API](../architecture/extension-api.md)
> 跟踪：[Issue #23](https://github.com/odango-chan/dsh-skill-studio/issues/23) · PR #24 第二轮架构整改

本功能定义 A 产品线（SKILL Studio VS Code Extension Suite）中的 Skill Package 与 Dependency 生命周期：谁读、谁写、写什么、在什么范围内写，以及哪些能力属于本轮 Demo、哪些必须明确延期。

## 1. 三个交付单元与责任边界

| 能力 | Package Explorer | Skill Python | SKILL Studio Pack |
|---|---|---|---|
| Skills / Dependencies 视图 | 只读展示 | 注册补充只读资源 | 无 |
| 打开 / Reveal / Copy Relative Path | 是（导航） | 使用共享导航 API | 无 |
| 读取 Dependency 声明 / Lock / Snapshot | 是（直接按契约读取，不依赖 Skill Python） | 是 | 无 |
| Add / Refresh / Update Lock / Remove | 否 | 是（Dependency Service 首期实现） | 无 |
| Snapshot 创建 / Digest / Manifest | 否 | 是 | 无 |
| Schema 原始内容导入（Importer） | 否 | 是 | 无 |
| Import 菜单入口 | 只提供 View ID / contextValue | 用 VS Code 原生 Commands / Menus 贡献命令 | 无 |
| Python DSL 语言服务 / Python Preview | 否 | 是 | 无 |
| 生成或修改 Procedure | 否 | 否（用户 / CA 模式负责） | 无 |
| 任意文件 CRUD | 否 | 否 | 无 |
| ZIP / 模板 / 示例导入导出 | 否 | **DEFERRED**（后续 SR，不在 Gate 1–4） | 无 |
| 安装分组 | 无 | 无 | 是（仅组合安装） |

规则：

- Package Explorer 是**独立、只读的基础 VS Code Extension**，自己的 Activity Bar `skillPackageExplorer`；Extension ID 为 `odango-chan.skill-package-explorer`。
- Skill Python 是**独立功能 VS Code Extension**，Extension ID 为 `odango-chan.skill-python`，通过 `extensionDependencies` 功能依赖 Package Explorer。
- SKILL Studio Pack 的 Extension ID 为 `odango-chan.skill-studio-pack`，只做安装分组，不写 `extensionDependencies`，不是第三个运行时服务。
- 两个 Extension 的维护源码与测试均为 TypeScript；二者**没有 DSH 运行时依赖**（不依赖 DSH Client / Core / Session / Profile / Workspace Bridge）。
- Package Explorer 永远不反向依赖 Skill Python；没有 Skill Python 时 Dependencies 读取与只读浏览仍然工作。
- 语言无关的 Dependency 数据模型、校验与摘要实现放在共享 TypeScript Package（如 `@odango-chan/skill-studio-contracts`），它不是第三个 Extension。

## 2. F07.01 Package 发现与只读浏览（Package Explorer）

一个 Skill Package 是 Workspace 中真实存在的目录，不是数据库里的虚拟副本，也不是 DSH Profile 的私有对象。

```text
<configured-skill-root>/
└── <skill-name>/
    ├── SKILL.md              # 必需作者入口
    ├── schemas/              # 仅 Skill 自有 Schema（导入的契约不写这里）
    ├── references/
    ├── scripts/
    │   └── procedure.py      # 候选路径；用户 / CA 模式维护
    └── tests/
```

规则：

1. 目录根必须有 `SKILL.md`；frontmatter 的 `name` / `description` 必填，`name` 是 kebab-case 且与目录名一致。
2. 缺 `SKILL.md`、缺 frontmatter 字段或 `name` 与目录名不一致的包仍然可见，并标记 **INCOMPLETE**；不得隐藏，也不得报成有效包。
3. Skill root 由显式配置（`connectionAgent.skillStudio.skillsRoot`，resource / workspace-folder scope）决定；本轮 Demo 不递归扫描整个 Workspace。
4. **不猜 DSH 根**：不假设 `.agents/skills`，不把 DSH Profile 的 Skill 发现约定当作 Package Explorer 的发现规则。
5. 不创建空占位目录；只展示实际存在或 Provider 注册的节点。
6. `scripts/procedure.py` 只是候选路径（ca-runtime-next PR #9 已关闭的历史布局先例，PR #16 语法仍是 Draft）；`when.py` / `contract.py` / `.pyi` 是否必需由正式 Skill/Runtime 契约决定，本轮不强制。
7. Procedure 只是 Package 中的真实文件：Package Explorer 展示它，Skill Python 提供语言服务与 Preview，用户或 CA 模式在真实工作区中编辑；两个 Extension 都不生成、不覆盖、不删除 Procedure。

## 3. F07.02 Dependency 声明 / Lock / Snapshot 读取与完整性

Dependency 是 **Project / Workspace Folder 级**配置，不是单个 Skill 的私有依赖。完整字段、格式与证据见 [dependency-contract.md](../architecture/dependency-contract.md)；本节只记录 F07 的职责与语义摘要，不复制第二份契约。

### 3.1 必须先区分三个对象

| 对象 | 归属 | 标识 / 位置 | 本功能关系 |
|---|---|---|---|
| Studio Project / Dependency / Lock | 本仓两个 Extension | VS Code resource-scoped settings + `skillc.project/v0.1` / `skillc.lock/v0.1` 语义 + `.skill-studio/dependencies/` | **本功能使用的契约** |
| Compiler 派生 Interface Dependency Lock | CA Skill Compiler | `connectionagent.io/interface-dependency-lock/v1alpha1` | 不使用、不转换、不冒充；退役 Compiler lock 不复制 |
| Runtime SchemaRegistry | ca-runtime-next / Host | Runtime 自己的 Schema 注册与解析 | 不使用、不复制；Snapshot 不是 Runtime admission |

`skillc.lock/v0.1` 是 Studio-owned provenance lock，**不是** Compiler Lock，也不是 CA-SL 编译器锁的别名。

### 3.2 Scope 与配置

- 配置作用域：VS Code resource scope，写入目标 Workspace Folder（`ConfigurationTarget.WorkspaceFolder`）。
- 设置键：`connectionAgent.skillStudio.dependencies`、`connectionAgent.skillStudio.dependencyLock`，以及只读的 `skillsRoot`。
- 多根 Workspace：Skills/Dependencies 树按 Workspace Folder 显示 Project 根节点；省略 `projectUri` 的读取 API 在无活动 Project 时返回 `undefined`（不猜测、不合并）；写入/导入必须显式选择 Project（无活动 Project 时 QuickPick，取消则 `BLOCKED`）；不回退到 User Settings / `globalState` / `workspaceState`。
- Skill 右键发起的导入，写入的仍是该 Skill 所属 **Project** 的声明与 Lock，不是 Skill 私有依赖。
- `skillc.project/v0.1` 是读取配置后返回对象的规范化 schema 版本常量，**不是**磁盘文件；本功能不创建 `skill-project.yaml` / `skill.lock.yaml`。

### 3.3 本轮恢复的能力（不得夸大）

| 能力 | 状态 | 说明 |
|---|---|---|
| 声明 + Lock + 不可变 Snapshot + Digest | LEGACY（恢复） | 目录 `.skill-studio/dependencies/<digest>/`，摘要算法 `skillc/snapshot/v1` |
| 读取时完整性校验与 fail closed | LEGACY（恢复） | READY / BLOCKED / CORRUPT / INVALID_PROJECT |
| Add / Refresh / Update Lock / Remove 真实语义 | LEGACY（恢复） | 含 UNCERTAIN、无 GC、Refresh 只观察 |
| 独立 rebuildable cache | **NEW DESIGN（后续）** | 旧实现没有独立缓存层，本轮不定义 |
| 未引用 Snapshot 自动 GC | **NEW DESIGN（后续）** | Remove 不自动删除 Snapshot |
| 设置对原子事务 | **NEW DESIGN（后续）** | 旧实现明确 UNCERTAIN，本轮不承诺原子性 |
| `generated/python/` 或生成文件进入 Snapshot digest | **DEFERRED** | 旧 Snapshot 只覆盖原始 source 字节，本轮不定义 |
| Schema Importer | **NEW DESIGN（本 PR 设计 Gate 4，不实现）** | 使用既有 `schema-bundle` kind + `upload` source，不新增 Lock 格式 |

**明确不得写成已有承诺（若未来需要，必须标 NEW DESIGN / DEFERRED 并另立 SR）：** 独立可重建缓存、Remove 自动 GC、Update Lock 原子、`generated/python/` 位于 Snapshot digest 内、Schema Python 生成。

### 3.4 读取状态与诊断

只读解析返回 `skillc.resolver/v0.1` 语义，UI 映射为：

| Shared model | 旧 resolver 语义 | 含义 |
|---|---|---|
| `READY` | `READY` | 所有声明都有匹配 Lock，且 Snapshot 校验通过 |
| `BLOCKED` | `BLOCKED` | 缺少 Snapshot / 未锁定 / 源暂不可用；不当作有效依赖 |
| `CORRUPT` | `ERROR`（`LOCKED_SNAPSHOT_CORRUPT`） | 已锁定 Snapshot 的 Manifest/字节/摘要不一致；fail closed |
| `INVALID_PROJECT` | `ERROR`（`PROJECT_CONFIG_INVALID`） | 项目设置结构非法，或 Lock 与声明不一致 / 孤儿 Lock（旧项目校验阶段拒绝） |

诊断码：`PROJECT_CONFIG_INVALID`、`DEPENDENCY_UNLOCKED`、`GIT_COMMIT_NOT_PINNED`、`LOCKED_SNAPSHOT_MISSING`、`LOCKED_SNAPSHOT_CORRUPT`。旧 resolver 源码还定义 `LOCK_SOURCE_MISMATCH` / `ORPHAN_LOCK`，但旧项目配置校验会提前拒绝这些输入并使 resolver 返回 `PROJECT_CONFIG_INVALID`，因此它们不是可达状态；详细映射见 [dependency-contract.md](../architecture/dependency-contract.md) §7.1。Package Explorer 与 Skill Python 都必须能展示上述有效状态。

## 4. F07.03 Import 入口与 Dependency 生命周期（真实语义）

所有写操作由 **Skill Python 的 Dependency Service** 拥有；Package Explorer 永远只读，不 resolve 网络、不改 Lock、不创建 Snapshot。

### 4.1 Add / Update Lock

1. 必须显式用户确认；取消即 `BLOCKED`，不写入。
2. 校验 alias、kind 与 source；重新计算候选 Snapshot digest 与文件清单。
3. **先写不可变 Snapshot**（staging + host filesystem rename，`overwrite:false`），再写设置对 `dependencies` + `dependencyLock`。
4. 写设置对可能部分失败：返回 `UNCERTAIN`，要求用户检查；绝不报告 `READY`。
5. 完成后重新 resolve，返回真实状态。
6. Update Lock 用新 Snapshot 替换 Lock entry；旧 Snapshot 文件保留、不自动删除。更新已锁定依赖必须由用户显式发起，Refresh 不会自动应用。

### 4.2 Refresh

- 只做**观察**：重新获取同一 source identity 的内容，计算候选 Lock entry，返回 `{status, changed, candidateLock}`。
- 不写文件、不改设置、不改 Lock；版本漂移只报告。
- 用户必须显式 Update Lock 才应用候选结果。
- `upload` source 允许内容变化但必须保留同一 `upload` 别名；其他 source 必须保留 source identity。

### 4.3 Remove

- 必须显式确认。
- 只从 `dependencies` 与 `dependencyLock` 移除对应项。
- **不删除 Snapshot 文件，不做 GC**；未引用 Snapshot 继续留在 `.skill-studio/dependencies/`，等待未来显式清理。
- 部分写入失败 → `UNCERTAIN`。

### 4.4 读取 / 分析期间禁止网络

读取、语言服务、校验与解析只消费已锁定 Snapshot；缺失即 `BLOCKED`，不得在读取路径发起网络获取，也不得用“latest”替换损坏或缺失内容。任何内容/清单不一致都必须 fail closed。

### 4.5 失败关闭与半成品

- 解析或校验失败时不得创建 Snapshot、不得修改声明/Lock。
- 写入阶段：先发布 Snapshot，再写设置对；设置对不是原子事务，部分失败返回 `UNCERTAIN` 并要求用户检查，**绝不报告 READY**。这是旧实现的已知限制，本轮不承诺原子回滚。
- 暂存目录位于同一 `.skill-studio` 根；host 不提供 rename 时操作 `BLOCKED`，不得发布半成品 Snapshot。
- 损坏的 Snapshot 显示为 `CORRUPT`，其内容不得当作有效依赖继续展示或参与分析。

## 5. F07.03（续）Import 入口、来源与 Project Scope

Package Explorer **不实现 Importer**，也不拥有导入入口的业务逻辑。两处 Import 入口都由 Skill Python 用 VS Code 原生 contribution points 贡献，调用同一个命令 `skillPython.importResource`：

1. Package Explorer 标题菜单：`contributes.menus["view/title"]`，`when: view == skillPackageExplorer.skills`（或 `...dependencies`）。
2. Skill 包右键菜单：`contributes.menus["view/item/context"]`，`when: view == skillPackageExplorer.skills && viewItem == skillPackage`。

Package Explorer 只提供稳定的 View ID 与 `contextValue`（`skillPackage`、`dependency`、`dependencySnapshot`、`packageResource`）。详见 [package-explorer-extension.md](../architecture/package-explorer-extension.md) §8 与 [extension-packaging.md](../architecture/extension-packaging.md)。

必须区分三件事：

| 概念 | 含义 |
|---|---|
| Importer 入口 | 菜单/命令出现在哪里；由 Skill Python 贡献 |
| 实际资源来源 | 本轮 Demo 使用本地 Schema 文件（fixture）；不假定存在 Library Catalog 服务 |
| Project Dependency Scope | 导入结果写入 Project 级 Dependency/Lock/Snapshot，不是 Skill 私有文件 |

**Library Catalog：** 旧仓没有可核验的“完整 Library Catalog 服务”实现，本轮不假定其存在。保留两处菜单入口的设计，首轮 Gate 4 使用本地 Schema Fixture；完整 Library Catalog 标记为**后续能力（DEFERRED）**，不阻塞双 Extension Demo，也不作为 Gate 1–4 的前置条件。

## 6. F07.04 Schema 原始内容导入（Gate 4）

本轮只做**原始内容层**，不做生成：

- 支持 OpenAPI 3.x 与 JSON Schema 的 YAML / JSON。
- 保留原始字节、相对路径与来源；解析受支持的本地 `$ref` 闭包（闭包根 = 入口文件所在目录；合法自引用/递归按访问集去重后允许）。
- 拒绝无法解析、不受支持、歧义、越界或不安全的引用；首版不联网获取远程引用。
- 写入既有依赖契约的 `schema-bundle` kind + `upload` source 的不可变 Dependency Snapshot，并计算 `skillc/snapshot/v1` Digest。
- 校验失败、引用缺失或路径越界时 fail closed，不创建 Snapshot，不产生半成品。
- 导入结果**不复制到 Skill 自有的 `schemas/`**，也不写入 references/。
- OpenAPI operation 不自动等于 Capability / Callable；不隐含 Owner 信任、Runtime Grant 或执行权限。

**明确 DEFERRED（不属于本轮）：**

- Schema → Python 生成、`generated/python/` 契约与生成文件集合。
- Schema → Capability / Callable 自动绑定。
- Schema → Procedure 生成。
- 由 Schema 推导业务顺序、分支或执行语义。

## 7. Procedure 责任（本轮纠正；不属于 F07.04）

- Procedure 由**用户**直接编辑真实工作区文件，或未来由 B 产品线的 DSH Chat（DSH Web 右侧 Studio/Chat，或 `odango-chan.skill-studio` 0.4.0 VS Code 扩展的 Secondary Side Bar DSH Chat）的 **CA 模式**生成/修改。
- 两个 Extension 都不生成、不修改 Procedure；Package Explorer 只展示文件，Skill Python 只提供 Python DSL 语言服务与只读 Python Preview。
- CA 模式的后续实现不属于本 PR，且**不阻塞**本轮 Extension Demo。
- 删除 AI Authoring Service、模型调用接口、Provider Key 管理、AI Procedure Generator、Procedure 自动生成服务与 DSH CA 模式运行时集成。
- `scripts/procedure.py` 只是候选路径；语法候选以 ca-runtime-next PR #16 Draft 为准，PR #16 未冻结，不得写成正式契约。

## 8. ZIP / 模板 / 包创建（DEFERRED，不在 Gate 1–4）

以下能力**不在 Gate 1–4**，不列入本轮验收，标记为后续 SR/设计：

- 从模板创建新 Skill Package。
- 目录 / ZIP 导入导出与整包迁移。
- 示例（Examples）加载、替换与回滚。
- ZIP 根选择歧义、路径穿越、symlink 越界、重复路径与资源上限的确定性拒绝规则（保留为后续设计输入，不作为本轮实现）。
- 导入过程不执行 Python、不运行 tests、不安装第三方依赖。

## 9. 验收条件与 Gate 1–4 映射

| Gate | 范围 | 对应本功能条款 | 当前状态 |
|---|---|---|---|
| Gate 1 | Package Explorer 独立安装并只读运行；独立 Activity Bar；Skills / Dependencies 视图；与原生 Files Explorer 共存 | §1、§2、§3.4 | NOT_RUN |
| Gate 2 | Skill Python 安装、`extensionDependencies`、Provider 注册、两处 Import 菜单入口、Python DSL 验证 | §1、§5 | NOT_RUN |
| Gate 3 | 用手工 legacy fixture 读取 Dependency：READY / BLOCKED / CORRUPT 可展示；篡改后 fail closed；不隐式更新 Lock | §3、§4 | NOT_RUN |
| Gate 4 | 合成 OpenAPI fixture 经 Skill Python Importer 写入 `schema-bundle` Snapshot；保留原字节与本地 `$ref` 闭包；Digest 校验；失败无半成品；不生成 Python / Procedure | §5、§6 | NOT_RUN |

验收规则：

- 每个 Gate 独立验收；后续 Gate 不阻塞已完成 Gate；所有 Gate 需要 Windows VS Code Desktop 实测证据（截屏 / 日志 / 版本），本轮 docs-only，全部 NOT_RUN。
- Package Explorer 不存在导入、写入、Dependency 变更、Python 生成命令。
- Dependencies 读取不依赖 Skill Python；Skill Python 缺失时 Import 菜单不出现。
- Refresh 不修改 Lock；Update Lock 必须显式操作；Remove 不自动 GC。
- 缺失、损坏或 Digest 不匹配的锁定 Snapshot 一律 fail closed。
- 两个 Extension 均无 DSH 运行时依赖；Pack 仅安装分组。

## 10. 引用

- [Studio Dependency 契约](../architecture/dependency-contract.md)
- [Package Explorer 只读设计](../architecture/package-explorer-extension.md)
- [Skill Python 设计](../architecture/skill-python-extension.md)
- [公共 Extension API v1](../architecture/extension-api.md)
- [Extension 打包与 ID](../architecture/extension-packaging.md)
- [Demo Gate 1–4](../architecture/demo-gates.md)
- [PR #24 第二轮评审响应](../architecture/review-response-pr24.md)
- [ADR-0004 两扩展拆分与旧 Studio 依赖契约恢复](../decisions/ADR-0004-%E4%B8%A4%E6%89%A9%E5%B1%95%E6%8B%86%E5%88%86%E4%B8%8E%E6%97%A7Studio%E4%BE%9D%E8%B5%96%E5%A5%91%E7%BA%A6%E6%81%A2%E5%A4%8D.md)

## 11. 修订记录

| 日期 | 版本 | 修订者/模型 | 修改 | 原因 |
|---|---|---|---|---|
| 2026-12-09 | 0.3.0 | DeepSeek Harness | 整体重写：三单元责任表、Package/Dependency 模型改为引用权威契约、删除旧实现并不存在的后续增强能力、恢复 Add/Refresh/Update Lock/Remove 真实语义、Import 入口归 Skill Python、Schema 原始内容导入 Gate 4、Procedure 责任纠正、ZIP/模板 DEFERRED、验收对齐 Gate 1–4 | PR #24 第二轮评审 R01/R02/R06/R07/R08 |

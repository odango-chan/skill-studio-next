# Studio Dependency 契约（v0.1 真实恢复）

> 状态：DRAFT（设计恢复，不是实现） · 修订日期：2026-12-09
> 跟踪：[Issue #23](https://github.com/odango-chan/dsh-skill-studio/issues/23) · 父设计：[Issue #20](https://github.com/odango-chan/dsh-skill-studio/issues/20)
> 关联：[Package Explorer 设计](package-explorer-extension.md) · [公共 API](extension-api.md) · [Skill Python 设计](skill-python-extension.md) · [Demo Gate](demo-gates.md)

本文恢复旧 Skill Studio 已经实现的 Dependency 声明、Project Lock、Snapshot、Digest 和生命周期语义，供本轮两个独立 VS Code Extension 使用。

**边界声明：**

- 本文只恢复**已经存在并有源码/测试证据**的契约；旧实现没有的能力一律标为 **NEW DESIGN（后续增强）**，不得写成旧功能迁移。
- 本文不重新定义 Compiler、CA-SL、Owner、Host 或 Runtime 契约。Studio 的 `skillc.*` 与 Compiler 的 `interface-dependency-lock/v1alpha1`、Runtime 的 SchemaRegistry 是三个不同对象。
- 本轮不实现代码。Package Explorer 只按本文读取；Skill Python 的 Dependency Service 是首个写入实现。

## 1. 三个必须区分的对象

| 对象 | 归属 | 标识 / 位置 | 本文关系 |
|---|---|---|---|
| Studio Project / Dependency / Lock | Skill Studio（本仓两个 Extension） | VS Code resource-scoped settings + `skillc.project/v0.1` / `skillc.lock/v0.1` 语义 + `.skill-studio/dependencies/` | **本文恢复的契约** |
| Compiler 派生的 Interface Dependency Lock | CA Skill Compiler（v2.1.0 Development Build） | `connectionagent.io/interface-dependency-lock/v1alpha1`，摘要域 `CA-SKILL-DEPENDENCY-SNAPSHOT\0v1\0` | 不使用、不转换、不冒充；未来接入必须另立 SR |
| Runtime SchemaRegistry | ca-runtime-next / Host | Runtime 自己的 Schema 注册与解析 | 不使用、不复制；Studio 不把 Snapshot 当作 Runtime admission |

**关键结论：** 旧 Studio 的 `skillc.lock/v0.1` **不是** Compiler Lock，也不是 CA-SL 编译器锁的别名。该名称沿自已退役的 Compiler v0.1 项目设置契约提案（旧仓 `contracts/v0.1/studio-settings-contributions.json`、`docs/architecture/plugin-managed-configuration-v0.1.md`），但在当前旧实现中语义已归 Studio 拥有，是 Studio-owned provenance lock；旧仓当前文档明确禁止把它当成 `interface-dependency-lock/v1alpha1`。本轮同样禁止自动转换旧 Compiler lock。

证据：

- `ca-skill-studio-demo@9505e9f9bc4359be4438f2c5c39c49f93f9f785a`，`docs/architecture/dependency-and-interface-package.md` §1（第 7–18 行）明确三方所有权与“Studio lock 不是 Compiler-owned lock”。
- 同仓 `experiments/ide-host/vscode/src/project-configuration.mjs` 第 4–6 行定义 `CONFIG_NAMESPACE = "connectionAgent.skillStudio"`、`PROJECT_SCHEMA_VERSION = "skillc.project/v0.1"`、`EMPTY_DEPENDENCY_LOCK = {version:"skillc.lock/v0.1",entries:[]}`。
- 同仓 `dependency-snapshot.mjs` 第 86–100 行把 Studio 摘要与 Compiler v2.1.0 摘要实现为两个独立函数，并在测试中断言二者不相等（`experiments/ide-host/tests/dependency-snapshot.test.mjs` 第 43–62 行）。

## 2. Project Scope：Workspace Folder 级，不是 Skill 级

旧 Dependency Lock 是**选定 Workspace Folder / Project 级**的配置，不是单个 Skill 的私有依赖。

- 配置作用域：VS Code resource scope，写入目标 Workspace Folder（`ConfigurationTarget.WorkspaceFolder`）。
- 多根 Workspace：读取 API 在无活动 Project 时返回 `undefined`（不猜测）；**写入 / 导入必须显式选择 Project root**，未选择时拒绝写入（`BLOCKED`）；旧实现内部函数对未选择场景抛 `multi-root workspace requires explicit project root selection`。读取与写入的完整规则见 [extension-api.md](extension-api.md) §3.1。
- 禁止回退到 User Settings、`globalState`、`workspaceState` 或浏览器存储。
- 一个 Skill 右键发起的导入，写入的仍是该 Skill 所属 **Project** 的 Dependency / Lock；不得解释成 Skill 私有依赖。

证据：`project-configuration.mjs` 第 12–23 行（`selectProjectFolder`）、第 59–71 行（`readProjectConfiguration`）、第 73–84 行（`updateProjectConfiguration` 的 WorkspaceFolder 写入）；`docs/architecture/plugin-managed-configuration-v0.1.md` 第 22 行（历史提案中的 scope 规则，当前实现仍遵守）。

## 3. Project 配置与 Dependency 声明

### 3.1 VS Code 设置键

| 设置键 | Scope | 默认值 | 写入者 |
|---|---|---|---|
| `connectionAgent.skillStudio.skillsRoot` | resource / workspace-folder | `"skills"`（旧 v0.1 固定值） | 用户设置；本轮 Demo 只读 |
| `connectionAgent.skillStudio.dependencies` | resource / workspace-folder | `[]` | 仅 Dependency Service（Skill Python 首期实现）显式写入 |
| `connectionAgent.skillStudio.dependencyLock` | resource / workspace-folder | `{version:"skillc.lock/v0.1",entries:[]}` | 仅 Dependency Service 显式 Add / Update Lock / Remove |
| `connectionAgent.skillStudio.defaultBuildTarget` | application | `"all"` | 用户；本轮 Demo 不使用 |

**命名澄清：** `skillc.project/v0.1` 是读取配置后返回对象的规范化 schema 版本常量，**不是**磁盘上的项目文件；Dependency 声明实际保存在 VS Code Workspace Folder 设置中（通常是 `.vscode/settings.json`）。本文不使用也不创建 `skill-project.yaml`、`skill.lock.yaml`。

**已删除的旧设置键：** 旧仓 VS Code manifest 还包含 `connectionAgent.skillStudio.ai.gatewayUrl` / `connectionAgent.skillStudio.ai.model`，它们属于已删除的 AI Authoring 能力，不进入本契约、Package Explorer 或 Skill Python 的 A 产品线设计。

### 3.2 Dependency 声明格式

```ts
type DependencyKind = "tool-catalog" | "schema-bundle" | "interface-package";

/** 旧实现只把 source 当作对象；具体字段由各自的 acquisition 适配器解释。 */
interface DependencySource {
  type: string;
  [field: string]: unknown;
}

interface DependencyDeclaration {
  id: string;                // 项目内唯一 alias
  kind: DependencyKind;
  source: DependencySource;
}
```

结构校验（恢复自 `project-configuration.mjs` 第 25–57 行）：

- `dependencies` 必须是数组，长度 ≤ 256。
- `id`：`^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$`，长度 ≤ 80，项目内唯一。
- `kind`：必须是上表三个值之一。
- `source`：必须是对象；**旧项目配置校验不做字段级校验**。字段级语义由各 acquisition 适配器（3.3）负责，并在写入前规范化；Lock entry 的 `kind` 与 `source` 必须与声明**逐字段规范化相等**（canonical JSON 比较）。
- 共享 TypeScript Package 中的字段级 schema 校验属于 **NEW DESIGN**（本轮设计，非旧能力迁移）。

### 3.3 Source Identity（来源身份）

旧实现支持以下 source 类型；字段名与语义以源码为准。

| source.type | 字段 | 版本 / Revision 语义 | 证据 |
|---|---|---|---|
| `upload` | `upload`（项目内稳定别名，≤160）、`contentDigest`（`sha256:<64hex>`） | 内容摘要；Refresh 允许内容变化但必须保留同一 `upload` 别名 | `contract-acquisition.mjs` 第 48–59 行 |
| `git` | `repository`（HTTPS）、`path`（安全相对路径）、`ref`（可变 ref） | Lock 另存 `resolvedRevision`：必须是 40 位小写 commit SHA；仅 ref 不算 pinned | `contract-acquisition.mjs` 第 73–98 行；`dependency-service.mjs` 第 150–154 行 |
| `builtin` | `bundleId`、`version` | 显式版本；例：`studio-example-toolcatalog@1.0.0` | `contract-acquisition.mjs` 第 114–131 行 |
| `interface-zip` | `upload`、`contentDigest`、`packageId`、`version`、`publisher` | 来自 Interface Package manifest 的精确身份；ZIP 原字节参与摘要 | `dependency-integration.mjs` 第 314–339 行 |
| `interface-release` | `repository`、`tag`、`asset`、`expectedSha256`、`assetId` | 精确 published Release tag + asset + SHA-256；禁止 `latest` 或可变 URL | `interface-release-acquisition.mjs` 第 11–71 行 |
| `mcp` | `connectionId` | **保留字段但不作为可用获取路径**：`acquireMcp` 明确 fail closed，`tools/list` 不能发布 ToolCatalog 或授权 Owner | `contract-acquisition.mjs` 第 61–72 行 |

**版本 / Revision 的准确含义：**

- 旧实现没有统一的 `version` 字段；版本语义由 source 承载（`builtin.version`、`interface-zip.version`、`interface-release.tag`、`git.ref + resolvedRevision`、`upload.contentDigest`）。
- `resolvedRevision` 只对 Git source 有意义，且必须是完整 commit SHA；Demo 与 Gate 3 不要求 Git source。
- 第一轮 Demo（Gate 3）读取手工构造的 legacy fixture；Gate 4 只使用 `upload` source，写入既有 `schema-bundle` kind。**Schema Importer 本身是新增实现，不是旧功能迁移。**

## 4. Project Lock 格式

```ts
interface DependencyLock {
  version: "skillc.lock/v0.1";
  entries: DependencyLockEntry[];      // ≤ 256
}

interface DependencyLockEntry {
  id: string;
  kind: DependencyKind;
  source: DependencySource;            // 必须与声明规范化相等
  snapshotDigest: string;              // "sha256:<64hex>"
  files: SnapshotFile[];               // 规范化文件清单
  resolvedRevision?: string;           // 仅 Git source：40 位 commit SHA
}

interface SnapshotFile {
  path: string;                        // 安全相对路径
  size: number;                        // 字节数
  sha256: string;                      // "sha256:<64hex>"
}
```

校验规则（恢复自 `project-configuration.mjs` 第 31–55 行与 `dependency-service.mjs` 第 129–170 行）：

- `dependencyLock.version` 必须恰为 `"skillc.lock/v0.1"`。
- 每个 lock entry 必须对应**同名声明**；`kind` / `source` 必须与声明一致。
- `snapshotDigest` 必须匹配 `^sha256:[a-f0-9]{64}$`。
- entry `id` 不得重复；出现无对应声明的 entry 时旧项目校验直接失败（对外 `PROJECT_CONFIG_INVALID` / `INVALID_PROJECT`）；resolver 内的 `ORPHAN_LOCK` 分支不可达。
- 声明没有 lock entry 记 `DEPENDENCY_UNLOCKED`。
- Git source 的 `resolvedRevision` 缺失或不是 40 位 commit SHA 记 `GIT_COMMIT_NOT_PINNED`。

**旧实现不做的事（不得写成已有能力）：**

- Lock / 声明写入不是原子事务：`writeDependencySettingsPair` 顺序写两个设置项，任一失败返回 `UNCERTAIN`，不保证回滚或原子更新。
- Lock 没有 schema 校验器之外的迁移/升级机制；不自动转换旧 Compiler lock。

## 5. Snapshot 目录布局与 Manifest

### 5.1 目录布局

```text
<workspace-folder>/
├── .vscode/settings.json                     # connectionAgent.skillStudio.* 声明与 Lock
└── .skill-studio/
    ├── staging/<12 字节随机数的 24 位十六进制>/  # 仅写入过程中的暂存目录
    └── dependencies/
        └── <snapshotDigest 去掉 "sha256:">/  # 64 位小写十六进制
            ├── manifest.json                 # 存储元数据（或 .snapshot-store-N.json）
            └── <package 原始文件…>            # 原字节，保持相对路径
```

- 目录名 = `snapshotDigest.slice(7)`，必须匹配 `^[a-f0-9]{64}$`；不合法直接 ERROR。
- 若 package 自身根目录已有 `manifest.json`，Snapshot 存储元数据改名为 `.snapshot-store-1.json`、`.snapshot-store-2.json`…，避免覆盖包内容。
- 暂存目录位于同一 `.skill-studio` 根；写入完成后必须通过 host filesystem rename 以 `overwrite:false` 发布到最终目录。host 不提供 rename 时该操作 **BLOCKED**，不得发布半成品。
- 失败时清理暂存目录；即使清理失败，也只会留下 staging，不会被当作已锁定的 Snapshot。

证据：`dependency-service.mjs` 第 9–12 行（`snapshotDirectory`）、第 39–47 行（`snapshotManifestPath`）、第 49–96 行（`writeImmutableSnapshot`）。

### 5.2 Snapshot Manifest 格式

```ts
interface SnapshotManifest {
  version: "skillc.snapshot-store/v0.1";
  snapshotDigest: string;          // "sha256:<64hex>"
  files: SnapshotFile[];           // 与 Lock entry.files 规范化相等
}
```

- Manifest 是快照内容的**存储元数据**，不是 package 自身的清单；package 原始文件原样保留。
- 读取时必须校验 `version`、`snapshotDigest` 与 `files` 三者都与 Lock entry 一致，否则 ERROR。
- 读取文件时逐个路径校验并重算摘要；缺失 → BLOCKED；内容/清单不一致 → ERROR（UI 展示为 CORRUPT）。

### 5.3 路径与资源限制（恢复）

- 路径：长度 ≤ 240、Unicode NFC 规范化、非绝对路径、无反斜杠、无冒号、每段匹配 `^[A-Za-z0-9_.-]+$`、不允许 `.` / `..`。
- 单文件 ≤ 2 MiB；文件数 ≤ 512；总大小 ≤ 16 MiB。
- 路径重复、越界、特殊字符在计算摘要之前拒绝。

证据：`dependency-snapshot.mjs` 第 4–5 行（限制常量）、第 14–21 行（`validateSnapshotPath`）、第 34–56 行（`sortedFiles`）。

## 6. Digest 算法（必须逐字节一致）

### 6.1 Studio Snapshot 摘要（`skillc/snapshot/v1`）

1. 校验并规范化文件清单；按 **UTF-8 路径字节**升序排序（不是平台 locale 排序）。
2. 拼接：
   - UTF-8 字符串 `skillc/snapshot/v1`
   - 1 个 NUL 字节（`0x00`）
   - 文件数量：大端 `u32`
   - 每个文件依次：
     - 路径字节长度：大端 `u32`
     - 路径 UTF-8 字节
     - 文件字节长度：大端 `u64`
     - 文件字节的 SHA-256（32 字节原始摘要）
3. 对整段拼接结果再做 SHA-256，输出 `sha256:<64 位小写十六进制>`。

文件清单中每个文件的 `size` / `sha256` 独立计算并写入 Manifest / Lock；**digest 覆盖顺序、路径、长度和每个文件的原始字节**。相同文件集合的不同输入顺序必须得到同一 digest。

证据：`dependency-snapshot.mjs` 第 73–85 行（`calculateSnapshot`）；golden vectors `experiments/ide-host/tests/fixtures/compiler-v01-snapshot-vectors.json`；测试 `experiments/ide-host/tests/dependency-snapshot.test.mjs` 第 9–25 行。可复核向量示例：

- `tool-contract.json`（157 字节，`sha256:cc9a063c…f9fd`）→ snapshotDigest `sha256:e767fe5bf3914658691d2502a44fc6ae0027f3499f92f854d6694bea8fd456b7`。
- `schemas/a.json` + `schemas/z.json`（乱序输入）→ snapshotDigest `sha256:2fe116aa838cfa3c6b5cd52fd4a535d7b4a15af28e2222bc0681b88c01f05e2f`。

### 6.2 不得混用的 Compiler 摘要域

Compiler v2.1.0 使用另一摘要算法（`CA-SKILL-DEPENDENCY-SNAPSHOT\0v1\0` 域 + 原始字节 framing + `u64` 长度），与 Studio 摘要**不相等**。旧仓实现与测试明确区分二者；本轮 Demo 不计算、不消费 Compiler 摘要。

证据：`dependency-snapshot.mjs` 第 86–100 行；测试第 43–62 行。

### 6.3 校验流程

1. 读取 Snapshot Manifest（缺文件时按有界重试 + `stat` 确认，仍缺 → BLOCKED）。
2. 校验 Manifest `version`、`snapshotDigest`、`files` 与 Lock entry 一致（否则 ERROR）。
3. 逐文件读取原字节，重算文件级 SHA-256 与整体 Snapshot digest，并比较完整 `files` 清单。
4. 任一不一致 → ERROR / CORRUPT；**绝不**把损坏内容继续当作有效依赖，也绝不用远端最新内容替换。

## 7. 生命周期语义（旧实现的真实行为）

所有写操作由 Dependency Service 拥有；Package Explorer 永远只读。首个实现由 Skill Python 承载。

### 7.1 Resolve / 读取

`resolveLockedDependencies(projectRoot)` 只读地解析声明与 Lock，返回：

```ts
interface DependencyResolution {
  apiVersion: "skillc.resolver/v0.1";
  status: "READY" | "BLOCKED" | "ERROR";
  snapshots: VerifiedSnapshot[];
  diagnostics: DependencyDiagnostic[];
}
```

**读取顺序与真实行为（重要）：** `resolveLockedDependencies` 先调用 `readProjectConfiguration`。项目配置校验在读取阶段就会拒绝下列情况并抛错：lock entry 无同名声明、`kind` / `source` 与声明不一致、`snapshotDigest` 非法等（`project-configuration.mjs` 第 31–55 行）。因此旧实现对外表现为：

- 项目配置结构 / Lock-声明一致性失败 → `PROJECT_CONFIG_INVALID`，resolver 聚合为 `ERROR`；
- `resolveLockedDependencies` 内部虽然定义了 `LOCK_SOURCE_MISMATCH`、`ORPHAN_LOCK` 分支（`dependency-service.mjs` 第 145–165 行），但在严格项目校验前置的情况下**不可达**，不应当作旧实现的常规可达状态。

诊断码（旧 resolver 诊断码，含不可达项）：

| 诊断码 | 旧实现可达性 | 说明 |
|---|---|---|
| `PROJECT_CONFIG_INVALID` | 可达 | 项目结构非法，或 Lock 与声明不一致 / 孤儿 Lock 在配置校验阶段被拒 |
| `DEPENDENCY_UNLOCKED` | 可达 | 声明没有对应 Lock entry |
| `GIT_COMMIT_NOT_PINNED` | 可达 | Git source 的 `resolvedRevision` 不是完整 40 位 commit SHA |
| `LOCKED_SNAPSHOT_MISSING` | 可达 | 锁定 Snapshot 缺失（host 无法确认）→ BLOCKED |
| `LOCKED_SNAPSHOT_CORRUPT` | 可达 | Manifest / 字节 / 摘要不一致或不可读 → ERROR |
| `LOCK_SOURCE_MISMATCH` | **旧实现不可达** | 旧 resolver 中定义；被严格项目配置校验提前拦截，实际表现为 `PROJECT_CONFIG_INVALID` |
| `ORPHAN_LOCK` | **旧实现不可达** | 同上；Lock entry 无声明时项目校验直接失败 |

聚合规则（有效可达路径）：

- 出现 `PROJECT_CONFIG_INVALID` 或 `LOCKED_SNAPSHOT_CORRUPT` → `ERROR`；
- 出现 `DEPENDENCY_UNLOCKED` / `GIT_COMMIT_NOT_PINNED` / `LOCKED_SNAPSHOT_MISSING` → `BLOCKED`；
- 无诊断 → `READY`。

UI 状态映射（Gate 3 使用）：

| Shared model（本 PR 定义） | 旧 resolver 语义 | 含义 |
|---|---|---|
| `READY` | `READY` | 所有声明都有匹配的 Lock，且 Snapshot 校验通过 |
| `BLOCKED` | `BLOCKED` | 缺少 Snapshot / 未锁定 / 源暂不可用；不当作有效依赖 |
| `CORRUPT` | `ERROR` 且诊断为 `LOCKED_SNAPSHOT_CORRUPT` | Manifest 或字节/摘要不一致；fail closed，绝不当作有效依赖 |
| `INVALID_PROJECT` | `ERROR` 且诊断为 `PROJECT_CONFIG_INVALID` | 项目设置结构非法，或 Lock 与声明不一致 / 孤儿 Lock（项目校验阶段拒绝） |

> Gate 3 明确要求 READY / BLOCKED / CORRUPT 可展示；`INVALID_PROJECT` 是本 PR 为可解释性补充的展示状态。篡改 Lock 的来源/声明一致性属于 `INVALID_PROJECT`，不是 `CORRUPT`；只有已锁定 Snapshot 内容/Manifest/Digest 被破坏才是 `CORRUPT`。**Lock entry 的 `snapshotDigest` 字段被篡改时按以下三种情况区分：**
> - 改成非法格式（不匹配 `^sha256:[a-f0-9]{64}$`）→ 项目校验失败 → `INVALID_PROJECT`；
> - 改成合法格式但指向不存在的 Snapshot 目录 → 读取时目录缺失 → `BLOCKED`（`LOCKED_SNAPSHOT_MISSING`）；
> - 改成合法格式、目录存在但 manifest/文件字节不匹配 → `CORRUPT`（`LOCKED_SNAPSHOT_CORRUPT`）。

### 7.2 Add / Update Lock（同一个 `applyDependency`）

1. 必须显式用户确认（`confirm()` 返回 `true`）；否则 `BLOCKED`。
2. 校验 alias 与 kind；重新计算候选 Snapshot digest 与文件清单。
3. **先写不可变 Snapshot**（staging + rename），再写设置对 `dependencies` + `dependencyLock`。
4. 写设置对可能部分失败：返回 `UNCERTAIN`，要求用户检查；绝不报告 READY。
5. 完成后重新 resolve，返回真实状态。
6. 更新已锁定依赖 = 用新 Snapshot 替换 Lock entry；旧 Snapshot 文件保留（不自动删除）。旧 UI 的确认文案与 `invalidateDependencyAnalysis` 回调约定：Update Lock 使依赖派生分析失效，要求重新分析。

**Update Lock 不保证原子更新**：两个设置写入不是事务；这是旧实现的已知限制，本轮 Demo 不承诺原子性。若未来要做原子事务，必须标为 **NEW DESIGN**。

### 7.3 Refresh

- 只做**观察**：重新获取 same source identity 的内容，计算候选 Lock entry，返回 `{status, changed, candidateLock}`。
- 不写文件、不改设置、不改 Lock。
- 版本漂移只报告；用户需显式 Update Lock 才应用。
- `upload` source 允许内容变化但必须保留同一 `upload` 别名；`interface-zip` 允许内容变化但必须保留同一 `upload` 别名；其他 source 必须保留 source identity。

### 7.4 Remove

- 必须显式确认。
- 只从 `dependencies` 与 `dependencyLock` 中移除对应项。
- **不删除 Snapshot 文件，不做 GC**。未引用 Snapshot 会继续留在 `.skill-studio/dependencies/`，等待未来显式清理。
- 部分写入失败 → `UNCERTAIN`。

### 7.5 读取 / 分析期间禁止网络

读取、LSP、校验、Build 解析都只消费已锁定 Snapshot；缺失即 BLOCKED，不得在读取路径发起网络获取或“latest”替换。

## 8. 旧能力 vs 新增设计（不得混淆）

| 能力 | 状态 | 说明 |
|---|---|---|
| `skillc.project/v0.1` 规范化项目设置 | **LEGACY（恢复）** | 常量 / 结构，不是磁盘文件 |
| `skillc.lock/v0.1` Studio Lock | **LEGACY（恢复）** | 与 Compiler lock 无关 |
| `.skill-studio/dependencies/<digest>/` 不可变 Snapshot | **LEGACY（恢复）** | 含 Manifest 与 stub rename 要求 |
| `skillc/snapshot/v1` 摘要算法 | **LEGACY（恢复）** | 有 golden vectors |
| 读取时完整性校验与 fail closed | **LEGACY（恢复）** | READY/BLOCKED/ERROR 语义 |
| Add / Update Lock / Refresh / Remove 语义 | **LEGACY（恢复）** | 含 UNCERTAIN、无 GC |
| 独立 rebuildable dependency cache | **NEW DESIGN（后续）** | 旧实现没有独立缓存层；不得写成旧功能 |
| Unreferenced Snapshot GC | **NEW DESIGN（后续）** | 旧 Remove 不自动 GC |
| 设置对原子事务 | **NEW DESIGN（后续）** | 旧实现明确 UNCERTAIN |
| `generated/python/` 及生成文件进入 Snapshot digest | **DEFERRED / NEW DESIGN** | 旧 Snapshot 只覆盖原始 source 字节；本轮不定义 `generated/python/` 契约 |
| Schema Importer（OpenAPI/JSON Schema → Snapshot） | **NEW DESIGN（本 PR 设计 Gate 4，不实现）** | 使用既有 `schema-bundle` kind + `upload` source，不新增 Lock 格式 |
| Project 级多根 API 抽象 | **NEW DESIGN（本 PR 定义）** | 旧实现是内部函数；API 化见 [extension-api.md](extension-api.md) |

> 关于“rebuildable cache”的澄清：历史提案 `docs/architecture/plugin-managed-configuration-v0.1.md` 曾把 Extension Storage 描述为“可重建缓存”，那是指通用 IDE 存储（布局/UI 状态/凭据等），不是 Dependency Snapshot 缓存层；旧 Dependency Service 从未实现独立的依赖缓存层。本轮不得把该历史措辞当作旧 Dependency 能力。

## 9. 与 Package Explorer / Skill Python 的职责映射

| 行为 | Package Explorer | Skill Python |
|---|---|---|
| 读取 `connectionAgent.skillStudio.*` 与 Snapshot | 是（只读，用共享 TS 包校验） | 是 |
| 展示 READY / BLOCKED / CORRUPT | 是 | 是 |
| Add / Update Lock / Refresh / Remove | 否 | 是（Dependency Service 首期实现） |
| 创建 Snapshot / Digest / Manifest | 否 | 是 |
| 写 VS Code 设置 / 更新 Lock | 否 | 是 |
| Schema Importer | 否 | 是（原始内容层） |
| 生成 Python / 修改 Procedure | 否 | 否（DEFERRED / 用户负责） |

Package Explorer 即使没有安装 Skill Python 也必须能读取本契约并展示依赖状态；共享数据模型与校验逻辑放在共享 TypeScript Package（见 [extension-api.md](extension-api.md)），但它不是第三个 Extension、不是运行时服务。

## 10. Demo 验收映射

- **Gate 3**：用手工 legacy fixture 验证读取。fixture 包含 `.vscode/settings.json` 与 `.skill-studio/dependencies/<digest>/`；至少构造 READY、BLOCKED（缺 Snapshot）、CORRUPT（篡改字节）三种状态；Package Explorer 独立安装可展示；篡改后 fail closed；不出现隐式 Lock 更新。
- **Gate 4**：合成 OpenAPI fixture 经 Skill Python Importer 变成既有契约的 `schema-bundle` Snapshot；保留原始内容与本地 `$ref` 闭包；Digest 校验；Package Explorer 刷新；失败不留下半成品；不生成 Python、不生成 Procedure。
- 详见 [demo-gates.md](demo-gates.md)。

## 11. 证据索引

旧仓固定基线：`odango-chan/ca-skill-studio-demo@9505e9f9bc4359be4438f2c5c39c49f93f9f785a`。

| 主题 | 证据 |
|---|---|
| 所有权与三类对象区分 | `docs/architecture/dependency-and-interface-package.md` §1 |
| Project scope / 设置键 | `experiments/ide-host/vscode/src/project-configuration.mjs` |
| 声明 / Lock 校验 | 同文件第 25–57 行；`experiments/ide-host/tests/project-configuration.test.mjs` |
| Snapshot 存储与读取 | `dependency-service.mjs` 第 49–128 行；`experiments/ide-host/tests/dependency-service.test.mjs` |
| Digest 算法与向量 | `dependency-snapshot.mjs` 第 73–85 行；`tests/dependency-snapshot.test.mjs`；`tests/fixtures/compiler-v01-snapshot-vectors.json` |
| Add / Refresh / Update / Remove | `dependency-service.mjs` 第 171–237 行；`tests/dependency-service.test.mjs` 第 120–176 行 |
| Source identity 字段 | `contract-acquisition.mjs`；`interface-release-acquisition.mjs`；`dependency-integration.mjs` 第 314–369 行 |
| 读取状态与诊断码 | `dependency-catalog-projection.mjs` 第 6–31 行；`dependency-service.mjs` 第 129–170 行 |

## 12. 修订记录

| 日期 | 版本 | 修改 | 原因 |
|---|---|---|---|
| 2026-12-09 | 0.1.0 | 从旧 Studio 源码/测试恢复 Dependency 契约，区分 LEGACY 与 NEW DESIGN，定义 UI 状态映射与 Gate 3/4 用法 | PR #24 第二轮评审 R01/R02/R05/R07 |

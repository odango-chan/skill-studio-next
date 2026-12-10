# Package Explorer 公共 Extension API（v1）

> 状态：DRAFT（设计定义） · 修订日期：2026-12-09
> 关联：[Package Explorer 设计](package-explorer-extension.md) · [Skill Python 设计](skill-python-extension.md) · [Dependency 契约](dependency-contract.md) · [Extension 打包](extension-packaging.md)

本文定义 Package Explorer 与 Skill Python（以及未来的其他语言功能 Extension）之间**唯一**的版本化 TypeScript API。它不是完整插件生态设计，只覆盖本轮 Demo 真正需要的能力。

**边界：**

- API 只读：不暴露文件写入、Dependency 生命周期修改、Snapshot 创建、Python 生成或任意命令执行。
- API 是 **Project 级**，不是单个 Skill 级。Dependency 属于 Project（Workspace Folder），见 [dependency-contract.md](dependency-contract.md) §2。
- API 不引入 DSH Client / Core / Session / Workspace Bridge 依赖。
- 共享 TypeScript Package 只承载数据模型与校验逻辑，不是第三个 Extension、不是运行时服务。

## 1. 发现、激活与版本检查

消费方（Skill Python）通过 VS Code Extension API 取得 Package Explorer 的 activation export：

```ts
const extension = vscode.extensions.getExtension(
  "odango-chan.skill-package-explorer"
);
if (!extension) {
  // Package Explorer 未安装/被卸载：提示并停用依赖功能
  return;
}
const api = (await extension.activate()) as PackageExplorerApiV1;

if (api.apiVersion !== 1) {
  // 未知主版本：拒绝使用，提示升级 Skill Python 或 Package Explorer
  return;
}
```

规则：

1. 主版本精确匹配：`apiVersion === 1` 才可使用；未知主版本必须失败关闭，不做“尽力兼容”。
2. Skill Python 在 `package.json` 声明 `"extensionDependencies": ["odango-chan.skill-package-explorer"]`；这是**功能依赖**，不是安装组合。
3. 兼容策略：同一主版本内允许新增可选字段/方法；破坏性变更必须发布 `apiVersion: 2` 并保留迁移窗口。
4. `activate()` 抛出或返回非对象 → 消费方按“Package Explorer 不可用”处理，显示可操作错误，不静默降级成伪成功。
5. Package Explorer 从不反向依赖任何功能 Extension；没有 Skill Python 时 API 仍然可用（Dependencies 读取能力不依赖 Skill Python）。

## 2. 数据模型

以下类型是 Package Explorer 公共 API 的一部分，也是共享 TypeScript Package 的导出类型（实现可拆分文件，但字段语义固定）。

```ts
/** 一个 VS Code Workspace Folder；Project = 该 folder。 */
export interface ProjectRef {
  /** Workspace folder 的 URI（真实文件系统 URI）。 */
  readonly uri: vscode.Uri;
  /** workspaceFolders 中的索引，稳定于当前窗口会话。 */
  readonly index: number;
  /** VS Code workspace folder 名称。 */
  readonly name: string;
}

export interface ProjectContext {
  readonly project: ProjectRef;
  /** 本项目配置的 Skill root（绝对 URI）。 */
  readonly skillRoot: vscode.Uri;
  /** Skill root 下发现的 Skill Package（只读快照，按名称排序）。 */
  readonly skills: readonly SkillRef[];
  /** 本 PR 定义的项目声明 / Lock 解释版本，用于变化通知去重。 */
  readonly dependencyVersion: number;
  /** 读取过程中的非致命诊断（例如 Skill root 不存在）。 */
  readonly diagnostics: readonly DependencyDiagnostic[];
}

export interface SkillRef {
  readonly projectUri: vscode.Uri;
  /** SKILL.md 所在目录的真实 URI。 */
  readonly uri: vscode.Uri;
  /** 目录名；是否与 frontmatter name 一致另见 packageState。 */
  readonly name: string;
  /** "valid" | "incomplete"：缺 SKILL.md/frontmatter 字段时仍可见，不隐藏。 */
  readonly packageState: "valid" | "incomplete";
  readonly diagnostics: readonly string[];
}

export interface DependencyState {
  readonly project: ProjectRef;
  readonly version: number;
  /** 与 [dependency-contract.md] §7.1 的 UI 状态映射一致。 */
  readonly status: "READY" | "BLOCKED" | "CORRUPT" | "INVALID_PROJECT";
  readonly dependencies: readonly DependencyView[];
  readonly diagnostics: readonly DependencyDiagnostic[];
}

export interface DependencyView {
  readonly id: string;
  readonly kind: "tool-catalog" | "schema-bundle" | "interface-package";
  readonly declaredSource: Readonly<Record<string, unknown>>;
  readonly state:
    | "READY"
    | "UNLOCKED"
    | "MISSING_SNAPSHOT"
    | "CORRUPT_SNAPSHOT";
  /** 已校验的 Snapshot 目录 URI；只有 READY 时存在。 */
  readonly snapshotUri?: vscode.Uri;
  readonly snapshotDigest?: string;
  readonly resolvedRevision?: string;
  readonly diagnostics: readonly DependencyDiagnostic[];
}

export interface DependencyDiagnostic {
  readonly severity: "error" | "warning" | "info";
  readonly code:
    | "PROJECT_CONFIG_INVALID"
    | "DEPENDENCY_UNLOCKED"
    | "GIT_COMMIT_NOT_PINNED"
    | "LOCKED_SNAPSHOT_MISSING"
    | "LOCKED_SNAPSHOT_CORRUPT"
    | "SKILL_ROOT_MISSING";
  readonly message: string;
  readonly dependencyId?: string;
}
```

> **诊断码与状态映射以 [dependency-contract.md](dependency-contract.md) §7.1 为准。** 旧 resolver 源码中还定义了 `LOCK_SOURCE_MISMATCH` / `ORPHAN_LOCK`，但旧实现的项目配置校验会在读取前直接拒绝这些输入（`PROJECT_CONFIG_INVALID`），因此它们不是可展示的 DependencyView 状态；本 API 不暴露这两个 state。孤儿 Lock / 声明不一致由 Project 级 `status: "INVALID_PROJECT"` + 诊断表达。

`version` 是 Package Explorer 内部的单调递增计数（每次声明/Lock/相关文件变化 +1）；消费方用它判断是否需要重新读取，不把它当内容摘要。

## 3. API v1 接口

```ts
export interface PackageExplorerApiV1 {
  /** 主版本；必须精确为 1。 */
  readonly apiVersion: 1;

  // ---- 1. Project Context ----
  /**
   * 解析/返回 Project 上下文。
   * - projectUri 省略且窗口只有一个 Workspace Folder：返回该 folder；
   * - projectUri 省略且多根：有活动 Project 时返回活动 Project；无活动 Project
   *   时返回 undefined，不猜测（规则见 §3.1）；
   * - projectUri 不属于当前 workspaceFolders：返回 undefined。
   */
  getProject(projectUri?: vscode.Uri): Promise<ProjectContext | undefined>;

  // ---- 2. Project Dependencies（只读） ----
  /**
   * 读取 Project 的 Dependency 声明 / Lock / Snapshot 校验结果。
   * 语义同 getProject 的 projectUri 解析规则；无法解析时返回 undefined。
   * 只读：不 resolve 网络、不修改 Lock、不创建 Snapshot。
   */
  getDependencies(
    projectUri?: vscode.Uri
  ): Promise<DependencyState | undefined>;

  // ---- 3. Resource Provider 注册 ----
  /**
   * 注册只读补充资源 Provider。
   * 返回 Disposable：dispose = 注销；注销后 Package Explorer 不再调用该 provider。
   * 同一 provider id 重复注册失败（抛错），不静默覆盖。
   */
  registerResourceProvider(
    provider: PackageResourceProvider
  ): vscode.Disposable;

  // ---- 4. Resource Change 通知 ----
  /** Workspace Folders 增加/删除/重排，或 Project 集合变化。 */
  readonly onDidChangeProjects: vscode.Event<void>;
  /** 某 Project 的声明/Lock 变化，或依赖状态重新计算结果变化。 */
  readonly onDidChangeDependencies: vscode.Event<DependencyChangeEvent>;
  /** Package Explorer 中当前活动资源变化（用户选择/导航）。 */
  readonly onDidChangeActiveResource: vscode.Event<ResourceRef | undefined>;

  // ---- 5. Resource Navigation ----
  /** 在 Package Explorer 中定位并选中一个已存在资源；成功返回 true。 */
  revealResource(ref: ResourceRef): Promise<boolean>;
  /** 用中央原生编辑器打开一个已存在的真实文件 URI。 */
  openResource(ref: ResourceRef, options?: { preview?: boolean }): Promise<boolean>;
}

export interface DependencyChangeEvent {
  readonly projectUri: vscode.Uri;
  readonly version: number;
  readonly status: DependencyState["status"];
}
```

### 3.1 Multi-root 规则

| 场景 | 读取 API（`getProject` / `getDependencies`） | 写入/导入（Skill Python 的 Add / Update Lock / Import） |
|---|---|---|
| 单 Workspace Folder | 省略 `projectUri` → 返回该 Project | 省略 → 使用该唯一 Project |
| 多 Workspace Folder，有活动 Project | 省略 → 返回**活动 Project**（来自用户最近一次树选择/导航） | 省略 → 使用活动 Project |
| 多 Workspace Folder，无活动 Project | 省略 → 返回 `undefined`，**不猜测** | 必须显式选择 Project；命令显示 QuickPick（列出 Workspace Folders）并由用户确认；取消则 `BLOCKED`，不写入 |
| `projectUri` 不属于当前 `workspaceFolders` | 返回 `undefined` | 拒绝并提示，不写入 |

- “活动 Project”由 Package Explorer 的树选择决定：多根时 Skills/Dependencies 视图按 Workspace Folder 分组显示 Project 根节点，选中任一节点即确定当前 Project。
- Package Explorer 的树必须能区分并显示多个 Project；不能把多个 Workspace Folder 的依赖混成一个全局列表。
- API 本身不提供写入方法；“写入/导入必须显式 Project”是 Skill Python Dependency Service 的调用约束（见 [skill-python-extension.md](skill-python-extension.md) §5/§6）。

`openResource` 只打开真实或 Provider 声明的只读虚拟文档，不创建、不写入；`preview` 仅透传 VS Code 的预览编辑器语义。

## 4. Resource Provider 契约

```ts
export type ProviderAnchorKind = "project" | "skill" | "dependencySnapshot";

export interface ProviderAnchor {
  readonly kind: ProviderAnchorKind;
  readonly projectUri: vscode.Uri;
  /** kind=skill 时为 Skill 目录 URI。 */
  readonly skillUri?: vscode.Uri;
  /** kind=dependencySnapshot 时为依赖 id 与已校验 digest。 */
  readonly dependencyId?: string;
  readonly snapshotDigest?: string;
  /** 父资源锚点（Provider 自己的分层节点）。 */
  readonly parent?: ResourceRef;
}

export interface PackageResourceProvider {
  /**
   * 全局唯一 id，格式 extension-id/provider-id，
   * 例如 "odango-chan.skill-python/python-resources"。
   */
  readonly id: string;
  readonly displayName: string;
  readonly version?: string;

  /**
   * 返回该锚点下的补充只读节点。
   * - 无贡献返回 []；
   * - 不允许写文件；
   * - 例外/超时由 Package Explorer 隔离，不影响其他 Provider 和基础树。
   */
  getChildren(
    anchor: ProviderAnchor
  ): Promise<readonly PackageResourceNode[]>;

  /** 可选：自定义 TreeItem 映射；未提供时使用 Package Explorer 默认映射。 */
  getTreeItem?(
    node: PackageResourceNode,
    defaultItem: vscode.TreeItem
  ): vscode.TreeItem | Thenable<vscode.TreeItem>;

  /**
   * 可选：变化通知。
   * - undefined：该 Provider 的全部节点失效；
   * - refs：仅这些节点及其祖先需要刷新。
   */
  readonly onDidChange?: vscode.Event<
    readonly ResourceRef[] | undefined
  >;

  /** 可选：Provider 自己的清理钩子。Package Explorer 不调用它，见 §4.4。 */
  dispose?(): void;
}

export interface PackageResourceNode {
  /** Provider 内稳定唯一 id；用于刷新与导航。 */
  readonly id: string;
  readonly kind: "group" | "file" | "virtualDocument";
  readonly label: string;
  readonly description?: string;
  readonly tooltip?: string;
  readonly collapsibleState?: "none" | "collapsed" | "expanded";

  /** 真实 Workspace 文件 URI；kind=file 时通常提供。 */
  readonly resourceUri?: vscode.Uri;
  /** kind=virtualDocument 时为 content provider 的只读 URI。 */
  readonly virtualUri?: vscode.Uri;

  /** 稳定 contextValue，供 Provider 自己的菜单 when 子句使用。 */
  readonly contextValue?: string;
  /** 仅允许只读/导航命令；Package Explorer 不代执行写操作。 */
  readonly command?: { command: string; title: string; arguments?: unknown[] };
  readonly children?: readonly PackageResourceNode[];
}

export interface ResourceRef {
  readonly providerId: string;
  readonly nodeId: string;
  readonly projectUri: vscode.Uri;
  readonly kind: "group" | "file" | "virtualDocument";
}
```

### 4.1 唯一标识

- `provider.id` 必须是 `extension-id/provider-id` 形式；Package Explorer 校验格式并拒绝重复。
- 节点 `id` 只需在 Provider 内稳定唯一；`ResourceRef` 由 `providerId + nodeId + projectUri` 构成全局身份。
- 同一 Provider 在不同 Project 下可以有同名节点。

### 4.2 节点类型与子节点获取

- `kind=group`：虚拟分组，必须有子节点；不映射真实文件。
- `kind=file`：必须提供真实 `resourceUri`；打开后进入中央原生编辑器，可正常编辑保存（只读性不由 URI 保证，见 Package Explorer 设计 §只读语义）。
- `kind=virtualDocument`：只读虚拟文档，必须提供 `virtualUri`，由 Provider 自己注册 `TextDocumentContentProvider`；Package Explorer 不写入、不持久化。
- `getChildren` 的 `anchor` 支持三种挂载点：Project 根、Skill 包节点、已校验 Dependency Snapshot 节点。Provider 对不关心的锚点返回 `[]`。
- 节点树由 Package Explorer 统一组装；Provider 返回 `children` 只用于一次性短树，深层节点仍按需 `getChildren`。

### 4.3 TreeItem 映射

- 未提供 `getTreeItem` 时，Package Explorer 生成默认 TreeItem（label/description/collapsibleState/resourceUri/contextValue/icon）。
- 提供时，Provider 可以修改 label/icon/tooltip/contextValue/command，但**不得**改变节点身份、不得把只读节点变成写入入口。
- `command` 必须是 Provider 自己贡献的只读/导航命令；Package Explorer 不代执行写操作（本 API 不提供文件写入方法，也不拦截/转发其他扩展的命令）。

### 4.4 更新通知

- Provider 通过 `onDidChange` 通知 Package Explorer；Package Explorer 刷新对应子树（`refs` 为空表示整个 Provider）。
- **注册成功后** Package Explorer 立即刷新该 Provider 的子树（即使 PE 先于 Provider 完成首次建树）；Provider 不需要额外触发一次刷新。
- 高频事件由 Package Explorer 合并（例如 200ms 窗口内合并为一次 Tree 刷新）；Provider 不需要自己做 debounce。
- Project 声明/Lock 文件变化由 Package Explorer 自己监听并触发 `onDidChangeDependencies`，Provider 不需要重复通知。

### 4.5 Dispose 与生命周期

- `registerResourceProvider` 返回的 `Disposable` 由**注册方**（功能 Extension）负责在 deactivate 时调用；Package Explorer 的 `context.subscriptions` 也会兜底注销。
- Package Explorer 从不调用 `provider.dispose()`：Provider 的清理由拥有者负责，避免双重释放。
- 注销后：立即从树中移除该 Provider 的节点；不再调用 `getChildren` / `getTreeItem`；停止转发事件。
- Extension 禁用/卸载时 VS Code 会 deactivate 扩展，Provider 节点随之消失；基础树和 Dependencies（Package Explorer 自己读取）不受影响。

### 4.6 错误隔离

- 每个 Provider 的每次 `getChildren` / `getTreeItem` 调用独立 try/catch；异常不会冒泡到其他 Provider 或基础树。
- 单个调用超过 **5 秒**视为失败（超时），显示该子树错误节点（可通过 Package Explorer 的 Refresh 重试）。
- 失败节点显示：`Provider <displayName> 加载失败：<message>`；详细信息写入 Output Channel `Package Explorer`。
- 返回非法节点（缺 id、缺 resourceUri、类型不合法）时丢弃该节点并记录诊断；不因单个坏节点让整棵树崩溃。
- Provider 失败不影响：Skills 基础树、Dependencies 读取、其他 Provider、导航命令。
- Provider 输出是**数据**，不是可执行指令；Package Explorer 不 eval、不执行 Provider 文本。

## 5. 共享 TypeScript Package

Dependency 的通用数据模型、校验逻辑和 API 类型放在同一个 pnpm workspace 包中：

```text
packages/skill-studio-contracts/        # 例如 @odango-chan/skill-studio-contracts
├── src/api/package-explorer-v1.ts      # 本文 §2–§4 的类型（不 import vscode 运行时）
├── src/dependency/model.ts             # DependencyDeclaration / Lock / SnapshotManifest / Diagnostic
├── src/dependency/validate.ts          # 结构校验（引用 dependency-contract.md §3–§5）
├── src/dependency/digest.ts            # skillc/snapshot/v1 摘要（Web Crypto / node:crypto 双实现）
├── src/dependency/integrity.ts         # Manifest/文件字节校验与 READY/BLOCKED/CORRUPT 计算
├── src/project/scope.ts                # Project 选择、multi-root 规则、path 安全
└── src/index.ts
```

规则：

- **不是第三个 Extension**：没有 `package.json` 的 `main`/`activationEvents`/VS Code 贡献点，不激活，不运行独立进程。
- 不依赖 `vscode` 运行时（类型可以用 `import type`）；不依赖 DSH；不发起网络。
- Package Explorer 在**没有 Skill Python** 时使用这个包读取 Dependency 并展示；Skill Python 使用同一个包实现写入与导入，避免两份格式漂移。
- 该包由本仓 pnpm workspace 统一构建/测试；发布形式在实现阶段决定，本轮只定义职责。

## 6. 能力覆盖对照（评审 R03）

| 评审要求 | API 覆盖 |
|---|---|
| 1. Project Context | `getProject()`、`onDidChangeProjects`、`ProjectContext` |
| 2. Project Dependencies 只读访问 | `getDependencies()`、`onDidChangeDependencies`、`DependencyState` |
| 3. Resource Provider 注册 | `registerResourceProvider()`、`PackageResourceProvider` |
| 4. Resource Change 通知 | `onDidChange*` 三个事件 + Provider `onDidChange` |
| 5. Resource Navigation | `revealResource()`、`openResource()`、`onDidChangeActiveResource` |
| 6. API Version 检查 | `apiVersion === 1` 精确匹配 + 兼容策略 |
| 7. Provider 生命周期与错误隔离 | §4.4–§4.6 |

## 7. 明确不暴露的能力

- 文件写入、删除、重命名、移动（`workspace.fs.writeFile` 等）。
- Dependency Add / Refresh / Update Lock / Remove。
- Snapshot 创建、修复、GC。
- Schema 解析 / Importer。
- Python 生成、Procedure 生成、Preview 内容生成。
- DSH Client / Core / Session / Workspace Bridge / IDE Bridge 调用。
- 任意命令执行、终端、模型调用。

## 8. 修订记录

| 日期 | 版本 | 修改 | 原因 |
|---|---|---|---|
| 2026-12-09 | 0.1.0 | 新建 Project 级只读 API v1、Provider 契约、生命周期/错误隔离与共享 TS 包职责 | PR #24 第二轮评审 R02/R03 |

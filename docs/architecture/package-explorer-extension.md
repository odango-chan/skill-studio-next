# Package Explorer — 只读基础 Extension 设计

> 状态：DRAFT · 修订日期：2026-12-09
> 跟踪：[Issue #23](https://github.com/odango-chan/dsh-skill-studio/issues/23) · 父设计：[Issue #20](https://github.com/odango-chan/dsh-skill-studio/issues/20)
> 关联：[Skill Python 设计](skill-python-extension.md) · [公共 API](extension-api.md) · [Dependency 契约](dependency-contract.md) · [Extension 打包](extension-packaging.md) · [Demo Gate](demo-gates.md)

## 1. 目的与边界

Package Explorer 是 SKILL Studio 扩展家族中**独立、只读的基础 VS Code Extension**。它提供自己的 Activity Bar 入口、语义资源视图、真实工作区文件导航，以及一个版本化公共 API，供 Skill Python 等语言功能 Extension 注册补充只读资源。

它**不做**：

- 不是 DSH Client Plugin、DSH Core 功能或 DSH Workspace Bridge 的客户端；
- 不是 Python 语言扩展、Python 生成器或 Importer；
- 不是通用包管理器或 Python 环境管理器；
- 不是 VS Code 原生 Files Explorer 的替代品，也不是 Workspace 的镜像；
- 不写文件、不导入资源、不改 Dependency 声明/Lock、不创建/删除 Snapshot、不生成 Python、不修改 Procedure；
- 不依赖 Skill Python 才能读取 Dependencies。

它不是 DSH 的产品：安装后的 Extension **没有任何 DSH 运行时依赖**、DSH 配置、Session 身份、认证或文件桥。DSH 只是可选的开发代理（development agent），不是安装/运行依赖。

## 2. 已确认的产品决策

| 决策 | 方向 |
|---|---|
| 归属 | 独立 TypeScript VS Code Extension；只读基础 UI + 公共 API |
| VS Code 入口 | 独立 Activity Bar View Container（不放在内置 Explorer 容器下） |
| 原生 Files | 保留；与 Package Explorer 展示同一批真实 Workspace 文件 |
| 只读边界 | Package Explorer 自身不执行文件系统或 Dependency 生命周期写操作 |
| 编辑器 | 真实文件在中央原生编辑器打开，用户可正常编辑保存 |
| Dependencies | 直接读取语言无关的声明/Lock/Snapshot 契约并只读展示 |
| Import 入口 | 由 Skill Python 贡献；Package Explorer 不实现 Importer |
| Procedure | 作为真实工作区文件展示；Package Explorer 不生成、不修改 |
| API | Project 级只读 v1 API + 补充只读 ResourceProvider（见 [extension-api.md](extension-api.md)） |
| 菜单 | 功能 Extension 用 VS Code 原生 Commands/Menus 贡献入口；Package Explorer 不建第二套菜单注册器 |
| 安装 | 可单独安装；Skill Python 通过 `extensionDependencies` 依赖它；Pack 只做安装分组 |
| 源码 | TypeScript 维护源码和测试；JS 仅构建产物 |
| Demo | Gate 1 独立运行；与 Skill Python/Pack 的集成在 Gate 2 验证 |

## 3. 拓扑与安装

```text
SKILL Studio Pack（VS Code Extension Pack；仅安装分组）
├── Package Explorer（独立 TypeScript VS Code Extension）
│   ├── 只读基础 UI（Activity Bar / Skills / Dependencies）
│   └── 版本化公共 API v1
└── Skill Python（独立 TypeScript VS Code Extension）
    ├── extensionDependencies: Package Explorer
    ├── Python DSL 语言服务 / Python Preview
    ├── Schema/OpenAPI Importer（原始内容层）
    └── 首期 Dependency Service 实现
```

- Package Explorer 永远不依赖 Skill Python。
- Skill Python 缺失/禁用时，Package Explorer 保持独立只读可用；Import 菜单不出现。
- Extension ID、manifest、激活、离线 VSIX 顺序见 [extension-packaging.md](extension-packaging.md)。

## 4. VS Code Workbench 集成

### 4.1 独立 Activity Bar 容器

已定 ID（不得再写 `to be finalized`）：

| 项 | 值 |
|---|---|
| Extension ID | `odango-chan.skill-package-explorer` |
| View Container ID | `skillPackageExplorer` |
| 容器标题 | `Package Explorer` |
| Skills 视图 ID | `skillPackageExplorer.skills` |
| Dependencies 视图 ID | `skillPackageExplorer.dependencies` |
| 图标 | `media/package-explorer.svg` |

```jsonc
{
  "contributes": {
    "viewsContainers": {
      "activitybar": [
        {
          "id": "skillPackageExplorer",
          "title": "Package Explorer",
          "icon": "media/package-explorer.svg"
        }
      ]
    },
    "views": {
      "skillPackageExplorer": [
        { "id": "skillPackageExplorer.skills", "name": "Skills" },
        { "id": "skillPackageExplorer.dependencies", "name": "Dependencies" }
      ]
    }
  }
}
```

规则：

- 独立 Activity Bar 图标；内置 Explorer 图标继续打开 Files/Outline/Timeline。
- 不在启动时强制聚焦或覆盖用户保存的布局；用户可以用原生 Workbench 控件移动容器/视图。
- 使用 Tree View API（`TreeDataProvider`）实现，不用自定义 Webview 树。
- 离线安装 Package Explorer 的 VSIX 后即可使用；不需要 DSH 或 Skill Python。

### 4.2 与原生 Files Explorer 共存

| Package Explorer | 原生 Files Explorer |
|---|---|
| 按语义角色展示 Skills / Dependencies | 展示物理目录树 |
| 显示真实文件与已注册只读资源 | 提供原生文件系统操作 |
| 打开真实文件到中央编辑器 | 编辑/保存由原生编辑器负责 |
| 提供 Reveal in Files / Copy Relative Path | 提供标准文件操作 |

规则：

- 不创建影子副本、虚拟重复树或第二文件系统。
- 有真实文件的节点解析为真实 URI；选择后用 `vscode.window.showTextDocument` 打开中央原生编辑器，不创建自定义编辑器、不强制第二列。
- 外部文件变化通过 `workspace.onDidChangeWorkspaceFolders`、`workspace.createFileSystemWatcher` 或视图刷新反映；不缓存内容作为第二真源。
- Package Explorer 自身不创建/删除/重命名/移动/导入/重写文件。

## 5. 只读语义（精确）

**这里的“只读”首先指 UI/API 只读与完整性校验，不是操作系统或编辑器层面的强制只读。**

Package Explorer 的只读承诺：

1. **无写 API**：公共 API 与内部 Service 不暴露文件写入、Dependency 生命周期写入、Snapshot 写入。
2. **无写命令**：不贡献 New/Import/Update/Remove/Generate/Validate/Build 或任意文件 CRUD 命令；只贡献导航/查看命令（§7）。
3. **不修改 Dependency**：只读取声明/Lock/Snapshot 并校验，不 resolve 网络、不改 Lock。
4. **不依赖 Skill Python 读取**：Dependencies 视图在没有 Skill Python 时仍然工作。
5. **打开的文件可编辑**：普通 `file:` URI 在 VS Code 中天然可编辑；Package Explorer 不声称 URI 本身不可编辑，也不通过权限位改变文件。
6. **Snapshot 完整性 fail closed**：显示已校验 Snapshot 内容前必须重算 Digest 并匹配 Lock；损坏/缺失的 Snapshot 显示为 BLOCKED 或 CORRUPT，不把其内容当作有效依赖继续展示。

如果未来要求“编辑器强制只读”（例如所有 Snapshot 内容只读），必须另立设计，明确方案与代价，例如：

- 虚拟只读文档（`TextDocumentContentProvider` + 只读 scheme）：可保证只读，但不能保存、不能被外部工具直接编辑、需要维护 URI 映射；
- 自定义只读编辑器（`CustomReadonlyEditorProvider`）：可保证只读，但失去原生编辑器能力与扩展兼容性；
- 文件系统 Provider 只读包装：实现成本高，影响全部文件访问路径。

上述均为 **NEW DESIGN（后续）**，本轮不做，也不把它们写成已有能力。

## 6. 只读信息架构

```text
Package Explorer
├── Skills
│   └── <skill-name>
│       ├── SKILL.md
│       ├── references/
│       ├── scripts/
│       │   └── procedure.py        # 如果存在；只展示，不生成/不修改
│       ├── schemas/                # Skill 自有文件（如果存在）
│       ├── tests/
│       └── <其他实际存在的文件>
└── Dependencies                   # Project 级，不是 Skill 私有
    └── <dependency-alias> [READY|BLOCKED|CORRUPT]
        ├── Source / Snapshot 文件  # 从已校验 Snapshot 读取
        └── <Provider 注册的只读补充资源>
```

规则：

- 只显示实际存在或 Provider 注册的节点；不创建空文件夹凑树。
- 不完整包（缺 `SKILL.md`、frontmatter 缺 `name`/`description`、name 与目录名不一致）仍然可见并标记 INCOMPLETE，不隐藏。
- Skill root 显式配置；Demo 不递归扫描整个 Workspace，不假设 DSH 的 `.agents/skills` 根（那是 DSH Profile 的发现约定，见 [F01](../FD/F01%20DSH%20Workspace%20%26%20Skill%20Navigator.md) / SR-002）。
- Dependencies 是 Project 级：一个 Workspace Folder 对应一个 Project；multi-root 时 Skills 与 Dependencies 视图按 Workspace Folder 显示 Project 根节点，选中任一节点即确定“活动 Project”。省略 `projectUri` 的读取 API 在无活动 Project 时返回 `undefined`，**不猜测、不合并**；写入/导入必须显式选择 Project（规则见 [extension-api.md](extension-api.md) §3.1）。Skill 右键菜单发起导入时，操作的是 Skill 所属 Project 的依赖，不是 Skill 私有依赖。
- Procedure 只是 Skills 树中的真实文件条目：可打开、可编辑（在原生编辑器）、可被 Skill Python 提供语言服务；Package Explorer 不生成、不覆盖、不删除。
- 文件变化后通过文件系统事件刷新；不保存第二份内容。

### 6.1 Dependencies 状态展示

Package Explorer 用共享 TS 包读取并校验，展示状态：

| 状态 | 含义（对应 [dependency-contract.md](dependency-contract.md) §7.1） |
|---|---|
| `READY` | 声明、Lock、Snapshot 与 Digest 全部一致 |
| `BLOCKED` | 缺少 Snapshot、依赖未锁定、来源暂不可用；不当作有效依赖 |
| `CORRUPT` | 已锁定 Snapshot 的 Manifest/字节/摘要不一致；fail closed，绝不当作有效依赖 |
| `INVALID_PROJECT` | 项目设置结构非法，或 Lock 与声明不一致 / 孤儿 Lock（旧项目校验阶段拒绝） |

节点 tooltip / Inspect 命令分别展示：alias、kind、source 类型、snapshotDigest、resolvedRevision（如有）、诊断码。**不展示**未经验证的 Owner/Capability/Runtime 授权状态，也不把 Snapshot 当作 Owner 信任证明。

## 7. 命令（只读/导航）

Package Explorer 只贡献：

| 命令 ID | 行为 |
|---|---|
| `skillPackageExplorer.openResource` | 用中央原生编辑器打开选中真实文件/资源 |
| `skillPackageExplorer.revealInFiles` | 在原生 Files Explorer 中 Reveal（对当前 TreeView 选中节点） |
| `skillPackageExplorer.copyRelativePath` | 复制 Project 内相对路径（对当前 TreeView 选中节点） |
| `skillPackageExplorer.refresh` | 重新读取视图；不联网、不改 Lock |
| `skillPackageExplorer.inspectPackage` | 查看包元数据与 INCOMPLETE 诊断 |
| `skillPackageExplorer.inspectDependencySnapshot` | 查看 Dependency 的只读元数据与状态 |

命令的行为对象：

- `revealInFiles` / `copyRelativePath` 操作 TreeView 当前选中项；通过 `view/item/context` 菜单（`packageResource`、`skillPackage`）或在命令面板中调用（无选中时报可操作错误，不猜测目标）。
- `openResource` 同样支持选中项；菜单骨架见 [extension-packaging.md](extension-packaging.md) §3。
- Package Explorer 用 `TreeView.onDidChangeSelection` 维护当前选择与活动 Project；Provider 节点选择不得改变权威 Dependency 身份。
- **树图说明：** 上面的树是单 Project 形态示意。multi-root 时在 `Skills` / `Dependencies` 之上增加 Workspace Folder / Project 根节点；每个 Project 根下各自展示自己的 Skills 与 Dependencies，不把多根合并成全局列表。

不贡献：New Skill、Import、Update、Remove、Generate、Validate、Build、任意文件 CRUD。

## 8. Import 入口与责任归属（评审 R06）

Package Explorer **不实现 Importer**，也**不拥有导入入口的业务逻辑**。两处 Import 入口都由 Skill Python 用 VS Code 原生 contribution points 贡献：

1. Package Explorer 标题菜单：`contributes.menus["view/title"]`，`when: view == skillPackageExplorer.skills`（或 `...dependencies`）。
2. Skill 包右键菜单：`contributes.menus["view/item/context"]`，`when: view == skillPackageExplorer.skills && viewItem == skillPackage`。

两者调用同一个 Skill Python 命令 `skillPython.importResource`。Package Explorer 只提供稳定的 View ID 与 `contextValue`：

| `contextValue` | 节点 |
|---|---|
| `skillPackage` | Skills 视图中的 Skill Package 根节点（含 `SKILL.md` 的目录） |
| `packageResource` | Skill Package 下的真实文件或 Provider 注册的只读资源节点 |
| `dependency` | Dependencies 视图中的 dependency alias 节点 |
| `dependencySnapshot` | 已校验 Snapshot 根节点 |

必须区分三件事：

| 概念 | 含义 |
|---|---|
| Importer 入口 | 菜单/命令出现在哪里；由 Skill Python 贡献 |
| 实际资源来源 | 本轮 Demo 使用本地 Schema 文件（fixture）；不假定存在 Library Catalog 服务 |
| Project Dependency Scope | 导入结果写入 Project 级 Dependency/Lock/Snapshot，不是 Skill 私有文件 |

**Library Catalog：** 旧仓没有可核验的“完整 Library Catalog 服务”实现；不得凭空假定。本轮保留两处菜单入口的设计，首轮使用本地 Schema Fixture 完成 Gate 4；完整 Library Catalog 标记为后续能力，不阻塞双 Extension Demo。

## 9. 公共 API

Package Explorer 的唯一对外契约见 [extension-api.md](extension-api.md)：

- `apiVersion: 1`，Project 级；
- `getProject(projectUri?)`、`getDependencies(projectUri?)`；
- Project 级变化事件；
- `registerResourceProvider()`（补充只读资源）；
- `revealResource()` / `openResource()` 导航；
- Provider 生命周期、错误隔离、超时与 dispose 规则。

共享 TS 包承载 Dependency 数据模型与校验（不是第三个 Extension）。

## 10. 验收（Gate 1 摘要）

1. 独立 TypeScript Extension + VSIX，可单独安装运行。
2. 独立 Activity Bar 容器；Skills/Dependencies 视图可见。
3. 与原生 Files Explorer 共存，展示相同真实文件。
4. 真实 URI；文件在中央原生编辑器打开。
5. 外部文件变化可刷新。
6. 未安装 Skill Python 时，Skills 浏览与 Dependencies 读取仍工作。
7. 不存在导入、写入、Dependency 变更、Python 生成命令。
8. Windows VS Code Desktop 实测证据（截图/日志/版本）——详见 [demo-gates.md](demo-gates.md)；本轮状态 NOT_RUN。

## 11. 明确非目标 / 延期

- DSH Client/Core/Session/Profile/Workspace Bridge/IDE Bridge 集成。
- Package Explorer 内实现 Importer 或 Dependency 生命周期写操作。
- 任意文件/目录 CRUD。
- Python 环境/包管理（pip/uv）。
- 强制只读编辑器（方案与代价见 §5，NEW DESIGN）。
- Library Catalog 服务（后续能力；本轮用本地 fixture）。
- Schema → Python 生成、`generated/python/` 契约、Procedure 生成（DEFERRED，见 [skill-python-extension.md](skill-python-extension.md)）。
- 把 ca-runtime-next PR #16 Draft 当冻结契约；把 PR #9 关闭的示例当冻结包布局。
- 新的通用远端 registry / resolver（需要单独设计批准；不得借本设计预先引入）。
- 第二个 Package Explorer：未来 YAML 或其他语言能力必须作为另一个 Extension 通过同一公共 API 接入，不复制 Explorer 或另建树。

## 12. 证据索引

- 旧 Studio 真实 Package Explorer 组合：`ca-skill-studio-demo@9505e9f9…`，`experiments/ide-host/vscode/src/package-overview.mjs`（Skills / Dependencies / Build Artifacts 三个 section 与 `contextValue`），`dependency-integration.mjs`（Dependencies 子树的只读状态与来源）。
- Dependency 契约：[dependency-contract.md](dependency-contract.md) §11。
- VS Code Tree View / Views / Contribution Points：<https://code.visualstudio.com/api/extension-guides/tree-view>、<https://code.visualstudio.com/api/references/contribution-points>。

## 13. 修订记录

| 日期 | 版本 | 修改 | 原因 |
|---|---|---|---|
| 2026-12-09 | 0.2.0 | 重写为只读基础 Extension：固定 ID、精确只读语义、Project 级 Dependency 读取、Import 入口归 Skill Python、删除 Importer/Dependency 写入/Procedure 生成/DSH Bridge | PR #24 第二轮评审 R01–R07 |

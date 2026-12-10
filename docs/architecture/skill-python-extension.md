# SKILL Studio Skill Python Extension 设计

> 状态：DRAFT（设计定义；验收项全部 NOT_RUN） · 修订日期：2026-12-09
> 跟踪：[Issue #23](https://github.com/odango-chan/dsh-skill-studio/issues/23) · 关联 PR #24（docs-only 设计整改）
> 关联：[Package Explorer 设计](package-explorer-extension.md) · [公共 API](extension-api.md) · [Dependency 契约](dependency-contract.md) · [Extension 打包](extension-packaging.md) · [Demo Gate](demo-gates.md) · [ADR-0004](../decisions/ADR-0004-两扩展拆分与旧Studio依赖契约恢复.md)

Skill Python 是 SKILL Studio 首期的**功能 Extension**，承载 Python 与 Schema 相关的业务逻辑。本文只定义职责、边界与验收方法，不实现代码；所有验收状态为 NOT_RUN，不代表已实测通过。

## 1. 目的与边界

固定身份：

| 项 | 值 |
|---|---|
| Extension ID | `odango-chan.skill-python` |
| manifest `name` / `displayName` | `skill-python` / `SKILL Studio Skill Python` |
| Demo 版本 | `0.1.0` |
| 维护语言 | TypeScript（源码 + 测试；`dist/` 为构建产物） |
| 运行时依赖 | Package Explorer（`extensionDependencies`）；不依赖 DSH Client/Core/Session/Workspace Bridge |

**拥有：** ① Python DSL 语言服务（§3）；② Skill 相关只读 Python Preview（§4）；③ Schema/OpenAPI Importer 原始内容层（§5）；④ 首期 Dependency Service（§6）；⑤ 通过 Package Explorer API 注册补充只读资源（§7）；⑥ 自己的 Commands/Menus（§8）。

**不拥有：** Package Explorer 的只读浏览、Dependency 权威读取与完整性展示、真实文件打开；Procedure 的创建/生成/修改（用户或后续 DSH CA 模式负责，§9）；Runtime 执行、Check Verdict、Outcome/Evidence；DSH Chat/Session/Profile 运行时能力。

### 1.1 明确非目标（已删除的错误职责）

以下内容不得再写成 Skill Python 的正向设计：

| 被删除/延期的职责 | 状态 | 本轮处理 |
|---|---|---|
| AI Authoring Service | 删除 | 不设计、不实现、不列为依赖 |
| 模型调用接口、Provider Key 管理 | 删除 | 不持有、不请求、不转发模型凭据 |
| AI Procedure Generator、Procedure 自动生成服务 | 删除 | Procedure 由用户直接编辑工作区文件；未来由 DSH Chat 的 CA 模式生成（不属于本 PR） |
| DSH CA 模式运行时集成 | 删除 | 不注册 DSH 工具、不读写 DSH Session、不建立与 DSH Chat 的运行时集成 |
| Skill Python 承担 Procedure 生成职责 | 删除 | 只提供语言服务与只读 Preview，不生成 Procedure |
| Schema → Python 生成、`generated/python/` 输出契约、Schema 派生 Python 模块的 Procedure 消费、自动生成 Capability/Callable、完整 Schema→Procedure 链路 | DEFERRED | 不定义任何生成文件集合、目录或格式 |
| Library Catalog 服务假定 | 不做假定 | 首期用本地 Schema Fixture；Library Catalog 为后续能力 |
| 普通 `file:` URI 天然不可编辑 | 错误假设，禁止 | Package Explorer 的“只读”是 UI/API 只读 + 完整性校验（见 Package Explorer 设计 §5），不是 URI 属性 |

## 2. Extension manifest 摘要

完整 manifest 骨架、安装/启用/禁用矩阵与离线 VSIX 顺序见 [Extension 打包](extension-packaging.md)；本文只固定行为相关字段：

| 字段 | 值 | 说明 |
|---|---|---|
| `publisher` | `odango-chan` | 沿用现有产品线 publisher |
| `engines.vscode` | `^1.91.0` | 与现有 `odango-chan.skill-studio` manifest 同基线 |
| `main` | `./dist/extension.js` | TypeScript 构建产物 |
| `extensionDependencies` | `["odango-chan.skill-package-explorer"]` | 功能依赖；缺失时无法正常工作 |
| `activationEvents` | `onStartupFinished` + 3 个 `onCommand:*` | `onStartupFinished` 仅用于注册补充 ResourceProvider |
| `contributes.views` / `viewsContainers` | 无 | 不建第二个 Activity Bar；视图归 Package Explorer |

## 3. Python DSL 语言服务

### 3.1 复用原生 Python 语言支持

- 基础语法高亮、语言识别与编辑行为复用 VS Code 原生 Python 支持；IntelliSense、基础补全、Python 符号跳转尽量复用用户已安装的官方 Python 扩展。
- Skill Python **不内置、不 fork、不替代** Python 语言服务器；通过 `languages.register*Provider`、SemanticTokens、`DiagnosticCollection` 等标准 API 补充 DSL 语义。轻量扫描还是未来独立 Language Server 由实现阶段决定，不改变本文能力边界。

### 3.2 语义高亮

候选语法（PR #16 Draft，§3.4）中值得高亮的构造包括：`@node` 顶层装饰器、`ctx.input`/`ctx.use`/`ctx.next` 等上下文访问、`ctx.precondition`/`ctx.postcondition` 阶段标记、canonical Capability/Predicate 引用、跨 Node 数据引用与 terminal outcome。

要求：只对**能静态确认**的构造着色；语法未冻结部分保持普通 Python 高亮，不猜测；与官方 Python 扩展的 semantic tokens 尽量不重叠；候选语法变更时必须能降级为纯基础 Python 能力。

### 3.3 补全、跳转与诊断

| 能力 | 数据来源 | 首期边界 |
|---|---|---|
| DSL 成员补全（`ctx.*` 等） | PR #16 Draft + 本文允许列表 | 只在明确 DSL 上下文提供，不猜测未冻结字段 |
| 本地 Python 符号补全/跳转 | 官方 Python 语言服务 | 不重复实现、不覆盖其行为 |
| Procedure 内 Node 定义跳转 | 当前文档静态可解析的 Node 名 | 只做导航，不修改文件 |
| DSL 结构诊断 | 重复 Node 名、缺失 `ctx.next` 目标、`@node` 位置错误等 | `source = "skill-python"`；warning/info；动态/未知情况 UNKNOWN 或不诊断 |
| Python 语法错误 | 官方 Python 语言服务 | 不由 Skill Python 重报 |

诊断约束：语言层提示 ≠ 业务 PASS，不得把 `@check` 静态推断为 PASS/FAIL，不得声称安全/确定性证明；不阻断保存、不自动修复、不写文件；关闭文件/禁用扩展后必须清除。

### 3.4 候选语法状态

- 目标语法以 [ca-runtime-next PR #16](https://github.com/odango-chan/ca-runtime-next/pull/16) 的 **Draft 候选**为准，不是冻结契约。
- [PR #15](https://github.com/odango-chan/ca-runtime-next/pull/15) 是独立实现原型（`@node(entry=True)`、显式 `bind=`），与 PR #16 语法不同，**不得混用**。
- `scripts/procedure.py` 是候选路径（历史先例为已关闭未合并的 PR #9），最终以正式 Skill/Runtime 契约为准，不得写死为唯一入口。
- 策略：可识别则增强，不可识别则保留普通 Python，不因 Draft 变更阻断编辑。

### 3.5 不实现第二套 Python parser / grammar

- 不引入/不 fork Python grammar、tree-sitter 或第二套 Python AST frontend；不实现完整 Python 语义分析。
- DSL 支持只覆盖明确构造；需要完整 Python 语义时优先复用官方语言服务。
- 未安装官方 Python 扩展时：基础高亮仍可用；无 IntelliSense/Pylance 级补全与跳转；Skill Python Provider 仍尽力工作；给出一次 info 提示，不阻塞（实测状态 NOT_RUN）。

### 3.6 能力边界

- 语言诊断 ≠ Runtime 业务 PASS；Check Verdict、Outcome、Evidence 属于 Runtime/Host，Skill Python 不重新定义、不伪造。
- 不做静态安全/确定性证明；Python Skill 是 trusted code，不是 sandbox。
- 不执行 Python、不调用 Runtime、不声明 Runtime readiness。

## 4. Skill 相关 Python Preview

首期 Preview 是**只读虚拟文档**：把工作区真实存在的 Procedure 源文件（候选 `scripts/procedure.py`）镜像成 Python 语言的只读文档，不生成内容、不写文件、不执行、不持久化。

| 维度 | 设计 |
|---|---|
| 内容来源 | 真实工作树文件逐字节读取；不生成、不拼接、不重写 |
| 打开方式 | `skillPython.previewAsPython`；`TextDocumentContentProvider` + 只读虚拟 URI |
| 语言 | Python（复用原生高亮与语义 token） |
| 只读 | 虚拟 scheme 不映射磁盘写入路径；编辑不保存到工作区 |
| 副作用 | 不写工作区、不写 Snapshot、不执行、不写 `globalState`/`workspaceState` |
| 刷新 | `FileSystemWatcher` + 版本化 URI；源文件变化后重新派生，关闭后释放 |
| 缺失文件 | 信息提示“未找到候选 Procedure 文件”；**不创建**占位文件 |

- `scripts/procedure.py` 仅为候选路径：证据是 [PR #9](https://github.com/odango-chan/ca-runtime-next/pull/9)（已关闭、未合并的历史布局先例）与 PR #16 Draft；最终以正式 Skill/Runtime 契约为准。
- **DEFERRED**：从 `SKILL.md`/Schema 生成型 Preview、AI/CA 驱动 Preview、Preview 产物落盘。本轮无任何生成能力。

## 5. Schema / OpenAPI Importer（原始内容层）

### 5.1 输入与入口

- 支持 OpenAPI 3.x（YAML/JSON）与 JSON Schema（YAML/JSON）本地文件；入口 `skillPython.importResource`（§8），用户用本地文件选择器挑选 Fixture。
- **不假定 Library Catalog**：不请求远端库、不扫描本地库目录；首期 Demo 使用本地 Schema Fixture。
- 导入目标是 **Project 级** Dependency（Workspace Folder），不是 Skill 私有依赖；从 Skill 右键发起时写入该 Skill 所属 Project（[Dependency 契约](dependency-contract.md) §2）。multi-root 且无活动 Project 时，命令必须显示 QuickPick 让用户选择 Workspace Folder；取消则 `BLOCKED`，不写入（见 [extension-api.md](extension-api.md) §3.1）。

### 5.2 原始内容保留

- 入口文件按**原始字节**保存：不重新序列化、不改写 `$ref`、不转换格式。
- 解析入口文件的本地 `$ref` 闭包：仅允许相对路径，按原相对路径与原始字节收录进同一 Snapshot；**闭包根目录 = 入口文件所在目录**（用户选择的本地 Schema 文件所在目录），任何 `..` 逃逸该根、绝对路径或 Workspace 外引用一律拒绝；路径/大小/文件数限制遵守契约 §5.3。
- 合法递归引用：以规范资源 URI + 片段维护访问集；同一引用只收录一次，**允许 JSON Schema/OpenAPI 中常见的自引用/合法递归**。只有无法解析、超出支持方言、超出闭包根或无法终止的引用才拒绝。F04.02 中旧的 Host 往返/预览去重细节不适用于本 Importer（见 [F04](../FD/F04%20CA%20Mode%20Authoring%20System.md) 的 SUPERSEDED 段）。
- Manifest 与 Digest 由 Dependency Service 计算，Importer 不自定义格式。

### 5.3 拒绝条件（fail closed）

| 条件 | 处理 |
|---|---|
| 远端引用（`http:`/`https:`、非本地 URL） | 拒绝，明确报告不支持远端解析 |
| 绝对路径、`..` 逃逸根目录、指向 Workspace 外的链接 | 拒绝，不读取外部内容 |
| 无法解析/超出支持方言的 `$ref`；无法终止的递归 | 拒绝并报告具体引用；**合法自引用/递归按访问集去重后允许** |
| 非法或不支持格式（OpenAPI 2.x、无法解析的 YAML/JSON） | 拒绝并报告解析错误 |
| 超出契约路径/大小限制、大小写冲突/重复路径歧义 | 拒绝，不写半成品 |
| 未显式确认 | 取消，不写任何状态 |

### 5.4 写入既有 Dependency 契约

- 使用既有 kind `schema-bundle` 与 source type `upload`（`upload` 别名 + `contentDigest`）；不新增 Lock 字段、目录布局或 Manifest 格式。
- Snapshot 发布到 `.skill-studio/dependencies/<64hex>/`，`manifest.json`（或 `.snapshot-store-N.json`）与入口/闭包文件保持原字节。
- 声明与 Lock 写入由 §6 的 Dependency Service 完成；Package Explorer 直接读取结果，不需要经过 Skill Python。

### 5.5 显式确认与失败关闭

- 写入前展示确认摘要：Project、alias、kind、source type、文件数、候选 Digest；用户取消则不写。
- 任何失败（解析、闭包、发布、设置写入）报告真实错误；不得留下可被当作有效依赖的半成品 Snapshot；暂存目录按契约清理；设置对部分失败返回 UNCERTAIN，不报告 READY。
- 导入后重新读取校验；Digest 不一致时 fail closed，绝不用远端最新内容替换。

### 5.6 明确不生成

本轮 Importer 只做原始内容层，以下全部 DEFERRED：不生成 Python 源码/类型存根/运行时模块/`generated/python/`；不生成或修改 Procedure；不推断或生成 Capability/Callable/Predicate/Owner/trust/grant；不建立 Schema→Capability 或 Schema→Procedure 链路；不把 Snapshot 当 Owner 信任或 Runtime admission 证明。

## 6. Dependency Service 首期实现

首个写入实现由 Skill Python 承载，但契约保持语言无关；完整格式、算法与证据见 [Dependency 契约](dependency-contract.md)，本文不重复字段。

| 操作 | 语义 | 写入 | 状态 |
|---|---|---|---|
| Add / Update Lock（`applyDependency`） | 显式确认后先发布不可变 Snapshot，再写 `dependencies` + `dependencyLock` | 是 | 设计定义；NOT_RUN |
| Refresh | 只观察：重取同一 source identity 并报告候选变更；不改 Lock、不写文件 | 否 | 设计定义；NOT_RUN |
| Remove | 显式确认后仅移除声明与 Lock 项；不删除 Snapshot、不做 GC | 是 | 设计定义；NOT_RUN |
| Verify（`skillPython.verifyDependencies`） | 只读重算 Manifest/字节/Digest，报告 READY/BLOCKED/CORRUPT/INVALID_PROJECT 与诊断码；不修复 | 否 | 设计定义；NOT_RUN |

约束：设置对写入不是原子事务，部分失败返回 UNCERTAIN、不保证回滚；无 GC、无独立 rebuildable cache、无原子事务承诺（未来增强须标 **NEW DESIGN**）；读取/校验路径禁止网络，缺失即 BLOCKED，不得“latest”替换；只写 Workspace Folder 资源作用域，不回退 User Settings/`globalState`/`workspaceState`；multi-root 必须显式选择 Project（无活动 Project 时 QuickPick，取消则 BLOCKED，不写入）；Package Explorer 独立读取，不依赖本服务运行。

## 7. 通过 Package Explorer API 注册补充只读资源

- **注册**：`onStartupFinished` 时通过 `getExtension("odango-chan.skill-package-explorer")` 取 API，校验 `apiVersion === 1` 后调用 `registerResourceProvider`；Provider id 用 `extension-id/provider-id` 形式（如 `odango-chan.skill-python/python-resources`），重复注册失败，不静默覆盖；注册成功后 PE 会立即刷新该 Provider 子树（见 [extension-api.md](extension-api.md) §4.4），本扩展无需额外触发首次刷新；注册逻辑轻量，重活延迟。
- **节点与只读**：只贡献 `group`/`file`/`virtualDocument`；锚点为 `project`/`skill`/`dependencySnapshot`；`file` 必须指向真实 URI，`virtualDocument` 由本扩展注册 `TextDocumentContentProvider`；只读/导航，不请求写文件，不伪造 Lock/Digest/Owner，不替代权威 Dependency 数据。
- **生命周期与错误隔离**：`Disposable` 由本扩展在 `deactivate` 调用；注销后节点消失且 PE 不再调用；异常/超时由 PE 隔离（API §4.6），本扩展应自行捕获并缩短失败路径；变化用 Provider `onDidChange` 通知，不重复通知 PE 自己监听的声明/Lock 变化。
- **首期 Demo 资源**：Skill 锚点下 `Python` 分组，含 `Procedure (candidate)`（真实文件 URI，存在时显示）与 `Python Preview`（只读 `virtualDocument`，打开 §4 文档）；Dependency Snapshot 锚点返回 `[]`，为未来生成型资源保留扩展点但不承诺生成。Gate 2 只验证节点出现、只读、可导航、禁用后消失。

## 8. Commands / Menus

### 8.1 命令

| 命令 ID | 标题 | 用途 | 入口 |
|---|---|---|---|
| `skillPython.importResource` | Import Schema / OpenAPI… | Import 原始 Schema / OpenAPI（两处菜单共用） | `view/title` ×2 + `view/item/context` |
| `skillPython.previewAsPython` | Preview as Python | 打开 §4 只读 Preview | Command Palette（首期） |
| `skillPython.verifyDependencies` | Verify Dependencies | 只读校验 Dependency 状态 | Command Palette（首期） |

### 8.2 `contributes` 片段

```jsonc
"contributes": {
  "commands": [
    { "command": "skillPython.importResource", "title": "Import Schema / OpenAPI…", "category": "SKILL Studio" },
    { "command": "skillPython.previewAsPython", "title": "Preview as Python", "category": "SKILL Studio" },
    { "command": "skillPython.verifyDependencies", "title": "Verify Dependencies", "category": "SKILL Studio" }
  ],
  "menus": {
    "view/title": [
      { "command": "skillPython.importResource", "when": "view == skillPackageExplorer.skills", "group": "navigation" },
      { "command": "skillPython.importResource", "when": "view == skillPackageExplorer.dependencies", "group": "navigation" }
    ],
    "view/item/context": [
      { "command": "skillPython.importResource", "when": "view == skillPackageExplorer.skills && viewItem == skillPackage", "group": "inline" }
    ]
  }
}
```

菜单只由 Skill Python 贡献；Package Explorer manifest 中**没有**任何 Import 命令或菜单项；两类 Import 入口调用同一命令 ID，业务逻辑只有一份。

### 8.3 contextValue 约定

- Package Explorer 为 Skill 包根节点设置稳定 `contextValue = "skillPackage"`；其余稳定值（`dependency`、`dependencySnapshot`、`packageResource`）见 Package Explorer 设计 §8。
- Skill Python 的 `when` 只依赖 `skillPackage` 与 View ID；Provider 自设 `contextValue` 仅供未来本扩展菜单使用，不与稳定值冲突。

### 8.4 两个 Import 入口

“两个入口”指两类用户入口：**Package Explorer 标题菜单**（在 Skills 与 Dependencies 视图各贡献一次）与 **Skill 包右键菜单**；三条菜单条目都指向同一个命令 ID。

| 入口类别 | 菜单条目 | contribution point | `when` | 目标 |
|---|---|---|---|---|
| 标题菜单 | Skills 标题 | `contributes.menus["view/title"]` | `view == skillPackageExplorer.skills` | 选择 Project / 本地 Fixture 导入 |
| 标题菜单 | Dependencies 标题 | `contributes.menus["view/title"]` | `view == skillPackageExplorer.dependencies` | Project 级导入 |
| Skill 右键 | Skill 包右键菜单 | `contributes.menus["view/item/context"]` | `view == skillPackageExplorer.skills && viewItem == skillPackage` | 预选 Skill 所属 Project 后导入 |

### 8.5 未安装 / 禁用 Skill Python 时

- 其菜单与命令贡献不出现（VS Code 只加载已启用扩展的贡献，预期行为，Gate 2 验证）。
- Package Explorer 基础树、只读命令与 Dependency 读取保持可用；无空菜单、报错或“幽灵入口”。
- Package Explorer 缺失/禁用导致依赖不满足时，Skill Python 不激活并给出可操作提示；不静默伪成功（见 [Extension 打包](extension-packaging.md) §10）。

## 9. Procedure 责任归属纠正

- Procedure 由**用户直接编辑工作区文件**；Skill Python 不生成、不覆盖、不自动修改。
- 未来由 DSH 右侧已有 Chat 的 **CA 模式**生成 Procedure；CA 模式不属于本 PR，且**不阻塞 Demo**（Gate 1–4 均不要求 CA 生成）。
- 不建立与 DSH Chat 的运行时集成：不注册 DSH 工具、不读写 DSH Session、不调用模型、不持有 Provider Key；若未来需要接入 CA 产物，必须另立 SR/设计（DEFERRED）。

## 10. 验收标准（Gate 2 / Gate 4 子集）

完整验收项、步骤与证据格式见 [Demo Gate](demo-gates.md)；本节状态全部 NOT_RUN。

| 编号 | 验收项 | Gate | 状态 |
|---|---|---|---|
| SP-01 | `extensionDependencies` 满足时激活；PE 缺失/禁用时不伪装成功 | 2 | NOT_RUN |
| SP-02 | 通过 PE API v1 注册补充只读资源；节点可见、只读、可导航、禁用后消失 | 2 | NOT_RUN |
| SP-03 | 两个 Import 入口（标题菜单 + Skill 右键）出现且调用同一命令；PE-only 时不存在 | 2 | NOT_RUN |
| SP-04 | Windows 安装/启用/禁用/卸载/重启矩阵按预期 | 2 | NOT_RUN |
| SP-05 | 手写候选 `procedure.py` 验证语义高亮/补全/跳转/诊断/文件打开与刷新 | 2 | NOT_RUN |
| SP-06 | Preview 为只读虚拟文档，不写文件、不执行、不持久化 | 2 | NOT_RUN |
| SP-07 | 不生成 Python/Procedure、不执行 Runtime、无 AI/模型调用 | 2 | NOT_RUN |
| SP-08 | 本地 OpenAPI Fixture 保留原字节与本地 `$ref` 闭包，写入 `schema-bundle` + `upload` Snapshot | 4 | NOT_RUN |
| SP-09 | Digest 校验通过、PE 刷新可见；失败输入被拒绝且无半成品 | 4 | NOT_RUN |
| SP-10 | Import 后无 Python/Procedure/Capability 生成副作用 | 4 | NOT_RUN |

## 11. 明确延期项与理由

| 延期项 | 状态 | 理由 / 解除条件 |
|---|---|---|
| `generated/python/` 与任何生成文件集合 | DEFERRED | 旧契约无此能力；须先有正式生成契约与 SR |
| Schema → Procedure、Schema→Capability/Callable 链路 | DEFERRED | 业务语义不能由 Schema 推导；须正式 Skill/Runtime 契约 |
| 生成型 Python Preview | DEFERRED | 属于已删除的 AI/CA 生成能力 |
| Catalog 驱动的 Capability/Predicate 补全 | DEFERRED | 不假定 Library Catalog 服务；须权威 Catalog 设计 |
| 独立 Language Server / 完整 DSL 语义分析 | DEFERRED | 首期 VS Code Provider 足够；避免第二套 Python parser |
| Dependency 原子事务、GC、rebuildable cache | NEW DESIGN（后续） | 旧实现明确无此保证；须单独设计 |
| 强制只读编辑器/文件系统只读包装 | NEW DESIGN（后续） | Package Explorer 设计 §5 已列方案与代价 |
| DSH CA 模式运行时集成 | 不在本 PR / DEFERRED | 另立 SR；不阻塞 Demo |

## 12. 证据索引

> 以下均为**上游 Draft/原型或历史证据**，不得当作已冻结正式契约；本 PR 不提供任何实测证据。

| 证据 | 性质 | 用途 |
|---|---|---|
| [ca-runtime-next PR #16](https://github.com/odango-chan/ca-runtime-next/pull/16) | Draft 作者语法候选，未冻结 | §3 语言服务目标构造、§4 路径候选 |
| [ca-runtime-next PR #15](https://github.com/odango-chan/ca-runtime-next/pull/15) | 实现原型（16 Node / 15 call Fake Host），语法与 PR #16 不同 | 反例：不得混用语法 |
| [ca-runtime-next PR #9](https://github.com/odango-chan/ca-runtime-next/pull/9) | 已关闭未合并的包布局先例 | `scripts/procedure.py` 仅为候选路径 |
| [ca-skills PR #105](https://github.com/odango-chan/ca-skills/pull/105) | 活跃的 CA-SL 1.6.0 YAML-only 包来源，非 Python 包来源 | 说明 Python 包契约仍待中央统一 |
| 旧仓 `ca-skill-studio-demo@9505e9f9…` | 旧 Studio 真实 Dependency 实现 | 契约证据见 [dependency-contract.md](dependency-contract.md) §11 |

## 13. 修订记录

| 日期 | 版本 | 修改 | 原因 |
|---|---|---|---|
| 2026-12-09 | 0.1.0 | 建立职责边界、语言服务、只读 Preview、原始内容 Importer、Dependency Service、Provider 注册、Import 菜单与 Gate 2/4 验收点；删除 AI/Procedure 生成与 Schema→Python 职责 | PR #24 第二轮评审 R04/R06/R07 |

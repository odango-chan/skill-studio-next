# PR #24 Demo 验收 Gate 定义（Gate 1–4）

> 状态：DRAFT（仅设计定义；四个 Gate 全部 NOT_RUN） · 修订日期：2026-12-09
> 跟踪：[Issue #23](https://github.com/odango-chan/dsh-skill-studio/issues/23) · 关联 PR #24（docs-only） · [Issue #20](https://github.com/odango-chan/dsh-skill-studio/issues/20)
> 关联：[Package Explorer 设计](package-explorer-extension.md) · [Skill Python 设计](skill-python-extension.md) · [公共 API](extension-api.md) · [Dependency 契约](dependency-contract.md) · [Extension 打包](extension-packaging.md) · [ADR-0004](../decisions/ADR-0004-两扩展拆分与旧Studio依赖契约恢复.md)

本文只定义验收方法与 PASS/FAIL 判据，不提供实测证据。任何 Gate 的状态在实施 PR 捕获 Windows VS Code Desktop 证据并回填之前，保持 NOT_RUN。

## 1. 目的与状态口径

四个 Gate 分别验收四个交付面，**独立验收、互不阻塞**：

| Gate | 验收面 | 基础依赖 | 本轮状态 |
|---|---|---|---|
| Gate 1 | Package Explorer 独立运行 | 无 | NOT_RUN |
| Gate 2 | Skill Python 独立安装与集成 | Gate 1 的 API/View 稳定 | NOT_RUN |
| Gate 3 | Dependency 读取与完整性 | Gate 1 | NOT_RUN |
| Gate 4 | Schema 原始内容导入 | Gate 3 的契约读取 | NOT_RUN |

状态口径：

| 状态 | 含义 |
|---|---|
| DESIGN_DEFINED | 验收项已在本文定义，但尚未执行 |
| NOT_RUN | 未开始执行；无任何证据 |
| PASS | 所有必验项按步骤执行通过，证据完整可复核 |
| FAIL | 任一必验项不满足；必须记录实际现象、日志/截图与阻塞原因 |

规则：Design Accepted ≠ Implemented ≠ PASS；CI PASS 不替代语义验收；不得用设计文档或单元测试冒充 Windows 桌面实测证据。

## 2. 通用前置

### 2.1 环境

- Windows VS Code Desktop（Stable）；记录 `code --version` 的版本、commit 与架构。
- 记录 Windows 版本、VS Code Profile/扩展目录（推荐独立 `--user-data-dir`/`--extensions-dir` 复现矩阵）。
- 三个 VSIX 的版本与 SHA-256；`code --list-extensions --show-versions` 输出。
- 语言服务相关 Gate 需记录官方 Python 扩展版本；未安装 Python 扩展的降级场景单独记录。

### 2.2 Fixture（实现阶段提交到仓库；路径为提案）

| Fixture | 路径（提案） | 用途 |
|---|---|---|
| Gate 1 Workspace | `fixtures/pr24/gate1/workspace/` | 2 个 Skill（1 个完整、1 个 INCOMPLETE）、真实 `SKILL.md`/`scripts/procedure.py`；`.vscode/settings.json` 配置 `skillsRoot` |
| Gate 2 Workspace | `fixtures/pr24/gate2/workspace/` | 手写候选语法 `scripts/procedure.py`；无 CA/Runtime 依赖 |
| Gate 3 legacy | `fixtures/pr24/gate3/legacy-single/` | `.vscode/settings.json` + `.skill-studio/dependencies/<64hex>/`，READY / BLOCKED / CORRUPT 至少各一个 |
| Gate 3 multi-root | `fixtures/pr24/gate3/legacy-multiroot/` | 两个 Workspace Folder，显式 Project 选择 |
| Gate 4 OpenAPI | `fixtures/pr24/gate4/openapi/` | 合成 OpenAPI 3.x Fixture + 本地 `$ref` 闭包 + 失败样例 |

Fixture 内容物在实现 PR 创建时固定并记录 SHA-256；本文不预先声明具体文件内容，避免把设计写成既有证据。

### 2.3 证据目录与规则

- 证据目录：`docs/evidence/pr24-gate1/`、`pr24-gate2/`、`pr24-gate3/`、`pr24-gate4/`。
- 禁止伪造截图、日志、命令输出；失败必须如实记录。
- 每个场景：截图（PNG，文件名含场景编号）+ 命令输出（TXT）+ 简短记录（预期/实际/结论）。
- 证据与实施 PR 一起提交；不把本机绝对路径写入证据说明，必要时用相对路径或脱敏占位。

## 3. Gate 1 — Package Explorer 独立运行

**前置：** 只安装 Package Explorer VSIX；确认 Skill Python **未安装**；打开 Gate 1 Workspace；无依赖 Skill Python 的任何配置。

| 编号 | 验收项 | 方法 | PASS 判据 |
|---|---|---|---|
| G1-01 | 独立 Activity Bar 容器 | 安装后重载窗口，观察 Activity Bar | 出现 `Package Explorer` 容器；内置 Explorer 图标仍在且可打开 Files/Outline/Timeline |
| G1-02 | Skills 视图 | 打开 Skills 视图 | 显示配置的 Skill root 下真实 Skill；INCOMPLETE 包仍可见并标注，不隐藏 |
| G1-03 | Dependencies 视图 | 打开 Dependencies 视图 | 无依赖时显示空状态；有声明时按 Project 展示状态；无 Skill Python 也工作 |
| G1-04 | 与原生 Files 共存 | 对照 Files Explorer | 两者展示同一批真实文件；不存在影子副本 |
| G1-05 | 真实 URI + 中央编辑器 | 打开 `SKILL.md`、`scripts/procedure.py` | 在中央原生编辑器打开真实文件；文件仍可正常编辑保存 |
| G1-06 | 导航命令 | 在 Skills/Dependencies 树中选中真实文件或 Skill 节点，通过 right-click 菜单（或命令面板 + 当前选中项）执行 Reveal in Files / Copy Relative Path | 在 Files Explorer 定位正确；复制的是 Project 内相对路径；无选中时命令报可操作错误，不猜测目标 |
| G1-07 | 外部变化刷新 | 在外部修改文件后执行 Refresh（若实现文件监听则同时验证） | 视图反映最新状态；Refresh 不联网、不改 Lock |
| G1-08 | 无 Skill Python 仍可用 | 在未安装 Skill Python 的环境重复 G1-02～G1-07 | 全部通过；无 Import 入口、无报错 |
| G1-09 | 无写/生成/生命周期命令 | 检查命令面板、标题菜单、右键菜单与 manifest | 只有 6 个只读/导航命令；无 Import/New/Update/Remove/Generate/任意文件 CRUD |
| G1-10 | 只读副作用检查 | 浏览、打开、Refresh 前后对比 Workspace 文件哈希 | 工作区与 `.skill-studio/` 无任何写入；Snapshot 内容不被改写 |

**PASS/FAIL：** G1-01～G1-10 全部 PASS 才记 Gate 1 PASS；出现任何文件写入、Dependency 变更或生成行为直接 FAIL。Gate 1 PASS 不因 Gate 2–4 未通过而失效。

## 4. Gate 2 — Skill Python 独立安装与集成

**前置：** Gate 1 的 Activity Bar / View ID / API 形状可用（不要求 Gate 1 全部 PASS）；PE + Skill Python VSIX；官方 Python 扩展已安装（记录版本）；Gate 2 Workspace。**不要求** CA 模式生成、Runtime 执行、模型调用。

### 4.1 安装/启用/禁用/卸载/重启矩阵（Windows）

完整矩阵与命令见 [Extension 打包](extension-packaging.md) §7/§8；Gate 2 至少执行并记录：

| 场景 | 操作 | 期望 |
|---|---|---|
| M-02 | Marketplace 或离线正确顺序安装 Skill Python | PE 自动满足/已安装；两扩展可用；Import 入口出现 |
| M-05 | 离线先装 Skill Python（PE 未装） | 依赖不满足提示；功能不可用；装 PE 后恢复 |
| M-07 | Extensions 视图 Disable PE → Reload Window | PE 视图消失；Skill Python 报依赖缺失，不伪装成功 |
| M-08 | Extensions 视图 Enable PE → Reload Window | 功能恢复 |
| M-09 | Extensions 视图 Disable Skill Python → Reload Window | Import 菜单/命令消失；PE 只读浏览正常 |
| M-10 | 卸载 Skill Python | PE 保持可用；无残留 Import 入口 |
| M-11 | 卸载 PE（Skill Python 仍在） | Skill Python 报依赖缺失并失败关闭 |
| M-13 | 关闭重启 + Reload Window | 视图/命令/Provider 节点状态一致，无重复节点 |

### 4.2 API 集成

| 编号 | 验收项 | 方法 | PASS 判据 |
|---|---|---|---|
| G2-01 | `extensionDependencies` 生效 | 安装/禁用/卸载矩阵 | 依赖满足时激活；不满足时失败关闭并提示 |
| G2-02 | API v1 发现与版本检查 | 在 Skill Python 激活日志/Output 中确认 | 取得 `apiVersion === 1`；不匹配时拒绝使用 |
| G2-03 | Provider 注册 | 打开 Skills 视图，检查补充节点 | 出现 Skill Python 注册的只读节点（如 `Python` 分组 / Procedure / Preview）；只读且可导航 |
| G2-04 | Provider 生命周期 | 禁用/卸载 Skill Python 后重载 | 节点消失；PE 基础树与 Dependencies 不受影响 |
| G2-05 | 两个 Import 入口 | 检查 Skills 标题菜单、Dependencies 标题菜单、Skill 右键菜单（标题菜单两视图各一次，属同一入口类别） | Import 入口存在；点击调用的命令 ID 均为 `skillPython.importResource` |
| G2-06 | PE-only 无 Import 入口 | 禁用 Skill Python 后检查 | 上述菜单项全部消失，无幽灵命令 |

### 4.3 Python DSL 语言支持（手写候选语法）

使用 Gate 2 Workspace 中**手写**的候选语法 `scripts/procedure.py`（以 PR #16 Draft 为准，不是生成产物）：

| 编号 | 验收项 | 方法 | PASS 判据 |
|---|---|---|---|
| G2-DSL-01 | 文件打开 | 从 Package Explorer 打开 `scripts/procedure.py` | 在中央原生编辑器打开真实文件；语言为 Python |
| G2-DSL-02 | 语义高亮 | 观察 `@node`、`ctx.*`、canonical 引用等候选构造 | 可确认的 DSL 构造有区分高亮；未冻结/未知构造保持普通 Python，不报错 |
| G2-DSL-03 | 补全 | 在 `ctx.` 与本地符号处触发补全 | 提供 DSL 成员/本地符号建议；不与官方 Python 补全互相破坏 |
| G2-DSL-04 | 定义跳转 | 对同文件 Node/符号执行 Go to Definition | 跳转到正确位置；不误跳、不修改文件 |
| G2-DSL-05 | 诊断 | 构造静态可解析的错误（如重复 Node 名、缺失 `ctx.next` 目标） | 出现 `skill-python` 来源提示；不阻断保存；动态/未知情况不臆断 |
| G2-DSL-06 | 外部变化刷新 | 外部修改文件后返回/重载 | 高亮/诊断/补全反映最新内容；关闭文件后诊断清除 |
| G2-DSL-07 | 降级 | 卸载/禁用官方 Python 扩展（可选场景） | 基础高亮仍可用；无 IntelliSense 时给出一次 info 提示，不崩溃 |

### 4.4 Preview 与边界

| 编号 | 验收项 | PASS 判据 |
|---|---|---|
| G2-PV-01 | Preview 只读虚拟文档 | 打开后内容镜像真实 Procedure 源文件；编辑不会写回工作区 |
| G2-PV-02 | 不生成/不执行/不持久化 | 无新文件产生；无 Python 执行、无 Runtime 调用；重启后无持久化状态 |
| G2-NG-01 | 无生成副作用 | 不生成 Python、不生成/修改 Procedure、无 Capability/Callable 生成、无 AI/模型调用 |

**PASS/FAIL：** G2-01～G2-06、G2-DSL-01～06、G2-PV-01/02、G2-NG-01 全部 PASS 才记 Gate 2 PASS；任一写入/生成/执行副作用直接 FAIL。语言诊断不等于业务 PASS；本 Gate 不验收 Runtime。

## 5. Gate 3 — Dependency 读取与完整性

**前置：** PE 可运行并具备 Dependency 契约读取能力（Gate 1 的 G1-01～G1-05 可用即可，不要求 Gate 1 全部 PASS）；只安装 Package Explorer；Gate 3 legacy fixtures 已按 [Dependency 契约](dependency-contract.md) §3–§6 构造（`.vscode/settings.json` + `.skill-studio/dependencies/<64hex>/`）。

| 编号 | 验收项 | 方法 | PASS 判据 |
|---|---|---|---|
| G3-01 | 读取真实契约 | 打开 legacy READY fixture，查看 Dependencies 视图与 Inspect | 读到声明/Lock/Snapshot；展示 alias、kind、source、digest 等只读元数据 |
| G3-02 | Project Scope | 检查配置作用域与展示归属 | Dependency 属于 Workspace Folder（Project），不是 Skill 私有；Skill 视图不承载依赖权威数据 |
| G3-03 | multi-root 显式选择 | 打开 multi-root fixture，不选中任何 Project | Skills/Dependencies 树按 Workspace Folder 显示 Project 根；读取 API 返回 `undefined`；Import 命令显示 QuickPick 选择 Project；取消后不写入；选中某 Project 根后状态正确显示 |
| G3-04 | READY | 打开 READY fixture | 状态 READY；Digest 重算匹配；Snapshot 内容可只读查看 |
| G3-05 | BLOCKED | 打开声明存在但 Snapshot 缺失/未锁定的 fixture | 状态 BLOCKED；不把缺失内容当作有效依赖 |
| G3-06 | CORRUPT | 篡改已锁定 Snapshot 的字节或 `manifest.json`（内容/摘要不一致）后打开 | 状态 CORRUPT；fail closed，不展示为有效依赖，不用远端内容替换 |
| G3-07 | Digest / 一致性失败关闭 | 分别测试：(a) 篡改 Snapshot manifest 内 digest → CORRUPT；(b1) 把 Lock entry 的 `snapshotDigest` 改成非法格式 → INVALID_PROJECT；(b2) 改成合法格式但指向不存在的 Snapshot 目录 → BLOCKED（`LOCKED_SNAPSHOT_MISSING`）；(b3) 改成合法且目录存在但 manifest/文件不匹配 → CORRUPT；(c) Lock 与声明 id/kind/source 不一致 → INVALID_PROJECT | 每种输入按对应状态拒绝并给出诊断；不得 READY；不得把 (b1)/(c) 误标为 CORRUPT、把 (b2) 误标为 CORRUPT |
| G3-07b | INVALID_PROJECT 展示（可选补充） | 构造 Lock 有孤儿 entry / 声明与 Lock 不一致的 fixture | 状态 INVALID_PROJECT（可选展示）；诊断给出 `PROJECT_CONFIG_INVALID`；旧 resolver 的 `ORPHAN_LOCK` / `LOCK_SOURCE_MISMATCH` 分支按契约说明为不可达，不作为期望 |
| G3-08 | 无隐式 Lock 更新 | 打开、Refresh、Inspect 前后比较 `.vscode/settings.json` 与 `.skill-studio/` 哈希 | 字节完全一致；Refresh 只重读，不联网、不改 Lock |
| G3-09 | 独立于 Skill Python | 在未安装 Skill Python 环境执行 G3-04～G3-08 | 全部通过 |
| G3-10 | 无写命令 | 检查命令/菜单 | 无 Add/Update/Remove/GC/Repair 入口 |

**PASS/FAIL：** 必验项 G3-01～G3-10 全部 PASS；任何隐式 Lock 写入、损坏 Snapshot 被当有效、或读取路径联网均 FAIL。INVALID_PROJECT 展示为可选补充项，不阻塞本 Gate。

## 6. Gate 4 — Schema 原始内容导入

**前置：** Gate 1 与 Gate 3 的依赖契约读取能力可用（Gate 3 已通过或至少可执行 G3-01/G3-04/G3-05/G3-06）；PE + Skill Python 安装；Gate 4 合成 OpenAPI Fixture（入口文件 + 本地 `$ref` 闭包 + 合法自引用样例）与失败样例（远端引用、路径逃逸、超出支持方言/不可解析引用、非法 YAML/JSON）。

| 编号 | 验收项 | 方法 | PASS 判据 |
|---|---|---|---|
| G4-01 | 两个 Import 入口 | 从 Skills 标题菜单、Dependencies 标题菜单、Skill 右键菜单发起（标题菜单属同一入口类别） | 均调用 `skillPython.importResource`；文件选择器可选本地 Fixture |
| G4-02 | 不依赖 Library Catalog | 断网/无库环境下导入 | 无远端请求、无库服务假定；本地 Fixture 可导入 |
| G4-03 | 原始内容保留 | 导入前后比较入口与闭包文件 SHA-256 | 字节一致；不重写 `$ref`、不转格式 |
| G4-04 | 本地 `$ref` 闭包 | 检查 Snapshot 文件清单 | 闭包文件按原相对路径全部收录；合法自引用/递归按访问集去重且只收录一次；无残留未解析引用 |
| G4-05 | 写入既有契约 | 检查 `.skill-studio/dependencies/<64hex>/`、`.vscode/settings.json` | kind `schema-bundle`、source `upload`；Manifest/Digest 符合契约；无新格式/新目录 |
| G4-06 | Digest 校验 | 用 Dependency Service/PE 重新校验 | Digest 匹配；状态 READY |
| G4-07 | Package Explorer 刷新 | 导入后 PE Refresh | 新依赖出现且 READY；PE 未安装 Skill Python 时仍可读取该结果 |
| G4-08 | 显式确认 | 取消确认对话框 | 无任何写入（Snapshot/Lock/设置均不变） |
| G4-09 | 失败关闭 | 逐一导入失败样例 | 明确报错；无半成品 Snapshot 发布；Lock/设置不被更新；暂存不当作有效依赖 |
| G4-10 | 无生成副作用 | 导入后检查文件清单与 diff | 无 Python、无 Procedure、无 Capability/Callable、无 `generated/python/` |
| G4-11 | 无隐式 Lock 更新 | 仅浏览/Refresh/Verify 时检查 Lock | 不变；只有确认的导入/Update Lock 才改 Lock |

**PASS/FAIL：** G4-01～G4-11 全部 PASS；任何生成 Python/Procedure、遗留半成品、或失败输入被告成 READY 均 FAIL。

## 7. Gate 依赖与独立性规则

| Gate | 前置条件（可运行/契约可用） | 依赖性质 | 规则 |
|---|---|---|---|
| Gate 1 | 无 | — | 独立成立；PASS 后不因其他 Gate 失败而回退 |
| Gate 2 | Gate 1 的 Activity Bar / View ID / API 形状可用（不要求 Gate 1 全部 PASS） | 集成前提 | 若实现阶段修改 API/View/菜单约定，Gate 2 必须重跑；Gate 1 的 PASS 结论本身仍有效 |
| Gate 3 | PE 可运行并可读取 Dependency 契约（不要求 Gate 1 全部 PASS，也不依赖 Gate 2/4） | 读取基础 | Gate 3 PASS 不要求 Gate 1 其余项 PASS；反之 Gate 1 PASS 不因 Gate 3 失败而回退 |
| Gate 4 | Gate 3 的契约读取能力可用（不要求 Gate 3 全部 PASS） | 写入后读取验证 | 只依赖契约读取与 Schema Importer；不要求 Gate 2 的其余语言能力全部 PASS |

规则：

1. 前置条件 = “该 Gate 执行所需的最小能力可运行”，不是“所有前置 Gate 必须 PASS”。后续 Gate 未完成不得否定已 PASS 的基础 Gate。
2. 每个 Gate 独立记录 PASS/FAIL；失败的具体场景单列，重跑只影响相关 Gate。
3. Gate 2/4 的“未完成”不阻塞 Gate 1/3 的 Demo 价值；Gate 1/3 可独立演示只读能力。
4. 设计 PR 只定义方法与判据；所有 Gate 状态必须等实施证据回填后才能变更。

## 8. 证据格式与评审清单

每个 Gate 的证据目录至少包含：

| 文件 | 内容 |
|---|---|
| `README.md` | Gate 状态（PASS/FAIL/NOT_RUN）、环境（VS Code 版本/OS）、产物 SHA-256、场景表（预期/实际/结论）、失败原因 |
| `screenshots/*.png` | 每个场景至少一张，文件名含场景编号 |
| `logs/*.txt` | 关键命令输出（扩展列表、版本、安装/卸载输出、Output Channel 摘要） |
| `commands.md` | 实际执行的命令与退出码，可按序复现 |

评审清单（逐项核对后才可标记 PASS）：

- [ ] 环境版本、OS、扩展版本与 VSIX 哈希已记录；
- [ ] 必验项逐条有证据，未跳过；
- [ ] 截图/日志非伪造，与实际场景对应；
- [ ] 只读/无副作用项有前后对比（哈希或截图）；
- [ ] 失败场景（离线顺序、损坏 Snapshot、远端 `$ref` 等）已实际执行并记录；
- [ ] 未把语言诊断、CI、单元测试当作 Windows 语义验收；
- [ ] Gate 间独立性符合 §7；
- [ ] 文档状态与证据一致，NOT_RUN 不得写成 PASS。

## 9. 本轮交付边界

- 本文只定义 Gate 1–4 的验收方法、前置、证据格式与 PASS/FAIL 判据。
- 本轮 PR 为 docs-only：**不实施 Extension、不构建 VSIX、不执行 Windows 实测**；四个 Gate 全部 NOT_RUN，不提供任何实测证据。
- Issue #23 仍为 DRAFT；待实施 PR 捕获证据后，在本文件回填状态与证据链接。
- 若实施过程中发现判据不可执行，应先修订本文并说明原因，不得降低判据冒充 PASS。

## 10. 修订记录

| 日期 | 版本 | 修改 | 原因 |
|---|---|---|---|
| 2026-12-09 | 0.1.0 | 定义 Gate 1–4 的前置、验收项、证据格式、PASS/FAIL 与独立性规则；全部 NOT_RUN | PR #24 第二轮评审 R08/Demo 范围固定 |

# SKILL Studio Next 架构图集 · v0.6 统一设计规范

> 本文件约束六张图的编号、术语、配色、线型、状态口径与覆盖检查方式；交付说明见 `README.md`。
> 依据：`sources/v0.6-architecture-baseline.md`（2026-12-11 已确认的 v0.6 设计基线）。
> 本文件不修改架构决策，只把已确认基线转成图稿约束。Notion 不可访问，Notion 中的原图与历史 Finding 不在本图集范围内。

## 1. 图集清单

| 编号 | 文件 | 回答的问题 |
|---|---|---|
| 图 1 | `01-overall-product-architecture.html` | SKILL Studio Next 由哪些职责层组成，如何安装、运行与协作？ |
| 图 2 | `02-a-vscode-extensions.html` | A 侧有哪些独立 VS Code Extension，彼此是什么关系？ |
| 图 3 | `03-b-dsh-cordis-plugins.html` | B 侧有哪些独立 DSH Cordis Plugin，ca-mode 内部是什么结构？ |
| 图 4 | `04-c-vscode-dsh-integration.html` | C 如何在 VS Code 与 DSH 两个宿主之间完成四类跨宿主协作？ |
| 图 5 | `05-install-and-deployment.html` | 从安装 Extension Pack 到显示真实 DSH Chat 的完整链路是什么？ |
| 图 6 | `06-engineering-and-code-organization.html` | Monorepo 的目录边界如何支撑 A / B / C 独立开发与发布？ |

总览页：`index.html`。每张图标题统一为 `图 N · <标题>`，与总览页、README 完全一致。

## 2. 状态口径

- 六图都是 **v0.6 目标架构设计稿**，不是实现快照。目标仓库 `main` 当前只有 README 与品牌资产，产品实现尚未开始。
- 图中统一副标题：`v0.6 目标架构（2026-12-11 设计基线，非实现快照）`。
- 颜色只表达组件归属 / 宿主归属，不表达实现状态。
- 不把“目标能力”写成“已实现”；图中不出现旧版架构残留（`dsh-studio` Plugin、独立 Companion Plugin、B 侧组合发行 Bundle）。
- 图 6 的目录结构是**总体目录边界示意**，不要求创建尚未存在的目录或代码。

## 3. 颜色与图例（Archify 语义类型 → 本图集含义）

图 1–5 使用 `architecture` 类型，图 6 使用 `tree` 类型。颜色映射：

| Archify type | 浅色主题色系 | 在图集中的含义 |
|---|---|---|
| `frontend` | 青蓝 | A · VS Code Extensions |
| `backend` | 翠绿 | B · DSH Cordis Plugins / ca-mode Host Half |
| `cloud` | 琥珀 | C · DSH for VS Code（内部模块 / 执行步骤） |
| `security` | 玫红 | Extension Pack（只做组合安装的完整安装入口） |
| `database` | 紫 | 本地文件 / DSH_HOME / Profile / Package 资源 |
| `external` | 石墨灰 | 运行宿主、DSH 实例、外部实例、VS Code 原生对象 |

图 6 的节点颜色由 `tree` 渲染器按层级 / 分支自动着色，不表达 A / B / C 归属；A / B / C 归属由目录分支与文本标注表达。

## 4. 术语表（全图一致）

- `A · VS Code Extensions`：三个独立 VS Code Extension —— Package Explorer、Skill Python、VS Code Theme。A 不依赖 DSH，也不依赖 C。
- `B · DSH Cordis Plugins`：只有两个独立 Plugin —— `ca-mode`、`dsh-theme`。两者不强制绑定版本，不要求组合发行。
- `C · DSH for VS Code`：一个可独立安装、独立使用的 VS Code Extension；不是独立 Manager 产品。
- `SKILL Studio Extension Pack`：完整安装入口 = A 侧所需 Extensions + C；只组合安装，不含 B，不承担运行时业务逻辑，不直接负责 DSH Plugin 生命周期。
- `受控 DSH 实例`：C 自己创建、启动、管理的 DSH 实例；每个 VS Code 窗口使用独立 DSH_HOME / Profile。图中以 `受控 DSH Web Host` 节点表达该实例承载 DSH 原生 Chat / Session / Agent 能力。
- `普通 DSH Chat 主路径`：`DSH Chat UI ↔ Local Bridge ↔ 受控 DSH Web Host`。Chat 与 Agent 由 DSH 原生提供；`ca-mode` 是 DSH 原生 Cordis Plugin，提供 Studio 作者体验与 Studio 集成接口，不是普通 Chat 的默认处理节点。
- `外部 DSH 实例`：用户自行启动的 DSH Desktop、`dsh web` 或其他实例；C 不发现、不连接、不接管、不修改、不停止（ARCH-D-16）。
- `ca-mode`：独立 DSH Cordis Plugin，包含 DSH Studio UI、Source Workbench、Preview / Inspector、Agent Preset、Authoring Skills、Knowledge、Host Half（DSH 侧可选集成接口）。
- `dsh-theme`：独立 DSH Cordis Plugin，负责 DSH 原生主题注册与应用。
- `Local Bridge`：C 内部模块，负责跨宿主消息转发与运行时校验；不是独立服务、不是消息总线。
- `DSH Chat UI`：C 提供的真实 DSH Chat 界面（C 内嵌视图）。
- `VS Code Workspace` / `DSH Session` / `本地项目文件`：三个不同对象，共享文件不等于合并工作区。

## 5. 线型与关系语义

| 变体 | 外观 | 本图集含义 |
|---|---|---|
| `default` | 实线细线 | 结构 / 运行依赖 / 归属（运行于、承载、使用、读取） |
| `dashed` | 虚线 | 安装 / 组合安装关系、可选关系 |
| `emphasis` | 绿色加粗实线 | 关键交互与主路径：图 1 的普通 Chat 请求 / 回复（直达 DSH 原生能力）与受控实例的创建 / 管理、图 2 的公开接口协作、图 4 的 Chat 请求 / 回复与受控实例管理、图 3 Client Half 承载 Studio UI |

所有连线必须有方向与含义标签；不得用连线表达“不受管理”（外部 DSH 以独立边界 + 无连线表达）。

## 6. 每张图的边界约定

- **图 1**：区分 A / B / C 三个职责层、VS Code 与 DSH 两个运行宿主、Extension Pack 组合安装、C 对受控实例的管理、B 侧两个 Plugin 的独立性；普通 Chat 请求 / 回复必须指向受控 DSH Web Host（DSH 原生 Chat / Session / Agent），不得指向 `ca-mode`；线型区分安装 / 运行依赖 / 关键交互（绿色强调）。
- **图 2**：只出现 A 的三个 Extension、VS Code 原生 API 与本地 Package / Resource；不出现 DSH 或 C。
- **图 3**：只出现 `ca-mode`、`dsh-theme` 与 DSH Host 原生能力；不出现第三个 Studio / Companion Plugin，也不出现 Bundle。
- **图 4**：只出现 VS Code 宿主、C 的内部模块、受控 DSH Host 与 `ca-mode Host Half`；普通 Chat 双向链路必须是 `DSH Chat UI ↔ Local Bridge ↔ 受控 DSH Web Host`；`ca-mode Host Half` 保留为 Studio 集成接口，不作普通 Chat 的默认处理节点；Workspace 上下文 / Theme·Font 偏好为 VS Code → C → DSH，文件打开请求为 DSH → VS Code，均不得画反。
- **图 5**：完整安装链 1→6；为降低纵向长宽比采用两阶段紧凑排版（阶段 1 左→右为步骤 1→3，阶段 2 右→左为步骤 4→6），箭头方向即依赖方向，不得产生逆向依赖；展示每窗口隔离与外部 DSH 不受管理；不得把 Pack 画成 B 的安装器。
- **图 6**：目录树只表达边界；`extensions/` 含 A 与 C，`dsh/plugins/` 只含 `ca-mode` 与 `dsh-theme`；`packages/` 不预建通用包，不建立独立跨宿主契约包。

## 7. 验证口径

- 每图 `finalize --quality showcase` 必须通过 `validate / deliver / check / browser-check` 四类门禁，且 composition 与 readability 无 error、无 warning。
- 六图均用真实 Chrome 通过 `browser-check` 与 `visual-check`；PNG / SVG 由最终 HTML 的 Viewer 导出，不是独立重绘。
- 逐图核对本规范第 6 节与 ARCH-D 覆盖矩阵；未执行的检查在 README 中标记 `NOT_RUN`。
- ARCH-D 覆盖矩阵见 `03-arch-d-coverage.md`。

## 8. ARCH-D 编号说明（2026-12-11 正式编号表）

本图集按 2026-12-11 已确认的**正式 ADR 编号表**核验 `ARCH-D-01`～`ARCH-D-16`，不再使用“由提示词推导编号、待 Notion 核验”的旧口径。16 项 ADR 的决策摘要、六图覆盖矩阵、逐项指认与 NOT_VERIFIED 清单见 `03-arch-d-coverage.md`。

- 覆盖标记：`●` 图中直接表达（可指认节点 / 边界 / 连线 / 标签）；`○` 仅卡片或节点文字间接表达；`—` 不涉及。
- `ARCH-D-16`（C 只管理自己创建的 DSH 受控实例，不接管外部 DSH）继续保留，图 1 与图 5 以「外部 DSH（不受 C 管理）」独立边界 + 0 连线表达，图 4 以卡片表达。
- 编号不得机械替换：`03-arch-d-coverage.md` 逐项按正式 ADR 语义重新核对，并附旧推理编号 → 正式编号的追溯表。

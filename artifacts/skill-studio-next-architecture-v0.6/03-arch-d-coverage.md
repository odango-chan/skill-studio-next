# ARCH-D-01～16 覆盖矩阵（v0.6）

> 编号来源：`ARCH-D-16`（受控实例原则）由任务提示词明确命名；`ARCH-D-01～15` 因本执行环境无法访问 Notion，按 2026-12-11 已确认基线逐条推导编号（见 `00-design-spec.md` 第 8 节）。
> 覆盖标记：`●` 图中直接表达（节点 / 边界 / 连线 / 标签）；`○` 图中间接表达或卡片说明；`—` 该图不涉及。
> 每个 `●` 都必须在对应候选 JSON 中能找到可指认的节点、边界或连线；`○` 必须能找到卡片条目或相关节点文字。

| 编号 | 已确认决策（推导摘要） | 图 1 | 图 2 | 图 3 | 图 4 | 图 5 | 图 6 |
|---|---|---|---|---|---|---|---|
| ARCH-D-01 | A 由三个独立 VS Code Extension 组成：Package Explorer / Skill Python / VS Code Theme | ● | ● | — | — | ○ | ● |
| ARCH-D-02 | A 不依赖 DSH，也不依赖 C | ○ | ● | — | — | — | — |
| ARCH-D-03 | Skill Python 通过 Package Explorer 的公开扩展接口协作（方向不可反转） | ● | ● | — | — | — | ○ |
| ARCH-D-04 | B 只有 ca-mode 与 dsh-theme 两个独立 Plugin | ● | — | ● | — | ● | ● |
| ARCH-D-05 | ca-mode 承载 DSH Studio UI / Source Workbench / Preview·Inspector / Agent Preset / Authoring Skills / Knowledge / Host Half | ○ | — | ● | ○ | — | ● |
| ARCH-D-06 | dsh-theme 独立负责 DSH 原生主题注册与应用 | ● | ○ | ● | — | ● | ● |
| ARCH-D-07 | 两个 Plugin 独立安装 / 升级 / 启用 / 卸载，不强制绑定版本，不要求组合发行 | ○ | — | ● | — | ● | ○ |
| ARCH-D-08 | 不创建 dsh-studio Plugin、独立 Companion Plugin、B 侧组合发行 Bundle | ○ | — | ● | — | ○ | ● |
| ARCH-D-09 | C 是可独立安装、独立使用的 VS Code Extension，不是独立 Manager 产品 | ● | — | — | ● | ● | ● |
| ARCH-D-10 | C 创建 / 启动 / 管理自有实例；每窗口独立 DSH_HOME / Profile；用 DSH 原生机制安装 / 更新 / 卸载 B 侧 Plugin | ● | — | — | ● | ● | — |
| ARCH-D-11 | C 提供真实 DSH Chat UI，并实现 Local Bridge / Workspace Binding / Theme·Font Mapping / Editor Bridge | ○ | — | — | ● | ● | — |
| ARCH-D-12 | Extension Pack = A 侧所需 Extensions + C；只组合安装，不含 B，不承担运行时逻辑，不直接管理 DSH Plugin 生命周期 | ● | ○ | — | — | ● | ● |
| ARCH-D-13 | A、B、C 都保留独立安装与使用能力 | ● | ● | ● | ● | ● | ○ |
| ARCH-D-14 | 四类跨宿主交互方向：Chat 双向；Workspace 上下文 VS Code→DSH；Theme·Font 偏好 VS Code→DSH；文件打开请求 DSH→VS Code | ○ | — | — | ● | ○ | — |
| ARCH-D-15 | 不合并 Workspace/Session 与主题引擎；Local Bridge 属于 C；DSH 侧 Studio 集成属于 ca-mode；不建跨宿主契约 Package / 消息总线；跨进程消息运行时校验 | ● | ○ | ○ | ● | — | ○ |
| ARCH-D-16 | 受控实例原则：C 只管理自己创建的 DSH 实例，不发现 / 连接 / 接管 / 修改 / 停止外部实例 | ● | — | — | ○ | ● | — |

## 逐项指认（可复核到候选 JSON）

| 编号 | 图 | 指认位置（候选 JSON 中的节点 / 边界 / 连线 / 卡片） |
|---|---|---|
| ARCH-D-01 | 图 1 | 边界 `A · VS Code Extensions` 包裹 `pe` / `py` / `theme`；图 2 同三节点；图 6 `extensions/` 下的三个 A 目录；图 5 `s2` sublabel |
| ARCH-D-01/02 | 图 2 | 卡片「A 是三个独立扩展，没有总括插件」「A 不依赖 DSH，也不依赖 C」；图中不含任何 DSH / C 节点 |
| ARCH-D-03 | 图 1 / 图 2 | 连线 `py-to-pe` 标签「公开接口」（技能 Python → Package Explorer）；图 6 `skill-python/` sublabel |
| ARCH-D-04 | 图 1 / 图 3 / 图 5 / 图 6 | 图 1 `ca_mode` / `dsh_theme` 节点 tag「B 侧独立 Plugin」（受控实例边界内）；图 3 两个独立 Plugin 边界；图 5 `s4`；图 6 `dsh/plugins/` 只有两个目录 |
| ARCH-D-05 | 图 3 | `client_half` / `host_half` / `studio_ui` / `source_wb` / `preview` / `agent_preset` / `author_skills` / `knowledge` 节点与卡片「ca-mode 的内容与两个执行面」 |
| ARCH-D-06 | 图 1 / 图 3 / 图 5 / 图 6 | `dsh-theme` 节点与独立边界；图 2 卡片「两套主题引擎不合并」；图 5 `s4` sublabel；图 6 `dsh-theme/` |
| ARCH-D-07 | 图 3 / 图 5 | 图 3 边界标签与卡片「B 只有两个独立 Plugin」；图 5 `s4` sublabel「独立安装 / 升级 / 启用 / 卸载」 |
| ARCH-D-08 | 图 3 / 图 6 | 图 3 卡片「不创建 dsh-studio Plugin、独立 Companion Plugin 或 B 侧组合发行 Bundle」；图 6 目录树无对应目录 + 卡片「三条发布边界，没有第四种组合包」 |
| ARCH-D-09 | 图 1 / 图 4 / 图 5 / 图 6 | 图 1 `c` tag「独立 VS Code Extension」；图 4 边界标签「单个 VS Code Extension 的内部模块」+ 卡片；图 5 `s2`；图 6 `dsh-for-vscode/` |
| ARCH-D-10 | 图 1 / 图 4 / 图 5 | 图 1 `instance` tag「C 创建 / 启动 / 管理」+ 连线 `c-to-instance`；图 4 `pm` 节点 + 卡片；图 5 `s3` / `s4` / `s5` |
| ARCH-D-11 | 图 4 / 图 5 | 图 4 `chat_ui` / `bridge` / `ws_binding` / `theme_map` / `editor_bridge` 节点；图 5 `s6` |
| ARCH-D-12 | 图 1 / 图 5 | 图 1 `pack` 节点 + 四条虚线「组合安装」+ 卡片「Extension Pack 只做组合安装」；图 5 `s1` 与卡片「安装链只分两套原生机制」 |
| ARCH-D-13 | 图 1 / 图 2 / 图 3 / 图 4 / 图 5 / 图 6 | 各图卡片「A / B / C 都保留独立安装与使用能力」；图 6 三条发布边界 |
| ARCH-D-14 | 图 4 | 连线 `chat-to-bridge` / `bridge-to-ca`（Chat 请求）、`ca-to-bridge` / `bridge-to-chat`（Chat 回复）、`workspace-to-binding` / `binding-to-bridge` / `bridge-to-dsh-context`、`theme-to-map` / `map-to-bridge` / `bridge-to-dsh-theme`、`ca-to-editor-bridge` / `editor-bridge-to-api`；卡片「四类跨宿主协作：唯一方向口径」 |
| ARCH-D-15 | 图 4 / 图 6 / 图 1 | 图 4 卡片「C 是单个 VS Code Extension」「三组不合并的对象」；图 6 卡片「packages/ 的克制原则」；图 1 卡片「受控实例与外部实例」 |
| ARCH-D-16 | 图 1 / 图 4 / 图 5 | 图 1 外部 DSH 边界 + 卡片；图 4 卡片「受控实例原则（ARCH-D-16）」（无外部节点，按图例记 ○）；图 5 外部 DSH 边界（无连线）+ 卡片 |

## 一致性抽检（逐图语义）

| 图 | 与基线一致性抽检 |
|---|---|
| 图 1 | A 三个 Extension、C 一个 Extension、B 两个 Plugin（节点 tag「B 侧独立 Plugin」）；Pack 虚线只连 A 与 C；C → 受控实例为绿色管理线；外部 DSH 无连线；B 无第三 Plugin、无 Bundle |
| 图 2 | 只有三个 A Extension + VS Code 原生 API + Package / Resource；`Skill Python → Package Explorer` 方向正确；无 DSH / C |
| 图 3 | 只有 ca-mode / dsh-theme 两个 Plugin + DSH Host 原生能力；Host Half 与 Client Half 同属 ca-mode；无 Bundle / Companion |
| 图 4 | Chat 双向；Workspace 上下文与 Theme·Font 偏好均为 VS Code → DSH；文件打开请求为 ca-mode Host Half → Editor Bridge → VS Code Editor API；Local Bridge 属 C |
| 图 5 | 安装链 1→6 完整；Pack 不安装 B；C 分别安装 ca-mode / dsh-theme；窗口 2 独立；外部 DSH 不受管理 |
| 图 6 | `extensions/` 含 A 三扩展 + C + pack；`dsh/plugins/` 只有 ca-mode / dsh-theme；`packages/` 克制；无 dsh-studio / companion / bundle 目录 |

## 未覆盖项 / NOT_VERIFIED

- **Notion 原表编号**：ARCH-D-01～15 的编号映射为推导结果，非 Notion 原表；需 ChatGPT 验收时复核（不影响图面语义）。
- **Notion 历史 Finding**：本图集不关闭、不修改任何历史 Finding。
- **DSH Plugin 安装 / 卸载的具体 API 形态**：基线只确认“使用 DSH 原生机制”，图集不虚构具体命令或接口。
- **Package Explorer 公开扩展接口的具体签名**：基线只确认“提供公开扩展接口”，图集不虚构接口字段。
- **DSH Chat UI 的物理承载细节**（VS Code webview 内嵌 vs DSH 侧页面）：图 4 按 C 职责「提供真实 DSH Chat UI」画为 C 内嵌视图，物理实现细节待设计细化。

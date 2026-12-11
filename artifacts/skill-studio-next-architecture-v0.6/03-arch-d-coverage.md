# ARCH-D-01～16 覆盖矩阵（v0.6，正式编号）

> **编号基线**：本文件按 2026-12-11 已确认的**正式 ADR 编号表**逐项核验（`ARCH-D-01`～`ARCH-D-16`），不再使用“由提示词推导编号、待 Notion 核验”的旧口径。
> **覆盖标记**：`●` 图中直接表达——可在候选 JSON 中指认具体节点（含 `label` / `sublabel` / `tag` 文字）、边界、连线或连线标签；`○` 图中间接表达——只在卡片条目或“明确的否定式说明 + 无对应图元”中体现，需要结合卡片阅读；`—` 该图不涉及此项。
> **证据口径**：本文件不把“图元缺席”单独当作证据；每个 `●` / `○` 都必须能在六张候选 JSON 中找到可指认的文字或图元（`○` 必须能指认到卡片条目或节点文字）。行号或文件名均以本目录最终交付物为准。
> **不变项**：`ARCH-D-16` 的外部 DSH 受控实例原则继续保留；本图集不关闭、不修改任何 Notion 历史 Finding。

## 1. 正式 ADR 编号表（唯一编号基线）

| ADR | 正式决策 | 核心约束（核验口径） |
|---|---|---|
| ARCH-D-01 | A / B / C 三个职责层 | A 是 VS Code Extensions；B 是 DSH Cordis Plugins；C 是 DSH for VS Code Extension；三者均可独立使用 |
| ARCH-D-02 | A 侧维持独立 Extension 体系 | Package Explorer、Skill Python、VS Code Theme 独立；Skill Python 显式使用 Package Explorer 公开接口；A 不依赖 DSH 或 C |
| ARCH-D-03 | B 侧只保留两个独立 Cordis Plugin | 只有 `ca-mode`、`dsh-theme`；分别安装 / 升级 / 启用 / 卸载；不强制绑定版本，不提供 B 侧组合发行 Bundle |
| ARCH-D-04 | ca-mode 承担完整 DSH Studio 作者体验 | Studio UI、Source Workbench、Preview、Inspector、Agent Preset、Authoring Skills、Knowledge、DSH 侧集成能力 |
| ARCH-D-05 | dsh-theme 独立 | 独立 DSH Theme Plugin；不依赖 ca-mode 或 VS Code；不合并两个宿主的主题引擎 |
| ARCH-D-06 | C 是独立的 DSH for VS Code Extension | 真实 DSH Chat UI、受控实例管理、B 插件安装管理、Local Bridge、跨宿主协作 |
| ARCH-D-07 | C 与 A 相互独立 | C 不依赖 Package Explorer / Skill Python / VS Code Theme；A 也不依赖 C |
| ARCH-D-08 | Extension Pack 是可选组合安装入口 | 只包含 A 侧所需 Extensions + C；不包含 B，不负责 B 的安装或生命周期 |
| ARCH-D-09 | 不增加中间组织插件或独立 Companion | 不创建 `dsh-studio` 或 Companion Plugin；Studio 能力归 `ca-mode`，Local Bridge 归 C |
| ARCH-D-10 | 跨宿主消息契约不独立成 Package | 消息与运行时校验归 C 和 `ca-mode` 的内部接口；不建立 `vscode-dsh-contracts` Package 或消息总线 |
| ARCH-D-11 | 三条主要数据流方向 | Workspace：VS Code→DSH；Theme / Font：VS Code→DSH；文件打开：DSH→VS Code；普通 Chat 请求与回复为双向 |
| ARCH-D-12 | C 与集成代码采用 TypeScript 重写 | 不兼容旧 Demo 代码结构；只保留已验证的行为、边界与证据 |
| ARCH-D-13 | 命名统一 | 品牌：SKILL Studio、CA Mode；技术标识：`ca-mode`、`dsh-theme`；DSH for VS Code 最终 Extension ID 待工程设计确定 |
| ARCH-D-14 | 一键完整安装由 Pack + C 协作完成 | Pack 安装 A + C；C 创建受控 DSH 实例，在隔离 Profile 中分别安装 B 侧 Plugin |
| ARCH-D-15 | 不增加额外安装器或管理产品 | 不另建 Manager、独立安装器、第三套插件生态或常驻中间件 |
| ARCH-D-16 | C 只管理自己创建的 DSH 受控实例 | 每个 VS Code 窗口隔离 DSH_HOME / Profile；不发现、不连接、不接管、不修改、不停止外部 DSH |

## 2. 六图覆盖矩阵

| 编号 | 图 1 总体 | 图 2 A 侧 | 图 3 B 侧 | 图 4 C 集成 | 图 5 安装 | 图 6 工程 |
|---|---|---|---|---|---|---|
| ARCH-D-01 | ● | ● | ● | ● | ● | ● |
| ARCH-D-02 | ● | ● | — | — | — | ○ |
| ARCH-D-03 | ● | — | ● | — | ● | ● |
| ARCH-D-04 | ○ | — | ● | ○ | — | ○ |
| ARCH-D-05 | ● | ○ | ● | — | ● | ● |
| ARCH-D-06 | ● | — | — | ● | ● | ● |
| ARCH-D-07 | ○ | ○ | — | — | — | ○ |
| ARCH-D-08 | ● | ○ | — | — | ● | ● |
| ARCH-D-09 | ○ | — | ● | ○ | — | ● |
| ARCH-D-10 | — | — | — | ● | — | ○ |
| ARCH-D-11 | ○ | — | — | ● | — | — |
| ARCH-D-12 | — | — | — | — | — | ○ |
| ARCH-D-13 | ○ | — | ● | ● | ○ | ● |
| ARCH-D-14 | ● | — | — | ○ | ● | ○ |
| ARCH-D-15 | ○ | — | — | ○ | — | — |
| ARCH-D-16 | ● | — | — | ○ | ● | — |

## 3. 逐项指认（可复核到候选 JSON）

> 节点 / 边界 / 连线 id 均取自同目录 `<slug>.json`；卡片用「卡片：标题」指认。

| ADR | 图 | 覆盖 | 指认位置 |
|---|---|---|---|
| ARCH-D-01 | 图 1 | ● | 边界「A · VS Code Extensions…」包 `pe` / `py` / `theme`；边界「C · DSH for VS Code…」包 `c`；`ca_mode` / `dsh_theme` 节点 tag「B 侧独立 Plugin」；卡片「三个职责层：A / B / C 都保留独立安装与使用能力」 |
| ARCH-D-01 | 图 2 | ● | 边界「A · VS Code Extensions（三个独立 Extension · 各自独立安装 / 启用 / 卸载）」包 `pe` / `py` / `vtheme`；卡片「A 是三个独立扩展，没有总括插件」 |
| ARCH-D-01 | 图 3 | ● | 边界「B · DSH Cordis Plugins（仅两个独立 Plugin…）」包两个 Plugin 边界：`client_half` / `host_half` 所属 ca-mode 边界与 `dsh_theme` 边界；卡片「B 只有两个独立 Plugin」 |
| ARCH-D-01 | 图 4 | ● | 边界「DSH for VS Code（C）· 单个 VS Code Extension 的内部模块」；`dsh_host` 与 `ca_host` 同处「受控 DSH Host」边界；卡片「C 是单个 VS Code Extension，不是独立 Manager 产品」 |
| ARCH-D-01 | 图 5 | ● | 步骤 `s2`（A 侧 Extensions + C 由 VS Code 安装）、`s4`（B 侧两个 Plugin 分别安装）；卡片「A / B / C 仍可独立安装」 |
| ARCH-D-01 | 图 6 | ● | `extensions/` 下 `package_explorer` / `skill_python` / `theme_vscode` / `dsh_for_vscode` / `extension_pack`；`dsh/plugins/` 下 `ca_mode` / `dsh_theme`；卡片「三条发布边界，没有第四种组合包」 |
| ARCH-D-02 | 图 1 | ● | 边界「A · VS Code Extensions…」；连线 `py-to-pe` 标签「公开接口」；`pe` / `py` / `theme` 只连 `vs_host`（无 DSH / C 连线） |
| ARCH-D-02 | 图 2 | ● | 连线 `py-to-pe`（emphasis，标签「通过公开接口协作」）；`pe` tag「提供公开扩展接口」；卡片「唯一确定的运行时协作：公开扩展接口」「A 不依赖 DSH，也不依赖 C」 |
| ARCH-D-02 | 图 6 | ○ | `extensions/` 下三个 A 目录并列（`package_explorer` / `skill_python` / `theme_vscode`）；卡片「extensions/ 下每个 Extension 独立打包为 VSIX」 |
| ARCH-D-03 | 图 1 | ● | `ca_mode` 与 `dsh_theme` 两个节点，tag「B 侧独立 Plugin」；卡片「B 侧只有两个独立 Plugin」第 4 条「可独立安装、升级、启用、卸载…不要求组合发行」、第 5 条「不创建 dsh-studio Plugin、独立 Companion Plugin 或 B 侧组合发行 Bundle」 |
| ARCH-D-03 | 图 3 | ● | 边界「ca-mode（独立 DSH Cordis Plugin · 可独立安装 / 升级 / 启用 / 卸载）」包 `client_half` / `host_half`，边界「dsh-theme（独立 DSH Cordis Plugin）」包 `dsh_theme`；卡片「B 只有两个独立 Plugin」 |
| ARCH-D-03 | 图 5 | ● | `s4` 标签「4. 分别安装 ca-mode 与 dsh-theme」+ sublabel「使用 DSH 原生 Plugin 机制 · 独立安装 / 升级 / 启用 / 卸载」；卡片「安装链只分两套原生机制」第 4 条 |
| ARCH-D-03 | 图 6 | ● | `plugins` 节点 sublabel「仅两个独立 Plugin Package」，子节点仅 `ca_mode` 与 `dsh_theme`；卡片「三条发布边界…」第 3 条 |
| ARCH-D-04 | 图 1 | ○ | `ca_mode` sublabel「Studio UI · 作者资源 · Host Half」；卡片「B 侧只有两个独立 Plugin」第 1 条列出 Studio UI / Source Workbench / Preview·Inspector / Agent Preset / Authoring Skills / Knowledge / Host Half |
| ARCH-D-04 | 图 3 | ● | ca-mode 边界内 `studio_ui` / `source_wb` / `preview` / `agent_preset` / `author_skills` / `knowledge` / `host_half` / `client_half` 八个节点与相关连线；卡片「ca-mode 的内容与两个执行面」 |
| ARCH-D-04 | 图 4 | ○ | `ca_host` sublabel「DSH 侧 Studio 集成接口（B 侧 Plugin）」；卡片「受控实例原则」第 3 条「Studio 集成能力属于 ca-mode Host Half」 |
| ARCH-D-04 | 图 6 | ○ | `ca_mode` 下 `ca_host`（Host Half · DSH 侧集成接口）、`ca_client`（Client Half · Studio UI）、`ca_agent`（Agent Preset / Authoring Skills / Knowledge）三个子目录 |
| ARCH-D-05 | 图 1 | ● | `dsh_theme` 节点，sublabel「独立 DSH 原生主题 Plugin」，tag「B 侧独立 Plugin」，与 `ca_mode` 并列；卡片「B 侧只有两个独立 Plugin」第 3 条 |
| ARCH-D-05 | 图 2 | ○ | 卡片「两套主题引擎不合并」第 2、3 条（VS Code Theme 不承担 DSH 主题注册，DSH 原生主题由 `dsh-theme` 独立负责） |
| ARCH-D-05 | 图 3 | ● | 边界「dsh-theme（独立 DSH Cordis Plugin）」只包 `dsh_theme` 节点；连线 `theme-to-capability`「注册 / 应用主题」；卡片「dsh-theme 的独立边界」 |
| ARCH-D-05 | 图 5 | ● | `s4` 标签「分别安装 ca-mode 与 dsh-theme」——两者分别安装、不合并 |
| ARCH-D-05 | 图 6 | ● | `dsh_theme` 目录与 `ca_mode` 平级，sublabel「B · 独立 DSH 原生主题 Plugin」；卡片「三条发布边界…」第 3 条 |
| ARCH-D-06 | 图 1 | ● | `c` 节点 sublabel「受控实例管理 · Local Bridge · 真实 DSH Chat UI」、tag「独立 VS Code Extension · 运行于 VS Code 宿主 · 可独立安装 / 使用」；连线 `c-manages-instance`、`chat-request` / `chat-reply`；卡片「受控实例与外部实例（ARCH-D-16）」第 1 条（C 用 DSH 原生机制安装 / 更新 / 卸载 B 侧 Plugin） |
| ARCH-D-06 | 图 4 | ● | 边界「DSH for VS Code（C）· 单个 VS Code Extension 的内部模块」包 `ws_binding` / `theme_map` / `chat_ui` / `pm` / `editor_bridge` / `bridge`；卡片「C 是单个 VS Code Extension，不是独立 Manager 产品」（其中「B 插件安装管理」由该卡片第 4 条支撑） |
| ARCH-D-06 | 图 5 | ● | `s2`（安装 C）、`s3`（受控 Profile）、`s4`（C 安装 B 侧 Plugin）、`s5`（启动受控实例）、`s6`（Local Bridge + 真实 DSH Chat）；卡片「A / B / C 仍可独立安装」第 3 条 |
| ARCH-D-06 | 图 6 | ● | `extensions/dsh-for-vscode/`（`dsh_for_vscode`），sublabel「C · DSH for VS Code」；卡片「三条发布边界…」第 1 条 |
| ARCH-D-07 | 图 1 | ○ | 边界「A · VS Code Extensions…」与边界「C · DSH for VS Code…」之间无任何连线；卡片「三个职责层…」第 5 条「A、B、C 互不强制绑定版本，也不是彼此的前置条件」 |
| ARCH-D-07 | 图 2 | ○ | 卡片「A 不依赖 DSH，也不依赖 C」第 1、2 条；图内无任何 C / DSH 节点或连线 |
| ARCH-D-07 | 图 6 | ○ | `extensions/` 下 A 三个目录与 `dsh_for_vscode` 平级、无相互引用目录；卡片「三条发布边界…」第 4 条「A、B、C 均可独立构建与发布」 |
| ARCH-D-08 | 图 1 | ● | `pack` 节点 sublabel「A 侧所需 Extensions + C」、tag「完整安装入口 · 只做组合安装」；四条虚线 `pack-to-pe` / `pack-to-py` / `pack-to-theme` / `pack-to-c` 标签「组合安装」；卡片「Extension Pack 只做组合安装」 |
| ARCH-D-08 | 图 2 | ○ | 卡片「A 是三个独立扩展，没有总括插件」第 3 条「Extension Pack 只属于完整安装入口（见图 1 / 图 5），不是 A 内部的运行时组件」 |
| ARCH-D-08 | 图 5 | ● | `s1`「1. 安装 SKILL Studio Extension Pack」+ tag「只组合安装 · 不包含 B 侧 Plugin」；`s1`→`s2` 连线「VS Code 安装」；卡片「安装链只分两套原生机制」 |
| ARCH-D-08 | 图 6 | ● | `extension_pack` 目录，sublabel「完整安装入口 · 只组合 A + C」；卡片「三条发布边界…」第 2 条 |
| ARCH-D-09 | 图 1 | ○ | 卡片「B 侧只有两个独立 Plugin」第 5 条「不创建 dsh-studio Plugin、独立 Companion Plugin 或 B 侧组合发行 Bundle」；`c` sublabel 中 Local Bridge 归 C |
| ARCH-D-09 | 图 3 | ● | 边界标签「B · DSH Cordis Plugins（仅两个独立 Plugin…）」只合并 `client_half` / `host_half` / `dsh_theme` 两个 Plugin 边界；卡片「B 只有两个独立 Plugin」第 3 条「不创建 dsh-studio Plugin、独立 Companion Plugin…」 |
| ARCH-D-09 | 图 4 | ○ | 卡片「C 是单个 VS Code Extension…」第 2 条「Local Bridge 属于 C 内部…不是独立服务、不是消息总线」 |
| ARCH-D-09 | 图 6 | ● | `plugins` 下仅 `ca_mode` / `dsh_theme` 两个目录；卡片「三条发布边界…」第 3 条「不存在 dsh-studio / companion 目录」 |
| ARCH-D-10 | 图 4 | ● | `bridge` 节点 sublabel「跨宿主消息转发 + 运行时校验」、tag「C 内部模块」；`ca_host` sublabel「DSH 侧 Studio 集成接口（B 侧 Plugin）」；卡片「C 是单个 VS Code Extension…」第 2 条「不是消息总线，也不建立独立跨宿主契约 Package」 |
| ARCH-D-10 | 图 6 | ○ | 卡片「packages/ 的克制原则」第 2、3 条「不建立独立的跨宿主契约 Package 或消息总线」「运行时校验在 C 与 ca-mode 内部实现」 |
| ARCH-D-11 | 图 1 | ○ | 连线 `chat-request`（`c`→`host`）与 `chat-reply`（`host`→`c`）成对表达「普通 Chat 请求与回复为双向」；Workspace / Theme / 文件打开三条流不在图 1 范围（见图 4） |
| ARCH-D-11 | 图 4 | ● | Chat：`chat-to-bridge` + `bridge-to-dsh-chat`（请求，DSH Chat UI → Local Bridge → 受控 DSH Web Host）与 `dsh-to-bridge-chat` + `bridge-to-chat`（回复）；Workspace：`workspace-to-binding` → `binding-to-bridge` → `bridge-to-integration-context`（VS Code → C → DSH 集成接口）；Theme / Font：`theme-to-map` → `map-to-bridge` → `bridge-to-dsh-preference`（VS Code → C → DSH）；文件打开：`ca-to-editor-bridge` → `editor-bridge-to-api`（DSH → C → VS Code）；卡片「四类跨宿主协作：唯一方向口径」 |
| ARCH-D-12 | 图 6 | ○ | 卡片「TypeScript Strict + pnpm Workspaces」第 1 条；卡片「目录边界示意，不是实现清单」第 2、3 条「旧 JavaScript Demo 只保留已验证行为与证据」「不做旧版兼容」 |
| ARCH-D-13 | 图 1 | ○ | 标题「SKILL Studio Next 总体产品架构」；节点 `ca_mode` / `dsh_theme` 使用技术标识；`c` 只写「DSH for VS Code（C）」，不写未确定的 Extension ID |
| ARCH-D-13 | 图 3 | ● | 边界标签 `ca-mode` / `dsh-theme` 使用统一技术标识，节点 `dsh_theme` 同标识；卡片「B 只有两个独立 Plugin」 |
| ARCH-D-13 | 图 4 | ● | 节点 `ca_host` 标签「ca-mode · Host Half」；边界标签「DSH for VS Code（C）」 |
| ARCH-D-13 | 图 5 | ○ | `s2`「A 侧 Extensions + C」、`s4`「ca-mode 与 dsh-theme」——同一套技术标识；未出现 Extension ID |
| ARCH-D-13 | 图 6 | ● | 节点 `ca_mode`（ca-mode/）、`dsh_theme`（dsh-theme/）、`dsh_for_vscode`（dsh-for-vscode/）、`extension_pack`（extension-pack/）与统一技术标识一致 |
| ARCH-D-14 | 图 1 | ● | `pack` 四条虚线组合安装 A + C；`c-manages-instance`（C 创建 / 启动 / 管理受控实例）；`host` tag「C 创建 / 启动 / 管理 · 安装 B 侧 Plugin · 每窗口独立 DSH_HOME / Profile」；卡片「受控实例与外部实例（ARCH-D-16）」第 1 条 |
| ARCH-D-14 | 图 4 | ○ | `pm` 节点「受控实例管理」+ 连线 `pm-to-dsh`「管理实例」；卡片「C 是单个 VS Code Extension…」第 4 条「C 使用 DSH 原生机制安装、更新、卸载 B 侧 Plugin」 |
| ARCH-D-14 | 图 5 | ● | 完整六步链 `s1`→`s2`→`s3`→`s4`→`s5`→`s6`：Pack 安装 A+C → VS Code 安装 → 每窗口 DSH_HOME/Profile → 分别安装两个 Plugin → 启动受控实例 → 建立 Local Bridge 并显示真实 DSH Chat |
| ARCH-D-14 | 图 6 | ○ | `extension_pack`（只组合 A + C）与 `plugins`（B 侧分别安装）并列；`release/` 节点「发行组合与原生安装产物记录」 |
| ARCH-D-15 | 图 1 | ○ | 卡片「三个职责层…」第 3 条「C 是…不是独立 Manager 产品」；卡片「Extension Pack 只做组合安装」第 4 条「Pack 不是跨生态安装器」 |
| ARCH-D-15 | 图 4 | ○ | 卡片「C 是单个 VS Code Extension，不是独立 Manager 产品」第 1、2 条（Local Bridge 不是独立服务、不是消息总线） |
| ARCH-D-16 | 图 1 | ● | 边界「外部 DSH（不受 C 管理）」包 `ext_dsh`，`ext_dsh` tag「C 不发现 / 不连接 / 不接管 / 不修改 / 不停止」且 0 连线；`host` tag「每窗口独立 DSH_HOME / Profile」；卡片「受控实例与外部实例（ARCH-D-16）」 |
| ARCH-D-16 | 图 4 | ○ | 卡片「受控实例原则（ARCH-D-16）」第 1～3 条；图 4 不画外部 DSH 节点，以卡片表达 |
| ARCH-D-16 | 图 5 | ● | 边界「外部 DSH（不受 C 管理）」包 `ext_dsh` 且 0 连线；`s3` sublabel「每个 VS Code 窗口独立，不与其他窗口共享」；窗口 2 独立边界；卡片「受控实例与外部实例的边界（ARCH-D-16）」 |

## 4. 与上一版编号的差异（避免误读）

上一版矩阵标题写作 `ARCH-D-01～16`，其中 `ARCH-D-16` 由任务提示词明确命名，`ARCH-D-01～15` 是按提示词**自拟推导**的编号（并非正式 ADR 表），与正式 16 项编号并不一一对应。本轮已按 2026-12-11 正式编号表整表重建，因此**不是编号机械替换**：单元格结论均按正式 ADR 语义重新核对。另需说明：`REVIEW-2.md` §8 记录的“D-10 / D-11 图 6 由 ○ 改为 —、D-13 / D-15 图 6 由 ● 改为 ○”只针对旧版矩阵，本轮整表重建后分类已重新判定，**REVIEW-2 §8 的分类补记不再适用于本表**。语义对应关系（近似，仅供追溯）：

| 旧编号（推理版，已废止） | 现在对应 |
|---|---|
| 旧 01 A 三个独立 Extension | `ARCH-D-01` / `ARCH-D-02` |
| 旧 02 A 不依赖 DSH / C | `ARCH-D-02` / `ARCH-D-07` |
| 旧 03 Skill Python 公开接口 | `ARCH-D-02` |
| 旧 04 B 只有两个 Plugin | `ARCH-D-03` |
| 旧 05 ca-mode 内容 | `ARCH-D-04` |
| 旧 06 dsh-theme | `ARCH-D-05` |
| 旧 07 Plugin 独立安装 | `ARCH-D-03` |
| 旧 08 不建 Companion / Bundle | `ARCH-D-09`（并见 `ARCH-D-03`） |
| 旧 09 C 独立 Extension | `ARCH-D-06` |
| 旧 10 C 受控实例 | `ARCH-D-14` / `ARCH-D-16` |
| 旧 11 C 的 Chat UI 与 Bridge | `ARCH-D-06` / `ARCH-D-10` |
| 旧 12 Extension Pack | `ARCH-D-08` |
| 旧 13 A / B / C 独立安装 | `ARCH-D-01` |
| 旧 14 四类跨宿主交互 | `ARCH-D-11` |
| 旧 15 不合并 / 契约 / 校验 | `ARCH-D-10` / `ARCH-D-13` |
| 旧 16 受控实例原则 | `ARCH-D-16` |

## 5. 一致性抽检（逐图语义，2026-12-11 第二轮整改后）

| 图 | 抽检结论 |
|---|---|
| 图 1 | 普通 Chat 双向链路为 `c`（DSH Chat UI / Local Bridge）↔ `host`（受控 DSH Web Host · DSH 原生 Chat / Session / Agent）；`ca_mode` / `dsh_theme` 是两个并列的 B 侧 Plugin，不在普通 Chat 主路径上；Pack 虚线只连 A 与 C；外部 DSH 边界 0 连线 |
| 图 2 | 只有三个 A Extension + VS Code 原生 API / Theme Contribution + 本地文件；`py-to-pe` 方向正确；无 DSH / C 节点 |
| 图 3 | 只有 `ca-mode` / `dsh-theme` 两个 Plugin 边界 + DSH Host 原生能力；Host Half 与 Client Half 同属 `ca-mode`；无 Bundle / Companion |
| 图 4 | Chat 双向：DSH Chat UI ↔ Local Bridge ↔ 受控 DSH Web Host；Workspace 上下文与 Theme / Font 偏好均为 VS Code → C → DSH；文件打开请求为 ca-mode Host Half → Editor Bridge → VS Code Editor API；`ca-mode Host Half` 只承担 Studio 集成接口，不在 Chat 链路上 |
| 图 5 | 六步安装链单向（阶段 1 上排 1→2→3，阶段 2 下排 4→5→6）；Pack 不安装 B；C 分别安装 `ca-mode` / `dsh-theme`；窗口 2 独立；外部 DSH 无连线 |
| 图 6 | `extensions/` 含 A 三扩展 + C + pack；`dsh/plugins/` 只有 `ca-mode`（host / client / agent）与 `dsh-theme`；`packages/` 克制；无 dsh-studio / companion / bundle |

> 已知措辞张力（P2，本轮未改图 3）：图 3 既有边界「DSH Host（DSH 原生能力 · 由用户自己的 DSH 实例提供）」指“插件所运行的 DSH 实例”，在本轮术语中应理解为“受控实例或用户自建实例”。为避免扩大本轮改动范围，图 3 源文件与导出物保持不变，待 Owner 决定是否在下一轮统一措辞。

## 6. NOT_VERIFIED / NOT_RUN

- **Notion 原表**：本轮按 2026-12-11 正式 ADR 编号表核验，**未访问 Notion**，也不需要访问；不再声明“编号待 Notion 核验”。
- **Notion 历史 Finding**：本图集不关闭、不修改任何历史 Finding。
- **DSH Plugin 安装 / 卸载的具体 API 形态**：正式 ADR 只确认“使用 DSH 原生机制”，图集不虚构具体命令或接口。
- **Package Explorer 公开扩展接口的具体签名**：只确认“提供公开扩展接口”，不虚构接口字段。
- **DSH Chat UI 的物理承载细节**（VS Code webview 内嵌 vs DSH 侧页面）：图 4 按 C 职责「提供真实 DSH Chat UI」画为 C 内嵌视图，物理实现细节待设计细化。
- **ARCH-D-13 最终 Extension ID**：正式 ADR 明确“待工程设计确定”，图集不写死 Extension ID。
- **图面自动门禁 ≠ 人工架构签收**：六图的 Archify 门禁与浏览器回执见 README §7 与 `evidence/`；本轮人工复核结论见 `REVIEW-3.md` / `REVIEW-4.md`。

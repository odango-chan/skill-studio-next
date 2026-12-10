# 既有能力盘点：skill-studio-demo → DSH Skill Studio

> 版本：0.1.1 · 状态：DRAFT（审计基线）· 日期：2026-12-09  
> 本文只记录已核验的历史实现与当前 POC，不把设计稿、旧分支或旧 Head 的 PASS 计作当前产品验收。

## 1. 审计快照

| 对象 | 固定基线 | 本次用途 |
|---|---|---|
| 新仓 odango-chan/dsh-skill-studio | main @ f39f2b749abb28eeb6fb70ff905efec720f8e1ca | 当前产品代码、POC、文档和部署状态 |
| 旧仓 odango-chan/ca-skill-studio-demo | main @ 9505e9f9bc4359be4438f2c5c39c49f93f9f785a | 历史功能实现、测试和已合并 PR 的只读来源 |
| DSH | 0.2.2-rc.5 · 9c2670d3bce5275e0d1610272958121af87787bb | 当前 CA Author / Workspace POC 实际使用的上游版本 |
| CA Runtime Next | main @ c006e773e8105eb608685bee65b8e94b13cc0992 | 当前 Python-native Runtime 目标；Studio 不拥有其执行语义 |

**新仓当前事实：**

- PR [#2](https://github.com/odango-chan/dsh-skill-studio/pull/2) 设计基线已合入；README 中原先的 OPEN / Draft 状态已过期。
- PR [#4](https://github.com/odango-chan/dsh-skill-studio/pull/4) 合入 DSH Host / Client / Bundle 和 CA Agent Preset。
- PR [#5](https://github.com/odango-chan/dsh-skill-studio/pull/5) 合入 DSH Workspace Skill 发现与只读浏览。
- PR #5 最终 PR Head 89fb9b7fd882c9dad477232d7955e039896794f7 的工作流 [#47063200785](https://github.com/odango-chan/dsh-skill-studio/actions/runs/47063200785) 成功。
- 合入后的 main f39f2b749abb28eeb6fb70ff905efec720f8e1ca 经手动工作流 [#47064108788](https://github.com/odango-chan/dsh-skill-studio/actions/runs/47064108788) 成功完成 Preview、Pages Artifact 和 Deploy。该部署是静态 DSH Web Worker 预览，不是 Hosted DSH Web 服务。
- Issue [#3](https://github.com/odango-chan/dsh-skill-studio/issues/3) 仍 OPEN。只读浏览和插件 POC 不等于完整 Workspace 编辑、保存、Agent 改写同步或 Runtime 集成验收。

**旧仓状态说明：** 旧仓 docs/WORK.md / TRACEABILITY.md 的最后快照为 2026-11-26；旧仓 main 后续仍合入了 11 月 30 日至 12 月 1 日的 PR。本文以当前 main 文件、合并记录和可定位的测试/部署证据为准，不将 11 月 26 日快照当成 12 月 3 日的最新状态。旧仓当前仍有 #307、#309 等开放工作；这不改变本文对已合入功能的历史归属。

## 2. 状态口径

| 状态 | 含义 |
|---|---|
| OLD_MAIN_IMPLEMENTED | 已进入旧 Demo 当前 main；只证明旧产品实现，不代表新仓已有 |
| OLD_MAIN_RETIRED | 旧 Demo 曾实现，但当前旧仓产品已退役或不再作为操作入口 |
| DSH_POC_VERIFIED | 新仓 POC 在指定 DSH 版本和 Head 上有可复核测试证据 |
| DSH_POC_PARTIAL | 新仓已有部分实现，但完整用户工作流/产品验收未完成 |
| DESIGN_ONLY | 有需求、设计或 SR，不代表代码实现 |
| NOT_IMPLEMENTED | 当前新仓没有该能力的实现证据 |
| REUSE_DSH | 由 DSH 原生能力提供，Studio 不应重复建设 |

## 3. 功能逐项盘点

| 功能 | 旧 skill-studio-demo | 当前 dsh-skill-studio | 重组结论 |
|---|---|---|---|
| DSH 插件集成 | 旧仓基于 Theia / VS Code-compatible Extension，不是 DSH 插件 | 0.2.2-rc.5 Host / Client / Bundle 已合入；独立 DSH Web Profile 的安装、启用、卸载及 Host dispose 有 native smoke | **直接继承新仓 POC**；DSH Plugin 生命周期、Slot 和 Profile 由 DSH 管理 |
| CA Mode | 旧仓有独立 AI Authoring 与原生 Chat，但不是当前 CA Preset | Bundle 已注册 CA 模式 Agent Preset，并携带 ca-skill-author | **直接继承**；产品仍叫 SKILL Studio，CA Mode 是 Agent Preset，不是第二个 Studio 面板 |
| Workspace Skill 发现 | 旧仓有 Package / Workspace 模型和 Skill 列表 | 通过 workspaceFiles.list 递归发现 SKILL.md，包含隐藏目录、.gitignore 忽略目录和大小写变体 | **直接继承 POC**；继续以 DSH Session 的 Workspace 为真实来源 |
| Skill 文件浏览 | 旧仓支持多文件浏览和文件切换 | 展示选中 Skill 的关联文件，并用分页 workspaceFiles.read 读取文本 | **适配重组**；保留完整文件树，不局限于 SKILL.md |
| Workspace / Package 资源视图 | 旧仓 Package Explorer 有 Skills、Dependencies、Build Artifacts 等语义视图 | DSH POC 另有 Session Workspace 目录树和 Skills 列表 | **明确拆分**：旧 Package Explorer 语义视图重建为独立 TypeScript VS Code Extension（Package Explorer）；DSH Workspace 文件树继续归 DSH Client。Package Explorer 不再依赖 DSH Bridge，直接使用 VS Code Workspace API 与 Project 级 [Dependency 契约](../architecture/dependency-contract.md)；两者不是同一插件、同一棵树 |
| Source Editor | 旧仓 Theia 原生 Source Editor，支持编辑、保存、Undo/Redo、诊断和文件切换 | 当前 POC 的 Source 区域是只读文本预览，不是编辑器 | **保留并重做接入**；这是首个完整可用版本的核心缺口 |
| Source / Preview 双栏 | 旧仓完成固定 Source + 右侧 Preview Host；单一 Main Editor Group，Source 为真源 | 当前 POC 是 Explorer + Source 浏览布局，尚无完整编辑器与 Preview Host | **保留产品原则**；主编辑区固定为左 Source、右 Preview；Workspace Explorer 和 Agent Chat 各自使用 DSH 原生侧栏，不增加第三个 Studio 编辑栏 |
| Markdown 预览 | 旧仓保留原生 Markdown Source 支持，并将 Preview 收敛到右侧 Host | 新仓尚未实现 | **保留**；优先复用 DSH / 编辑器原生 Markdown 能力，安全边界沿用旧仓经验 |
| YAML / Python / Markdown 高亮 | 旧仓有 TextMate grammar、Python/YAML/Markdown 语法支持，以及 CA-SL semantic tokens | DSH 有自己的 Shiki / grammar 高亮体系（[highlight.ts](https://github.com/deepseek-ai/deepseek-harness/blob/main/packages/client/ui-primitives/src/markdown/highlight.ts)）；新仓 POC 未建立编辑器语言集成 | **复用 DSH**；不搬运旧仓 CA-SL v1alpha5 语义高亮实现 |
| LSP / 语言服务 | 旧仓有 TypeScript Language Core、Browser Worker、CA-SL YAML completion / hover / navigation / diagnostics / semantic tokens | DSH 提供 @deepseek-ai/dsh-lsp、@deepseek-ai/dsh-lsp-stdio、@deepseek-ai/dsh-tool-lsp；Agent 导航工具含 goToDefinition / findReferences / goToImplementation / hover，但这不是 Editor LSP；新仓尚无 Python Editor LSP 验收 | **适配重做**；选用 Python Editor Language Server，不把 DSH Agent LSP 或旧 YAML LSP 当作 Python Editor LSP |
| Package / Dependency 管理 | 旧仓实现 Skills、Plugin-managed Dependencies、锁定快照、Schema IntelliSense 和 Build Artifacts | DSH 新仓 POC 只有 Session Workspace Skill 发现/浏览；Package Explorer / Skill Python 为 A 产品线本轮设计 | **明确拆分**：按 [dependency-contract.md](../architecture/dependency-contract.md) 恢复旧契约的真实能力——声明 + Lock + 不可变 Snapshot + Digest + 显式 Add / Refresh / Update Lock / Remove；Package Explorer 只读，Skill Python 首期承载 Importer 与 Dependency Service；不复制退役 CA-SL Compiler lock；**无独立 cache、无自动 GC、无原子 Lock、无生成 Python** |
| Procedure Designer | 旧仓曾有 React Flow + ELK 的 D1–D4 Procedure / Node / Route / Phase 编辑能力；当前 main 已退役其图形修改 UI，现有 Preview 是只读 Source 投影 | 新仓没有旧 YAML 图编辑器 | **明确不继承**；Python 普通控制流不能被旧 YAML DAG 画布替代 |
| Execution Explorer | 旧仓静态 Procedure 图不是 Runtime Trace | 新仓 SR-004 设计为基于 Runtime 实际记录的只读视图，尚无实现 | **后续规划**；只消费真实 Node lifecycle / Verdict / Outcome / Receipt / Evidence，不推断未观测分支 |
| Compiler Check / Build / Inspect | 旧仓集成 CA Skill Compiler v2.0.2，并有 CA-SL 检查、构建和依赖检查；v2.1.0 相关工作曾分阶段推进 | 新仓明确不自建 Skill Compiler | **明确不继承**；使用 Python LSP、ruff、pytest 和真实 Runtime 结果，分层展示 |
| Diagnostics / Test Explorer | 旧仓有 LSP、Package Audit、Compiler Diagnostics、Problems 和离线诊断回归测试 | 新仓尚无 Python 诊断、pytest 或 Runtime 结果集成 | **适配重做**；复用标准工具链，不把静态诊断当成业务执行 PASS |
| AI Chat | 旧仓已接入 Theia 原生 Chat Sidebar；PR #302 删除 AI Workbench / Console 模式切换，PR #304 删除重复顶部 Chat 入口 | 新仓使用 DSH 原生 Agent Preset / Session | **直接复用 DSH**；不重做聊天窗、不增加模式切换或重复 Chat 按钮 |
| AI Authoring | 旧仓 F1–F4 已实现：独立 Authoring Tab、Plan / Flow Changes、图对比、YAML Diff、Host Change Set、Apply gate、proposal history / refine | 新仓以 DSH CA Preset + ca-skill-author + 原生文件/终端/权限工具作为方向；未验证真实模型驱动的多文件改写闭环 | **适配重组**；继承“理解—规划—修改—验证—报告”的作者流程，不迁移自有 Agent Loop、Change Set、Diff Patch Engine 或第二套 History |
| Skill 创建与模板 | 旧仓有 Welcome / Example 加载、示例替换与原子回滚 | 新仓有两个 CA Author 示例 Skill 和 DSH preview-tour fixture；尚非正式模板体系 | **后续 / 延期（DEFERRED）**：模板 / 示例导入导出不在 Gate 1–4，由后续 SR 设计；以当前 CA Skill 格式提供最小模板的要求保留为后续设计输入 |
| ZIP / 目录导入导出 | 旧仓实现目录选择、Package ZIP 导出、Interface ZIP 导入等能力 | DSH Client 未实现；A 产品线本轮设计不含 ZIP | **后续 / 延期（DEFERRED）**：ZIP / 模板 / 示例导入导出不在 Gate 1–4，由后续 SR 设计；Package Explorer 只读，Skill Python 本轮不承载该能力 |
| 文件历史 / Diff / Undo | 旧仓有原生编辑器 Undo/Redo、AI proposal history、Source Diff/Apply；其中部分只属于旧 CA-SL AI Authoring | 新仓依赖 DSH 原生 Session / 文件工具反馈，尚未实现完整编辑缓冲区历史 | **分层保留**；编辑器 Undo/Redo 复用原生；不重建自有 Agent Diff/Change Set/History |
| 文件安全与冲突 | 旧仓 Source Patch 有精确 span、revision、原子失败、保留注释/顺序/未知字段等保护 | 新仓 POC 已有 Workspace 相对路径校验、跨 Skill 读取限制、分页版本一致性和错误传播；写入/dirty-buffer 冲突尚未实现 | **继承安全原则**；用 DSH 权限 + Workspace root 校验 + 文件版本/缓冲区冲突保护，不复制 YAML Patch Engine |
| Workspace 持久化 | 旧仓浏览器 OPFS / IndexedDB 有持久化实现，但同 Profile 跨构建升级和 EIO 恢复仍有开放验收 | 新仓使用 DSH 原生 Session Workspace 读取；重启恢复、编辑保存、备份/恢复未验收 | **适配重做**；以 DSH 服务端 Workspace / 持久化卷为完整在线产品目标，不能把浏览器缓存当服务器备份 |
| 在线部署 | 旧仓 GitHub Pages 是 Theia browser-only，不能执行 Skill Python 或提供生产 Agent / Runtime | 新仓 Pages 的 DSH Web Worker 静态预览已由 Run #47064108788 部署；完整 Hosted DSH Web 尚无服务器/持久化卷 | **保留两种部署目标的边界**；Pages 仅静态演示；完整在线版仍是 Hosted DSH Web |
| 示例业务内容 | 旧仓当前默认 Example 是 OpenAMSM Scheme C Create / Modify / Release 三个 MAS CA-SL v1alpha5 Skills；样例是静态源码快照，不代表真实 5GC E2E 验收 | 新仓 POC 示例是 ca-author-echo / ca-author-transfer，用于浏览验收 | **不直接搬旧样例**；最终示例跟随当前 Skill Next / Runtime 规范，不把旧 CA-SL YAML 示例伪装成 Python-native Skill |

## 4. 旧仓关键实现证据

**边界澄清：** 本盘点同时记录 DSH Client 的历史迁移和独立 Package Explorer 的历史产品能力。旧仓 Package Explorer 不等于 DSH Client 的 Workspace Explorer；新实现拆成两个 VS Code Extensions：Package Explorer 是独立只读基础 UI/API，Skill Python 负责首期 Importer、Dependency Service、Python 语言服务与只读 Preview（不承担 AI 作者/Procedure 生成）。Procedure 由用户直接编辑工作区，或未来由 B 产品线的 DSH Chat 的 CA 模式生成/修改，**不由这两个 Extension 生成**；Schema → Python 生成（含 `generated/python/`、Capability/Callable 自动绑定）**DEFERRED**；两个 Extension 均无 DSH 运行时依赖。

以下 PR 只证明对应旧仓功能曾进入旧仓 main；是否继续暴露为旧产品入口，以旧仓当前 main 为准。

| 主题 | 代表性合并 PR |
|---|---|
| Theia 固定 Source / Preview、原生 Markdown | [#181](https://github.com/odango-chan/ca-skill-studio-demo/pull/181)、[#222](https://github.com/odango-chan/ca-skill-studio-demo/pull/222)、[#231](https://github.com/odango-chan/ca-skill-studio-demo/pull/231)、[#293](https://github.com/odango-chan/ca-skill-studio-demo/pull/293) |
| 语言服务、诊断和 semantic tokens | [#223](https://github.com/odango-chan/ca-skill-studio-demo/pull/223)、[#227](https://github.com/odango-chan/ca-skill-studio-demo/pull/227)、[#236](https://github.com/odango-chan/ca-skill-studio-demo/pull/236)、[#252](https://github.com/odango-chan/ca-skill-studio-demo/pull/252) |
| Procedure Designer 历史实现及后续退役 | [#197](https://github.com/odango-chan/ca-skill-studio-demo/pull/197)、[#186](https://github.com/odango-chan/ca-skill-studio-demo/pull/186) |
| AI Authoring F1–F4、Patch Engine 与 History | [#207](https://github.com/odango-chan/ca-skill-studio-demo/pull/207)、[#208](https://github.com/odango-chan/ca-skill-studio-demo/pull/208)、[#254](https://github.com/odango-chan/ca-skill-studio-demo/pull/254)、[#258](https://github.com/odango-chan/ca-skill-studio-demo/pull/258)、[#259](https://github.com/odango-chan/ca-skill-studio-demo/pull/259)、[#260](https://github.com/odango-chan/ca-skill-studio-demo/pull/260) |
| 原生 Chat、删除模式切换和重复入口 | [#266](https://github.com/odango-chan/ca-skill-studio-demo/pull/266)、[#302](https://github.com/odango-chan/ca-skill-studio-demo/pull/302)、[#304](https://github.com/odango-chan/ca-skill-studio-demo/pull/304)、[#306](https://github.com/odango-chan/ca-skill-studio-demo/pull/306) |
| Package / Dependency / ZIP / Examples | [#267](https://github.com/odango-chan/ca-skill-studio-demo/pull/267)、[#270](https://github.com/odango-chan/ca-skill-studio-demo/pull/270)、[#277](https://github.com/odango-chan/ca-skill-studio-demo/pull/277)、[#294](https://github.com/odango-chan/ca-skill-studio-demo/pull/294) |

## 5. 新仓 POC 已证实与未证实的边界

**已有可复核证据：**

- DSH 外部 Bundle 可通过 Plugins → Add plugin 安装并启用；卸载后 Client 入口消失、Host dispose 被观察到。
- CA 模式出现在 DSH 原生 Agent Preset 列表；不是第二个 Studio Panel。
- 当前 Session 的 Workspace 可以递归发现 Skill；读取 SKILL.md、procedure.py 和资源文本。
- 目录遍历、路径穿越拒绝、跨 Skill 读取隔离、分页读取、文件版本变化和错误传播有测试覆盖。
- PR #5 最终 Head 的 Preview workflow 成功；main 的 Pages Artifact 与 Deploy Job 随后成功。

**尚未证明：**

- 完整可编辑 Source Editor、保存、重命名、删除和原生 Undo/Redo。
- Agent 写入与编辑器 dirty buffer 的同步、冲突恢复和版本保护。
- 真实模型调用下的 CA Mode 多文件创作、优化和完整验证闭环。
- Python Editor LSP、ruff、pytest 和真实 CA Runtime 集成。
- Skill 目录/ZIP 导入导出、正式模板和示例管理。
- Hosted DSH Web、服务端 Workspace 持久化、备份、重启恢复与升级回滚。
- Execution Explorer 的真实 Runtime Trace 数据。

## 6. 需要纠正的过期说明

本次审计发现新仓若干说明落后于已合入实现：

1. 根 README 仍把 PR #2 写成 OPEN / Draft，并声称插件代码未实现；应以 PR #4、#5 和当前 main 为准。
2. 部分架构 / SR 文档仍固定 DSH 0.2.3-alpha.3；当前 POC workflow 实际固定 DSH 0.2.2-rc.5。
3. 部分文档仍将旧 ca-runtime-next SHA 和“Runtime/CLI 尚未实现”作为整体状态；当前 Runtime 仓已有可测试的 Python Runtime prototype，但仍没有 CLI、Resolver 和生产 Host/Provider 集成。
4. Pages POC 说明仍停留在“可手动部署”；main 的 Run #47064108788 已实际完成 Deploy。
5. 旧仓 WORK / TRACEABILITY 快照晚于当前 main；不能据此断言旧仓 12 月 1 日后的 PR 未合入。

这些修订只更新事实基线，不将 POC 升格为完整 SR 验收。

## 7. 修订记录

| 日期 | 版本 | 修订者 | 修改 | 原因 |
|---|---|---|---|---|
| 2026-12-03 | 0.1.0 | GPT-6.2 | 建立旧仓能力、当前新仓 POC、证据和重组处理的逐项盘点 | 避免遗漏已实现功能或把历史提案当成当前实现 |
| 2026-12-09 | 0.1.1 | DeepSeek Harness | 修正 Package/Dependency 取证行（删除旧缓存层的错误承诺，改为 dependency-contract.md 恢复的准确能力）；ZIP 行标 DEFERRED；确认 Package Explorer 不再依赖 DSH Bridge；补充 Procedure 与 Schema→Python 边界 | PR #24 第二轮评审 R01/R07/R08 |

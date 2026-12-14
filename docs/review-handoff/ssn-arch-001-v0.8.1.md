<!-- 临时评审快照；非权威版本。详见下方来源。 -->
> **临时评审快照（2026-12-14）**：由 Google Docs 原生文档 v0.8.1（In Review）单向导出，供 DSH 在 Git 仓审阅。原生 Google Docs 是权威来源；本快照中的修改不自动回写 Google Docs。
> **来源**：[SSN-ARCH-001｜总体架构设计](https://docs.google.com/document/d/1KrpHWAkR_331BMFlmlP1VfRKGGyuyaRS-hc02DrjVPo/edit)；修订和测试状态均以原始文档为准（未执行的 POC/TC 仍为 `NOT_RUN`）。

**SKILL Studio Next**

**总体架构设计**

SSN-ARCH-001   ·   v0.8.1   ·   In Review

4+1 架构视图、跨宿主集成与工程基线

**文档控制**

| 字段 | 内容 | 字段 | 内容 |
| :---- | :---- | :---- | :---- |
| **文档 ID** | **SSN-ARCH-001** | **文档类型** | **架构设计（ARCH）** |
| **状态** | **In Review** | **版本** | **v0.8.1** |
| **负责人** | **待确认** | **编制来源** | **Owner 决策 / GPT 整理** |
| **评审者** | **详见项目评审台账** | **创建日期** | **2026-12-10** |
| **最近整理** | **2026-12-14** | **关联台账** | **项目文档与评审台账** |

**修订记录**

| 版本 | 修订日期 | 修改人 / 来源 | 修订类型 / 状态 | 修订摘要 |
| :---- | :---- | :---- | :---- | :---- |
| 0.8.1 | 2026-12-14 | ChatGPT｜V08 首批评审整改（第二批待收） | Minor / In Review | 处理 V08-001～022：收敛 4+1 视图治理文字、合并 Q-01～Q-10 验证表、补双向消息/实例目录示例，精简重复及英文标签。PDF 核验发现图内编号与正文不一致，重渲染与 POC 待完成。 |
| 0.8 | 2026-12-14 | ChatGPT｜4+1 架构重构（待独立评审） | Major / In Review | 按 4+1 重组逻辑、开发、进程、物理与场景视图；集中职责和运行链路、精简重复使用形态、合并 Q/TC 验证归属；保留六张图、16 条 ADR 和现有验收资产。图稿视觉与 POC 仍待验证。 |
| 0.7 | 2026-12-14 | ChatGPT｜整改者复核（待 Gemini 独立确认） | Minor / In Review | 根据 READABILITY-01 复核整理文风及重复段落：缩短阅读导览，收拢 FD-C-02 历史归并说明与工程交接文本，调整跨宿主说明和失败处理，保留六张架构图、全部 ADR、核心约束和验收矩阵。88 项具体处理状态见评审台账，需 Gemini 再次核查。 |
| 0.6 | 2026-12-11 | GPT-6.2 / Owner 已确认决策（2026-12-11） | Major / Superseded | 整合 A / B / C 产品边界、Pack \+ C 完整安装路径、C 受控 DSH 实例隔离；将 FD 功能设计与 ADR 架构决策纳入唯一总体架构文档；重写接口边界、用户旅程、验收矩阵与 Q / R 追踪。 |
| 0.5 | 2026-12-11 | 架构评审整改 / GPT-6.2 | Minor / Superseded | 修复验收矩阵与编号；嵌入六张正式架构图；将 Companion 验收改为能力级；补齐待核验事项映射、可观察性验收及结构样式；明确 CA Mode 资源属于 DSH Bundle 内部。 |
| 0.4 | 2026-12-11 | 文档迁移整理 / GPT-6.2 | Migration / Superseded | 历史迁移整理阶段将功能树、FD、SR 的维护入口统一到项目文档目录；旧仓库固定快照作为来源证据保留。 |
| 0.3 | 2026-12-11 | 架构评审整改 / GPT-6.2 | Minor / Superseded | 纳入六张正式架构图及待核验事项；更新图稿来源索引。 |
| 0.2 | 2026-12-10 | 架构评审整改 / GPT-6.2 | Minor / Superseded | 补齐功能架构、IR/FD/SR 追踪、系统上下文、扩展点、部署运行和集成体验；修正文档结构与样式。 |
| 0.1 | 2026-12-10 | 项目讨论记录 / GPT-6.2 | Initial / Superseded | 初始草案：汇总产品架构、目录组织与工程技术方案。 |

**缩略语列表**

| 缩略语 / 标记 | 英文全称 / 来源 | 本文含义与使用边界 |
| :---- | :---- | :---- |
| A / B / C | 产品职责分层 | A：VS Code Extensions；B：DSH Cordis Plugins；C：DSH for VS Code 集成 Extension。 |
| ARCH | Architecture | 总体架构设计；编号如 SSN-ARCH-001。 |
| ADR | Architecture Decision Record | 架构决策记录；记录取舍、理由、替代方案及影响。 |
| FD | Functional Design | 功能详细设计；描述具体行为、交互及边界。 |
| IR | 项目需求追踪标识 | 上游需求来源；本文不预设其与 ARCH / FD / SR 的单向层级。 |
| SR | System Requirement | 可验证的系统需求或系统要求。 |
| AR | 项目实施需求标识 | 实施粒度与原子映射尚待需求治理确认。 |
| REV | Review | 一次评审及其基线、结论、问题闭环记录。 |
| API | Application Programming Interface | 应用程序编程接口；优先使用宿主原生 API。 |
| SDK | Software Development Kit | 软件开发工具包；具体版本需在工程阶段核验。 |
| CLI | Command-Line Interface | 命令行界面；可用于构建、验证及工具调用。 |
| UI | User Interface | 用户界面；包含 Studio UI、DSH Chat UI 等。 |
| URI | Uniform Resource Identifier | 统一资源标识符；用于 Workspace、文件等上下文定位。 |
| POC | Proof of Concept | 概念验证；用于确认未知接口、插件与宿主能力。 |
| CI | Continuous Integration | 持续集成；不能替代真实宿主运行验证。 |
| PR | Pull Request | GitHub 代码/图稿变更及其审查入口。 |
| DFX | Design for X | 非功能与质量属性设计；生产级体系非本 Demo 的目标。 |
| JSON | JavaScript Object Notation | 配置或可编辑架构图稿的数据格式。 |
| SVG | Scalable Vector Graphics | 可缩放矢量图格式；架构图交付格式之一。 |
| PNG | Portable Network Graphics | 位图图片格式；用于文档嵌入与视觉复核。 |
| HTML | HyperText Markup Language | 网页标记语言；用于交互图稿或预览材料。 |
| DSH | DSH 产品 / 宿主名称 | 承载 Agent、Session、Tools、Permission 与 Cordis Plugin 的运行环境。 |

# 摘要

SKILL Studio Next 将 VS Code 的本地工程编辑与 DSH 的 AI 辅助创作结合起来。A 提供独立的 VS Code 编辑工具，B 提供 DSH 作者工作台及主题，C 提供 VS Code 内的 DSH Chat 与跨宿主联动。

完整集成由 Extension Pack 安装 A+C，C 在专属 DSH 实例中加载两个 B 插件。当前架构以本版 ADR 为准；旧 F00～F09 用于查证历史行为。

本文按 4+1 视图组织：第 3 章介绍组件、源码、运行链路和部署；第 5 章用用户场景检查设计。关键接口和验证要求见第 4、6、7 章。

## 阅读导览

* 了解总体设计：先看第 3.1.2 节的图 1，再看第 3.1.3 节的组件职责。  
* 准备实现：第 3.2 节给出代码结构，第 3.3 节解释运行链路，第 3.4 节说明安装与实例生命周期，接口契约见第 4 章。  
* 评审与验收：第 5 章是场景视图，第 6 章列出可验证条件，第 7 章保存 ADR、风险和待核问题；术语见附录 A。

# 1 项目背景与目标

## 1.1 项目背景

编写 SKILL 时，开发者既要浏览和编辑本地文件，也希望让 Agent 辅助完成创作。VS Code 负责文件与编辑器能力；DSH 负责 Agent、会话和插件运行。只有需要在 VS Code 里直接使用 DSH Chat 与文件联动时，才安装集成扩展 C。

Next 将工具编辑（A）、DSH 作者工作台（B）和 VS Code 集成（C）拆分交付。此前 Demo 验证过部分协作路径，本版进一步规定由 C 管理自己的 DSH 实例；相应运行与隔离要求见第 3.4.1 节。

旧仓已验证的真实 DSH Chat、受控实例启动、Local Bridge、认证转发和主题同步等行为可作为重写依据；旧 JavaScript 代码结构不作为 Next 的实现基线。

## 1.2 设计目标与成功标准

| 目标 | 可观察结果 |
| :---- | :---- |
| A 独立使用 | A 侧所需 Extension 可单独安装；没有 DSH 时仍可浏览 Package、编辑 SKILL 和使用 VS Code Theme。 |
| B 独立使用 | 在 DSH 中分别安装 ca-mode 或 dsh-theme；不要求 VS Code 存在。 |
| C 独立使用 | 只安装 DSH for VS Code，也能启动自己的 DSH 实例并显示真实 DSH Chat；不要求 A 侧其他 Extension。 |
| 完整 VS Code 侧安装 | Extension Pack 安装 A 侧所需 Extensions 与 C；C 再在自己的 DSH 受控实例中安装 B 侧 Plugin。 |
| 独立生命周期 | A 的 Extension、C、B 的两个 Cordis Plugin 分别安装、升级、启用和卸载；组合安装不形成运行时依赖。 |
| 跨宿主协作 | Workspace 与主题 / 字体偏好由 VS Code 流向 DSH；文件打开请求由 DSH 流向 VS Code 中央编辑器。 |
| 可控运行 | 每个 VS Code 窗口只管理自己创建的 DSH 实例及隔离 DSH\_HOME / Profile；不发现、接管或连接外部 DSH。 |
| 可验证 | 安装结果、进程状态、插件状态、Bridge、Workspace、Theme 和 Editor 请求均有明确状态与失败原因。 |

## 1.3 范围与非目标

本文确认系统组成、跨宿主交互和运行约束。纳入与排除范围如下：

### 纳入与排除边界

| 类别 | 本版纳入 | 明确排除 | 原因 |
| :---- | :---- | :---- | :---- |
| 产品与安装 | A / B / C 独立交付、Pack 只组合 A+C | 独立 Manager、独立安装器、第三种插件运行时 | 优先复用 VS Code 与 DSH 原生安装机制，避免重复建设 |
| DSH Plugin | ca-mode 与 dsh-theme 两个独立 Plugin | dsh-studio、独立 Companion Plugin、B 侧强制组合 Bundle | 保持职责与各自生命周期清晰 |
| 实例所有权 | C 为每个 VS Code 窗口创建、管理隔离 DSH 实例 | C 发现、接管、连接、修改或停止外部 DSH Desktop、dsh web 等实例 | 不污染用户已有 DSH 环境 |
| 本地通信 | Local Bridge、必要的 Cookie / Session 与消息校验 | 远程服务、消息总线、独立认证平台、多用户授权 | 只保留 Demo 实际需要的本地边界 |
| 工程实现 | TypeScript 重写，继承旧 Demo 的已验证行为与证据 | 为兼容旧 Demo 保留不合适的 JavaScript 代码结构 | 不承担旧架构兼容成本 |
| 可用性与质量 | 目标演示路径能执行，状态可观察、失败可定位 | 生产级 DFX、复杂监控及额外高可用体系 | Demo First，避免过度治理 |
| 设计与验收 | Workspace Binding、Editor Bridge、主题映射和安装流程的目标契约、验收入口 | 生产级自动化验收体系与尚未实现的运行时能力 | 以第 6 章验收用例核对可交付范围，未实测项保持 NOT\_RUN |

以下细节留待最小验证后确定：DSH SDK 版本、Cordis API、消息字段和主题样式参数（见第 7.3 节）。

# 2 设计范围与核心约束

## 2.1 组件职责总览

| 职责层 | 组件 | 主要责任 | 明确不负责 |
| :---- | :---- | :---- | :---- |
| **A · VS Code Extensions** | Package Explorer | Package / Resource 只读浏览、导航与公开扩展接口 | DSH Workspace、Agent、文件写入 |
| A · VS Code Extensions | Skill Python | SKILL 专用 Python DSL 语言服务、Importer 与 Dependency Service | 通用 Python IDE、Python Runtime、Procedure 执行 |
| A · VS Code Extensions | VS Code Theme | VS Code 侧主题 | DSH Theme Engine |
| **B · DSH Cordis Plugins** | ca-mode | 完整 DSH Studio 作者体验：Studio UI、Source Workbench、Preview、Inspector、Agent Preset、Authoring Skills、Knowledge | VS Code Extension 生命周期、跨宿主安装管理 |
| B · DSH Cordis Plugins | dsh-theme | DSH 侧主题，独立安装和应用 | 依赖 ca-mode 或 VS Code |
| **C · DSH for VS Code** | 独立 VS Code Extension | 真实 DSH Chat UI、受控 DSH 实例生命周期、B 侧 Plugin 安装管理、Local Bridge | A 的 Package Explorer / Skill Python 业务能力、第三种运行时 |

B 的两个 Plugin 可以在独立 DSH 环境中分别安装、启用、升级和卸载。若 DSH 工具链要求内部打包封装，该封装只属于技术安装格式，不形成第三个面向用户的组合发行单元。

术语速览：SKILL Package 是以文件组织的技能资产包；DSH Host 承载 Agent、Session 与 Cordis Plugin。Source Workbench 为源码工作台，Preview 为预览，Inspector 为检查面板，Agent Preset 为 Agent 预设，Authoring Skills 为作者辅助技能；Procedure 指过程或执行步骤。详细定义见附录 A。

## 2.2 独立交付与受控实例所有权

A 与 C 分别作为 VS Code Extension 交付；ca-mode、dsh-theme 分别作为 DSH Cordis Plugin 交付。各单元独立安装与升级，具体职责见第 2.1 节。

B 的两个插件可分别安装、启用、升级和卸载。需要内部封装时仍采用 DSH 原生机制，不改变用户可见的发行单元。

ca-mode 负责 Studio UI、Source Workbench、Preview、Inspector、Agent Preset、Authoring Skills 与 Knowledge。集成所需 Host Half 属于 ca-mode 内部能力。

C 为每个 VS Code 窗口创建独立 DSH\_HOME / Profile，仅管理自己启动的 DSH 进程。用户自行运行的 DSH 与 C 相互隔离，所有权规则见第 3.4.1、4.4 节。

Extension Pack 仅组合安装 A+C；C 通过 DSH 原生插件管理机制将两个 B 插件装入受控实例。安装与升级路径见第 3.4.1、4.2 节。

## 2.3 跨宿主集成能力

C 的 Local Bridge 承载真实 Chat 的请求与回复，同时传递三个方向明确的控制消息：

1. 切换 VS Code 工作区时，C 将 Workspace 上下文发给受控 DSH；用户手动指定 DSH Workspace 后优先尊重该选择。

2. VS Code 主题、字体变化时，C 将可映射的偏好传给 DSH；无法映射的属性保留 DSH 当前设置。

3. 用户在 DSH 作者界面选择文件时，经 C 校验后调用 VS Code Editor API，在中央编辑区打开。

控制消息由 C 的 Local Bridge 与 ca-mode Host Half 协同处理，消息字段与运行时校验见第 4.1 节及 FD-C-01。

两个宿主分别维护主题；Theme / Font Mapping 的属性、覆盖优先级和可验证条件统一由 FD-THEME-01 说明。

## 2.4 工程原则与演示范围

* C 与集成代码采用 TypeScript 重写，保留旧 Demo 验证过的行为与测试证据，不直接沿用旧 JavaScript 组织方式。旧实现取舍见第 6.4 节。  
* Host-native：优先使用 VS Code Extension API 与 DSH Cordis / Agent / Session / Tools / Permission / Plugin 生命周期。  
* 独立产品、可组合安装：A、B、C 各自有明确宿主和生命周期；Pack \+ C 负责一键集成安装，但不制造 A/B/C 的运行时强依赖。  
* Demo First / Local First：只实现本地演示闭环必需能力；不做旧版兼容、多用户远程服务、独立认证平台、消息总线或生产级 DFX。  
* 真实文件为事实来源：Package、SKILL、References、Scripts、Schemas 等以本地项目文件为准，不建立第二套 Package 存储，不合并 VS Code Workspace 与 DSH Workspace / Session。  
* 实现优先使用 VS Code 和 DSH 的原生 API；只有验证表明确有需要时才增加公共模块。  
* 架构假设与测试证据按第 6～7 章关联；旧 Demo 的结果只作为迁移参考。

## 2.5 运行宿主与环境前提

运行宿主包括 VS Code Desktop / Extension Host 与本地 DSH Host / Cordis Plugin Runtime。具体 Node.js、pnpm、VS Code 和 DSH SDK 版本在 Engineering Foundation 阶段核验并锁定，工具链见第 3.4.2 节。

C 维护本窗口的独立 DSH\_HOME / Profile；工作区与会话之间的关联由 Workspace Binding 管理，见第 3.4.1 节和第 5.2 节。

# 3 架构设计（4+1 视图）

本章采用 4+1 架构视图组织。逻辑视图回答系统有哪些组件及各自职责；开发视图回答源码、依赖和测试放在哪里；进程视图回答跨宿主请求如何传递和执行；物理视图回答扩展、插件及受控 DSH 实例如何部署和运行。第 5 章以用户场景校核四个视图。六张图的正文编号按阅读顺序排列。原始图像仍采用 v0.6 源稿，其中图 4、图 5、图 6 的图内序号分别仍为“图 6”“图 4”“图 5”；图内文字及箭头需与原始 SVG 对拍后重新渲染。

## 3.1 逻辑视图｜组件与功能

### 3.1.1 系统上下文与外部交互

| 边界 | 内容 |
| :---- | :---- |
| 用户入口 | 用户可独立安装 A、独立安装 C，或使用 Extension Pack 组合安装 A+C。 |
| VS Code Host | 加载 A 侧 Extensions、C（DSH for VS Code）及可选 Extension Pack。 |
| C 的受控运行区 | C 为当前 VS Code 窗口创建专属 DSH\_HOME / Profile，启动并管理自己的 DSH Web 进程。 |
| DSH Host | 在 C 创建的受控实例中加载 ca-mode、dsh-theme；两者仍是独立 Cordis Plugin。 |
| 本地文件系统 | VS Code 与 DSH 可访问同一项目文件；文件共享不意味着 Workspace / Session 合并。 |
| 外部 DSH | 用户自行启动的 DSH Desktop、dsh web 等不属于 C 的管理范围；C 不发现、不连接、不接管、不停止。 |

### 3.1.2 总体逻辑架构

图 1 给出 A/B/C 的职责关系与安装入口；对应的运行控制流见图 5，部署见图 6。

| 层 | 交付单元 | 运行宿主 | 主要职责 |
| :---- | :---- | :---- | :---- |
| A | Package Explorer、Skill Python、VS Code Theme 等独立 Extensions | VS Code | Package 浏览、SKILL 专用编辑能力和 VS Code 主题。 |
| B | ca-mode、dsh-theme 两个独立 Cordis Plugin | DSH | 完整 DSH Studio 作者体验与 DSH 原生主题。 |
| C | DSH for VS Code Extension | VS Code | 创建和管理自己的 DSH 实例、管理 B 插件、显示真实 DSH Chat、Local Bridge 和跨宿主协作。 |
| 可选安装集合 | **SKILL Studio Extension Pack** | VS Code Marketplace / Extension Host | 只组合安装 A 侧所需 Extensions 与 C，不包含 B 插件。 |

Extension Pack 只负责组合安装 A+C；运行时由 C 管理其启动的 DSH 进程和其中的两个插件。A、B、C 的独立使用不依赖 Pack。

真实 Chat 链路：VS Code 中的 DSH Chat View ↔ C Local Bridge ↔ 受控 DSH Web Host。Agent 与会话仍由 DSH Host 处理。

工作区与主题/字体偏好从 VS Code 传向 DSH；打开文件请求由 DSH 传回 VS Code 中央编辑器。消息细节见第 3.3.1 节。

![图 1｜SKILL Studio Next 总体产品架构](./assets/ssn-arch-001-fig-1.png)

图 1｜SKILL Studio Next 总体产品架构

六张图的来源为 GitHub PR \#2（3f1e9d4）。图稿经过此前交付复核，但仍沿用原图内部编号，当前 v0.8 的图文一致性待重新渲染后确认。

### 3.1.3 组件职责与依赖

### A · VS Code Extensions

* Package Explorer：独立只读浏览 Package / Resource，提供导航与公开扩展接口。  
* Skill Python：SKILL 领域专用 Extension，通过 Package Explorer 的公开接口扩展能力；不是通用 Python IDE，不负责 Python Runtime 或 Procedure 执行。  
* VS Code Theme：独立 VS Code Theme Extension。  
* 其他 A 侧 Extension：按职责独立安装和升级，不因 Extension Pack 而失去独立性。
![图 2｜A · VS Code Extensions](./assets/ssn-arch-001-fig-2.png)

图 2｜A · VS Code Extensions

### B · DSH Cordis Plugins

* ca-mode：B 侧完整业务插件，包含 Studio UI、Source Workbench、Preview、Inspector，以及 Agent Preset、Authoring Skills、Knowledge。Host Half 使用 DSH 原生 Agent、Session、Tools、Permission，并承载可选 VS Code 集成接口。  
* 图 3 中的 Studio UI 是 DSH 作者主界面；旧图使用过 StudioHome、ca-skill-author 等示例名。它们不是已确定的 Next 插件或 SKILL ID；实际命名和加载方式以 ca-mode 详细设计及实现为准。  
* dsh-theme：独立 DSH 主题插件，负责 DSH 侧主题资源与应用。  
* 两个 Plugin 分别构建、安装、升级、启用和卸载；不要求同时安装，不强制版本绑定，不合并为 B 侧组合发行单元。  
* 不创建 dsh-studio 或 Companion Plugin；Companion 是历史设计称谓，不是 v0.6 的独立组件。
![图 3｜B · DSH Cordis Plugins](./assets/ssn-arch-001-fig-3.png)

图 3｜B · DSH Cordis Plugins

### C · DSH for VS Code

* 自己创建并管理每个 VS Code 窗口的 DSH 实例。  
* 使用隔离 DSH\_HOME / Profile，按 DSH 原生机制安装、更新和卸载 ca-mode、dsh-theme。  
* 提供真实 DSH Chat UI 和 Local Bridge。  
* 负责 Workspace 上下文、主题 / 字体偏好及文件打开请求的跨宿主协调。  
* 不依赖 A 侧其他 Extension，也不连接用户自行启动的外部 DSH。

### SKILL Studio Extension Pack

Pack 只声明 A 侧所需 Extensions 与 C 的组合安装关系。它不包含 B 侧 Plugin、不启动 DSH、不运行安装逻辑，也不创建运行时依赖。

### 3.1.4 功能分解与设计来源

本节的功能设计索引按完整用户功能域划分；各组件的实际责任以第 2.1 节和第 3.1.3 节为准。ARCH、IR、FD、SR 允许多对多来源：ARCH 可以主动确定技术边界，FD 可由需求或架构分解产生，SR 可以关联多个 FD/IR；Issue、PR、Commit 与测试证据记录实施和验证。

横向主题体验统一关联 FD-THEME-01，分别由 FD-A-03、FD-B-02、FD-C-01 承担各宿主的责任。旧 FD-C-02 已并入 FD-C-01；F00～F09 仅用于历史追溯。IR-007 → F07 → SR-008 仍存在 Package 可移植目标与 Explorer/Dependency/Schema Import 覆盖范围的差异，需在需求评审中明确。

### 3.1.5 功能设计索引（FD）

以下 FD 是当前架构内的稳定编号和职责入口。本节保留目标、主要行为、边界与关联，不将工程任务当成功能设计。C 线完整用户体验的权威详细设计为 FD-C-01｜DSH for VS Code 集成体验（Google Docs）；原 FD-C-02 为历史归并编号。跨 A/B/C 的主题与字体视觉体验以 FD-THEME-01｜主题系统与视觉一致性 为唯一专题来源；其他 FD 如确需单独评审/版本管理，经 Owner 确认后再抽出并保留稳定 ID。

#### FD-A-01｜Package Explorer

目标： 在 VS Code 中提供 SKILL Package / Resource 的只读发现、浏览和导航入口。

主要职责：

* 展示 Package、Skill、Reference、Script、Schema 等实际文件资产。  
* 提供打开、Reveal、复制相对路径等导航能力。  
* 通过明确、最小的公开 API 向 Skill Python 提供必要的只读资源信息。

边界： Package Explorer 不写入文件、不执行 Procedure、不依赖 DSH Workspace / Session；Import 与 Dependency 写操作不归它负责。

关联： 架构决策 ARCH-D-02；需求来源按实际 IR 关系补充；与 SR-008 的关系需在 SR-008 对齐时确认。

#### FD-A-02｜Skill Python

目标： 为 SKILL 作者提供 Python-native 的领域语言服务和 Package 操作能力。

主要职责：

* 复用 VS Code 原生 Python 语言支持，不建设第二套 Python Parser、Grammar 或语言服务器。  
* 增加 Skill DSL 语义高亮、补全、Hover、Definition、References 与诊断。  
* 承载 Skill Importer 和 Project 级 Dependency Service；通过 Package Explorer API 读取只读资源。

边界： 不提供通用 Python IDE，不运行 Python Runtime，不生成或执行 Procedure；ZIP、模板和示例导入导出不因本 FD 自动纳入当前范围。

关联： ARCH-D-02；现有 SR-003 A 轨道、SR-008 为候选追踪对象，需按当前架构重新核验。

#### FD-A-03｜VS Code Theme

目标： 提供独立的 VS Code 主题扩展。

主要职责： 使用 VS Code 原生主题机制定义和发布主题；与 DSH Theme 分开维护。

边界： 不控制 DSH Theme，不要求 C 或 DSH 安装。

关联： ARCH-D-02；视觉设计、主题选择及独立验收见 [FD-THEME-01｜主题系统与视觉一致性](https://app.notion.com/p/4364ad8c50f6818aa526e560ea4a54df) 的 §04、§07；当前没有强制 IR / SR 关联。

#### FD-B-01｜CA Mode / DSH Studio

目标： 在 DSH Host 内提供完整的 SKILL Studio 作者体验。

主要职责：

* 提供 Studio UI、Source Workbench、Preview、Inspector。  
* 提供 Agent Preset、Authoring Skills 和 Knowledge。  
* 复用 DSH 原生 Agent、Session、Tools 和 Permission。  
* 按 DSH 原生 Cordis Plugin 机制独立安装和升级。

边界： 不创建独立 dsh-studio 或 Companion Plugin；不依赖 VS Code；不自行建设 Agent Loop。需要支持 C 集成的 DSH 侧能力属于 ca-mode 内部接口，不形成新发行单元。

关联： ARCH-D-03、04、09、10；既有 SR-001、SR-002、SR-004、SR-005、SR-006、SR-009、SR-010 是历史候选映射，须逐项与当前架构重新对齐。

#### FD-B-02｜DSH Theme

目标： 提供独立的 DSH 原生主题 Plugin。

主要职责： 使用 DSH 原生主题系统定义、启用、升级和卸载主题。

边界： 不依赖 ca-mode、C 或 VS Code；不与 VS Code Theme 合并主题引擎。

关联： ARCH-D-03、05；视觉设计、DSH 原生主题行为及独立验收见 [FD-THEME-01｜主题系统与视觉一致性](https://app.notion.com/p/4364ad8c50f6818aa526e560ea4a54df) 的 §05、§07；当前没有强制 IR / SR 关联。

#### FD-C-01｜DSH for VS Code 集成体验

目标： 用户在 VS Code 右侧完整使用真实 DSH 对话，并通过 C 管理自己创建的本地实例、两个 B Plugin、工作区关联与中央编辑器联动。详细用户功能与验收以独立 FD-C-01 文档为准。

主要职责：

* 创建、启动、连接和停止自己拥有的 DSH 实例。  
* 为每个 VS Code 窗口隔离 DSH\_HOME / Profile。  
* 通过 DSH 原生机制安装、更新和卸载 ca-mode 与 dsh-theme。  
* 提供 Local Bridge 和跨宿主控制能力。

边界： 不接管用户自行启动的外部 DSH；不作为独立 Manager 产品或第三种 Runtime；不依赖 A 侧 Package Explorer / Skill Python。

关联： ARCH-D-01、06、07、08、09、10、11、12、13、14、15、16；当前没有单一 IR 前置。详细设计唯一权威：FD-C-01｜DSH for VS Code 集成体验（https\://docs.google.com/document/d/12Kd9fZMWoP\_w8PJiBLwfPTwJ-gGVihA7NVOep\_yUyaI/edit），含原 FD-C-02 用户行为；主题视觉规则见 FD-THEME-01。

#### FD-REL-01｜Extension Pack 与完整安装路径

目标： 提供一个可选的一键安装入口，降低用户分别安装 VS Code 扩展和 DSH 插件的操作成本。

主要行为：

1. 用户安装 Extension Pack，获得 A 侧需要的 VS Code Extensions 与 C。

2. C 为当前 VS Code 窗口创建隔离的 DSH 受控实例。

3. C 在该实例中安装 ca-mode 与 dsh-theme。

4. 安装完成后，A、B、C 各自仍按原生宿主机制运行、升级和卸载。

边界： Pack 不包含 B 侧 Cordis Plugin，不运行安装业务逻辑；C 只管理自己创建的 DSH 实例，不修改用户外部 DSH Profile。

关联： ARCH-D-08、14、15、16；发行流程需在验收矩阵中单独验证。

### 3.1.6 功能与系统需求交接

FD 按用户完整任务划分；需要协同实现并联合验收的行为可在同一篇设计中说明。FD-C-01 承载 C 线 Chat、受控实例、插件管理、工作区与编辑器联动（含原 FD-C-02），FD-THEME-01 独立负责主题与字体；旧 F00～F09 只用于历史核对。

SR 在功能行为、状态、输入输出与异常边界清晰后形成，可关联多个 FD/IR，暂无真实来源的关系保持空缺。工程 Issue/PR 承载实施，文档评审和 Finding 状态由项目台账维护；AR 与 Issue 的原子映射暂待需求治理确认。

## 3.2 开发视图｜源码与依赖

### 3.2.1 代码组织与模块边界

产品源码统一组织在 skill-studio-next Monorepo（pnpm Workspaces）。A/B/C 是职责层，不是独立仓库。目录按实际交付单元划分；当前 main 的实现情况以源码和测试为准。AGENTS.md、.agents/、docs/、.github/ 等治理内容见《SKILL Studio Next｜工程文档与 Agent 规则》。
![图 4｜工程架构与代码组织](./assets/ssn-arch-001-fig-4.png)

图 4｜工程架构与代码组织

#### 3.2.1.1 产品源码目录（目标基线）

`skill-studio-next/`

`├── extensions/                         # VS Code 原生发行单元`

`│   ├── package-explorer/               # A：只读 Package / Resource 浏览`

`│   │   ├── src/                        # Explorer、导航及公开 Extension API`

`│   │   └── package.json                # 独立 VS Code Extension manifest`

`│   ├── skill-python/                   # A：SKILL 专用 Python 编辑能力`

`│   │   ├── src/                        # 语言服务、Importer、Dependency Service`

`│   │   └── package.json`

`│   ├── theme-vscode/                   # A：独立 VS Code Theme Extension`

`│   │   ├── themes/                     # VS Code 原生 JSON 主题资源`

`│   │   └── package.json                # contributes.themes；可无 TS 入口`

`│   ├── dsh-for-vscode/                 # C：独立 DSH for VS Code Extension`

`│   │   ├── src/`

`│   │   │   ├── process/                # 每窗口受控 DSH 实例 / Profile 生命周期`

`│   │   │   ├── plugin-manager/         # 在受控实例内分别管理两个 B Plugin`

`│   │   │   ├── webview/                # 原生 DSH Chat 视图接入`

`│   │   │   ├── bridge/                 # Local Bridge、请求校验、传输`

`│   │   │   ├── workspace/              # VS Code → DSH Workspace Binding`

`│   │   │   ├── theme/                  # VS Code → DSH Theme / Font Mapping`

`│   │   │   └── editor/                 # DSH → VS Code 中央编辑区`

`│   │   └── package.json`

`│   └── extension-pack/                 # 可选安装入口：只组合安装 A + C`

`│       └── package.json                # extensionPack 声明；不包含业务运行时`

`├── dsh/`

`│   └── plugins/`

`│       ├── ca-mode/                    # B：独立 Cordis Plugin`

`│       │   ├── host/                   # DSH Host Half / 原生 Agent 集成`

`│       │   ├── client/                 # Studio UI、Workbench、Preview、Inspector`

`│       │   ├── agent/`

`│       │   │   ├── presets/`

`│       │   │   ├── skills/`

`│       │   │   └── knowledge/`

`│       │   └── package.json            # 独立 Plugin 构建 / 安装入口（待 POC）`

`│       └── dsh-theme/                  # B：独立 Cordis Theme Plugin`

`│           ├── src/                    # 主题注册 / 应用逻辑（TypeScript）`

`│           └── package.json            # 独立 Plugin 构建 / 安装入口（待 POC）`

`├── packages/                           # 仅在真实复用成立时新增纯逻辑包`

`├── release/`

`│   └── manifests/                      # A / B / C 版本及安装组合记录`

`├── scripts/                            # 本仓构建、验证、发行辅助脚本`

`├── tests/`

`│   ├── unit/                           # 公共纯逻辑或跨模块单元测试`

`│   ├── extension-host/                 # VS Code 原生 Extension Host 验证`

`│   ├── dsh-host/                       # 真实 DSH Host / Cordis 验证`

`│   └── integration/                    # A / B / C 安装及集成场景`

`├── package.json                        # Workspace 入口及统一脚本`

`├── pnpm-workspace.yaml`

`├── tsconfig.base.json                  # TypeScript Strict 共享编译基线`

`└── biome.json                          # Biome 配置（版本由 Foundation 固定）`

目录为目标归属示意，按功能逐步创建。Extension / Plugin 分别维护 manifest、依赖、构建和发布入口；具有 TypeScript 源码时继承 tsconfig.base.json。纯静态 VS Code Theme 直接使用原生 JSON。DSH Cordis 的目录或 Bundle / Patch 格式以最小 POC 为准，在两个独立 Plugin 内适配。

#### 3.2.1.2 依赖方向与测试归属

| 工程或目录 | 可直接依赖 / 调用 | 不得依赖或承担 |
| :---- | :---- | :---- |
| package-explorer | VS Code Extension API、本地文件系统 | DSH / C 的业务、文件写入 |
| skill-python | VS Code API；通过公开 Extension API 使用 package-explorer | DSH Runtime、通用 Python IDE |
| theme-vscode | VS Code 原生主题贡献点 | DSH Theme Engine 或 C |
| dsh-for-vscode | VS Code API、受控 DSH Host 的原生接口 | A Extension 运行时依赖、外部 DSH 实例接管 |
| ca-mode | DSH Cordis / Agent / Session / Tools / Permission | VS Code Extension 生命周期 |
| dsh-theme | DSH 原生主题接口 | ca-mode 或 VS Code 运行时 |
| extension-pack | VS Code 原生 extensionPack 安装声明 | Chat、Bridge 或插件管理业务代码 |
| packages/ | 仅经过真实复用验证的无宿主依赖纯逻辑 | 为跨宿主通信提前建立独立契约包或通用框架 |

单工程内部纯逻辑测试可与源码邻近；tests/ 集中放跨工程和真实宿主验收，避免同一测试重复维护。所有 VS Code Extension Host / Windows GUI 验收使用隔离用户数据目录、Extension 目录和 Workspace；DSH 验收使用独立 Profile，不触碰用户的默认环境。

packages/ 仅承载有真实复用方的纯逻辑代码。C 与 ca-mode 在集成接口内定义消息类型并做运行时校验；将来需要共享文件格式时，先确认真实调用与可测试边界，再按 ADR 决定抽取位置。

#### 3.2.1.3 主题工程归属

| 模块 | 目标位置 | 资源与逻辑 | 独立验收 |
| :---- | :---- | :---- | :---- |
| VS Code Theme（A） | extensions/theme-vscode/themes/ | 原生 JSON、package.json 主题声明；没有逻辑时无需 TS | VS Code 可单独安装并选择主题，不依赖 DSH |
| DSH Theme（B） | dsh/plugins/dsh-theme/src/ | TypeScript 实现 DSH 原生主题注册、应用及必要资源 | 在独立 DSH Host 中安装、启用、卸载，不要求 ca-mode |
| Theme / Font Mapping（C） | extensions/dsh-for-vscode/src/theme/ | TypeScript 读取 VS Code 状态并经 C 内部 Bridge 映射到受控 DSH | 仅在 C 集成场景同步；不影响 A / B 独立主题行为 |

主题统一的是设计语义、字体继承和圆角规则，两侧仍使用各自原生主题机制。先分别验证 A 的静态 Theme 与 B 的独立 Theme Plugin，随后在 C 的 Local Bridge 上实现映射。实际 token、DSH API 与映射字段待 Q-08 POC 固定。

## 3.3 进程视图｜运行链路与控制流

### 3.3.1 跨宿主交互与依赖

| 交互 | 方向 | 路径 | 说明 |
| :---- | :---- | :---- | :---- |
| Chat 请求 / 回复 | 双向 | DSH Chat View ↔ Local Bridge ↔ C 管理的 DSH Web Host | Bridge 负责必要的本地 WebView / HTTP / WebSocket 转发；Agent 在 DSH Host 内执行。 |
| Workspace 上下文 | VS Code → DSH | VS Code Workspace API → C Local Bridge → ca-mode Host Half | 传递当前 Workspace 标识和必要上下文，不复制文件、不合并 Session。 |
| 主题 / 字体偏好 | VS Code → DSH | VS Code Theme / Font 状态 → C Local Bridge → DSH 侧集成接口 → dsh-theme | C 负责状态映射；DSH Theme 负责 DSH 内实际应用。两套主题引擎独立。 |
| 文件打开请求 | DSH → VS Code | ca-mode Client / Host → （DSH Chat WebView / C Local Bridge 传输）→ C Editor Bridge → VS Code Editor API | VS Code 在中央编辑区打开目标文件；Editor Bridge 负责受控路径校验与原生 API 调用。 |
| B 插件管理 | C → DSH | C Plugin Manager → DSH 原生 Plugin CLI / API | ca-mode 与 dsh-theme 分别安装、更新、卸载。 |

切换 VS Code 工作区时，C 向受控 DSH 发送新的工作区 URI；用户在 DSH 中选择 SKILL 文件时，C 校验请求后通过 VS Code Editor API 在中央编辑区打开原文件。

跨宿主消息契约是 C 与 ca-mode 内部接口的一部分，不建立独立 Package 或消息总线。

文件打开的运行路径为 ca-mode Host Half → C Local Bridge → C Editor Bridge（路径/参数校验）→ VS Code Editor API。图 5 的原始图内标号仍为“图 4”，待按 v0.8 视图顺序重新渲染。
![图 5｜C · VS Code / DSH 集成](./assets/ssn-arch-001-fig-5.png)

图 5｜C · VS Code / DSH 集成

#### 图中关系的统一解释

| 表达 | 含义 | 不代表 |
| :---- | :---- | :---- |
| 包含 / 属于 | 组件在 VS Code Extension 或 DSH Cordis Plugin 中的物理归属 | 组件可以单独发行 |
| API / 接口依赖 | 一个模块按公开或内部接口调用另一个模块；A 的 Skill Python 使用 Package Explorer 公开 API | 两个模块必须同时运行 DSH |
| 实例控制 / 安装管理 | C 拥有自己创建的 DSH 进程，并在该实例的隔离 Profile 中管理两个 B Plugin | Extension Pack 直接安装 B，或 C 接管用户外部 DSH |
| 消息交互 | 带方向的 Chat / Workspace / Theme / Editor 请求和响应 | 任意组件之间的双向运行依赖 |
| DSH Theme API / Capability | API 是 DSH 提供的具体可调用接口；Capability 是由宿主和 dsh-theme 提供的主题能力概念 | 两者是两个独立 Plugin、或需要新增 Theme Bridge 产品 |

读图原则： 每张图中带标签的连线以该图图例及实际箭头方向为准；无标签的容器归属线不得被解释为运行前置依赖。任何需新增的真实 API 名称仍应经 Q-01 / Q-03 / Q-07 的最小 POC 核对。

## 3.4 物理视图｜部署与运行环境

### 3.4.1 部署拓扑与实例生命周期

#### 安装入口

* A 侧 Extensions：通过 VS Code 原生 Extension 安装机制分别安装。  
* C：通过 VS Code 原生 Extension 安装机制独立安装。  
* Extension Pack：可选组合安装 A 侧所需 Extensions 与 C；不包含 B 插件。  
* B 侧 Plugin：由 C 在自己创建的 DSH 受控实例中，通过 DSH 原生机制分别安装 ca-mode 与 dsh-theme。用户也可在独立 DSH 中自行安装这两个 Plugin。
![图 6｜安装与部署架构](./assets/ssn-arch-001-fig-6.png)

图 6｜安装与部署架构

#### C 的受控实例创建流程

1. C 在当前 VS Code 窗口首次需要 DSH 时生成稳定的实例标识。

2. C 在 Extension 管理的数据目录下为该实例创建独立 DSH\_HOME 和 Profile；不得复用用户的全局 Profile。

3. C 校验自己管理的 DSH Runtime 版本与插件兼容性；不尝试发现或连接外部 DSH。

4. C 通过 DSH 原生 Plugin 管理机制分别安装 ca-mode 和 dsh-theme，读取安装结果并校验插件加载状态。

5. C 启动该实例的 DSH Web Host，使用本地 loopback 和可用端口；再建立 Local Bridge 并打开 DSH Chat View。

6. 只有当 DSH Host、Chat UI 和 Bridge 达到可用状态后，才报告集成就绪。

#### 生命周期

* 启动：C 只启动自己创建并记录所有权的 DSH 进程。  
* 多窗口：每个 VS Code 窗口使用独立实例标识、DSH\_HOME 和 Profile，不共享进程状态。  
* 关闭：VS Code 窗口关闭或 C 正常停用时，只停止由该 C 实例启动的进程。  
* 异常退出后，C 根据保存的实例标识、进程信息和 Profile 路径核对归属，只清理确认由自己管理的残留进程；外部 DSH 保持原样。  
* 插件升级：通过 DSH 原生机制分别更新 ca-mode 与 dsh-theme；升级前后校验插件版本和加载状态，不强制绑定两者版本。  
* 卸载：停止 C 自己启动的 DSH 进程并释放 Bridge。对专属 DSH\_HOME / Session / Storage 的删除不得静默执行；数据清理策略需在详细设计中明确并向用户说明。

### 3.4.2 技术与工具链基线

| 领域 | 基线 | 说明 |
| :---- | :---- | :---- |
| 程序语言 | TypeScript Strict | A / C VS Code Extensions、B Cordis Plugins、Local Bridge、进程与插件管理均采用 TypeScript。 |
| 资源格式 | 原生格式 | [SKILL.md](http://SKILL.md)、Agent Preset、Knowledge、YAML / JSON 配置按各自运行时要求保存，不为统一语言而转换。 |
| 工作区 | pnpm Workspaces | 单一 Monorepo；各 Extension / Plugin 自己声明依赖、构建和发布入口。 |
| VS Code | VS Code Extension API \+ esbuild | 独立 VSIX；Extension Pack 只声明扩展组合，不运行安装业务逻辑。 |
| DSH | DSH Cordis 原生 API / CLI | 不自建 Plugin Runtime；分别构建与安装 ca-mode 和 dsh-theme。 |
| 测试 | Vitest \+ 宿主测试 | 纯逻辑使用单元测试；VS Code 行为使用 Extension Test Host；DSH 行为使用真实 DSH Host POC / GUI。 |
| 代码质量 | Biome / TypeScript | 具体版本在 Foundation 阶段固定。 |

旧 Demo 的 JavaScript 代码不作为新架构代码基线。可保留的是已验证的行为、协议边界和测试证据；是否复用某个函数或模块，必须逐项证明其结构适合 TypeScript 新实现。

暂不引入 Nx、Turborepo、复杂发布平台、双重 Lint / Formatter 或通用公共框架。

# 4 关键接口与运行机制

## 4.1 组件接口与契约边界

| 接口 / 模块 | 所属方 | 职责与约束 |
| :---- | :---- | :---- |
| Package Explorer API | A · Package Explorer | 向 Skill Python 提供最小、稳定的只读 Package / Resource API；具体 API、激活顺序和数据结构需经 VS Code Extension API POC 核验 |
| DSH Instance Controller | C · DSH for VS Code | 创建、启动、连接、停止自己拥有的 DSH 实例；每个 VS Code 窗口使用隔离的 DSH\_HOME / Profile；不接管外部 DSH |
| Local Bridge | C · DSH for VS Code | C 内部模块，承载 Webview / DSH Web UI 的本地转发和必要控制消息；不对外提供通用消息总线 |
| Workspace Binding | C 与 DSH Workspace | 将 VS Code 当前 Workspace 上下文映射到 C 管理的 DSH 实例；默认跟随，允许用户手动覆盖 |
| Editor Bridge | C · DSH for VS Code | 接收 DSH 发起的文件打开请求，校验路径后调用 VS Code 原生 Editor API，在中央编辑区打开文件 |
| Theme / Font Mapping | C 与 dsh-theme | 将 VS Code 主题与字体偏好映射到 DSH 可支持的设置；两套主题引擎保持独立 |
| ca-mode 内部能力 | B · ca-mode | 提供 DSH Studio UI、作者工作流及其必要的 DSH 原生接口；不单独拆出 Companion Plugin |

C 与 ca-mode 约定内部消息类型、字段和校验规则；跨进程入口必须执行运行时校验，TypeScript 类型检查不能代替这一步。

## 4.2 交付接口与发行检查

* 本节关注发行单元之间的交接：Pack 声明 VS Code Extensions，C 通过 DSH 原生机制管理两个独立 Plugin 的安装及状态。具体安装顺序见第 3.4.1 节，独立安装、升级、卸载的验证见第 6.2 节。

## 4.3 核心对象与数据边界

* VS Code Workspace： 由 VS Code 管理的工作区标识、根路径和当前窗口上下文。  
* DSH Workspace / Session： 由 DSH 实例管理的工作区与 Agent 会话；不与 VS Code Workspace 合并，也不在不同 DSH 实例之间共享。  
* 受控 DSH 实例： 由 C 为一个 VS Code 窗口创建和拥有的本地 DSH 进程；使用独立 DSH\_HOME / Profile。C 只管理自己创建的实例。  
* Local Project Files： 本地文件系统中的 Package、SKILL、References、Scripts、Schemas 等资产，是实际内容的事实来源；两侧可以访问同一批文件，但不复制文件来同步状态。  
* Cordis Plugin： B 侧独立安装单元，具有自己的 manifest、依赖、构建和生命周期。当前只有 ca-mode 与 dsh-theme 两个独立 Plugin。  
* Release Manifest： 记录某次完整安装组合中 A、C、B 两个 Plugin 的版本 / 构建标识和原生安装方式；只描述发行组合，不参与运行时依赖解析。

## 4.4 生命周期与消息状态

| 对象 | 正常状态 | 异常处理 |
| :---- | :---- | :---- |
| C 管理的 DSH 实例 | 未创建 → 创建中 → 启动中 → 已连接 → 停止 | 启动失败、连接丢失或退出时报告明确原因；只清理 C 自己拥有的实例 |
| B 侧 Plugin | 未安装 → 安装中 → 已安装 / 已启用 | 安装或升级失败时保留明确错误；不修改外部 DSH Profile |
| Local Bridge | 未连接 → 已连接 → 断开 | 断开时停止发送不可达消息，显示连接状态；不建设复杂重试系统 |
| Workspace Binding | 未绑定 → 自动跟随 → 用户手动覆盖 → 恢复跟随 | 路径不可用时保留当前 DSH Workspace，不复制文件或自动创建第二份 |
| Editor 请求 | 收到请求 → 校验路径与参数 → 调用 VS Code Editor API → 返回成功或错误信息 | 拒绝越界路径；打开失败时返回明确错误 |
| Theme / Font Mapping | 读取 VS Code 偏好 → 匹配 DSH 映射项 → 应用或保留原设置 | 无法映射时保留 DSH 当前设置，不影响两侧独立运行 |

### 可验证实例：C 受控 DSH 实例从启动到失败

以下是受控 DSH 实例的目标流程示例，供后续测试设计使用。记录窗口标识、进程 ID、端口、Profile 和故障日志时，应以真实测试结果为准。

| 步骤 | 触发事件 / 条件 | 状态转移 | 可观察结果 |
| :---- | :---- | :---- | :---- |
| 1 | 用户首次打开 C 的 Chat View | 未创建 → 创建中 | C 只在当前窗口创建一个隔离 DSH\_HOME / Profile；记录实例归属窗口 |
| 2 | 实例目录准备完成，C 发起启动 | 创建中 → 启动中 | 记录启动动作、受管进程及本地端口；外部 DSH 不受影响 |
| 3 | 受管 DSH Web Host 已就绪且 Bridge 建立有效连接 | 启动中 → 已连接 | 右侧显示真实 Chat，发送请求后能收到 DSH Agent 回复；能关联请求与响应 |
| 4A · 正常 | 当前窗口关闭，或用户主动关闭本窗口受管实例 | 已连接 → 停止 | 仅停止当前窗口拥有的进程；不清理其他 VS Code 窗口或外部 DSH |
| 4B · 异常 | 启动超时、进程退出或 Bridge 连接失败 | 创建中 / 启动中 → 失败分支 | 明确显示失败组件、动作与原因；不得显示“已连接”，不得误接管外部实例 |
| 5 · 恢复 | 用户再次触发启动，且失败条件已排除 | 失败分支 → 创建中 → 启动中 → 已连接 | 使用当前窗口自己的受控目录重新尝试；保留新一次启动结果与诊断记录 |

验收方法： TC-005 检查成功启动与真实 Chat，TC-006 检查外部 DSH 零接管，TC-007 检查双窗口隔离，TC-009 检查 Chat 往返，TC-015 检查启动失败与错误可观察性。验证时记录窗口标识、受管进程、Profile 路径、连接状态和具体失败原因；未实际执行前统一为 NOT\_RUN。

状态契约边界： “失败分支”只代表可诊断异常结果，是否需要单独的持久状态值由后续 C 的最小接口设计决定；不为该示例引入自动恢复框架、跨窗口常驻服务或独立 Manager。

## 4.5 失败处理与回退

* DSH 实例启动失败：显示具体启动原因；A 的 Package Explorer、Skill Python 和 VS Code Theme 仍可独立使用。  
* B Plugin 安装失败：显示插件名称、版本和原生安装错误；不修改用户自行运行的外部 DSH。  
* Bridge 断开或消息格式不合法：拒绝处理并记录可定位错误，不把未验证消息传给宿主 API。  
* Workspace 路径不可用：保留当前绑定并提示用户重新选择；不复制文件或自动创建第二套 Workspace。  
* Editor API 无法打开目标文件：返回明确结果；未通过 POC 的行为标记为待验证，不提前承诺完整 VS Code 行为。  
* 主题无法映射：保留 DSH 当前主题与字体设置，不要求两套主题强制一致。

## 4.6 本地通信与访问控制

* 本地服务只监听 loopback，不提供远程访问。  
* 若 Webview 与 DSH Web UI 的 Origin / SameSite 隔离要求代理，由 C 的 Extension Host 内部 Local Bridge 做最小本地转发。  
* 本地代理沿用 DSH 的 Cookie、Session 和访问控制要求；C 仅做必要转发，不绕过 DSH 鉴权。  
* 跨进程消息在入口处校验类型、字段、请求来源和文件路径；文件操作通过宿主 API 完成。  
* C 不发现、接管、连接、修改或停止用户自行启动的 DSH Desktop、dsh web 或其他外部实例。

## 4.7 开发调试与运行观察

本地调试应能看到受控 DSH 进程、两个插件、Chat、Local Bridge、工作区绑定、文件打开以及主题映射的状态。失败提示说明出错组件、执行动作、原因和排查建议；无需建设集中式监控平台。

# 5 场景视图（+1）与交互体验

以下用户路径用于检查四个架构视图是否协同：独立安装 A、在 DSH 中独立使用 B、独立安装 C 使用真实 Chat、通过 Extension Pack 完整集成，以及在集成环境中完成工作区跟随、编辑器打开和主题映射。前四条见本节；跨宿主操作见第 5.2～5.3 节及 FD-C-01。

## 5.1 独立使用与完整集成

| 使用路径 | 操作 | 不依赖的组件或宿主 |
| :---- | :---- | :---- |
| A 独立使用 | 在 VS Code 安装 Package Explorer、Skill Python 和 VS Code Theme；浏览 Package 并编辑 SKILL | 不需要 C，也不需要启动 DSH |
| B 独立使用 | 在 DSH 分别安装 ca-mode 与 dsh-theme；单独安装 ca-mode 时作者工作流可用，单独安装 dsh-theme 时主题可用 | 不需要 VS Code，也不强制两个 B Plugin 同时安装 |
| C 独立使用 | 只安装 DSH for VS Code，创建当前窗口自己的 DSH 实例并显示真实 Chat | 不需要 A 的 Package Explorer / Skill Python；不连接用户自行启动的外部 DSH |

### 完整集成安装（用户视角五步旅程）

1. 用户安装 Extension Pack，获得 A 侧扩展与 C。

2. C 为当前 VS Code 窗口创建独立 DSH 实例和隔离 Profile。

3. C 通过 DSH 原生机制安装 ca-mode 与 dsh-theme。

4. 用户从 VS Code 右侧打开真实 DSH Chat UI；Agent 和 CA Mode 工作流在 DSH Host 内运行。

5. 用户在 DSH 中请求打开某个 Skill 文件，C 将请求交给 VS Code Editor API，在中央编辑区打开原文件。

## 5.2 工作区跟随场景

假设用户在 VS Code 打开项目目录 D:\\Work\\skill-studio-next。C 将当前窗口的 Workspace 根路径上下文同步给它自己管理的 DSH 实例，DSH 将会话绑定到对应项目目录。用户随后手动切换 DSH Workspace 时，C 应尊重手动覆盖；当用户选择恢复自动跟随时，再同步 VS Code 当前 Workspace。

示意消息（字段待 POC 确认，方向为 VS Code → DSH）：

{

  "type": "workspace.changed",

  "workspaceUri": "file:///D:/Work/skill-studio-next",

  "activeFileUri": "file:///D:/Work/skill-studio-next/skills/demo/SKILL.md"

}

工作区跟随和人工覆盖的优先级由 FD-C-01 进一步明确；消息字段与路径规则待最小 POC 确定。

示意文件打开请求（DSH → C → VS Code；尚未冻结的消息格式）：

{

  "type": "editor.openFile",

  "requestId": "demo-open-001",

  "uri": "file:///D:/Work/skill-studio-next/skills/demo/SKILL.md"

}

C 校验请求与允许访问的工作区范围后，通过 VS Code Editor API 在中央编辑区打开文件；无效请求返回明确错误。

受控实例目录示意（具体目录名与启动参数待 POC 确认）：

\<ExtensionStorage\>/instances/\<windowId\>/dsh-home/

\<ExtensionStorage\>/instances/\<windowId\>/profile/

每个窗口具有自己的实例标识和独立目录，进程启动命令与 DSH CLI 参数在 Q-01 及 FD-C-01 中确认。

## 5.3 主题与字体联动场景

* 在 VS Code 右侧使用 DSH Chat 时，字体优先跟随 VS Code，主题和圆角同步可映射的部分。映射失败时保留 DSH 原设置并显示实际状态；DSH 独立运行不受影响。具体样式和验收方法见下表及 FD-THEME-01。

设计与验收拆分：

| 阶段 | 可验证要求 | 依赖 |
| :---- | :---- | :---- |
| 当前总体架构 | VS Code 主题与字体变更方向正确；两个宿主的主题各自独立；不支持映射时保留 DSH 原值并显示实际状态 | §3.3.1，TC-012，旧 Demo 行为证据 |
| 主题专项设计（Q-08） | 列出 VS Code 颜色 / 字体 / 圆角相关配置项与 DSH 映射项；为 Markdown 表格、引用区、代码区、Chat 容器定义具体 token 与适用优先级 | VS Code Theme / DSH Theme API 及真实主题 POC |
| 真实 GUI 验收 | 以同一 VS Code Theme 在集成前后进行截图或测量，比较字体、圆角、主题映射及回退；记录不支持项 | Q-08 设计结果、TC-012 的 GUI 证据 |

具体圆角数值由 FD-THEME-01 与 Q-08 的 GUI 实测确定。TC-012 在真实验证前保持 NOT\_RUN。

# 6 架构关键验证与验收

## 6.1 验收准则

* 独立性：A、B、C 在其他交付层未安装的情况下仍能使用各自功能；两个 B 侧插件分别验证安装、启用、升级和卸载。  
* 集成路径：C 的多窗口隔离、外部 DSH 零接管、真实 Chat 往返以及 Workspace、Editor、主题/字体映射分别验收。  
* 证据口径：每项验收都要有实际运行或测试证据；未执行记录为 NOT\_RUN，旧 Demo 的结果不计作 Next PASS。

## 6.2 验收矩阵

编号规则：架构决策使用 ARCH-D-xx；开放问题使用 Q-xx；风险使用 R-xx；架构验收用例统一使用 TC-xxx。产品线 A/B/C 不再兼作测试用例编号。

| 用例 ID | 验收范围 | 前置条件与操作 | 预期结果 | 当前状态 | 证据要求 |
| :---- | :---- | :---- | :---- | :---- | :---- |
| TC-001 | A 独立使用 | 仅安装 A；未安装 C、未启动 DSH | Package Explorer、Skill Python、VS Code Theme 可用；不尝试连接 DSH | NOT\_RUN | VS Code GUI、Extension Host 日志 |
| TC-002 | Package Explorer API | 安装 Package Explorer 与 Skill Python | Skill Python 通过公开 API 读取所需资源；API 不暴露写入或 DSH 依赖 | NOT\_RUN | Extension Host 测试与调用记录 |
| TC-003 | ca-mode 独立安装 | 仅安装 ca-mode；未安装 dsh-theme、未安装 VS Code | DSH Studio 作者体验可用；不要求主题 Plugin 或 VS Code | NOT\_RUN | DSH Plugin 安装记录、Agent 会话与 UI 证据 |
| TC-004 | dsh-theme 独立安装 | 仅安装 dsh-theme；未安装 ca-mode、未安装 VS Code | DSH Theme 可独立启用；不依赖 ca-mode | NOT\_RUN | DSH Theme 状态与截图 |
| TC-005 | C 独立使用 | 仅安装 C；未安装 A 侧 Package Explorer / Skill Python | C 可创建并管理自己的 DSH 实例，显示真实 DSH Chat UI | NOT\_RUN | VS Code GUI、实例日志 |
| TC-006 | 外部 DSH 不接管 | 用户另行启动 DSH Desktop 或 dsh web，同时启动 C | C 不发现、不连接、不修改、不停止外部实例 | NOT\_RUN | 进程、端口、Profile 前后对比 |
| TC-007 | 每窗口实例隔离 | 打开两个 VS Code 窗口，分别由 C 启动 DSH | 两窗口使用不同 DSH 实例、DSH\_HOME / Profile 和 Session；互不串扰 | NOT\_RUN | 两窗口实例 ID、Profile 路径和 Session 记录 |
| TC-008 | Pack \+ C 完整安装与 B 侧指引 | 在干净的 VS Code 环境安装 Extension Pack，并查看安装入口、C 的 B Plugin 管理状态和 DSH Theme 入口 | Pack 只安装 A+C；C 在自己的隔离 Profile 中分别安装 ca-mode、dsh-theme；界面能说明 B Plugin 由 C 管理、显示两者安装与失败状态，用户可发现 DSH Theme 的启用入口；不出现第三个 Companion Plugin | NOT\_RUN | Pack 安装清单、C 管理界面或日志、DSH Plugin 列表与 Profile、B 侧安装说明及 DSH Theme 入口的 GUI 记录 |
| TC-009 | DSH Chat 往返 | C 受控实例和 ca-mode 可用 | VS Code Chat View 发送消息后收到真实 DSH Agent 回复；请求和响应路径均可观察 | NOT\_RUN | GUI 录屏、请求 / 响应关联日志 |
| TC-010 | Workspace Binding | C 连接自己的 DSH 实例；切换 VS Code Workspace | DSH 默认跟随当前 Workspace；用户手动覆盖后保持覆盖，恢复跟随后再次同步 | NOT\_RUN | 多窗口 GUI 与绑定状态记录 |
| TC-011 | Editor Bridge | DSH Chat 请求打开一个工作区文件 | VS Code 在中央编辑区打开原文件；路径校验生效，不复制文件 | NOT\_RUN | GUI、Editor API 结果和路径校验日志 |
| TC-012 | Theme / Font Mapping | 两侧主题均可用；修改 VS Code 主题和字体 | DSH 只应用支持的映射；字体跟随；映射失败保留 DSH 原设置；独立主题仍可用 | NOT\_RUN | 同一场景前后截图与映射状态 |
| TC-013 | B Plugin 生命周期 | 分别安装、升级、停用、卸载两个 B Plugin | 两个 Plugin 生命周期互不要求同步；卸载一个不破坏另一个 | NOT\_RUN | DSH 原生插件管理记录 |
| TC-014 | Loopback 与访问控制 | C 启动受控 DSH 实例并连接 Web UI | 本地服务仅监听 loopback；沿用 DSH Cookie / Session；无远程监听和绕过访问控制 | NOT\_RUN | 监听地址、连接日志与拒绝访问证据 |
| TC-015 | 状态可观察 | 分别触发 DSH 启动失败、Plugin 安装失败、Bridge 断开、Workspace 失效、Editor 打开失败 | 每种失败都能定位到组件、动作和原因；不显示虚假的成功状态 | NOT\_RUN | 日志、UI 状态和错误信息 |
| TC-016 | 消息边界校验 | 向 Local Bridge 注入缺字段、错误类型、越界路径消息 | 无效消息被拒绝，不传给宿主 API；有效消息可正常处理 | NOT\_RUN | 自动化测试与拒绝记录 |
| TC-017 | 本地边界 | 完整安装并检查运行行为 | 不启动远程服务、不建立消息总线、不安装独立 Manager / Companion / 契约 Package | NOT\_RUN | 进程、监听端口、Package 清单 |

## 6.3 验收证据定位

Q-01～Q-10 的开放问题、验证方式与证据、对应 TC 和需要形成的证据统一维护在第 7.3 节，避免重复登记。

## 6.4 证据状态与旧实现边界

表中列出旧仓的验证证据，用于决定哪些行为应保留或重写。Next 是否通过仍以新代码的实测结果为准。

| 能力 | 旧仓实现 / 证据 | 准确结论 | Next 处理 |
| :---- | :---- | :---- | :---- |
| 真实 DSH Chat | [旧仓 PR \#18](https://github.com/odango-chan/dsh-skill-studio/pull/18) 合并；Windows VS Code Desktop 中真实 DSH Web UI 与 Agent 回复通过 GUI 验收 | 已验证旧版 Chat 集成，不代表 Next 已通过 | 保留原行为；C 采用 TypeScript 重写并复验 |
| 受控 DSH 启动 | 旧 Extension 为每个 VS Code 窗口启动独立 DSH Web 实例 | 已验证旧版受控实例模式；不代表支持接管外部 DSH | 保留每窗口隔离的既有行为；按 ARCH-D-16 重新验证 |
| Local Bridge / Cookie / Origin | 旧版 Extension Host loopback adapter 转发 HTTP / WebSocket，并处理 HttpOnly Cookie / SameSite / Origin 边界 | 已有真实实现与验证证据 | 保留转发行为；核对本地访问控制后使用 TypeScript 重写 |
| Theme Companion 部署 | vscode-extension/chat/view.js::deployCompanion() 将 dsh-companion 文件复制到受管实例目录并生成 cordis.patch.yml；Launcher 通过 \--patch 加载 | 这是旧 Theme Companion 的 单进程级（per-process） 部署，不是 DSH 原生安装完整 ca-mode Plugin | 移除旧 Companion 发行单元；主题职责由 C 与独立 dsh-theme 承担 |
| DSH Plugin 安装 POC | 旧仓 SR-001 记录 PR \#4 / \#5 通过 DSH Plugins → Add plugin 安装外部 Bundle，验证 Host / Client 加载及卸载 | 已验证 DSH 原生 Profile 安装 / 卸载 POC；当时是一个 Bundle，不能证明两个 Plugin 已独立发行 | 保留旧 POC 证据；重新验证两个 Plugin 的独立生命周期 |
| DSH 安装命令边界 | 旧仓 docs/poc/vscode-unified-studio.md 记录 dsh plugin \--profile add 会持久安装到指定 Profile；--patch 是 单进程级（per-process） 覆盖 | C 的隔离 DSH\_HOME / Profile 可避免污染用户全局配置；Next 的受控安装流程仍需 POC | 使用 TypeScript 重新实现，并接入 DSH 原生 Plugin 生命周期 |
| Workspace Binding | [旧仓 Issue \#31](https://github.com/odango-chan/dsh-skill-studio/issues/31) 是设计 / 需求记录 | 仅有设计，尚未实现或验证 | 新版 C 与 ca-mode 实现后做多窗口 GUI 验收 |
| IDE Bridge | docs/poc/vscode-ide-bridge.md 明确标记 DRAFT · DESIGN ONLY | 尚未实现 | 新版 C 实现 VS Code Editor API 路径后验收 |

### 旧 Demo 的继承清单

* KEEP BEHAVIOR：真实 DSH Chat、每窗口受控 DSH 实例、Loopback Bridge、认证转发、主题同步。  
* REWRITE IN TYPESCRIPT：C Extension、实例生命周期、Plugin Manager、Local Bridge、WebView 消息处理和跨宿主协作。  
* REMOVE OR MERGE：独立 Theme Companion 的物理部署单元；主题应用职责归入 C 与 dsh-theme，不保留独立 Companion Plugin。  
* NOT YET VERIFIED：两个 B Plugin 的独立构建 / 安装 / 更新 / 卸载、Next 的完整一键安装、Workspace Binding、IDE Bridge、独立 DSH Theme 的最终 UI 表现。

参考：[旧仓 PR \#18](https://github.com/odango-chan/dsh-skill-studio/pull/18)；[旧版 deployCompanion()](https://github.com/odango-chan/dsh-skill-studio/blob/main/vscode-extension/chat/view.js#L721-L751)；[旧版 DSH Launcher](https://github.com/odango-chan/dsh-skill-studio/blob/main/vscode-extension/chat/launcher.js)；[SR-001 插件宿主集成 POC](https://github.com/odango-chan/dsh-skill-studio/blob/main/docs/SR/SR-001-DSH%E6%8F%92%E4%BB%B6%E5%AE%BF%E4%B8%BB%E9%9B%86%E6%88%90.md)；[DSH Plugin / Patch 技术调查](https://github.com/odango-chan/dsh-skill-studio/blob/main/docs/poc/vscode-unified-studio.md)；[IDE Bridge 设计草案](https://github.com/odango-chan/dsh-skill-studio/blob/main/docs/poc/vscode-ide-bridge.md)；[旧仓 Issue \#31](https://github.com/odango-chan/dsh-skill-studio/issues/31).

旧仓 JavaScript 用于核对行为与接口，Next 实现以 TypeScript 源码和重新执行的测试为准。

# 7 架构决策、风险与开放问题

## 7.1 架构决策记录（ADR）

本节保留 16 项已确认的架构取舍及其背景、影响和备选方案。单项决策的确认不等于整篇文档已经冻结。

决策沿用 ARCH-D-01～ARCH-D-16 编号。后续增补顺延；被替代时保留原记录并标注 Superseded。未单列备选方案的条目表示历史资料没有记录，不能据此推断不存在其他方案。

### ARCH-D-01｜A / B / C 三个职责层

* 记录日期 / 状态： 2026-12-11 / 已由 Owner 确认。  
* 背景： VS Code 扩展、DSH 插件和跨宿主集成承担不同宿主职责，需要避免产品边界混淆。  
* 决策： A 是 VS Code 侧 Extensions；B 是 DSH 侧 Cordis Plugins；C 是 DSH for VS Code 集成 Extension。A、B、C 均可独立安装和使用。  
* 影响： 组件、接口、安装和验收必须明确归属 A、B 或 C；C 不得成为 A 或 B 的运行时前置条件。

### ARCH-D-02｜A 侧维持独立 Extension 体系

* 记录日期 / 状态： 2026-12-11 / 已由 Owner 确认。  
* 背景： Package 浏览、Skill 语言服务和 VS Code 主题有不同职责，但都属于 VS Code 宿主。  
* 决策： Package Explorer、Skill Python、VS Code Theme 按各自职责独立安装；Skill Python 对 Package Explorer 的功能依赖保持显式。A 不依赖 C 或 DSH。  
* 影响： A 的 API 和依赖在 VS Code Extension 边界内解决；不把 DSH Workspace / Session 引入 A。  
* 备选方案： 将 A 的所有能力合并成单一 Extension；本轮未选择。

### ARCH-D-03｜B 侧只保留两个独立 Cordis Plugin

* 记录日期 / 状态： 2026-12-11 / 已由 Owner 确认。  
* 背景： DSH Studio 作者体验与主题需要独立安装和生命周期。  
* 决策： B 只包含 ca-mode 与 dsh-theme 两个独立 Plugin；分别安装、启用、升级和卸载，不要求同时安装，不强制版本绑定，不提供 B 侧用户级组合发行 Bundle。若 DSH 工具链需要内部打包封装，只作为技术格式。  
* 影响： 构建和验收必须证明两个 Plugin 的独立性；不得把内部封装误写成第三个 Plugin 或面向用户的 Bundle。  
* 备选方案： 将 Studio 与 Theme 合并为一个强绑定 Bundle；本轮未选择。

### ARCH-D-04｜ca-mode 承担完整 DSH Studio 作者体验

* 记录日期 / 状态： 2026-12-11 / 已由 Owner 确认。  
* 背景： DSH 侧需要完整作者体验，但不应引入新的 Studio 或 Companion Plugin。  
* 决策： ca-mode 包含 Studio UI、Source Workbench、Preview、Inspector、Agent Preset、Authoring Skills、Knowledge，以及支持集成所需的 DSH 侧内部能力；运行于 DSH Host，不依赖 VS Code。  
* 影响： DSH 作者体验的 UI 和资源归属 ca-mode；若需向 C 暴露接口，作为内部接口，不新增发行单元。  
* 备选方案： 将 Studio UI 或 Companion 拆成独立 Plugin；本轮未选择。

### ARCH-D-05｜dsh-theme 独立

* 记录日期 / 状态： 2026-12-11 / 已由 Owner 确认。  
* 背景： DSH Theme 应能独立安装和使用，不应绑定作者模式或 VS Code。  
* 决策： dsh-theme 是独立 DSH Cordis Plugin；不依赖 ca-mode，也不要求 VS Code。两套主题保持各自宿主的主题系统，不合并主题引擎。  
* 影响： DSH Theme 必须独立构建、安装、启用和卸载；跨宿主只同步可映射的偏好。  
* 备选方案： 将 DSH Theme 合并进 ca-mode；本轮未选择。

### ARCH-D-06｜C 是独立的 DSH for VS Code Extension

* 记录日期 / 状态： 2026-12-11 / 已由 Owner 确认。  
* 背景： VS Code 需要一个独立集成入口，但不能把集成职责变成 A 或 B 的运行时依赖。  
* 决策： C 提供真实 DSH Chat UI、受控 DSH 实例管理、B 侧 Plugin 安装管理、Local Bridge 和跨宿主协作。C 不是独立 Manager 产品，也不是第三种 Runtime。  
* 影响： C 的生命周期、UI、实例管理和 Bridge 由一个 VS Code Extension 承担；它只管理自己创建的 DSH 实例，具体边界见 ARCH-D-16。  
* 备选方案： 在 A 内增加必选集成组件或另建 Manager；本轮未选择。

### ARCH-D-07｜C 与 A 相互独立

* 记录日期 / 状态： 2026-12-11 / 已由 Owner 确认。  
* 背景： 用户可能只需要 VS Code Studio，也可能只需要 DSH Chat 集成。  
* 决策： C 可单独安装、升级、卸载和使用，不依赖 Package Explorer、Skill Python 或 VS Code Theme；A 侧各 Extension 也不依赖 C。  
* 影响： 两侧必须分别完成独立安装和未安装另一侧时的负向验收。  
* 备选方案： 将 C 作为 A 的必选运行依赖；本轮未选择。

### ARCH-D-08｜Extension Pack 是可选组合安装入口

* 记录日期 / 状态： 2026-12-11 / 已由 Owner 确认。  
* 背景： 需要提供简便安装入口，但不能让 Pack 取代 DSH 原生插件生命周期。  
* 决策： SKILL Studio Extension Pack 组合 A 侧需要的 VS Code Extensions 与 C；Pack 不包含 B 侧 Cordis Plugin，不负责 B 的安装或生命周期。C 负责通过 DSH 原生机制安装 B。  
* 影响： Pack 仅承担 VS Code 扩展组合安装；完整安装流程由 Pack 与 C 协作完成。  
* 备选方案： 由 Pack 直接打包或管理 DSH Plugin；本轮未选择。

### ARCH-D-09｜不增加中间组织插件或独立 Companion

* 记录日期 / 状态： 2026-12-11 / 已由 Owner 确认。  
* 背景： 旧设计中的 Companion / Theme Bridge 容易与 C 的集成职责重叠。  
* 决策： 不创建 dsh-studio Plugin，不创建独立 Companion Plugin；DSH Studio UI 与作者能力归入 ca-mode，跨宿主消息传输由 C 内部 Local Bridge 负责。  
* 影响： 旧仓 Companion / Theme Bridge 实现必须逐项评估 KEEP / REWRITE / REMOVE；不得因旧代码存在而保留独立 Plugin。  
* 备选方案： 新增 Companion Plugin；本轮未选择。

### ARCH-D-10｜跨宿主消息契约不独立成 Package

* 记录日期 / 状态： 2026-12-11 / 已由 Owner 确认。  
* 背景： 当前集成只需要 C 与 ca-mode 之间的有限内部消息，不需要独立消息基础设施。  
* 决策： 消息类型、字段和运行时校验约定属于 C 与 ca-mode 集成模块内部接口；不建立独立的 vscode-dsh-contracts Package，不建设消息总线。  
* 影响： 内部接口仍必须有明确 schema / 类型定义和运行时校验；接口不因“不独立成包”而免于测试。  
* 备选方案： 独立共享 TypeScript 契约 Package；本轮未选择。

### ARCH-D-11｜三条主要数据流方向

* 记录日期 / 状态： 2026-12-11 / 已由 Owner 确认。  
* 背景： 跨宿主数据流必须有明确方向，避免把状态同步误画成双向共享。  
* 决策： Workspace 上下文：VS Code → DSH；主题与字体偏好：VS Code → DSH；文件打开请求：DSH → VS Code 中央编辑器。主题状态映射不等于共享主题引擎。  
* 影响： 架构图、接口定义和测试用例必须与三条方向一致；Chat 请求 / 响应另行验证往返路径。

### ARCH-D-12｜C 与集成代码采用 TypeScript 重写

* 记录日期 / 状态： 2026-12-11 / 已由 Owner 确认。  
* 背景： 旧 Demo 的 JavaScript 结构不作为 Next 新架构基线。  
* 决策： C 与集成代码采用 TypeScript 重写；保留已验证的行为、边界和证据，逐项决定是否复用实现。  
* 影响： 迁移必须形成 KEEP BEHAVIOR / REWRITE IN TYPESCRIPT / REMOVE OR MERGE / NOT YET VERIFIED 清单；不做旧版兼容。  
* 备选方案： 直接保留旧 JavaScript 架构；本轮未选择。

### ARCH-D-13｜命名统一

* 记录日期 / 状态： 2026-12-11 / 已由 Owner 确认。  
* 背景： 产品显示名和技术标识需要稳定且不混用旧 Plugin 名称。  
* 决策： 品牌显示名使用 SKILL Studio、CA Mode；DSH 插件包标识采用小写短横线命名（kebab-case），即 ca-mode、dsh-theme。停用旧 dsh-studio 插件名。DSH for VS Code 的最终 Extension ID 和包名由工程详细设计确定。  
* 影响： 文档、图稿、manifest、安装指引和测试统一使用同一命名。  
* 备选方案： 继续沿用旧 dsh-studio Plugin 名称；本轮未选择。

### ARCH-D-14｜一键完整安装由 Pack \+ C 协作完成

* 记录日期 / 状态： 2026-12-11 / 已由 Owner 确认。  
* 背景： 用户希望一个入口完成 VS Code 与 DSH 的安装，但 B 仍须使用 DSH 原生机制管理。  
* 决策： 用户安装 Extension Pack 后获得 A+C；C 创建并管理自己启动的 DSH 受控实例，再在该实例的隔离 Profile 中安装所需 B 侧 Plugin。用户仍可只安装 A、只安装 C，或在独立 DSH 中单独安装 B 侧 Plugin。  
* 影响： 完整安装的验收必须覆盖实例隔离、两个 Plugin 安装和外部 DSH 不受影响。  
* 备选方案： 通过跨生态安装器直接管理用户全局 DSH Profile；本轮未选择。

### ARCH-D-15｜不增加额外安装器或管理产品

* 记录日期 / 状态： 2026-12-11 / 已由 Owner 确认。  
* 背景： 当前 Demo 不需要额外的安装器、Manager 或常驻中间件。  
* 决策： 不另建 Manager 应用、独立安装器、第三套插件生态或常驻中间件。统一入口为 DSH for VS Code Extension；Extension Pack 只负责组合安装 A+C。  
* 影响： 安装与管理职责留在 Pack、C 和 DSH 原生插件机制内。  
* 备选方案： 新建独立 Manager / Installer；本轮未选择。

### ARCH-D-16｜C 只管理自己启动的 DSH 受控实例

* 记录日期 / 状态： 2026-12-11 / 已由 Owner 确认。  
* 背景： 外部 DSH 实例的版本、Profile、Plugin、进程和 Session 所有权不明确，接管会造成窗口归属和管理权冲突。  
* 决策： C 只启动、连接和管理由自己创建的 DSH 实例；每个 VS Code 窗口使用独立受控实例及隔离的 DSH\_HOME / Profile。明确不发现、不接管、不连接用户自行启动的 DSH Desktop、dsh web 或其他外部实例，也不修改或停止这些外部实例。  
* 影响： C 必须证明实例和 Profile 隔离、只清理自己拥有的资源；不支持外部 DSH 连接。  
* 备选方案： 自动发现并接管外部 DSH；本轮未选择。

## 7.2 主要风险

| 风险 ID | 风险 | 影响 | 应对 |
| :---- | :---- | :---- | :---- |
| R-01 | DSH 原生 Cordis Plugin 的独立构建、安装和升级路径未核验 | 影响 ca-mode / dsh-theme 的工程组织和发行 | 对两个 Plugin 分别做最小构建与安装 POC；若内部需封装，不改变独立发行边界 |
| R-02 | Package Explorer API 未核验 | 影响 Skill Python 的依赖方式 | 用 VS Code Extension API 做最小公开 API POC |
| R-03 | 旧 Theme Bridge 与 C Local Bridge 可能重复 | 影响是否保留旧实现 | 对旧实现逐项记录保留、重写、移除与尚未核验的行为；C 侧使用现行插件边界 |
| R-04 | Workspace Binding 与 Editor Bridge 行为尚未在 Next 中验收 | 影响集成体验 | 分别做多窗口、手动覆盖和中央编辑区打开 POC |
| R-05 | DSH Theme 独立 Plugin 与字体 / 圆角映射依赖 DSH 原生主题能力 | 影响主题独立性与视觉一致性 | 先验证独立 Plugin，再定义可映射 token；无法映射时保留 DSH 原设置 |
| R-06 | Pack \+ C 完整安装路径及受控实例隔离尚未验证 | 影响一键安装可靠性 | 验证每窗口独立 DSH\_HOME / Profile、两个 Plugin 安装和卸载清理 |
| R-07 | Webview 与 DSH Web UI 的 Origin / Cookie 隔离可能影响本地连接 | 影响真实 Chat UI | 沿用 DSH 原生 Cookie / Session，由 C 内部 loopback Bridge 处理必要的本地转发与访问校验 |

风险与验证问题对照：R-01→Q-01，R-02→Q-02，R-03→Q-04，R-04→Q-05/Q-06，R-05→Q-07/Q-08，R-06→Q-09，R-07→Q-03。各问题的验证入口和证据要求见第 6.2～6.3 节。

## 7.3 开放问题与验证计划

| 问题 ID | 开放问题 | 影响范围 | 验证方式与证据 | 对应验收 |
| :---- | :---- | :---- | :---- | :---- |
| Q-01 | ca-mode 与 dsh-theme 能否作为两个独立 Cordis Plugin 构建、安装和升级？如 DSH 要求内部封装，是否可保持用户级独立生命周期？ | B 的目录、构建和发行 | 检查 DSH SDK / CLI 并做两个最小 Plugin POC 证据：两个 Plugin 独立构建、安装、升级与卸载记录 | TC-003、TC-004、TC-008 |
| Q-02 | Package Explorer 向 Skill Python 暴露的最小公开 API 是什么？ | A 的 Extension 依赖 | 核对 VS Code Extension API，做最小调用 POC 证据：最小公开 API POC 与 Extension Host 测试 | TC-002 |
| Q-03 | C 与 ca-mode 的内部消息如何定义 schema、版本和运行时校验？ | C / B 内部接口 | 设计消息样例并验证合法、缺字段、错误类型和越界路径 证据：消息往返与非法消息拒绝测试，证明无需独立 Package | TC-009、TC-016 |
| Q-04 | 旧 Theme Bridge 中哪些行为应保留、重写或移除？与 C Local Bridge 的边界如何收敛？ | C 的实现迁移 | 检查旧仓入口、代码路径和测试证据，列出保留、重写、移除与尚未验证的行为 证据：旧实现行为的保留、重写、移除或未验证对照 | TC-009、TC-010、TC-012 |
| Q-05 | DSH 发起的文件请求能否稳定地在 VS Code 中央编辑区打开？ | Editor Bridge | 使用 VS Code 原生 Editor API 做最小 POC，覆盖未保存文档和多窗口 证据：VS Code Editor API POC 与真实 GUI 操作记录 | TC-011 |
| Q-06 | Workspace 自动跟随、手动覆盖和恢复跟随的优先级如何定义？ | Workspace Binding | 在单窗口、多窗口和切换 Workspace 场景中做真实 GUI 测试 证据：单窗口、多窗口和手动覆盖测试 | TC-010 |
| Q-07 | dsh-theme 能否通过 DSH 原生机制独立注册、启用、升级和卸载？ | B 的主题发行 | 核验 DSH 主题扩展 API 并完成独立安装 POC 证据：DSH 原生 Theme Plugin 注册与生命周期记录 | TC-004、TC-013 |
| Q-08 | 字体继承、主题映射和统一圆角如何表达为可验证的 token / 规则？ | C 集成体验 | 形成主题映射设计，并通过真实 VS Code / DSH GUI 对比 证据：主题 token 设计、映射说明及真实 GUI 对比 | TC-012 |
| Q-09 | Extension Pack \+ C 的完整安装、升级和卸载流程如何呈现？ | 完整发行与用户体验 | 在干净环境从 Pack 安装开始，核对 C 创建实例、分别安装两个 B Plugin、呈现 B Plugin 管理与主题入口指引以及失败反馈；不为 Pack 增加运行时职责 证据：Pack 安装清单、C 受控实例及两个 B Plugin 的安装记录 | TC-008 |
| Q-10 | ca-mode 为 C 提供哪些必要的 DSH 侧内部接口？如何保持它们属于 ca-mode，而不是演变成 Companion Plugin？ | B / C 集成边界 | 先用最小 Chat、Workspace、Editor、Theme 场景列出接口；无实际需求的接口不建立 证据：ca-mode 内部接口清单、联动场景测试及插件归属核验 | TC-009、TC-010、TC-011、TC-012 |

Q-01～Q-10 是待验证的技术与交互细节。实测若要求调整既有架构决策，先由 Owner 确认，再更新对应 ADR。

# 8 工程实施与交接

实施阶段与交付 Gate

| 阶段 | 工作内容 | 进入下一阶段的条件 |
| :---- | :---- | :---- |
| 0 · 架构闭环 | 完成 ARCH / FD / ADR 文档；处理现有 Findings；完成独立盲审与整合复核 | 所有冻结前 P1 已 Verified & Closed；Owner 明确接受架构 |
| 1 · Engineering Foundation | 建立 pnpm Monorepo、TypeScript Strict、基础构建与测试配置；验证两个 DSH Plugin 的独立构建、Package Explorer API、内部消息校验和 C 的受控 DSH 实例隔离 | POC 结果与 ADR / FD 一致；不再存在未决的架构边界 |
| 2 · A 产品线 | 按独立 Extension 实现 Package Explorer、Skill Python、VS Code Theme | A 独立安装和使用验收通过；不依赖 C 或 DSH |
| 3 · B 产品线 | 按两个独立 Cordis Plugin 实现 ca-mode 与 dsh-theme | 两个 Plugin 分别安装、启用、升级和卸载；B 不依赖 VS Code |
| 4 · C 集成 | 实现 DSH for VS Code、受控实例管理、Local Bridge、真实 Chat UI、Workspace Binding、Editor Bridge、Theme / Font Mapping | C 独立使用；不接管外部 DSH；跨宿主用例逐项通过 |
| 5 · 完整安装与发行 | Extension Pack 安装 A+C；C 在受控实例中安装 B 的两个 Plugin；生成版本组合记录 | 干净环境完整安装、升级、卸载和隔离验收通过 |

实施从 main 的 Foundation 分支开始，先验证 A/B 的独立构建与安装，再接入 C 的跨宿主能力。阶段 Gate 见上表，具体任务和证据归 GitHub Issue / PR。

# 9 参考资料

GitHub 仓库：odango-chan/skill-studio-next

[https\://github.com/odango-chan/skill-studio-next](https://github.com/odango-chan/skill-studio-next)

总体架构与设计讨论：Issue \#1

[https\://github.com/odango-chan/skill-studio-next/issues/1](https://github.com/odango-chan/skill-studio-next/issues/1)

旧仓：odango-chan/dsh-skill-studio

[https\://github.com/odango-chan/dsh-skill-studio](https://github.com/odango-chan/dsh-skill-studio)

旧仓总体架构：

[https\://github.com/odango-chan/dsh-skill-studio/blob/main/docs/architecture/总体架构.md](https://github.com/odango-chan/dsh-skill-studio/blob/main/docs/architecture/%E6%80%BB%E4%BD%93%E6%9E%B6%E6%9E%84.md)

历史参考：旧仓 F00～F09 仅供核对既有行为。现行专项设计：FD-C-01《DSH for VS Code 集成体验》、FD-THEME-01《主题系统与视觉一致性》。

# 10 附录

## 10.1 附录 A｜术语表

* [**A｜VS Code Extensions**](#a-·-vs-code-extensions)： 运行于 VS Code Extension Host 的独立扩展集合，包括 Package Explorer、Skill Python、VS Code Theme 等。  
* [**B｜DSH Cordis Plugins**](#b-·-dsh-cordis-plugins)： 运行于 DSH Host 的两个独立 Plugin：ca-mode 与 dsh-theme。  
* [**C｜DSH for VS Code**](#c-·-dsh-for-vs-code)： 独立 VS Code Extension，管理自己创建的 DSH 受控实例并提供 Chat UI、Local Bridge 和跨宿主协作。  
* [**Extension Pack**](#skill-studio-extension-pack)： 可选 VS Code 组合安装入口，只包含 A 侧所需 Extensions 与 C，不包含 B Plugin，也不运行安装逻辑。  
* [**Cordis Plugin**](#b-·-dsh-cordis-plugins)： 运行于 DSH Host 的原生插件，具有独立 manifest、依赖、构建和生命周期。  
* [**ca-mode**](#fd-b-01｜ca-mode-/-dsh-studio)： DSH 侧完整 SKILL Studio 作者体验，包含 Studio UI、Source Workbench、Preview、Inspector、Agent Preset、Authoring Skills 和 Knowledge。  
* [**dsh-theme**](#fd-b-02｜dsh-theme)： 独立 DSH 原生主题 Plugin。  
* [**受控 DSH 实例**](#c-的受控实例创建流程)： 由 C 为一个 VS Code 窗口创建并拥有的 DSH 进程，使用独立 DSH\_HOME / Profile。  
* [**Local Bridge**](#3.3.1-跨宿主交互与依赖)： C 内部的本地 UI / 控制消息桥接模块，不是独立 Plugin、Manager 或消息总线。  
* [**Workspace Binding**](#5.2-工作区跟随场景)： VS Code Workspace 上下文与 C 管理的 DSH Workspace 之间的映射，不复制文件或合并 Session。  
* [**Editor Bridge**](#3.3.1-跨宿主交互与依赖)： DSH 请求 VS Code 在中央编辑区打开文件的控制路径。  
* [**FD｜功能设计**](#3.1.5-功能设计索引（fd）)： 描述用户功能行为、状态、交互、输入输出和异常；总体架构保留职责摘要，已独立抽出的 FD-C-01 与 FD-THEME-01 各以其现行文档为详细设计权威。  
* [**ADR｜架构决策记录**](#7.1-架构决策记录（adr）)： 记录架构背景、决策、影响和状态；当前使用 ARCH-D-xx 稳定编号，保存在 SSN-ARCH-001 §7。  
* [**REV / Finding / Response**](#10.2.2-评审记录与结论)： 分别表示一次评审记录、具体评审问题和追加式答复 / 整改 / 验证记录。  
* [**Bundle**](#b-·-dsh-cordis-plugins)： 如 DSH 原生工具链内部要求的技术封装格式；不代表 B 侧存在一个面向用户的组合发行单元。  
* [**Companion**](#arch-d-09｜不增加中间组织插件或独立-companion)： 旧设计中的历史称谓；v0.6 不存在独立 Companion Plugin。必要的 DSH 侧接口属于 ca-mode 内部能力。  
* [**Monorepo**](#3.2.1-代码组织与模块边界)： 单一源码仓库中管理多个独立 Extension / Plugin / Package 的组织方式。

## 10.2 附录 B｜评审与治理索引

评审报告、发现状态和整改答复统一在项目 Google Sheets 台账中查询；本附录只保留入口，不维护过期统计。

### 10.2.1 文档控制

文档编号、版本、状态、关系与来源见项目文档台账；未确定的来源和负责人以台账当前字段为准。

项目文档与评审台账：https\://docs.google.com/spreadsheets/d/1IjYXX6AriKKIjkn0Arh09vSitkuMlhLwfRCDcja3MLo/edit

### 10.2.2 评审记录与结论

每条记录代表一轮正式评审，展示基线、阶段、评审者、结论和独立复核标识；Final 仅表示报告已定稿，不等于设计获批。

* [既往架构复核记录请在项目评审台账中按 REV-SSN-ARCH-001 检索。](https://app.notion.com/p/4334ad8c50f6811b9ea3f0515b0bb9b1)  
* [REV-SSN-ARCH-001-INDEPENDENT-02｜总体架构设计 v0.6｜非作者独立评审（报告 A）](https://app.notion.com/p/4344ad8c50f6812f89e7dbce0d177ac5)：当前架构方向可接受、状态机实例 PASS，迁移前页面的实际视觉验收 NOT\_RUN。  
* [历史整合复核报告 REV-SSN-ARCH-001-INTEGRATION-01 记录了当时各项架构 Finding 的验证结果；具体问题状态以后续台账为准。](https://app.notion.com/p/4344ad8c50f6810bb94deacec3848955)

此前报告 A/B 曾因迁移前页面的视觉证据不足而保持未通过状态。这是当时的结论，后续复核不能据此自动判定本版 PASS。

[评审报告与复核历史](https://app.notion.com/p/4334ad8c50f681ca8fedf5eb01068464)

### 10.2.3 Findings｜评审问题

现行问题数量、优先级和处理状态见项目 Google Sheets 台账的 Findings 工作表。旧批次的数量快照不在架构正文中重复维护。

### 10.2.4 Responses｜整改答复与验证

整改与复核证据见项目 Google Sheets 台账 Responses；技术验收以对应测试记录为准，未执行项仍为 NOT\_RUN。

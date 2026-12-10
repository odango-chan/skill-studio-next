## 目的

在新仓建立总体架构讨论入口。当前只记录聊天中已经形成的产品边界、架构原则、总体逻辑图和待核对问题；**本 Issue 是讨论稿，不代表架构已经冻结**。

本阶段只评审总体逻辑，不创建正式架构文档、不拆详细设计、不改代码、不创建 PR。评审通过后，再逐层展开 A、B、集成和发行部署架构。

## 一、顶层产品决策

### 1. A、B 是两个可独立使用的产品模块

- **A：VS Code Studio**。可以独立开发、安装和使用，基于 VS Code 原生 IDE 能力提供 SKILL Package 浏览、管理和开发体验。
- **B：DSH Studio**。可以独立开发、安装和使用，基于 DSH 原生插件与 Agent 能力提供 SKILL 作者工作流。
- **最终目标形态：SKILL Studio = A + B**。A 是主发行入口，完整产品交付时组合交付 A 和 B；但 A、B 不形成运行时依赖，任何一方都不要求另一方必须运行。

### 2. 主题属于正式产品交付

- VS Code Theme 属于 A。
- DSH Theme 属于 B。
- 完整 A+B 组合发行时，两套主题都随产品提供。
- 两套主题仍然是独立发布、独立安装、可单独使用的主题扩展/插件；组合交付不意味着强制启用或强制主题同步。

### 3. VS Code Extension Pack 不是完整产品发行器

- VS Code Extension Pack 只负责组合安装 A 内部的 VS Code Extensions。
- 它不能直接安装 DSH 原生插件、Agent Preset 或 Knowledge。
- A 主发行入口如何协调 A 的 VS Code 扩展与 B 的 DSH 插件部署，属于完整产品发行/安装设计，需要后续单独确认；不能把 VS Code Extension Pack 误画成跨生态安装器。

## 二、A / B 的当前逻辑组成

### A · VS Code Studio

- **Package Explorer**：独立发布的 VS Code Extension，提供 Package / Resource 的只读浏览与导航。
- **Skill Python**：独立发布的 VS Code Extension，提供 SKILL 领域专用功能；它不是通用 Python IDE，不负责 Python Runtime，也不承担 Procedure 执行。
- **VS Code Theme**：独立发布的 VS Code 主题扩展。
- **VS Code Extension Pack**：A 内部的组合安装入口，不是运行时业务模块。

依赖方向必须明确：**Skill Python → Package Explorer**（Skill Python 依赖 Package Explorer）。Package Explorer 即使不安装 Skill Python，也应能独立只读使用。

### B · DSH Studio

- **DSH Cordis Plugin Bundle**：DSH 原生 UI / 交互扩展，提供 Studio 交互体验。Bundle 内部具体插件清单以旧仓库实际设计和代码核对为准，本 Issue 不臆测其内部组成。
- **CA Mode**：DSH 原生 Agent 作者模式，与 VS Code 无关。其逻辑组成包括 Agent Preset，以及所需的 Authoring Skills、Knowledge / 公共规范等资源。SKILL 生成与维护是 CA Mode 的工作流结果，不是与 Cordis Bundle 并列的第三个插件。
- **DSH Theme**：独立发布的 DSH 原生主题插件。

CA Mode 不依赖 VS Code Extension、VS Code Companion 或 VS Code Chat。


## 插件清单与架构图的演进表达

项目会持续演进，当前插件清单和架构图**不要求穷举未来所有扩展**。

- 已确定职责、边界和宿主的组件，使用明确名称表示。
- 已知某个生态未来会继续增加插件，但具体名称和职责尚未确定时，使用 **`…`** 作为开放式占位符，例如“其他 VS Code Extensions …”或“其他 DSH Plugins …”。
- 如果某类能力已确定需要，但还不能确定它最终是独立插件、Bundle 内部模块还是 Agent 资源，标记为“待定义”，不要提前画成独立发布单元。
- 省略号只是“该集合可继续扩展”的表达，不代表一个真实插件、Package、依赖或运行时模块。
- 不为占位符绘制未经确认的依赖箭头、调用关系或部署关系；待具体组件定义后再补充。
- 每张分层图只展开当前已知且与该层有关的内容，未定义部分保留省略号，不为了图面完整而虚构清单。
- 随项目演进，可以增加、拆分、合并或移除具体插件；只要不改变已确认的上层产品边界，就不要求重画所有上层图。


## 三、可选集成与个人体验增强

以下能力不属于 A 或 B 的核心运行前置条件，不得绑架两个独立产品：

- **DSH for VS Code**：VS Code 侧集成扩展，包含 DSH Chat View / Invoker、受管本地 DSH 实例启动与连接等能力。这里的 Invoker 指当前 DSH Chat View / 调用入口，不应误称为 VS Code 原生 Copilot Chat Participant 或 Language Model Provider。
- **Local Bridge**：轻量本地桥接模块，负责必要的 UI 连接/转发及控制消息协调。它是集成扩展内部模块，不是新的独立产品或消息总线。
- **DSH Companion**：部署在本地 DSH 中的 DSH 原生集成插件，配合 VS Code 集成扩展响应来自 VS Code 的集成请求。它与 CA Mode 是不同职责；其与现有 Theme Bridge / Cordis Plugin Bundle 的具体边界，需要在集成架构图中核对，不能提前重复建设。
- **Workspace Binding**：可选地将 VS Code 当前工作区上下文传递给 DSH。
- **IDE Bridge**：可选地由 DSH 请求 VS Code 在中央编辑区打开文档。
- **Theme Sync**：可选地将 VS Code 当前主题状态传给 DSH Theme。两套主题独立使用时不要求彼此存在。

### 集成能力状态（当前讨论基线，后续需以新仓实现核实）

- 已有实现/验收基础：VS Code 中真实 DSH Chat UI / 调用入口、受管本地 DSH 启动与连接、DSH 插件随集成扩展部署、主题桥接/同步的既有实现。
- 待设计或验证：Workspace 自动跟随及手动覆盖、DSH 请求在 VS Code 中央编辑器打开文档、未保存编辑冲突处理。
- UI Webview 与本地 DSH 之间如确实存在源隔离/传输问题，可以保留最小 loopback 转发；这不意味着要建设认证平台。

## 四、Demo First：顶层架构原则

本项目是**本地 Demo 性质**，优先完成可演示、可理解、可验证的端到端使用闭环。只实现演示闭环所必需的复杂度。

1. **本地优先**：仅考虑本机使用；服务只监听 loopback，不设计远程部署。
2. **不做生产平台化**：不考虑多用户、多租户、集群、远程服务治理。
3. **不提前建设认证体系**：暂不建设独立认证、授权、Token 管理服务。若 Webview 源隔离确实要求代理，只保留最小本地转发；若 DSH 当前强制登录 / Cookie，优先研究 Demo 简化运行方式，不在 Studio 中重建认证体系。
4. **不建设消息总线**：Local Bridge 直接传递少量明确的本地控制消息，不引入通用消息总线、事件平台或独立中间件服务。
5. **不做复杂 DFX**：不为 Demo 设计复杂容错、降级、重试、监控、审计或恢复体系；错误明确暴露，避免静默吞错。
6. **不做旧版兼容**：不迁移旧架构包袱，不维护兼容层；以新架构和当前目标为准。
7. **复用宿主能力**：不自建 IDE、编辑器、文件浏览器、主题引擎、Agent、Python Runtime 或 Compiler；优先使用 VS Code / DSH 原生能力。
8. **独立性优先**：A、B 和各自主题可以独立使用；可选集成失败不得影响 A、B 的核心功能。
9. **真实文件为事实来源**：本地项目目录中的 SKILL Package / References / Scripts / Schemas 是共享文件资产，不复制出第二套 Package 存储。

### Workspace 术语约束

必须区分：
- VS Code Workspace：VS Code 当前打开的工作区上下文。
- DSH Workspace / Session：DSH 自身的工作区与会话上下文。
- Local Project Files：两边可能共同访问的本地项目文件与目录。

共享的是实际本地文件资产，不意味着 VS Code Workspace 与 DSH Workspace / Session 是同一个对象。Workspace Binding 是可选集成行为，负责传递或映射上下文，不负责复制/同步文件。

## 五、总体逻辑架构图（讨论稿）

```mermaid
flowchart TB
    RELEASE["SKILL STUDIO · 完整发行形态<br/>A + B 组合交付 · A 为主发行入口"]

    subgraph CORE["核心产品：A、B 可独立开发、安装和使用"]
      direction LR

      subgraph A["A · VS Code Studio"]
        direction TB
        PE["Package Explorer<br/>独立只读 Extension"]
        PY["Skill Python<br/>SKILL 领域专用 Extension"]
        VT["VS Code Theme<br/>独立 Theme Extension"]
        PACK["VS Code Extension Pack<br/>仅组合安装 A 内 VS Code 扩展"]
        A_MORE["…<br/>其他 VS Code Extensions（按需定义）"]
        PY -->|"依赖"| PE
        PACK -.-> PE
        PACK -.-> PY
        PACK -.-> VT
      end

      subgraph B["B · DSH Studio"]
        direction TB
        CORDIS["DSH Cordis Plugin Bundle<br/>DSH 原生交互/UI 扩展"]
        CA["CA Mode<br/>DSH 原生 Agent 作者模式"]
        RES["Agent Preset / Authoring Skills<br/>Knowledge / 公共规范"]
        DT["DSH Theme<br/>独立 DSH Theme Plugin"]
        B_MORE["…<br/>其他 DSH Plugins / Agent 资源（按需定义）"]
        CA --> RES
      end
    end

    RELEASE -->|"组合交付"| A
    RELEASE -->|"组合部署"| B

    subgraph OPTIONAL["可选集成与个人体验增强（非核心依赖）"]
      direction LR
      EXT["DSH for VS Code<br/>Chat View / Invoker"]
      BRIDGE["Local Bridge<br/>最小本地 UI 转发与控制消息"]
      COMP["DSH Companion<br/>DSH 原生集成插件"]
      EXT --> BRIDGE
      EXT -.->|"部署 / 管理"| COMP
      BRIDGE <-->|"本地控制消息"| COMP
    end

    subgraph HOSTS["本地运行环境"]
      direction LR
      VS["VS Code Host"]
      DSH["DSH Host"]
    end

    subgraph DATA["本地数据"]
      FS[("Local Project Files<br/>SKILL Packages / References / Scripts / Schemas")]
    end

    PE --> VS
    PY --> VS
    VT --> VS
    CORDIS --> DSH
    CA --> DSH
    DT --> DSH

    EXT -.-> VS
    EXT <-->|"本地 DSH UI 连接"| DSH
    COMP -.-> DSH
    BRIDGE -.->|"可选 Workspace / Editor 控制"| VS
    BRIDGE -.->|"可选 Workspace / Theme 控制"| DSH

    VS <-->|"读取 / 编辑"| FS
    DSH <-->|"读取 / 生成"| FS
```

## 六、架构图体系与评审状态

本 Issue 以五张互相衔接、各自回答不同问题的架构图表达总体设计：

1. **图 1：总体产品架构**——A、B、完整产品交付、可选集成、本地 Host 和文件资产。
2. **图 2：A · VS Code Studio**——VS Code Extensions、Extension Pack、依赖方向、VS Code 原生 API。
3. **图 3：B · DSH Studio**——Cordis Bundle、Host / Client、CA Mode Agent Preset、Authoring Skills / Knowledge、DSH Theme。
4. **图 4：VS Code ↔ DSH 集成**——DSH for VS Code、Local Bridge、DSH Companion、Workspace / Theme / Editor 控制消息。
5. **图 5：发行与部署**——A 主发行入口、A+B 组合、两套原生安装机制、可选 Companion 部署和轻量版本记录。

各图是逻辑架构视图，不要求穷举所有未来插件，也不展开类、函数、API 字段或代码目录。未定义组件使用省略号或“待定义”。

当前五图均已有讨论稿；图 2、图 3 依据旧仓设计与代码核对，图 4、图 5 已补充集成和发行边界。**五图整体仍属于评审稿，尚未冻结，也不代表所有目标能力已经实现。**

## 七、本轮需要评审 / 尚待核对

- [ ] 确认 A、B 的产品边界及独立使用原则。
- [ ] 确认 A+B 是完整交付形态，A 是主发行入口。
- [ ] 确认两套 Theme 属于正式组合交付，但可独立安装/使用。
- [ ] 确认 Skill Python → Package Explorer 的依赖方向。
- [ ] 确认未定义的插件/能力使用省略号或“待定义”表达，不虚构名称、职责、依赖或发布单元。
- [ ] 从旧仓实际设计与代码核实 DSH Cordis Plugin Bundle 内部插件清单。
- [ ] 核实 DSH Companion 与既有 Theme Bridge / Cordis Plugin Bundle 的边界，避免重复插件。
- [ ] 核实 A 主发行入口组合交付 B 的具体机制；不得把 VS Code Extension Pack 当成 DSH 插件安装器。
- [ ] 确认 Workspace Binding 仅传递/映射上下文，不混淆 VS Code Workspace、DSH Workspace / Session 与本地文件目录。
- [ ] 确认 Local Bridge 仅为本地 Demo 所需的轻量桥接，不引入认证平台、消息总线或复杂服务治理。
- [ ] 逐项核实集成能力的已实现 / 待实现状态，不能将设计目标写成已实现。

## 八、明确不在本 Issue 范围内

- 不创建正式架构设计文档。
- 不确定具体 TypeScript 目录结构、类、接口和 API。
- 不确定插件内部全部实现细节。
- 不创建详细设计或实施 PR。
- 不修改代码、分支、发布物或旧仓库。
- 不引入兼容层、生产级认证、远程部署、多租户或复杂 DFX。

**完成标准：** 总体产品边界、组合发行关系、插件依赖方向、可选集成边界和 Demo First 原则通过评审；之后再分别展开 A、B、集成、发行部署架构图。

---

## 图 2：A · VS Code Studio 产品架构（评审稿）

### 1. 组件与职责

- **Package Explorer**：独立发布的 VS Code Extension，提供 Package / Resource 的只读浏览、导航及基础扩展接口；不依赖 Skill Python。
- **Skill Python**：独立发布的 VS Code Extension，提供 SKILL 领域专用功能；通过 Package Explorer 提供的接口扩展基础能力。它不是通用 Python IDE，也不负责 Python Runtime 或 Procedure 执行。
- **VS Code Theme**：独立发布的 VS Code Theme Extension，使用 VS Code 原生主题贡献机制。
- **VS Code Extension Pack**：只负责组合安装 A 内的 VS Code Extensions，不是运行时业务组件，也不负责安装 DSH 插件。
- **…**：允许未来增加其他 VS Code Extensions；未定义组件不提前命名或虚构依赖。

### 2. 依赖与宿主边界

- 依赖方向为 **Skill Python → Package Explorer**。
- Package Explorer 可独立安装、独立只读使用。
- VS Code 扩展使用 VS Code 原生 Extension Host、Workspace API、View / Command API 等能力。
- VS Code Theme 使用 VS Code 原生 Theme Contribution，不作为普通文件业务扩展访问 Workspace。
- Extension Pack 的“包含/安装关系”与 Skill Python 的“运行时接口依赖”是两种不同关系。

### 3. 图 2 逻辑图

```mermaid
flowchart TB
  subgraph A["A · VS Code Studio"]
    direction TB
    subgraph EXT["独立发布的 VS Code Extensions"]
      direction LR
      PE["Package Explorer<br/>只读浏览 / 导航 / 基础接口"]
      PY["Skill Python<br/>SKILL 领域专用功能"]
      VT["VS Code Theme<br/>独立主题扩展"]
      MORE["…<br/>未来 VS Code Extensions"]
      PY -->|"接口依赖"| PE
    end
    PACK["VS Code Extension Pack<br/>仅组合安装 A 内扩展"]
    PACK -.->|"包含 / 安装"| PE
    PACK -.->|"包含 / 安装"| PY
    PACK -.->|"包含 / 安装"| VT
  end

  subgraph HOST["VS Code Host"]
    direction LR
    API["Extension Host / VS Code APIs"]
    THEME["Theme Contribution"]
  end

  FILES[("Local Project Files<br/>SKILL Packages / References / Scripts / Schemas")]

  PE --> API
  PY --> API
  VT --> THEME
  PE -->|"Workspace API"| FILES
  PY -->|"Workspace API"| FILES
```

**边界说明：** DSH for VS Code 属于可选集成，留在图 4；不把它混入 A 的核心 Extension Pack。

---

## 图 3：B · DSH Studio 产品架构（评审稿）

### 1. DSH Cordis Plugin Bundle 的组成

旧仓已有的 Bundle 结构表明，B 不是若干平级业务插件的简单集合。需要区分 Bundle 交付容器、Cordis Plugin 执行面和 Agent 资源：

- **DSH Cordis Plugin Bundle**：B 的主要 DSH 原生交付单元。
- **Cordis Plugin：`skill-studio`**：Bundle 中的插件，包含 Host Half（`skill-studio-host`）和 Client Half（`skill-studio-client`）。
- **Host Half**：负责插件 Host 侧注册及生命周期相关工作。
- **Client Half**：承载 Studio 交互界面，包括 StudioHome、Workspace / Skill Navigator、Source 和 Preview 等界面能力。
- **CA Mode Agent Preset**：由 Bundle 提供/注册的 DSH 原生作者模式配置；它不是另一个 Agent，也不是 VS Code 功能。
- **`ca-skill-author`**：随 Bundle 提供的 Authoring Skill，供 CA Mode 使用。
- **…**：其他 Authoring Skills / Knowledge / 公共规范可按需要增加；未定义项不提前虚构。
- **DSH Theme**：B 的正式交付内容，但保持独立 DSH Native Plugin 边界，不与 Cordis Bundle 或 Companion 合并。

### 2. 关系约束

- Host Half 和 Client Half 是同一 Cordis Plugin 的两个执行面，不是两个独立产品。
- CA Mode Agent Preset 与 `ca-skill-author` 是由 Bundle 提供的 Agent 配置/资源；不能因此把它们误画成 Cordis Plugin 内部的普通 UI 模块。
- CA Mode 使用 DSH 原生 Agent、Session、Tools、Permission 等平台能力，不自建 Agent Loop。
- SKILL 生成与维护是 CA Mode 工作流的结果，不是一个额外的并列插件。
- DSH Theme 独立于 Studio Bundle；VS Code Companion 是图 4 的可选集成组件，不属于 B 核心。
- DSH Theme 的独立发布属于 Next 目标边界；旧仓主题应用代码曾与 Companion 集成代码存在关联，不能把旧实现状态误写成已完成独立发布。

### 3. 图 3 逻辑图

```mermaid
flowchart TB
  subgraph B["B · DSH Studio"]
    direction TB

    subgraph BUNDLE["DSH Cordis Plugin Bundle"]
      direction TB

      subgraph CORDIS["Cordis Plugin：skill-studio"]
        direction LR
        HOST["Host Half<br/>skill-studio-host<br/>注册 / 生命周期"]
        CLIENT["Client Half<br/>skill-studio-client"]
        HOST --- CLIENT
        CLIENT --> HOME["StudioHome"]
        CLIENT --> NAV["Workspace / Skill Navigator"]
        CLIENT --> SOURCE["Source"]
        CLIENT --> PREVIEW["Preview"]
      end

      subgraph CA["CA Mode 资源"]
        PRESET["CA Mode Agent Preset"]
        AUTHOR["ca-skill-author<br/>Authoring Skill"]
        KNOWLEDGE["…<br/>其他 Knowledge / Authoring Skills"]
        PRESET -->|"使用"| AUTHOR
        PRESET -.->|"按需扩展"| KNOWLEDGE
      end
    end

    THEME["DSH Theme<br/>独立 DSH Native Plugin"]
    MORE["…<br/>其他 DSH Plugins"]
  end

  subgraph DSH["DSH Host 原生平台"]
    PLUGIN_API["Cordis / Plugin / Bundle Lifecycle"]
    AGENT["Agent / Session / Tools / Permission"]
    WORKSPACE["Workspace / File Services"]
    THEME_API["DSH Theme Capability"]
  end

  HOST --> PLUGIN_API
  PRESET --> AGENT
  AUTHOR --> AGENT
  NAV --> WORKSPACE
  SOURCE --> WORKSPACE
  PREVIEW --> WORKSPACE
  THEME --> THEME_API
```

### 4. 旧仓核对依据

- [旧仓总体架构](https://github.com/odango-chan/dsh-skill-studio/blob/main/docs/architecture/总体架构.md)
- [F00 · DSH Platform Integration](https://github.com/odango-chan/dsh-skill-studio/blob/main/docs/FD/F00%20DSH%20Platform%20Integration.md)
- [F01 · DSH Workspace & Skill Navigator](https://github.com/odango-chan/dsh-skill-studio/blob/main/docs/FD/F01%20DSH%20Workspace%20%26%20Skill%20Navigator.md)
- [F02 · Source Workbench](https://github.com/odango-chan/dsh-skill-studio/blob/main/docs/FD/F02%20Source%20Workbench.md)
- [F03 · Preview & Inspector](https://github.com/odango-chan/dsh-skill-studio/blob/main/docs/FD/F03%20Preview%20%26%20Inspector.md)
- [F04 · CA Mode Authoring System](https://github.com/odango-chan/dsh-skill-studio/blob/main/docs/FD/F04%20CA%20Mode%20Authoring%20System.md)
- [Cordis Bundle Manifest](https://github.com/odango-chan/dsh-skill-studio/blob/main/packages/skill-studio/cordis.patch.yml)

---

## 图 4：VS Code ↔ DSH 集成架构（评审结论）

### 1. 集成定位

A（VS Code Studio）和 B（DSH Studio）仍然可以独立开发、安装和使用。此处讨论的是可选的本地集成能力，不构成 A 或 B 的核心运行前置条件。

集成目标是在 VS Code 场景下复用真实 DSH，而不是在 VS Code 中重建 Agent、Session、Tools、权限或 DSH UI。

### 2. 组件归属与职责

#### VS Code 侧：DSH for VS Code Extension

以下均属于同一个 VS Code Extension 的内部模块，不是额外独立发布的插件：

- **DSH Chat View / Invoker**：在 VS Code Secondary Side Bar 承载真实 DSH Web UI，并提供打开入口。这里的 Invoker 指当前 DSH Chat View / 调用入口，不是 VS Code 原生 Copilot Chat Participant 或 Language Model Provider。
- **Process Manager**：管理本地 DSH 实例的启动、停止和必要的插件部署。
- **Local Bridge**：轻量本地桥接模块，承担必要的 DSH UI 转发和控制消息传递；不是独立服务、消息总线或通用中间件平台。
- **Workspace Binding**：把 VS Code 当前 Workspace 上下文传递/映射给 DSH；允许后续支持跟随与手动覆盖。
- **Editor Bridge**：接收来自 DSH 的文件打开请求，并调用 VS Code 原生 Editor API。

#### DSH 侧：运行于本地 DSH Host 的原生插件

- **DSH Companion**：部署在本地 DSH Host 内的 DSH 原生集成插件，负责接收/发出 VS Code 集成控制消息。它不运行在 VS Code Extension Host 内，也不属于 CA Mode。
- **DSH Theme**：独立 DSH 原生主题插件，负责 DSH 主题应用。目标职责上与 Companion 分离；Companion 负责集成控制响应，不承担主题引擎职责。
- **DSH Studio Bundle**：继续提供 Studio UI 和 CA Mode 等 B 产品能力，不因为 VS Code 集成而改变其独立使用属性。

Companion 的安装/部署关系与它运行时收发消息的关系必须分开表达：由 DSH for VS Code 在集成场景下按需部署到本地 DSH，但实际运行位置是 DSH Host。

### 3. 消息与数据流

- **DSH UI**：DSH Chat View ↔ Local Bridge ↔ 本地 DSH Web UI / Server。仅保留满足 Webview 与本地 DSH 通信所需的最小转发。
- **DSH → VS Code 控制消息**：DSH Companion → Local Bridge → Editor Bridge → VS Code 原生 API。例如请求在中央编辑区打开文件。
- **VS Code → DSH 上下文消息**：VS Code Workspace API → Workspace Binding → Local Bridge → DSH Companion → DSH Workspace API。
- **主题同步**：VS Code Theme 状态 → Local Bridge → DSH Companion → DSH Theme API。两套主题本身独立运行；同步是可选体验，不是主题之间的依赖。
- **文件访问**：VS Code 与 DSH 可访问同一份本地项目文件。共享的是 Local Project Files，不代表 VS Code Workspace、DSH Workspace 或 DSH Session 是同一个对象。

### 4. 三类对象必须区分

| 对象 | 所属 | 含义 |
|---|---|---|
| VS Code Workspace | VS Code | VS Code 当前打开的工作区上下文 |
| DSH Workspace / Session | DSH | DSH 自己的工作区与会话上下文 |
| Local Project Files | 本地文件系统 | SKILL Packages、References、Scripts、Schemas 等真实文件资产 |

Workspace Binding 只负责上下文传递/映射，不合并两个 Workspace，不复制出第二套 Package 存储。

### 5. 认证与本地通信原则

**不建设 Studio 自己的认证体系。**

- 不建设独立认证服务、Token 管理服务或多用户授权体系。
- DSH 原生 Cookie / Session 如果是当前 DSH 正常运行所必需的，则沿用 DSH 自身机制。
- 不通过 Studio 重建认证，也不为了“取消认证”而绕过 DSH 必要的原生机制。
- 服务仅监听本机 loopback，不设计远程访问。
- 如 Webview 源隔离确实需要代理，只保留最小本地转发。
- 不建设消息总线、独立中间件服务或复杂服务治理。

### 6. 图 4 逻辑图

```mermaid
flowchart TB
    subgraph VS["VS Code Host"]
      direction TB
      subgraph EXT["DSH for VS Code Extension"]
        direction TB
        CHAT["DSH Chat View / Invoker"]
        PM["Process Manager"]
        BRIDGE["Local Bridge<br/>最小 UI 转发 + 控制消息"]
        WB["Workspace Binding"]
        EB["Editor Bridge"]
      end
      VSW["VS Code Workspace API"]
      EDITOR["VS Code Editor API"]
      VST["VS Code Theme 状态"]
    end

    subgraph DSH["Local DSH Host"]
      direction TB
      WEB["DSH Web UI / Server"]
      subgraph PLUGINS["DSH Native Plugins"]
        COMP["DSH Companion<br/>IDE 集成控制响应"]
        STUDIO["DSH Studio Bundle"]
        THEME["DSH Theme<br/>主题应用"]
      end
      DSW["DSH Workspace API"]
      AGENT["Agent / Session / Tools"]
    end

    FILES[("Local Project Files<br/>SKILL Packages / References / Scripts / Schemas")]

    PM -->|"启动 / 停止 / 按需部署 Companion"| WEB
    CHAT <-->|"UI 请求 / 响应"| BRIDGE
    BRIDGE <-->|"本地 UI 转发"| WEB

    COMP <-->|"控制消息"| BRIDGE
    VSW --> WB
    WB --> BRIDGE
    BRIDGE --> COMP
    COMP --> DSW

    COMP --> BRIDGE
    BRIDGE --> EB
    EB --> EDITOR

    VST --> BRIDGE
    BRIDGE --> COMP
    COMP --> THEME

    STUDIO --> AGENT
    VSW <-->|"文件访问"| FILES
    DSW <-->|"文件访问"| FILES
```

### 7. 实现状态（必须区分事实与目标）

| 能力 | 当前状态 |
|---|---|
| VS Code Secondary Side Bar 承载真实 DSH Web UI | 已有实现与 GUI 验收 |
| 真实 DSH Agent 回复 / Chat 交互 | 已有实现与验收 |
| 本地受管 DSH 实例启动与连接 | 已有实现基础 |
| Loopback UI 转发 | 已有实现与验收基础 |
| 主题桥接 / 同步 | 旧实现已有基础；Next 需按 Companion 与 Theme 的目标职责重新整理 |
| Workspace 自动跟随、手动覆盖 | 待实现 / 验证 |
| DSH 请求在 VS Code 中央编辑器打开文档 | 待实现 / 验证 |
| 未保存编辑状态、重复打开和多窗口边界 | 待详细设计与验证 |

### 8. 本图明确不做的事情

- 不把 Chat View、Process Manager、Local Bridge 拆成多个独立产品。
- 不把 Companion 放进 VS Code Extension Host；它是 DSH Host 内的原生插件。
- 不让 Companion 兼任 DSH Theme 引擎。
- 不建设认证平台、Token 服务、消息总线或独立中间件服务。
- 不让可选集成成为 A 或 B 的运行前置条件。
- 不在本 Issue 中展开具体类、API、协议字段或代码目录；这些留待总体架构评审通过后逐层设计。

### 9. 图 4 评审检查项

- [ ] Chat View / Invoker 明确归属 DSH for VS Code Extension。
- [ ] Companion 明确运行于 DSH Host，且与 CA Mode 分离。
- [ ] DSH → VS Code 的控制消息经过 Companion → Local Bridge → Editor Bridge。
- [ ] VS Code → DSH 的 Workspace / Theme 上下文经过 Local Bridge 转发。
- [ ] Companion 与 DSH Theme 职责分离。
- [ ] VS Code Workspace、DSH Workspace / Session、Local Project Files 三者不混淆。
- [ ] 安装/部署关系与运行/消息关系分开表达。
- [ ] 不建设独立认证体系；沿用 DSH 必要的原生机制。
- [ ] 集成保持可选，A、B 独立使用不受影响。


---

## 图 5：发行与部署架构（修正版评审稿）

### 1. 发行目标与边界

完整产品目标形态为 **SKILL Studio = A + B**，A 是用户获取完整发行组合的主入口。A、B 仍然是两个独立产品，各自可以独立开发、发布、安装、升级和使用。

这里的“A 主发行入口”表示完整产品的发行入口/组合说明由 A 侧承接，**不表示 VS Code Extension Pack 可以安装或管理 DSH 插件**，也不表示 A、B 形成运行时依赖。

### 2. 发行单元

#### A · VS Code Studio

| 发行单元 | 形态 | 发行 / 安装职责 |
|---|---|---|
| Package Explorer | 独立 VS Code Extension | 可独立安装；提供 Package / Resource 只读浏览与基础接口 |
| Skill Python | 独立 VS Code Extension | 可独立发布；运行时依赖 Package Explorer |
| VS Code Theme | 独立 VS Code Theme Extension | 可独立安装和使用 |
| VS Code Extension Pack | VS Code 扩展组合清单 | 只组合安装 A 内的 VS Code 扩展，不管理 DSH 插件 |

Extension Pack 可将 Package Explorer、Skill Python、VS Code Theme 纳入 A 的默认组合；用户仍可按需禁用或单独安装其中的扩展。Pack 本身不是运行时业务组件。

#### B · DSH Studio

| 发行单元 | 形态 | 发行 / 安装职责 |
|---|---|---|
| DSH Cordis Plugin Bundle | DSH 原生 Plugin Bundle | 提供 Studio Host / Client、CA Mode Agent Preset 和随包 Authoring Skill 等已定义内容 |
| DSH Theme | 独立 DSH Native Plugin（目标形态） | 独立于 Cordis Bundle 发布、安装和启用 |
| … | 按需定义 | 未来 DSH Plugins / Agent 资源不提前虚构 |

DSH Cordis Bundle 使用 DSH 自身的原生插件安装机制。DSH Theme 虽属于 B 的正式产品交付，但不因此并入 Cordis Bundle；它保持独立插件边界。

#### 可选集成发行单元（不属于 A+B 核心必装集合）

| 发行单元 | 宿主 | 发行 / 部署职责 |
|---|---|---|
| DSH for VS Code | VS Code Extension | 提供 DSH Chat View / Invoker 及本地集成能力 |
| DSH Companion | DSH Native Plugin | 集成启用时按需部署到本地 DSH Host |

DSH Companion 不属于 CA Mode，也不是 A 或 B 独立使用的前置条件。它由集成扩展在需要集成时部署，但运行于 DSH Host。

### 3. 完整发行组合的含义

完整发行组合至少明确包含：

- A：Package Explorer、Skill Python、VS Code Theme，以及 A 内部 Extension Pack。
- B：DSH Cordis Plugin Bundle、DSH Theme。
- 可选集成：DSH for VS Code 与 DSH Companion，不默认纳入核心必装集合。

**完整发行组合定义是轻量的发行记录，不是新建一套安装管理平台。**

它只需要记录：
- 本次完整发行包含哪些 A / B 发行单元；
- 各发行单元的具体版本或构建标识；
- 用户分别通过哪个原生机制安装；
- 必要的安装顺序或简短操作说明。

它可以由简单的 Release 页面、清单文件或发行说明承载，具体载体待实现阶段按最简单方式确定。不建设常驻服务、不建设跨生态包管理器、不负责运行时协调。

### 4. 安装与部署关系

- **A 的安装**：通过 VS Code 自身的 Extension 安装机制；Extension Pack 只负责组合 A 内扩展。
- **B 的安装**：通过 DSH 自身的原生 Plugin / Bundle 安装机制；不由 VS Code Extension Pack 代装。
- **完整 A+B 交付**：发行入口提供 A 与 B 的完整发行物及各自原生安装说明；是否能进一步简化为一步式操作，留待验证 DSH 原生安装能力后决定，不为此提前开发通用安装器。
- **可选集成**：用户启用 DSH for VS Code 集成后，由其按需将 DSH Companion 部署到本地 DSH Host。
- **主题**：VS Code Theme 由 VS Code 安装和管理；DSH Theme 由 DSH 安装和管理。完整发行同时提供两者，但不强制启用，也不要求主题同步。

### 5. 版本与升级原则

- 各独立发行单元保留自己的版本 / 构建标识。
- 每次完整 A+B 发行只需记录一个经过验证的版本组合，便于复现 Demo。
- A、B 及其独立插件仍按各自宿主的原生机制升级。
- 不建设复杂兼容性矩阵、跨生态自动升级协调器或旧版本兼容层。
- 组合版本记录用于说明“这次验证过哪些版本一起工作”，不形成 A 对 B 的运行时版本依赖。

### 6. 图 5 逻辑图

```mermaid
flowchart TB
    ENTRY["SKILL Studio 完整发行入口<br/>A 为主入口 · 提供 A + B 发行组合说明"]
    RECORD["轻量发行组合记录<br/>A / B 发行单元 + 版本 + 原生安装说明<br/>不是安装管理服务"]

    ENTRY --> RECORD

    subgraph A["A · VS Code Studio"]
      direction TB
      PACK["VS Code Extension Pack<br/>仅组合 A 内 VS Code 扩展"]
      PE["Package Explorer<br/>独立 VS Code Extension"]
      PY["Skill Python<br/>独立 VS Code Extension"]
      VT["VS Code Theme<br/>独立 Theme Extension"]
      AMORE["…<br/>其他 VS Code Extensions"]
      PACK -.->|"组合安装"| PE
      PACK -.->|"组合安装"| PY
      PACK -.->|"组合安装"| VT
      PY -->|"运行依赖"| PE
    end

    subgraph B["B · DSH Studio"]
      direction TB
      BUNDLE["DSH Cordis Plugin Bundle<br/>Studio Host / Client<br/>CA Mode Preset / Authoring Skill"]
      DT["DSH Theme<br/>独立 DSH Native Plugin"]
      BMORE["…<br/>其他 DSH Plugins / Agent 资源"]
    end

    subgraph OPTIONAL["可选集成 · 非核心必装"]
      direction TB
      VSCEXT["DSH for VS Code<br/>独立 VS Code Extension"]
      COMP["DSH Companion<br/>独立 DSH Native Plugin"]
      VSCEXT -.->|"集成启用时按需部署"| COMP
    end

    RECORD -.->|"列入本次发行组合"| A
    RECORD -.->|"列入本次发行组合"| B

    subgraph HOSTS["本地运行宿主"]
      direction LR
      VS["VS Code Host<br/>使用 VS Code 原生安装机制"]
      DSH["Local DSH Host<br/>使用 DSH 原生 Plugin 机制"]
    end

    PE --> VS
    PY --> VS
    VT --> VS
    BUNDLE --> DSH
    DT --> DSH
    VSCEXT --> VS
    COMP --> DSH

    classDef a fill:#e8f1ff,stroke:#5285c5,color:#183c66
    classDef b fill:#e8f5ed,stroke:#52936b,color:#245337
    classDef optional fill:#fff4df,stroke:#bd9148,color:#63491c
    classDef record fill:#f0edf9,stroke:#8876b4,color:#493c68

    class PACK,PE,PY,VT,AMORE a
    class BUNDLE,DT,BMORE b
    class VSCEXT,COMP optional
    class ENTRY,RECORD record
```

### 7. 当前实现状态与目标形态的区别

| 项目 | 当前已知情况 | Next 目标 |
|---|---|---|
| A 内 VS Code 扩展与 Extension Pack | 具体发行结构需在 A 详细设计阶段确认 | 独立发布，Pack 只负责 A 内组合 |
| DSH Cordis Plugin Bundle | 旧仓已有 Bundle POC / 实现基础 | 作为 B 的独立发行单元 |
| DSH Theme | 旧仓有主题应用代码，但独立发布边界尚未完成 | 从 Companion 的集成职责中分离，成为独立 DSH Plugin |
| DSH for VS Code | 已有真实 DSH UI 集成实现基础 | 独立可选发布 |
| DSH Companion | 旧仓存在集成相关实现；目标职责需与 Theme 分离 | 按需部署到 DSH Host |
| A+B 轻量发行组合记录 | 尚未确定具体载体 | 用最简单的 Release 说明或清单记录版本组合 |

### 8. 图 5 评审检查项

- [ ] A 是完整 A+B 产品发行的主入口，但不因此成为 B 的运行时依赖。
- [ ] VS Code Extension Pack 只管理 A 内 VS Code 扩展，不安装 DSH 插件。
- [ ] DSH Cordis Plugin Bundle 使用 DSH 原生安装机制。
- [ ] DSH Theme 是 B 的正式交付内容，但保持独立 DSH Plugin 边界。
- [ ] 两套主题都随完整 A+B 发行提供，且可独立安装、启用或禁用。
- [ ] DSH for VS Code 与 DSH Companion 属于可选集成，不是核心必装组件。
- [ ] Companion 由集成扩展按需部署，但运行在 DSH Host。
- [ ] 发行组合记录只是轻量版本与安装说明，不建设安装管理平台或跨生态包管理器。
- [ ] A、B 和各独立发行单元保留自己的版本；完整发行只记录经过验证的组合。
- [ ] 独立安装、升级与使用不要求另一生态同时运行。

**本图评审结论：** 发行架构应保持“一个完整产品发行入口 + 两套原生安装机制 + 可选集成按需部署”。不增加跨生态安装器、常驻发行服务或复杂版本治理。



---

## 五图整合复核：跨图一致性结论

五张图必须共同遵守以下一致性约束：

| 检查维度 | 统一结论 |
|---|---|
| 产品边界 | A（VS Code Studio）和 B（DSH Studio）可独立开发、发布、安装和使用；A+B 是完整交付，不形成运行时依赖 |
| 主题归属 | VS Code Theme 属于 A，DSH Theme 属于 B；两者随完整产品提供，但可独立安装、启用和使用 |
| A 内依赖 | Skill Python 依赖 Package Explorer；Package Explorer 不反向依赖 Skill Python |
| 安装组合 | VS Code Extension Pack 只组合 A 内 VS Code Extensions；不安装 DSH 插件 |
| B 内组成 | DSH Cordis Plugin Bundle 提供 `skill-studio` Cordis Plugin（Host / Client）及 CA Mode Agent Preset / Authoring Skill 等资源；DSH Theme 保持独立插件边界 |
| CA Mode | DSH 原生 Agent 作者模式，不是独立 Agent，不依赖 VS Code 或 Companion |
| 可选集成 | DSH for VS Code 属于可选 VS Code Extension；Local Bridge 是其内部模块；DSH Companion 是按需部署到 DSH Host 的原生插件 |
| 消息方向 | DSH → VS Code 控制消息经过 Companion → Local Bridge → Editor Bridge；VS Code → DSH 上下文经过 Workspace Binding → Local Bridge → Companion |
| Workspace 与文件 | VS Code Workspace、DSH Workspace / Session、Local Project Files 是不同对象；共享文件不等于合并 Workspace |
| 发行与运行 | 发行组合、安装关系、运行时依赖、消息关系分别表达，不相互替代 |
| 认证与网络 | 不建设独立认证体系；沿用 DSH 必要的原生机制；本地 loopback，不提供远程服务 |
| 状态表达 | 旧仓已有实现、Next 目标设计、待验证能力必须区分；不把目标形态写成当前已实现 |

### 跨图复核发现与处理

1. 图 1 负责产品边界，不承担插件清单穷举；具体插件由图 2、图 3 展开。
2. 图 2 中 Extension Pack 的安装组合关系与 Skill Python 对 Package Explorer 的接口依赖关系分开表达。
3. 图 3 中 Cordis Plugin 的 Host / Client 是同一插件的执行面；CA Mode 是 Bundle 提供的 Agent Preset 与资源，不与 Cordis Plugin 混成同一层级。
4. 图 4 中 Companion 的运行位置是 DSH Host；Local Bridge 属于 VS Code Extension 内部，不是独立服务。
5. 图 5 中完整发行记录只描述版本组合和原生安装方式，不创建跨生态安装器。
6. DSH Theme 的目标独立发布边界与旧仓现有实现状态分开披露。

---

## 关键架构设计原则（简明基线）

以下原则用于约束后续详细设计和实现，不提前规定过多工程细节。

1. **TypeScript-first**：VS Code Extensions、DSH Cordis Plugins、Local Bridge 等产品实现代码默认使用 TypeScript。SKILL 产物仍使用各自需要的格式（如 Markdown、YAML、Python）；TypeScript-first 不意味着把 SKILL 内容或 Procedure 改写成 TypeScript。仓库 README 已明确采用 TypeScript-first 定位。
2. **Host-native**：优先使用 VS Code 与 DSH 的原生 API、插件机制、主题机制和 Agent 能力；不重复建设 IDE、编辑器、文件浏览器、Agent、Runtime 或 Theme Engine。
3. **模块边界清晰**：每个 Extension / Plugin 有明确职责、宿主和发布边界；跨模块通过必要接口协作，不把功能堆进单一巨型插件。
4. **独立产品、组合交付**：A、B 及独立主题可以单独使用；完整产品组合交付不产生运行时强依赖。安装组合、接口依赖和运行时调用必须分别表达。
5. **Demo First / Local First**：只实现本地演示闭环必需的能力；仅本机 loopback，不建设多用户、远程部署、独立认证平台或复杂服务治理。
6. **集成保持轻量**：Local Bridge 是内部模块，只传递明确的本地 UI / 控制消息；不引入消息总线、通用中间件或额外常驻服务。
7. **真实文件为事实来源**：SKILL Packages、References、Scripts、Schemas 等以本地项目文件为准；不建立第二套 Package 存储，也不把 VS Code Workspace 与 DSH Workspace 合并。
8. **简单发行与版本治理**：独立发行单元使用各自原生安装和升级机制；完整发行只记录经过验证的 A+B 版本组合，不建设跨生态包管理器或复杂兼容性矩阵。
9. **按需演进，不预先虚构**：已定义组件明确命名；未定义部分使用 `…` 或“待定义”；不提前创造插件、依赖和抽象层。
10. **不做不必要的兼容与 DFX**：不兼容旧版，不提前建设复杂容错、降级、恢复和监控体系；问题明确暴露，避免静默吞错。
11. **设计状态透明**：架构图和设计记录明确区分“旧仓已实现”“Next 目标设计”“待实现 / 待验证”，不把目标能力描述成现状。

### 暂不提前决定的工程细节

TypeScript-first 是语言基线，但本 Issue 不提前锁定包管理器、构建器、测试框架、目录结构、类设计或 API 细节。这些应在总体架构评审通过后，结合实际开发需要以 Demo First 原则选择最简单方案。

### 本轮整合评审结论

五张图在产品边界、依赖方向、插件归属、集成消息路径、发行方式和 Demo First 原则上已形成一致的讨论基线。仍需按各图检查项逐项确认；在负责人明确通过前，不标记为架构冻结，不开始正式文档和代码实施。



---

## 仓库与代码组织架构（Monorepo 讨论稿）

### 1. 仓库组织决策

采用 **一个 Monorepo，包含多个独立 Package**。

- 一个 Git 仓库、统一工作区和根级工程配置。
- 每个可独立发布 / 安装的 VS Code Extension、DSH Plugin 或 DSH Bundle，拥有自己的 Package 边界、依赖声明、构建和打包入口。
- A、B 的产品边界继续保持独立；Monorepo 只统一源码管理，不把 A、B 合并成运行时依赖。
- Bundle 内部的 Cordis Plugin、Host / Client、Agent Preset、Skills、Knowledge 等内容，默认作为 Bundle 内部组件或资源组织；除非未来确有独立发布需求，不强行拆成独立 Package。
- Extension Pack 是独立的 VS Code 扩展组合 Package，但不包含 DSH 插件。
- 只有出现真实跨组件复用或明确跨边界契约时，才抽取内部共享 Package；不预建通用 `common`、`utils`、`framework` 等大杂烩包。

### 2. 建议目录结构

以下是代码组织的逻辑骨架，不是对每个源码文件的提前规定。未定义的扩展继续使用省略号。

```text
skill-studio-next/
│
├── extensions/                         # VS Code Extensions
│   ├── core/                            # A · VS Code Studio
│   │   ├── package-explorer/             # 独立 Extension Package
│   │   ├── skill-python/                 # 独立 Extension Package
│   │   ├── theme-vscode/                 # 独立 Theme Extension Package
│   │   ├── extension-pack/               # A 内部组合安装 Package
│   │   └── ...
│   │
│   └── optional/                        # 可选 VS Code 集成
│       └── dsh-for-vscode/               # 独立 Extension Package
│           └── src/
│               ├── chat-view/
│               ├── process-manager/
│               ├── local-bridge/
│               ├── workspace-binding/
│               └── editor-bridge/
│
├── dsh/                                 # DSH Native Components
│   ├── bundles/
│   │   └── skill-studio/                 # B · 独立 Bundle Package
│   │       ├── bundle manifest
│   │       ├── plugins/
│   │       │   └── skill-studio/         # Bundle 内部 Cordis Plugin
│   │       │       ├── host/
│   │       │       └── client/
│   │       └── agent/
│   │           ├── presets/
│   │           │   └── ca-mode/
│   │           ├── skills/
│   │           │   └── ca-skill-author/
│   │           └── knowledge/
│   │               └── ...
│   │
│   └── plugins/                          # 独立 DSH Plugin Packages
│       ├── dsh-theme/
│       ├── dsh-companion/                # 可选集成插件
│       └── ...
│
├── packages/                             # 仅放真实需要共享的内部 Packages
│   └── vscode-dsh-contracts/             # 跨边界消息契约；确认需要共享后建立
│
├── release/                              # 轻量完整发行组合记录
│   └── manifests/
│
├── scripts/                              # 根级构建 / 检查 / 打包编排
│
├── tests/                                # 跨 Package 集成测试
│   └── integration/
│
├── package.json                          # 根工作区配置
├── tsconfig.base.json                    # TypeScript 基础配置
└── ...
```

说明：

- `extensions/core` 是 A 的核心 VS Code 扩展；`extensions/optional` 放置不影响 A 独立使用的集成扩展。
- `dsh/bundles/skill-studio` 是一个独立 Bundle Package；其中 `plugins/skill-studio` 是 Bundle 内部 Cordis Plugin 的实现目录，不因此自动成为独立发布包。
- CA Mode 的 Preset、Authoring Skills 和 Knowledge 是 Bundle 提供的资源，保留各自原生格式，不强制转换成 TypeScript。
- `dsh/plugins/dsh-theme` 与 `dsh/plugins/dsh-companion` 是独立 DSH Plugin Package；Companion 仍是可选集成。
- `packages/vscode-dsh-contracts` 仅在跨组件确实需要共享类型 / 消息契约时建立；它是内部工作区 Package，不等于独立产品发行单元。
- 单 Package 单元测试优先放在对应 Package 内；根级 `tests/integration` 只承载跨 Package 集成测试。
- 根级 `scripts` 只做必要的工作区构建、检查和打包编排，不成为业务逻辑集中地。

### 3. Package 边界规则

| 类型 | 是否独立 Package | 说明 |
|---|---|---|
| Package Explorer | 是 | 独立 VS Code Extension |
| Skill Python | 是 | 独立 VS Code Extension，依赖 Package Explorer |
| VS Code Theme | 是 | 独立 VS Code Theme Extension |
| VS Code Extension Pack | 是 | 独立组合安装 Package |
| DSH for VS Code | 是 | 独立可选 VS Code Extension |
| DSH Studio Bundle | 是 | 独立 DSH Bundle Package |
| Bundle 内 Cordis Plugin | 默认否 | 作为 Bundle 内部组件；有明确独立发布需求再拆 |
| CA Mode Agent Preset | 默认否 | Bundle 提供的 Agent 配置资源 |
| ca-skill-author / Knowledge | 默认否 | Bundle 提供的 Agent 资源；不因文件类型而拆包 |
| DSH Theme | 是 | 独立 DSH Native Plugin |
| DSH Companion | 是 | 独立 DSH Native Plugin，可选部署 |
| 跨组件消息契约 | 视需要 | 真实共享时建立内部 Package，不作为产品发行单元 |

### 4. 工程组织原则

- **统一工作区、独立 Package**：根级统一管理依赖和工程命令；每个独立发布单元保留自己的 Package Manifest、依赖声明、构建和打包入口。
- **显式依赖**：跨 Package 依赖必须声明，不通过随意引用其他目录源码形成隐式耦合。
- **TypeScript-first**：Extension、Plugin、Bridge 等程序代码默认使用 TypeScript；Markdown、YAML、Python 等 SKILL 产物保持其自身格式。
- **共享代码克制**：先保持组件内聚；出现真实复用或稳定跨边界契约时再抽取内部 Package。
- **测试就近**：组件自身测试随 Package 放置；跨组件行为放在根级集成测试。
- **独立构建与发布**：一个 Package 可以单独构建、检查和打包；完整 A+B 发行通过轻量发行组合记录关联具体版本。
- **工具选型后置**：包管理器、构建器、测试框架、Lint / Formatter 等在工程技术设计阶段选择；当前不因目录图而提前锁定。

### 5. 本轮明确不涉及

本节只定义源码仓库与代码 Package 的组织边界，不定义文档治理或项目治理方式，具体包括但不限于：

- 文档目录规范、文档分类与模板；
- 文档评审、修订、版本和归档流程；
- Issue / PR 治理规则、审批和分支策略；
- CI 门禁、发布审批和责任人制度。

以上治理要求留待单独设计，本轮不预设、不替代。

### 6. 本节评审检查项

- [ ] 采用单一 Monorepo、多个独立 Package 的组织方式。
- [ ] 每个可独立发布 / 安装的 Extension、Plugin、Bundle 有独立 Package 边界。
- [ ] Bundle 内部组件和 Agent 资源不被无理由拆成独立 Package。
- [ ] Skill Python 对 Package Explorer 的依赖显式声明。
- [ ] Extension Pack 只管理 A 内 VS Code Extensions。
- [ ] DSH Theme 与 DSH Companion 保持独立 DSH Plugin Package。
- [ ] 跨组件共享代码 / 契约仅在真实需要时抽取。
- [ ] 文档治理和项目治理不在本节设计范围内。

**本节当前结论：** Monorepo + 独立 Package 是推荐的代码组织基线；具体工程工具和治理要求留待后续单独确定。本节不代表目录和文件名已经冻结。



---

## 工程技术架构（TypeScript Monorepo 方案）

### 1. 总体方案

采用 **轻量 TypeScript Monorepo**：统一开发工作区和基础工程配置，各独立 Extension / Plugin / Bundle 保留自己的 Package 边界、依赖声明、构建、测试和发布入口。

核心原则是：统一开发环境、独立组件构建、原生宿主运行、独立发行。Monorepo 只统一源码管理，不把 A、B 合并成运行时依赖。

### 2. 技术栈基线

| 领域 | 方案 | 定位 |
|---|---|---|
| 开发语言 | TypeScript-first | Extension、Plugin、Bridge 等程序代码默认使用 TypeScript；SKILL 内容仍使用 Markdown、YAML、Python 等原生格式 |
| Node.js | Node.js | 根工作区工具链及 VS Code Extension Host 侧运行环境；具体版本在 Foundation 阶段核验并固定 |
| 包管理 | pnpm | 统一依赖管理 |
| Monorepo | pnpm Workspaces | 统一工作区，各 Package 独立构建和发布 |
| VS Code Extension 构建 | esbuild | Extension Host 代码构建并打包 VSIX |
| DSH Plugin / Bundle 构建 | DSH 原生工具链 | 复用 DSH 的 Plugin / Bundle 格式、构建和安装机制，不自建 Runtime |
| 独立 Web UI 构建 | Vite（按需） | 只有确实存在独立 Web UI 构建需求时才使用；不强制所有 UI 采用 Vite |
| 类型检查 | TypeScript Strict | 对 TypeScript Package 启用严格类型检查 |
| Lint / Format | Biome | 先采用单一工具，不同时叠加 ESLint / Prettier |
| 单元测试 | Vitest | Package 内纯逻辑和组件单元测试 |
| VS Code 宿主测试 | VS Code Extension Test Host | 验证真实扩展激活、命令、View、配置和跨 Extension 行为 |
| DSH 宿主测试 | DSH 原生测试 / Host 验证方式 | 以 DSH 当前支持能力为准，先核验工具链 |
| 集成测试 | 少量真实端到端 / GUI 测试 | 覆盖关键跨 Package、跨 Host 演示路径 |

### 3. 构建边界

不同宿主采用各自原生构建和交付方式，不为了工具统一而改变宿主格式：

- **VS Code Extensions**：TypeScript → esbuild → 独立 VSIX。
- **VS Code Theme**：使用 VS Code 原生 Theme Contribution 和对应扩展打包方式。
- **DSH Cordis Plugin / Bundle**：使用 DSH 原生工具链，保持 Bundle、Host / Client 和资源的既定结构。
- **DSH Theme / Companion**：按独立 DSH Native Plugin 的目标边界分别构建和打包。
- **CA Mode 资源**：Agent Preset、SKILL.md、Knowledge、References 等保留原生文件格式，不参与 TypeScript 编译。
- **Local Bridge**：作为 DSH for VS Code 内部模块随 Extension 构建，不独立部署成服务。
- **Vite**：只在确实需要构建独立 Web UI 时引入，不替代 DSH Client 的原生构建链路。

### 4. 依赖与跨宿主契约

1. 根工作区统一管理依赖，但每个独立 Package 保留自己的 `package.json`、依赖声明、构建配置和测试入口。
2. 内部 Package 之间通过明确的 Workspace 依赖声明；禁止通过随意引用其他目录源码形成隐式依赖。
3. **Skill Python → Package Explorer** 的依赖通过 Package Explorer 明确提供的扩展接口建立；不得依赖对方未声明的内部源码路径。
4. VS Code Extension 与 DSH Companion 之间只定义必要的跨宿主消息契约。可以在真实共享需求成立后建立轻量内部 Package（例如 `vscode-dsh-contracts`），它只承载消息类型 / Schema，不承担传输，不是消息总线。
5. TypeScript 类型不能代替跨进程运行时校验；来自 Webview、loopback 或 DSH Plugin 的消息，在实际边界处进行必要的结构和取值校验。
6. 不预建通用 `common`、`utils`、`framework` 等共享大包；只有出现真实复用时才抽取。

### 5. 测试组织

- **静态检查**：TypeScript Strict + Biome。
- **Package 单元测试**：优先与被测 Package 放在一起。
- **宿主测试**：VS Code 使用 Extension Test Host；DSH 侧按其原生 Host / Plugin 验证能力执行。
- **跨 Package 集成测试**：集中放在根级 `tests/integration`。
- **GUI 验收**：保留少量真实 Windows VS Code Desktop 与本地 DSH 的关键路径验收，不用纯 Mock 替代真实宿主。
- 不为 Demo 建设独立测试平台或复杂 Mock 基础设施。

### 6. 构建与发行流程

```mermaid
flowchart TB
  SOURCE["Monorepo Source"]
  CHECK["TypeScript Strict / Biome"]
  TEST["Vitest / Host Tests"]
  BUILD["各独立 Package 单独构建"]

  SOURCE --> CHECK --> TEST --> BUILD

  BUILD --> VSIX["VS Code Extensions / VSIX"]
  BUILD --> BUNDLE["DSH Cordis Bundle"]
  BUILD --> DSH_THEME["DSH Theme Plugin"]
  BUILD --> COMPANION["DSH Companion Plugin"]

  VSIX --> RELEASE["轻量 A+B 发行组合记录"]
  BUNDLE --> RELEASE
  DSH_THEME --> RELEASE
  COMPANION -.->|"可选集成"| RELEASE
```

- 单个 Package 可以独立检查、测试、构建和打包。
- A、B 及各独立插件按各自宿主的原生机制安装、升级。
- 完整发行只记录经过验证的 A+B 版本组合和安装说明。
- 不建设跨生态自动升级协调器或安装管理平台。

### 7. 明确暂不引入的工程设施

- 不引入 Nx、Turborepo 等任务编排平台；pnpm Workspaces 足以支撑当前规模。
- 不引入 Changesets 等复杂版本发布自动化；先采用各 Package 独立版本和轻量发行组合记录。
- 不同时叠加 ESLint / Prettier / Biome。
- 不自建 DSH Plugin Runtime、Agent Runtime、消息总线或跨生态包管理器。
- 不建设独立的本地中间件服务；Local Bridge 保持为 VS Code Extension 内部模块。
- 不为未来可能出现的共享代码预建大而全的公共框架。

### 8. 实施前必须核验的三个技术点

以下内容不得仅凭方案假定已经具备，进入工程 Foundation 前需通过旧仓代码、DSH 官方接口或最小 POC 核实：

1. **DSH Bundle 构建边界**：确认 DSH SDK / 工具链能否在 Monorepo 中独立构建 Cordis Bundle，并保持 Host / Client 开发和资源打包方式。
2. **Package Explorer 扩展接口**：确认 Skill Python 如何消费 Package Explorer 的公共 API、激活顺序和依赖声明，避免隐式源码依赖。
3. **跨宿主消息契约**：确认 VS Code Extension 与 DSH Companion 的消息类型如何共享，以及跨进程边界的运行时校验方式；只建立轻量契约，不建设消息总线。

### 9. 工程技术架构评审检查项

- [ ] TypeScript-first 作为程序代码语言基线；SKILL 资源保留原生格式。
- [ ] pnpm Workspaces 管理单一 Monorepo。
- [ ] 每个独立发布单元有独立 Package 边界和构建入口。
- [ ] VS Code Extension 使用 esbuild 并独立打包 VSIX。
- [ ] DSH Plugin / Bundle 使用 DSH 原生工具链。
- [ ] Vite 仅在确有独立 Web UI 构建需求时引入。
- [ ] TypeScript Strict、Biome、Vitest 作为建议工程基线。
- [ ] VS Code 使用 Extension Test Host；DSH 侧先核验原生 Host 测试能力。
- [ ] 跨宿主契约只定义必要消息类型，不建设消息总线。
- [ ] Package Explorer API、DSH Bundle 工具链、跨宿主契约完成实施前核验。
- [ ] 暂不引入 Nx / Turborepo / Changesets 或复杂发布平台。

**本节结论：** 用户认可采用轻量 TypeScript Monorepo 方案作为工程技术架构方向；具体工具版本和 DSH 工具链能力仍需实施前核验。本节不代表工程 Foundation 已实施，也不意味着代码结构或全部工具版本已冻结。



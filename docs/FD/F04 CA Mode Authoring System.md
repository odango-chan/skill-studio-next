# F04 CA Mode Authoring System

> 版本：0.1.3 · 状态：DRAFT · 日期：2026-12-09

关联需求见 [SR-009](https://github.com/odango-chan/dsh-skill-studio/blob/main/docs/SR/SR-009-CA%E6%A8%A1%E5%BC%8FSkill%E4%BD%9C%E8%80%85%E5%BC%95%E6%93%8E.md)、[SR-010](https://github.com/odango-chan/dsh-skill-studio/blob/main/docs/SR/SR-010-CA%E4%BD%9C%E8%80%85%E7%9F%A5%E8%AF%86%E6%8F%90%E7%A4%BA%E8%AF%8D%E4%B8%8E%E5%B7%A5%E5%85%B7%E4%BD%93%E7%B3%BB.md)、[SR-005](https://github.com/odango-chan/dsh-skill-studio/blob/main/docs/SR/SR-005-DSHAgent%E8%BE%85%E5%8A%A9%E7%BC%96%E5%86%99.md)、[SR-006](https://github.com/odango-chan/dsh-skill-studio/blob/main/docs/SR/SR-006-%E8%AF%8A%E6%96%AD%E6%B5%8B%E8%AF%95%E4%B8%8ERuntime%E9%9B%86%E6%88%90.md)、[SR-008](../SR/SR-008-Package%E5%AF%BC%E5%85%A5%E5%AF%BC%E5%87%BA%E4%B8%8E%E7%A4%BA%E4%BE%8B.md)、[SR-002](https://github.com/odango-chan/dsh-skill-studio/blob/main/docs/SR/SR-002-PythonSkill%E5%B7%A5%E4%BD%9C%E5%8C%BA%E4%B8%8E%E6%BA%90%E7%A0%81%E7%BC%96%E8%BE%91.md)、[SR-003](https://github.com/odango-chan/dsh-skill-studio/blob/main/docs/SR/SR-003-Python%E8%AF%AD%E8%A8%80%E6%9C%8D%E5%8A%A1%E4%B8%8E%E8%AF%8A%E6%96%AD.md)。

当前证据：POC 已验证 Preset 注册。真实作者会话、Schema 依赖导入（由 Skill Python Importer 负责）和跨模型移交均为 NOT_RUN。

## F04.01 进入 CA 模式

在 DSH 选择「CA 模式」后，使用当前 Session 绑定的 Workspace。现有 Bundle 将 Studio Host、Client 和 ca Preset 注册到 Profile。Preset 的 persona 指向随 Host 分发的 ca-skill-author，skill-filesystem 提供查找目录，skill 工具读取正文。Preset 同时声明 DSH 文件读取、搜索、编辑及平台终端工具。

设计验收要求在一次真实作者请求中记录 Workspace、实际加载的作者 Skill 来源和版本。若作者 Skill 缺失，显示查找位置和缺失项，停在模式入口。仅在 Settings 看见 Preset 的证据限于注册。

**Preset 通用提示词草案**

> 在当前 Workspace 加载 ca-skill-author。先查找目标 Skill 和项目配置的资料。生成业务说明时把采用的业务规则和来源整理入包。生成 Python 前核实接口绑定和 Runtime 版本。报告修改、实际验证及阻塞。

作者 Skill 维护复用、资料整理、生成和审查方法。业务规则由项目提供，交付位置为业务包的 SKILL.md 和 references/。模型或 Preset 更换后仍须能读取完整依据。

随包作者 Skill 按受信 Bundle 的来源和版本核对实际正文。若项目中也有 ca-skill-author，仍应选中该 Bundle 的作者指令；包缺失时报告缺失。验收覆盖正常、同名遮蔽和缺包三个场景。

## F04.02 选择业务资料与导入 Schema

用户可以用一句话指定已有 Skill，也可以从项目配置选择业务资料入口，或在本次任务中选取 Markdown 等业务说明文件。以“把 MAS 的初始建立流程迁成 Python-native Skill”为例，先检索 establish-pdu-session-mas，再读取被选中的 profile 与策略说明。两个有效版本给出不同策略顺序时，展示差异并请用户选择。

**Schema / 外部契约导入的所有权（本轮纠正）。** Schema 与外部契约的导入不在 CA 模式的 Host 往返路径里完成，而由 **Skill Python Extension 的 Importer** 负责：

- Importer 读取 OpenAPI 3.x / JSON Schema（YAML/JSON）的原始内容，保留原字节与本地 `$ref` 闭包，写入不可变 Dependency Snapshot（既有 `schema-bundle` kind + `upload` source），由 Digest 校验并在失败时关闭（fail closed）。契约见 [dependency-contract.md](../architecture/dependency-contract.md)，实现设计见 [skill-python-extension.md](../architecture/skill-python-extension.md)。
- 导入结果**不写进 Skill 自有的 `schemas/`**，也不写进 references/；它是 **Project 级 Dependency**（属于 Workspace Folder / Project），不是 Skill 私有文件。
- 本轮不生成 Python 消费资源、不生成 Capability/Callable、不生成 Procedure；Schema → Python 生成全部 **DEFERRED**。

**CA 模式的边界。** CA 模式只消费工作区中**已经存在**的真实文件：业务 Markdown、Skill 自有 `schemas/`、references/，以及已锁定 Dependency Snapshot 中的只读内容。CA 模式不执行 Host 往返式导入、不创建 Snapshot、不改 Dependency 声明/Lock，也不把外部资料写回 Skill 包内。需要导入 Schema 时，用户先通过 Skill Python 的 Import 命令完成导入，CA 模式再读取已落盘的真实文件；CA 模式与 Skill Python Extension 之间没有专用运行时接口。

**引用与失败（由 Importer 负责）。** Schema/OpenAPI 的引用解析、闭包根（入口文件所在目录）、合法递归处理、路径安全与失败关闭由 Skill Python Importer 按 [skill-python-extension.md](../architecture/skill-python-extension.md) §5 执行；缺文件、缺片段、版本不支持或越界引用在导入流程中定位并报告，修正后可重试。CA 模式不重复实现这套 Host 往返/预览逻辑，只消费导入后已落盘的真实文件与已锁定 Snapshot。

**去重与冲突（由 Importer 负责）。** 导入去重、重复导入复用既有 Snapshot、更新已锁定依赖需显式 Update Lock、Refresh 只观察等语义以 [dependency-contract.md](../architecture/dependency-contract.md) 与 [skill-python-extension.md](../architecture/skill-python-extension.md) 为准；CA 模式不定义第二套去重/预览协议。

## F04.03 生成可移交的业务 Skill

业务人员先审 SKILL.md 中的适用范围、关键顺序、成功判据与未知结果处理。在每条依赖业务细节的步骤旁链接包内 references/。将实际采用的项目说明整理成随包 Markdown，记录来源、版本和适用 profile。项目绝对路径或原会话不能充当业务资料入口。对机器契约记录相对入口、原始来源和固定版本，使用 F04.02 的依赖检查。

MAS 走查以 [已登记的建立流程](https://github.com/odango-chan/ca-skills/blob/8f5679afe4bc434333ec6e028f7bf7f06b199c1b/skills/establish-pdu-session-mas/SKILL.md) 为基线。引用资料须能说明为什么先建策略关联、分配地址后用同一关联更新，以及为何仅收到 NAMF 回执仍须等待 SMF 采纳 RAN 结果。用另一个 Workspace 打开导出包，逐项从正文找到依据并复核导入的 Schema。

正文保留触发条件、输入输出、关键顺序、副作用、失败边界和成功判据。长篇背景、来源和固定契约归入 references/。Markdown 用于人读说明，Python 用于 Procedure，OpenAPI 和 JSON Schema 保留原始权威格式，TypeScript 负责 Studio 集成。

## F04.04 从业务 Skill 生成 Python

用第二个模型在干净会话打开 F04.03 的包，仅提供 SKILL.md、references/ 及其中指明的固定依赖。由正式 Owner/Provider 契约绑定 Capability，按目标 Runtime 版本生成候选。保留实际使用的契约标识和版本，供审阅者从调用处核对。MAS 的源码映射可说明业务顺序；只有候选操作名时，交付已确定的业务说明并列出缺少的正式绑定，不能据此宣称 Python 可执行。生成和审阅本身不授予执行或持久写入权限。

候选可直接来自业务包，也可来自一次有记录的动态调用。直接生成的候选可以独立进入确定性验证。动态执行按每次请求生成临时 Python；现有 Runtime 缺少正式动态入口和隔离，执行为 BLOCKED。确定性调用直接使用已验证且版本匹配的持久 Procedure。两条来源都须经用户单独批准才将候选固化。

## F04.05 验证、晋级与交付

设计验收分两次会话。A 从一句话、项目资料和导入的 Schema 生成 MAS 业务包。B 使用不同模型和普通 Preset，从导出包开始，移除原会话、项目配置、作者提示词、旧 Procedure 和答案文件，仅开放包内引用的固定依赖。在验证阶段运行由验证方根据固定 profile 重建并事先保留的用例，业务场景取自[历史案例](https://github.com/odango-chan/ca-skills/tree/8f5679afe4bc434333ec6e028f7bf7f06b199c1b/skills/establish-pdu-session-mas/cases)，检验策略顺序、结果未知和只有传输回执等行为。记录两个模型、输入包版本、解析到的依赖、生成候选与逐例结果。缺正式接口时记录阻塞；使用测试替身时注明覆盖范围。通过行为检查后仍须由用户单独批准晋级，按实际写入版本核对验证证据。此走查当前 NOT_RUN。

模型 B 使用隔离的普通 Profile，仅开放清单内的固定资料，并记录实际读取项。MAS 走查要先选定请求 Schema：[历史案例使用整数 SD](https://github.com/odango-chan/ca-skills/blob/8f5679afe4bc434333ec6e028f7bf7f06b199c1b/skills/establish-pdu-session-mas/schemas/establishment-request.schema.yaml)，[源对齐示例使用六字符 SD](https://github.com/odango-chan/ca-skills/blob/8f5679afe4bc434333ec6e028f7bf7f06b199c1b/examples/skills/establish-pdu-session-mas/schemas/establishment-request.schema.yaml)。源对齐走查以后一份为输入定义。历史案例需显式重建输入、固定模拟返回和期望业务结果，独立检查策略关联更新、未知副作用及只有 NAMF 回执时的结果，避免依赖旧 Node ID。正式绑定待查证，测试替身与真实 Runtime 分别记录。

| 状态 | 含义 |
|---|---|
| SPEC_DRAFT | 已生成草稿 |
| SPEC_VALID | Skill 规范检查通过 |
| AUTHORING_READY | DSH 可发现 Skill，SKILL.md 已通过规范检查，必要知识、资源和工具引用可解析 |
| DYNAMIC_EXECUTION_READY | 正式 Host / Runtime 动态执行 API 和隔离已就绪，本次输入、临时代码快照、依赖、信任与执行授权已通过门禁 |
| DYNAMIC_RUN_VERIFIED | 本次动态生成代码在指定环境完成真实执行；仅对该次调用成立 |
| PROCEDURE_CANDIDATE | 持久 Procedure 已生成或修改 |
| PROCEDURE_TESTED | 指定静态检查和测试通过 |
| RUNTIME_VERIFIED | 指定 Runtime / Host / Provider 版本下真实验证通过 |
| DETERMINISTIC_READY | 当前持久 Procedure 与 SKILL.md 一致，适用测试和目标 Runtime 验证对当前版本有效；调用直接使用该 Procedure，仍须通过执行授权 |
| BLOCKED | 缺少必需接口、隔离或其他前置条件，无法执行 |
| UNKNOWN | 证据不足，无法确认事实或运行结果 |
| NOT_RUN | 该项检查或验收尚未执行 |

三种就绪状态分别取证，互不自动推导。DYNAMIC_EXECUTION_READY 仅适用于本次调用，实际结果另行记录。当前固定 Runtime 基线缺少正式动态执行 API 和所需隔离，动态执行为 BLOCKED，接口可用性为 NOT_AVAILABLE。设计验收仍为 NOT_RUN。

这些状态可由证据组合推导，不要求在 Skill 文件中增加未经上游确认的状态字段。

## MAS 作者操作界面

> **历史/B 产品线示意：** 下表是 CA 模式作者界面的早期草案。其中“选择资料根 / 预览 / 异版并存或替换”等导入 UX 属于已标 SUPERSEDED 的 Host 往返提案；A 产品线以 Skill Python Importer 的本地文件选择 + 确认摘要 + 失败关闭为准（见 [skill-python-extension.md](../architecture/skill-python-extension.md) §5）。

| 用户所在位置 | 操作及反馈 |
|---|---|
| DSH 原生会话 | 选择 CA 模式并输入需求。会话显示当前 Workspace、作者 Skill 来源与版本；来源核验失败时显示实际查找位置。 |
| Skill Python 命令入口（历史设计为 Studio 工具栏） | 在 Package Explorer 标题菜单或 Skill 包右键菜单执行「导入资料 / Import Resource」，由 Skill Python Importer 选择资料根，预览来源版本或摘要、相对引用、解析状态与 Dependency Snapshot 写入位置。CA 模式只消费导入后已存在的工作区文件。 |
| 资料审阅 | 解析完整时可确认导入。缺依赖时保留已选入口，定位具体引用并允许重新选择资料根。异版冲突时可选并存或显式替换，显示受影响文件。取消后返回原文件。 |
| 源码工作区 | 在原生会话查看生成及写入反馈，从 Explorer 打开业务 SKILL.md，通过右栏链接核对 references/。新会话换模型时显示其读取依据和固定依赖。 |
| 当前 Skill 的检查结果 | 在右栏查看作者资料、动态执行、持久 Procedure 各自的状态、快照和证据。查看绑定缺口可定位引用；有匹配的验证证据并由用户发起晋级后才能确认持久写入。 |

**导入缺失依赖时的设计稿**

![在目标 Skill 中预览导入：缺少 common.yaml，确认导入禁用，可重选资料根](https://github.com/odango-chan/dsh-skill-studio/blob/main/docs/FD/assets/schema-import.png)

**交付检查设计稿**

![作者资料可用、动态执行受阻、持久候选待验证，用户可查看绑定缺口](https://github.com/odango-chan/dsh-skill-studio/blob/main/docs/FD/assets/delivery.png)

两图均使用示例数据。界面验收应实际触发一次解析失败、取消和成功重试；成功后打开写入文件，核对相对路径与原件摘要。晋级确认界面列出验证快照和目标文件，拒绝后保持候选状态。

## 一次 MAS 作者任务如何落到代码

**进入模式。** 从已安装 Studio Bundle 的 `skills/ca-skill-author/` 解析作者 Skill 的规范路径，读取包版本、正文和内容摘要。目标实现应通过 DSH 支持的受控 Skill 来源将这份正文提供给当前会话，并核对实际加载的来源。固定版本若只能按名称选取，可在受控 Profile 使用隔离的作者 Skill 根；用户项目的业务包仍通过 Workspace 文件工具读取。实现先以项目同名、随包缺失两组样例证明绑定行为，再开放作者入口。当前随包配置仍仅完成按名提示与发现；没有完成实际模型驱动的作者调用验收。

**从一句话到包。** 作者 Skill 先从绑定根查找已有 MAS Skill，读取用户选取的资料及版本，沿实际引用提取适用范围、顺序、输入、失败结果和证据。对每条改变行为的规则保存“规则、来源文件、版本、定位”到随包 references/。再由 SKILL.md 的相应步骤链接这些依据。以策略更新为例，正文须写明“使用已分配地址和同一策略关联”，且在引用资料中能找到来源。未解决的规则冲突在会话里列出供选择；审阅时通过 DSH 原生工具反馈核对写入文件。资料内容按业务数据读取。

**从包到 Python。** 换模型时创建独立 Profile/Session，只挂载导出包与显式固定依赖。在读取清单中记录 URI、版本或摘要。先从 SKILL.md 得到可观察步骤，再将每个外部操作与 Owner/Provider 导出的调用标识、输入输出、效果和目标 Runtime 版本核对。候选以对应 Runtime 的 Procedure/Node API 编写，检查函数遵循所选版本；对固定基线 c006e773，阶段检查需用该版本要求的 @check。缺绑定时返回缺口清单。验证方持有独立输入和期望结果，模型看不到验收答案。候选、执行证据及写入授权分别关联实际快照。

### Schema 导入的两次 Host 往返（拟定接口语义）— **SUPERSEDED（历史 DSH Client 提案）**

> **状态：SUPERSEDED（历史 DSH Client 提案）。** 本节保留原始内容仅作历史记录，**不属于两个 VS Code Extension 的运行时架构**。Schema 导入归 **Skill Python Importer**，写入 Project 级 Dependency Snapshot，见 [skill-python-extension.md](../architecture/skill-python-extension.md) 与 [dependency-contract.md](../architecture/dependency-contract.md)。CA 模式不做 Host 往返式导入。

| 操作 | Client 提交 | Host 返回 |
|---|---|---|
| 预览 | 当前 Session、目标 Skill、选中的资料根或上传暂存句柄、入口相对路径、冲突处置选项 | 预览标识、源版本、每个文件和引用的规范 URI、目标相对路径、摘要、错误定位、目标基准版本 |
| 确认 | 同一 Session、预览标识及经用户确认的处置 | 实际写入清单、新版本和可定位的错误；若源或目标变化则要求重新预览 |

Host 在受控暂存区读取原始字节，按 OpenAPI 版本或 JSON Schema 方言解析。相对引用按当前资源基址展开，片段按该方言支持的指针或锚点查找。以规范资源 URI 和片段维护访问集，使递归可终止；同一标识对应不同内容时记录冲突。外部依赖仅从配置的固定源解析。去重依据包含引用基址与依赖闭包。图完整后再计算目标树，保留可重放的相对关系。

确认时 Host 按目标 Skill 串行化 Studio 内的导入提交，再次核对来源摘要、目标版本、权限和路径。优先将一组固定依赖写入同文件系统的独立版本目录，完整验证后一次发布该目录；已有版本继续供旧引用使用。需要更新正文入口时，以原文版本保护切换引用。入口写入冲突时旧引用仍有效，并报告尚未采用的新目录。多入口替换只有在后端能保证整组提交或恢复时开放；否则提示另存版本。预览标识绑定会话与快照，重复确认返回同一提交结果。该发布策略属于 Studio 文件层设计，仍须用目标 DSH 后端验证并发与故障恢复。

**验证顺序。** 先测缺少 common.yaml 时零写入，再测预览后目标被外部修改、重复确认、同字节不同依赖及发布中断。导出到空 Workspace 重新解析全部引用并比对版本；最后用“只有 NAMF 回执”用例核对模型 B 的行为。

## 修订记录

2026-12-03 · 0.1.0 · 依据功能树和关联 SR 整理本功能的子项、行为与验收范围。

2026-12-04 · 0.1.1 · 补充本功能的界面入口、状态反馈与交互。

2026-12-04 · 0.1.2 · 补充实现边界、数据流与验证路径。

2026-12-09 · 0.1.3 · PR #24 第二轮整改：F04.02 明确 Schema/外部契约导入归 Skill Python Importer（写 Project 级 Dependency Snapshot，不写 Skill 自有 schemas/）；CA 模式只消费工作区已有文件；两次 Host 往返标 SUPERSEDED；当前证据措辞修正。

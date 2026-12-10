# SR-004：Procedure 执行轨迹可视化

> 版本：0.1.4 · 状态：DRAFT · 创建日期：2026-12-02  
> 上游 IR：IR-003 · 设计依据：Procedure可视化设计 §1-§8；ADR-0002  
> 目标仓：odango-chan/dsh-skill-studio

功能设计见[F08 Execution Explorer](../FD/F08%20Execution%20Explorer.md)。

## 目标
重做旧 YAML DAG 流程图，改为 Python-native Procedure Execution Explorer。以 Runtime 实际记录的 Node 调用树、Check Verdict、Outcome、Mutation/Receipt 和 Evidence 为事实来源。

## 范围
- 使用 Python LSP 符号索引展示 procedure、node、check 的 Source Outline。
- 消费 Runtime Node lifecycle record：nodeId、index、parentIndex、entry/exit status、Skill/code version。
- 消费 Check Verdict record：stage、nodeId、check、verdict、observationEpoch、diagnosticCode。
- 展示 Run Outcome、Mutation commitState/Receipt refs、Evidence refs。
- 以只读调用树或只读画布呈现调用关系；仅 parentIndex 可证明的父子关系绘制边；按 index 排序展示调用顺序。
- 支持单次 Run 查看与多次 Run 对比。
- 用 LSP 符号映射源码；映射不可靠时不猜测行号。
- Operation/Observation 事件详情仅在 Runtime 明确提供版本化事件契约后展示。

## 非目标
不静态解析任意 Python 推导 if/loop/exception 分支；不实现 AST Parser、Compiler 或 Graph IR；不把相邻 Node 自动连成语义边；不把一次运行路径宣称为完整 Procedure 图；执行图为只读，源码是唯一编辑入口。

## 验收条件
- AC-004-01：无 Run/Trace 时不绘制虚构连线，并提示尚无执行记录。
- AC-004-02：有记录时展示真实 Node invocation 的 nodeId、index、parentIndex、entry/exit status 和 Skill/code version。
- AC-004-03：仅根据明确 parentIndex 绘制父子关系；兄弟节点只按 index 排序，不推断直接转移边。
- AC-004-04：展示真实 Check Verdict 字段以及 Run Outcome、Mutation commitState/Receipt refs、Evidence refs。
- AC-004-05：可通过 Python LSP 符号映射定位源码；无法映射时不猜测行号。
- AC-004-06：多次 Run 对比只说明已观察到的调用树/结果差异，不声称覆盖全部分支。
- AC-004-07：Trace 字段缺失、版本不匹配或 Operation/Observation 事件未提供时显示 PARTIAL/UNAVAILABLE，不补造数据。

- AC-004-08：执行视图只提供查看、导航和比较，节点或边上的交互不会产生源码写入。

## 依赖
ca-runtime-next 必须实际实现并稳定提供 Node lifecycle / Verdict / Run result 记录；当前上游 main 仅为设计基线，Runtime/CLI 尚未实现。未有真实记录前只可开发明确标记 MOCK 的 UI 原型，不可宣称 Runtime 集成 PASS。

## 证据
设计 Issue：#1；实施 Issue / PR / Commit 未创建；AC 全部 NOT_RUN。

## 修订记录
| 日期 | 版本 | 修订者/模型 | 章节 | 修改 | 原因 | 关联 |
|---|---|---|---|---|---|---|
| 2026-12-02 | 0.1.0 | GPT-6.2（ChatGPT） | 全文 | 建立 trace-first 可视化需求 | Python 控制流不能静态还原为完整 DAG | IR-003；Issue #1 |
| 2026-12-02 | 0.1.1 | GPT-6.2（ChatGPT） | 范围、AC、依赖 | 按上游已定义字段收敛为 Node 调用树 + Verdict/Outcome 结果视图 | 避免依赖未定义的事件数组 | IR-003；PR #2 |
| 2026-12-02 | 0.1.2 | Codex | 范围、AC | 明确执行图只读并补验收 | 复用 DSH 原生修改与审阅，源码为唯一编辑入口 | PR #2 |
| 2026-12-03 | 0.1.3 | GPT-6.2 | 依赖 | 更新 ca-runtime-next 当前 prototype 状态，保留 Trace Schema 未稳定的阻塞 | 区分 Runtime prototype 与可集成的真实 Trace | ca-runtime-next main c006e773 |
| 2026-12-03 | 0.1.4 | Codex | 功能设计追踪 | 按一级功能回链对应设计 | 与功能树编号及名称一致 | PR #7 |

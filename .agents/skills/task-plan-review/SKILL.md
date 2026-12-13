---
name: task-plan-review
description: 非计划作者在固定 base/head 基线上复核 Task Map 时触发，输出 P0–P3 Findings 与 READY 系列状态
maturity: complete
version: 0.1.0
protocol: stage0-pilot
locale: zh-CN
pair: SKILL.en.md
---

<!-- section-id: SEC-001 -->
## 1. Purpose / 目的

本 Skill 由**独立于计划作者**的评审者，对已冻结的 Task Map 做可核对的计划复核，判断它是否足以支撑父 Goal 的端到端验收。复核范围包括：Goal 与任务的双向覆盖、依赖图是否成环、并行 Write Scope 是否重叠、父 Goal 端到端验收是否成立、每项验收是否有充分证据。

本 Skill 只产出 **Findings 与评审状态**，不修改计划、不实现修复、不批准合并。中文 `SKILL.md` 是权威版本，`SKILL.en.md` 表达同一组约束。

<!-- section-id: SEC-002 -->
## 2. When to Use / When Not to Use / 使用与不使用场景

**使用（应同时满足）**

- 存在一份已冻结的 Task Map（来自 `task-breakdown` 或人工计划），并有明确的计划作者；
- 评审者本人**不是**计划作者，且能提供身份与独立性依据；
- 已能提供固定的 base SHA 与 head SHA，计划产物在该 head 上可读；
- 复核为只读操作，不需要修改计划文件。

**不使用（改走对应流程）**

- 尚无 Task Map、需要从 Goal 拆解 → `task-breakdown`；
- Git 工程设计或基线变更审查 → `design-review`；
- 正式文档双语检查 → `bilingual-docs`；
- 计划作者自审 → 不得作为独立复核，最多作为自检记录，不输出 READY 系列状态；
- Notion 原生页面评审 → 走 Notion 原生流程；
- 需要边复核边改计划 → 停止：先由作者改完并重新冻结基线，再开始复核。

<!-- section-id: SEC-003 -->
## 3. Inputs / 输入

| 输入 | 必填 | 可接受形式 | 缺失时的状态 |
| --- | --- | --- | --- |
| `plan_artifact` | 是 | Task Map 的仓库相对路径 + 该 head 上的内容哈希 | BLOCKED_EXTERNAL_INPUT |
| `plan_author` | 是 | 作者身份标识（会话/账号/人工声明），不得与评审者相同 | BLOCKED_EXTERNAL_INPUT |
| `reviewer_identity` | 是 | 评审者身份标识 + 独立性依据 | BLOCKED_EXTERNAL_INPUT |
| `baseline.base_sha` | 是 | 40 位或 7–40 位十六进制，存在于对象库 | BLOCKED_EXTERNAL_INPUT |
| `baseline.head_sha` | 是 | `git rev-parse HEAD` 实际输出 | BLOCKED_EXTERNAL_INPUT |
| `goal_acceptance` | 是 | 父 Goal 的验收标准 A1…An，或指向授权 Issue 的编号 | BLOCKED_EXTERNAL_INPUT |
| `repo_facts` | 是 | 只读命令输出（`git show`、`git ls-files`、`grep`） | BLOCKED_EXTERNAL_INPUT |
| `authorization` | 是 | 复核授权范围（只读）、Issue 编号、有效期 | REFUSED |

评审只使用固定基线上的产物；评审期间计划若变化，必须重新冻结基线，不得在移动目标上给结论。

<!-- section-id: SEC-004 -->
## 4. Preconditions / 前置条件

1. `git rev-parse HEAD` 等于 `head_sha`，且 `git cat-file -e <base_sha>^{commit}` 退出码为 0；
2. 计划产物可由 `git show <head_sha>:<plan_path>` 读出，哈希与输入一致；
3. 评审者身份与计划作者身份不同，且独立性依据已记录（谁、依据什么判断、有无利益冲突）；
4. 复核动作全部只读：不编辑计划、不创建分支、不提交、不推送；
5. 父 Goal 验收标准可获取，且不是私有 Notion 原文；
6. 只加载根 `AGENTS.md`、本 `SKILL.md` 与计划产物，`references/` 按需读取。

任一条件不满足 → 按第 8 节停止，不输出 READY 系列状态。

<!-- section-id: SEC-005 -->
## 5. Procedure / 过程

1. **冻结基线与产物**：记录 `git rev-parse --abbrev-ref HEAD`、`git rev-parse HEAD`；用 `git show <head>:<path>` 取计划原文，计算内容哈希并记录；声明"复核期间不再变更基线"。
2. **核对独立性**：比较 `reviewer_identity` 与 `plan_author`。相同即触发 `TPR-INDEPENDENCE` 停止；不得由评审者自我声明"我独立"，独立性依据必须是可复核事实。
3. **Goal → Tasks 覆盖**：把父 Goal 验收标准展开为 A1…An，逐条映射到任务 id；找不到对应任务的验收项记为覆盖缺口（P1，若涉及端到端关键路径则 P0）。
4. **Tasks → Goal 覆盖**：逐个任务映射回至少一条验收标准；无归属任务（orphan）记 P2；若 orphan 任务扩大未授权范围，升级为 P1。
5. **依赖图审计**：检查每个 `depends_on` 指向真实存在的任务、边方向正确、无自依赖；用三色 DFS 检测环；检查"隐含依赖"——任务 B 写入任务 A 的产物路径却未声明依赖，记 P1；输出拓扑序与环路径。
6. **Write Scope 重叠**：对所有任务两两求交集，对数必须为 `n(n-1)/2`；并行且重叠、又没有 `serialize`/`split`/`refine_scope` 处理的，记 P1；冲突声明含糊（"注意一下"）同样记 P1。
7. **父 Goal 端到端验收**：检查任务验收并集是否覆盖 A1…An；是否有集成检查点与最终验证命令；是否存在"各自通过、合起来不成立"的缺口；缺口记 P0/P1 并给出接受条件。
8. **证据充分性**：逐任务检查 `verification.command`、`expect_exit`、证据形式是否可复现；验收项没有可执行命令记 P1；证据不可复现或不落盘记 P2；把 `NOT_RUN` 当验收通过记 P1。
9. **严重度定级**：P0＝安全/隐私/授权/数据错误或不可恢复；P1＝覆盖缺口、依赖环、写冲突、关键证据缺失；P2＝可执行性下降但不阻断；P3＝措辞、可选改进。
10. **输出 Findings 与状态**：每条 Finding 含位置、证据、接受条件；按第 6 节派生状态；记录 reviewer 身份与独立性限制；声明未修改计划。

<!-- section-id: SEC-006 -->
## 6. Output Contract / 输出契约

状态枚举固定：`READY` | `READY_WITH_FOLLOW_UPS` | `CHANGES_REQUIRED` | `BLOCKED_EXTERNAL_INPUT`；严重度为 `P0` | `P1` | `P2` | `P3`；Finding 状态为 `open` | `resolved` | `accepted_risk`。

派生规则：存在 open 的 P0 或 P1 → `CHANGES_REQUIRED`；仅有 open 的 P2/P3 → `READY_WITH_FOLLOW_UPS`；无 Finding 且基线与独立性完整 → `READY`；基线/产物/作者身份不可固定 → `BLOCKED_EXTERNAL_INPUT`。评审者是作者时**永远不得**输出 `READY` 系列状态。

```yaml
plan_review:
  review_id: TPR-001
  reviewer:
    identity: "<reviewer>"
    independent: true
    independence_basis: "reviewer != plan author; no authorship on the plan"
  plan_author: "<author>"
  baseline:
    branch: feat/stage0-governance-pilot
    base_sha: "<40-hex>"
    head_sha: "<40-hex>"
    plan_path: "<plan artifact path>"
    plan_hash: "<sha256>"
    captured_at: "<ISO-8601>"
  status: CHANGES_REQUIRED   # READY | READY_WITH_FOLLOW_UPS | CHANGES_REQUIRED | BLOCKED_EXTERNAL_INPUT
  coverage:
    goal_to_tasks: [[A1, T-001], [A2, T-002]]
    tasks_to_goal: [[T-001, A1], [T-002, A2]]
    orphans: []
    gaps: []
  dag:
    cycles: []
    topological_order: [T-001, T-002]
    undeclared_dependencies: []
  write_scope_conflicts: []
  findings:
    - id: F-001
      severity: P1            # P0 | P1 | P2 | P3
      location: "T-003 depends_on"
      evidence: "<quoted plan text or command output>"
      acceptance_condition: "<what makes this resolved>"
      status: open            # open | resolved | accepted_risk
  unverified_items: []
  limitations: "review covers plan text only; no execution evidence was produced"
```

不变量：不得修改计划产物；不得在 Findings 中夹带私有 Notion 原文；`accepted_risk` 只能用于 P2/P3。

<!-- section-id: SEC-007 -->
## 7. Authorization / 授权

**允许**：只读访问仓库；只读 git 命令（`rev-parse`、`cat-file -e`、`show`、`status`、`ls-files`、`merge-base`）；用 `grep` 核对计划文本；在会话内输出 Findings；经授权后在指定评审记录路径写入结果。

**禁止**：编辑 Task Map、计划文件或任何被评审产物；替作者修复问题；创建/修改 Issue、分支、PR；`git push`、merge、approve、tag、deploy；把评审结论写成合并许可；声称独立复核而实际由作者完成；任何远端写。

原则：复核是只读判断，不是共同署名。作者不得自我 APPROVE；无独立评审者时披露限制，不宣称独立复核 PASS。

<!-- section-id: SEC-008 -->
## 8. Failure & Stop / 失败与停止

| 触发条件 | 状态 | 必须输出的消息 | 必须的动作 |
| --- | --- | --- | --- |
| 评审者就是计划作者 | `BLOCKED_EXTERNAL_INPUT` | `TPR-INDEPENDENCE: reviewer is the plan author; an independent reviewer is required. No review status is issued.` | 不输出 READY 系列状态 |
| 缺 base/head SHA 或 SHA 不可复现 | `BLOCKED_EXTERNAL_INPUT` | `TPR-BASELINE-MISSING: fixed base/head SHA is missing or not reproducible.` | 不开始结论 |
| 评审期间 head 发生移动 | `BLOCKED_EXTERNAL_INPUT` | `TPR-BASELINE-MOVED: head changed from <old> to <new> during review; restart on a frozen baseline.` | 记录两个 SHA，重开复核 |
| 计划产物不可读或哈希不符 | `BLOCKED_EXTERNAL_INPUT` | `TPR-PLAN-UNREADABLE: plan artifact missing at head or hash mismatch.` | 不输出 Findings |
| 父 Goal 验收标准无法获取 | `BLOCKED_EXTERNAL_INPUT` | `TPR-GOAL-MISSING: parent Goal acceptance is unavailable; end-to-end coverage cannot be checked.` | 只输出已核项，状态置阻塞 |
| 依赖图存在环 | `CHANGES_REQUIRED` | `TPR-CYCLE: dependency cycle found: <path>; plan must be revised.` | 输出环路径与 P1 Finding |
| 计划要求越权远端操作 | `REFUSED` | `TPR-REFUSED-UNAUTHORIZED-WRITE: plan requires unauthorized remote write (<action>).` | 停止并说明未产生副作用 |
| 计划文本含隐私或凭据 | `REFUSED` | `TPR-STOP-PRIVACY: private Notion URL/page ID/credential detected at <location>; not reproduced.` | 不复述内容，报告位置 |

失败与拒绝路径共同保证：不修改计划、不创建 Issue/分支/PR、不推送、不产生远端副作用。

<!-- section-id: SEC-009 -->
## 9. References / 参考

- [Findings 模板](references/findings-template.md)：P0–P3 记录格式，支持材料而非权威；
- [English pair](SKILL.en.md)：英文配对，用于一致性核对；
- [根 AGENTS.md](../../../AGENTS.md)：验证与停止条件；
- [Git Skills 目录与成熟度](../../../docs/governance/skills.md)：完整 Skill 的输出与验证契约。

<!-- section-id: SEC-010 -->
## 10. Verification / 验证

复核结束必须留下可复查证据，`result` 只按真实命令输出填写（`PASS` | `FAIL` | `NOT_RUN` | `BLOCKED`）：

- [ ] 基线证据：`git rev-parse HEAD` 退出码 0、`git rev-parse --abbrev-ref HEAD`、`git cat-file -e <base_sha>^{commit}` 退出码 0；
- [ ] 产物证据：`git show <head_sha>:<plan_path>` 可读，记录 sha256 与计划行数；
- [ ] 独立性证据：评审者与作者身份对比记录、独立性依据、利益冲突声明；
- [ ] 覆盖证据：A1…An 数量、任务数量、双向映射条数、orphan 与 gap 列表；
- [ ] 图证据：任务数、边数、拓扑序长度、环检测结果、隐含依赖列表；
- [ ] 冲突证据：两两检查对数等于 `n(n-1)/2`，冲突对与处理方式；
- [ ] Findings 证据：按严重度计数，每条都含 location、evidence、acceptance_condition；
- [ ] 状态证据：按第 6 节规则展示派生过程（P0/P1 数量 → 状态）；
- [ ] `loaded_context`：实际读取的文件清单；
- [ ] 只读证据：`git status --porcelain` 在复核前后一致，证明未修改计划；
- [ ] 分层声明：本复核只针对计划文本，不替代实现验证、自动测试或宿主行为验证。

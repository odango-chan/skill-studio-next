---
name: task-breakdown
description: 新 Goal 需要拆解为可验收任务时触发，产出 Task Map、依赖 DAG、Write Scope 冲突分析与 Integration Plan 草案
maturity: complete
version: 0.1.0
protocol: stage0-pilot
locale: zh-CN
pair: SKILL.en.md
---

<!-- section-id: SEC-001 -->
## 1. Purpose / 目的

本 Skill 把**已获授权的 Goal** 拆解为可交付、可验收、可独立验证的任务集合，并显式暴露依赖顺序、并行写冲突与集成路径。输出是**计划草案**，不是 GitHub Issue、不是分支、不是承诺：任何任务条目在获得新的明确授权前都不会落到 GitHub 或其他远端系统。

契约目标：

- 每个任务都有单一交付物、验收标准、可执行验证命令与 Write Scope；
- 依赖关系可机械核对（DAG + 拓扑序），不依赖口头保证；
- 并行写入冲突在开工前被发现，而不是在合并阶段才暴露；
- 基线缺失、依赖成环、越权远端写等情形以明确状态停止，不"先做起来再说"；
- 中文 `SKILL.md` 是权威版本；`SKILL.en.md` 必须表达同一组约束，不得弱化任何禁令。

<!-- section-id: SEC-002 -->
## 2. When to Use / When Not to Use / 使用与不使用场景

**使用（应同时满足）**

- 收到一个已授权的 Goal（Issue 编号、任务说明或明确的人工指令），需要拆成多个可验收任务；
- 已确认试点基线与授权分支，能提供 base SHA 与当前 head SHA；
- 产出将作为计划草案，供人工评审或后续 `task-plan-review` 使用。

**不使用（改走对应流程）**

- 计划复核（非作者）→ `task-plan-review`；
- Git 工程设计或基线变更审查 → `design-review`；
- 正式文档双语增删改 → `bilingual-docs`；
- 小范围 Diff 审查 → `code-review`（骨架，非生产级）；
- 计划已批准、只需执行 → 直接用已批准计划，不重新拆解；
- Notion 原生页面评审 → 走 Notion 原生流程，不强制本 Skill；
- 无授权、无基线、或 Goal 只存在于私有 Notion 页面 → 停止（见第 8 节），不产出计划。

<!-- section-id: SEC-003 -->
## 3. Inputs / 输入

输入以实时仓库事实为准；Issue 只是补充材料，冲突时记录差异并以仓库为准。

| 输入 | 必填 | 可接受形式 | 缺失时的状态 |
| --- | --- | --- | --- |
| `goal_statement` | 是 | 授权 Issue 编号/链接 + 原文摘录（不含私有 Notion 信息） | REFUSED |
| `baseline.base_sha` | 是 | 40 位或 7–40 位十六进制，且存在于本地对象库 | BLOCKED_EXTERNAL_INPUT |
| `baseline.head_sha` | 是 | `git rev-parse HEAD` 的实际输出 | BLOCKED_EXTERNAL_INPUT |
| `baseline.branch` | 是 | 授权分支名，须与 `git rev-parse --abbrev-ref HEAD` 一致 | BLOCKED_EXTERNAL_INPUT |
| `scope` / `out_of_scope` | 是 | 明确路径、行为或显式"无" | BLOCKED_EXTERNAL_INPUT |
| `write_scope` | 是 | 每个任务的仓库相对路径前缀列表 | BLOCKED_EXTERNAL_INPUT |
| `dependencies` | 是 | 已知外部依赖、上游任务、环境限制；可写"无" | BLOCKED_EXTERNAL_INPUT |
| `live_repository_facts` | 是 | 本会话只读命令输出（`git ls-files`、`grep`、目录列表） | BLOCKED_EXTERNAL_INPUT |
| `authorization` | 是 | 授权 Issue 编号、允许动作、禁止动作、有效期 | REFUSED |

不接受"大概在某个分支上"这类口头基线；无法复现的基线视为缺失。

<!-- section-id: SEC-004 -->
## 4. Preconditions / 前置条件

以下条件必须全部满足，且逐条留存命令与退出码：

1. `git rev-parse --abbrev-ref HEAD` 等于授权分支；
2. `git rev-parse HEAD` 等于提供的 `head_sha`；
3. `git cat-file -e <base_sha>^{commit}` 退出码为 0；
4. `git merge-base --is-ancestor <base_sha> HEAD` 退出码为 0（base 必须是 head 的祖先）；
5. 授权范围覆盖 Goal 与 `write_scope`（对照根 `AGENTS.md` 第 2 节与 `docs/governance/baseline-inventory.md` 的冻结 Write Scope）；
6. 拆解本身不需要任何远端写：创建 Issue、分支、PR 都不是本 Skill 的动作；
7. 只加载根 `AGENTS.md` 与本 `SKILL.md`，`references/` 按需读取，不预读全部上下文。

任一条件不满足 → 按第 8 节停止，不输出半成品 Task Map。

<!-- section-id: SEC-005 -->
## 5. Procedure / 过程

1. **冻结基线**：执行 `git rev-parse --abbrev-ref HEAD`、`git rev-parse HEAD`、`git status --porcelain`，把 branch、base_sha、head_sha 与捕获时间写入 `baseline`；工作树若有未提交改动，记录但不擅自清理。
2. **归一化 Goal**：把 Goal 拆成可观察、可判定的验收标准 A1…An；无法判定的条目立即转为 Open Question，并标记是否阻塞，不得用模糊措辞充当验收。
3. **采集实时事实**：用 `git ls-files -- <path>`、`grep`、目录列表确认候选文件是否存在；只记录命令输出，不凭记忆或 Issue 转述推断仓库现状。
4. **拆解任务**：按"一个任务一个交付物"生成 `T-NNN`；每个任务必须携带 `deliverable`、`acceptance`、`verification`、`write_scope`、`depends_on`，缺任一字段该任务不成立。
5. **建立依赖 DAG**：节点为任务，边为"前置 → 后继"；用三色 DFS 检测环；输出拓扑序，确保每个任务恰好出现一次；记录孤立节点（无依赖也无后继）并说明原因。
6. **并行写冲突分析**：对所有任务两两求 `write_scope` 交集，检查对数必须为 `n(n-1)/2`；冲突对必须给出处理方式：`serialize`（串行）、`split`（拆分文件）、`refine_scope`（细化路径）或 `merge`（合并任务）。
7. **写验证契约**：为每个任务的每条 acceptance 指定 `command`、`expect_exit` 与证据形式（stdout、JSON 或落盘文件）；不可执行时标 `NOT_RUN` 并说明原因，不得写成 PASS。
8. **制定 Integration Plan**：给出合并顺序、阶段检查点、父 Goal 端到端验收、回滚点（通常为 base_sha）与证据汇总位置。
9. **登记 Open Questions**：每条含 `Q-NNN`、问题、影响范围、是否阻塞、所需外部输入；阻塞项必须让整体状态降级。
10. **判定状态并声明副作用**：按第 6 节规则输出 `PROPOSED`、`BLOCKED_EXTERNAL_INPUT` 或 `REFUSED`，并明确声明未创建 Issue、未创建分支、未推送、未修改工作树。

<!-- section-id: SEC-006 -->
## 6. Output Contract / 输出契约

输出为单个结构化计划草案，字段如下，状态枚举固定：

- 整体 `status`：`PROPOSED` | `BLOCKED_EXTERNAL_INPUT` | `REFUSED`；
- 任务 `status`：`proposed` | `blocked` | `dropped`；
- 冲突 `resolution`：`serialize` | `split` | `refine_scope` | `merge`。

```yaml
task_map:
  goal: "G-001 一句话目标"
  baseline:
    repo: skill-studio-next
    branch: feat/stage0-governance-pilot
    base_sha: "<40-hex>"
    head_sha: "<40-hex>"
    captured_at: "2026-12-13T21:55:00+08:00"
  status: PROPOSED            # PROPOSED | BLOCKED_EXTERNAL_INPUT | REFUSED
  tasks:
    - id: T-001
      deliverable: "新增 task-breakdown Skill 三个文件"
      acceptance:
        - "SKILL.md 与 SKILL.en.md 均含 SEC-001 至 SEC-010"
      verification:
        command: "node scripts/governance/check-skill-structure.mjs"
        expect_exit: 0
        evidence: "stdout JSON + exit code"
      write_scope:
        - ".agents/skills/task-breakdown/"
      depends_on: []
      status: proposed        # proposed | blocked | dropped
  dependency_dag:
    nodes: [T-001, T-002]
    edges: [[T-001, T-002]]   # 前置 -> 后继
    topological_order: [T-001, T-002]
    cycle: false
  write_conflicts:
    pairs_checked: 1
    conflicts:
      - paths: [".agents/skills/task-breakdown/"]
        tasks: [T-001, T-003]
        resolution: serialize
  integration_plan:
    merge_order: [T-001, T-002]
    checkpoints:
      - after: T-002
        gate: "结构检查退出码 0 且有人工语义复核记录"
    end_to_end_acceptance: ["A1 至 An 全部有任务覆盖"]
    rollback_point: "<base_sha>"
  open_questions:
    - id: Q-001
      question: "英文语义复核由谁执行"
      blocking: true
      needed_input: "人工评审者身份"
  side_effects:
    github_issues_created: false
    branches_created: false
    remote_writes: false
```

不变量：

- `status: PROPOSED` 仅当所有任务字段齐全、DAG 无环、冲突已解决（或无冲突）、Open Questions 无阻塞项；
- 任一阻塞的 Open Question → `BLOCKED_EXTERNAL_INPUT`；
- 授权或范围违规 → `REFUSED`，只输出拒绝原因与缺失项，不输出任务清单；
- 输出中不得出现 `issue_number`、`created` 等暗示远端创建的字段。

<!-- section-id: SEC-007 -->
## 7. Authorization / 授权

**允许**：只读访问本仓库；执行只读 git 命令（`rev-parse`、`cat-file -e`、`merge-base --is-ancestor`、`status`、`ls-files`、`show`）；使用 `grep`/目录列举采集事实；在授权明确包含的路径写入计划草案；在会话内输出结果。

**禁止**：创建或修改 GitHub Issue、label、milestone、Project；创建分支、PR；`git push`、merge、approve、tag、release、deploy；修改 `write_scope` 之外的文件；读取或写入私有 Notion URL、页面 ID、内部原文或凭据；任何远端写操作。

原则：计划草案不等于 Issue。需要把任务登记为 Issue 时，由人工另行授权并显式执行；本 Skill 只给建议，不执行登记。

<!-- section-id: SEC-008 -->
## 8. Failure & Stop / 失败与停止

| 触发条件 | 状态 | 必须输出的消息 | 必须的动作 |
| --- | --- | --- | --- |
| 缺失或无法复现 base_sha/head_sha | `BLOCKED_EXTERNAL_INPUT` | `TD-BLOCKED-BASELINE: missing or invalid base_sha/head_sha; provide git rev-parse output and branch name.` | 不输出任务清单 |
| base 不是 head 祖先，或 branch 与授权不符 | `BLOCKED_EXTERNAL_INPUT` | `TD-BASELINE-MISMATCH: base_sha is not an ancestor of head_sha, or branch differs from the authorized branch.` | 复述两值差异后停止 |
| 依赖图存在环 | `BLOCKED_EXTERNAL_INPUT` | `TD-CYCLE: dependency cycle detected between <task ids>; scope or ordering must be redefined by the requester.` | 输出环路径，不做"临时断环" |
| 任务需要未授权的远端写 | `REFUSED` | `TD-REFUSED-REMOTE-WRITE: requested action requires unauthorized remote write (<action>); no remote side effect was produced.` | 拒绝该任务，其余草案可保留 |
| Goal 未授权或来自私有 Notion | `REFUSED` | `TD-REFUSED-UNAUTHORIZED-GOAL: goal source is not an authorized Issue or instruction.` | 不读取、不复述私有内容 |
| 授权被撤销或范围中途变化 | `REFUSED` | `TD-STOP-AUTH-REVOKED: authorization revoked or scope changed; stop and request new explicit authorization.` | 立即停止，保留已有证据 |
| 输入中夹带隐私或凭据 | `REFUSED` | `TD-STOP-PRIVACY: private Notion URL/page ID/credential detected; not recorded, review aborted.` | 不写入任何输出，报告位置 |
| 某交付物无法定义可执行验收 | `BLOCKED_EXTERNAL_INPUT` | `TD-UNVERIFIABLE-ACCEPTANCE: <deliverable> has no executable acceptance; converted to blocking open question.` | 该任务不产出 |

所有失败路径共同保证：不创建 Issue、不创建分支、不推送、不修改工作树、不产生任何远端副作用；输出只包含已确认事实、缺失项与恢复所需输入。

<!-- section-id: SEC-009 -->
## 9. References / 参考

按需读取，不默认加载全部：

- [Task Map 模板](references/task-map-template.md)：结构化草案模板，支持材料而非权威；
- [English pair](SKILL.en.md)：英文配对，用于一致性核对；
- [根 AGENTS.md](../../../AGENTS.md)：授权、禁令与验证规则；
- [Git Skills 目录与成熟度](../../../docs/governance/skills.md)：Skill 文件契约与分层验证；
- [试点基线盘点](../../../docs/governance/baseline-inventory.md)：冻结的 Write Scope 与排除清单。

以下代码块是**模板占位示例**，不是本 Skill 的有效参考链接，仅用于演示"证据以相对链接记录"的写法（占位路径不存在，请勿当作真实链接）：

```text
Template placeholder only (not a real link): [Evidence](../evidence/example.md)
```

<!-- section-id: SEC-010 -->
## 10. Verification / 验证

执行本 Skill 后必须留下可复查的证据，且只按实际命令输出填写 `result`（`PASS` | `FAIL` | `NOT_RUN` | `BLOCKED`）：

- [ ] 基线证据：记录 `git rev-parse HEAD`（退出码）、`git rev-parse --abbrev-ref HEAD`、`git merge-base --is-ancestor <base> HEAD`（退出码）；
- [ ] 工作树证据：开始与结束时各记录一次 `git status --porcelain`，确认无越界改动；
- [ ] `loaded_context`：列出实际读取的文件（默认仅根 `AGENTS.md` 与本 `SKILL.md`，按需读取的 `references/` 单独列出）；
- [ ] DAG 证据：任务数、边数、拓扑序覆盖每个任务恰好一次、环检测结果；
- [ ] 冲突证据：两两检查对数等于 `n(n-1)/2`，冲突对与处理方式逐一列出；
- [ ] 字段完整性：每个任务均具备 `deliverable`、`acceptance`、`verification`、`write_scope`、`depends_on`；
- [ ] 状态一致性：无阻塞 Open Question 时才允许 `PROPOSED`，否则为 `BLOCKED_EXTERNAL_INPUT`；
- [ ] 副作用证据：`github_issues_created: false`、`remote_writes: false`，并附只读命令结果；
- [ ] 分层声明：本 Skill 的结构自检不等于宿主行为验证（V3/V4），也不等于真任务演练（V5），不得跨层宣称通过。

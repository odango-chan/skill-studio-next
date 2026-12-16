# GitHub Issue 任务契约模板

> 本模板用于复杂、跨模块或跨 Agent 的工程任务。创建 Issue 前必须取得明确授权并检查重复项。所有尖括号占位符都必须替换为事实，或明确标记 `NOT_PROVIDED` / `NOT_RUN` / `UNKNOWN`；不得留下看似已确认的虚构内容。

## 标题

`[<area>] <observable goal>`

## 1. Context / Problem

- 背景：
- 当前行为 / 现状：
- 问题影响：
- 期望结果：
- 来源与采集时间：

说明：只写已确认且允许共享的事实。把推断和待验证假设放在 Findings，不要混入事实描述。

## 2. Engineering Baseline

- Repository: `<owner/repo>`
- Default branch: `<branch>`
- Working branch: `<branch | NOT_CREATED>`
- Base SHA: `<full SHA | NOT_PROVIDED>`
- Head SHA: `<full SHA | NOT_PROVIDED>`
- Worktree: `clean | dirty | NOT_CHECKED`
- Related Issue(s): `<numbers/links | none>`
- Related PR(s): `<numbers/links | none>`
- Captured at: `<ISO-8601>`

代码任务开始前，接收者必须重新核对远端状态；本节是创建时快照，不是未来状态的保证。

## 3. Goal

用可观察、可判定的结果描述最终目标：

- G-01:
- G-02:

## 4. Findings and Open Questions

| ID | Classification | Description | Evidence / Location | Required action |
| --- | --- | --- | --- | --- |
| F-01 | CONFIRMED / HYPOTHESIS / OPEN_QUESTION | <description> | <path, line, test, log, or NOT_PROVIDED> | <verify / fix / decide> |

分类规则：

- `CONFIRMED`：有可复查代码、日志、测试或实时状态证据；
- `HYPOTHESIS`：存在合理风险路径，但尚未证明或复现；
- `OPEN_QUESTION`：缺少决策或外部输入，不能自行猜测。

## 5. Scope

### In scope

- <path / behavior / test / evidence>

### Out of scope

- <explicit exclusion>

### Non-goals

- <work that must not be added>

## 6. Constraints and Invariants

列出接收者必须遵守的具体规则，不要只写外部文档链接。

1. <invariant>
2. <compatibility / platform constraint>
3. <data retention / privacy rule>
4. <GitHub governance boundary>

### Authoritative sources

| Source | Relevant section | Required content copied into this Issue? | Access dependency |
| --- | --- | --- | --- |
| <public or authorized source> | <section> | yes / no + reason | supplementary only / required input |

不得把私有 Notion URL、页面 ID、凭据、用户本机绝对路径或未经授权的内部资料写入 Issue。

## 7. Dependencies and Sequencing

| ID | Dependency | Owner / Source | Blocking | Required before |
| --- | --- | --- | --- | --- |
| D-01 | <dependency or none> | <owner/source> | yes/no | <task/phase> |

执行顺序：

1. <step>
2. <step>

## 8. Acceptance Matrix

每一项都必须能判定，且必须指定验证方法和证据。

| ID | Acceptance criterion | Verification method / command | Expected result | Evidence |
| --- | --- | --- | --- | --- |
| AC-01 | <observable condition> | <real command or method> | <expected> | <stdout / JSON / CI / artifact> |

验证层必须区分：静态检查、单元/集成测试、真实宿主/跨进程验证、发布/安装验证。低层 PASS 不得替代高层验证。

## 9. Deliverables

- Code / document / configuration:
- Tests:
- Evidence:
- PR:
- Final report:

## 10. Verification Requirements

- Required commands:
  - `<command>`
- Required environments:
  - <Windows / Linux / VS Code / DSH version>
- CI:
  - <required workflows and current-head binding>
- NOT_RUN / BLOCKED handling:
  - 未执行必须标记并说明原因；不得推断 PASS。
- Evidence provenance:
  - 记录 source commit、工作树状态、命令、退出码、环境和证据文件 SHA-256（适用时）。

## 11. Authorization and GitHub Boundaries

### Explicitly allowed

- <repository and branch>
- <specific source/test paths>
- <authorized Issue/PR actions>

### Explicitly forbidden

- <main modification>
- <force push / merge / Ready / approve / tag / release / deploy>
- <unapproved Issue/PR/Project/automation changes>

授权只覆盖明确列出的动作。创建 Issue 不代表授权创建分支、Commit 或 PR；实施授权不代表授权合并或发布。

## 12. Final Report Format

要求接收者按以下结构交付：

A. Baseline and Git delivery: Base/Head, branch, commits, changed paths, diff stat.

B. Implementation: design/behavior changes and mapping to findings.

C. Verification: exact commands, exit codes, environment, CI run IDs/URLs tied to Head.

D. Acceptance matrix: every AC ID as PASS / FAIL / BLOCKED / NOT_RUN / PENDING_REVIEW.

E. Residual risks and unverified items.

不得省略失败、未执行或无法验证的项目。

## 13. Recovery

会话中断后，先重新读取本 Issue、评论、关联 PR、branch Head、main/base、Commit、Diff 和 CI。以实时远端状态为准，不重复已完成工作，不覆盖更新的 Commit。任务契约需要变更时，先取得授权，再更新 Issue 并记录变更原因。

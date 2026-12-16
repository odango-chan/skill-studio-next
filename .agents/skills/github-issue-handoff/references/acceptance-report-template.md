# 实施与验收报告模板

> 本模板要求报告可从实时 GitHub 状态和实际命令复核。不得填入推测的 SHA、测试结果或 CI 结论。

## A. 工程基线与 Git 交付

| 项目 | 值 |
| --- | --- |
| Repository | <owner/repo> |
| Issue | <number / URL / state> |
| Branch | <branch> |
| Base SHA | <full SHA> |
| Previous Head | <full SHA> |
| Current Head | <full SHA> |
| PR | <number / URL / OPEN-DRAFT etc.> |
| Worktree | clean / dirty / inaccessible |
| Diff stat | <actual output> |

Commit：

| SHA | Message | Purpose |
| --- | --- | --- |
| <sha> | <message> | <purpose> |

## B. 实施结果

| Finding / Task ID | Root cause or goal | Changed paths | Implementation | Status |
| --- | --- | --- | --- | --- |
| <ID> | <evidence-based cause> | <Changed paths> | <what changed> | IMPLEMENTED / BLOCKED |

确认事实与假设必须分开报告。若某项在实施前已修复，提供对应代码和测试证据，不要重复计算为本轮变更。

## C. 验证与 CI

| Command / Workflow | Environment | Exit / Conclusion | Evidence | Head binding |
| --- | --- | --- | --- | --- |
| <actual command> | <OS/tool versions> | <Exit code / conclusion> | <log/artifact> | <full SHA> |

每条命令必须是实际执行的命令，记录完整命令与 exit code。未执行写 NOT_RUN 并说明原因。CI 必须核对 run 对应的 commit SHA，不能只看绿色徽章。

## D. Acceptance Matrix

| ID | Criterion | Status | Verification evidence | Limitation |
| --- | --- | --- | --- | --- |
| AC-01 | <criterion> | PASS / FAIL / BLOCKED / NOT_RUN / PENDING_REVIEW | <path, log, run URL> | <scope limitation> |

状态含义：

- PASS：当前相关 Head 有实际证据满足验收条件；
- FAIL：实际验证未满足条件；
- BLOCKED：外部输入、权限或环境阻止验证；
- NOT_RUN：没有执行；
- PENDING_REVIEW：等待非作者复核或 Owner 决策。

## E. Residual risks and unverified items / 剩余风险与未验证项

- Confirmed residual risks:
- Hypotheses:
- BLOCKED:
- NOT_RUN:
- External dependencies:
- Rollback / recovery notes:

## F. 最终交付状态

- Implementation: COMPLETE / PARTIAL / BLOCKED
- Verification: PASS / PARTIAL / FAIL / NOT_RUN
- Independent review: PASS / CHANGES_REQUIRED / BLOCKED / NOT_RUN
- PR state: <actual state>
- Issue state: <actual state>
- Requested next action: <specific action>

实施完成不等于验收完成。作者不得自我 APPROVE；无独立评审时必须明确标记 NOT_RUN 或 PENDING_REVIEW。

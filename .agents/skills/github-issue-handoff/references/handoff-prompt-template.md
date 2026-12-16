# 短启动与恢复提示词模板

> 仅当接收者已确认能够访问 Issue 时使用 Issue pointer 模式。若访问能力未知或被拒绝，不得只发链接。

## 1. 通用启动提示词

```text
请执行 GitHub Issue：<owner/repo>#<number>（<Issue URL>）。

1. 完整读取 Issue 正文和与本任务相关的讨论，不要只看标题或摘要。
2. 重新核对仓库、分支、main/base、当前 Head、工作区、关联 PR、Commits 和 CI；不要沿用旧聊天或报告中的状态。
3. Issue 是任务范围、约束和验收标准的权威契约；实时 GitHub 状态是当前代码与交付状态的事实来源。
4. 严格遵守 Issue 中的 Scope、Non-goals、Authorization 和 GitHub 操作边界。
5. 只实施已授权范围；发现契约与实时状态冲突、缺少必要输入或访问权限不足时，先停止受影响操作并报告。
6. 按 Issue 的 Acceptance Matrix 逐项验证；未执行标记 NOT_RUN，阻塞标记 BLOCKED，不得推断 PASS。
7. 按 Issue 指定格式提交最终报告，列出 Base/Head、Commits、变更路径、真实命令及退出码、CI 证据、矩阵和剩余风险。

不得自动扩大权限；不得把实施完成等同于独立验收通过。
```

## 2. 已有分支 / PR 的启动提示词

在通用提示词中增加：

- Authorized branch: `<branch>`
- Existing PR: `<repo>#<number> <URL>`
- Baseline recorded when Issue was created: `<base SHA>..<head SHA>`
- Before writing: verify the latest remote branch Head and PR state.
- Continue on the existing branch/PR only if the Issue explicitly authorizes it.

如果远端 Head 已变化，以最新状态为准，不得覆盖他人提交。

## 3. 中断恢复提示词

```text
请从 GitHub Issue <owner/repo>#<number> 恢复任务。

不要依赖上一个会话的总结作为当前状态。请重新读取 Issue 全文和讨论，并核对关联 PR、分支 Head、main/base、Commit、Diff、Checks/CI。

先输出：
- 当前真实基线；
- 已实施但尚未验证的项目；
- 已有验证证据及其绑定的 Head；
- BLOCKED / FAILED / NOT_RUN / PENDING_REVIEW 项；
- 下一步最小可执行工作。

不得重复已经完成的修改，不得覆盖更新的 Commit，不得未经授权修改 Issue 契约或扩大 GitHub 操作范围。
```

## 4. 无 GitHub Issue 访问能力时

禁止发送只有 Issue 链接的提示词。协调者必须通过接收者可访问的渠道提供完整任务契约副本，并注明：

- 来源 Issue 编号与 URL；
- Issue 正文的版本/读取时间；
- 是否包含相关评论中的决策；
- 副本是否完整；
- 接收者应报告无法核对实时 GitHub 状态的限制。

如果无法提供完整副本或无法保证任务约束完整，停止交接并标记 BLOCKED。

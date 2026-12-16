# 中断恢复协议

本协议用于 Agent 会话中断、模型切换、工具断连或任务移交。恢复目标是从最新 GitHub 事实继续，而不是复述上次聊天。

## 1. 必须重新读取的对象

按顺序读取并记录采集时间：

1. 完整 Issue 正文、状态、更新时间和全部相关评论；
2. Issue 关联的 PR，以及 PR 描述、状态、Draft 标记、Base 和 Head；
3. 目标分支最新远端 Head；
4. main/base 最新 SHA；
5. 自上次报告以来新增的 Commit、文件列表和 Diff；
6. 与当前 Head 对应的 Checks / CI run、状态、结论和链接；
7. 最近的 Review、PR 评论和 Issue 讨论；
8. 工作区状态（如果当前执行环境可以访问工作区）。

不要把缓存的搜索结果、旧报告、聊天摘要或 Agent 自述当作当前事实。

## 2. 建立恢复快照

记录：

| 字段 | 当前值 |
| --- | --- |
| repository | <owner/repo> |
| issue | <number / state / updated_at> |
| branch | <branch> |
| base SHA | <sha> |
| head SHA | <sha> |
| PR | <number / state / draft / base / head> |
| new commits | <list or none> |
| checks | <run IDs, conclusions, head binding> |
| worktree | clean / dirty / inaccessible |
| captured_at | <ISO-8601> |

如果无法读取某一对象，写 `NOT_ACCESSIBLE`，不能从旧记录补成当前状态。

## 3. 对照任务契约

逐项比较：

- Issue Scope 与实际 Diff；
- Acceptance Matrix 与已存在测试/证据；
- Authorization 与计划执行动作；
- 上次报告与当前 Head；
- CI 证据绑定的 SHA 与当前 Head。

发现冲突时：

1. 记录冲突双方的原始事实；
2. 区分代码已经改变、Issue 过时、PR 已更新、权限变化或证据过期；
3. 暂停受影响的写操作；
4. 未经授权不得静默修改 Issue、PR 目标或验收标准。

## 4. 恢复状态分类

每个验收项只使用以下状态：

- `IMPLEMENTED`：代码或交付物已存在，但不代表验证通过；
- `VERIFIED`：有与当前相关 Head 绑定的实际验证证据；
- `BLOCKED`：缺少权限、环境或外部输入；
- `FAILED`：实际验证失败；
- `NOT_RUN`：尚未执行；
- `PENDING_REVIEW`：等待独立复核或 Owner 决策。

禁止将 IMPLEMENTED、测试名称存在或旧 Head 的 CI 结果升级为 VERIFIED。

## 5. 选择继续点

1. 保留已 VERIFIED 且证据仍绑定当前相关 Head 的项目。
2. 对 Head 已变化、证据失效或覆盖范围不一致的项目重新验证。
3. 优先处理阻塞后续工作的最小依赖项。
4. 不重复已经实施的代码变更。
5. 不覆盖其他 Agent 新增的 Commit 或未提交工作。
6. 需要更改任务契约时，先请求授权并记录 Issue 更新。

## 6. 恢复报告

恢复后先给出简短状态摘要：

- Live baseline；
- Verified / Implemented / Blocked / Failed / Not Run；
- 新发现的冲突；
- 下一步动作；
- 是否需要用户决策或新授权。

恢复报告本身不构成验收通过。

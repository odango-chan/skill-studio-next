---
name: github-issue-handoff
description: 复杂跨代理工程任务需要自包含 GitHub Issue、短启动提示词与中断恢复时触发
maturity: complete
version: 0.1.0
protocol: stage1
locale: zh-CN
pair: SKILL.en.md
---

<!-- section-id: SEC-001 -->
## 1. Purpose / 目的

本 Skill 将复杂工程任务整理为可跨会话、跨 Agent 接手的 **GitHub Issue 任务契约**，并生成简短的启动/恢复提示词。它解决长提示词、上下文丢失、接收 Agent 无法访问设计文档，以及实施状态只能从旧聊天恢复的问题。

核心模型：

- **Issue = 任务契约**：完整保存目标、范围、约束、验收标准、验证要求和权限边界。
- **PR = 实施与证据**：保存代码变更、Commit、测试、CI、评审发现和交付状态。
- **Chat = 协调入口**：用于澄清、决策、授权和传递短提示词，不作为唯一的长期任务记录。
- **Live GitHub state = 当前事实**：当前分支、Head、PR、Commit、CI 和讨论状态必须重新读取，不能沿用旧报告。

Issue 必须自包含。接收 Agent 不应为了理解必要任务约束而依赖原始聊天、私有 Notion 页面、Google Docs、用户本机文件或不可访问的连接器。外部文档可以作为补充参考，但必要约束必须经授权提炼并写入 Issue。

本 Skill 只定义交接工作流，不替代设计评审、任务拆解、代码审查、独立验收或项目治理。

<!-- section-id: SEC-002 -->
## 2. When to Use / When Not to Use / 使用与不使用场景

### 使用 Issue-backed handoff

满足下列任一情况时，优先建议使用自包含 GitHub Issue：

- 任务跨越多个模块、目录、工作流或仓库；
- 有多项 Findings、整改批次或明确的验收矩阵；
- 任务说明太长，难以稳定放进单条提示词；
- 需要 DSH、Codex、Gemini 等不同 Agent 或不同会话接力；
- 接收 Agent 无法访问原始设计文档或当前聊天；
- 任务可能中断，需要之后从 GitHub 事实恢复；
- 需要长期保留范围、约束、证据和未完成项。

### 不使用或不强制创建 Issue

- 小型、一次性、上下文完整的任务：直接在聊天中处理；
- 中等任务：可使用包含完整背景和验收条件的提示词；
- 只是讨论、头脑风暴或尚未形成明确目标：先澄清，不急于登记；
- 已有 Issue 完整覆盖任务：复用现有 Issue，不另建重复项；
- 接收 Agent 无法访问 GitHub：不得只发送 Issue 链接；应由协调者通过可访问渠道提供完整契约副本，或先解决访问问题；
- 用户明确要求不创建 Issue：遵守用户要求。

不要为了使用本 Skill 而把所有任务都转成 Issue。Issue 数量不是工作质量指标。

<!-- section-id: SEC-003 -->
## 3. Inputs / 输入

| 输入 | 必填 | 说明 | 缺失处理 |
| --- | --- | --- | --- |
| `goal` | 是 | 用户授权的目标与预期结果 | BLOCKED_EXTERNAL_INPUT |
| `task_complexity` | 是 | small / medium / complex 及判断理由 | 先澄清或直接处理 |
| `repository` | 使用 GitHub Issue 时必填 | owner/repo | BLOCKED_EXTERNAL_INPUT |
| `baseline` | 代码任务必填 | branch、base SHA、head SHA、工作区状态；新任务可记录当前 main | BLOCKED_EXTERNAL_INPUT |
| `existing_issue_pr` | 是 | 相关 Issue / PR 编号；明确写 none 也可 | BLOCKED_EXTERNAL_INPUT |
| `scope` | 是 | in-scope、out-of-scope、受影响路径/行为 | BLOCKED_EXTERNAL_INPUT |
| `acceptance` | 是 | 可观察、可判定的验收标准与验证方式 | BLOCKED_EXTERNAL_INPUT |
| `constraints` | 是 | 设计不变量、兼容性、平台和安全边界 | BLOCKED_EXTERNAL_INPUT |
| `authorization` | 是 | 可执行的远端写操作、仓库和分支范围、禁止动作 | 未授权写操作为 REFUSED |
| `recipient` | 是 | 接收 Agent / 人员及其实际可访问的工具、仓库和 Issue | BLOCKED_EXTERNAL_INPUT |

还应收集已知依赖、确认事实、待验证假设、测试环境、证据要求、交付报告格式，以及原始资料中允许提炼到 GitHub 的范围。

<!-- section-id: SEC-004 -->
## 4. Preconditions / 前置条件

创建或交接前，必须逐项确认：

1. 用户已明确授权目标任务；任务内容没有超出授权范围。
2. 已检查仓库、默认分支、目标分支、Base/Head、工作区和现有 PR；代码任务不得凭旧聊天假设当前基线。
3. 已搜索同一仓库中的现有 Issue，避免重复创建；已有 Issue 能覆盖目标时优先复用。
4. 已确认接收 Agent 是否能读取目标 GitHub 仓库、Issue 和必要 PR。不能假设不同 Agent 的连接器能力相同。
5. 已将必要设计约束、术语、状态枚举、验收标准和权限限制整理进 Issue 正文；不能只留下外部文档链接。
6. 事实、推断、待验证假设和未执行项已明确区分；不能把推测写成已确认 Finding。
7. Issue 正文不包含私有 Notion URL、私有页面 ID、凭据、用户本机绝对路径或未经授权的内部资料。
8. 已区分“起草任务契约”与“创建/修改 GitHub Issue”。远端写操作必须有对应的明确授权。
9. 如任务已有 PR，已明确 Issue 与 PR 的关系；如尚无 PR，不得把创建 PR 的授权从创建 Issue 推导出来。

任一关键输入缺失时，输出草案或 BLOCKED，不得用猜测补齐。

<!-- section-id: SEC-005 -->
## 5. Procedure / 过程

### A. 判断任务承载方式

1. 按 SEC-002 判断 small / medium / complex。
2. 小任务直接聊天处理；中等任务使用完整提示词；复杂任务建议 Issue-backed handoff。
3. 检查是否已有 Issue，优先复用。只有目标、验收或权限范围确实不同，才考虑拆分或新建。
4. 如果接收 Agent 不具备 GitHub 访问能力，不能发 pointer-only 提示词。改为通过它能访问的渠道提供完整任务契约副本，并记录副本的来源与版本；否则停止交接。

### B. 建立自包含任务契约

5. 读取实时仓库与 GitHub 事实，记录 repository、branch、base/head SHA、当前 PR、相关 Commit 和已知 CI 状态。标记采集时间。
6. 归纳 Context / Problem：说明为什么做、当前行为、影响和期望结果。
7. 写 Goal：使用可观察结果，不用“完善一下”“处理好”等无法验收的表述。
8. 写 Findings：每项标记为 CONFIRMED、HYPOTHESIS 或 OPEN_QUESTION，并附证据位置；假设不得写成已复现缺陷。
9. 写 Scope / Non-goals：列出允许修改的路径、行为和明确排除项。
10. 写 Constraints：复制本次实施必须遵守的设计不变量、平台要求、兼容边界、数据保留要求和 GitHub 治理限制。
11. 写 Dependencies / Sequencing：列出前置任务、外部依赖、阻塞项和允许并行的部分。
12. 写 Acceptance Matrix：每项有唯一 ID、预期结果、验证方式和证据形式；区分代码检查、自动测试、真实宿主验证和发布验证。
13. 写 Deliverables / Report：指定 Commit、Diff、测试输出、CI、风险、未完成项和最终报告格式。
14. 写 Authorization：明确允许的远端动作、目标仓库/分支/PR，以及禁止的合并、Ready、Approve、Tag、Release、Deploy、关闭 Issue 等动作。

### C. 自包含性检查

15. 让一位没有原聊天和外部文档访问权限的接收者，仅凭 Issue 正文，能够回答：做什么、为什么做、改哪里、不改什么、按什么标准验收、如何验证、哪些操作被禁止。
16. 必要约束若只存在于外部链接，必须经授权提炼到 Issue；无法确认是否允许复制的内容不得外发，改标为缺失输入。
17. 将可访问的公开文档链接作为补充参考，不得让它成为理解核心任务的必要前提。
18. Issue 内容过长时优先重组标题、表格和附录；不得为了缩短而删掉安全约束、验收条件或权限边界。

### D. 创建或更新 Issue

19. 起草与远端写入分开处理。只有用户明确授权创建 Issue 后才调用 GitHub 写操作。
20. 创建前再次搜索重复 Issue，并确认仓库、标题、正文和目标关联无误。
21. 更新现有 Issue 时，保留已有讨论与有效信息；仅修改获授权的字段或正文。创建 Issue 的授权不自动包含编辑、关闭、加标签、分配负责人或修改里程碑的授权。
22. 写入后重新读取 Issue，核验编号、标题、正文完整性、仓库和状态。写入失败时明确报告，不得声称已创建。
23. Issue 是任务契约；若有 PR，在 Issue/PR 中建立清晰关联。不得因此自动创建分支或 PR。

### E. 生成短启动提示词

24. 提示词只包含：仓库、Issue 编号/链接、现有分支/PR（如有）、“完整读取 Issue 正文和相关讨论”、重新核对实时基线、执行边界、交付报告要求。
25. 明确 Issue 定义任务范围和验收条件；实时 GitHub 状态定义当前 branch/head/PR/CI 事实。
26. 不把完整 Issue 再复制进提示词；也不要省略让 Agent 识别任务的必要定位信息。
27. 对无法读取 Issue 的接收者，不发送只有链接的提示词；必须提供完整契约副本或停止。

### F. 中断恢复

28. 恢复时重新读取 Issue 全文、评论、关联 PR、目标分支、main/base、Head、Commit、Diff、Checks/CI 和最近讨论。
29. 按验收矩阵逐项分类：IMPLEMENTED、VERIFIED、BLOCKED、FAILED、NOT_RUN、PENDING_REVIEW。
30. 用最新远端事实对照上次报告；旧提示词、聊天摘要、Agent 自述和缓存记忆不能替代实时核验。
31. 从未完成项继续，不重复已完成工作，不覆盖他人新 Commit，不擅自改变 Issue 契约。
32. 若 Issue 与实时代码或 PR 状态冲突，记录差异并停止受影响的写操作；需要改变任务契约时先取得授权并更新 Issue。
33. 若接收 Agent 的 GitHub 访问、工具或权限发生变化，重新确认可访问范围，不能假定上次权限仍有效。

<!-- section-id: SEC-006 -->
## 6. Output Contract / 输出契约

每次使用输出一份简短交接记录。状态枚举：

- `DRAFT_ONLY`：已整理契约草案，尚未写入 GitHub；
- `ISSUE_CREATED`：已创建并重新读取核验 Issue；
- `ISSUE_UPDATED`：已按授权更新并核验现有 Issue；
- `HANDOFF_READY`：接收者访问能力已确认，短提示词已生成；
- `BLOCKED_EXTERNAL_INPUT`：缺少基线、授权、访问能力或验收信息；
- `REFUSED`：请求超出授权、涉及隐私外发或要求执行禁止动作。

~~~yaml
issue_handoff:
  status: DRAFT_ONLY
  task:
    goal: "<observable goal>"
    complexity: complex
    confirmed_findings: []
    hypotheses: []
    open_questions: []
  repository:
    full_name: "<owner/repo>"
    branch: "<branch | NOT_PROVIDED>"
    base_sha: "<sha | NOT_PROVIDED>"
    head_sha: "<sha | NOT_PROVIDED>"
    pull_request: "<number/url | none>"
    captured_at: "<ISO-8601>"
  issue:
    action: draft | create | update | reuse | none
    number: "<number | NOT_CREATED>"
    url: "<url | NOT_CREATED>"
    verified_after_write: false
  recipient:
    agent: "<agent>"
    github_issue_access: confirmed | denied | unknown
    handoff_mode: issue_pointer | full_contract_copy | blocked
  authorization:
    issue_write: granted | not_granted
    other_remote_writes: separately_authorized | not_authorized
  acceptance_matrix:
    - id: AC-01
      status: PENDING
      verification: "<command or method>"
      evidence: "<required evidence>"
  prompt: "<short handoff prompt or NOT_GENERATED>"
  side_effects:
    issue_created: false
    issue_updated: false
    branch_created: false
    pull_request_created: false
  remaining_blockers: []
~~~

最终记录必须区分 Issue 已创建与提示词已交付；不得把计划中的动作写成已完成的远端副作用。

<!-- section-id: SEC-007 -->
## 7. Authorization / 授权

### 允许的动作

- 读取公开或已授权的 GitHub 仓库、Issue、PR、Commit、Checks 和讨论；
- 起草 Issue 正文与短启动提示词；
- 在用户明确授权创建 Issue 后创建 Issue；
- 在用户明确授权修改现有 Issue 后，按授权范围更新正文或指定字段；
- 在用户明确授权后，按指定范围添加评论或关联现有 PR。

### 必须单独授权的动作

以下动作不得从“创建 Issue”或“实施任务已授权”自动推导：

- 创建/修改/关闭 Issue，添加 Label、Assignee、Milestone；
- 创建分支、Commit、PR，修改 PR 描述或状态；
- Draft 转 Ready、请求 Review、Approve、Merge；
- Tag、Release、Publish、Deploy；
- GitHub Projects、自动化、定时任务、仓库权限和保护规则变更。

如果用户只授权起草，禁止执行任何远端写操作。授权必须覆盖目标仓库和动作；不明确时先问，不自行扩大解释。

不得把私有 Notion/Google Docs 页面、页面 ID、凭据或用户本机路径写入公开 Issue。仅提炼获准共享且完成脱敏的必要约束。

<!-- section-id: SEC-008 -->
## 8. Failure & Stop / 失败与停止

| 情况 | 状态 | 必须动作 |
| --- | --- | --- |
| 目标或验收不清楚 | BLOCKED_EXTERNAL_INPUT | 只列出最关键缺失项，不创建 Issue |
| 缺少仓库或实时基线 | BLOCKED_EXTERNAL_INPUT | 停止代码任务交接，先获取当前事实 |
| 已有 Issue 覆盖同一任务 | BLOCKED_EXTERNAL_INPUT 或复用 | 不创建重复 Issue；确认是否复用 |
| 未获 Issue 写入授权 | DRAFT_ONLY | 输出草案，不产生远端副作用 |
| 接收 Agent 无 GitHub 访问 | BLOCKED_EXTERNAL_INPUT | 不发送 pointer-only 提示词；提供完整副本或停止 |
| 私有资料、凭据或本机路径将被写入公开 Issue | REFUSED | 删除敏感内容；不外发、不回显秘密 |
| Issue 与实时仓库事实冲突 | BLOCKED_EXTERNAL_INPUT | 记录差异；不覆盖新 Commit 或悄悄改契约 |
| GitHub 写入失败或结果无法重新读取 | BLOCKED_EXTERNAL_INPUT | 报告失败/未核验，不声称创建成功 |
| 用户撤销授权或范围扩大 | REFUSED | 立即停止受影响写操作 |
| 要求未授权的 PR/合并/发布动作 | REFUSED | 拒绝该动作，保留已授权部分 |

任何失败路径都必须准确报告已发生的副作用。不能声称“没有副作用”，如果此前已经成功创建或更新了 Issue；应说明实际写入结果并停止后续未授权操作。

<!-- section-id: SEC-009 -->
## 9. References / 参考

按需读取，不默认加载全部参考文件：

- [Issue 任务契约模板](references/issue-contract-template.md)：自包含 Issue 正文结构；
- [短启动/恢复提示词模板](references/handoff-prompt-template.md)：指向 Issue 的精简提示词；
- [中断恢复协议](references/recovery-protocol.md)：从实时 GitHub 状态恢复；
- [验收报告模板](references/acceptance-report-template.md)：实施证据与验收矩阵；
- [根 AGENTS.md](../../../AGENTS.md)：仓库授权与动作边界；
- [Git Skills 目录与成熟度](../../../docs/governance/skills.md)：Skill 文件契约和分层验证。

<!-- section-id: SEC-010 -->
## 10. Verification / 验证

每次使用后，按真实结果填写：

- [ ] 任务复杂度判断及选择 Issue-backed handoff 的理由；
- [ ] 仓库、分支、Base/Head、PR 和采集时间已记录；
- [ ] 已搜索重复 Issue，或明确说明无法搜索；
- [ ] 已区分 CONFIRMED、HYPOTHESIS、OPEN_QUESTION；
- [ ] Issue 正文包含 Goal、Scope、Non-goals、Constraints、Acceptance、Verification、Deliverables 和 Authorization；
- [ ] 不依赖接收者无法访问的私有文档、聊天或本机文件；
- [ ] 接收者 GitHub 访问能力已确认；未知时未发送 pointer-only 提示词；
- [ ] 远端写操作有对应的明确授权；
- [ ] Issue 写入后已重新读取并核验，未写入则状态保持 DRAFT_ONLY；
- [ ] 短提示词包含仓库、Issue 定位、完整读取要求、基线刷新、边界和交付报告要求；
- [ ] 中断恢复时重新读取 Issue、PR、branch/head、Commits、Diff 和 CI；
- [ ] 验收报告区分 PASS、FAIL、BLOCKED、NOT_RUN 和待复核项；
- [ ] `loaded_context` 记录实际读取的 Skill、References、Issue、PR 和仓库文件；
- [ ] 未把 V1/V2 结构检查冒充 DSH/Codex/Gemini 的 V3/V4 实际行为验证。

本 Skill 的结构检查通过，只证明文件、章节和双语配对满足仓库约定。真实 Agent 装载、跨宿主行为和真任务演练必须分别提供证据；未执行时标记 NOT_RUN。

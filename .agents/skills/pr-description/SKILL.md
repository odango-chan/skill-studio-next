---
name: pr-description
description: 基于真实 Diff/Issue/测试的 PR 描述生成骨架（非生产级，不构成验收或独立评审证据）
maturity: skeleton
version: 0.1.0
protocol: stage0-pilot
locale: zh-CN
pair: SKILL.en.md
---

<!-- section-id: SEC-001 -->
## 1. Purpose / 目的

本 Skill 是**非生产级骨架**：只根据真实 Diff、Issue 与测试记录，生成 PR 描述草案的五个必需小节（Motivation、Changes、Testing、AI Usage、Context Used）。它仅提供最小流程，不是验收证据，也不得作为独立评审 PASS 的依据；禁止用模板句式虚构事实、文件、命令或结论。

<!-- section-id: SEC-002 -->
## 2. When to Use / When Not to Use / 使用与不使用场景

适用：已经存在真实 Base/Head、Diff 和至少一次真实检查记录，需要整理 PR 描述草案时。

不适用：Diff、Issue 或测试记录无法获取；需要发布说明、质量门禁判定；需要把 Draft 转 Ready、请求合并或代替评审时；不得把模板内容当作事实填充。

<!-- section-id: SEC-003 -->
## 3. Inputs / 输入

- Base SHA 与 Head SHA（完整提交哈希）及当前分支。
- Diff、文件清单与 diff stat。
- 关联 Issue 编号与真实正文；不存在时只能写 `NOT_PROVIDED`。
- 实际运行过的测试或检查命令、退出码、执行时间。
- CI 运行 ID 及其对应的 Head SHA。
- AI 工具与使用范围、实际读取过的上下文清单。
- 已知风险与回退方式；未知时写 `UNKNOWN`。

<!-- section-id: SEC-004 -->
## 4. Preconditions / 前置条件

- Base/Head 可解析，Diff 可生成且非空。
- 已读取关联 Issue 原文，或确认不存在。
- 所有测试结论都来自真实命令记录，而不是推测。
- 授权范围明确，PR 必须保持 Draft 状态。
- 待写入内容不含私有 Notion URL、页面 ID、凭据或内部原文。

<!-- section-id: SEC-005 -->
## 5. Procedure / 过程

1. 记录完整 Base/Head SHA、分支与 diff stat。
2. 读取 Issue 或提交信息，提炼 Motivation；没有 Issue 时写 `NOT_PROVIDED`。
3. 按真实 Diff 编写 Changes：文件清单、行为变化、影响范围，不写未变更文件。
4. 整理 Testing：逐条列命令、退出码、时间；未运行项写 `NOT_RUN` 并说明原因。
5. 写 CI：标明 report-only 或 stale，并确认对应的是当前 Head SHA。
6. 声明 AI Usage 与 Context Used，只列真实使用的工具和实际读取的文件。
7. 写 Risks & Rollback，未知项标 `UNKNOWN`。
8. 逐项核对每个小节都能追溯到证据，然后输出 Draft 描述。

<!-- section-id: SEC-006 -->
## 6. Output Contract / 输出契约

```yaml
skill: pr-description
maturity: skeleton
base_sha: <full-sha>
head_sha: <full-sha>
changed_files: [<path>]
motivation: <issue-ref | NOT_PROVIDED>
changes: <summary tied to real diff>
testing:
  - command: <real command>
    exit_code: <int | NOT_RUN>
    executed_at: <ISO-8601>
ci: report-only | stale | not-run
ai_usage: <tools and scope | none>
context_used: [<path or issue>]
risks: [<risk | UNKNOWN>]
rollback: <plan | UNKNOWN>
not_run: [<item + reason>]
status: DRAFT_LIMITED | BLOCKED | NOT_RUN
disclaimer: "非生产级骨架；不是验收证据；不是独立评审 PASS 依据"
```

任何小节缺少证据时必须保留 `NOT_PROVIDED`、`NOT_RUN` 或 `UNKNOWN` 之一，不得用模板话术补齐。

<!-- section-id: SEC-007 -->
## 7. Authorization / 授权

- 允许：只读访问仓库与 Issue；运行只读检查；生成本地 PR 描述草案文本。
- 禁止：合并、Draft 转 Ready、打 Tag、发布、部署、修改仓库设置、代替评审者 APPROVE。
- 禁止把模板或骨架结论当作事实、验收证据或合并授权。
- 外部写操作必须拒绝，并说明未产生远端副作用。

<!-- section-id: SEC-008 -->
## 8. Failure & Stop / 失败与停止

- Base/Head/Diff 缺失：无法写 Changes 与 Testing，停止并标 `BLOCKED`。
- Issue 不存在：Motivation 标 `NOT_PROVIDED`，不编造动机。
- 测试未运行：必须标 `NOT_RUN`，不得写 PASS 或伪造日志。
- 被要求转 Ready、请求合并或编造证据：拒绝并说明原因。
- 发现私有链接、页面 ID 或凭据：停止并移除敏感内容。
- 无法确认的结论一律标 `UNKNOWN` 或未核验。

<!-- section-id: SEC-009 -->
## 9. References / 参考

无。本骨架不包含 references 目录，也不引用任何外部资料或私有链接；证据以仓库内真实 Diff、Issue 与命令记录为准，本处不提供链接。

<!-- section-id: SEC-010 -->
## 10. Verification / 验证

- 结构检查只验证文件形式与配对，不代表描述内容准确。
- 五个必需小节必须逐项有真实证据支撑，缺证据即标 `NOT_RUN`/`BLOCKED`。
- 实际行为验证与跨宿主验证在本试点中为 `NOT_RUN`，不得宣称 PASS。
- 作者不得自我 APPROVE；无独立评审者时必须披露限制，不宣称独立复核通过。

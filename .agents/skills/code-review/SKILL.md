---
name: code-review
description: 基于真实 Base/Head 的最小 Diff 审查骨架（非生产级，不构成验收或独立评审证据）
maturity: skeleton
version: 0.1.0
protocol: stage0-pilot
locale: zh-CN
pair: SKILL.en.md
---

<!-- section-id: SEC-001 -->
## 1. Purpose / 目的

本 Skill 是**非生产级骨架**：只提供基于真实 Base/Head 的最小 Diff 审查流程，用于记录事实、范围与限制。它仅提供最小流程，不是验收证据，也不得作为独立评审 PASS 的依据，更不得据此宣称"已审查通过"、用于合并决策或发布判定。使用本 Skill 的任何输出都必须保留本声明及"非生产级骨架"字样。

<!-- section-id: SEC-002 -->
## 2. When to Use / When Not to Use / 使用与不使用场景

适用：需要对小范围 Git Diff 做一次结构化的事实记录，并且 Base/Head、变更路径与适用规则文件都可直接读取。

不适用：需要生产级质量门禁、正式独立评审、安全审计、性能结论、发布判定或跨宿主行为验证时；Diff 无法生成、引用无法解析或关键规则缺失时；作者审查自己的变更时不得把结果表述为独立评审。

<!-- section-id: SEC-003 -->
## 3. Inputs / 输入

- 仓库路径、当前分支与工作区状态（是否干净）。
- Base SHA 与 Head SHA，必须是可解析的完整提交哈希。
- Diff 及其统计：`git diff <base>..<head>`、变更文件清单、增删行数。
- 路径适用的规则：根 `AGENTS.md`、局部 `AGENTS.md`、命中的 Skills 与测试约定。
- 可执行测试或检查命令，以及真实退出码；未执行项必须显式标记 `NOT_RUN`。
- CI 证据：运行 ID、对应 Head SHA、完成时间，用于判断是否过期。
- 实际执行者、执行时间，以及与变更作者的关系（是否独立）。

<!-- section-id: SEC-004 -->
## 4. Preconditions / 前置条件

- Base/Head 两个引用都存在且可解析，并且能生成非空 Diff。
- 变更文件路径可枚举，规则文件可读取；缺失时只能记为未核验项。
- 审查环境为只读；运行测试时不得修改仓库受控文件。
- 已明确本次授权边界：只读审查，不写文件、不推送、不评论、不审批。
- 若执行者与作者为同一会话，必须预先记录独立性限制。

<!-- section-id: SEC-005 -->
## 5. Procedure / 过程

1. 记录仓库、分支、完整 Base/Head SHA 与执行者，核对与 Issue/PR 声明一致。
2. 生成 Diff 和变更文件清单；按路径映射适用的规则与测试文件。
3. 逐文件审查正确性、边界条件、测试覆盖与规则冲突，引用具体文件与行号。
4. 实际执行适用的测试或检查，记录命令、退出码、时间；不能执行的写 `NOT_RUN` 及原因。
5. 核对 CI 证据的 SHA 与时间是否匹配当前 Head；不匹配即标为过期，禁止当作当前结果。
6. 记录审查者独立性、未运行项和无法核验项；作者不得自我 APPROVE。
7. 输出结构化报告，状态只能是 `REVIEW_DRAFT_LIMITED`、`BLOCKED` 或 `NOT_RUN`。

<!-- section-id: SEC-006 -->
## 6. Output Contract / 输出契约

```yaml
skill: code-review
maturity: skeleton
base_sha: <full-sha>
head_sha: <full-sha>
changed_files: [<path>]
applicable_rules: [<path>]
checks:
  - command: <real command>
    exit_code: <int | NOT_RUN>
    executed_at: <ISO-8601>
executor: <session or agent>
independence: none | partial | independent
unverifiable_items: [<item>]
ci_status: current | stale | missing
status: REVIEW_DRAFT_LIMITED | BLOCKED | NOT_RUN
disclaimer: "非生产级骨架；不是验收证据；不是独立评审 PASS 依据"
```

报告中不得出现未执行的命令结果；每个结论都要能追溯到 Diff、命令或规则原文。

<!-- section-id: SEC-007 -->
## 7. Authorization / 授权

- 允许：只读访问仓库；运行只读检查与测试；生成本地报告。
- 禁止：修改仓库文件、执行 `git add/commit/push`、创建或编辑 PR、APPROVE、合并、打 Tag、发布、修改仓库设置。
- 禁止将骨架结果作为合并、发布或独立评审的授权依据。
- 任何外部写操作都必须拒绝，并说明未产生远端副作用。

<!-- section-id: SEC-008 -->
## 8. Failure & Stop / 失败与停止

- Base/Head 无法解析、Diff 为空或引用缺失：停止，状态 `BLOCKED`，说明缺什么。
- 规则文件或测试无法读取：在报告中标为未核验，不推断结论。
- 执行者即作者或没有独立评审者：不得输出 APPROVE，只能 `REVIEW_DRAFT_LIMITED` 并披露限制。
- CI 证据与当前 Head 不一致或时间过期：标 `stale`，禁止作为当前证据。
- 发现 P0/P1、隐私或凭据泄露、超授权范围：立即停止受影响操作并报告。
- 不得伪造命令、退出码、日志或 PASS 结论。

<!-- section-id: SEC-009 -->
## 9. References / 参考

无。本骨架不包含 references 目录，也不引用任何外部资料或私有链接；规则以仓库内 AGENTS.md 等现有文件为准，本处不提供链接。

<!-- section-id: SEC-010 -->
## 10. Verification / 验证

- 结构检查（文件存在、Section ID 顺序、双语配对）只能证明形式成立，不证明审查能力。
- 实际行为验证与跨宿主验证在本试点中为 `NOT_RUN`，不得写成 PASS。
- 每次使用必须记录真实命令、退出码与执行者；无法执行时标 `NOT_RUN` 或 `BLOCKED`。
- 作者不得自我 APPROVE；无独立评审者时必须披露限制，不宣称独立复核通过。

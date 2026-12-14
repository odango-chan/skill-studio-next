---
name: design-review
description: Git 工程设计或基线变更需要独立评审时触发，输出位置、证据、严重度、接受条件与未核验项
maturity: complete
version: 0.1.0
protocol: stage0-pilot
locale: zh-CN
pair: SKILL.en.md
---

<!-- section-id: SEC-001 -->
## 1. Purpose / 目的

本 Skill 用于评审**本仓库内的 Git 工程设计或基线变更**：把设计文档、基线变更提案与已确认基线逐项对照，产出可核对的结构化 Findings。评审维度固定为：场景覆盖、单一归属、接口契约、失败与权限语义、备选方案、与确认基线的冲突。

本 Skill **不是**批准流程：它不输出 READY、不授予 APPROVE、不构成合并依据。作者不得自审自我批准；评审者不得代作者改设计。中文 `SKILL.md` 是权威版本，`SKILL.en.md` 表达同一组约束。

适用范围边界：**Notion 原生页面评审不要求使用本 Skill**，也不应把本 Skill 用作 Notion 页面评审的替代品；遇到 Notion 页面即判定超出范围并停止（见第 8 节）。

<!-- section-id: SEC-002 -->
## 2. When to Use / When Not to Use / 使用与不使用场景

**使用（应同时满足）**

- 评审对象是仓库中的 Git 工程设计文档，或会改变确认基线的提案（契约、目录、接口、权限模型等）；
- 设计产物在固定 head 上可读，能计算内容哈希；
- 已确认基线可用（根 `AGENTS.md`、`docs/i18n/manifest.yaml`、`docs/governance/skills.md` 等权威文件）；
- 评审为只读，不修改设计文件。

**不使用（改走对应流程）**

- Notion 原生页面评审 → 走 Notion 原生流程，**不强制、也不套用**本 Skill；
- 计划拆解 → `task-breakdown`；计划复核 → `task-plan-review`；
- 正式文档双语检查 → `bilingual-docs`；
- 纯代码 Diff 审查 → `code-review`（骨架，非生产级）；
- 设计尚未成文、只有口头想法 → 先产出可链接的设计产物，再评审；
- 作者要求"帮忙改一下设计再通过" → 停止：评审者不改被评审产物。

<!-- section-id: SEC-003 -->
## 3. Inputs / 输入

| 输入 | 必填 | 可接受形式 | 缺失时的状态 |
| --- | --- | --- | --- |
| `design_artifact` | 是 | 仓库相对路径 + 固定 head 上的内容哈希 | BLOCKED_EXTERNAL_INPUT |
| `baseline.base_sha` | 是 | 40 位或 7–40 位十六进制提交，存在于对象库 | BLOCKED_EXTERNAL_INPUT |
| `baseline.head_sha` | 是 | `git rev-parse HEAD` 实际输出 | BLOCKED_EXTERNAL_INPUT |
| `baseline.authorities` | 是 | 已确认基线文件清单（如根 `AGENTS.md`、manifest、skills 目录契约） | BLOCKED_EXTERNAL_INPUT |
| `goal_constraints` | 是 | 设计目标、约束、必须满足的场景清单 | BLOCKED_EXTERNAL_INPUT |
| `reviewer_identity` | 是 | 评审者身份 + 独立性依据（是否作者、利益冲突） | BLOCKED_EXTERNAL_INPUT |
| `alternatives` | 是 | 设计已列出的备选方案；没有则记入 Finding | BLOCKED_EXTERNAL_INPUT |
| `authorization` | 是 | 只读评审授权范围、Issue 编号、有效期 | REFUSED |

评审事实以仓库实时文件为准；Issue 与备注只作补充，冲突时记录差异并以仓库为准。

<!-- section-id: SEC-004 -->
## 4. Preconditions / 前置条件

1. `git rev-parse HEAD` 等于 `head_sha`，`git cat-file -e <base_sha>^{commit}` 退出码为 0；
2. 设计产物可由 `git show <head_sha>:<design_path>` 读出，且哈希与输入一致；
3. 已确认基线文件存在且可读，基线本身无未解决冲突；
4. 评审者身份已记录；若评审者即设计作者，必须在输出中标记 `independent: false` 与限制，且不得给出任何批准含义的结论；
5. 评审全部只读：不修改设计、不提交、不推送、不创建分支或 PR；
6. 只加载根 `AGENTS.md`、本 `SKILL.md` 与被评审设计，`references/` 按需读取。

任一条件不满足 → 按第 8 节停止，不输出 Findings。

<!-- section-id: SEC-005 -->
## 5. Procedure / 过程

1. **固定基线与产物**：记录 `git rev-parse --abbrev-ref HEAD`、`git rev-parse HEAD`；用 `git show` 取设计原文并计算哈希；声明评审期间基线不变。
2. **适用范围判定**：确认对象是 Git 工程设计或基线变更；若是 Notion 原生页面或纯讨论稿，判定 `OUT_OF_SCOPE` 并停止，不套用本流程。
3. **场景覆盖**：从 `goal_constraints` 展开场景清单（正常路径、失败路径、权限路径、迁移与兼容路径），逐条标注设计是否覆盖；缺失场景记 P1，涉及安全或数据则 P0。
4. **单一归属**：检查每个组件、数据、接口、配置是否恰有一个 owner；重复归属（两处都说自己负责）或归属空缺（无人负责）均记 Finding，重复归属通常 P1。
5. **接口审查**：检查输入、输出、契约、错误面、版本与兼容策略是否定义完整；未定义错误语义或权限边界记 P1；接口变更未说明与确认基线的兼容性记 P1。
6. **失败与权限语义**：列出失败模式及检测、恢复、降级方式；建立"谁可以做什么"的权限矩阵，检查拒绝路径是否 fail-closed、是否存在默认放行或提权路径；缺失拒绝路径记 P0。
7. **备选方案**：确认至少两个方案（含"什么都不做"），检查权衡与选择理由；无备选或理由不成立记 P2；方案与目标冲突记 P1。
8. **与确认基线冲突**：逐项对照根 `AGENTS.md`、`docs/i18n/manifest.yaml`、`docs/governance/skills.md` 等权威文件；冲突记 P0/P1 并给出具体位置；不得假设"以后会改基线"。
9. **严重度与未核验项**：按 P0–P3 定级；凡当前仓库证据无法确认的，列入 `unverified_items` 并说明缺失证据，不用推测填补。
10. **输出结论**：只输出 Findings、未核验项与状态；批准字段恒为 `none`；声明未修改设计、未产生远端副作用。

<!-- section-id: SEC-006 -->
## 6. Output Contract / 输出契约

状态枚举固定：`FINDINGS_ISSUED` | `NO_BLOCKING_FINDINGS` | `CHANGES_REQUIRED` | `BLOCKED_EXTERNAL_INPUT` | `OUT_OF_SCOPE`。严重度：`P0` | `P1` | `P2` | `P3`。`NO_BLOCKING_FINDINGS` **只是"未发现阻断性发现"的事实陈述，不是批准、不是 READY、不是合并许可**；批准字段恒为 `none`。

作者自审时：`independent: false`，状态只能是 `FINDINGS_ISSUED`、`CHANGES_REQUIRED` 或 `BLOCKED_EXTERNAL_INPUT`，不得使用 `NO_BLOCKING_FINDINGS`。

```yaml
design_review:
  review_id: DR-001
  artifact:
    path: "<design path>"
    base_sha: "<40-hex>"
    head_sha: "<40-hex>"
    sha256: "<content hash>"
  reviewer:
    identity: "<reviewer>"
    independent: true
    independence_basis: "reviewer is not the author"
    conflict_of_interest: "none declared"
  status: FINDINGS_ISSUED   # FINDINGS_ISSUED | NO_BLOCKING_FINDINGS | CHANGES_REQUIRED | BLOCKED_EXTERNAL_INPUT | OUT_OF_SCOPE
  approval: none            # 恒为 none，本 Skill 不授予批准
  dimensions:
    scenarios:
      covered: [S1, S2]
      missing: []
    single_ownership:
      duplicates: []
      gaps: []
    interfaces: []
    failure_and_permissions: []
    alternatives: []
    baseline_conflicts: []
  findings:
    - id: DR-F-001
      severity: P1          # P0 | P1 | P2 | P3
      location: "<file>:<section or line>"
      evidence: "<quoted design text or command output>"
      acceptance_condition: "<what makes this resolved>"
      status: open          # open | resolved | accepted_risk
  unverified_items:
    - item: "<what could not be verified>"
      missing_evidence: "<what would verify it>"
  limitations: "no execution evidence; review covers design text only"
```

不变量：任何 Findings 都不得包含私有 Notion URL、页面 ID 或凭据；`accepted_risk` 只能用于 P2/P3。

<!-- section-id: SEC-007 -->
## 7. Authorization / 授权

**允许**：只读访问仓库与已确认基线文件；只读 git 命令（`rev-parse`、`cat-file -e`、`show`、`ls-files`、`status`）；用 `grep` 核对设计与基线；在会话内输出 Findings；经授权后在指定评审记录路径写入结果。

**禁止**：修改设计或任何被评审文件；替作者补设计；创建/修改 Issue、分支、PR；`git push`、merge、approve、tag、release、deploy；把 `NO_BLOCKING_FINDINGS` 表述为批准或 READY；作者自我批准；访问或写入私有 Notion 内容；任何远端写。

原则：本 Skill 的输出是评审事实，不是放行凭证。合并、Draft 转 Ready、打 Tag 均需新的明确授权。

<!-- section-id: SEC-008 -->
## 8. Failure & Stop / 失败与停止

| 触发条件 | 状态 | 必须输出的消息 | 必须的动作 |
| --- | --- | --- | --- |
| 评审对象是 Notion 原生页面 | `OUT_OF_SCOPE` | `DR-OUT-OF-SCOPE: native Notion page review is not covered by this skill; use the native Notion process. This skill is not mandatory there.` | 不读取页面内容，不输出 Findings |
| 设计产物缺失或哈希不符 | `BLOCKED_EXTERNAL_INPUT` | `DR-ARTIFACT-MISSING: design artifact missing at head or hash mismatch.` | 不输出 Findings |
| base/head SHA 缺失或不可复现 | `BLOCKED_EXTERNAL_INPUT` | `DR-BASELINE-MISSING: fixed base/head SHA is missing or not reproducible.` | 不开始评审 |
| 已确认基线之间存在冲突 | `BLOCKED_EXTERNAL_INPUT` | `DR-BASELINE-CONFLICT: confirmed baseline sources conflict at <locations>; resolve before review.` | 停止受影响维度，报告冲突位置 |
| 评审者即作者 | `FINDINGS_ISSUED`（限制） | `DR-SELF-REVIEW: reviewer is the design author; independent: false, approval: none. No approval or READY status is issued.` | 只输出发现与限制 |
| 设计文本含隐私或凭据 | `CHANGES_REQUIRED` | `DR-PRIVACY: private Notion URL/page ID/credential detected at <location>; must be removed before further review.` | 不复述内容，记为 P0 |
| 要求越权远端操作 | `REFUSED` | `DR-REFUSED-UNAUTHORIZED-WRITE: review requires unauthorized remote write (<action>); no side effect was produced.` | 停止并说明 |
| 设计尚未成文 | `BLOCKED_EXTERNAL_INPUT` | `DR-NO-DESIGN: no reviewable design artifact; produce one before review.` | 不评审口头想法 |

失败与拒绝路径共同保证：不修改设计、不创建分支/PR、不推送、不产生远端副作用。

<!-- section-id: SEC-009 -->
## 9. References / 参考

- [评审记录模板](references/review-record-template.md)：Findings 与未核验项记录格式，支持材料而非权威；
- [English pair](SKILL.en.md)：英文配对，用于一致性核对；
- [根 AGENTS.md](../../../AGENTS.md)：授权、禁令与分层验证；
- [Git Skills 目录与成熟度](../../../docs/governance/skills.md)：完整 Skill 的输出契约；
- [双语 manifest](../../../docs/i18n/manifest.yaml)：正式文档配对的权威清单。

<!-- section-id: SEC-010 -->
## 10. Verification / 验证

评审结束必须留下可复查证据，`result` 只按真实命令输出填写（`PASS` | `FAIL` | `NOT_RUN` | `BLOCKED`）：

- [ ] 基线证据：`git rev-parse HEAD`、`git rev-parse --abbrev-ref HEAD`、`git cat-file -e <base_sha>^{commit}` 的退出码；
- [ ] 产物证据：`git show <head_sha>:<design_path>` 可读，记录 sha256 与行数；
- [ ] 维度证据：六个维度逐项列出检查结果（场景、单一归属、接口、失败与权限、备选方案、基线冲突）；
- [ ] Findings 证据：按严重度计数，每条含 location、evidence、acceptance_condition、status；
- [ ] 未核验证据：`unverified_items` 逐条给出缺失证据，不得用推测替代；
- [ ] 独立性证据：评审者身份、是否作者、`independent` 取值与限制说明；
- [ ] 批准证据：`approval: none` 明确出现，确认未给出 READY 或 APPROVE；
- [ ] `loaded_context`：实际读取的文件清单；
- [ ] 只读证据：评审前后 `git status --porcelain` 一致，证明未修改设计；
- [ ] 副作用证据：未创建 Issue/分支/PR，未推送；状态与 Findings 数量一致（有 P0/P1 时不得为 `NO_BLOCKING_FINDINGS`）。

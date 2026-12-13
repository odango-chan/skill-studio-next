# 设计评审记录模板（支持材料）

> 本文件是 `design-review` Skill 的**支持材料，不是权威**。权威约束以 [SKILL.md](../SKILL.md)、根 `AGENTS.md` 与已确认基线为准。本模板不授予批准，`approval` 恒为 `none`。

## 1. 记录前必填

- 设计产物路径、base SHA、head SHA、内容哈希；
- 评审者身份、是否为作者、独立性依据与利益冲突；
- 已确认基线文件清单（根 `AGENTS.md`、manifest、skills 目录契约等）。

## 2. 记录骨架

```yaml
design_review:
  review_id: DR-001
  artifact:
    path: "docs/governance/<design>.md"
    base_sha: "<40-hex>"
    head_sha: "<40-hex>"
    sha256: "<content hash>"
  reviewer:
    identity: "<reviewer>"
    independent: true
    independence_basis: "reviewer is not the author"
    conflict_of_interest: "none declared"
  status: FINDINGS_ISSUED
  approval: none
  dimensions:
    scenarios: {covered: [], missing: []}
    single_ownership: {duplicates: [], gaps: []}
    interfaces: []
    failure_and_permissions: []
    alternatives: []
    baseline_conflicts: []
  findings:
    - id: DR-F-001
      severity: P1
      location: "<file>:<section or line>"
      evidence: "<原文摘录或命令输出>"
      acceptance_condition: "<可判定的接受条件>"
      status: open
  unverified_items:
    - item: "<未能核验的项>"
      missing_evidence: "<需要什么证据>"
  limitations: "仅覆盖设计文本，不含执行证据"
```

## 3. 状态取值

| 状态 | 含义 |
| --- | --- |
| `FINDINGS_ISSUED` | 已输出发现（含作者自审限制） |
| `NO_BLOCKING_FINDINGS` | 未发现阻断性发现；**不是批准，不是 READY** |
| `CHANGES_REQUIRED` | 存在需修改的 P0/P1 或隐私问题 |
| `BLOCKED_EXTERNAL_INPUT` | 基线/产物/权限缺失，无法评审 |
| `OUT_OF_SCOPE` | 对象是 Notion 原生页面或非 Git 设计 |

## 4. 常见错误

- 把 `NO_BLOCKING_FINDINGS` 写成"通过/批准"；
- 作者自审却标记 `independent: true`；
- Finding 只有结论，没有位置、证据或接受条件；
- 用"以后会改基线"解释与确认基线的冲突。

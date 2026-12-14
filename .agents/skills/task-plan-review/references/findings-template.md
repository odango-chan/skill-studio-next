# Findings 记录模板（支持材料）

> 本文件是 `task-plan-review` Skill 的**支持材料，不是权威**。权威约束以 [SKILL.md](../SKILL.md)、根 `AGENTS.md` 与授权 Issue 为准。

## 1. 使用规则

- 每条 Finding 必须同时具备：位置、证据、接受条件、严重度；缺任一项视为不合格记录。
- 证据必须是计划原文摘录或命令输出，不写"感觉/可能/建议再看看"。
- 评审者不得在 Finding 中夹带私有 Notion 原文、页面 ID 或凭据。
- 本模板只记录问题，不修改计划。

## 2. 单条 Finding 模板

```yaml
- id: F-001
  severity: P1                  # P0 | P1 | P2 | P3
  dimension: coverage           # coverage | dag | write_scope | acceptance | evidence
  location: "T-003 depends_on 字段"
  evidence: "计划原文：'T-003 依赖 T-002'，但 T-002 的 write_scope 未包含 T-003 的输入路径"
  acceptance_condition: "补声明 T-003 depends_on T-002，或将两者写路径拆开"
  status: open                  # open | resolved | accepted_risk
```

## 3. 严重度判据

| 级别 | 判据 | 状态影响 |
| --- | --- | --- |
| P0 | 安全、隐私、授权、数据错误或不可恢复风险 | 必须 `CHANGES_REQUIRED` |
| P1 | Goal 覆盖缺口、依赖环、Write Scope 冲突、关键证据缺失 | 必须 `CHANGES_REQUIRED` |
| P2 | 可执行性下降但不阻断 | 可 `READY_WITH_FOLLOW_UPS` |
| P3 | 措辞或可选改进 | 可 `READY_WITH_FOLLOW_UPS` |

## 4. 状态派生

```text
存在 open P0/P1        -> CHANGES_REQUIRED
仅 open P2/P3          -> READY_WITH_FOLLOW_UPS
无 Finding             -> READY（基线固定且独立性成立）
基线/产物/作者不可固定 -> BLOCKED_EXTERNAL_INPUT
评审者是作者           -> 不输出 READY 系列状态
```

## 5. 复核输出骨架

```yaml
plan_review:
  review_id: TPR-001
  reviewer: {identity: "<reviewer>", independent: true, independence_basis: "<依据>"}
  baseline: {base_sha: "<40-hex>", head_sha: "<40-hex>", plan_path: "<path>", plan_hash: "<sha256>"}
  status: CHANGES_REQUIRED
  findings: []
  unverified_items: []
  limitations: "仅覆盖计划文本，不替代实现验证"
```

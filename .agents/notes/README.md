# .agents/notes 生命周期

<!-- section-id: SEC-001 -->

## 1. 用途与边界

`.agents/notes/` 保存**最小、可追踪**的工程决策或经验记录，供后续任务按需读取。

- 不做 ADR 仓库，不复述设计全文，不保存 Findings 状态（这些由 Issue / PR / 权威设计源承担）。
- 不是默认上下文：只有任务确实需要历史背景时才读取相关 Note。
- 只放真实样例；**不创建空目录占位**。

<!-- section-id: SEC-002 -->

## 2. 状态目录职责

| 目录 | 含义 | 进入条件 |
| --- | --- | --- |
| `proposed/` | 提出但未采纳的决策/经验，等待验证 | 有明确提案与验证计划 |
| `implemented/` | 已落地且有证据 | 代码/文档已合入或已在本分支实现 |
| `rejected/` | 评估后明确不采纳 | 有拒绝理由与替代方案 |
| `archived/` | 已失效但保留历史 | 被新决策取代或范围消失 |

状态迁移只允许：`proposed → implemented | rejected`，`implemented → archived`。状态变更必须保留原 ID，不新建同 ID 的 Note。

<!-- section-id: SEC-003 -->

## 3. 文件命名与必填字段

命名：`NOTE-NNNN-short-slug.md`（NNNN 为四位序号，全局唯一）。

Frontmatter 必填：

```yaml
---
note_id: NOTE-0001
status: proposed        # proposed | implemented | rejected | archived
scope: repo             # repo | docs | skills | ci | governance
created: 2026-12-13
owner: dsh-session
evidence: []            # 相对链接或 Issue/PR 引用
---
```

正文最少包含：背景（1–3 句）、决策/经验（1 段）、证据与验证方式、影响范围与停止条件。

<!-- section-id: SEC-004 -->

## 4. 写入与复核规则

- 新增 Note 必须同时更新本 README 的索引表。
- 不得包含私有 Notion URL、页面 ID、凭据或内部身份信息。
- Note 与其他权威源冲突时，以 Issue/PR/仓库实时事实为准，并在 Note 中标注冲突处理。

<!-- section-id: SEC-005 -->

## 5. 索引

| Note ID | 状态 | 主题 | 证据 |
| --- | --- | --- | --- |
| [NOTE-0001](proposed/NOTE-0001-governance-pilot-scope.md) | proposed | Stage 0 试点写范围冻结 | `docs/governance/baseline-inventory.md` |
| [NOTE-0002](implemented/NOTE-0002-report-only-ci.md) | implemented | CI 保持 report-only | `.github/workflows/governance-check.yml` |
| [NOTE-0003](rejected/NOTE-0003-extra-governance-service.md) | rejected | 不建独立治理服务 | Issue #3 §5 |
| [NOTE-0004](archived/NOTE-0004-bootstrap-branch-snapshot.md) | archived | Bootstrap 分支只读核对 | `docs/governance/baseline-inventory.md` §5 |

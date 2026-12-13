# Governance Fixture — Agent Entry (private link)

This fixture is otherwise valid but contains a private URL from a workspace
domain. The URL is a fake placeholder using the bare domain only: there is no
real page ID.

<!-- section-id: AGT-001 -->

## 1. 项目定位

Fixture repository root used to validate the agent-entry governance checks. See the [fixture note](note.md).

<!-- section-id: AGT-002 -->

## 2. 授权与禁令

- Do not merge, tag, deploy, or modify protected branches from this fixture.

<!-- section-id: AGT-003 -->

## 3. 最小上下文

- Load only the files required by the current task.
- Internal planning page: [workspace](https://www.notion.so/).

<!-- section-id: AGT-004 -->

## 4. 文档与语言规则

- Chinese is the authoritative engineering language; formal docs need English pairs.

<!-- section-id: AGT-005 -->

## 5. 路径与动作路由

| 路径/动作 | 先读 | 必须产出 |
| --- | --- | --- |
| Any task start | AGENTS.md | scope and base/HEAD check |
| Task breakdown | `.agents/skills/task-breakdown/` | Task Map and validation contract |
| Plan review | `.agents/skills/task-plan-review/` | P0–P3 findings |
| Design review | `.agents/skills/design-review/` | evidence and accept conditions |
| Formal doc change | `.agents/skills/bilingual-docs/` | zh/en pair, IDs, manifest |
| Code or diff review | `.agents/skills/code-review/` | base/head/diff findings |
| Write a PR description | `.agents/skills/pr-description/` | real diff and test status |
| Merge, release, tag | none | stop and request explicit authorization |

## 6. Skills 导航

- The fixture skill list is intentionally short.

## 7. 验证与停止条件

- Record real commands and exit codes; never fabricate a PASS.
- Stop on unresolved P0/P1, privacy leaks, or revoked authorization.

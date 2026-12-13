# Task Map 模板（支持材料）

> 本文件是 `task-breakdown` Skill 的**支持材料，不是权威**。权威约束以 [SKILL.md](../SKILL.md)、根 `AGENTS.md` 与授权 Issue 为准；模板字段可按任务裁剪，但不得删掉状态枚举、验证命令与副作用声明。

## 1. 使用方式

1. 先完成基线冻结与实时事实采集，再填写本模板；
2. 每个任务只写一个交付物；验收标准必须可观察、可判定；
3. 没有可执行验证命令的验收项不算验收，转为阻塞 Open Question；
4. 本模板是草案，**不会**自动创建 GitHub Issue。

## 2. 结构模板

```yaml
task_map:
  goal: "<G-001 一句话目标>"
  baseline:
    repo: skill-studio-next
    branch: "<授权分支>"
    base_sha: "<40-hex>"
    head_sha: "<40-hex>"
    captured_at: "<ISO-8601>"
  status: PROPOSED        # PROPOSED | BLOCKED_EXTERNAL_INPUT | REFUSED
  tasks:
    - id: T-001
      deliverable: "<单一交付物>"
      acceptance:
        - "<可判定条件>"
      verification:
        command: "<可执行命令>"
        expect_exit: 0
        evidence: "<stdout/JSON/文件路径>"
      write_scope:
        - "<仓库相对路径前缀>/"
      depends_on: []
      status: proposed    # proposed | blocked | dropped
  dependency_dag:
    nodes: []
    edges: []             # [前置, 后继]
    topological_order: []
    cycle: false
  write_conflicts:
    pairs_checked: 0      # 必须等于 n(n-1)/2
    conflicts: []
  integration_plan:
    merge_order: []
    checkpoints: []
    end_to_end_acceptance: []
    rollback_point: "<base_sha>"
  open_questions: []
  side_effects:
    github_issues_created: false
    branches_created: false
    remote_writes: false
```

## 3. 状态判定速查

| 条件 | 整体状态 |
| --- | --- |
| 任务字段齐全、DAG 无环、无阻塞问题 | `PROPOSED` |
| 缺基线、依赖成环、验收不可执行 | `BLOCKED_EXTERNAL_INPUT` |
| 越权远端写、Goal 未授权、隐私内容、授权撤销 | `REFUSED` |

## 4. 常见错误

- 把"实现某功能"当作交付物（不可验收）；
- 用"后续补测试"代替验证命令；
- 只写任务、不写 `depends_on`，导致并行写同一文件；
- 在输出里写入 Issue 编号或"已创建"字样，暗示远端副作用。

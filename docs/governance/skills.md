# G0.5 Git Skills 目录与成熟度

<!-- section-id: SEC-001 -->

## 1. 目的与加载模型

本文件登记当前七个 Git Skills（Stage 0 六项及 2026-12-16 新增的跨代理交接 Skill），并明确成熟度与加载边界。

- Skills **按任务触发**，不默认读取全部 Skills、References 或 Notes。
- 宿主默认只常驻根 `AGENTS.md`；命中路由表后才读取对应 `SKILL.md`。
- 中文 `SKILL.md` 为权威版本；`SKILL.en.md` 用于一致性核对与英文读者。
- 骨架 Skill 只提供最小流程，缺少生产级验证与自动化支持，**不得**作为验收证据或独立评审依据。

<!-- section-id: SEC-002 -->

## 2. 技能清单

| Skill | 成熟度 | 触发场景 | 主要输出 |
| --- | --- | --- | --- |
| `task-breakdown` | complete | 新 Goal 需要拆解为可验收任务 | Task Map、依赖 DAG、Write Scope 冲突、Integration Plan、状态 |
| `task-plan-review` | complete | 非计划作者复核 Task Map | P0–P3 Findings 与 READY 系列状态 |
| `design-review` | complete | Git 工程设计或基线变更 | 位置+证据+严重度+接受条件+未核验项 |
| `bilingual-docs` | complete | 正式 Git 文档新增/修改 | 双语配对、Section ID、manifest、结构/语义分离报告 |
| `code-review` | skeleton | 小范围 Diff 审查 | Base/Head/Diff 记录、独立性限制（非生产级） |
| `pr-description` | skeleton | 生成 PR 描述草案 | 真实 Diff/测试驱动的五章描述（非生产级） |
| `github-issue-handoff` | complete | 复杂跨 Agent 实施任务交接 | 自包含 Issue 契约、短启动提示词、中断恢复与证据报告 |

<!-- section-id: SEC-003 -->

## 3. 文件契约

每个技能目录必须包含：

```text
.agents/skills/<name>/SKILL.md       # 中文权威
.agents/skills/<name>/SKILL.en.md    # 英文配对
.agents/skills/<name>/references/    # 可选，按需读取
```

- Frontmatter 至少包含 `name`、`description`、`maturity`；`name` 必须等于目录名。
- 正文必须依次包含 10 个章节：Purpose、When to Use / When Not to Use、Inputs、Preconditions、Procedure、Output Contract、Authorization、Failure & Stop、References、Verification。
- 每个章节前有稳定 Section ID：`<!-- section-id: SEC-001 -->` 至 `SEC-010`；中英文文件必须 ID 集合与顺序一致。
- References 按需读取，不把全部参考文件作为默认上下文。

<!-- section-id: SEC-004 -->

## 4. 完整 Skill 的最低能力

五个完整 Skill 必须具有真实的输入、过程、输出、失败处理和验证契约：

- 输入与前置条件明确可核对（含真实 base/HEAD、Write Scope、授权边界）。
- 过程可执行，不是原则口号。
- 输出结构化（字段或 YAML 示例），含状态枚举。
- 失败处理给出拒绝条件、停止条件与不产生副作用的保证。
- 验证契约给出必须记录的宿主证据（命令、退出码、loaded_context、结果）。

<!-- section-id: SEC-005 -->

## 5. 骨架 Skill 的限制

`code-review` 与 `pr-description` 明确标记 `maturity: skeleton`：

- 只覆盖最小流程，无完整自动化、无跨宿主验证、无独立评审机制。
- 不得用于对外宣称"已审查通过"或作为合并依据。
- 使用骨架 Skill 时必须在输出中保留"非生产级骨架"声明。

<!-- section-id: SEC-006 -->

## 6. 验证方式

| 层级 | 验证内容 | 证据 |
| --- | --- | --- |
| V1 | 文件与结构存在 | 本文件清单、目录列表 |
| V2 | 确定性检查 | `check-skill-structure.mjs` 的 JSON 输出与退出码 |
| V3 | Agent 实际行为 | 真实宿主会话中的 Skill 装载与负向行为记录 |
| V4 | 跨宿主差异 | DSH 与 Codex 的装载/行为差异记录 |
| V5 | 真任务演练 | G0.10 演练的任务拆解、独立复核与证据核查 |

V1/V2 通过不代表 V3/V4 通过；逐层证据见 `docs/governance/verification.md`。新增的 `github-issue-handoff` 在本次交付中完成 V1/V2；真实 DSH/Codex/Gemini 行为与跨宿主演练尚未执行，标记为 NOT_RUN。

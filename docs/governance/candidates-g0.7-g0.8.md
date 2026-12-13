# G0.7–G0.8 候选说明（本轮不实施）

<!-- section-id: SEC-001 -->

## 1. 状态声明

| 项 | 状态 | 说明 |
| --- | --- | --- |
| G0.7 GitHub Project | **NOT_RUN** | 未创建任何 Project / 视图 / 字段 |
| G0.8 自动化 | **NOT_RUN** | 未配置任何定时、事件驱动或项目自动流 |

本轮授权明确禁止创建或修改 GitHub Project、项目自动流、定时/事件驱动任务和额外治理服务，因此这里只保留候选说明与未执行理由，不作为交付能力。

<!-- section-id: SEC-002 -->

## 2. G0.7 候选：GitHub Project（未创建）

候选用途（仅供后续决策，未执行）：

- 用单一看板跟踪治理任务的 `proposed → in_progress → review → done`。
- 以 Issue 字段承载 Scope / Write Scope / Base SHA / 验证状态，减少 PR 描述与 Issue 的重复记录。
- 与 Skills 输出契约对齐：`task-breakdown` 产出 Task Map 后由人工决定是否登记。

未执行理由：需要 Owner 另行授权；涉及仓库外部治理面；与"不建设额外治理平台"原则存在张力，需先证明 Git Issue/PR 原生能力不足。

<!-- section-id: SEC-003 -->

## 3. G0.8 候选：自动化（未配置）

候选用途（仅供后续决策，未执行）：

- Notes 生命周期提醒：`proposed` 超期未迁移时提示人工复核。
- Skill 结构检查在 PR 上的 report-only 摘要增强（仅报告，不阻断）。
- 双语 manifest 漂移检测的定时报告。

未执行理由：定时/事件驱动任务需单独授权；当前 report-only CI 已覆盖最小检查；在缺乏真实误报与人工复核数据前引入自动化会放大噪音。

<!-- section-id: SEC-004 -->

## 4. 重新评估的前置条件

1. Owner 对 Project/自动化给出新的、明确范围的授权。
2. 现有 Git Issue/PR + report-only CI 被证明不足以承载治理跟踪（需真实痛点证据）。
3. 具备可回退机制：任何自动流必须默认关闭、可审计、可一键停用。

<!-- section-id: SEC-005 -->

## 5. 证据

- 本轮未运行 `gh project create`、`gh project edit`、`gh api graphql` 项目变更命令。
- 仓库中除 `.github/workflows/governance-check.yml` 外无其他工作流；该工作流只做 report-only 检查，不执行项目/事件自动化。

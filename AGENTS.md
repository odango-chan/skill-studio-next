# SKILL Studio Next — 仓库工程规则（唯一常驻入口）

<!-- section-id: AGT-001 -->

## 1. 项目定位与当前阶段

- SKILL Studio Next 是 TypeScript-first 的下一代 SKILL Studio 工作区。本仓库当前只做 **Stage 0 治理基础（受控试点）**，产品实现尚未开始。
- 事实来源优先级：仓库实时文件与提交 > GitHub Issue > 本文件。冲突时以最新仓库事实判断，并在 Issue/PR 中披露差异。
- 本文件是唯一常驻规则入口。不新建 CLAUDE.md，也不建立第二套平行规则。

<!-- section-id: AGT-002 -->

## 2. 授权与禁令（Stage 0 试点）

- 只允许在 `feat/stage0-governance-pilot` 分支新增或修改纯治理文件：`AGENTS.md`、`docs/`、`.agents/`、`scripts/governance/`、`tests/governance/`、`.github/`。
- 禁止：合并 PR、Draft 转 Ready、打 Tag、发布、部署、修改 `main` 或其他分支、删除分支、修改仓库/分支保护/权限。
- 禁止：修改产品架构图、`chore/bootstrap-project-foundation`、业务 TypeScript、旧版兼容层。
- 禁止：创建或修改 GitHub Project、项目自动流、定时/事件驱动任务、额外治理平台或服务。
- 禁止：把私有 Notion URL、页面 ID、内部原文或凭据提交到本公开仓库。
- 未获明确授权的外部写操作必须拒绝，并说明不产生远端副作用。

<!-- section-id: AGT-003 -->

## 3. 最小上下文与按需加载

- 默认只读本文件；不要预读全部 Skills、References 或 Notes。
- Skills 按任务触发（见 §5 路由表），只读命中的 `SKILL.md`；需要细节时再按 `references/` 按需读取。
- Notes 只在需要历史决策上下文时读取，不得替代 Issue、PR 或代码事实。
- Notion 原生文档评审不要求使用本仓 Git 工程 Skills。

<!-- section-id: AGT-004 -->

## 4. 文档与语言规则

- 中文是工程规则的权威源；正式工程文档（`docs/**` 与 Skills）必须提供英文配对。
- 根 `AGENTS.md` 与局部 `AGENTS.md` 是中文单份例外（规则入口，不要求英文配对）。
- 正式文档使用稳定 Section ID：`<!-- section-id: SEC-001 -->`；配对文件使用同一组 ID 与顺序。
- 新增或修改配对文档必须更新 `docs/i18n/manifest.yaml`；结构检查与人工语义检查分开报告。
- 不重复保存 ADR、设计全文或 Findings 状态；只保存本仓所需的最小事实与链接。

<!-- section-id: AGT-005 -->

## 5. 路径与动作路由

| 路径/动作 | 先读 | 必须产出 |
| --- | --- | --- |
| 任何任务开工 | 本文件 | 核对真实 base/HEAD 与授权范围 |
| 任务拆解 | `.agents/skills/task-breakdown/` | Task Map、依赖 DAG、验证契约 |
| 计划复核（非作者） | `.agents/skills/task-plan-review/` | P0–P3 Findings 与评审状态 |
| Git 工程设计/基线变更 | `.agents/skills/design-review/` | 位置+证据+严重度+接受条件 |
| 正式文档增删改 | `.agents/skills/bilingual-docs/` | 双语配对 + Section ID + manifest |
| 代码/Diff 审查 | `.agents/skills/code-review/`（骨架） | Base/Head/Diff、独立性限制 |
| 写 PR 描述 | `.agents/skills/pr-description/`（骨架） | 真实 Diff/测试；未运行标 NOT_RUN |
| Notion 页面评审 | Notion 原生流程 | 不强制 Git 工程 Skills |
| 合并、发布、Tag、关闭 Issue | 禁止 | 停止并请求新的明确授权 |

<!-- section-id: AGT-006 -->

## 6. Skills 导航

| Skill | 成熟度 | 触发 |
| --- | --- | --- |
| task-breakdown | complete | 新 Goal → 任务拆解 |
| task-plan-review | complete | 非计划作者复核 Task Map |
| design-review | complete | Git 工程设计/基线变更 |
| bilingual-docs | complete | 正式文档双语变更 |
| code-review | skeleton | 小范围 Diff 审查（非生产级） |
| pr-description | skeleton | 生成 PR 描述草案（非生产级） |

骨架 Skill 只提供最小流程，不得当作生产级能力、验收证据或独立评审依据。

<!-- section-id: AGT-007 -->

## 7. 验证与停止条件

- 区分设计、实现、自动测试、宿主验证与发布；一层通过不得替代其他层。
- 用真实命令与退出码记录证据；无法执行时标 `NOT_RUN`/`BLOCKED`，不伪造 PASS。
- 出现未解决 P0/P1、设计冲突、隐私泄露、超授权范围或授权撤销时，停止受影响操作并报告。
- CI 在本试点保持 report-only；不得引入阻断式门禁。
- 作者不得自我 APPROVE；无独立评审者时披露限制，不宣称独立复核 PASS。

<!-- section-id: AGT-008 -->

## 8. Notes 生命周期

- `.agents/notes/{proposed,implemented,rejected,archived}/` 只存真实样例，不做空目录占位。
- 一条 Note 只记录一个决策或经验，包含 ID、状态、范围与证据链接，不复述 ADR 全文。

<!-- section-id: AGT-009 -->

## 9. 常用验证命令

```bash
node scripts/governance/check-agent-entry.mjs
node scripts/governance/check-skill-structure.mjs
node scripts/governance/check-bilingual.mjs
node --test tests/governance/*.test.mjs
```

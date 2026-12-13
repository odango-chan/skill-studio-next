# Stage 0 试点交接说明

<!-- section-id: SEC-001 -->

## 1. 交付摘要

| 项 | 值 |
| --- | --- |
| 仓库 | `odango-chan/skill-studio-next` |
| 基点 | `origin/main` `bf4e6680702882d18b70a93565ba11baa5d5d639` |
| 治理分支 | `feat/stage0-governance-pilot` |
| 最终 Head | 见 PR #4 最新 commit；本文件随最终提交更新 |
| Draft PR | https://github.com/odango-chan/skill-studio-next/pull/4 |
| Issue | #3（保持 OPEN，不关闭） |
| 状态 | `DRAFT_PR_OPEN` / 未合并 / 未转 Ready / 未打 Tag / 未发布 |

<!-- section-id: SEC-002 -->

## 2. G0.1–G0.10 交付状态

| ID | 状态 | 交付物 |
| --- | --- | --- |
| G0.1 | DONE | `baseline-inventory.md`（+en）：实时 SHA、分支/PR 盘点、Bootstrap 只读核对、冻结 Write Scope |
| G0.2 | DONE | 根 `AGENTS.md`（98 行 / 5104 bytes）+ `docs/AGENTS.md` |
| G0.3 | DONE | 双语规则、稳定 Section ID、`docs/i18n/manifest.yaml` |
| G0.4 | DONE | `.agents/notes/` 生命周期 + 4 个真实样例 + 索引 |
| G0.5 | DONE | 4 完整 + 2 骨架 Skills（zh/en 配对、SEC-001..010、references） |
| G0.6 | DONE | Issue Form + PR 模板 |
| G0.7 | NOT_RUN | 仅候选说明；未创建 GitHub Project |
| G0.8 | NOT_RUN | 仅候选说明；未配置自动化 |
| G0.9 | DONE | 3 个检查脚本、52 个测试、report-only CI（真实 run 记录） |
| G0.10 | DONE | GOV-DRILL-001 演练：拆分→6 轮独立计划评审→执行→证据复核（ACCEPT_WITH_FOLLOW_UPS） |

<!-- section-id: SEC-003 -->

## 3. Skills 清单与成熟度

| Skill | 成熟度 | 文件 |
| --- | --- | --- |
| task-breakdown | complete | `.agents/skills/task-breakdown/SKILL.md` + `.en.md` + references |
| task-plan-review | complete | `.agents/skills/task-plan-review/` |
| design-review | complete | `.agents/skills/design-review/` |
| bilingual-docs | complete | `.agents/skills/bilingual-docs/` |
| code-review | skeleton | `.agents/skills/code-review/`（非生产级骨架） |
| pr-description | skeleton | `.agents/skills/pr-description/`（非生产级骨架） |

骨架 Skill 不构成验收证据或独立评审依据。

<!-- section-id: SEC-004 -->

## 4. 权限边界与未执行项

- 未合并、未转 Ready、未打 Tag、未发布、未删除分支、未修改仓库/分支保护/权限。
- 未修改 `main`、`chore/bootstrap-project-foundation`、架构图分支/PR #2、业务代码。
- 未创建/修改 GitHub Project、自动化、定时任务。
- 未写入私有 Notion URL、页面 ID、凭据。
- 未由作者提交 APPROVE；未宣告 AGOV-001 Effective。

<!-- section-id: SEC-005 -->

## 5. 独立复核与限制

- 计划评审与证据复核均由 Codex CLI（非作者、非执行者）完成；无人工评审者。
- DSH 子代理与根代理同宿主模型族，独立性为会话级。
- 结构检查不等于翻译语义检查；语义结论见 `verification.md` §6。
- 因此本轮不能宣称"严格同基线双盲评审 PASS"，也不能宣称工程验收通过。

<!-- section-id: SEC-006 -->

## 6. 交接给独立验收方的核对清单

1. 核对 PR #4 的 Base/Head 与 `git diff --stat`、`git log origin/main..HEAD`。
2. 复跑：`node scripts/governance/check-agent-entry.mjs`、`check-skill-structure.mjs`、`check-bilingual.mjs`、`node --test tests/governance/*.test.mjs`，对照 `docs/governance/verification.md` §3。
3. 核对 CI run 与 Head SHA 的对应关系（§9），确认 report-only 语义未被改成阻断。
4. 抽查 `tests/governance/evidence/host/` 的 Skill 装载证据与 `g0.10/` 演练证据。
5. 核对授权范围：`git diff --name-only <base>..<head>` 是否全部落在 `baseline-inventory.md` §7。
6. 若发现 P0/P1、隐私泄露或越权，停止并报告，不合并。

<!-- section-id: SEC-007 -->

## 7. 下一步建议

1. 由真正独立的人工/组织评审者完成验收后，再由 Owner 决定是否合并。
2. 合并与 AGOV Effective 需要新的明确授权；本试点无自动续期。
3. 后续可评估 G0.7/G0.8，但必须先获得新的授权与回退方案。

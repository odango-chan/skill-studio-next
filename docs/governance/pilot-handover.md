# Stage 0 试点交接说明

<!-- section-id: SEC-001 -->

## 1. 交付摘要

| 项 | 值 |
| --- | --- |
| 仓库 | `odango-chan/skill-studio-next` |
| 基点 | `origin/main` `bf4e6680702882d18b70a93565ba11baa5d5d639` |
| 治理分支 | `feat/stage0-governance-pilot` |
| 最终 Head | 见 PR #4 实时 Head（上一轮收尾 Head `c9842c1` 的 push/PR CI 见 `verification.md` §9；本轮交付 Head 的 CI 见 PR #4 与交付报告） |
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
| G0.9 | DONE | 3 个检查脚本、62 个测试（52 基线 + 本轮 10 个回归；P2-06 收窄后 63 个）、report-only CI（真实 run 记录） |
| G0.10 | DONE（验收边界见 §5、§8） | GOV-DRILL-001 演练：拆分→6 轮独立计划评审→执行→3 轮证据复核（ACCEPT_WITH_FOLLOW_UPS，仅绑定 `034fbe2`） |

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

- 计划评审与证据复核均由 Codex CLI（AI，非作者、非执行者）执行；无人工评审者。
- DSH 子代理与根代理同宿主模型族，独立性为会话级。
- V3 负向行为是契约自评，不是第三方行为观察；宿主运行时强制未验证（`verification.md` §4）。
- 结构检查不等于翻译语义检查；唯一的逐节语义记录是 Codex CLI（AI）对 `check-catalog` 一对的核对，见 `tests/governance/evidence/g0.10/40-evidence-review-round2-codex.md`，其余 12 对无语义复核记录。
- 因此本轮不能宣称"严格同基线双盲评审 PASS"，也不能宣称工程验收通过。

<!-- section-id: SEC-006 -->

## 6. 交接给独立验收方的核对清单

1. 核对 PR #4 的 Base/Head 与 `git diff --stat`、`git log origin/main..HEAD`。
2. 复跑：`node scripts/governance/check-agent-entry.mjs`、`check-skill-structure.mjs`、`check-bilingual.mjs`、`node --test tests/governance/*.test.mjs`，对照 `docs/governance/verification.md` §3。
3. 核对 CI run 与 Head SHA 的对应关系（§9），确认 report-only 语义未被改成阻断。
4. 抽查 `tests/governance/evidence/host/` 的 Skill 装载证据与 `g0.10/` 演练证据。
5. 核对验收基线边界（§8）：Codex `ACCEPT_WITH_FOLLOW_UPS` 仅覆盖 `034fbe2`；其后源码/测试/CI 变更只有作者侧自检 + 已知 Head CI。
6. 核对授权范围：`git diff --name-only <base>..<head>` 是否全部落在 `baseline-inventory.md` §7。
7. 若发现 P0/P1、隐私泄露或越权，停止并报告，不合并。

<!-- section-id: SEC-007 -->

## 7. 下一步建议

1. 由真正独立的人工/组织评审者完成验收后，再由 Owner 决定是否合并。
2. 合并与 AGOV Effective 需要新的明确授权；本试点无自动续期。
3. 后续可评估 G0.7/G0.8，但必须先获得新的授权与回退方案。

<!-- section-id: SEC-008 -->

## 8. 验收基线与最终 Head 边界（P1-02）

本节把三类事实分开，避免把历史验收、作者自检与 CI 运行混成一个"工程验收 PASS"：

1. **原始验收固定 Head**：G0.10 证据复核第 3 轮 `ACCEPT_WITH_FOLLOW_UPS` 只绑定 `034fbe28cd36ff65e7e59fec129a576a56c9cc26`（见 `g0.10/40-evidence-review-round3-codex.md`）。
2. **其后真实提交**：`90289f3`、`5d3a807`（验证提交的 CI run 记录）、`144548b`、`611924a`、`1b1a5ff`、`23a19b4`、`080fc3c`、`3af5d77`；本轮整改提交为 `67196c8`、`dab8e56`/`94a4c43`/`459fcad`（仅失败路径证据的临时探针链：故意失败测试、临时 Step Summary dump、同 step 重跑，均已由 `30553dd` 回退）、`30553dd`、`c9842c1`；本轮收尾提交（P1-02 时间线补录 + P2-06 豁免收窄）为本文件所在提交，其自身 push/PR CI 见 PR #4 与交付报告；完整清单用 `git log --oneline 034fbe2..origin/feat/stage0-governance-pilot` 复算。
3. **源码/测试/CI 变更**：`144548b`（隐私正则 + 测试）、`080fc3c`（扫描范围 + 测试 + 目录描述）；本轮整改进一步修改源码、测试与 CI 工作流。
4. **仅作者侧整改**：上述 docs/evidence 脱敏、`codex-skill-loading.json` 按 trace 重建、V3 证据等级、T01–T23 修正、CI 失败路径修复、ACT-020 覆盖扩展与 P3 证据修订；均无针对本轮交付 Head 的非作者复核。
5. **已知 Head 的真实 CI**：`verification.md` §9（`c9842c1` 的 push/PR run）与 `tests/governance/evidence/ci/`；只证明检查/测试在 CI 环境通过，不等于非作者验收。
6. **仍缺非作者独立验收**：`034fbe2` 之后全部源码/测试/CI 变更与证据修订。CI success、作者自检、历史 Codex `ACCEPT_WITH_FOLLOW_UPS` 不得合并表述为一个工程验收结论。
7. 本轮交付 Head 需要新的、不同于本轮修改者的非作者复核；PR 保持 OPEN / Draft，不 APPROVE、不转 Ready、不合并、不打 Tag、不发布。

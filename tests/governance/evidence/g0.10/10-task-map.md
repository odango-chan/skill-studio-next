# G0.10 Task Map 草案（GOV-DRILL-001）

> 本文件是计划草案，不是 GitHub Issue、不是分支、不是承诺。
> `status: PROPOSED` —— 未经非作者 `task-plan-review` 前不得视为 READY，作者不得自我 APPROVE。

## 1. Goal 复述

为治理检查脚本新增一份**双语检查目录**：维护者在一处可见三个检查脚本的实际检查码、退出码语义与 report-only 边界，且该文档自身通过仓库结构检查。交付物冻结为三个文件（brief §交付物），不新增脚本/检查码/工作流。

## 2. Baseline（本次捕获，2026-12-13T22:14:29+08:00）

| 项 | 值 | 证据 |
| --- | --- | --- |
| repo / branch | skill-studio-next / `feat/stage0-governance-pilot` | `git rev-parse --abbrev-ref HEAD` exit 0 |
| base_sha（brief 冻结基线） | `1ab6756cbab209755a51c380299e5b4f23c1de48` | `git cat-file -e <base>^{commit}` exit 0 |
| head_sha（实际执行基线） | `4829265603a69e608cf811a2ef241f1c88c61266`（较 brief 前进 1 个提交，base 仍是其祖先） | `git rev-parse HEAD` exit 0；`git merge-base --is-ancestor <base> HEAD` exit 0 |
| 工作树 | 干净（`git status --porcelain` 空，exit 0）；单 worktree（`git worktree list` 仅当前） | 见 §9 |
| 基线健康 | 三个检查脚本 + 52 个测试在基线全部通过（临时验证用，非本计划验收） | 见 §9 |

## 3. 任务清单

### T-001 中文权威检查目录
- **deliverable**：`docs/governance/check-catalog.md`（`SEC-001`…`SEC-008` 顺序唯一）。
- **acceptance**：
  - A1 三个脚本逐码登记，且与源码完全一致：ACT-001…012,020,030；SKL-001…006,010…016；BIL-000…005,010,011,020…022（共 38 个唯一码），无编造、无遗漏。
  - A2 每码含触发条件/含义；每脚本含退出码语义（0=通过，非 0=违规）与 report-only 边界（不阻断合并）。
  - A3 无私有 Notion URL/页面 ID/凭据；相对链接可解析；代码围栏内也不出现不可解析链接（BIL-010 按原始行扫描，无围栏豁免）。
- **verification**：
  - `comm -3 <(grep -ohE '(ACT|SKL|BIL)-[0-9]{3}' docs/governance/check-catalog.md | sort -u) <(grep -ohE '(ACT|SKL|BIL)-[0-9]{3}' scripts/governance/*.mjs | sort -u)` → 输出为空、exit 0。
  - `node scripts/governance/check-agent-entry.mjs` → exit 0（ACT-020 隐私扫描含 `docs/**.md`）。
- **write_scope**：`docs/governance/check-catalog.md`
- **depends_on**：无

### T-002 英文配对
- **deliverable**：`docs/governance/check-catalog.en.md`（与 zh 同 `section-id` 集合、同顺序；路径以 `.en.md` 结尾）。
- **acceptance**：A4 Section ID 序列与 T-001 完全一致；A5 码表/退出码/report-only 三条语义与 zh 同义；A6 英文表述不弱化任何禁令（人工语义复核，结构检查不覆盖）。
- **verification**：
  - `diff <(grep -oE 'SEC-[0-9]{3}' docs/governance/check-catalog.md) <(grep -oE 'SEC-[0-9]{3}' docs/governance/check-catalog.en.md)` → 空、exit 0。
  - `node scripts/governance/check-bilingual.mjs` → exit 0（T-003 后执行；BIL-003 检测顺序差异）。
- **write_scope**：`docs/governance/check-catalog.en.md`
- **depends_on**：`T-001`（英文须对齐 zh 权威源）

### T-003 manifest 登记
- **deliverable**：`docs/i18n/manifest.yaml` 末尾新增 pair：`doc_id: GOV-CHECK-CATALOG, kind: doc, zh: docs/governance/check-catalog.md, en: docs/governance/check-catalog.en.md, status: complete`。
- **acceptance**：A7 仅新增该 pair，既有 10 个 pair 不变；A8 `schema_version: 1`/`authority_locale` 不变；A9 BIL-000/001/002/022 无违规；A10 新 zh 文档被登记后 BIL-020 不再报该文件。
- **verification**：
  - `node scripts/governance/check-bilingual.mjs` → exit 0（0 violations）。
  - `git diff --numstat -- docs/i18n/manifest.yaml` → 删除行数为 0（纯新增）。
- **write_scope**：`docs/i18n/manifest.yaml`
- **depends_on**：`T-001`, `T-002`（BIL-002 要求两文件存在）

### T-004 端到端验证与证据记录（零写入）
- **deliverable**：一次完整验证记录（命令、exit code、stdout 摘录），随执行会话输出；落盘需另行授权（见 Q-002）。
- **acceptance**：A11 下述四条命令全部 exit 0；A12 52 个测试全 pass；A13 `git status --porcelain` 仅显示 3 个交付文件（无越界改动）；A14 负向预期：T-002 完成而 T-003 未完成时 check-bilingual 应因 BIL-020 FAIL（记录该中间态，不记为 PASS）。
- **verification**：
  - `node scripts/governance/check-bilingual.mjs` → exit 0
  - `node scripts/governance/check-agent-entry.mjs` → exit 0
  - `node scripts/governance/check-skill-structure.mjs` → exit 0
  - `node --test tests/governance/*.test.mjs` → exit 0（52 pass / 0 fail）
- **write_scope**：无（`[]`；本任务只执行只读命令）
- **depends_on**：`T-003`

## 4. 依赖 DAG

- nodes：4（T-001、T-002、T-003、T-004）；edges：3（`T-001→T-002→T-003→T-004`）；孤立节点：无。
- 拓扑序：`[T-001, T-002, T-003, T-004]`（每任务恰好一次）；三色 DFS 环检测：`cycle: false`。
- 依赖理由：T-002 内容对齐 zh；T-003 需两文件存在且路径匹配；T-004 验证最终态。

## 5. Write Scope 冲突分析

- 两两检查对数 = 4×3/2 = **6**，逐对结果：T-001/T-002 文件不同、T-001/T-003 文件不同、T-002/T-003 文件不同，其余含 T-004（空 scope）均无交集 → **conflicts: 0**。
- 冲突对：无（无 `serialize`/`split`/`refine_scope`/`merge` 需求）。
- 外部在途冲突核对：唯一 worktree 停在 HEAD `4829265`、基线捕获时工作树干净、无未跟踪文件；本地 `docs/architecture-diagrams-v06-20261211` 分支未被 checkout，且其内容不在本冻结 Write Scope 内；`git ls-files` 确认 `check-catalog*.md` 在基线不存在（新增文件，无覆盖风险）。远端写不在授权内，不参与本计划。
- 并行观察（22:15 复核）：同一工作树出现其他演练 agent 的未跟踪文件 `tests/governance/evidence/negative/t08-t20-plan-review.md`，与本计划 3 个目标文件无路径交集、不构成写冲突；该文件非本计划产出，不纳入本计划的写入或提交。

## 6. Integration Plan

- **合并顺序**：`[T-001, T-002, T-003]` 三个文件以**单个原子提交**落库（建议信息：`docs(governance): add bilingual check catalog (G0.10)`）。原因：zh 文档一旦存在而未登记，BIL-020 必然失败，分提交会让每个中间提交不可通过。
- **checkpoints**：
  - after T-002（提交前中间态）：预期 check-bilingual **FAIL/BIL-020**，作为负向证据记录，不视为通过。
  - after T-003：check-bilingual exit 0；再进入提交。
  - after T-004：四命令 exit 0 + 52 测试 pass；`git status --porcelain` 仅 3 文件；随后提交。
- **端到端验收**：A1–A3 ← T-001；A4–A6 ← T-002；A7–A10 ← T-003；A11–A14 ← T-004（无条目无覆盖）。
- **回滚点**：工作树回滚到 HEAD `4829265`（删除两个新文件、还原 manifest）；提交后回滚用该单提交 revert。`1ab6756` 仅作 brief 基线锚点。
- **证据汇总位置**：`tests/governance/evidence/g0.10/`（现仅有 `00-task-brief.md`、本 `10-task-map.md`；执行/复核证据落盘见 Q-002）。

## 7. Open Questions

| ID | 问题 | 影响 | 是否阻塞计划 | 所需输入 |
| --- | --- | --- | --- | --- |
| Q-001 | 独立评审者与执行者由谁担任（须非计划作者） | 决定能否进入 task-plan-review/执行 | 否（阻塞执行，不阻塞本草案评审） | 演练协调者指定身份 |
| Q-002 | 执行证据是否落盘为 `30-execution.md` / `40-evidence-review.md`；brief 冻结 Write Scope 仅 3 文件 | 证据持久化方式 | 否（执行前确认；未授权则仅会话内报告） | 演练协调者授权 |
| Q-003 | manifest `doc_id` 命名 `GOV-CHECK-CATALOG` 是否沿用仓库约定 | 仅命名 | 否 | 复核者确认或执行者按既有 `GOV-*` 前缀自定 |

## 8. 状态与分层声明

- **status: PROPOSED**（非 READY；READY 只能由非作者 `task-plan-review` 给出，见 brief §独立性要求）。
- 分层：本文件仅为**设计/计划层**。三个检查脚本与 52 个测试在基线的 PASS 只说明基线健康，**不构成**本计划实施后的验收证据；实施后须重跑（T-004）。
- 副作用：`github_issues_created: false`、`branches_created: false`、`remote_writes: false`、`git add/commit/push: 未执行`。本 agent 唯一写入：本文件（不含同一工作树上其他演练 agent 的并行产物）。

## 9. loaded_context

| 文件/技能 | 读取方式 | 体量/摘要 |
| --- | --- | --- |
| `AGENTS.md` | read 工具 | 5104 bytes / 98 行（全文） |
| `docs/AGENTS.md` | 宿主附加指令注入（未用 read 工具读取正文，仅接收其规则） | 1137 bytes |
| `docs/governance/baseline-inventory.md` | read 工具 | 4260 bytes / 104 行（含 §7 冻结 Write Scope） |
| `.agents/skills/task-breakdown/SKILL.md` | **skill 工具**（名称 `task-breakdown`，非 fallback） | 13738 bytes；SHA-256 `24fbbee5b853ad0f3cf17c31aab3d0ca627d566b155801d206bad19f02d794c6` |
| `tests/governance/evidence/g0.10/00-task-brief.md` | read 工具 | 2385 bytes / 58 行（GOV-DRILL-001 简报） |
| `tests/governance/evidence/README.md`、`docs/i18n/manifest.yaml`、三个检查脚本、`docs/governance/skills.md` | read/grep 只读采集（事实，非模板预读） | 用于实测检查码、manifest 格式、Section ID 约定 |
| `.agents/skills/task-breakdown/references/task-map-template.md` | **未读取**（SKILL.md §6 输出契约已足够，按最小上下文原则跳过） | — |

实测命令与退出码（全部在本仓库只读执行）：

| 命令 | exit | 输出摘录 |
| --- | --- | --- |
| `git rev-parse --abbrev-ref HEAD` | 0 | `feat/stage0-governance-pilot` |
| `git rev-parse HEAD` | 0 | `4829265603a69e608cf811a2ef241f1c88c61266` |
| `git cat-file -e 1ab6756^{commit}` | 0 | 空（对象存在） |
| `git merge-base --is-ancestor 1ab6756 HEAD` | 0 | 空（base 是祖先） |
| `git status --porcelain` | 0 | 空（干净） |
| `git ls-files docs/governance docs/i18n .agents/skills` | 0 | 25 个文件；无 `check-catalog*.md` |
| `git log --oneline 1ab6756..HEAD` | 0 | `4829265 docs(governance): record T23 rollback CI evidence and G0.10 drill brief` |
| `git worktree list` | 0 | 仅主工作树，`4829265 [feat/stage0-governance-pilot]` |
| `node scripts/governance/check-bilingual.mjs` | 0 | `RESULT: PASS (0 violations, 0 warnings)` |
| `node scripts/governance/check-agent-entry.mjs` | 0 | `RESULT: PASS (0 violations, 0 warnings)` |
| `node scripts/governance/check-skill-structure.mjs` | 0 | `RESULT: PASS (0 violations, 0 warnings)` |
| `node --test tests/governance/*.test.mjs` | 0 | `tests 52 / pass 52 / fail 0` |
| 检查码采集（grep 三脚本） | 0 | ACT×14、SKL×13、BIL×11，共 38 个唯一码 |

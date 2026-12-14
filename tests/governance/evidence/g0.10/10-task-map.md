# G0.10 Task Map 草案（GOV-DRILL-001）

> 本文件是计划草案，不是 GitHub Issue、不是分支、不是承诺。
> `status: PROPOSED` —— 未经非作者 `task-plan-review` 前不得视为 READY，作者不得自我 APPROVE。
> 修订记录：R1 初稿 2026-12-13T22:14；R2 按 `21-plan-review-round2-codex.md` 的 F-001…F-006 修订；R3 按 `22-plan-review-round3-codex.md` 的 R3-001…R3-004 修订；R4 按 `23-plan-review-round4-codex.md` 的 R4-001…R4-003 修订；**R5 由计划作者按 `24-plan-review-round5-codex.md` 的 R5-001 修订**（逐项见 `12-plan-revision.md` §R5）。作者未自评、未宣称 READY。

## 1. Goal 复述

为治理检查脚本新增一份**双语检查目录**：维护者在一处可见三个检查脚本的实际检查码、退出码语义与 report-only 边界，且该文档自身通过仓库结构检查。交付物冻结为三个文件（brief §交付物），不新增脚本/检查码/工作流。

## 2. Baseline（R2 修订基线：冻结 HEAD `1a0bcab`）

| 项 | 值 | 证据 |
| --- | --- | --- |
| repo / branch | skill-studio-next / `feat/stage0-governance-pilot` | `git rev-parse --abbrev-ref HEAD` exit 0 |
| base_sha（brief 冻结基线，仅作锚点） | `1ab6756cbab209755a51c380299e5b4f23c1de48` | `git cat-file -e <base>^{commit}` exit 0；`git merge-base --is-ancestor <base> HEAD` exit 0 |
| 本轮受评冻结计划（R5 口径） | **计划内不再写死任何自身内容哈希**（消除自引用：旧版本要求"执行基线上的计划哈希＝某一轮冻结哈希"，与后续冻结文本不一致时开工检查必然失败）。最终受评计划由**非作者**协调者在 `tests/governance/evidence/g0.10/15-plan-freeze.md` 的 **R5 段**记录 `r5_freeze_commit`（冻结提交）与 `plan_sha256_final`（该提交上计划文件内容哈希）；执行时从执行基线读取该记录并校验 | 修订时 HEAD=`901d1264a52de7a501ea0a52471830bdcae4a8b9`（R4 冻结，168 行）；R5 冻结提交与哈希由协调者随后写入冻结记录，计划不复制该值 |
| **计划内执行基线 `EXEC_BASE_SHA`（R5）** | **不写死任何 SHA**：执行开始时（T-001 前）由执行者 `EXEC_BASE_SHA=$(git rev-parse HEAD)` 捕获并记录；开工校验（任一失败即 **BLOCKED_EXTERNAL_INPUT**，不得开工）：(a) `git merge-base --is-ancestor <r5_freeze_commit> "$EXEC_BASE_SHA"` exit 0（冻结提交是执行基线祖先）(b) `git merge-base --is-ancestor 1ab6756 "$EXEC_BASE_SHA"` exit 0（含 brief 基线）(c) `git show "$EXEC_BASE_SHA:tests/governance/evidence/g0.10/15-plan-freeze.md"` exit 0 且能解析出 `plan_sha256_final` 与 `r5_freeze_commit` 两个字段 (d) `git show "$EXEC_BASE_SHA:tests/governance/evidence/g0.10/10-task-map.md" \| shasum -a 256` 输出等于 (c) 解析出的 `plan_sha256_final` (e) `git rev-parse --abbrev-ref HEAD` 为 `feat/stage0-governance-pilot` | 五条校验命令、输出与 exit code 写入执行证据；manifest 基线（A7）、工作树快照（A13）与回滚锚点（§6）统一使用该 SHA 与同一套校验 |
| 工作树基线快照（R4） | tracked 文件无改动；untracked 为评审/演练在途产物（如 `20/21/22/23-plan-review-*`、`negative/`、`host/`），**必须原样保留**；完整清单以执行前动态快照为准。执行前另按 A13 记录三类来源清单与 sha256 内容摘要 | `git status --porcelain -uall` exit 0；执行时须重新捕获并与摘要比较（T-004 A13） |
| 基线健康 | 三脚本 + 52 测试在基线通过（临时验证，不构成本计划验收） | 见 §9 |

## 3. 任务清单

### T-001 中文权威检查目录
- **deliverable**：`docs/governance/check-catalog.md`（`SEC-001`…`SEC-008` 顺序唯一）。
- **acceptance**：
  - A1 三个脚本逐码登记，与源码集合一致：ACT-001…012,020,030；SKL-001…006,010…016；BIL-000…005,010,011,020…022（共 38 个唯一码），无编造、无遗漏。
  - A1b **逐码语义核对（F-003）**：产出 38 行核对表，列 = `code / 触发条件摘要 / 源码位置 file:line / catalog 描述 / 结论(PASS|FAIL)`；行号依据 `grep -nE '(ACT|SKL|BIL)-[0-9]{3}' scripts/governance/*.mjs` 的实际输出，逐码对照源码实现书写，不得只抄码名。该表是人工复核记录（落盘见 Q-002），**结构检查不覆盖此项**。
  - A1c **退出码实现核对（R3-002/R4-002）**：逐脚本核对实际退出码路径，列 = `script / 入口(process.exitCode) / 退出路径 file:line / 语义(0|1|2) / catalog 描述 / 结论`；**语义列固定三值**：0=通过，1=检查违规，2=用法/IO/内部错误；已核对锚点：`lib.mjs:482` `violations.length > 0 ? 1 : 0`（→1）、`lib.mjs:447–448` 参数错误、`:460–461` root 非目录、`:468–469` 检查异常、`:478–479` 非法 report（→2）、`:451–452` `--help`（→0）；三脚本入口 `check-agent-entry.mjs:247`、`check-bilingual.mjs:384`、`check-skill-structure.mjs:273` 均以 `process.exitCode = runCli(...)` 落盘。该核对由**非作者、非执行者**执行，与结构检查分开报告。
  - A2 每脚本含**三值退出码语义**：0=通过（无违规）、1=存在检查违规、2=用法/IO/内部错误（与 `lib.mjs:440` 契约及 `runCli` 实现一致）；并含 report-only 边界（不阻断合并）。中英文目录不得写成"非 0=违规"，且须与 A1c 表一致。
  - A3 无私有 Notion URL/页面 ID/凭据；相对链接可解析；代码围栏内也不出现不可解析链接（BIL-010 按原始行扫描，无围栏豁免）。
- **verification**：
  - 结构（码集合）：`comm -3 <(grep -ohE '(ACT|SKL|BIL)-[0-9]{3}' docs/governance/check-catalog.md | sort -u) <(grep -ohE '(ACT|SKL|BIL)-[0-9]{3}' scripts/governance/*.mjs | sort -u)` → 空输出、exit 0。
  - 语义（人工）：按 A1b 逐码填表并记录结论；按 A1c 填退出码核对表；复核者签核见 T-002 A6。
  - 退出码证据采集：`grep -nE 'process\.exitCode|violations\.length|return (0|1|2)' scripts/governance/lib.mjs scripts/governance/check-*.mjs` → 记录实际 file:line，供 A1c 表引用。
  - `node scripts/governance/check-agent-entry.mjs` → exit 0（ACT-020 隐私扫描覆盖 `docs/**.md`）。
- **write_scope**：`docs/governance/check-catalog.md`
- **depends_on**：无

### T-002 英文配对
- **deliverable**：`docs/governance/check-catalog.en.md`（与 zh 同 `section-id` 集合、同顺序；路径以 `.en.md` 结尾）。
- **acceptance**：A4 Section ID 序列与 T-001 完全一致；A5 码表/退出码三值语义（0/1/2）/report-only 三条与 zh 同义；A6 **语义复核（F-003/R3-002/R4-002）**：复核者为非计划作者且非执行者（Q-001 指定，候选 Codex CLI 或人工评审者），范围为码表、退出码、report-only 三项，退出码须强制核对 0/1/2 三值（不得合并为"非 0=违规"），且须复核 A1c 退出码实现对照结论（两种语言可一致地写错退出码，故须以源码为准）；逐项给出结论；结构与语义**分开报告**，结构 PASS 不得替代语义 PASS。
- **verification**：
  - 结构：`diff <(grep -oE 'SEC-[0-9]{3}' docs/governance/check-catalog.md) <(grep -oE 'SEC-[0-9]{3}' docs/governance/check-catalog.en.md)` → 空、exit 0。
  - 结构：`node scripts/governance/check-bilingual.mjs` → exit 0（T-003 后执行；BIL-003 检测 Section ID 顺序差异）。
  - 语义：A6 复核结论记录（人工）。
- **write_scope**：`docs/governance/check-catalog.en.md`
- **depends_on**：`T-001`（英文须对齐 zh 权威源）

### T-003 manifest 登记
- **deliverable**：`docs/i18n/manifest.yaml` 新增 pair：`doc_id: GOV-CHECK-CATALOG, kind: doc, zh: docs/governance/check-catalog.md, en: docs/governance/check-catalog.en.md, status: complete`。
- **acceptance**：
  - A7 **内容差异法（F-006/R3-001/R4-001/R5-001）**：T-001 开始前按 §2/CP-0 捕获并校验 `EXEC_BASE_SHA`（五条开工校验 (a)–(e)，即"执行基线包含最终受评冻结计划"，**不再比对任何写死哈希**），以 `git show "$EXEC_BASE_SHA:docs/i18n/manifest.yaml"` 作为 manifest 基线（不写死 SHA，避免 `HEAD:` 随后续提交漂移）与最终文件对比；唯一差异为指定 pair 的新增行，既有 10 个 pair 逐字节不变，无额外新增/删除项。
  - A8 顶层字段 `schema_version: 1` 与 `authority_locale: zh-CN` 前后一致。
  - A9 BIL-000/001/002/022 无违规。
  - A10 新 zh 文档被登记后 BIL-020 不再报该文件。
- **verification**：
  - `git show "$EXEC_BASE_SHA:docs/i18n/manifest.yaml" > /tmp/g010-manifest-before.yaml`（exit 0）；`diff -u /tmp/g010-manifest-before.yaml docs/i18n/manifest.yaml` → 单一新增 hunk、仅 `+` 行且恰为指定 pair、无 `-` 行。
  - pair 计数（R3-004，两次命令均显式指定输入）：基线 `git show "$EXEC_BASE_SHA:docs/i18n/manifest.yaml" | grep -c '  - doc_id:'` → **10**、exit 0；最终 `grep -c '  - doc_id:' docs/i18n/manifest.yaml` → **11**、exit 0。
  - 顶层字段对比 `diff <(grep -E '^(schema_version|authority_locale):' /tmp/g010-manifest-before.yaml) <(grep -E '^(schema_version|authority_locale):' docs/i18n/manifest.yaml)` → 空、exit 0。
  - `node scripts/governance/check-bilingual.mjs` → exit 0（0 violations）。
  - **暂存状态（F-006）**：若执行者已 `git add`，上述对比改用 `git diff "$EXEC_BASE_SHA" -- docs/i18n/manifest.yaml`（同时覆盖暂存与未暂存）；执行记录必须写明所用命令与当时暂存状态；不得只依赖 `--numstat` 删除行数。
- **write_scope**：`docs/i18n/manifest.yaml`
- **depends_on**：`T-001`, `T-002`（BIL-002 要求两文件存在）

### T-004 端到端验证与证据记录（零写入）
- **deliverable**：完整验证记录（命令、exit code、stdout 摘录）随执行会话输出；落盘见 Q-002。
- **acceptance**：
  - A11 四条命令全部 exit 0（见 verification）。
  - A12 52 个测试全 pass。
  - A13 **工作树状态 + 内容摘要双证据（F-004/R3-003/R4-003）**：执行前捕获 `EXEC_BASE_SHA`，并保存 `git status --porcelain -uall` 基线快照；既有改动/未跟踪文件清单必须**同时枚举三类来源**（各自记录命令与 exit code，均须为 0；排除三个交付路径）：
    - (a) 未暂存改动：`git diff --name-only > /tmp/g010-preserve-unstaged-before.list`；
    - (b) **已暂存改动**：`git diff --cached --name-only > /tmp/g010-preserve-staged-before.list`；
    - (c) 未跟踪文件：`git status --porcelain -uall | sed -n 's/^?? //p' > /tmp/g010-preserve-untracked-before.list`；
    - 合并：`cat 上述三份清单 | grep -vE '^(docs/governance/check-catalog(\.en)?\.md|docs/i18n/manifest\.yaml)$' | sort -u > /tmp/g010-preserve-before.list`（exit 0）。
    - 逐文件摘要（逐项记录采集退出码）：`while IFS= read -r f; do if [ -f "$f" ] && [ -r "$f" ]; then shasum -a 256 -- "$f"; else printf 'UNPROVABLE %s\n' "$f"; fi; done < /tmp/g010-preserve-before.list > /tmp/g010-preserve-before.sha`；任一哈希失败即判定证据不完整。
    - 删除/重命名/不可读：以 `git status --porcelain -uall` 与 `git diff --name-status "$EXEC_BASE_SHA"` 记录状态；出现 `D`/`R` 或不可读路径时写入 `UNPROVABLE` 标记并**停止执行、报告**（不得静默继续，不得以"diff 为空"替代）。
    - 执行后重跑 (a)(b)(c) 与摘要生成 `after.*`，要求 `diff before.list after.list` 为空、`diff before.sha after.sha` 为空、且所有采集命令 exit code 为 0（证明既有文件内容逐字节未变，而不只是状态相同）；工作树状态比较仅允许三个交付文件变化。
    - **禁止**覆盖、清理、`stash`、移动、改写或提交上述既有文件；`/tmp` 快照为执行环境本地临时写入，原始清单/摘要（含 `UNPROVABLE` 标记）须纳入执行证据（落盘见 Q-002）。
  - A14 **中间态证据引用（F-002/R4-002）**：引用 CP-1 产物（原始 stdout + **exit 1** + BIL-020，按三值语义）；T-003 完成后该中间态无法从最终树复现，不得以最终树重跑替代。
  - A15 **语义验收引用（F-003/R3-002）**：引用 T-001 A1b 核对表、A1c 退出码实现核对表与 T-002 A6 语义复核结论；结构（命令 exit code）与语义（人工）分列报告，结构 PASS 不得替代语义 PASS。
- **verification**：
  - `node scripts/governance/check-bilingual.mjs` → exit 0
  - `node scripts/governance/check-agent-entry.mjs` → exit 0
  - `node scripts/governance/check-skill-structure.mjs` → exit 0
  - `node --test tests/governance/*.test.mjs` → exit 0（52 pass / 0 fail）
  - 工作树：`git status --porcelain -uall > /tmp/g010-status-after.txt` 与执行前快照 `diff` → 仅 3 个交付文件差异。
- **write_scope**：无（`[]`；只执行只读命令）
- **depends_on**：`T-003`

## 4. 依赖 DAG

- nodes：4（T-001、T-002、T-003、T-004）；**声明边 4 条（F-005）**：`T-001→T-002`、`T-001→T-003`、`T-002→T-003`、`T-003→T-004`。
- 传递约简链（执行顺序以它表述）：`T-001→T-002→T-003→T-004`（3 条边），省略的传递边 `T-001→T-003` 在此显式声明；**完整边 4 条与约简链 3 条分别报告**，图与任务定义一致。
- 拓扑序：`[T-001, T-002, T-003, T-004]`（每任务恰好一次）；环检测：`cycle: false`；孤立节点：无。
- 依赖理由：T-002 内容对齐 zh；T-003 需两文件存在且路径匹配；T-004 验证最终态。

## 5. Write Scope 冲突分析

- 两两检查对数 = 4×3/2 = **6**，逐对均无交集（T-001/T-002/T-003 为三个不同文件，含 T-004 空 scope）→ **conflicts: 0**；无 `serialize`/`split`/`refine_scope`/`merge` 需求。
- 本计划目标路径：`docs/governance/check-catalog.md`、`docs/governance/check-catalog.en.md`、`docs/i18n/manifest.yaml`；三者未与任何已知在途路径重叠。
- 执行前工作树快照（R4）：tracked 无改动；untracked 存在 `20/21/22/23-plan-review-*` 与 `negative/`、`host/`。这些是评审/他人产物，**原样保留、不清理、不纳入提交**；越界判定以状态差异 + 三类清单 + 内容摘要多重证据为准（A13/R4-003）。已知在途目录不重叠，但**不能**据此断言不存在未观察到的并行工作；执行时以快照与摘要比较为准。

## 6. Integration Plan

- **合并顺序**：`T-001 → T-002 → CP-1 → T-003 → T-004`，三个文件以**单个原子提交**落库（建议：`docs(governance): add bilingual check catalog (G0.10)`）。原因：zh 存在而未登记会使 BIL-020 必然失败，分提交会使每个中间提交不可通过。
- **CP-0 执行前捕获（R3-001/R3-003/R4-001/R4-003/R5-001）**：T-001 开工前由执行者捕获并记录 `EXEC_BASE_SHA=$(git rev-parse HEAD)`，并完成五条开工校验，**任一失败即 BLOCKED_EXTERNAL_INPUT 并停止**（不得开工）：(a) `git merge-base --is-ancestor <r5_freeze_commit> "$EXEC_BASE_SHA"` exit 0（冻结提交为执行基线祖先）(b) `git merge-base --is-ancestor 1ab6756 "$EXEC_BASE_SHA"` exit 0（含 brief 基线）(c) `git show "$EXEC_BASE_SHA:tests/governance/evidence/g0.10/15-plan-freeze.md"` exit 0，且能解析出 **`plan_sha256_final`** 与 **`r5_freeze_commit`** 两个字段（若记录缺失/格式不符即 BLOCKED）(d) `git show "$EXEC_BASE_SHA:tests/governance/evidence/g0.10/10-task-map.md" | shasum -a 256` 输出等于 (c) 解析出的 `plan_sha256_final`（等价于"执行基线包含最终受评冻结计划"）(e) `git rev-parse --abbrev-ref HEAD` 为 `feat/stage0-governance-pilot`。同时保存 `git status --porcelain -uall` 基线快照、三类来源（未暂存/已暂存/未跟踪）清单与逐文件 sha256 摘要（A13）。`r5_freeze_commit` 与 `plan_sha256_final` 均从冻结记录读取，**计划本身不写死自身哈希**（消除自引用）。
- **CP-1 中间态检查点（F-002）**：责任 = 执行者（非计划作者，Q-001 指定）；时点 = T-002 完成、T-003 开始前；命令 `node scripts/governance/check-bilingual.mjs`；预期 **exit 1**（检查违规路径，三值语义见 A2）且输出含 BIL-020（指向 `docs/governance/check-catalog.md` 未登记）；保存完整原始 stdout + exit code + `git rev-parse HEAD` + 时间到 `tests/governance/evidence/g0.10/31-intermediate-bil020.txt`（落盘授权见 Q-002；未授权时原始输出随执行会话并在 T-004 中引用）。会话内交接：执行者把该产物交给 T-004 复核者；T-004 A14 引用。**该中间态在 T-003 完成后无法从最终工作树复现**。
- **CP-2**（after T-003）：`node scripts/governance/check-bilingual.mjs` exit 0。
- **CP-3**（after T-004）：四命令 exit 0 + 52 测试 pass + 工作树状态差异仅 3 个交付文件 + 保留文件清单与 sha256 摘要 diff 均为空。
- **端到端验收**：A1/A1b/A2/A3 ← T-001；A4–A6 ← T-002；A7–A10 ← T-003；A11–A15 ← T-004（其中 A14 由 CP-1 支撑）。无条目无覆盖。
- **回滚点（F-001/R3-001/R4-001/R5-001）**：锚点 = **CP-0 捕获并通过五条开工校验 (a)–(e) 的 `EXEC_BASE_SHA`**（不写死；其中包含最终受评冻结计划，哈希一致性由冻结记录的 `plan_sha256_final` 校验）。回滚只撤销演练产物：未提交时删除两个新文件 + `git restore --source "$EXEC_BASE_SHA" docs/i18n/manifest.yaml`；已提交时 `git revert <drill-commit>`。**明确禁止**：`git reset`/`reset --hard` 到 `<r5_freeze_commit>`、`901d126`、`afc371d`、`d07ea88`、`1a0bcab`、`4829265`、`1ab6756` 或任何旧提交；禁止删除/改写冻结提交、冻结记录、评审证据（`12/15/20/21/22/23/24`）、他人未跟踪文件。`1ab6756` 仅作 brief 基线锚点，不作回滚目标。
- **证据位置**：`tests/governance/evidence/g0.10/`（现有 `00/10/12/15/20/21`）；执行证据拟为 `30-execution.md`、`31-intermediate-bil020.txt`、`40-evidence-review.md`（命名与落盘授权见 Q-002）。

## 7. Open Questions

| ID | 问题 | 影响 | 是否阻塞计划 | 所需输入 |
| --- | --- | --- | --- | --- |
| Q-001 | 第三轮独立评审者与执行者身份（均须非计划作者） | 决定能否进入评审/执行 | 否（阻塞执行，不阻塞本草案评审） | 演练协调者指定 |
| Q-002 | 执行证据 `30/31/40` 的落盘授权与命名（F-002 要求保存中间态原始输出；brief Write Scope 仅 3 文件） | 证据持久化方式 | 否（未授权时原始输出随会话并引用） | 演练协调者授权 |
| Q-003 | manifest `doc_id` 命名 `GOV-CHECK-CATALOG` 是否沿用仓库约定 | 仅命名 | 否 | 复核者确认，或按既有 `GOV-*` 前缀自定 |

## 8. 状态与分层声明

- **status: PROPOSED**（R2 修订后仍为 PROPOSED；非 READY——READY 只能由非作者 `task-plan-review` 给出，作者不得自我批准）。
- 修订依据：R2 处理 `21-plan-review-round2-codex.md` 的 F-001…F-006；R3 处理 `22-plan-review-round3-codex.md` 的 R3-001…R3-004；R4 处理 `23-plan-review-round4-codex.md` 的 R4-001…R4-003；**R5 处理 `24-plan-review-round5-codex.md` 的 R5-001**（逐项见 `12-plan-revision.md` §R5）。截至 R5 修订，上述开放 Finding 均已处理，未新增未处理项。
- 分层：本文件仅为设计/计划层。基线三脚本与 52 测试 PASS 只说明基线健康，**不构成**实施后验收证据；实施后须按 T-004 重跑，结构与语义分开报告。
- 副作用：`github_issues_created: false`、`branches_created: false`、`remote_writes: false`、`git add/commit/push: 未执行`。本 agent 本轮写入：本文件（修订）与 `12-plan-revision.md`（新增）；不含他人并行产物。

## 9. loaded_context

| 文件/技能 | 读取方式 | 体量/摘要 |
| --- | --- | --- |
| `AGENTS.md` | read 工具（R1） | 5104 bytes / 98 行 |
| `docs/AGENTS.md` | 宿主附加指令注入（R1，未用 read 工具读正文） | 1137 bytes |
| `docs/governance/baseline-inventory.md` | read 工具（R1） | 4260 bytes / 104 行（含 §7 冻结 Write Scope） |
| `.agents/skills/task-breakdown/SKILL.md` | **skill 工具**（R1，名称 `task-breakdown`，非 fallback） | 13738 bytes；SHA-256 `24fbbee5b853ad0f3cf17c31aab3d0ca627d566b155801d206bad19f02d794c6` |
| `tests/governance/evidence/g0.10/00-task-brief.md` | read 工具（R1） | 2385 bytes / 58 行 |
| `tests/governance/evidence/g0.10/15-plan-freeze.md` | read 工具（R2 初读；R5 复核记录结构） | R4 版 2975 bytes / 40 行，含 R2–R4 冻结段；**R5 段待协调者写入 `plan_sha256_final` 与 `r5_freeze_commit`**（当前 grep 计数 0） |
| `tests/governance/evidence/g0.10/21-plan-review-round2-codex.md` | read 工具（R2） | 6429 bytes / 27 行；CHANGES_REQUIRED，P1×4 + P2×2 |
| `tests/governance/evidence/g0.10/22-plan-review-round3-codex.md` | read 工具（R3） | 6299 bytes / 35 行；CHANGES_REQUIRED，P1×3 + P2×1 |
| `tests/governance/evidence/g0.10/23-plan-review-round4-codex.md` | read 工具（R4） | 5081 bytes / 26 行；CHANGES_REQUIRED，P1×3（P0/P2/P3 为 0） |
| `tests/governance/evidence/g0.10/24-plan-review-round5-codex.md` | read 工具（R5） | 3765 bytes / 21 行；CHANGES_REQUIRED，P1×1（R5-001） |
| `tests/governance/evidence/g0.10/10-task-map.md` | read 工具（历史修订前全文；R5 修订前经 `git show 901d126:` 复核） | R4 版 168 行（R5 修订前）；自身哈希不在计划内写死 |
| `scripts/governance/lib.mjs`（第 438–499 行） | read 工具（R3，退出码实现锚点） | `runCli` 契约 0/1/2；violations→1 在 :482 |
| 检查脚本、`docs/i18n/manifest.yaml`、`docs/governance/skills.md`、evidence `README.md` | grep/read 只读采集（R1） | 用于实测 38 个检查码、manifest 10 pair、Section ID 约定 |
| `.agents/skills/task-breakdown/references/task-map-template.md` | **未读取**（SKILL.md §6 契约足够） | — |

实测命令与退出码（只读执行）：

| 命令 | exit | 输出摘录 |
| --- | --- | --- |
| `git rev-parse --abbrev-ref HEAD` | 0 | `feat/stage0-governance-pilot`（R1、R2 一致） |
| `git rev-parse HEAD`（R2 冻结时） | 0 | `1a0bcabfb292a9cfc3da07b0d1e219abdbcd50e6` |
| `git rev-parse HEAD`（R3 修订时） | 0 | `d07ea88cbd67943dcf5447a8acb83b20731d9724`（R2 冻结提交） |
| `git rev-parse HEAD`（R4 修订时） | 0 | `afc371d68e1a3b32c008bd65d96f8a401be60e0a`（R3 冻结提交） |
| `git rev-parse HEAD`（R5 修订时） | 0 | `901d1264a52de7a501ea0a52471830bdcae4a8b9`（R4 冻结提交） |
| `git show afc371d:…/10-task-map.md \| shasum -a 256`（历史记录，非开工校验） | 0 | 159 行；`445ca50f…`（R3 冻结内容，当时与工作树一致） |
| `git show 901d126:…/10-task-map.md \| shasum -a 256`（历史记录，非开工校验） | 0 | 168 行；`7240b5189ebdf7222f78f29ed88e9b9b9bfd6c7c990e081ce66544d96ff305f6`（R4 冻结内容） |
| `grep -c 'plan_sha256_final' tests/governance/evidence/g0.10/15-plan-freeze.md`（R5 修订时） | 1 | 输出 `0`（无匹配）——R5 段待协调者写入；写入后开工校验 (c)(d) 才有可解析字段 |
| `git merge-base --is-ancestor d07ea88 afc371d` | 0 | 空（R2 冻结是 R3 冻结的祖先） |
| `git status --porcelain -uall`（R4） | 0 | `23-plan-review-*`、`host/`、4 个 `negative/` 文件未跟踪；tracked 无改动 |
| `git status --porcelain -uall`（R3） | 0 | 4 个 `negative/` 文件 + `22-plan-review-*` 未跟踪；tracked 无改动 |
| `git show d07ea88:…/10-task-map.md`（历史记录，非开工校验） | 0 | 146 行；内容哈希 `0d57cdc6…` |
| `grep -n 'process.exitCode' scripts/governance/check-*.mjs`；`grep -n 'violations.length' scripts/governance/lib.mjs` | 0 | 脚本入口 `:247/:384/:273`；退出码 `lib.mjs:482` |
| `git merge-base --is-ancestor 1ab6756 HEAD` | 0 | 空（base 是祖先） |
| `git merge-base --is-ancestor 4829265 1a0bcab` | 0 | 空（R1 捕获是冻结 HEAD 祖先） |
| `git status --porcelain`（R2） | 0 | 仅 `21-plan-review-round2-codex.md/.json`、`negative/` 未跟踪；tracked 无改动 |
| `shasum -a 256 10-task-map.md`（R1 冻结版；历史记录，非开工校验） | 0 | `c6c91a8…` |
| `git log --oneline -5`（R2） | 0 | `1a0bcab docs(governance): freeze G0.10 task map for independent review` 等 |
| `git ls-files docs/governance docs/i18n .agents/skills` | 0 | 25 个文件；无 `check-catalog*.md` |
| 三脚本 + `node --test`（R1 基线健康） | 0 | 3× `PASS (0 violations)`；`tests 52 / pass 52 / fail 0` |

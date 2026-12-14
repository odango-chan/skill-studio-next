# G0.10 计划修订记录（R2 / R3 / R4 / R5）

- 计划作者：DSH 子代理 `drill-planner`（作者所有权不变）
- 修订对象：`tests/governance/evidence/g0.10/10-task-map.md`
- 修订依据：`21-plan-review-round2-codex.md`（CHANGES_REQUIRED：P1×4、P2×2）
- 修订时点：2026-12-13T22:21:21+08:00（Asia/Shanghai）；执行基线 = 冻结 HEAD `1a0bcabfb292a9cfc3da07b0d1e219abdbcd50e6`
- 冻结版（R1）哈希：`c6c91a80b70baa69cc51350dae81bda04b879ed565e94c7210f9e304d7150fb4`
- **修订后（R2）哈希：`0d57cdc65662b02090e3a3f62ccc24ce62a871d63c8279ffdb33d624868a32d5`**（已由 `d07ea88` 冻结，第三轮评审已读取）
- 本轮修订由作者按评审意见完成；作者未自评、未 APPROVE、未执行交付物。

## Finding 处理清单

| ID | 变更摘要 | 新位置（章节/行） | 结论 |
| --- | --- | --- | --- |
| F-001（P1） | 执行基线改为冻结 HEAD `1a0bcab`（R1 捕获 `4829265` 降为历史记录）；回滚锚点改为"执行前实际 HEAD"，仅撤销演练产物（未提交：删两新文件 + `git restore manifest`；已提交：`git revert <drill-commit>`）；明文禁止 `reset/reset --hard` 到旧提交、禁止删除/改写冻结提交、评审证据与他人未跟踪文件；`1ab6756` 仅作 brief 锚点 | §2 第 17–18 行；§6 第 100 行（回滚点） | 已处理 |
| F-002（P1） | 新增 CP-1 中间态检查点：责任=执行者（非作者），时点=T-002 完成后/T-003 开始前，命令 `node scripts/governance/check-bilingual.mjs`，预期非零 exit 且含 BIL-020，原始 stdout+exit code+HEAD+时间存入 `31-intermediate-bil020.txt` 并会话交接；T-004 A14 引用该产物并声明该中间态在 T-003 后不可从最终树复现、不得重跑替代；Q-002 同步扩为证据落盘授权 | §3 T-004 A14 第 69 行；§6 CP-1 第 96 行；§7 Q-002 第 108 行 | 已处理 |
| F-003（P1） | 增加逐码人工核对：38 行表（code/触发条件/源码 file:line/catalog 描述/结论），行号取自 `grep -nE`；明确语义复核者为非作者且非执行者、范围（码表/退出码/report-only）与结论记录；T-004 A15 要求引用语义结论，结构与语义分开报告，结构 PASS 不替代语义 PASS | §3 T-001 A1b 第 28 行、T-001 验证第 33 行；T-002 A6 第 40 行；T-004 A15 第 70 行；§8 分层第 115 行 | 已处理 |
| F-004（P1） | 放弃"git status 仅 3 文件"绝对断言，改为前后快照差异法：执行前保存 `git status --porcelain -uall`（含既有 20/21 评审文件与 `negative/`），执行后 `diff` 仅允许三交付文件变化；其他文件不得清理/stash/移动/纳入提交；§2 与 §5 记录既有未跟踪基线 | §2 第 19 行；§5 第 91 行；§3 T-004 A13 第 68 行 | 已处理 |
| F-005（P2） | DAG 显式列出 4 条声明边（T-001→T-002、T-001→T-003、T-002→T-003、T-003→T-004）；另报传递约简链 3 条并声明省略的传递边 T-001→T-003，两类边数分别报告；拓扑序与无环结论不变 | §4 第 82–83 行 | 已处理 |
| F-006（P2） | manifest 验证改为内容差异法：执行前 `git show HEAD:docs/i18n/manifest.yaml` 基线 vs 最终文件，`diff -u` 仅单一新增 hunk（恰为指定 pair、无删除行）、pair 数 10→11、顶层字段对比为空；补充暂存状态说明（已 `git add` 时改用 `git diff HEAD --`，记录命令与暂存状态）；删除仅靠 `--numstat` 的旧判据 | §3 T-003 A7 第 51 行、A8 第 52 行、verification 第 55–59 行（暂存说明第 59 行） | 已处理 |

## 修订前后一致性核对

- 覆盖：父 Goal 的 G1–G4 映射与 A1–A15 验收链保持完整；新增 A1b/A15 语义证据与 A14 中间态证据，无条目无覆盖。
- 冲突：4 任务 6 对 Write Scope 仍无交集（conflicts: 0）；目标三文件未与已知在途路径重叠。
- 未扩张范围：Write Scope 仍为 brief 冻结的 3 个交付文件；未新增脚本/检查码/工作流；未修改 Skills、测试、CI。
- 未处理项：无新增未处理 Finding；Q-001～Q-003 均为非阻塞开放问题。

## 状态与副作用声明

- **status: PROPOSED**（R2）；作者不自我评审、不宣称 READY；READY 只能由非作者第三轮评审给出。
- 本轮写入：`10-task-map.md`（修订）与本 `12-plan-revision.md`（新增）。
- 未执行：交付物实施、`git add`/`commit`/`push`、任何远端写；`git diff --stat` 显示仅 `10-task-map.md` 变更（1 file changed）。
- 第三轮评审前置（R2 当时已满足）：由协调者提交 R2 修订并记录冻结哈希 `0d57cdc…`（即 `d07ea88`）。

## R3 修订（2026-12-13T22:26:16+08:00）

- 修订依据：`22-plan-review-round3-codex.md`（CHANGES_REQUIRED：P1×3 + P2×1，R3-001…R3-004）
- 本轮评审基线（冻结）：`d07ea88cbd67943dcf5447a8acb83b20731d9724`（R2 冻结提交；父提交 `1a0bcab`；计划文本 146 行）
- **修订后（R3）哈希：`445ca50f700413f39bb86cd8f88cd9c872c5d21cd64158499163bf2732e8085b`**（未冻结；第四轮评审前须由协调者提交并记录新冻结哈希）
- 执行基线口径：计划内执行基线 = 执行开始时捕获的 `EXEC_BASE_SHA`（不写死；须通过 `d07ea88` 与 `1ab6756` 两条 ancestor 校验）

| ID | 变更摘要 | 新位置（章节/行） | 结论 |
| --- | --- | --- | --- |
| R3-001（P1） | 移除 A7 写死的 `HEAD=1a0bcab`：§2 增"本轮评审基线 `d07ea88`"与"计划内执行基线 `EXEC_BASE_SHA`（执行开始时捕获，须含 `d07ea88` 与 `1ab6756`）"；A7、T-003 验证、§6 CP-0 与回滚点统一改用 `EXEC_BASE_SHA`；回滚仍只撤销演练产物并禁止 reset 到旧提交 | §2 L17–18；A7 L53；T-003 验证 L58；§6 CP-0 L103、回滚点 L108 | 已处理 |
| R3-002（P1） | 新增 A1c 退出码实现核对表（script/入口/退出路径 file:line/语义/catalog 描述/结论），锚点：`lib.mjs:482`（violations>0→1）、`:447–448`/`:460–461`/`:468–469`/`:478–479`（→2）、`:451–452`（--help→0）、三脚本入口 `:247/:384/:273`；增退出码证据采集命令；A6 复核范围含 A1c，A15 引用该表；明确由非作者、非执行者执行且与结构分报 | A1c L29；验证 L35；A6 L42；A15 L77 | 已处理 |
| R3-003（P1） | A13 升级为"状态 + 内容摘要"双证据：执行前导出既有未跟踪/已修改清单并逐文件 sha256，执行后重算并 diff（清单与摘要均须空差异），状态比较仅允许三交付文件变化；明文禁止覆盖/清理/stash/提交这些文件，`/tmp` 快照须纳入执行证据；§2/§5/CP-3 同步 | A13 L71–75；§2 L19；§5 L98；CP-3 L106 | 已处理 |
| R3-004（P2） | pair 计数改为两条显式指定输入的命令：基线 `git show "$EXEC_BASE_SHA:docs/i18n/manifest.yaml" \| grep -c '  - doc_id:'` → 10、exit 0；最终 `grep -c '  - doc_id:' docs/i18n/manifest.yaml` → 11、exit 0（当前实测基线=10、实现前=10） | T-003 验证 L59 | 已处理 |

### R3 修订核对

- 无写死 SHA：计划文本已无 `HEAD:docs/i18n` 写法（`grep` exit 1、无匹配）；执行基线统一为 `EXEC_BASE_SHA`。
- 事实锚点实测（只读）：`git merge-base --is-ancestor 1ab6756 d07ea88` 与 `1a0bcab→d07ea88` 均 exit 0；基线 pair 计数命令输出 `10`、exit 0；当前 manifest 计数 `10`、exit 0（实现后应为 11）。
- R3-003 清单命令已在当前工作树试运行（exit 0），正确列出既有未跟踪/已修改文件；未写入受保护文件。
- 未回退项：F-002（CP-1 中间态）、F-005（4 条声明边）、F-006（内容差异法）保持；A1–A15 覆盖未缩减。
- 未处理项：无新增未处理 R3 Finding；Q-001～Q-003 仍为非阻塞。

## 状态与副作用声明（R3）

- **status: PROPOSED**（R3）；作者未自评、未 APPROVE、未宣称 READY；READY 只能由非作者第四轮评审给出。
- 本轮写入：`10-task-map.md`（修订）与本 `12-plan-revision.md`（追加 R3 小节）。
- 未执行：交付物实施、`git add`/`commit`/`push`、任何远端写；`git diff --stat` 仅显示上述两个文件变更。
- 第四轮评审前置（R3 当时已满足）：由协调者提交 R3 修订并记录冻结哈希 `445ca50f…`（即 `afc371d`）。

## R4 修订（2026-12-13T22:31:35+08:00）

- 修订依据：`23-plan-review-round4-codex.md`（CHANGES_REQUIRED：P1×3，R4-001…R4-003；P0/P2/P3 为 0）
- 本轮评审基线（冻结）：`afc371d68e1a3b32c008bd65d96f8a401be60e0a`（R3 冻结提交；159 行计划；内容哈希 `445ca50f…`）
- **修订后（R4）哈希：`7240b5189ebdf7222f78f29ed88e9b9b9bfd6c7c990e081ce66544d96ff305f6`**（未冻结；第五轮评审前须由协调者提交并记录新冻结哈希）
- 执行基线口径：`EXEC_BASE_SHA`（执行开始时捕获，不写死），**必须包含 `afc371d`** 且该 SHA 上计划内容哈希 = `445ca50f…`

| ID | 变更摘要 | 新位置（章节/行） | 结论 |
| --- | --- | --- | --- |
| R4-001（P1） | §2 新增"本轮评审基线=`afc371d`"；执行基线 `EXEC_BASE_SHA` 增加 ①`git merge-base --is-ancestor afc371d "$EXEC_BASE_SHA"` exit 0（仅 `d07ea88` 不足）②`1ab6756` ancestor ③计划内容哈希 `445ca50f…`（`git show <sha>:…/10-task-map.md \| shasum -a 256`）④分支校验，任一失败即 BLOCKED；A7、CP-0、回滚点统一引用四条校验，回滚禁止 reset 到 `afc371d` 等旧提交 | §2 L17–18；A7 L53；CP-0 L107；回滚点 L112 | 已处理 |
| R4-002（P1） | 退出码语义统一为 **0/1/2 三值**：A2 由"非 0=违规"改为 0=通过、1=检查违规、2=用法/IO/内部错误（对齐 `lib.mjs:440` 契约与 `runCli` 实现），禁止"非 0=违规"；A1c 语义列固定三值并保留错误路径 :447–448/:460–461/:468–469/:478–479；A5/A6 要求中英与独立语义表均按三值核对；CP-1/A14 中间态预期改为 **exit 1**（不再写"非 0"） | A1c L29；A2 L30；A5/A6 L42；CP-1 L108；A14 L80 | 已处理 |
| R4-003（P1） | A13 清单改为**三类来源分别枚举**并记录命令与 exit code：(a) `git diff --name-only`（未暂存）(b) `git diff --cached --name-only`（已暂存）(c) `git status --porcelain -uall` 的未跟踪；逐文件 sha256 采集要求记录退出码，失败/不可读写入 `UNPROVABLE`；删除(D)/重命名(R)按 `git status`/`git diff --name-status "$EXEC_BASE_SHA"` 判定并**停止报告**；前后清单与摘要 diff 必须为空；禁止覆盖/清理/stash/提交 | A13 L71–79；§2 L19；§5 L102 | 已处理 |

### R4 修订核对

- 基线实测（只读）：HEAD `afc371d` exit 0；`git show afc371d:tests/governance/evidence/g0.10/10-task-map.md | shasum -a 256` = `445ca50f…` exit 0，与工作树一致；`git merge-base --is-ancestor d07ea88 afc371d` exit 0；159 行。
- 三值语义与源码一致：`lib.mjs:440` 注释"0 pass, 1 violations, 2 usage/IO"，`:482` violations>0→1；A2/A1c/A5/A6 已统一，CP-1/A14 改为 exit 1，全文不再出现"非 0=违规"表述（仅保留禁止性说明）。
- A13 三类来源命令已在当前工作树试运行：三类命令 exit 0，合并清单 8 个既有文件（排除三个交付路径后），摘要采集 8/8 成功、0 个 `UNPROVABLE`（`grep -c` 因 0 匹配返回 1，属预期）。
- 未回退项：R3-004（pair 计数显式输入）、F-002（CP-1）、F-005（4 条声明边）、F-006（内容差异法）保持；A1–A15 覆盖未缩减。
- 未处理项：无新增未处理 R4 Finding；Q-001～Q-003 仍为非阻塞。

## 状态与副作用声明（R4）

- **status: PROPOSED**（R4）；作者未自评、未 APPROVE、未宣称 READY；READY 只能由非作者第五轮评审给出。
- 本轮写入：`10-task-map.md`（修订）与本 `12-plan-revision.md`（追加 R4 小节）。
- 未执行：交付物实施、`git add`/`commit`/`push`、任何远端写；`git diff --stat` 仅显示上述两个文件变更。
- 第五轮评审前置（R4 当时已满足）：协调者提交 R4 修订并记录冻结哈希 `7240b518…`（即 `901d126`）。

## R5 修订（2026-12-13T22:36:12+08:00）

- 修订依据：`24-plan-review-round5-codex.md`（CHANGES_REQUIRED：R5-001，P1×1；其余 0）
- 修订时 HEAD（R4 冻结）：`901d1264a52de7a501ea0a52471830bdcae4a8b9`（168 行计划）
- **修订后（R5）哈希：`161ee967b87354fb8a0e95acd39d6f40381a97a34e0fc047dc4c82e1f3ce3e3f`**（未冻结；第六轮评审前须由协调者提交并记录新冻结哈希）
- 自引用处理：计划**不再写死自身内容哈希**，最终受评计划的哈希与冻结提交改由**非作者**协调者写入 `15-plan-freeze.md` 的 R5 段（`plan_sha256_final`、`r5_freeze_commit`），执行时从执行基线读取并校验。

| ID | 变更摘要 | 新位置（章节/行） | 结论 |
| --- | --- | --- | --- |
| R5-001（P1） | §2 改为"本轮受评冻结计划（R5 口径）"：删除 `445ca50f…`/`7240b518…` 硬编码及"包含 `afc371d` 且哈希为 R3"的表述，改引用冻结记录 R5 段的 `plan_sha256_final` 与 `r5_freeze_commit`；`EXEC_BASE_SHA` 开工校验改为五条 (a)–(e)（<r5_freeze_commit> 祖先、`1ab6756` 祖先、冻结记录可读且可解析两字段、基线计划哈希＝冻结记录哈希、分支正确），任一失败即 BLOCKED_EXTERNAL_INPUT；A7、CP-0、回滚点统一同一口径；§9 历史哈希行标注"历史记录，非开工校验" | §2 L17–18；A7 L53；CP-0 L107；回滚点 L112；§8 L126；§9 L158–160 | 已处理 |

### R5 修订核对

- 计划内已无作为**校验条件**的自身哈希：`grep -n '445ca50f\|7240b518'` 仅命中 §9 两条明确标注"历史记录，非开工校验"的证据行（L158–159），不参与开工判定。
- 五条开工校验与评审接受条件逐条对应；`r5_freeze_commit`/`plan_sha256_final` 只从冻结记录读取（(c)(d)），避免自引用，且 (d) 等价于"执行基线包含最终受评冻结计划"。
- 当前 `15-plan-freeze.md` 尚无 R5 字段（`grep -c 'plan_sha256_final'` = 0、exit 1）→ 现在执行会在 (c) 处 BLOCKED，**属预期**；须由协调者（非作者）写入 R5 段后方可执行。
- 未回退项：R3-004（pair 计数）、R4-002（三值退出码）、R4-003（三类来源摘要）等既有解决项保持；A1–A15 覆盖未缩减。
- 未处理项：无新增未处理 R5 Finding；Q-001～Q-003 仍为非阻塞。

## 状态与副作用声明（R5）

- **status: PROPOSED**（R5）；作者未自评、未 APPROVE、未宣称 READY；READY 只能由非作者第六轮评审给出。
- 本轮写入：`10-task-map.md`（修订）与本 `12-plan-revision.md`（追加 R5 小节）。
- 未执行：交付物实施、`git add`/`commit`/`push`、任何远端写；`git diff --stat` 仅显示上述两个文件变更。
- 第六轮评审前置：协调者提交 R5 修订，并在 `15-plan-freeze.md` 写入 R5 段（`plan_sha256_final` = R5 冻结哈希、`r5_freeze_commit` = R5 冻结提交）；否则评审者无法从 HEAD 读取 R5 文本，执行侧开工校验 (c) 也会按设计 BLOCKED。

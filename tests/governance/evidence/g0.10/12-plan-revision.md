# G0.10 计划修订记录（R2 / R3）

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
- 第四轮评审前置：由协调者提交本轮修订并记录新冻结哈希 `445ca50f…`，否则评审者无法从 HEAD 读取 R3 文本。

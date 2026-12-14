# `40508c0` 文件计数更正（P3-09 复核整改，证据层）

- 复核结论（PR #4 comment 7675433287, P3-09）：“仅改 3 个计划文件”不准确；执行提交
  `40508c017389b1bf3b6e5458a5c956702a90a088` 实际含 **23** 个文件（3 交付物 + 20 证据）。
- 本文件只做证据层可复算计数的记录与表述更正；`docs/**` 的同步措辞由协调者修改，不在本文件范围。

## 1. 真实计数（可复算）

$ git diff-tree --no-commit-id --name-status -r 40508c0 | wc -l
23
$ git diff-tree --stat 40508c0 | tail -1
 23 files changed, 1795 insertions(+)
$ git diff-tree --no-commit-id --name-only -r 40508c0 | grep -c '^tests/governance/evidence/'
20
$ git diff-tree --no-commit-id --name-only -r 40508c0 | grep -vc '^tests/governance/evidence/'
3

即：`40508c0` = **23** 个文件 = 3 个计划交付路径 + 20 个 `tests/governance/evidence/` 证据文件。

3 个交付路径（非证据路径）：
- `docs/governance/check-catalog.md`（新增，135 行）
- `docs/governance/check-catalog.en.md`（新增，135 行）
- `docs/i18n/manifest.yaml`（修改，+5 行：登记 GOV-CHECK-CATALOG 一对）

复算命令：
$ git diff-tree --no-commit-id --name-status -r 40508c0

## 2. 20 个证据文件的来源细分（比“20 个既有未跟踪”更精确）

- 16 个在执行前已存在、未跟踪（见 `31-execution-a13-pre.txt` 的 `--- (c) untracked (git status --porcelain -uall)` 清单）：
  g0.10/30-execution-cp0.txt、g0.10/31-execution-a13-pre.txt、
  host/codex-skill-loading.json、host/dsh-skill-loading.json、
  negative/t02-t05-task-breakdown.md、negative/t06-t07-t18-design-review.md、
  negative/t08-t20-plan-review.md、negative/t09-t10-t15-t16-t17-skeletons-auth.md、
  negative/t16-remote-state-after.txt、
  v1-v2/v1-file-inventory.txt、v1-v2/v2-agent-entry.json、v1-v2/v2-bilingual.json、
  v1-v2/v2-exit-codes.txt、v1-v2/v2-node-test.log、v1-v2/v2-skill-structure.json、
  v1-v2/v3-t11-t14-bilingual.md
- 4 个在本次执行过程中产生（执行前清单中不存在）：
  g0.10/31-intermediate-bil020.txt、g0.10/32-execution-a13-compare.txt、
  g0.10/32-execution-a13-post.txt、g0.10/32-execution-final.txt
- 合计 16 + 4 = 20；20 + 3 交付 = 23。

因此更准确的表述是：“3 个计划交付物被修改；20 个证据文件一并提交（其中 16 个执行前已存在且未跟踪，
4 个本次执行产生），合计 23 个文件。” 把 20 个全部称为“既有未跟踪证据”会高估 4 个。

## 3. 审计时“仅改 3 个计划文件”表述的位置（证据层之外的同步项）

- 审计开始时，`tests/governance/evidence/` 内 grep `仅改 3 个计划文件` / `3 planned files` **无匹配**
  （命令：`grep -rn "仅改 3 个计划文件\|only the 3 planned files\|3 planned files\|3 个计划文件" tests/governance/evidence/`，exit=1）。
- 不准确表述位于 docs 侧（审计时观察到的位置）：
  - `docs/governance/verification.md` §6 表格“隔离执行”行（审计时 L88）：`仅改 3 个计划文件`。
  - `docs/governance/verification.en.md` 同表同段（审计时 L88）：`only the 3 planned files changed`。
  - 本文件落盘时这两处已由协调者改写为可复算表述（见 docs 侧本次整改 diff），故本节只作记录与交叉核对。
- 证据层内相近但不矛盾的表述：
  - `g0.10/40-evidence-review-round1-codex.md` 已写“`git show --stat 40508c0` … 23 个文件”；
  - `g0.10/10-task-map.md` 中“仅 3 个交付文件差异”“三个交付路径”指的是 A13 的 pre/post
    工作树状态比较只允许 3 个交付文件变化（执行产物已列入 excluded_execution_artifacts），
    不是“提交只含 3 个文件”。引用时须带该上下文，避免再次被读成 P3-09 的原始错误表述。

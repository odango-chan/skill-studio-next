# G0.10 运行记录 provenance 说明（P3-05 复核整改）

- 目的：说明 `32-execution-final.txt`、`32-execution-tests-full.log`、`34-*-trace.txt` 等运行记录
  各自捕获的时点 / 约定父提交，解释测试 duration 为何不同，并明确**哪些不是整改 HEAD `034fbe2` 的运行结果**。
- 原则：只补说明，不改写任何日志内容；日志仍是当时真实输出。
- 本文时间均为 UTC；`+08` 为提交时间原始时区。

## 1. 提交时间线（重建自 git，非编造）

| 提交 | 提交时间 | 说明 |
| --- | --- | --- |
| `30a94ad6fed918b65ab6101963450ddfb72566eb` | 2026-12-13T22:39:22+08:00（14:39:22Z） | G0.10 执行基线 HEAD（`EXEC_BASE_SHA`），计划第 6 轮评审提交 |
| `40508c017389b1bf3b6e5458a5c956702a90a088` | 2026-12-13T22:40:20+08:00（14:40:20Z） | 执行提交（23 个文件：3 交付 + 20 证据） |
| `48c672f5d644d82d4a0ba7b650ba3d59e303289e` | 2026-12-13T22:42:57+08:00（14:42:57Z） | 证据复核第 1 轮整改提交（含 `32-execution-tests-full.log`、`33-*`、`40-round1-*`） |
| `034fbe28cd36ff65e7e59fec129a576a56c9cc26` | 2026-12-13T22:44:50+08:00（14:44:50Z） | 证据复核第 2 轮整改提交（本轮“整改 HEAD”；含 `34-*` 与 catalog/日志注记小改） |

复算命令：
$ git log -1 --format='%cI %H %s' 30a94ad 40508c0 48c672f 034fbe2

## 2. 各文件的捕获时点 / 约定 HEAD

### 2.1 `32-execution-final.txt`
- 文件自记：`exec_base_sha: 30a94ad6…`、`captured_at_utc: 2026-12-13T14:39:56Z`。
- 捕获时工作树 HEAD = 执行基线 `30a94ad`（捕获早于执行提交 `40508c0` 的 14:40:20Z），
  内容为 T-004 / CP-2 / CP-3 的验收输出。
- 其中 `node --test tests/governance/*.test.mjs` 的 `duration_ms = 2929.18125`，exit=0。
- 结论：**不是整改 HEAD `034fbe2` 的运行结果**，也不是执行提交 `40508c0` 上的运行；它是执行基线 `30a94ad` 上的运行。

### 2.2 `32-execution-tests-full.log`
- 原始 `node --test tests/governance/*.test.mjs` 输出，`duration_ms = 2582.897208`，
  `tests 52 / pass 52 / fail 0`；原文件无命令头/HEAD/退出码。
- 文件当前开头的 3 行 `# NOTE: this log is superseded…` 是**后期**在 `034fbe2` 中补的注记，不是原始捕获内容；
  原始内容见 `48c672f:tests/governance/evidence/g0.10/32-execution-tests-full.log`。
- 捕获时点证据：`33-remediation-verification.txt` 自记 `head: 40508c0…`、`captured_at_utc: 2026-12-13T14:42:51Z`，
  并在该文件内 `grep` 本日志的 tests/pass/fail 行；该整改验证发生在 `40508c0` 提交（14:40:20Z）之后、
  `48c672f` 提交（14:42:57Z）之前。
- 退出码：由同一次整改验证的结论（`node --test` exit 0）推定；本日志自身不记录退出码。
- 结论：**不是整改 HEAD `034fbe2` 的运行结果**；捕获时 HEAD = `40508c0`（原始文件在 `48c672f` 才入库）。

### 2.3 `34-checks-run-trace.txt` / `34-tests-run-trace.txt`
- 文件自记：
  - `34-checks-run-trace.txt`：`captured_at_utc: 2026-12-13T14:44:50Z`、`workspace_head: 48c672f5…`。
  - `34-tests-run-trace.txt`：`captured_at_utc: 2026-12-13T14:44:39Z`、`workspace_head: 48c672f5…`，
    `duration_ms = 2944.920875`、`exit_code: 0`。
- 即：两份 trace 绑定的是 `034fbe2` 的**父提交** `48c672f`。它们作为 `034fbe2` 的改动入库，
  因此必然在 `034fbe2` 提交前写入；`34-tests-run-trace` 的捕获时间为 14:44:39Z，明确早于
  `034fbe2` 的 14:44:50Z；`34-checks-run-trace` 的捕获时间 14:44:50Z 与提交时间同一秒，
  秒级时间戳不足以判定先后，但该文件在 `034fbe2` 中入库，故同样是提交前写入。
  两份 trace 都**不是**在 `034fbe2` 提交树上的运行结果。
- 不能确定的点：`034fbe2` 相对 `48c672f` 还有工作树中的小改（catalog 两语言各 1 行、日志注记 3 行）；
  这些未提交改动在 34 trace 捕获时是否已在工作树内，证据无法判定 → `UNKNOWN`，不得声称 trace 完全等价于
  `48c672f` 或 `034fbe2` 任一提交树。
- 复算命令：
  $ git show --stat --oneline 48c672f
  $ git show --stat --oneline 034fbe2
  $ git log -1 --format='%cI' 48c672f 034fbe2

## 3. 为什么 duration 不同（2929.18ms vs 2582.90ms vs 2944.92ms）

- 三者是**三次不同运行**（不同时点、不同 HEAD 基线）：`32-execution-final`（30a94ad）、
  `32-execution-tests-full`（40508c0 阶段）、`34-tests-run-trace`（48c672f 工作树）。
- `node --test` 的 `duration_ms` 是墙钟时间，受机器负载、并发进程与文件系统缓存影响，天然会有数百毫秒级波动；
  差异不表示测试内容或结论不同：三次记录均为 `tests 52 / pass 52 / fail 0`、`exit 0`。
- 因此不能把 `duration_ms` 当作运行同一性或内容一致性的判据；运行同一性应看命令、HEAD、测试计数与退出码。

## 4. 明确限定（不得过度引用）

- 上述记录中**没有**一份是在整改 HEAD `034fbe2` 本身上捕获的运行；最接近的是 `34-*-trace.txt`
  （工作树 HEAD = `48c672f`，恰在 `034fbe2` 提交前捕获）。
- `32-execution-final.txt` 与 `32-execution-tests-full.log` 都不是整改后复验；引用它们时须同时注明捕获 HEAD。
- 本说明不改变任何日志/证据文件的既有内容与哈希（除本文件自身）。

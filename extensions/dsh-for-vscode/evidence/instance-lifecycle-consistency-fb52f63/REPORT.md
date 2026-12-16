# Issue #11 Instance Lifecycle Consistency Closure — 交付报告

## A. 工程交付

- Repository: `odango-chan/skill-studio-next`
- Branch: `feat/fd-c-01-dsh-vscode`（只在原分支追加提交）
- PR: [#9](https://github.com/odango-chan/skill-studio-next/pull/9)，保持 OPEN / Draft
- Base: `main` @ `10bcabb67a4caa2d7d8163e0ed8e08cc414b0711`
- 整改前 Head（已重新核对远端）: `1455a1e8ad4a38e8ae155e75a4c4ffd0277ccc6f`
- 主整改提交: `a8ce084f594b9412533529a19f8e84867131de2a`
- 当前代码 Head / CI 加固提交: `fb52f6348499ed536452231b48e0ff7c8b0e6391`（新增：Stop signal 的 per-instance Claim 等待与真实跨进程验收 barrier 加固）
- 本报告所在证据提交: 见 PR #9 最新 Head（证据提交只追加，不改代码）
- Diff（代码/测试/跨进程脚本，1455a1e..fb52f63）: 17 files changed, 2830 insertions(+), 117 deletions(-)

变更范围：

- `extensions/dsh-for-vscode/src/instance/{manager,claim,contracts,identity,launcher,registry}.ts`
- `extensions/dsh-for-vscode/src/chat/chat-view.ts`
- `extensions/dsh-for-vscode/test/unit/{instance-lifecycle-consistency,chat-view-lifecycle,claim,identity,registry,manager-stop-claim}.test.ts`
- `scripts/dsh-for-vscode/{instance-concurrency,instance-concurrency-worker}.mjs`
- `scripts/dsh-for-vscode/fixtures/{slc-child.mjs,slc-launcher.cmd}`

## B. 协调机制

### 生命周期串行化

- 新增 per-window lifecycle Claim：key 由 `windowId + globalStoragePath` 哈希生成，避免不同测试/安装目录复用全局命名 mutex 时互相误伤，同时保留同一窗口 reload 的协调能力。
- Start / Stop / Restart / Adopt / restore 走同一生命周期临界区；Start 在持有 per-window Claim 期间完成 STARTING 写入、Spawn、身份采集与 RUNNING 提交。
- 锁顺序固定为 per-window Claim → per-instance Claim；不反向获取。不同窗口仍可并行。
- Stop 先不等待 per-window Claim，而是通过 per-instance Claim 将当前窗口的 active 记录持久化为 `stopping`；Start 在 Spawn 前、Spawn 后以及 RUNNING 提交前检查该状态。之后 Stop 再取得 per-window Claim，确保“Stop 返回后旧 Start 不再 Spawn/提交”。

### Claim、嵌套、释放与 fencing

- 保留 Windows named mutex、`claim-instance.ps1`、显式 `nestedIn`、`claimHeld()` 与 abandoned mutex 恢复。
- `nestedIn` 只接受调用方明确传入且当前由本进程持有的 handle；独立任务仍走真实后端等待。
- `stopRecord()` 的 cleanup-only 分支调用 `markCleanupPendingBestEffort()` 时传入当前 `heldClaim`，修复“外层持锁、内层重新等待同一 mutex”的死锁/超时。
- 非 Windows lease 增加自动续期与 `claimHeld()` 过期检查；lease 丢失后 handle 被 fencing 掉。长操作不再假定 120 秒 lease 一定足够。

### STARTING 取消与恢复

- 新增持久状态 `stopping` 和 `stopRequestedAt/stopRequestedReason`。
- Start 持有 STARTING 记录期间，Stop 可将其改为 `stopping`；尚未 Spawn 的 Start 在最终 pre-spawn checkpoint 看到后取消，不创建 OS 子进程。
- 已 Spawn 的 Start 若看到 `stopping`，进入统一起始失败清理；未确认停止时保留 record/token/context，拒绝二次启动。
- Reload 后 STARTING/STOPPING/CLEANUP_PENDING 继续走 `recoverUnfinishedStart()` 的身份验证停止与清理；无法证明归属时保留 UNVERIFIED。

### Restart 原子性

- Restart 在同一个 per-window Claim 内完成 Stop、退出确认、元数据清理和新 Start，不在阶段之间释放。
- 并发 Restart 通过 `.dsh-restart-<window-slot>` generation 合并：同一代进入的后续 Restart 在前一个完成后只附着当前实例，不再次替换。
- 旧实例未证明退出或元数据未清理时，Restart 拒绝启动新实例。

### Dispose / Adopt 所有权交接

- `retireRecord()` 在 per-instance Claim 内重新读取 Registry，验证 `instanceId`、`owner`、`windowId`、`windowProcessId` 和当前状态；只有仍属于本 Extension Host 的那一代记录才能标记 DORMANT。
- 新 Host 已完成 Adopt 后，旧 Host 的 Dispose 不会覆盖 owner，也不会为新 Host 的实例启动 reaper。
- 既有 Reload Adopt / 恢复能力保留。

### ChatView Connect / Stop

- `DshChatView` 增加 operation epoch：Stop 立即递增 generation，旧 Connect/Reconnect 在每个 await 后检查 generation；过期 generation 不安装 adapter、不写入 hostInfo、不发送 connected 状态。
- Stop 成功仍以 `exitConfirmed` 为唯一依据；未确认时继续保留 adapter/hostInfo/record/token。

### Registry 损坏

- `InstanceRegistry.scan/read` 区分 `ok/missing/corrupt/unreadable`，损坏诊断包含文件位置、可得 instanceId 与解析/读失败原因，不记录完整文件内容。
- 损坏文件不自动删除，`save()` 拒绝覆盖损坏记录；stop/cleanup/retire 路径在关联损坏或目录读取失败时 fail closed。
- 无关窗口的损坏记录仅记录诊断，不阻断其他窗口启动；能关联到本窗口/本实例的损坏记录阻断 Start/Stop/Adopt/清理。

## C. Finding 闭环

### F1 — Start / Stop 在 STARTING 阶段的竞态

- 根因：`saveStartIntent()` 释放 Claim 后 Start 继续在临界区外 Spawn；Stop 只读取 `this.record`，因此看不到已持久化但尚未提交 RUNNING 的 STARTING 记录。
- 修改：`manager.ts` 增加 per-window Claim、`stopping` 持久信号、pre-spawn/pre-commit 检查；Stop 可从 Registry 发现并无 in-memory record 的 STARTING 目标。
- 测试：SLC-01/02/03/04/06 单元测试（真实 Claim 后端）；CONC.07/08/09 真实跨进程路径。
- 结果：PASS。

### F2 — Restart 完整协调

- 根因：`restart()` 使用 `stop() → ensureInstance()` 两段式，中间没有共同生命周期 Claim；并发 Start 可插入，多个 Restart 可反复替换。
- 修改：Restart 在同一个 per-window Claim 内串行完成 Stop/确认/清理/Start；generation 合并并发 Restart。
- 测试：SLC-05、F2：concurrent Restart calls coalesce、CONC.09（真实 Service/Launcher 清理）。
- 结果：PASS。

### F3 — ChatView Connect/Reconnect 与 Stop

- 根因：Connect 只复用单一 `connecting` Promise，没有 Stop 代次；旧异步结果可继续安装 adapter/hostInfo。
- 修改：`chat-view.ts` 增加 epoch 检查与局部 adapter 所有权，过期结果直接返回 `connection-superseded`。
- 测试：SLC-12 `chat-view-lifecycle.test.ts`。
- 结果：PASS。

### F4 — Claim 显式重入遗漏

- 根因：`stopRecord()` cleanup-only 分支外层已持有 per-instance Claim，但 `markCleanupPendingBestEffort()` 未传入 `heldClaim`，内层重新申请同一 mutex。
- 修改：显式传入 `acquired.claim`；审计其余嵌套 Claim 调用，全部使用当前 held handle。
- 测试：SLC-09（cleanup-only + 清理失败，写入 CLEANUP_PENDING，不发生超时）。
- 结果：PASS。

### F5 — 旧 Host Dispose / 新 Host Adopt

- 根因：`retireRecord()` 拿 Claim 后只检查记录是否存在，没有重新验证 ownership generation。
- 修改：Claim 内重读并验证 instanceId/owner/windowId/windowProcessId/state；不匹配时返回 false，不写 DORMANT、不启动 reaper。
- 测试：SLC-07（旧 Host 阻塞在 Claim 前，新 Host Adopt 后旧 Host 继续执行）。
- 结果：PASS。

### F6 — STOPPED Tombstone 身份 MISMATCH 判断

- 根因：`cleanupStoppedRecord()` 将 GONE 与所有 MISMATCH 等同于原进程消失。
- 修改：统一 `identityProvesProcessGone()`，仅 GONE 或 `creation-time-mismatch` 授权清理；executable/command-line mismatch 与 UNKNOWN 保留记录；stop 路径不再将 executable/command-line mismatch 标为 STALE。
- 测试：SLC-10 逐 reason 测试；另覆盖 executable mismatch + 无 listener + 认证失败仍为 UNVERIFIED。
- 结果：PASS。

### F7 — Registry 损坏记录静默当作不存在

- 根因：`list()`/`get()` 吞掉 JSON/读取错误；`save()` 可直接覆盖损坏文件；Manager 会把读取失败当作缺失并继续。
- 修改：新增 `scan()/read()` 诊断模型；损坏文件保留并可诊断；`save()` 拒绝覆盖；Manager 对关联损坏和目录读取失败 fail closed，对无关损坏不阻断其他窗口；新增 `registryCorruptions` 诊断字段。
- 测试：SLC-11（无关损坏可启动、关联损坏拒绝 Start/Stop、目录读取失败拒绝启动）；`registry.test.ts` 9 例（保留/诊断/不覆盖）。
- 结果：PASS。

本轮没有发现 F1～F7 在整改前已修复的项目；全部完成整改并新增测试。

## D. SLC 测试矩阵

| ID | 场景 | 状态 | 证据 |
|---|---|---|---|
| SLC-01 | 同一 Manager 并发 Start | **PASS** | `instance-lifecycle-consistency.test.ts` SLC-01；CONC.07 真实双 Worker |
| SLC-02 | STARTING 尚未 Spawn 时 Stop | **PASS** | SLC-02；CONC.08 真实跨进程取消，0 个 OS 子进程 |
| SLC-03 | Spawn 后、RUNNING 前 Stop | **PASS** | SLC-03；CONC.09 真实 Launcher/Service |
| SLC-04 | RUNNING 提交期间 Stop | **PASS** | SLC-04 状态序列断言；CONC.09 |
| SLC-05 | Restart 与 Start 并发 | **PASS** | SLC-05；F2 并发 Restart 合并；真实 Claim 后端 |
| SLC-06 | 多个 Stop 并发 | **PASS** | SLC-06；CONC.06 真实 Claim 后端 |
| SLC-07 | 旧 Host Dispose 与新 Host Adopt | **PASS** | SLC-07；真实 per-instance Claim |
| SLC-08 | STARTING 状态 Extension Host Reload | **PASS** | SLC-08 保留 UNVERIFIED、拒绝重复启动；C1.09 真实 DSH Reload 回归 |
| SLC-09 | cleanup-only Claim 重入 | **PASS** | SLC-09；CLEANUP_PENDING 写入且无自等待超时 |
| SLC-10 | STOPPED 各种身份不匹配 | **PASS** | `identity.test.ts` SLC-10（GONE / creation-time / executable / command-line / UNKNOWN） |
| SLC-11 | Registry 损坏记录 | **PASS** | SLC-11；`registry.test.ts` 9 例 |
| SLC-12 | ChatView Connect 与 Stop 并发 | **PASS** | `chat-view-lifecycle.test.ts` SLC-12（Connect + Reconnect 均被 generation 失效） |
| SLC-13 | Child Exit 旧回调 | **PASS** | SLC-13；旧回调不覆盖新实例 hostInfo/record |

## E. CI 与证据

本机环境：Windows 11 x64、Node `v24.18.0`、DSH 基线 `0.2.2-rc.5`（`SSN_DSH_LAUNCHER` 指向仓外 npm 安装的 pinned launcher）。Linux 复跑使用 WSL Ubuntu + Node `v22.22.1`。

| 命令 | Windows 结果 | Linux 结果 | 证据 |
|---|---|---|---|
| `pnpm run typecheck` | PASS | PASS（`pnpm check` 内） | `typecheck.log`；`check.log` |
| `pnpm run test` | **411 passed / 2 skipped (28 files)** | **411 passed / 2 skipped (28 files)** | `test.log`；`linux-test.log` |
| `pnpm run test:extension-lifecycle` | **15/15 PASS**（pinned DSH 0.2.2-rc.5） | NOT_RUN | `instance-lifecycle.json`；`instance-lifecycle.log` |
| `pnpm run test:extension-concurrency` | **9/9 PASS**（真实 `win32-mutex`、真实 `.cmd` wrapper + node Service、真实 probes/taskkill） | 6 PASS / 3 NOT_RUN（Windows-only real path） | `instance-concurrency.json`；`instance-concurrency.log`；`linux-check.log` |
| `pnpm run check` | **PASS**（exit 0；411 tests、lint、build、concurrency 9/9、smoke、theme checks） | **PASS**（exit 0；lease fallback 2/2 通过；real Windows path NOT_RUN） | `check.log`；`linux-check.log` |

GitHub Actions（当前代码 Head `fb52f63`）：

- `TypeScript Foundation (candidate)` pull_request run [49717380155](https://github.com/odango-chan/skill-studio-next/actions/runs/49717380155) — `windows-latest` **success**、`ubuntu-latest` **success**。
- `governance-check` pull_request run [49717380327](https://github.com/odango-chan/skill-studio-next/actions/runs/49717380327) — **success**。
- `governance-check` push run [49717372446](https://github.com/odango-chan/skill-studio-next/actions/runs/49717372446) — **success**。
- 前一轮代码 `a8ce084` 的 Foundation/Windows 曾因真实跨进程场景 CONC.08 等待 STOPPING 超时失败；本轮将 Stop signal 的 per-instance Claim 等待延长到生命周期边界并增加确定性 barrier/诊断后，`fb52f63` 的 windows-latest 已通过。
- 本报告 CI 回填提交只改证据/说明，不改代码；该提交本身的 CI 结果见 PR #9 最新 Head。

关键跨进程证据（`instance-concurrency.json`，`source.commit=fb52f63`，`worktree.dirty=false`）：

- CONC.07：两个真实 Worker 同时 Start，最终仅 1 个真实 OS 子进程、1 条 Registry 记录；第三个 Worker 停止 Launcher/Service 后无记录、两个 PID 均消失。
- CONC.08：真实 STARTING 后、Spawn 前跨进程 Stop；旧 Start 被取消，OS 子进程数 0。
- CONC.09：真实 Service 身份已取得、RUNNING 提交前跨进程 Stop；Launcher 与 Service 均被验证停止，Registry 无记录。

未执行 / 未验证边界（不按 PASS 计）：

- 真实 DSH GUI / 真实 VS Code 安装路径本轮 **NOT_RUN**；跨进程证据是确定性测试夹具，不能冒充真实 DSH GUI 验收。
- Linux 的真实 Start/Stop `.cmd` 路径 **NOT_RUN**（Windows-only fixture）；Linux 只验证 lease fallback 的续期/过期/长操作与全套单测。
- 既有 `RV-05` PID 回收 TOCTOU 残余风险仍按既有口径记录，本轮未引入内核句柄 / Job Object 证明。
- GitHub Actions Windows/Linux 运行结果见上方与 PR #9 最新 Head。

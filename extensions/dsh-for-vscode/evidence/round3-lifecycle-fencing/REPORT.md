# FD-C-01｜Round 3 Instance Lifecycle Fencing Remediation — 交付报告

## A. 工程交付

- Repository: `odango-chan/skill-studio-next`
- Branch: `feat/fd-c-01-dsh-vscode`（仅在原分支追加提交）
- PR: [#9](https://github.com/odango-chan/skill-studio-next/pull/9)，保持 **OPEN / Draft**
- Base (`main`): `10bcabb67a4caa2d7d8163e0ed8e08cc414b0711`
- 整改前 Head（本轮起点）: `0a7c1cc2155b1960d58a5b19181037a3ebf8e4f3`
- 代码/测试提交:
  - `60842bf5aadc837b59a513b5ec16a0e33850a644` `fix(fd-c-01): close round 3 lifecycle fencing findings`
  - `a8ded18d20ecc652faa3b3d3af3009aec02e4c38` `test(fd-c-01): accept both serialized outcomes in round 3 stop race`
  - `13489d7905b5a8e520b09ce2e6d699314e7f3e73` `style(fd-c-01): format round 3 manager changes`
- codeHead: `13489d7905b5a8e520b09ce2e6d699314e7f3e73`
- testedHead: `13489d7905b5a8e520b09ce2e6d699314e7f3e73`（本目录所有 Windows/Linux 日志均对应此提交）
- evidenceSnapshotHead: `13489d7905b5a8e520b09ce2e6d699314e7f3e73`（证据快照生成时的已知代码提交；证据目录自身所在的后续提交 SHA 不在其文件内容中自引用，在交付报告中另行给出）
- 工作区状态（验证前）: clean；验证期间只新增本证据目录，并已恢复根目录 canonical 的 `instance-lifecycle.json` / `instance-concurrency.json`，未覆盖 Round 1 / Round 2 证据

Diff Stat（`0a7c1cc..13489d7`，代码+测试+脚本；证据目录不计入）:

```text
 13 files changed, 2846 insertions(+), 468 deletions(-)
 extensions/dsh-for-vscode/src/instance/claim.ts                 |  107 +-
 extensions/dsh-for-vscode/src/instance/contracts.ts             |    8 +
 extensions/dsh-for-vscode/src/instance/launcher.ts              |   25 +-
 extensions/dsh-for-vscode/src/instance/manager.ts               | 1604 ++++++++++++++++++++++------
 extensions/dsh-for-vscode/src/instance/probes.ts                |   95 +
 extensions/dsh-for-vscode/src/instance/record-validation.ts     |   47 +-
 extensions/dsh-for-vscode/test/unit/instance-lifecycle-consistency.test.ts | 8 +-
 extensions/dsh-for-vscode/test/unit/instance-lifecycle-round3.test.ts      | 801 ++++++++++++++
 extensions/dsh-for-vscode/test/unit/manager-start-failure.test.ts           | 5 +-
 extensions/dsh-for-vscode/test/unit/registry-round3.test.ts                  | 192 ++++
 scripts/dsh-for-vscode/instance-concurrency-worker.mjs          |  247 ++-
 scripts/dsh-for-vscode/instance-concurrency.mjs                 |  166 ++
 vitest.config.ts                                                |    9 +-
```

修改范围：`extensions/dsh-for-vscode/src/instance/**`、对应 Round 3 单元测试、`scripts/dsh-for-vscode/instance-concurrency*.mjs`、`vitest.config.ts`（Windows 测试超时，仅放宽时限）。未修改 main、未 Force Push、未新建 PR、未合并、未转 Ready、未打 Tag/发布、未自我 APPROVE。

## B. 四项整改

### RR3-F1｜Spawn 与生命周期交接竞态（P1）

- 原始问题：Launch Guard 在最终 launch decision 后、实际 `DshHostProcess.start()` / `spawnProcess()` 前释放；`beforeSpawn()` 的 fence 检查与真实 OS Spawn 不是原子操作。旧 Manager 在 Claim 丢失后仍可能继续 Spawn，随后才在 after-spawn 发现 Fence 丢失并抛出 `LifecycleClaimLostError`，而 Registry 中只有 STARTING、没有服务身份，最终留下无法通过 Registry 身份恢复的 DSH 进程。
- 根因：launch decision / Launch Guard / `beforeSpawn` / OS Spawn / 身份持久化不是同一个受协调的 Launch Attempt；guard 未覆盖实际 Spawn 与最小身份交接；身份持久化只有带 fence 的正常写入路径，Fence 丢失后旧 Manager 只能放弃已产生的 OS 子进程。
- 实际修改：
  - 每个 Start 生成唯一 `launchAttemptId`，写入 STARTING Intent/Record；`.launch` marker 记录 `attemptId`、`lifecycleEpoch`、`instanceDirectory`、`ownerMarker`、`launcher`；`.cancel` marker 也绑定 attemptId / epoch。所有 `startShouldAbort()` 同时校验 attemptId。
  - `DshHostProcess.start()` 新增 `onLaunchedChild` 回调（OS spawn 成功后立即触发）与 `assertClaim`（失败清理的 launcher stop 受生命周期 fence 约束）。Manager 在 `onLaunchedChild` 中立即探测并持久化 Launcher 身份（PID / creationTime / executablePath / commandLine / launcher label），早于等待 launch URL 与服务 Ready。
  - Launch Guard 的持有范围改为：`beforeSpawn` 中重新获取并保持 → 实际 `spawnProcess()` → Launcher 身份交接完成 → 才释放。`beforeSpawn` 的 fence/cancel 检查失败时先在本地释放 guard 再抛出；spawn 失败也能通过 `finally`/失败路径释放。
  - 新增受限的 **identity-only handoff** 持久化：`persistLaunchIdentityHandoff()` 在 per-instance claim 下 re-read 最新记录，只在 `instanceId / owner / launchAttemptId / 原始 lifecycleEpoch` 完全匹配、状态仍为 STARTING/STOPPING/CLEANUP_PENDING（未 retired）时，仅补充真实进程身份字段。它不修改 owner、state、window、lifecycleEpoch、launchAttemptId、heartbeat/stop/cleanup 字段，不重建缺失记录，不触碰损坏记录；Fence 丢失后仍允许该受限身份交接。
  - Start 路径中 Launcher 身份、launch authority/wrapper 身份、服务身份都通过该受限交接写入；即使某次持久化失败，内存仍保留最新身份供失败清理使用；任何身份持久化失败都不当作成功启动。Fence 丢失后不再执行状态转换/RUNNING 提交/Adopt/Kill/清理；旧 Manager 在交接后抛出 `LifecycleClaimLostError`。
  - Stop 协调：`stopHeld()`、`stopRecord()`、`restoreOwnedHostHeld()` 在存在未完成 Launch Attempt（STARTING/STOPPING 且有 launch marker）时先加入 Launch Guard，再获取 per-instance claim；`signalStopToOwnedRecords()` 仍通过同一 Launch Guard 取消 pre-launch 意图。锁顺序固定为 lifecycle claim → launch guard → per-instance claim（或 signal 的 launch guard → per-instance claim 后释放，再获取 lifecycle claim），避免与 Start 反向等待。
  - Claim 后端额外保护：非 Windows lease 的 `protectLiveHolder` 选项用于 lifecycle claim 与 Launch Guard。若 lease 已过期但记录的 holder PID 仍存活（并以 `/proc/<pid>/stat` start token 防 PID 复用），不得仅因 Lease 到期而接管；普通 per-instance claim 保留既有过期恢复语义（不破坏 R2-LEASE-A/B/C）。
  - 崩溃窗口恢复：新增 `probeProcessesMentioningPath()`（Windows CIM / POSIX `/proc`）与 Manager 的 `findProcessesByDirectory` 注入点；`recoverLaunchAttemptTarget()` 在记录缺少完整身份但有 launch decision 时，按“已知 authority listener → 唯一实例目录进程扫描（每个候选重新 probe 并校验 creationTime/executablePath/commandLine）→ 失败关闭”的顺序恢复服务身份。候选来自唯一实例目录；歧义/UNKNOWN/无法读取均不杀，保留记录。正常 Stop 仍经 `resolveStopTarget()` + `stopVerified()` 重新验证后才 Kill。
  - `DshHostProcess.stop()` 的身份策略保持：只有 VERIFIED 才 kill；Wrapper 退出但服务仍存活（listener match）不标记 EXITED；服务身份 UNKNOWN 禁止 Kill。
- 关键机制：唯一 launchAttemptId + attempt 级 durable launch/cancel marker + Launch Guard（覆盖 Spawn 与 Launcher 身份交接）+ 受限 identity-only handoff + per-window lifecycle epoch + live-holder lease 保护 + 目录进程扫描恢复。
- 对应测试：
  - `instance-lifecycle-round3.test.ts`: R3-SLC-01（beforeSpawn 检查通过后 Claim 丢失）、R3-SLC-02（OS Child 创建后、Launcher 身份持久化前 Claim 丢失）、R3-SLC-03（Service 身份探测期间新 Manager 接管）、R3-SLC-04（身份持久化失败后的安全恢复）、R3-SLC-05（新 Manager Stop 等待未完成 Launch Attempt）、R3-SLC-06（Wrapper 退出但 Service 存活）、R3-SLC-07（Service 身份 UNKNOWN 禁止 Kill）。所有屏障均为确定性 Deferred/Barrier，不使用随机 sleep。
  - 跨进程：`CONC.11`（两个真实 OS 进程，真实 Windows named mutex / Linux lease；A 在 Launcher 身份交接前被暂停且 lifecycle claim 被撤销，B 的 Stop 必须等待同一 Launch Guard；A 完成身份交接后由 B 停止/清理）；Windows-only `CONC.12`（真实 `slc-launcher.cmd` + Node 服务 fixture，真实跨进程 Stop 等待未完成 Launch Attempt）。
- 结果：Windows `pnpm test` 448 passed / 5 skipped；targeted 20 passed；real lifecycle 15/15；concurrency 12/12（含 CONC.11、CONC.12）。Linux/WSL `pnpm test` 451 passed / 2 skipped；concurrency 8/8（CONC.11 PASS，CONC.07-09/12 为 Windows-only NOT_RUN）。

### RR3-F2｜异步 Registry 回调 Lifecycle Epoch Fencing（P2）

- 原始问题：`updateRecordUnderClaim()` 主要验证 per-instance Claim，缺少调用方捕获的 Lifecycle Epoch 约束；`heartbeatOnce()`、`handleChildExit()`、`touchRecord()` 等延迟异步更新在相同 windowId / windowProcessId 的新旧 Manager 竞争中可能用旧本地快照覆盖新协调者的记录。
- 根因：异步回调在进入 Claim 前捕获旧记录，之后只检查 per-instance Claim 与本地状态条件，缺少“fresh Registry 记录仍是调用方捕获的同一代次”的强制比较。
- 实际修改：
  - `updateRecordUnderClaim()` 增加 options：`expectedLifecycleEpoch`、`expectedAttemptId`（兼容原有 `waitMs` 数字参数）。在取得 per-instance Claim 后、执行 update 之前，fresh read 的 `lifecycleEpoch` / `launchAttemptId` 必须与调用方捕获值一致，否则返回 `epoch-mismatch` / `attempt-mismatch`，不写 Registry。
  - `heartbeatOnce()`、`handleChildExit()`、`touchRecord()` 在开始时捕获原始记录的 epoch 与 attemptId，并将其传给 `updateRecordUnderClaim()`；任何不匹配都不得把旧 Manager 本地快照写回 Registry，也不得改动新协调者本地状态。
  - 明确保留语义区分：`signalStopToOwnedRecords()` 的 STOPPING 取消意图不加 epoch 约束（Stop 必须能中断未完成的 Start）；带 `LifecycleFence` 的生命周期操作继续走 `assertLifecycleFence()` / `persistReconciledRecord()`；身份交接走受限 `persistLaunchIdentityHandoff()`，不强行并入同一把锁。
- 对应测试：R3-EPOCH-01（延迟 Child Exit vs 新 Manager Adopt + epoch+1）、R3-EPOCH-02（延迟 Heartbeat vs 新 Manager Adopt）、R3-EPOCH-03（旧 Manager `touchRecord` 被 fresh epoch 拒绝）。断言包括：A 识别 epoch 不匹配、A 不写 Registry、B 的 RUNNING 记录/心跳保持完整、无旧状态覆盖。
- 结果：Windows/Linux 全部 PASS（见 `targeted-round3.log`、`test.log`、`linux/test.log`）。

### RR3-F3｜Registry 身份语义校验（P1）

- 原始问题：Validator 只要求 `owner` 为非空字符串；缺少 `record.owner === OWNER_ID` 校验；嵌套 `service` 身份与顶层身份字段分别检查，缺少交叉一致性校验。
- 根因：Registry 读取路径虽然执行结构校验，但 Owner 语义与 `serviceRecordFields()` 的镜像语义没有被验证；一个“结构合法但身份矛盾”的记录仍被当作普通合法 DSH 记录。
- 实际修改（`record-validation.ts`，Registry 读取路径继续强制调用）：
  - 确认 Registry 目录是本扩展独占的 global storage；要求 `record.owner === OWNER_ID`（`odango-chan.skill-studio-dsh`）。非空但错误的 owner 返回 `owner-mismatch:<owner>`；不当作普通合法记录，也不静默忽略后创建重复实例。
  - 校验 `ownerMarker` 与 `owner` 的归属一致性：owner 必须为 `OWNER_ID`，marker 必须符合本扩展对应的 `skill-studio-vscode:<pid>:<nonce>`（其他 owner 的 marker 或错误 owner 直接拒绝）。
  - 对 service 镜像字段逐项交叉校验：`pid`、`creationTime`、`executablePath`、`commandLine`、`port`、`authority` 与顶层 `pid`、`processCreationTime`、`executablePath`、`serviceCommandLine`、`port`、`authority` 一致；不一致返回 `service-*-mismatch`。保留损坏记录不自动删除/覆盖、写入不覆盖损坏记录、`registry.read/scan` 不把损坏记录当 missing。
- 对应测试：`registry-round3.test.ts` 的 R3-REG-01..R3-REG-08（错误 owner、owner/marker 不匹配、service pid/creationTime/executablePath/commandLine/port/authority 不一致）；另验证合法 STARTING/RUNNING/STOPPING/CLEANUP_PENDING 均通过，损坏记录文件保持不变且 `registry.save` 拒绝覆盖，读取路径仍强制执行 Validator。
- 结果：Windows/Linux 全部 PASS。

### RR3-F4｜证据治理（P2）

- 原始问题：原证据目录只记录 Round 1 / Round 2；代码 Head、证据提交 Head、最终 PR Head 容易混淆；SHA256 需要重新生成并独立校验。
- 实际修改：
  - 新增独立目录 `extensions/dsh-for-vscode/evidence/round3-lifecycle-fencing/`，不覆盖 Round 1 / Round 2 canonical evidence。
  - `verification.json` 明确区分 `codeHead`、`testedHead`、`evidenceSnapshotHead`（不写自引用证据提交 SHA）与 GitHub Actions Run ID（含事件类型、Head SHA、结论）。
  - 生成 Windows/Linux 命令日志、Round 3 targeted 日志、真实 DSH lifecycle 与 cross-process concurrency 证据副本、CI run 清单与 `SHA256SUMS`；交付前独立验证 SHA256。
- 结果：见 E 节。

## C. 生命周期安全证明

### C.1 Spawn 与 Stop 的协调时序

```text
Start (Manager A, lifecycle claim L, epoch E):
  STARTING Intent (record: launchAttemptId=A1, lifecycleEpoch=E)
      |
  launch decision: `.launch` marker {attemptId=A1, epoch=E, instanceDir, ownerMarker}
      |
  beforeSpawn:
      acquire Launch Guard G(instanceId)   <-- Stop must contend on G
      assert lifecycle fence (L, E)
      startShouldAbort (cancel marker / STOPPING / attemptId / fence)
          | fail -> release G -> no spawn -> cleanup/abort
          v pass
      spawnProcess()  [G held]
          |
      onLaunchedChild: capture launcher PID/creationTime/exe/cmdline
          |  (identity-only handoff under per-instance claim)
      persist launcher identity
          |
      release G  (minimal identity handoff complete)
      |
  await launch URL -> authority/wrapper identity handoff -> service identity handoff
      (all identity-only; record epoch/attempt/state unchanged)
      |
  assert lifecycle fence + RUNNING commit (only by current owner)

Stop (Manager B):
  signalStopToOwnedRecords:
      scan STARTING records; acquire Launch Guard G
          - if A holds G: wait (A is spawning/handing off identity)
          - after G: re-read fresh record
          - pre-launch intent -> write `.cancel` + STOPPING -> release G -> return
          - launched attempt -> set STOPPING when state permits; requires lifecycle stop
  acquire per-window lifecycle claim (epoch E+1, if A lost it)
  stopHeld:
      if unfinished launch (STARTING/STOPPING + marker):
          acquire Launch Guard G first, then per-instance claim
      persist STOPPING / reconcile under fence
      stopRecord:
          fresh read under claim; verify identity (probe)
          if identity incomplete + launch marker: recover via authority listener or
          unique-directory process scan; each candidate re-probed, fail closed on UNKNOWN
          stopVerified: kill only VERIFIED identity -> confirm gone -> cleanup
```

锁顺序：`lifecycle claim → launch guard → per-instance claim`；`signalStopToOwnedRecords` 为 `launch guard → per-instance claim`，随后释放 guard 再申请 lifecycle claim。不存在 Start 持有 per-instance claim 再等待 Launch Guard 的路径，因此避免了同一实例上的反向等待。

### C.2 Claim 丢失前后的所有权变化

```text
Before loss:
  lifecycle claim (backend handle) held by A, epoch E (durable marker)
  launch guard G held by A during spawn + launcher handoff
  per-instance claim serialises every Registry read-merge-save

Loss:
  A's lifecycle claim backend is revoked (helper/lease lost) or superseded
  B acquires new lifecycle claim -> publishes epoch E+1 (durable)

After loss:
  A: assertLifecycleFence fails; no Adopt, no state transition, no RUNNING commit,
     no Kill, no record/secret cleanup, no launcher stop
  A: may only finish restricted identity handoff:
       same instanceId + same launchAttemptId + same original lifecycleEpoch +
       fresh record still owned by this attempt, not retired (STOPPED/STALE)
       -> only identity fields; no owner/state/window/epoch/attempt change
  B: current lifecycle owner (epoch E+1) stops/reconciles the instance using the
     handed-off identity; if identity is incomplete it re-probes or fails closed
```

### C.3 OS Child 创建后的身份交接

```text
STARTING Intent
  -> Launch Decision (`.launch` with attemptId/epoch/instanceDir/ownerMarker/launcher)
  -> OS Child Created (onLaunchedChild; launch guard still held)
  -> Launcher Identity Captured (probeProcess: pid, creationTime, executablePath, commandLine)
  -> Registry Launcher Identity Persisted (identity-only handoff, still under guard)
  -> Launch Guard Released (minimal handoff complete)
  -> Launch URL observed -> authority/wrapper identity persisted (identity-only)
  -> Service Identity Probed (listener owner on Windows / child process on POSIX)
  -> Registry Service Identity Persisted (identity-only)
  -> assert fence -> RUNNING Commit (only valid lifecycle owner)
```

身份交接约束（实现中的 `persistLaunchIdentityHandoff`）：

- instanceId 匹配；
- launchAttemptId 匹配；
- 原始 lifecycleEpoch 匹配；
- 当前 Registry 记录仍属于同一启动尝试（owner/instanceId/attempt）；
- 状态未 retired（仅 STARTING/STOPPING/CLEANUP_PENDING）；
- 只补充真实进程身份字段；不修改 owner、state、window、lifecycleEpoch、launchAttemptId、heartbeat/stop/cleanup 字段；
- 不恢复/覆盖被新协调者更新或退休的记录；不重建缺失记录；不触碰损坏记录；
- 身份交接完成后由当前 Lifecycle Owner 负责 Stop 或恢复。

若 Extension Host 在 `spawnProcess()` 与首次身份落盘之间被 OS 杀死，崩溃窗口无法由 JS/OS API 原子消除；恢复策略依赖既有实例目录、Owner Marker、`.launch` marker 与进程身份探测：先检查已知 authority listener；否则枚举命令行包含唯一实例目录的进程，逐一重新 probe 并比较 creationTime / executablePath / commandLine；有歧义或 UNKNOWN 时 fail closed，保留记录。该窗口与剩余风险在 F 节披露。

### C.4 新旧 Manager 的 Registry 写入权限边界

| 写入者/路径 | 允许写入 | 禁止 |
|---|---|---|
| 当前 Lifecycle Owner（持有有效 fence + epoch） | 正常状态转换（STARTING/STOPPING/CLEANUP_PENDING/RUNNING/…）、身份、STOPPED/STALE tombstone | 越过 corrupt/不可读记录；无 claim 写入 |
| Fence 丢失的旧 Manager | 仅 `persistLaunchIdentityHandoff` 的 identity-only 字段（条件见 C.3） | state、owner、window、lifecycleEpoch、launchAttemptId、heartbeat/cleanup 标记；Adopt；Kill；删除记录/Secret；重建记录；覆盖新协调者记录 |
| 异步回调（heartbeat/child exit/touchRecord） | 仅在 fresh record 的 epoch/attemptId 与调用方捕获值一致时更新 | 旧 epoch/旧 attempt 写入；把旧本地快照写回 |
| Stop 取消意图（signal） | 在 per-instance claim 下写 `.cancel`、STOPPING（不要求 epoch 相等） | 绕过未完成 Launch Attempt；越过 corrupt 记录 |
| 读取路径 | Validator 始终强制执行 | 把损坏/foreign-owner/身份矛盾记录当合法或 missing；自动删除 |

### C.5 失败与 UNKNOWN 状态处理

- 身份持久化失败：Start 失败；不得提交 RUNNING。若仍持有有效 fence，走统一 `cleanupFailedStart()`（按已验证身份停止/清理）；若 fence 已丢失，只完成受限身份交接后抛出 `LifecycleClaimLostError`，不 Kill、不清理、不写状态。
- 服务身份 UNKNOWN / Probe FAILED：`stopRecord` 返回 blocked（`identity-unknown:*`），不 Kill，保留 record/token，后续可重试。
- Listener UNKNOWN：不当作服务已退出，不删除记录，不 Kill；保留恢复材料。
- Wrapper 已退出但 Service 仍运行：`handleChildExit` 仅记录 `wrapper-exited-service-alive`，不把记录改为 EXITED；服务仍由 listener 身份恢复/停止。
- Spawn outcome unknown / never-started：只有明确的“OS 未创建进程”证据才释放启动上下文；其他不确认状态保留 context，拒绝第二次启动。
- 恢复扫描候选歧义/多个候选/不可读：fail closed，记录保留，不猜测 PID、不通过未经验证 PID Kill。

## D. 测试与 CI

### Windows（codeHead `13489d7`；Node v24.18.0；DSH 0.2.2-rc.5 pinned；claimBackend win32-mutex）

| 命令 | 结果 | 证据 |
|---|---|---|
| `pnpm run typecheck` | PASS（exit 0） | `windows/typecheck.log` |
| `pnpm test` | PASS：32 files passed / 1 skipped；448 passed / 5 skipped | `windows/test.log` |
| `pnpm exec vitest run <round3 tests>` | PASS：20 passed / 2 files | `windows/targeted-round3.log` |
| `pnpm run test:extension-lifecycle` | PASS：15 passed / 0 failed（真实 DSH 0.2.2-rc.5 fixture） | `windows/lifecycle.log`、`windows/instance-lifecycle.json` |
| `pnpm run test:extension-concurrency` | PASS：12 passed / 0 failed（含 CONC.11、CONC.12） | `windows/concurrency.log`、`windows/instance-concurrency.json` |
| `pnpm run check` | PASS（exit 0） | `windows/check.log` |

### Linux / WSL（codeHead `13489d7`；WSL2 Ubuntu-26.04；Node v24.22.1；claimBackend lease）

| 命令 | 结果 | 证据 |
|---|---|---|
| `pnpm test` | PASS：33 files；451 passed / 2 skipped | `linux/test.log` |
| `node scripts/dsh-for-vscode/instance-concurrency.mjs --no-evidence` | PASS：8 passed / 0 failed；CONC.07-09、CONC.12 NOT_RUN（Windows-only fixture） | `linux/concurrency.log` |
| `pnpm run check` | PASS（exit 0） | `linux/check.log` |

### 跨进程专项

- `CONC.11`：真实两个 OS 进程 + 真实 claim backend（Windows named mutex / Linux lease）。A 在 Launcher 身份交接前暂停并撤销 lifecycle claim；B 的 Stop 必须等待 Launch Guard。Windows 与 Linux 均 PASS。
- `CONC.12`：Windows-only，真实 `slc-launcher.cmd` + Node 服务 fixture；真实跨进程 Stop 等待未完成 Launch Attempt。PASS。
- `CONC.10`：Round 2 的真实 lifecycle Claim 丢失 fencing 仍在 Windows/Linux 重跑 PASS。

### GitHub Actions（testedHead `13489d7905b5a8e520b09ce2e6d699314e7f3e73`）

- TypeScript Foundation (candidate), `pull_request`, run [`49766757614`](https://github.com/odango-chan/skill-studio-next/actions/runs/49766757614)：`Windows Foundation` **success**、`Ubuntu Foundation` **success**。
- governance-check, `pull_request`, run [`49766757596`](https://github.com/odango-chan/skill-studio-next/actions/runs/49766757596)：**success**。
- governance-check, `push`, run [`49766747761`](https://github.com/odango-chan/skill-studio-next/actions/runs/49766747761)：**success**。

### NOT_RUN / SKIPPED（不得写成 PASS）

- 真实 DSH GUI / 真实 VS Code 安装验收（`test:extension-gui` / `test:extension-host` / `test:extension-installed-plugins` 的真实安装 GUI 场景）：**NOT_RUN**。测试 fixture 与单元测试不替代 GUI 验收。
- Linux 的 `CONC.07-09`、`CONC.12`：**NOT_RUN**（Windows-only `.cmd`/CIM/taskkill fixture）。
- Windows 的 `R2-LEASE-A/B/C`：**SKIPPED**（非 Windows lease backend；Linux 真实 lease 上 PASS）。

## E. 证据

目录：`extensions/dsh-for-vscode/evidence/round3-lifecycle-fencing/`

```text
REPORT.md
verification.json
SHA256SUMS
windows/typecheck.log
windows/test.log
windows/targeted-round3.log
windows/lifecycle.log
windows/instance-lifecycle.json
windows/concurrency.log
windows/instance-concurrency.json
windows/check.log
linux/test.log
linux/check.log
linux/concurrency.log
ci/workflow-runs.json
```

SHA256SUMS 覆盖上述所有证据文件（不含 `SHA256SUMS` 自身），并在最终交付前用独立命令重新校验。根目录 canonical 的 `instance-lifecycle.json` / `instance-concurrency.json` 未被保留为本轮修改内容（已在生成日志后恢复原文件），Round 1 / Round 2 证据目录未被修改。

## F. 遗留风险

1. **OS spawn 与首次持久化之间的崩溃窗口**：`spawnProcess()` 与首次身份写入之间无法由 JS/OS API 原子化。当前通过 Launch Guard + `onLaunchedChild` 立即 handoff 最小化窗口，并通过 `.launch` marker + 唯一实例目录进程扫描 + Owner Marker/身份再探测恢复；扫描是 best-effort，不是内核句柄证明，无法读取/歧义时 fail closed 保留记录。**未完全消除**。
2. **PID 复用**：身份再探测与 Kill 之间仍存在理论 TOCTOU（RV-05），本轮未引入 Windows Job Object / 句柄级证明。**未完全解决**。
3. **Lease live-holder 保护的范围**：仅 lifecycle claim 与 Launch Guard 启用 `protectLiveHolder`；普通 per-instance claim 保留历史过期恢复行为（以兼容 R2-LEASE-A/B/C）。若容器/命名空间无法读取 `/proc` 或进程存活状态，将保守拒绝接管（claim-busy），而不是接管。**平台差异/限制已披露**。
4. **Linux 真实 DSH 服务路径**：Linux 证据为 lease 后端 + 单元/跨进程 fixture；真实 Windows `.cmd`/Node 服务 fixture（CONC.07-09/12）在 Linux 上 NOT_RUN。Linux 实机 DSH 服务验收仍需后续独立验证。**平台差异**。
5. **真实 GUI / VS Code 安装验收**：本轮 NOT_RUN；自动化结果不能替代。**需要后续独立验收**。
6. **测试超时**：`vitest.config.ts` 的 testTimeout 调整为 120s，仅放宽 Windows 上真实跨进程 mutex helper 下的测试时限，不改变断言或校验；超长挂起仍会失败。

## G. 最终状态

- PR [#9](https://github.com/odango-chan/skill-studio-next/pull/9) 保持 **OPEN / Draft**。
- 未合并、未转 Ready、未打 Tag、未发布、未 Force Push、未新建替代 PR、未自我 APPROVE。
- 本证据目录提交后的最终 PR Head、证据提交 SHA 与该 Head 的最终 CI Run，在交付报告中再次核对；证据文件内不写入证据提交自身的 SHA（避免自引用）。
- 本轮完成后停止，等待 ChatGPT 对最终 Head 进行新一轮独立复核。

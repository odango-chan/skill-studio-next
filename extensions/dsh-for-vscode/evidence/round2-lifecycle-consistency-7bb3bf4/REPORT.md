# FD-C-01｜Round 2 Instance Lifecycle Consistency Remediation — 交付报告

## A. 工程交付

- Repository: `odango-chan/skill-studio-next`
- Branch: `feat/fd-c-01-dsh-vscode`（仅原分支追加 Commit）
- PR: [#9](https://github.com/odango-chan/skill-studio-next/pull/9)，保持 **OPEN / Draft**
- Base (`main`): `10bcabb67a4caa2d7d8163e0ed8e08cc414b0711`
- 整改前 Head（本轮起点）: `a8f9418bebeac6aeb668d9eb5d4b9755bcd8273a`
- 代码/测试提交:
  - `a2bf4e89273641beab2febd806d25eb8e915d231` `fix(fd-c-01): close round 2 lifecycle consistency findings`
  - `7bb3bf44f450701576829b513a8193cc19eab079` `fix(fd-c-01): keep record validation on the read path`
- 代码 Head（本报告所有验证对应）: `7bb3bf44f450701576829b513a8193cc19eab079`
- 证据提交 / 最终交付 Head: `b1d172227609032f8d6762249be28c4de4461ebd`（包含本目录的追加 Commit；本目录日志的 source commit 均为代码 Head `7bb3bf4`）
- 工作区状态（验证前）: clean；验证期间只新增本证据目录，未覆盖 Round 1 / canonical 证据

Diff Stat（`a8f9418..7bb3bf4`，代码+测试+脚本；证据目录不计入）:

```text
10 files changed, 2980 insertions(+), 222 deletions(-)
 extensions/dsh-for-vscode/src/instance/claim.ts              | 541 ++++++++--
 extensions/dsh-for-vscode/src/instance/contracts.ts          |  19 +
 extensions/dsh-for-vscode/src/instance/manager.ts             | 951 ++++++++++++++++++----
 extensions/dsh-for-vscode/src/instance/record-validation.ts   | 322 +++++++++
 extensions/dsh-for-vscode/src/instance/registry.ts            |  36 +-
 extensions/dsh-for-vscode/test/unit/claim-lease-round2.test.ts | 197 +++++
 extensions/dsh-for-vscode/test/unit/instance-lifecycle-round2.test.ts | 715 ++++++++++++++++
 extensions/dsh-for-vscode/test/unit/registry-structure-round2.test.ts | 201 +++++
 scripts/dsh-for-vscode/instance-concurrency-worker.mjs        | 131 ++-
 scripts/dsh-for-vscode/instance-concurrency.mjs               |  89 ++
```

修改文件范围：仅 `extensions/dsh-for-vscode/src/instance/**`、对应 Round 2 单元测试、`scripts/dsh-for-vscode/instance-concurrency*.mjs`。未修改 main、未 Force Push、未新建 PR、未合并、未转 Ready、未打 Tag/发布、未自我 APPROVE。

## B. 四项问题整改

### RR2-F1｜Start 前置初始化阶段的 Stop 取消竞态（P1）

- 原始问题：`startOwnHost()` 在 `ensureProfile()` / `ensureDefaultPlugins()`（PluginManager 单命令超时 180s）之后才持久化 STARTING；Stop 无法识别尚未完成初始化的 Start，Claim 等待预算约 75s，可能先返回而旧 Start 继续 Spawn。
- 根因：Start Intent 持久化晚于长异步初始化；取消信号只依赖 Registry 状态与 `this.record`，没有 attempt 级持久取消；初始化期间没有在多个 await 后重新读取取消状态。
- 实际修改：
  - `startOwnHost()` 在 launcher 解析后、版本探测 / `ensureProfile()` / `ensureDefaultPlugins()` 之前创建并持久化 STARTING intent；早期 intent 持有 per-instance Claim 写入后即释放，使 Stop 可以写入 STOPPING。
  - 新增 attempt 级持久取消文件 `<instanceId>.cancel`，由 Stop 在 **short launch guard** 下写入；新增 attempt 级 launch decision 文件 `<instanceId>.launch`，只在最终取消检查通过后、Spawn 前写入。
  - `ensureProfile()`、`ensureDefaultPlugins()`、版本探测后均重新检查取消（Registry 状态 + cancel marker + lifecycle fence）；Spawn 前通过 launch guard 串行化最终取消判定；Spawn 后、身份持久化前、RUNNING 提交前继续检查。
  - `startShouldAbort()` 改为严格验证：记录存在、instanceId 相同、owner/windowId/windowProcessId/ownerMarker 匹配、状态仍为 STARTING（STOPPING 或其它状态一律不得继续）、fence 仍有效；缺失/损坏记录不会被视为允许继续。
  - 取消 marker / launch marker 均绑定 instanceId（每次 Start 生成新 instanceId），不会影响后续新 generation；完成元数据清理时一并移除。
  - Stop 对 pre-launch intent 可在不等待 180s PluginManager 的情况下持久化取消并返回；只有 launch decision 已持久化的 Start 才迫使 Stop 等待生命周期 Claim，从而保证「Stop 返回后旧 Start 不再 Spawn」。Stop 返回的 pre-launch 结果 `exitConfirmed=true, cleaned=false`，Registry 中记录保持/转为 STOPPING 并由旧 Start 清理，未虚报 cleanup。
- 关键机制：早期 STARTING intent + attempt 级 durable cancel marker + launch guard + launch decision marker；最终 Spawn 判定与 Stop 取消通过 launch guard 串行化。
- 对应测试：`instance-lifecycle-round2.test.ts` 的 R2-SLC-14（ensureProfile 阻塞）、R2-SLC-15（ensureDefaultPlugins 阻塞）、R2-SLC-16（Stop 返回后释放 barrier）、R2-SLC-17（新 generation 不受旧取消影响）、R2-SLC-18（初始化期间 Reload 恢复）。
- 结果：Windows 与 WSL Linux 下上述用例均 PASS（见 `targeted-round2.log`、`test.log`、`linux-test.log`）。

### RR2-F2｜Per-window Lifecycle Claim fencing（P1）

- 原始问题：per-window lifecycle Claim 已用于入口，但没有作为 fencing handle 贯穿内部生命周期调用链；Claim 丢失后旧 Manager 仍可能继续 Registry 写入、Spawn、Adopt、Kill、删除记录或清理 SecretStorage。
- 根因：内部 `ensureInstanceHeld` / `startOwnHost` / `stopHeld` / `restoreOwnedHostHeld` / `recoverUnfinishedStart` / cleanup 路径只依赖旧的 per-instance Claim 或内存快照，缺少可验证的窗口级所有权 token。
- 实际修改：
  - 新增 `LifecycleFence`（Claim handle + 单调递增持久 epoch）；`acquireLifecycleFence()` 在持有 per-window Claim 期间读取并原子写入递增 epoch 到 `.dsh-lifecycle-<slot>.json`。`{ok:false}` 或 epoch 发布失败拒绝操作。
  - 新增 `assertLifecycleFence()` / `lifecycleFenceHeld()`：既检查 Claim 后端（Windows helper 存活 / Lease canonical 所有权），也检查持久 epoch 是否仍为本次操作的值。`LifecycleClaimLostError` 继承 `InstanceUnverifiedError`。
  - 将 fence 传入 `ensureInstanceHeld()`、`startOwnHost()`、`stopHeld()`、`restart()`、`adopt()`→`restoreOwnedHostHeld()`、`recoverUnfinishedStart()`、`cleanupFailedStart()`、`persistReconciledRecord()`、`completeMetadataCleanup()`、`markCleanupPendingBestEffort()`、`stopRecord()`、`cleanupStoppedInstances()`、`reapStaleInstances()`；关键 await 后、Profile/Plugin 初始化后、Spawn 前后、身份/状态提交前、Adopt/Restore 所有权更新前、Kill/Launcher Stop 前、Registry 删除/SecretStorage 删除前均重新断言。
  - Registry record 增加持久 `lifecycleEpoch`；当前操作写入时校验 fresh record 的 epoch 不高于本次 fence epoch，并写入本次 epoch，防止旧 Manager 用丢失 Claim 的快照覆盖新 Manager 的状态。adoption/restore/touch/stop/markStale/markCleanupPending 都带 epoch 校验或写入。
  - `stopRecord` 的 kill、removeRecord、forgetSecret、markStale、markCleanupPending 回调和 `DshHostProcess.stop` 的 `assertClaim` 都绑定 fence；`stop()` 在 fence 丢失时返回 `leave`（`exitConfirmed:false`，`reason:"lifecycle-claim-lost"`），保留记录/上下文，不报成功。
  - 保留显式 `nestedIn` / `heldClaim` 机制与 Windows named mutex 实现，未放宽 Claim 重入限制。
- 关键机制：per-window Claim + 持久单调 epoch + per-instance Claim + record epoch，在持久写入和破坏性步骤前形成双重 fencing；spawn 决策额外经过 launch guard。
- 对应测试：
  - 单元：R2-SLC-19（丢失 lifecycle Claim 后不能提交 RUNNING/覆盖新记录）、R2-SLC-20（不能 Kill）、R2-SLC-21（不能清理 record/secret）、R2-SLC-22（不能 Adopt）。
  - 跨进程：新增 `CONC.10`（真实两个 OS 进程；A 的 lifecycle helper/lease 被撤销，B 获得更新 epoch；A 的 stale persist/stop/cleanup 全部被 `LifecycleClaimLostError` 拒绝且无 kill/spawn，B 的 record 保持不变）。
- 结果：Windows 真实 named mutex 下 CONC.10 PASS；WSL Linux 真实 lease 下 CONC.10 PASS。

### RR2-F3｜Linux Lease 续期与过期接管竞争（P2）

- 原始问题：`claim.ts` lease 续期为 read→check→temp write→rename，过期接管为 read→check→rm→create；整个 read-check-write 无原子比较，存在旧持有者覆盖新持有者、新持有者误删已续期 Lease、旧 Handle 删除新 Lease 的窗口。
- 根因：canonical lease 文件由续期 `rename` 与接管 `rm` 无条件替换/删除，没有可比较的所有权转移原语。
- 实际修改：
  - 非 Windows Lease 改为 **owner file + canonical hard link**：每次获取生成唯一 owner file（固定大小 JSON，便于原地安全续期），canonical `<instance>.claim` 通过 `link` 原子创建；`link` 的 EEXIST 语义提供「仅当无人拥有时创建」。
  - 续期改为在 owner inode 上原地更新（canonical 硬链接同一 inode 可见），写入后重新读取 canonical 证明仍拥有；canonical 暂时缺失时用 owner file 自愈 `link`，若其他 owner 已胜出则 fence。
  - 过期接管和 Release 使用 `rename(canonical, quarantine)` 原子移走当前目录项，检查被移走内容与旧 owner file 的最新内容：若已续期/仍有效则以 `link` 恢复，只有确认过期才 `link` 安装新 owner；不盲目 unlink canonical。
  - `tryTakeoverLease` 在恢复/提交时都使用原子 `link`，`EEXIST` 时让位；旧 owner file 仅在确认被接管后清理。`claimHeld()` 继续验证 canonical claimId + leaseUntil。
  - 可注入同步点 `LeaseTestHooks` 仅用于确定性测试；生产不传。
  - Windows named mutex / PowerShell helper 与显式 `nestedIn` 重入机制保持不变。
- 对应测试：`claim-lease-round2.test.ts`（Linux 真实 lease 后端，WSL 运行）：
  - R2-LEASE-A Renew vs Takeover：最终仅 A 有效，B 被 fence，canonical claimId 仍为 A。
  - R2-LEASE-B Takeover vs Renew：B 在 quarantine 后被暂停，A 完成续期，B 不能删除/替换有效续期。
  - R2-LEASE-C 旧 Owner Release：B 已获得新 Lease，A 的旧 Handle Release 不删除 B 的 canonical Lease，`claimHeld(B)=true`、`claimHeld(A)=false`。
- 结果：WSL Ubuntu Linux 真实 lease 下 3/3 PASS（`targeted-round2.log` 中 Windows 3 skipped；`linux-test.log` 中 3 passed）。

### RR2-F4｜Registry 有效 JSON 的完整结构校验（P2）

- 原始问题：`parseRecord()` 只验证 JSON 可解析、对象、字符串 instanceId、文件名匹配；缺少完整 Record 结构校验，Schema 1 或结构损坏记录可能进入正常生命周期。
- 根因：Registry 读取路径把 `JSON.parse` 结果直接当作 `InstanceRecord`，没有运行时 unknown→typed 的完整 validator。
- 实际修改：
  - 新增 `record-validation.ts`：`validateInstanceRecord(unknown)` 完整校验 schema、实例标识、owner/ownerMarker/window/workspace、状态枚举、workspaceFolders、pid/port/authority、服务身份、时间字段、dshHome/profile、可选字段类型与 null/缺失语义、状态与身份字段矛盾等；仅 schema `2` 支持，schema `1` 明确返回 `unsupported-schema:1`。
  - RUNNING/DORMANT/EXITED/STOPPED/STALE 要求完整身份；STARTING/STOPPING/CLEANUP_PENDING 允许尚未生成 service identity（并校验已有字段类型与 port/authority 一致性）；拒绝状态与身份矛盾。
  - `registry.parseRecord()` 统一调用 validator；结构错误生成 `invalid-record`，不支持 schema 生成 `unsupported-schema`，保留 fields/instanceId/原因诊断；不删除、不覆盖、不把损坏记录视为 missing。
  - 写入路径保留原有类型契约（真实 lifecycle 测试会刻意写入用于 fail-closed 测试的不完整 fixture record）；所有读取/转换路径强制 validator。
  - `contracts.ts` 增加 `EXITED`、`launchRequestedAt`、`lifecycleEpoch` 字段契约。
- 对应测试：`registry-structure-round2.test.ts` 8 例：缺失 owner/windowId/workspaceKey/state、windowProcessId 类型错误、状态枚举非法、schema 1 不支持、instanceId 文件名不匹配、RUNNING 缺服务身份、STARTING 允许服务身份缺失、authority/port 矛盾、null owner、validator 总函数性、损坏记录隔离且不覆盖。
- 结果：Windows 8/8 PASS，WSL Linux 8/8 PASS。

## C. 生命周期一致性证明

1. **Start 前置初始化如何被 Stop 取消**：Start 在版本探测/Profile/Plugin 初始化前持久化 STARTING intent（含 instanceId、window、ownerMarker、lifecycleEpoch）。Stop 扫描同窗口持久记录，发现无 launch decision 的 pre-launch intent 后，在 short launch guard 下写入 attempt 级持久 `.cancel` marker，并尽力把 Registry 状态写为 STOPPING；随后 Stop 可以直接返回（无需等待 180s PluginManager）。Start 在 `ensureProfile()`、`ensureDefaultPlugins()` 返回后、版本探测后、最终 Spawn 决策前读取 cancel marker / Registry / fence；任何一项失败或状态不是 STARTING 就进入统一失败清理，不 Spawn。若 Start 已取得 launch guard 并写入 `.launch` decision，Stop 看到 launch decision 后不再 early-return，而是等待 per-window lifecycle Claim，旧 Start 持有该 Claim 直到 Spawn/提交/清理完成，因此 Stop 不会在 Spawn 可能发生前返回。
2. **Stop 返回后旧 Start 不可能 Spawn**：两条路径覆盖所有交错：
   - Stop 先取得 launch guard：写入 `.cancel`/STOPPING 后返回；Start 之后任何最终判定都看到 STOPPING 或 `.cancel`，不会 Spawn。
   - Start 先取得 launch guard 并持久化 `.launch`：Stop 看到 launch decision，不 early-return，等待 per-window Claim；Start 在 Spawn 后、身份持久化前、RUNNING 提交前都重新检查取消/fence，若已 STOPPING 则清理，且 Stop 在该 Start 释放 Claim 后才继续完成停止。因此 Stop 返回时不存在仍可 Spawn 的旧 Start。
   - 初始化中崩溃/Reload：pre-launch intent（无 `.launch`）在恢复路径中证明无进程后安全清理并由新 Host 启动一个 generation；有 `.launch` 的 intent 走完整身份验证/失败关闭，不伪装成不存在。
3. **Lifecycle Claim 如何贯穿内部调用链**：所有入口（adopt/ensureInstance/restoreOwnedHost/stop/restart）先取得 per-window Claim 并发布单调 epoch，之后把 `LifecycleFence` 显式传入各 `*Held` / cleanup / recovery / stopRecord 内部方法及其异步回调；每个可能改变控制权的 await 之后和每个副作用（Spawn、身份/状态保存、Adopt/Restore 更新、Kill、Launcher Stop、Registry 删除、SecretStorage 删除）之前/回调内都重新断言 fence。`stopRecord`、`runCleanup`、`completeMetadataCleanup` 等仍通过 `nestedIn`/`heldClaim` 显式传递 per-instance Claim。
4. **Claim 丢失后旧 Manager 如何被 fencing**：旧 Manager 的 Claim handle 在 helper 退出/lease 过期后 `claimHeld=false`；新 Manager 获取 Claim 时把持久 epoch 加一。旧 Manager 的 `assertLifecycleFence()` 同时检查 Claim 与 epoch，任一失效即抛 `LifecycleClaimLostError`；所有持久写入还比较 fresh record 的 `lifecycleEpoch` 不高于本次 epoch，防止用旧内存快照覆盖新状态。`DshHostProcess.stop` 与 stopRecord 回调也检查 fence，因此旧 Manager 不能 Kill、停 Launcher、Adopt、删除记录或 SecretStorage。真实跨进程 CONC.10 验证了该机制（A 的 stale persist/stop/cleanup 全部被拒，B 的记录与所有权保持不变）。
5. **Linux Lease 如何避免续期/接管竞争**：canonical Lease 是 owner file 的硬链接；续期只更新同一 inode 并在写后重新校验 canonical 归属；接管/Release 先原子 rename 到私有 quarantine，检查被移走内容及 owner file 最新内容，若仍有效用原子 link 恢复，只有确认过期才原子安装新 owner；旧 Handle 的 Release 永远不会无条件删除新 owner。因此 read-check-write 被分解为「原子移动 + 内容检查 + 原子 link」，不会覆盖/误删仍有效的续期；三个确定性交错测试在 Linux 真实后端通过。
6. **Registry 如何保证结构完整性**：读取路径不再把任意 JSON 当作 `InstanceRecord`；`validateInstanceRecord(unknown)` 对 schema/必填字段/类型/状态身份组合/可选 null 语义做完整结构校验，只有通过才转换为 typed record；失败返回带文件位置、可恢复 instanceId 与原因的诊断，不删除、不覆盖、不授权未知进程操作；无关损坏记录隔离，写入损坏目标被拒绝，STARTING 允许尚未生成身份，RUNNING 缺服务身份会明确失败。
7. **回归保持**：原有 SLC-01～SLC-13 测试文件未删除/未修改，全部原样通过；Round 2 新测试使用新编号 R2-SLC-14～22、R2-REG-01～08、R2-LEASE-A/B/C。Round 1 证据目录与 canonical 证据文件保持不变。

## D. 测试矩阵

### 原有 SLC-01～SLC-13（原文件原样执行）

| ID | 场景 | 状态 |
|---|---|---|
| SLC-01 | 同一 Manager 并发 Start | **PASS** |
| SLC-02 | STARTING 尚未 Spawn 时 Stop | **PASS** |
| SLC-03 | Spawn 后、RUNNING 前 Stop | **PASS** |
| SLC-04 | RUNNING 提交期间 Stop | **PASS** |
| SLC-05 | Restart 与 Start 并发 | **PASS** |
| SLC-06 | 多个 Stop 并发 | **PASS** |
| SLC-07 | 旧 Host Dispose 与新 Host Adopt | **PASS** |
| SLC-08 | STARTING 状态 Reload | **PASS** |
| SLC-09 | cleanup-only Claim 重入 | **PASS** |
| SLC-10 | STOPPED 身份不匹配 | **PASS** |
| SLC-11 | Registry 损坏记录 | **PASS** |
| SLC-12 | ChatView Connect/Stop | **PASS** |
| SLC-13 | Child Exit 旧回调 | **PASS** |

### Round 2 新增

| ID | 场景 | Windows | Linux (WSL) |
|---|---|---|---|
| R2-SLC-14 | Stop 阻塞于 ensureProfile：旧 Start 不 Spawn | **PASS** | **PASS**（全量 test） |
| R2-SLC-15 | Stop 阻塞于 ensureDefaultPlugins：旧 Start 不 Spawn | **PASS** | **PASS**（全量 test） |
| R2-SLC-16 | Stop 返回后释放 barrier 不 Spawn | **PASS** | **PASS** |
| R2-SLC-17 | 新 generation 不受旧取消信号影响 | **PASS** | **PASS** |
| R2-SLC-18 | 初始化中 Extension Host Reload 恢复且不重复 | **PASS** | **PASS** |
| R2-SLC-19 | 丢失 lifecycle Claim 不能提交 RUNNING/覆盖 | **PASS** | **PASS** |
| R2-SLC-20 | 丢失 Claim 不能 Kill | **PASS** | **PASS** |
| R2-SLC-21 | 丢失 Claim 不能清理 record/secret | **PASS** | **PASS** |
| R2-SLC-22 | 丢失 Claim 不能 Adopt | **PASS** | **PASS** |
| R2-REG-01～08 | Registry 完整结构校验 8 例 | **PASS** | **PASS** |
| R2-LEASE-A/B/C | Linux Lease 续期/接管/旧 Handle Release 确定性竞争 | **SKIPPED**（非 Windows 后端） | **PASS**（3/3） |
| CONC.10 | 真实跨进程 lifecycle Claim 丢失 fencing | **PASS** | **PASS** |
| CONC.01～06 | 既有跨进程 Claim/并发场景 | **PASS** | **PASS** |
| CONC.07～09 | 真实 Windows .cmd/Service 生命周期跨进程 | **PASS** | **NOT_RUN**（Windows-only fixture） |

## E. CI 与证据

### 本机 Windows（代码 Head `7bb3bf4`；Node v24.18.0；DSH 0.2.2-rc.5，pinned via `SSN_DSH_LAUNCHER`）

| 命令 | 结果 | 证据 |
|---|---|---|
| `pnpm run typecheck` | PASS | `typecheck.log` |
| `pnpm test` | **PASS**（30 passed / 1 skipped files；428 passed / 5 skipped tests） | `test.log` |
| `pnpm run test:extension-lifecycle` | **PASS 15/15**（真实 DSH 0.2.2-rc.5） | `instance-lifecycle.log`、`instance-lifecycle.json` |
| `pnpm run test:extension-concurrency` | **PASS 10/10**（真实 `win32-mutex`；含 CONC.10） | `instance-concurrency.log`、`instance-concurrency.json` |
| `pnpm run check` | **PASS**（exit 0；含 typecheck/test/lint/build/跨进程并发/smoke/theme checks） | `check.log` |
| targeted Round 2 vitest | **PASS**（17 passed / 3 skipped；lease 在 Windows skipped） | `targeted-round2.log` |

### Linux（WSL Ubuntu-26.04；代码 Head `7bb3bf4`）

| 命令 | 结果 | 证据 |
|---|---|---|
| `pnpm test` | **PASS**（31 files / 431 passed / 2 skipped；lease 3 例通过） | `linux-test.log` |
| `node scripts/dsh-for-vscode/instance-concurrency.mjs --no-evidence` | **PASS 7/0**；CONC.01-06 + CONC.10 真 lease 通过；CONC.07-09 **NOT_RUN**（Windows-only） | `linux-concurrency.log` |
| `pnpm run check` | **PASS**（exit 0） | `linux-check.log` |

### GitHub Actions（最终代码 Head `7bb3bf4`）

- `TypeScript Foundation (candidate)` pull_request run [`49741984737`](https://github.com/odango-chan/skill-studio-next/actions/runs/49741984737)：`windows-latest` **success**、`ubuntu-latest` **success**。
- `governance-check (report-only)` pull_request run [`49741984738`](https://github.com/odango-chan/skill-studio-next/actions/runs/49741984738)：**success**。
- `governance-check` push run [`49741974040`](https://github.com/odango-chan/skill-studio-next/actions/runs/49741974040)：**success**。

### GitHub Actions（最终交付 Head `b1d1722`，含本证据目录）

- `TypeScript Foundation (candidate)` pull_request run [`49744602446`](https://github.com/odango-chan/skill-studio-next/actions/runs/49744602446)：`windows-latest` **success**（5m52s）、`ubuntu-latest` **success**（56s）。
- `governance-check (report-only)` pull_request run [`49744603000`](https://github.com/odango-chan/skill-studio-next/actions/runs/49744603000)：**success**。
- `governance-check` push run [`49744599379`](https://github.com/odango-chan/skill-studio-next/actions/runs/49744599379)：**success**。

### 跨进程 / 专项验证

- **Claim 丢失跨进程（RR2-F2）**：`CONC.10` Windows 真实 named mutex + 两个 OS 进程 PASS；WSL Linux 真实 lease + 两个 OS 进程 PASS。结果：A stale persist/stop/cleanup 均为 `LifecycleClaimLostError`，kill=0、spawn=0，B 的 Windows/a record 保持 running。
- **Lease 竞争（RR2-F3）**：WSL Linux 真实 lease 3/3 PASS（R2-LEASE-A/B/C）。
- **Registry 结构（RR2-F4）**：Windows/Linux 8/8 PASS。
- **真实 DSH 生命周期**：pinned DSH 0.2.2-rc.5 下 15/15 PASS；仍为测试夹具/受控真实 DSH 路径，不冒充真实 GUI 验收。
- **真实 DSH GUI / 真实 VS Code 安装验收**：本轮 **NOT_RUN**（未执行 `test:extension-gui` / `test:extension-host` / `test:extension-installed-plugins` 的真实安装 GUI 场景；不得将测试夹具结果当作 GUI 验收）。

### 证据文件

本目录：`extensions/dsh-for-vscode/evidence/round2-lifecycle-consistency-7bb3bf4/`

- `REPORT.md`、`verification.json`
- `typecheck.log`、`test.log`、`check.log`
- `instance-lifecycle.log`、`instance-lifecycle.json`
- `instance-concurrency.log`、`instance-concurrency.json`
- `linux-test.log`、`linux-check.log`、`linux-concurrency.log`
- `targeted-round2.log`
- `SHA256SUMS`

Round 1 证据目录 `instance-lifecycle-consistency-a8ce084/`、`instance-lifecycle-consistency-fb52f63/`、`ir-remediation-*` 与 canonical `evidence/instance-lifecycle.json`、`evidence/instance-concurrency.json` 未修改。

## F. 遗留问题 / 边界

- **真实 DSH GUI / VS Code 安装验收**：本轮 **NOT_RUN**；不声明已完成 GUI 验收。
- **Linux Windows 专属真实 .cmd/Service 生命周期场景**：CONC.07～09 在 Linux 为 **NOT_RUN**（脚本按设计跳过）；Linux lease 端由 R2-LEASE-A/B/C、CONC.10 覆盖。
- **RV-05**：Launcher 停止前 PID 身份重探到实际 kill 之间仍存在理论 PID 复用 TOCTOU 窗口；未引入内核 Job Object / 句柄所有权证明，沿用既有风险披露。
- **Stop 取消信号路径**：pre-launch Stop 的 cancel marker 写入刻意在 lifecycle Claim 之外、由 launch guard + attempt 级持久 marker 保护，以允许 Stop 在 Start 持有 per-window Claim 时取消初始化阶段的 Start；所有实际破坏性操作（Kill、Launcher Stop、Registry/SecretStorage 删除、RUNNING/Adopt 提交）仍要求 lifecycle fence。该设计是 F1 与 F2 的明确协调点，未放宽 Claim 重入。
- **Linux Lease**：实现依赖同目录硬链接/rename 的 POSIX 语义；若崩溃遗留 owner files，仅作为诊断材料，不授权所有权。未建设独立锁服务。
- 本报告不宣称 FD-C-01 已通过最终验收；需交由独立复核者对最终 Head 再次复核并整合两轮结果。

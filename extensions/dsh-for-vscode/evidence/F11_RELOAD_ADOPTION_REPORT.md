# F11｜跨 VS Code Window Reload 的 DSH 实例接管与 Session / Chat 恢复报告

> 关联：FD-C-01 / Issue #17 / PR #18（OPEN / Draft，原分支
> `feat/c3-workspace-binding-dynamic-sync-20261221`）。
>
> 本轮目标是在不降低实例身份校验、不修改 T-F 行为、不重建 DSH Web UI、不改变 iframe
> 集成架构的前提下，让同一个逻辑 VS Code 窗口在整窗 Reload / 原生 Open Folder 后重新接管
> 自己原来的 DSH 实例，并恢复原 Session 与 Chat 历史。
>
> 本报告是**实施者报告**，不是独立复核结论。未声称已通过独立验收，也未合并 PR、转 Ready、
> 打 Tag 或发布。
>
> 独立复核整改轮（F11-R01–R04）的最新结果见 **R 节**；B 节保留初始 F11 实施轮的历史证据。

## 0. 交付摘要

| 项目 | 值 |
| --- | --- |
| PR base（main） | `35530a113eb23e5a944c1662bda25e4dfb043403` |
| 初始 F11 实施 Base SHA（PR #18 开始时 Head） | `6b6659aa34e4f26220dc732be73e3c7ec359c89c` |
| 初始 F11 实施提交 | `e73ab87a5df37131dab41334d6a5b3f4ae88e88a` |
| R01–R04 整改 Base SHA（整改开始前 Head） | `20936097538097812516135b55303a489d37232c` |
| 整改修复 + 验收脚本提交（实际 GUI 测试 Head） | `3ba95f40e35e629e88551297337431ec7a76b96e` |
| 整改证据提交 | `2511eee2a421ab533ff63a452f8172acffd2beba`；日志编码规范化 `c3005802fe528c1908ffc550a1a4477682a41008` |
| 整改证据目录 | `extensions/dsh-for-vscode/evidence/f11-remediation-3ba95f4/` |
| 目标分支 | `feat/c3-workspace-binding-dynamic-sync-20261221`（PR #18 原分支） |
| 环境 | Windows NT 10.0.26300.0（win32-x64）、VS Code 1.151.1、Node v24.18.0、pnpm 10.34.10；初始轮 DSH 0.3.0-rc.2，整改轮 DSH 0.2.2-rc.5（pinned） |
| 整改后主要结果 | 干净 VSIX T-J 16/16；干净 VSIX T-F 24/24；extension unit 503 passed / 5 skipped；真实 DSH lifecycle 15/15（pinned 0.2.2-rc.5，C1.02 PASS）；真实跨进程并发 12/12 |

本轮没有修改 `main`，没有合并 PR、转 Ready、打 Tag、发布，也没有修改 CA Mode、ThemeSync、
Skill 编辑器或其他无关功能。没有引入新的全局服务、DSH Runtime 或独立 Theme Manager。

## R. 独立复核整改（R01–R04）

### R.0 状态区分

| 层级 | 状态 | 说明 |
| --- | --- | --- |
| 产品实现 | **PASS** | R02 / R03 已定点修复；R01 经真实版本分析确认 0.2.2 与 0.3.0 的选择机制一致，无需兼容分支 |
| 自动测试 | **PASS** | 单元 503 passed / 5 skipped；生命周期 15/15；并发 12/12 |
| 真实 GUI | **PASS** | 干净提交生成的 VSIX + 隔离 profile；T-J 16/16、T-F 24/24（DSH 0.2.2-rc.5）；DSH 0.3.0-rc.2 T-J 回归 16/16 |
| 独立验收 | **NOT_RUN** | 以下均为实施者本地证据，不构成独立复核通过 |

### R.1 F11-R01：正式支持版本兼容性

1. **0.2.2-rc.5 实际前端机制**：检查 pinned
   `@deepseek-ai/dsh-client-ui-workspace@0.2.2-rc.5/lib/client.js`
   （SHA-256 `3ff4116dc91b7dc5cc57e7672e0d7935f992b339be3444a7a72992df218765ba`）。
   0.2.2 的 `UiWorkspaceService` 使用
   `createSnapshotStore({}, { persist: { name: "dsh.sessions.current" } })`，并在
   `replaceMain()` 中写入 `{ sessionId: reference.sessionId, ...(subagentAddress?) }`。
2. **Key、JSON 结构和初始化时机**：Key 与 0.3.0 相同，均为
   `localStorage["dsh.sessions.current"]`；主键均为 `sessionId`（0.2.2 额外支持可选
   `subagentAddress`）。两者都在模块初始化时同步执行 `localStorage.getItem` +
   `JSON.parse` 再水合；`restoreSelection()` 在 workspace/session 列表挂载后读取
   `selection.getSnapshot()`。因此 adapter 在 DSH 入口启动前写入
   `{"sessionId": ...}` 的 bootstrap 对 0.2.2 同样有效。
3. **真实 0.2.2 恢复测试**：在干净 checkout、干净 VSIX、DSH 0.2.2-rc.5 环境重新执行 T-J。
   16/16 PASS；原 DSH PID、instanceId、windowId、Session ID 与 Chat 历史 token 均保持不变；
   扩展日志出现 `activation-adoption=adopted` → `session.restore-requested` →
   `session.restore-confirmed`。证据见
   [`f11-remediation-3ba95f4/tj-dsh-0.2.2-clean-vsix/`](f11-remediation-3ba95f4/tj-dsh-0.2.2-clean-vsix/)。
4. **是否需要兼容实现**：Key、JSON 结构、初始化时机均与 0.3.0 一致，因此**没有新增版本分支或
   Key 切换逻辑**；仅在 `local-adapter.ts` 注释中记录 0.2.2-rc.5 / 0.3.0-rc.2 双版本已核实，
   避免未来误以为只支持 0.3.0。
5. **支持版本范围**：`SUPPORTED_DSH_SERIES` 仍为 `0.2.2`，未扩大、未缩小。旧 C1.02 版本探针
   失败是初始轮误用机器默认 0.3.0 所致；整改轮用 pinned 0.2.2-rc.5 重跑生命周期，
   **C1.01–C1.15 为 15/15 PASS**。

### R.2 F11-R02：Session Store 严格存在性检查

修改 `extensions/dsh-for-vscode/src/instance/session-store.ts`：

- 目录名匹配不再直接返回 exists；对每个匹配目录只读取目录项/元数据，要求存在
  `session.jsonl[.zstd]` 或 `session.vN.jsonl[.zstd]`（`N >= 1`）的**非空常规文件**。
- 空目录返回 `session-directory-empty`；目录有内容但没有规范日志名返回
  `session-log-missing`；规范日志名为目录、符号链接或零长度返回
  `session-directory-incomplete`；均视为不可恢复。
- 旧文件型布局 `<encodedId>.jsonl` / `.jsonl.zstd` / `.jsonl.gz` / `.json` 与
  `<encodedId>` 文件继续保留。
- 扫描上限覆盖项目目录、Session 目录及其内部条目；超限仍返回
  `session-store-scan-limit`。不打开、不读取、不修改任何 Session 日志内容。

新增/更新测试见 `test/unit/session-store.test.ts`：正常目录 + 日志、嵌套目录、空 Session
目录、缺少规范日志、零长度/非普通文件不完整目录、正常旧格式文件、项目级与 Session 日志内部
条目超扫。无法证明有效时均返回具体不可恢复原因；`manager.restorableSession()` 会透传该原因并
记录 `instance.session.restore-unavailable`。

### R.3 F11-R03：窗口身份降级安全性

修改 `extensions/dsh-for-vscode/src/instance/window-identity.ts`：

- 保留 `VSCODE_IPC_HOOK` 优先机制；只有携带每次主进程运行 GUID 的 `VSCODE_IPC_HOOK` 才把
  `windowId` 派生为跨 Reload 稳定身份（`reloadStable = true`，source 为
  `vscode-log-uri`）。
- 移除 `VSCODE_PID` 与 log-run 名作为主进程运行标记的降级使用。缺少 `VSCODE_IPC_HOOK` 时，
  无论 PID / log-run 名 / window 编号是否相同，都退化为 `vscode-session-id`（`reloadStable =
  false`），不宣称跨重启身份。`VSCODE_PID` 仅作为诊断字段保留，不参与身份计算。
- `reloadStable = false` 时当前 `windowId` 就是 renderer session id，旧 Reload 记录无法匹配；
  未扩大候选匹配范围，也未修改进程身份校验、Claim 或生命周期机制。
- `extension.ts` 记录 `windowIdentityReloadStable`，并在缺少 IPC hook 时记录
  `main-process-run-marker-unavailable`，不再把仅凭 log 路径/PID 的降级描述为稳定窗口身份。

测试见 `test/unit/window-identity.test.ts`：同一 PID 被复用且 log-run / window 号相同但 renderer
session 不同时 identity 不同；相同 log-run 与 window 号不构成跨重启证明；并验证此时
`chooseRestorable()` 拒绝接管上一次 Reload 的记录。

### R.4 F11-R04：绑定干净提交 VSIX 的真实 GUI 证据

在独立 detached git worktree 中检出实际测试 Head `3ba95f4…`，`pnpm install
--frozen-lockfile` 后构建和打包；测试执行前 `git status --porcelain` 为空。T-F 也在恢复
证据输出后的同一干净 Head 上重新运行。VSIX 通过隔离 profile 的 `--install-extension` 安装，
启动 VS Code 时未使用 `--extensionDevelopmentPath`。

| 项目 | T-J（DSH 0.2.2-rc.5） | T-F（DSH 0.2.2-rc.5） | T-J 回归（DSH 0.3.0-rc.2） |
| --- | --- | --- | --- |
| Base SHA | `35530a11…` | `35530a11…` | `35530a11…` |
| 实际测试 Head SHA | `3ba95f40…` | `3ba95f40…` | `3ba95f40…` |
| 执行前 `git status --porcelain` | 空 | 空 | 空（每次运行前恢复证据文件） |
| VS Code | 1.151.1 | 1.151.1 | 1.151.1 |
| DSH | 0.2.2-rc.5 | 0.2.2-rc.5 | 0.3.0-rc.2 |
| VSIX SHA-256 | `0d79d25d73ba4dd96ac64b4af5c449d2e02783fb8b6b7a6207ac48f8dbffc9e3` | 同左 | 同左 |
| VSIX 内 `extension.js` SHA-256 | `b1d7a79b…` | 同左 | 同左 |
| 安装后 `extension.js` 匹配 VSIX 条目 | 是 | 是 | 是 |
| 初始 / 最终 DSH PID | `69416` / `69416` | `18764` / `18764` | `51988` / `51988` |
| instanceId | `463edd17b5f53286934f7c0e` | `3a7944fd3cdf3fca140110e8` | `9480361cd840666dd0f3b5ec` |
| windowId | `vw-1654ac56618071439f83e4e1` | `vw-e670396f4d4aae4c66648e9b` | `vw-2cd88e7b98f0e3c806cc64d8` |
| Session ID | `session-3a9782d2-8499-4755-ad88-938c6c53eaeb` | `session-02e17e17-1119-496e-85e4-504f7da534fb` | `session-9a418a39-e282-4002-8171-f54217c8a912` |
| Chat 历史 token | `TJ-HISTORY-9e742286-0dc1-439e-8123-d0af7f37e821` | `TF-HISTORY-01aac244-00a2-452c-b6f1-3dd899a6e440` | `TJ-HISTORY-4e2c8c07-6087-417b-92c1-c6aa518181ee` |
| 结果 | 16/16 PASS | 24/24 PASS | 16/16 PASS |

完整测试日志与诊断 JSON：

- 汇总：[`f11-remediation-3ba95f4/clean-vsix-evidence.json`](f11-remediation-3ba95f4/clean-vsix-evidence.json)
- T-J 0.2.2：[`diagnostic.json`](f11-remediation-3ba95f4/tj-dsh-0.2.2-clean-vsix/diagnostic.json)、
  [`extension-output.log`](f11-remediation-3ba95f4/tj-dsh-0.2.2-clean-vsix/extension-output.log)、
  [`run.log`](f11-remediation-3ba95f4/tj-dsh-0.2.2-clean-vsix/run.log)、
  [`stdout.log`](f11-remediation-3ba95f4/tj-dsh-0.2.2-clean-vsix/stdout.log)
- T-F 0.2.2：[`diagnostic.json`](f11-remediation-3ba95f4/tf-dsh-0.2.2-clean-vsix/diagnostic.json)、
  [`extension-output.log`](f11-remediation-3ba95f4/tf-dsh-0.2.2-clean-vsix/extension-output.log)、
  [`run.log`](f11-remediation-3ba95f4/tf-dsh-0.2.2-clean-vsix/run.log)
- T-J 0.3.0 回归：[`diagnostic.json`](f11-remediation-3ba95f4/tj-dsh-0.3.0-clean-vsix/diagnostic.json)
- 生命周期：[`instance-lifecycle.json`](f11-remediation-3ba95f4/lifecycle-dsh-0.2.2/instance-lifecycle.json)、
  [`run.log`](f11-remediation-3ba95f4/lifecycle-dsh-0.2.2/run.log)
- 构建/打包：`build.log`、`package-vsix.log`；可复现命令见
  [`f11-remediation-3ba95f4/README.md`](f11-remediation-3ba95f4/README.md)

### R.5 整改轮测试汇总

| 层级 | 命令 / 证据 | 结果 |
| --- | --- | --- |
| 单元 | `pnpm exec vitest run extensions/dsh-for-vscode/test/unit` | 36 passed / 1 skipped 文件；503 passed / 5 skipped 测试 |
| 类型检查 | `pnpm run typecheck` | PASS |
| 范围 Lint | `pnpm exec biome check extensions/dsh-for-vscode/src extensions/dsh-for-vscode/test/unit scripts/dsh-for-vscode/f10-tf-tj-gui-acceptance.mjs` | PASS；仅 2 条既有 warning |
| 干净 VSIX T-J（0.2.2-rc.5） | 隔离 profile + pinned DSH | 16/16 PASS |
| 干净 VSIX T-F（0.2.2-rc.5） | 同一干净 Head | 24/24 PASS |
| 干净 VSIX T-J（0.3.0-rc.2） | 回归对照 | 16/16 PASS |
| 真实 DSH 生命周期 | pinned DSH 0.2.2-rc.5 | 15/15 PASS（C1.02 PASS） |
| 真实跨进程并发 | `instance-concurrency.mjs --no-evidence` | 12/12 PASS |

### R.6 非目标与范围核对

- 未修改 `main`、未合并 PR、未转 Ready、未打 Tag、未发布；PR #18 保持 OPEN / Draft，
  Issue #17 保持 OPEN。
- 未修改 Instance Manager 架构、进程身份校验、Claim / lifecycleEpoch 机制。
- 未修改 T-F 产品实现或检查项；T-F 仅在干净 Head 上按原脚本重跑。
- 未修改 ThemeSync、Local Bridge 协议、Webview / iframe 架构、CA Mode 产品功能。
- 未修改 DSH 支持版本范围；当前支持系列仍为 `0.2.2`。
- 修复仅限 `session-store.ts`、`window-identity.ts`、`extension.ts`、`local-adapter.ts`
  注释、相关单元测试与验收脚本的启动/证据采集接线。

### R.7 独立验收限制

以上 PASS 均为实施者本地执行结果。独立复核本轮状态为 **NOT_RUN**；PR #18 仍为
OPEN / Draft，不能把本报告当作独立验收通过。初始轮 B 节的 0.3.0-rc.2 证据保留用于历史追溯，
不代表本轮干净 VSIX 绑定；本轮绑定以 R.4 与
[`f11-remediation-3ba95f4/clean-vsix-evidence.json`](f11-remediation-3ba95f4/clean-vsix-evidence.json) 为准。

## A. 实施报告

### A.1 根因分析

#### A.1.1 改动前的生命周期

`Extension Activation → Window Identity → Instance Discovery → chooseRestorable → adopt →
ensureInstance → Session Restore → Chat Restore`：

1. `extension.ts` 以 `String(vscode.env.sessionId)` 作为 `windowId` 传给 Manager，以
   `process.pid`（Extension Host 进程）作为 `windowProcessId`。
2. `manager.adopt()` 扫描本扩展的持久化记录，交给 `chooseRestorable()` 选择候选。
3. 旧 `chooseRestorable()` 接受 `record.workspaceKey === 当前 workspaceKey` **或**
   `record.windowId === 当前 windowId` 的记录；`canAdopt()` 还允许接管“拥有窗口进程已被证明
   死亡”的**其他窗口**记录。
4. `adopt()` 在每实例 Claim 下重新读取记录并用 `verifyInstance()` 验证 DSH 进程身份、监听
   端口和启动 Token。
5. 找不到候选时，`ensureInstance()` 进入 `startOwnHost()`，创建新的 `instanceId`、新的
   `DSH_HOME`、新 Session 和新 adapter 端口/Origin。
6. Session ID 由 DSH Web UI 在 `localStorage["dsh.sessions.current"]` 保存；Chat 历史由
   DSH 的 Session 日志保存，根本不在 Webview 的 DOM/状态里。

#### A.1.2 各身份信息的真实归属

| 信息 | 归属 | 变化 / 局限 |
| --- | --- | --- |
| `vscode.env.sessionId` | VS Code renderer / Extension Host **会话** | 每次整窗 Reload / 原生 Open Folder 都会变化；不是窗口身份 |
| `windowProcessId`（原 `process.pid`） | 当前 Extension Host 进程 | Reload 后旧进程退出、新进程启动；不是窗口身份 |
| `workspaceKey` / `workspaceFolders` | Workspace | Open Folder 时变化；同一 Workspace 被两个窗口打开时相同；不能作为唯一归属依据 |
| 旧实例记录的 `windowId` | 原本被写成 `vscode.env.sessionId` | Reload 后记录中的旧值与新 Host 的会话 ID 不同 |
| DSH 服务 PID + 创建时间 + 可执行文件 + 命令行 + 实例目录 | DSH 进程身份 | 原有校验保留；PID 可能被 OS 复用，必须与创建时间交叉验证 |
| 监听 `127.0.0.1:<port>` 的实际进程 | DSH 服务 | 原有 `probeListener` / `inspectAuthority` 校验保留 |
| 启动 Token / Cookie | SecretStorage 与 adopter 内部 | 原有“只在 SecretStorage、日志不泄露”约束保留 |
| `instanceId` / `DSH_HOME` | 一个受管 DSH 实例 | Reload 后仍保持同一实例；新启动则产生新实例、新 Session |

#### A.1.3 为什么 `chooseRestorable()` / `adopt()` 找不到旧实例

T-J 的原失败证据（已归档在 F10 历史证据中，不能作为本轮结果）：

- 旧 DSH PID `66416` 仍存活；
- 扩展启动了新 DSH PID `54552`；
- `extension.activation-adoption {"status":"none"}`；
- 旧 `windowId`（当时等于旧 `vscode.env.sessionId`）与新 `windowId` 不匹配；
- 原生 Open Folder 后 `workspaceKey` 从 project-a 变为 project-b；
- 旧 DSH 的 `windowProcessId`（旧 Extension Host）已经死亡。

新 Host 的 `windowId`、`workspaceKey`、`windowProcessId` 与旧记录三者都不相等，因此
`chooseRestorable()` 返回空，`adopt()` 返回 `none`，`ensureInstance()` 走新启动路径。
每实例 Claim 和 Token 校验都正确，但它们只在记录被选中后才执行；**选择阶段的身份缺失**
才是直接根因。

另外，原“接管其他窗口已死亡进程的孤儿记录”的路径本身也无法证明“旧实例属于当前逻辑
窗口”。本轮按验收要求收紧为**只接管同一稳定逻辑窗口的记录**；其他窗口已死亡的记录仍由
janitor / reaper 清理，但不再被其他窗口复用。

#### A.1.4 Session / Chat 为什么没有恢复

- DSH Session 存储：`<DSH_HOME>/sessions/<projectKey>/<encoded-session-id>/session.v<N>.jsonl[.zstd]`。
- Chat 历史就是该 Session 日志；新 DSH 实例的 `DSH_HOME` 不同，所以旧日志不可见。
- DSH Web UI 启动时从同源 `localStorage["dsh.sessions.current"]` 读取主视图 Session
  （JSON 形如 `{"sessionId":"session-…"}`）。没有该值时，DSH 会在最近 Workspace 中打开或
  创建空白 Session。
- T-J 重建了 Webview，且新实例使用了新的 adapter 端口/Origin；旧 Origin 的 localStorage
  不能被新 iframe 读取。
- 旧实现没有把 B 侧（ca-mode）已经通过 workspace ack 上报的 Session ID 持久化，也没有在
  Webview 重建的首次加载前把该 Session 写回 DSH 自己的选择指针。
- 声明“接管成功”不能等价于“Session 恢复成功”，更不能等价于“Chat 历史恢复成功”。本轮
  把三者分开验证。

#### A.1.5 Claim 能保护什么、不能证明什么

- 每实例 Claim（Windows named mutex）能串行化同一实例的 adopt / stop / cleanup，并在
  进程崩溃后自动回到 abandoned 状态。
- 每窗口生命周期 Claim + `lifecycleEpoch` 能串行化生命周期操作并挡住旧 Host 的过期写入。
- 但在改动前，生命周期 Claim 的槽位也由 `sessionId` 派生，Reload 前后旧/新 Host 使用不同
  槽位，跨 Reload 的生命周期串行化不完整。
- Claim 本身不能证明“记录属于哪个逻辑窗口”。如果选择逻辑仍按 `workspaceKey` 或过宽的
  `windowId`，两个窗口可以各自选中错误记录；Claim 只能保证它们不同时写同一记录，不能
  阻止错误归属。因此必须同时修正身份选择与 Claim 槽位。

### A.2 最终身份关联方案

#### A.2.1 VS Code 可提供的稳定信息

对本机安装的 VS Code 1.151.1，使用一个临时探针扩展验证了以下事实：

- Extension 的 `context.logUri` 具有结构
  `<user-data>/logs/<main-run>/window<N>/exthost/<extension-id>`。
- 同一窗口执行 `Developer: Reload Window` 后，`context.logUri` 的 log-run 目录和
  `window<N>` 均保持不变；`vscode.env.sessionId` 与 Extension Host PID 都变化。
- 执行原生 `File: Open Folder...` 复用同一窗口时，log-run 和 `window1` 同样保持不变。
- 同一主进程内的两个 VS Code 窗口使用不同的 `window<N>`（实测 `window1` /
  `window2`）；`window<N>` 来自 BrowserWindow，重建 renderer 不会重建这个逻辑窗口标识。
- 主进程的 `VSCODE_IPC_HOOK` 含有本次主进程运行的随机 GUID；同一窗口 Reload 前后不变，
  主进程重启后变化。这为“窗口号在主进程重启后不重复”提供了第二层隔离。

VS Code 没有向 Extension API 暴露 renderer PID、window-config UUID 或一组“窗口 ID”查询
接口；这些内部值不作为本轮依赖。

#### A.2.2 方案对比

| 方案 | 稳定性 | 多窗口隔离 | 跨 Reload | 结论 |
| --- | --- | --- | --- | --- |
| 继续用 `vscode.env.sessionId` | 差（Reload 必变） | 不能区分旧/新 Host | 否 | 拒绝 |
| 用 `workspaceKey` / workspace storage | 随 Workspace 变化 | 同 Workspace 多窗口冲突 | 部分 | 仅作诊断，不作所有权依据 |
| 用 Extension Host PID / 创建时间 | 每次 Reload 变化 | 可区分 Host | 否 | 仅用于“当前 Host”与过期 Host 判断 |
| 用 renderer PID / window-config UUID | 平台内部值 | 强 | 强 | Extension API 不可获得；不采用 OS 枚举/原生补丁 |
| 用 Webview `getState` 作为窗口令牌 | Webview 未解析时不可得；状态作用域不确定 | 需要额外协议 | 有风险 | 不作唯一身份 |
| 用 `context.logUri` 的 `window<N>` + 主进程 run 标记 | 实测稳定 | 强（不同窗口号） | 是 | **采用** |

#### A.2.3 最终 ID

新增纯函数模块 `src/instance/window-identity.ts`：

- 从 `context.logUri.fsPath` 解析最后的 `<log-run>/window<N>/exthost/...`。
- `mainRun` 取 `VSCODE_IPC_HOOK` 的 sha256 前缀；没有时退化为 `VSCODE_PID`；再没有时
  退化到 log-run 名。
- `id = "vw-" + sha256("window-identity-v1" + mainRun + logRun + windowN).slice(0, 24)`。
- 解析失败时退化为 `sessionId`，`source = "vscode-session-id"`，并记录
  `extension.window-identity.fallback`；此退化路径**不声称**跨 Reload 身份，避免“猜测即
  接管”。

身份来源也持久化到记录（`windowSessionId`、`windowIdentitySource`），以便诊断；它不参与
“稳定身份”以外的安全判断。

#### A.2.4 记录与迁移

`InstanceRecord` 新增：

- `windowSessionId?: string | null`：当前 renderer 会话 ID（诊断 / 旧记录迁移用，不是稳定
  身份）；
- `windowIdentitySource?: string | null`：身份来源；
- `activeSessionId?: string | null`：最近一次经校验的 workspace ack 上报的 DSH 主视图
  Session ID。

Manager 选项新增 `windowSessionId`、`windowIdentitySource`、`legacyWindowId`。

旧记录（上一版把 `windowId` 写成 `vscode.env.sessionId`）的迁移规则：

- 仅当 `legacyWindowId`（即当前 `vscode.env.sessionId`）与记录 `windowId` 相等时接受；
- `canAdopt` / `chooseRestorable` / `janitorDecision` 都通过
  `windowIdMatches({ windowId, legacyWindowId })` 复用同一规则；
- adopt 提交时把 `windowId` 改写为稳定 ID，同时写入 `windowSessionId` /
  `windowIdentitySource`。

因此，同一 renderer 会话内（例如扩展更新后的 Extension Host Restart）可以迁移；若在迁移
前发生整窗 Reload，旧会话 ID 已不可获得，则该记录不被接管，按 fail-closed 留给
janitor / reaper 清理。这是本轮明确保留的升级限制，而不是通过放宽匹配来掩盖。

#### A.2.5 选择与所有权规则

- `chooseRestorable` 不再读取 `workspaceKey` 作为候选条件；只按稳定窗口身份筛选，稳定
  匹配优先于 legacy 匹配，其次按 heartbeat 排序。
- `canAdopt` 只允许本窗口记录；**不再接管其他窗口的“已死亡窗口”记录**。其他窗口的
  孤儿仍可由 janitor 清理，但不会变成当前窗口的 Session/Chat。
- adopt 在每实例 Claim 下重新运行身份、状态和 Owner 校验：
  - 记录 Owner 必须是本扩展；
  - 记录 `windowId` 必须匹配当前稳定窗口（或当前会话的 legacy ID）；
  - 记录状态不能是 `STOPPED` / `STALE`；
  - 如记录不是 `DORMANT`，记录的 `windowProcessId` 必须就是当前 Host，或经进程探测证明
    已死亡；返回 `true`（存活）或 `null`（未知）都拒绝，避免两个同窗口 Extension Host
    同时拥有一个实例。
  - `DORMANT` 是旧 Host 的显式交接状态，允许在旧进程仍短暂退出时被新 Host 接管。
- 同一稳定窗口内，旧 Host / 新 Host 共用同一个 lifecycle Claim 槽位；旧 Host 的过期写入
  继续被 `lifecycleEpoch` 挡住。

#### A.2.6 第二层安全：Stop / Janitor 的所有者校验

稳定 `windowId` 让旧/新 Extension Host 共享同一窗口身份，因此仅靠“窗口匹配”不足以阻止
旧 Host 对已接管实例执行 Stop。本轮在以下路径加入 `liveOtherHostOwner` 判断：

- `signalStopToOwnedRecords`：旧 Host 无法把新 Host 的 RUNNING/STARTING 记录改成
  `STOPPING`；
- `stop()`：如果本窗口仅剩“被其他存活 Host 拥有”的记录，直接 `leave`（`owner-alive`），
  不获取生命周期 Claim、不碰 launcher；
- `stopRecord`：在每实例 Claim 下 fresh read 后，若记录仍由其他存活 Host 拥有，返回
  `leave`（`owner-alive`），不杀进程、不改写记录；
- `reapStaleInstances`：janitor 不处理仍由其他存活 Host 拥有的记录；
- `stopRecord` / `signal` / janitor 对 `DORMANT` 放行，对已死亡 Owner 放行，对未知
  liveness 拒绝（fail closed）。

该检查使用记录的 `windowProcessId` 与当前 Host 进程身份交叉，而不是只用稳定
`windowId`；因此一个窗口的两个 Host 不会互相破坏所有权。

### A.3 修改文件清单

产品实现：

- `extensions/dsh-for-vscode/src/instance/window-identity.ts`（新增）：稳定逻辑窗口身份；
- `extensions/dsh-for-vscode/src/instance/session-store.ts`（新增）：只读 DSH Session
  存储存在性校验与 DSH 路径段编码；
- `extensions/dsh-for-vscode/src/instance/contracts.ts`：记录字段、Session ID 安全校验；
- `extensions/dsh-for-vscode/src/instance/identity.ts`：`windowIdMatches`、同窗口 adopt、
  legacy 迁移、janitor 规则；
- `extensions/dsh-for-vscode/src/instance/manager.ts`：身份注入、adopt 所有者校验、
  `rememberSession` / `restorableSession`、Stop / janitor 所有者守卫、诊断字段；
- `extensions/dsh-for-vscode/src/instance/record-validation.ts`：新增可选字段校验；
- `extensions/dsh-for-vscode/src/extension.ts`：计算并向 Manager 注入逻辑窗口身份与日志；
- `extensions/dsh-for-vscode/src/chat/chat-view.ts`：持久化 ack 中的 Session ID、在
  Webview/Adapter 重建时选择恢复入口、恢复确认/失败诊断与用户可见警告；
- `extensions/dsh-for-vscode/src/transport/local-adapter.ts`：`resumeUrl`、仅入口 Secret
  可达的 Session 选择 bootstrap 页面（写入 DSH 自己的 localStorage 指针并重定向到未修改的
  DSH 入口）；
- `extensions/dsh-for-vscode/src/workspace/sync.ts`：暴露最近一次已校验 ack 的 Session
  ID（只读、无副作用）。

测试与验收脚本：

- 新增 `test/unit/window-identity.test.ts`、`session-store.test.ts`、
  `manager-session-restore.test.ts`；
- 更新 `identity.test.ts`、`local-adapter.test.ts`、`manager-concurrency.test.ts`、
  `chat-view-lifecycle.test.ts`、`manager.test.ts`、`manager-stop-semantics.test.ts`、
  `manager-start-failure.test.ts`、
  `instance-lifecycle-consistency.test.ts`、`instance-lifecycle-round2.test.ts`、
  `instance-lifecycle-round3.test.ts`；
- 更新 `scripts/dsh-for-vscode/instance-concurrency.mjs` 与
  `instance-concurrency-worker.mjs`，把原来“B 接管另一个窗口的孤儿记录”改为同一逻辑窗口
  两个 Extension Host 的接管竞态。

证据 / 报告：

- 新增 `evidence/f11-*`；
- 新增本报告。

### A.4 Session / Chat 恢复实现

#### A.4.1 Session ID 持久化

ca-mode B 侧在每次 workspace ack 中携带主视图 Session ID；原有 `WorkspaceSync` 仅在内存
里记录。本轮在 `ChatView` 的 adapter workspaceBridge `ack` 包装中：

1. 只在 `acceptAck` 返回 204 后读取 `WorkspaceSync.lastAcceptedSessionId()`；
2. 只在非空、且通过 `isSafeSessionId` 校验时调用
   `manager.rememberSession(sessionId)`；
3. `rememberSession` 通过 Claim 保护的 `touchRecord` 写入
   `activeSessionId`，同一 ID 不重复写；
4. 写入会连同心跳更新，不重启 DSH、不重建 Webview、不改变 Session。

#### A.4.2 Webview 重建时恢复选择

新 Webview / 新 adapter 产生新 frame URL 时，`DshChatView.chooseFrameUrl()`：

1. 调用 `manager.restorableSession()`；
2. 检查 `record.activeSessionId` 在已接管实例的 `<DSH_HOME>/sessions` 中是否真实存在
   （只读遍历，限制深度和条目数；不创建、不打开 Session 日志）；
3. 存在时通过 `adapter.resumeUrl(sessionId)` 把入口 URL 加上
   `__skill-studio-resume-session` 标记；
4. `LocalAdapter` 只在**带入口 Secret 的 `/` 或 `/index.html` 导航**上返回一个同源
   bootstrap HTML：写入 `localStorage["dsh.sessions.current"] = {"sessionId": …}`，再
   `location.replace` 到未修改的 DSH 入口；
5. DSH 自己的 Web UI 在启动前从 localStorage 恢复主视图 Session，随后 normal bridge
   ack 上报同一个 Session ID；
6. `DshChatView` 收到匹配的 ack 后记录 `dshChat.session.restore-confirmed`；如首条非空
   ack 的 Session 与期望不一致，记录 `dshChat.session.restore-failed` 并给出原因，而不是
   声称恢复成功。

已有 Webview 不会因为 visibility change 被重新导航：`frameUrl` 与 `frameAdapter` 绑定，
只有新 Webview 或新 adapter 才重新选择入口 URL。

#### A.4.3 失败报告，不伪造恢复

- Session 存储缺失 / 不可读 / 不存在 / ID 非法：`restorableSession` 返回具体原因；
  ChatView 记录 `dshChat.session.restore-unavailable` 并显示警告，随后让 DSH 走正常默认
  路径。不会把“新 Session 已显示”写成“恢复成功”。
- 恢复请求发出后超时仍无 Session ack：记录
  `dshChat.session.restore-failed`（`no-session-observed`）并警告。
- 首条非空 ack 与期望不同：记录
  `dshChat.session.restore-failed`（`session-mismatch`）并警告。
- 不复制消息、不读取/伪造旧 Chat DOM、不创建一个空 Session 来制造恢复假象。真实 Chat
  历史仍由原 DSH 实例的 Session 日志提供。

### A.5 安全性与非目标核对

保留并验证：

- **Process Identity**：PID + 创建时间 + 可执行路径 + 命令行 + 实例目录；PID 复用不能仅凭
  PID 通过。
- **Instance Ownership**：只接管本扩展记录、本逻辑窗口、且旧 Host 已死亡或已 `DORMANT`
  的实例；只接管仍存活且身份/Token/监听验证通过的旧实例。
- **Claim 原子性**：每实例 Claim 的 adopt/stop/cleanup 仍在同一临界区；生命周期 Claim 在
  稳定窗口 ID 下跨 Reload 共享；launch guard 继续保护未完成的启动。
- **Stale Instance**：旧 Host 的 heartbeat / child-exit / touch / stop / janitor 写入被
  PID 或 lifecycle epoch 挡住；本轮额外挡住旧 Host 对同窗口新所有者的 Stop。
- **Fail-closed**：未知 Owner liveness、未知 DSH 进程身份、损坏记录、无法解析的身份来源
  都拒绝接管/停止；不通过放宽匹配来“修复”T-J。
- **User-started DSH**：不发现、不认领、不主题化、不停止；只处理本扩展 `OWNER_ID` 记录和
  其受管实例目录。

非目标核对：

- 未修改 T-F 的 Active Root 选择、WorkspaceBinding 规则、Local Bridge revision/ack 协议、
  DSH Session 的 workingDirectory 同步逻辑；共享路径只增加了对已校验 ack 的 Session ID
  读取与持久化。T-F 回归 24/24。
- 未修改 ThemeSync、B 侧主题/会话插件、CA Mode 产品功能。
- 未重建 DSH Web UI、未改变 iframe 架构；adapter 仍把 DSH 文档本身按字节代理，只有入口
  导航可执行一次同源 Session 选择 bootstrap。
- 未引入独立管理器或新服务；新增的是无状态 helper 与现有 adapter/manager 的最小扩展。
- T-F 的既有实现（Active Root 切换和本地桥接同步）未因为本轮而被重新设计。

### A.6 已知限制 / 未解决项

1. **旧版本记录跨 Reload 的迁移限制**：上一版把 renderer `sessionId` 写入 `windowId`；
   若在新版首次接管前已经发生整窗 Reload，当前会话 ID 已变，无法证明旧记录属于当前窗口，
   新版不会接管该记录（fail-closed），旧实例由 janitor / reaper 清理。同一 renderer 会话
   内的 Extension Host Restart 可以迁移。
2. **多窗口 GUI 覆盖面**：真实 GUI 自动化覆盖 T-J（原生 Open Folder 后的同窗口接管）与
   T-F（Active Root 切换）；真实 DSH 的两窗口隔离、Reload 接管和窗口间互不影响由
   `instance-lifecycle` / `instance-concurrency` 真实进程测试覆盖。未另外增加“两个 VS Code
   GUI 窗口同时打开同一 Workspace”的独立自动化脚本；该场景的归属隔离由
   `identity` / `manager-session-restore` 单元测试（同 workspaceKey、不同 windowId）与真实
   两窗口 DSH 隔离测试共同覆盖。
3. **DSH 内部选择键依赖**：恢复使用 `localStorage["dsh.sessions.current"]` 结构；整改轮已
   对正式支持的 0.2.2-rc.5 做源码机制核对与真实 GUI 验证（见 R.1），其 Key / JSON 主键 /
   同步再水合时机与 0.3.0-rc.2 一致。若未来 DSH 改变该内部键，ack mismatch / timeout 会
   显式报告失败，不会伪造成功。仓库既有版本探针期望 0.2.2-rc.5；初始轮 B.2 的失败是误用
   机器默认 0.3.0-rc.2 的环境差异，整改轮以 pinned 0.2.2-rc.5 重跑为 15/15 PASS。
4. **平台 liveness 探针**：Owner / Window 进程存活探测沿用既有 tri-state 实现；无法取得
   liveness 时按 fail-closed 处理。Windows 桌面是本轮验收环境。
5. **测试 harness 波动**：T-F 的一次早期复跑在扩展命令尚未就绪时由脚本提前选择命令面板，
   失败发生在任何产品检查之前；同一构建的后续复跑与最终提交上的复跑均为 24/24。该 harness
   问题不改变 T-F 的产品实现与检查内容。

## B. 测试报告

> 说明：B.1–B.6 记录初始 F11 实施轮（DSH 0.3.0-rc.2）的历史证据。独立复核整改轮
> （R01–R04）的最新测试、干净 VSIX 与 GUI 证据见 R.4 / R.5，以 R 节为准；B 节保留用于追溯。

### B.1 单元测试

命令：

```text
pnpm exec vitest run extensions/dsh-for-vscode/test/unit
```

结果（实施提交工作树，最终一次运行）：

```text
Test Files  36 passed | 1 skipped (37)
Tests       498 passed | 5 skipped (503)
```

关键新增 / 更新的覆盖：

- `window-identity.test.ts`：logUri 解析、Reload 前后稳定、不同窗口号/不同主进程 run 不同、
  与扩展 ID 无关、logUri 缺失时 fail-closed 退化为 sessionId；
- `session-store.test.ts`：真实目录 / 嵌套 Session / 旧文件式布局 / 缺存储 / 缺 Session /
  非法 ID / 扫描上限；
- `manager-session-restore.test.ts`：legacy `windowId` 迁移、仅接管本窗口、未知 Owner
  liveness 拒绝、存活 Owner 拒绝、`activeSessionId` 持久化与可恢复原因、旧 Host Stop /
  direct `stopRecord` 不能停止新 Owner 实例、已死亡前驱仍可停止；
- `identity.test.ts`：同一 workspaceKey 不能被用来选择其他窗口记录、legacy 迁移、janitor
  规则；
- `local-adapter.test.ts`：resume bootstrap 仅在带 Secret 的入口可达、非入口拒绝、非法
  Session ID 拒绝、重定向目标不携带 resume 标记；
- `manager-concurrency.test.ts` / `instance-lifecycle-round2/3`：同窗口两个 Extension Host
  接管竞态、旧生命周期所有者不能覆盖/停止新实例、Claim 串行化；
- `manager-start-failure.test.ts` / `instance-lifecycle-consistency.test.ts`：已有启动失败、
  重载恢复与 dispose/adopt 竞态不回归。

CI 在 Ubuntu 上暴露出测试夹具的跨平台确定性问题：`manager.test.ts` 与
`manager-stop-semantics.test.ts` 使用合成的 `windowProcessId=1111`，而 Windows PID 探针在
Ubuntu 不可用，返回 liveness unknown，被本轮新增的 fail-closed Owner 守卫拒绝。产品代码
没有改变；已在两个夹具的 base options 中显式注入
`probeAlive: async () => false`，声明合成记录中的旧 Owner 已死亡。本地重跑这两个文件为
24/24；完整套件由最终 head 的 CI 再次执行。

### B.2 集成测试（真实 DSH 进程）

命令：

```text
pnpm run test:extension-lifecycle
```

结果（实施提交 `e73ab87…`，实际结果见
[`f11-instance-lifecycle.json`](f11-instance-lifecycle.json) 与
[`f11-instance-lifecycle-summary.log`](f11-instance-lifecycle-summary.log)）：

```text
C1 lifecycle: 14 passed, 1 failed
FAIL C1.02 probe the installed DSH version and CLI compatibility:
     expected 0.2.2-rc.5, got 0.3.0-rc.2
```

解释：

- C1.02 是**既有版本探针**：脚本按仓库支持系列期望 0.2.2-rc.5，本机安装 DSH 为
  0.3.0-rc.2；该失败在本轮改动前就存在，与本轮实例身份/接管逻辑无关。
- 关键的 C1.03～C1.13、C1.14、C1.15 均 PASS。尤其：
  - C1.05 / C1.06：两个窗口各自启动隔离实例且完全隔离；
  - C1.08：跨进程 Owner Claim 冲突阻止接管（fail closed）；
  - C1.09：Extension Host Reload 接管仍存活的实例，reaper 不杀已接管实例；
  - C1.11：被复用的 PID / 外来 listener 清理不会误杀；
  - C1.13：窗口 B 不受窗口 A Stop 影响，并能独立停止；
  - C1.03 / C1.07 / C1.14：用户自行启动的 DSH 不被认领/主题化/停止，只通过自身 handle
    停止。

### B.3 真实跨进程并发测试

命令：

```text
node scripts/dsh-for-vscode/instance-concurrency.mjs --no-evidence
```

结果（见 [`f11-instance-concurrency-run.log`](f11-instance-concurrency-run.log)）：

```text
PASS  CONC.01 Manager B's update survives Manager A's waiting stale merge
PASS  CONC.02 Manager A does not recreate a record deleted under the claim
PASS  CONC.03 a claim-blocked Manager performs no save and no second start
PASS  CONC.04 two Managers racing stopRecord issue exactly one kill
PASS  CONC.05 same-window Extension Hosts race adoption; the loser is refused and cannot stop the winner
PASS  CONC.06 two Managers racing Manager.stop issue exactly one kill
PASS  CONC.10 a cross-process Manager that lost the lifecycle claim cannot persist, stop or clean after a newer epoch
PASS  CONC.11 a cross-process Stop waits for an unfinished Launch Attempt's identity handoff instead of bypassing it
PASS  CONC.07 two real cross-process Starts create one real service, and a third real Stop cleans it
PASS  CONC.08 a real Stop during STARTING before Spawn prevents the child from spawning
PASS  CONC.09 a real Stop before the RUNNING commit stops the real Launcher and Service
PASS  CONC.12 a real cross-process Stop waits for an unfinished real Launch Attempt
```

`CONC.05` 本轮由原来的“B 接管另一个窗口的孤儿记录”改为“同一逻辑窗口两个 Extension Host
竞态接管，只有 B 成功；失败的 C 也不能 Stop 或 Janitor B 的实例”，直接覆盖本轮新增的
同窗口所有权守卫。

### B.4 多窗口 / 多根 / 通知隔离覆盖

| 场景 | 证据 | 结果 |
| --- | --- | --- |
| 两个真实 DSH 窗口各自有实例、完全隔离 | C1.05 / C1.06 | PASS |
| 窗口 B 不受窗口 A Stop 影响 | C1.13 | PASS |
| 同一 Workspace 的多个窗口不能互相选中记录 | `identity.test.ts`（同 workspaceKey 不同 windowId） | PASS |
| 其他窗口的稳定记录（即使 Owner 已死亡）不被接管 | `manager-session-restore.test.ts` | PASS |
| 同一窗口两个 Extension Host 竞态接管只有一个成功 | `manager-concurrency.test.ts` / CONC.05 | PASS |
| 存活 Owner 的实例不能被另一 Host 停止 | `manager-session-restore.test.ts` / CONC.05 | PASS |
| 多根 Workspace 的 Active Root 切换保持 T-F 行为 | T-F 真实 GUI 24/24 | PASS |

说明：没有另外编写“两个 VS Code GUI 窗口同时打开同一 Workspace”的独立自动化脚本；上面的
实现级归属测试与真实两窗口 DSH 集成测试覆盖了核心安全不变量，真实 GUI 证据以 T-J / T-F
为主。

### B.5 真实 VS Code GUI 测试

环境：Windows 10.0.26300.0、VS Code 1.151.1、DSH 0.3.0-rc.2、隔离 user-data-dir。

#### B.5.1 T-J：原生 `File: Open Folder...` 后同窗口接管

脚本（沿用既有 F10 真实 GUI 脚本，未修改 T-F/T-J 的产品实现）：

```text
SSN_F10_TF_TJ_SCENARIO=tj node scripts/dsh-for-vscode/f10-tf-tj-gui-acceptance.mjs
```

结果：`16 passed, 0 failed`，证据：

- [`f11-tj-gui-acceptance/diagnostic.json`](f11-tj-gui-acceptance/diagnostic.json)
- [`f11-tj-gui-acceptance/extension-output.log`](f11-tj-gui-acceptance/extension-output.log)
- [`f11-tj-gui-acceptance/run.log`](f11-tj-gui-acceptance/run.log)
- 截图：[`tj-old-workbench-initial.png`](f11-tj-gui-acceptance/tj-old-workbench-initial.png)、
  [`tj-reused-workbench.png`](f11-tj-gui-acceptance/tj-reused-workbench.png)

本次真实证据（`head=e73ab87…` 的运行）：

- 初始 DSH：PID `23080`、instanceId `1b1db0318ac6094ae482aaf0`、
  Session `session-89d5da60-44ab-45ca-af90-0594433917ee`；
- 原生 Open Folder 后 VS Code 复用同一窗口并整窗 Reload（`same-window-reloaded-in-place`）；
- 扩展激活日志中 `windowId` 前后均为
  `vw-c1f1b6d2512a429b70228fcf`，来源 `vscode-log-uri`；`sessionId` 按预期从旧值变为新值；
- `extension.activation-adoption {"status":"adopted","instanceId":"1b1db0318ac6094ae482aaf0"}`；
- `dshChat.instance.restored`（`reason=verified`，`servicePid=23080`）；
- `dshChat.session.restore-requested` → `dshChat.session.restore-confirmed`，Session 保持
  `session-89d5da60-44ab-45ca-af90-0594433917ee`；
- Chat 历史 token `TJ-HISTORY-6d9efa59-7942-4b18-b2ff-bb56b8d41efc` 重新出现在 DSH DOM；
- 真实 Agent 在 project-b 读取 `tj-only-b.txt`，返回 token
  `TJ-B-ONLY-495dcc2f-9e04-41bf-823c-7610e61b880e`；
- 结束时 registry 只有 1 条存活实例记录，PID 仍为 `23080`，windowId 仍为
  `vw-c1f1b6d2512a429b70228fcf`；
- 说明：VS Code 平台仍重建了 Webview/Extension Host/DSH iframe target（这是平台行为，
  不能声称“Chat 页面未重建”）；本轮修复的是**实例、Session、Chat 历史的连续性**。

`diagnostic.json` 内嵌的 `goalAssessment` 字段是 F10 脚本在整改前硬编码的旧预期，本轮
没有用它作为结论；权威依据是其中的 16 项 `checks` 与扩展输出日志中的
`activation-adoption=adopted`、`session.restore-confirmed`。

#### B.5.2 T-F：Active Root 切换回归

命令：

```text
SSN_F10_TF_TJ_SCENARIO=tf node scripts/dsh-for-vscode/f10-tf-tj-gui-acceptance.mjs
```

结果：`24 passed, 0 failed`，证据：

- [`f11-tf-regression/diagnostic.json`](f11-tf-regression/diagnostic.json)
- [`f11-tf-regression/extension-output.log`](f11-tf-regression/extension-output.log)
- 截图：[`tf-workbench-initial.png`](f11-tf-regression/tf-workbench-initial.png)、
  [`tf-workbench-after-switch.png`](f11-tf-regression/tf-workbench-after-switch.png)

T-F 关键检查（24/24）包括：

- Extension Host / DSH PID / instanceId / Session ID 不变；
- Webview / Shell / iframe 目标保持不变；
- Workspace Binding 切换到 project-b 且 DSH Host 读回一致；
- Chat 历史仍可见；
- ThemeSync 状态健康；
- 真实 Agent 能读取 project-b 的独有文件。

一次早期 T-F 复跑中，测试脚本在扩展命令尚未就绪前就操作命令面板，导致脚本在进入任何
产品检查前报 `the Chat webview shell did not resolve`（失败日志保留在
[`f11-tf-harness-first-attempt.log`](f11-tf-harness-first-attempt.log)）；同一构建的
后续复跑 24/24，最终提交 `e73ab87…` 上的复跑也为 24/24。该日志属于 harness 时序波动，
不计入产品失败，也不作为本轮 PASS 证据。

### B.6 测试结果汇总

| 层级 | 命令 / 证据 | 结果 |
| --- | --- | --- |
| 单元 | `pnpm exec vitest run extensions/dsh-for-vscode/test/unit` | 498 passed, 5 skipped |
| 真实 DSH 集成 | `pnpm run test:extension-lifecycle` | 14/15；唯一失败 C1.02 为既有 DSH 版本不匹配 |
| 真实跨进程并发 | `node scripts/dsh-for-vscode/instance-concurrency.mjs --no-evidence` | 12/12 |
| 真实 GUI T-J | 原生 Open Folder 同窗口接管 | 16/16 |
| 真实 GUI T-F | Active Root 切换回归 | 24/24 |
| 类型检查 | `pnpm run typecheck` | PASS |
| 范围 Lint / Format | `biome check` 对扩展 src/test 与 `scripts/dsh-for-vscode` | PASS（2 条既有 warning，在 `instance-lifecycle-round3.test.ts`） |

本地 `pnpm run lint`（全仓）被工作区里既有的 `.agents/worktrees/*/biome.json` 嵌套配置
阻断，该错误与本轮改动无关；CI 运行时应以干净 checkout 为准，不能把本地这个错误等同于
本轮 lint 失败。

## C. 交付信息

- PR：<https://github.com/odango-chan/skill-studio-next/pull/18>（OPEN / Draft，保持原
  分支）。
- Issue：<https://github.com/odango-chan/skill-studio-next/issues/17>（保持 OPEN）。
- Base：本轮实施前 PR #18 Head
  `6b6659aa34e4f26220dc732be73e3c7ec359c89c`；PR base（main）
  `35530a113eb23e5a944c1662bda25e4dfb043403`。
- 实施提交：`e73ab87a5df37131dab41334d6a5b3f4ae88e88a`
  （`fix(c3): adopt DSH instances across VS Code window reload`）。
- 整改轮 Base SHA（整改开始前 PR #18 Head）：`20936097538097812516135b55303a489d37232c`。
- 整改轮定点修复 + 验收脚本提交（实际测试 Head）：
  `3ba95f40e35e629e88551297337431ec7a76b96e`
  （`fix(c3): harden F11 session store and window identity`）。
- 整改轮证据提交：`2511eee2a421ab533ff63a452f8172acffd2beba`
  （`test(c3): add F11 remediation evidence for R01-R04`）；`c300580` 将 PowerShell
  重定向产生的 UTF-16 日志规范为 UTF-8 并刷新证据哈希。
- 证据 / 报告提交及最终 Head SHA：见 PR #18 的最新 Head / 交付评论；本报告不伪造或预填
  CI 结论。
- Commit 清单：
  - `e73ab87`：产品实现、单元测试、并发/生命周期测试与验收 harness 更新；
  - 后续提交：F11 证据与本报告（以及 PR/Issue 交付说明）。
  - 后续测试夹具修复提交：`manager.test.ts` / `manager-stop-semantics.test.ts` 注入已死亡
    Owner 的确定性 `probeAlive`（产品代码不变）。
  - 整改轮：`3ba95f4`（R02/R03 产品修复、单元测试、T-J/T-F 验收脚本可选干净 VSIX /
    pinned DSH 接线）、`2511eee`（R01–R04 证据）、`c300580`（证据日志编码规范化）、
    本报告更新提交。
- CI：以 PR #18 当前 Head 的 GitHub Actions 结果为准；本报告本地执行了上述命令并记录
  退出码/汇总。未观察到 CI 结果前不标记 CI PASS。
- 未解决问题 / 限制：见 A.6、R.7；独立复核整改轮状态为 **NOT_RUN**。

## D. 验收矩阵

> 说明：本矩阵为初始 F11 实施轮证据（DSH 0.3.0-rc.2）；整改轮干净 VSIX 证据与结果见 R.4 /
> R.5。两者均为实施者本地验证，独立验收仍为 NOT_RUN。

| 验收目标 | 结果 | 证据 |
| --- | --- | --- |
| 原实例正确接管 | **PASS** | T-J `extension.activation-adoption=adopted`、DSH PID `23080` 保持、instanceId 保持、结束仅一条存活记录；[diagnostic](f11-tj-gui-acceptance/diagnostic.json) / [extension-output](f11-tj-gui-acceptance/extension-output.log) |
| 多窗口隔离 | **PASS** | C1.05/C1.06/C1.13 真实 DSH 两窗口隔离与互不影响；`identity` 同 workspaceKey 不同 windowId 单元测试；`manager-session-restore` 其他窗口记录拒绝；无独立双窗口 GUI 脚本（见 A.6 / B.4） |
| Claim 并发安全 | **PASS** | CONC.05 同窗口两 Host 竞态只有 B 成功且 C 不能 Stop；CONC.04/06 真实跨进程 stop 只有一个 kill；R2/R3 Claim/epoch 单元测试；[concurrency](f11-instance-concurrency-run.log) |
| Session ID 恢复 | **PASS** | T-J `session.restore-requested` → `session.restore-confirmed`，前后均为 `session-89d5da60-44ab-45ca-af90-0594433917ee` |
| Chat 历史恢复 | **PASS** | T-J 历史 token `TJ-HISTORY-6d9efa59-7942-4b18-b2ff-bb56b8d41efc` 在重载后的 DSH DOM 中重新可见；历史来自原 DSH Session 日志，不是复制/伪造 |
| T-F 回归 | **PASS** | T-F 真实 GUI 24/24；见 [f11-tf-regression/diagnostic.json](f11-tf-regression/diagnostic.json) |
| T-J 完整复测 | **PASS** | T-J 真实 GUI 16/16；同窗口 Reload 后接管、Session/历史、project-b Agent 读取、单实例均通过 |

补充安全矩阵（非用户要求的七行，但属于本轮验证范围）：

| 补充项 | 结果 | 证据 |
| --- | --- | --- |
| 旧实例已退出 → 正常停止/恢复 | PASS | C1.10/C1.11、R3-SLC-02/03、manager start-failure |
| PID 被复用 | PASS | identity/manager 单元测试 *creation-time mismatch*、C1.11 |
| 实例身份损坏 | PASS | registry/instance-lifecycle SLC-11；fail-closed |
| 两个 Extension Host 同时接管 | PASS | CONC.05、manager F03 同窗口两 Host |
| 用户自行启动的 DSH 不认领/不停止 | PASS | C1.03/C1.07/C1.14 |
| 旧同窗口 Host 不能停止新 Owner | PASS | manager-session-restore 3 项、CONC.05 |
| DSH 版本兼容性探针 | FAIL（既有环境） | C1.02：期望 0.2.2-rc.5，本机 0.3.0-rc.2；不计入本轮用户目标 |

> 本报告仅代表实施者的本地证据；`AGENTS.md` 要求作者不得自我 APPROVE。本轮未进行独立
> 复核，不宣称独立验收通过。PR #18 继续保持 OPEN / Draft，Issue #17 保持 OPEN。

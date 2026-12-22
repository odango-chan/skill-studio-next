# C3 Workspace Binding 动态同步｜真实 DSH 与真实 VS Code 验收证据

## 1. 范围与基线

本证据对应 PR #18、Issue #17 的 C3 Workspace Binding 整改，基于 `main`
`35530a113eb23e5a944c1662bda25e4dfb043403`。

- 上一轮独立复核 Head：`692fa663d4fcaec74fe374f4624383ff1a68a933`
- 最终代码 / tooling Head：`e8ebf08530e8061a67949c69fa21dc618f00104d`
- 证据提交：`21659d74cd1247cfa146b1165b5f45b3227af94a`（相对 `e8ebf08` 仅修改
  `extensions/dsh-for-vscode/evidence/*`）

本轮完成 F06（Host Fence 结果分类、失败重试与 ACK 门控）与 F07（切换 DSH Session 前
先保护旧 Session，MANUAL/FOLLOW 与 external 状态按 Session 隔离），同时回归
F01～F05。它不改变 A/B 产品边界，不把 VS Code Workspace、DSH durable Workspace 与
DSH Session working directory 合并，也不通过重启 DSH 或创建新 Session 绕过同步。
ThemeSync 实现未改动。

## 2. 运行环境

| 项目 | 实测值 |
|---|---|
| 平台 | Windows 11 / win32-x64 |
| DSH（当前安装 Desktop） | `0.3.0-rc.2`（`app.asar`，Electron Node v24.22.3） |
| DSH（pinned） | `0.2.2-rc.5`（Node v24.18.0） |
| VS Code（本机安装） | `1.151.1` |
| VS Code（验收脚本钉住） | `1.150.0`，真实可见 Desktop 窗口；CDP 键盘/鼠标自动化 |
| B 侧 bundle | `dsh/plugins/ca-mode` 经真实 `PluginManager` 安装 |
| C 侧 | 编译后的真实 `WorkspaceBinding`、`WorkspaceSync`、`LocalAdapter`、管理器 |
| 模型/凭据 | 用户已有的只读 model/credential overlay；未复制或修改用户 profile |

GUI 验收使用脚本钉住的 `1.150.0` 以保持与既有 C3 矩阵可比；本机安装版 `1.151.1` 已
由环境检查记录，但未把它表述为已通过 GUI 验收的版本。

## 3. 验收脚本与实现边界

### 3.1 无头 Chrome + 真实 DSH Web Host

`scripts/dsh-for-vscode/workspace-managed-acceptance.mjs`：

1. 启动隔离 `DSH_HOME` 的真实 DSH Web Host；
2. 通过真实 C `PluginManager` 安装 `ca-mode`，确认真实 boot document；
3. 启动真实 `WorkspaceBinding` + `WorkspaceSync` + `LocalAdapter`；
4. 真实 headless Chrome 载入 Local Bridge 代理的 DSH 页面；
5. 在 A 发起真实 Agent 对话，A→B→C 连续切换，同一 Session 内让 Agent 在 B/C
   读取内容不同的 marker；
6. 对 C 发出旧 B revision 的延迟 Host set，确认返回 `409 stale-revision` 且 cwd
   保持 C；
7. 通过 acceptance-only 原生 seam 在 bridge 之外调用真实
   `ctx.workingDirectory.set`，确认进入 `MANUAL`，VS Code 再切换不覆盖，恢复
   FOLLOW 后同步最新 Workspace；
8. 保留 multi-root、失效根、Bridge 断开/重连、只创建同一 Session 的原有场景。

### 3.2 真实可见 VS Code 窗口

`scripts/dsh-for-vscode/gui-chat-acceptance.mjs`：

1. 真实可见 VS Code 1.150.0 Desktop 窗口，CDP 真实键盘/鼠标操作；
2. 真实命令面板打开 DSH Chat，真实 DSH Web UI 中发送消息并等待 Agent 回复；
3. 真实 `code --add` + “Remove Folder from Workspace...” 改变 VS Code 文件夹；
4. 验证 A→B、B→C 后 DSH PID、Chat 历史、marker、最终 cwd；
5. 用 acceptance-only 原生 route 在 bridge 之外改变真实 Session cwd，验证 MANUAL、
   VS Code 切换不覆盖及 Restore Follow；
6. 启动第二个真实可见 VS Code 窗口，验证独立实例、PID 和目标；
7. 清理并扫描证据，确认无凭据/用户路径/仓库路径泄漏。

### 3.3 原生手动路径说明

受控 DSH 的 shipped `standard` Agent preset 不包含 built-in
`working_directory` tool，DSH Web UI 也没有切换当前 Session cwd 的用户控件。因此
人工 UI 切换 cwd 在本受控配置中不可用；验收通过仅在
`SSN_C3_ACCEPTANCE_NATIVE_CWD=1` 时注册的 acceptance-only Host route
`/__skill-studio/ca/acceptance/native-working-directory` 调用 DSH 原生
`workingDirectory.set`（不经过 bridge 请求协调）。正常产品运行不注册该 route。
该路径验证的是真实 DSH 原生 cwd 事件/读回与 MANUAL/FOLLOW，不冒充 DSH UI 手势。

## 4. 结果摘要

| 证据 | DSH / VS Code | PASS | FAIL | NOT_RUN |
|---|---|---:|---:|---:|
| `workspace-managed-dsh-0.2.2.json` | DSH 0.2.2-rc.5 | 16 | 0 | 2 |
| `workspace-managed-dsh-0.3.0.json` | DSH 0.3.0-rc.2 | 16 | 0 | 2 |
| `gui-chat.json` | DSH 0.3.0-rc.2 + 真实可见 VS Code 1.150.0 | 16 | 0 | 0 |

关键实测值（2026-12-22）：

- 0.3.0 C3-03：A→B→C 最终 cwd 为 project-c，Session
  `session-f80b5e93-ee82-4366-8ac3-5d2f1322e407` 不变；C3-03b 真实 Agent
  返回 `PROJECT-C-MARKER`。
- 0.3.0 C3-03c：旧 revision Host set 返回 `409 stale-revision`；Host cwd 仍为
  project-c，当前 revision 为 5。
- 0.3.0 C3-04d：原生 set 返回 200 后进入 MANUAL；VS Code 切换时 Host cwd 保持
  project-b；恢复 FOLLOW 后 revision 12、ACK `applied`、cwd 为 project-c；同一
  Session `session-f80b5e93-ee82-4366-8ac3-5d2f1322e407` 保持。
- 0.2.2 对应结果：C3-03c 同样 `409 stale-revision` / revision 5；C3-04d 同一
  Session `session-ebc808dc-5ba8-461d-a183-2670a42945d5`，FOLLOW 后 revision 12、
  ACK `applied`、cwd project-c。
- 真实 GUI：`source.commit=e8ebf08`，`worktree.dirty=false`，
  `environment.dshVersion=0.3.0-rc.2`，测试时间
  `2026-12-22T05:27:33.863Z`。A→B、B→C 时 DSH PID `66464` 保持不变、Chat 历史
  仍渲染、Agent 分别读到 `PROJECT-B-MARKER` / `PROJECT-C-MARKER`。VS Code 在
  添加/移除文件夹时重启 Extension Host，Webview 页面因此重建
  （`webviewPagePersisted=false`），但管理器按同一 window 成功 adopt 原 DSH 实例，
  DSH PID 不变且 Chat Session/历史保留。
- 真实 GUI MANUAL：原生 set Session
  `session-09be83c9-46d9-488b-bc57-45f473581642` 后 MANUAL revision 3；VS Code
  切换后 Agent 仍读到 `PROJECT-A-MARKER`；Restore Follow 后同步 B，resumeEpoch 2，
  再读 `PROJECT-B-MARKER`。
- 真实 GUI 双窗口：第一个实例 `031197f8e8583a5bd7ae5932` / PID `66464` / target
  project-b；第二个实例 `34b3269a50a6d28c4192c4bb` / PID `26400` / target
  project-d；实例与 PID 均不同。
- 真实 GUI 端口：LocalAdapter `55694`（`adapterOrigin`），managed DSH 服务端口
  `52712`（`upstreamAuthority`）。

## 5. 并发与一致性验证

- F01（既有）：Host 按 Session 串行化，记录程序预期目标；通过 DSH 原生 event seq
  去重/乱序过滤，非预期 cwd 事件会记录 external 并 abort 正在进行的 native set；
  读回与 request state 共同决定 ACK，禁止把过期请求成功当作当前成功。
- F02（既有）：Revision 在同一 C lifetime 内单调；Extension Host reload 后使用
  `bridgeGeneration` + C-issued `revisionIssuedAt` 判断新旧；旧 generation 的延迟
  请求不能覆盖新目标；Host 对同一 Session 的 set 串行并在执行前/后重新验证有效性。
- F03（既有）：新增 Host `/__skill-studio/ca/workspace/fence`；所有不通过 set 应用的
  新状态（含 `UNBOUND` / `UNBOUND_MULTI_ROOT` 的 `apply=false`）推进 Host revision
  fence 并取消旧 native set。被 fence 的 set 若已提交，则恢复 pre-set 目录；真实
  用户变更优先。Runtime 允许并发 state poll，旧 poll 的延迟成功 ACK 不再发送。
- F04（既有）：Bridge 自身 set 的 cwd 事件按 Session 日志精确 `seq` 关联；迟到、重复、
  乱序的旧 Bridge 事件不再误判 MANUAL；新 seq 的真实外部变更仍进入 MANUAL。未采用
  “路径曾经由程序设置过就忽略”的宽松规则。
- F05（既有）：本轮代码变更后重新运行真实可见 VS Code 1.150.0 + DSH 0.3.0-rc.2
  GUI 验收，`gui-chat.json` 记录 `source.commit=e8ebf08`、`worktree.dirty=false`。
- F06（本轮）：`fenceHost()` 返回 `ACCEPTED` / `SUPERSEDED_BY_NEWER` / `UNSUPPORTED`
  / `CONFLICT` / `RETRYABLE_FAILURE`；只有身份匹配的 2xx 或解析后确认 Host stamp
  更新的 409 `stale-revision` 才结算。404/400/5xx/网络错误/未验证 409 均保持可重试，
  不缓存失败，且 fence 未结算前不发送 manual/observed/unsupported/no-session ACK；
  日志包含 Session、revision、outcome、原因与重试次数。对同一 revision 的 state
  fence 可结算已应用 set 之后的 MANUAL 接管，但同 revision 的旧 set retry 仍被拒绝。
- F07（本轮）：检测 A→B（或无 Session）时先以当前 C revision 对 A 发送
  `session-switch` fence，确认 accepted 或 verified newer 后才处理 B；失败时保持旧
  Session 身份并重试，不把 A 标记为已安全交接。Host 允许同 revision 的
  session-switch fence 取消 A 的 queued/executing set，返回 A 时可用同一状态重新
  apply；旧 Session 的结果不能在新 Session 下发送 ACK。MANUAL/FOLLOW、external
  与 Session-switch 判定均按 Session 独立保存，不互相继承。
- 并发测试矩阵覆盖 A→B→C、apply=false 期间旧 set 被 gate 阻塞、旧 set 已提交但 ACK
  延迟、MANUAL 与 VS Code 切换、Bridge 断开恢复、Extension Host reload、双 Session
  和双 VS Code 窗口；F06/F07 新增 404/400/409 stale/409 conflict/503/网络断开的
  fence 失败与恢复、延迟旧 fence、A→B 期间 set 阻塞/已提交、A fence 失败重试、
  B FOLLOW/MANUAL 独立、A→B→A 往返等真实异步 gate 测试，断言最终 cwd、revision、
  ACK 与状态。

## 6. NOT_RUN / 边界

- 无头 DSH 脚本的 C3-09（两窗口）为 NOT_RUN；该场景由真实可见 VS Code 的
  `GUI.15` PASS 覆盖。
- C3-12 缺少动态 workingDirectory API 的真实 DSH 未构造；该分支由 Host/runtime
  单元测试覆盖，真实 DSH 0.2.2/0.3.0 均提供 API。
- F06 的 404/400/409 conflict/503/网络断开等异常 Fence 响应无法由当前真实 DSH 正常
  路径稳定产生；由 runtime 异步测试与真实 loopback HTTP Host 测试覆盖，包含失败后
  恢复重试、身份不匹配的 2xx 与未验证 409。
- 现有真实 DSH/GUI 验收脚本只覆盖单个 DSH Session 的 MANUAL/FOLLOW 与 Fence 正常
  路径；两个 DSH Session 之间的切换竞态（A set 执行中/已提交后切换 B）由
  Host + runtime 异步 gate 单测覆盖，未伪称已做真实 DSH 多 Session GUI 专项。
- 由于 shipped standard preset 不暴露 `working_directory`，DSH UI 手势形式的人工
  cwd 切换仍为不可用；本轮通过真实 DSH 原生 `workingDirectory.set` seam 验证
  MANUAL/FOLLOW，并在报告中明确区分。
- DSH durable Workspace registry 仍不移动；本轮只移动当前 Session working
  directory。
- 扩展 `SUPPORTED_DSH_SERIES` 仍为 `0.2.2`；桌面实际 0.3.0-rc.2 已验证但不擅自
  扩大支持系列。

## 7. 复现命令（Windows）

```powershell
# 无头真实 DSH 0.3.0-rc.2
$env:ELECTRON_RUN_AS_NODE = "1"
$env:DSH_INSTALL_DIR = "$env:LOCALAPPDATA\Programs\DeepSeek Harness\resources\app.asar\dsh\node_modules\@deepseek-ai\dsh"
$env:CHROME_PATH = "C:\Program Files\Google\Chrome\Application\chrome.exe"
$env:SSN_WORKSPACE_EVIDENCE = "extensions\dsh-for-vscode\evidence\workspace-managed-dsh-0.3.0.json"
& "$env:LOCALAPPDATA\Programs\DeepSeek Harness\DeepSeek Harness.exe" scripts\dsh-for-vscode\workspace-managed-acceptance.mjs

# 无头真实 DSH 0.2.2-rc.5
$env:DSH_INSTALL_DIR = "$env:TEMP\dsh-pinned-0.2.2-rc.5\node_modules\@deepseek-ai\dsh"
$env:DSH_NODE_EXECUTABLE = (Get-Command node).Source
$env:SSN_DSH_LAUNCHER = "$env:TEMP\dsh-pinned-0.2.2-rc.5\node_modules\.bin\dsh.cmd"
$env:SSN_WORKSPACE_EVIDENCE = "extensions\dsh-for-vscode\evidence\workspace-managed-dsh-0.2.2.json"
Remove-Item Env:\ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue
node scripts\dsh-for-vscode\workspace-managed-acceptance.mjs

# 真实可见 VS Code 1.150.0（从干净代码 Head 构建）
pnpm run build:extension
$env:SSN_DSH_VERSION = "0.3.0-rc.2"
node scripts\dsh-for-vscode\gui-chat-acceptance.mjs

# F06/F07 单测与全量检查
pnpm exec vitest run dsh/plugins/ca-mode/test
pnpm run check
```

# C3 Workspace Binding 动态同步｜真实 DSH 与真实 VS Code 验收证据

## 1. 范围与基线

本证据对应 PR #18、Issue #17 的 C3 Workspace Binding 整改，基于 `main`
`35530a113eb23e5a944c1662bda25e4dfb043403`，原 PR Head
`891017c65b2b666855425dc18f8ee1ebef80297c`。

本轮验证 F01（MANUAL 检测竞态）与 F02（过期 Revision 请求）整改，以及
真实 DSH、真实可见 VS Code、双窗口隔离和既有生命周期/ThemeSync 回归。它不改变 A/B
产品边界，不把 VS Code Workspace、DSH durable Workspace 与 DSH Session working
directory 合并，也不通过重启 DSH 或创建新 Session 绕过同步。

## 2. 运行环境

| 项目 | 实测值 |
|---|---|
| 平台 | Windows 11 / win32-x64 |
| DSH（当前安装 Desktop） | `0.3.0-rc.2`（`app.asar`，Electron Node v24.22.3） |
| DSH（pinned） | `0.2.2-rc.5`（Node v24.18.0） |
| VS Code | `1.150.0`，真实可见 Desktop 窗口；CDP 键盘/鼠标自动化 |
| B 侧 bundle | `dsh/plugins/ca-mode` 经真实 `PluginManager` 安装 |
| C 侧 | 编译后的真实 `WorkspaceBinding`、`WorkspaceSync`、`LocalAdapter`、管理器 |
| 模型/凭据 | 用户已有的只读 model/credential overlay；未复制或修改用户 profile |

## 3. 验收脚本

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

| 证据 | DSH | PASS | FAIL | NOT_RUN |
|---|---|---:|---:|---:|
| `workspace-managed-dsh-0.2.2.json` | 0.2.2-rc.5 | 16 | 0 | 2 |
| `workspace-managed-dsh-0.3.0.json` | 0.3.0-rc.2 | 16 | 0 | 2 |
| `gui-chat.json` | 0.3.0-rc.2 + 真实可见 VS Code 1.150.0 | 16 | 0 | 0 |

关键实测值：

- 0.3.0 C3-03：A→B→C 最终 cwd 为 project-c，Session
  `session-c10f727b-1791-42c2-be84-052b17215f14` 不变；C3-03b 真实 Agent
  返回 `PROJECT-C-MARKER`。
- 0.3.0 C3-03c：旧 revision Host set 返回 `409 stale-revision`；Host cwd 仍为
  project-c，当前 revision 为 5。
- 0.3.0 C3-04d：原生 set 返回 200 后进入 MANUAL；VS Code 切到 project-c 时
  Host cwd 保持 project-b；恢复 FOLLOW 后 revision 12、ACK `applied`、cwd 为
  project-c；同一 Session `session-c10f727b-1791-42c2-be84-052b17215f14` 保持。
- 0.2.2 对应结果：C3-03c 同样 `409 stale-revision`/revision 5；C3-04d 同一
  Session `session-c1cd2734-334f-4556-bd67-d138bad0fa9a`，FOLLOW 后 revision 12、
  ACK `applied`、cwd project-c。
- 真实 GUI：A→B 时 DSH PID 63328 保持不变、Chat 历史仍渲染、Agent 读到
  `PROJECT-B-MARKER`；B→C 后读到 `PROJECT-C-MARKER`。VS Code 在添加/移除文件夹时
  重启了 Extension Host，Webview 页面因此重建（`webviewPagePersisted=false`），但
  管理器按同一 window 成功 adopt 原 DSH 实例，DSH PID 不变且 Chat Session/历史
  保留；本轮整改了 `chooseRestorable`/adoption 对 workspaceKey 变化的处理。
- 真实 GUI MANUAL：原生 set session
  `session-4cf8544f-5ad3-46f2-9b57-4b8bf935ec46` 后 MANUAL revision 3；VS Code
  切到 B 后 Agent 仍读到 `PROJECT-A-MARKER`；Restore Follow 后同步 B，resumeEpoch 2，
  再读 `PROJECT-B-MARKER`。
- 真实 GUI 双窗口：第一个实例 `fe4ba91f2ec41dabb24e9f07`/PID 63328/target
  project-b；第二个实例 `d8617a04e8310879cae83f76`/PID 55172/target project-d；
  实例与 PID 均不同。

## 5. 并发与一致性验证

- F01：Host 按 Session 串行化，记录程序预期目标；通过 DSH 原生 event seq 去重/乱序
  过滤，非预期 cwd 事件会记录 external 并 abort 正在进行的 native set；读回与
  request state 共同决定 ACK，禁止把过期请求成功当作当前成功。
- F02：Revision 在同一 C lifetime 内单调；Extension Host reload 后使用
  `bridgeGeneration` + C-issued `revisionIssuedAt` 判断新旧；旧 generation 的延迟
  请求不能覆盖新目标；Host 对同一 Session 的 set 串行并在执行前/后重新验证有效性。
- 并发测试矩阵覆盖 A→B→C、旧请求延迟、请求执行中 B 到达、A 已 commit 但 ACK
  延迟、MANUAL 与 VS Code 切换、Bridge 断开恢复、Extension Host reload、双 Session
  和双 VS Code 窗口。

## 6. NOT_RUN / 边界

- 无头 DSH 脚本的 C3-09（两窗口）为 NOT_RUN；该场景由真实可见 VS Code 的
  `GUI.15` PASS 覆盖。
- C3-12 缺少动态 workingDirectory API 的真实 DSH 未构造；该分支由 Host/runtime
  单元测试覆盖，真实 DSH 0.2.2/0.3.0 均提供 API。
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
& "$env:LOCALAPPDATA\Programs\DeepSeek Harness\DeepSeek Harness.exe" scripts\dsh-for-vscode\workspace-managed-acceptance.mjs

# 无头真实 DSH 0.2.2-rc.5
$env:DSH_INSTALL_DIR = "$env:TEMP\dsh-pinned-0.2.2-rc.5\node_modules\@deepseek-ai\dsh"
$env:DSH_NODE_EXECUTABLE = (Get-Command node).Source
$env:SSN_DSH_LAUNCHER = "$env:TEMP\dsh-pinned-0.2.2-rc.5\node_modules\.bin\dsh.cmd"
Remove-Item Env:\ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue
node scripts\dsh-for-vscode\workspace-managed-acceptance.mjs

# 真实可见 VS Code 1.150.0
pnpm run build:extension
node scripts\dsh-for-vscode\gui-chat-acceptance.mjs
```

# C3 Workspace Binding 动态同步｜真实 DSH 验收证据

## 1. 范围

本证据对应独立 C3 实施 Issue #17，基于 `main` 基线
`35530a113eb23e5a944c1662bda25e4dfb043403`（PR #16 已合并）。

本轮只验证 C3 Workspace Binding 动态同步，不修改 A/B 独立产品边界、不重做
DSH 原生 Chat/Session，也不把 Workspace 切换退化成重启 DSH。

## 2. 运行环境

| 项目 | 实测值 |
|---|---|
| 平台 | Windows 11 / win32-x64 |
| Chrome | 系统安装的 headless Google Chrome |
| DSH（当前安装的 Desktop） | `0.3.0-rc.2`（从 `app.asar` 以 Electron Node 运行） |
| DSH（仓库验证系列 / pinned launcher） | `0.2.2-rc.5` |
| B 侧 bundle | `dsh/plugins/ca-mode` 的临时副本，用 C 的真实 `PluginManager` 安装 |
| C 侧 | 编译后的真实 `WorkspaceBinding`、`WorkspaceSync`、`LocalAdapter` |
| 模型/凭据 | 用户已有的只读 model/credential overlay；未复制或修改用户 profile |

## 3. 真实验收脚本

脚本：`scripts/dsh-for-vscode/workspace-managed-acceptance.mjs`

它会：

1. 启动真实 DSH Web Host（隔离 `DSH_HOME`）；
2. 通过 C 的真实 `PluginManager` 安装 `ca-mode`，并确认真实 boot document 包含
   `@skill-studio-next/ca-mode` client entry；
3. 启动 C 的真实 `LocalAdapter` + `WorkspaceBinding` + `WorkspaceSync`；
4. 用真实 headless Chrome 载入 Local Bridge 代理的 DSH 页面；
5. 在项目 A 发起一次真实 Agent 对话；
6. 在不停止 DSH、不刷新页面、不改变 Session 的情况下切到项目 B；
7. 在原 Session 中让 Agent 读取同时存在于 A/B、内容不同的 `marker.txt`；
8. 检查 DSH PID、Session ID、LocalAdapter 端口/连接、页面 marker；
9. 覆盖多根、MANUAL/resume、失效目录、Bridge 断开/恢复。

## 4. 结果摘要

| 证据文件 | DSH 版本 | PASS | FAIL | NOT_RUN |
|---|---|---:|---:|---:|
| `workspace-managed-dsh-0.2.2.json` | 0.2.2-rc.5 | 13 | 0 | 2 |
| `workspace-managed-dsh-0.3.0.json` | 0.3.0-rc.2 | 13 | 0 | 2 |

两次真实运行中：

- C3-01：单根自动绑定，DSH Host 读回真实 Session cwd；
- C3-01b：真实 Agent 在项目 A 回复 `C3-PROJECT-A-OK`；
- C3-02：A→B 后 Session ID、DSH PID、LocalAdapter 端口均不变，页面未 reload；
- C3-02b：同一 Session 的真实 Agent 返回 `PROJECT-B-MARKER`，而不是
  `PROJECT-A-MARKER`，证明 Agent 实际使用项目 B；
- C3-03：连续 A→B→A→B，最终状态与当前 VS Code 目标一致；
- C3-04/05/06：真实 Local Bridge 上的 MANUAL ack 阻止自动覆盖；resume 后重新同步；
- C3-07：多根保持 `UNBOUND_MULTI_ROOT`，显式选择后才同步；
- C3-08：删除活动根后 `SYNC_FAILED`/`root-missing`，DSH 保留原 cwd，不切到 home
  或其他根；
- C3-10：Workspace 切换期间 Chat 和 Session 保持；
- C3-11：Bridge 断开被报告，同端口/同 prefix 重连后同一 Session 重新 SYNCED；
- C3-09：两窗口真实 GUI 未在本脚本启动，标 `NOT_RUN`；
- C3-12：两个真实 DSH 版本都提供 `ctx.workingDirectory`，未构造“缺少该服务”的
  真实 DSH；该分支由 Host/runtime 单元测试覆盖，真实项标 `NOT_RUN`。

## 5. 与真实 VS Code Extension Host 的边界

`extensions/dsh-for-vscode/evidence/vscode-host.json` 记录了真实 VS Code
1.150.0 + pinned DSH 0.2.2-rc.5 的 Extension Host 运行：

- `ca-mode` 在受控 profile 中真实安装并出现在 boot entries；
- 真实 DSH Web UI、Local Bridge、ThemeSync 回归通过；
- `HOST.C3.09` 在 headless Extension Host 中为 `BLOCKED`：B client 曾成功
  ack（`lastResult=synced` 且有 Session ID），但 Webview 被隐藏/遮挡后窗口内
  timer 被冻结，未能在等待窗口内为最新 revision 再次 ack。真实 DSH + Local
  Bridge + B + 可见 headless Chrome 的同一路径由上述 `workspace-managed-dsh-*`
  验收 PASS；真实 VS Code GUI 人工切换 workspace 仍建议由 Owner/独立复核补一次
  可见窗口验收。

### VS Code 平台事实

在 VS Code 中，`File > Open Folder` 会重建窗口/Extension Host，不会在同一
Extension Host 内触发 `onDidChangeWorkspaceFolders`。因此本实现保证的是：

- 同一 Extension Host 内 Workspace folders 变化（例如多根增删、workspace file
  变化、显式 active root 选择）动态同步 DSH，不重启 DSH；
- Extension Host reload / Open Folder 仍使用原有实例 adopt/reconnect 生命周期，
  不新增第二套 Session 或进程管理。

## 6. 已知限制

1. **B 侧手动切换检测**：DSH 没有专门的“用户切换当前 Session 目录”UI 事件。
   B Host 监听原生 `workspace-root/change`（0.3.0）与
   `working-directory/change`（0.2.2）以及 cwd 与最近 bridge target 的差异；
   B client 还会把“切换到不同目录的另一个 Session”视为 MANUAL。真实 DSH 验收中
   C 侧 MANUAL 路径通过 Local Bridge 的真实 ack 验证；B 侧检测分支由
   `dsh/plugins/ca-mode/test/host.test.ts` 与 `runtime.test.ts` 覆盖。
2. **DSH durable Workspace registry**：本轮移动的是当前 Session 的
   `workingDirectory`（Agent/文件/终端工具实际使用的工作目录），不创建或移动
   DSH 的 durable Workspace 分组记录。两者是不同对象，未合并。
3. **ca-mode 范围**：ca-mode 现在承载的是最小 Workspace bridge（Host + Client），
   不包含 `ca/editor.open` 的 DSH 客户端 hook；完整 CA Mode 产品仍未实现。
4. **DSH 版本策略**：扩展当前 `SUPPORTED_DSH_SERIES` 仍为 `0.2.2`。安装的
   Desktop 实际为 `0.3.0-rc.2`；本轮验证两者均支持动态 API，但没有擅自扩大
   受支持系列，这是需要 Owner 单独决策的兼容性变更。
5. **两窗口**：真实两 VS Code 窗口同步标 `NOT_RUN`；单元测试验证两个
   `WorkspaceSync` 实例的 instanceId/target/MANUAL 状态互不影响。

## 7. 复现命令（Windows）

```powershell
# 0.2.2-rc.5 pinned
$env:DSH_INSTALL_DIR = "$env:TEMP\dsh-pinned-0.2.2-rc.5\node_modules\@deepseek-ai\dsh"
$env:DSH_NODE_EXECUTABLE = (Get-Command node).Source
$env:SSN_DSH_LAUNCHER = "$env:TEMP\dsh-pinned-0.2.2-rc.5\node_modules\.bin\dsh.cmd"
$env:CHROME_PATH = "C:\Program Files\Google\Chrome\Application\chrome.exe"
$env:SSN_WORKSPACE_EVIDENCE = "extensions\dsh-for-vscode\evidence\workspace-managed-dsh-0.2.2.json"
node scripts/dsh-for-vscode/workspace-managed-acceptance.mjs
```

0.3.0-rc.2 需以 Electron Node (`ELECTRON_RUN_AS_NODE=1`) 运行脚本并指向
`app.asar` 内的 `@deepseek-ai/dsh`；脚本会通过真实 `PluginManager` 安装 ca-mode
临时副本、读取真实 boot document 并运行同一套 Chrome 验收。

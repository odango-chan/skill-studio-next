# FD-C-01｜F10 Chat Webview 生命周期问题分析

> 本文是 **F10 生命周期问题分析报告**，不是整改完成报告。
> 本轮未修改产品实现代码，未新增 Theme Manager / Companion / 共享主题 Runtime / 跨宿主契约，
> 未重构 Workspace Binding 或 DSH 生命周期；PR #18 保持 **OPEN / Draft**，未合并、未转 Ready、
> 未打 Tag、未发布。

## 1. 范围、基线与结论摘要

- 仓库：`odango-chan/skill-studio-next`
- PR：[#18](https://github.com/odango-chan/skill-studio-next/pull/18)（OPEN / Draft）
- Issue：[#17](https://github.com/odango-chan/skill-studio-next/issues/17)
- 实际分支：`feat/c3-workspace-binding-dynamic-sync-20261221`
  （任务背景中的 `feat/fd-c-01-dsh-vscode` 不是本 PR 的实际分支）
- 分析基线 / Head：`94f0295ded2301afec4c9bc600a94705d0fe3220`
- F10 证据基线：`dca869704e1ae011511a72c1d4b037bd4a3f98e1`
  （见 [F10 报告](fd-c-01-f08-f09-f10-REPORT.md) 与 [F10 JSON](gui-chat-vscode-1.151.1.json)）
- 验证环境：Windows 11 / win32-x64，VS Code **1.151.1**，DSH **0.3.0-rc.2**

### 1.1 结论先行

1. **F10 的 A → B 操作实际上包含两次由 VS Code 平台强制触发的 Extension Host 重启**：
   - `code --add project-b`：单 Folder 窗口进入多根（untitled multi-root）Workspace，
     VS Code 的 `WorkspaceEditingService` 停止并重新启动 Extension Host；
   - `Remove Folder from Workspace` 删除 `project-a`：`project-a` 是 `workspace.folders[0]`，
     VS Code 的 `WorkspaceChangeExtHostRelauncher` 因第一个 Workspace Folder 改变而再次重启 Extension Host。

2. **Webview 重建的直接原因是 Extension Host 重启，不是扩展代码主动销毁/重建 Webview**。
   VS Code 的 WebviewView 由 Extension Host 的 provider 提供；Extension Host 停止后，
   新宿主重新激活并重新 `resolveWebviewView`，Shell 与内嵌 DSH iframe 因此被重新创建。
   扩展侧的 `onDidChangeWorkspaceFolders` 处理只更新 `WorkspaceBinding` / `WorkspaceSync`，
   没有调用 `webviewView.dispose()`、`webview.html = ...` 或重新加载 iframe。

3. **F10 的 `webviewPagePersisted=false` 是“DSH 文档内 JS marker 丢失”的推断值，不是生命周期事件记录。**
   脚本只在 `GUI.11` 前设置一次 marker，最后检查一次；它无法区分“一次还是两次重建”，
   也无法区分“WebviewView 销毁”与“iframe 单独导航”。`GUI.12` 检查的是同一个未重新设置的 marker，
   因此 `GUI.12` 的 `webviewPagePersisted=false` 不是第二次独立重建证据。

4. **25.4 秒不是一个 Webview 的加载耗时，而是上述两次 Extension Host 重启后的两轮恢复**：
   Extension Host 启停、已有 DSH 实例的安全 re-adopt/校验、Local Bridge 重建、
   DSH Web UI/iframe 重新加载、Workspace ack。受控诊断在相同文件夹序列下复现 **22.0 秒**
   （`totalToSyncedMs=22020`），F10 为 **25.427 秒**；差异主要来自 F10 用 Command Palette 删除
   Folder、以及 DSH UI 加载波动。**没有发现扩展侧 25 秒级阻塞点。**

5. **对“真正的同窗口 Workspace Folder 增删、且不改变第一个 Folder”的场景，
   现有扩展实现已经满足“不重建、不重载”的目标**，无需产品代码修改；
   受控 GUI 诊断已验证：仅更新 Binding / Local Bridge，Extension Host PID、Shell 与 DSH target ID
   均保持不变，DSH 文档 marker 存活（见 §3.4 场景 B）。

6. **平台本身不保证这些情况下 Webview 持续存在。**
   单 Folder → 多根转换、删除第一个 Folder、删除唯一 Folder、Extension Host Reload、
   同一窗口打开另一个 Folder，都会使 Extension Host（或整个窗口）重启，Webview 无法保留。
   这是 VS Code 的平台语义，不是本扩展可以“完全避免”的缺陷。
   验收必须把“同窗口、非首 Folder 变化”和“平台强制生命周期转换”分开定义；
   后者只能要求 DSH PID / Session / 历史保留与恢复时间，而不能要求 Webview 不重建。

### 1.2 本轮边界

- 已做：阅读扩展/插件/脚本/测试代码；复核 F10 JSON、日志、截图时间；核对 VS Code 1.151.1 平台源码与官方 Webview 文档；在真实 VS Code 1.151.1 上运行 `--add` / `--remove` 生命周期诊断；新增本报告与诊断证据。
- 未做（按任务约束）：未修改任何产品源码、扩展 manifest、Workspace Binding/ThemeSync/InstanceManager 逻辑、未修改已有测试断言、未合并 PR、未转 Ready、未打 Tag。
- 未在真实 GUI 中覆盖：隐藏/重新显示 WebviewView、产品命令切换 Active Root、同一窗口打开另一个 Folder、显式从视图菜单隐藏 View、DSH 多 Session 关闭专项。这些场景在 §10、§11 中给出测试矩阵与验收建议，不冒充已验证。

---

## 2. 当前架构和生命周期调用链

### 2.1 现有组件（未新增）

| 组件 | 代码位置 | 职责 |
| --- | --- | --- |
| VS Code Extension 入口 | [`extension.ts`](../src/extension.ts) | 激活、注册命令/WebviewView、订阅 Workspace/Theme/Window 事件、构造 Binding/Manager/Sync |
| WorkspaceBinding | [`workspace-binding.ts`](../src/workspace/workspace-binding.ts) | 从 Workspace Folder facts 计算 FOLLOW / MANUAL / UNBOUND / UNBOUND_MULTI_ROOT |
| WorkspaceSync | [`workspace/sync.ts`](../src/workspace/sync.ts) | 将 Binding 的 revision 状态经 Local Bridge 提供给 DSH；验证 ack |
| Local Bridge / Adapter | [`local-adapter.ts`](../src/transport/local-adapter.ts) | 扩展侧 loopback HTTP/WS 代理；承载 Theme/Workspace 状态端点 |
| DSH Managed Instance | [`instance/manager.ts`](../src/instance/manager.ts) | 每个窗口一个受管 DSH；Extension Host Reload 后 adopt 仍在运行的实例 |
| ThemeSync | [`theme/sync.ts`](../src/theme/sync.ts) | VS Code 主题/字体 → DSH 主题桥；只做状态与 ack，不重建 Webview |
| DSH Chat Webview | [`chat/chat-view.ts`](../src/chat/chat-view.ts) | `WebviewViewProvider`；创建 Shell；显示真实 DSH iframe；管理本地适配器生命周期 |
| Chat Shell | [`chat/shell.ts`](../src/chat/shell.ts) | 用严格 CSP 组合 shell HTML；持有唯一 `<iframe>`；接收 host 的 `state` 消息后设置 `frame.src` |

### 2.2 启动与 WebviewView 解析链

```
extension.activate
  ├─ new WorkspaceBinding(workspaceRoots())
  ├─ new DshInstanceManager(...)
  ├─ new WorkspaceSync({ binding, log })
  ├─ new ThemeSync({ ... })
  ├─ subscribe onDidChangeWorkspaceFolders
  ├─ manager.initialize().then(() => manager.adopt())   // activation adoption
  ├─ new DshChatView(...)
  │    └─ view.register()
  │         └─ vscode.window.registerWebviewViewProvider(
  │                "skillStudio.dshChat",
  │                this,
  │                { webviewOptions: { retainContextWhenHidden: true } }
  │            )
  └─ register commands (open / reconnect / restart / stop / diagnostics / ...)
```

对应源码：

- `view.register()` 与 `retainContextWhenHidden`：[`chat-view.ts#L231-L235`](../src/chat/chat-view.ts#L231-L235)；
- 入口构造与注册：[`extension.ts#L176-L272`](../src/extension.ts#L176-L272)；
- 激活后 adoption：[`extension.ts#L235-L247`](../src/extension.ts#L235-L247)。

VS Code 在视图第一次可见（或视图被重新解析）时调用 `resolveWebviewView`：

```
resolveWebviewView(webviewView)
  ├─ 保存 webviewView / webview / visible
  ├─ 订阅 onDidDispose、onDidReceiveMessage、onDidChangeVisibility
  ├─ webview.html = renderShellHtml()          // 创建 Shell 文档
  └─ connect({ reason: "resolve" })
       ├─ 等待 activationAdoption（如存在）
       ├─ 若已有 adapter 且 health OK → 复用
       ├─ manager.initialize() → manager.ensureInstance()
       ├─ authenticate()（launch token → cookie）
       ├─ startLocalAdapter({ host, themeBridge, workspaceBridge })
       ├─ themeSync.setBridge(true, instanceId)
       ├─ workspaceSync.setBridge(true, instanceId)
       └─ webview.postMessage({ type: "state", status: "connected", url })
            └─ Shell 收到 state 后加载 iframe（frame.src = adapter URL）
```

对应源码：

- `resolveWebviewView`：[`chat-view.ts#L244-L284`](../src/chat/chat-view.ts#L244-L284)；
- 生命周期订阅（dispose / visibility）：[`chat-view.ts#L251-L271`](../src/chat/chat-view.ts#L251-L271)；
- `connect` 主体：[`chat-view.ts#L359-L574`](../src/chat/chat-view.ts#L359-L574)；
- adapter / bridge 连接与状态端点： [`local-adapter.ts#L498-L515`](../src/transport/local-adapter.ts#L498-L515)；
- Shell iframe 与 state 处理：[`shell.ts#L320`](../src/chat/shell.ts#L320)、[`shell.ts#L465-L490`](../src/chat/shell.ts#L465-L490)、[`shell.ts#L497-L559`](../src/chat/shell.ts#L497-L559)。

### 2.3 Workspace Folder 变化链（扩展侧）

```
vscode.workspace.onDidChangeWorkspaceFolders(event)
  ├─ 用 event.added / event.removed 与当前 workspaceRoots() 组成新列表
  ├─ binding.updateFolders([...next.values()])
  │    └─ defaultPlan() 重新计算 FOLLOW / UNBOUND_MULTI_ROOT / UNBOUND
  └─ handleWorkspaceBindingChange("folders-changed", prevRoot, nextRoot)
       └─ workspaceSync.refresh(reason)
            ├─ syncRevision()（desired state 改变则 revision++ / ackToken 更新）
            └─ diagnostics()
  // 没有 view.dispose / webview.html / view.connect / frame.src 调用
```

对应源码：

- 订阅与 Binding 更新：[`extension.ts#L209-L234`](../src/extension.ts#L209-L234)；
- 处理函数：[`extension.ts#L335-L390`](../src/extension.ts#L335-L390)；
- `updateFolders`：[`workspace-binding.ts#L216-L247`](../src/workspace/workspace-binding.ts#L216-L247)；
- `refresh`：[`workspace/sync.ts#L237-L245`](../src/workspace/sync.ts#L237-L245)；
- Local Bridge 服务状态：[`workspace/sync.ts#L282-L306`](../src/workspace/sync.ts#L282-L306)，
  [`local-adapter.ts#L498-L515`](../src/transport/local-adapter.ts#L498-L515)。

Workspace 状态由 `WorkspaceSync` 侧通过 `/__skill-studio/workspace-state` 端点提供；
DSH 的 ca-mode 客户端读取并执行 set / ack。扩展自身不直接更改 DSH iframe DOM。

### 2.4 ThemeSync / 配置 / Window 事件链（无 Webview 重建入口）

- `ThemeSync` 只通过 `view.postMessage` 请求主题度量，并承接 shell 的 `theme-metrics` message；
  没有重新设置 `webview.html`。
- `onDidChangeConfiguration` 命中主题/字体相关键时只调用 `themeSync.refreshConfiguration()` 和
  `requestThemeMetrics()`；
- `onDidChangeWindowState(focused)` 只请求主题度量并 `workspaceSync.refresh("window-focus")`；
- 上述路径均不调用 `view.connect()` / `renderShellHtml()`。

对应源码：[`extension.ts#L273-L304`](../src/extension.ts#L273-L304)。主题说明详见既有
[ThemeSync 证据](theme-managed.json) 与代码 [`theme/sync.ts`](../src/theme/sync.ts)。

### 2.5 Extension Host 重载 / 新宿主激活链

Extension Host 停止后重新启动时，VS Code 重新加载扩展：

```
new Extension Host
  └─ extension.activate
       ├─ binding = new WorkspaceBinding(当前 workspaceRoots())
       │     // 不触发 onDidChangeWorkspaceFolders，直接以新宿主当前 Folder 列表初始化
       ├─ manager.initialize()
       ├─ manager.adopt()                 // 验证并接管同一窗口仍存活的 DSH 实例
       ├─ view.register()                 // provider 重新注册
       └─ VS Code 重新解析 WebviewView
            └─ resolveWebviewView → 新 Shell HTML → 新 iframe → DSH 页面重连
```

关键点：

- 新 Extension Host 的 `binding` 从当前 `workspaceRoots()` **初始化**；
  如果 Workspace 类型转换导致 Folder 列表改变，它不会在旧宿主上收到
  `onDidChangeWorkspaceFolders`，而是在新宿主上看到新的 Folder 列表。
- `manager.adopt()` 的职责是恢复同一窗口的受管 DSH 实例，不启动新实例、不杀旧实例；
  `HOST.07` 已有覆盖（[`test/host/index.ts#L894-L907`](../test/host/index.ts#L894-L907)）。
- 本轮诊断日志直接观察到：两次重启后的新宿主都输出
  `extension.activation-adoption {"status":"adopted",...}`，并且 DSH service PID 不变。

---

## 3. F10 真实事件时间线

### 3.1 F10 原始证据能确认的事实

来源：[`gui-chat-vscode-1.151.1.json`](gui-chat-vscode-1.151.1.json) 的 `GUI.11`（第 604–647 行）、
[`f10-vscode-1.151.1/run.log`](f10-vscode-1.151.1/run.log)；截图文件的写入时间可作为时间边界。

| 时间（UTC） | 事实 | 来源 |
| --- | --- | --- |
| 07:57:03 | `f10-workbench-initial.png` 写入；随后 `switchStartedAt = 2026-12-22T07:57:03.053Z` | 截图 mtime；JSON `recovery.switchStartedAt` |
| 07:57:03–07:57:28 | 执行 `code --add project-b` → `ensureDshChat` → 等待 `UNBOUND_MULTI_ROOT` → 通过 Command Palette 删除 `project-a` → 等待 `SYNCED` | [GUI 脚本#L1820-L1839](../../../scripts/dsh-for-vscode/gui-chat-acceptance.mjs#L1820-L1839) |
| 07:57:28 | `SYNCED` 达成：`syncedElapsedMs=25427`；`interactiveElapsedMs=25428`；`webviewPagePersisted=false`；`webviewRebuilt=true`；DSH PID 66108 前后一致；Session ID 前后一致；Chat 历史仍渲染 | JSON `GUI.11.detail` |
| 07:57:28 | `f10-workbench-after-switch-b.png` 写入 | 截图 mtime |
| 07:57:28–07:59:27 | 后续步骤（人工标记读取、GUI.12、GUI.13/14、双窗口、清理） | run.log / JSON |

F10 的 `GUI.11` 步骤总耗时是 `ms=32317`；其中从 `switchStartedAt` 到 `SYNCED` 是 `25427ms`，
`interactiveElapsedMs=25428`。**25.4 秒不是 32.3 秒步骤耗时，也不包含步骤前的初始等待与截图，
更不包含 `SYNCED` 之后的 Session 观测/截图/Agent marker 读取。**

`webviewPagePersisted=false` 的测量方式：

1. 在 `switchStartedAt` 之前，脚本在 DSH 文档内设置
   `window.__ssnC3GuiNoReload = "alive"`（[GUI 脚本#L1818](../../../scripts/dsh-for-vscode/gui-chat-acceptance.mjs#L1818)）。
2. 在删除 A 并等待 `SYNCED` 之后，脚本读取
   `window.__ssnC3GuiNoReload === "alive"`（[GUI 脚本#L1864](../../../scripts/dsh-for-vscode/gui-chat-acceptance.mjs#L1864)）。
3. `state.dsh.eval` 在目标失效时会重新 attach 到最新 DSH document target
   （[GUI 脚本#L838-L856](../../../scripts/dsh-for-vscode/gui-chat-acceptance.mjs#L838-L856)）。
   如果 iframe 被替换，新文档没有 marker，结果就是 `false`。
4. 脚本把它映射为 `webviewPagePersisted=pageAlive`、`webviewRebuilt = pageAlive === false`
   （[GUI 脚本#L1881-L1882](../../../scripts/dsh-for-vscode/gui-chat-acceptance.mjs#L1881-L1882)）。
   这是**推断**，没有记录 `resolveWebviewView`、`onDidDispose`、Extension Host PID 或 target 变化。

### 3.2 F10 证据的测量缺口

1. **marker 只设一次，检查一次**：`GUI.11` 内部实际执行了 add B 和 remove A 两个操作，
   但只会在最后检查一次 marker，无法判断是哪一次（或两次）导致丢失。
2. **`webviewRebuilt` 是派生字段**：`pageAlive === false` 只能说明“最终 DSH 文档里没有原 marker”，
   不能单独证明 WebviewView 被 dispose、Shell 被重建，还是 iframe 单独导航。
3. **`GUI.12` 的 marker 已经被 `GUI.11` 消耗且没有重新设置**：
   `GUI.12` 只在 [GUI 脚本#L1925](../../../scripts/dsh-for-vscode/gui-chat-acceptance.mjs#L1925) 读取同一个
   `window.__ssnC3GuiNoReload`，因此它的 `webviewPagePersisted=false` 不能作为“第二次重建”的独立证据。
   此外，`GUI.12` 删除的 `project-b` 是当时 Workspace 的第一个 Folder，平台本身也会重启 Extension Host。
4. **没有记录 Extension Host PID / 日志 / 扩展输出通道**：
   F10 的 JSON 和 `run.log` 均没有 `exthost.log` 事件，也没有扩展 `SKILL Studio DSH` 输出通道的
   `extension.activate`、`dshChat.view.assigned`、`dshChat.connect.*`、`workspaceBinding.folders-changed` 等事件。
   因此 F10 原始证据不能仅凭自身区分“窗口重载 / Extension Host 重启 / iframe 独立加载”。
5. **没有分阶段计时**：`syncedElapsedMs` 是“切换开始 → 最终 `SYNCED`”的总量，未记录
   add 的 CLI、Extension Host 启停、DSH re-adopt、adapter 启动、DSH 页面加载、remove 的 Command Palette
   自动化等阶段。

### 3.3 本轮补充诊断的真实事件时间线

补充证据：

- 诊断脚本：[`webview-lifecycle-diagnostic.mjs`](../../../scripts/dsh-for-vscode/webview-lifecycle-diagnostic.mjs)
- 诊断 JSON：[`f10-webview-lifecycle-diagnostic/diagnostic.json`](f10-webview-lifecycle-diagnostic/diagnostic.json)
- 运行日志：[`f10-webview-lifecycle-diagnostic/run.log`](f10-webview-lifecycle-diagnostic/run.log)
- 扩展输出通道：
  [`extension-output-single-folder.log`](f10-webview-lifecycle-diagnostic/extension-output-single-folder.log)、
  [`extension-output-multi-root.log`](f10-webview-lifecycle-diagnostic/extension-output-multi-root.log)

诊断环境与 F10 一致：VS Code 1.151.1 / Windows / DSH 0.3.0-rc.2；使用隔离的 user-data、extensions 目录；
不发送 Chat 消息、不执行 Agent 推理；仅执行 `code --add` / `code --remove`、读取 CDP targets、
读取 Windows `exthost.log` 与扩展输出通道日志。

#### 场景 A：与 F10 相同的“单 Folder A 加 B，再删除 A”

- 初始 Folder：`project-a`（WorkbenchState.FOLDER）。
- 操作：`code --add project-b`；随后 `code --remove project-a`。
- DSH 实例 PID：`68952`，两次重启前后不变。
- Extension Host PID：`63076 → 67072 → 61684`。
- Workbench 页面 target ID 不变；Chat Shell target 与 DSH iframe target 在两次重启后都被替换。
- 扩展输出通道在每次重启后都出现 `extension.activate` → `workspace.binding.initialized` →
  `dshChat.view.assigned` → `dshChat.connect.started {"reason":"resolve"}` →
  `extension.activation-adoption {"status":"adopted"}`；没有 `dshChat.view.disposed`。
- 总耗时：`totalToSyncedMs = 22020ms`（F10 同序列为 `25427ms`）。

事件时间线（相对时间均以 `code --add` / `code --remove` 开始为 0）：

| 阶段 | `--add project-b` | `--remove project-a` |
| --- | --- | --- |
| 操作开始 | 09:05:18.975Z | 09:05:29.537Z |
| Extension Host 收到终止消息 | +0.625s（09:05:19.600Z） | +0.698s（09:05:30.235Z） |
| 旧 Extension Host exit / 新 Host start | +0.635s / +1.949s | +0.731s / +1.533s |
| 新 Host `extension.activate` | +2.282s（09:05:21.257Z） | +1.898s（09:05:31.435Z） |
| `dshChat.view.assigned` / `dshChat.shell.ready` | +2.337s / +2.433s | +1.962s / +2.063s |
| CLI 返回（`--add`/`--remove` status 0） | +2.447s（09:05:21.422Z） | +2.436s（09:05:31.973Z） |
| `dshChat.instance.restored`（re-adopt 校验完成） | +6.742s（09:05:25.717Z） | +6.772s（09:05:36.309Z） |
| `extension.activation-adoption {"status":"adopted"}` | +6.966s（09:05:25.941Z） | +6.971s（09:05:36.508Z） |
| `dshChat.connect.started` | +6.966s | +6.971s |
| `dshChat.connect.connected`（Local Bridge 可用） | +8.899s（09:05:27.874Z） | +8.843s（09:05:38.380Z） |
| DSH iframe target 出现（CDP） | +9.095s | +9.069s |
| `dshChat.frame.loaded` | +9.985s（09:05:28.960Z） | +9.999s（09:05:39.536Z） |
| DSH composer 可交互 | +10.430s | +10.385s |
| `workspaceSync.ack` / `SYNCED` | 尚未发生（此时为 `UNBOUND_MULTI_ROOT`） | ack +11.000s；`SYNCED` +11.458s（09:05:40.995Z） |

诊断的 `timings` 原始值（第二列起为相对 add start 或 remove start）：

```json
{
  "addCliMs": 2447,
  "extensionHostRestartAfterAddMs": 625,
  "extensionHostRestartAfterRemoveMs": 698,
  "shellAfterAddMs": 2455,
  "dshTargetAfterAddMs": 9095,
  "chatInteractiveAfterAddMs": 10430,
  "removeCliMs": 2436,
  "shellAfterRemoveMs": 2437,
  "dshTargetAfterRemoveMs": 9069,
  "chatInteractiveAfterRemoveMs": 10385,
  "syncedAfterRemoveMs": 11458,
  "totalToSyncedMs": 22020
}
```

这段证据说明：

- `code --add` 没有重新加载 Workbench 页面：Workbench target ID 和页面 marker 一直存在；
  但它让 Extension Host 停止、重启；
- `code --remove` 删除 `project-a`（第一个 Folder）同样让 Extension Host 停止、重启；
- 两次重启都让扩展输出通道重新出现 `dshChat.view.assigned`，说明视图被重新解析；
- DSH service PID 始终为 `68952`，两次都由新宿主 `adopt` 同一个实例；
- DSH iframe 的 target ID 在两次重启后都变化；Shell 的 target ID 也变化；
- 页面 marker 在两次重启后都丢失（第一次因为添加 B 触发，第二次因为删除首 Folder 触发）。

#### 场景 B：已有多根 Workspace 内的非首 Folder 变化

- 初始：保存的 `multi.code-workspace`，Folders = `project-a, project-b`。
- 操作 1：`code --add project-c`；操作 2：`code --remove project-b`；操作 3：`code --remove project-a`。
- 结果：
  - `--add project-c`：Extension Host PID 不变（`40228`）；Shell / DSH target ID 不变；
    DSH 文档 marker 保持 `alive`；Workspace Folders 变为 `a,b,c`；Binding 更新为 `UNBOUND_MULTI_ROOT`（rootCount 3）。
  - `--remove project-b`：Extension Host PID 不变；target ID 不变；marker 保持 `alive`；
    Workspace Folders 变为 `a,c`；Binding 更新为 `UNBOUND_MULTI_ROOT`（rootCount 2）。
  - `--remove project-a`：`project-a` 是首 Folder；Extension Host 在 +0.668s 收到终止消息并重启；
    Shell / DSH target ID 变化；marker 丢失；新宿主重新建立 Binding 为 `FOLLOW`（rootCount 1），
    最终 DSH `SYNCED` 到 `project-c`；DSH service PID 仍不变。
- 诊断的 `observations`：

```json
{
  "pagePersistedThroughNonFirstChanges": true,
  "pagePersistedAfterFirstFolderRemoval": false,
  "workbenchMarkerPersistedThroughAllChanges": true,
  "shellTargetsUnchangedAfterNonFirstChanges": true,
  "dshTargetsUnchangedAfterNonFirstChanges": true,
  "extensionHostUnchangedAfterNonFirstChanges": true,
  "firstFolderRemovalRestartedExtensionHost": true,
  "extensionHostRestartCount": 1,
  "dshProcessUnchanged": true
}
```

这是本轮最重要的正面验证：**多根 Workspace 内的非首 Folder 增删，在 VS Code 1.151.1 上不会
重启 Extension Host，也不会重建 Webview；现有扩展实现保持页面与 iframe，仅更新 Binding / Bridge。**

### 3.4 25.4 秒的构成

F10 的 `25427ms` 与诊断的 `22020ms` 为同一量级，但 F10 用 Command Palette 删除 A，
诊断用 `code --remove`，且 DSH UI 加载有波动。诊断日志显示主要耗时是每轮重启后的恢复，而不是 CLI 本身：

| 阶段 | 单轮耗时（诊断） | 说明 |
| --- | --- | --- |
| Extension Host 停止 → 新 Host 启动并激活 | 约 1.5–2.3 秒 | VS Code 平台；平台控制，扩展不可绕过 |
| 新 Host 中 `manager.adopt()` / 实例 verify → `instance.restored` | 约 4.5–4.8 秒 | 从新 Host `extension.activate` 到 `instance.restored`；需证明 PID、listener、launch token 等 |
| Local Bridge 重建、认证、连接 | 约 2 秒 | 新 Host 重新启动 adapter；`connect.connected` 前 |
| Shell 已加载，DSH iframe / Web UI 加载与 hydration | 约 1.5–2.0 秒 | 从 Local Bridge 连接到 composer 可交互，其中 `frame.loaded` 到 composer 可交互约 0.4–0.9 秒 |
| Workspace sync ack → `SYNCED` | 约 0.5–1.5 秒 | DSH ca-mode 轮询 + ack |

两轮相加就是 22–25 秒级别：

- add 阶段：从 add 开始到第一次 composer 可交互 `10430ms`；
- remove 阶段：从 remove 开始到 `SYNCED` `11458ms`；
- 合计 `22020ms`。

F10 的 `25427ms` 比诊断多约 3.4 秒，合理来源是：
Command Palette 自动化删除 A 的 UI 步骤、`ensureDshChat` 的 target 等待/重连、
DSH Web UI 加载波动。F10 的 `syncedElapsedMs` 已包含整个 remove 阶段；
`interactiveElapsedMs` 只比它多 1ms，因为该脚本先等 `SYNCED` 再检查 composer，检查时 composer 已经可用，
不能据此认为“交互恢复在 SYNCED 之后 1ms 才发生”。

**结论：25.4 秒不是某个单一 Webview 的加载时间，也不是扩展侧一次 25 秒的等待；
它是同一操作序列里两轮平台强制 Extension Host 重启后的恢复时间之和。**

---

## 4. Webview 重建的直接原因和根因

### 4.1 直接生命周期事件

F10 的 A→B 操作包含两个平台事件：

#### 事件 1：单 Folder 窗口添加 Folder → 进入多根 Workspace → Extension Host 重启

VS Code 1.151.1 的调用链（源码依据）：

1. `code --add project-b` 由主进程定位当前窗口，向渲染进程发送
   `vscode:addRemoveFolders`：
   [`windowsMainService.ts#L604-L610`](https://github.com/microsoft/vscode/blob/1.151.1/src/vs/platform/windows/electron-main/windowsMainService.ts#L604-L610)、
   [`windowsMainService.ts#L796-L805`](https://github.com/microsoft/vscode/blob/1.151.1/src/vs/platform/windows/electron-main/windowsMainService.ts#L796-L805)、
   [`workbench/electron-browser/window.ts#L1023-L1048`](https://github.com/microsoft/vscode/blob/1.151.1/src/vs/workbench/electron-browser/window.ts#L1023-L1048)。
2. 渲染进程调用 `workspaceEditingService.addFolders`；当 WorkbenchState 不是 WORKSPACE 时，
   `doAddFolders` 会创建多根 Workspace 并进入：
   [`abstractWorkspaceEditingService.ts#L461-L481`](https://github.com/microsoft/vscode/blob/1.151.1/src/vs/workbench/services/workspaces/browser/abstractWorkspaceEditingService.ts#L461-L481)、
   [`abstractWorkspaceEditingService.ts#L531-L552`](https://github.com/microsoft/vscode/blob/1.151.1/src/vs/workbench/services/workspaces/browser/abstractWorkspaceEditingService.ts#L531-L552)。
3. 桌面本地窗口的 `NativeWorkspaceEditingService.enterWorkspace` 先
   `extensionService.stopExtensionHosts("Opening a multi-root workspace")`，进入 Workspace 后再
   `extensionService.startExtensionHosts()`：
   [`electron-browser/workspaceEditingService.ts#L201-L263`](https://github.com/microsoft/vscode/blob/1.151.1/src/vs/workbench/services/workspaces/electron-browser/workspaceEditingService.ts#L201-L263)。
   （远程 authority 下会走 `hostService.reload()`；本地窗口不走整窗 reload。）
4. 扩展的 WebviewView provider 随 Extension Host 停止而失效；新 Extension Host 启动后重新激活扩展、
   重新注册 provider。VS Code 随后重新解析视图，调用
   `resolveWebviewView`，扩展重新设置 `webview.html` 并启动新的本地适配器连接。
   WebviewView / Shell / iframe 均由新的 Extension Host 上下文提供，无法沿用旧文档。

#### 事件 2：删除第一个 Workspace Folder → `WorkspaceChangeExtHostRelauncher` 重启 Extension Host

VS Code 1.151.1 中有一个专门的 Workbench contribution：

- 监听 `onDidChangeWorkspaceFolders`；
- 比较旧/新的 `workspace.folders[0].uri`；
- 首 Folder 改变时，调用
  `extensionService.stopExtensionHosts("Changing workspace folders")` 再
  `startExtensionHosts()`，以兼容已废弃的 `workspace.rootPath` API。

源码：
[`relauncher.contribution.ts#L268-L366`](https://github.com/microsoft/vscode/blob/1.151.1/src/vs/workbench/contrib/relauncher/browser/relauncher.contribution.ts#L268-L366)
（条件在 L345–L366，重启在 L301 附近）。

F10 的 `Remove Folder from Workspace` 删除了 `project-a`，而 `project-a` 是
`workspace.folders[0]`，因此触发这个重启。诊断中对应的证据是：

- `project-a` 删除后，旧 Extension Host 先收到 `workspaceBinding.folders-changed`
  并把 Binding 更新为 `FOLLOW project-b`；随后 Extension Host 被平台终止（`terminate-message`），
  新 Extension Host 重新初始化 Binding；
- 这与 `WorkspaceChangeExtHostRelauncher` 的行为完全一致。
- 场景 B 中删除非首 Folder（`project-b`）没有触发重启；删除首 Folder（`project-a`）触发了重启。

补充：删除唯一 Folder（单 Folder 窗口）会走
`removeFolders` → `includesSingleFolderWorkspace` → `createAndEnterWorkspace([])`
（[`abstractWorkspaceEditingService.ts#L495-L520`](https://github.com/microsoft/vscode/blob/1.151.1/src/vs/workbench/services/workspaces/browser/abstractWorkspaceEditingService.ts#L495-L520)），
同样会触发 Extension Host 重启，并进入空 Workspace。

### 4.2 根因

**根因不是扩展代码在 Folder 变化时调用了重建，而是 F10 的验收场景和验收表述把两类不同的
VS Code 生命周期混在了一起：**

1. “同窗口 Workspace 内的普通 Folder 增删”——当 Workspace 已是多根、且首 Folder 不变时，
   平台不重启 Extension Host；扩展只更新 Binding / Local Bridge，Webview 应保持。
2. “Workspace 类型转换（单根 → 多根）”——平台必须停止/启动 Extension Host 才能切换
   Workspace 存储、Configuration 与 deprecated `workspace.rootPath` 语义；Webview 随之重建。
3. “删除首 Folder”——平台为兼容 `workspace.rootPath` 重启 Extension Host；Webview 随之重建。
4. “删除唯一 Folder / 切换 Folder / 打开另一个 Folder”——平台进入空 Workspace、整窗 reload 或新窗口；
   Webview / Extension Host / Session 生命周期都不同，不能与普通 Folder 增删用同一验收标准。

F10 的“A → B”实际是 (2) + (3) 的组合；它没有覆盖 (1)。
因此，F10 观察到 `webviewRebuilt=true` 是**正确的观察结果**，但把它归因为“扩展在 Folder 变化时
无必要地重建 Webview”是不正确的；应归因为两个平台强制转换。

同时，F10 的验收指标“Webview 页面不重建”在 (2)/(3) 下无法由扩展实现满足：
WebviewView 由 Extension Host 控制，平台不提供跨 Extension Host 重启保留 Webview 的 API。
能够保留的是 **独立进程的 DSH 实例、DSH Session 与聊天历史**，而不是 Webview 文档。

### 4.3 关于“WebviewView 是否被 dispose / iframe 是否独立 Reload”

- **扩展侧没有主动 dispose**：代码中 `view.dispose()` / `handleDispose()` 只会在扩展卸载或显式
  dispose 时发生；在 Extension Host 被平台停止时，宿主进程终止，旧 Webview 的 provider 上下文消失。
  诊断的扩展输出通道中，两次重启都看到新宿主的 `dshChat.view.assigned`，没有看到
  `dshChat.view.disposed`（因为旧宿主不是通过扩展逻辑正常 dispose）。
- **工作台页面未被重载**：诊断中 Workbench page target ID 与页面 marker 在两次 Extension Host 重启后
  保持不变；说明是 Extension Host 生命周期，不是整个窗口 renderer 的 reload。
- **Shell 与 DSH iframe 都被重新创建**：诊断中 Shell target ID 与 DSH target ID 在每次重启后都变化；
  这排除了“仅 iframe 在旧 Shell 内独立导航”的解释。扩展没有在 Folder 变化时重新设置
  `webview.html` 或 `frame.src`；新 Shell/iframe 是新视图解析的结果。
- **`webviewRebuilt=true` 的准确含义**：F10 的 `webviewPagePersisted=false` 表示原 DSH 文档内
  marker 丢失。结合诊断，它对应“Extension Host 重启 → 新视图解析 → 新 Shell → 新 DSH iframe”。
  单凭 F10 的 JSON 不能区分这两次重启，也不能证明是扩展主动重建。

---

## 5. VS Code 平台限制

### 5.1 WebviewView 的生命周期保证

VS Code 官方 API/文档（1.151.1 的 `vscode.d.ts` 与 Webview 指南）可确认：

- `resolveWebviewView` 在视图第一次变为可见时被调用；视图被重新显示时也可能再次调用：
  [`vscode.d.ts#L10338-L10348`](https://github.com/microsoft/vscode/blob/1.151.1/src/vscode-dts/vscode.d.ts#L10338-L10348)。
- 默认情况下，视图隐藏时 Webview 的底层 document 会被释放，只保留 WebviewView 对象：
  [`vscode.d.ts#L10299-L10309`](https://github.com/microsoft/vscode/blob/1.151.1/src/vscode-dts/vscode.d.ts#L10299-L10309)。
- `retainContextWhenHidden` 可以避免隐藏时释放 Webview 内容；隐藏时脚本会被 suspend，
  重新显示时恢复；隐藏期间扩展不能向其发送消息：
  [`vscode.d.ts#L11756-L11773`](https://github.com/microsoft/vscode/blob/1.151.1/src/vscode-dts/vscode.d.ts#L11756-L11773)。
- 用户从视图上下文菜单显式隐藏视图时，View 会被 dispose 并触发 `onDidDispose`：
  [`vscode.d.ts#L10254-L10262`](https://github.com/microsoft/vscode/blob/1.151.1/src/vscode-dts/vscode.d.ts#L10254-L10262)。
- 设置 `webview.html` 会替换整个 Webview 内容，类似 reload iframe，并重置脚本状态：
  [Webview API 文档](https://code.visualstudio.com/api/extension-guides/webview)（“Setting `webview.html` replaces the entire webview content, similar to reloading an iframe...”）。
- 本扩展注册时使用 `retainContextWhenHidden: true`：
  [`chat-view.ts#L231-L235`](../src/chat/chat-view.ts#L231-L235)。
  因此**折叠/切换侧栏组**应保留 Webview 内容；但 `retainContextWhenHidden` 只作用于同一
  Extension Host 内的“隐藏/显示”，无法跨 Extension Host 重启保留内容。

### 5.2 平台在 Folder / Workspace 变化时的强制行为

以下都是 VS Code 平台行为，不是本扩展的实现选择：

| 场景 | 平台行为（1.151.1） | 对 Webview 的影响 |
| --- | --- | --- |
| 多根 Workspace 内添加/删除非首 Folder | `ConfigurationService.doUpdateFolders` 原地更新；触发 `onDidChangeWorkspaceFolders`；不重启 Extension Host | 可保留（本扩展已验证） |
| 多根 Workspace 内首 Folder 改变（删除、重排、替换） | `WorkspaceChangeExtHostRelauncher` 重启 Extension Host（为 deprecated `workspace.rootPath`） | Extension Host 重启，Webview 重建 |
| 单根 Folder → 添加 Folder 形成多根 | `doAddFolders` 进入新 Workspace；`NativeWorkspaceEditingService.enterWorkspace` 停止/启动 Extension Host | Extension Host 重启，Webview 重建 |
| 单根 Folder 删除唯一 Folder | `removeFolders` → `createAndEnterWorkspace([])` | Extension Host 重启，Webview 重建 |
| 同一窗口重新打开另一个 Folder | 走 `openWindow` / 窗口 reuse；已有窗口会 unload + load 新配置 | 整窗 renderer 与 Extension Host 重新加载，Webview 无法保留 |
| 在新窗口打开另一个 Folder | 新窗口、新 Extension Host；旧窗口保持 | 旧窗口 Webview 保留；新窗口重新建立 |
| Extension Host Reload | 现有 Webview 的 Extension Host 上下文终止；新宿主重新注册/解析视图 | Webview 重建；本扩展可通过 adopt 保留 DSH PID/Session |
| WebviewView 折叠 / 切换侧栏组 | View 对象保留；默认释放 webview document；`retainContextWhenHidden` 可保留内容 | 本扩展（retain=true）预期不重建；显式隐藏仍会 dispose |
| 从视图菜单显式隐藏 WebviewView | `onDidDispose`；再次显示会重新 `resolveWebviewView` | 扩展保留 adapter/DSH，但页面重建 |
| 主题/字体/配置变化（本扩展相关键） | 只触发扩展事件；不重启 Extension Host | 不重建（ThemeSync 通过 postMessage） |

关键源码依据：

- 多根原地更新与事件：
  [`configurationService.ts#L266-L274`](https://github.com/microsoft/vscode/blob/1.151.1/src/vs/workbench/services/configuration/browser/configurationService.ts#L266-L274)、
  [`configurationService.ts#L353-L356`](https://github.com/microsoft/vscode/blob/1.151.1/src/vs/workbench/services/configuration/browser/configurationService.ts#L353-L356)、
  [`configurationService.ts#L818-L820`](https://github.com/microsoft/vscode/blob/1.151.1/src/vs/workbench/services/configuration/browser/configurationService.ts#L818-L820)。
- 单根 → 多根 / `enterWorkspace`：
  [`abstractWorkspaceEditingService.ts#L461-L481`](https://github.com/microsoft/vscode/blob/1.151.1/src/vs/workbench/services/workspaces/browser/abstractWorkspaceEditingService.ts#L461-L481)、
  [`electron-browser/workspaceEditingService.ts#L201-L263`](https://github.com/microsoft/vscode/blob/1.151.1/src/vs/workbench/services/workspaces/electron-browser/workspaceEditingService.ts#L201-L263)。
- 首 Folder 改变触发重启：
  [`relauncher.contribution.ts#L268-L366`](https://github.com/microsoft/vscode/blob/1.151.1/src/vs/workbench/contrib/relauncher/browser/relauncher.contribution.ts#L268-L366)。
- 删除唯一 Folder：
  [`abstractWorkspaceEditingService.ts#L495-L520`](https://github.com/microsoft/vscode/blob/1.151.1/src/vs/workbench/services/workspaces/browser/abstractWorkspaceEditingService.ts#L495-L520)。
- 窗口 reuse 的 unload/load：
  [`windowsMainService.ts#L1749-L1816`](https://github.com/microsoft/vscode/blob/1.151.1/src/vs/platform/windows/electron-main/windowsMainService.ts#L1749-L1816)。
- WebviewView 的 resolve / dispose / 隐藏：
  [`mainThreadWebviewViews.ts#L56-L117`](https://github.com/microsoft/vscode/blob/1.151.1/src/vs/workbench/api/browser/mainThreadWebviewViews.ts#L56-L117)、
  [`webviewViewPane.ts#L111-L115`](https://github.com/microsoft/vscode/blob/1.151.1/src/vs/workbench/contrib/webviewView/browser/webviewViewPane.ts#L111-L115)、
  [`webviewViewPane.ts#L157-L166`](https://github.com/microsoft/vscode/blob/1.151.1/src/vs/workbench/contrib/webviewView/browser/webviewViewPane.ts#L157-L166)、
  [`webviewViewService.ts#L95-L140`](https://github.com/microsoft/vscode/blob/1.151.1/src/vs/workbench/contrib/webviewView/browser/webviewViewService.ts#L95-L140)。

**平台约束结论：**

- 在 Extension Host 重启时，VS Code **不保证** WebviewView 或 iframe 持续存在；扩展没有 API 可以保留它。
- 在单根 → 多根、删除首 Folder、删除唯一 Folder、整窗打开另一个 Folder 时，平台会在扩展代码之外
  触发 Extension Host（或整窗）重启。扩展无法通过现有 API 避免 Webview 重建。
- 只有“已有多个 Folder 且不改变首 Folder 的普通增删”和“仅修改扩展内部 Active Root”等路径，
  才在平台层面允许 Webview 持续存在。

---

## 6. 哪些场景能够避免重建，哪些不能

### 6.1 能够避免重建（在平台不重启 Extension Host 的前提下）

1. **多根 Workspace 内添加/删除非首 Folder**：扩展的 `onDidChangeWorkspaceFolders` → Binding → Sync 链路已正确；
   本轮诊断已验证 Extension Host PID、Shell/DSH target ID、DSH marker 全部保持。
2. **通过产品命令切换 Active Root**（`SKILL Studio: Select the DSH Active Workspace Root`）：
   只更新 `WorkspaceBinding` 和 `WorkspaceSync`，不修改 VS Code `workspace.folders` 顺序；
   不应触发平台 relauncher。源码：
   [`extension.ts#L486-L509`](../src/extension.ts#L486-L509)。
   本轮未做真实 GUI 验证，列入下一轮测试矩阵。
3. **Theme/字体/配置变化**：只更新 ThemeSync / postMessage，不重设 `webview.html`；不重建。
4. **WebviewView 折叠/切换侧栏组（不显式隐藏）**：本扩展设置 `retainContextWhenHidden: true`；
   预期只触发 visibility 事件，页面保留（脚本可能 suspend）。本轮未做真实 GUI 验证，列入测试矩阵。
5. **Chat 隐藏后重新打开（非显式隐藏视图）**：扩展保留 adapter/DSH；如果只是视图可见性变化，页面不重建。
   若通过视图上下文菜单“隐藏”导致 dispose，则重建是平台设计行为。

### 6.2 不能避免重建（平台强制）

1. **单根 Folder → 添加 Folder 进入多根 Workspace**：平台停/启 Extension Host。
2. **多根 Workspace 删除/更换/重排首 Folder**：平台 relauncher 重启 Extension Host。
3. **删除唯一 Folder / 关闭 Workspace**：平台进入空 Workspace 并重启 Extension Host。
4. **同一窗口打开另一个 Folder**：窗口 reuse 的 unload/load；整窗重建。
5. **Extension Host Reload**（开发者命令、扩展安装/更新、信任状态转换等）：平台重启 Extension Host。
6. **从视图菜单显式隐藏 WebviewView**：视图 dispose；重新显示时 resolve。
7. **窗口关闭后重新打开**：新的时间点；不能要求页面保留。

### 6.3 对 F10 A→B 的判定

F10 A→B 同时命中了 6.2 的第 1 和第 2 条，因此：

- **“Webview 页面不重建”不能作为该操作的验收标准**；
- 符合平台约束的验收标准是：
  - DSH service PID 不变；
  - DSH Session ID 不变；
  - Chat 历史仍显示；
  - Workspace Context 最终正确（`SYNCED`，Agent 能读取新 root 的文件）；
  - Webview 允许重建；
  - 记录从操作开始到 composer 可交互 / `SYNCED` 的恢复时间，作为性能基线。

### 6.4 关于“不能完全避免”的说明

本报告不声称通过扩展最小修改可以让上述 6.2 场景“Webview 不重建”。原因：

- Webview 内容由 Extension Host 提供，Extension Host 停止时 Webview 文档必然被替换；
- `retainContextWhenHidden` 只在同一 Extension Host 内有效，不能跨宿主重启；
- 即使改为 WebviewPanel、或改用其他视图类型，也无法跨 Extension Host 重启保留；
- 把 DSH UI 移出 Webview（独立浏览器/Companion）会违反本轮“不新增 Companion / 不重构生命周期”的约束。

---

## 7. 最小整改方案

### 7.1 产品实现：本轮不需要修改

- 对 **6.1 的同窗口、非首 Folder 变化**，现有代码已经满足目标；不需要改 `extension.ts`、
  `chat-view.ts`、`workspace-binding.ts`、`workspace/sync.ts` 或 `instance/manager.ts`。
- 对 **6.2 的平台强制转换**，不存在仅靠扩展最小修改即可避免 Webview 重建的 API/机制。
- 因此，本轮**不建议**改产品代码；不新增 Manager/Companion/跨宿主契约，不重构 Webview 或 DSH 生命周期。

### 7.2 验收与诊断：下一轮的最小整改（需 Owner 确认后实施）

这部分只改验收/工具与诊断，不改产品行为：

1. **拆分 F10 验收场景，禁止一个 marker 覆盖多个操作**：
   - `F10-A` 多根 Workspace（已有 ≥2 个 Folder）→ 添加/删除非首 Folder：
     期望 Extension Host 不重启、Shell/DSH target 不变、marker 存活、Binding 更新、DSH 状态同步；
   - `F10-B` 单根 → 多根转换：
     期望平台强制 Extension Host 重启，允许 Webview 重建；验证 DSH PID/Session/历史与 Workspace Context；
   - `F10-C` 多根内删除首 Folder：
     同 `F10-B` 的平台强制重建验收；
   - `F10-D` 同一窗口打开另一个 Folder / Extension Host Reload：
     单独定义；不得与 `F10-A` 混用“Webview 不重建”标准。
2. **修正 marker 测量**：
   - 每个操作前后分别设置/读取新的唯一 marker（例如 `pageToken = crypto.randomUUID()`）；
   - 记录 `extensionHostPid`（来自 `exthost.log`）、`shellTargetId`、`dshTargetId`、`webview` 相关扩展输出事件；
   - 把 `webviewPagePersisted` 作为观测字段，不再由它单独推导“webviewRebuilt”；
   - 不把 `GUI.12` 的旧 marker 当作独立证据；
   - 在证据中记录操作起止的绝对时间与 `--add` / `--remove` CLI 返回时间。
3. **采集扩展输出通道**：
   - 从 `<user-data>/logs/*/window*/exthost/output_logging_*/*-SKILL Studio DSH.log` 读取
     `extension.activate`、`workspace.binding.*`、`workspaceBinding.folders-changed`、
     `dshChat.view.assigned`、`dshChat.connect.*`、`extension.activation-adoption`、`dshChat.instance.restored`；
   - 将它们与 `exthost.log` 的 PID 启停时间、CDP target ID 对齐。
4. **可选：将本报告的诊断脚本作为原型保留或合并**：
   - 新建的 [`webview-lifecycle-diagnostic.mjs`](../../../scripts/dsh-for-vscode/webview-lifecycle-diagnostic.mjs)
     已覆盖上述测量，可复现 `--add` / `--remove` 两种场景；
   - 它不是产品代码，未接入 `package.json` / CI；下一轮可按 Owner 决定并入 GUI 验收脚本，
     或在并入后删除该独立脚本。
5. **恢复时间优化（仅作为候选，不在本轮实施）**：
   - 诊断显示每轮重启的主要成本是 `manager.adopt()` 的实例校验/恢复（约 4.5 秒）和 DSH Web UI 加载；
   - 若 Owner 希望缩短平台强制重启后的恢复时间，可另开任务分析 `restoreOwnedHostHeld` /
     `verifyInstance` / 页面启动；不得以降低身份/进程校验安全性为代价；
   - 这属于产品行为优化，需要单独授权、测试与风险评审，不能作为 F10 分析报告的默认整改。

### 7.3 建议直接采用的验收调整

- **不再是“25.4 秒说明 Webview 有 bug”**；把它记录为“平台强制重启后的恢复基线”，
  并在 F10 报告/Issue #17 的后续说明中区分 `F10-A`（可避免）与 `F10-B/C/D`（平台强制）。
- 如果 Owner 要求“同一窗口 Folder 增删不重建”，验收应针对 `F10-A`；
  如果要求覆盖原 F10 A→B（添加 B 后删除 A），则在验收标准中明确接受 Webview 重建，
  仅检查 DSH PID/Session/历史/Context。

---

## 8. 修改文件及预期影响

本轮只新增分析/诊断文件，未修改产品实现代码、现有测试断言或 PR 草稿状态：

| 文件 | 类型 | 说明 |
| --- | --- | --- |
| [`extensions/dsh-for-vscode/evidence/F10_WEBVIEW_LIFECYCLE_ANALYSIS.md`](F10_WEBVIEW_LIFECYCLE_ANALYSIS.md) | 新增文档 | 本分析报告 |
| [`scripts/dsh-for-vscode/webview-lifecycle-diagnostic.mjs`](../../../scripts/dsh-for-vscode/webview-lifecycle-diagnostic.mjs) | 新增诊断脚本 | 手动运行；不修改产品行为；未接入 package.json / CI |
| [`extensions/dsh-for-vscode/evidence/f10-webview-lifecycle-diagnostic/diagnostic.json`](f10-webview-lifecycle-diagnostic/diagnostic.json) | 新增证据 | 真实 VS Code 1.151.1 诊断记录 |
| [`extensions/dsh-for-vscode/evidence/f10-webview-lifecycle-diagnostic/run.log`](f10-webview-lifecycle-diagnostic/run.log) | 新增证据 | 诊断脚本输出 |
| [`extensions/dsh-for-vscode/evidence/f10-webview-lifecycle-diagnostic/extension-output-single-folder.log`](f10-webview-lifecycle-diagnostic/extension-output-single-folder.log) | 新增证据 | 场景 A 的扩展输出通道（已脱敏路径） |
| [`extensions/dsh-for-vscode/evidence/f10-webview-lifecycle-diagnostic/extension-output-multi-root.log`](f10-webview-lifecycle-diagnostic/extension-output-multi-root.log) | 新增证据 | 场景 B 的扩展输出通道（已脱敏路径） |

预期影响：

- 产品行为：**无变化**。
- 诊断脚本：仅手动运行，启动隔离的 VS Code 窗口与受管 DSH 实例，结束后停止；不是产品路径，不随扩展包发布。
- 现有 F10 证据：未删除、未覆盖；F10 报告保持原样，本报告作为其“尚存风险/未解决问题”的分析补充。
- PR：仍保持 **OPEN / Draft**；未合并、未转 Ready、未打 Tag、未发布。

---

## 9. 潜在风险

1. **VS Code 版本依赖**：本轮结论基于 1.151.1。`WorkspaceChangeExtHostRelauncher` 与
   deprecated `workspace.rootPath` 相关；未来 VS Code 若移除/改变该机制，删除首 Folder 可能不再重启
   Extension Host。验收应记录实际生命周期，而不是把“首 Folder 删除一定重启”硬编码成永久规则。
2. **平台内部实现变化**：`enterWorkspace`、`addFolders`、`removeFolders`、WebviewView 内部实现可能变化；
   本轮源码引用仅针对 1.151.1 tag。每次新 VS Code 版本应重新运行诊断并对照证据。
3. **F10 旧结论需重述**：F10 原始 `webviewPagePersisted=false` 不能区分一次/两次重建；`GUI.12` 的
   `webviewPagePersisted=false` 使用了未重置的 marker。后续报告/Issue 评论若不修正，容易继续把平台行为
   误归因为扩展缺陷。建议在 Issue #17 后续说明中链接本报告。
4. **恢复时间优化风险**：诊断显示 `manager.adopt()` 校验与 DSH Web UI 加载是主要耗时；
   任何加速都涉及实例身份/进程/liveness/token 校验，若降低校验强度可能引入重复实例、接管错误实例或
   误杀仍在运行的 DSH。该优化必须另行授权、单独测试，不能与 F10 分析混为最小修改。
5. **诊断脚本的环境依赖**：脚本依赖 Windows PowerShell、固定 VS Code 路径/可执行文件、本机 DSH Desktop
   与 CDP；未接入 CI；DSH 仍会按其自身规则启动/清理。它不是跨平台自动化验收的替代品。
6. **证据脱敏**：诊断证据包含临时路径、实例/会话标识和扩展输出日志；脚本已对用户目录/临时目录/
   URI 用户名做脱敏，并在提交前检查了常见凭据模式。后续新增证据仍需沿用同样的脱敏规则，
   不要把原始 `settings.json`、launch token、cookie 或 adapter 入口 secret 写入仓库。
7. **验收覆盖缺口**：F10 仍没有真实 GUI 覆盖 `Select Active Root`、hide/show、显式隐藏 View、
   Extension Host Reload、整窗打开另一个 Folder、真实多 Session 关闭等场景；本轮仅在测试矩阵中提出，
   未声称 PASS。
8. **F10 原始证据的 `interactiveElapsedMs` 语义易误读**：该脚本在 `SYNCED` 之后才等待 composer，
   `interactiveElapsedMs` 仅比 `syncedElapsedMs` 多 1ms 不代表“Webview 在一毫秒内恢复”；它是测试顺序
   和检查时点造成的。后续应以扩展输出日志/真实事件顺序为准。

---

## 10. 测试矩阵

说明：
- `平台强制` 表示 VS Code 会重启 Extension Host 或整窗，Webview 重建属于预期；
- 本轮 `diagnostic` 列是真实 GUI（VS Code 1.151.1）结果；`待补` 表示尚未在真实 GUI 中覆盖。

| 编号 | 场景 | 平台行为 | 扩展侧预期 | 本轮证据 | 关键断言 |
| --- | --- | --- | --- | --- | --- |
| T-A | 已有多根 Workspace，添加非首 Folder | 不重启 Extension Host | 只更新 Binding / Sync，不重建 | 已做（场景 B，`--add C`）：PASS | Extension Host PID 不变；Shell/DSH target 不变；marker 存活；Binding rootCount+1 |
| T-B | 已有多根 Workspace，删除非首 Folder | 不重启 Extension Host | 只更新 Binding / Sync，不重建 | 已做（场景 B，`--remove B`）：PASS | 同上；Binding rootCount-1；DSH PID/Session 不变 |
| T-C | 已有多根 Workspace，删除首 Folder | 平台 relauncher 重启 Extension Host | 允许 Webview 重建；DSH PID/Session 保留 | 已做（场景 B，`--remove A`）：PASS（平台重建） | 新 Extension Host PID；新 target；DSH PID 不变；Empty/FOLLOW 状态按 Folder 列表正确；无重复 DSH |
| T-D | 单根 Folder → 添加 Folder 进入多根 | `enterWorkspace` 重启 Extension Host | 允许 Webview 重建；DSH PID/Session 保留 | 已做（场景 A，`--add B`）：PASS（平台重建） | 新 Extension Host PID；DSH PID 不变；新宿主 Binding=UNBOUND_MULTI_ROOT；不重启 DSH |
| T-E | 单根 Folder 删除唯一 Folder / 关闭 Folder | 平台进入空 Workspace 并重启 Extension Host | 允许 Webview 重建；DSH 运行状态按 Stop 语义 | 待补（源码依据） | 访问已取消 Folder 被拒绝；不自动选择 Home；DSH 不被误杀 |
| T-F | 产品命令切换 Active Root（不修改 VS Code Folder 顺序） | 不重启 Extension Host | 只更新 Binding / Sync / DSH cwd | 待补（源码/单测基础） | target 不变；marker 存活；Binding=MANUAL/FOLLOW 符合预期；DSH 目录通过 Bridge 改变 |
| T-G | 折叠/切换侧栏组，视图仍存在（retainContextWhenHidden） | 仅 visibility 事件；内容保留 | 不重建；脚本 suspend 后恢复 | 待补 | 无 `onDidDispose`；Shell/DSH target 不变；marker 存活；Chat 历史仍在 |
| T-H | 从视图菜单显式隐藏 WebviewView 后重新显示 | 平台 dispose 视图，重新 resolve | 保留 adapter/DSH；页面重新加载 | 待补 | `onDidDispose`；新 `resolveWebviewView`；DSH PID/Session 保留；页面重建被接受 |
| T-I | Extension Host Reload（开发者命令/扩展更新/信任状态切换） | 平台重启 Extension Host | adopt 同一 DSH；Webview 重建 | 部分既有：`HOST.07` adoption 测试；F10 诊断间接覆盖两次 Host 重启 | DSH PID/Session 不变；Webview 重建；无重复实例；恢复时间记录 |
| T-J | 同一窗口打开另一个 Folder | 窗口 reuse，整窗 reload | 不保证旧 Webview；按平台 | 待补 | 明确是否新窗口/同窗口；DSH PID/Session 按实际平台定义，不与 T-A/T-B 混用 |
| T-K | 主题/字体/配置变化（本扩展相关键） | 不重启 Extension Host | ThemeSync postMessage，不重建 | 既有 ThemeSync 证据；本轮未触发真实主题切换 | target 不变；marker 存活；theme ack/状态正常 |
| T-L | 窗口关闭/重新打开 | 平台窗口生命周期 | 新窗口/新实例；按 Stop 设置 | 既有 cleanup/双窗口证据 | 不把新窗口与旧窗口的 DSH PID/Session 混比 |

### 10.1 每个 T-A/T-B 场景的建议断言细节

1. **无 Extension Host 重启**：操作时间窗内 `exthost.log` 没有 `Extension host terminating` /
   `Extension host with pid ... exiting` / 新的 `Extension host with pid ... started`；
   扩展输出通道没有新的 `extension.activate`。
2. **无 Webview target 变化**：`Target.getTargets` 中 Shell webview target ID、DSH iframe target ID
   与操作前完全一致；Workbench page target ID 也一致。
3. **DSH 文档 marker 存活**：操作前后分别设置唯一 marker 并读取；仍为原 token。
4. **DSH service PID 不变**：实例记录中的 `pid` 与操作前一致；`instanceId` 一致；Session ID 一致。
5. **Workspace Binding 正确**：根数/状态与期望一致；没有自动选择根；MANUAL/FOLLOW 语义不变。
6. **真实 Agent 读取**：新加/保留的 Folder 内 marker 文件能被 Agent 正确读取（F10 已有 `PROJECT-B-MARKER` 等模式）。
7. **ThemeSync 正常**：主题/字体 metrics 与 ack 继续；不因 Folder 变化触发重渲染。
8. **不伪装**：不得用截图、静态 HTML 或 mock DOM 代替真实 DSH 页面。

### 10.2 每个 T-C/T-D/T-I 场景的建议断言细节

1. 允许并记录 Extension Host PID 变化、`dshChat.view.assigned`、新 Shell/DSH target ID、marker 丢失；
2. 必须验证 DSH service PID、Session ID、Chat 历史、Workspace Context、MANUAL/FOLLOW、ThemeSync；
3. 记录恢复时间：操作开始 → composer 可交互、操作开始 → `SYNCED`；
4. 不允许因平台重启留下第二个 DSH 实例，不允许把旧 Session 丢失说成“已恢复”；
5. 恢复时间只作为性能基线，不以“Webview 未重建”作为通过条件。

---

## 11. 建议的验收标准

### 11.1 可避免重建的验收（针对真正同窗口、多根、非首 Folder 变化）

在以下前提下：
- VS Code 窗口已经是多根 Workspace；
- 添加/删除的 Folder 不是 `workspace.folders[0]`；
- 不显式隐藏/销毁 WebviewView；
- Extension Host 不因扩展安装/更新/信任变化等其它原因重启。

验收标准：

- [ ] DSH service PID 不变；
- [ ] DSH Session ID 不变；
- [ ] Extension Host PID 不变；无新的 `extension.activate`；
- [ ] Chat Shell webview target ID 与 DSH iframe target ID 均不变；
- [ ] Chat Webview 文档 marker 存活（每个操作独立设置、独立读取）；
- [ ] Chat 历史不丢失；
- [ ] Workspace Context 更新正确（Binding / Sync / 修订号正确；`SYNCED` 或相应状态）；
- [ ] Agent 能读取新 Workspace 中的文件；
- [ ] MANUAL / FOLLOW 状态行为不变；
- [ ] ThemeSync 不受影响；
- [ ] 无重复 DSH 实例，无 Local Bridge 孤端口/重复端口依赖。

**这组标准对应 T-A/T-B，也是本轮认为当前实现已经满足、无需产品代码修改的目标。**

### 11.2 平台强制重建的验收（针对 T-C/T-D/T-I/T-J 等）

必须明确区分并单独定义：

- [ ] 允许 Webview 重建；记录 Extension Host PID 变化、新 Shell/DSH target、marker 丢失；
- [ ] DSH service PID 不变（若平台允许 adopt 的场景，如 T-C/T-D/T-I；整窗打开另一个 Folder 视实际平台）；
- [ ] DSH Session ID 不变（同上；T-J 需按新窗口/同窗口 reload 的实际生命周期单独判定）；
- [ ] Chat 历史不丢失；
- [ ] Workspace Context 正确（Binding / Sync / 目标根目录，Agent 可读文件）；
- [ ] MANUAL / FOLLOW 行为不变；
- [ ] ThemeSync 不受影响；
- [ ] 记录从操作开始到 composer 可交互和到 `SYNCED` 的时间，作为性能基线；
- [ ] 不以“Webview 页面重建”作为失败条件；
- [ ] 不把 F10 的 `25.4s` 当作通过阈值，也不把它当作扩展缺陷证据；
- [ ] 若 Owner 需要 SLA，应基于基线单独批准；本轮不自行设定。

**这组标准对应 F10 原 A→B（`T-D` + `T-C`）、Extension Host Reload（`T-I`）和整窗打开 Folder（`T-J`）。**

### 11.3 额外建议

- 对于 T-J（同一窗口打开另一个 Folder）：先在真实 GUI 中确认 VS Code 是“整窗 reload”还是“新窗口”；
  两种情况的 DSH 实例和 Session 验收不同，不得直接沿用 T-A/T-B 的“PID/Session 保持不变”。
- 对于 T-G/T-H：在真实 GUI 中分别验证“折叠/切换组”和“从视图菜单显式隐藏”。
  `retainContextWhenHidden` 只对前者提供保护；后者 dispose/重新 resolve 属平台设计。
- 对于 T-F：产品 Active Root 是扩展内部概念，不等于 VS Code 的 `workspace.folders[0]`；
  选择 Active Root 不应触发平台重启，但需要用真实命令入口验证。
- 证据必须包含：扩展输出通道、`exthost.log` PID、CDP target ID、操作起止时间、真实 DSH DOM/AI 读取结果；
  禁止只提供截图或静态 HTML。

---

## 12. 建议的下一轮具体整改任务

以下任务尚未执行，等待 Owner 确认；均不改变产品架构。

1. **任务 N1（测试场景拆分，最高优先级）**：修改 `gui-chat-acceptance.mjs`（或新增独立 F10 验收脚本），
   把 T-A/T-B 与 T-C/T-D 分开；每个操作设置新 marker，记录 Extension Host PID/target ID/扩展输出日志；
   删除/修正 `webviewRebuilt` 的派生逻辑与 `GUI.12` 旧 marker 用法。
2. **任务 N2（真实 GUI 正向验证）**：实现 T-A/T-B 的真实 GUI 步骤并保留为 F10 主目标：
   多根 Workspace → 加/删非首 Folder → 无 Extension Host 重启、Shell/DSH target 不变、marker 存活、
   Binding 更新、Agent 读取新 Folder、MANUAL/FOLLOW、ThemeSync。
3. **任务 N3（平台强制场景基线）**：实现 T-C/T-D/T-E/T-I 的恢复时间记录与 DSH PID/Session/历史验收；
   不再要求 Webview 不重建。
4. **任务 N4（待补真实 GUI 场景）**：T-F（Active Root）、T-G/T-H（hide/show）、T-J（打开另一个 Folder）、
   T-L（整窗打开 Folder/新窗口边界）。
5. **任务 N5（可选性能专项，需单独授权）**：若 Owner 希望降低平台强制重启后的恢复时间，
   另开任务分析 `manager.adopt()` 校验与 DSH Web UI 启动；不得降低身份/进程校验安全性，
   不得引入新的 Companion/架构。
6. **任务 N6（文档同步）**：更新 F10 报告/Issue #17 的后续说明，引用本报告，
   区分“同窗口非首 Folder 变化”和“平台强制生命周期转换”，并说明当前 PR 仍为 Draft。

PR #18 继续 **OPEN / Draft**；以上任务不包含合并、转 Ready、打 Tag 或发布。

---

## 13. 证据索引

### 13.1 本轮新增

- 本报告：[`F10_WEBVIEW_LIFECYCLE_ANALYSIS.md`](F10_WEBVIEW_LIFECYCLE_ANALYSIS.md)
- 诊断脚本：[`scripts/dsh-for-vscode/webview-lifecycle-diagnostic.mjs`](../../../scripts/dsh-for-vscode/webview-lifecycle-diagnostic.mjs)
- 诊断 JSON：[`f10-webview-lifecycle-diagnostic/diagnostic.json`](f10-webview-lifecycle-diagnostic/diagnostic.json)
- 诊断运行日志：[`f10-webview-lifecycle-diagnostic/run.log`](f10-webview-lifecycle-diagnostic/run.log)
- 场景 A 扩展输出：[`f10-webview-lifecycle-diagnostic/extension-output-single-folder.log`](f10-webview-lifecycle-diagnostic/extension-output-single-folder.log)
- 场景 B 扩展输出：[`f10-webview-lifecycle-diagnostic/extension-output-multi-root.log`](f10-webview-lifecycle-diagnostic/extension-output-multi-root.log)

### 13.2 F10 既有证据

- F10 报告：[`fd-c-01-f08-f09-f10-REPORT.md`](fd-c-01-f08-f09-f10-REPORT.md)
- F10 JSON：[`gui-chat-vscode-1.151.1.json`](gui-chat-vscode-1.151.1.json)
- F10 运行日志：[`f10-vscode-1.151.1/run.log`](f10-vscode-1.151.1/run.log)
- F10 截图：`f10-vscode-1.151.1/f10-workbench-initial.png`、`f10-vscode-1.151.1/f10-workbench-after-switch-b.png`
- 历史 1.150.0 证据：[`gui-chat.json`](gui-chat.json)

### 13.3 关键源码

- 扩展入口/事件订阅：[`extension.ts`](../src/extension.ts)
- WebviewView 与连接状态机：[`chat-view.ts`](../src/chat/chat-view.ts)
- Shell / iframe：[`shell.ts`](../src/chat/shell.ts)
- Workspace Binding：[`workspace-binding.ts`](../src/workspace/workspace-binding.ts)
- Workspace Sync：[`workspace/sync.ts`](../src/workspace/sync.ts)
- Local Bridge：[`local-adapter.ts`](../src/transport/local-adapter.ts)
- Incident Manager adopt/restore：[`manager.ts`](../src/instance/manager.ts)
- Extension Host adoption 测试：[`test/host/index.ts`](../test/host/index.ts)
- GUI 验收脚本：[`gui-chat-acceptance.mjs`](../../../scripts/dsh-for-vscode/gui-chat-acceptance.mjs)

### 13.4 平台源码 / 文档（VS Code 1.151.1）

- `addRemoveFolders` CLI/主进程入口：
  [windowsMainService.ts#L604-L610](https://github.com/microsoft/vscode/blob/1.151.1/src/vs/platform/windows/electron-main/windowsMainService.ts#L604-L610)、
  [windowsMainService.ts#L796-L805](https://github.com/microsoft/vscode/blob/1.151.1/src/vs/platform/windows/electron-main/windowsMainService.ts#L796-L805)、
  [workbench/electron-browser/window.ts#L1023-L1048](https://github.com/microsoft/vscode/blob/1.151.1/src/vs/workbench/electron-browser/window.ts#L1023-L1048)
- `addFolders` / `removeFolders` / `createAndEnterWorkspace`：
  [abstractWorkspaceEditingService.ts#L461-L481](https://github.com/microsoft/vscode/blob/1.151.1/src/vs/workbench/services/workspaces/browser/abstractWorkspaceEditingService.ts#L461-L481)、
  [abstractWorkspaceEditingService.ts#L495-L520](https://github.com/microsoft/vscode/blob/1.151.1/src/vs/workbench/services/workspaces/browser/abstractWorkspaceEditingService.ts#L495-L520)、
  [abstractWorkspaceEditingService.ts#L531-L552](https://github.com/microsoft/vscode/blob/1.151.1/src/vs/workbench/services/workspaces/browser/abstractWorkspaceEditingService.ts#L531-L552)
- 本地窗口 `enterWorkspace` 停/启 Extension Host：
  [electron-browser/workspaceEditingService.ts#L201-L263](https://github.com/microsoft/vscode/blob/1.151.1/src/vs/workbench/services/workspaces/electron-browser/workspaceEditingService.ts#L201-L263)
- 首 Folder 改变触发 Extension Host 重启：
  [relauncher.contribution.ts#L268-L366](https://github.com/microsoft/vscode/blob/1.151.1/src/vs/workbench/contrib/relauncher/browser/relauncher.contribution.ts#L268-L366)
- 多根 Workspace 原地更新：
  [configurationService.ts#L266-L274](https://github.com/microsoft/vscode/blob/1.151.1/src/vs/workbench/services/configuration/browser/configurationService.ts#L266-L274)、
  [configurationService.ts#L353-L356](https://github.com/microsoft/vscode/blob/1.151.1/src/vs/workbench/services/configuration/browser/configurationService.ts#L353-L356)、
  [configurationService.ts#L818-L820](https://github.com/microsoft/vscode/blob/1.151.1/src/vs/workbench/services/configuration/browser/configurationService.ts#L818-L820)
- 窗口 reuse 的 unload/load：
  [windowsMainService.ts#L1749-L1816](https://github.com/microsoft/vscode/blob/1.151.1/src/vs/platform/windows/electron-main/windowsMainService.ts#L1749-L1816)
- WebviewView 源码：
  [webviewViewPane.ts#L111-L115](https://github.com/microsoft/vscode/blob/1.151.1/src/vs/workbench/contrib/webviewView/browser/webviewViewPane.ts#L111-L115)、
  [webviewViewPane.ts#L157-L166](https://github.com/microsoft/vscode/blob/1.151.1/src/vs/workbench/contrib/webviewView/browser/webviewViewPane.ts#L157-L166)、
  [webviewViewService.ts#L95-L140](https://github.com/microsoft/vscode/blob/1.151.1/src/vs/workbench/contrib/webviewView/browser/webviewViewService.ts#L95-L140)、
  [mainThreadWebviewViews.ts#L56-L117](https://github.com/microsoft/vscode/blob/1.151.1/src/vs/workbench/api/browser/mainThreadWebviewViews.ts#L56-L117)
- Webview 生命周期 API 注释：
  [vscode.d.ts#L10254-L10262](https://github.com/microsoft/vscode/blob/1.151.1/src/vscode-dts/vscode.d.ts#L10254-L10262)、
  [vscode.d.ts#L10299-L10309](https://github.com/microsoft/vscode/blob/1.151.1/src/vscode-dts/vscode.d.ts#L10299-L10309)、
  [vscode.d.ts#L10338-L10348](https://github.com/microsoft/vscode/blob/1.151.1/src/vscode-dts/vscode.d.ts#L10338-L10348)、
  [vscode.d.ts#L11756-L11773](https://github.com/microsoft/vscode/blob/1.151.1/src/vscode-dts/vscode.d.ts#L11756-L11773)
- 官方 Webview 指南：
  [Webview API](https://code.visualstudio.com/api/extension-guides/webview)

### 13.5 本轮执行的验证命令

- `node --check scripts/dsh-for-vscode/webview-lifecycle-diagnostic.mjs`：PASS
- `pnpm exec biome check scripts/dsh-for-vscode/webview-lifecycle-diagnostic.mjs`：PASS
- `node scripts/dsh-for-vscode/webview-lifecycle-diagnostic.mjs`：真实 VS Code 1.151.1 运行，
  证据写入 `f10-webview-lifecycle-diagnostic/`；场景 A、B 均产生可解析证据。
- 未运行产品全量测试：本轮未修改产品代码；不把“未运行”表述为 PASS。

---

## 14. 最终判断（供 Owner 决策）

1. **实际根因**：F10 的 A→B 不是一个“普通 Folder 变化”，而是两次 VS Code 平台强制
   Extension Host 重启（单根→多根转换 + 删除首 Folder）。Webview 重建是平台行为；
   扩展代码中没有 Folder 变化 → Webview 重建路径。
2. **是否可以通过最小修改解决**：
   - 对真正同窗口、多根、非首 Folder 变化：**现有实现已经满足**，无需产品修改；
   - 对 F10 原始的 A→B：**不能通过扩展最小修改避免 Webview 重建**，除非改变操作序列
     （例如多根 Workspace 内非首 Folder 变化），或放弃 VS Code Webview（违反约束）；
   - 可以最小修改的是**验收/诊断**：拆分场景、修复 marker、采集 Extension Host/target 事件和阶段计时。
3. **推荐方案**：保持现有架构和产品代码不变；下一轮按 §12 的 N1–N4 调整验收与诊断，
   先验证 T-A/T-B 的“不重建”目标，再单独验收 T-C/T-D/T-I 的平台强制恢复；
   恢复时间优化若需要，另行授权（N5）。
4. **备选方案**：
   - 备选 1：仅保留诊断脚本与报告，不改现有 GUI 验收；
   - 备选 2：将 F10 A→B 场景改为“多根 Workspace 加/删非首 Folder”，把原 A→B 作为平台强制恢复场景；
   - 备选 3（不推荐）：为了保留 Webview 而把 DSH UI 移出 VS Code Webview/引入 Companion——违反本轮约束，
     不采用。
5. **是否需要改变原有架构**：**不需要，也不建议**。本报告没有提出 Theme Manager、Companion、
   共享主题 Runtime、跨宿主契约或 DSH 生命周期重构。
6. **PR 状态**：继续 **OPEN / Draft**；未合并、未转 Ready、未打 Tag、未发布。

---

*本报告基于 2026-12-22 的仓库 Head 与 VS Code 1.151.1 实测；后续 VS Code 版本变化需要重新验证平台生命周期。*

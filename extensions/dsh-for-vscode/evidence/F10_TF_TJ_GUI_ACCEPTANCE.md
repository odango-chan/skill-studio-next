# F10｜T-F / T-J 真实 GUI 验收报告

> 本报告是 **T-F 与 T-J 的真实 GUI 定点验收**，不是架构重构或性能优化报告。
> 本轮未修改产品实现代码、未修改 Webview / Shell / iframe 架构、未新增 Companion、
> Theme Manager 或共享 Runtime、未重构 DSH 生命周期、未降低 `manager.adopt()` 校验强度。
> PR #18 保持 **OPEN / Draft**，Issue #17 保持 **OPEN**；未合并、未转 Ready、未打 Tag、未发布。

## 0. 结论摘要

- **T-F（`SKILL Studio: Select the DSH Active Workspace Root`）：PASS（24 / 24 项检查通过）。**
  通过真实 Command Palette 与真实 Quick Pick 选择 `project-b` 后，只有 Workspace Binding、
  Local Bridge 状态与 DSH Session 的 working directory 改变；Extension Host PID、DSH PID、
  `instanceId`、Session ID、Shell target、DSH iframe target、Webview marker 与 Chat 历史均保持。
  真实 Agent 在 `project-b` 中读到了唯一测试文件。
- **T-J（VS Code 原生 `File: Open Folder...`）：FAIL（12 / 16 项检查通过）。**
  实际行为是 **复用原窗口并整窗 Reload**：Workbench page target 未变、Renderer 重新加载、
  Extension Host 重启、Webview / Shell / DSH iframe 均重新解析。当前扩展随后 **启动了一个新的
  DSH 实例**而不是接管仍在运行的旧实例：旧 DSH 进程仍存活，新 DSH PID / `instanceId` 不同，
  Session ID 变化，新 Chat 没有旧历史。新 Workspace `project-b` 绑定正确，Agent 能读取新
  `project-b` 文件。**不满足 Issue #17 的原始产品目标。**
- **平台强制与扩展侧行为的区分**：`Open Folder` 导致的同窗口 Renderer Reload、Extension Host
  重启与 Webview 重建属于 VS Code 平台生命周期；但旧 DSH 进程在真实机器上仍然存活，
  扩展以 `workspaceKey` / `windowId` 未匹配为由未接管它并另起新实例，这是当前扩展的
  生命周期选择，不应全部归因于平台。详见 [C](#c-t-j-结果) 与 [E](#e-与-issue-17-原始-goal-的差距)。

## A. 测试环境

| 项目 | 实际值 |
| --- | --- |
| 仓库 | `odango-chan/skill-studio-next` |
| PR | #18 `[Draft][C3] Dynamic Workspace Binding without DSH restart`，OPEN / Draft |
| Issue | #17 `[C3] Workspace Binding 动态同步整改：切换 VS Code Workspace 不重启 DSH`，OPEN |
| 分支 | `feat/c3-workspace-binding-dynamic-sync-20261221` |
| 本次运行基线 Head | `8909bd0d83d623020f8b2105b06e0bb8336e8544` |
| VS Code | **1.151.1**（commit `5333c1dd678257d8b3d71cbd683e0923ad2d3d0d`，win32-x64） |
| 扩展 | `odango-chan.skill-studio-dsh` **0.1.0**，以 `--extensionDevelopmentPath` 运行真实 Extension Development Host |
| DSH | **0.3.0-rc.2**，由机器上的 DSH Desktop launcher 启动受管实例 |
| Node | `v24.18.0` |
| 操作系统 | Win32-x64，Windows 11，`10.0.26300` |
| 运行时间 | 2026-12-22（Asia/Shanghai） |
| 构建 | `pnpm run build:extension`（先执行） |
| 验收脚本 | `node scripts/dsh-for-vscode/f10-tf-tj-gui-acceptance.mjs` |
| 本轮最终运行 | `SSN_F10_TF_TJ_SCENARIO=both`，退出码 0（无致命脚本错误） |

隔离与真实性：

- 两个场景都使用 **独立隔离的 VS Code `--user-data-dir` 与 `--extensions-dir`**；
  每次运行创建独立临时根目录，结束后只保留证据并删除临时目录。
- 没有修改 `window.openFoldersInNewWindow` 等 VS Code 窗口设置；T-J 的实际路径就是隔离默认
  profile 下的真实 `File: Open Folder...` 结果。
- 没有使用 Mock DSH、静态 HTML 或模拟 DOM。Chat 操作通过 CDP 实现真实键盘/鼠标输入，
  进入真实 DSH Web UI，提交真实消息并等待真实 Agent 回复。
- T-J 的 `File: Open Folder...` 弹出的是 Windows 原生文件夹选择对话框。脚本用 Windows
  UI Automation 设置/确认文件夹并触发 `Select folder` 按钮，**没有**直接调用 VS Code
  `vscode.openFolder` API 或改写内部配置代替 GUI 操作。
- 原始证据已脱敏：不包含 cookie、adapter secret、`ackToken` / launch token 或凭据；
  JSON 中的 `ackToken` 为 `<redacted>`。唯一测试标记/测试文件内容不是凭据，保留在证据中
  用于证明每次操作都使用了不同的 marker 与 token。
- 本轮新增文件只有验收报告、诊断证据、验收脚本与原生对话框辅助脚本；产品源码无 diff。

## B. T-F 结果

### B.1 场景与操作

- 多根 Workspace：`tf-multi.code-workspace`，Folders 为 `project-a`、`project-b`。
- 初始状态绑定为 `UNBOUND_MULTI_ROOT`：多根窗口没有隐式默认 Active Root。
  DSH 实例按其 managed-neutral 目录启动；这是当前产品“无隐式猜测”策略的预期行为。
- 在真实 Chat 中：
  1. 通过真实 composer 发送消息，建立包含 `TF-HISTORY-...` 的 Chat 历史；
  2. 从真实 Command Palette 执行 `SKILL Studio: Select the DSH Active Workspace Root`；
  3. 在真实 Quick Pick 中过滤并选择 `project-b`；
  4. 之后再次在真实 Chat 中要求 Agent 读取 `project-b/tf-only-b.txt`。
- Command Palette 行：`SKILL Studio: Select the DSH Active Workspace Root`（下一项是
  `Restore DSH Workspace Root Following`）。
- Quick Pick 标题：`Select the DSH active workspace root`；初始两行 `project-a` / `project-b`，
  过滤后只剩 `project-b`。

### B.2 前后对照

| 项目 | 操作前 | 操作后 | 结论 |
| --- | --- | --- | --- |
| Extension Host PID | `27340` | `27340` | 不变 |
| DSH service PID | `20936` | `20936` | 不变，仍存活 |
| DSH `instanceId` | `0712bd45473ff46a050224f0` | `0712bd45473ff46a050224f0` | 不变 |
| DSH Session ID | `session-bb8f6ddc-7224-4e92-87e2-a13dd984df52` | 同左 | 不变 |
| Workbench page target | `07D3C91381217C916E0DE364E9F28308` | 同左 | 不变；页面未重载 |
| Chat Shell target | `CDE60A9E67B6C27297464240B8BD0BF0` | 同左 | 不变 |
| DSH iframe target | `AD3B8E9F41111667A4CCC0219DD9254B` | 同左 | 不变 |
| 当前 Active Root | `null`（`UNBOUND_MULTI_ROOT`，`targetPath=null`） | `project-b`（`MANUAL`） | 按真实命令切换 |
| Workspace Binding / Bridge | `UNBOUND_MULTI_ROOT`，`apply=false`，revision `2` | `MANUAL / SYNCED`，`targetPath=project-b`，`apply=true`，revision `3`，`resumeEpoch=2` | 正确同步 |
| 新 Webview marker | `TF-WB-29c454db-df24-4cba-ab7d-a0e07bba8237`（workbench）<br>`TF-DSH-fb82b58e-b66e-41d6-9e8c-5220152f3cb8`（DSH） | 两个值原样存在 | marker 保持 |
| Chat 历史 | `TF-HISTORY-21fd0641-2dd8-4644-ad19-264656b2f0a7` 已渲染 | 仍在页面正文中 | 历史保持 |
| DSH Host working directory | managed-neutral | `project-b`，Host status `200 / live=true`，`cwd=project-b` | 正确更新 |
| ThemeSync | HTTP 200，instanceId 同左，revision `3`，43 colors，dark | HTTP 200，instanceId 同左，revision `3`，43 colors，dark | 正常 |
| 实例登记 | 1 个实例记录 | 1 个实例记录，1 个 DSH iframe target | 无重复实例 |

Extension Host 日志与扩展 Output Channel 在操作窗口内没有出现 `terminate-message` / `exited` /
`started`，也没有新的 `extension.activate`、`dshChat.view.assigned`、`dshChat.connect.started`
或 DSH restore 事件。操作期间扩展 Output Channel 只有：
`workspace.binding.selected`、`workspaceSync.revision`、`workspaceSync.resume`、
`workspaceSync.ack`。这证明 Active Root 切换只走了 Binding / Local Bridge / Session working
directory 通道。

### B.3 真实 Agent 文件读取

- 文件：`project-b/tf-only-b.txt`；唯一内容：
  `TF-B-ONLY-6319d582-1e3f-439b-ae3d-934fc5a0a04e`。
- 真实 Agent 回复包含该唯一内容（`found=true`，`exact=true`），读取轮次耗时 `9644 ms`。
- 这是对“DSH 实际 working directory 已切换到新 Active Root”的独立佐证，不依赖界面显示。

### B.4 时间

| 阶段 | 耗时 |
| --- | --- |
| 操作开始 → 选定 Active Root | `914 ms` |
| 操作开始 → Bridge 报告 `MANUAL / SYNCED` | `1941 ms` |
| 操作开始 → DSH Host 读回 `cwd=project-b` | `1949 ms` |
| 操作开始 → Agent 文件读取完成 | `11717 ms`（读取轮次 `9644 ms`） |
| 操作开始 → Chat composer 可交互 | 操作前 composer 已可交互，切换后保持；无恢复等待 |
| Extension Host 重启 | 未发生 |
| DSH adopt | 未发生（无重启） |
| Web UI 恢复 | 未发生（页面未重载） |

**T-F 结论：PASS（24 / 24）。** 现有实现满足“只改变 Workspace Binding / Local Bridge 上下文，
不重建 Chat”的要求。T-F 只适用于多根 Workspace 中已声明的 Folder；它不会修改 VS Code 的
workspace folder 集合，也不用于打开不在当前 Workspace 中的新项目。

## C. T-J 结果

### C.1 场景与操作

- 独立隔离 profile，打开单 Folder 项目 `project-a`，启动真实 DSH Chat。
- 建立真实历史：`TJ-HISTORY-3a327dee-bc58-4f0f-9d30-8986b39570c4`，
  初始 Session：`session-ddbfa539-b273-4e3b-8fee-38a9d23ddba0`。
- 真实 Command Palette 执行 `File: Open Folder...`（行文本为
  `File: Open Folder... Ctrl + K Ctrl + O`），在 Windows 原生对话框中确认
  `project-b`。
- 新窗口未打开；同一 native window 被复用并重新加载。

### C.2 生命周期对照

| 项目 | 操作前（project-a） | 操作后（project-b） | 观察 |
| --- | --- | --- | --- |
| 窗口 | 原窗口 | 原窗口 | **复用原窗口** |
| Workbench page target | `EC0B747B05E3661BD3CEBF11953649EC` | 同左 | target ID 不变 |
| Workbench 标题 | `[Extension Development Host] project-a - Visual Studio Code` | `[Extension Development Host] project-b - Visual Studio Code` | 窗口内容已切换 |
| Workbench document marker | `TJ-OLD-WB-4a8fd9a0-e62c-4f6e-93b5-ab65a71579a1` | 已丢失 | **Renderer 重新加载** |
| Extension Host PID | `68856` | `62300` | 变化；旧 Host 先收到终止消息并退出 |
| Extension Host 事件 | — | `terminate-message` 10:05:20.205Z；旧 Host `exited` 10:05:20.213Z；新 Host `started` 10:05:21.783Z；`extension.activate` 10:05:22.443Z | 约 1.58 s 后新 Host 启动，约 2.33 s 后激活扩展 |
| Chat Shell target | `95AB079419903E5B25A6A4AB427CF9A1` | `35F551008E8D57FE79D4B17531EF5870` | 重新解析 |
| DSH iframe target | `41A8561E23138355B3E0F3C2EDEA542D` | `1099FF44F56BB7060861E581953BD03C` | 重新解析 |
| DSH service PID | `66416` | 旧实例仍存活；新实例 PID `54552` | **未沿用旧 DSH**；同时存在两个实例 |
| DSH `instanceId` | `ce8ba6553f60360cfe54ce26` | `d270d52e17de71649d023a20` | 变化 |
| Session ID | `session-ddbfa539-b273-4e3b-8fee-38a9d23ddba0` | `session-80c900a8-7c78-45d2-9a7a-3bd882693e3c` | 变化 |
| Chat 历史 | `TJ-HISTORY-...` 已渲染 | 新 Chat 中不存在 | **未保留** |
| Workspace Binding | `FOLLOW project-a`，`SYNCED` | `FOLLOW project-b`，`SYNCED`，revision `2` | 新 workspace 绑定正确 |
| Agent 读取 `project-b/tj-only-b.txt` | — | 找到唯一内容 `TJ-B-ONLY-8859ca24-61dd-4afb-850e-76276aa69c14` | 真实 Agent 读取成功 |
| 恢复时间 | — | 操作开始 → composer 可交互 `26863 ms`；→ `SYNCED` `28856 ms` | 见下 |

Extension Output Channel 的 T-J 关键事件：

```text
10:05:22.532Z extension.activate
10:05:25.175Z extension.activation-adoption {"status":"none"}
10:05:25.447Z dshChat.view.assigned
10:05:28.051Z dshChat.instance.start.intent   (new instance d270d52e17de71649d023a20)
10:05:41.230Z dshChat.instance.started       (pid 54552)
10:05:41.902Z dshChat.connect.connected
10:05:43.098Z dshChat.frame.loaded
10:05:45.332Z workspaceSync.ack {"status":"applied"}
```

即：

1. 扩展激活阶段尝试 adoption，但结果是 `{"status":"none"}`，没有接管旧 DSH；
2. 随后为新 Workspace 启动了新的 DSH 实例；
3. 旧实例 `ce8ba6553f60360cfe54ce26` / PID `66416` 在操作结束时的实例登记中仍为 `alive=true`；
4. 新 Chat 使用新 Session，旧历史不在其中。

### C.3 平台行为与扩展行为的分界

**VS Code 平台行为：**

- 同窗口 `Open Folder` 复用原 native window，但整窗 Renderer Reload：Workbench page target ID
  保持而页面 marker 丢失。
- Extension Host 重启，WebviewView 重新解析，Shell / DSH iframe 重建。
- `vscode.env.sessionId` 随新 Extension Host 变化：旧 `windowId`
  `5ed60a07-3159-4f8a-bc38-20f76a611b961797933887109` → 新 `windowId`
  `31f27984-1a2a-4b4d-9d5d-ff1e7bbb17ba1797933920664`。
- 扩展 API 没有“跨 Extension Host 重启保留 Webview”的能力，`retainContextWhenHidden`
  只作用于同一 Extension Host 内的隐藏/显示。

**当前扩展行为（不是平台强制）：**

- 旧 DSH 进程是独立进程，证据显示它在本次 Reload 后仍存活；扩展没有接管它，
  而是以新的 `workspaceKey` 和新的 `windowId` 启动第二个 DSH。
- 根因定位到当前 adoption 选择条件：`chooseRestorable()` 只接受
  `record.workspaceKey === 当前 workspaceKey` 或 `record.windowId === 当前 windowId` 的记录
  （`extensions/dsh-for-vscode/src/instance/identity.ts:1039-1060`，`manager.ts:548`、
  `manager.ts:2214`）。而 `windowId` 由 `vscode.env.sessionId` 生成
  （`extensions/dsh-for-vscode/src/extension.ts:137`），Open Folder 完整 Reload 后它发生变化。
- 因此 `adopt()` 返回 `none`，`ensureInstance()` 走 `startOwnHost()` 新启动实例
  （`manager.ts:718`）。旧记录既没有被接管，也没有在本次操作中被停止，形成了可观察的
  重复 DSH 实例。
- 这解释了 “DSH PID / Session / Chat 历史未保留” 与 “两个 live instance” 的结果。
  如果不修改这一点，只把问题归因于平台，会漏掉扩展侧可整改的部分。

### C.4 T-J 验收表

| 项目 | 验收内容 / 本次结果 |
| --- | --- |
| 窗口 | **复用原窗口**；没有新的 Workbench target |
| Workbench | **重新加载**；Workbench marker 丢失，标题从 project-a 变为 project-b |
| Extension Host | **PID 变化**：`68856 → 62300` |
| Webview | **重新解析**；Extension Host 重启后 `dshChat.view.assigned` 重新出现 |
| Shell | **target 变化**：`95AB… → 35F5…` |
| DSH iframe | **target 变化**：`41A8… → 1099…` |
| DSH | **PID / `instanceId` 未保持**：旧实例仍存活，新实例 PID `54552` |
| Session | **ID 未保持**：`ddbf… → 80c9…` |
| Chat | **历史未保留**：旧 `TJ-HISTORY-...` 不在新 Chat |
| Workspace | **正确切换**：`FOLLOW project-b / SYNCED` |
| Agent | **能读取新项目文件**：`project-b/tj-only-b.txt` 唯一内容被真实回复 |
| 恢复时间 | 操作 → composer `26863 ms`；→ `SYNCED` `28856 ms` |

**T-J 结论：FAIL（12 / 16）。** 4 个失败检查是：

- `DSH service PID/instanceId survive the reused window lifecycle`
- `DSH Session id is preserved across the reused-window reload`
- `Chat history is preserved across the reused-window reload`
- `final instance registry matches the observed window behavior`（观察到 2 个 live 实例）

## D. 性能分析

### D.1 T-F

| 阶段 | 数值 |
| --- | --- |
| 操作 → Active Root 选定 | `914 ms` |
| 操作 → Workspace `SYNCED` | `1941 ms` |
| 操作 → DSH Host 读回新的 Session working directory | `1949 ms` |
| 操作 → Agent 文件读取完成 | `11717 ms`（读取轮次 `9644 ms`） |
| 操作 → Chat composer 可交互 | 无需恢复；操作前已可交互 |
| Extension Host 重启耗时 | 不适用（未重启） |
| DSH adopt 耗时 | 不适用（未重启） |
| Web UI 恢复耗时 | 不适用（页面未重载） |

### D.2 T-J

| 阶段 | 数值 / 事实 |
| --- | --- |
| 操作开始 → Workbench 可加载完成 | `8258 ms` |
| 操作开始 → Chat composer 可交互 | `26863 ms` |
| 操作开始 → Workspace `SYNCED` | `28856 ms` |
| Extension Host 重启 | `terminate-message` 10:05:20.205Z → 新 Host `started` 10:05:21.783Z，**约 1578 ms**；→ 新扩展激活 10:05:22.443Z，**约 2238 ms** |
| DSH adopt 耗时 | **没有发生**：`extension.activation-adoption {"status":"none"}`（10:05:25.175Z），不能把新实例启动时间算作 adopt 耗时 |
| 新 DSH 实例启动 | `start.intent` 10:05:28.051Z → `instance.started` 10:05:41.230Z，**约 13179 ms**；`connect.connected` 10:05:41.902Z；`frame.loaded` 10:05:43.098Z |
| 操作开始 → Web UI `frame.loaded` | `26497 ms` |
| 操作开始 → Workspace ack | 10:05:45.332Z（`applied`），约 `28731 ms` |

说明：

- T-J 的 28.9 秒是从“执行 `File: Open Folder...`”开始，到新 Chat 的 composer 与
  Workspace 同步可用的完整恢复时间。它包含平台整窗 Reload、新 Extension Host 激活、
  新 DSH 实例启动、插件 profile bootstrap、新 Local Bridge 连接与 Web UI 加载。
- T-J 中不存在 adopt 阶段：旧 DSH 进程没有被采用，因此这里没有可报告的 adopt 耗时。
  要评估 adopt 性能，需要先实现并授权“同窗口 Reload 后接管旧实例”的路径。
- 以上数值来自真实运行日 log 与 `exthost.log` 时间戳；不是静态估算。
- T-F 与 T-J 的页面生命周期不同：T-F 的页面不重载，因此没有恢复耗时；
  T-J 的页面被平台 Reload，composer 恢复时间不能与 T-F 的“切换绑定耗时”直接比较。

## E. 与 Issue #17 原始 Goal 的差距

Issue #17 的原始 Goal：

> 切换 VS Code Workspace 时，在不重启 DSH、不重新加载 Chat、不丢失当前 Session 的情况下，
> 通过现有 Local Bridge 动态更新当前 DSH Session 的 workspace / working directory 上下文。

| Issue #17 目标 | T-F | T-J | 证据与说明 |
| --- | --- | --- | --- |
| 不重启 DSH | **PASS** | **FAIL** | T-F：DSH PID `20936` / `instanceId` 前后相同。T-J：旧 DSH PID `66416` 未重启但未被沿用；新 Workspace 另起 DSH PID `54552` / 新 `instanceId`，当前 Chat 没有跟着切换。 |
| 不重新加载 Chat | **PASS** | **FAIL** | T-F：Workbench / Shell / DSH iframe target 与两个 marker 全部保持。T-J：Workbench marker 丢失、Extension Host 重启、Shell / iframe target 被替换。 |
| 不丢失当前 Session | **PASS** | **FAIL** | T-F：Session ID `bb8f…` 前后一致，历史仍在。T-J：Session ID `ddbf… → 80c9…`，旧历史不在新 Chat。 |
| 自动同步 Workspace Context | **PASS** | **FAIL** | T-F：Binding `MANUAL / SYNCED` 到 `project-b`，DSH Host 读回 `cwd=project-b`，同一 Session 中 Agent 读取成功。T-J：新 Workspace 的 `project-b` 绑定正确，但由新 DSH 实例 / 新 Session 承载；原 Session 的上下文没有随 Workspace 更新。 |

补充：

- T-J 的“不重新加载 Chat”失败部分是 **VS Code 平台强制**（整窗 Reload / Extension Host 重启 /
  Webview 重建）；即便修复 DSH adopt，Webview 页面重建在当前约束下仍无法消除。
- T-J 的“不重启/不丢失 Session/自动同步 Context”失败并不能全部归因于平台：旧 DSH 进程
  仍在运行，扩展当前 adoption 规则选择了新实例。原始 Goal 的实现差距包含扩展侧可整改项。
- T-J 结束时两个 DSH 实例都 `alive=true`。本轮没有等待足够长的时间验证旧实例是否最终被
  reaper 回收；报告只陈述证据采集时的事实，不假设它会自动消失。

## F. 最终建议

1. **Active Root 是否可以作为推荐的无感 Workspace 切换方式？**
   **可以，推荐用于“多根 Workspace 内已声明项目的切换”。** T-F 的 24 项检查全部通过：
   不重启 DSH、不重载 Chat、不丢 Session、不换 target，并且真实 Agent 能读取新 root。
   适用边界：必须在多根 Workspace 中显式选择；不会更改 VS Code `workspaceFolders`，
   不能打开不在当前窗口中的新项目；初始多根窗口没有 Active Root，需要用户执行命令选择一次。

2. **原生 Open Folder 是否能够满足 Issue #17 原始产品目标？**
   **不能（在本次 VS Code 1.151.1 默认行为与当前扩展实现下）。** T-J 复用窗口并整窗 Reload，
   结果是 Extension Host 重启、Webview 重建、当前 Session 变化，原 Chat 历史不进入新页面。
   即使后续修复 DSH adopt，平台造成的 Chat 页面重载仍使“不重新加载 Chat”无法按字面满足。

3. **哪些限制来自 VS Code 平台？**
   同窗口 `Open Folder` 的 Renderer Reload、Extension Host 重启、WebviewView 重新解析
   属于平台强制；`retainContextWhenHidden` 只覆盖同一 Extension Host 内的隐藏/显示，
   无法跨 Extension Host 保留 Webview。当前 VS Code API 不含“整窗 Reload 后仍相同的稳定
   windowId”；本次证据中 `vscode.env.sessionId` 在 Reload 后变化。平台也没有在
   Extension Host 重启时保留 Webview 文档的 API。旧 DSH 实例持续存活本身不是平台强制的，
   而是扩展是否接管/停止它的策略问题。

4. **是否需要产品实现整改？**
   **需要针对 Open Folder 生命周期做意见明确的整改评估（本轮不实施）。** 当前实现的问题是
   `adopt` 在选择旧实例时依赖 `workspaceKey` 或当前 `windowId`；Open Folder 后两者都可能变化，
   于是新 Host 启动第二个 DSH 并遗留旧实例。建议 Owner 授权的最小整改方向：
   - 为受管实例提供一个 **跨整窗 Reload 稳定**的窗口/所有权标识（或同等强度的已验证关联），
     在同 native window 的 Open Folder Reload 后接管仍在运行的旧 DSH，使 Session / Chat 历史
     有机会继续；不能降低 `manager.adopt()` 的身份、进程与 token 校验强度。
   - 如果无法证明旧实例属于同一窗口，则在新 Host 启动时明确停止/回收旧实例，避免两个
     live DSH；同时把 Open Folder 定义为“新 Session”，并更新 Issue #17 的产品预期。
   - 为 T-J 增加回归验收（当前新增脚本可复用），把“平台 Reload”与“扩展 adopt/停止策略”
     分开断言。
   本轮未修改产品代码；以上仅为记录和最小整改建议。

5. **是否需要 Owner 决策接受体验降级？**
   **需要，前提是 Owner 把原生 Open Folder 纳入要求的 Workspace 切换方式。**
   平台强制 Webview 重建意味着无法同时满足“Open Folder 且 Chat 不重新加载”和
   “不把 DSH UI 移出 Webview、不新增 Companion”的约束；若要保留 Chat 页面只能改变架构，
   这超出本轮授权。Owner 需要在以下三者中选择：
   - 继续推荐 Active Root 作为多根切换方式，Open Folder 不承诺原 Session 连续；
   - 接受 Open Folder 后新 Session / 新 Chat，但要求修复重复 DSH 并明确告知用户；
   - 单独授权生命周期整改，优先保留 DSH PID/Session/历史，同时承认 Webview 仍会平台重建。
   T-J 当前结果不能满足原始 Goal，不能在没有 Owner 决策的情况下把它宣称为 PASS。

6. **下一阶段最小工作是什么？**
   - **Owner 决策**：明确原生 Open Folder 的期望（沿用当前 Chat，还是新 Session）。
   - 若授权整改：只做 Open Folder Reload 的 adoption / 停止策略与稳定窗口关联，
     保持完整身份校验，并补充 T-J 回归证据。
   - 若不授权整改：停止遗留 DSH、更新 Issue #17 目标与验收文案，把 Open Folder 明确
     标记为平台强制的 Chat 重建路径，并保留 Active Root 作为推荐的多根切换方式。
   - 用现有 T-F/T-J 脚本在后续变更上复跑；不要把 T-F 的通过外推到 T-J。
   - 继续遵守本轮边界：PR #18 保持 OPEN / Draft，Issue #17 保持 OPEN，不合并、不打 Tag、
     不修改产品架构。

## 证据索引

**独立目录：**

- T-F：`extensions/dsh-for-vscode/evidence/f10-tf-gui-acceptance/`
  - `diagnostic.json`：完整前后对照、24 项 checks、Chat 历史与 Agent 文件读取、时间戳。
  - `run.log`：真实 GUI 操作日志。
  - `extension-output.log`：扩展 Output Channel（SKILL Studio DSH）。
  - `exthost.log`：VS Code Extension Host 日志。
  - `tf-workbench-initial.png`、`tf-workbench-after-switch.png`：操作前后 Workbench 截图。
- T-J：`extensions/dsh-for-vscode/evidence/f10-tj-gui-acceptance/`
  - `diagnostic.json`：窗口行为、Extension Host / Webview / DSH / Session 前后对照、
    native dialog 自动化结果、16 项 checks、阶段事件。
  - `run.log`、`extension-output.log`、`exthost.log`。
  - `tj-old-workbench-initial.png`、`tj-reused-workbench.png`：操作前后 Workbench 截图。
- 合并证据：`extensions/dsh-for-vscode/evidence/f10-tftj-diagnostic.json` 与
  `f10-tftj-run.log`（包含两个 scenario 的结果）。

**脚本：**

- `scripts/dsh-for-vscode/f10-tf-tj-gui-acceptance.mjs`
- `scripts/dsh-for-vscode/f10-native-folder-dialog.ps1`（Windows 原生文件夹选择对话框辅助）

**截图说明：** Workbench 截图覆盖了实际 VS Code 窗口；DSH Web UI 是独立 OOPIF target，
通过 CDP 的 `Page.captureScreenshot` 单独捕获返回 null，因此证据目录中的截图是
Workbench 级截图（包含 Chat 所在窗口）。截图和原始 JSON 均可复核上述前后状态。

**本轮修改范围：** 仅新增报告、证据与验收脚本；未修改 `extensions/dsh-for-vscode/src`、
`dsh/plugins` 或其他产品实现代码。

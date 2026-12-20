# Issue #15 Demo 体验包（VSIX）

本目录是 **Issue #15 的 Demo 体验包下载目录**，不是正式发布，不是 Release，也没有打 Tag。
文件由 PR #16 的 Head `5386214cf915afcaee74fd85a7fd85c68f0e469a` 使用仓库现有
`@vscode/vsce` 打包机制生成。PR #16 保持 **OPEN / Draft**，未合并、未转 Ready。

## 1. 包含内容

| 项 | 值 |
| --- | --- |
| VSIX 文件 | `skill-studio-dsh-0.1.0-demo-5386214.vsix` |
| VS Code 扩展 | `odango-chan.skill-studio-dsh@0.1.0`（C 线） |
| 内置 DSH 插件 | `@skill-studio-next/dsh-theme@0.2.0`（B 线，位于 `resources/b-plugins/dsh-theme`） |
| 源码 Head | `5386214cf915afcaee74fd85a7fd85c68f0e469a` |
| 源码 Base | `main@709d278a354f7f3663d56de86c101a99dfb10042` |
| 文件大小 | 210,082 bytes |
| SHA-256 | `9b9360cb56d52a0ecc6c94d352a3575285b0efc57a4a853ab4301222b7819f39` |

B 插件已经随 C 扩展打包。首次打开受控 DSH Chat 时，C 会把该 B 插件安装到隔离的
`skillstudio` profile，不需要另外下载或手工放置插件。用户自己的全局 DSH Profile 不会被修改。

## 2. 下载

- 稳定分支路径：
  `https://github.com/odango-chan/skill-studio-next/raw/demo/issue-15-vsix-5386214/demo/issue-15/skill-studio-dsh-0.1.0-demo-5386214.vsix`
- 同一分支的文件页：
  `https://github.com/odango-chan/skill-studio-next/blob/demo/issue-15-vsix-5386214/demo/issue-15/skill-studio-dsh-0.1.0-demo-5386214.vsix`

建议下载后先核对 SHA-256：

```powershell
# Windows PowerShell
Get-FileHash .\skill-studio-dsh-0.1.0-demo-5386214.vsix -Algorithm SHA256
```

```bash
# macOS / Linux
shasum -a 256 skill-studio-dsh-0.1.0-demo-5386214.vsix
```

## 3. 安装前提

- VS Code Desktop `1.100.0` 或更高（本包在 `1.150.0` 上完成安装与主题采集验证）。
- 已安装 DeepSeek Harness（DSH），且满足以下任一条件：
  - DSH Desktop 已安装；或
  - `dsh` 在 `PATH` 上。
- 已测试的 DSH 版本：`0.2.2-rc.5`、`0.3.0-rc.4`。
- C 扩展的版本兼容标记目前以 `0.2.2` 系列为“支持”；在 `0.3.0-rc.4` 上该标记可能显示
  `unsupported-dsh:0.3.0-rc.4`，这是诊断信息，不阻断受控实例启动。真实 `0.3.0-rc.4`
  上的 B 应用已由 `theme-managed-dsh-0.3.0.json`（14/14 PASS）验证。
- 本 VSIX 未做市场签名；VS Code 可能提示“未知发布者/未签名”，本地体验可忽略。

## 4. 安装步骤

### 方式 A：命令行（推荐）

```bash
code --install-extension skill-studio-dsh-0.1.0-demo-5386214.vsix --force
```

### 方式 B：VS Code 界面

1. 打开 Extensions 视图。
2. 点击右上角 `...` → **Install from VSIX...**。
3. 选择 `skill-studio-dsh-0.1.0-demo-5386214.vsix`。
4. 安装完成后执行 **Developer: Reload Window**。

安装后可在 Extensions 中确认：

```bash
code --list-extensions --show-versions | findstr skill-studio-dsh
# macOS / Linux
code --list-extensions --show-versions | grep skill-studio-dsh
```

预期输出：`odango-chan.skill-studio-dsh@0.1.0`。

## 5. 最简体验验证

1. 用 VS Code 打开一个受信任的本地文件夹。
2. `Ctrl/Cmd+Shift+P` → **SKILL Studio: Open DSH Chat**。
   首次启动会创建本窗口独立的受控 DSH 实例，并把内置的
   `@skill-studio-next/dsh-theme@0.2.0` 安装到隔离的 `skillstudio` profile。
3. 等 Chat 显示后，执行 **SKILL Studio: Show Managed B Plugin Status**。
   预期：`dsh-theme` / `@skill-studio-next/dsh-theme` 为 installed/loaded，版本 `0.2.0`。
4. 执行 **SKILL Studio: Show Theme & Font Sync Status**。
   预期：能看到当前 theme kind、revision 和 ack/applied 状态。
5. 用 `Ctrl/Cmd+K Ctrl/Cmd+T` 在 Light / Dark 之间切换。
   预期：DSH Chat 的界面与代码配色跟随变化，Chat 不重载、Session 不丢失。
6. 修改 VS Code 的 `editor.fontSize`（例如 13 → 16）和 `editor.fontFamily`。
   预期：DSH Chat 的 **Code** 字体变化；UI 字体来自 Workbench 实测，不与编辑器字号混用。
7. 执行 **SKILL Studio: Toggle DSH Theme & Font Sync** 关闭再开启。
   预期：关闭后恢复 B 写入前的主题/字体；重新开启后再次应用当前 VS Code 状态。

## 6. 已知边界（不冒充 PASS）

- **Windows 真实宿主验收：NOT_RUN**。构建环境为 macOS arm64，没有 Windows 桌面/VM；
  Windows CI 只跑 Foundation 单测，不作为宿主验收。请 Owner 在 Windows 上完成第 5 节体验。
- **macOS 完整 E2E：BLOCKED（既有问题）**。C 的实例身份探针只支持 Windows/Linux，
  macOS 缺少 `processCreationTime`，无法完成“真实 VS Code → 受控 DSH → B 实时应用”的单窗口全链路。
  这不是本轮 ThemeSync 逻辑失败；分层证据为真实 VS Code 采集 5/5 + 真实 DSH/B 应用 14/14 ×2。
- **IR-04 遗留（P2，诊断性）**：同一实例 setBridge 重连时可能保留旧 ACK/revision；
  `noteServed` 会刷新同一个时间戳，重复 GET 而 ACK 未到时状态可能停留在 FOLLOWING；
  `noteServed` 也可能清掉 `reconnecting` 并短暂显示旧 APPLIED。复核意见明确将其视为
  **诊断性残留，不是已证明的视觉失败**；本轮不扩大整改范围，按要求保留记录。
- **未验证项**：真实手动覆盖/resume、两个真实 VS Code 窗口隔离、真实 B 停用/恢复、
  High Contrast Light 真实宿主、C 停用/卸载恢复，均仍为 NOT_RUN/PARTIAL。
- **A 主题不在本包内**：A 线（`skill-studio-theme`）的 F-01（Markdown Preview 代码块对比度）
  仍归 PR #14 处理；本 Demo 只交付 C + 内置 B 的主题/字体协同。
- 本包未包含 DSH 本体；DSH 是外部前提，不是 VSIX 内容。

## 7. 边界声明

- PR #16：**OPEN / Draft**，Head 仍为 `5386214cf915afcaee74fd85a7fd85c68f0e469a`。
- 本目录所在分支仅用于下载体验包；没有合并、没有 Tag、没有 GitHub Release、没有 Marketplace 发布。
- 相关交付记录与验证结果统一记录在 Issue #15。

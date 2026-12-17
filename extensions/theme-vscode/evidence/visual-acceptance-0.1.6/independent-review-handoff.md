# 独立复核交接（ChatGPT）

本文件是证据交接说明，不是产品文件，也不是验收 PASS 声明。

## 给独立复核者的范围

- 仓库：`odango-chan/skill-studio-next`
- PR：[#14](https://github.com/odango-chan/skill-studio-next/pull/14)，OPEN / Draft
- 产品采集基线：`26812bd88e66a3dfa2f37db9a52db538be292908`
- 候选：`odango-chan.skill-studio-theme@0.1.6`
- 本轮新增证据目录：`extensions/theme-vscode/evidence/visual-acceptance-0.1.6/`
- 真实宿主：VS Code 1.151.0，Windows 11 x64；全部新截图来自 1.151.0
- 旧 `extensions/theme-vscode/evidence/screenshots/` 是历史证据，不属于本轮
  0.1.6 截图集。

产品代码在本轮不应有修改。除本目录外，PR 分支不应出现本次采集引入的产品
diff；请用 `git diff <product-head>..HEAD -- extensions/theme-vscode` 检查，
确认只新增了 `evidence/visual-acceptance-0.1.6/**`（其余证据目录保持不变）。
历史 `extensions/dsh-for-vscode/resources/` 是采集前就存在的未跟踪内容，不应
进入本轮提交。

## 请独立核实

1. **身份**：VSIX 版本 0.1.6、10186 bytes、7 entries；安装后版本 0.1.6；
   本地重新打包的 SHA-256 与 CI artifact SHA-256 差异只由 ZIP 时间戳造成。
2. **截图真实性**：144 张 PNG 均在 manifest 中，尺寸和 SHA-256 一致；使用
   真实 VS Code 窗口的 `PrintWindow`，未裁剪、未缩放。状态由公开命令 / 设置、
   真实鼠标键盘和 UIA 驱动。
3. **环境**：VS Code 1.151.0；无其他主题扩展；Pylance / Python 等语言扩展
   不是主题插件；Dark / High Contrast 是内置宿主主题，不是 SKILL Studio
   Dark 交付。VS Code 在本会话中由 1.150.0 自动更新到 1.151.0，因此本轮与
   历史 CI 的宿主版本不同。
4. **对比度**：按角色复核 `contrast-report.md`：
   - 普通文本 4.5:1、大文本 3:1、图标和非文本边界 3:1；
   - Disabled 不套用 4.5:1，但记录可见性；
   - Error / Information 在实际界面中主要作为图标，按 3:1 判断，同时记录
     “若作为正文”的不足；
   - 不要把所有 Token 统一按普通文本处理。
5. **重点 Findings**：
   - F-01（P1）：`terminal.ansiWhite` / host bright white 在 Light 终端上
     实际不可见（1.07:1）；请判断是否应阻断视觉验收。
   - F-02–F-04（P2）：普通 UI 文本、非文本图标 / focusBorder、语法角色
     对比度不足；
   - F-05/F-06（P3）：bright ANSI 宿主回退、hover / error-info 作为正文
     的补充。
6. **Markdown Preview**：
   - H1/H2 绿色一致；H3 有 focusBorder 标记；
   - 表头颜色与原生 Chat 信息框：Light 完全一致；Dark 相差 1 个 RGB 单位；
     High Contrast 表头 `#000000` vs Chat info `#0E0801`（高对比 CSS 有意
     使用宿主 `editor.background`，见 F-07 / `contrast-report.md`）；
   - 表头 / 正文共享列宽、内容自适应列宽、窄窗口局部滚动；
   - Python / YAML 代码高亮、代码复制、anchor 链接导航；
   - 用户 Preview 字体和 `markdown.styles` 覆盖。
7. **交互状态**：Hover、Focus-visible、Selected、Disabled、Error、Warning、
   Information 的代表性截图；HC 中部分宿主状态无额外像素变化，见
   `interaction-report.md`。
8. **未覆盖项**：OS `forced-colors`、Light High Contrast、完整键盘遍历、
   用户最终视觉验收均为 `NOT_RUN`，不要由静态断言或 CI 推断为 PASS。
9. **PR 状态**：保持 OPEN / Draft；未合并、未转 Ready、未打 Tag、未发布。

## 复现命令

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\extensions\theme-vscode\evidence\visual-acceptance-0.1.6\automation\capture.ps1 -ReuseProfile -ThemeSet All -KeepWindowOpen
```

```powershell
$py = "$env:USERPROFILE\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\python\python.exe"
& $py .\extensions\theme-vscode\evidence\visual-acceptance-0.1.6\automation\contrast-ratios.py
& $py .\extensions\theme-vscode\evidence\visual-acceptance-0.1.6\automation\validate-evidence.py
& $py .\extensions\theme-vscode\evidence\visual-acceptance-0.1.6\automation\build-screenshot-index.py
```

## 已知限制

- 本轮视觉复核使用 Windows OCR、UIA 结构测量与截图像素取样，仍需要人工
  观感确认；不宣称独立复核已通过。
- 预览页在 `Ctrl+End` 后的空白尾部在关闭主题扩展的对照运行中也能复现，
  因此不作为本主题缺陷。
- 平台为 Windows，屏幕缩放 125%；未测试其他 DPI / 操作系统。
- 采集证据与产品 PR 在同一分支上；证据提交会改变 PR Head，但产品代码内容
  仍保持在采集基线。

请独立复核者按上述清单自主判断，不接受本文件的结论作为自我 APPROVE。

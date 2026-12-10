# F01 DSH Workspace & Skill Navigator

> 版本：0.1.3 · 状态：DRAFT · 日期：2026-12-09

关联需求见 [SR-002](../SR/SR-002-PythonSkill%E5%B7%A5%E4%BD%9C%E5%8C%BA%E4%B8%8E%E6%BA%90%E7%A0%81%E7%BC%96%E8%BE%91.md)。

当前证据：发现与只读浏览有 POC 证据。完整 Workspace 绑定与文件操作待验收。

本功能只描述 DSH Client（B 产品线）的 Session Workspace 导航，不是独立 Package Explorer Extension。后者属于 A 产品线，使用自己的 Activity Bar View Container 和 VS Code Workspace API，详见 [Package Explorer 只读设计](../architecture/package-explorer-extension.md)。

Package Explorer 自己读取 Project 级 Dependency 契约（见 [dependency-contract.md](../architecture/dependency-contract.md)），不依赖 DSH Client、DSH Core、Session 或 Workspace Bridge；Procedure 由用户直接编辑工作区文件，或未来由 B 产品线的 DSH Chat（DSH Web 右侧 Studio/Chat，或 `odango-chan.skill-studio` 0.4.0 VS Code 扩展的 Secondary Side Bar DSH Chat）的 CA 模式生成/修改，两个 Extension 都不生成 Procedure。

## F01.01 Workspace / Session 绑定

用户打开 Skill 时，Host 核对所选根与会话根。切换 Session 后若根已漂移，暂停读写并提示重新绑定。

## F01.02 Skill 发现与元数据

读取配置的 Skill 根和 SKILL.md 元数据。把 DSH 可发现的有效包与普通目录区分显示；名称、说明来自实际文件。

## F01.03 Workspace / Skill 文件树

从绑定根列出目录，按页加载大目录。截断、路径拒绝和无权限分别呈现，禁止跨 Skill 读取。

## F01.04 文件读取、导航和刷新

选择条目按真实路径及文件版本读取，定位到工作区文件。外部变更触发刷新，已有编辑缓冲时转交 F02 处理冲突。

## 文件导航

DSH Explorer 顶部显示绑定的 Workspace；树的第一层展示发现的 Skill，展开后显示 SKILL.md、references/ 和实际存在的脚本。选择文件后同步更新左栏路径、活动文件和右栏内容。加载下一页时保留当前选中项。空列表显示已扫描的位置；读取失败时在原节点提供重试。Session 切换导致根失效时清空旧树并提示重新绑定。

## 文件选择与读取时序

面板现有 Panel 从 authorSession 取得 sessionId，从会话表取得 cwd，再挂载 WorkspaceExplorer。复用 discoverSkills、listWorkspaceDirectory 与 remote.workspaceFiles.read/list。树只保存规范化的相对路径、展开项和分页状态。编辑器打开身份由 Workspace、Session、相对路径共同确定。切换根时即使 Session 未变也要取消旧请求，清除旧根的目录结果。

readTextAtPath 已逐页检查 offset、eof 与 version，目前返回拼接的显示文本。浏览可继续使用这一返回值。可编辑文档须另外取得完整原文和基准版本。只在 session、根、文件与读取代次仍匹配时提交响应。验收时让 A 文件的读取晚于 B 文件返回，最终两栏均应显示 B。

## 修订记录

2026-12-03 · 0.1.0 · 依据功能树和关联 SR 整理本功能的子项、行为与验收范围。

2026-12-04 · 0.1.1 · 补充本功能的界面入口、状态反馈与交互。

2026-12-04 · 0.1.2 · 补充实现边界、数据流与验证路径。

2026-12-09 · 0.1.3 · 保持 B 产品线定位；链接 Package Explorer 只读设计；补充 Project 级 Dependency 契约与 Procedure 责任说明（PR #24 第二轮整改）。

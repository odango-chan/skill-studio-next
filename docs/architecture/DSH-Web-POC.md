# DSH Web POC：当前实现与剩余验收

> 历史阶段记录（2026-12-03）：下述 PR #4/#5 与旧 POC 的验收事实保留用于追溯。当前产品源代码已统一到 `packages/skill-studio/`，当前 Pages 以 `tools/pages/pack.mjs` 和 `examples/workspace/` 为准。

> 版本：0.2.0 · 状态：POC 部分通过；完整验收未完成 · 日期：2026-12-03  
> 关联 SR-001、SR-002、SR-005、SR-007；总跟踪 [Issue #3](https://github.com/odango-chan/dsh-skill-studio/issues/3)。

## 1. 固定基线

- DSH：0.2.2-rc.5 / 9c2670d3bce5275e0d1610272958121af87787bb。
- 新仓 main：f39f2b749abb28eeb6fb70ff905efec720f8e1ca。
- PR #4：DSH Host / Client / Bundle 与 CA Agent Preset。
- PR #5：Workspace Skill 发现、文件树和只读文本浏览。
- PR #5 最终 Head：89fb9b7fd882c9dad477232d7955e039896794f7；[workflow #47063200785](https://github.com/odango-chan/dsh-skill-studio/actions/runs/47063200785) SUCCESS。
- 合入 main 后 [workflow #47064108788](https://github.com/odango-chan/dsh-skill-studio/actions/runs/47064108788) 的 Preview、Pages Artifact、Deploy 三个 Job 均 SUCCESS。

## 2. 已验证能力

| 项目 | 当前证据 | 边界 |
|---|---|---|
| 外部 Bundle 安装 / 启用 | Native DSH Web Profile smoke 通过 Plugins → Add plugin | 固定 DSH 版本和测试 Profile |
| Studio Panel 生命周期 | 打开 SKILL Studio 面板；卸载后入口消失、Host dispose | 不是完整产品 UI 验收 |
| CA Mode Preset | Settings → Agent presets 中可见 CA 模式 | 验证注册，不等于真实模型驱动创作 |
| Workspace Skill 发现 | 递归 workspaceFiles.list | 只读；有遍历深度、目录数和 Skill 数量上限 |
| 文件内容读取 | 分页 workspaceFiles.read | 只读 UTF-8 文本；读取期间版本变化则失败 |
| 文件安全 | 相对路径校验、跨 Skill 读取隔离、错误传播和版本一致性测试 | 尚无写入、保存或编辑器冲突验收 |
| Pages 静态预览 | main 手动 workflow 完成 Pages Deploy | DSH Web Worker 静态预览，不是 Hosted DSH Web |

浏览器预览样例包含两个 Skill，并验证 SKILL.md、procedure.py 和资源文件内容与 Workspace 源文件一致。隐藏目录、.gitignore 忽略目录和大小写变体也有测试覆盖。

## 3. 当前 UI 能力边界

当前 Panel 提供：
- Packages / Skills 列表；
- Workspace 目录树；
- 当前 Skill 的关联文件；
- Source 文本只读预览。

当前 Panel **不提供**：
- Source 编辑器、缓冲区、dirty state、保存和 Undo/Redo；
- 文件创建、重命名、删除；
- Preview Host / Markdown 预览；
- Agent 写入后的编辑器同步；
- Python LSP、ruff、pytest 或 Runtime Run UI。

CA 模式 Agent Preset 和 ca-skill-author Skill 已随 Bundle 打包，但 native smoke 不配置模型凭据，不执行真实模型驱动的多文件修改。

## 4. 剩余验收

| 顺序 | 验证 | 状态 |
|---|---|---|
| 1 | Plugin 安装、启用、面板打开、卸载与 Host dispose | POC PASS |
| 2 | Workspace Skill 发现和只读浏览 | POC PASS |
| 3 | Workspace 同根编辑、保存、重开 | NOT_RUN |
| 4 | Agent 实际修改 Skill、权限批准/拒绝和文件版本保护 | NOT_RUN |
| 5 | Agent 修改与编辑器 dirty buffer 同步、冲突恢复 | NOT_RUN |
| 6 | Python Editor LSP / ruff / pytest | NOT_RUN |
| 7 | CA Runtime 真实执行与 Trace | NOT_RUN |
| 8 | Hosted DSH Web HTTPS、服务端 Workspace 持久化、备份和重启恢复 | NOT_RUN |

Issue #3 保持 OPEN。SR-001、SR-002、SR-005、SR-007 仍为 DRAFT；本文件中的 POC PASS 不自动完成其全部 AC。

## 5. 部署边界

GitHub Pages 当前托管静态 DSH Web Worker 预览，使用 keyless mock profile。它适合快速展示和浏览 POC，不承载完整服务端 DSH Host、生产 Agent 凭据、Hosted Workspace 持久化或 CA Runtime。

完整在线版仍按 Hosted DSH Web 设计：受控服务器、HTTPS 反向代理、持久化 DSH_HOME / Profile / Workspace、服务端凭据、备份、重启恢复和升级回滚。详见 [在线部署与持久化](https://github.com/odango-chan/dsh-skill-studio/blob/main/docs/architecture/在线部署与持久化.md) 与 [部署蓝图](https://github.com/odango-chan/dsh-skill-studio/blob/main/deploy/README.md)。

## 6. 修订记录

| 日期 | 版本 | 修订者 | 修改 | 原因 |
|---|---|---|---|---|
| 2026-12-03 | 0.2.0 | GPT-6.2 | 将原设计阶段 POC 方案更新为 PR #4/#5 已实现状态，补充 Pages 部署和剩余验收 | 避免把已实现的 POC 继续写成 NOT_RUN，也避免把 POC 夸大为完整产品 |

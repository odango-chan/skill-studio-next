# ADR-0004：两个独立 VS Code Extension + 恢复旧 Studio Dependency 契约

> 状态：ACCEPTED（设计决策，由负责人确认） · 日期：2026-12-09
> 关联：Issue [#20](https://github.com/odango-chan/dsh-skill-studio/issues/20)、Issue [#23](https://github.com/odango-chan/dsh-skill-studio/issues/23)、PR [#24](https://github.com/odango-chan/dsh-skill-studio/pull/24)
> 上游：无（本仓产品架构决策）；依赖：旧仓 `ca-skill-studio-demo@9505e9f9bc4359be4438f2c5c39c49f93f9f785a`

## 背景

PR #24 第一轮设计把 Package Explorer 与 DSH Core / Workspace Bridge / IDE Bridge 绑定，并把 Procedure 生成、AI Authoring、Python 消费资源生成放进 Skill Python。第二轮独立评审结论为 CHANGES_REQUESTED，主要问题：

- 旧 Studio 已有真实 Dependency 实现（`skillc.project/v0.1`、`skillc.lock/v0.1`、`.skill-studio/dependencies/<digest>/`），新设计却用含糊措辞把旧能力写成“待恢复”，同时虚构了旧实现没有的 rebuildable cache、Remove GC、原子 Update Lock 和 `generated/python` 摘要覆盖。
- Dependency Lock 是 Workspace Folder / Project 级，不是 Skill 级。
- 公共 API 缺少 Project Context、Project Dependency、Provider 生命周期与错误隔离。
- Extension ID 未固定；导入入口、Library 来源、Procedure 责任归属不清晰。
- 总体架构仍把 Package Explorer 放进 DSH Client / IDE Bridge。

## 决策

1. **保留两个独立 Extension + 一个 Pack**
   - Package Explorer：独立只读基础 VS Code Extension，自己的 Activity Bar，只读 Skills/Dependencies，真实文件导航，公共 API v1。
   - Skill Python：独立功能 VS Code Extension，`extensionDependencies` 依赖 Package Explorer，提供 Python DSL 语言服务、Python Preview、Schema/OpenAPI Importer（原始内容层）与首期 Dependency Service。
   - SKILL Studio Pack：仅安装分组，无业务逻辑，无第三运行时服务。
   - 三者维护源码/测试均为 TypeScript；两个 Extension 均不依赖 DSH Client/Core/Session/Workspace Bridge 作为运行时依赖。
2. **固定 Extension ID**：`odango-chan.skill-package-explorer`、`odango-chan.skill-python`、`odango-chan.skill-studio-pack`；`odango-chan.skill-studio` 仍是并行 DSH 产品线，不被占用。
3. **Dependency 采用旧 Studio 真实契约**：VS Code resource-scoped `connectionAgent.skillStudio.*` 设置、`skillc.project/v0.1` 规范化 schema、`skillc.lock/v0.1`、不可变 Snapshot + `skillc/snapshot/v1` 摘要、Add/Refresh/Update Lock/Remove 的真实语义（含 UNCERTAIN、无 GC、Refresh 只观察）。旧实现没有的能力标为 NEW DESIGN。
4. **Project Scope**：Dependency 属于 Workspace Folder；API 围绕 Project（`getProject` / `getDependencies` / Project 级事件），考虑 multi-root 显式选择。
5. **Procedure 责任纠正**：Procedure 由用户或后续 DSH CA 模式创建/修改；两个 Extension 只展示/分析，不生成。删除 AI Authoring Service、模型接口、Provider Key、Procedure Generator、CA 模式运行时集成。
6. **Schema → Python 延期**：本轮只做 Schema 原始内容导入与 Dependency Snapshot；不定义 `generated/python/`、生成文件集合、Schema 派生 Python 消费、自动 Capability/Callable。
7. **有限 Demo**：Gate 1 Package Explorer 独立运行；Gate 2 Skill Python 安装与集成；Gate 3 Dependency 读取与完整性；Gate 4 Schema 原始内容导入。每 Gate 独立验收，后续 Gate 不阻塞已完成 Gate；所有 Gate 需 Windows VS Code Desktop 证据。
8. **不假定 Library Catalog**：保留两处 Import 菜单入口（Package Explorer 标题菜单 + Skill 包右键菜单，均由 Skill Python 贡献）；首轮使用本地 Schema Fixture。

## 后果

- 正向：
  - 两个 Extension 可独立开发/验收；Package Explorer 真正可单独安装；
  - Dependency 契约有源码与测试可回溯，不再靠猜；
  - 删除错误的生成/AI 职责，缩小 Demo 范围，减少伪造风险；
  - 公共 API 明确 Project 级和 Provider 生命周期。
- 代价/风险：
  - 旧 Studio 契约是浏览器/VS Code-compatible 环境实现，迁移到 VS Code Desktop 需要 Windows 实测（Gate 1–4）；
  - 旧实现无独立重建缓存、无 GC、无原子 Lock 事务，Demo 不承诺这些；
  - `scripts/procedure.py` 与 PR #16 语法仍是候选，须等正式 Skill/Runtime 契约；
  - Library Catalog 能力延期；
  - `ca-runtime-next` PR #16 未冻结，不得当正式契约。

## 明确不做

- 不实现 Extension 代码（本轮 docs-only）。
- 不实现 Schema Python Generator、Procedure Generator、AI Authoring Service。
- 不引入 DSH 运行时依赖。
- 不合并 PR、不转 Ready、不打 Tag、不发布。

## 证据

- 旧仓源码/测试：见 [dependency-contract.md](../architecture/dependency-contract.md) §11。
- 本轮评审问题响应：[review-response-pr24.md](../architecture/review-response-pr24.md)。
- Demo Gate：[demo-gates.md](../architecture/demo-gates.md)。

## 修订记录

| 日期 | 版本 | 修订者/模型 | 章节 | 修改 | 原因 | 关联 |
|---|---|---|---|---|---|---|
| 2026-12-09 | 1.0.0 | DeepSeek Harness | 全文 | 记录两扩展拆分、旧 Dependency 契约恢复、Procedure 责任与有限 Demo 决策 | 第二轮架构整改 | PR #24；Issue #20/#23 |

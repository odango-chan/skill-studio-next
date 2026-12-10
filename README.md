# SKILL Studio Next

**TypeScript-first 重构仓库。** 这里是 SKILL Studio 后续唯一开发入口。旧仓库 [dsh-skill-studio](https://github.com/odango-chan/dsh-skill-studio) 收敛后作为只读历史与证据来源，不再作为代码迁移基线。

> 当前阶段：架构基线已导入，TypeScript Foundation / Extension 实现尚未开始。

## 产品边界

SKILL Studio 分为两条运行时边界不同的产品线：

- **A — VS Code Extension Suite**：独立的 Package Explorer（只读基础 Extension）+ Skill Python（功能 Extension）+ 仅负责组合安装的 Pack。A 直接使用 VS Code / Workspace API，不依赖 DSH Runtime、Session、Profile 或 Workspace Bridge。
- **B — DSH 产品线**：DSH Cordis Plugin Bundle、CA Mode Agent Preset、DSH Web Studio，以及 VS Code Secondary Side Bar 中承载真实 DSH Web UI 的 DSH Chat 集成。B 复用 DSH Agent / Session / Tool / Permission / Plugin Lifecycle。

A 与 B 共享 Skill 作者目标和上游契约，但不能因为产品名称相同就形成运行时耦合。Package Explorer 不是 DSH Workspace Navigator。

## 重构顺序

1. **最小 TypeScript Foundation**：建立清晰的仓库结构、构建/测试约定和 VS Code Extension Host 验收路径。
2. **Package Explorer 第一条垂直切片**：独立安装、只读浏览 Skills / Dependencies、真实 Workspace 导航、版本化 API v1；完成 Gate 1。
3. **Skill Python 集成**：消费 Package Explorer API，提供 Python DSL 语言服务、原始 Schema/OpenAPI 导入和首期 Dependency Service；按 Gate 2–4 验收。
4. **更广泛的 TypeScript 重构**：仅在前两个 Extension 独立可安装、边界验证通过后推进。
5. **B 产品线集成**：在 A 的基础契约稳定后，单独规划 DSH Host / Chat / Theme / Workspace 集成，不反向污染 A。

## 设计入口

- [总体架构](docs/architecture/总体架构.md)
- [Package Explorer](docs/architecture/package-explorer-extension.md)
- [Skill Python](docs/architecture/skill-python-extension.md)
- [Extension API v1](docs/architecture/extension-api.md)
- [Dependency 契约](docs/architecture/dependency-contract.md)
- [Extension ID 与打包](docs/architecture/extension-packaging.md)
- [Demo Gate 1–4](docs/architecture/demo-gates.md)
- [宿主集成边界](docs/architecture/host-integration.md)
- [重构路线图](docs/plan/REBUILD-ROADMAP.md)
- [旧仓迁移记录](docs/archive/LEGACY-TRANSFER.md)

## 当前状态

- 当前 PR 只导入已确认的架构与设计依据，不包含 Extension 实现。
- Package Explorer / Skill Python 尚未实现；Demo Gate 1–4 均为 **NOT_RUN**。
- Schema 导入首期保留原始 YAML/JSON 内容及引用闭包；Schema → Python 生成 DEFERRED。
- Procedure 由用户或 B 产品线 CA Mode 作者流程维护；A 的两个 Extension 不生成或修改 Procedure。
- 不复制旧仓库 JS 实现，不提供旧版兼容层，不把旧仓库的 PASS 直接算作 Next 的验收证据。

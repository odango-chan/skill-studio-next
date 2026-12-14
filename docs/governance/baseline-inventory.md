# G0.1 仓库基线与文件范围盘点

<!-- section-id: SEC-001 -->

## 1. 盘点时间与事实来源

- 盘点时间：2026-12-13（本地 Asia/Shanghai），由 DSH 宿主读取 GitHub 实时状态。
- 事实来源：`gh issue view 3`、`gh pr list --state all`、`git fetch origin`、`git ls-tree origin/main`、`git ls-remote`。
- 本文件记录的是**盘点时点**事实；后续执行以分支实际 HEAD 为准，不把本快照当作永久基线。

<!-- section-id: SEC-002 -->

## 2. 基线 SHA 与分支

| 项目 | 值 |
| --- | --- |
| 基点分支 | `main` |
| `origin/main` SHA | `bf4e6680702882d18b70a93565ba11baa5d5d639` |
| 本地 `main` SHA | `bf4e6680702882d18b70a93565ba11baa5d5d639`（一致） |
| 治理分支 | `feat/stage0-governance-pilot`（从上述 SHA 新建） |
| 工作树状态 | 干净，无未提交改动 |

远端分支清单（盘点时）：

- `origin/main` → `bf4e668`
- `origin/chore/bootstrap-project-foundation` → `dc1c889`（未批准旧工作分支，排除）
- `origin/docs/architecture-diagrams-v06-20261211` → `3f1e9d4`（架构图工作分支，排除）
- `origin/review/architecture-diagrams-remediation-20261210`（架构评审分支，排除）
- `origin/archive/architecture-diagrams-20261211`（归档分支，排除）

<!-- section-id: SEC-003 -->

## 3. `main` 现有文件

```text
README.md
assets/brand/skill-studio-next-notion-cover.svg
assets/brand/skill-studio-next-notion-icon.svg
```

盘点结论：`main` 上**不存在**根 `AGENTS.md`、`.agents/`、`.github/`、`docs/`、`scripts/`、`tests/`。本试点全部为新增文件，不涉及对既有产品文件的重写。

<!-- section-id: SEC-004 -->

## 4. 现有 Issue 与 PR

- Issue #3：本试点工程任务入口（OPEN，未关闭）。
- Issue #1：总体产品架构与 Demo First 原则（讨论稿，OPEN，排除）。
- PR #2：架构图重绘 Draft PR，head `3f1e9d4`，base `bf4e668`，OPEN 且 Draft（排除，不修改）。
- 盘点时不存在与本试点同主题的 PR。

<!-- section-id: SEC-005 -->

## 5. `chore/bootstrap-project-foundation` 核对结论

- HEAD `dc1c889`，与 `main` 的共同祖先为 `ed6239c`（仓库初始化提交），含 22 个文件、约 3294 行新增。
- 内容为混合架构/设计/治理材料（`AGENTS.md`、`docs/architecture/**`、`docs/FD/**`、`docs/plan/**` 等），属于未批准的旧工作分支。
- 处置：**仅只读核对，不合并、不覆盖、不整分支复制、不 cherry-pick**。本试点不引用其内容，避免把未批准设计带入公开仓库。

<!-- section-id: SEC-006 -->

## 6. 冲突与排除清单

| 对象 | 处置 | 原因 |
| --- | --- | --- |
| `main` | 只作为 base，不写入 | 授权禁止修改默认分支 |
| `chore/bootstrap-project-foundation` | 排除 | 未批准混合材料，禁止迁移 |
| 架构图分支 / PR #2 | 排除 | 属于其他工作，禁止修改 |
| `artifacts/` 本地架构产物 | 排除 | 未跟踪本地产物，不纳入治理提交 |
| 业务 TypeScript / 旧版兼容 | 排除 | 本试点不涉及产品实现 |
| GitHub Project / 自动化 | 排除（NOT_RUN） | 授权明确禁止创建或启用 |
| 私有 Notion 链接、页面 ID | 禁止入库 | 公开仓库隐私边界 |

<!-- section-id: SEC-007 -->

## 7. 本试点 Write Scope（冻结）

允许新增或修改的路径：

```text
AGENTS.md
docs/AGENTS.md
docs/governance/**
docs/i18n/manifest.yaml
.agents/skills/**
.agents/notes/**
scripts/governance/**
tests/governance/**
.github/ISSUE_TEMPLATE/**
.github/pull_request_template.md
.github/workflows/governance-check.yml
```

写范围之外的文件一律不修改；如执行中发现必须超出，先停止并报告，不静默扩权。

**2026-12-14 Stage 1 授权附记（不改写本节历史冻结范围）：** Owner 已另行授权 Stage 1 最小治理切换及 PR #5 的 TypeScript Foundation 工程初始化。以上路径清单仅适用于 2026-12-13 Stage 0 受控试点，不再作为新阶段已授权工程任务的全局写范围；以根 `AGENTS.md` §1/§2 和每项当前 Owner 授权为准。PR #5 的工程/主题验收与是否合并是独立事项：本附记不代表 PR 已合并、主题功能已实现、AGOV 已正式生效或获得发布授权。

<!-- section-id: SEC-008 -->

## 8. 工具链与环境

- 宿主：DSH（DeepSeek Harness）桌面会话，工作目录为本仓库。
- Node.js `v26.10.0`；npm `11.19.1`；未使用 pnpm（仓库当前无包管理器配置）。
- Git `2.54.0`（Apple Git）；GitHub CLI `2.102.0`，账号已认证。
- Codex CLI `0.163.0` 可用（ChatGPT 登录），用于跨宿主差异验证。
- 结论：复用现有 Node 内置 `node:test` 与 ESM 脚本，不新增构建系统、包依赖或治理运行平台。

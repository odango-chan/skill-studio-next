---
note_id: NOTE-0001
status: proposed
scope: repo
created: 2026-12-13
owner: dsh-session
evidence:
  - docs/governance/baseline-inventory.md
---

# NOTE-0001 Stage 0 试点写范围冻结

## 背景

Stage 0 治理试点只允许纯治理文件变更，且不得修改 main、Bootstrap 分支或产品架构图。执行前需要一份可核对的冻结写范围，避免边做边扩权。

## 决策

把写范围固定为 `AGENTS.md`、`docs/`、`.agents/`、`scripts/governance/`、`tests/governance/`、`.github/`，并在 `docs/governance/baseline-inventory.md` §7 记录。超出范围的文件不修改；确需扩权时先停止并报告。

## 证据与验证

- `docs/governance/baseline-inventory.md` §7 Write Scope 清单。
- `git diff --stat origin/main...HEAD` 中不应出现范围外路径。

## 影响与停止条件

- 影响：所有试点提交都必须能映射到该清单。
- 停止：出现范围外改动或授权撤销时立即停止受影响操作。

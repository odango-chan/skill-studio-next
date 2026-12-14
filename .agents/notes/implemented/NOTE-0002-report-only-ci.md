---
note_id: NOTE-0002
status: implemented
scope: ci
created: 2026-12-13
owner: dsh-session
evidence:
  - .github/workflows/governance-check.yml
---

# NOTE-0002 CI 保持 report-only

## 背景

试点要求在真实仓库中验证静态检查与单元测试，同时明确禁止引入阻断式门禁。治理检查处于早期，误报不可避免。

## 决策

`.github/workflows/governance-check.yml` 以 report-only 方式运行三个检查脚本与 `node --test`：每个检查步骤使用 `continue-on-error: true`，结果写入 step summary，工作流最终恒为成功。失败只作为人工复核输入，不阻断 PR。

## 证据与验证

- `.github/workflows/governance-check.yml` 中 `continue-on-error: true` 与最终 summary 步骤。
- 每步通过 `scripts/governance/ci-step.sh` 执行：先关闭 `errexit`、从 `${PIPESTATUS[0]}` 取真实退出码，先写 Step Summary 再以原退出码结束；失败路径与成功路径的真实本地证据见 `tests/governance/evidence/ci/`。
- 真实 CI run：检查报 FAIL 时工作流仍成功（T23 误报回退记录 49119756609）。
- 失败路径 Step Summary 的真实 GitHub Actions 证据（临时故意失败探针，采集后已删除探针内容）：`tests/governance/evidence/ci/github-actions-failure-path.txt`（run 49135947090 / 49136137858）。

## 影响与停止条件

- 影响：治理检查的失败不会被静默忽略，但也不会阻塞合流；人工必须复核。
- 停止：如需引入阻断式门禁，必须获得新的明确授权。

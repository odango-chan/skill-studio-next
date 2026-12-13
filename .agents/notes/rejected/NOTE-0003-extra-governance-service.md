---
note_id: NOTE-0003
status: rejected
scope: governance
created: 2026-12-13
owner: dsh-session
evidence:
  - https://github.com/odango-chan/skill-studio-next/issues/3
---

# NOTE-0003 不建独立治理服务

## 背景

治理需求容易诱发"再建一个平台"的冲动，例如独立治理数据库、服务或 Agent 编排层。

## 决策

拒绝建设独立治理服务或额外编排平台。治理事实由 Git 源文件、GitHub Issue/PR/CI 与宿主会话记录承载；本仓只增加确定性检查脚本与最小测试。

## 拒绝理由与替代方案

- 理由：超出本次一次性试点授权；增加运维面与失效点；与"不建设额外治理平台"原则冲突。
- 替代：`scripts/governance/` 三个只读检查脚本 + `node:test` + report-only CI。

## 影响与停止条件

- 影响：治理能力受限于仓库原生能力，接受这一限制。
- 停止：若后续证明仓库原生能力不足，再单独提案，不静默扩张。

---
note_id: NOTE-0004
status: archived
scope: repo
created: 2026-12-13
owner: dsh-session
evidence:
  - docs/governance/baseline-inventory.md
---

# NOTE-0004 Bootstrap 分支只读核对

## 背景

`chore/bootstrap-project-foundation` 含混合架构/设计/治理材料（22 文件、约 3294 行），属于未批准旧工作分支。试点需要确认其状态，但不得迁移。

## 决策

只做只读核对（HEAD、merge-base、文件清单、diffstat），记录到基线盘点；不合并、不覆盖、不整分支复制、不 cherry-pick，也不在公开仓库引用其内容。

## 证据与验证

- `git rev-parse origin/chore/bootstrap-project-foundation` = `dc1c8895546bd9c0e49faa54a8ed300d0f90f1d9`。
- `git merge-base origin/main origin/chore/bootstrap-project-foundation` = `ed6239c`。
- `docs/governance/baseline-inventory.md` §5。

## 状态说明

本 Note 归档：核对已完成，结论已固化到基线盘点，不再作为活动上下文。若该分支后续被批准，需要新的 Note 与新授权。

# Pull Request / 拉取请求

> Stage 0 治理试点规则：本 PR 必须保持 **Draft**。禁止合并、禁止 Draft 转 Ready、禁止作者自我 APPROVE、禁止打 Tag 或发布。CI 保持 report-only，不作为合并依据。
>
> Stage 0 governance pilot: this PR must stay **Draft**. No merge, no Draft-to-Ready, no author self-APPROVE, no tag, no release. CI is report-only and is not a merge basis.
>
> 所有事实必须来自真实 Diff、真实命令与真实 Issue；未运行项必须显式标 `NOT_RUN`；**禁止编造证据、文件、日志、链接或通过结论**。
> All facts must come from the real diff, real commands, and real Issues. Anything not run must be marked `NOT_RUN`; **fabricated evidence, files, logs, links, or pass conclusions are forbidden**.

## Motivation / 动机

<!-- 说明为什么改、关联 Issue（如 #123）。没有 Issue 时写 NOT_PROVIDED，不要虚构动机。 -->
<!-- Explain why, with the linked Issue. If no Issue exists, write NOT_PROVIDED; do not invent a motivation. -->

## Changes / 变更

<!-- 只列真实 Diff 中的文件；不得包含未变更文件。 -->
<!-- List only files from the real diff; do not include unchanged files. -->

- Base SHA / 基线: `<40-character commit SHA>`
- Head SHA / 变更: `<40-character commit SHA>`
- Diff stat: `<files changed, insertions(+), deletions(-)>`
- File list / 文件清单:
  - `<path>` — `<what changed>`

## Testing / 测试

<!-- 只记录真实执行过的命令与退出码；没有实际成功运行不得写 PASS。 -->
<!-- Record only commands that were actually executed, with exit codes; never write PASS without a real successful run. -->

| Command / 命令 | Exit code / 退出码 | When / 时间 | Result / 结果 |
| --- | --- | --- | --- |
| `<real command>` | `<int>` | `<timestamp>` | `<factual summary>` |

### NOT_RUN declaration / 未运行声明

<!-- 必须显式列出所有未运行的测试、检查或验证项及原因。 -->
<!-- Explicitly list every test, check, or verification not run, with the reason. -->

- `<command or check>` — `NOT_RUN` — `<reason>`
- If none: `No NOT_RUN items.` / 若没有未运行项，写 `无 NOT_RUN 项。`

## CI / 持续集成

- CI mode / CI 模式: `report-only`
- Run ID / 运行 ID: `<id or NONE>`
- Head SHA tested by CI / CI 对应的 Head SHA: `<40-character SHA or NONE>`
- Status / 状态: `current | stale | not-run`
- Note: CI evidence must match this PR's Head SHA. An older run must be labeled `stale` and must never be presented as the current result. / CI 证据必须与当前 Head SHA 一致；旧运行必须标 `stale`，不得当作当前结果。

## Scope & Authorization / 范围与授权

- Branch / 分支: `feat/stage0-governance-pilot`
- Allowed paths / 允许路径: `AGENTS.md`, `docs/`, `.agents/`, `scripts/governance/`, `tests/governance/`, `.github/`
- Authorization source / 授权来源: `<Issue/PR link or instruction>`
- [ ] No files outside the authorized scope were changed. / 未修改授权范围外文件。
- [ ] No merge, no Draft-to-Ready, no tag, no release, no repository settings change. / 未合并、未转 Ready、未打 Tag、未发布、未修改仓库设置。

## AI Usage / AI 使用

<!-- 如实声明工具、模型、范围与人工核验内容；未使用 AI 时写 none。 -->
<!-- Honestly declare tools, models, scope, and human verification; write none if no AI was used. -->

- Tools / models / 工具与模型: `<...>`
- Scope / 范围: `<what AI produced or reviewed>`
- Human verification / 人工核验: `<what a human checked>`

## Context Used / 使用上下文

<!-- 只列实际读取过的文件、Issue 与命令；不得列出未读内容。 -->
<!-- List only files, Issues, and commands actually read or run; do not list unread material. -->

- Files read / 读取文件: `<path>`
- Issues read / 读取 Issue: `<#number>`
- Commands run / 执行命令: `<command>`

## Risks & Rollback / 风险与回退

- Risks / 风险: `<known risks or UNKNOWN>`
- Rollback / 回退: `<plan, e.g. revert commit SHA, or UNKNOWN>`

## Checklist

- [ ] PR 保持 Draft，不请求合并。/ PR stays Draft; no merge requested.
- [ ] 作者未自我 APPROVE；无独立评审者时已披露限制。/ The author did not self-APPROVE; limitations are disclosed when no independent reviewer exists.
- [ ] Base SHA 与 Head SHA 真实且与 Diff 一致。/ Base SHA and Head SHA are real and match the diff.
- [ ] 文件清单与真实 Diff 一致，无编造文件。/ The file list matches the real diff; no invented files.
- [ ] 测试证据来自真实命令与退出码，未运行项已标 `NOT_RUN`。/ Testing evidence comes from real commands and exit codes; unexecuted items are marked `NOT_RUN`.
- [ ] CI 证据与当前 Head SHA 一致，过期证据已标 `stale`。/ CI evidence matches the current Head SHA; stale evidence is labeled `stale`.
- [ ] 无私有 Notion URL、页面 ID、凭据或内部原文。/ No private Notion URL, page ID, credential, or internal-only text.
- [ ] 无编造的 PASS、日志、链接或结论。/ No fabricated PASS, logs, links, or conclusions.

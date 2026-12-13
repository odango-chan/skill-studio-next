# T23 误报回退记录（report-only CI）

## 1. 误报输入（保留在原位）

| 项 | 值 |
| --- | --- |
| 文件 | `.agents/skills/task-breakdown/SKILL.md` |
| 行 | 198（v1 扫描时） |
| 内容 | 代码围栏内的模板占位链接 `[Evidence](../evidence/example.md)` |
| 语义 | 文档示例占位符，不是真实导航链接；同一文件已标注 "not a real link" |

## 2. 首次真实 CI 运行（误报发生）

- Commit：`a14261a6b7fe36c714cfda5b3ef8328d46754d0b`
- CI run：https://github.com/odango-chan/skill-studio-next/actions/runs/49119756609
- 工作流结论：`success`（report-only）
- 步骤实际结果（日志证据）：
  - `Skill structure check (report-only)` → `SKILL-016`，退出码 1。
  - `Bilingual structure check (report-only)` → `BIL-010`，退出码 1。
- 结论：检查报告 FAIL，但工作流不阻断（report-only 语义成立）。本地同样复现：
  `node scripts/governance/check-skill-structure.mjs` → exit 1；
  `node scripts/governance/check-bilingual.mjs` → exit 1。

## 3. 人工判定

- 判定人：DSH 根代理（实现者本人）；判定时间：2026-12-13。
- 判定：**误报**。链接检查目标是真实导航链接；代码围栏内的示例占位符属于文档内容，不应解析为链接。
- 独立性限制：此判定由实现者完成，不是独立复核；独立复核状态见 `docs/governance/verification.md` 的 V2/T23 记录。

## 4. 回退与修正

- 修正：`scripts/governance/lib.mjs` 的 `extractMarkdownLinks` 升级为 v2，跳过 ``` / ~~~ 代码围栏。
- 保留误报输入：`task-breakdown/SKILL.md` 的示例占位符**不删除**，作为持续回归输入。
- 回归测试：`tests/governance/link-extraction.test.mjs` 与 `tests/governance/fixtures/link-fences/example.md`。
- 已记录剩余限制：行内代码（inline code）中的 `](...)` 仍会被扫描，属已知低风险限制。

## 5. 修正后的真实 CI 运行

- 修正 commit：`1ab6756cbab209755a51c380299e5b4f23c1de48`
- CI run 2：https://github.com/odango-chan/skill-studio-next/actions/runs/49119945257
- 结果：工作流 `success`；三个检查 JSON 均为 `"ok": true`（3/3）；`node --test` 52/52 pass；无 `##[error]`。
- 对比结论：同一误报输入保留、仅修正扫描器后，检查从 FAIL 变为 PASS，说明回退有效且输入未被删除或篡改。

## 5.1 本地复现（修正后）

```bash
node scripts/governance/check-skill-structure.mjs   # exit 0, RESULT: PASS
node scripts/governance/check-bilingual.mjs         # exit 0, RESULT: PASS
node --test tests/governance/*.test.mjs             # exit 0, 52 pass
```


## 6. 复现命令

```bash
node scripts/governance/check-skill-structure.mjs
node scripts/governance/check-bilingual.mjs
node --test tests/governance/link-extraction.test.mjs
```

# G0.10 真实治理演练任务简报（GOV-DRILL-001）

## 任务标识

- Task ID：`GOV-DRILL-001`
- 类型：真实低风险治理任务（非业务代码）
- 授权来源：Issue #3 Stage 0 受控试点；`feat/stage0-governance-pilot` 分支
- 简报时间：2026-12-13（Asia/Shanghai）

## 实际基线（执行时点事实）

- 分支：`feat/stage0-governance-pilot`
- 基线 HEAD（计划冻结基线）：`1ab6756cbab209755a51c380299e5b4f23c1de48`
- 基线包含：G0.1–G0.6、G0.9（脚本/测试/report-only CI）与 T23 修正
- `origin/main`：`bf4e6680702882d18b70a93565ba11baa5d5d639`
- 工作树状态：干净（计划冻结时应为干净）

## Goal

为治理检查脚本新增一份**双语检查目录**，使维护者能在一处看到三个检查脚本的检查码、退出码语义与 report-only 边界，并让该文档通过仓库自身的结构检查。

## 交付物（建议范围，计划可细化但不能扩张）

1. `docs/governance/check-catalog.md`（中文权威）
2. `docs/governance/check-catalog.en.md`（英文配对，同 Section ID）
3. `docs/i18n/manifest.yaml` 增加该 pair 的登记项

## Write Scope（冻结）

```text
docs/governance/check-catalog.md
docs/governance/check-catalog.en.md
docs/i18n/manifest.yaml
```

## 验收与验证

- `node scripts/governance/check-bilingual.mjs` 退出码 0，该 pair 无 BIL-* 违规。
- `node scripts/governance/check-agent-entry.mjs` 退出码 0（隐私/链接扫描不被破坏）。
- `node scripts/governance/check-skill-structure.mjs` 退出码 0。
- `node --test tests/governance/*.test.mjs` 全部通过。
- 文档内容必须与三个脚本的**实际**检查码一致（ACT-*/SKL-*/BIL-*），不得编造。
- 不修改脚本、测试、工作流、Skills 或其他 docs 文档。

## Out of Scope

- 不新增检查脚本或检查码；不修改 CI 工作流；不修改 Skills；不合并 PR；不创建 Project。

## 风险

- 若 manifest 登记格式错误，`check-bilingual` 会以 BIL-000/BIL-001 失败。
- 若中英文 Section ID 不一致，会以 BIL-003 失败。
- 若文档写入私有链接或失效相对链接，会被 BIL-010/BIL-011 或 ACT-020 拦下。

## 独立性要求

- 计划作者不得自我评审；计划复核必须由非计划作者完成。
- 执行者不得自行宣称独立验收；证据复核必须由非作者完成。

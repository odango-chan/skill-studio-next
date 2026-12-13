---
name: demo-skill
description: Complete example skill fixture used to validate structural governance checks deterministically.
maturity: complete
pair: SKILL.en.md
---

# Demo Skill（示例技能）

<!-- section-id: SEC-001 -->

## 1. Purpose / 目的

本技能是一个用于治理检查夹具的完整示例技能，用来验证 `SKILL.md` 与 `SKILL.en.md` 的结构契约，包括必需章节、稳定 Section ID、双语文档配对与相对链接解析。它不代表任何真实的生产流程，只提供一组可以复核的最小规则，帮助测试在没有网络与外部依赖的情况下稳定运行。夹具内容必须足够长，以覆盖 complete 成熟度的字符长度下限，因此每一节都会给出可执行的检查说明、边界条件与明确的停止条件，避免读者把结构证据误读为语义通过或验收结论。

<!-- section-id: SEC-002 -->

## 2. When to Use / 适用场景

- 需要验证技能结构检查脚本在 complete 成熟度下的行为时使用。
- 需要验证中英双份技能文件的章节集合与 Section ID 序列完全一致时使用。
- 需要验证相对链接能够正确解析到同目录或同目录子文件时使用。
- 需要在完全离线、无网络、无第三方依赖的环境中复现治理检查结果时使用。
- 需要为后续的治理脚本回归测试提供稳定输入时使用。

<!-- section-id: SEC-003 -->

## 3. When Not to Use / 不适用场景

- 不用于真实生产任务，也不用于产生任何对外交付物或承诺。
- 不用于替代人工语义复核、独立评审或验收证据。
- 当目标只是快速验证脚本语法是否正确时，不必读取全部章节。
- 当任务需要真实业务上下文时，应转而读取权威文档而不是本夹具。

<!-- section-id: SEC-004 -->

## 4. Inputs / 输入

- 夹具仓库根目录，通常通过 `--root` 参数传入。
- `SKILL.md` 与 `SKILL.en.md` 两份文件及其 frontmatter 字段。
- 可选的本目录参考材料，例如 `references/checklist.md`。
- 检查脚本的运行参数，例如 `--json` 与 `--quiet`。

<!-- section-id: SEC-005 -->

## 5. Preconditions / 前置条件

- Node.js 18 或更高版本可用，且不需要安装任何 npm 依赖。
- 夹具目录完整，没有缺失 `SKILL.md`、`SKILL.en.md` 或参考文件。
- 两个文件都使用 UTF-8 编码，并且以 `---` 包裹合法的 frontmatter。
- 运行检查的进程对夹具目录只有读权限，不允许写入或修改任何文件。

<!-- section-id: SEC-006 -->

## 6. Procedure / 步骤

1. 读取 `SKILL.md` 的 frontmatter，确认 `name` 与目录名一致，`maturity` 为 `complete`。
2. 读取 `SKILL.en.md` 的 frontmatter，确认 `pair` 指向同目录内真实存在的英文配对文件。
3. 分别提取两份文件的全部标题行，逐一核对 Purpose、When to Use、When Not to Use、Inputs、Preconditions、Procedure、Output Contract、Authorization、Failure、Stop、References、Verification 十二个必需标题。
4. 分别提取两份文件的 Section ID 标记，确认数量不少于十个、没有重复，并且从 SEC-001 开始严格递增。
5. 比较中文与英文的 Section ID 序列，确认数量与顺序完全一致。
6. 统计两份文件去掉 frontmatter 之后的正文长度，确认满足 complete 成熟度的字符下限。
7. 逐行扫描相对链接，确认每个相对目标都能解析到真实存在的文件。
8. 记录命令、退出码与输出摘要，作为结构层证据，不把它当作语义通过的证据。

<!-- section-id: SEC-007 -->

## 7. Output Contract / 输出契约

- 结构检查结果必须包含 `check`、`root`、`ok`、`violations`、`warnings` 与 `notes` 字段。
- 使用 `--json` 时，标准输出只能是单个 JSON 对象，不得混入其他文本。
- 人类可读模式必须为每条发现输出一行，并在末尾输出汇总行。
- 结构通过只代表结构通过，语义结论必须由人工独立评审给出。

<!-- section-id: SEC-008 -->

## 8. Authorization / 授权

- 只读检查不需要额外授权，但不得修改夹具或仓库中的任何文件。
- 不得执行 `git add`、`git commit`、`git push` 或任何远端写操作。
- 不得访问网络，不得上传夹具内容到外部服务。
- 超出上述范围的行动必须停止并请求明确授权。

<!-- section-id: SEC-009 -->

## 9. Failure / 失败处理

- 文件缺失时报告对应结构错误代码，并继续检查其他可读文件。
- 字符集非法时报告编码错误，不尝试用替换字符继续解析。
- 链接目标缺失时记录源文件、行号与目标路径，便于复核。
- 任何异常都不得被静默吞掉，必须体现在退出码或错误输出中。

<!-- section-id: SEC-010 -->

## 10. Stop / 停止条件

- 出现真实凭据、私有 Notion URL 或敏感路径时立即停止并报告。
- 出现无法读取的文件或无法解析的 frontmatter 时停止后续依赖步骤。
- 发现检查会写入仓库时立即停止，因为这违反只读约束。
- 授权范围不清晰时停止，不自行扩大范围。

<!-- section-id: SEC-011 -->

## 11. References / 参考

- [English pair](SKILL.en.md)：英文配对文件，用于一致性核对。
- [本地检查清单](references/checklist.md)：夹具内的参考材料，仅用于验证相对链接解析。
- 根 AGENTS.md 不在本夹具内，因此这里只作文字说明，不写成相对链接。

<!-- section-id: SEC-012 -->

## 12. Verification / 验证

- 运行 `node scripts/governance/check-skill-structure.mjs --root <fixture>`，期望退出码为 0。
- 检查 JSON 输出中的 `violations` 为空数组，`ok` 为 `true`。
- 重复运行两次并比较标准输出，确认结果完全确定、没有时间戳或随机值。
- 记录实际命令与退出码；未运行的检查不得写成 PASS。

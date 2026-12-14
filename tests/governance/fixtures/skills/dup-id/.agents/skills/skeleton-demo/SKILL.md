---
name: skeleton-demo
description: Skeleton fixture skill used to validate governance structure checks.
maturity: skeleton
pair: SKILL.en.md
---

# Skeleton Demo（示例骨架）

<!-- section-id: SEC-001 -->

## 1. Purpose / 目的

本技能是非生产级骨架，只用于验证治理检查的结构规则，不提供生产级能力或验收证据。

<!-- section-id: SEC-002 -->

<!-- section-id: SEC-002 -->

## 2. When to Use / 适用场景

- 只用于结构检查夹具与回归测试。

<!-- section-id: SEC-003 -->

## 3. When Not to Use / 不适用场景

- 不用于真实生产任务，也不用于对外交付。

<!-- section-id: SEC-004 -->

## 4. Inputs / 输入

- 夹具根目录、两份技能文件与可选参考材料。

<!-- section-id: SEC-005 -->

## 5. Preconditions / 前置条件

- Node.js 18 以上可用，文件完整且为 UTF-8 编码。

<!-- section-id: SEC-006 -->

## 6. Procedure / 步骤

1. 读取 frontmatter 并核对 name、maturity 与 pair。
2. 核对必需标题、Section ID 序列、字符长度与相对链接。

<!-- section-id: SEC-007 -->

## 7. Output Contract / 输出契约

- 结构结果只包含结构层结论，语义结论必须人工复核。

<!-- section-id: SEC-008 -->

## 8. Authorization / 授权

- 只读检查，不修改任何文件，不执行远端写操作。

<!-- section-id: SEC-009 -->

## 9. Failure / 失败处理

- 记录失败的代码、文件与行号，不静默忽略。

<!-- section-id: SEC-010 -->

## 10. Stop / 停止条件

- 发现真实凭据或授权不明时立即停止。

<!-- section-id: SEC-011 -->

## 11. References / 参考

- [English pair](SKILL.en.md)：英文配对文件。

<!-- section-id: SEC-012 -->

## 12. Verification / 验证

- 运行检查脚本并记录真实退出码，未运行标 NOT_RUN。

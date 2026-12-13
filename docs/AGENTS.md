# docs/ 局部规则

<!-- section-id: DOC-001 -->

## 1. 适用范围

本文件只约束 `docs/` 子树。与根 `AGENTS.md` 冲突时以根规则为准；此处只补充文档目录的额外要求。

<!-- section-id: DOC-002 -->

## 2. 双语与 Section ID

- 每份正式文档在 `docs/i18n/manifest.yaml` 中登记为一个 pair：`zh` 为权威源，`en` 为英文配对。
- 配对文件使用同一组 `<!-- section-id: SEC-NNN -->`，数量、顺序必须一致；同一文件内不得重复。
- 结构检查（`check-bilingual.mjs`）只验证配对、ID、链接与 manifest；翻译语义必须人工复核，结构 PASS 不等于语义 PASS。

<!-- section-id: DOC-003 -->

## 3. 链接与隐私

- 只使用相对链接指向本仓文件；不引用私有 Notion URL、页面 ID、内部原文或凭据。
- 引用外部公开规范时使用完整 HTTPS URL，并说明读取日期。

<!-- section-id: DOC-004 -->

## 4. 不重复与不扩张

- 不复制 ADR、设计全文或 Findings 状态；用链接指向权威位置。
- 不新增与根 `AGENTS.md` 重复的规则；局部规则只写目录特有的差异。

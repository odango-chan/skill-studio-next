# 双语文档检查清单（支持材料）

> 本文件是 `bilingual-docs` Skill 的**支持材料，不是权威**。权威约束以 [SKILL.md](../SKILL.md)、根 `AGENTS.md`、`docs/AGENTS.md` 与 `docs/i18n/manifest.yaml` 为准。结构检查与人工语义检查必须分开报告，不得互相替代。

## 1. 结构层（脚本可验证）

- [ ] 正式文档存在 zh 权威文件与 en 配对文件；
- [ ] 两份文件 Section ID 数量一致、顺序一致、无重复；
- [ ] `docs/i18n/manifest.yaml` 存在对应 `doc_id`，`zh`/`en` 路径与实际文件一致；
- [ ] 所有相对 Markdown 链接可解析为仓库内真实文件；
- [ ] 外部链接为完整 HTTPS，并注明读取日期（如引用公开规范）；
- [ ] 无私有 Notion URL、页面 ID、内部原文或凭据；
- [ ] 结构检查命令与退出码已记录（`node scripts/governance/check-bilingual.mjs`）。

## 2. 语义层（必须人工复核）

- [ ] 英文逐节对照中文，表达等价而非摘要或占位；
- [ ] 规范强度一致："必须/must" 不得弱化为 "建议/may"，禁令不得被删除；
- [ ] 数字、阈值、路径、命令、状态枚举完全一致；
- [ ] 术语前后一致，不出现同义漂移；
- [ ] 英文不是机器直译腔，读者可独立执行；
- [ ] 复核者、日期、抽样范围与结论已记录。

## 3. 报告格式

```text
STRUCTURAL=<PASS|FAIL|NOT_RUN>   # 脚本与结构事实
SEMANTIC=<PASS|FAIL|PENDING|NOT_RUN>  # 人工复核
结论文本必须同时包含两个维度，禁止只写 STRUCTURAL=PASS 当作完成。
```

## 4. 失败即 FAIL 的情形

| 情形 | 代码 |
| --- | --- |
| 正式文档缺英文配对 | `BD-FAIL-NO-PAIR` |
| 配对缺章节或数量不一致 | `BD-FAIL-MISSING-SECTION` |
| Section ID 重复 | `BD-FAIL-DUPLICATE-SECTION` |
| manifest 缺条目或路径漂移 | `BD-FAIL-MANIFEST` |
| 相对链接无法解析 | `BD-FAIL-LINK` |
| 出现私有 Notion 信息或凭据 | `BD-FAIL-PRIVACY` |
| 结构脚本不可用 | `BD-NOT-RUN-STRUCTURE`（NOT_RUN，不是 PASS） |

## 5. 例外

- 根 `AGENTS.md` 与局部 `AGENTS.md` 是中文单份例外，不补英文配对；
- `NOTE-*.md` 不要求英文配对，仅 `.agents/notes/README.md` 保持配对；
- Notion 原生页面不属于 Git 文档，不适用本清单。

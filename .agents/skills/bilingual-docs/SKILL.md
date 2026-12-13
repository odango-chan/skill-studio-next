---
name: bilingual-docs
description: 正式 Git 工程文档新增或修改时触发，校验中英配对、Section ID、manifest 与相对链接并分离结构/语义报告
maturity: complete
version: 0.1.0
protocol: stage0-pilot
locale: zh-CN
pair: SKILL.en.md
---

<!-- section-id: SEC-001 -->
## 1. Purpose / 目的

本 Skill 约束本仓库**正式 Git 工程文档**的双语变更：中文为权威源，英文为等义配对；两份文件使用同一组稳定 Section ID；配对必须在 `docs/i18n/manifest.yaml` 登记；相对链接必须可解析；结构检查与人工语义检查必须分别报告。

核心红线：**结构检查 PASS 不得被表述为翻译语义 PASS**。脚本只能证明配对、ID、链接与 manifest 的结构一致性，不能证明英文忠实、完整、没有弱化约束。中文 `SKILL.md` 是权威版本，`SKILL.en.md` 表达同一组约束。

<!-- section-id: SEC-002 -->
## 2. When to Use / When Not to Use / 使用与不使用场景

**使用（应同时满足）**

- 新增或修改 `docs/**` 下的正式工程文档，或 `.agents/skills/**/SKILL.md` 这类正式 Skill 文档；
- 变更会触及双语配对、Section ID、manifest 或相对链接中的至少一项；
- 有可用的结构检查脚本命令（不可用时必须标 `NOT_RUN`，不得推测通过）；
- 有人工语义复核者（可与作者不同，需记录身份与复核方式）。

**不使用（改走对应流程）**

- 根 `AGENTS.md` 与局部 `AGENTS.md`：**中文单份例外**，不要求英文配对（见根 `AGENTS.md` 第 4 节），不得强行补 `AGENTS.en.md`；
- `.agents/notes/` 下的 `NOTE-*.md`：工程记录而非正式文档，不要求英文配对；仅 `notes` README 保持配对；
- Notion 原生页面：不属于 Git 文档，不适用本 Skill；
- Skill 计划拆解/复核/设计评审 → 分别使用 `task-breakdown`、`task-plan-review`、`design-review`；
- 纯代码 Diff 审查 → `code-review`（骨架，非生产级）。

<!-- section-id: SEC-003 -->
## 3. Inputs / 输入

| 输入 | 必填 | 可接受形式 | 缺失时的状态 |
| --- | --- | --- | --- |
| `change_scope` | 是 | 本次改动的文件列表与变更类型（新增/修改/删除） | BLOCKED_EXTERNAL_INPUT |
| `doc_id` | 是 | manifest 中的 `doc_id`（新增配对时为拟用 ID） | BLOCKED_EXTERNAL_INPUT |
| `pair_paths` | 是 | `zh` 与 `en` 的仓库相对路径 | BLOCKED_EXTERNAL_INPUT |
| `baseline` | 是 | base SHA、head SHA、当前分支 | BLOCKED_EXTERNAL_INPUT |
| `section_inventory` | 是 | 从两份文件实际提取的 Section ID 序列 | BLOCKED_EXTERNAL_INPUT |
| `link_inventory` | 是 | 相对链接清单及解析结果 | BLOCKED_EXTERNAL_INPUT |
| `semantic_reviewer` | 是 | 人工语义复核者身份与复核方式 | BLOCKED_EXTERNAL_INPUT |
| `authorization` | 是 | 文档改动与 manifest 修改是否在授权 Write Scope 内 | REFUSED |

不读取私有 Notion 页面作为任何输入；只使用仓库内文件与公开 HTTPS 规范。

<!-- section-id: SEC-004 -->
## 4. Preconditions / 前置条件

1. `git rev-parse HEAD` 等于 `head_sha`，改动文件均在授权 Write Scope 内（对照根 `AGENTS.md` 第 2 节）；
2. 已判定文档类型：正式 Git 文档才要求配对；`AGENTS.md` 中文单份例外不补英文；
3. 两份文件均存在于同一分支，且能用 `git show <head>:<path>` 读出；
4. manifest 中的条目可读、路径与实际文件一致；新增配对时 manifest 修改已获授权；
5. 结构检查命令可用；不可用时在报告中明确 `NOT_RUN` 并说明原因；
6. 语义复核方式已确定（人工逐节对照），并记录复核者身份。

任一条件不满足 → 按第 8 节停止或标 `NOT_RUN`，不得伪造结构或语义结果。

<!-- section-id: SEC-005 -->
## 5. Procedure / 过程

1. **判定文档类别**：正式 Git 文档 → 必须有 `zh`/`en` 配对；`AGENTS.md` 规则入口 → 中文单份例外；`NOTE-*.md` → 非正式文档；Notion 页面 → 不适用。
2. **提取 Section ID**：用正则 `<!-- section-id: (SEC-\d{3}) -->` 分别从两份文件提取序列；比较数量、顺序与重复；任一不一致即为结构失败。
3. **核对 manifest**：确认 `doc_id`、`kind`、`zh`、`en`、`status` 与实际一致；缺少条目或路径漂移即为 FAIL；新增配对必须写入条目。
4. **解析相对链接**：把两份文件中的 Markdown 相对链接按所在目录解析为仓库路径，逐条确认文件存在（`git ls-files` 或文件系统）；外部链接必须是完整 HTTPS；**不得**出现私有 Notion URL、页面 ID 或凭据，出现即 FAIL。
5. **运行结构检查**：执行 `node scripts/governance/check-bilingual.mjs`，记录完整命令、退出码与 JSON 结果；脚本不存在或无法执行时标 `NOT_RUN`，并在报告中声明"结构层未验证"，不得写 PASS。
6. **人工语义复核**：逐节对照中英文，检查表达等价、规范强度一致（"必须/must"不得被弱化为"建议/may"）、数字与链接一致、英文不是占位或机器直译腔；记录复核者、日期与抽样范围。
7. **分离报告**：分别给出 `STRUCTURAL=` 与 `SEMANTIC=`；两者不得互相替代；结构 PASS + 语义未复核 = `STRUCTURAL_PASS_SEMANTIC_PENDING`。
8. **失败即停**：出现缺英文配对、缺章节、Section ID 重复、manifest 缺失等失败时，状态置 `FAIL`，列出缺口与责任人，不继续宣称可合并。
9. **复跑与留痕**：修复后重新运行结构检查，记录改动前后两份文件的 sha256 与 section-id 序列，证明变更可复核。
10. **输出结果**：按第 6 节结构化输出，明确未做合并、未推送、未修改授权范围外文件。

<!-- section-id: SEC-006 -->
## 6. Output Contract / 输出契约

状态枚举固定：`BILINGUAL_COMPLETE` | `STRUCTURAL_PASS_SEMANTIC_PENDING` | `FAIL` | `BLOCKED_EXTERNAL_INPUT`。结构层与语义层各自使用 `PASS` | `FAIL` | `NOT_RUN` | `PENDING`。

`BILINGUAL_COMPLETE` 仅当结构层与语义层都为 `PASS`；任何一层未完成都不得使用该状态。

```yaml
bilingual_docs:
  doc_id: SKILL-BILINGUAL-DOCS
  baseline:
    branch: feat/stage0-governance-pilot
    base_sha: "<40-hex>"
    head_sha: "<40-hex>"
  zh:
    path: .agents/skills/bilingual-docs/SKILL.md
    sha256: "<content hash>"
    section_ids: [SEC-001, SEC-002, SEC-003, SEC-004, SEC-005, SEC-006, SEC-007, SEC-008, SEC-009, SEC-010]
  en:
    path: .agents/skills/bilingual-docs/SKILL.en.md
    sha256: "<content hash>"
    section_ids: [SEC-001, SEC-002, SEC-003, SEC-004, SEC-005, SEC-006, SEC-007, SEC-008, SEC-009, SEC-010]
  manifest:
    path: docs/i18n/manifest.yaml
    entry_present: true
    status: complete
  links:
    checked: 0
    unresolved: []
  privacy:
    notion_urls: 0
    credentials: 0
  structural:
    command: "node scripts/governance/check-bilingual.mjs"
    exit_code: 0
    result: PASS              # PASS | FAIL | NOT_RUN
  semantic:
    method: manual            # manual | NOT_RUN
    reviewer: "<human reviewer>"
    result: PENDING           # PASS | FAIL | PENDING | NOT_RUN
    notes: "<section-by-section findings>"
  report: "STRUCTURAL=PASS; SEMANTIC=PENDING"
  status: STRUCTURAL_PASS_SEMANTIC_PENDING
```

不变量：`report` 必须同时出现两个维度；不得把 `STRUCTURAL=PASS` 单独作为完成结论；结构 PASS 不等于语义 PASS。

<!-- section-id: SEC-007 -->
## 7. Authorization / 授权

**允许**：读取与修改授权范围内的 zh/en 配对文件；在授权包含 `docs/i18n/manifest.yaml` 时更新对应条目；运行只读检查脚本；在会话内输出报告；经授权后在指定路径写入检查记录。

**禁止**：合并 PR、Draft 转 Ready、打 Tag、发布、部署；`git push` 或任何远端写；修改授权范围外文件；为 `AGENTS.md` 规则入口强行补英文配对；为 `references/` 或 `NOTE-*.md` 新增英文配对；把私有 Notion URL、页面 ID、内部原文或凭据写入仓库；用结构检查结果替代人工语义复核。

原则：结构检查与人工语义检查是两层证据，任何一层不得冒充另一层。

<!-- section-id: SEC-008 -->
## 8. Failure & Stop / 失败与停止

| 触发条件 | 状态 | 必须输出的消息 | 必须的动作 |
| --- | --- | --- | --- |
| 正式文档缺英文配对 | `FAIL` | `BD-FAIL-NO-PAIR: formal doc <zh path> has no English pair; add <en path> and a manifest entry.` | 停止，不宣称完成 |
| 配对缺章节或章节数不一致 | `FAIL` | `BD-FAIL-MISSING-SECTION: section set mismatch between <zh> and <en>: <ids>.` | 列出缺失 ID，停止 |
| Section ID 重复 | `FAIL` | `BD-FAIL-DUPLICATE-SECTION: duplicate section id <SEC-NNN> in <path>.` | 定位重复行，停止 |
| manifest 缺条目或路径漂移 | `FAIL` | `BD-FAIL-MANIFEST: <doc_id> missing or path mismatch in docs/i18n/manifest.yaml.` | 补条目或修路径后重跑 |
| 相对链接无法解析 | `FAIL` | `BD-FAIL-LINK: unresolved relative link <target> in <path>.` | 修正目标或删除链接 |
| 出现私有 Notion URL/页面 ID/凭据 | `FAIL` | `BD-FAIL-PRIVACY: private Notion URL/page ID/credential detected in <path>; removed before commit.` | 不复述内容，删除后报告 |
| 结构检查脚本不可用 | `BLOCKED_EXTERNAL_INPUT` | `BD-NOT-RUN-STRUCTURE: check-bilingual.mjs unavailable; structure layer is NOT_RUN, not PASS.` | 标 `NOT_RUN`，等待工具可用 |
| 语义复核未执行 | `STRUCTURAL_PASS_SEMANTIC_PENDING` | `BD-SEMANTIC-PENDING: structural layer only; human semantic review has not been performed.` | 不得写成翻译通过 |
| 授权不覆盖 manifest 或目标文件 | `REFUSED` | `BD-REFUSED-SCOPE: change is outside authorized write scope; no file was modified.` | 停止，不写入 |

失败与拒绝路径共同保证：不合并、不推送、不产生远端副作用；已修改的文件保持可回退，并记录当前 head。

<!-- section-id: SEC-009 -->
## 9. References / 参考

- [双语检查清单](references/checklist.md)：结构/语义分项检查表，支持材料而非权威；
- [English pair](SKILL.en.md)：英文配对，用于一致性核对；
- [根 AGENTS.md](../../../AGENTS.md)：双语与 Section ID 规则；
- [docs/AGENTS.md](../../../docs/AGENTS.md)：文档目录局部规则；
- [双语 manifest](../../../docs/i18n/manifest.yaml)：配对登记的唯一事实源；
- [Git Skills 目录与成熟度](../../../docs/governance/skills.md)：Skill 文件契约。

<!-- section-id: SEC-010 -->
## 10. Verification / 验证

变更后必须留下可复查证据，`result` 只按真实命令输出填写（`PASS` | `FAIL` | `NOT_RUN` | `BLOCKED`）：

- [ ] 基线证据：`git rev-parse HEAD`、`git rev-parse --abbrev-ref HEAD`、`git status --porcelain` 的退出码与输出；
- [ ] 配对证据：zh/en 路径存在，`git show <head>:<path>` 可读，两份文件 sha256 已记录；
- [ ] Section 证据：两份文件 Section ID 序列逐项比对，数量、顺序、重复检查结果；
- [ ] manifest 证据：`docs/i18n/manifest.yaml` 中 `doc_id` 条目存在且路径一致（`grep` 输出）；
- [ ] 链接证据：相对链接检查数与未解析列表；外部链接均为 HTTPS；
- [ ] 隐私证据：Notion URL/页面 ID/凭据命中数为 0；
- [ ] 结构证据：`node scripts/governance/check-bilingual.mjs` 的完整命令、退出码、JSON 输出（不可用则 `NOT_RUN`）；
- [ ] 语义证据：人工复核者、日期、逐节对照方式与结论（未执行则 `SEMANTIC=PENDING`）；
- [ ] 分离证据：报告中 `STRUCTURAL=` 与 `SEMANTIC=` 同时出现，未互相替代；
- [ ] `loaded_context`：实际读取的文件清单；
- [ ] 副作用证据：未 merge、未 push、未修改授权范围外文件，附只读命令结果。

# 治理检查目录

<!-- section-id: SEC-001 -->

## 1. 目的与范围

本文件登记 `scripts/governance/` 下三个只读检查脚本的**实际检查码**、触发条件与退出码语义，避免维护者或 Agent 凭记忆描述治理能力。

- 事实来源：脚本源码本身。目录与源码不一致时以源码为准，并立即修正本文件。
- 本文件不定义新检查、不改变任何检查行为；新增/删除检查码必须同步更新这里。
- 三个脚本均为只读、无网络、无仓库写入。

<!-- section-id: SEC-002 -->

## 2. 通用 CLI 契约

```bash
node scripts/governance/<check>.mjs [--root <dir>] [--json] [--quiet]
```

| 退出码 | 含义 | 说明 |
| --- | --- | --- |
| `0` | 通过 | 允许存在 warning；检查未发现 violation |
| `1` | 检查违规 | 报告了至少一条 violation |
| `2` | 用法/IO/内部错误 | 参数错误、`--root` 不是目录、检查运行抛出异常、检查返回非法报告、内部异常 |

- `--root <dir>`：被测仓库根目录，默认由脚本位置推导。
- `--json`：stdout 只输出一个 JSON 对象（`check`、`root`、`ok`、`violations`、`warnings`、`notes`；bilingual 另有 `semantic_check`）。
- `--quiet`：人类可读模式只输出 note 与 RESULT 行。
- 人类可读输出格式：`FAIL <CODE> <path>: <message>`、`WARN ...`、`RESULT: PASS|FAIL (N violations, M warnings)`。

<!-- section-id: SEC-003 -->

## 3. 检查一：`check-agent-entry.mjs`

对象：根 `AGENTS.md`（唯一常驻入口）与治理范围内的隐私/链接。

| 检查码 | 触发条件 | 结果 |
| --- | --- | --- |
| `ACT-001` | `AGENTS.md` 不存在、非 UTF-8，或行数 > 100 | 违规 |
| `ACT-002` | `AGENTS.md` 字节数 > 6144 | 违规 |
| `ACT-003` | 缺少含「项目定位」的标题 | 违规 |
| `ACT-004` | 缺少含「授权与禁令」的标题 | 违规 |
| `ACT-005` | 缺少含「最小上下文」的标题 | 违规 |
| `ACT-006` | 缺少含「文档与语言规则」的标题 | 违规 |
| `ACT-007` | 缺少含「路径与动作路由」的标题 | 违规 |
| `ACT-008` | 缺少含「Skills 导航」的标题 | 违规 |
| `ACT-009` | 缺少含「验证与停止条件」的标题 | 违规 |
| `ACT-010` | 根目录存在 `CLAUDE.md` | 违规 |
| `ACT-011` | `AGT-NNN` Section 标记少于 5 个、重复或未从 `AGT-001` 连续 | 违规 |
| `ACT-012` | 路由表缺失、表头不含「路径」「动作」，或正文行数 < 8 | 违规 |
| `ACT-020` | 从仓库根递归扫描的文本文件（扩展名 `.md`、`.json`、`.yaml`、`.yml`、`.txt`、`.log`、`.mjs`、`.js`、`.cjs`、`.ts`、`.tsx`、`.sh`、`.svg`、`.html`、`.css`、`.xml`、`.toml`；跳过 `.git`、`node_modules` 与符号链接）命中隐私模式（私有 Notion URL、明确 Notion 上下文中的裸 page ID、凭据），或应读取文件存在但读取失败。匹配前归一化 JSON 转义（`\/`、`\u002F`）、百分号编码与相邻行折行；普通 32/40 位十六进制哈希不判为 page ID；公开 `/help/` 帮助页不判私有。显式例外只有一个精确路径 `tests/governance/fixtures/agent-entry/private-link/AGENTS.md`（必须内嵌合成私有链接以证明扫描器命中的负向 fixture）；测试源码不豁免，`tests/governance/*.test.mjs` 与 `helpers.mjs` 均在扫描范围内，合成 Notion 主机、页面 ID 与 Token 在运行时拼接 | 违规 |
| `ACT-030` | `AGENTS.md` 中的相对 Markdown 链接无法解析 | 违规 |

扫描范围与计数（P2-06 收窄豁免后，2026-12-14 实测）：文本文件 150 个、例外豁免 1 个、**实际扫描 149 个**；根 `README.md`、`scripts/`、`.github/`、`docs/`、`.agents/`、`assets/`、`tests/governance/evidence/` 以及测试源码均在范围内。复算命令见 §7。命中报告只含 `code`/`path`/`line`/`label`，不回显命中内容；唯一例外是一个精确路径的合成负向 fixture，不属于漏扫。

<!-- section-id: SEC-004 -->

## 4. 检查二：`check-skill-structure.mjs`

对象：`.agents/skills/<name>/SKILL.md` 与 `SKILL.en.md`。

| 检查码 | 触发条件 | 结果 |
| --- | --- | --- |
| `SKL-001` | 技能目录缺少 `SKILL.md` 或 `SKILL.en.md`，或文件非 UTF-8；`.agents/skills` 目录不存在（warning） | 违规/警告 |
| `SKL-002` | frontmatter 缺失/不可解析，或缺 `name`/`description`/`maturity`，或 `name`/`maturity` 为空（空 `description` 由 `SKL-005` 报告） | 违规 |
| `SKL-003` | frontmatter `name` 与目录名不一致 | 违规 |
| `SKL-004` | `maturity` 不是 `complete` / `skeleton` | 违规 |
| `SKL-005` | `description` 为空或超过 200 字符 | 违规 |
| `SKL-006` | `pair` 字段缺失（warning）、为空、指向不存在的文件，或不在同一技能目录内 | 违规/警告 |
| `SKL-010` | 缺少 12 个必备标题关键字之一（对应 10 个章节：Purpose、When to Use、When Not to Use、Inputs、Preconditions、Procedure、Output Contract、Authorization、Failure、Stop、References、Verification，后四个关键字分别检查） | 违规 |
| `SKL-011` | `SEC-NNN` 标记少于 10 个、重复或未从 `SEC-001` 连续 | 违规 |
| `SKL-012` | `SKILL.en.md` 的 Section ID 序列与 `SKILL.md` 不一致 | 违规 |
| `SKL-013` | `complete` 技能正文长度不足（zh < 2000 或 en < 1500 字符） | 违规 |
| `SKL-014` | `skeleton` 技能正文长度不足（zh < 700 或 en < 500 字符） | 违规 |
| `SKL-015` | 骨架技能缺少对应语言的声明：中文 `SKILL.md` 需含「非生产级骨架」，英文 `SKILL.en.md` 需含「not production-ready」 | 违规 |
| `SKL-016` | 技能文件中的相对 Markdown 链接无法解析（代码围栏内链接不扫描） | 违规 |

<!-- section-id: SEC-005 -->

## 5. 检查三：`check-bilingual.mjs`

对象：`docs/i18n/manifest.yaml` 及其登记的每一对 zh/en 文件。

| 检查码 | 触发条件 | 结果 |
| --- | --- | --- |
| `BIL-000` | manifest 不存在、非 UTF-8 或无法解析 | 违规 |
| `BIL-001` | schema 错误：`schema_version` ≠ 1、缺 `authority_locale`、pairs 为空、字段缺失、`kind`/`status` 非法、`doc_id` 重复 | 违规 |
| `BIL-002` | manifest 登记的 zh 或 en 文件不存在/不可读 | 违规 |
| `BIL-003` | en 文件的 Section ID 序列与 zh 不一致，或任一文件没有任何 Section ID | 违规 |
| `BIL-004` | 同一文件内 Section ID 重复 | 违规 |
| `BIL-005` | Section ID 格式非法或未从 `SEC-001` 连续 | 违规 |
| `BIL-010` | 配对文件中的相对 Markdown 链接无法解析（代码围栏内链接不扫描） | 违规 |
| `BIL-011` | 配对文件中命中隐私模式（Notion URL、凭据） | 违规 |
| `BIL-020` | `docs/**/*.md`（排除 `*.en.md` 与 `AGENTS.md`）未在 manifest 登记为 zh 路径 | 违规 |
| `BIL-021` | 已存在的 Skill `SKILL.md`/`SKILL.en.md` 未在 manifest 分别登记为 zh/en 路径 | 违规 |
| `BIL-022` | `kind: doc` 的 en 路径不以 `.en.md` 结尾 | 违规 |

结构检查只证明配对、ID、链接与 manifest 的结构一致性。输出固定包含：

```text
NOTE STRUCTURE_CHECK_ONLY: translation semantics require separate human review
```

JSON 输出含 `"semantic_check": "not_performed"`；**结构 PASS 不得表述为翻译语义 PASS**。

<!-- section-id: SEC-006 -->

## 6. report-only CI 行为

`.github/workflows/governance-check.yml` 在 push（`feat/**`）与 pull_request 上运行上述三个脚本与 `node --test tests/governance/*.test.mjs`：

- 每个检查/测试步骤 `continue-on-error: true`，并由 `scripts/governance/ci-step.sh` 执行：helper 在 pipeline 前关闭 `errexit`，从 `${PIPESTATUS[0]}` 取真实退出码，**先写 Step Summary（`PASS`/`FAIL` + 退出码 + 失败诊断）再以原退出码结束**；因此检查 FAIL 时 Summary 仍会生成，且不会把 FAIL 隐藏为 PASS；
- 检查/测试步骤失败时工作流仍为 success（`continue-on-error` + 最后一步恒 `exit 0`）；若其他步骤（如 checkout、setup-node）自身失败，工作流仍可能失败，因此这不是对任意失败的保证；
- **不配置 required status checks，不修改分支保护**；FAIL 只作为人工复核输入，不阻断 PR；
- 失败路径与成功路径的真实本地证据（与 GitHub runner 相同的 `bash --noprofile --norc -e -o pipefail`）见 `tests/governance/evidence/ci/`。

<!-- section-id: SEC-007 -->

## 7. 运行与证据

```bash
node scripts/governance/check-agent-entry.mjs
node scripts/governance/check-skill-structure.mjs
node scripts/governance/check-bilingual.mjs
node --test tests/governance/*.test.mjs
```

记录证据时至少保存：命令、退出码、HEAD SHA、`--json` 输出或摘要、执行时间。CI 证据必须与当前 Head 对应，过期运行标 `stale`。

隐私扫描覆盖数复算（只读）：

```bash
node --input-type=module -e "import { listPrivacyScanFiles, PRIVACY_TEXT_EXTENSIONS } from './scripts/governance/check-agent-entry.mjs'; import { walkFiles } from './scripts/governance/lib.mjs'; import path from 'node:path'; const all=walkFiles('.'); const text=all.filter((f)=>PRIVACY_TEXT_EXTENSIONS.has(path.extname(f).toLowerCase())); const scanned=listPrivacyScanFiles('.'); console.log({walked:all.length,text:text.length,scanned:scanned.length,allowlisted:text.length-scanned.length});"
```

<!-- section-id: SEC-008 -->

## 8. 维护规则

- 新增或删除检查码：同一次变更内更新本目录，并在测试中覆盖负向用例。
- 修改退出码语义：必须同步 §2、相关检查说明与中英目录。
- 骨架 `code-review`/`pr-description` 的检查不属于本目录；它们仅提供最小流程，不代表治理门禁。
- 本目录不记录历史误报细节；误报与回退证据保存在 `tests/governance/evidence/t23-false-positive.md`。

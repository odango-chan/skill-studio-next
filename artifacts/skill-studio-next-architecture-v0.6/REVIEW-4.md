# REVIEW-4 · SKILL Studio Next v0.6 架构图集 · 第二轮整合复核

> 复核执行者：独立整合复核（由未参与本轮整改的执行者完成）
> 复核时间：2026-12-11 23:04–23:18（Asia/Shanghai），最终快照定格 23:18:03
> 复核快照：工作树实际字节；基线 `73eb1ccdf1b70a8a40cb70ed8af28d2e4628291a`；快照聚合 SHA-256 `9326181b3f0cc4192ad557d27b76c5eb50ea2ae38a7fa9f029865433d5b4658f`
> 说明：本报告为复核人原始结论；交付方整改以追加小节（§9）保存，不改写原文。

## 1. 结论摘要（先行）

**无 P0。REVIEW-3 的两项 P1 均已真实闭合。** 六图结构、Chat 路径、Pack 只装 A+C、B 仅两个 Plugin、受控/外部实例、主题与文件打开方向，均能从当前 JSON 字节逐项指认，未发现新的跨图架构矛盾。同版本性（JSON/HTML/PNG/SVG）与证据链（MANIFEST → check → finalize → HTML）全部对得上当前字节；范围仅限图稿目录，图 2/3/6 的 JSON/HTML/PNG/SVG 与基线逐字节相同。

**但当前快照仍有 3 项 P1 级送审问题：**

1. `README.md:126` 声称复核方式包含“真实浏览器截图逐图目视”，而 `README.md:208` 与 REVIEW-3 §6 明确写“未做人工目视签收、无图像通道”。这是对已执行检查的错误陈述；复核人尝试 `read_image` 也被模型能力拒绝，确认本环境无图像通道。
2. `README.md:192` 的“节点 / 边界文字最小投影字号 6.67 px → 7.97 px”混用了两个不同指标：7.97 是非连线文字（nonEdge）最小值，节点/全图最小文字实际是 7.50；基线 nonEdge 也已是 7.50，不是 6.67。可复核的正确关系是：节点/边界文字 7.50→7.97，连线标签 6.67→7.50，全图最小文字 6.67→7.50。
3. PR #2 仍为 OPEN/Draft，但分支只有 1 个提交 `73eb1cc`，远端 HEAD 也是 `73eb1cc`；本轮 120 个修改文件全部未提交。Owner 若从 PR 页面验收，看不到本轮整改。这不是图稿缺陷，是送审前必须完成的流程动作。

**清单与链接：** `SHA256SUMS.txt` 31 条全部 OK（六图 24 + 7 份文档），**尚未含 REVIEW-4**；`check-links.mjs` 报 `FAIL (2)`，仅因 `README.md` / `index.html` 链接 `REVIEW-4.md` 而该文件尚未落盘。按交付方说明这是预期收尾，不算缺陷；REVIEW-4 保存后需重建到 32 条并重跑到 PASS。

**总体判定：内容与证据已具备送审条件；当前快照不宜直接作为 Owner 验收基线。** 修正上述 2 处 README 事实错误、保存 REVIEW-4 后重建清单/链接、并把工作树提交到 Draft PR，即可送 Owner 验收。无需重画任何图、无需重跑 archify 门禁。

## 2. 复核范围与快照

| 项 | 实测值 |
|---|---|
| 仓库 / 分支 | `/Users/xiaotuanzi/ConnectionAgent/skill-studio-next` · `docs/architecture-diagrams-v06-20261211` |
| HEAD | `73eb1ccdf1b70a8a40cb70ed8af28d2e4628291a`（= 基线，未产生新提交） |
| 上游关系 | `git status -sb`：`## docs/…v06-20261211...origin/docs/…v06-20261211`，无 ahead/behind |
| 工作树 | 122 行状态：120 个已跟踪文件 ` M` + 2 个未跟踪文件（`REVIEW-3.md`、`.review/tools/check-coverage.mjs`） |
| 暂存区 | `git diff --cached --name-only` = 0 |
| 变更规模 | `120 files changed, 6665 insertions(+), 6081 deletions(-)` |
| 目录外变更 | 0（`git diff --name-only \| grep -v '^artifacts/skill-studio-next-architecture-v0.6/'` 为空） |
| 删除 / 重命名 / 模式变更 | 0 / 0 / 0 |
| PR #2 | `gh pr view 2`：`state=OPEN`、`isDraft=true`、`headRefName=docs/architecture-diagrams-v06-20261211`、`baseRefName=main`；`commits` 仅 `73eb1cc…`；`git ls-remote` 远端头同为 `73eb1cc…` |

**快照稳定性说明（必须记录）**：复核过程中交付方完成了最后一次图 1 定稿与一次证据/清单重建。实际观察到的写入时间为：图 1 JSON `23:07:32`、覆盖矩阵与 REVIEW-3 `23:08:00`、图 1 HTML `23:08:29`、`RUN-RESULTS.json` `23:09:07`、图 1 PNG `23:09:26`、README/MANIFEST/SHA/index `23:10:15`。复核人在 `23:09:53` 与 `23:11:03` 两次等待写入静止后，以 `23:10:15` 之后的字节为准重新执行了全部 hash / 清单 / 回执核对；`23:10:15` 至 `23:18:03` 聚合指纹保持 `9326181b…` 不变。**本报告全部结论以复核结束时的当前字节为准，不沿用旧快照数字。**

关键文件当前 SHA-256 前 16 位：

| 文件 | SHA-256 前 16 位 | 备注 |
|---|---|---|
| `01-overall-product-architecture.json` | `8d84b8438fdab560` | 9728 bytes |
| `01-overall-product-architecture.html` | `2200617937cc7e1b` | 857921 bytes |
| `01-overall-product-architecture.png` | `6a7d3e9f9c9bc5e4` | 911157 bytes |
| `01-overall-product-architecture.svg` | `fc3ad82609c30068` | 200655 bytes |
| `README.md` | `92ce22ac3eba818a` | 26433 bytes |
| `03-arch-d-coverage.md` | `5629b8a6432cabcd` | 21959 bytes |
| `REVIEW-3.md` | `de84cf788524b246` | 26824 bytes |
| `MANIFEST.json` | `67c105517b7809ad` | 8054 bytes，`generatedAt=2026-12-11T15:10:15.880Z` |
| `SHA256SUMS.txt` | `20777cc8d8a8a193` | 4357 bytes |

**只读声明**：本次复核未修改、创建、删除仓库内任何文件；未执行 `git add/commit/push/checkout/reset`；未运行 `archify finalize/deliver/validate/browser-check/visual-check`。仅执行 `git status/diff/show/ls-files/rev-parse/log/ls-remote`、`gh pr view`（只读）、`node` 只读脚本、`shasum -a 256`、`python3` 读文件、`grep`。`git status/diff` 刷新了 index stat，未改变被跟踪内容。

## 3. 实际执行的命令与关键输出

| # | 命令 | 关键输出 |
|---|---|---|
| 1 | `git rev-parse HEAD`；`git status --short`；`git diff --stat`；`git diff --name-only` | HEAD=`73eb1cc…`；122 行状态（120 M + 2 ??）；120 files，6665 insertions / 6081 deletions；目录外 0 |
| 2 | `git diff --cached --name-only`；`git diff --diff-filter=D/A/R` | 暂存 0；删除 0；新增 0；重命名 0 |
| 3 | `git show 73eb1cc:<path> \| shasum -a 256` 对比工作树（图 2/3/6 各 4 类 + 图 1/4/5 各 4 类） | 图 2/3/6 的 JSON/HTML/PNG/SVG **12/12 逐字节相同**；图 1/4/5 的 12 个文件全部 CHANGED |
| 4 | `shasum -a 256 -c artifacts/…/SHA256SUMS.txt` | exit 0；31 条全部 `OK`，0 `FAILED`；清单含 7 份文档、不含 REVIEW-4 |
| 5 | `node .review/tools/check-links.mjs` | `README.md: 21 refs, missing: REVIEW-4.md`；`index.html: 50 refs, missing: REVIEW-4.md`；其余 17 个文件 `missing: none`；`RESULT: FAIL (2)`，exit 1 |
| 6 | `node .review/tools/check-coverage.mjs` | `{"ok":true,"rows":56,"matrixRows":16,"idChecks":145,"failures":0}`，exit 0 |
| 7 | Python：MANIFEST vs 磁盘（candidate/html/png/svg） | 24/24 sha + bytes 一致；PNG 头尺寸 6/6 与 MANIFEST 一致；SVG viewBox 6/6 一致 |
| 8 | Python：`evidence/<slug>.{check,deliver}.json`、`evidence/final/<slug>.finalize.json`、`finalize-summary.json`、`finalize.stdout.json` 的 artifact/candidate sha | 六图全部指向当前 HTML/JSON 字节；无旧字节 |
| 9 | Python：遍历 `evidence/**/*.json` 中所有 `{path,sha256}` | 66 处 `.html` artifact 引用，**0 处过期**；候选 JSON 引用亦 0 处过期 |
| 10 | Python：`evidence/<slug>.browser-check.json` vs `evidence/browser-check/<slug>/…` vs `evidence/final/…` | 顶层与 `browser-check/` 目录 **6/6 逐字节相同**；与 `final/` 仅 `deliveryReceiptId` 和 `sidecars.directory` 不同，artifact sha / provenance 相同 |
| 11 | Python：`evidence/visual/**` sidecar `files[]` 哈希/字节 vs 磁盘 | 30/30 文件全部一致（6 图 × 5 文件：4 截图 + 联系表） |
| 12 | Python：矩阵 vs §3 指认表 | 16 行 × 6 图；96 单元；非 `—` 56 个（35 `●` / 21 `○` / 40 `—`）；§3 恰 56 行；矩阵 marks 与 §3 marks **0 不一致** |
| 13 | Python：六图 JSON 全部字符串（组件 label/sublabel/tag、边界、连线 label、卡片 title/items）是否出现在对应 HTML | 六图均 **0 缺失**（含图 1 新 host tag、图 4 新 edge id） |
| 14 | Python：六图连通性、边界 wraps、edge id 唯一性、label 完整性 | 0 悬空 from/to；0 悬空 boundary wraps；0 重复 edge id；0 无 label 连线 |
| 15 | `gh pr view 2 --json …`；`git ls-remote origin refs/heads/…` | `OPEN` / `isDraft=true` / 1 个提交 `73eb1cc…`；远端头 `73eb1cc…` |
| 16 | `grep`：旧架构术语、README 关键句、覆盖矩阵 D-15 行 | 旧术语只出现在否定式卡片；D-15 行精确为 `○ — — ○ — —`；README 关键句见 §6 |
| 17 | `read_image` 读取六图 PNG | 工具返回：当前模型不支持图像输入；人工目视仍为 NOT_RUN |

## 4. 逐项整合复核结论

| 检查项 | 结论 | 证据 |
|---|---|---|
| 六图 A/B/C 归属 | PASS | 图 1：A 边界包 `pe/py/theme`，C 节点 `c`，B 节点 `ca_mode/dsh_theme`；图 2 仅 A；图 3 仅 B；图 4 C 内部模块 + `ca_host`；图 5 步骤 `s2`（A+C）/`s4`（B）；图 6 `extensions/`（A 三目录 + C + pack）与 `dsh/plugins/`（ca_mode/dsh_theme） |
| 普通 Chat 路径 | PASS | 图 1 仅 `chat-request c→host`、`chat-reply host→c`（均 emphasis）；`ca_mode`/`dsh_theme` 入出边总数 **0**。图 4 `chat_ui→bridge→dsh_host` 与 `dsh_host→bridge→chat_ui` 两跳成对；`ca_host` 三条边均无 Chat 标签 |
| Extension Pack 只装 A+C | PASS | 图 1 `pack` 出边 4 条：`pack-to-pe/py/theme/c`，无 B；图 5 `s1` tag「只组合安装 · 不包含 B 侧 Plugin」且 `s1→s2`；图 6 `extension_pack` sublabel「只组合 A + C」 |
| B 侧只有两个 Plugin | PASS | 图 1 `ca_mode`/`dsh_theme` 两节点；图 3 两个 Plugin 边界（`ca-mode` 含 8 节点、`dsh-theme` 含 1 节点）；图 5 `s4` 单步「分别安装 ca-mode 与 dsh-theme」；图 6 `plugins` 子节点仅 `ca_mode`/`dsh_theme` |
| 受控 / 外部实例 | PASS（附 P2 措辞） | 图 1「受控 DSH 实例」边界 +「外部 DSH（不受 C 管理）」边界，`ext_dsh` 度 0；图 5 外部 DSH 度 0 + 窗口 2 独立边界；图 4 卡片 ARCH-D-16。图 3 边界「由用户自己的 DSH 实例提供」为继承 P2 |
| 主题方向 | PASS | 图 2 VS Code Theme → Theme Contribution（原生）；图 3 `dsh_theme→theme_api`「注册 / 应用主题」；图 4 `theme_pref→theme_map→bridge→dsh_host`「偏好 → DSH」；图 1 `dsh_theme` 为 B 侧独立 Plugin |
| 文件打开方向 | PASS | 图 4 `ca_host→editor_bridge`「文件打开请求」→ `editor_bridge→editor_api`「打开」；无反向边 |
| Workspace 方向 | PASS | 图 4 `workspace→ws_binding→bridge→ca_host`「上下文 → DSH 集成接口」；单向 |
| 跨图矛盾（结构） | PASS | 六图对 A/B/C 数量、Pack 范围、B 两插件、受控实例、外部实例 0 连线的表达一致；未发现新的拓扑矛盾 |
| 跨图矛盾（文字标签） | PASS（附 P2） | 图 3 边界措辞为唯一实质张力（继承、已记录）；图 1 C 的「运行于」仅 tag；图 4 卡片提到 `dsh-theme` 但未画节点，属层级省略 |
| README 每图说明 | PASS（附 P2） | §3 图 1/2/4/5/6 与 JSON 位置/关系一致；§3 图 3「底部为 DSH Host 原生能力」实际在右侧（`x≈920, y≈150–586`），属措辞偏差 |
| `00-design-spec.md` §4–§8 | PASS | §4 术语、§5 线型、§6 每图边界、§7 验证口径、§8 正式编号均与图/覆盖表一致；Chat 主路径、四类流向、两阶段安装、目录边界均可指认 |
| 覆盖矩阵 16×6 | PASS | 16 行 × 6 列；`ARCH-D-15` 行精确为 `图1 ○ / 图2 — / 图3 — / 图4 ○ / 图5 — / 图6 —`；56 个非 `—` 单元与 §3 的 56 行一一对应 |
| 逐项指认可指认性 | PASS | 145 处反引号 id 引用全部属于对应图；126 个「…」引文片段中 119 个逐字命中，7 个为省略号截断或转述（不影响 id 错位判断） |
| README §5 `ca_host` 三条边 | PASS | README 与图 4 JSON 完全一致：`dsh_host→ca_host`「承载 Host Half」、`bridge→ca_host`「上下文 → DSH 集成接口」、`ca_host→editor_bridge`「文件打开请求」 |
| README §7.4 图 5 数字 | **FAIL** | `6.67→7.97` 混用指标：回执 1440×900 当前 `minimumProjectedNodeTextPx=7.504078`（detail=`edge`）、`minimumProjectedNonEdgeTextPx=7.973083`、`minimumProjectedEdgeTextPx=7.504078`；基线对应为 `6.670968 / 7.504839 / 6.670968`。7.97 是非连线文字，不是节点/全图最小文字 |
| JSON/HTML 同版本 | PASS | 六图全部 JSON 字符串均出现在对应 HTML（0 缺失）；图 1 新 `host` tag、图 4 `bridge-to-dsh-preference` 均在 HTML；图 1 旧 `c-to-instance`、图 4 旧 `bridge-to-dsh-theme` 计数均为 0 |
| MANIFEST vs 磁盘 | PASS | 六图 candidate/html/png/svg 共 24 项 sha + bytes 全部一致；PNG 头尺寸 6/6；SVG viewBox 6/6 |
| 回执 artifact sha | PASS | `check`/`deliver`/`finalize`/`finalize-summary`/`finalize.stdout` 均指向当前 HTML/JSON；无旧字节 |
| 清单 | PASS（附预期收尾） | 31/31 OK；7 份文档；未含 REVIEW-4（预期）；README §7.3 的「REVIEW-1～4」在当前快照尚未成立 |
| 链接 | **FAIL(2)（预期）** | `README.md` 21 refs 缺 `REVIEW-4.md`；`index.html` 50 refs 缺 `REVIEW-4.md`；其余 none |
| 回执新鲜度 | PASS | 66 处 HTML artifact 引用 0 过期；browser-check 顶层 vs 目录 6/6 逐字节相同；visual sidecar 30/30 一致 |
| RUN-RESULTS vs README §7.1 | PASS | `generatedAt=2026-12-11T15:08:22.882Z`；六图 `htmlStable` 均 `true`；README §7.1 已改为同一表述 |
| 范围控制 | PASS | 120 个修改 + 2 个未跟踪全在图稿目录；目录外 0；删除 0；暂存 0 |
| 图 2/3/6 源文件不变 | PASS | 四类 12/12 与基线逐字节相同；仅 `.delivery.json` 与证据回执时间戳/路径变化 |
| REVIEW-3 P1-1 闭合 | PASS | D-15 图 6 已 `—`；§3 无 D-15 图 6 行；无「Manager / Installer」无效卡片引用；`check-coverage` 56 行 0 失败 |
| REVIEW-3 P1-2 闭合 | PASS | README `ca_host` 三条边与图 4 JSON 逐条一致 |
| 证据与报告真实 | **FAIL（局部）** | 无过期字节、无「回执说 pass 但 sha 不符」；但 README §5「逐图目视」与 §7.5 NOT_RUN 矛盾；§7.4 数字混用指标；REVIEW-3 §8 的 P2-1 记录已落后于最终批次 |

## 5. REVIEW-3 两项 P1 的闭合核验

### 5.1 P1-01「普通 Chat 实际路径」——闭合（PASS）

| 判据 | 独立实测 | 结论 |
|---|---|---|
| 图 1 Chat 只连 DSH Host | `chat-request`：`c→host`「Chat 请求」；`chat-reply`：`host→c`「Chat 回复」；均 `variant=emphasis` | 满足 |
| 图 1 无 Chat 指向 `ca_mode` | `ca_mode`/`dsh_theme` 入出边总数 = **0**；`ext_dsh` 度 = 0 | 满足 |
| 图 4 两跳成对 | `chat_ui→bridge`「Chat 请求」、`bridge→dsh_host`「Chat 请求」；`dsh_host→bridge`「Chat 回复」、`bridge→chat_ui`「Chat 回复」 | 满足 |
| 图 4 `ca_host` 不在 Chat 链 | 仅 3 条边：`dsh_host→ca_host`「承载 Host Half」、`bridge→ca_host`「上下文 → DSH 集成接口」、`ca_host→editor_bridge`「文件打开请求」；0 条 Chat | 满足 |
| 文档口径同步 | `00-design-spec.md` §4「主路径：DSH Chat UI ↔ Local Bridge ↔ 受控 DSH Web Host」、§6 图 1/图 4 约束；README §3/§5；覆盖矩阵 §5；图 1 卡片「普通 DSH Chat 不要求先经过 ca-mode Host Half」；图 4 卡片「Host Half 不参与普通 Chat 处理」 | 满足 |
| 反证检索 | 六图 JSON + 三份文档检索 Chat 相关文本：未发现「普通 Chat 经 ca-mode / ca_host」的表述 | 满足 |

**结论：P1-01 真实闭合。** 图 1 用 `c↔host` 单跳（`c` 的 sublabel 携带 Local Bridge），图 4 用两跳；二者层级不同但不矛盾。

### 5.2 P1-02「ARCH-D 正式 16 项编号重建」——闭合（PASS）

| 判据 | 独立实测 | 结论 |
|---|---|---|
| 16 编号语义与正式表一致 | `03-arch-d-coverage.md` §1 的 16 条决策摘要逐条比对：A/B/C 三层、A 独立体系与公开接口、B 仅 ca-mode/dsh-theme、ca-mode 完整作者体验、dsh-theme 独立、C 五项职责、C⊥A、Pack 仅 A+C、不建 Companion、契约不独立成包、三条流+Chat 双向、TS 重写、命名、Pack+C 一键、不加安装器、只管自建实例 → **16/16 一致** | 满足 |
| 编号未错位 | 矩阵 16 行；`ARCH-D-15` 行精确为 `○ — — ○ — —`；§3 中 D-15 仅图 1/图 4 两行，无图 6 | 满足 |
| 矩阵 16 行 × 6 图 | 96 个单元；非 `—` 56 个（35 `●` / 21 `○` / 40 `—`）；§3 恰 56 行；矩阵 marks 与 §3 marks 0 不一致 | 满足 |
| 每个 `●`/`○` 可指认 | 145 处反引号 id 全部属于对应图；`●` 单元格均含至少一个该图 id；`○` 单元格均能指认到卡片/节点文字 | 满足 |
| 「由提示词推导 / 待 Notion 核验」旧说明 | §1 已改为正式编号表声明；`00-design-spec.md` §8 已重写；§6 为否定式 NOT_VERIFIED；§4 保留旧编号追溯但明确「旧版自拟推导、非正式表」，并声明 REVIEW-2 §8 分类不再适用 | 满足 |
| 自动校验口径 | `check-coverage.mjs` 输出 `rows=56, matrixRows=16, idChecks=145, failures=0`；README §6 与覆盖矩阵均引用同一组数字 | 满足 |

**P1-1 具体复核**：`03-arch-d-coverage.md` 的 D-15 行为 `○ — — ○ — —`；§3 仅图 1 ○（卡片「三个职责层…」第 3 条 +「Extension Pack 只做组合安装」第 4 条）与图 4 ○（卡片「C 是单个 VS Code Extension，不是独立 Manager 产品」第 1、2 条）；`grep "ARCH-D-15.*图 6"` 无命中；`grep "Manager / Installer"` 无命中。**P1-1 真实闭合。**

**P1-2 具体复核**：README §5 三条边与图 4 JSON 完全一致；图 4 `ca_host` 的入出边恰为 `bridge-to-integration-context`、`dsh-host-to-ca`、`ca-to-editor-bridge`。**P1-2 真实闭合。**

### 5.3 工具口径与残余 P2

`check-coverage.mjs` 只校验「反引号 token 是否属于该图」以及 `●` 是否至少含一个该图 id；**不校验卡片文本、边界标签语义、矩阵 marks 与 §3 是否一致**。复核人另行做了矩阵 vs §3 全量比对（0 不一致）与 126 个引文片段比对（119 逐字命中，7 个省略/转述），未发现 id 错位。残余的是分类口径偏宽，不是编号错位：
- `ARCH-D-01` 图 2/3/4 的 `●` 实际只表达单层（图 2 只有 A、图 3 只有 B、图 4 是 C+Host Half），不是「三层」整体；仍可指认，但 `●` 的「直接表达」偏宽。
- `ARCH-D-03` 图 1 的「分别安装 / 升级 / 启用 / 卸载、不强制绑定版本」主要靠卡片，节点 tag 只有「B 侧独立 Plugin」。
- `ARCH-D-06` 图 4 的「B 插件安装管理」只在卡片第 4 条，图内无对应图元。
- `ARCH-D-14` 图 6 的 `○` 只有 `extension_pack` + `plugins` + `release/`，没有 C 创建实例/安装 B 的图元，支撑偏弱。
- `ARCH-D-15` 图 4 的 `○` 用「Local Bridge 不是独立服务」支撑「不增加额外安装器或管理产品」，是间接支撑，但标题「不是独立 Manager 产品」成立。

以上均为 **P2 分类精度**，不影响「16 项编号不错位、每项可指认」的 P1-02 结论。

## 6. 发现的问题（P0/P1/P2）

### P0（阻断）
- 无。

### P1（送审前应修）

**P1-1 `README.md:126` 声称「真实浏览器截图逐图目视」，与实际 NOT_RUN 矛盾**
- 现状：README §5「复核方式：…真实浏览器截图逐图目视，以及两轮独立复核。」
- 反证：README §7.5「未做人工目视签收：本轮执行环境没有可用的图像通道，视觉结论仅来自真实浏览器截图回执与自动测量」；REVIEW-3 §6 第 1 条同样为 NOT_RUN；复核人本次 `read_image` 也被模型能力拒绝。
- 影响：这是对已执行检查的错误陈述，位于跨图一致性自检表之前，容易被 Owner 当作「已目视签收」。架构结论不依赖它，但报告真实性不成立。
- 建议：改为「真实浏览器截图回执与自动测量（未做人工目视签收）」；保留 §7.5 的 NOT_RUN 说明。

**P1-2 `README.md:192` 的「节点 / 边界文字」前后列混用两个指标**
- 现状：`| 节点 / 边界文字最小投影字号 | 6.67 px | 7.97 px |`。
- 实测：当前 1440×900 回执 `minimumProjectedNodeTextPx=7.504078`（detail=`edge`，owner `user-to-pack`）、`minimumProjectedNonEdgeTextPx=7.973083`、`minimumProjectedEdgeTextPx=7.504078`；基线回执 `6.670968 / 7.504839 / 6.670968`。
- 结论：`7.97` 是非连线文字最小值，不是节点/全图最小文字；`6.67` 是连线/全图最小文字，不是 nonEdge。正确关系应为：节点/边界文字 `7.50→7.97`；连线标签 `6.67→7.50`；全图最小文字 `6.67→7.50`。可读性确实改善，但表中这一行的差值被夸大（0.47 px 被写成 1.30 px）。
- 建议：拆成两行或改为「节点/边界（nonEdge）7.50→7.97；连线标签 6.67→7.50」；连线行本身正确。

**P1-3 PR #2 尚未包含本轮整改（流程性）**
- 证据：`git rev-parse HEAD` = `73eb1cc…`；`gh pr view 2` 的 `commits` 仅 `73eb1cc…`；`git ls-remote` 远端头 = `73eb1cc…`；120 个修改文件全部未提交。
- 影响：PR 保持 OPEN/Draft，但页面 diff 仍只有基线；Owner 若按 PR 验收，看不到本轮图 1/4/5、覆盖矩阵、README、证据、REVIEW-3 的变化。
- 建议：由交付方在现有分支做增量提交并推送（不新建 PR、不转 Ready、不打 Tag）。注意 `REVIEW-3.md`、`REVIEW-4.md` 与 `.review/tools/check-coverage.mjs` 是未跟踪文件，需显式 `git add`。

### P2（建议 / 已记录 / 预期收尾）

| 编号 | 问题 | 证据 | 建议 |
|---|---|---|---|
| P2-1 | 清单与链接的预期收尾 | `SHA256SUMS.txt` 31 条（24 图 + 7 文档），未含 REVIEW-4；`check-links` `FAIL (2)` 仅缺 REVIEW-4 | REVIEW-4 落盘后显式加入清单并重建到 32 条；重跑 `shasum -c` 与 `check-links` 至 0 missing。按交付方说明，此项为预期收尾，不计为缺陷 |
| P2-2 | 图 3 边界措辞与图 1/4/5 的受控实例语义有张力（继承） | 图 3 边界「DSH Host（DSH 原生能力 · 由用户自己的 DSH 实例提供）」；图 1 为「受控 DSH 实例（C 创建 / 管理 · 每窗口独立）」 | 已在 README §8 第 6 条、覆盖矩阵 §5 记录；本轮遵守「图 3 不改源文件」，待 Owner 决定下一轮统一为「受控实例或用户自建实例」 |
| P2-3 | 图 1 C 的「运行于 VS Code 宿主」仅 tag，无连线（继承表达取舍） | `c` tag「独立 VS Code Extension · 运行于 VS Code 宿主 · 可独立安装 / 使用」；A 三扩展各有 `运行于` 边；无 `c→vs_host` | 已在 README §8 第 7 条记录；本轮不改图，建议下一轮补 `c→vs_host` 或统一改为 tag |
| P2-4 | README §3 图 3 的方位描述「底部」不准确 | README「底部为 DSH Host 原生能力」；图 3 JSON `plugin_api/workspace/agent/theme_api` 位于 `x≈920, y≈150–586`（右侧） | 改为「右侧」 |
| P2-5 | 覆盖矩阵 `●` 语义偏宽（P2 分类精度，不影响编号） | 见 §5.3：D-01 图 2/3/4 单层 `●`；D-03 图 1 生命周期靠卡片；D-06 图 4「B 插件安装管理」靠卡片；D-14 图 6 `○` 支撑偏弱 | 下一轮可对单层图降为 `○`，或在节点/tag 补文字；本轮已满足 P1-02 的「可指认」 |
| P2-6 | REVIEW-3 §8 的 P2-1 记录与最终批次不一致 | REVIEW-3 §8「改为图 1 / 4 为 false；图 5 为 true」；最终 `RUN-RESULTS` 六图 `htmlStable` 均 true | 历史报告不改写；建议 Owner 阅读时以 `RUN-RESULTS.json` + README §7.1 为准 |
| P2-7 | 截图只作时点证据，不作字节基线 | README §7.2 已注明；图 2/3/6 源未变但截图字节变化；visual sidecar 30/30 与磁盘一致 | 保持现状；PNG/SVG 与 HTML 的像素级 diff 为 NOT_RUN |
| P2-8 | `MANIFEST.note` 写「exact committed bytes」，快照时尚未提交 | `MANIFEST.json` note；HEAD 仍为基线 | 提交后该表述成立；无需改文件，或改为「delivered bytes」更稳 |
| P2-9 | README §7.4 的「同宽对比 0.54」是原始 `svgPx` 比值，不是严格同图宽归一 | 当前/基线 1440×900 `svgPx=730/1348=0.5415`；但 `diagramWidth=1150/1034`，同图宽归一约 0.49 | 可保留 0.54 并注明「同一 1440 视口、原始渲染高度」；若要严格同宽，改为约 0.49 |
| P2-10 | `check-coverage.mjs` 只查 id，不查矩阵/§3 一致性与卡片语义 | 源码；README §6 已自我限定「卡片语义仍以人工复核为准」 | 本轮已由人工补做矩阵 vs §3 全量比对；建议下一轮把 matrix/§3 marks 一致性加入脚本 |

## 7. NOT_RUN 清单

1. **人工目视签收 —— NOT_RUN**：`read_image` 返回「model does not declare image input」；复核人未查看任何 PNG/截图。视觉结论仅来自回执数值、PNG 头、SVG viewBox、JSON 图元与 HTML 文本，不等于人眼验收。
2. **`archify finalize / deliver / validate / browser-check / visual-check` 重跑 —— NOT_RUN**：只读约束禁止写文件；「HTML 由当前 JSON 生成」只有间接证据：回执 sha 链、`check.provenance=current`、HTML 含全部 JSON 字符串、旧 edge id 计数为 0。
3. **PNG/SVG 与 HTML 的像素级 diff —— NOT_RUN**：只校验 PNG IHDR、SVG viewBox、导出/回执 sha 与文本同源，未做像素比对。
4. **HTML 内嵌 spec 与磁盘 JSON 的完整二进制等价 —— NOT_RUN**：已逐字符串核对全部 label/sublabel/tag/边界/连线/卡片文本（0 缺失），但未解析 HTML 内嵌 spec 的完整对象。
5. **访问 Notion / 核对原始 ADR 表 —— NOT_RUN**：以任务给定的 2026-12-11 正式 16 项编号表为唯一基线，逐条比对 16/16 一致。
6. **DSH Plugin 安装 / 卸载 API 形态、Package Explorer 公开接口签名 —— NOT_RUN**：基线未定义，图集也未虚构。
7. **图 6 所示目录/代码是否真实存在 —— NOT_RUN**：目标仓库产品实现尚未开始，图 6 仅为目录边界示意。
8. **真实浏览器多视口重测 —— NOT_RUN**：只读取 `evidence/**` 回执，未启动浏览器重跑。
9. **REVIEW-1 / REVIEW-2 全文逐行 —— NOT_RUN**：仅读结论表、问题清单与 §8 整改记录。
10. **PR CI / GitHub review 状态 —— NOT_RUN（部分）**：仅用 `gh pr view` 读取 OPEN/Draft/commits，未查 CI checks 与 review threads。
11. **visual-check 联系表的视觉内容 —— NOT_RUN**：仅校验 30 个 sidecar 文件哈希与字节，未目视联系表。
12. **全部连线的几何走线 / 遮挡检查 —— NOT_RUN**：仅校验拓扑、label、端点存在性与 HTML 字符串，未逐条重算 SVG 路径。

## 8. 总体结论（是否具备提交 Owner 验收的条件）

**内容层面：PASS。** 无 P0；REVIEW-3 的 P1-01 与 P1-02 均已真实闭合；六图 JSON/HTML/PNG/SVG 同版本；MANIFEST 24/24、回执 artifact 6/6、PNG/SVG 尺寸 6/6、SHA256SUMS 31/31、browser-check 双份 6/6、visual sidecar 30/30、过期回执 0；图 2/3/6 源文件 12/12 与基线逐字节相同；变更范围仅图稿目录。

**送审层面：CONDITIONAL。** 当前快照不宜直接作为 Owner 验收基线，需先完成四项收尾：

1. **修 README §5**：把「真实浏览器截图逐图目视」改为「真实浏览器截图回执与自动测量（未做人工目视签收）」，与 §7.5 对齐。
2. **修 README §7.4**：把「节点 / 边界文字 6.67→7.97」拆为「节点/边界（nonEdge）7.50→7.97；连线标签 6.67→7.50」，或等价表述；连线行本身正确。
3. **清单与链接收尾**：REVIEW-4 落盘后显式 `git add` `REVIEW-3.md`、`REVIEW-4.md`、`.review/tools/check-coverage.mjs`，重建 `MANIFEST.json` / `SHA256SUMS.txt` / `index.html` 到 32 条；重跑 `shasum -a 256 -c`（应 32/32 OK）与 `check-links.mjs`（应 0 missing）。
4. **提交到 Draft PR**：在现有分支做增量提交并推送，保持 PR OPEN / Draft、不合并、不转 Ready、不打 Tag。提交后 PR 页面才能呈现本轮整改。

**P2 决策项（不阻断本轮送审，建议 Owner 明确下一轮是否处理）：** 图 3 边界措辞（继承，已记录）、图 1 C 的「运行于」仅 tag（继承取舍，已记录）、README §3 图 3「底部」方位措辞、覆盖矩阵若干 `●` 的语义宽度。以上均不影响 16 项编号正确性、Chat 主路径、Pack/B/C 边界与受控实例原则。

**一句话：** 架构与证据链已过关，两项历史 P1 真闭合；当前只剩 2 处 README 事实错误、1 次清单/链接收尾和 1 次提交动作。完成即可提交 Owner 验收，无需返工图稿字节。

## 9. 交付方整改记录（追加，2026-12-11 23:2x，不改写上文）

| 复核项 | 处理 | 落点 |
|---|---|---|
| P1-1 README §5「逐图目视」错误陈述 | **已修复**：改为「真实浏览器截图回执与自动测量（未做人工目视签收，见 §7.5）」 | `README.md` §5 |
| P1-2 README §7.4 指标混用 | **已修复**：拆为「节点 / 边界文字（nonEdge）7.50→7.97」「连线标签（edge）6.67→7.50」「全图最小文字 6.67→7.50」；并把「同宽对比 0.54」改为「1440×900 视口内 SVG 渲染高度 1348→730 px（约 0.54）」 | `README.md` §7.4 |
| P1-3 PR 未包含本轮整改 | **已提交**：在 Draft PR #2 现有分支 `docs/architecture-diagrams-v06-20261211` 做一次增量提交并推送（显式 `git add` 未跟踪的 `REVIEW-3.md` / `REVIEW-4.md` / `.review/tools/check-coverage.mjs`）；不新建 PR、不合并、不转 Ready、不打 Tag。提交 SHA 见 PR 页面与最终报告（不写入本被哈希文件） | 分支 `docs/architecture-diagrams-v06-20261211` |
| P2-1 清单与链接收尾 | **已处理**：REVIEW-4 落盘后重建 `MANIFEST.json` / `SHA256SUMS.txt` / `index.html` 到 32 条；`shasum -a 256 -c` 32/32 OK；`check-links.mjs` 0 missing | `MANIFEST.json`、`SHA256SUMS.txt`、`index.html` |
| P2-2 图 3 边界措辞 | **不修改**：遵守本轮「图 3 不改源文件」范围约束；已在 README §8、覆盖矩阵 §5 记录为已知 P2，待 Owner 决定下一轮统一 | `README.md` §8、`03-arch-d-coverage.md` §5 |
| P2-3 图 1 C 的「运行于」仅 tag | **不改图，记录取舍**：由 `c` tag「运行于 VS Code 宿主」表达；README §8 已记录 | `README.md` §8 |
| P2-4 README §3 图 3 方位 | **已修复**：「底部」改为「右侧」（图 3 `plugin_api` / `workspace` / `agent` / `theme_api` 位于 x≈920） | `README.md` §3 |
| P2-5 覆盖矩阵 `●` 语义偏宽 | **记录**：本轮以「可指认」为 P1-02 验收口径；分类精度列为下一轮改进项 | `03-arch-d-coverage.md` §5 |
| P2-6 REVIEW-3 §8 P2-1 记录与最终批次 | **已更新 REVIEW-3 §8**：按最终 `RUN-RESULTS.json` 改为六图 `htmlStable` 均 true（该节为交付方整改记录，非复核人原文） | `REVIEW-3.md` §8 |
| P2-7 截图不作字节基线 | **已说明**：README §7.2 保留说明 | `README.md` §7.2 |
| P2-8 `MANIFEST.note` 的 committed bytes | **提交后成立**：本轮增量提交后，清单覆盖的即为已提交字节 | `MANIFEST.json` |
| P2-9 「0.54」口径 | **已澄清**：改为「1440×900 视口内 SVG 渲染高度 1348→730 px（约 0.54）」 | `README.md` §7.4 |
| P2-10 `check-coverage.mjs` 能力边界 | **记录**：README §6 已限定「自动核对可指认性，卡片语义以人工复核为准」；矩阵 vs §3 一致性由人工补做 | `README.md` §6 |

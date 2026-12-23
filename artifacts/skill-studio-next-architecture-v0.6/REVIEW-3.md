# REVIEW-3 · SKILL Studio Next v0.6 架构图集 · 第二轮独立复核

> 复核执行者：独立只读复核（由未参与本轮整改的执行者完成）
> 复核时间：2026-12-11 22:50–23:2x（Asia/Shanghai）
> 复核快照：工作树实际字节；基线 `73eb1ccdf1b70a8a40cb70ed8af28d2e4628291a`
> 说明：本报告为独立复核人原始结论；交付方整改记录以追加小节（§8）保存，不改写原文。

**结论摘要（先行）**：本轮两项 P1 中，**P1-01（普通 Chat 路径）已真实闭合**；**P1-02（ARCH-D 正式编号重建）在编号语义、16×6 矩阵、59 条指认上闭合，但残留 1 处 P1 级覆盖指认缺陷**（`03-arch-d-coverage.md:111` 的 `ARCH-D-15` 图 6 `○` 所引卡片并不支持其结论）**与 1 处 P1 级文档事实错误**（`README.md:132` 对图 4 `ca_host` 连线的陈述与图 4 JSON 不符）。无 P0。工具门禁全部 PASS，但逐条人工核验后另有 11 项 P2。**判定：可有条件进入整合复核——先修 2 项 P1（均为纯文档、各一处），再重建清单哈希**；无需返工任何图稿字节。

## 1. 复核范围与快照

| 项 | 实测值 |
|---|---|
| 仓库 / 分支 | `/Users/xiaotuanzi/ConnectionAgent/skill-studio-next` · `docs/architecture-diagrams-v06-20261211` |
| HEAD | `73eb1ccdf1b70a8a40cb70ed8af28d2e4628291a`（= 本轮整改前基线，`git log --oneline -3` 首行） |
| 与远端关系 | `git status -sb` 首行 `## docs/…v06-20261211...origin/docs/…v06-20261211`，**无 ahead/behind**；即 Draft PR #2 远端当前仍只有基线字节，本轮全部整改**尚未提交** |
| 暂存区 | `git diff --cached --name-only` = 0 条 |
| 工作树 | 120 个已跟踪文件被修改 + 1 个未跟踪文件（`.review/tools/check-coverage.mjs`），`git status --short` 共 121 行 |
| 变更规模 | `git diff --stat 73eb1cc… -- .` 汇总：`120 files changed, 6654 insertions(+), 6074 deletions(-)` |
| 变更分布 | `evidence/` 92 · 目录根文档/资源 24 · `.review/tools/` 4；**目录外变更 0**（`git diff --name-only 73eb1cc… -- . \| grep -v '^artifacts/skill-studio-next-architecture-v0.6/'` 输出为空） |
| 复核对象 | 六图 JSON/HTML/PNG/SVG、`README.md`、`00-design-spec.md`、`03-arch-d-coverage.md`、`MANIFEST.json`、`SHA256SUMS.txt`、`index.html`、`REVIEW-1.md`/`REVIEW-2.md`、`evidence/**`、`.review/tools/*` |

**快照稳定性说明（必须记录）**：首次 `git status --short` 时，`02/03/06` 的 `.html` 曾被标为 ` M`；经 `git hash-object` 与 `git show 73eb1cc…:path | shasum` 比对，工作树字节与 HEAD blob **完全相同**，随后的 `git status --short -- <该文件>` 已干净。判定为首轮读取瞬间的 stat 不一致（疑似写入落盘时序），**不构成本轮内容变更**。本报告后续所有"与基线相同/不同"的结论，均以两次独立 sha256 复算（`shasum -a 256` 与 Python `hashlib`）为准。

**只读声明**：本次复核未修改、创建、删除任何文件；未执行 `git add/commit/push/checkout/reset`；未运行 `archify finalize/deliver/validate/browser-check/visual-check`；仅运行 `git status/diff/show/ls-files/rev-parse/hash-object/log`、`node` 只读脚本、`shasum`、`python3` 读文件与 `grep`。`git diff/status` 会刷新 `.git/index` 的 stat 缓存，但未改变任何被跟踪内容。

## 2. 实际执行的命令与读取的文件

### 2.1 命令（按执行顺序，含关键输出）

| # | 命令 | 关键输出 |
|---|---|---|
| 1 | `pwd`；`git status --short`；`git branch --show-current`；`git rev-parse HEAD` | 121 行状态；分支名；HEAD=`73eb1cc…` |
| 2 | `ls -la artifacts/skill-studio-next-architecture-v0.6/` | 45 项；`REVIEW-1.md`/`REVIEW-2.md` 存在，**无 `REVIEW-3.md`/`REVIEW-4.md`** |
| 3 | `git show 73eb1cc…:03-arch-d-coverage.md \| head -60` + `\| wc -l` | 旧版 64 行；旧口径含"`ARCH-D-01～15` … 按 … 基线逐条推导编号"，且矩阵**实为 16 行（01～16）** |
| 4 | `node .review/tools/check-coverage.mjs` | `{"ok":true,"rows":59,"matrixRows":16,"idChecks":145,"failures":0}`，exit 0 |
| 5 | `node .review/tools/check-links.mjs` | `README.md: 21 refs, missing: REVIEW-3.md, REVIEW-4.md`；`index.html: 50 refs, missing: REVIEW-3.md, REVIEW-4.md`；`RESULT: FAIL (2)`，exit 1 |
| 6 | `shasum -a 256 -c SHA256SUMS.txt`（仓库根目录） | **30 条全部 OK，0 失败**，exit 0 |
| 7 | `git diff --stat 73eb1cc… -- .`；`git diff --name-only … \| grep -v '^artifacts/…/'`；`git ls-files --others --exclude-standard` | 120 files；目录外 0 条；仅 1 个未跟踪 tool 文件 |
| 8 | `git show 73eb1cc…:$p \| shasum -a 256` vs `shasum -a 256 $p`（6×json/html + 2/3/6 的 png/svg） | 见 §3 第 7 项 |
| 9 | `shasum -a 256 0*.html` | 六图当前 HTML sha（见 §3 第 5 项） |
| 10 | `python3` 只读脚本（5 个）：矩阵形状与 marks 对照、MANIFEST vs PNG 头/SVG viewBox、回执 sha 交叉核验、visual sidecar 30 文件哈希、ADR 指认 id 存在性 | 见 §3 |
| 11 | `grep -o "\"<edge-id>\"" <html>`（新旧 edge id 对比）+ 提取 `data-edge-id`/`data-composition-points` | 图 1 `c-manages-instance`=2、`c-to-instance`=0；图 4 `bridge-to-dsh-chat`=2、`bridge-to-ca`=0、`dsh-to-bridge-chat`=2、`ca-to-bridge`=0 |
| 12 | `stat -f "%Sm \| %z \| %N"` 逐文件 | 时间线：JSON 22:37–22:42 → 覆盖矩阵 22:44:10 → 规范 22:44:23 → 证据 22:45:31–22:46:11 → 截图 22:46:44 → PNG/SVG 22:47:08–22:47:19 → README 22:49:01 → MANIFEST/SHA/index 22:49:28 |

### 2.2 逐字读取的文件

- 六图 JSON 全文：`01-overall-product-architecture.json`（396 行）、`02-a-vscode-extensions.json`（183）、`03-b-dsh-cordis-plugins.json`（274）、`04-c-vscode-dsh-integration.json`（379）、`05-install-and-deployment.json`（336）、`06-engineering-and-code-organization.json`（166）。
- 文档全文：`README.md`（242）、`00-design-spec.md`（90）、`03-arch-d-coverage.md`（158）、`MANIFEST.json`（192）、`SHA256SUMS.txt`（30）、`index.html`（按链接与数字项检索）。
- 证据：`evidence/RUN-RESULTS.json`（结构化解析全部 6 图）、`evidence/<slug>.{check,browser-check,deliver,validate,finalize.stdout}.json`（30 个）、`evidence/final/*.json`（18 个，sha 交叉核验）、`evidence/visual/*.visual-check.json`（12 个：顶层+sidecar）与 30 个截图/联系表文件哈希、`evidence/visual/05-…/05-….visual-check.json` 逐字段展开。
- 工具源码：`.review/tools/check-coverage.mjs` 全文、`.review/tools/gen-delivery.cjs`（docs 列表与 index 生成段）。
- 历史报告：`REVIEW-1.md`/`REVIEW-2.md` **仅读标题、逐项结论表、§5 问题清单、§8 整改记录**（非全文逐行，见 §6）。

## 3. 逐项复核结论

| # | 检查项 | 结论 | 证据 |
|---|---|---|---|
| 1 | 图 1 / 图 4 的 Chat 连线逐条（id/from/to/label）与终止点；是否仍有 Chat 指向 `ca_mode`/`ca_host`；`ca_host` 其余连线 | **PASS** | 图 1 仅 2 条：`chat-request` `c→host`「Chat 请求」、`chat-reply` `host→c`「Chat 回复」（`01-….json:328-341`，均 `variant=emphasis`）。图 4 共 4 条：`chat-to-bridge` `chat_ui→bridge`、`bridge-to-chat` `bridge→chat_ui`、`bridge-to-dsh-chat` `bridge→dsh_host`、`dsh-to-bridge-chat` `dsh_host→bridge`。**Chat 边 0 条触及 `ca_mode`/`ca_host`**；图 1 `ca_mode`/`dsh_theme` 关联连线数 = **0**；`ca_host` 另有三边：`bridge-to-integration-context` `bridge→ca_host`「上下文 → DSH 集成接口」、`dsh-host-to-ca` `dsh_host→ca_host`「承载 Host Half」、`ca-to-editor-bridge` `ca_host→editor_bridge`「文件打开请求」。HTML 几何交叉验证：`chat-request` 为 `x=739.1, y 510→640`、`chat-reply` 为 `x=723`，均落在 `c`(600–860) 与 `host`(600–880) 的 x 区间内，而 `ca_mode` 位于 x∈[930,1150]，**物理上不相接** |
| 2 | `03-arch-d-coverage.md`：16 编号语义、矩阵 16×6、推导/Notion 残留、抽查 ●/○ 指认 | **FAIL（局部）** | 16 条 §1 决策摘要与正式编号表**逐条语义一致（16/16）**；矩阵 `rows=16`、每行 marks=6、非 `—` 单元 59 个 = 逐项指认 59 行，且矩阵 marks 与指认表 marks **零不一致**；`§1:3` 已删"待 Notion 核验"声明、`§6:152` 为否定式说明。**但**：`§4:118` 仍保留"上一版 … 是**按提示词重新推导**的编号"（残留）；`§3:111` 的 `ARCH-D-15` 图 6 `○` 指认不成立（见 P1-1）。抽查 19 项（11 个 ● / 8 个 ○）中 18 项可指认，1 项失败 |
| 3 | `check-coverage.mjs` 运行结果 | **PASS（仅工具口径）** | 输出 `{"ok":true,"rows":59,"matrixRows":16,"idChecks":145,"failures":0}`，exit 0。读源码确认：它只校验"反引号 token 是否为该图 component/node/connection id"与"`●` 至少含一个该图 id"，**不校验卡片文本、边界标签语义与 ADR 语义支撑**；因此 P1-1 这类"id 存在但结论不成立"工具仍报 0 失败 |
| 4 | 图 5：六步骤、顺序与连接方向；1440×900 四项指标；MANIFEST 与 PNG 头/SVG viewBox 尺寸 | **PASS** | 六步节点 `s1`…`s6` 均为 `1.`…`6.` 前缀；7 条连线：`user-to-pack`、`pack-to-vscode`、`vscode-to-profile`、`profile-to-plugins`、`plugins-to-instance`、`instance-to-bridge`、`profile2-to-instance2`；脚本判定 s1→s6 区间**无逆向边**。1440×900：`minimumProjectedNodeTextPx=7.504078303425775`、`minimumProjectedEdgeTextPx=7.504078303425775`（`minimumProjectedNonEdgeTextPx=7.973083197389886`）、`overflowY=false`、`readerOverflow=null`、`scrollHeight=900`、`viewBoxWidth=1226`。MANIFEST 与文件头：PNG 6/6 一致（图 5 `3990×2868`），SVG viewBox 6/6 一致（图 5 `0 0 1226 778`） |
| 5 | 证据一致性：`htmlSha==deliveryArtifactSha`、`check.provenance`、`browserOk`、check 回执 sha vs 实际、browser-check 双份一致、过期回执 | **PASS（附 1 项 P2）** | `RUN-RESULTS.json`：6/6 `htmlSha==deliveryArtifactSha`；6/6 `checkProvenance=current`；6/6 `browserOk=true`；6/6 `htmlSha==` 当前 HTML 实算 sha。`evidence/<slug>.check.json` 的 `artifact.sha256` 与 `shasum -a 256` 重算 **6/6 一致**；`evidence/browser-check/<slug>/…` 与顶层 `evidence/<slug>.browser-check.json` **逐字节相同 6/6**；`evidence/final/<slug>.browser-check.json` 6/6 `provenance=current` 且 artifact sha 同。`deliver/validate/finalize.stdout/final/*.finalize(*)` 全部 artifact/candidate sha = 当前字节（30/30 回执）。**无指向旧字节的过期回执**。**P2-1**：`RUN-RESULTS.json` 记图 5 `htmlStable: true`，与 `README.md` 当时"图 1 / 4 / 5 为 false"矛盾 |
| 6 | 清单：`shasum -a 256 -c SHA256SUMS.txt`；是否含 REVIEW-3/4 | **PASS（30/30，未含新报告属预期）** | 30 条全部 `OK`、0 失败（六图 JSON/HTML/PNG/SVG = 24，+ README、00-design-spec、03-arch-d-coverage、index.html、REVIEW-1.md、REVIEW-2.md = 30）。`grep REVIEW` 仅命 1/2；`MANIFEST.json` `docs` 为 6 项（无 REVIEW-3/4）→ **确认本批次尚未包含 REVIEW-3/REVIEW-4** |
| 7 | 修改范围；图 2/3/6 是否与基线逐字节相同 | **PASS** | 目录外变更 0；未跟踪仅 `.review/tools/check-coverage.mjs`。图 2/3/6 的 **JSON、HTML、PNG、SVG 四类全部与基线逐字节相同**（JSON：`1b1ad14e…`/`2902b6a8…`/`0311f3ee…`；HTML：`5dea18a9…`/`68f8cb89…`/`6190c929…`；PNG/SVG 亦 IDENTICAL）。这三图唯一变动是 `.delivery.json`（仅 `receiptId` 与 Windows→macOS 绝对路径）+ 证据回执/截图。图 1/4/5 的 JSON/HTML/PNG/SVG 均变更 |
| 8 | 图 1/4/5 与覆盖矩阵、README、设计规范之间的一致性 | **FAIL（局部）** | 逐条对照见 §5：`README.md:132` 与图 4 JSON 矛盾（P1-2）；`README.md` 当时的 `htmlStable` 与 RUN-RESULTS 矛盾（P2-1）；`03-b-….json` 边界措辞与图 1/4 冲突（P2-4）；图 5 步骤 4/5 顺序与 ADR-14 文字顺序不同（P2-6）；其余对照点（Chat 方向、Pack 只装 A+C、外部 DSH 0 连线、六步单向、图 1 边界与卡片）**均一致** |
| 9 | `check-links.mjs` | **FAIL(2)（预期）** | `README.md` 21 refs 缺 `REVIEW-3.md`/`REVIEW-4.md`；`index.html` 50 refs 缺同两项；其余 17 个被检文件 `missing: none`；无绝对路径引用、无非 ASCII 文件名。**本报告落盘前的预期悬空**，REVIEW-3/4 齐备后重跑即应转 PASS |

## 4. 本轮两个 P1 的闭合判断

### 4.1 P1-01「普通 Chat 实际路径」——**闭合（PASS）**

| 判据 | 实测 | 结论 |
|---|---|---|
| 图 1 Chat 只连 DSH Host | `chat-request` `c→host`、`chat-reply` `host→c`，`host` sublabel「DSH 原生 Chat · Session · Agent 执行」 | 满足 |
| 图 1 无 Chat 指向 `ca_mode` | `ca_mode` 入/出边总数 = 0，且 HTML 几何 x 区间不重叠 | 满足 |
| 图 4 两跳成对 | `chat_ui→bridge→dsh_host` 与 `dsh_host→bridge→chat_ui` | 满足 |
| 图 4 `ca_host` 不在 Chat 链 | 其 3 条边为承载 / 上下文 / 文件打开，无 Chat 标签 | 满足 |
| 文档口径同步 | `00-design-spec.md`（主路径三等分、图 1 不得指向 `ca-mode`、图 4 双向必须是 UI↔Bridge↔Host）；图 1 卡片、图 4 卡片；README §3 | 满足 |
| 反证检索 | 六图 JSON + 3 份文档全文检索 "Chat"：**无一处**把普通 Chat 写作经 `ca-mode`/`ca_host` | 满足 |

唯一可讨论的粒度问题：图 1 用 `c→host` 单跳（由 `c` 的 sublabel 携带 "Local Bridge"）表达，图 4 用两跳；二者不矛盾，但严格同构只在图 4 成立。**不构成 P1 未闭合**。

### 4.2 P1-02「ARCH-D 覆盖矩阵按正式 16 项编号重建」——**基本闭合（PASS，附 1 项 P1 缺陷）**

| 判据 | 实测 | 结论 |
|---|---|---|
| 16 编号语义与正式表一致 | `§1` 逐条比对：A/B/C 三层、A 三扩展与公开接口、B 仅 ca-mode/dsh-theme、ca-mode 八项能力、dsh-theme 独立、C 五项职责、C⊥A、Pack 仅 A+C、不建 Companion、契约不独立成包、三条流+Chat 双向、TS 重写、命名、Pack+C 一键、不加安装器、只管自建实例 → **16/16 一致** | 满足 |
| 编号未错位 | 逐行 id 与语义一一对应，无位移；矩阵 marks 与指认表 marks 零不一致 | 满足 |
| 矩阵 16 行 × 6 图 | `rows=16`，每行 6 个 mark，`—` 37 个 | 满足 |
| 每个 ●/○ 可指认 | 抽查 19 项：**18 项成立，1 项不成立**（`ARCH-D-15` 图 6，见 P1-1） | **未完全满足** |
| "由提示词推导 / 待 Notion 核验"说明已删 | `§1` 已改为正式表声明；`00-design-spec.md` §8 已重写；**但** `§4` 仍保留"按提示词重新推导"措辞 | **残留（P2-2）** |
| 旧编号追溯 | `§4` 给出旧→新映射，但前提句"ARCH-D-01～15"与其后 16 行追溯表（旧 01～16）自相矛盾（基线文件标题即 `ARCH-D-01～16`、64 行、16 行矩阵） | 需更正（P2-2） |

## 5. 发现的问题

### P0（阻断）
- 无。

### P1（应修）

**P1-1 `03-arch-d-coverage.md:111` 的 `ARCH-D-15` 图 6 `○` 无法按本文件自定口径指认**
- 现状：该格指认为"`packages/` 与 `extensions/` / `dsh/plugins/` 之外无 Manager / Installer 目录；卡片「packages/ 的克制原则」"。
- 证据：`06-engineering-and-code-organization.json` 卡片「packages/ 的克制原则」三条文本为"只放实际需要共享的内部代码，不预建 common / utils / framework 大包""不建立独立的跨宿主契约 Package 或消息总线""跨进程消息的运行时校验在 C 与 ca-mode 内部实现，不抽出新的契约包"——**没有任何一条涉及 Manager / Installer / 第三套生态**。"无 Manager / Installer 目录"只能由"目录树里没有"推出，而本文件自定规则是"本文件不把'图元缺席'单独当作证据"。
- 影响：这正是本轮 P1-02 要消除的缺陷类型；`check-coverage.mjs` 对卡片文本不校验，故仍报 `failures:0`。
- 建议：三选一——(a) 在图 6 增补一条卡片条目"不设 Manager / 独立安装器 / 第三套插件生态目录"；(b) 改引「不存在 dsh-studio / companion 目录」；(c) 该格改为 `—` 并在 §5 说明图 6 不表达安装器边界。

**P1-2 `README.md:132` 对图 4 `ca_host` 连线的陈述与图 4 JSON 不符**
- 现状："图 4 `ca_host` 只连 `dsh_host`（承载）与 `editor_bridge`（文件打开请求），不在 Chat 链路上"。
- 证据：图 4 JSON 存在第三条边 `bridge-to-integration-context` `bridge→ca_host`「上下文 → DSH 集成接口」；且 README 自己写着"Workspace 上下文：… → Local Bridge → ca-mode Host Half / DSH 侧集成接口"。
- 影响：错误位于"自检结论表"，验收人可能据此签字；架构结论本身（`ca_host` 不在 Chat 链）仍成立，图稿无需改。
- 建议：改为"`ca_host` 三条边——`dsh_host` 承载、`bridge` 上下文、`editor_bridge` 文件打开；均不在 Chat 链路上"。

### P2（建议）

| 编号 | 问题 | 证据（文件:字段） | 建议 |
|---|---|---|---|
| P2-1 | README 的 `htmlStable` 汇总与证据不符 | README 称"图 1 / 4 / 5 为 false"；RUN-RESULTS 图 5 为 `true` | 改为"图 1 / 4 为 false；图 5 为 true" |
| P2-2 | 覆盖矩阵仍残留"推导"措辞，且旧版编号数自相矛盾 | `§4` "ARCH-D-01～15 是按提示词重新推导"；追溯表却列 16 行 | 改为"旧版自拟编号（01～16）" |
| P2-3 | 图 1 的 `ca_mode`/`dsh_theme` 是 0 连线孤立节点，B 侧安装关系只在卡片 | 二者入/出边 = 0；安装语义仅在卡片 | 加虚线安装边，或在受控实例边界标签注明安装关系 |
| P2-4 | 图 3 边界措辞与图 1/4 冲突（图 3 未改，属继承缺陷） | 图 3 边界「由用户自己的 DSH 实例提供」 vs 图 1 受控实例边界 | 统一为"受控实例或用户自建实例" |
| P2-5 | 图 4 误导性 edge id `bridge-to-dsh-theme`（`to` 实为 `dsh_host`） | 图 4 无 `dsh_theme` 节点 | 改 id 为 `bridge-to-dsh-preference` |
| P2-6 | 图 5 步骤顺序与 ADR-14 文字顺序不同 | 图 5：建 Profile → 装 Plugin → 启动实例；ADR-14："C 创建受控实例，在隔离 Profile 中分别安装 Plugin" | 在卡片或 README 加"先装配 Plugin，再启动实例"说明 |
| P2-7 | 覆盖表 `ARCH-D-06` 图 4 的 `●` 含"B 插件安装管理"，图 4 无对应图元 | 仅见卡片第 4 条 | 降为 `○`，或画第二条标签 |
| P2-8 | 覆盖表 `ARCH-D-03` 图 1 的 `●` 依赖 tag + 卡片 | 独立生命周期在图中无连线 | 收紧 `●` 定义（允许 tag 作为直接证据） |
| P2-9 | README 夸大自动化校验能力 | "每一行均可自动核对"；脚本只查 id 存在性 | 改为"自动核对可指认性；语义以人工复核为准" |
| P2-10 | README 清单覆盖范围超前，REVIEW-3/4 链接悬空（预期） | 实清单 30 条仅含 REVIEW-1/2 | 两报告落盘后重跑 `gen-delivery.cjs` + `sha256sum -c` + `check-links.mjs` |
| P2-11 | 六图截图不可作为逐字节回归基线 | 图 2/3/6 图稿字节未变，截图字节变化 | README 注明截图只作时点证据 |
| P2-12 | 图 1 中 C 未画"运行于 VS Code 宿主"关系，与 A 不一致 | A 三扩展各有「运行于」边；C 仅 tag | 补 `c→vs_host`，或统一改为 tag 表达 |
| P2-13 | 历史 REVIEW-2 §8 的分类补记已被本轮重建覆盖但无说明 | REVIEW-2 §8 称 D-10/D-11/D-13/D-15 图 6 分类调整；当前矩阵不同 | 在覆盖矩阵 §4 加一句"旧分类记录不再适用" |

## 6. NOT_RUN 清单

1. **人工目视签收 —— NOT_RUN**：本复核模型不支持图像输入，未能查看任何 PNG/截图。视觉结论仅来自回执数值 + SVG/HTML 几何坐标 + JSON 图元，**不等于人眼验收**。交付方 README 亦自认未做人工签收，二者一致，不做 PASS。
2. **`archify finalize / deliver / validate / browser-check / visual-check` 重跑 —— NOT_RUN**：按只读约束禁止写文件（会覆盖图稿与证据）。故"HTML 确由当前 JSON 生成"只有间接证据：回执 sha 链、`check.provenance=current`、HTML 内嵌 `data-edge-id` 与 JSON 一致、旧 edge id 计数为 0。
3. **访问 Notion / 核对 ADR 原表 —— NOT_RUN**：以 2026-12-11 正式编号表为唯一基线（与任务给定表逐条比对，16/16 一致）。
4. **DSH Plugin 安装 / 卸载 API 形态、Package Explorer 公开接口签名 —— NOT_RUN**（基线未定义，图集也未虚构）。
5. **图 6 所示目录/代码是否真实存在 —— NOT_RUN**（目标仓库未实现，图 6 仅为目录边界示意）。
6. **PNG/SVG 与 HTML 的像素级 diff —— NOT_RUN**：只校验了 PNG IHDR 尺寸、SVG `viewBox`、以及导出回执与 MANIFEST 的 sha/bytes（24/24 一致）。
7. **在真实浏览器中重跑多视口测量 —— NOT_RUN**：只读取 `evidence/**` 回执数值。
8. **`REVIEW-1.md` / `REVIEW-2.md` 全文逐行通读 —— NOT_RUN**：仅读标题、逐项结论表、§5 问题清单、§8 整改记录。
9. **HTML 内嵌 spec 与磁盘 JSON 的完整等价性 —— NOT_RUN**（仅抽查 3 个 edge id 及其几何/旧 id 缺席）。
10. **`evidence/visual/**/*.visual-check.html` 联系表的视觉内容 —— NOT_RUN**（仅校验哈希，30/30 一致）。

## 7. 总体结论

**可有条件进入整合复核。无 P0；两个 P1 中 1 个完全闭合、1 个基本闭合；需先修 2 项纯文档级 P1，再重建清单与链接。**

- **P1-01 已真实闭合**：图 1（`chat-request`/`chat-reply`）与图 4（两跳成对）的普通 Chat 全部终止于 `host`/`dsh_host`；`ca_mode` 在图 1 中 0 连线、`ca_host` 在图 4 中 3 条非 Chat 边；HTML 几何坐标独立佐证 Chat 线与 `ca_mode` 不相交；设计规范、README 与两张图卡片口径均已同步。**未发现任何残留的"Chat 经 ca-mode Host Half"表述。**
- **P1-02 基本闭合**：正式 16 项编号语义 16/16 对齐、矩阵 16 行 × 6 图、59 个非 `—` 单元与 59 条逐项指认一一对应且 marks 无冲突、"待 Notion 核验"声明已从正文删除、`00-design-spec.md` §8 已重写。**扣分点**：`ARCH-D-15` 图 6 的 `○` 无有效指认（P1-1），以及 §4 残留"按提示词重新推导"与该节旧编号数（01～15 vs 16 行）自相矛盾（P2-2）。
- **交付完整性成立但页面仍有悬空**：`SHA256SUMS` 30/30、`MANIFEST` 24/24、`RUN-RESULTS` 6/6 自洽、`check.provenance=current` 6/6、browser-check 双份逐字节相同 6/6、visual sidecar 30/30；**无过期回执**。`check-links` 的 `FAIL (2)` 仅因 REVIEW-3/4 尚未落盘，属预期。
- **进入整合复核的前置动作（不涉及重画图、不涉及重跑 archify）**：
  1. 修 P1-1 与 P1-2；顺带修 P2-1、P2-2、P2-9、P2-10 的表述。
  2. 因 `README.md` 与 `03-arch-d-coverage.md` 均在清单内，改后必须重跑 `node .review/tools/gen-delivery.cjs` 重建 `MANIFEST.json`/`SHA256SUMS.txt`/`index.html`，再执行 `shasum -a 256 -c` 与 `node .review/tools/check-links.mjs` 复验。
  3. REVIEW-3/REVIEW-4 落盘后重跑上述两条命令，确认 `check-links` 归零、清单条数由 30 增至 32。
  4. 本轮改动目前**全部未提交**：提交前 Draft PR 的 diff 仍为空，需先提交才能让 PR 体现本轮整改。
  5. 人工目视签收与 PNG/SVG 像素级核对仍为 NOT_RUN，建议由 Owner 或具备图像通道的复核者补做后再转 Ready。

## 8. 交付方整改记录（追加，2026-12-11 23:0x，不改写上文章节）

| 复核项 | 处理 | 落点 |
|---|---|---|
| P1-1 `ARCH-D-15` 图 6 `○` 指认不成立 | **已修复（采用建议 c）**：该格改为 `—`；D-15 收敛为图 1 / 图 4 的卡片证据（`Manager` 产品与跨生态安装器两条明确否定式说明），不再引用图 3 / 5 / 6 的弱支撑；`check-coverage.mjs` 复跑 `rows=56, failures=0` | `03-arch-d-coverage.md` |
| P1-2 README 对 `ca_host` 连线表述错误 | **已修复**：改为"三条边——承载 Host Half、Workspace 上下文 → DSH 集成接口、文件打开请求；均无 Chat 标签" | `README.md` §5 |
| P2-1 `htmlStable` 汇总 | **已修复**：最终证据批次六图 `htmlStable` 均为 true（图 1 / 4 / 5 源在批次前已定稿，图 2 / 3 / 6 未改源），README §7.1 按最终 `RUN-RESULTS.json` 表述 | `README.md` §7.1 |
| P2-2 覆盖矩阵 §4 残留"推导"与 01～15 | **已修复**：改为"旧版自拟编号（标题写作 01～16，其中 01～15 为推导）"，并加 REVIEW-2 §8 分类不再适用的说明 | `03-arch-d-coverage.md` §4 |
| P2-3 图 1 B 侧 Plugin 安装只在卡片 | **已修复**：`host` 节点 tag 改为「C 创建 / 启动 / 管理 · 安装 B 侧 Plugin · 每窗口独立 DSH_HOME / Profile」，安装关系成为可见节点文字；受控实例边界标签保持原样，避免加长后与两条 Chat 强调线相压 | 图 1 候选 JSON（重新 finalize / 导出） |
| P2-4 图 3 边界措辞 | **不修改**：尊重本轮"不改未涉及图"的范围约束；在覆盖矩阵 §5 与 README §8 记录为已知 P2，待 Owner 决定下一轮统一 | `03-arch-d-coverage.md` §5、`README.md` §8 |
| P2-5 图 4 edge id | **已修复**：`bridge-to-dsh-theme` 改为 `bridge-to-dsh-preference` | 图 4 候选 JSON、覆盖矩阵 |
| P2-6 图 5 步骤顺序与 ADR-14 文字 | **已说明**：README §3 图 5 增加"先在 Profile 装配 Plugin，再启动实例"的顺序说明（图稿未改） | `README.md` §3 |
| P2-7 / P2-8 `●` 子项含卡片支撑 | **已澄清**：覆盖矩阵 §1 定义明确"节点文字（label / sublabel / tag）"属于直接表达；`ARCH-D-06` 图 4 增加"B 插件安装管理由卡片第 4 条支撑"的括注 | `03-arch-d-coverage.md` |
| P2-9 自动化校验表述 | **已修复**：改为"自动核对可指认性；卡片语义仍以人工复核为准"，并更新为 56 条逐项指认 | `README.md` §6 |
| P2-10 清单覆盖与链接悬空 | **已处理**：两报告落盘后运行 `gen-delivery.cjs`；`check-links.mjs` 复验应在 REVIEW-4 落盘后转 PASS | `MANIFEST.json`、`SHA256SUMS.txt`、`index.html` |
| P2-11 截图不作字节基线 | **已说明**：README §7.2 注明截图只作时点证据 | `README.md` §7.2 |
| P2-12 图 1 C 的"运行于"未连线 | **不改图，记录取舍**：C 的"运行于 VS Code 宿主"由节点 tag 表达（左侧走廊已用于受控实例管理强调线）；README §8 记录该表达取舍 | `README.md` §8 |
| P2-13 REVIEW-2 §8 分类不再适用 | **已说明**：覆盖矩阵 §4 增加该说明 | `03-arch-d-coverage.md` §4 |
| 复核人"未提交"提示 | **已处理**：整改完成后在 Draft PR #2 现有分支做增量提交 | `docs/architecture-diagrams-v06-20261211` |

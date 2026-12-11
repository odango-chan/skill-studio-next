# REVIEW-2 · SKILL Studio Next v0.6 架构图集 · 第二轮整合复核

> 复核人：reviewer-2（独立复核，未参与图稿生成，也未参与第一轮复核）
> 复核对象目录：`artifacts/skill-studio-next-architecture-v0.6/`
> 权威基线：`sources/v0.6-architecture-baseline.md`（2026-12-11 已确认 v0.6 基线快照；Notion 不可访问，未访问）
> 复核快照时间：2026-12-11 18:23–18:31（Asia/Shanghai）；结论以该时段磁盘字节为准
> 复核方式：只读。本文件是本轮唯一写入的文件；未修改任何交付文件、证据、产品代码或 Notion。

---

## 1. 复核范围

| 类别 | 内容 |
|---|---|
| 六图真源 | `01…06-*.json`（候选 JSON，6 份） |
| 六图生成物 | `<slug>.html` / `.png` / `.svg`（各 6 份）及 `*.delivery.json` |
| 交付文档 | `README.md`、`00-design-spec.md`、`03-arch-d-coverage.md`、`index.html`、`MANIFEST.json`、`SHA256SUMS.txt`、`sources/` |
| 证据 | `evidence/final/`、`evidence/<slug>.{deliver,validate,check,browser-check,finalize.stdout}.json`、`evidence/browser-check/`、`evidence/visual/`、`evidence/RUN-RESULTS.json` |
| 复核链 | `REVIEW-1.md`（含 §8 整改记录）与本报告 |
| 仓库 | Git 交付范围、分支基点、v0.5 历史分支存在性 |

本报告**不重复**第一轮已确认的架构语义清单，重点验证：六图互一致、图与说明一致、源文件 ↔ 导出文件 ↔ 证据 ↔ 哈希一致、§8 整改真实性、是否引入新问题。

## 2. 实际执行的方法与命令

全部为只读操作（`Get-FileHash`、`git status/ls-tree/diff`、node 只读脚本、`read_image`）：

1. **哈希重算**：node 脚本按 `SHA256SUMS.txt`（29 条）逐条重算 SHA-256；按 `MANIFEST.json` 的 candidate/html/png/svg 逐项重算 SHA-256 与字节数。
2. **位图/矢量核对**：直接解析 PNG IHDR 读实际像素尺寸；读取 SVG 头部 `viewBox` 与 MANIFEST 对照。
3. **README 数字核对**：提取 README §7.1 六图 12 位 SHA-256 前缀，与实际 HTML 字节比对。
4. **证据链核对**：解析 `RUN-RESULTS.json`、`evidence/final/*.finalize*.json`、`evidence/<slug>.{deliver,validate,check,browser-check}.json`、`evidence/browser-check/**`、`evidence/visual/*.visual-check.json`，提取其中 `artifact.sha256` / `specification.sha256` 与当前 HTML、候选 JSON 比对；校验 visual 回执 `sidecars.files[]` 的 24 个截图哈希。
5. **目录审计**：枚举 `evidence/` 一级目录与顶层文件，确认无 `review-*` 中间回执、无旧版 `<slug>.finalize.json`。
6. **链接检查**：解析 README.md 的 18 个相对链接与 index.html 的 42 个 `href`；**在本报告落盘后**执行 `node artifacts/skill-studio-next-architecture-v0.6/.review/tools/check-links.mjs artifacts/skill-studio-next-architecture-v0.6`（结果见 §3 第 4 项与文末附录）。
7. **Git 核对**：`git status --porcelain -uall`、`git diff`、`git diff --cached`、`git branch -a`、`git rev-parse origin/main`、`git merge-base --is-ancestor origin/main HEAD`、`git ls-tree -r origin/archive/architecture-diagrams-20261211`（只读，未 fetch / push / 改 remote）。
8. **视觉核对**：`read_image` 查看最终 PNG 图 1 / 图 3 / 图 4 / 图 5 / 图 6，以及 `evidence/visual/` 中图 1、图 4（2048×1320 浅色）与图 5（1440×900 浅色）截图。

## 3. 逐项复核结论

| # | 检查项 | 结论 | 证据 |
|---|---|---|---|
| 1 | **六图互一致**：标题/副标题/术语/颜色/线型；A/B/C 命名与范围；Pack 仅 A+C；B 仅两个 Plugin；C 受控实例；无 `dsh-studio` / Companion / Bundle 作为组件 | **PASS** | 6 份候选 JSON `meta.title` 与 `MANIFEST.title`、`index.html` 卡片、README §2 表格一一对应；`meta.subtitle` 6/6 为「v0.6 目标架构（2026-12-11 设计基线，非实现快照）」；`legend` 类型映射与 `00-design-spec.md` §3 一致；图 1 `pack` 仅 4 条 `dashed` 连线到 `pe`/`py`/`theme`/`c`，无到 `ca_mode`/`dsh_theme` 的连线；图 3 `B · DSH Cordis Plugins` 边界只包 `ca-mode` 与 `dsh-theme`；图 1/3/5/6 无第三 Plugin / Bundle 节点或目录，旧术语仅出现在否定式 card（如「不创建 dsh-studio Plugin…」） |
| 2 | **图与说明一致**：README 每图阅读说明、00-design-spec、03-arch-d-coverage 与候选 JSON/HTML；ARCH-D 矩阵每个 ● 可指认；图 1 移除嵌套 B 边界后的表述 | **PASS（附 1 项 P2-1）** | README §3 六段阅读说明逐条可与对应 JSON 节点/边界/连线对上（例：图 4 四向数据流见下文第 5 项）；`00-design-spec.md` §1/§4/§6 与图稿一致；`index.html` 六卡标题/问题与 MANIFEST `question` 一致。矩阵专核：`ARCH-D-02` 图 2 ○=card「A 不依赖 DSH，也不依赖 C」；`D-05` 图 1 ○=card「ca-mode 承载 Studio UI…」；`D-07` 图 3 ●=边界标签「可独立安装 / 升级 / 启用 / 卸载」、图 5 ●=`s4` sublabel；`D-12` 图 1 ●=`pack`+虚线、图 2 ○=card「Extension Pack 只属于完整安装入口」、图 5 ●=`s1`；`D-16` 图 1 ●=`ext_dsh` 边界、图 4 ○=card「受控实例原则（ARCH-D-16）」、图 5 ●=`ext_dsh` 边界。**图 1 移除嵌套 B 边界后的表述已同步**：`01` JSON 边界为 A / C / 受控实例 / 外部 DSH 四处，`ca_mode`、`dsh_theme` 以 tag「B 侧独立 Plugin」表达；README §3、`03-arch-d-coverage.md` 第 33 行、`00-design-spec.md` §6 与本报告均未再出现“嵌套 B 边界”说法，无残留矛盾。附注：矩阵仍有少量 ●/○ 级别偏宽，见 P2-1 |
| 3 | **源文件与导出文件一致**：MANIFEST 四类 sha256 与磁盘字节；PNG 尺寸/manifest/README/index；SVG viewBox；PNG/SVG 是否由当前最终 HTML 导出 | **PASS** | MANIFEST 24 项（6 图 × candidate/html/png/svg）SHA-256 与 bytes **24/24 全部一致**；PNG 实际像素 **6/6** 与 MANIFEST/README/index 一致（3972×3888、4728×2984、3924×3450、4014×3210、2688×3588、3006×2686）；SVG 头部 `viewBox` 6/6 存在且与 MANIFEST 完全一致（例：`0 0 1220 1118`）。导出同源依据：`evidence/visual/<slug>.visual-check.json` 6/6 记录 `artifact.sha256` = 当前最终 HTML SHA-256（`provenance=current`，`status=pass`），截图时间（18:18:14–18:18:36）晚于六图 HTML 定稿（18:16:18–18:17:31）；PNG/SVG mtime（18:17:48–18:18:10）位于 HTML 之后；`.review/tools/export-figures.mjs` 声明经 Viewer 导出（`Archify.exportMenu.run('png')` / `svg-light`）且 MANIFEST `note` 同述。未做像素级 diff，见 NOT_RUN |
| 4 | **README / 视觉规范 / MANIFEST / SHA-256 / 证据一致** | **PASS（附 1 项 P1-1）** | `SHA256SUMS.txt` 29 条 **29/29 重算一致**（含 README、设计规范、覆盖矩阵、index、REVIEW-1）；README §7.1 六图 12 位前缀 **6/6** 与 MANIFEST/实际 HTML 一致（`d0ee9f271359`、`5dea18a95bda`、`68f8cb89477d`、`9764cc3f2792`、`51be0f98449b`、`6190c9292408`）；`RUN-RESULTS.json` 六图 `htmlSha == deliveryArtifactSha == 实际 HTML`（6/6），`finalize.artifact.sha256` 同；`evidence/<slug>.finalize*.json` 六图四类门禁 `pass`、artifact sha 同；`deliver`/`check`/`browser-check` 回执 artifact sha 6/6 同，`check.provenance=current` 6/6；`evidence/browser-check/**` 与顶层 `evidence/<slug>.browser-check.json` 逐字节相同（6/6）；visual 回执 24 个 sidecar 截图 sha **24/24** 一致；`evidence/` 一级目录现仅 `browser-check/`、`final/`、`visual/`，顶层仅 `<slug>.{deliver,validate,check,browser-check,finalize.stdout}.json` 与 `RUN-RESULTS.json`，**最终快照无 `review-*` 中间回执**（过程中的时点差异见 P2-3）；README/index 相对链接除本轮生成前的 `REVIEW-2.md` 外全部可解析，本轮落盘后 `check-links.mjs` 结果见文末附录（PASS）。**P1-1**：`REVIEW-2.md` 尚未纳入 MANIFEST `docs` 与 SHA256SUMS（README §7.3 已声明覆盖“两轮复核报告”） |
| 5 | **Git 交付范围**：仅新增交付目录；无产品代码/根 README/Notion 改动；分支从最新 main；v0.5 历史存在 | **PASS** | `git status --porcelain -uall` = 144 条，**全部**位于 `artifacts/skill-studio-next-architecture-v0.6/`（`BAD=0`）；`git diff` / `git diff --cached` 均空（无已跟踪文件改动）；HEAD = `bf4e668` = `origin/main`（`merge-base --is-ancestor origin/main HEAD` 通过），分支 `docs/architecture-diagrams-v06-20261211` 即由最新 main 创建；`git ls-tree -r origin/archive/architecture-diagrams-20261211 -- artifacts/skill-studio-next-architecture/` 返回 207 个文件，v0.5 历史交付仍在 |
| 6 | **视觉整合**：≥4 张最终 PNG + 2 张浅色截图；图 1 标签遮挡、图 4 双向 Chat、图 5 安装链、图 6 目录树 | **PASS（附 1 项 P2-2）** | 已看 5 张最终 PNG（图 1/3/4/5/6）+ 3 张浅色截图（图 1、图 4 2048×1320；图 5 1440×900）。图 1：受控实例边界标签已缩短/移位，`Chat 请求`/`Chat 回复` 两条绿色竖线在标签左侧完整可见，第一轮 P2-6 的“标签底衬截断强调线”未见；`c-to-instance` 竖线终点在标签左端外，视觉不压字。图 4：`Chat 请求`（`chat_ui→bridge`、`bridge→ca_host`）与 `Chat 回复`（`bridge→chat_ui`、`ca_host→bridge`）两跳方向清晰可辨，无反向；Workspace/偏好为 VS Code→DSH、文件打开请求为 DSH→VS Code。图 5：①→⑥ 单向链完整、无回边，右侧窗口 2 区域与底部外部 DSH 边界无误导连线。图 6：18 节点目录树（`tests/integration/` 已移除）、`dsh/plugins/` 仅 `ca-mode`(host/client/agent) 与 `dsh-theme`。未发现文字截断/交叠/空湾（P2-2 仅图 3 顶部标签偏紧） |
| 7 | **复核报告链**：REVIEW-1 §8 与磁盘现状一致，不得“已修复但实际未修”；生成本报告 | **PASS（附 P2-3/P2-4）** | 逐项见 §4。§8 声明的“已修复”项在最终快照上均可验证为真（哈希、矩阵、证据清理、图 6 目录、设计规范表述、图 1 标签、`.review` 清理）；仅“REVIEW-2 待生成并同步清单/哈希”一项按计划仍未闭环（P1-1），属预期收尾。§8 标题时间与文件 mtime 不一致（P2-4） |
| 8 | **交付完整性**：MISSING/NOT_RUN 是否标明；是否过度声明 | **PASS（附 P1-1）** | README §7.4 明确列出 NOT_RUN（Notion 编号、Finding、DSH Plugin API、图 6 目录未创建）；`03-arch-d-coverage.md` 有独立 NOT_VERIFIED 清单；6 图副标题/README §0 与 §8 均标注“目标架构，非实现快照”，未发现“已实现/已支持”表述；证据回执 `visualReview: "pending"`，README 只声称 `visual-check`（自动浏览器截图检查）PASS，未冒充人工签收。唯一超前表述是 §7.3“两轮复核报告”已纳入逐字节覆盖（P1-1） |

### 3.1 关键数字对照（本轮重算，快照 18:23–18:31）

| 图 | HTML SHA-256（前 12） | PNG 实际尺寸 | SVG viewBox | MANIFEST 24 项 | visual 回执 artifact |
|---|---|---|---|---|---|
| 图 1 | `d0ee9f271359` | 3972×3888 | `0 0 1220 1118` | 一致 | = HTML ✔ |
| 图 2 | `5dea18a95bda` | 4728×2984 | `0 0 1078 568` | 一致 | = HTML ✔ |
| 图 3 | `68f8cb89477d` | 3924×3450 | `0 0 1204 972` | 一致 | = HTML ✔ |
| 图 4 | `9764cc3f2792` | 4014×3210 | `0 0 1234 892` | 一致 | = HTML ✔ |
| 图 5 | `51be0f98449b` | 2688×3588 | `0 0 1240 1616` | 一致 | = HTML ✔ |
| 图 6 | `6190c9292408` | 3006×2686 | `0 0 1399 1165` | 一致 | = HTML ✔ |

## 4. REVIEW-1 §8 整改记录逐项核验

| §8 整改项 | 复核结论 | 本轮证据 |
|---|---|---|
| P1-1 清单/证据未回填（图 4） | **真实已修复** | 图 4 四项实际字节 = MANIFEST/SHA256SUMS/README §7.1/RUN-RESULTS/finalize 回执（`9764cc3f2792` / `e6753b09494b` / `dd0905c45310` / `678091932b03`）；6 图 HTML 与回执全部自洽 |
| P1-2 覆盖矩阵两处不可指认 | **真实已修复** | `03-arch-d-coverage.md` 第 15 行 `ARCH-D-07` 图 2 已为 `—`；第 24 行 `ARCH-D-16` 图 4 已为 `○`；对应 JSON 中卡片条目可指认 |
| P1-3 evidence 混入过期/失败回执 | **最终快照已修复**（清理发生在 README 声明之后，见 P2-3） | `evidence/` 一级目录仅 `browser-check/final/visual`；顶层无旧 `<slug>.finalize.json`、无 `review-*`；被测回执 artifact sha 均 = 当前 HTML |
| P2-1 REVIEW-2 未生成 | **未闭环（按计划）**：本报告已生成，但 MANIFEST/SHA 同步未完成 | 见 P1-1 |
| P2-2 文档哈希覆盖 | **部分**：SHA 已覆盖 README/设计规范/覆盖矩阵/index/REVIEW-1，尚未覆盖 REVIEW-2 | 见 P1-1 |
| P2-3 图 6 `tests/integration/` | **真实已修复** | `06` JSON 18 节点，无 `tests_integration`；截图目录树无该目录 |
| P2-4 树颜色说明 | **真实已修复** | `00-design-spec.md` §3 第 41 行改为“由 tree 渲染器按层级/分支自动着色，不表达 A/B/C 归属” |
| P2-5 emphasis 表述 | **真实已修复** | `00-design-spec.md` §5 第 63 行统一为“关键交互与主路径”并列出图 1/2/3/4 用法 |
| P2-6 图 1 标签遮挡 | **真实已修复** | `01` JSON 边界改为 4 处（无嵌套 B 边界）、`ca_mode`/`dsh_theme` 用 tag；图 1 PNG/浅色截图确认两条绿色 Chat 线完整，边界标签不再压线 |
| P2-7 矩阵 ○ 偏宽 | **真实已修复**（指定 6 处） | 第 10/13/18/19/20/15 行对应单元格已按记录改为 `—` |
| P2-8 Chat 标签两段 | **未修改，与记录一致** | 图 4 JSON 仍为两跳各自标注，语义正确 |
| P2-9 `.review` 临时文件 | **真实已修复** | `.review/` 现仅 `tools/` 下 8 个可复现脚本；`.gitignore` 忽略 `.review/downloads/` |

## 5. 问题清单

### P0（阻断）
- 无。

### P1（应修，机械收尾）

**P1-1 `REVIEW-2.md` 尚未纳入 MANIFEST / SHA256SUMS，README §7.3 表述超前**
- 文件/位置：`MANIFEST.json`（`docs` 数组，仅 5 项，缺 `REVIEW-2.md`）；`SHA256SUMS.txt`（29 条，无 `REVIEW-2.md`）；`README.md` §7.3（“覆盖…两轮复核报告”）。
- 问题：本报告落盘后，交付树已有 `REVIEW-2.md`（README §2/§8 与 index.html 已引用），但逐字节清单未纳入，README §7.3 的“两轮复核报告”在成稿时点不成立。属第一轮 P2-1/P2-2 的预期收尾，非语义缺陷。
- 建议修复：以 `.review/tools/gen-delivery.cjs` 重新生成 `MANIFEST.json` / `SHA256SUMS.txt`，把 `REVIEW-2.md` 加入 `docs` 与哈希行；重跑 SHA256SUMS 全量校验；如需再改 README，只允许改 §7.3 措辞，不改已核验的历史哈希。
- 关闭条件：`SHA256SUMS.txt` 出现 `REVIEW-2.md` 且重算为 30/30；MANIFEST `docs` 含 `REVIEW-2.md`。

### P2（建议）

- **P2-1 `03-arch-d-coverage.md` 仍有少量 ●/○ 级别偏宽（第一轮 P2-7 未覆盖到）**
  - 位置：第 21 行 `ARCH-D-13` 图 6 列 `●`、第 23 行 `ARCH-D-15` 图 6 列 `●`；第 18 行 `ARCH-D-10` 图 6 列 `○`、第 19 行 `ARCH-D-11` 图 6 列 `○`。
  - 问题：按文档自定图例（`●`=节点/边界/连线/标签，`○`=卡片说明），D-13/D-15 在图 6 只能指认到卡片文字（“三条发布边界”“不建立独立跨宿主契约 Package/消息总线”），应记 `○`；D-10 图 6 `○` 无对应卡片或节点文字（`dsh-for-vscode/` 节点仅表达 C 归属，未表达“创建/管理实例、每窗口 DSH_HOME/Profile”），D-11 图 6 `○` 亦仅由 `dsh-for-vscode/` 与 `packages/` 卡片间接支撑。不影响图面语义，但削弱“每标记可指认”的可复核性。
  - 建议：D-13/D-15 图 6 改 `○`；D-10 图 6 改 `—`（或给 `dsh-for-vscode/` 增加“C 创建/管理自有实例”sublabel）；D-11 图 6 补一句卡片依据或改 `—`。

- **P2-2 图 3 顶部两个边界标签上下间距偏紧**
  - 位置：`03-b-dsh-cordis-plugins.png/html` 顶部 `B · DSH Cordis Plugins（…）` 与 `ca-mode（…）` 两层边界标签。
  - 问题：视觉上两行标签紧贴（未交叠、未截断），信息密度偏高，缩小到 1440 宽时阅读略吃力。
  - 建议：增大 `ca-mode` 边界 `pad`/下移其标签，或缩短标签文案；不影响语义时可保留。

- **P2-3 `evidence/` 清理时点与 README §7.1 的“已清理”声明时间不一致（仅时点性说明）**
  - 现象：本轮首次枚举（约 18:24）时 `evidence/` 仍有 `review-7/`～`review-10/`（mtime 18:11–18:14）；README §7.1（18:19 写入）已声明“中间整改回执已清理”；本轮 18:27 复核时已无 `review-*`。
  - 影响：最终快照一致，不影响结论；但若验收方在 18:20–18:25 之间抽查，会看到“声明已清理但目录仍在”。
  - 建议：README 或 REVIEW-1 §8 注明清理时点/命令（如“18:2x 清理 `evidence/review-*` 后重算哈希”）。

- **P2-4 REVIEW-1 §8 标题时间与文件实际状态不匹配**
  - 位置：`REVIEW-1.md` 第 132 行“第一轮整改记录（交付方补记，2026-12-11 18:30）”。
  - 问题：`REVIEW-1.md` mtime 为 18:21:09，且 18:23:05 生成的 `MANIFEST.json` 已包含其哈希；标注 18:30 晚于这两者，属记录笔误。
  - 建议：改为实际写入时间（如 18:21），或注明“补记时间”。

## 6. NOT_RUN

| 检查 | 状态 | 原因 |
|---|---|---|
| PNG/SVG 与 HTML 的逐像素/结构等价性 diff | NOT_RUN | 只读约束下未做像素级比对；改用 visual-check 回执 `artifact.sha256`、截图/导出时间线与导出脚本声明作同源证据 |
| 现场重跑 `archify finalize/validate/check/visual-check` | NOT_RUN | 本轮不重跑生成器、不产生新证据；直接核对既有四类门禁回执与字节 |
| Notion 中 `ARCH-D-01～15` 原表编号核对 | NOT_RUN | Notion 不可访问，任务明确不需要；编号为基线推导 |
| `DSH Plugin` 安装/卸载 API 形态、`Package Explorer` 公开接口签名 | NOT_RUN | 基线未定义，图集未虚构（与 README §7.4 一致） |
| 目标仓库远端 Draft PR 状态 | NOT_RUN | 未 fetch/push；只读确认本地 `origin/main` 与 `origin/archive/architecture-diagrams-20261211` 引用 |
| 图 6 所述目录/代码真实存在性 | NOT_RUN | 图 6 明确为目录边界示意，本任务只改图稿与文档 |

## 7. 总体结论

**通过（无 P0；1 项 P1 为机械收尾，4 项 P2 建议；架构语义与六图一致性成立）。**

- **整改真实性**：REVIEW-1 §8 中 P1-1/P1-2/P1-3 与 P2-3～P2-9 在最终快照上均可验证为真实修复，未发现“已修复但实际未修”；图 4 的哈希/证据链已完全回填，六图 MANIFEST 24/24、SHA256SUMS 29/29、visual 回执 artifact 6/6、截图 sidecar 24/24 全部自洽。
- **整合一致性**：六图标题/副标题/术语/配色/线型一致；Pack 仅 A+C；B 仅 `ca-mode`/`dsh-theme`；C 的受控实例与外部 DSH 边界清晰；图 4 四向数据流方向正确（Chat 双向两跳）；图 5 六步链单向无回边；图 6 目录边界与基线一致（`tests/integration/` 已移除）。图 1 移除嵌套 B 边界后，README / 设计规范 / 覆盖矩阵表述已同步，未见新矛盾。
- **唯一待闭环项**：`REVIEW-2.md` 需纳入 `MANIFEST.json` 与 `SHA256SUMS.txt`（P1-1）。按 REVIEW-1 §8 计划由交付方在第二轮报告落盘后重新生成即可关闭；关闭后本图集可判“交付完整”。
- 视觉层面：图 1 标签遮挡已消除，图 4 双向 Chat、图 5 安装链、图 6 目录树清晰；仅图 3 顶部标签偏紧（P2）。
- 本报告仅评价图稿、文档与证据，不关闭/修改任何 Notion Finding，不涉及产品代码。

---

### 附：`check-links.mjs` 执行结果（本报告落盘后，18:33 执行）

```
node artifacts/skill-studio-next-architecture-v0.6/.review/tools/check-links.mjs artifacts/skill-studio-next-architecture-v0.6
→ index.html: 48 refs, missing: none
→ README.md: 18 refs, missing: none
→ evidence/visual/*/*.visual-check.html: 各 4 refs, missing: none
→ REVIEW-2.md: 0 refs, missing: none
→ absolute-path refs: none / non-ASCII filenames: none
→ RESULT: PASS   [EXIT=0]
```

即 README、index、六图检查页与本报告的全部相对链接均可解析；第一轮 P2-1 的“REVIEW-2.md 链接悬空”已随本报告落盘关闭。

---

## 8. 第二轮整改记录（交付方补记，2026-12-11 18:35）

本节由交付方在完成第二轮整改后追加，不改写复核人原始结论。

| 问题 | 整改结果 | 证据 |
|---|---|---|
| P1-1 REVIEW-2.md 未纳入 MANIFEST / SHA256SUMS | **已修复**：重新运行 `.review/tools/gen-delivery.cjs`，MANIFEST `docs` 现含 `REVIEW-1.md` 与 `REVIEW-2.md`；`SHA256SUMS.txt` 由 29 条增至 **30 条**，全量重算 0 mismatch | `MANIFEST.json`、`SHA256SUMS.txt` |
| P2-1 覆盖矩阵 D-10 / D-11 / D-13 / D-15 图 6 指认偏弱 | **已修复**：`ARCH-D-10` 图 6 与 `ARCH-D-11` 图 6 由 ○ 改为 —；`ARCH-D-13` 图 6 与 `ARCH-D-15` 图 6 由 ● 改为 ○（仅卡片说明） | `03-arch-d-coverage.md` |
| P2-2 图 3 边界标签间距偏紧 | **不修改**：未发生交叠；继续修改会触发图 3 全链路重新生成与证据重跑，收益低于风险。记录为已知可接受状态 | 图 3 PNG / `evidence/visual/03-*` |
| P2-3 evidence 清理时点与声明不一致 | **已修复**：README §7.1 注明中间回执已于 2026-12-11 18:27（Asia/Shanghai）清理 | `README.md` §7.1 |
| P2-4 REVIEW-1 §8 时间笔误 | **已修复**：§8 标题时间改为 2026-12-11 18:21 | `REVIEW-1.md` §8 |

整改后重新校验：`SHA256SUMS.txt` 30/30 条一致；`MANIFEST.json` 六图 24 项 + 6 份文档一致；`check-links.mjs` → RESULT: PASS；六图门禁与真实浏览器证据不变（图稿未再修改，仅文档更新）。

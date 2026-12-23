# REVIEW-1 · SKILL Studio Next v0.6 架构图集 · 第一轮独立复核

> 复核人：reviewer-1（独立复核，未参与图稿生成）
> 复核对象目录：`artifacts/skill-studio-next-architecture-v0.6/`
> 权威基线：`sources/v0.6-architecture-baseline.md`（2026-12-11 已确认 v0.6 设计基线快照）
> 复核快照时间：2026-12-11 18:02（Asia/Shanghai）
> 复核方式：只读；本文件是本次复核唯一写入的文件，未修改任何交付文件、产品代码或 Notion 内容。
> 复核期间交付被并行修改（见 §2 快照说明），本报告以“快照时点磁盘文件”为准。

---

## 1. 复核范围

| 类别 | 文件 |
|---|---|
| 图稿真源（6） | `01-overall-product-architecture.json` … `06-engineering-and-code-organization.json` |
| 生成物（每图 3 份） | `<slug>.html`（Archify 3.2.0）、`<slug>.png`、`<slug>.svg` |
| 交付文档 | `README.md`、`00-design-spec.md`、`03-arch-d-coverage.md`、`index.html`、`MANIFEST.json`、`SHA256SUMS.txt`、`sources/` |
| 证据 | `evidence/`（`RUN-RESULTS.json`、`final/`、`<slug>.deliver/validate/check/browser-check/finalize*.json`、`visual/`、`browser-check/`、`review-1..5/`） |

## 2. 复核快照与并行修改说明（影响结论时点）

复核开始时（约 17:43）交付处于可复核状态（SHA256SUMS 全对、6 图 check 全 PASS）。复核期间根代理并行修订图 4，磁盘文件发生变化：

- 17:50:21–17:50:22：`04-c-vscode-dsh-integration.json` / `.html` 更新（补齐 Chat 双向第二跳 `bridge→chat_ui`「Chat 回复」）。
- 17:55:08–17:55:09：图 4 PNG / SVG 重新导出（尺寸不变 4014×3210）。
- 18:01:03 / 18:01:11：图 1、图 2 重新跑 finalize（重新生成的 HTML 字节与既有 MANIFEST 一致，mtime 变、哈希未变）。
- `MANIFEST.json` / `SHA256SUMS.txt` / `README.md` / `evidence/RUN-RESULTS.json` / `evidence/final/` 尚未随图 4 重生成（截至 18:02）。
- 图 4 新版本已有有效回执：`evidence/review-5/04-c-vscode-dsh-integration.finalize-summary.json`（四类门禁 pass，artifact sha=9764cc3f…）、`…browser-check.json`（provenance=current，sha=9764cc3f…），但未回填到规范证据路径。

因此：**架构语义结论对当前 6 图有效；交付完整性（哈希/证据）结论只对当前字节的“图 1/2/3/5/6 有效、图 4 不自洽”**，详见 P1-1。

## 3. 实际执行的命令（可复现）

在仓库根 `C:\Users\z00587616\Documents\ConnectionAgent\_arch-diagrams-delivery` 执行：

1. 哈希核对（26 条 `SHA256SUMS.txt` 逐条重算）：
   - `Get-FileHash -Algorithm SHA256` 对 `SHA256SUMS.txt` 全部条目重算并与期望值比对 → 22/26 一致；不一致 4 条均为 `04-c-vscode-dsh-integration.{json,html,png,svg}`。
   - `node` 脚本逐项比对 `MANIFEST.json`（json/html/png/svg）与实际文件 → 图 4 四项不一致，图 1/2/3/5/6 全部一致。
2. 严格 provenance 门禁（任务指定命令，6 图各一次）：
   ```
   node "C:/Users/z00587616/.dsh/profiles/desktop/node_modules/@tt-a1i/archify-dsh/skills/archify/bin/archify.mjs" check <slug>.html --require-provenance --json
   ```
   结果（18:00 前重跑，含更新后的图 4）：6 图 `ok=true`、`provenance=current`、`checks 9/9`、`composition.status=pass`、`errors=0`、`warnings=0`；各图 `artifact.sha256` 与当时磁盘 HTML 字节一致。
3. 规范门禁（补充）：
   ```
   node …/archify.mjs validate <architecture|tree> <slug>.json --quality showcase --json
   ```
   结果：6 图 `ok=true`、`composition=pass`、`errors=0`、`warnings=0`、checks 9/9。
4. PNG 尺寸核对：`System.Drawing.Image` 读取实际像素 → 3906×3888 / 4728×2984 / 3924×3450 / 4014×3210 / 2688×3588 / 3006×2686，与 `MANIFEST.json`、`README.md` 完全一致（图 4 新版 PNG 仍为 4014×3210）。
5. 证据交叉核对（node 脚本）：`RUN-RESULTS.json` 各图 `htmlSha` / `deliveryArtifactSha` 与实际 HTML 比对；`evidence/<slug>.deliver/check/browser-check.json`、`evidence/final/<slug>.finalize.json` 的 artifact sha 与实际 HTML 比对；审计 evidence 根目录过期回执。
6. 候选 JSON 结构审计（node 脚本）：节点 id 唯一性、连线 `from/to` 引用有效性、连线 label 完整性、边界 `wraps` 引用有效性、重复连线对、标题/副标题一致性、旧架构词扫描、`index.html` 链接存在性。
7. 图 4 SVG 连线几何审计（node 脚本）：解析导出的 SVG 中 `<path data-edge-id … data-composition-points>`，检查 13 条连线的共线重叠与交叉（结果：无重叠共线段）。
8. `03-arch-d-coverage.md` 指认可追溯性检查：提取文档中反引号标识符与覆盖矩阵 ●/○ 列，与 6 份候选 JSON 的节点/连线 id 比对。
9. 视觉检查（`read_image`）：6 张最终 PNG 全看；浅色截图 3 张（图 1 2048×1320、图 4 2048×1320、图 5 1440×900）；深色截图 1 张（图 3 2048×1320）；并对图 1 边界标签区、图 4 Local Bridge 汇入区做原生分辨率放大裁剪核对。

## 4. 逐项复核结论

| # | 检查项 | 结论 | 证据位置 |
|---|---|---|---|
| 1 | A/B/C 是否独立：A=三个独立 VS Code Extension 且不依赖 DSH/C；B 只有 `ca-mode`、`dsh-theme` 两个独立 Plugin；C 是可独立安装/使用的 VS Code Extension | **PASS** | 图 1 边界 `A · VS Code Extensions`（`pe`/`py`/`theme`）、`B · DSH Cordis Plugins`（`ca_mode`/`dsh_theme`）、`C` tag「独立 VS Code Extension · 可独立安装 / 使用」；图 2 全图无 DSH/C 节点（cards「A 不依赖 DSH，也不依赖 C」）；图 3 仅两个 Plugin 边界 |
| 2 | Extension Pack 仅含 A 侧 Extensions + C；只组合安装、不含 B、不承担运行时逻辑、不直接负责 Plugin 生命周期；图 1/5/6 一致 | **PASS** | 图 1 `pack` 四条 `dashed` 连线分别到 `pe`/`py`/`theme`/`c`，无到 B 的连线；图 1 card「Pack 不是跨生态安装器，也不是 B 的安装入口」；图 5 `s1` tag「只组合安装 · 不包含 B 侧 Plugin」+ ①→②；图 6 `extension_pack` sublabel「完整安装入口 · 只组合 A + C」 |
| 3 | B 侧只有两个独立 Plugin，无 `dsh-studio`/独立 Companion/组合发行 Bundle；`ca-mode` 的 Host Half、Client Half、Studio UI、Source Workbench、Preview·Inspector、Agent Preset、Authoring Skills、Knowledge 齐全（图 3） | **PASS** | 图 3 节点 `host_half`/`client_half`/`studio_ui`/`source_wb`/`preview`/`agent_preset`/`author_skills`/`knowledge` 全在 `ca-mode` 边界内；`dsh_theme` 独立边界；JSON 中无第三 Plugin/Bundle 节点（旧术语仅出现在否定式 card 文案） |
| 4 | C 只管理自己创建的 DSH 实例（ARCH-D-16）；图 1/4/5 外部 DSH 明确“不受管理”且无误导连线；每窗口独立 DSH_HOME/Profile 有表达 | **PASS（附注）** | 图 1 `ext_dsh` 在「外部 DSH（不受 C 管理）」边界内且 0 连线，`instance` tag「C 创建 / 启动 / 管理」+ `c-to-instance`（emphasis）；图 5 `ext_dsh` 同样 0 连线；图 4 无外部 DSH 节点，以 card「C 不得发现、连接、接管、修改或停止…外部实例」表达（符合 design-spec §6 对图 4 内容的限定，但不如“可指认标签”强，见 P2-7 相关说明）。每窗口隔离：图 1 `instance` sublabel「每窗口独立 DSH_HOME / Profile」、图 5 `s3` + 窗口 1/2 边界；图 4 仅在 card 中说明 |
| 5 | 图 4 四类数据流方向：Chat 双向；Workspace 上下文 VS Code→DSH；Theme/Font 偏好 VS Code→DSH；文件打开请求 DSH→VS Code 中央编辑器；逐连线核对 | **PASS** | 逐条核对（04 JSON，18:02 版）：`chat-to-bridge`「Chat 请求」chat_ui→bridge、`bridge-to-chat`「Chat 回复」bridge→chat_ui（第二跳已补齐）；`bridge-to-ca`「Chat 请求」→ca_host、`ca-to-bridge`「Chat 回复」→bridge；`workspace→ws_binding→bridge→dsh_host`（`bridge-to-dsh-context`「Workspace 上下文 → DSH」）；`theme_pref→theme_map→bridge→dsh_host`（`bridge-to-dsh-theme`「Theme / Font 偏好 → DSH」）；`ca_host→editor_bridge`「文件打开请求」→`editor_bridge→editor_api`「打开」。无一条反向/画反；SVG 几何审计无共线重叠、check 报 0 交叉 |
| 6 | 图 5 安装链 1→6 准确、单向：Pack → VS Code 安装 A+C → 创建窗口专属 Profile → 分别安装 ca-mode/dsh-theme → 启动受控实例 → Local Bridge+真实 Chat；Pack 不得安装 B | **PASS** | 图 5 连线 `user→s1→s2→s3→s4→s5→s6` 全部 `fromSide=bottom/toSide=top` 单向，无回边；`s1` tag「不包含 B 侧 Plugin」；`s4`「分别安装 ca-mode 与 dsh-theme」；`s5`「仅管理 C 自己创建的实例（ARCH-D-16）」；窗口 2 独立区域仅 `profile2→instance2`；外部 DSH 无连线 |
| 7 | 图 6 符合 TypeScript Strict / pnpm Workspaces Monorepo 与基线目录边界：`extensions/` 五目录、`dsh/plugins/` 仅 ca-mode(host/client/agent) 与 dsh-theme、`packages/` 克制、无 dsh-studio/companion/bundle | **PASS（P2 附注）** | 图 6 `repo`→`extensions/`（package-explorer、skill-python、theme-vscode、dsh-for-vscode、extension-pack 五个）；`dsh/plugins/` 下仅 `ca-mode/`（host、client、agent）与 `dsh-theme/`；`packages/`「仅真实需要共享的内部代码」；根级 release/scripts/tests；无 dsh-studio/companion/bundle 目录。附注：多出 `tests/integration/`（基线示意树无此目录），见 P2-3 |
| 8 | 六图清晰、统一、无旧架构残留；数字/术语/标题一致；未把“目标能力”写成“已实现” | **PASS（P2 附注）** | 6 图标题 `图 N · …` 与 `index.html`/README 一致，副标题统一为「v0.6 目标架构（2026-12-11 设计基线，非实现快照）」；配色/图例/线型口径一致；无旧架构**节点**；旧术语仅出现在明确否定式 card（“不创建 dsh-studio…/不存在…Bundle”）；未发现“已实现/已支持”表述。附注：图 6 配色与 design-spec §3 表述、emphasis 用法与 §5 表述不完全一致，见 P2-4/P2-5 |
| 9 | README / 00-design-spec / 03-arch-d-coverage 与图稿一致；README 数字（PNG 尺寸、SHA-256 前 12 位、证据路径）与 MANIFEST/实际文件一致；ARCH-D 矩阵可逐项指认 | **FAIL（P1-1、P1-2、P2-1、P2-2、P2-7）** | PNG 尺寸 6/6 与 README/MANIFEST/实际一致；SHA-256 前 12 位 5/6 一致，图 4 为旧值 `ff562007e8d1`（README §7.1）而实际 `9764cc3f2792`；证据路径存在性 OK（`evidence/<slug>.*.json`、`evidence/final/`、`evidence/visual/` 均在）；覆盖矩阵见 P1-2；MANIFEST docs 见 P2-1；文档哈希覆盖范围见 P2-2 |
| 10 | 证据真实性：`RUN-RESULTS.json` 与各回执；指定 check 命令；MANIFEST/SHA256SUMS 与实际字节 | **FAIL（当前快照，P1-1、P1-3）** | 6 图 `check --require-provenance --json` 均 PASS、provenance=current；`evidence/final/*.finalize.json` 6 图 gates 全 pass 且图 1/2/3/5/6 的 artifact sha 与当前 HTML 一致；`RUN-RESULTS` 图 1/2/3/5/6 的 `htmlSha==deliveryArtifactSha==实际`；但图 4 的 MANIFEST/SHA256SUMS/RUN-RESULTS/`evidence/04-*.json`/`evidence/final/04*.finalize.json` 全部仍为旧版 `ff5620…`（实际 `9764cc…`），见 P1-1；另有失败/过期中间回执，见 P1-3 |
| 11 | 视觉检查：≥3 张 PNG + 对应浅色截图；文字交叠/截断、箭头方向、空湾、图例 | **PASS（P2-6）** | 已看 6 张最终 PNG + 图 1/4/5 浅色截图 + 图 3 深色截图；箭头方向正确、无文字截断、图例完整、无空湾型断裂；发现图 1 边界标签遮挡两条绿色强调线（P2-6）。注意：图 4 的 `evidence/visual/` 截图仍是旧版 HTML 的截图（P1-1） |

## 5. 问题清单

### P0（阻断）
- 无。

### P1（应修）

**P1-1 图 4 更新后，交付校验清单/证据未回填，当前交付自相矛盾**
- 文件/位置：`04-c-vscode-dsh-integration.json/.html/.png/.svg` 与 `MANIFEST.json`、`SHA256SUMS.txt`、`README.md` §7.1、`evidence/RUN-RESULTS.json`、`evidence/04-c-vscode-dsh-integration.{deliver,check,browser-check}.json`、`evidence/final/04-c-vscode-dsh-integration.finalize.json`。
- 问题：图 4 在 17:50（JSON/HTML）与 17:55（PNG/SVG）被更新为 Chat 双向第二跳版本；实际 sha256 为 `json=e6753b09494b…`、`html=9764cc3f2792…`、`png=dd0905c45310…`、`svg=678091932b03…`；而 MANIFEST/SHA256SUMS 仍为 `1eb74689fbfd…`/`ff562007e8d1…`/`315cac3dbde7…`/`a59b6e4f7651…`，README §7.1 仍写 `ff562007e8d1`，RUN-RESULTS 图 4 `htmlSha`/`deliveryArtifactSha` 仍为 `ff5620…`。4/26 条 SHA256SUMS 校验失败；README §7.3 的“逐字节复核”对图 4 失效。新图 4 自身门禁是通的（check PASS、`evidence/review-5` finalize gates pass、browser-check provenance=current、artifact=9764cc3f…）。
- 建议修复：图 4 定稿后按 README §7.1 重跑 finalize（生成 `evidence/final/04…finalize*` 与顶层回执）→ 用 `.review/tools/gen-delivery.cjs` 重新生成 `MANIFEST.json`/`SHA256SUMS.txt`/`README` 中 04 的 12 位哈希与 `evidence/RUN-RESULTS.json`；确认图 4 PNG 尺寸仍为 4014×3210；最后再跑一次全量 SHA256SUMS 与 6 图 `check --require-provenance`。

**P1-2 `03-arch-d-coverage.md` 覆盖矩阵有两处标注无法指认到候选 JSON**
- 文件/位置：`03-arch-d-coverage.md` 覆盖矩阵第 15 行 `ARCH-D-07` 的“图 2”列（`●`）、第 24 行 `ARCH-D-16` 的“图 4”列（`●`）。
- 问题：
  - `ARCH-D-07`（“两个 Plugin 独立安装/升级/启用/卸载”）“图 2”标 `●`，但图 2 只含 A 侧三个 Extension（`02-a-vscode-extensions.json` 无 B 插件节点），且同文档“逐项指认”该行只列图 3/图 5——违背文档自定规则“每个 `●` 都必须在对应候选 JSON 中能找到可指认的节点、边界或连线”。
  - `ARCH-D-16` “图 4”标 `●`，但 `04` JSON 仅以 cards 说明“不得发现/连接/接管外部实例”，没有外部 DSH 的节点、边界或连线；按文档自定图例（●=节点/边界/连线/标签，○=卡片说明）应为 `○`。
- 建议修复：`ARCH-D-07` 图 2 列改 `—`；`ARCH-D-16` 图 4 列改 `○`（或若要求 `●`，在图 4 增加可指认的“外部 DSH（不受 C 管理）”边界/标签并同步 JSON/HTML/PNG/SVG/证据）。

**P1-3 evidence 目录混入过期/失败回执，证据链可被误读**
- 文件/位置：`evidence/04-c-vscode-dsh-integration.finalize.json`（`ok=false`，09:25:56，spec sha `1021ef7f…`）；`evidence/01-…finalize.json`（art `23b20b95…`）、`evidence/03-…finalize.json`（`916ff9e6…`）、`evidence/05-…finalize.json`（`71af2525…`）均非最终 HTML 字节；`evidence/review-1..5/` 中间回执（如 `review-4` art `8e81ad8b…`）与最终版不同。
- 问题：README §7.1 指向 `evidence/final/` 正确，但同名 `evidence/<slug>.finalize.json` 与最终结论矛盾（图 4 甚至 `ok=false`）；`review-1..5/` 未在 README 说明定位，验收者可能误把中间回执当最终证据。
- 建议修复：清理或移出 `evidence/`（例如 `.review/evidence-history/` 并 `.gitignore`）；或在 README §7 明确“仅 `evidence/final/` 与 `evidence/<slug>.deliver|validate|check|browser-check.json`（sha 与当前 HTML 一致）为有效回执；`evidence/review-*` 为历史中间产物”；并重生成/替换 `evidence/<slug>.finalize.json` 为最终版本。

### P2（建议）

- **P2-1** `README.md` §2/§9、`index.html`（约第 145 行）、`MANIFEST.json` 的 `docs` 数组引用 `REVIEW-2.md`（尚不存在）与 `REVIEW-1.md`（本次生成前不存在）；建议第二轮报告生成后再引用，或改为“待生成”表述。
- **P2-2** README §7.3 称 `SHA256SUMS.txt` 与 `MANIFEST.json` 覆盖“JSON / HTML / PNG / SVG / **文档**”的逐字节哈希，实际 SHA256SUMS 只覆盖 `00-design-spec.md` 与 `03-arch-d-coverage.md`；`README.md`、`index.html`、`MANIFEST.json`、`REVIEW-*.md` 未被哈希。建议补齐或修正表述。
- **P2-3** 图 6 增加 `tests/integration/`（node `tests_integration`），基线“建议目录边界”只有 `tests/`，README §3/§6 也未说明；建议删除或标注“示例/待定”。
- **P2-4** `00-design-spec.md` §3 称“图 6 的树形颜色只表达层级深度”，但实际渲染为分支/主题色（截图：`extensions/` 绿、`dsh/` 紫、`tests/` 灰，同层级不同色）；建议改写规范表述或为树图补颜色说明。
- **P2-5** 线型语义三处表述不一致：`00-design-spec.md` §5 把 emphasis 举为“Chat 请求/回复、受控实例的创建与管理”，但图 2 `py-to-pe`「通过公开接口协作」也用绿色强调线；图 1 card「线型图例」称绿色=“跨宿主消息通信”，而 `c-to-instance`「创建/启动/管理受控实例」也是绿色（README §3 图 1 则写“关键交互（Chat 请求 / 回复、受控实例的创建与管理）”）。建议统一为“主路径/关键交互”并列出图 2 用法。
- **P2-6** 图 1 视觉：原生分辨率下 `受控 DSH 实例（DSH 运行宿主 · 由 C 创建 / 启动 / 管理 · 每窗口独立）` 边界标签底衬遮断 `chat-request`/`chat-reply` 两条绿色垂直段（`c-to-instance` 亦穿过标签右端），视觉上类似断线；建议缩短标签、调整该边界标签位置或为两条强调线设置绕行 `via`。（1440×900 截图右下角 Viewer 导航浮层盖住“窗口 2”区域属滚动浮层，不计缺陷。）
- **P2-7** 覆盖矩阵若干 `○` 标注偏宽：`ARCH-D-02` 图 5、`ARCH-D-05` 图 5、`ARCH-D-11` 图 3 在图面只能由安装步骤/sublabel 间接推断，按文档自定“○ 必须能找到卡片条目或相关节点文字”的依据不足；建议降为 `—` 或补充对应卡片条目。
- **P2-8** 图 4 同一语义标签重复出现两次：“Chat 请求”“Chat 回复”各出现于 `chat-to-bridge`/`bridge-to-chat`（C 内部段）与 `bridge-to-ca`/`ca-to-bridge`（跨宿主段）。逻辑正确（分段标注），非阻断；如追求简洁可将 C 内部段改为“转发 / 回传”。
- **P2-9** `.review/probe.html`、`.review/probe-evidence/`、`.review/probe*.json`、`.review/tools/*.cjs` 在 `.gitignore`（仅忽略 `.review/downloads/`）之外，会随提交进入仓库，与 README“非交付主文件”说明不一致；建议把 `.review/` 整体加入 `.gitignore` 或提交前清理。

## 6. NOT_RUN 清单

| 检查 | 状态 | 原因 |
|---|---|---|
| 图 4 更新后的 `browser-check` / `visual-check` 重跑 | NOT_RUN | 只读复核约束下未生成新截图；使用 `evidence/review-5` 的图 4 browser-check 回执（provenance=current）作为替代证据，视觉上改为直接查看 17:55 重新导出的 PNG |
| PNG / SVG 与 HTML 的逐像素/结构等价性验证 | NOT_RUN | 只做了证据链（`*.delivery.json`/finalize/导出脚本记录）与尺寸核对，未做像素级 diff |
| Notion 中 `ARCH-D-01～15` 原始编号表核对 | NOT_RUN | Notion 不可访问（任务明确不需要访问）；覆盖矩阵编号为按基线推导 |
| 目标仓库远端分支 / Draft PR 状态核对 | NOT_RUN | 未执行 `git fetch`；仅确认本地存在 `origin/archive/architecture-diagrams-20261211` 分支引用 |
| `DSH Plugin` 安装/卸载 API 形态、`Package Explorer` 公开接口签名 | NOT_RUN | 基线未定义，图集未虚构（与 README §7.4 一致） |
| 图 6 所示目录/代码是否真实存在 | NOT_RUN | 本任务范围只交付图稿，基线明确“示意，不要求创建” |

## 7. 总体结论

**需整改（无 P0；语义架构已达标，交付完整性/文档一致性有 3 项 P1）。**

- 架构语义层面：A/B/C 独立性与依赖边界、Extension Pack 职责、B 侧两插件与 `ca-mode` 内部结构、ARCH-D-16 受控实例边界、图 4 四类数据流方向（含 Chat 双向两跳）、图 5 六步安装链、图 6 目录边界，均与 `sources/v0.6-architecture-baseline.md` 一致；6 图 Archify 3.2.0 `check --require-provenance` 与 `validate showcase` 全 PASS（9/9、0 error / 0 warning）。
- 交付完整性层面：图 4 在复核期间更新后，`MANIFEST.json` / `SHA256SUMS.txt` / `README §7.1` / `RUN-RESULTS.json` / 证据回执未同步，当前 4/26 条哈希失败；evidence 中存在过期/失败回执；覆盖矩阵有 2 处标注不可指认。以上均为可机械修复项，修复后需重跑全量哈希与 6 图门禁，再由第二轮复核确认。
- 视觉层面：5 张稳定图与图 4 新版 PNG 均无截断/画反/空湾/图例缺失；仅图 1 边界标签遮挡绿色强调线（P2）。

> 本报告仅评价“图稿与证据”，不关闭、不修改 Notion 历史 Finding；不涉及产品代码。

---

## 8. 第一轮整改记录（交付方补记，2026-12-11 18:21）

本节由交付方在完成整改后追加，不改写复核人原始结论。逐项对应第 5 节问题清单：

| 问题 | 整改结果 | 证据 |
|---|---|---|
| P1-1 图 4 更新后清单/证据未回填 | **已修复**：图 4 定稿（Chat 双向第二跳，最终 HTML sha `9764cc3f2792`）后重跑 finalize → deliver → validate → check → browser-check；重新生成 MANIFEST / SHA256SUMS / RUN-RESULTS / index；README §7.1 已回填六图最终 SHA-256 | `evidence/RUN-RESULTS.json`、`MANIFEST.json`、`SHA256SUMS.txt`、README §7.1 |
| P1-2 覆盖矩阵两处无法指认 | **已修复**：`ARCH-D-07` 图 2 由 ● 改为 —；`ARCH-D-16` 图 4 由 ● 改为 ○（图 4 仅有卡片说明）；同时收紧 `ARCH-D-02/05/10/11/12` 的若干 ○ 标注 | `03-arch-d-coverage.md` |
| P1-3 evidence 混入过期/失败回执 | **已修复**：删除所有 `evidence/review-*` 中间回执与根目录旧版 `*.finalize.json`；证据只保留 `evidence/final/`、`evidence/<slug>.*.json`、`evidence/browser-check/`、`evidence/visual/`；README §7.1 增加“证据有效范围”说明 | `evidence/` 目录现状、README §7.1 |
| P2-1 REVIEW-2.md 未生成 | 第二轮整合复核完成后生成，并同步 MANIFEST / SHA256SUMS / index / README | `REVIEW-2.md` |
| P2-2 文档哈希覆盖不足 | **已修复**：`SHA256SUMS.txt` 现覆盖六图 JSON/HTML/PNG/SVG 与全部交付文档（README、设计规范、覆盖矩阵、index、两轮复核报告）；README §7.3 同步修正表述 | `SHA256SUMS.txt`、README §7.3 |
| P2-3 图 6 多出 tests/integration | **已修复**：删除 `tests/integration/` 节点，目录树与基线一致（18 节点） | `06-engineering-and-code-organization.json` |
| P2-4 图 6 树颜色说明不符 | **已修复**：`00-design-spec.md` §3 改为“tree 渲染器按层级 / 分支自动着色，不表达 A/B/C 归属” | `00-design-spec.md` §3 |
| P2-5 emphasis 线型表述不一致 | **已修复**：`00-design-spec.md` §5 与图 1 卡片统一为“主路径 / 关键交互”，并列出图 1/2/3/4 的 emphasis 用法 | `00-design-spec.md` §5、`01-overall-product-architecture.json` card |
| P2-6 图 1 边界标签遮挡绿色强调线 | **已修复**：缩短受控实例边界标签并移除嵌套 B 边界（改为节点 tag「B 侧独立 Plugin」+ 卡片）。导出 SVG 几何核对：chat 线 x=699.9 / 716，受控实例标签自 x=928 起，c-to-instance 竖线 x=916，均无交叠 | `01-overall-product-architecture.svg`（`data-composition-points`）、PNG |
| P2-7 覆盖矩阵 ○ 偏宽 | **已修复**：`ARCH-D-02` 图 5、`ARCH-D-05` 图 5、`ARCH-D-11` 图 3、`ARCH-D-10` 图 3、`ARCH-D-12` 图 3 由 ○ 改为 —；`ARCH-D-07` 图 2 由 ● 改为 — | `03-arch-d-coverage.md` |
| P2-8 Chat 标签重复两段 | **不修改**：分段标注是“UI → Bridge → Host”两跳的语义需要，复核人也判定可接受 | 图 4 |
| P2-9 `.review/` 临时文件入库风险 | **已处理**：删除 probe / patch 临时文件；`.review/tools/` 保留为可复现脚本并在 README §2 明确“非交付主文件”；`.review/downloads/` 由 `.gitignore` 忽略 | `.review/`、README §2 |

整改后重新执行：六图 finalize / deliver / validate / check / browser-check 全部 PASS（provenance=current），六图 PNG/SVG 重新导出，六图 visual-check（真实 Chrome）全部 PASS。图 1 / 图 4 / 图 6 因整改重新生成，最终 SHA-256 见 README §7.1 与 MANIFEST.json。

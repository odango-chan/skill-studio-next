# SKILL Studio Next 总体架构 · PPT 专用 16:9 版

> 基于正式架构基线 `docs/architecture-diagrams-v06-20261211`（commit `3f1e9d443ee09f7d4bd2cf273abace167b93dfa1`）的 **图 1 · 总体产品架构** 重排。
> 本次只调整展示画布与信息层级，不新增组件、不新增架构决策，也不修改原 v0.6 图集。
> 生成日期：2026-12-21 · 分支：`arch-ppt-16x9-20261221` · 中文为主，技术名保留英文。

## 1. 交付结论

- **PPT 画布**：Archify `viewBox` 为 **1232 × 693（16:9）**；SVG 内建尺寸同值，缩放至 **1920 × 1080** 时不改变纵横比。
- **主图 PNG**：**1920 × 1080**；另附 3840 × 2160 版本。主图是完整的 16:9 架构本体，不附带标题栏，优先把可用面积留给节点字号。
- **带标题的一页版 PNG**：**1920 × 1080**（另附 4K）。由 Archify Viewer 的 figure 导出按 16:9 画布补白得到，标题/副标题为“v0.6 基线 · 三职责层独立演进 · VS Code × DSH 双宿主协同 · 受控实例隔离与生命周期管理”。
- **SVG**：由最终 HTML 的 Viewer 导出 `svg-light`，不是手工改写的 SVG。
- **源文件**：`01-overall-product-architecture-ppt.json` 仍是唯一结构来源，HTML 由 Archify `finalize --quality showcase` 生成。
- **验证**：Archify `finalize` 的 `validate / deliver / check / browser-check` 四项全部 PASS，0 diagnostics；另做了实际导出、PNG 尺寸/像素边界检查、Windows OCR、DOM 文本几何检查和独立子代理复核。自动门禁不等于人工目视签收，限制见 [`VISUAL-ACCEPTANCE.md`](VISUAL-ACCEPTANCE.md)。

## 2. 文件清单

| 文件 | 用途 |
|---|---|
| [`01-overall-product-architecture-ppt.json`](01-overall-product-architecture-ppt.json) | Archify 架构源文件；后续编辑从这里改 |
| [`01-overall-product-architecture-ppt.html`](01-overall-product-architecture-ppt.html) | 可交互 HTML 预览（明暗主题、节点聚焦、导出；含标题、副标题与三张精简要点卡） |
| [`01-overall-product-architecture-ppt.svg`](01-overall-product-architecture-ppt.svg) | 16:9 高清矢量架构本体；无标题栏/外框，供 PPT 二次排版或再次导出 |
| [`01-overall-product-architecture-ppt.png`](01-overall-product-architecture-ppt.png) | **1920 × 1080 主图**；全出血 16:9，无标题栏 |
| [`01-overall-product-architecture-ppt-4k.png`](01-overall-product-architecture-ppt-4k.png) | 3840 × 2160 主图 |
| [`01-overall-product-architecture-slide-with-title.png`](01-overall-product-architecture-slide-with-title.png) | 1920 × 1080；带 Archify 标题与副标题的一页版 |
| [`01-overall-product-architecture-slide-with-title-4k.png`](01-overall-product-architecture-slide-with-title-4k.png) | 3840 × 2160 带标题版 |
| [`VISUAL-ACCEPTANCE.md`](VISUAL-ACCEPTANCE.md) | 视觉验收报告、整改记录与独立复核 |
| [`ARCHITECTURE-VERIFICATION.md`](ARCHITECTURE-VERIFICATION.md) | 10 项强制约束的逐项核验 |
| [`previews/`](previews/) | 原图对比、1280×720、960×540 阅读效果预览 |
| [`evidence/`](evidence/) | Archify 回执、视觉检查截图、OCR、HTML 几何检查、源 figure |
| [`tools/`](tools/) | 本交付的导出、栅格化、预览和核验脚本 |

原始 v0.6 基线（未改动）：

- [`../skill-studio-next-architecture-v0.6/01-overall-product-architecture.json`](../skill-studio-next-architecture-v0.6/01-overall-product-architecture.json)
- [`../skill-studio-next-architecture-v0.6/01-overall-product-architecture.svg`](../skill-studio-next-architecture-v0.6/01-overall-product-architecture.svg)
- [`../skill-studio-next-architecture-v0.6/00-design-spec.md`](../skill-studio-next-architecture-v0.6/00-design-spec.md)
- [`../skill-studio-next-architecture-v0.6/03-arch-d-coverage.md`](../skill-studio-next-architecture-v0.6/03-arch-d-coverage.md)

## 3. 与原图的关键差异

| 项 | 原 v0.6 图 1 | 本 PPT 专用版 |
|---|---|---|
| SVG 画布 | 1214 × 968，约 1.25:1 | **1232 × 693，16:9** |
| 主 PNG | 3954 × 3438，约 1.15:1（含 title 与外边距） | **1920 × 1080，16:9** |
| 布局 | A / C / B 与受控实例较偏纵向堆叠 | 顶部安装入口 → 中间 A / C / B → 底部双宿主 + 独立外部 DSH 的横向三层 |
| 说明卡 | 5 张长说明卡 | HTML 只保留 **3 张精简要点卡**；PNG/SVG 不携带卡片，三项要点改写进相关边界/节点标签 |
| 标题 | 独立 HTML 标题 | 主图无标题栏以最大化节点可读性；另提供 16:9 带标题一页版 |
| 节点字号 | 源字号 11 / 9 / 7，连线 8 | 保持 Archify 源字号不缩小；通过横向重排和 16:9 画布提高投影字号 |

架构内容没有改变：A / B / C 仍是三个职责层，Pack 仍只组合 A 侧 Extensions 与 C，B 仍只有 `ca-mode` 与 `dsh-theme` 两个独立 Plugin，普通 Chat 仍走 `DSH Chat UI ↔ Local Bridge ↔ 受控 DSH Web Host`，`ca-mode Host Half` 不在 Chat 主路径上，外部 DSH 仍为独立、无任何连线的边界。

## 4. 布局说明

1. **顶部安装入口**：`SKILL Studio Extension Pack` 用虚线只连接三个 A 侧 Extension 与 C；显式写明“不含 B、不承担运行时”。
2. **中层三个职责层**：A（青蓝）在左、C（琥珀）在中间并占更宽区域、B（翠绿）在右。A/B/C 边界分别写入“独立演进”，C 边界写入“双宿主协同”。
3. **底部运行宿主**：VS Code Host 在左，受控 DSH Web Host 在中右；受控实例节点写明“DSH 原生 Chat / Session / Agent · 每窗口独立 DSH_HOME / Profile · 不经 ca-mode · 已装 ca-mode / dsh-theme”，并用标签说明“C 全生命周期管理 · 原生机制安装 B”。
4. **B 的运行时归属**：B 节点保留在第二层职责区，同时用两条 `运行于` 连线指向受控 DSH Web Host，避免把它们画成孤立组件；C 通过 DSH 原生机制安装 B 的信息写入受控实例节点标签。这与 v0.6 的受控实例归属一致。
5. **外部 DSH**：左下独立区域，0 条连线，标签明确 `C 不发现 / 不连接 / 不接管 / 不修改 / 不停止`。
6. **线型**：虚线 = 组合安装；实线 = 运行于/结构归属；绿色强调线 = 受控实例创建/管理与普通 Chat 请求/回复。
7. **三项核心要点**：A/B/C 边界中的“独立演进”、C 的“双宿主协同”、受控实例的“全生命周期管理”分别承载“三个职责层独立演进”“VS Code 与 DSH 双宿主协同”“受控实例隔离与生命周期管理”。这不是新增架构图元，而是把原卡片结论收敛到相关标签；卡片的完整短句仍在 HTML 中。

## 5. 如何使用

- **直接放进 16:9 PPT、标题由 PPT 母版/标题占位符排版**：使用 `01-overall-product-architecture-ppt.png` 或 SVG。主图已按 1920×1080 输出，无需裁切或拉伸。
- **需要一张图本身自带标题和副标题**：使用 `01-overall-product-architecture-slide-with-title.png`；它同样是 1920×1080。
- **需要在 PPT 内继续编辑文本或节点**：使用 JSON → Archify 重新 `finalize`；不要直接手改 SVG。
- **需要检索、交互查看、切换主题**：打开 HTML。三张精简要点卡在图表下方，正常页面滚动即可看到。
- **汇报投影提醒**：主图在 1920×1080 下最清晰；1280×720 仅作压缩预览，不作为演示签收尺寸；960×540 是缩放压力测试，不建议作为正式投影尺寸。关键约束已尽量放入 11px 节点标题或 9px sublabel，剩余 7px tag 只承载次要补充。

## 6. 复现与验证

工作目录为仓库根目录。Archify CLI 位于会话安装的 `@tt-a1i/archify-dsh` 包；本次使用版本 **3.2.0**（与 v0.6 基线一致，未升级）。

```powershell
node <archify>/bin/archify.mjs finalize architecture artifacts/skill-studio-next-architecture-ppt/01-overall-product-architecture-ppt.json artifacts/skill-studio-next-architecture-ppt/01-overall-product-architecture-ppt.html --quality showcase --json
node artifacts/skill-studio-next-architecture-ppt/tools/export-ppt-figures.mjs
node artifacts/skill-studio-next-architecture-ppt/tools/render-svg-png.mjs
python artifacts/skill-studio-next-architecture-ppt/tools/make-previews.py
node artifacts/skill-studio-next-architecture-ppt/tools/inspect-html.mjs
python artifacts/skill-studio-next-architecture-ppt/tools/check-constraints.py
```

最终结果：

- Archify `finalize --quality showcase`：`validate / deliver / check / browser-check` 全部 PASS，0 diagnostics；最终无 `visualReviewRecommendation`（无未解决交叉/绕行提示）。
- `browser-check` 覆盖 1440×900、1600×1000、1920×1080、2048×1320；无水平溢出、无节点/图例碰撞。
- `visual-check`：4 张明暗截图与 contact sheet，自动检查 PASS。
- 实际 1920×1080 主图：dark/colored 内容像素边界约 `(15, 24) – (1901, 1057)`，无贴边裁切；PNG 与 SVG 比例一致。
- 最终 HTML 的 60 个 SVG 文本节点在 1920×1080 视口下配对比对 **0 处文本重叠**，0 个文本超出 SVG 区域。
- 约束核验：`evidence/final/architecture-constraints-check.json`，13/13 PASS（10 项强制约束 + 受控实例已装 B、C 运行宿主、核心要点保留）。
- OCR 仅作为辅助渲染证据：已对 1920×1080、4K、带标题版和 1280×720 预览运行 Windows OCR；OCR 对部分小号英文有误识别，不能替代人工目视。

## 7. 证据与脚本

- `evidence/review-1`：首次 16:9 候选的 readability 失败回执（viewBox 1280，边缘文字投影 5.81px，已整改）。
- `evidence/final/`：最终候选的 `finalize`、`browser-check`、`visual-check`、OCR、DOM 几何、约束检查和导出 provenance。
- `evidence/final/visual-check/`：最终 HTML 的真实浏览器视觉检查截图与回执。
- `evidence/final/ocr-*.json` / `.txt`：1920×1080、4K、带标题版、1280×720 的 Windows OCR 输出。
- `evidence/final/html-inspect-1920x1080.json`、`render-geometry-check.json`、`image-boundary-check.json`、`export-provenance.json`：最终渲染几何、图片边界和导出绑定证据。
- `evidence/sources/01-overall-product-architecture-ppt-archify-viewer-figure.png`：Archify Viewer 的原始 figure 导出（4008×2613，包含 title 和卡片画布边距；**不是** PPT 主画布，作为带标题版的源图保留）。
- `tools/export-ppt-figures.mjs`：复用 v0.6 的 Viewer 导出路径（`svg-light` + `png`）。
- `tools/render-svg-png.mjs`：把 Archify SVG 栅格化为 1920×1080 / 3840×2160，不是重绘。
- `tools/ocr-image.ps1`：Windows OCR 取证脚本。
- `tools/inspect-html.mjs`：真实浏览器 DOM 几何与卡片可见性检查。
- `tools/check-constraints.py`：对 10 项约束和卡片保留做机械核验。
- `tools/check-render-geometry.py` / `tools/check-image-boundaries.py` / `tools/make-provenance.py`：DOM 文本重叠、PNG 边界和导出绑定取证。

## 8. Git / 交付边界

- 起点：`docs/architecture-diagrams-v06-20261211` @ `3f1e9d443ee09f7d4bd2cf273abace167b93dfa1`。
- 独立分支：`arch-ppt-16x9-20261221`。
- 本交付只新增 `artifacts/skill-studio-next-architecture-ppt/`；不修改 `main`，不修改 v0.6 目录，不合并 PR，不打 Tag，不发布。
- Draft PR 的 base 为该正式架构基线分支；PR 地址与 Head SHA 以 GitHub 当前状态为准（见最终交付报告，避免在提交内容中写入自引用 SHA）。

## 9. 未解决事项 / 限制

1. **无人工目视签收**：本次执行环境没有图像输入通道（模型不具备图片阅读能力）。实际视觉证据来自真实浏览器/Viewer 导出、DOM/SVG 几何、PNG 像素边界、Windows OCR 以及独立子代理复核；不能替代 Owner 的人眼审美签收。第一轮独立复核曾判定 NOT READY（P1-2 关键约束压在 7px tag、P2 的 Chat 路径/边界语义/证据绑定问题），整改后第二轮独立复核结论为 **READY**（无 P0/P1）；仍保留 1920×1080 字号下限、左侧管理线通道偏紧、B 边界抽象三项非阻塞观察，详见 [`VISUAL-ACCEPTANCE.md`](VISUAL-ACCEPTANCE.md)。
2. **未在 PowerPoint 内实际打开**：已按 16:9 / 1920×1080 生成并做尺寸与可读性检查，但未用桌面 PowerPoint 做最终字体回退/缩放验证。
3. **未升级 Archify 到 3.4.0**：当前安装版本 3.2.0 不支持直接导出 PPTX；3.4.0 的新能力未在未获授权的情况下启用。需要 PPTX 时可另行升级或由 PPT 侧用 SVG/PNG 组页。
4. **最小 tag 文字的投影下限**：主图在 1920×1080 下 tag 源字号 7px 按 1.558 倍投影约为 10.9px；1280×720 下约为 7.3px。关键架构约束已移到 11px 节点标题/9px sublabel；剩余 tag 是次要补充。正式投影以 1920×1080 为最低支持尺寸；低于此尺寸需重新创作更大字号的画布，而不是继续缩放本图。
5. **三张要点卡不进入 PNG/SVG**：这是为保留主体面积做的取舍；三项要点已分别进入 A/B/C 边界、C 边界与受控实例标签，并在 HTML 中保留精简卡片。若需要在图像底部完整展示卡片，需要使用 HTML 预览或另行制作带卡片版页面。

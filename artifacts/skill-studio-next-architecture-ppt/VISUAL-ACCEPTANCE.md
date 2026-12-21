# 视觉验收报告

> 对象：`01-overall-product-architecture-ppt.html` / `.svg` / `.png`
> 基线：`docs/architecture-diagrams-v06-20261211` @ `3f1e9d443ee09f7d4bd2cf273abace167b93dfa1`
> 最终候选：spec SHA-256 `248d919acf8c6f51f150cde6458b7ff911795cf421d12aec3570117cb476a7aa`；HTML SHA-256 `fc9165d289bd40e7586b4084f6108d7229c88825e98e5b496a956dc622959531`

## 1. 结论摘要

| 检查层 | 结果 | 证据 |
|---|---|---|
| Archify `finalize --quality showcase` | PASS（validate / deliver / check / browser-check） | `evidence/final/01-overall-product-architecture-ppt.finalize-summary.json` |
| Archify `browser-check` | PASS；1440×900、1600×1000、1920×1080、2048×1320；无水平溢出，`diagnostics=[]` | `evidence/final/01-overall-product-architecture-ppt.browser-check.json` |
| Archify `visual-check` | PASS；4 张明暗截图与 contact sheet；`visualReview: "pending"`（自动截图，不等于人工签收） | `evidence/final/visual-check/` |
| 最终 `finalize` 交叉提示 | 无 `visualReviewRecommendation`（无未解决交叉或绕行提示） | finalize summary |
| 真实 1920×1080 DOM 文本几何 | 60 个 SVG `<text>`；两两重叠 >2px 为 0；超出 SVG 区域为 0 | `evidence/final/render-geometry-check.json` |
| PNG 尺寸/边界 | 主图 1920×1080，4K 3840×2160；均 16:9；内容不贴边 | `evidence/final/image-boundary-check.json` |
| Windows OCR（辅助） | 已对 1920、4K、带标题版、1280 运行；OCR 有误识字，不作为人工视觉签收 | `evidence/final/ocr-*.json` / `.txt` |
| 人工目视签收 | **NOT_RUN**：本环境无图像输入通道 | 见 §7 |

**最终判断**：自动门禁、实际渲染几何和导出文件均通过；最终图已消除上一轮的交叉提示。由于本环境没有图像阅读通道，不能声称完成人工审美签收；独立复核结论见 §6。

## 2. 实际执行内容

1. 用现有 Archify SKILL（3.2.0，与 v0.6 基线一致）执行 `finalize architecture --quality showcase`。
2. 用同一 HTML 的 Archify Viewer 导出 `svg-light` 与 PNG；再用 Chrome 将 SVG 矢量栅格化为 1920×1080、3840×2160。没有手工改 SVG，没有用截图放大代替矢量。
3. 在 Chrome 1920×1080 视口读取最终 HTML 中所有 SVG 文本的 `getBoundingClientRect`，检查文本重叠、文本越界和卡片位置。
4. 用 Chrome 对最终 HTML 做 `visual-check`；用 Archify `browser-check` 覆盖四个桌面视口与明暗主题。
5. 对最终 1920×1080、4K、带标题版和 1280×720 预览运行 Windows OCR（`zh-Hans`），仅作渲染后文本存在性的辅助证据。
6. 用 Pillow 检查最终图片尺寸、比例、非背景像素边界；没有裁到画布边缘。
7. 用 `tools/check-constraints.py` 对 10 项强制约束和 3 个核心要点做源结构核验。
8. 用 `tools/make-provenance.py` 把最终 JSON、HTML、SVG、PNG、4K、带标题版、预览和源 figure 绑定到最终 HTML 的 SHA-256。

## 3. 可读性数据

Archify 源字号：节点标题 11px，sublabel 9px，tag 7px，连线标签 8px，区域标签 9px，图例 10px。排版没有通过改小字体解决空间问题；通过 16:9 重排和把关键约束从 7px tag 移到 9px sublabel / 11px 节点标题来提高可读性。

| 元素 | 1920×1080 主图投影 | 1280×720 预览 | 960×540 压力预览 |
|---|---:|---:|---:|
| 节点标题（11px） | 17.1px | 11.4px | 8.6px |
| sublabel（9px） | 14.0px | 9.4px | 7.0px |
| tag（7px） | 10.9px | 7.3px | 5.5px |
| 连线标签（8px） | 12.5px | 8.3px | 6.2px |
| 区域标签（9px） | 14.0px | 9.4px | 7.0px |

- 1920×1080 为正式投影目标：节点标题约 17px，关键职责/隔离说明约 14px，连线标签约 12.5px；仍然存在的 7px tag 是次要补充（如安装方式、Host Half 提示等），不再承载唯一的关键约束。
- 1280×720 仅作为压缩预览/小尺寸压力检查；最小 7px tag 约 7.3px，不作为演示签收尺寸。
- 960×540 是缩放压力测试，不推荐用于正式投影。
- 带标题版 PNG 保留了 Archify title/subtitle，但其内容区域按 16:9 画布补白后，图中文字比 1920×1080 主图小约 20%；需要最大可读性时使用无标题主图，或把标题放在 PPT 母版/标题占位符。

关键架构约束的位置（降低对 7px tag 的依赖）：

- A/B/C 独立安装/使用：A sublabel 写“独立安装”；B 节点标签为 `ca-mode（独立）` / `dsh-theme（独立）`；C 节点标签为 `DSH for VS Code（C · 独立）`。
- Pack 只装 A+C 且不含 B：`pack` sublabel 写 `A 侧所需 Extensions + C（不含 B）`；四条虚线只指向 `pe` / `py` / `theme` / `c`。
- 每窗口独立 DSH_HOME / Profile、已装两个 B Plugin、Chat 不经 ca-mode：受控实例 9px sublabel 写出。
- Workspace 与 DSH Session 不合并：VS Code Host 9px sublabel 与 7px tag 双重表达。
- 外部 DSH 五项“不”：外部 DSH 节点 9px sublabel 完整写出，边界标签再次说明“不受 C 管理”。
- 普通 Chat 路径：C sublabel 写 `真实 DSH Chat UI ↔ Local Bridge`，请求/回复连线标签分别写 `DSH Chat UI→Bridge→Host` / `Host→Bridge→DSH Chat UI`，端点为 `受控 DSH Web Host`。

## 4. 布局与视觉层级

- 顶部：`SKILL Studio Extension Pack`，只通过四条虚线连接 A 侧三个 Extension 与 C。
- 中层：A 在左、C 在中、B 在右；A/B/C 三个颜色语义保持（A 青蓝、B 翠绿、C 琥珀），边界标题分别写“独立演进”，C 边界写“双宿主协同”。
- 底层：VS Code Host 在左；受控 DSH Web Host 在中右；外部 DSH 独立在左下，0 连线。
- 线型：虚线 = 组合安装；实线 = 运行/结构归属；绿色强调线 = C 对受控实例的管理以及普通 Chat 请求/回复。管理线走 C/宿主左侧专用通道，避免与 Chat 双向线交叉。
- 未增加无意义装饰、额外组件、第三个 Studio/Companion Plugin、组合 Bundle 或 Manager 产品。
- 五张长说明卡没有原样复制；HTML 保留三张精简卡片，三项核心要点同时写进相关边界/节点/连线标签。三张卡片在 1920×1080 页面中位于图表下方，需正常向下滚动查看；它们不属于 PNG/SVG 主图。

## 5. 第一轮视觉验收与整改记录

### 5.1 自动门禁与首轮文件

- `evidence/review-1`：首次候选使用 `viewBox 1280×720`，Archify `composition/desktop-readability` 失败：在 1440 视口下连线文字投影 5.8125px，低于 6px 下限。**整改**：横向压缩到 1232×693（仍为 16:9），保持字号不缩小。
- 后续通过的候选均在 `finalize --quality showcase` 下重新导出与检查。
- `evidence/history/final-r2`：第二轮整改前的一版最终证据（保留，用于追溯）。

### 5.2 独立复核第一轮（2026-12-21）

独立子代理确认：原 v0.6 目录未被修改；品牌/颜色/线型语义基本保持；无虚构组件；但判定 **NOT READY**，主要发现：

| Findings | 问题 | 本轮整改 |
|---|---|---|
| P1-1 | 视觉验收报告缺失，README 引用失效 | 新增本报告；README 与架构核验报告链接到本报告和 `evidence/final/` |
| P1-2 | 关键约束压在 7px tag，1280/960 投影不可读 | 把 A/B/C 独立性、B 已装、DSH_HOME/Profile、Chat 不经 ca-mode、Workspace/Session、外部 DSH 五项“不”移到 11px 节点标签或 9px sublabel；公布 1920 为最低支持投影尺寸，1280 仅作压缩预览 |
| P2-1 | 受控实例边界不再包裹 B Plugin，可能误读为 B 在实例外 | 受控实例 sublabel 明确“已装 ca-mode / dsh-theme”；B→受控实例保留两条“运行于”连线；受控实例 tag 写“原生机制安装 B”；边界标签缩短为“受控实例”，避免与 Chat 标签碰撞 |
| P2-2 | 普通 Chat 的完整路径只在卡片中，箭头标签止于 Bridge | C sublabel 写 `真实 DSH Chat UI ↔ Local Bridge`；两条强调线标签写明 `DSH Chat UI→Bridge→Host` / `Host→Bridge→DSH Chat UI`；不经过 `ca-mode` |
| P2-3 | SVG/PNG 与 HTML 的导出绑定、重叠/越界检查未落盘 | 新增 `export-provenance.json`、`render-geometry-check.json`、`image-boundary-check.json`；最终 HTML/PNG/SVG 均有 SHA-256 与尺寸记录 |
| P3-1 | C 运行于 VS Code Host 的关系被弱化 | C 节点 tag 恢复 `运行于 VS Code Host · 受控实例管理` |
| P3-2 | 无标题主图没有 v0.6 状态标记 | README 明确：主图用于配合 PPT 标题使用，标题应包含“v0.6 基线”；带标题版保留“v0.6 基线”副标题 |

### 5.3 后续实际整改轮次

- **路由交叉整改**：管理线原先在 x=860 附近折返，与两条 Chat 强调线交叉。已将 `manage-instance` 改为 C 左侧 → 左侧专用通道 → 宿主左侧，`via = [[528,220],[528,440]]`；最终 `finalize` 不再产生交叉提示。
- **标签碰撞整改**：管理标签下移，不再压 C 边界；受控实例边界标签缩短为“受控实例”，给 Chat 回复标签留出水平间距；最终 DOM 文本重叠为 0。
- **图例空间整改**：外部 DSH 节点下移后曾导致图例 band 不足；已回调到 y=535，图例恢复可用空间。
- **真相控制**：上述轮次均在最终候选上重跑 `finalize`、导出、栅格化、`visual-check`、DOM 几何、图片边界、OCR 与 provenance；没有把旧回执当作新文件证据。

## 6. 独立复核

- 第一轮：独立子代理（非作者）于 2026-12-21 复核，结论 NOT READY；发现见 §5.2 与 `evidence/review-1`…`review-8` 历史。作者已按发现整改。
- 第二轮：同一独立子代理于 2026-12-21 重新复核，结论 **READY**；报告时点候选 JSON SHA-256 为 `248d919a…`，HTML 为 `fc9165d2…`，与最终回执一致。无 P0/P1；P1-1、P1-2、P2-1、P2-2、P2-3、P3-1、P3-2 均关闭（**P1-2 按 1920×1080 为最低正式投影尺寸的口径关闭**）。
- 第二轮仍保留的观察项（非阻塞）：
  - P2：1920×1080 是当前字号方案的最低支持尺寸；源字号没有放大，1280/960 已明确降级为预览/压力测试，正式投影前仍需人工目视确认。
  - P2：管理线 `manage-instance` 的左侧专用通道在 SVG 坐标中距 A/C 边界各约 4px（1920 下约 6.2px）；独立复核确认 **0 条中心线交叉**，但建议人工签收时特别确认该通道观感。
  - P3：受控实例边界仍只包裹 host，B 两个 Plugin 仍位于顶部 B 职责层；归属通过“已装 ca-mode / dsh-theme”、B→host 运行线和“原生机制安装 B”标签表达，属于横向职责层布局的抽象取舍。
- **该复核不是人工目视签收**：环境无图像输入通道，独立子代理同样只能依据真实渲染截图/OCR/DOM 几何与实际图片元数据判断。无 P0/P1 不等于 Owner 已签收。

## 7. 未执行 / 限制

1. **人工目视签收 NOT_RUN**：当前模型没有图片输入通道；虽然实际导出、真实浏览器渲染、DOM 几何、Windows OCR、PNG 像素边界和独立子代理复核均已执行，但不能替代 Owner 的人眼审美签收。
2. **PowerPoint 实际播放 NOT_RUN**：未在桌面 PowerPoint 中验证字体回退、标题版缩放和投影效果。
3. **Archify 3.4.0 未升级**：当前安装 3.2.0；3.4.0 的 `.pptx` 导出能力未启用，本交付未提供 PPTX。需要 PPTX 时由 Owner 授权升级或由 PPT 侧用 SVG/PNG 组页。
4. **OCR 有误识别**：Windows OCR 对 7–9px 小号英文识别不完全；OCR 只作为文本确实渲染出来的辅助证据，不替代 SVG/DOM 文本或人工签收。
5. **HTML 卡片不在首屏**：三张卡片在 1920×1080 视口下位于图表下方（仅约 28px 露头，完整高度约 199px），需要滚动；这是 HTML 预览结构，不是 PNG/SVG 的缺陷。
6. **1280×720 不是演示签收尺寸**：主图支持 1920×1080；如果实际场景只能到 1280×720，应重新设计更大字号的画布，而不是继续缩小本图。

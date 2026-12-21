# 架构约束核验

> 被核验对象：`01-overall-product-architecture-ppt.json`
> 基线：`docs/architecture-diagrams-v06-20261211` @ `3f1e9d443ee09f7d4bd2cf273abace167b93dfa1`
> 自动核验结果：`evidence/final/architecture-constraints-check.json`（13/13 PASS）

## 1. 核验口径

本文件核验用户任务第五节的 **10 项强制约束**，并核验“三个核心架构特点”没有因卡片精简而丢失。

核验分三层：

1. **源结构**：检查 Archify JSON 的节点、边界、连线、标签、卡片。脚本对 10 项约束和三项核心特点做机械断言。
2. **渲染后**：检查 Archify Viewer 导出的 SVG、最终 HTML 的真实 DOM 文本几何、`finalize` 的 `browser-check` 回执，以及实际 PNG 的尺寸与像素边界。
3. **文本识别辅助**：对最终 1920×1080、4K 与带标题版 PNG 运行 Windows OCR，确认标题/关键节点文字已实际进入渲染结果；OCR 有误识，不作为语义唯一依据，也不作为人工签收。

## 2. 十项强制约束

| # | 约束 | 结论 | 图中表达（可指认） |
|---|---|---|---|
| 1 | A、B、C 是三个职责层 | PASS | 三个区域边界：`A · VS Code Extensions（独立演进）`、`C · DSH for VS Code（双宿主协同 · 独立演进）`、`B · DSH Cordis Plugins（仅两个独立 Plugin · 独立演进）` |
| 2 | A、B、C 均保留独立安装与使用能力 | PASS | A 节点 sublabel 含 `独立安装`（如 `只读浏览 · 独立安装`），B 节点标签为 `ca-mode（独立）` / `dsh-theme（独立）`，C 节点标签为 `DSH for VS Code（C · 独立）`，三个边界均含“独立演进” |
| 3 | Extension Pack 只组合安装 A 侧 Extensions 与 C | PASS | `pack` 的四条虚线只指向 `pe`、`py`、`theme`、`c`，标签均为 `组合安装`；`pack` sublabel 写 `A 侧所需 Extensions + C（不含 B）`，tag 写“只组合安装 · 不承担运行时”；没有 Pack→B 连线 |
| 4 | C 创建、启动和管理自己创建的受控 DSH 实例 | PASS | 绿色强调线 `manage-instance`（`c → host`），标签 `创建 / 启动 / 管理受控实例`；受控实例节点 tag 写“C 全生命周期管理” |
| 5 | 每个 VS Code 窗口使用独立 DSH_HOME / Profile | PASS | 受控实例节点 sublabel：`DSH 原生 Chat / Session / Agent · 每窗口独立 DSH_HOME / Profile · 不经 ca-mode · 已装 ca-mode / dsh-theme` |
| 6 | B 侧只有 `ca-mode` 与 `dsh-theme` 两个独立 Plugin | PASS | B 边界内只有 `ca_mode`、`dsh_theme` 两个节点；边界标签写“仅两个独立 Plugin”；全图没有第三个 Studio / Companion Plugin，也没有组合发行 Bundle |
| 7 | 普通 Chat 主路径为 `DSH Chat UI ↔ Local Bridge ↔ 受控 DSH Web Host` | PASS | C 节点 sublabel `真实 DSH Chat UI ↔ Local Bridge`；两条绿色强调线的标签分别为 `Chat 请求：DSH Chat UI→Bridge→Host` 与 `Chat 回复：Host→Bridge→DSH Chat UI`；端点为受控 DSH Web Host |
| 8 | 普通 Chat 和 Agent 执行由 DSH 原生提供，不应经过 ca-mode Host Half | PASS | 受控实例 sublabel 含 `DSH 原生 Chat` 与 `不经 ca-mode`；`ca_mode` 只接收来自受控实例的“运行于”连线，没有任何 Chat 连线指向或经过 `ca_mode` |
| 9 | VS Code Workspace 与 DSH Session 不合并 | PASS | VS Code Host sublabel：`... Workspace（不并入 DSH Session）`；tag：`Workspace 独立 · 不与 DSH Session 合并`；Workspace 与 Session 分属两个宿主，无合并节点或连线 |
| 10 | 外部 DSH 实例不被 C 发现、连接、接管、修改或停止 | PASS | `ext_dsh` 节点没有任何连线；独立边界写“外部 DSH（不受 C 管理）”；节点 sublabel 完整写出五项“不”，tag 列示例实例 |

## 3. 三个核心架构特点

原图五张长说明卡没有原样搬入。保留的三个核心特点同时存在于 HTML 卡片和图中相关标签：

| 核心特点 | HTML 卡片 | 图中标签/结构 |
|---|---|---|
| 三个职责层独立演进 | 卡片 1 | 三个 A/B/C 边界分别写“独立演进”；A/B/C 的独立安装/使用标签 |
| VS Code 与 DSH 双宿主协同 | 卡片 2 | C 边界写“双宿主协同”；C sublabel 写 `真实 DSH Chat UI ↔ Local Bridge`；VS Code Host 与受控 DSH 实例分列两个宿主 |
| 受控实例隔离与生命周期管理 | 卡片 3 | 受控实例 tag 写“C 全生命周期管理”，sublabel 写“每窗口独立 DSH_HOME / Profile”“已装 ca-mode / dsh-theme”；C→实例管理强调线；外部 DSH 独立边界、0 连线 |

HTML 只保留三张卡片，其他原卡片说明已转化为节点/标签中的一句话；没有因此删掉约束 1–10 中的任何一项。

## 4. 未新增 / 未删除的架构内容

本版节点仍来自 v0.6 图 1：

- A：`pe` / `py` / `theme`
- C：`c`
- B：`ca_mode` / `dsh_theme`
- 运行宿主：`vs_host` / `host`
- 外部：`ext_dsh`
- 安装入口：`pack`

本版没有新增 `dsh-studio`、Companion Plugin、第三个 Studio Plugin、Studio Bundle、Manager 产品、独立跨宿主契约 Package 或新组件。

连线语义与来源：

- Pack→A/C：来自 v0.6 的四条组合安装虚线。
- `py → pe`：来自 v0.6 的公开扩展接口关系。
- A→VS Code Host：来自 v0.6 的运行于关系。
- C→受控实例：来自 v0.6 的受控实例创建/管理强调线。
- C↔受控实例的 Chat 请求/回复：来自 v0.6 的普通 Chat 双向关系；C 节点 sublabel 把 C 内部的 `真实 DSH Chat UI ↔ Local Bridge` 明确写出，两条连线标签把请求/回复路径延伸到 Host。
- B→受控实例“运行于”：v0.6 以“受控 DSH 实例”边界包含两个 Plugin 表达其运行时归属；本版为满足横向 B 职责层布局，把同一归属关系显式化为两条运行于连线，并在受控实例 sublabel 写“已装 ca-mode / dsh-theme”、tag 写“原生机制安装 B”。受控实例边界标签本次缩短为“受控实例”（节点标签仍是“受控 DSH Web Host”）；该调整不改变实例归属。
- 外部 DSH 保持 0 连线，不新增“不受管理”的连接线。

## 5. 自动核验结果

`evidence/final/architecture-constraints-check.json`：

```text
passed: 13
total:  13
```

其中 AC-01…AC-10 对应十项约束，AC-11 核验受控实例显式声明已装两个 B 侧 Plugin，AC-12 核验 C 的运行宿主归属，VIS-01 对应三张卡片与三项核心特点的保留。

## 6. 未验证 / 人力签收

- 本任务未修改任何架构决策；没有发现需要 Owner 重新裁决的架构冲突。
- 未重新运行原 v0.6 六张图的完整 ARCH-D-01…16 覆盖矩阵；本交付只重排图 1，原图集的正式矩阵仍以 `../skill-studio-next-architecture-v0.6/03-arch-d-coverage.md` 为准。
- 未由人类架构负责人逐项签字；本文件是机器可复核的约束核验与独立子代理复核（第二轮结论 READY，无 P0/P1），不替代 Owner 的架构签收。
- 未在 PowerPoint 中实际播放；见视觉验收报告的限制清单。

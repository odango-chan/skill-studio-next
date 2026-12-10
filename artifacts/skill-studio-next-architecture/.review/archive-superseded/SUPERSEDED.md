# 已归档 · Superseded 证据（非当前交付证据）

> 状态：**SUPERSEDED（已作废）**
> 归档时间：2026-12-10
> 原因：2026-12-10 的 D01–D05 定向整改重新生成了六张 HTML；随后的 T01–T03 定点修订又重新生成了图 1 / 图 4 / 图 5。因此下列旧回执对应的 artifact SHA-256 与最终 HTML 不一致。
> 使用方式：仅作为历史依据保留；**不得**用其中任何 PASS 回执证明当前交付物通过验证。

## 当前有效证据在哪里

- 最新 validate / deliver / check / browser-check 证据：`../../evidence/`（每图 4 类回执）。
- 每张图根目录的 `<slug>.delivery.json` 是与最终 HTML 匹配的 Archify deliver 回执（`provenance = current`）。
- 逐项核对与复现命令见 `../../REMEDIATION-REPORT.md`。

## 归档清单

| 归档项 | 内容 | 旧轮次说明 |
|---|---|---|
| `fig1/` | 图 1 第一轮视觉检查与回执 | 首版；早于 D01/D02 整改 |
| `fig1-r2/` | 图 1 第二轮检查与回执 | 早于 D01/D02 整改 |
| `fig1-r3/` | 图 1 第三轮回执 | 对应旧图 1 HTML |
| `fig2/`、`fig2-r2/`、`fig2-r3/` | 图 2 历史回执 | 对应旧图 2 HTML；当前图 2 内容未变但回执已重新生成 |
| `fig3/`、`fig3-r2/`、`fig3-r3/` | 图 3 历史回执 | 对应旧图 3 HTML；当前图 3 内容未变但回执已重新生成 |
| `fig4/` 至 `fig4-r5/` | 图 4 历史回执 | 早于 D03 整改（旧图把 Companion 部署混在 Process Manager 里） |
| `fig5/`、`fig5-r2/`、`fig5-r3/` | 图 5 历史回执 | 早于 D04/D05 整改（旧图未补齐 DSH Theme 发行关系与 Companion 物理边界标注） |
| `fig6/`、`fig6-r2/`、`fig6-r3/` | 图 6 历史回执 | 早于 D05 整改（旧树含 `dsh/plugins/dsh-companion/`） |
| `fig1-r4/` | 图 1 第四轮（validate / check / browser-check / finalize / finalize-summary） | 早于 T01/T02 定点修订（旧节点类型为 `security` / `messagebus`，旧箭头标签「A 发行单元（VSIX）」） |
| `fig4-r6/` | 图 4 第六轮（validate / check / browser-check / finalize / finalize-summary） | 早于 T01 定点修订（旧节点类型为 `messagebus`） |
| `fig5-r4/` | 图 5 第四轮（validate / check / browser-check / finalize / finalize-summary） | 早于 T01 定点修订（旧节点类型为 `security` / `messagebus`） |
| `root-old/` | 早期放在交付根目录的图 1 回执 | 与当前 HTML 不匹配，已移出根目录 |
| `tools-superseded/` | 旧导出脚本、旧链接检查脚本、旧布局调试文件 | 旧脚本输出中文文件名（D06 的失效原因），已被 `.review/tools/export-figures.mjs` 取代 |

## 备注

- 旧 `.crdownload` 未完成下载文件已删除，不属于历史依据。
- `downloads/`、`downloads-debug/` 临时下载目录已删除。
- `index-overview*.png` 旧总览页截图已删除（不是架构依据；当前总览页以 `index.html` 为准）。

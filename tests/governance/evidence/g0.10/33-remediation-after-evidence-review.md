# G0.10 独立证据复核后的整改记录

- 触发：Codex CLI 证据复核（`40-evidence-review-round1-codex.md`）状态 **REJECT**。
- 整改者：执行者（lead，DSH 根代理）；计划作者未参与本次整改。
- 基线：执行提交 `40508c017389b1bf3b6e5458a5c956702a90a088` + 本整改提交。

## 逐条处理

| Finding | 严重度 | 处理 | 证据 |
| --- | --- | --- | --- |
| G010-F01 退出码 2 例子错误（manifest 不可解析实际是 BIL-000 违规 → exit 1） | P1 | 中英目录 §2 删除“清单不可解析”，改为只列参数错误、root 非目录、检查抛异常、返回非法报告、内部异常；BIL-000 明示为违规（exit 1） | `check-bilingual.mjs:272–286`；整改后 check-bilingual exit 0 |
| G010-F02 触发条件/警告描述不完整 | P1 | 中英目录逐条补齐：ACT-020 读取失败；SKL-001 skills 目录缺失 warning；SKL-002 必填字段为空；SKL-006 pair 不在同一目录；SKL-015 中英各自声明；BIL-003 任一文件无 Section ID；BIL-020/021 登记为 zh/en 路径 | 见 §3/§4/§5 对应行 |
| G010-F03 执行记录未保存完整测试汇总 | P2 | 新增 `32-execution-tests-full.log`（完整 `node --test` 输出 + 退出码），其中 `tests 52 / pass 52 / fail 0` | 本目录文件 |
| G010-F04 “工作流结论始终为 success” 表述过强 | P2 | 中英 §6 改为：检查/测试步骤失败时工作流仍 success（continue-on-error + 末步 exit 0）；其他步骤自身失败时工作流仍可能失败；未配置 required checks、未改分支保护 | `check-catalog.md` §6 |

## 复核状态

- 整改后本地：`check-agent-entry` exit 0、`check-skill-structure` exit 0、`check-bilingual` exit 0、`node --test` exit 0（52/52）。
- 待第二轮非作者证据复核确认本记录；复核前不宣称 PASS。

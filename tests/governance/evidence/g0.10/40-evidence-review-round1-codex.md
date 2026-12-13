**最终状态：REJECT。** 检查目录存在会误导维护者的退出码和触发条件描述，未满足 R5 的 A1b/A1c；执行记录也未保存足以证明 52 项全部通过的测试计数。本次没有发现需要披露的 P0。`approval: none`；本结论不是 APPROVE、合并或发布许可。

**Findings**

- **G010-F01 / P1 / [check-catalog.md](/Users/xiaotuanzi/ConnectionAgent/skill-studio-next/docs/governance/check-catalog.md:23)**：目录把“清单不可解析”列为退出码 2 的例子；[check-bilingual.mjs](/Users/xiaotuanzi/ConnectionAgent/skill-studio-next/scripts/governance/check-bilingual.mjs:284) 将其转为 BIL-000 violation，`runCli` 因而返回 **1**。中英文均有此错误。**接受条件：**两语言明确区分 BIL-000 违规与真正的用法、IO 或内部异常，并对照实现复核。
- **G010-F02 / P1 / [check-catalog.md](/Users/xiaotuanzi/ConnectionAgent/skill-studio-next/docs/governance/check-catalog.md:92)**：BIL-003 目录只写两语言 ID 序列不一致；源码还在**任一文件没有 Section ID** 时报告 BIL-003，即使两边均为空。另有 ACT-020、SKL-001、002、006 等触发或警告遗漏，见下表。**接受条件：**修订两语言目录，逐码覆盖实际触发条件和警告，重新完成独立 A1b 核对。
- **G010-F03 / P2 / [32-execution-final.txt](/Users/xiaotuanzi/ConnectionAgent/skill-studio-next/tests/governance/evidence/g0.10/32-execution-final.txt:46)**：执行记录仅保留测试的 skipped、todo、duration 和 exit 0，未保存 `tests 52 / pass 52 / fail 0`；无法仅凭该记录核实 A12 的通过数。本次独立运行因沙箱限制为 51/52。**接受条件：**在允许测试创建临时目录的宿主重新运行，保存完整汇总、命令、退出码和对应 HEAD。
- **G010-F04 / P2 / [check-catalog.md](/Users/xiaotuanzi/ConnectionAgent/skill-studio-next/docs/governance/check-catalog.md:111)**：“工作流结论始终为 success”超过了步骤 `continue-on-error` 和末步 `exit 0` 能证明的范围；例如工作流在其他步骤失败时不能据此保证成功。**接受条件：**按实际工作流限定表述，并独立核实 required checks 与分支保护的当前配置。

**基线与证据复核**

- 已读取要求的 AGENTS、baseline inventory、R5 计划、brief 和 `30/31/32` 执行证据。当前分支为 `feat/stage0-governance-pilot`，`git rev-parse HEAD` 为指定 `40508c017389b1bf3b6e5458a5c956702a90a088`。
- CP-0：`git show 30a94ad:.../15-plan-freeze.md` exit 0；R5 字段为冻结提交 `54b7d8abd4db34531a7b116b549d96bd8203b0f8`、计划哈希 `161ee967b87354fb8a0e95acd39d6f40381a97a34e0fc047dc4c82e1f3ce3e3f`。两条 `git merge-base --is-ancestor` 分别针对 `54b7d8a`、`1ab6756`，均 exit 0；`git show 30a94ad:.../10-task-map.md | shasum -a 256` 得到同一哈希。
- CP-1：基线 manifest 的 `grep -c '  - doc_id:'` 为 **10**，当前为 **11**；记录显示当时 BIL-020、exit 1。最终树已登记该文件，当前检查 exit 0，因此直接在最终树运行无法重现登记前的工作树中间态；历史记录支持该事件，但不是现场重演。
- 最终命令：`node scripts/governance/check-agent-entry.mjs`、`node scripts/governance/check-skill-structure.mjs`、`node scripts/governance/check-bilingual.mjs` 均 exit **0**、0 violations；`node --test tests/governance/*.test.mjs` exit **1**，**52 tests、51 pass、1 fail**：只读沙箱拒绝测试的 `mkdtemp`，报 `EPERM`。
- A13：`git status --porcelain -uall` exit 0、无输出；`shasum -a 256` exit 0，抽查 `host/` 两个、`negative/` 一个、`v1-v2/` 一个，共四个文件，均与 post 记录一致。`git show --stat 40508c0` exit 0：23 个文件均为三个计划交付路径或 `tests/governance/evidence/`；其中包括原先未跟踪的既有证据文件。

**A1c 退出码实现**：三脚本入口分别为 `check-agent-entry.mjs:247`、`check-skill-structure.mjs:273`、`check-bilingual.mjs:384`，均调用 `runCli`。`lib.mjs:451–452,482`：help 或无 violation 返回 0；`:482`：有 violation 返回 1；`:447–448,460–461,468–469,478–479`：参数、root、运行异常或非法报告返回 2。目录的通用三值定义基本对应，但 F01 的 manifest 例子错误，故 A1c **FAIL**。

**双语复核**：结构层 `check-bilingual` exit 0；其输出明确表示只检查结构。人工逐节对照 SEC-001–008：两语言的数字、退出码文字、report-only、链接及结构 PASS 不等于语义 PASS 的约束基本一致；未发现英文弱化中文强制语气，但两语言**共同存在** F01、F02、F04，语义等价不等于内容正确。目录未使用 `NOT_RUN`，不能据此推断其规则被检查或弱化。

**Unverified**：本次环境未能完成 52/52；未核验当前 GitHub CI 运行、required checks 或分支保护。CP-1 依赖当时记录，非本次重演。独立性依据为用户指定的 Codex CLI 复核角色，非 `drill-planner`、非 lead/DSH 执行者；未独立核验外部身份或利益关系。未修改文件、提交或产生远端写入。仓库 `code-review` 是**非生产级骨架**，其输出不是验收证据或独立评审 PASS 依据；上述结论基于本次额外指定的证据检查。

**逐码表**（源码位置前缀：A=`check-agent-entry.mjs`，S=`check-skill-structure.mjs`，B=`check-bilingual.mjs`；“部分”表示目录遗漏实际分支）

| code | 源码位置 | catalog 准确？ | 结论 |
|---|---|---|---|
| ACT-001 | A:131–144 | 是 | PASS |
| ACT-002 | A:147 | 是 | PASS |
| ACT-003 | A:47,150 | 是 | PASS |
| ACT-004 | A:48,150 | 是 | PASS |
| ACT-005 | A:49,150 | 是 | PASS |
| ACT-006 | A:50,150 | 是 | PASS |
| ACT-007 | A:51,150 | 是 | PASS |
| ACT-008 | A:52,150 | 是 | PASS |
| ACT-009 | A:53,150 | 是 | PASS |
| ACT-010 | A:160 | 是 | PASS |
| ACT-011 | A:163–182 | 是 | PASS |
| ACT-012 | A:189–206 | 是 | PASS |
| ACT-020 | A:209–220 | 部分 | FAIL：遗漏扫描文件读取失败 |
| ACT-030 | A:224–230 | 是 | PASS |
| SKL-001 | S:184–204 | 部分 | FAIL：遗漏 skills 目录缺失 warning |
| SKL-002 | S:122–131 | 部分 | FAIL：遗漏 name/maturity 为空 |
| SKL-003 | S:135 | 是 | PASS |
| SKL-004 | S:139 | 是 | PASS |
| SKL-005 | S:145–147 | 是 | PASS |
| SKL-006 | S:151–163 | 部分 | FAIL：遗漏 pair 不在同一目录 |
| SKL-010 | S:74 | 是 | PASS |
| SKL-011 | S:82–98 | 是 | PASS |
| SKL-012 | S:243–255 | 是 | PASS |
| SKL-013 | S:225–229 | 是 | PASS |
| SKL-014 | S:225–229 | 是 | PASS |
| SKL-015 | S:233–238 | 部分 | FAIL：应明确中文和英文各自必需的声明 |
| SKL-016 | S:113；lib:194–208 | 是 | PASS |
| BIL-000 | B:272–286 | 是 | PASS；其退出码见 F01 |
| BIL-001 | B:174–202 | 是 | PASS |
| BIL-002 | B:308–325 | 是 | PASS |
| BIL-003 | B:221–223,331–342 | 部分 | FAIL：遗漏无任何 ID |
| BIL-004 | B:225–232 | 是 | PASS |
| BIL-005 | B:234–241 | 是 | PASS |
| BIL-010 | B:245–251；lib:194–208 | 是 | PASS；源码旧注释与实际提取器不一致 |
| BIL-011 | B:254–256 | 是 | PASS |
| BIL-020 | B:347–354 | 部分 | FAIL：须登记为 zh 路径 |
| BIL-021 | B:358–368 | 部分 | FAIL：须分别登记为 zh/en 路径 |
| BIL-022 | B:303–305 | 是 | PASS |
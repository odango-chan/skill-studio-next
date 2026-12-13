**状态：CHANGES_REQUIRED。** 第四轮发现 3 项开放 P1，分别影响冻结计划的执行基线、退出码文档的正确性，以及在途文件保留证据的完整性。P0、P2、P3 开放项均为 0。

| ID | 严重度 / 状态 | 位置 | 证据与影响 | 接受条件 |
| --- | --- | --- | --- | --- |
| R4-001 | P1 / open | [Task Map §2、A7、CP-0](/Users/xiaotuanzi/ConnectionAgent/skill-studio-next/tests/governance/evidence/g0.10/10-task-map.md:18) | 计划声称校验 `d07ea88` 为祖先即可证明包含本轮冻结计划，但 `d07ea88` 是 R2 冻结提交，R3 冻结提交是其后代 `afc371d`。执行者若从 `d07ea88` 开始，两项计划内祖先校验仍可通过，却未包含本次受评计划。 | 要求执行基线包含 `afc371d68e1a3b32c008bd65d96f8a401be60e0a`，或以等效方式核验执行基线上计划内容的 R3 哈希；统一 CP-0、A7 和回滚约束。 |
| R4-002 | P1 / open | [Task Map A1c、A2](/Users/xiaotuanzi/ConnectionAgent/skill-studio-next/tests/governance/evidence/g0.10/10-task-map.md:29) | A1c 正确要求核对错误路径返回 2，A2 却要求写“非 0=违规”。[共享 CLI 实现](/Users/xiaotuanzi/ConnectionAgent/skill-studio-next/scripts/governance/lib.mjs:438)区分 1＝检查违规、2＝参数或运行错误；按 A2 交付会误述实际语义，也与 A1c 冲突。 | 将验收表述改为 0、1、2 的实际含义，并要求中英文及独立语义表一致。 |
| R4-003 | P1 / open | [Task Map A13](/Users/xiaotuanzi/ConnectionAgent/skill-studio-next/tests/governance/evidence/g0.10/10-task-map.md:71) | 清单使用 `git diff --name-only`，遗漏**仅暂存**的已有修改；摘要循环也未要求逐文件哈希成功，删除文件或读取失败时不能可靠证明内容完整。因而尚不能覆盖“既有未跟踪/已修改文件”的全部承诺。 | 同时枚举暂存与未暂存改动及未跟踪文件；明确处理删除、重命名和不可读取路径，并检查每项采集退出码，使前后清单及摘要可复核。 |

第三轮问题逐项核实：

- **R3-001：部分解决。** 已统一使用执行前捕获的 SHA 作为 manifest 和回滚锚点，但未验证包含 R3 冻结提交，见 R4-001。
- **R3-002：部分解决。** A1c 已要求非作者、非执行者逐脚本记录入口、退出路径、源码位置和结论，A6 要求独立复核及分报；但 A2 仍与实际退出码语义冲突，见 R4-002。
- **R3-003：部分解决。** 已增加前后清单、SHA-256 和禁止清理条款；清单与错误处理仍有遗漏，见 R4-003。
- **R3-004：已解决。** 基线和最终 manifest 的计数命令均显式提供输入，并指定预期计数及退出码。

独立检查结果：

- 父 Goal 归纳为双语交付与登记、实际检查码及语义、最终检查与测试、范围保全四组：分别映射到 T-001/002/003、T-001/002、T-004、T-001/002/003/004；反向四任务均有目标归属，无孤儿或未映射目标。覆盖存在，但上述三项妨碍正确执行或充分验收。
- DAG 为 4 个节点、4 条声明边；拓扑序 T-001 → T-002 → T-003 → T-004，无环，未发现未声明的产物写入依赖。4 项任务的 6 对 Write Scope 均无交集；已观察到的在途文件与三个目标路径不重叠。
- CP-1 安排在英文完成后、manifest 登记前，要求保存含 BIL-020 的原始输出和非零退出码；A14 引用该中间态，CP-2/CP-3 检查最终态。证据落盘需 Q-002 授权，未授权时计划采用会话交接。
- 计划交付范围为 brief 的三个治理文件；未发现计划要求未授权远端写。执行者及独立语义复核者仍须由协调者指定。

基线证据：`git rev-parse HEAD` exit 0，得到 `afc371d68e1a3b32c008bd65d96f8a401be60e0a`；分支为 `feat/stage0-governance-pilot`。`git show afc371d:…/10-task-map.md` 可读、159 行，内容 SHA-256 与工作树均为 `445ca50f700413f39bb86cd8f88cd9c872c5d21cd64158499163bf2732e8085b`；哈希命令 exit 0。对该提交的 `git cat-file -e` 与 `git merge-base --is-ancestor` 均 exit 0。`git ls-files docs/governance/check-catalog.md` exit 0、输出为空。最终 `git status --porcelain -uall` exit 0，仅列出五个 `host/`、`negative/` 未跟踪证据文件。Git 输出伴随系统临时目录及 Xcode 缓存警告。评审开始时状态命令未完整返回，因此不能声称前后状态输出已比对一致。

**Unverified：** 未实施演练，未运行 CP-1、实施后四项验证或人工语义验收；未核实其他会话的实时工作和潜在利益冲突。评审仅针对计划，不替代实现、自动测试或宿主验证。

**独立性与范围：** 用户、冻结记录和修订记录均标明计划作者为 DSH 子代理 `drill-planner`；本评审者为 Codex CLI，本会话未编写或执行计划。已读取根 AGENTS、task-plan-review SKILL、baseline inventory、brief、Task Map、revision、freeze、第三轮评审及退出码实现。未修改文件、提交、APPROVE 或产生远端副作用。
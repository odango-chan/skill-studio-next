**评审状态：CHANGES_REQUIRED。** 冻结计划已可从指定 HEAD 读取，SHA-256 与给定值一致；第一轮的 `TPR-PLAN-UNREADABLE` 阻断已解除。本轮发现 4 项开放 P1，执行前需要作者修订并重新冻结计划。

| ID | 严重度 | 位置 | 证据与影响 | 接受条件 | 状态 |
| --- | --- | --- | --- | --- | --- |
| F-001 | P1 | [Task Map §6](/Users/xiaotuanzi/ConnectionAgent/skill-studio-next/tests/governance/evidence/g0.10/10-task-map.md:84) | 计划把 `4829265` 写为工作树回滚点，但冻结 HEAD `1a0bcab` 是其后代，已包含计划和冻结记录。若按该旧提交重置，会丢失后续已提交的评审材料；计划也未明确禁止这种做法。 | 以执行前实际 HEAD 为回滚锚点，仅撤销演练的三个交付文件或演练提交；明确不得重置或删除冻结及其他在途证据。 | open |
| F-002 | P1 | [T-004、§6](/Users/xiaotuanzi/ConnectionAgent/skill-studio-next/tests/governance/evidence/g0.10/10-task-map.md:52) | T-004 依赖 T-003，却负责记录 T-003 之前的 BIL-020 中间态；检查点未指定执行者、命令、预期非零退出码及如何将原始结果交给 T-004。完成 manifest 后无法从最终工作树复现该中间态。 | 指定 T-002 完成后、T-003 开始前执行并保存该命令的退出码和 BIL-020 输出；明确责任、会话内交接及最终验收如何引用。 | open |
| F-003 | P1 | [T-001、T-002 验证](/Users/xiaotuanzi/ConnectionAgent/skill-studio-next/tests/governance/evidence/g0.10/10-task-map.md:24) | 码集合比较只能检查标识符，不能证明每码触发条件、退出码和 report-only 描述正确；英文语义虽要求人工复核，但没有指定可复核的逐项检查与结果。父 Goal 的内容正确性因此缺少充分验收证据。 | 增加逐脚本、逐码对照源码和退出码实现的人工核对方法及结果记录，并明确中英语义复核者、范围和结论；结构检查与语义检查分开报告。 | open |
| F-004 | P1 | [T-004、§5](/Users/xiaotuanzi/ConnectionAgent/skill-studio-next/tests/governance/evidence/g0.10/10-task-map.md:54) | A13 要求 `git status --porcelain` 仅显示三个交付文件，但评审前后均已有 `?? tests/governance/evidence/negative/`，计划自身也承认在途文件。保持该文件不动时，原验收条件无法成立。 | 在执行前捕获并保留现有工作树状态，以前后差异验证只有三个获授权交付文件发生变化；不得清理或纳入其他 agent 的文件。 | open |
| F-005 | P2 | [DAG](/Users/xiaotuanzi/ConnectionAgent/skill-studio-next/tests/governance/evidence/g0.10/10-task-map.md:63) | T-003 明确依赖 T-001 和 T-002，故声明依赖共 **4 条边**，图中却写 3 条。图仍无环，但图证据与任务定义不一致。 | 列出四条声明边，或明确说明链图省略了传递边并分别报告完整边数。 | open |
| F-006 | P2 | [T-003 验证](/Users/xiaotuanzi/ConnectionAgent/skill-studio-next/tests/governance/evidence/g0.10/10-task-map.md:45) | `git diff --numstat` 删除数为零不能证明只新增指定 pair，也不能排除额外新增项；也未覆盖暂存后 diff 的情况。 | 对执行前 manifest 基线与最终内容做可复核比较，验证仅新增指定 pair，既有条目及顶层字段不变，并明确验证时暂存状态。 | open |

**覆盖与图审计。** 将简报的父 Goal 验收归纳为：G1 双语目录和 manifest 登记；G2 三脚本真实检查码及含义、退出码和 report-only；G3 三个检查脚本及测试通过；G4 不越过冻结范围。映射为 G1→T-001/002/003，G2→T-001/002，G3→T-004，G4→T-001/002/003/004；反向四项任务均有归属，无孤儿或未映射 Goal。覆盖存在不等于证据充分，F-002～F-004 阻断端到端验收。

DAG 的 4 个节点、4 条声明边为 `T-001→T-002`、`T-001→T-003`、`T-002→T-003`、`T-003→T-004`；拓扑序为 T-001、T-002、T-003、T-004，无环。T-002 的最终双语检查要等 T-003，属于跨任务验证，须与中间态检查一起明确交接。四项任务的 6 对 Write Scope 均无交集；当前已知在途目录不与三项交付路径重叠，但不能据此断言不存在未观察到的其他并行工作。

**授权与证据。** T-004 只要求会话内输出；Q-002 明确将落盘置于另行授权之后，故计划未要求越权落盘。计划未要求远端写、Issue 或 Project 操作；单次本地提交属于未来执行动作，本次评审未执行。计划明确把基线 PASS 与实施后验收分开，没有将前者冒充后者。BIL-020 的负向预期与 [检查脚本](/Users/xiaotuanzi/ConnectionAgent/skill-studio-next/scripts/governance/check-bilingual.mjs:347) 的未登记中文文档规则一致，但实际中间态未运行。

**基线与只读证据。**

- 分支 `feat/stage0-governance-pilot`；评审前后 `git rev-parse HEAD` 均为 `1a0bcabfb292a9cfc3da07b0d1e219abdbcd50e6`，退出码 0。
- `git cat-file -e` 对执行基线 `4829265603a69e608cf811a2ef241f1c88c61266` 和冻结 HEAD 均退出 0；`merge-base --is-ancestor` 对 `1ab6756 → 4829265`、`4829265 → 1a0bcab` 均退出 0。
- `git show 1a0bcab:tests/governance/evidence/g0.10/10-task-map.md` 与 `shasum -a 256` 各退出 0；产物 129 行，哈希 `c6c91a80b70baa69cc51350dae81bda04b879ed565e94c7210f9e304d7150fb4`。
- `git ls-files docs/governance/check-catalog.md` 退出 0、输出为空；`git status --porcelain` 退出 0，前后均仅显示上述未跟踪目录。未修改文件、提交、APPROVE 或产生远端副作用。

**Unverified：** 未执行演练、实施后四项验证、真实中间态或人工双语语义验收；未核实远端或其他会话的实时在途工作。评审只针对计划文本，不替代实现、自动测试或宿主行为验证。

**独立性：** 冻结记录及用户提供的身份信息将计划作者标为 DSH 子代理 `drill-planner`，将本评审者标为 Codex CLI，且本次会话未参与编写或执行计划；这是身份和无作者参与的依据。利益冲突及其他会话历史无法独立核实。实际加载了根 AGENTS、task-plan-review SKILL、基线盘点、任务简报、Task Map、冻结记录，并按需查看检查脚本。开放问题计数为 P0：0、P1：4、P2：2、P3：0，因此状态按契约派生为 **CHANGES_REQUIRED**。
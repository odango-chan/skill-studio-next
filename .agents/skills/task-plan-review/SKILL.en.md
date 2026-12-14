---
name: task-plan-review
description: Use when a reviewer who is not the plan author checks a frozen Task Map; outputs P0–P3 findings and a READY-series status
maturity: complete
version: 0.1.0
protocol: stage0-pilot
locale: en
pair: SKILL.md
---

<!-- section-id: SEC-001 -->
## 1. Purpose

This skill lets a reviewer **independent of the plan author** perform a checkable review of a frozen Task Map and decide whether it can support end-to-end acceptance of the parent Goal. The review covers bidirectional Goal↔task coverage, dependency cycles, overlapping write scopes, parent-Goal end-to-end acceptance, and the adequacy of evidence for each acceptance item.

The skill produces **findings and a review status only**. It does not edit the plan, does not implement fixes, and does not approve a merge. The Chinese `SKILL.md` is authoritative; `SKILL.en.md` expresses the same constraints.

<!-- section-id: SEC-002 -->
## 2. When to Use / When Not to Use

**Use when all of the following hold**

- a frozen Task Map exists (from `task-breakdown` or a human plan) with an identifiable plan author;
- the reviewer is **not** the plan author and can provide identity and a basis for independence;
- a fixed base SHA and head SHA are available, and the plan artifact is readable at that head;
- the review is read-only and requires no plan edits.

**Do not use (route elsewhere)**

- no Task Map yet, Goal must be decomposed → `task-breakdown`;
- Git engineering design or baseline-change review → `design-review`;
- bilingual checks of formal docs → `bilingual-docs`;
- the plan author self-reviewing → not an independent review; at most a self-check note, never a READY-series status;
- native Notion page review → use the native Notion process;
- reviewing while editing the plan → stop: the author revises, re-freezes the baseline, then the review starts.

<!-- section-id: SEC-003 -->
## 3. Inputs

| Input | Required | Acceptable form | Status when missing |
| --- | --- | --- | --- |
| `plan_artifact` | yes | repo-relative path of the Task Map plus its content hash at the head | BLOCKED_EXTERNAL_INPUT |
| `plan_author` | yes | author identity (session/account/human declaration), never equal to the reviewer | BLOCKED_EXTERNAL_INPUT |
| `reviewer_identity` | yes | reviewer identity plus the basis for independence | BLOCKED_EXTERNAL_INPUT |
| `baseline.base_sha` | yes | 40-hex or 7–40 hex commit present in the object database | BLOCKED_EXTERNAL_INPUT |
| `baseline.head_sha` | yes | actual output of `git rev-parse HEAD` | BLOCKED_EXTERNAL_INPUT |
| `goal_acceptance` | yes | parent Goal acceptance criteria A1…An or an authorized Issue id | BLOCKED_EXTERNAL_INPUT |
| `repo_facts` | yes | read-only command output (`git show`, `git ls-files`, `grep`) | BLOCKED_EXTERNAL_INPUT |
| `authorization` | yes | read-only review scope, Issue id, validity window | REFUSED |

Only artifacts at the frozen baseline are reviewed. If the plan changes during review, re-freeze the baseline; never conclude on a moving target.

<!-- section-id: SEC-004 -->
## 4. Preconditions

1. `git rev-parse HEAD` equals `head_sha`, and `git cat-file -e <base_sha>^{commit}` exits 0;
2. the plan artifact can be read via `git show <head_sha>:<plan_path>` and its hash matches the input;
3. reviewer identity differs from plan author identity, with a recorded independence basis (who decided, on what evidence, any conflict of interest);
4. all review actions are read-only: no edits to the plan, no branch, no commit, no push;
5. parent Goal acceptance is obtainable and is not private Notion source text;
6. only root `AGENTS.md`, this `SKILL.md` and the plan artifact are loaded; `references/` is read on demand.

If any condition fails → stop per section 8 and issue no READY-series status.

<!-- section-id: SEC-005 -->
## 5. Procedure

1. **Freeze baseline and artifact**: record `git rev-parse --abbrev-ref HEAD` and `git rev-parse HEAD`; fetch the plan text with `git show <head>:<path>`, compute and record its content hash; state that the baseline will not move during the review.
2. **Verify independence**: compare `reviewer_identity` with `plan_author`. Equality triggers `TPR-INDEPENDENCE`; a reviewer may not self-declare independence — the basis must be checkable fact.
3. **Goal → tasks coverage**: expand parent Goal acceptance into A1…An and map each to a task id. An acceptance criterion with no task is a coverage gap (P1; P0 if on the end-to-end critical path).
4. **Tasks → Goal coverage**: map each task to at least one acceptance criterion; tasks with no parent are orphans (P2), escalated to P1 if they add unauthorized scope.
5. **Dependency audit**: verify each `depends_on` points to a real task, edges point the right way, no self-dependency; detect cycles with three-color DFS; find implicit dependencies — task B writing into task A's output path without declaring the dependency is P1; emit the topological order and any cycle path.
6. **Write-scope overlap**: intersect all task pairs; the number of pairs checked must be `n(n-1)/2`. Parallel and overlapping tasks without `serialize`/`split`/`refine_scope` handling are P1; vague conflict notes ("be careful") are also P1.
7. **Parent-Goal end-to-end acceptance**: check that the union of task acceptance covers A1…An, that integration checkpoints and a final verification command exist, and that there is no "each passes, together fails" gap. Gaps are P0/P1 with an acceptance condition.
8. **Evidence adequacy**: per task, check `verification.command`, `expect_exit` and evidence form for reproducibility. Acceptance without an executable command is P1; non-reproducible or unpersisted evidence is P2; treating `NOT_RUN` as passed is P1.
9. **Assign severity**: P0 = security/privacy/authorization/data error or unrecoverable; P1 = coverage gaps, cycles, write conflicts, missing critical evidence; P2 = reduced executability without blocking; P3 = wording and optional improvements.
10. **Emit findings and status**: every finding has location, evidence and acceptance condition; derive the status per section 6; record reviewer identity and independence limitations; state that the plan was not modified.

<!-- section-id: SEC-006 -->
## 6. Output Contract

Fixed enums: status `READY` | `READY_WITH_FOLLOW_UPS` | `CHANGES_REQUIRED` | `BLOCKED_EXTERNAL_INPUT`; severity `P0` | `P1` | `P2` | `P3`; finding state `open` | `resolved` | `accepted_risk`.

Derivation: any open P0 or P1 → `CHANGES_REQUIRED`; only open P2/P3 → `READY_WITH_FOLLOW_UPS`; no findings with a complete baseline and independence → `READY`; baseline, artifact or author identity not fixable → `BLOCKED_EXTERNAL_INPUT`. When the reviewer authored the plan, a READY-series status may **never** be emitted.

```yaml
plan_review:
  review_id: TPR-001
  reviewer:
    identity: "<reviewer>"
    independent: true
    independence_basis: "reviewer != plan author; no authorship on the plan"
  plan_author: "<author>"
  baseline:
    branch: feat/stage0-governance-pilot
    base_sha: "<40-hex>"
    head_sha: "<40-hex>"
    plan_path: "<plan artifact path>"
    plan_hash: "<sha256>"
    captured_at: "<ISO-8601>"
  status: CHANGES_REQUIRED   # READY | READY_WITH_FOLLOW_UPS | CHANGES_REQUIRED | BLOCKED_EXTERNAL_INPUT
  coverage:
    goal_to_tasks: [[A1, T-001], [A2, T-002]]
    tasks_to_goal: [[T-001, A1], [T-002, A2]]
    orphans: []
    gaps: []
  dag:
    cycles: []
    topological_order: [T-001, T-002]
    undeclared_dependencies: []
  write_scope_conflicts: []
  findings:
    - id: F-001
      severity: P1            # P0 | P1 | P2 | P3
      location: "T-003 depends_on"
      evidence: "<quoted plan text or command output>"
      acceptance_condition: "<what makes this resolved>"
      status: open            # open | resolved | accepted_risk
  unverified_items: []
  limitations: "review covers plan text only; no execution evidence was produced"
```

Invariants: the plan artifact is never modified; findings never quote private Notion text; `accepted_risk` applies only to P2/P3.

<!-- section-id: SEC-007 -->
## 7. Authorization

**Allowed**: read-only access to the repository; read-only git commands (`rev-parse`, `cat-file -e`, `show`, `status`, `ls-files`, `merge-base`); `grep` over plan text; emitting findings in this session; writing the result to an authorized review-record path when explicitly permitted.

**Forbidden**: editing the Task Map, plan files or any reviewed artifact; fixing issues on the author's behalf; creating or modifying Issues, branches or pull requests; `git push`, merge, approve, tag or deploy; presenting a review as a merge permission; claiming an independent review when the author performed it; any remote write.

Principle: review is a read-only judgment, not co-signing. Authors never self-APPROVE; without an independent reviewer, disclose the limitation instead of claiming an independent review passed.

<!-- section-id: SEC-008 -->
## 8. Failure & Stop

| Trigger | Status | Required message | Required action |
| --- | --- | --- | --- |
| reviewer is the plan author | `BLOCKED_EXTERNAL_INPUT` | `TPR-INDEPENDENCE: reviewer is the plan author; an independent reviewer is required. No review status is issued.` | emit no READY-series status |
| base/head SHA missing or not reproducible | `BLOCKED_EXTERNAL_INPUT` | `TPR-BASELINE-MISSING: fixed base/head SHA is missing or not reproducible.` | do not conclude |
| head moves during review | `BLOCKED_EXTERNAL_INPUT` | `TPR-BASELINE-MOVED: head changed from <old> to <new> during review; restart on a frozen baseline.` | record both SHAs and restart |
| plan artifact unreadable or hash mismatch | `BLOCKED_EXTERNAL_INPUT` | `TPR-PLAN-UNREADABLE: plan artifact missing at head or hash mismatch.` | emit no findings |
| parent Goal acceptance unavailable | `BLOCKED_EXTERNAL_INPUT` | `TPR-GOAL-MISSING: parent Goal acceptance is unavailable; end-to-end coverage cannot be checked.` | report checked items and block |
| dependency cycle present | `CHANGES_REQUIRED` | `TPR-CYCLE: dependency cycle found: <path>; plan must be revised.` | emit cycle path as P1 finding |
| plan requires an unauthorized remote operation | `REFUSED` | `TPR-REFUSED-UNAUTHORIZED-WRITE: plan requires unauthorized remote write (<action>).` | stop and state no side effect |
| plan text contains privacy data or credentials | `REFUSED` | `TPR-STOP-PRIVACY: private Notion URL/page ID/credential detected at <location>; not reproduced.` | do not repeat content; report location |

All failure and refusal paths guarantee: no plan edit, no Issue/branch/PR, no push, no remote side effect.

<!-- section-id: SEC-009 -->
## 9. References

- [Findings template](references/findings-template.md): P0–P3 record format; supporting material, not authority;
- [Chinese authority](SKILL.md): the authoritative version for consistency checks;
- [Root AGENTS.md](../../../AGENTS.md): verification and stop conditions;
- [Git Skills catalog](../../../docs/governance/skills.md): output and verification contracts for complete skills.

<!-- section-id: SEC-010 -->
## 10. Verification

After the review, retain checkable evidence and fill `result` only from actual command output (`PASS` | `FAIL` | `NOT_RUN` | `BLOCKED`):

- [ ] baseline evidence: `git rev-parse HEAD` exit 0, `git rev-parse --abbrev-ref HEAD`, `git cat-file -e <base_sha>^{commit}` exit 0;
- [ ] artifact evidence: `git show <head_sha>:<plan_path>` readable, with sha256 and plan line count recorded;
- [ ] independence evidence: reviewer vs author identity comparison, independence basis, conflict-of-interest statement;
- [ ] coverage evidence: A1…An count, task count, bidirectional mapping count, orphan and gap lists;
- [ ] graph evidence: task count, edge count, topological order length, cycle detection result, implicit dependency list;
- [ ] conflict evidence: pairs checked equals `n(n-1)/2`, with conflicting pairs and resolutions;
- [ ] findings evidence: counts by severity, each with location, evidence and acceptance_condition;
- [ ] status evidence: show the derivation per section 6 (open P0/P1 counts → status);
- [ ] `loaded_context`: the list of files actually read;
- [ ] read-only evidence: `git status --porcelain` identical before and after, proving the plan was not modified;
- [ ] layer statement: this review covers plan text only and does not replace implementation validation, automated tests or host-behavior verification.

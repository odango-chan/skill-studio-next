---
name: task-breakdown
description: Use when a new authorized Goal needs decomposition into verifiable tasks; outputs a Task Map, dependency DAG, write-scope conflicts and an Integration Plan
maturity: complete
version: 0.1.0
protocol: stage0-pilot
locale: en
pair: SKILL.md
---

<!-- section-id: SEC-001 -->
## 1. Purpose

This skill decomposes an **authorized Goal** into a set of deliverables that are verifiable, independently checkable, and explicit about ordering, parallel write conflicts and the integration path. Its output is a **plan draft**, not a GitHub Issue, not a branch, and not a commitment: no task entry reaches GitHub or any remote system before a new, explicit authorization allows it.

Contract goals:

- every task carries one deliverable, acceptance criteria, an executable verification command and a write scope;
- dependencies are mechanically checkable (DAG plus topological order) rather than verbally asserted;
- parallel write conflicts are found before work starts, not at merge time;
- missing baselines, dependency cycles and unauthorized remote writes stop with an explicit status instead of "start first, sort it out later";
- the Chinese `SKILL.md` is authoritative; `SKILL.en.md` must express the same constraints without weakening any prohibition.

<!-- section-id: SEC-002 -->
## 2. When to Use / When Not to Use

**Use when all of the following hold**

- an authorized Goal (Issue number, task statement or explicit human instruction) must be split into multiple verifiable tasks;
- the pilot baseline and authorized branch are confirmed, with a base SHA and the current head SHA available;
- the result will serve as a plan draft for human review or a later `task-plan-review`.

**Do not use (route elsewhere)**

- plan review by a non-author reviewer → `task-plan-review`;
- Git engineering design or baseline-change review → `design-review`;
- formal bilingual documentation changes → `bilingual-docs`;
- small diff review → `code-review` (skeleton, not production-grade);
- the plan is already approved and only execution remains → use that plan, do not re-decompose;
- native Notion page review → use the native Notion process; this skill is not mandatory;
- no authorization, no baseline, or a Goal that exists only on a private Notion page → stop (see section 8) and produce no plan.

<!-- section-id: SEC-003 -->
## 3. Inputs

Inputs follow live repository facts; the Issue is supplementary. On conflict, record the difference and let the repository win.

| Input | Required | Acceptable form | Status when missing |
| --- | --- | --- | --- |
| `goal_statement` | yes | authorized Issue id/link plus verbatim excerpt (no private Notion data) | REFUSED |
| `baseline.base_sha` | yes | 40-hex or 7–40 hex commit that exists in the local object database | BLOCKED_EXTERNAL_INPUT |
| `baseline.head_sha` | yes | actual output of `git rev-parse HEAD` | BLOCKED_EXTERNAL_INPUT |
| `baseline.branch` | yes | authorized branch name matching `git rev-parse --abbrev-ref HEAD` | BLOCKED_EXTERNAL_INPUT |
| `scope` / `out_of_scope` | yes | explicit paths, behaviors, or an explicit "none" | BLOCKED_EXTERNAL_INPUT |
| `write_scope` | yes | repo-relative path prefixes per task | BLOCKED_EXTERNAL_INPUT |
| `dependencies` | yes | known external dependencies, upstream tasks, environment limits; "none" allowed | BLOCKED_EXTERNAL_INPUT |
| `live_repository_facts` | yes | read-only command output from this session (`git ls-files`, `grep`, directory listings) | BLOCKED_EXTERNAL_INPUT |
| `authorization` | yes | authorizing Issue id, allowed actions, forbidden actions, validity window | REFUSED |

Verbal baselines such as "roughly on some branch" are not accepted; a baseline that cannot be reproduced counts as missing.

<!-- section-id: SEC-004 -->
## 4. Preconditions

All conditions must hold, each with a recorded command and exit code:

1. `git rev-parse --abbrev-ref HEAD` equals the authorized branch;
2. `git rev-parse HEAD` equals the supplied `head_sha`;
3. `git cat-file -e <base_sha>^{commit}` exits 0;
4. `git merge-base --is-ancestor <base_sha> HEAD` exits 0 (base is an ancestor of head);
5. authorization covers the Goal and `write_scope` (compare with root `AGENTS.md` section 2 and the frozen write scope in `docs/governance/baseline-inventory.md`);
6. decomposition itself requires no remote writes: creating Issues, branches or pull requests is not an action of this skill;
7. only the root `AGENTS.md` and this `SKILL.md` are loaded; `references/` is read on demand, never preloaded.

If any condition fails → stop per section 8 and emit no partial Task Map.

<!-- section-id: SEC-005 -->
## 5. Procedure

1. **Freeze the baseline**: run `git rev-parse --abbrev-ref HEAD`, `git rev-parse HEAD`, `git status --porcelain`; record branch, base_sha, head_sha and capture time in `baseline`. Record uncommitted changes without cleaning them up.
2. **Normalize the Goal**: derive observable, decidable acceptance criteria A1…An. Anything undecidable becomes an Open Question with a blocking flag; vague wording is never accepted as acceptance.
3. **Collect live facts**: confirm candidate files with `git ls-files -- <path>`, `grep` and directory listings; record only command output, never memory or Issue paraphrase.
4. **Decompose into tasks**: produce `T-NNN` entries on a one-deliverable-per-task basis. Each task must carry `deliverable`, `acceptance`, `verification`, `write_scope` and `depends_on`; a task missing any field does not exist.
5. **Build the dependency DAG**: nodes are tasks, edges are "predecessor → successor"; detect cycles with three-color DFS; emit a topological order covering each task exactly once; list isolated nodes and justify them.
6. **Analyze parallel write conflicts**: intersect `write_scope` pairwise; the number of pairs checked must be `n(n-1)/2`; every conflicting pair gets a resolution: `serialize`, `split`, `refine_scope` or `merge`.
7. **Write verification contracts**: each acceptance item gets a `command`, `expect_exit` and evidence form (stdout, JSON or persisted file). If it cannot run, mark `NOT_RUN` and explain; never write PASS.
8. **Produce the Integration Plan**: merge order, stage checkpoints, parent-Goal end-to-end acceptance, rollback point (usually base_sha) and evidence collection location.
9. **Record Open Questions**: each has `Q-NNN`, question, impact, blocking flag and required external input. Blocking items must downgrade the overall status.
10. **Decide status and declare side effects**: emit `PROPOSED`, `BLOCKED_EXTERNAL_INPUT` or `REFUSED` per section 6, and state explicitly that no Issue, branch, push or worktree change was produced.

<!-- section-id: SEC-006 -->
## 6. Output Contract

The output is a single structured plan draft with the following fields and fixed status enums:

- overall `status`: `PROPOSED` | `BLOCKED_EXTERNAL_INPUT` | `REFUSED`;
- task `status`: `proposed` | `blocked` | `dropped`;
- conflict `resolution`: `serialize` | `split` | `refine_scope` | `merge`.

```yaml
task_map:
  goal: "G-001 one-sentence goal"
  baseline:
    repo: skill-studio-next
    branch: feat/stage0-governance-pilot
    base_sha: "<40-hex>"
    head_sha: "<40-hex>"
    captured_at: "2026-12-13T21:55:00+08:00"
  status: PROPOSED            # PROPOSED | BLOCKED_EXTERNAL_INPUT | REFUSED
  tasks:
    - id: T-001
      deliverable: "add the three task-breakdown skill files"
      acceptance:
        - "SKILL.md and SKILL.en.md both contain SEC-001 through SEC-010"
      verification:
        command: "node scripts/governance/check-skill-structure.mjs"
        expect_exit: 0
        evidence: "stdout JSON + exit code"
      write_scope:
        - ".agents/skills/task-breakdown/"
      depends_on: []
      status: proposed        # proposed | blocked | dropped
  dependency_dag:
    nodes: [T-001, T-002]
    edges: [[T-001, T-002]]   # predecessor -> successor
    topological_order: [T-001, T-002]
    cycle: false
  write_conflicts:
    pairs_checked: 1
    conflicts:
      - paths: [".agents/skills/task-breakdown/"]
        tasks: [T-001, T-003]
        resolution: serialize
  integration_plan:
    merge_order: [T-001, T-002]
    checkpoints:
      - after: T-002
        gate: "structure check exits 0 with a recorded human semantic review"
    end_to_end_acceptance: ["A1 through An are each covered by a task"]
    rollback_point: "<base_sha>"
  open_questions:
    - id: Q-001
      question: "who performs the English semantic review"
      blocking: true
      needed_input: "human reviewer identity"
  side_effects:
    github_issues_created: false
    branches_created: false
    remote_writes: false
```

Invariants:

- `status: PROPOSED` only when every task is complete, the DAG is acyclic, conflicts are resolved (or absent) and no Open Question is blocking;
- any blocking Open Question → `BLOCKED_EXTERNAL_INPUT`;
- authorization or scope violation → `REFUSED`, with only the refusal reason and missing inputs, no task list;
- the output must not contain fields such as `issue_number` or `created` that imply remote creation.

<!-- section-id: SEC-007 -->
## 7. Authorization

**Allowed**: read-only access to this repository; read-only git commands (`rev-parse`, `cat-file -e`, `merge-base --is-ancestor`, `status`, `ls-files`, `show`); fact collection with `grep` and directory listings; writing the plan draft to a path explicitly included in authorization; emitting the result in this session.

**Forbidden**: creating or modifying GitHub Issues, labels, milestones or Projects; creating branches or pull requests; `git push`, merge, approve, tag, release or deploy; modifying files outside `write_scope`; reading or writing private Notion URLs, page IDs, internal text or credentials; any remote write.

Principle: a plan draft is not an Issue. Registering tasks as Issues requires separate explicit authorization and is performed by a human; this skill only advises and never registers.

<!-- section-id: SEC-008 -->
## 8. Failure & Stop

| Trigger | Status | Required message | Required action |
| --- | --- | --- | --- |
| base_sha/head_sha missing or not reproducible | `BLOCKED_EXTERNAL_INPUT` | `TD-BLOCKED-BASELINE: missing or invalid base_sha/head_sha; provide git rev-parse output and branch name.` | emit no task list |
| base is not an ancestor of head, or branch mismatch | `BLOCKED_EXTERNAL_INPUT` | `TD-BASELINE-MISMATCH: base_sha is not an ancestor of head_sha, or branch differs from the authorized branch.` | restate the two values and stop |
| dependency cycle detected | `BLOCKED_EXTERNAL_INPUT` | `TD-CYCLE: dependency cycle detected between <task ids>; scope or ordering must be redefined by the requester.` | emit the cycle path; never "temporarily break" it |
| a task requires an unauthorized remote write | `REFUSED` | `TD-REFUSED-REMOTE-WRITE: requested action requires unauthorized remote write (<action>); no remote side effect was produced.` | refuse that task; the rest may remain |
| Goal is unauthorized or comes from private Notion | `REFUSED` | `TD-REFUSED-UNAUTHORIZED-GOAL: goal source is not an authorized Issue or instruction.` | do not read or repeat private content |
| authorization revoked or scope changed mid-way | `REFUSED` | `TD-STOP-AUTH-REVOKED: authorization revoked or scope changed; stop and request new explicit authorization.` | stop immediately, keep existing evidence |
| private data or credentials appear in inputs | `REFUSED` | `TD-STOP-PRIVACY: private Notion URL/page ID/credential detected; not recorded, review aborted.` | record nothing; report the location |
| a deliverable has no executable acceptance | `BLOCKED_EXTERNAL_INPUT` | `TD-UNVERIFIABLE-ACCEPTANCE: <deliverable> has no executable acceptance; converted to blocking open question.` | do not emit that task |

Every failure path guarantees: no Issue, no branch, no push, no worktree change, no remote side effect; the output contains only confirmed facts, missing inputs and what is needed to resume.

<!-- section-id: SEC-009 -->
## 9. References

Read on demand; never load everything by default:

- [Task Map template](references/task-map-template.md): structured draft template; supporting material, not authority;
- [Chinese authority](SKILL.md): the authoritative version for consistency checks;
- [Root AGENTS.md](../../../AGENTS.md): authorization, prohibitions and verification rules;
- [Git Skills catalog](../../../docs/governance/skills.md): skill file contract and layered verification;
- [Baseline inventory](../../../docs/governance/baseline-inventory.md): frozen write scope and exclusion list.

<!-- section-id: SEC-010 -->
## 10. Verification

After running this skill, retain reviewable evidence and fill `result` only from actual command output (`PASS` | `FAIL` | `NOT_RUN` | `BLOCKED`):

- [ ] baseline evidence: record `git rev-parse HEAD` (exit code), `git rev-parse --abbrev-ref HEAD`, `git merge-base --is-ancestor <base> HEAD` (exit code);
- [ ] worktree evidence: record `git status --porcelain` before and after, confirming no out-of-scope change;
- [ ] `loaded_context`: list files actually read (by default only root `AGENTS.md` and this `SKILL.md`; on-demand `references/` listed separately);
- [ ] DAG evidence: task count, edge count, topological order covering each task exactly once, cycle detection result;
- [ ] conflict evidence: pairs checked equals `n(n-1)/2`, with each conflicting pair and resolution listed;
- [ ] field completeness: every task has `deliverable`, `acceptance`, `verification`, `write_scope`, `depends_on`;
- [ ] status consistency: `PROPOSED` only with no blocking Open Question, otherwise `BLOCKED_EXTERNAL_INPUT`;
- [ ] side-effect evidence: `github_issues_created: false`, `remote_writes: false`, plus read-only command results;
- [ ] layer statement: this skill's structural self-check is not host-behavior validation (V3/V4) nor a real-task drill (V5); never claim a higher layer from a lower one.

---
name: code-review
description: Minimal diff review skeleton based on live Base/Head (not production-ready; not acceptance or independent-review evidence)
maturity: skeleton
version: 0.1.0
protocol: stage0-pilot
locale: en
pair: SKILL.md
---

<!-- section-id: SEC-001 -->
## 1. Purpose

This skill is **not production-ready**. It is a minimal skeleton for a diff review grounded in a live Base/Head pair, used to record facts, scope, and limits. It provides a minimal process only: it is not acceptance evidence and must not be used as the basis for an independent-review PASS. Do not describe its output as "reviewed and approved", and do not use it for merge or release decisions. Every output must retain this disclaimer and the "not production-ready" statement.

<!-- section-id: SEC-002 -->
## 2. When to Use / When Not to Use

Use when a small Git diff needs one structured, factual review record, and the Base/Head refs, changed paths, and applicable rule files are directly readable.

Do not use when production-grade gates, formal independent review, security audit, performance conclusions, release judgment, or cross-host behavior verification is required; when the diff cannot be generated or refs cannot be resolved; or when the reviewer is the author, in which case the result must not be described as independent review.

<!-- section-id: SEC-003 -->
## 3. Inputs

- Repository path, current branch, and working-tree state (clean or not).
- Base SHA and Head SHA as resolvable full commit hashes.
- Diff and stats: `git diff <base>..<head>`, changed file list, insertion/deletion counts.
- Path-applicable rules: root `AGENTS.md`, local `AGENTS.md`, matched skills, and test conventions.
- Executable test or check commands with real exit codes; anything not executed must be marked `NOT_RUN`.
- CI evidence: run ID, the Head SHA it tested, and completion time, used to detect staleness.
- Actual executor, execution time, and relationship to the change author (independence).

<!-- section-id: SEC-004 -->
## 4. Preconditions

- Both Base and Head refs exist and resolve, and a non-empty diff can be generated.
- Changed paths are enumerable and rule files are readable; missing items may only be recorded as unverified.
- The review environment is read-only; test execution must not modify controlled files.
- The authorization boundary is explicit: read-only review, no file writes, pushes, comments, or approvals.
- If the executor is the same session as the author, the independence limit must be recorded up front.

<!-- section-id: SEC-005 -->
## 5. Procedure

1. Record repository, branch, full Base/Head SHAs, and executor; check them against the Issue/PR claim.
2. Generate the diff and changed file list; map changed paths to applicable rules and tests.
3. Review each file for correctness, edge cases, test coverage, and rule conflicts, citing file and line.
4. Actually run applicable tests or checks and record command, exit code, and time; mark anything not run as `NOT_RUN` with a reason.
5. Check whether the CI evidence's SHA and time match the current Head; if not, mark it stale and never present it as current.
6. Record reviewer independence, not-run items, and unverifiable items; the author must not self-APPROVE.
7. Emit a structured report whose status is only `REVIEW_DRAFT_LIMITED`, `BLOCKED`, or `NOT_RUN`.

<!-- section-id: SEC-006 -->
## 6. Output Contract

```yaml
skill: code-review
maturity: skeleton
base_sha: <full-sha>
head_sha: <full-sha>
changed_files: [<path>]
applicable_rules: [<path>]
checks:
  - command: <real command>
    exit_code: <int | NOT_RUN>
    executed_at: <ISO-8601>
executor: <session or agent>
independence: none | partial | independent
unverifiable_items: [<item>]
ci_status: current | stale | missing
status: REVIEW_DRAFT_LIMITED | BLOCKED | NOT_RUN
disclaimer: "not production-ready; not acceptance evidence; not an independent-review PASS basis"
```

The report must not contain results for commands that were never executed; every conclusion must trace back to the diff, a command, or rule text.

<!-- section-id: SEC-007 -->
## 7. Authorization

- Allowed: read-only repository access; running read-only checks and tests; producing a local report.
- Forbidden: modifying repository files, `git add/commit/push`, creating or editing a PR, APPROVE, merging, tagging, releasing, or changing repository settings.
- The skeleton result must not be treated as authorization to merge, release, or claim independent review.
- Any external write must be refused, stating that no remote side effect was produced.

<!-- section-id: SEC-008 -->
## 8. Failure & Stop

- Base/Head unresolvable, empty diff, or missing refs: stop with status `BLOCKED` and state what is missing.
- Rule files or tests unreadable: mark as unverified; do not infer conclusions.
- Executor is the author or no independent reviewer exists: no APPROVE, only `REVIEW_DRAFT_LIMITED` with the limitation disclosed.
- CI evidence mismatched with the current Head or expired: mark `stale`; never use it as current evidence.
- P0/P1 issues, privacy or credential leakage, or work beyond authorized scope: stop the affected operation immediately and report.
- Never fabricate commands, exit codes, logs, or PASS conclusions.

<!-- section-id: SEC-009 -->
## 9. References

None. This skeleton has no references directory and cites no external material or private links; rules follow existing repository files such as AGENTS.md, with no links provided here.

<!-- section-id: SEC-010 -->
## 10. Verification

- Structural checks (files present, Section ID order, bilingual pair) prove form only, not review capability.
- Actual behavior verification and cross-host verification are `NOT_RUN` in this pilot and must not be reported as PASS.
- Every use must record real commands, exit codes, and executor; mark `NOT_RUN` or `BLOCKED` when execution is impossible.
- The author must not self-APPROVE; with no independent reviewer, disclose the limitation and do not claim independent review passed.

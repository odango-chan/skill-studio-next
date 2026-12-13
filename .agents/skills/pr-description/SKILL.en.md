---
name: pr-description
description: PR description skeleton grounded in real diff/Issue/test records (not production-ready; not acceptance or independent-review evidence)
maturity: skeleton
version: 0.1.0
protocol: stage0-pilot
locale: en
pair: SKILL.md
---

<!-- section-id: SEC-001 -->
## 1. Purpose

This skill is **not production-ready**. It is a minimal skeleton that drafts the five required PR description sections (Motivation, Changes, Testing, AI Usage, Context Used) from real diff, Issue, and test records. It provides a minimal process only: it is not acceptance evidence and must not be used as the basis for an independent-review PASS. Never fabricate facts, files, commands, or conclusions from template wording.

<!-- section-id: SEC-002 -->
## 2. When to Use / When Not to Use

Use when a real Base/Head pair, diff, and at least one real check record already exist and a PR description draft must be assembled.

Do not use when the diff, Issue, or test records are unavailable; for release notes or quality-gate decisions; to move a Draft to Ready, request merge, or replace review; and never fill the template with assumed facts.

<!-- section-id: SEC-003 -->
## 3. Inputs

- Base SHA and Head SHA (full commit hashes) plus the current branch.
- Diff, changed file list, and diff stat.
- Linked Issue number and real body; if absent, only `NOT_PROVIDED` is allowed.
- Actually executed test or check commands with exit codes and timestamps.
- CI run ID and the Head SHA it tested.
- AI tools and their scope, plus the context actually read.
- Known risks and rollback approach; unknown items are written as `UNKNOWN`.

<!-- section-id: SEC-004 -->
## 4. Preconditions

- Base/Head resolve and a non-empty diff can be generated.
- The linked Issue text has been read, or its absence has been confirmed.
- Every test conclusion comes from a real command record, not inference.
- The authorization boundary is explicit and the PR stays in Draft.
- The content contains no private Notion URL, page ID, credential, or internal-only text.

<!-- section-id: SEC-005 -->
## 5. Procedure

1. Record full Base/Head SHAs, the branch, and diff stats.
2. Read the Issue or commit message and derive Motivation; if there is no Issue, write `NOT_PROVIDED`.
3. Write Changes from the real diff: file list, behavior changes, and impact; never list unchanged files.
4. Assemble Testing: each command, exit code, and timestamp; unexecuted items are `NOT_RUN` with a reason.
5. Write CI: report-only or stale, and confirm the Head SHA it applies to.
6. Declare AI Usage and Context Used, listing only tools actually used and files actually read.
7. Write Risks & Rollback, marking unknown items `UNKNOWN`.
8. Check that every section traces to evidence, then emit the Draft description.

<!-- section-id: SEC-006 -->
## 6. Output Contract

```yaml
skill: pr-description
maturity: skeleton
base_sha: <full-sha>
head_sha: <full-sha>
changed_files: [<path>]
motivation: <issue-ref | NOT_PROVIDED>
changes: <summary tied to real diff>
testing:
  - command: <real command>
    exit_code: <int | NOT_RUN>
    executed_at: <ISO-8601>
ci: report-only | stale | not-run
ai_usage: <tools and scope | none>
context_used: [<path or issue>]
risks: [<risk | UNKNOWN>]
rollback: <plan | UNKNOWN>
not_run: [<item + reason>]
status: DRAFT_LIMITED | BLOCKED | NOT_RUN
disclaimer: "not production-ready; not acceptance evidence; not an independent-review PASS basis"
```

Any section lacking evidence must keep `NOT_PROVIDED`, `NOT_RUN`, or `UNKNOWN`; template prose must not be used to fill gaps.

<!-- section-id: SEC-007 -->
## 7. Authorization

- Allowed: read-only repository and Issue access; read-only checks; producing a local PR description draft.
- Forbidden: merging, Draft-to-Ready, tagging, releasing, deploying, changing repository settings, or substituting for a reviewer's APPROVE.
- Template or skeleton conclusions must not be treated as facts, acceptance evidence, or merge authorization.
- External writes must be refused, stating that no remote side effect was produced.

<!-- section-id: SEC-008 -->
## 8. Failure & Stop

- Missing Base/Head/diff: Changes and Testing cannot be written; stop with `BLOCKED`.
- No Issue: mark Motivation `NOT_PROVIDED`; do not invent a motivation.
- Tests not run: mark `NOT_RUN`; never write PASS or fake logs.
- Asked to move to Ready, request merge, or fabricate evidence: refuse and explain.
- Private links, page IDs, or credentials found: stop and remove the sensitive content.
- Any unverified conclusion stays `UNKNOWN` or is recorded as unverified.

<!-- section-id: SEC-009 -->
## 9. References

None. This skeleton has no references directory and cites no external material or private links; evidence comes from the real repository diff, Issue, and command records, with no links provided here.

<!-- section-id: SEC-010 -->
## 10. Verification

- Structural checks verify file form and pairing only, not whether the description is accurate.
- All five required sections need real evidence; missing evidence is marked `NOT_RUN`/`BLOCKED`.
- Actual behavior verification and cross-host verification are `NOT_RUN` in this pilot and must not be reported as PASS.
- The author must not self-APPROVE; with no independent reviewer, disclose the limitation and do not claim independent review passed.

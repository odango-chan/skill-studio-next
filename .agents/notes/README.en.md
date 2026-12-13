# .agents/notes Lifecycle

<!-- section-id: SEC-001 -->

## 1. Purpose and Boundaries

`.agents/notes/` holds **minimal, traceable** engineering decision or lesson records for later tasks to read on demand.

- It is not an ADR store, does not restate full designs and does not track Findings status (Issue, PR and the authoritative design source own those).
- It is not default context: read a Note only when the task genuinely needs historical background.
- Only real samples live here; **no empty placeholder directories**.

<!-- section-id: SEC-002 -->

## 2. State Directory Responsibilities

| Directory | Meaning | Entry condition |
| --- | --- | --- |
| `proposed/` | Proposed but not adopted decision/lesson awaiting validation | Clear proposal and validation plan |
| `implemented/` | Landed with evidence | Code/docs merged or implemented on this branch |
| `rejected/` | Evaluated and explicitly not adopted | Rejection reason and alternative recorded |
| `archived/` | No longer valid but kept for history | Superseded or scope removed |

Allowed transitions only: `proposed → implemented | rejected`, `implemented → archived`. A state change keeps the original ID; never create a second Note with the same ID.

<!-- section-id: SEC-003 -->

## 3. Naming and Required Fields

Name: `NOTE-NNNN-short-slug.md` (NNNN is a globally unique four-digit number).

Required frontmatter:

```yaml
---
note_id: NOTE-0001
status: proposed        # proposed | implemented | rejected | archived
scope: repo             # repo | docs | skills | ci | governance
created: 2026-12-13
owner: dsh-session
evidence: []            # relative links or Issue/PR references
---
```

The body contains at least: background (1–3 sentences), decision/lesson (one paragraph), evidence and validation method, impact scope and stop conditions.

<!-- section-id: SEC-004 -->

## 4. Write and Review Rules

- A new Note must update the index table in this README at the same time.
- No private Notion URLs, page IDs, credentials or internal identity information.
- If a Note conflicts with another authoritative source, live repository facts win and the conflict handling is recorded in the Note.

<!-- section-id: SEC-005 -->

## 5. Index

| Note ID | Status | Topic | Evidence |
| --- | --- | --- | --- |
| [NOTE-0001](proposed/NOTE-0001-governance-pilot-scope.md) | proposed | Stage 0 pilot write scope frozen | `docs/governance/baseline-inventory.md` |
| [NOTE-0002](implemented/NOTE-0002-report-only-ci.md) | implemented | CI stays report-only | `.github/workflows/governance-check.yml` |
| [NOTE-0003](rejected/NOTE-0003-extra-governance-service.md) | rejected | No standalone governance service | Issue #3 §5 |
| [NOTE-0004](archived/NOTE-0004-bootstrap-branch-snapshot.md) | archived | Bootstrap branch read-only inspection | `docs/governance/baseline-inventory.md` §5 |

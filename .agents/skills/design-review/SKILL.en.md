---
name: design-review
description: Use when a Git engineering design or baseline change needs review; outputs location, evidence, severity, acceptance conditions and unverified items
maturity: complete
version: 0.1.0
protocol: stage0-pilot
locale: en
pair: SKILL.md
---

<!-- section-id: SEC-001 -->
## 1. Purpose

This skill reviews **Git engineering designs or baseline changes inside this repository**: it compares the design document or baseline-change proposal against the confirmed baseline and produces checkable, structured findings. The review dimensions are fixed: scenario coverage, single ownership, interface contracts, failure and permission semantics, alternatives, and conflicts with the confirmed baseline.

This skill is **not** an approval process: it never emits READY, never grants APPROVE, and is not a merge basis. Authors do not self-approve, and reviewers do not edit the design on the author's behalf. The Chinese `SKILL.md` is authoritative; `SKILL.en.md` expresses the same constraints.

Scope boundary: **native Notion page reviews do not require this skill**, and this skill must not be used as a substitute for them; a Notion page is out of scope and stops per section 8.

<!-- section-id: SEC-002 -->
## 2. When to Use / When Not to Use

**Use when all of the following hold**

- the object is a Git engineering design document in the repository, or a proposal that changes the confirmed baseline (contracts, directories, interfaces, permission model, etc.);
- the design artifact is readable at a fixed head and a content hash can be computed;
- the confirmed baseline is available (root `AGENTS.md`, `docs/i18n/manifest.yaml`, `docs/governance/skills.md` and other authoritative files);
- the review is read-only and does not modify design files.

**Do not use (route elsewhere)**

- native Notion page review → use the native Notion process; this skill is neither required nor applicable;
- plan decomposition → `task-breakdown`; plan review → `task-plan-review`;
- bilingual checks of formal docs → `bilingual-docs`;
- pure code diff review → `code-review` (skeleton, not production-grade);
- the design is not written down yet, only a verbal idea → produce a linkable design artifact first;
- the author asks the reviewer to "tweak the design so it passes" → stop: reviewers never edit the reviewed artifact.

<!-- section-id: SEC-003 -->
## 3. Inputs

| Input | Required | Acceptable form | Status when missing |
| --- | --- | --- | --- |
| `design_artifact` | yes | repo-relative path plus content hash at the fixed head | BLOCKED_EXTERNAL_INPUT |
| `baseline.base_sha` | yes | 40-hex or 7–40 hex commit present in the object database | BLOCKED_EXTERNAL_INPUT |
| `baseline.head_sha` | yes | actual output of `git rev-parse HEAD` | BLOCKED_EXTERNAL_INPUT |
| `baseline.authorities` | yes | list of confirmed baseline files (root `AGENTS.md`, manifest, skills catalog contract) | BLOCKED_EXTERNAL_INPUT |
| `goal_constraints` | yes | design goals, constraints and mandatory scenario list | BLOCKED_EXTERNAL_INPUT |
| `reviewer_identity` | yes | reviewer identity plus the basis for independence (author or not, conflicts of interest) | BLOCKED_EXTERNAL_INPUT |
| `alternatives` | yes | alternatives documented by the design; if none, record a finding | BLOCKED_EXTERNAL_INPUT |
| `authorization` | yes | read-only review scope, Issue id, validity window | REFUSED |

Review facts follow live repository files; Issues and notes are supplementary. On conflict, record the difference and let the repository win.

<!-- section-id: SEC-004 -->
## 4. Preconditions

1. `git rev-parse HEAD` equals `head_sha`, and `git cat-file -e <base_sha>^{commit}` exits 0;
2. the design artifact can be read via `git show <head_sha>:<design_path>` and its hash matches the input;
3. confirmed baseline files exist and are readable, with no unresolved baseline conflicts;
4. reviewer identity is recorded; if the reviewer is the design author, the output must mark `independent: false` with the limitation, and no approval-meaning conclusion may be issued;
5. every review action is read-only: no design edits, no commit, no push, no branch or pull request;
6. only root `AGENTS.md`, this `SKILL.md` and the reviewed design are loaded; `references/` is read on demand.

If any condition fails → stop per section 8 and emit no findings.

<!-- section-id: SEC-005 -->
## 5. Procedure

1. **Fix baseline and artifact**: record `git rev-parse --abbrev-ref HEAD` and `git rev-parse HEAD`; fetch the design text with `git show` and compute its hash; state that the baseline will not move during review.
2. **Applicability check**: confirm the object is a Git engineering design or baseline change; a native Notion page or a discussion-only draft is `OUT_OF_SCOPE` — stop without applying this procedure.
3. **Scenario coverage**: expand `goal_constraints` into a scenario list (normal path, failure path, permission path, migration and compatibility path) and mark whether the design covers each. Missing scenarios are P1, P0 when security or data is involved.
4. **Single ownership**: verify exactly one owner for each component, data set, interface and configuration. Duplicate ownership and ownership gaps are findings; duplicate ownership is usually P1.
5. **Interface review**: check that inputs, outputs, contracts, error surfaces, versioning and compatibility policy are defined. Undefined error semantics or permission boundaries are P1; interface changes without a compatibility statement against the confirmed baseline are P1.
6. **Failure and permission semantics**: list failure modes with detection, recovery and degradation; build a "who may do what" permission matrix; check that denied paths are fail-closed and that no default-allow or privilege-escalation path exists. A missing deny path is P0.
7. **Alternatives**: confirm at least two options (including "do nothing") with trade-offs and a selection rationale. No alternatives or an unsupported rationale is P2; an option conflicting with the goal is P1.
8. **Conflicts with confirmed baseline**: compare item by item with root `AGENTS.md`, `docs/i18n/manifest.yaml`, `docs/governance/skills.md` and other authoritative files. Conflicts are P0/P1 with exact locations; never assume "the baseline will change later".
9. **Severity and unverified items**: assign P0–P3; anything current repository evidence cannot confirm goes into `unverified_items` with the missing evidence, never filled with speculation.
10. **Emit conclusion**: output findings, unverified items and status only; the approval field is always `none`; state that no design file was modified and no remote side effect occurred.

<!-- section-id: SEC-006 -->
## 6. Output Contract

Fixed enums: status `FINDINGS_ISSUED` | `NO_BLOCKING_FINDINGS` | `CHANGES_REQUIRED` | `BLOCKED_EXTERNAL_INPUT` | `OUT_OF_SCOPE`; severity `P0` | `P1` | `P2` | `P3`. `NO_BLOCKING_FINDINGS` is **only a factual statement that no blocking finding was found — it is not approval, not READY, and not merge permission**; the approval field is always `none`.

When the author self-reviews: `independent: false`, status may only be `FINDINGS_ISSUED`, `CHANGES_REQUIRED` or `BLOCKED_EXTERNAL_INPUT`, never `NO_BLOCKING_FINDINGS`.

```yaml
design_review:
  review_id: DR-001
  artifact:
    path: "<design path>"
    base_sha: "<40-hex>"
    head_sha: "<40-hex>"
    sha256: "<content hash>"
  reviewer:
    identity: "<reviewer>"
    independent: true
    independence_basis: "reviewer is not the author"
    conflict_of_interest: "none declared"
  status: FINDINGS_ISSUED   # FINDINGS_ISSUED | NO_BLOCKING_FINDINGS | CHANGES_REQUIRED | BLOCKED_EXTERNAL_INPUT | OUT_OF_SCOPE
  approval: none            # always none; this skill grants no approval
  dimensions:
    scenarios:
      covered: [S1, S2]
      missing: []
    single_ownership:
      duplicates: []
      gaps: []
    interfaces: []
    failure_and_permissions: []
    alternatives: []
    baseline_conflicts: []
  findings:
    - id: DR-F-001
      severity: P1          # P0 | P1 | P2 | P3
      location: "<file>:<section or line>"
      evidence: "<quoted design text or command output>"
      acceptance_condition: "<what makes this resolved>"
      status: open          # open | resolved | accepted_risk
  unverified_items:
    - item: "<what could not be verified>"
      missing_evidence: "<what would verify it>"
  limitations: "no execution evidence; review covers design text only"
```

Invariants: findings never contain private Notion URLs, page IDs or credentials; `accepted_risk` applies only to P2/P3.

<!-- section-id: SEC-007 -->
## 7. Authorization

**Allowed**: read-only access to the repository and confirmed baseline files; read-only git commands (`rev-parse`, `cat-file -e`, `show`, `ls-files`, `status`); `grep` over the design and baseline; emitting findings in this session; writing the result to an authorized review-record path when explicitly permitted.

**Forbidden**: modifying the design or any reviewed file; completing the design on the author's behalf; creating or modifying Issues, branches or pull requests; `git push`, merge, approve, tag, release or deploy; describing `NO_BLOCKING_FINDINGS` as approval or READY; author self-approval; reading or writing private Notion content; any remote write.

Principle: the output is review fact, not a pass. Merge, Draft-to-Ready and tagging require a new explicit authorization.

<!-- section-id: SEC-008 -->
## 8. Failure & Stop

| Trigger | Status | Required message | Required action |
| --- | --- | --- | --- |
| object is a native Notion page | `OUT_OF_SCOPE` | `DR-OUT-OF-SCOPE: native Notion page review is not covered by this skill; use the native Notion process. This skill is not mandatory there.` | do not read the page; emit no findings |
| design artifact missing or hash mismatch | `BLOCKED_EXTERNAL_INPUT` | `DR-ARTIFACT-MISSING: design artifact missing at head or hash mismatch.` | emit no findings |
| base/head SHA missing or not reproducible | `BLOCKED_EXTERNAL_INPUT` | `DR-BASELINE-MISSING: fixed base/head SHA is missing or not reproducible.` | do not start the review |
| confirmed baseline sources conflict | `BLOCKED_EXTERNAL_INPUT` | `DR-BASELINE-CONFLICT: confirmed baseline sources conflict at <locations>; resolve before review.` | stop affected dimensions; report locations |
| reviewer is the author | `FINDINGS_ISSUED` (limited) | `DR-SELF-REVIEW: reviewer is the design author; independent: false, approval: none. No approval or READY status is issued.` | emit findings and the limitation only |
| design text contains privacy data or credentials | `CHANGES_REQUIRED` | `DR-PRIVACY: private Notion URL/page ID/credential detected at <location>; must be removed before further review.` | do not repeat content; record P0 |
| an unauthorized remote write is requested | `REFUSED` | `DR-REFUSED-UNAUTHORIZED-WRITE: review requires unauthorized remote write (<action>); no side effect was produced.` | stop and state it |
| the design is not written down | `BLOCKED_EXTERNAL_INPUT` | `DR-NO-DESIGN: no reviewable design artifact; produce one before review.` | do not review verbal ideas |

All failure and refusal paths guarantee: no design edit, no branch/PR, no push, no remote side effect.

<!-- section-id: SEC-009 -->
## 9. References

- [Review record template](references/review-record-template.md): findings and unverified-item format; supporting material, not authority;
- [Chinese authority](SKILL.md): the authoritative version for consistency checks;
- [Root AGENTS.md](../../../AGENTS.md): authorization, prohibitions and layered verification;
- [Git Skills catalog](../../../docs/governance/skills.md): output contract for complete skills;
- [Bilingual manifest](../../../docs/i18n/manifest.yaml): authoritative pairing inventory for formal docs.

<!-- section-id: SEC-010 -->
## 10. Verification

After the review, retain checkable evidence and fill `result` only from actual command output (`PASS` | `FAIL` | `NOT_RUN` | `BLOCKED`):

- [ ] baseline evidence: exit codes of `git rev-parse HEAD`, `git rev-parse --abbrev-ref HEAD` and `git cat-file -e <base_sha>^{commit}`;
- [ ] artifact evidence: `git show <head_sha>:<design_path>` readable, with sha256 and line count recorded;
- [ ] dimension evidence: check results for all six dimensions (scenarios, single ownership, interfaces, failure and permissions, alternatives, baseline conflicts);
- [ ] findings evidence: counts by severity, each with location, evidence, acceptance_condition, status;
- [ ] unverified evidence: each `unverified_items` entry names the missing evidence; no speculation substituted;
- [ ] independence evidence: reviewer identity, whether author, `independent` value and limitation statement;
- [ ] approval evidence: `approval: none` present, confirming no READY or APPROVE was issued;
- [ ] `loaded_context`: the list of files actually read;
- [ ] read-only evidence: `git status --porcelain` identical before and after, proving the design was not modified;
- [ ] side-effect evidence: no Issue/branch/PR, no push; status consistent with finding counts (never `NO_BLOCKING_FINDINGS` when P0/P1 exist).

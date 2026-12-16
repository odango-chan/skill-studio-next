# G0.5 Git Skills Catalog and Maturity

<!-- section-id: SEC-001 -->

## 1. Purpose and Loading Model

This document registers the current seven Git Skills (the six Stage 0 pilot skills plus the cross-agent handoff Skill added on 2026-12-16) and defines maturity and loading boundaries.

- Skills are **triggered by task**; never preload all Skills, References or Notes.
- Only the root `AGENTS.md` is always-on; the matched `SKILL.md` is read after routing.
- The Chinese `SKILL.md` is authoritative; `SKILL.en.md` is for consistency checks and English readers.
- Skeleton skills provide a minimal process only, without production-grade validation or automation, and **must not** be used as acceptance evidence or an independent-review basis.

<!-- section-id: SEC-002 -->

## 2. Skill Inventory

| Skill | Maturity | Trigger | Primary output |
| --- | --- | --- | --- |
| `task-breakdown` | complete | New Goal needs decomposition into verifiable tasks | Task Map, dependency DAG, write-scope conflicts, Integration Plan, status |
| `task-plan-review` | complete | A non-plan-author reviews the Task Map | P0–P3 Findings and READY-style status |
| `design-review` | complete | Git engineering design or baseline change | Location + evidence + severity + acceptance condition + unverified items |
| `bilingual-docs` | complete | Formal Git docs added or modified | Bilingual pair, Section IDs, manifest, separated structural/semantic report |
| `code-review` | skeleton | Small-scope diff review | Base/Head/diff record, independence limits (not production-ready) |
| `pr-description` | skeleton | Draft a PR description | Real diff/test-driven five-section description (not production-ready) |
| `github-issue-handoff` | complete | Handoff complex cross-agent implementation work | Self-contained Issue contract, short start prompt, interruption recovery and evidence report |

<!-- section-id: SEC-003 -->

## 3. File Contract

Each skill directory must contain:

```text
.agents/skills/<name>/SKILL.md       # Chinese authority
.agents/skills/<name>/SKILL.en.md    # English pair
.agents/skills/<name>/references/    # optional, read on demand
```

- Frontmatter contains at least `name`, `description`, `maturity`; `name` must equal the directory name.
- Body contains ten ordered sections: Purpose, When to Use / When Not to Use, Inputs, Preconditions, Procedure, Output Contract, Authorization, Failure & Stop, References, Verification.
- Each section is preceded by a stable Section ID: `<!-- section-id: SEC-001 -->` through `SEC-010`; the Chinese and English files must have the same ID set and order.
- References are read on demand; never load every reference file as default context.

<!-- section-id: SEC-004 -->

## 4. Minimum Capability of a Complete Skill

The five complete skills must carry real input, process, output, failure handling and verification contracts:

- Inputs and preconditions are explicit and checkable (real base/HEAD, write scope, authorization boundary).
- The process is executable, not slogans.
- Output is structured (fields or YAML example) with status enums.
- Failure handling states refusal conditions, stop conditions and the no-side-effect guarantee.
- The verification contract states which host evidence must be recorded (command, exit code, loaded_context, result).

<!-- section-id: SEC-005 -->

## 5. Skeleton Skill Limitations

`code-review` and `pr-description` are explicitly `maturity: skeleton`:

- They cover a minimal process with no full automation, no cross-host validation and no independent review mechanism.
- They must not be used to claim "reviewed and approved" or as a merge basis.
- Output produced with a skeleton skill must retain the "not production-ready" statement.

<!-- section-id: SEC-006 -->

## 6. Verification Layers

| Layer | What is verified | Evidence |
| --- | --- | --- |
| V1 | Files and structure exist | This catalog, directory listing |
| V2 | Deterministic checks | `check-skill-structure.mjs` JSON output and exit code |
| V3 | Actual agent behavior | Real host-session skill loading and negative-behavior records |
| V4 | Cross-host differences | DSH vs Codex loading/behavior difference records |
| V5 | Real-task drill | G0.10 task breakdown, independent review and evidence check |

V1/V2 passing does not imply V3/V4 passed; layered evidence lives in `docs/governance/verification.md`. The new `github-issue-handoff` Skill completes V1/V2 in this delivery; real DSH/Codex/Gemini behavior and cross-host drills remain NOT_RUN.

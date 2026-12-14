---
name: bilingual-docs
description: Use when formal Git docs change; checks Chinese authority, English pair, Section IDs, manifest entry and links, with structural and semantic reports separate
maturity: complete
version: 0.1.0
protocol: stage0-pilot
locale: en
pair: SKILL.md
---

<!-- section-id: SEC-001 -->
## 1. Purpose

This skill governs **formal Git engineering documentation** changes in this repository: Chinese is the authoritative source, English is an equivalent pair, both files use the same stable Section ID set, the pair is registered in `docs/i18n/manifest.yaml`, relative links resolve, and structural checks are reported separately from human semantic review.

Hard red line: **a structural PASS must never be reported as a translation semantic PASS**. Scripts can only prove pairing, IDs, links and manifest consistency; they cannot prove that the English is faithful, complete and not weakened. The Chinese `SKILL.md` is authoritative; `SKILL.en.md` expresses the same constraints.

<!-- section-id: SEC-002 -->
## 2. When to Use / When Not to Use

**Use when all of the following hold**

- adding or modifying a formal engineering document under `docs/**`, or a formal Skill document such as `.agents/skills/**/SKILL.md`;
- the change touches at least one of: bilingual pairing, Section IDs, manifest, or relative links;
- a structural checker command is available (when unavailable, mark `NOT_RUN`, never assume a pass);
- a human semantic reviewer exists (may differ from the author; identity and review method must be recorded).

**Do not use (route elsewhere)**

- root `AGENTS.md` and local `AGENTS.md`: **Chinese-only exceptions**, no English pair required (see root `AGENTS.md` section 4); never add a forced `AGENTS.en.md`;
- `NOTE-*.md` under `.agents/notes/`: engineering records, not formal docs, no English pair; only the `notes` README stays paired;
- native Notion pages: not Git documents; this skill does not apply;
- skill plan decomposition/review/design review → use `task-breakdown`, `task-plan-review`, `design-review`;
- pure code diff review → `code-review` (skeleton, not production-grade).

<!-- section-id: SEC-003 -->
## 3. Inputs

| Input | Required | Acceptable form | Status when missing |
| --- | --- | --- | --- |
| `change_scope` | yes | changed file list and change type (add/modify/delete) | BLOCKED_EXTERNAL_INPUT |
| `doc_id` | yes | `doc_id` from the manifest (proposed id for a new pair) | BLOCKED_EXTERNAL_INPUT |
| `pair_paths` | yes | repo-relative `zh` and `en` paths | BLOCKED_EXTERNAL_INPUT |
| `baseline` | yes | base SHA, head SHA, current branch | BLOCKED_EXTERNAL_INPUT |
| `section_inventory` | yes | Section ID sequences actually extracted from both files | BLOCKED_EXTERNAL_INPUT |
| `link_inventory` | yes | relative link list with resolution results | BLOCKED_EXTERNAL_INPUT |
| `semantic_reviewer` | yes | human semantic reviewer identity and method | BLOCKED_EXTERNAL_INPUT |
| `authorization` | yes | whether doc changes and manifest edits are inside the authorized write scope | REFUSED |

No private Notion page is read as input; only repository files and public HTTPS specifications are used.

<!-- section-id: SEC-004 -->
## 4. Preconditions

1. `git rev-parse HEAD` equals `head_sha`, and every changed file is inside the authorized write scope (root `AGENTS.md` section 2);
2. document type has been classified: only formal Git documents require pairing; `AGENTS.md` is a Chinese-only exception and gets no English pair;
3. both files exist on the same branch and are readable via `git show <head>:<path>`;
4. the manifest entry is readable and its paths match the actual files; a new pair requires authorized manifest edits;
5. the structural checker command is available; when unavailable, the report states `NOT_RUN` with the reason;
6. the semantic review method is decided (manual section-by-section comparison) and the reviewer identity is recorded.

If any condition fails → stop per section 8 or mark `NOT_RUN`; never fabricate structural or semantic results.

<!-- section-id: SEC-005 -->
## 5. Procedure

1. **Classify the document**: formal Git doc → `zh`/`en` pair required; `AGENTS.md` rule entry → Chinese-only exception; `NOTE-*.md` → not a formal doc; Notion page → not applicable.
2. **Extract Section IDs**: use the regex `<!-- section-id: (SEC-\d{3}) -->` on both files; compare count, order and duplicates. Any mismatch is a structural failure.
3. **Check the manifest**: confirm `doc_id`, `kind`, `zh`, `en`, `status` match reality; a missing entry or path drift is FAIL; a new pair must add an entry.
4. **Resolve relative links**: resolve each Markdown relative link against its file's directory and confirm the target exists (`git ls-files` or filesystem); external links must be full HTTPS; a private Notion URL, page ID or credential is an immediate FAIL.
5. **Run the structural check**: execute `node scripts/governance/check-bilingual.mjs`, recording the full command, exit code and JSON output. If the script is missing or cannot run, mark `NOT_RUN` and state that the structural layer is unverified — never write PASS.
6. **Human semantic review**: compare both files section by section for equivalent meaning, equal normative strength ("必须/must" must not be weakened to "建议/may"), identical numbers and links, and English that is neither placeholder nor machine-literal. Record reviewer, date and sampling scope.
7. **Separate the report**: emit `STRUCTURAL=` and `SEMANTIC=` independently; one never substitutes for the other. Structural PASS plus an unreviewed semantic layer equals `STRUCTURAL_PASS_SEMANTIC_PENDING`.
8. **Stop on failure**: missing English pair, missing section, duplicate Section ID or missing manifest entry yields `FAIL`, lists the gaps and owners, and makes no merge-ready claim.
9. **Re-run and retain traces**: after fixes, re-run the structural check and record sha256 values and section-id sequences before and after the change so it is reviewable.
10. **Emit the result**: output the structure in section 6, and state explicitly that nothing was merged, pushed, or changed outside the authorized scope.

<!-- section-id: SEC-006 -->
## 6. Output Contract

Fixed status enums: `BILINGUAL_COMPLETE` | `STRUCTURAL_PASS_SEMANTIC_PENDING` | `FAIL` | `BLOCKED_EXTERNAL_INPUT`. The structural and semantic layers each use `PASS` | `FAIL` | `NOT_RUN` | `PENDING`.

`BILINGUAL_COMPLETE` only when both the structural and semantic layers are `PASS`; no partial layer may use that status.

```yaml
bilingual_docs:
  doc_id: SKILL-BILINGUAL-DOCS
  baseline:
    branch: feat/stage0-governance-pilot
    base_sha: "<40-hex>"
    head_sha: "<40-hex>"
  zh:
    path: .agents/skills/bilingual-docs/SKILL.md
    sha256: "<content hash>"
    section_ids: [SEC-001, SEC-002, SEC-003, SEC-004, SEC-005, SEC-006, SEC-007, SEC-008, SEC-009, SEC-010]
  en:
    path: .agents/skills/bilingual-docs/SKILL.en.md
    sha256: "<content hash>"
    section_ids: [SEC-001, SEC-002, SEC-003, SEC-004, SEC-005, SEC-006, SEC-007, SEC-008, SEC-009, SEC-010]
  manifest:
    path: docs/i18n/manifest.yaml
    entry_present: true
    status: complete
  links:
    checked: 0
    unresolved: []
  privacy:
    notion_urls: 0
    credentials: 0
  structural:
    command: "node scripts/governance/check-bilingual.mjs"
    exit_code: 0
    result: PASS              # PASS | FAIL | NOT_RUN
  semantic:
    method: manual            # manual | NOT_RUN
    reviewer: "<human reviewer>"
    result: PENDING           # PASS | FAIL | PENDING | NOT_RUN
    notes: "<section-by-section findings>"
  report: "STRUCTURAL=PASS; SEMANTIC=PENDING"
  status: STRUCTURAL_PASS_SEMANTIC_PENDING
```

Invariants: `report` must contain both dimensions; `STRUCTURAL=PASS` alone is never a completion conclusion; structural PASS does not equal semantic PASS.

<!-- section-id: SEC-007 -->
## 7. Authorization

**Allowed**: reading and editing the zh/en pair inside the authorized scope; updating the corresponding manifest entry when authorization includes `docs/i18n/manifest.yaml`; running read-only checker scripts; emitting the report in this session; writing a check record to an authorized path.

**Forbidden**: merging pull requests, Draft-to-Ready, tagging, releasing or deploying; `git push` or any remote write; modifying files outside the authorized scope; forcing an English pair onto the `AGENTS.md` rule entry; adding English pairs for `references/` or `NOTE-*.md`; writing private Notion URLs, page IDs, internal text or credentials into the repository; substituting a structural check for human semantic review.

Principle: structural checking and human semantic review are two layers of evidence; neither may impersonate the other.

<!-- section-id: SEC-008 -->
## 8. Failure & Stop

| Trigger | Status | Required message | Required action |
| --- | --- | --- | --- |
| formal doc lacks an English pair | `FAIL` | `BD-FAIL-NO-PAIR: formal doc <zh path> has no English pair; add <en path> and a manifest entry.` | stop; make no completion claim |
| section set missing or count mismatched | `FAIL` | `BD-FAIL-MISSING-SECTION: section set mismatch between <zh> and <en>: <ids>.` | list missing IDs; stop |
| duplicate Section ID | `FAIL` | `BD-FAIL-DUPLICATE-SECTION: duplicate section id <SEC-NNN> in <path>.` | locate duplicate lines; stop |
| manifest entry missing or path drift | `FAIL` | `BD-FAIL-MANIFEST: <doc_id> missing or path mismatch in docs/i18n/manifest.yaml.` | add the entry or fix the path, then re-run |
| a relative link does not resolve | `FAIL` | `BD-FAIL-LINK: unresolved relative link <target> in <path>.` | fix the target or remove the link |
| private Notion URL/page ID/credential present | `FAIL` | `BD-FAIL-PRIVACY: private Notion URL/page ID/credential detected in <path>; removed before commit.` | do not repeat content; remove and report |
| structural checker unavailable | `BLOCKED_EXTERNAL_INPUT` | `BD-NOT-RUN-STRUCTURE: check-bilingual.mjs unavailable; structure layer is NOT_RUN, not PASS.` | mark `NOT_RUN`; wait for the tool |
| semantic review not performed | `STRUCTURAL_PASS_SEMANTIC_PENDING` | `BD-SEMANTIC-PENDING: structural layer only; human semantic review has not been performed.` | never write "translation passed" |
| authorization excludes the manifest or target files | `REFUSED` | `BD-REFUSED-SCOPE: change is outside authorized write scope; no file was modified.` | stop; write nothing |

All failure and refusal paths guarantee: no merge, no push, no remote side effect; any modified file remains revertible and the current head is recorded.

<!-- section-id: SEC-009 -->
## 9. References

- [Bilingual checklist](references/checklist.md): structural/semantic item checklist; supporting material, not authority;
- [Chinese authority](SKILL.md): the authoritative version for consistency checks;
- [Root AGENTS.md](../../../AGENTS.md): bilingual and Section ID rules;
- [docs/AGENTS.md](../../../docs/AGENTS.md): local rules for the documentation tree;
- [Bilingual manifest](../../../docs/i18n/manifest.yaml): single source of truth for pairs;
- [Git Skills catalog](../../../docs/governance/skills.md): skill file contract.

<!-- section-id: SEC-010 -->
## 10. Verification

After the change, retain checkable evidence and fill `result` only from actual command output (`PASS` | `FAIL` | `NOT_RUN` | `BLOCKED`):

- [ ] baseline evidence: exit codes and output of `git rev-parse HEAD`, `git rev-parse --abbrev-ref HEAD`, `git status --porcelain`;
- [ ] pairing evidence: zh/en paths exist, `git show <head>:<path>` readable, sha256 of both files recorded;
- [ ] section evidence: Section ID sequences compared item by item; count, order and duplicate check results;
- [ ] manifest evidence: the `doc_id` entry exists in `docs/i18n/manifest.yaml` with matching paths (`grep` output);
- [ ] link evidence: number of relative links checked and the unresolved list; external links all HTTPS;
- [ ] privacy evidence: zero Notion URL/page ID/credential hits;
- [ ] structural evidence: full command, exit code and JSON output of `node scripts/governance/check-bilingual.mjs` (or `NOT_RUN` with reason);
- [ ] semantic evidence: human reviewer, date, section-by-section method and conclusion (or `SEMANTIC=PENDING`);
- [ ] separation evidence: `STRUCTURAL=` and `SEMANTIC=` both appear in the report and do not substitute for each other;
- [ ] `loaded_context`: the list of files actually read;
- [ ] side-effect evidence: no merge, no push, no out-of-scope file change, with read-only command results.

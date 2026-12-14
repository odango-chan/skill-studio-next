# Governance Check Catalog

<!-- section-id: SEC-001 -->

## 1. Purpose and Scope

This document registers the **actual check codes**, trigger conditions and exit-code semantics of the three read-only checks under `scripts/governance/`, so maintainers or agents do not describe governance capability from memory.

- Source of truth: the script source. If this catalog and the source disagree, the source wins and this file must be corrected immediately.
- This file defines no new check and changes no check behavior; adding or removing a check code requires updating this catalog in the same change.
- All three scripts are read-only, network-free and write nothing to the repository.

<!-- section-id: SEC-002 -->

## 2. Shared CLI Contract

```bash
node scripts/governance/<check>.mjs [--root <dir>] [--json] [--quiet]
```

| Exit code | Meaning | Notes |
| --- | --- | --- |
| `0` | Pass | Warnings may exist; no violation was found |
| `1` | Check violation | At least one violation was reported |
| `2` | Usage/IO/internal error | Bad arguments, `--root` is not a directory, a check throwing an exception, an invalid report returned by a check, internal exception |

- `--root <dir>`: repository root under test; defaults to the root derived from the script location.
- `--json`: stdout contains exactly one JSON object (`check`, `root`, `ok`, `violations`, `warnings`, `notes`; bilingual additionally has `semantic_check`).
- `--quiet`: human-readable mode prints only note and RESULT lines.
- Human-readable format: `FAIL <CODE> <path>: <message>`, `WARN ...`, `RESULT: PASS|FAIL (N violations, M warnings)`.

<!-- section-id: SEC-003 -->

## 3. Check One: `check-agent-entry.mjs`

Target: root `AGENTS.md` (the single always-on entry) plus privacy/link rules for governance scope.

| Code | Trigger | Outcome |
| --- | --- | --- |
| `ACT-001` | `AGENTS.md` missing, not UTF-8, or more than 100 lines | violation |
| `ACT-002` | `AGENTS.md` larger than 6144 bytes | violation |
| `ACT-003` | Missing heading containing the project-positioning token | violation |
| `ACT-004` | Missing heading containing the authorization/prohibition token | violation |
| `ACT-005` | Missing heading containing the minimal-context token | violation |
| `ACT-006` | Missing heading containing the docs/language rules token | violation |
| `ACT-007` | Missing heading containing the path/action routing token | violation |
| `ACT-008` | Missing heading containing the Skills navigation token | violation |
| `ACT-009` | Missing heading containing the verification/stop token | violation |
| `ACT-010` | Root `CLAUDE.md` exists | violation |
| `ACT-011` | Fewer than 5 `AGT-NNN` markers, duplicates, or not sequential from `AGT-001` | violation |
| `ACT-012` | Route table missing, header lacks the path/action tokens, or fewer than 8 body rows | violation |
| `ACT-020` | Repository-root recursive scan of text files (extensions `.md`, `.json`, `.yaml`, `.yml`, `.txt`, `.log`, `.mjs`, `.js`, `.cjs`, `.ts`, `.tsx`, `.sh`, `.svg`, `.html`, `.css`, `.xml`, `.toml`; skips `.git`, `node_modules` and symlinks) matching a privacy pattern (private Notion URL, bare page ID in explicit Notion context, credential), or an applicable file exists but cannot be read. Before matching, JSON escapes (`\/`, `\u002F`), percent-encoding and adjacent-line folding are normalised; ordinary 32/40-hex hashes are not treated as page IDs and public `/help/` pages are not private. The only explicit exception is one exact path, `tests/governance/fixtures/agent-entry/private-link/AGENTS.md` (the negative fixture that must embed a synthetic private link for the scanner-hit proof); test sources are not exempt — `tests/governance/*.test.mjs` and `helpers.mjs` are scanned, and synthetic Notion hosts, page IDs and tokens are assembled at runtime | violation |
| `ACT-030` | A relative Markdown link in `AGENTS.md` cannot be resolved | violation |

Scan scope and counts (after the P2-06 allowlist narrowing, measured 2026-12-14): 150 text files, 1 exempted by the allowlist, **149 actually scanned**; root `README.md`, `scripts/`, `.github/`, `docs/`, `.agents/`, `assets/`, `tests/governance/evidence/` and the test sources are all in scope. The recomputation command is in §7. Findings report only `code`/`path`/`line`/`label` and never echo matched content; the single exact-path synthetic negative fixture is exempt and is not a coverage gap.

<!-- section-id: SEC-004 -->

## 4. Check Two: `check-skill-structure.mjs`

Target: `.agents/skills/<name>/SKILL.md` and `SKILL.en.md`.

| Code | Trigger | Outcome |
| --- | --- | --- |
| `SKL-001` | Skill directory lacks `SKILL.md` or `SKILL.en.md`, the file is not UTF-8, or `.agents/skills` does not exist (warning) | violation/warning |
| `SKL-002` | Frontmatter missing/unparseable, or `name`/`description`/`maturity` missing, or `name`/`maturity` empty (an empty `description` is reported by `SKL-005`) | violation |
| `SKL-003` | Frontmatter `name` differs from the directory name | violation |
| `SKL-004` | `maturity` is not `complete` or `skeleton` | violation |
| `SKL-005` | `description` is empty or longer than 200 characters | violation |
| `SKL-006` | `pair` field missing (warning), empty, pointing to a missing file, or outside the same skill directory | violation/warning |
| `SKL-010` | One of the 12 required heading keywords (10 sections: Purpose, When to Use, When Not to Use, Inputs, Preconditions, Procedure, Output Contract, Authorization, Failure, Stop, References, Verification; the last four keywords are checked separately) is missing | violation |
| `SKL-011` | Fewer than 10 `SEC-NNN` markers, duplicates, or not sequential from `SEC-001` | violation |
| `SKL-012` | The `SKILL.en.md` Section ID sequence differs from `SKILL.md` | violation |
| `SKL-013` | A `complete` skill body is too short (zh < 2000 or en < 1500 characters) | violation |
| `SKL-014` | A `skeleton` skill body is too short (zh < 700 or en < 500 characters) | violation |
| `SKL-015` | A skeleton skill lacks its language-specific declaration: Chinese `SKILL.md` must contain "非生产级骨架", English `SKILL.en.md` must contain "not production-ready" | violation |
| `SKL-016` | A relative Markdown link in a skill file cannot be resolved (links inside fenced code blocks are not scanned) | violation |

<!-- section-id: SEC-005 -->

## 5. Check Three: `check-bilingual.mjs`

Target: `docs/i18n/manifest.yaml` and every registered zh/en pair.

| Code | Trigger | Outcome |
| --- | --- | --- |
| `BIL-000` | Manifest missing, not UTF-8, or unparseable | violation |
| `BIL-001` | Schema error: `schema_version` ≠ 1, missing `authority_locale`, empty pairs, missing fields, invalid `kind`/`status`, duplicate `doc_id` | violation |
| `BIL-002` | A registered zh or en file is missing/unreadable | violation |
| `BIL-003` | The en file's Section ID sequence differs from zh, or either file has no Section IDs at all | violation |
| `BIL-004` | Duplicate Section ID inside one file | violation |
| `BIL-005` | Malformed Section ID or not sequential from `SEC-001` | violation |
| `BIL-010` | A relative Markdown link in a paired file cannot be resolved (links inside fenced code blocks are not scanned) | violation |
| `BIL-011` | A privacy pattern (Notion URL, credential) appears in a paired file | violation |
| `BIL-020` | A `docs/**/*.md` file (excluding `*.en.md` and `AGENTS.md`) is not registered in the manifest as a zh path | violation |
| `BIL-021` | An existing Skill `SKILL.md`/`SKILL.en.md` is not registered in the manifest as its zh/en path respectively | violation |
| `BIL-022` | The en path of a `kind: doc` pair does not end with `.en.md` | violation |

Structural checks prove only pair/ID/link/manifest structural consistency. The output always contains:

```text
NOTE STRUCTURE_CHECK_ONLY: translation semantics require separate human review
```

The JSON output contains `"semantic_check": "not_performed"`; **a structural PASS must never be reported as a translation semantic PASS**.

<!-- section-id: SEC-006 -->

## 6. Report-Only CI Behavior

`.github/workflows/governance-check.yml` runs the three scripts and `node --test tests/governance/*.test.mjs` on push (`feat/**`) and pull_request:

- Every check/test step uses `continue-on-error: true` and runs through `scripts/governance/ci-step.sh`: the helper disables `errexit` around the pipeline, reads the real exit code from `${PIPESTATUS[0]}`, **writes the Step Summary (`PASS`/`FAIL` + exit code + failure diagnostics) first and only then exits with that code**; so a failing check still produces a summary and a FAIL is never masked as PASS;
- When check/test steps fail the workflow still succeeds (`continue-on-error` plus a final step that always exits 0); if another step (e.g. checkout, setup-node) itself fails the workflow can still fail, so this is not a guarantee against arbitrary failures;
- **No required status checks are configured and branch protection is not modified**; FAIL is input for human triage only and does not block the PR.
- Real local evidence for both the failure and success paths (under the same `bash --noprofile --norc -e -o pipefail` flags as the GitHub runner) is in `tests/governance/evidence/ci/`.

<!-- section-id: SEC-007 -->

## 7. Running and Evidence

```bash
node scripts/governance/check-agent-entry.mjs
node scripts/governance/check-skill-structure.mjs
node scripts/governance/check-bilingual.mjs
node --test tests/governance/*.test.mjs
```

When recording evidence, keep at least: command, exit code, HEAD SHA, `--json` output or summary, and execution time. CI evidence must match the current Head; an older run must be labelled `stale`.

Privacy-scan coverage recount (read-only):

```bash
node --input-type=module -e "import { listPrivacyScanFiles, PRIVACY_TEXT_EXTENSIONS } from './scripts/governance/check-agent-entry.mjs'; import { walkFiles } from './scripts/governance/lib.mjs'; import path from 'node:path'; const all=walkFiles('.'); const text=all.filter((f)=>PRIVACY_TEXT_EXTENSIONS.has(path.extname(f).toLowerCase())); const scanned=listPrivacyScanFiles('.'); console.log({walked:all.length,text:text.length,scanned:scanned.length,allowlisted:text.length-scanned.length});"
```

<!-- section-id: SEC-008 -->

## 8. Maintenance Rules

- Adding or removing a check code requires updating this catalog in the same change and covering the negative case in tests.
- Changing exit-code semantics requires updating §2, the affected check descriptions and both language files.
- The `code-review`/`pr-description` skeletons are not part of this catalog; they provide a minimal process only and are not governance gates.
- This catalog does not record false-positive history; that evidence lives in `tests/governance/evidence/t23-false-positive.md`.

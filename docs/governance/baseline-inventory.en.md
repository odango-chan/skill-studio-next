# G0.1 Repository Baseline and File-Scope Inventory

<!-- section-id: SEC-001 -->

## 1. Inventory Time and Sources

- Inventory time: 2026-12-13 (local Asia/Shanghai), read from live GitHub state by the DSH host.
- Sources: `gh issue view 3`, `gh pr list --state all`, `git fetch origin`, `git ls-tree origin/main`, `git ls-remote`.
- This file records **point-in-time** facts. Execution follows the actual branch HEAD; this snapshot is not a permanent baseline.

<!-- section-id: SEC-002 -->

## 2. Baseline SHA and Branches

| Item | Value |
| --- | --- |
| Base branch | `main` |
| `origin/main` SHA | `bf4e6680702882d18b70a93565ba11baa5d5d639` |
| Local `main` SHA | `bf4e6680702882d18b70a93565ba11baa5d5d639` (identical) |
| Governance branch | `feat/stage0-governance-pilot` (created from the SHA above) |
| Working tree | Clean, no uncommitted changes |

Remote branches at inventory time:

- `origin/main` → `bf4e668`
- `origin/chore/bootstrap-project-foundation` → `dc1c889` (unapproved legacy work branch, excluded)
- `origin/docs/architecture-diagrams-v06-20261211` → `3f1e9d4` (architecture-diagram work branch, excluded)
- `origin/review/architecture-diagrams-remediation-20261210` (architecture review branch, excluded)
- `origin/archive/architecture-diagrams-20261211` (archive branch, excluded)

<!-- section-id: SEC-003 -->

## 3. Existing Files on `main`

```text
README.md
assets/brand/skill-studio-next-notion-cover.svg
assets/brand/skill-studio-next-notion-icon.svg
```

Conclusion: `main` has **no** root `AGENTS.md`, `.agents/`, `.github/`, `docs/`, `scripts/` or `tests/`. Every file in this pilot is new; no existing product file is rewritten.

<!-- section-id: SEC-004 -->

## 4. Existing Issues and Pull Requests

- Issue #3: engineering entry point for this pilot (OPEN, not closed).
- Issue #1: overall product architecture and Demo First principles (discussion draft, OPEN, excluded).
- PR #2: architecture-diagram redraw Draft PR, head `3f1e9d4`, base `bf4e668`, OPEN and Draft (excluded, not modified).
- No other PR on this topic existed at inventory time.

<!-- section-id: SEC-005 -->

## 5. `chore/bootstrap-project-foundation` Findings

- HEAD `dc1c889`; merge base with `main` is `ed6239c` (repository initialization). It adds 22 files and roughly 3294 lines.
- It mixes architecture, design and governance material (`AGENTS.md`, `docs/architecture/**`, `docs/FD/**`, `docs/plan/**`, and others) and is an unapproved legacy work branch.
- Disposition: **read-only inspection only**. It is not merged, overwritten, wholesale-copied or cherry-picked, and this pilot does not cite its contents, so no unapproved design enters the public repository.

<!-- section-id: SEC-006 -->

## 6. Conflict and Exclusion List

| Object | Disposition | Reason |
| --- | --- | --- |
| `main` | Base only, never written | Authorization forbids modifying the default branch |
| `chore/bootstrap-project-foundation` | Excluded | Unapproved mixed material; migration forbidden |
| Architecture branches / PR #2 | Excluded | Separate work; modification forbidden |
| Local `artifacts/` | Excluded | Untracked local artifacts are not governance scope |
| Business TypeScript / legacy compatibility | Excluded | No product implementation in this pilot |
| GitHub Project / automation | Excluded (NOT_RUN) | Authorization explicitly forbids creation or enablement |
| Private Notion links, page IDs | Forbidden in repo | Public-repository privacy boundary |

<!-- section-id: SEC-007 -->

## 7. Pilot Write Scope (frozen)

Paths allowed to be added or modified:

```text
AGENTS.md
docs/AGENTS.md
docs/governance/**
docs/i18n/manifest.yaml
.agents/skills/**
.agents/notes/**
scripts/governance/**
tests/governance/**
.github/ISSUE_TEMPLATE/**
.github/pull_request_template.md
.github/workflows/governance-check.yml
```

Nothing outside this scope is modified. If execution requires an expansion, stop and report it instead of silently widening scope.

**2026-12-14 Stage 1 authorization note (preserving the historical frozen scope above):** The Owner separately authorized the minimal Stage 1 governance transition and the TypeScript Foundation initialization in PR #5. The preceding path list applies only to the controlled Stage 0 pilot on 2026-12-13; it is no longer the global write scope for newly authorized Stage 1 engineering tasks. Follow root `AGENTS.md` §§1–2 together with the Owner's task-specific authorization. Foundation/theme acceptance and merge decisions remain separate: this note does not mean PR #5 has merged, the theme is implemented, AGOV has become effective, or a release is authorized.

<!-- section-id: SEC-008 -->

## 8. Toolchain and Environment

- Host: DSH (DeepSeek Harness) desktop session, repository as working directory.
- Node.js `v26.10.0`; npm `11.19.1`; pnpm is not used (no package-manager configuration in the repository).
- Git `2.54.0` (Apple Git); GitHub CLI `2.102.0`, authenticated.
- Codex CLI `0.163.0` available (ChatGPT login) for cross-host difference verification.
- Conclusion: reuse built-in `node:test` and ESM scripts; no new build system, dependencies or governance runtime platform.

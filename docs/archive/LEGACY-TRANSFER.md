# Legacy transfer map

## Source and destination

- Source: https://github.com/odango-chan/dsh-skill-studio
- Source final main: 629329635c98b414c6b3db811ee1c96401ee3148
- Destination: https://github.com/odango-chan/skill-studio-next
- New repo initial bootstrap commit: ed6239c708d6fc1889c3b48018cda81a11c0be62

## What is carried forward

- A/B product-line boundary and Package Explorer / Skill Python split.
- Public Extension API v1, Dependency declaration / Lock / Snapshot / Manifest / Digest contract, Extension IDs and packaging rules.
- ADR-0004 and Demo Gates 1–4.
- F07 Package & Dependency Lifecycle and SR-008 import/export design references.
- CA Mode and Execution Explorer references retained for B-line context.
- Host-specific preview rules: DSH Web native Dock Document Preview vs VS Code native Markdown Preview on demand.
- The old repository's PR, Issue, code and GUI evidence remain available at the source URL; the new repo does not claim those tests as Next implementation evidence.

## Deliberately not migrated

- Old JavaScript runtime/client code and legacy POC code are not copied as implementation.
- No compatibility layer or automatic migration.
- No DSH runtime dependency is introduced into Package Explorer or Skill Python.
- Schema-to-Python generation and Extension-owned Procedure generation remain deferred/out of scope.

## Old repository final convergence

- PR #24 merged the A-line architecture (squash commit 2cd4b586375f167bf1f4880d1d32795f61f7db7b).
- PR #33 merged the host-specific design reconciliation and archive handoff (squash commit 629329635c98b414c6b3db811ee1c96401ee3148).
- PR #17 and #22 were closed as superseded after their useful content was integrated into PR #33.
- All four remaining old-repository branch refs point to the same final main SHA 629329635c98b414c6b3db811ee1c96401ee3148. No divergent branch head remains.
- Old repository is archive-ready, but its GitHub Archive setting is not yet confirmed as enabled.

## Active follow-ups to carry

- [Issue #16 — DSH Chat lifecycle edges](https://github.com/odango-chan/dsh-skill-studio/issues/16)
- [Issue #29 — Reaper service identity / PID recovery](https://github.com/odango-chan/dsh-skill-studio/issues/29)
- [Issue #30 — shared Theme / Typography / corner radius / Markdown table design](https://github.com/odango-chan/dsh-skill-studio/issues/30)
- [Issue #31 — DSH Workspace follows active VS Code Workspace](https://github.com/odango-chan/dsh-skill-studio/issues/31)
- [Issue #20 — overall architecture parent](https://github.com/odango-chan/dsh-skill-studio/issues/20)
- [Issue #23 — Package Explorer / Skill Python architecture](https://github.com/odango-chan/dsh-skill-studio/issues/23)

The A-line first vertical slice takes priority. B-line follow-ups remain separately scoped and must not delay Package Explorer.

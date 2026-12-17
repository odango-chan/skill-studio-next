# FD-C-01 IR-07 concurrency / IR-06 close-only remediation evidence

- Source commit: `6f9c96faf413ead2381b21e9f0b5644520441cd0`
- Branch: `feat/fd-c-01-dsh-vscode`
- Worktree: clean source tree at run time (evidence outputs excluded)
- Baseline launcher: DSH `0.2.2-rc.5`, pinned through `SSN_DSH_LAUNCHER`
- Environment: Windows x64, Node `v24.18.0`, pnpm `10.34.10`, VS Code `1.150.0`

The canonical evidence files under `extensions/dsh-for-vscode/evidence/` are
left unchanged. This directory is the additive record for the IR-07 concurrency
and IR-06 close-only remediation round.

## Commands and results

| Command | Result |
|---|---|
| `pnpm run check` | PASS — 25 test files / 373 tests, typecheck, Biome (102 files), extension build, cross-process concurrency check (4/4), smoke build and theme checks |
| targeted `vitest run` for `launcher-stop.test.ts`, `manager-start-failure.test.ts`, `record-merge.test.ts`, `manager-concurrency.test.ts` | PASS — 4 files / 47 tests |
| `pnpm run test:extension-concurrency` | PASS — 4/4 |
| `pnpm run test:extension-lifecycle` | PASS — 15/15 |
| `pnpm run test:extension-host` | PARTIAL — 24/28 passed, 4 BLOCKED |

## Two-Manager cross-process results

`instance-concurrency.json` records real two-process runs. Each worker creates
its own `DshInstanceManager` against one shared Registry directory and uses the
real per-instance claim backend (Windows named mutex on this run), rather than
the in-process re-entrant simulation used by unit tests:

- `CONC.01` Manager B's `CLEANUP_PENDING` / `lastStopAttempt` update survives
  Manager A's stale identity merge after A waited on the cross-process claim.
- `CONC.02` Manager A does not recreate a record Manager B already removed
  while holding the claim.
- `CONC.03` a claim-blocked Manager performs no save, spawns no second instance
  and retains its complete in-memory identity.
- `CONC.04` two Managers racing `stopRecord` issue exactly one kill (3
  iterations, one kill in every iteration).

`pnpm run check` runs the same script with `--no-evidence`, so Windows and
Ubuntu CI execute the cross-process scenarios with their native claim backend
(named mutex or lease fallback).

## Remaining non-PASS states

- `vscode-host.json` PARTIAL: `HOST.C3.07`, `HOST.C3.08`, `HOST.C3.09` and
  `HOST.S5.03` are BLOCKED by the documented host-harness / B-side prerequisites.
  These states are retained from the acceptance script and are not converted to
  PASS.

## Files

- `instance-concurrency.json`: cross-process two-Manager claim-contention runs.
- `instance-lifecycle.json`: real DSH C1 lifecycle run.
- `vscode-host.json`: real VS Code Extension Host run.
- `targeted-vitest.json`: targeted unit/regression run (paths repo-relative).
- `verification.json`: aggregated round verification summary and provenance.
- `SHA256SUMS`: hashes of the files in this directory.

# FD-C-01 IR-07-F03/F04/F05 concurrency ownership remediation evidence

- Source commit: `845693ae0080216e5871643637d9741bea5b3b6b` (core implementation `2542f5e`, tests/acceptance scripts `845693a`)
- Branch: `feat/fd-c-01-dsh-vscode`
- Worktree: clean source tree at every recorded run (evidence outputs excluded)
- Baseline launcher: DSH `0.2.2-rc.5`, pinned through `SSN_DSH_LAUNCHER`
- Environment: Windows x64, Node `v24.18.0`, pnpm `10.34.10`, VS Code `1.150.0`
- Real claim backend on this run: Windows named mutex (`win32-mutex`)

This directory is the additive record for the IR-07 follow-up round. The
canonical evidence files under `extensions/dsh-for-vscode/evidence/` and all
earlier `ir-remediation-*` directories are left unchanged.

## Scope

| Item | Root cause | Fix |
|---|---|---|
| IR07-F03 | `restoreOwnedHost()` selected a record before the claim and only re-read it after acquiring the claim; it did not rerun the ownership decision, so a window that lost the race could adopt a record another live window had just taken over. | After the claim, the fresh record is rechecked for instanceId, owner, workspace key, retired state, and (via `canAdopt()`) windowId + fresh owning-window liveness + heartbeat staleness. UNKNOWN liveness stays fail-closed. Same-window Extension Host reload and dead-original-window takeover remain allowed. The outer claim is also threaded explicitly through nested recovery/stop helpers. |
| IR07-F04 | `claim.ts` kept one process-wide `heldByThisProcess` map and treated any second acquisition in the same process as re-entrant, so two independent async tasks shared one critical section. | Re-entrancy is now explicit: a nested acquisition must present the held handle through `nestedIn`; an absent, stale, or foreign handle falls through to (or is refused by) the real backend. Independent same-process tasks now serialize on the Windows mutex or lease, and a nested release never frees the outer claim. |
| IR07-F05 | `Manager.stop()` released the claim inside `stopRecord()` and then might call `launchedHost.stop()`; `killed === true` was also accepted as a reason to touch the launcher even before exit was confirmed. | `Manager.stop()` acquires one claim, runs `stopRecord()` under it (`heldClaim`), and only when `exitConfirmed === true` still holds the claim does it re-read ownership and stop the launcher child under the same claim. `DshHostProcess.stop()` accepts an `assertClaim` fence before every wrapper/service kill so a mid-stop claim loss stops further destructive steps. A lost/blocked claim or an unconfirmed exit skips the launcher stop; the no-record startup-failure cleanup path is unchanged. |

## Commands and results

| Command | Result |
|---|---|
| `pnpm run check` | PASS — 26 test files / 392 tests, typecheck, Biome (103 files), extension build, cross-process concurrency check (6/6), smoke build and theme checks |
| targeted `vitest run` for `claim`, `launcher-stop`, `manager-concurrency`, `manager-stop-claim`, `manager-stop-semantics`, `manager-start-failure`, `record-merge` | PASS — 7 files / 76 tests |
| `pnpm run test:extension-concurrency` | PASS — 6/6 on the real claim backend |
| `pnpm run test:extension-lifecycle` | PASS — 15/15 |
| `pnpm run test:extension-host` | PARTIAL — 24/28 passed, 0 failed, 4 BLOCKED |

## Cross-process F03/F05 proof

`instance-concurrency.json` records real child-process runs, each worker creating
its own `DshInstanceManager` against one shared Registry and the real claim
backend (no mocked claim):

- `CONC.05`: Manager B adopts the orphaned window-A record while Manager C has
  already read the old record and is waiting for the claim. B's adoption wins,
  releases the claim, and C reads the fresh `.window-b / 2222` record, revalidates
  it, and is refused. The recorded run shows `bAdopt=adopted`, `cAdopt=none`,
  `bStillOwns=true`, final Registry `windowId=window-b`,
  `windowProcessId=2222`, `state=running`, zero kill-log entries, and no second
  instance started. C's later stop and janitor attempts both leave the record.
- `CONC.06`: two independent processes race `Manager.stop()` on one record; the
  real claim serializes them so exactly one kill is issued in each of 2
  iterations.

The existing `CONC.01`–`CONC.04` scenarios (stale merge, deleted record,
claim-blocked start, `stopRecord` race) also pass.

## Unit/regression coverage

- `claim.test.ts` (9): real-backend serialization of two independent async
  tasks; explicit nested acquisition; inner and outer exception release; unrelated
  instance ids; invalid re-entrancy handles.
- `manager-concurrency.test.ts` (11): F03 B/C-style adoption race with fresh
  window-PID revalidation, UNKNOWN liveness, same-window reload, record deleted
  while waiting for the claim, and F04 same-process lifecycle serialization.
- `manager-stop-claim.test.ts` (7): blocked claim, `killed` but unconfirmed exit,
  coordinated launcher stop, claim stolen after `stopRecord`, launcher-instance
  mismatch, no-record startup cleanup, and unproven service exit.
- `launcher-stop.test.ts` (20): existing launcher identity/service verification
  plus claim-fence tests before wrapper and service kills.
- `manager-start-failure.test.ts` (14), `manager-stop-semantics.test.ts` (6),
  `record-merge.test.ts` (9): prior IR-01/IR-02/IR-06/IR-07 regressions preserved.

## Remaining non-PASS states

`vscode-host.json` is PARTIAL with the same four documented BLOCKED states:

- `HOST.C3.07` real multi-root window folder-change event (host harness)
- `HOST.C3.08` real DSH/ca-mode client-hook end-to-end (B side)
- `HOST.C3.09` live DSH workspace sync without a restart (active root change)
- `HOST.S5.03` editor-driven live theme/font sync (B side)

These are retained from the acceptance script and are not converted to PASS. The
previous rounds' unrelated blocked/NOT_RUN items remain as recorded there.

## Local environment note

`pnpm run check:governance` (not part of `pnpm run check`) was attempted locally:
59/63 tests passed, 3 were skipped, and 1 failed because this Windows host denied
symlink creation in `tests/governance/agent-entry.test.mjs` (`EPERM`). The
governance workflow is report-only and runs on `ubuntu-latest`; this failure is
recorded as environmental on this host, not as a code result.

## Files

- `instance-concurrency.json`: real two-process concurrency runs (6/6).
- `instance-lifecycle.json`: real DSH C1 lifecycle run (15/15).
- `vscode-host.json`: real VS Code Extension Host run (24 PASS / 4 BLOCKED → PARTIAL).
- `targeted-vitest.json`: targeted unit/regression run (7 files / 76 tests).
- `verification.json`: aggregated verification summary and provenance.
- `SHA256SUMS`: hashes of the files in this directory.

# PR #10 Round 4 dependency diagnostic contract (candidate, `OWNER_DECISION_REQUIRED`)

This document records the round-4 implementation and test facts for
`DependencyInfo.diagnosticCode`. It does not approve or freeze the public
contract, does not modify FD-A-01 v0.5 or FD-A-02 v0.8, and does not introduce a
public alias. The historical round-3 inventory
`r3-dependency-diagnostics-inventory.md` is retained unchanged.

## 1. Contract positions still visible in the design

- FD-A-01 v0.5 §3.6 declares `DependencyInfo.diagnosticCode?: ExplorerErrorCode`.
- FD-A-01 §3.9 and the historical `skillc.resolver/v0.1` contract require
  per-dependency resolver diagnostics such as `DEPENDENCY_UNLOCKED`,
  `LOCKED_SNAPSHOT_MISSING`, `LOCKED_SNAPSHOT_CORRUPT`, `GIT_*` and
  `LOCK_SOURCE_MISMATCH`. Those are not all members of `ExplorerErrorCode`.
- API-call failures (`NO_WORKSPACE`, `OUTSIDE_WORKSPACE`,
  `UNSUPPORTED_SCHEME`, `NOT_FOUND`, `NOT_READABLE`, `INVALID_PACKAGE`,
  `PROJECT_CONFIG_INVALID`, `LOCKED_SNAPSHOT_MISSING`,
  `LOCKED_SNAPSHOT_CORRUPT`) stay `ExplorerErrorCode` and are thrown by the
  public methods.

## 2. Current behavior retained in round 4

`DependencyInfo.diagnosticCode` remains typed as the existing
`DependencyDiagnosticCode`; its name, spelling and optionality are unchanged.
The candidate is therefore a **superset-compatible retained behavior**, not a
claim that the type conflict is resolved.

| Input | Public observable result | Handling |
| --- | --- | --- |
| Valid Project, no declarations | `getDependencies(projectUri)` returns `[]` | Existing behavior; covered by API/host tests |
| Declaration has no Lock entry | One `BLOCKED` entry; `DEPENDENCY_UNLOCKED` | Per-entry, does not throw |
| Missing store/file | One `BLOCKED` entry; `LOCKED_SNAPSHOT_MISSING` | No `snapshotUri`; Inspect shows the code/message |
| Git `resolvedRevision` is not 40 lowercase hex | One `BLOCKED` entry; `GIT_REVISION_NOT_PINNED` | No `GIT_COMMIT_NOT_PINNED` alias is added |
| Lock source or kind differs from declaration | One `INVALID_PROJECT` entry; `LOCK_SOURCE_MISMATCH` | Valid siblings remain queryable |
| Snapshot digest/bytes/manifest differ | One `CORRUPT` entry; `LOCKED_SNAPSHOT_CORRUPT` | No `snapshotUri`; does not expose snapshot as valid |
| Declaration/Lock shape, duplicate id, orphan Lock, lock version invalid | `getDependencies` throws `PROJECT_CONFIG_INVALID`; UI shows `INVALID_PROJECT` at the Project root | No fictional alias; valid Project resources remain listable |

The single runtime vocabulary source is `extensions/package-explorer/src/types.ts`
(`EXPLORER_ERROR_CODES`, `DEPENDENCY_DIAGNOSTIC_CODES`,
`isExplorerErrorCode`, `isDependencyDiagnosticCode`); `api.ts` consumes those
guards instead of maintaining a second literal list.

## 3. Remaining Owner decision

The Owner still needs to choose the public field type and vocabulary:

1. Keep `DependencyDiagnosticCode` (or make that superset explicit in a new FD
   revision), so resolver-only codes remain representable; or
2. Restrict `diagnosticCode` to `ExplorerErrorCode`, which requires deciding how
   `DEPENDENCY_UNLOCKED`, `GIT_REVISION_NOT_PINNED`,
   `LOCK_SOURCE_MISMATCH` and related per-dependency conditions are represented
   for A2.

The historical name difference (`GIT_COMMIT_NOT_PINNED` versus the current
`GIT_REVISION_NOT_PINNED`) and the historical unreachable-vs-current per-entry
`LOCK_SOURCE_MISMATCH` reachability remain disclosed; no compatibility alias is
silently added.

## 4. Verification added in round 4

- `tests/package-explorer/unit/api.test.ts` — "R4 real declaration/Lock read to
  public projection": calls `readDependencies` on the real `root-h-dependencies`
  declaration/Lock object with added unpinned Git, source mismatch, kind
  mismatch and unlocked entries, then asserts the public `getDependencies`
  projection; a separate real `root-m-orphan-lock` case asserts
  `PROJECT_CONFIG_INVALID` with no fictional alias and readable resources.
- `tests/package-explorer/unit/tree-contract.test.ts` — status-specific context
  values and Project-level INVALID_PROJECT without aliases.
- `tests/package-explorer/host/multi-root.cjs` — real Windows host READY/BLOCKED/
  CORRUPT, single-entry source mismatch (A2 fixture), orphan-Lock and resource
  isolation; `tests/package-explorer/a2-host/index.cjs` asserts the consumer
  sees `LOCK_SOURCE_MISMATCH` without branching on `instanceof`.

Tests prove the current behavior only. They do not replace Owner approval of
the public diagnostic contract.

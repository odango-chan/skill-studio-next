# R3 · Dependency diagnostic vocabulary inventory (`OWNER_DECISION_REQUIRED`)

This is a factual inventory for round 3 of PR #10
(`odango-chan/skill-studio-next`, branch `feat/package-explorer-a1-20261215`).
It does **not** modify FD-A-01 or FD-A-02, does **not** freeze the
`DependencyInfo.diagnosticCode` contract, and does **not** introduce a new
public diagnostic code. The Owner decision remains open.

Design baseline checked: FD-A-01 v0.5 (Draft) §3.6 / §3.9 and FD-A-02 v0.6
(Draft) §3.3 / T09; historical `skillc.resolver/v0.1` contract
(`dsh-skill-studio` commit `2cd4b58`,
`docs/architecture/dependency-contract.md`).

## 1. `ExplorerErrorCode`

Defined in FD-A-01 v0.5 §3.6 and in `src/types.ts`:

```ts
type ExplorerErrorCode =
  | "NO_WORKSPACE"
  | "OUTSIDE_WORKSPACE"
  | "UNSUPPORTED_SCHEME"
  | "NOT_FOUND"
  | "NOT_READABLE"
  | "INVALID_PACKAGE"
  | "PROJECT_CONFIG_INVALID"
  | "LOCKED_SNAPSHOT_MISSING"
  | "LOCKED_SNAPSHOT_CORRUPT";
```

FD-A-02 v0.6 §3.3 repeats this list for A2 error handling. FD-A-01 v0.5 §3.6
also declares `DependencyInfo.diagnosticCode?: ExplorerErrorCode`. That
declared type cannot carry the resolver-only codes currently used in §3.9
semantics (§2 below).

## 2. Current `DependencyDiagnosticCode`

Defined in `src/types.ts` and used for `DependencyInfo.diagnosticCode` in
`src/api.ts`:

```ts
type DependencyDiagnosticCode =
  | "DEPENDENCY_UNLOCKED"
  | "GIT_REVISION_NOT_PINNED"
  | "LOCKED_SNAPSHOT_MISSING"
  | "LOCKED_SNAPSHOT_CORRUPT"
  | "LOCK_SOURCE_MISMATCH"
  | "ORPHAN_LOCK"
  | "DUPLICATE_DEPENDENCY_ID"
  | "DEPENDENCY_LOCK_INVALID"
  | "PROJECT_CONFIG_INVALID";
```

Current reachability through the public `getDependencies()` API
(`src/dependencies.ts`):

- `DEPENDENCY_UNLOCKED`: per-dependency `BLOCKED`, reachable when a
  declaration has no Lock entry.
- `GIT_REVISION_NOT_PINNED`: per-dependency `BLOCKED` for a `git` source
  whose `resolvedRevision` is not a full 40-character commit SHA.
- `LOCKED_SNAPSHOT_MISSING`: per-dependency `BLOCKED` when the store
  directory, manifest or a locked file is missing.
- `LOCKED_SNAPSHOT_CORRUPT`: per-dependency `CORRUPT` for links/invalid
  paths/unreadable entries, size or digest mismatch, manifest mismatch, or
  manifest/file/snapshot verification failure. (Round 3 P2-02 makes
  "unreadable" explicitly `CORRUPT` rather than `BLOCKED`.)
- `LOCK_SOURCE_MISMATCH`: per-dependency `INVALID_PROJECT` when the Lock
  entry's `kind` or `source` differs from the declaration; the rest of the
  list is still returned.
- `ORPHAN_LOCK`, `DUPLICATE_DEPENDENCY_ID`, `DEPENDENCY_LOCK_INVALID`,
  `PROJECT_CONFIG_INVALID`: Project-level configuration failures
  (`configInvalid: true`); `getDependencies()` throws
  `PROJECT_CONFIG_INVALID` and returns no fictional alias.
- `ORPHAN_LOCK` is therefore not a `DependencyInfo.diagnosticCode` in the
  current public projection (Project-level only).

## 3. Historical `GIT_COMMIT_NOT_PINNED`

The historical `skillc.resolver/v0.1` contract lists
`GIT_COMMIT_NOT_PINNED` as a reachable resolver diagnostic: a `git` source
whose `resolvedRevision` is missing or not a complete 40-character commit SHA.
It maps to `BLOCKED`.

## 4. Current `GIT_REVISION_NOT_PINNED`

The current A1 code and tests use `GIT_REVISION_NOT_PINNED` for the same
condition (see `src/dependencies.ts` and
`tests/package-explorer/unit/dependencies.test.ts`). This naming differs
from the historical `GIT_COMMIT_NOT_PINNED`. Round 3 did not rename it
unilaterally; the existing runnable test still asserts the current spelling.

## 5. `LOCK_SOURCE_MISMATCH` reachability difference

Historical contract: `readProjectConfiguration` / strict project
configuration validation rejected a Lock entry whose `kind` or `source`
differed from the declaration (and rejected orphan Lock entries) before the
resolver's own branches ran. The old resolver's `LOCK_SOURCE_MISMATCH` and
`ORPHAN_LOCK` branches were therefore **unreachable**; the external result
was a project-level `PROJECT_CONFIG_INVALID` / `ERROR`.

Current A1 implementation: the declaration list is parsed first, then a
per-declaration Lock entry with a different `kind` or `source` produces a
single per-dependency `INVALID_PROJECT` carrying
`LOCK_SOURCE_MISMATCH`, while `configInvalid` remains `false` and the
remaining dependencies stay visible. This is a deliberate round-2
resolution of the isolated entry, but it is a **reachability difference**
from the historical resolver. Orphan Lock remains Project-level
`PROJECT_CONFIG_INVALID` (not the historical unreachable resolver branch).

## 6. Actual impact on A2

The A2 consumer (`tests/fixtures/package-explorer-a2-consumer/src/extension.ts`)
types `diagnosticCode?: string` structurally and branches on returned string
values; it does not use `instanceof` or import A1 internals. Its real-host
acceptance currently asserts:

- `blocked-demo` → `LOCKED_SNAPSHOT_MISSING`
- `corrupt-demo` → `LOCKED_SNAPSHOT_CORRUPT`
- `invalid-demo` → `LOCK_SOURCE_MISMATCH` (single `INVALID_PROJECT` entry)
- an orphan-Lock Project → `getDependencies()` throws
  `PROJECT_CONFIG_INVALID`, no fictional alias.

Consequences of an Owner choice:

- If `DependencyInfo.diagnosticCode` is restricted to `ExplorerErrorCode`,
  `LOCK_SOURCE_MISMATCH` (and `DEPENDENCY_UNLOCKED`,
  `GIT_REVISION_NOT_PINNED` / `GIT_COMMIT_NOT_PINNED`, etc.) has no
  representation. A2 must change its mapping/assertions for the
  `invalid-demo` case and any other resolver-only code it observes.
- If the resolver vocabulary is kept (or a unified union is declared), A2
  already consumes the current strings, but the exact name
  (`GIT_REVISION_NOT_PINNED` vs historical `GIT_COMMIT_NOT_PINNED`) and
  reachability of `LOCK_SOURCE_MISMATCH` still need an explicit contract
  decision.
- A2 does not currently observe a git-source dependency, so the
  `GIT_*` naming choice does not change its current fixture run, but it
  changes the public contract text it relies on.

## Status

- **OWNER_DECISION_REQUIRED**: choose the public diagnostic-code type /
  vocabulary and confirm whether `LOCK_SOURCE_MISMATCH` is a reachable
  per-dependency state. Do not treat the current `DependencyDiagnosticCode`
  spelling, `LOCK_SOURCE_MISMATCH` reachability, or the current A2 assertion
  set as contract acceptance until the Owner decides.
- Existing runnable unit/A2 tests were retained in round 3; they prove the
  current behavior, not that the unresolved vocabulary is accepted.
- No FD-A-01 / FD-A-02 text was edited for this item.

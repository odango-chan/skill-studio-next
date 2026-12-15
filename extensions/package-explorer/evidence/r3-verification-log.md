# SKILL Package Explorer (A1) — Round 3 corrective remediation evidence

This file records the round-3 corrective remediation for PR #10
(`odango-chan/skill-studio-next`, branch `feat/package-explorer-a1-20261215`).
Round-1 evidence remains in [`verification-log.md`](./verification-log.md) and
round-2 evidence remains in
[`round2-verification-log.md`](./round2-verification-log.md); the round-2 raw
reports are replaced only by the fresh round-3 runs of the same
`host-acceptance-report.json` and `a2-consumer-report.json`.

## 0. Baseline and metadata

| Fact | Value |
|---|---|
| Repository | `odango-chan/skill-studio-next` |
| Branch / PR | `feat/package-explorer-a1-20261215` / PR #10 — **OPEN + Draft** |
| Baseline Head (before round 3) | `b87f94fc455418f4385cf6b5edd9e8389f3d010a` |
| Remediation code commit | `49e641e781fe07441d777b9403c0e51c56cd3a91` |
| Evidence commit / final head | the PR #10 head containing this file (see PR body) |
| Recorded at | 2026-12-15 (Asia/Shanghai) |
| Host OS | Windows 10.0.26300 (real Windows desktop) |
| Node.js / pnpm / TypeScript | v24.18.0 / 10.34.10 / 5.9.3 |
| VS Code under test | 1.150.0 (real `Code.exe`, isolated profile + extensions dir) |

### Design baseline (re-exported from Google Drive for round 3, not modified)

The two current design originals were exported from Google Drive on
2026-12-15 and used directly for this round. No design document was modified.
URLs, retrieval times, byte lengths, SHA-256 of the exported UTF-8 text and the
sections actually used are recorded in
[`design-baseline.json`](./design-baseline.json).

| Document | Version / status / modified | Retrieved at | UTF-8 bytes | SHA-256 (exported text) |
|---|---|---|---|---|
| FD-A-01 Package Explorer | 0.5 · Draft · 2026-12-15 | 2026-12-15T19:56:00+08:00 | 45,247 | `4BD607DF72F07BB1D6E9E4E824E27C169ECB40FF51FE06E6D53D9A0E285C1C7D` |
| FD-A-02 Skill Python | 0.6 · Draft · 2026-12-15 | 2026-12-15T19:55:48+08:00 | 41,644 | `50A8B9217C239FA7DD3BFDAB8F8F59DD9F8582D3D538117B66DACABAA28B5D53` |

FD-A-01 §3.6 is the A1 Public API type baseline. FD-A-02 v0.6 §3.3 / T09 was
re-read for this round and explicitly confirms: `listPackages()` with no
arguments enumerates the current local `file:` Workspace Folders in order,
`listPackages(workspaceUri)` accepts only a Folder URI that completely matches
the current `workspaceFolders`, and `getDependencies(projectUri)` requires the
current Workspace Folder URI. The historical `skillc.resolver/v0.1` contract
(`dsh-skill-studio` commit `2cd4b58`,
`docs/architecture/dependency-contract.md`) was consulted only for the
dependency diagnostic comparison; it is not the current Next design.

## 1. Findings → fixes and closure evidence

| Finding | Fix location | Round-3 closure evidence |
|---|---|---|
| **P1-01** Strict Workspace Folder identity | `src/api.ts`: new `resolveProjectFolder` requires exact Folder URI equality (`folder.uri.toString() === uri.toString()`) for `listPackages(workspaceUri)`, `listResources(packageUri)`, `getDependencies(projectUri)`; external `resolveResource` keeps physical-path ownership via `findOwningFolder` and controlled link walking. | `tests/package-explorer/unit/api.test.ts`: real junction alias URI → `OUTSIDE_WORKSPACE` for all three Project APIs; original Folder URI accepted; removed Folder URI → `OUTSIDE_WORKSPACE` while another Folder remains. Real host multi-root removal/read-only still PASS; host paths use the Windows 8.3 temporary root and remain supported. |
| **P1-02** Local `file:` Workspace boundary | New `src/workspace-scope.ts` (`isLocalFileWorkspaceFolder`, `localFileWorkspaceFolders`); `src/service.ts` uses it for folder registration, watcher creation, scan entry (`scanFolder`/`readDependenciesSafe`), configuration/workspace-folder events and `listFolders`; `src/api.ts` filters local folders for enumeration and explicit Project methods. | `tests/package-explorer/unit/workspace-scope.test.ts` (2 tests), `service.test.ts` (1 test: only local Folder watched/registered/scanned; non-file `ensureSnapshot`/`refreshFolder` are no-ops), `api.test.ts` (non-file Folder ignored by `listPackages()`, never passed to `ensureSnapshot`). |
| **P1-03** Dependency diagnostic vocabulary | Separate inventory in [`r3-dependency-diagnostics-inventory.md`](./r3-dependency-diagnostics-inventory.md): `ExplorerErrorCode`; current `DependencyDiagnosticCode`; historical `GIT_COMMIT_NOT_PINNED`; current `GIT_REVISION_NOT_PINNED`; `LOCK_SOURCE_MISMATCH` reachability difference (old strict config rejected it; current per-dependency `INVALID_PROJECT`); actual A2 impact. | No FD text edited, no new public code invented, no contract freeze claimed. Existing unit/A2 tests retained and runnable; they prove current behavior only. `OWNER_DECISION_REQUIRED` remains open. |
| **P2-01** Missing skillsRoot keeps `lib`/`output` | `src/discovery.ts`: a legal missing configured/default skillsRoot no longer returns an immediate empty package; the configured-root path still scans Project-level `lib`/`output` (real directories and files, `kind: "Other"`, `isDirectory` true/false), records unreadable directories as `PARTIAL` issues, and the standalone-root branch remains mutually exclusive (no duplicate scan). `src/tree.ts`: EMPTY Project description is `EMPTY`. | New committed fixture `root-n-missing-root-lib-output`; `discovery.test.ts` fixture test + unreadable-`lib` test; `api.test.ts` dedicated fixture test (`listPackages()` EMPTY, 8 `listResources()` resources, resolve directories/files); real host multi-root (14 folders, 434 assertions): `root-n` `EMPTY`, Skills view description `EMPTY`, `lib`/`output` expand to `generated`/`project_util.py` and `nested`/`report.json`, `reveal` and `copyRelativePath` on `lib` / `lib/project_util.py` succeeded. |
| **P2-02** Snapshot unreadable state | `src/dependencies.ts`: `missing` → `BLOCKED` / `LOCKED_SNAPSHOT_MISSING`; `unreadable` → `CORRUPT` / `LOCKED_SNAPSHOT_CORRUPT`; a non-directory or unreadable snapshot store entry → `CORRUPT`; digest mismatch and manifest mismatch remain `CORRUPT`. `types.ts` adds the optional `DependencyReadInput.readSnapshotFile` deterministic test seam. | `dependencies.test.ts` (41 tests): deterministic EACCES manifest test → `CORRUPT` / `LOCKED_SNAPSHOT_CORRUPT`; deterministic EACCES snapshot file → `CORRUPT`; deterministic ENOENT snapshot file → `BLOCKED` / `LOCKED_SNAPSHOT_MISSING`; store path that is a regular file → `CORRUPT`; existing digest-mismatch and manifest-inventory-mismatch tests remain PASS. |
| **P2-03** Design evidence refresh | `evidence/design-baseline.json` re-recorded with FD-A-01 v0.5 and FD-A-02 v0.6 exports, version, status, document modified date, retrieval time, UTF-8 bytes, SHA-256 and actually used sections. | Hash and byte count computed from the fresh Google Drive exports; FD-A-02 §3.3 / T09 re-read and summarized above; design originals not modified. |
| **P2-04** Test internal interface | `src/extension.ts`: `PackageExplorerExports` is now the pure `ExplorerApiV1`; the integration object is attached only when `SKILL_PACKAGE_EXPLORER_TEST_SEAM=1` (set by `scripts/package-explorer/run-host-acceptance.mjs` for real Extension Host scenarios). No API v1 fields added. | `tests/package-explorer/unit/extension.test.ts` (2 tests): production activation keys are exactly the 7 API v1 keys with no `__integration`; opt-in returns the seam. Real host 8/8 scenarios PASS with the runner opt-in; A2 consumer run does not set the env and still consumes only the public API. |
| **A2 regression** | Existing A2 fixture/runners unchanged where possible; fresh real-host run. | `pnpm run test:package-explorer-a2` PASS 4/4 (`normal` 21, `no-a1` 5, `a1-disabled` 5, `api-version-mismatch` 6); `a2-consumer-report.json` generated 2026-12-15T12:13:17.301Z. |

## 2. API exact Project URI acceptance

- `listPackages(workspaceUri)`, `listResources(packageUri)` and
  `getDependencies(projectUri)` compare the exact URI string of a current local
  Folder. The physical directory is never substituted for the URI identity.
- Real unit evidence in `api.test.ts`: a real Windows Junction alias of the
  Project directory is refused as `OUTSIDE_WORKSPACE` by all three methods;
  the original Workspace Folder URI is accepted; removing the Folder while
  another Folder remains makes the old URI `OUTSIDE_WORKSPACE`.
- `resolveResource(uri)` intentionally keeps physical-path ownership (including
  the controlled component walk and link refusal), so a resource URI and the
  Project Folder URI use separate, documented rules.
- Windows 8.3 support: the real host suite runs in the 8.3 temporary path
  (`C:\Users\Z00587~1\...`) and all host scenarios pass; internal physical-path
  canonicalization in `paths.ts` was not removed. Project APIs require the
  Folder URI as exposed by the current `workspaceFolders` (including a short
  Folder URI if the Folder itself is registered that way).

## 3. Local `file:` Workspace acceptance

- New `workspace-scope` tests prove only `file:` is accepted and order is
  preserved; `vscode-remote`, `untitled`, `git`, `vscode-vfs`, `file+ssh` are
  rejected.
- Service unit test proves a non-file Workspace Folder creates no watchers,
  is not registered, is refused by `ensureSnapshot`/`refreshFolder`, and is
  not scanned by `refreshAll`; only the local Folder publishes a snapshot.
- API unit test proves `listPackages()` skips non-file Folders and never calls
  `ensureSnapshot` for them; a remote-only workspace returns `[]` with zero
  scans. Explicit non-file URIs return `UNSUPPORTED_SCHEME`.
- Real host `no-workspace` scenario remains PASS (no-Workspace API semantics),
  and no remote/Home/other directory scan was added.

## 4. Missing skillsRoot + `lib`/`output` acceptance

- Dedicated fixture: `tests/package-explorer/fixtures/workspaces/root-n-missing-root-lib-output/`
  has no `skills/` directory and no root `SKILL.md`, but has
  `lib/project_util.py`, `lib/generated/thing.proto`, `output/report.json` and
  `output/nested/trace.json`.
- `listPackages()` returns one `EMPTY` Package with the expected missing
  `skills` root URI; `listResources()` returns exactly:
  `lib`, `lib/generated`, `lib/generated/thing.proto`, `lib/project_util.py`,
  `output`, `output/nested`, `output/nested/trace.json`, `output/report.json`.
  Every directory is `kind: "Other"` + `isDirectory: true`; every file is
  `kind: "Other"` + `isDirectory: false`; the root and every path are unique.
- Unreadable `lib` with a missing skillsRoot is deterministic via the
  `readDirectory` seam: Package is `PARTIAL`, readable `output` resources are
  retained, the `lib` directory node remains, and one `NOT_READABLE` issue is
  recorded for `lib`.
- Real host multi-root verifies the Skills view root description is literally
  `EMPTY`, `lib` / `output` expand with their real children, Copy Relative
  Path returns `lib` / `lib/project_util.py`, and Reveal executes for both.
- The standalone-root test (`root-c-standalone`) still proves `lib` / `output`
  are owned once by the standalone Skill and not duplicated as Project nodes.

## 5. Snapshot unreadable acceptance

`readDependencies` now distinguishes the required states without relying on
Windows ACL permissions:

| Input condition | Status | Diagnostic code | Deterministic test |
|---|---|---|---|
| Store directory missing | `BLOCKED` | `LOCKED_SNAPSHOT_MISSING` | existing `reports BLOCKED when the store directory is missing` |
| Locked file missing | `BLOCKED` | `LOCKED_SNAPSHOT_MISSING` | existing missing-file test + new `ENOENT` seam test |
| Manifest unreadable (`EACCES`) | `CORRUPT` | `LOCKED_SNAPSHOT_CORRUPT` | new `readSnapshotFile` EACCES test |
| Snapshot file unreadable (`EACCES`) | `CORRUPT` | `LOCKED_SNAPSHOT_CORRUPT` | new `readSnapshotFile` EACCES test |
| Store path exists but is not a directory | `CORRUPT` | `LOCKED_SNAPSHOT_CORRUPT` | new regular-file store test |
| File bytes / digest mismatch | `CORRUPT` | `LOCKED_SNAPSHOT_CORRUPT` | existing `corrupt-demo` and size tests |
| Manifest inventory / digest mismatch | `CORRUPT` | `LOCKED_SNAPSHOT_CORRUPT` | existing manifest-inventory-mismatch test |

The production path still uses `openControlledRead`/`readBoundedFile`; the
optional `readSnapshotFile` seam only injects deterministic read failures for
tests and keeps the same size bounds and failure vocabulary.

## 6. GUI evidence (A1-AT-01c / A1-AT-01d)

### A1-AT-01c — actual VS Code GUI visibility and screenshot: **PASS**

A real VS Code 1.150.0 desktop `Code.exe` was launched with an isolated
`--user-data-dir` / `--extensions-dir`, the real A1 VSIX installed through the
VS Code CLI, and a three-folder `.code-workspace` (`root-a-skills-root`,
`root-h-dependencies`, `root-n-missing-root-lib-output`). The workbench DOM
was read through the real Electron DevTools endpoint and screenshots were
captured:

- [`r3-gui-skills-view.png`](./r3-gui-skills-view.png): Activity Bar item
  `SKILL Packages` is visible; `Skills` and `Dependencies` views both show the
  three Projects (`root-a-skills-root 2 Skills`, `root-h-dependencies PARTIAL,
  1 Skill`, `root-n-missing-root-lib-output EMPTY`).
- [`r3-gui-skills-walkthrough.png`](./r3-gui-skills-walkthrough.png):
  `root-a-skills-root` expanded to `alpha` / `beta` / `lib` / `output`,
  `alpha` expanded to `SKILL.md` / `directories`, `references` expanded, and
  `SKILL.md` opened in the native Monaco editor.

This GUI capture was automated against the real desktop application; it is
evidence of real GUI visibility, not a claim of human interactive review.

### A1-AT-01d — manual interactive walkthrough: **NOT_RUN**

No human performed the required interactive walkthrough. The checklist items
Activity Bar, Skills/Dependencies dual views, Project expand, Skill/directory
expand and native file open were observed by the automated real-GUI capture
above; Reveal, Copy Relative Path, Inspect and Refresh were exercised by the
real Extension Host tests, **not** by a human manual walkthrough. This item is
therefore `NOT_RUN`; automation is not substituted for the manual walkthrough.

## 7. Executed verification (round 3)

| # | Check | Command | Result |
|---|---|---|---|
| 1 | Strict TypeScript compile (repo + extension) | `pnpm run typecheck` | PASS (exit 0) |
| 2 | Full repository gate | `pnpm run check` | PASS (172 vitest tests, 19 theme tests, 4 evidence-redaction tests, Biome 85 files, builds, theme plugin checks) |
| 3 | Package Explorer unit suite | `pnpm exec vitest run tests/package-explorer` | PASS — 9 files / 140 tests (api 13, config-scope 18, dependencies 41, discovery 29, extension 2, paths 28, scan-coordinator 6, service 1, workspace-scope 2) |
| 4 | Fixture consistency | `node tests/package-explorer/fixtures/generate-workspaces.mjs --check` | PASS — 85 files identical |
| 5 | VSIX packaging | `pnpm run test:package-explorer-package` | PASS — 20 entries, 56,429 bytes; no `src/`, tests, evidence or `node_modules` |
| 6 | Real Windows A1 Extension Host | `pnpm run test:package-explorer-host` | PASS — **8/8 scenarios, 1,531 assertions**, exit 0; VS Code 1.150.0; report generated 2026-12-15T12:11:18.862Z; host-repackaged VSIX 20 entries / 56,429 bytes / sha256 `c96d9b07dd9a4516e1c09972eaeb29c91f651a77b11aa1165117d5c3e563a313` |
| 7 | Real Windows A2 consumer | `pnpm run test:package-explorer-a2` | PASS — 4/4 scenarios (normal 21, no-a1 5, a1-disabled 5, api-version-mismatch 6), exit 0; report generated 2026-12-15T12:13:17.301Z; A1 VSIX sha256 `7a6f73e45ddbb207eb1210dff76527078a51c861dad9662c400e246d1b4e1c1e` |
| 8 | Governance checks (local) | `pnpm run check:governance` | BLOCKED locally on `P3-11` (Windows symlink privilege, EPERM); 59 pass / 1 fail / 3 skipped; report-only Governance CI result recorded below |
| 9 | GitHub Actions — Ubuntu | `gh pr view 10 --json statusCheckRollup` | **PASS** — Foundation / ubuntu-latest, run `49537553997`, job `152517773879` (2026-12-15T12:14:44Z–12:15:12Z) |
| 10 | GitHub Actions — Windows | `gh pr view 10 --json statusCheckRollup` | **PASS** — Foundation / windows-latest, run `49537553997`, job `152517773520` (2026-12-15T12:14:44Z–12:18:03Z) |
| 11 | GitHub Actions — Governance | `gh pr view 10 --json statusCheckRollup` | **PASS** — governance-check (report-only), runs `49537543976` / `49537554102`, jobs `152517739429` / `152517774885` |

The Ubuntu/Windows/Governance entries are for remediation commit
`49e641e781fe07441d777b9403c0e51c56cd3a91` unless the final evidence-only
commit re-runs them; the PR #10 checks on the final head are the authoritative
status (see PR body).

### Host scenario detail (final round-3 run)

| Scenario | Result | Assertions | Key facts |
|---|---|---|---|
| `read-only` | PASS | 867 | Real VSIX install; Activity Bar/views/commands; READY root-a; 33 resources (16 files + 17 dirs); link and error semantics; native Open, directory reveal/copy; stale-node refusal |
| `watch` | PASS | 34 | Watch generation/rebuild; only `skills/alpha/references/guide.md` changed |
| `multi-root` | PASS | 434 | 14 folders including `root-n-missing-root-lib-output`; `root-n` EMPTY, Skills description EMPTY, 8 lib/output resources, expand/copy/reveal; root-h READY/BLOCKED/CORRUPT and orphan-Lock isolation; removed/re-added root-l events |
| `config-scope` | PASS | 48 | 3-folder `.code-workspace` folder-scope values; shared/global decoys ignored |
| `config-single-workspace` | PASS | 27 | one-folder `.code-workspace` uses Folder value then default |
| `deleted-project` | PASS | 60 | deleted Project ERROR/NOT_FOUND; keep Project usable |
| `no-workspace` | PASS | 50 | activation without Folder; `listPackages()=[]`; explicit URI `NO_WORKSPACE`; non-file `UNSUPPORTED_SCHEME` |
| `post-uninstall` | PASS | 11 | extension/views/commands gone; workspace unchanged |

## 8. Remaining risks and notes

1. **`OWNER_DECISION_REQUIRED`** — the `DependencyInfo.diagnosticCode` type
   conflict, `GIT_REVISION_NOT_PINNED` vs historical `GIT_COMMIT_NOT_PINNED`,
   and the `LOCK_SOURCE_MISMATCH` reachability difference remain open; see
   [`r3-dependency-diagnostics-inventory.md`](./r3-dependency-diagnostics-inventory.md).
   Do not treat those behaviors as contract-accepted.
2. **Windows TOCTOU residual risk** from round 2 is unchanged: a reparse-point
   swap strictly between a check/open and the post-check cannot be made atomic
   by Windows Node; observed links fail closed. No new claim of complete TOCTOU
   elimination is made.
3. **P2-04 test seam is opt-in:** `SKILL_PACKAGE_EXPLORER_TEST_SEAM=1` is set by
   the host acceptance runner; production activation returns only API v1.
   Running the host tests without the runner's env would make the test-only
   integration hook unavailable (the tests are expected to use the runner).
4. **A1-AT-01d** remains `NOT_RUN` as stated in §6; independent third-round
   review is not performed here.
5. **Fixture clean-clone caveat:** the existing gitignored fixture paths
   (e.g. `.git/HEAD`, ignored `node_modules`/`dist` files) are unchanged
   round-2 caveats; the new `root-n` fixture files are committed.
6. **Local governance P3-11** fails only because this Windows workstation
   lacks the symlink privilege; the report-only governance CI is expected to
   pass on the runner.

## 9. NOT_RUN

- **A1-AT-01d** manual interactive walkthrough: **NOT_RUN** (human action
  required; automated GUI capture and host tests do not replace it).
- Independent third-round review: not performed here.
- Owner approval / design decision of `DependencyInfo.diagnosticCode`:
  pending `OWNER_DECISION_REQUIRED`.

The branch and PR remain **OPEN + Draft**; this evidence does not declare
independent review passed and does not merge, convert to Ready, tag, release or
self-approve.

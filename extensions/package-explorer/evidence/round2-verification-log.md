# SKILL Package Explorer (A1) — Round 2 corrective remediation evidence

This file records the round-2 corrective remediation for PR #10
(`odango-chan/skill-studio-next`, branch `feat/package-explorer-a1-20261215`).
Round-1 evidence remains in [`verification-log.md`](./verification-log.md); the
frozen raw reports are [`host-acceptance-report.json`](./host-acceptance-report.json)
and [`a2-consumer-report.json`](./a2-consumer-report.json).

## 0. Baseline and metadata

| Fact | Value |
|---|---|
| Repository | `odango-chan/skill-studio-next` |
| Branch / PR | `feat/package-explorer-a1-20261215` / PR #10 — **OPEN + Draft** |
| Baseline Head (before round 2) | `28edad4e858cac3188f24815fe84974e2b2eb58e` |
| Remediation code commit | `8995f47414ca78d1d35ebbf777be76863c2ef114` |
| Evidence commit / final head | the PR #10 head containing this file (see PR body) |
| Recorded at | 2026-12-15 (Asia/Shanghai) |
| Host OS | Windows 10.0.26300 (real Windows desktop) |
| Node.js / pnpm / TypeScript | v24.18.0 / 10.34.10 / 5.9.3 |
| VS Code under test | 1.150.0 (real `Code.exe`, isolated profile + extensions dir) |

### Design baseline (read directly from Google Drive, not modified)

The two current design originals were exported from Google Drive on
2026-12-15 and used directly for this round. No design document was modified.
URLs, retrieval times, byte lengths and SHA-256 of the exported UTF-8 text are
recorded in [`design-baseline.json`](./design-baseline.json).

| Document | Version / status | Google Drive URL | SHA-256 (exported text) |
|---|---|---|---|
| FD-A-01 Package Explorer | 0.5 · Draft · last updated 2026-12-15 | <https://docs.google.com/document/d/1Z3G5leZ-LAk9Ueb4sK9VnNiwpDWiURxMGdzYico1Nf4/edit> | `4BD607DF72F07BB1D6E9E4E824E27C169ECB40FF51FE06E6D53D9A0E285C1C7D` |
| FD-A-02 Skill Python | 0.5 · Draft · last updated 2026-12-15 | <https://docs.google.com/document/d/1w1EsSyXRPUaKWsA3zwZolM41Rpzql_Tlm21cmCd-xB8/edit> | `822810C8D3BC1331381DDC1D1A879F37E58FDC044EDE4BDCF8AD6CC5C1786538` |

FD-A-01 §3.6 is the only type source for the A1 public API; FD-A-02 §3.3 /
T09 were used for the A2 consumer. The historical `skillc.resolver/v0.1`
contract (`dsh-skill-studio` commit `2cd4b58`,
`docs/architecture/dependency-contract.md`) was consulted only as the old
resolver semantics referenced by FD-A-01 §3.9.

## 1. Findings → fixes

| Finding | Fix location | Evidence |
|---|---|---|
| **P1-01** Restore public API v1 | `src/types.ts`: `PackageDiscovery`, `PackageStatus` (READY/EMPTY/PARTIAL/ERROR), optional Package/Dependency fields, `DependencyInfo.kind: string`, `source: string`, readonly API arrays, `ExplorerError`; `src/api.ts`: optional projection + source summary; `src/tree.ts` / `src/commands.ts` consumers | unit `api.test.ts`, `discovery.test.ts`; A2 21 assertions; host read-only/multi-root |
| **P1-02** Directory resources in public API | `src/discovery.ts`: real directory resources (configured-root Skill dirs, nested dirs, project `lib`/`output` roots; standalone root not duplicated); `isDirectory`; `src/api.ts` directory `listResources`/`resolveResource`; `src/tree.ts` real hierarchy + `skillPackageExplorer.directory`; `src/commands.ts` Open refuses dirs, Reveal/Copy allow; `package.json` menu context | unit `api.test.ts` (9), `discovery.test.ts` (27); A2 8 resources = 4 files + 4 dirs, directory resolve; host read-only 16 files + 17 dirs |
| **P1-03** `resolveResource` link errors | `src/api.ts`: controlled component walk + `classifyLinkTarget` — internal/unverifiable → `NOT_READABLE`, outside → `OUTSIDE_WORKSPACE`, missing → `undefined`, non-file → `UNSUPPORTED_SCHEME`; `src/paths.ts` | unit `api.test.ts` (internal/outside/dangling/alias); host read-only internal/external/dangling/linked-skill junctions + aliases |
| **P1-04** Orphan Lock is Project-level `INVALID_PROJECT` | `src/dependencies.ts`: orphan lock → `configInvalid: true`, `dependencies: []`, diagnostics `ORPHAN_LOCK`; bad lock version/shape early project-level; single source-mismatch / bad entry stays per-dependency `INVALID_PROJECT`; single `BLOCKED`/`CORRUPT` preserved; `src/api.ts` throws `PROJECT_CONFIG_INVALID`; `src/tree.ts` Project root `INVALID_PROJECT`; fixtures split (`root-h` 3 deps; new `root-m-orphan-lock`) | unit dependencies 37 tests; host multi-root (13 folders); A2 orphan Project |
| **P1-05** `skillsRoot` config isolation | `src/config-scope.ts`: Folder value first; single-folder direct may use the single `workspaceValue`; `.code-workspace`/multi-root shared `workspaceValue` and `globalValue` never used; `src/service.ts` uses helper + fingerprint guard; configuration change bumps generation and rebuilds the corresponding Watcher | unit `config-scope.test.ts` 18 tests; host `config-scope` 48 assertions + `config-single-workspace` 27 + `watch` 34; real VS Code probe in `.agents/tmp/analysis/config-scope-probe.md` |
| **P2-01** Unreadable directory diagnostics | `src/discovery.ts`: `readDirectoryNames` distinguishes missing / not-a-directory / unreadable; root unreadable → `ERROR`/`NOT_READABLE`; non-directory root → distinct `ERROR`; partial nested failure → `PARTIAL` + `issues`/`diagnostics`; only genuinely readable empty/no-Skill root → `EMPTY`; `src/types.ts` (`ScannedIssue`, `diagnostics`); `src/api.ts` PackageInfo diagnostic; optional `readDirectory` test seam on `ScanInput` | unit `discovery.test.ts` 5-case DI suite (empty root, missing default root + standalone, non-directory root, unreadable root, partial nested unreadable) |
| **P2-02** API exception semantics | `src/api.ts`: `NO_WORKSPACE` before ownership; deleted physical Project → `NOT_FOUND`; `INVALID_PACKAGE`; link codes; `resolveResource` root vanished → `NOT_FOUND`; `src/discovery.ts`: missing Folder → `NOT_FOUND`; `src/service.ts` fatal error propagation | unit `api.test.ts` (9); host read-only/multi-root/`deleted-project` 60 assertions/`no-workspace` 50 assertions |
| **P2-03** Path-race assessment and hardening | `src/paths.ts`: `samePath`, `openControlledRead` (no-follow where supported + fstat/lstat/realpath revalidation), `verifyControlledDirectory`; `src/dependencies.ts` bounded reads use controlled open; `src/discovery.ts` SKILL.md controlled open + directory identity revalidation; `src/commands.ts` pre-open revalidation; residual Windows risk documented below | unit `paths.test.ts` new controlled-open/directory-identity cases; host link cases; see §7 |
| **A2 regression** | `tests/fixtures/package-explorer-a2-consumer/src/extension.ts`, `tests/package-explorer/a2-host/index.cjs`, `scripts/package-explorer/run-a2-consumer.mjs` | real host: 4/4 scenarios; normal 21 assertions; no-a1 5; a1-disabled 5; api-version-mismatch 6 |

## 2. API v1 field-by-field against FD-A-01 §3.6

| Public type / field | FD-A-01 §3.6 | Implementation | Optionality / note |
|---|---|---|---|
| `PackageInfo.packageUri` | `vscode.Uri` | `Uri` (Folder URI) | required |
| `PackageInfo.workspaceUri` | `vscode.Uri` | `Uri` (Folder URI) | required |
| `PackageInfo.skillsRootUri` | `?: vscode.Uri` | omitted / `Uri` | omitted on illegal config or deleted/unreadable Folder; expected URI for legal missing root; Folder URI for standalone-root |
| `PackageInfo.displayName` | `string` | string | required |
| `PackageInfo.discovery` | `'configured-root' \| 'standalone-root'` | same union | `skills-root` removed |
| `PackageInfo.status` | `READY \| EMPTY \| PARTIAL \| ERROR` | same union | `INCOMPLETE` is Skill-only; `PARTIAL` when a Skill is incomplete, a resource is unreadable, or dependency projection is not READY / invalid |
| `PackageInfo.diagnosticCode?` | `ExplorerErrorCode` | optional | omitted when none; no `null` |
| `PackageInfo.diagnosticMessage?` | `string` | optional | omitted when none; no `null` |
| `ResourceInfo.uri`, `packageUri`, `workspaceUri`, `relativePath`, `kind`, `isDirectory` | exact field set | exact field set | real dirs included; dirs `kind: "Other"`, `isDirectory: true`; files `isDirectory: false` |
| `DependencyInfo.projectUri` | `vscode.Uri` | `Uri` | required |
| `DependencyInfo.alias` | `string` | string | required |
| `DependencyInfo.kind` | `string` | string | declaration kind |
| `DependencyInfo.source` | `string` | `"<type>:sha256:<hex>"` | canonical JSON digest; raw object never exposed |
| `DependencyInfo.snapshotDigest?` | `string` | optional | present when the Lock digest is known; omitted otherwise |
| `DependencyInfo.snapshotUri?` | `vscode.Uri` | optional | READY only |
| `DependencyInfo.status` | `READY \| BLOCKED \| CORRUPT \| INVALID_PROJECT` | same | orphan Lock is Project-level, not an entry |
| `DependencyInfo.diagnosticCode?` | `ExplorerErrorCode` | `DependencyDiagnosticCode` optional | **OWNER_DECISION_REQUIRED** conflict; see §8 |
| `DependencyInfo.diagnosticMessage?` | `string` | optional | omitted when none |
| `ExplorerChange` | `projectUri`, `reason: 'updated' \| 'removed'` | same | one event per Project update/removal |
| `ExplorerApiV1` | `apiVersion: 1`; `listPackages`, `listResources`, `getDependencies`, `resolveResource`, `onDidChange`, `refresh`; readonly arrays | same | methods/arity unchanged; activation return also carries the documented non-v1 `__integration` test seam (not used by A2) |
| `ExplorerError` | `code`, `message`, optional `uri: vscode.Uri` | same class fields | no extra public `detail`; `instanceof` not required |

## 3. A2 consumer compatibility evidence

The A2 consumer is an independent extension that takes the API from
`activate()`'s return value only (never `extension.exports`), and the compiled
probe is statically checked to contain no `__integration`, `getSnapshot`,
`readDependencies`, `scanPackage`, `createExplorerApi`, `PackageExplorerService`
or `instanceof` tokens.

`pnpm run test:package-explorer-a2` → **PASS**, exit 0, 4/4 real host
scenarios (`a2-consumer-report.json`, generated 2026-12-15T09:38:26Z, VS Code
1.150.0, A1 VSIX 19 entries / 54,176 bytes):

| Scenario | Result | Assertions | Key observation |
|---|---|---|---|
| `normal` | PASS | 21 | 3-project `.code-workspace`: `fixture-workspace` PARTIAL, `ready-project` READY, `orphan-lock-project` PARTIAL; 8 resources (4 files + 4 dirs, Other 4); 4 dependencies READY/BLOCKED/CORRUPT/single INVALID_PROJECT; orphan Project `getDependencies` throws `PROJECT_CONFIG_INVALID`, no fictional alias, normal Project dependencies unchanged; only public API |
| `no-a1` | PASS | 5 | Host-level `extensionDependencies` block when A1 is absent; no probe report |
| `a1-disabled` | PASS | 5 | Host-level block when A1 is installed but disabled |
| `api-version-mismatch` | PASS | 6 | Stub exporting `apiVersion: 2` → `A2_UNSUPPORTED_API_VERSION`, no API method called |

Real-host observed types/values:

- Package statuses by folder order `["PARTIAL","READY","PARTIAL"]`, all
  `discovery: "configured-root"`, READY package has `diagnosticCode` and
  `diagnosticMessage` **omitted** (`Object.hasOwn === false`), `skillsRootUri`
  present, no optional field is `null`.
- `listResources` = 8 (4 files + 4 dirs), kinds `{SkillEntry:1, Reference:1,
  Script:1, Schema:1, Other:4}`, every directory `kind:"Other"` and
  `isDirectory:true`; `resolveResource("skills/demo-a/references")` returns the
  listed directory; READY snapshot resolves as `Other`; corrupt snapshot path
  returns `undefined`.
- Dependency entries: `kind` string, `source` `upload:sha256:<64hex>` strings
  (4 distinct, no raw object); READY has `snapshotDigest` + `snapshotUri` and
  omits both diagnostics; BLOCKED/CORRUPT/`invalid-demo` omit `snapshotUri` and
  carry `LOCKED_SNAPSHOT_MISSING` / `LOCKED_SNAPSHOT_CORRUPT` /
  `LOCK_SOURCE_MISMATCH`; `invalid-demo` remains in the list alongside the
  other three (per-dependency `INVALID_PROJECT`).
- `refresh()` awaited; 3 `updated` events, one per Project URI, valid reasons;
  orphan `listResources` still works (2 resources) while its
  `getDependencies` throws `PROJECT_CONFIG_INVALID`.

## 4. Orphan Lock real-host evidence

- Unit (`dependencies.test.ts`, 37 tests): `root-h` (now 3 declarations/lock
  entries: READY/BLOCKED/CORRUPT) returns 3 entries, `configInvalid === false`,
  aggregate `CORRUPT`; new `root-m-orphan-lock` (declarations `[]`, Lock entry
  `orphan-demo`, valid snapshot store) returns `configInvalid === true`,
  `status: "INVALID_PROJECT"`, `dependencies: []`, diagnostics `ORPHAN_LOCK`;
  no fictional alias. A source-mismatch `invalid-demo` stays a single
  per-dependency `INVALID_PROJECT`; bad lock version/shape, duplicate ids and
  mixed declared+orphan are project-level with empty dependency lists.
- Real host (`multi-root` 13 folders, 384 assertions): `root-h` returns
  `ready-demo: READY`, `blocked-demo: BLOCKED`, `corrupt-demo: CORRUPT`
  (sources shown as `upload:sha256:…`); `root-m-orphan-lock` and the other
  invalid Projects throw `PROJECT_CONFIG_INVALID`; Dependencies view Project
  root description is `INVALID_PROJECT` with one status child
  `ORPHAN_LOCK: ...`; `dependencyTreeNodes.invalidProjectRoots` =
  `["root-m-orphan-lock","root-i-invalid-project","root-j-bad-lock"]`;
  `root-h` generation unchanged while `root-l` is independently invalid;
  no `orphan-demo` alias anywhere. Removing/re-adding `root-l` yields the
  `removed` event + `OUTSIDE_WORKSPACE` on the removed URI and full recovery.
- A2 (real host): orphan Project `getDependencies` throws
  `PROJECT_CONFIG_INVALID`; its `listResources` remains usable; normal Project
  dependencies are unchanged; no fictional alias.

## 5. Multi-root configuration isolation evidence

- Unit (`config-scope.test.ts`, 18 tests): table of real observed VS Code slot
  combinations — direct single-folder (`workspaceFolderValue` and
  `workspaceValue` both set), multi-root per-Folder values + shared
  `workspaceValue`, one-folder `.code-workspace`, User-only, precedence, and
  shared/global rejection; deps/lock use the same selection.
- Real host (`config-scope`, 48 assertions; three-folder `.code-workspace`):
  `skill-a` has folder `skills-a`, `skill-b` has folder `skills-b`,
  `no-settings` has no folder value; shared `.code-workspace` value is
  `shared-skills-sentinel`, User global is `global-skills-sentinel`.
  Observed initial roots: skill-a → `.../skill-a/skills-a`, skill-b →
  `.../skill-b/skills-b`, no-settings → `.../no-settings/skills` (default;
  shared/global ignored). Changing only skill-a's folder value to `skills-a2`
  changed A's generation `2 → 5`, root and Skills; `skillBGenerationUnchanged`
  and `noSettingsGenerationUnchanged` are true, all change events were for
  skill-a, `watcherRebuilt: true`; B and no-settings resources unchanged.
- Real host (`config-single-workspace`, 27 assertions): one-folder
  `.code-workspace` uses folder `skills-a` (not shared/global); after clearing
  the folder value, falls back to default `skills` (not shared/global);
  dependencies/lock decoys ignored.
- Real host (`watch`, 34 assertions): direct single-folder `inspect` shows
  folder `skills`, workspace `skills`, global sentinel and
  `workspaceFilePresent:false`; changing `skillsRoot` rebuilds the generation
  and Watcher (`oldWatcherReleased`/`watcherRebuilt`/`globalFallbackIgnored`).
- Probe: `.agents/tmp/analysis/config-scope-probe.md` records exact real VS
  Code 1.150.0 `inspect()` JSON and event traces for six scenarios (all exit 0)
  that established the discriminator `workspaceFile === undefined && folder
  count === 1` and the fingerprint guard.

## 6. Unreadable directory diagnostics evidence

Unit `discovery.test.ts` (27 tests) adds a deterministic `readDirectory` seam
(same production `fs.readdir` path; injected error for a chosen path) covering:

| Case | Result |
|---|---|
| genuinely empty readable root | `EMPTY` |
| missing default root + Folder `SKILL.md` | `standalone-root`, READY |
| skillsRoot is a regular file (non-directory) | `ERROR` with distinct `NOT_READABLE` diagnostic, not `EMPTY` |
| unreadable root (`EACCES`) | `ERROR` / `NOT_READABLE`, no silent empty array; expected `skillsRootPath` retained |
| unreadable nested directory under a valid Skill | Package `PARTIAL`, readable resources kept, issue recorded, Skill `INCOMPLETE` with `NOT_READABLE` |

The production scanner distinguishes `ENOENT` / `ENOTDIR` / other read errors
and only returns `EMPTY` for a genuinely readable root with no Skills and no
read failures. The host suite exercises the same `PARTIAL`/diagnostic state on
its invalid Project and unreadable-folder fixtures where applicable; the
deterministic permission-injection cases are in the unit suite (no
chmod/ACL side effects on Windows or Ubuntu).

## 7. P2-03 path-race assessment and guarantee boundary

| Area | Checks before use | Hardening added | Residual risk |
|---|---|---|---|
| Snapshot manifest/file read | `walkControlledPath` on `.skill-studio/dependencies/<digest>` and every file parent; bounded size/bytes/digest checks | `openControlledRead` (open, `fstat` regular file, post-open `lstat`, canonical-path equality; POSIX `O_NOFOLLOW` when available); `readBoundedFile` uses it | Windows Node has no `O_NOFOLLOW`; a reparse point swapped in and back out strictly between `open()` and post-open checks is not atomically detectable; any link observed at check time fails closed |
| `SKILL.md` read | `lstat` of Skill dir/entry; controlled walk; frontmatter checks | replaced plain `readFile` with `openControlledRead` + `handle.readFile`; directory identity revalidation | same Windows swap-back window |
| Directory recursion | `lstat` per entry; excluded dirs/links never recursed | `verifyControlledDirectory` after each `readdir` (real non-link, canonical equals controlled path, inside root) in `scanSkillsRoot` and `walkDirectory` | directory may be swapped to a junction between `readdir` and child `lstat`; post-listing check narrows but cannot make Windows `readdir`/`lstat` atomic |
| Native editor navigation | controlled re-walk/existence/ownership immediately before `openTextDocument`; stale generation refused; directories refused | directory guard and pre-open revalidation in `commands.ts` | the editor opens the path after the check; a swap in that window is outside extension atomic control |
| Reveal / Copy | same controlled checks before `revealInExplorer`/clipboard write; links refused | existing rules | same TOCTOU boundary |

Guarantee: a link or junction observable at any checked component is never
followed, read, recursed, opened, revealed or copied; directory/file identity is
rechecked after open/listing; POSIX uses final-component no-follow. **Not
guaranteed on Windows:** atomic exclusion of a reparse-point swap between the
check/open and the post-check. This round does **not** claim complete TOCTOU
elimination. Tests cover observed link refusal (unit + host) and
controlled-open/directory identity (unit); the residual swap-back scenario is
not deterministically testable and is recorded here as a known boundary.

## 8. OWNER_DECISION_REQUIRED — `DependencyInfo.diagnosticCode` type

### Original text — FD-A-01 0.5 §3.6

```ts
export type ExplorerErrorCode =
  | "NO_WORKSPACE"
  | "OUTSIDE_WORKSPACE"
  | "UNSUPPORTED_SCHEME"
  | "NOT_FOUND"
  | "NOT_READABLE"
  | "INVALID_PACKAGE"
  | "PROJECT_CONFIG_INVALID"
  | "LOCKED_SNAPSHOT_MISSING"
  | "LOCKED_SNAPSHOT_CORRUPT";

export interface DependencyInfo {
  readonly projectUri: vscode.Uri;
  readonly alias: string;
  readonly kind: string;
  readonly source: string;
  readonly snapshotDigest?: string;
  readonly snapshotUri?: vscode.Uri;
  readonly status: DependencyStatus;
  readonly diagnosticCode?: ExplorerErrorCode;
  readonly diagnosticMessage?: string;
}
```

### Original text — FD-A-01 0.5 §3.9 (and the resolver semantics it cites)

- §3.9: "DependencyInfo 返回 Project URI、alias（声明 id）、kind、source（来源类型/身份摘要）、snapshotDigest、status、diagnosticCode、diagnosticMessage；仅 READY 提供 snapshotUri。..."
- §3.9 error mapping: "LOCKED_SNAPSHOT_MISSING＝依赖未锁定或 Snapshot/文件缺失，对应 BLOCKED；LOCKED_SNAPSHOT_CORRUPT＝Manifest/字节/Digest 不符，对应 CORRUPT。最后两码只用于 DependencyInfo 或 Inspect 诊断，不因单条损坏抛出整个列表。"
- §3.3: "依赖读取契约保留旧 Studio 自有 `skillc.resolver/v0.1` 语义..."
- The historical `skillc.resolver/v0.1` contract referenced by §3.9 defines resolver diagnostics `PROJECT_CONFIG_INVALID`, `DEPENDENCY_UNLOCKED`, `GIT_COMMIT_NOT_PINNED`, `LOCKED_SNAPSHOT_MISSING`, `LOCKED_SNAPSHOT_CORRUPT`, `LOCK_SOURCE_MISMATCH`, `ORPHAN_LOCK`. The 0.5 FD-A-01 §3.9 text does not declare a separately named resolver enum; the internal inconsistency is that §3.6's `ExplorerErrorCode` cannot represent the resolver-specific diagnostics that §3.9's contract requires (for example `DEPENDENCY_UNLOCKED`, `LOCK_SOURCE_MISMATCH`, `GIT_COMMIT_NOT_PINNED`).

### Current code

- `ExplorerErrorCode` is the public API error code and the `PackageInfo.diagnosticCode` type.
- `DependencyDiagnosticCode` (the existing resolver vocabulary) is used for `DependencyInfo.diagnosticCode` and internal `ScanDiagnostic.code`: `DEPENDENCY_UNLOCKED`, `GIT_REVISION_NOT_PINNED`, `LOCKED_SNAPSHOT_MISSING`, `LOCKED_SNAPSHOT_CORRUPT`, `LOCK_SOURCE_MISMATCH`, `ORPHAN_LOCK`, `DUPLICATE_DEPENDENCY_ID`, `DEPENDENCY_LOCK_INVALID`, `PROJECT_CONFIG_INVALID`.
- `ORPHAN_LOCK` is now a Project-level configuration failure and is not returned as a `DependencyInfo`; it may appear in Project diagnostics/Inspect.
- Naming drift: current code uses `GIT_REVISION_NOT_PINNED`, while the historical `skillc.resolver/v0.1` table names `GIT_COMMIT_NOT_PINNED`. This is part of the same unresolved vocabulary decision and was not renamed unilaterally.
- No third type was invented; the existing `DependencyDiagnosticCode` is retained and this item is marked for Owner decision.

### Impact on A2

A2 structurally types `diagnosticCode` as `string` and branches on the code only.
It observes `LOCKED_SNAPSHOT_MISSING`, `LOCKED_SNAPSHOT_CORRUPT` and
`LOCK_SOURCE_MISMATCH` through the public API. If the Owner chooses
`ExplorerErrorCode`, resolver-only codes (notably `LOCK_SOURCE_MISMATCH`) have
no representation and A2/mapping must change; `LOCKED_SNAPSHOT_*` are already in
both sets. A2 does not use `instanceof`.

### Recommended unification

Preferred: declare one explicit public diagnostic-code type in FD-A-01 §3.6
(for example a `ResolverDiagnosticCode` alongside `ExplorerErrorCode`, or a
single `DependencyDiagnosticCode` union) and state that
`DependencyInfo.diagnosticCode` uses it; mirror the citation in FD-A-02 §3.3.
Then align `types.ts` and A2 to the chosen name. Alternative: extend
`ExplorerErrorCode` with the resolver codes (API throws only a subset). Keeping
two unlinked vocabularies is not recommended. Until the Owner decides, this
round keeps the current resolver type and marks this item
`OWNER_DECISION_REQUIRED`.

## 9. Executed verification

| # | Check | Command | Result |
|---|---|---|---|
| 1 | Strict TypeScript compile (repo) | `pnpm run typecheck` | PASS (exit 0) |
| 2 | Full repository gate | `pnpm run check` | PASS (exit 0; 157 vitest tests, 19 theme tests, 4 evidence-redaction tests, Biome 81 files, builds, theme plugin checks) |
| 3 | Package Explorer unit suite | `pnpm exec vitest run tests/package-explorer` | PASS — 6 files / 125 tests (dependencies 37, discovery 27, paths 28, api 9, config-scope 18, scan-coordinator 6) |
| 4 | Fixture consistency | `node tests/package-explorer/fixtures/generate-workspaces.mjs --check` | PASS — 80 files identical |
| 5 | VSIX packaging | `pnpm run test:package-explorer-package` | PASS — 19 entries, 54,176 bytes; no `src/`, tests, evidence or `node_modules` |
| 6 | Real Windows A1 Extension Host | `pnpm run test:package-explorer-host` | PASS — **8/8 scenarios, 1,481 assertions**, exit 0; VS Code 1.150.0; VSIX 19 entries / 54,176 bytes / sha256 `7b56ea18…`; generated 2026-12-15T09:55:33Z |
| 7 | Real Windows A2 consumer | `pnpm run test:package-explorer-a2` | PASS — 4/4 scenarios (normal 21, no-a1 5, a1-disabled 5, api-version-mismatch 6), exit 0; generated 2026-12-15T09:38:26Z |
| 8 | Governance checks | `pnpm run check:governance` | BLOCKED locally only on `P3-11` (Windows symlink privilege, EPERM); 59 pass / 1 fail / 3 skipped; the report-only CI governance run is **PASS** (see note) |
| 9 | GitHub Actions — Ubuntu | Foundation / ubuntu-latest | **PASS** (37s) — run `49511802854`, job `152428207879` |
| 10 | GitHub Actions — Windows | Foundation / windows-latest | **PASS** (3m4s) — run `49511802854`, job `152428207149`; includes Package Explorer host and A2 acceptance steps |

The CI results above are for remediation commit `8995f47414ca78d1d35ebbf777be76863c2ef114`
(run `49511802854`). A follow-up commit restored the original strict
`updateWorkspaceFolders(...) === true` host assertions (both observed true);
the same GitHub Actions workflow re-runs on the final PR head and its checks
are recorded on PR #10.

### Host scenario detail (real VS Code 1.150.0, isolated profile, A1 VSIX only)

| Scenario | Result | Assertions | Evidence highlights |
|---|---|---|---|
| `read-only` | PASS | 867 | Package READY/configured-root, optional diagnostics omitted; 33 resources = 16 files + 17 dirs (Other 23); directory resolve; internal/internal-alias/dangling → `NOT_READABLE`, external/external-alias/linked-skill → `OUTSIDE_WORKSPACE`, missing → `undefined`; directory Open refused, Reveal/Copy work; tree hierarchy with `skillPackageExplorer.directory`; stale node refused |
| `watch` | PASS | 34 | direct single-folder scope (folder=workspace=`skills`, global sentinel); skillsRoot change generation 23→24, old Watcher released, Watcher rebuilt; global fallback ignored; only `skills/alpha/references/guide.md` changed |
| `multi-root` | PASS | 384 | 13 folders; statuses root-e/h/i/j/m `PARTIAL`; root-h 3 dependencies; root-m/i/j `INVALID_PROJECT` Project roots; `ORPHAN_LOCK` status child; no alias; root-l isolation; removed event + removed-URI `OUTSIDE_WORKSPACE`; re-add recovers; workspace bytes unchanged |
| `config-scope` | PASS | 48 | 3-folder `.code-workspace` with shared+global decoys; skill-a generation 2→5; B/no-settings unchanged; all events for skill-a; Watcher rebuilt; workspace unchanged |
| `config-single-workspace` | PASS | 27 | one-folder `.code-workspace`; folder value wins, shared/global ignored; clearing folder value falls back to default `skills`; deps/lock decoys ignored |
| `deleted-project` | PASS | 60 | in-session `rmSync` deletion method; `hostKeptMissingFolderOpen:true`; vanishing Project ERROR + `NOT_FOUND` on listResources/getDependencies/resolveResource; keep Project READY and usable; workspace unchanged |
| `no-workspace` | PASS | 50 | activation works without Folder; `listPackages()` → `[]`; explicit-URI calls → `NO_WORKSPACE`; non-file scheme → `UNSUPPORTED_SCHEME`; refresh no-op |
| `post-uninstall` | PASS | 11 | uninstall clean; extension no longer listed |

Test integrity: the original host assertions for
`updateWorkspaceFolders(...) === true` (remove and re-add) were restored after
both returns were observed as `true`; the rewritten host/A2 expectations only
change where the corrected design contract requires it (directories, optional
fields, link errors, orphan Lock, 13-folder multi-root and the 3-project A2
workspace) and add assertions rather than deleting coverage. The round-1
evidence files were preserved (see [`verification-log.md`](./verification-log.md)).

## 10. NOT_RUN

- **A1-AT-01c / A1-AT-01d** (actual GUI visibility and manual walkthrough / visual
  verification): **NOT_RUN**. These remain a separate GUI/manual item; the host
  acceptance covers native view registration, tree data and commands, not a
  human visual walkthrough or screenshot review. Do not read this evidence as
  A1-AT-01c/01d PASS.
- Independent third-round review: not performed here; this report requests it.
- Design review / Owner approval of the diagnostic-code unification: pending
  `OWNER_DECISION_REQUIRED` (see §8).

## 11. Remaining risks and notes

1. **P2-03 Windows residual TOCTOU:** see §7. No claim of atomic exclusion on
   Windows; post-open/after-readdir checks narrow the window and fail closed
   when a link is observed.
2. **Diagnostic-code unification:** `OWNER_DECISION_REQUIRED` (§8); current
   `DependencyDiagnosticCode` is provisional and A2 only asserts returned codes.
3. **`source` summary format:** design says `source: string` and "来源类型/身份
   摘要" but does not prescribe an exact string; this round uses
   `"<type>:sha256:<hex>"` over canonical JSON, which exposes no raw source
   object. If Owner wants a human-readable identity (e.g. `upload:<alias>`),
   the format can be refined without changing optionality.
4. **PARTIAL mapping:** this round treats any non-READY dependency projection
   (`BLOCKED`, `CORRUPT`, per-dependency `INVALID_PROJECT`, or project-level
   `configInvalid`) as a Package `PARTIAL`, in addition to incomplete Skills and
   unreadable resources. The design's parenthetical "依赖缺失" is narrower; the
   broader mapping avoids claiming `READY` while the Dependencies view shows a
   failure. Owner may tighten it if desired.
5. **Activation test seam:** `activate()` also carries the documented
   non-v1 `__integration` hook (`service`, providers, channel, commandIds) used
   by the real-host suite. It is not part of `ExplorerApiV1` and A2 does not
   use it; the host `apiSurface` fact lists it. If strict activation-surface
   purity is required, it should be moved behind a test-only mechanism.
6. **Fixture clean-clone caveat:** `--check` passes with 80 files locally; the
   three pre-existing gitignored fixture paths (`.git/HEAD`,
   `skills/beta/node_modules/ignored.js`, `skills/beta/dist/ignored.js`) are
   generated on disk and remain a pre-existing clean-clone/CI caveat; CI does
   not run `--check`.
7. **Governance local note:** with untracked `.agents/tmp` removed, the
   agent-entry / skill-structure / bilingual checks pass locally; the
   `tests/governance/agent-entry.test.mjs` `P3-11` test still needs a real
   Windows symbolic link and fails with `EPERM` on this workstation (59 pass /
   1 fail / 3 skipped), as recorded in the round-1 verification log. The
   report-only governance CI run for this PR is **PASS** (GitHub Actions runs
   `49511795515` and `49511802715`).
8. **VSIX hashes vary per build** because container timestamps are not
   reproducible; entry count/bytes and validation are the stable facts, with
   each raw report recording its own build hash.
9. **A1-AT-01c/01d** remain NOT_RUN as noted in §10.

# PR #10 Round 4 verification log (2026-12-31)

This file records the round-4 corrective work for PR #10. The round-3 files
(`r3-verification-log.md`, `r3-dependency-diagnostics-inventory.md`,
`host-acceptance-report.json`, `a2-consumer-report.json`, and the R3 screenshots)
are retained unchanged. New round-4 reports use the `r4-` prefix.

## 1. Baseline and commits

- Repository: `odango-chan/skill-studio-next`; authorized branch:
  `feat/package-explorer-a1-20261215`.
- Start head: `4fe05b432c93b865fc5bb19e4dca83612ca129fd` (round 3).
- `main` fetched and verified: `f997ee1598f7d28b4fa984681c4e9a0e3b3c82a0`
  (PR #49, Shared Host).
- R1 integration merge: `3633a539b7fd982ddece713cb71a7936c98999b0`
  (`origin/main` merged into the PR branch; both parents retained).
- R2/R3/R4 implementation and tests: `ee848a7` (expose verified nodes and
  snapshot targets); mixed-diagnostic coverage: `4d407f5`.
- R5 fixture/runner work: `f9be40d` (verify command and menu activation seam).
- The branch stayed Open/Draft; `main` was not written, no PR was merged, no
  Ready conversion or release was performed.

## 2. Design-to-evidence table

| Design clause / current gap | Before | Minimal counterexample | Handling | Verification |
| --- | --- | --- | --- | --- |
| FD-A-01 §3.5 / FD-A-02 §3.3: a Skill node is `skillPackage` for the A2 menu | `tree.ts` used `skillPackageExplorer.skill` | A2 context menu with `viewItem == skillPackage` could never match a real Skill item | All READY and INCOMPLETE Skill nodes now use the exact `skillPackage`; other node families use distinct exact names | `tree-contract.test.ts`; read-only host context assertions; real GUI context menu |
| FD-A-01 §3.5/§3.6: public, verifiable Skill directory identity | Skill nodes had no `resourceUri` | A2 had no public way to obtain the Skill directory URI | Skill nodes expose `TreeItem.resourceUri`; configured-root uses the real directory; standalone-root uses the current Folder URI and is confirmed through `listPackages` identity fields | API tests, tree tests, A2 menu probes for both modes |
| FD-A-01 §3.5: exact read-only command matrix | Broad `skillPackageExplorer.*` regexes mixed Skill/file/directory/link families | Prefix regex could match a Skill, `SKILL.md`, link, or dependency in unintended menus | Exact `when` clauses for `packageResourceFile`, `packageDirectory`, `skillPackage`, `diagnosticLink`, dependency statuses and snapshot nodes; A1 still registers only six read-only commands | Manifest assertions in read-only host + `tree-contract.test.ts` + GUI menu |
| FD-A-01 §3.5/§3.9: READY snapshots as real directories/files, only READY navigates | Dependencies tree returned a flat list of files for READY; BLOCKED/CORRUPT had no snapshot directory | File label alone cannot prove directory unlock, Copy path, or revalidation | READY renders `.skill-studio/dependencies/<digest>` → nested directories/files; snapshot files use preview Open; directories never call `showTextDocument`; BLOCKED/CORRUPT/INVALID expose no snapshot children | `commands-snapshot.test.ts`; multi-root host opens/copies/reveals READY snapshot; real host tamper test |
| FD-A-01 §3.6/§3.7: navigation revalidates current Project, snapshot state, manifest, path and target | Commands checked a cached generation only; `resolveResource` read cached dependency status | A tampered snapshot file could still open/copy through an old node while the watcher was absent | Shared `snapshot-targets.ts`; commands re-read current Folder config and dependency bytes (`service.readDependenciesForFolder`) then re-walk the physical path; `getDependencies` and snapshot `resolveResource` also use the fresh report | Unit tamper/delete/junction/traversal/removal cases; real host old-node tamper refusal and fresh CORRUPT |
| FD-A-01 §3.6: READY-only `snapshotUri`, CORRUPT/BLOCKED have no verified snapshot | Mostly present from round 3 | A cached READY after bytes changed would still expose a URI | Fresh report drives public `DependencyInfo`; only READY gets `snapshotUri`; CORRUPT/BLOCKED omit it | API R3 tests; A2 report; host tamper test |
| FD-A-01 §3.6 vs §3.9: `diagnosticCode` type mismatch | `ExplorerErrorCode` vs resolver vocabulary drifted; duplicated literal sets existed locally in `api.ts` | Replacing `DependencyDiagnosticCode` with `ExplorerErrorCode` would erase valid per-entry states | Retained existing public behavior and `DependencyDiagnosticCode`; single runtime source `EXPLORER_ERROR_CODES` / `DEPENDENCY_DIAGNOSTIC_CODES` and guards in `types.ts`; no alias invented | `r4-dependency-diagnostics-contract.md`; real declaration/Lock → `readDependencies` → public `getDependencies` mixed test; orphan Project rejection |
| FD-A-01 §3.6 expiry/read-only boundary | Snapshot store path could be treated as an ordinary file URI | READY resolver returned a snapshot file without a fresh proof | `resolveResource` only returns a verified READY locked file as `Other` under the owning Project; directories and non-READY paths return `undefined`; API never writes | R3 API tests and commands tests |
| FD-A-02 §3.3/T09: A2 activation must not rely on startup and must use public API | Fixture had `onStartupFinished`; host manually activated before probing | Pre-activation masked command-activation defects | Removed `onStartupFinished`; host asserts consumer/A1 inactive and zero Python documents, then executes the contributed readonly probe; API is obtained only from A1 `activate()` | `r4-a2-consumer-report.json` normal: before `{consumer:false,a1:false,pythonDocs:0}`, after `{consumer:true,a1:true}` |
| FD-A-02 §3.3/T09: A2 menu contribution and node matching | Fixture had no menu contribution and no public `resourceUri` handshake | Manifest or contextValue mismatch would not appear in a normal command test | Fixture contributes `skillStudioNext.a2Probe` to Skills title, exact `skillPackage` context menu and command palette; handler reads only public `TreeItem.resourceUri` and confirms via public API | Manifest and command host checks; real GUI context-menu clicks for configured-root and standalone-root |
| FD-A-02 T09 / multi-root isolation | Existing evidence covered order/alias/major cases; event isolation needed a direct assertion | One Project update/removal must not invalidate a sibling Project | Added service event test with two real Projects; existing host tests cover order, strict URI, removed Folder, links/aliases, no-workspace and refresh no-op | `service-events.test.ts`; host read-only/multi-root/no-workspace; A2 host |
| R1: both `main` capabilities and A1 entries | PR branch and `main` diverged | Overwriting either side would drop C/shared-host or A1 checks | Merged `f997ee1`; retained no path filter, Windows/macOS/Linux Shared Host jobs and Demo VSIX; kept root+C+A1 typecheck, main build chain, A1 four build/test entries, union Biome/Vitest scopes | Diff review; Foundation CI on Ubuntu and Windows |

## 3. R1 integration notes

- `.github/workflows/foundation-check.yml`: no PR path filter; `ubuntu-latest`,
  `windows-latest`, `macos-latest` Shared Host jobs and Demo VSIX retained;
  A1 package job on both Ubuntu/Windows and A1/A2 Windows host jobs retained.
- `package.json`: typecheck now covers root, C (`extensions/dsh-for-vscode`) and
  A1 (`extensions/package-explorer`); main build/check/extension scripts kept;
  A1's `build:package-explorer`, `test:package-explorer-package`,
  `test:package-explorer-host`, `test:package-explorer-a2` restored.
- `biome.json` and `vitest.config.ts`: union of A1, C, plugin, theme and
  foundation scopes; generated/evidence/fixture exclusions retained.
- `tests/foundation/layout.test.ts`: A1 assertion restored; C, theme, extension
  pack and other real-module assertions retained.
- `.gitattributes` immutable snapshot rule remains; fixture generation check is
  covered by the existing host/package flow.

## 4. Local verification (Windows, Node v24.18.0, pnpm 10.34.10, VS Code 1.150.0)

| Command | Result | Evidence |
| --- | --- | --- |
| `pnpm install --frozen-lockfile` | PASS (exit 0) | Dependency resolution skipped; workspace lock up to date |
| `pnpm run typecheck` | PASS (exit 0) | Root + C + A1 TypeScript strict checks |
| `pnpm exec vitest run tests/package-explorer/unit tests/foundation tests/theme-sync` | PASS (16 files / 181 tests) | A1 unit = 13 files / 164 tests; adds foundation 13 + theme-sync 4 |
| `pnpm run lint` | PASS (exit 0) | Biome checked 232 files |
| `pnpm run test:package-explorer-package` | PASS (exit 0) | 59,402 bytes / 21 entries; direct-build sha256 `76c3774d8b523a19d5e011152d4e33090162860696a3f2e5a0a953fa49b4a61f` |
| `pnpm run build:package-explorer && node scripts/package-explorer/run-host-acceptance.mjs --out .../r4-host-acceptance-report.json` | PASS (8/8 scenarios, 1,605 assertions) | `r4-host-acceptance-report.json`; VSIX in host run sha256 `1f932eff98e767b5c6f2014bd1a0b5b30e59b1a7d5baeffc47c968c1d7319053`, 59,402 bytes / 21 entries |
| `node scripts/package-explorer/run-a2-consumer.mjs --out .../r4-a2-consumer-report.json` | PASS (4/4 scenarios, 40 assertions) | `r4-a2-consumer-report.json`; normal 24, no-a1 5, a1-disabled 5, mismatch 6 |
| Isolated VS Code Desktop GUI (A1 + A2 VSIX installed) | PASS for two real context-menu clicks | `r4-gui-menu-report.json`, `r4-gui-menu-configured.png`, `r4-gui-menu-standalone.png` |
| `pnpm run check` | **BLOCKED locally (environment)** — not PASS | Two attempts failed in C lifecycle/claim suites. `windows-host.exe process <current-pid>` prints `MISSING`; `Get-CimInstance Win32_Process -Filter "ProcessId=$PID"` returns no row in this shell environment, so the helper/claim suites time out or return `claim-unavailable`. This is not an A1 change: `git diff origin/main -- extensions/dsh-for-vscode scripts/dsh-for-vscode` is empty. Full check is validated by Foundation CI below. |
| `pnpm run check:governance` | FAIL (9 violations) — historical baseline issue | Exactly the 9 non-UTF-8 DSH history logs under `extensions/dsh-for-vscode/evidence/**` reported by ACT-020. No unrelated logs were modified and no rule was weakened; PR Governance CI passes. |

Host scenario detail: read-only 878; watch 34 (only expected
`skills/alpha/references/guide.md` changed); multi-root 497; config-scope 48;
config-single-workspace 27; deleted-project 60; no-workspace 50;
post-uninstall 11. File hash checks: read-only unchanged, multi-root unchanged,
config scopes unchanged, deleted-project keep unchanged, uninstall clean.

A2 detail: normal 24; no-a1 5; a1-disabled 5; api-version-mismatch 6. In the
normal scenario `beforeCommand` was
`{"consumerActive":false,"a1Active":false,"pythonDocumentCount":0}` and
`afterCommand` was `{"consumerActive":true,"a1Active":true}`. The probe report
source was `activate-return-value`; the command entry reported
`invocationSource:"command", resourceUriPresent:false` and did not claim a menu
click.

## 5. Real GUI menu evidence (automated; not manual walkthrough)

Method: VS Code Desktop 1.150.0 launched from the cached real application with
separate `--user-data-dir`, `--extensions-dir`, and a four-folder
`.code-workspace`. A1 and the minimal A2 fixture were installed as VSIX. The
workbench was driven through its real Electron DevTools endpoint using
`Input.dispatchMouseEvent` for right-clicks and left-clicks on native tree/menu
rows. Screenshots were captured from the real desktop workbench.

- Configured-root Skill (`fixture-workspace / demo-a`): native context menu
  showed `Reveal in Files`, `Copy Relative Path`, `A2 Consumer Probe`,
  `Inspect Skill`. Clicking `A2 Consumer Probe` wrote the probe report with
  `invocationSource: "tree-item"`, `resourceUriPresent: true`,
  `resolution: "configured-root-resource"`, `relativePath: "skills/demo-a"`,
  `isDirectory: true`, `kind: "Other"`. Screenshot:
  `r4-gui-menu-configured.png`.
- Standalone-root Skill (`standalone-skill-project / standalone-skill-project`):
  the same real context-menu action reported
  `resolution: "standalone-root-package"`, empty relative path (Folder URI),
  and the identity checks `packageUri == workspaceUri == skillsRootUri ==
  current Folder URI`; `resolveResource(Folder URI)` remained undefined.
  Screenshot: `r4-gui-menu-standalone.png`.

The manifest check, the real command execution, and the real menu clicks are
reported separately in `r4-gui-menu-report.json`. The GUI capture is automated
and does not replace the required human walkthrough.

## 6. CI evidence (code head)

At code head `f9be40d8047ce8ff61491053de5575a4354f75d8` (the test-only commit
`4d407f5` was added on top before the final evidence push):

- TypeScript Foundation run `52892624004`:
  - Foundation / ubuntu-latest — SUCCESS:
    https://github.com/odango-chan/skill-studio-next/actions/runs/52892624004/job/163748071470
  - Foundation / windows-latest — SUCCESS:
    https://github.com/odango-chan/skill-studio-next/actions/runs/52892624004/job/163748071405
  - Shared Host POSIX keeper — SUCCESS; Demo VSIX — SUCCESS. Shared Host
    production/macOS jobs belong to the merged #49 regression suite and are
    tracked by the same run; they are not A1 acceptance evidence.
- Governance pull-request run `52892624028` — SUCCESS (report-only).

The Foundation jobs run `pnpm run check` twice, A1 packaging on both OSes, and
A1/A2 real Windows Extension Host steps. The final evidence head is recorded in
PR #10 after this file is committed.

## 7. Acceptance matrix (round 4)

| Item | Result | Evidence / limit |
| --- | --- | --- |
| A1-AT-01 independent install / Activity Bar / dual views | PASS (automated real host/GUI) | Read-only host 878 assertions; GUI screenshots show Activity Bar `SKILL Packages` and both views; only A1 plus the acceptance host fixture |
| A1-AT-01d manual interactive walkthrough | NOT_RUN | No human walkthrough; automated GUI/host does not substitute |
| A1-AT-02 configured root / INCOMPLETE / EMPTY / bounded scan | PASS | Multi-root 14 folders, root-a/root-e/root-n; discovery tests |
| A1-AT-03 resource classification / ownership | PASS | read-only + multi-root + discovery tests |
| A1-AT-04 navigation Open/Reveal/Copy, directory vs file, snapshot paths | PASS | Read-only + multi-root host, `commands-snapshot.test.ts`; Open uses preview |
| A1-AT-05 read-only side effects | PASS | Host hash comparisons unchanged; no mutating API/command; snapshot operations write no files |
| A1-AT-06 watcher/refresh/stale-node invalidation | PASS | Watch 34, multi-root event/removal, API unit, service event test |
| A1-AT-07 A2 explicit dependency / API v1 seam | PASS for the minimal fixture seam; formal Skill Python T09 NOT_RUN | A2 4 scenarios + manifest + command + real menu click; no formal A2 implementation |
| A1-AT-08 errors, links, integrity, isolation | PASS | Unit commands/API + read-only/multi-root host + A2 fixture |
| A1-AT-09 deactivate/uninstall | PASS | post-uninstall 11 assertions, fresh host; workspace unchanged |
| FD-A-02 T09 A1-related fixture items | PASS as fixture evidence; overall T09 NOT_RUN | Manifest dependency, apiVersion, missing/disabled/mismatch, command activation without .py, list/resolve/dependencies, events, menu conditions/click |

## 8. Remaining risks and Owner decisions

- **OWNER_DECISION_REQUIRED**: final public type/vocabulary for
  `DependencyInfo.diagnosticCode`; see `r4-dependency-diagnostics-contract.md`.
  Current behavior is preserved as a candidate and not frozen.
- **Local full-check environment limit**: the Windows WMI helper is unavailable
  in this session (see §4), so local `pnpm run check` is not a PASS; only CI
  results establish the full check on both OSes.
- **Windows TOCTOU residual risk**: inherited from round 2/3; links are observed
  and rejected, but an atomic swap between check and open cannot be completely
  excluded on Windows.
- **NOT_RUN**: A1-AT-01d manual walkthrough; formal Skill Python T09/T01–T10;
  independent review of this round; Owner decision on diagnostics.
- The PR remains Open/Draft; this evidence does not self-approve or claim
  independent review.

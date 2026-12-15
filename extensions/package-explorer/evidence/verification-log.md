# SKILL Package Explorer (A1) — verification log

This file records the checks that were actually executed for this branch, with
the real command, environment and result. Nothing here is a projection or an
expected value: a check that was not executed is written as `NOT_RUN`.

> **Round 2 corrective remediation (2026-12-15).** This file is the preserved
> round-1 evidence record and is kept for traceability. The authoritative
> round-2 evidence is in
> [`round2-verification-log.md`](./round2-verification-log.md); the PR #10 body
> summarizes it. Round-1 statements below that are superseded by the round-2
> design-contract remediation include: Package status `INCOMPLETE` (now
> `PARTIAL`), discovery `skills-root` (now `configured-root`), nullable public
> fields (now optional/omitted), files-only `ResourceInfo` (`isDirectory`
> always false; now real directories are included), links resolving to
> `undefined` (now `NOT_READABLE` / `OUTSIDE_WORKSPACE` per target), orphan
> Lock as a fictional `INVALID_PROJECT` dependency entry (now Project-level
> `PROJECT_CONFIG_INVALID`), the single-root 4-dependency A2 fixture (now a
> 3-project `.code-workspace` with READY/BLOCKED/CORRUPT/single
> INVALID_PROJECT and an orphan-Lock Project), and the statement that the
> FD-A-01/FD-A-02 originals were unavailable (the 0.5 originals were read from
> Google Drive for round 2; see `design-baseline.json`). Design documents were
> not modified.

## Environment

| Fact | Value |
|---|---|
| Host OS | Windows 10.0.26300 (real Windows desktop) |
| Node.js | v24.18.0 |
| pnpm | 10.34.10 (from the repository `packageManager` field) |
| TypeScript | 5.9.3 |
| VS Code under test | 1.150.0 (real `Code.exe`, unpacked from the official archive) |
| Extension host isolation | separate `--user-data-dir` and `--extensions-dir` per run |

The Extension Host under test is a real VS Code process, not a mock, not jsdom,
and not a static assertion over the manifest.

## How to reproduce

```bash
pnpm install --frozen-lockfile
pnpm run check                              # typecheck + unit + Biome + builds
pnpm run test:package-explorer-package      # VSIX packaging and content validation
pnpm run test:package-explorer-host         # real Extension Host acceptance (Windows)
pnpm run test:package-explorer-a2           # A2 consumer acceptance (Windows)
node tests/package-explorer/fixtures/generate-workspaces.mjs --check
```

## Executed checks

| # | Check | Command | Result |
|---|---|---|---|
| 1 | Strict TypeScript compile of the extension | `pnpm exec tsc --noEmit -p extensions/package-explorer/tsconfig.json` | PASS (exit 0) |
| 2 | Whole-repository gate (strict typecheck, 116 vitest tests, Biome, builds, theme checks) | `pnpm run check` | PASS (exit 0; 19 theme tests and 4 evidence-redaction tests also passed) |
| 3 | Package Explorer unit suite (84 cases) | `pnpm exec vitest run tests/package-explorer` | PASS (84/84) |
| 4 | Fixture reproducibility | `node tests/package-explorer/fixtures/generate-workspaces.mjs --check` | PASS (76 files identical) |
| 5 | VSIX packaging and content validation | `pnpm run test:package-explorer-package` | PASS (18 entries, 46,364 bytes; no `src/`, no `test/`, no `evidence/`, no `node_modules`) |
| 6 | Real Extension Host acceptance | `pnpm run test:package-explorer-host` | PASS (4/4 scenarios) |
| 7 | Agent entry governance check | `node scripts/governance/check-agent-entry.mjs` | PASS (0 violations) |
| 8 | Skill structure governance check | `node scripts/governance/check-skill-structure.mjs` | PASS (0 violations) |
| 9 | Bilingual structure governance check | `node scripts/governance/check-bilingual.mjs` | PASS (0 violations; structure only) |
| 10 | Governance test suite | `node --test tests/governance/*.test.mjs` | BLOCKED — `P3-11` needs a real Windows symlink (EPERM); see below |
| 11 | A2 consumer acceptance (cross-extension API v1) | `pnpm run test:package-explorer-a2` | PASS (4/4 real host scenarios) |

### A2 consumer acceptance detail

`scripts/package-explorer/run-a2-consumer.mjs` deploys a minimal consumer
extension that declares `extensionDependencies: ["odango-chan.skill-package-explorer"]`
and drives four real Extension Host scenarios in isolated profiles.

| Scenario | What it proves | Result |
|---|---|---|
| `normal` | A1 is installed from its VSIX, the consumer takes the API from `activate()`'s return value (never `extension.exports`), `apiVersion === 1`, `listPackages` / `listResources` / `getDependencies` with an explicit Project URI / `resolveResource` / `onDidChange` around `refresh()` all work, four non-empty DependencyInfo entries cover READY/BLOCKED/CORRUPT/INVALID_PROJECT, a READY snapshot file resolves as `Other`, an invalid snapshot path does not resolve, and a `code`-only structured error is observed | PASS (15/15 assertions) |
| `no-a1` | With A1 absent, VS Code blocks the dependent extension before its own code runs; recorded truthfully as the real host behaviour | PASS (5/5) |
| `a1-disabled` | With A1 installed but launched with `--disable-extension`, the same host-level dependency block applies | PASS (5/5) |
| `api-version-mismatch` | An installed stub that really exports `apiVersion === 2` makes the consumer fail closed with `A2_UNSUPPORTED_API_VERSION` and call no API method | PASS (6/6) |

Observed in `normal`: one `READY` Package, resources
`SkillEntry:1 / Reference:1 / Script:1 / Schema:1`, four dependencies
`ready-demo:READY`, `blocked-demo:BLOCKED`, `corrupt-demo:CORRUPT`,
`invalid-demo:INVALID_PROJECT`, `resolveResource` maps back to
`skills/demo-a/SKILL.md`, the READY snapshot file
`schemas/a.json` resolves with `kind: "Other"`, the corrupt snapshot path is not
resolved as a valid resource, one `onDidChange` event with
`reason: "updated"` is observed around `refresh()`, and
`getDependencies(<outside URI>)` throws `OUTSIDE_WORKSPACE` observed through
`code` only.

Caveat kept explicit: because `extensionDependencies` makes VS Code reject the
activation first, the consumer's own `A1_MISSING` branch is **not reachable at
runtime**; the `no-a1` / `a1-disabled` evidence records the host-level block
instead of pretending the branch ran.

Evidence file: `extensions/package-explorer/evidence/a2-consumer-report.json`.

> Note: the recorded `vsix` SHA-256 values differ between the two reports
> (`host-acceptance-report.json`, `a2-consumer-report.json`) because `vsce`
> embeds ZIP timestamps, so re-packaging identical content produces a different
> archive hash. Both reports package from the same committed `dist` build.

## Round 1 corrective remediation coverage

| Finding | Fix location | New or updated test coverage |
|---|---|---|
| P1-01 Path safety | `paths.ts` (`walkControlledPath`), `discovery.ts`, `dependencies.ts`, `api.ts`, `commands.ts` | `paths.test.ts` segment-walk, missing and link cases; `discovery.test.ts` external-symlink and internal-junction skillsRoot cases; `dependencies.test.ts` `.skill-studio`, snapshot directory and nested parent symlink cases; host `read-only` refuses internal/external link aliases and missing resources (`undefined`) |
| P1-02 API v1 | `types.ts`, `api.ts`, `commands.ts`, A2 consumer fixture | host `read-only` / `multi-root` public shapes, `OUTSIDE_WORKSPACE`, `UNSUPPORTED_SCHEME`, `PROJECT_CONFIG_INVALID`; A2 `normal` 15 assertions including four dependencies and READY snapshot resolution |
| P1-03 Project configuration isolation | `service.ts` (`readProjectSetting`), `root-l-dependencies-b` fixture | host `multi-root`: different root-h/root-l Dependency sets; root-h generation unchanged while root-l becomes `PROJECT_CONFIG_INVALID`; root-l settings restored byte-for-byte |
| P1-04 Scan races | `scan-coordinator.ts`, `service.ts` | `scan-coordinator.test.ts` six deterministic tests with gated real scans and a manual debounce timer: file modification, skillsRoot switch, folder removal, remove then re-add, coalesced refresh, stale configuration fingerprint |
| P2-01 Resource classification | `discovery.ts` (`classifyResource`) | `discovery.test.ts` Project-level `lib`/`output` cases; host `read-only` asserts `lib/generated/thing.proto` is `Other` |
| P2-02 Actual snapshot size | `dependencies.ts` (`readBoundedFile`, `loadSnapshot`) | `dependencies.test.ts` actual-size-over-declared, declared/actual mismatch and link-component cases; the reader uses `open` + `stat` + bounded `read` before reading bytes |
| P2-03 Typed YAML frontmatter | `discovery.ts` (`parseSkillFrontmatter`) | `discovery.test.ts` boolean/number/null/array/object rejections and quoted/block positives; real `root-k-frontmatter-types` fixture files |
| P2-04 Non-empty A2 dependencies | `run-a2-consumer.mjs`, A2 consumer fixture, `a2-host/index.cjs` | `normal` fixture declares READY/BLOCKED/CORRUPT/INVALID_PROJECT; READY snapshot file resolves as `Other`; corrupt snapshot path is refused |
| P2-05 GUI evidence | this evidence log | A1-AT-01 split into manifest contribution and host command registration (PASS) versus actual GUI screenshot and manual walkthrough (`NOT_RUN`) |

## Acceptance matrix

| ID | Requirement | Evidence | Result |
|---|---|---|---|
| A1-AT-01a | Manifest contribution check (part of A1-AT-01) | VSIX installed alone via the real CLI; `read-only` asserts the extension is active, the Activity Bar container and both native tree views are contributed, `extensionDependencies`/`extensionPack` are absent, the six commands and two views are contributed, and the manifest contract is pinned by `tests/foundation/layout.test.ts` | PASS |
| A1-AT-01b | Extension Host command registration (part of A1-AT-01) | `read-only` real host asserts `workbench.view.extension.skillPackageExplorer`, `skillPackageExplorer.skills.focus`, `skillPackageExplorer.dependencies.focus` and the six contributed commands resolve in the live command registry | PASS |
| A1-AT-01c | Actual GUI visibility (part of A1-AT-01) | No screenshot or pixel-level GUI evidence was captured for this corrective round | NOT_RUN |
| A1-AT-01d | Manual interactive walkthrough (part of A1-AT-01) | No human interactive walkthrough was performed | NOT_RUN |
| A1-AT-02 | Limited root discovery, standalone-root, EMPTY, INCOMPLETE | Unit `discovery.test.ts` over `root-a … root-f`; `multi-root` host scenario asserts per-folder `READY` / `EMPTY` / `INCOMPLETE` / `ERROR(PROJECT_CONFIG_INVALID)`, `standalone-root`, and explicit `.agents/skills` | PASS |
| A1-AT-03 | Resource classification and Project ownership | Unit classification assertions plus `read-only` host scenario (`SkillEntry 2, Schema 4, Other 6, Reference 2, Script 2`; Project-level `lib/generated/thing.proto` is `Other`; every `ResourceInfo` carries its `packageUri`/`workspaceUri` and `isDirectory: false`) | PASS |
| A1-AT-04 | Open / Reveal / Copy real navigation | `read-only` scenario: `Open` produces a real `activeTextEditor` on the real file, a Skill node does not replace the editor, `Reveal in Files` executes, `Copy Relative Path` returns the workspace-folder relative path | PASS |
| A1-AT-05 | End-to-end read-only | Runner hashes every file before/after: read-only workspace `27 files, changed: []`, multi-root `changed: []` (the isolation/removal checks temporarily edit and restore root-l settings and the generated `.code-workspace` byte-for-byte); only the `watch` scenario mutates and it changes exactly `skills/alpha/references/guide.md` | PASS |
| A1-AT-06 | Watcher, refresh, stale node invalidation | `watch` scenario: create/edit/delete detection, burst coalescing under 250 ms debounce, generation replacement, watcher rebuild after `skillsRoot` change; `read-only` scenario: a node captured before `refresh()` is refused while a fresh node of the same resource works; `multi-root`: removing root-l publishes `ExplorerChange{reason: "removed"}` with its Project URI and clears the snapshot immediately | PASS |
| A1-AT-07 | A2 `extensionDependencies` and API v1 | A2 consumer acceptance `normal` (four non-empty DependencyInfo entries, READY snapshot resolution, corrupt snapshot refusal) + `no-a1` + `a1-disabled` + `api-version-mismatch` | PASS |
| A1-AT-08 | Errors, out-of-bounds, links, four dependency states | `read-only` (internal/external junction aliases and a missing resource resolve to `undefined`, `UNSUPPORTED_SCHEME`, `OUTSIDE_WORKSPACE`), `multi-root` (`READY` / `BLOCKED` / `CORRUPT` / `INVALID_PROJECT` via `getDependencies`, duplicate ids and unsupported lock version raise `PROJECT_CONFIG_INVALID`), unit limits and segment/link/size safety cases | PASS |
| A1-AT-09 | Deactivation and uninstall have no side effects | `post-uninstall` scenario: extension, views and commands gone, no leftover registration; uninstall workspace `changed: []`; all timers, watchers, views, channels and emitters are owned by `context.subscriptions` | PASS |

A1-AT-01 overall is **PARTIAL**, not PASS: manifest contribution and Extension Host command registration are proven by automation, while actual GUI visibility (no screenshot) and manual interactive walkthrough are `NOT_RUN`.

### Real Extension Host acceptance detail

`scripts/package-explorer/run-host-acceptance.mjs` packages the VSIX, installs it
with the real VS Code CLI into an isolated profile, then runs four real
Extension Host scenarios and finally uninstalls through the CLI.

| Scenario | What it proves | Result |
|---|---|---|
| `read-only` | Activation, both native views, command registration, discovery, classification, empty DependencyInfo list, structured error codes, fail-closed link and missing-resource handling, native Open, directory nodes not opening a document, Copy Relative Path, OutputChannel inspection, stale-node refusal, no mutating API surface | PASS |
| `watch` | Watcher detection of create / edit / delete, 250 ms debounce coalescing a burst, generation replacement, watcher rebuild after a `skillsRoot` change | PASS |
| `multi-root` | Twelve parallel Projects in `workspaceFolders` order, per-folder `READY` / `EMPTY` / `INCOMPLETE` / `ERROR` states, `standalone-root`, explicit `.agents/skills`, one broken Project not hiding the others, root-h and root-l with independent Dependency declarations (root-h generation unchanged while root-l becomes `PROJECT_CONFIG_INVALID`), READY dependency tree content, and a root-l removal event with `reason: "removed"`, matching Project URI and immediate snapshot clear | PASS |
| `post-uninstall` | Extension, views and commands gone after CLI uninstall; workspace untouched | PASS |

Read-only proof from the same run:

- the read-only fixture workspace was hashed (SHA-256 per file, 27 files) before
  installation and after the scenario: `changed: []`;
- the multi-root fixture tree was hashed before and after: `changed: []` (the
  isolation and removal checks temporarily rewrote root-l settings and the
  generated `.code-workspace`; the exact original bytes were restored);
- the uninstall fixture tree was hashed before and after uninstall: `changed: []`;
- the `watch` scenario is the only mutating one and changed exactly one file
  (`skills/alpha/references/guide.md`), which is the file the test edits.

Evidence file: `extensions/package-explorer/evidence/host-acceptance-report.json`
(sanitized: no local user profile path and no absolute workspace path).

## Q-A1-01 · Windows roots and junctions — finding and fix

The real host suite runs inside a temporary workspace whose path is an **8.3
short path** (`c:\Users\Z00587~1\AppData\Local\Temp\...`), while every scanned
path is the canonical long form (`c:\Users\z00587616\AppData\Local\Temp\...`).
The workspace root is still normalized with `resolvePhysicalRoot()` /
`realpath.native`, so the short-root case remains supported. The Round 1
corrective pass changed the target side:

1. `findOwningFolder()` now compares the raw target with both the raw folder
   root and the canonical physical root, but never canonicalizes the target
   itself.
2. Every controlled component below the physical root is walked with `lstat`
   by `walkControlledPath()`. Links and NTFS junctions at any position — the
   configured `skillsRoot`, an intermediate directory, `.skill-studio`,
   `dependencies`, the digest directory, a snapshot file parent, or a resource
   alias — fail closed before any content is read.
3. `resolveResource()` rejects an original path containing a link before it
   consults the snapshot or the scanned resource list. A link inside the
   workspace that aliases a legitimate resource cannot be used, and a link to an
   outside file never resolves.

Regression coverage: unit tests walk real temporary paths for valid nested
files, allowed missing finals, final and intermediate junctions, missing/non-
directory intermediates and invalid segments. Discovery tests cover an
intermediate external symlink and an intermediate internal junction as
`skillsRoot`; dependency tests cover `.skill-studio`, a snapshot directory and a
nested snapshot file parent as links, plus actual-size limits. The real host
`read-only` scenario checks internal/external junctions, an internal alias to a
legitimate resource, an external alias to an outside file and a missing
resource; all record `undefined`. The same scenario still asserts
`resolveResource(listedResourceUri)` returns the same kind and relative path
for a legitimate resource, and that a junction pretending to be a Skill
directory never becomes a Skill.

## Golden Vector

The `skillc/snapshot/v1` framing is implemented exactly as the contract states:
`"skillc/snapshot/v1"` + NUL + file count (u32 BE), then per file sorted by
ascending UTF-8 path bytes `path length (u32 BE)`, `path bytes`, `file length
(u64 BE)`, `raw 32-byte SHA-256`, and a final SHA-256 over the concatenation.

| Vector | Input | Expected | Result |
|---|---|---|---|
| reordered two-file schema bundle | `schemas/a.json` = `{"type":"object"}`, `schemas/z.json` = `{"type":"string"}` | `sha256:2fe116aa838cfa3c6b5cd52fd4a535d7b4a15af28e2222bc0681b88c01f05e2f` | PASS (unit + real host) |
| single-file `mcp-ping` Tool Contract | published v0.1 vector bytes | `sha256:e767fe5bf3914658691d2502a44fc6ae0027f3499f92f854d6694bea8fd456b7` | PASS (unit) |

The algorithm was not modified, relaxed or bypassed to make either vector pass;
the same function is used by the production projection and by the tests.

## Deviations and limitations that must be read with this evidence

1. **`.vscode` is not excluded.** The approved exclusion list is exactly `.git`,
   `node_modules`, `.venv`, `dist`, `build`, `.skill-studio`. A `standalone-root`
   Skill therefore lists `.vscode/settings.json` as an `Other` resource. A1 does
   not add exclusions that the baseline did not approve.
2. **A directory under the skills root without `SKILL.md` is `INCOMPLETE`.**
   The task requires "missing, unparseable or mismatched name" to be shown as
   `INCOMPLETE`; a candidate directory that has no entry file is treated the same
   way instead of being silently hidden.
3. **OS clipboard is not asserted.** `vscode.env.clipboard` on a test host writes
   to the shared desktop clipboard, so Copy Relative Path is asserted through the
   command result and the real read-back is only recorded as a fact.
4. **Native watchers can miss a very early event** right after a directory or
   configuration change. The acceptance retries each mutation inside a bounded
   window (5 s per attempt, 40 s total) and still fails if the watcher never
   fires, so a broken watcher cannot pass.
5. **GUI visibility and manual walkthrough are `NOT_RUN`.** The two views, the
   Activity Bar container and their focus commands are proven to be contributed
   and registered in the live host (manifest contribution plus the generated
   `workbench.view.extension.skillPackageExplorer`,
   `skillPackageExplorer.skills.focus` and
   `skillPackageExplorer.dependencies.focus` commands resolving in the real
   command registry), but this corrective round contains no pixel-level
   screenshot and no human interactive walkthrough. Those two items are
   `NOT_RUN`; A1-AT-01 is therefore PARTIAL, not PASS. `REV-013` belongs to the
   design-document visual review, not to Package Explorer GUI acceptance.
6. **Design document status.** FD-A-01 is still a Draft. Nothing in this branch
   modifies its status or claims Owner approval.
7. **A2 now observes non-empty dependencies through the public API.** The
   acceptance workspace declares four DependencyInfo entries:
   `ready-demo:READY`, `blocked-demo:BLOCKED`, `corrupt-demo:CORRUPT` and
   `invalid-demo:INVALID_PROJECT`; a READY snapshot file resolves as `Other`,
   and a corrupt snapshot path is refused. The unit suite and A1 `multi-root`
   host scenario additionally cover duplicate-id and unsupported-lock
   `PROJECT_CONFIG_INVALID` failures.
8. **The consumer's own `A1_MISSING` branch is source-reviewed, not runtime-proven.**
   A declared `extensionDependencies` makes VS Code reject the activation before
   the consumer's code runs, so the honest evidence is the host-level block
   recorded in `no-a1` and `a1-disabled`.
9. **FD-A-01 / FD-A-02 design text is not stored in this repository.** The
   public field names restored here are the FD-A-01 §3.6 field set enumerated in
   the corrective task; the design files were not available in the workspace to
   quote their exact optionality markers. Nullable fields are represented as
   explicit `null` values. No design document was modified. The next independent
   review should check the §3.6 optionality/type wording against the
   authoritative design before this branch is considered closed.

## Environment limitation recorded as NOT_RUN

`pnpm run check:governance` fails on this machine, and the failure is **not**
caused by this branch (`git diff origin/main -- scripts/governance tests/governance`
is empty):

```
✖ P3-11: a symlinked checkout path still runs the check instead of silently exiting 0
  Error: EPERM: operation not permitted, symlink '<repo>' -> '%TEMP%\gov-symlink-*\repo-link'
      code: 'EPERM', syscall: 'symlink'
```

That governance test creates a real **symbolic link**, which on Windows requires
`SeCreateSymbolicLinkPrivilege` (Developer Mode or elevation). This workstation
does not grant it. NTFS **junctions** are unaffected and are what the A1 suites
use. On the workflow runners this privilege is available, so the check is
expected to pass in CI; locally it is recorded as `BLOCKED` by the environment
rather than reported as a pass.

The three governance structure checks (`check-agent-entry.mjs`,
`check-skill-structure.mjs`, `check-bilingual.mjs`) are not affected: this branch
adds no `docs/**` or `.agents/skills/**` file.

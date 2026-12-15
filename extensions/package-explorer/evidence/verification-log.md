# SKILL Package Explorer (A1) — verification log

This file records the checks that were actually executed for this branch, with
the real command, environment and result. Nothing here is a projection or an
expected value: a check that was not executed is written as `NOT_RUN`.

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
| 2 | Whole-repository gate (typecheck, 93 unit tests, Biome, builds, theme checks) | `pnpm run check` | PASS (exit 0) |
| 3 | Package Explorer unit suite (63 cases) | `pnpm exec vitest run tests/package-explorer` | PASS (63/63) |
| 4 | Fixture reproducibility | `node tests/package-explorer/fixtures/generate-workspaces.mjs --check` | PASS (63 files identical) |
| 5 | VSIX packaging and content validation | `pnpm run test:package-explorer-package` | PASS (17 entries, no `src/`, no `test/`, no `evidence/`, no `node_modules`) |
| 6 | Real Extension Host acceptance | `pnpm run test:package-explorer-host` | PASS (4/4 scenarios) |
| 7 | Agent entry governance check | `node scripts/governance/check-agent-entry.mjs` | PASS (0 violations) |
| 8 | Skill structure governance check | `node scripts/governance/check-skill-structure.mjs` | PASS (0 violations) |
| 9 | Bilingual structure governance check | `node scripts/governance/check-bilingual.mjs` | PASS (0 violations; structure only) |
| 10 | Governance test suite | `node --test tests/governance/*.test.mjs` | BLOCKED — `P3-11` needs a real Windows symlink (EPERM); see below |

### Real Extension Host acceptance detail

`scripts/package-explorer/run-host-acceptance.mjs` packages the VSIX, installs it
with the real VS Code CLI into an isolated profile, then runs four real
Extension Host scenarios and finally uninstalls through the CLI.

| Scenario | What it proves | Result |
|---|---|---|
| `read-only` | Activation, both native views, command registration, discovery, classification, four dependency states via API, structured error codes, junction handling, native Open, directory nodes not opening a document, Copy Relative Path, OutputChannel inspection, stale-node refusal, no mutating API surface | PASS |
| `watch` | Watcher detection of create / edit / delete, 250 ms debounce coalescing a burst, generation replacement, watcher rebuild after a `skillsRoot` change | PASS |
| `multi-root` | Eleven parallel Projects in `workspaceFolders` order, per-folder `READY` / `EMPTY` / `INCOMPLETE` / `ERROR` states, `standalone-root`, explicit `.agents/skills`, one broken Project not hiding the others, READY dependency tree content | PASS |
| `post-uninstall` | Extension, views and commands gone after CLI uninstall; workspace untouched | PASS |

Read-only proof from the same run:

- the read-only fixture workspace was hashed (SHA-256 per file, 27 files) before
  installation and after the scenario: `changed: []`;
- the multi-root fixture tree was hashed before and after: `changed: []`;
- the uninstall fixture tree was hashed before and after uninstall: `changed: []`;
- the `watch` scenario is the only mutating one and changed exactly one file
  (`skills/alpha/references/guide.md`), which is the file the test edits.

Evidence file: `extensions/package-explorer/evidence/host-acceptance-report.json`
(sanitized: no local user profile path and no absolute workspace path).

## Q-A1-01 · Windows roots and junctions — finding and fix

The real host suite runs inside a temporary workspace whose path is an **8.3
short path** (`c:\Users\Z00587~1\AppData\Local\Temp\...`), while every scanned
path is the canonical long form (`c:\Users\z00587616\AppData\Local\Temp\...`).
Two real defects were found here and fixed:

1. `path.relative` between a short and a long form of the same directory is a
   long `..\..\` chain, so raw comparison is not sufficient. `canonicalPath()`
   now uses `realpath.native`, which expands short names, and ownership is
   decided on canonical paths for both the root and the file target.
2. The A2 consumer probe then exposed that `resolveResource()` rejected a real
   listed resource with `OUTSIDE_WORKSPACE`, because the file target was passed
   to a directory-only resolver. The target now uses the canonical *path*
   resolver.

Regression coverage: a unit test asserts that a short `%TEMP%` path expands to
its long form, and the real host `read-only` scenario asserts
`resolveResource(listedResourceUri)` returns the same kind and relative path.
NTFS junctions are exercised in the same scenario: an internal junction reports
`NOT_READABLE`, a junction leaving the workspace reports `OUTSIDE_WORKSPACE`, and
a junction pretending to be a Skill directory never becomes a Skill.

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
5. **No visual (screenshot) verification is claimed here.** The two views,
   the Activity Bar container and their focus commands are proven to be real and
   registered in the live host (manifest contribution plus the generated
   `workbench.view.extension.skillPackageExplorer`,
   `skillPackageExplorer.skills.focus` and
   `skillPackageExplorer.dependencies.focus` commands resolving in the real
   command registry), but this evidence contains no pixel-level screenshot.
   Visual confirmation remains `NOT_RUN` and is the residual item from
   `REV-FD-A-01-DESIGN-02` / REV-013.
6. **Design document status.** FD-A-01 is still a Draft. Nothing in this branch
   modifies its status or claims Owner approval.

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

# Shared DSH Host production acceptance — Windows candidate evidence

- **Validated product head:** `39f5f5c8aef855493d4d13d7388bc5eda89cd703` (Draft PR #35).
- **Machine harness:** [`scripts/dsh-for-vscode/shared-host-production-acceptance.mjs`](../../../../scripts/dsh-for-vscode/shared-host-production-acceptance.mjs).
- **Full local evidence:** [`full-windows-39f5f5c.json`](full-windows-39f5f5c.json) — **PASS, 19 passed / 0 failed / 0 blocked / 0 NOT_RUN**.
- **Environment:** Windows x64, real VS Code `1.151.1`, pinned DSH `0.2.2-rc.5`, Node `v24.18.0`, real configured DSH model provider. The separate external DSH process was started before Skill Studio and survived the last-window stop.
- **CI evidence:** [TypeScript Foundation run 51923358093](https://github.com/odango-chan/skill-studio-next/actions/runs/51923358093) succeeded. Its `shared-host-production-lifecycle` Windows job is lifecycle-only and honestly remains **PARTIAL**: `MODEL.CONCURRENT`, `TOOL.CONCURRENT`, `FILE.ISOLATION`, `WORKSPACE.A_MODEL`, and `HOST.RECOVERY_MODEL` are emitted as **NOT_RUN** because that job has no model credentials. Artifact: `shared-host-production-lifecycle-windows`.

This is candidate implementation evidence for the Issue #32 Owner decisions. It is not the Owner's final Windows acceptance.

## What actually ran

The harness launched one real VS Code profile and opened two windows for separate folders. It found both real Extension Hosts through their inspector endpoints, invoked `skillStudio.openDshChat` so both Webviews actually resolved, and inspected the extension's runtime state (not a mock). Every step below passed:

| Gate | Observed result |
| --- | --- |
| Two windows, one Host | Two distinct window IDs, extension-host PIDs and leases; one supervisor-owned DSH Host instance/PID. Both Webviews rendered and loaded the real DSH frame. |
| Window state isolation | Distinct LocalAdapter ports and distinct persistent Session IDs; each live DSH Session reported its own Workspace path, `SYNCED` and verified. |
| Concurrent real model prompts | Both windows sent prompts concurrently through their own LocalAdapter. The real model completed both responses in the same Session that requested them (about 15 s). |
| Concurrent tools | Each Session ran its own `pwsh` echo token and file read/write. Neither Session's log contained the other Session's tool token. |
| File-tool isolation after the guard | Both windows' in-Workspace reads and writes succeeded. Worse, both cross-Workspace `read` attempts and both cross-Workspace `write` attempts were **denied** with `Shared Host file isolation`. The foreign write files were absent and no foreign marker content appeared in the other Session. |
| Workspace switch | Window A followed a real `vscode.openFolder` from project A to project A2. The Host instance stayed the same; A kept its Session ID and a real file-tool read saw `marker-a2.txt` under the new root. Window B stayed connected, `SYNCED`, on its original Session and root. |
| Single-window reload | Reloading Window A restarted its Extension Host; the Host stayed the same, the Session ID was preserved, and Window B stayed connected and `SYNCED`. |
| Host crash during active work | The harness killed the owned DSH Host process after a real shell tool call was in flight. The supervisor created one new Host generation; both windows reconnected automatically and kept their original Session IDs despite the WorkspaceSync revision conflict that can follow a Host restart. Both restored Sessions then accepted another real model response. |
| Last-window policy | Closing Window B left Window A connected and the Host alive. Closing Window A stopped the owned Host and the supervisor; the state became `stopped`, zero test VS Code processes remained, and no test lease remained. |
| Separate DSH untouched | A DSH process started as a separate external profile before Skill Studio remained alive after the last Skill Studio window stopped. |

## Supporting local checks on the validated code

| Check | Result |
| --- | --- |
| `pnpm run typecheck` | PASS (exit 0) |
| `pnpm run check:ca-mode-plugin` | PASS (`ca-mode plugin artifacts are up to date`) |
| `pnpm run build:extension` | PASS (exit 0) |
| `pnpm exec vitest run extensions/dsh-for-vscode/test/unit/workspace-sync.test.ts extensions/dsh-for-vscode/test/unit/shared-host-supervisor.test.ts dsh/plugins/ca-mode/test/shared-host-shutdown.test.ts` | **26/26 PASS** |
| Full `pnpm run test` | **745 passed, 1 failed, 5 skipped**; the one failure was the existing `local-adapter-theme` malformed/oversized ack test receiving `ECONNRESET`. The isolated file was rerun three times: **8/8 PASS each time**. The full-suite failure is recorded, not rewritten as PASS. |
| Changed-file Biome | PASS |
| Local `pnpm run lint` | BLOCKED by pre-existing nested `.agents/worktrees/*/biome.json` root configuration; not attributed to this change. |

## Follow-up CI on PR #35 head `ed8d7da` (2026-12-26)

The product implementation validated above remains unchanged after `39f5f5c`. A GitHub compare of `39f5f5c...ed8d7da` shows the eight follow-up commits changed only the workflow, acceptance harness, this evidence report/JSON, and extension package description; no production runtime source changed after the real-model 19/19 validation.

- **Workflow run:** [51925789046](https://github.com/odango-chan/skill-studio-next/actions/runs/51925789046) — overall **SUCCESS**; all six jobs succeeded.
- **Windows real VS Code / DSH lifecycle-only job:** **PARTIAL, 18 passed / 0 failed / 0 blocked / 5 NOT_RUN**. The five model-dependent gates are explicitly NOT_RUN because CI has no model credentials: concurrent model responses, concurrent tool execution, cross-Workspace file-tool isolation, post-Workspace-switch real file-tool read, and real model response after Host crash recovery.
- The same-profile repeat-cycle assertions both passed:
  - `REPEAT.1.START` / `REPEAT.1.STOP`: fresh Host identity, two distinct Extension Hosts/adapters/Sessions, surviving window remains healthy after its peer closes, then final-window shutdown leaves zero leases, Host, supervisor, or test VS Code processes.
  - `REPEAT.2.START` / `REPEAT.2.STOP`: same assertions pass again with a new Host identity and a higher generation.
- The primary lifecycle checks also passed: two real windows share one supervisor-owned Host; per-window Session/adapter/Workspace state remains distinct; Workspace switch and one-window reload do not disturb the peer; Host crash recovery restores both Session IDs; closing one window preserves the other; final-window close stops owned Host/supervisor; an independently started DSH process remains untouched.
- **POSIX keeper process-group cleanup:** Linux and macOS jobs both **SUCCESS** in the same run. Each test kills the supervisor and verifies its descendant process is reaped by the keeper. This is process-group ownership evidence only, not full POSIX VS Code/DSH lifecycle acceptance.
- **Foundation:** Ubuntu and Windows checks succeeded. Windows real VS Code Extension Host smoke, theme install/uninstall, and cache hygiene steps succeeded. Ubuntu appropriately skips Windows-only GUI checks. Demo VSIX build/package acceptance succeeded.

CI artifacts are attached to run 51925789046, including `shared-host-production-lifecycle-windows` and `skill-studio-pr35-ed8d7da`.

**Interpretation:** the repeat-launch/close regression gap is now covered by a real Windows VS Code lifecycle run, and POSIX keeper cleanup is verified on both Linux and macOS. Do not upgrade this result to full model/tool/file isolation acceptance: that evidence remains the separate real-model Windows 19/19 run above, on the unchanged product implementation. Owner final acceptance is still required before changing the default feature gate or declaring production rollout complete.

## Windows-only closeout rerun on PR #35 head `2067d05` (2026-12-26)

Per Owner direction, macOS is excluded from the current acceptance scope and is not a release/closeout gate. The Windows and Linux results below are the applicable checks.

- **Workflow:** [51926955538](https://github.com/odango-chan/skill-studio-next/actions/runs/51926955538). The Windows lifecycle job, Windows Foundation, Ubuntu Foundation, Ubuntu POSIX keeper, and Demo VSIX jobs all completed **SUCCESS**. The macOS keeper job remained queued and is intentionally ignored.
- **Windows real VS Code / pinned DSH lifecycle:** **PARTIAL, 18 passed / 0 failed / 0 blocked / 5 NOT_RUN**. All required lifecycle gates passed. The five model-credential-dependent gates remain explicitly NOT_RUN (real concurrent model responses, concurrent tool execution, cross-Workspace file-tool isolation, post-Workspace-switch real file-tool read, and real model response after Host crash recovery); no CI model credentials are configured.
- **Repeated same-profile lifecycle:** both cycles passed:
  - `REPEAT.1.START`: fresh Host identity, two distinct Extension Hosts/adapters/Sessions, two leases.
  - `REPEAT.1.STOP`: peer window remained healthy; final close left zero leases, owned Host, supervisor, and test VS Code processes.
  - `REPEAT.2.START`: another fresh Host identity and higher generation, with the same two-window isolation.
  - `REPEAT.2.STOP`: same clean final shutdown; zero leases and owned processes remained.
- **Windows Foundation:** SUCCESS, including strict typecheck/unit/format/build checks, real VS Code Extension Host smoke, theme install/uninstall, and cache hygiene.
- **Ubuntu Foundation / POSIX keeper:** SUCCESS. The keeper process-group cleanup test passed on Linux. This is process-group ownership evidence, not full Linux VS Code + DSH lifecycle acceptance.
- **Demo VSIX:** SUCCESS.

The Windows lifecycle artifact is attached to run 51926955538 as `shared-host-production-lifecycle-windows`. Its emitted summary is `PARTIAL` by design because the five model-dependent gates are NOT_RUN; there are no failed or blocked gates.

The product runtime remains the implementation validated by the separate real-model Windows **19/19 PASS** run on commit `39f5f5c`. Subsequent commits through `2067d05` are CI/harness/evidence/package-description changes; no production runtime source was changed after that real-model run. The current PR head is `2067d058ba202600266c5f8824e1e9aa8ca279e7`.

**Current interpretation:** Windows lifecycle closeout and Linux keeper cleanup pass. Full model/tool/file acceptance continues to rely on the separate Windows real-model 19/19 evidence, not on this lifecycle-only CI. Owner's final acceptance remains the outstanding product decision. macOS is deliberately out of scope for this closeout.

## Real-VS Code 1.150.0 lifecycle cross-check

The same harness was also run locally in lifecycle mode with cached official VS Code `1.150.0`, because the CI job uses that version. It produced **PARTIAL, 14 passed / 0 failed / 5 NOT_RUN**, with the same lifecycle gates passing and model/tool/file gates explicitly not claimed. This run is not the full acceptance above.

## Scope and limits

- The file guard covers DSH file/search tools through its official `ctx.tools.guard()` facility. It is not an OS sandbox for arbitrary shell commands.
- Full POSIX VS Code + DSH lifecycle acceptance remains NOT_RUN; only POSIX keeper process-group cleanup has been verified on Linux and macOS. No release, tag, publish, merge, Ready conversion, or `main` change was performed.
- The harness never records cookies, launch tokens, adapter secrets or raw panel evidence. The checked-in evidence contains test marker tokens only and has local paths redacted.
- Owner final acceptance on Windows remains a separate step.

## Reproduce

With `SSN_DSH_LAUNCHER` pointing at the pinned DSH `0.2.2-rc.5` launcher and `SSN_VSCODE_EXECUTABLE` pointing at a real VS Code executable:

```powershell
$env:SSN_ACCEPTANCE_MODEL = "1"          # real configured model credentials required
$env:SSN_ACCEPTANCE_EVIDENCE_PATH = "<path-to-output.json>"
node scripts/dsh-for-vscode/shared-host-production-acceptance.mjs
```

The harness creates a temporary short-path profile, both project folders, two real VS Code windows and a separate external DSH. Use `SSN_ACCEPTANCE_MODEL=0` only for the lifecycle-only CI mode; those model/tool/file gates are then reported as `NOT_RUN`.

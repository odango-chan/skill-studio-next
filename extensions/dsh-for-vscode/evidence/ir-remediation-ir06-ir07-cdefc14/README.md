# FD-C-01 IR-06 / IR-07 remediation evidence

- Source commit: `cdefc14a91a3a1a77ac361d62b3d86c4222b40e8`
- Branch: `feat/fd-c-01-dsh-vscode`
- Worktree: clean source tree at run time (evidence outputs excluded)
- Baseline launcher: DSH `0.2.2-rc.5`, pinned through `SSN_DSH_LAUNCHER`
- Environment: Windows x64, Node `v24.18.0`, pnpm `10.34.10`, VS Code `1.150.0`

The canonical evidence files under `extensions/dsh-for-vscode/evidence/` are left
unchanged. This directory is an additive record for the IR-06 / IR-07 remediation
round.

## Commands and results

| Command | Result |
|---|---|
| `pnpm run check` | PASS — 24 test files / 361 tests, typecheck, Biome (99 files), extension build, smoke build and theme checks |
| targeted `vitest run` for `launcher-stop.test.ts`, `manager-start-failure.test.ts`, `record-merge.test.ts` | PASS — 3 files / 35 tests |
| `pnpm run test:extension-lifecycle` | PASS — 15/15 |
| `pnpm run test:extension-host` | PARTIAL — 24/28 passed, 4 BLOCKED |
| `pnpm run test:extension-plugins` | PASS — 17/17 |
| `pnpm run test:extension-pack` | PARTIAL — 7/9 passed, 1 BLOCKED, 1 NOT_RUN |
| `pnpm run test:extension-installed-plugins` | PASS — 12/12 |
| `pnpm run test:extension-gui` | PASS — 11/11 (real VS Code desktop + real DSH reply) |

The targeted regression
`pnpm exec vitest run extensions/dsh-for-vscode/test/unit/launcher-stop.test.ts extensions/dsh-for-vscode/test/unit/manager-start-failure.test.ts extensions/dsh-for-vscode/test/unit/record-merge.test.ts --reporter=json --outputFile=<temp>`
produced 35 passing assertions covering the IR-06 spawn lifecycle and IR-07
record/reload scenarios.

## Remaining non-PASS states

- `vscode-host.json` PARTIAL: HOST.C3.07, HOST.C3.08, HOST.C3.09 and HOST.S5.03
  are BLOCKED by the documented B-side / harness prerequisites.
- `pack.json` PARTIAL: S5.07 is BLOCKED and S5.08 is NOT_RUN.

These states are retained from the acceptance scripts and are not converted to
PASS.

## Notes

- An initial lifecycle run without a pinned launcher used the machine default DSH
  `0.3.0-rc.2` and failed C1.02; it is not the recorded acceptance run. The
  evidence above was produced with the verified `0.2.2-rc.5` launcher.
- `verification.json` records the targeted test names/statuses, the `pnpm check`
  summary, source/worktree provenance and the built-artifact SHA-256 manifest.
- Each acceptance JSON records its own artifact SHA-256 manifest and real
  command/source/worktree metadata.

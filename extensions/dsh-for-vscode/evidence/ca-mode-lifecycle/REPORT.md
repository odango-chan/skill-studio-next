# PR #21 — CA Mode lifecycle remediation and real-host regression

Date: 2026-12-23

Branch: `feat/ca-mode-foundation-locale-20261223`

Base: `ff861fc580e7326f5389a34316dc36baea4afbab`

Code/test head at the time of these evidence runs:
`f11cfb899643f070a8029ccfe293d9e44a863a4e` (and `b83aa560dda4482a413f035a1ff74547067d7c03`
for the repeated lifecycle run after evidence path redaction).

The evidence files are committed after that head. The real-host evidence
files record their own source commit in `source.commit` where the script
supports provenance.

This round is limited to FND-PR-21-01, FND-PR-21-02, the user-directory
safety audit, and the related real-host regression. The DSH version was not
upgraded; the main-home headline remains an upstream-blocked item.

## FND-PR-21-01 — Slot lifecycle

`dsh/plugins/ca-mode/src/client.ts` now owns both Slot injections through
`ctx.effect()`:

- `conversation.input.placeholder` → `skill-studio-ca-mode-guide`
- `conversation.input.dock` → `skill-studio-ca-mode-home`

Each effect returns the disposer from `slots.inject()`, and the injection
callback returns the disposer from `slots.register()`. Plugin unload therefore
calls the injection controller, which calls the registration disposer. A
disabled/re-enabled plugin registers the two contributions once instead of
leaving the previous declarations alive.

Tests added in `dsh/plugins/ca-mode/test/client-lifecycle.test.ts` cover:

- first activation registers exactly two Slot contributions;
- plugin dispose removes both registrations and the locale namespace;
- a Slot declaration collapse removes the contribution and a later declaration
  registers it exactly once;
- five enable/disable cycles leave no duplicate registration;
- normal/standard Sessions are not claimed and a non-blank Session does not
  render the CA home.

## FND-PR-21-02 — Locale async lifecycle

`dsh/plugins/ca-mode/src/locale-sync.ts` now:

- advances a generation on every `start()`/`stop()`;
- aborts the active fetch with an `AbortController` and clears the poll timer on
  stop;
- tracks in-flight generations in a set instead of resetting a boolean
  `inFlight` flag when stopped;
- checks the owning generation after every await (fetch, JSON, setLocale,
  ACK write) before writing locale state or sending a later ACK;
- keeps old-generation responses from overwriting a newer generation.

Deferred-Promise tests in `dsh/plugins/ca-mode/test/locale-sync.test.ts` cover
stop during fetch, stop during JSON parsing, stop immediately before
`setLocale`, stop during ACK, stop followed by start, an old-generation
response returning after the new generation, and repeated stop/start without
duplicate pollers. They do not rely on timers to manufacture the race.

## Automated verification

| Check | Command | Result |
|---|---|---|
| CA Mode plugin tests | `pnpm exec vitest run dsh/plugins/ca-mode/test` | PASS — 5 files, 105 tests |
| Full unit suite (serialized) | `pnpm exec vitest run --reporter=dot --maxWorkers=1` | PASS — 50 files passed, 1 skipped; 712 tests passed, 5 skipped |
| Root TypeScript | `pnpm exec tsc --noEmit -p tsconfig.json` | PASS |
| Extension TypeScript | `pnpm exec tsc --noEmit -p extensions/dsh-for-vscode/tsconfig.json` | PASS |
| Changed-file Biome | `pnpm exec biome check <changed source/test/script files>` | PASS |
| CA plugin artifact | `pnpm run check:ca-mode-plugin` | PASS |
| Extension build | `pnpm run build:extension` | PASS |
| Theme validation | `pnpm run check:theme` | PASS — 19 tests |
| Theme plugin artifact | `pnpm run check:theme-plugin` | PASS |
| Theme plugin package | `pnpm run check:theme-plugin-package` | PASS |
| Theme plugin evidence | `pnpm run check:theme-plugin-evidence` | PASS — 4 tests |

`pnpm run lint` at the repository root remains blocked by pre-existing nested
`biome.json` roots under `.agents/worktrees/*`; the changed files above pass
Biome. The default parallel full unit run also showed one intermittent
`ECONNRESET` in the unchanged
`extensions/dsh-for-vscode/test/unit/local-adapter-theme.test.ts`; that file
passed when rerun alone and the serialized full suite passed.

## Real-host evidence

### CA Mode Slot lifecycle — real DSH 0.3.0-rc.2 + real headless Chrome

`scripts/dsh-for-vscode/ca-mode-lifecycle-acceptance.mjs` boots a real DSH Web
host on an isolated profile, installs the real CA bundle through the native
`PluginManager`, and drives the real DSH page through CDP.

Evidence: `lifecycle.json` — 10 passed, 0 failed, 1 not run. The lifecycle
harness now redacts both Windows and forward-slash temp/home path forms; the
run was repeated on `b83aa560dda4482a413f035a1ff74547067d7c03` with a clean
worktree and no local user path in the recorded evidence.

Key observations:

- CA-L02: one CA client boot entry, one CA dock, CA preset, CA guide and
  subtitle/tagline in English.
- CA-L03/L04: DSH's native Plugins page disables the bundle live; the client
  contribution disappears and the composer remains usable.
- CA-L05/L06: re-enabling the bundle live restores exactly one CA dock and one
  guide with no client-sync failure.
- CA-L07/L08: a clean boot with the bundle deselected has zero CA boot entries,
  a native `Standard mode` Session, no CA UI, a working composer and retained
  Session history.
- CA-L09/L10: a clean re-enable boot loads one CA boot entry and exactly one
  CA home, retaining the earlier Session history.

The single `NOT_RUN` step in this standalone-host run is `CA-L11`
(LocaleSync stop-during-request on a managed page). The standalone lifecycle
host has no C locale bridge, so that step stays `NOT_RUN` in `lifecycle.json`;
it is now covered by the separate managed-host run below.

### Managed locale stop-during-request — real DSH 0.3.0-rc.2 + real C Local Bridge

Evidence: `locale-managed.json` — 5 passed, 0 failed.
Source commit `840844c283732d50171d382cab17b20af3085f94`, clean worktree.
Run on 2026-12-23 (`win32-x64`, Node `v24.18.0`, DSH `0.3.0-rc.2`,
headless Chrome), command
`node scripts/dsh-for-vscode/ca-mode-locale-managed-acceptance.mjs` with
`DSH_INSTALL_DIR`, `DSH_NODE_EXECUTABLE` and `CHROME_PATH` set.

The harness layers real components end to end:

- a real DSH Web host booted on an isolated `DSH_HOME`;
- the real `@skill-studio-next/ca-mode` bundle installed and selected through
  DSH's native plugin CLI;
- the real C Local Bridge (`startLocalAdapter`) in front of that host with the
  real C `LocaleSync` state/ACK owner as `localeBridge`;
- a real headless Chrome driven over CDP into the adapter-served managed page
  (`/dsh-<token>/...`), with CDP `Fetch` interception holding real locale-state
  and ACK requests in flight.

Observed steps:

- `LOC-01`: the real managed CA Mode home loads while the first
  `GET __skill-studio/locale-state` request is held in flight; bridge revision
  is 1 (`zh`), no ACK yet, document language still `en`.
- `CA-L11a`: disabling the CA bundle through DSH's native Plugins page during
  that held state fetch stops the runtime. The held request is aborted (CDP
  release returns `Invalid InterceptionId`, recorded as `not-delivered`); DSH
  document language stays `en`, no `setLocale`, no ACK, and the state GET count
  stays frozen over a 2.6 s poll window. The page did not reload.
- `LOC-02`: re-enabling the bundle starts a new generation that applies the
  managed locale, converges to `zh-CN`, and produces exactly one accepted
  revision-1 ACK (`requested=zh`, `active=zh`, `applied=true`).
- `CA-L11c`: after the C locale changes to revision 2 (`en`), the real ACK
  POST is held in flight and the bundle is disabled. Stop aborts the request;
  no revision-2 ACK is accepted or even reaches the bridge, no later ACK or
  state poll appears in the poll window, and the document language stays `en`.
- `CA-L11d`: a revision-3 state response is held at the response stage while
  the bundle is disabled and re-enabled for revision 4 (`en`). The old request
  is aborted on stop; the new generation converges to `en` with exactly one
  accepted revision-4 ACK and zero revision-3 ACKs/attempts.

Limitation of the real-host phase: because the runtime aborts the in-flight
`AbortController` on stop, the old request never resolves in the browser, so
the post-await generation fence for JSON parsing / pre-`setLocale` is not
triggered independently there. Those windows remain covered by the
deferred-Promise unit tests in `dsh/plugins/ca-mode/test/locale-sync.test.ts`,
and the managed locale channel in real VS Code remains covered by `GUI.16` in
`gui-full.json`. Together these close `CA-L11`.

### Real VS Code + managed DSH GUI

Evidence: `gui-full.json` — 17 passed, 0 failed, 0 blocked, 0 not run.
Source commit `2ef063c4aaf6233aafff5a684ef6121716a7d87d`, clean worktree.

The run includes:

- the CA Mode entry contribution and managed locale follow in the real VS Code
  Secondary Side Bar (`GUI.16`);
- a real Agent chat reply and real shell tool call;
- the C3 A→B and B→C workspace transitions without restarting DSH, with Chat
  history preserved;
- native DSH manual working-directory handling and Restore Follow;
- two independent VS Code windows with distinct managed DSH instances;
- real cleanup and credential redaction.

Screenshots in `screenshots/` were captured from the real workbench. The
implementing model does not accept images and did not inspect their rendered
appearance.

### C3 Workspace Binding — real DSH 0.3.0-rc.2

Evidence: `c3-workspace.json` — 16 passed, 0 failed, 2 pre-existing NOT_RUN
(`C3-09` two-window case and `C3-12` unsupported-kind case). The two-window
case is covered by the real GUI run.

### ThemeSync regression

Evidence: `theme-managed.json` — 14 passed, 0 failed.

The first two real-host runs exposed a timing bug in the acceptance harness:
M.04 sampled the real acknowledgement after a fixed 1.2 s wait, racing the
plugin's 1.2 s poll on this Windows host. The assertion was not weakened; the
harness now waits up to 8 s for the observed revision-1 acknowledgement
(`scripts/dsh-for-vscode/theme-managed-acceptance.mjs`). The rerun passed.

Real VS Code ThemeSync host evidence: `extensions/dsh-for-vscode/evidence/vscode-theme-host.json`
— 5 passed, 0 failed (VS Code 1.150.0 on win32-x64).

### Ordinary DSH behavior

The clean CA-disabled boot in `lifecycle.json` (CA-L08) loads zero CA client
entries, creates a new Session with the native `Standard mode` preset, shows
the native composer and headline, and retains earlier Sessions. The full GUI
run additionally proves ordinary DSH Chat/Session behavior with the bundle
enabled.

## Upstream / unresolved items

- **Main-home Headline Slot:** still `DEFERRED_UPSTREAM` per the Owner
  decision recorded in Issue #20. The native `Into the Unknown` /
  `探索未至之境` headline remains. No CSS/DOM injection, shadow main, upstream
  patch or DSH upgrade was used.
- **Agent Preset metadata localization:** still awaits the official API; no
  non-official workaround was added.
- **Live HMR disable followed by another new Session:** during exploratory
  real-host runs, disabling the CA bundle live through DSH's native Plugins
  page and then creating another Session in the same still-running Host
  returned:

  `dsh-scope: scope key is already bound to a parent; re-linking requires the binding returned by the original bind`

  A clean boot with the bundle deselected creates a native Session normally
  (CA-L08), so the acceptance uses a restart for native-mode verification.
  This observation is recorded in `lifecycle.json` as
  `OBS-HMR-NEW-SESSION`. It is outside the CA plugin's own Slot/locale code
  and is left for an upstream/Dsh-side follow-up rather than patched here.

## Review boundary

This evidence was produced by the implementing agent. It is not an independent
review or approval. The author does not approve PR #21. Screenshot files are
committed for human visual review.

# User-directory safety audit — PowerShell `$HOME` collision

Date: 2026-12-23

Scope: the prior cleanup command that targeted the user directory because the
PowerShell automatic variable `$HOME` collided with the intended temporary
variable `$home`. The audited path is `<USER_HOME>\profiles\skillstudio`.

The committed document redacts the literal user name as `<USER_HOME>`. The
actual value is present in the local DSH session log and in the task record.

## Evidence source

The command was recovered read-only from the DSH session log:

- workspace: `<USER_HOME>\Documents\ConnectionAgent\dsh-skill-studio`
- session: `session-5351c12c-ed76-447e-bbf6-97e2c36b917f`
- tool call: seq `2401` (2026-12-14 20:44:46.556 +08:00)
- job settled: seq `2403`, exit code `0` (2026-12-14 20:44:48.838 +08:00)
- tool result: seq `2404`
- create-time inspection: seq `2408`/`2411` (2026-12-14 20:45:02.960 +08:00)
- guarded cleanup of the stray directory: seq `2415`/`2418`
  (2026-12-14 20:45:09.191 +08:00)

The interactive PowerShell history file did not contain this command; the DSH
session log did. No cleanup command was re-executed during this audit.

## Original command (redacted)

```powershell
$dsh="<USER_HOME>\AppData\Local\Programs\DeepSeek Harness\resources\runtime\cli\bin\dsh.cmd";
$home = Join-Path $env:TEMP ("ssn-c4-probe-" + [guid]::NewGuid().ToString("N").Substring(0,8));
New-Item -ItemType Directory -Path $home | Out-Null;
$env:DSH_HOME=$home;
Write-Host "HOME=$home";
$plugin = (Resolve-Path "dsh/plugins/dsh-theme").Path;
Write-Host "=== plugin add ===";
& $dsh plugin --profile skillstudio add $plugin 2>&1 | Select-Object -Last 15 | Out-String;
Write-Host "exit=$LASTEXITCODE";
Write-Host "=== profile files ===";
Get-ChildItem (Join-Path $home "profiles\skillstudio") -ErrorAction SilentlyContinue | Select-Object Name;
Write-Host "=== profile package.json ===";
Get-Content (Join-Path $home "profiles\skillstudio\package.json") -Raw -ErrorAction SilentlyContinue;
Write-Host "=== dump-config head ===";
& $dsh --profile skillstudio --dump-config 2>&1 | Select-String -Pattern "skill-studio|dsh-web-app|dsh-base|bundles" | Select-Object -First 10 | ForEach-Object { $_.Line.Trim() };
Write-Host "=== cleanup ===";
Remove-Item $home -Recurse -Force;
$env:DSH_HOME=$null
```

## Variable resolution

| Item | Observed value / result |
|---|---|
| `$HOME` automatic variable | `<USER_HOME>`; read-only in PowerShell |
| Intended `$home = Join-Path $env:TEMP ...` | assignment failed: `无法覆盖变量 HOME，因为该变量为只读变量或常量。` |
| Actual `$home` after the failed assignment | `<USER_HOME>` (the automatic value) |
| `$env:USERPROFILE` | `<USER_HOME>` |
| `$env:TEMP` / `$env:TMP` | `<USER_HOME>\AppData\Local\Temp` (observed in 8.3 form) |
| `New-Item -Path $home` | failed: `具有指定名称 <USER_HOME> 的项已存在` |
| `$plugin` | `(Resolve-Path "dsh/plugins/dsh-theme").Path` converted the relative workspace path to an absolute plugin path; it was only passed to `plugin add`, never to a delete command |
| `$env:DSH_HOME=$home` | set to `<USER_HOME>` for that process |
| DSH profile creation | `dsh: initialized profile skillstudio at <USER_HOME>\profiles\skillstudio` |
| Cleanup target | `Remove-Item <USER_HOME> -Recurse -Force` (no wildcard; expanded from `$home`) |
| Cleanup root result | failed: `无法删除“<USER_HOME>”处的项，因为它在使用中。` |
| Tool exit code | `0` (a non-terminating PowerShell error does not change it) |

The intended temporary path under `$env:TEMP` was never assigned to `$home`
and therefore was never created or cleaned up by this command.

## Directory state before and after

| Point in time | Observed read-only state |
|---|---|
| Before the original command | No pre-operation snapshot exists; this audit cannot prove what files or folders existed under `<USER_HOME>` or `<USER_HOME>\profiles` before the command. |
| After the original failed command | `<USER_HOME>\profiles\skillstudio` had been created; `<USER_HOME>\profiles` `CreationTime` was `2026/12/14 20:44:47`. The original `Remove-Item` reported an in-use root error and the tool exit code was `0`. |
| After the guarded cleanup (compare-history command) | Only `<USER_HOME>\profiles` was removed after confirming its contents; `<USER_HOME>\.dsh\profiles\web` was still present. |
| Current read-only check (2026-12-23) | `<USER_HOME>\profiles` absent; `<USER_HOME>\profiles\skillstudio` absent; `<USER_HOME>\.dsh`, `.dsh\profiles\desktop`, `.dsh\profiles\web`, `.dsh\sessions`, `.dsh\storages\workspace.json` and `.dsh\.credentials.yaml` present (credentials content not read). |

## Confirmed facts

- A DSH profile was created under the user home at
  `<USER_HOME>\profiles\skillstudio` because `$env:DSH_HOME` resolved to
  `<USER_HOME>`.
- `Get-Item <USER_HOME>\profiles` reported `CreationTime` `2026/12/14 20:44:47`,
  matching the command run. The subsequent guarded cleanup resolved the exact
  path, removed only `<USER_HOME>\profiles`, and then confirmed
  `<USER_HOME>\.dsh\profiles\web` still existed.
- The cleanup command used no wildcard. Its target was the expanded value of
  `$home`, which was the user home rather than the temp directory.
- Current read-only checks (2026-12-23):
  - `<USER_HOME>\profiles` — absent.
  - `<USER_HOME>\profiles\skillstudio` — absent.
  - `<USER_HOME>\.dsh` — present.
  - `<USER_HOME>\.dsh\profiles\desktop` and `<USER_HOME>\.dsh\profiles\web` — present.
  - `<USER_HOME>\.dsh\sessions` — 542 session files, 530,036,587 bytes,
    oldest 2026-09-30 14:52:04, newest 2026-12-23 11:48:43.
  - `<USER_HOME>\.dsh\storages\workspace.json` — present.
  - `<USER_HOME>\.dsh\.credentials.yaml` — present; content was not read.
  - `$env:DSH_HOME` is currently `<USER_HOME>\.dsh`;
    `DSH_PROFILE=desktop`; `DSH_PROFILE_DIR=<USER_HOME>\.dsh\profiles\desktop`.
  - `$env:SSN_GUI_EXTENSIONS_DIR` is unset.
  - `Documents`, `Desktop`, `Downloads`, `.agents`, `.claude` and the older
    `.dsh\.anonymous-user-id` are still present with pre-incident timestamps.

## Related occurrences

The same case-insensitive `$home` / `$HOME` collision appears in other DSH
session logs (for example 2026-12-04, 2026-12-15, 2026-12-16, 2026-12-17 and
2026-12-21). The 2026-12-04 transcript also initialized an inadvertent
`<USER_HOME>\profiles\web` and later removed `<USER_HOME>\profiles` only after
checking that it contained just `web`. The 2026-12-17 transcript again issued
`Remove-Item` against the expanded user-home value and again received the
in-use error. These are outside the scoped `profiles\skillstudio` path but
show that the variable-name hazard is recurring.

## Safety checks on other paths / cleanup code

- `$env:TEMP` is the 8.3 form of the user temp directory; the intended probe
  path was `ssn-c4-probe-<guid>` under it.
- `$env:DSH_HOME` is the real `<USER_HOME>\.dsh` in the current profile; the
  incident process overrode it to `<USER_HOME>`.
- `SSN_GUI_EXTENSIONS_DIR` is not set. In
  `scripts/dsh-for-vscode/gui-chat-acceptance.mjs` it is only resolved and
  passed as `--extensions-dir`; the cleanup path removes
  `state.tempRoot`, created with `fs.mkdtempSync(path.join(os.tmpdir(),
  "ssn-c2-gui-"))`. That cleanup does not assert containment under
  `os.tmpdir()` or the prefix; this is a hardening follow-up, not a change
  made by this audit.
- The audit did not execute any cleanup against `<USER_HOME>`, did not reset
  any profile, did not modify the real `DSH_HOME`, and did not uninstall DSH.
  The new lifecycle acceptance creates and removes only its own isolated
  `ssn-ca-lifecycle-*` directory under the OS temp directory, guarded by a
  path/prefix assertion.

## Classification

| Classification | Result |
|---|---|
| Confirmed safe | The intended temp directory was not used; the real `.dsh` home was not the cleanup target; the later guarded cleanup removed only the stray `<USER_HOME>\profiles` and verified `.dsh\profiles\web` remained; current `.dsh` profile/session/config data is present and readable. |
| Confirmed affected | A stray `<USER_HOME>\profiles\skillstudio` profile was created under the user home, and a `Remove-Item -Recurse -Force` was issued against `<USER_HOME>` itself. |
| Cannot confirm | Whether the failed recursive delete removed any individual files/directories under `<USER_HOME>` before the root in-use error. No pre-operation snapshot exists; the stored transcript has only the root error, and exit code `0` is not evidence of no deletion. |
| Owner manual review | Compare backups or Windows Previous Versions for user files last present before 2026-12-14 20:44:46 +08:00; confirm no pre-existing user data was expected at `<USER_HOME>\profiles` (the observed `profiles` creation time is 20:44:47); decide whether the existing acceptance cleanup should get the same containment guard as the new lifecycle script. |

Overall audit result: **`BLOCKED_EXTERNAL_INPUT`** — the original command and
result were recovered, but no pre-operation directory snapshot exists, so data
loss absence cannot be proven. This report does not conclude that the user
directory had no data loss.

## Review boundary

This audit was produced by the implementing agent. It is not an independent
review. It records the evidence and classifications above for owner/independent
verification and performs no recovery or cleanup.

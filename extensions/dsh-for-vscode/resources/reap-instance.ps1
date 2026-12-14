# Stop a dormant SKILL Studio DSH instance after a grace period.
#
# Spawned detached by the SKILL Studio VS Code extension when its extension host
# shuts down. VS Code exposes no "window is closing" event, and the extension
# cannot tell a window close from an extension-host reload, so it marks the
# instance record `dormant` and starts this reaper:
#
#   - if a reloaded extension host adopts the instance first, it holds the same
#     per-instance claim, rewrites the record to `running` and releases the claim;
#     this reaper then acquires the claim, re-reads the record and exits;
#   - if the window really closed, the record is still `dormant`, its full identity
#     is re-verified below, and only then is that exact process tree stopped.
#
# ## Cross-process coordination
#
# The claim is a Windows **named mutex**:
#
#   Local\skill-studio-instance-claim-<instanceId>
#
# The Extension Host holds the same mutex through `resources/claim-instance.ps1`
# (Node cannot create a Windows named mutex itself); this reaper acquires it
# directly with `Mutex.WaitOne`, so the kernel - not a heartbeat, not a lock file -
# serialises adoption versus stop:
#
#   - an alive owner keeps the mutex; this reaper waits at most `ClaimWaitSeconds`
#     and then exits without touching the process (a live owner exists);
#   - a crashed owner leaves the mutex *abandoned*; Windows grants it to the next
#     waiter (`AbandonedMutexException`), which is treated as a successful
#     acquisition.
#
# The reaper NEVER decides on a snapshot taken before the claim: after acquiring
# the mutex it re-reads the latest record from disk and only a fresh `dormant`
# record may be stopped. Adoption persists `running` before releasing the claim, so
# an already-adopted instance can never be killed from a historical `dormant` state.
#
# ## Stop and cleanup semantics
#
# The kill command's exit code is checked and is NOT treated as proof that the
# service exited: the recorded identity is re-probed afterwards (PID creation time;
# a recycled PID means the original process is gone). Only a proven-gone service
# becomes a `stopped` tombstone. A failed kill, a still-running service, a failed
# CIM probe, a missing identity field, a command line without this instance's unique
# directory, or a recycled PID all persist `cleanup-pending` and keep the record and
# the launch token: UNKNOWN is never `gone`. The reaper cannot read VS Code's
# SecretStorage, so it does not delete the launch token itself; the next activation
# deletes the record and token together only after re-proving the tombstoned service
# gone.
#
# Grace trade-off: the default is 120 s because the reaper must tolerate a slow
# VS Code extension-host reload (the new host has to start, restore the Chat view
# and adopt the record before the reaper may act). A 20 s grace was shorter than a
# reload under concurrent load (~55 s), so the reaper killed the instance and the
# DSH session was lost. The cost is that a real window close is cleaned up after up
# to ~2 minutes instead of 20 s; adoption inside the window still cancels the
# reaper immediately because the adopted record is no longer `dormant`.
#
# This build only understands the schema-v2 instance record. Legacy records from the
# old demo are deliberately not migrated: they are treated as UNKNOWN, never acted
# on.
param(
  [Parameter(Mandatory = $true)][string]$RecordFile,
  [int]$WaitSeconds = 120,
  # How long to wait for the Extension Host's claim (adoption may still be verifying
  # the launch token and persisting `running`).
  [int]$ClaimWaitSeconds = 30,
  [string]$LogFile = '',
  # Test-only observability barrier. The Windows process-tree tests pass this so
  # "reaper holds the claim, adoption must be blocked" is deterministic instead of
  # timing-based. Production never passes it.
  [string]$TestClaimBarrier = ''
)

$ErrorActionPreference = 'Stop'

$OWNER_ID = 'odango-chan.skill-studio-dsh'

$script:claimMutex = $null
$script:claimAcquired = $false

# Release the kernel mutex on every exit path after acquisition. PowerShell's
# `exit` does not guarantee a surrounding `finally` on all versions, so the release
# lives in one helper called instead of `exit` below.
function Exit-Reaper([int]$code) {
  if ($script:claimAcquired -and $script:claimMutex) {
    try { $script:claimMutex.ReleaseMutex() } catch { }
  }
  if ($script:claimMutex) {
    try { $script:claimMutex.Dispose() } catch { }
  }
  exit $code
}

function Write-ReaperLog([string]$event, [hashtable]$data = @{}) {
  $payload = @{ event = $event; at = (Get-Date).ToUniversalTime().ToString('o') }
  foreach ($key in $data.Keys) { $payload[$key] = $data[$key] }
  $line = $payload | ConvertTo-Json -Compress -Depth 8
  if ($LogFile -ne '') {
    try {
      # UTF-8 without a BOM: the first line must stay machine-parseable JSON.
      [System.IO.File]::AppendAllText($LogFile, $line + [Environment]::NewLine, (New-Object System.Text.UTF8Encoding($false)))
    } catch { }
  }
}

function Read-InstanceRecord {
  if (-not (Test-Path -LiteralPath $RecordFile)) { return $null }
  try {
    # Node writes the registry record as BOM-less UTF-8. `Get-Content` without an
    # explicit encoding decodes BOM-less files with the system ANSI code page on
    # Windows PowerShell 5.1, which corrupts non-ASCII instance paths and would make
    # the identity checks fail - or, worse, make a later write persist a mojibake
    # identity. Always decode UTF-8 explicitly.
    $text = [System.IO.File]::ReadAllText($RecordFile, [System.Text.Encoding]::UTF8)
    return $text | ConvertFrom-Json
  } catch {
    return $null
  }
}

function Get-CimProcess($processId) {
  # Throws on a probe failure; a missing process returns $null (definite).
  return Get-CimInstance Win32_Process -Filter ("ProcessId=" + $processId) -ErrorAction Stop | Select-Object -First 1
}

function Get-CreationToken($value) {
  return (([string]$value) -replace '[^0-9A-Za-z]', '').ToLowerInvariant()
}

function Get-NormalizedPathText($value) {
  return (([string]$value).Replace('/', '\').Replace('\\', '\')).ToLowerInvariant()
}

function Test-CommandMentionsPath([string]$commandLine, [string]$directory) {
  $text = Get-NormalizedPathText $commandLine
  $wanted = Get-NormalizedPathText $directory
  if ($wanted -eq '') { return $false }
  return $text.Contains($wanted)
}

# Persist a record state under the held claim. The identity and the launch token
# stay untouched: the extension can still adopt or retry a later verified stop.
function Set-InstanceRecordState([string]$state, [string]$reason, [hashtable]$extra = @{}) {
  $latest = Read-InstanceRecord
  if (-not $latest) {
    Write-ReaperLog 'record-update-failed' @{ reason = 'record-unreadable'; wantedState = $state }
    return $false
  }
  $latest | Add-Member -NotePropertyName state -NotePropertyValue $state -Force
  $latest | Add-Member -NotePropertyName cleanupReason -NotePropertyValue $reason -Force
  $at = (Get-Date).ToUniversalTime().ToString('o')
  if ($state -eq 'stopped') {
    $latest | Add-Member -NotePropertyName stoppedAt -NotePropertyValue $at -Force
    $latest | Add-Member -NotePropertyName stopVerifiedAt -NotePropertyValue $at -Force
  } else {
    $latest | Add-Member -NotePropertyName cleanupAt -NotePropertyValue $at -Force
  }
  foreach ($key in $extra.Keys) { $latest | Add-Member -NotePropertyName $key -NotePropertyValue $extra[$key] -Force }
  $temporary = $RecordFile + '.' + $PID + '.tmp'
  $json = $latest | ConvertTo-Json -Depth 10
  try {
    [System.IO.File]::WriteAllText($temporary, $json)
    try {
      [System.IO.File]::Replace($temporary, $RecordFile, $null)
    } catch {
      Move-Item -LiteralPath $temporary -Destination $RecordFile -Force -ErrorAction Stop
    }
  } catch {
    Write-ReaperLog 'record-update-failed' @{ reason = 'write-failed'; wantedState = $state; error = $_.Exception.Message }
    return $false
  }
  return $true
}

function Set-CleanupPending([string]$reason, [hashtable]$extra = @{}) {
  Set-InstanceRecordState 'cleanup-pending' $reason $extra | Out-Null
  Write-ReaperLog 'identity-unknown' @{ reason = $reason }
  Exit-Reaper 0
}

# ---------------------------------------------------------------- grace sleep
Start-Sleep -Seconds $WaitSeconds

$instanceId = [System.IO.Path]::GetFileNameWithoutExtension($RecordFile)

# Pre-check (never a decision): bail out early when the record is already adopted or
# is not ours, so a reload is cheap. The authoritative decision is the post-claim
# read below.
$pre = Read-InstanceRecord
if (-not $pre) {
  Write-ReaperLog 'precheck-skip' @{ reason = 'record-missing' }
  exit 0
}
if ($pre.owner -ne $OWNER_ID) {
  Write-ReaperLog 'precheck-skip' @{ reason = 'not-ours' }
  exit 0
}
if ($pre.state -ne 'dormant') {
  Write-ReaperLog 'precheck-skip' @{ reason = 'state-changed'; state = $pre.state }
  exit 0
}
Write-ReaperLog 'precheck' @{ state = $pre.state; pid = $pre.pid; instanceId = $instanceId }

# ---------------------------------------------------------------- claim acquire
$mutexName = 'Local\skill-studio-instance-claim-' + $instanceId
try {
  $script:claimMutex = New-Object System.Threading.Mutex($false, $mutexName)
  try {
    $script:claimAcquired = $script:claimMutex.WaitOne([TimeSpan]::FromSeconds($ClaimWaitSeconds))
  } catch [System.Threading.AbandonedMutexException] {
    # The previous owner (Extension Host or another reaper) died without releasing.
    # Windows grants this waiter the mutex: this is crash recovery, not an error.
    $script:claimAcquired = $true
    Write-ReaperLog 'claim-abandoned-recovered' @{ name = $mutexName }
  }
} catch {
  Write-ReaperLog 'claim-error' @{ name = $mutexName; error = $_.Exception.Message }
  exit 0
}
if (-not $script:claimAcquired) {
  Write-ReaperLog 'claim-timeout' @{ name = $mutexName; waitedSeconds = $ClaimWaitSeconds }
  exit 0
}
Write-ReaperLog 'claim-acquired' @{ name = $mutexName; instanceId = $instanceId }

# Test-only barrier: the Windows tests observe "the reaper holds the claim" and
# prove adoption is blocked while it does. Production never sets this parameter.
if ($TestClaimBarrier -ne '') {
  try { [System.IO.File]::WriteAllText($TestClaimBarrier + '.ready', 'ready') } catch { }
  $barrierDeadline = (Get-Date).AddSeconds(120)
  while ((Get-Date) -lt $barrierDeadline) {
    if (Test-Path -LiteralPath ($TestClaimBarrier + '.release')) { break }
    Start-Sleep -Milliseconds 100
  }
  Write-ReaperLog 'test-barrier-released' @{}
}

# ------------------------------------------------- post-claim fresh record read
$record = Read-InstanceRecord
if (-not $record) {
  Write-ReaperLog 'postclaim-record-missing' @{}
  Exit-Reaper 0
}
Write-ReaperLog 'postclaim' @{ state = $record.state; pid = $record.pid; heartbeatAt = $record.heartbeatAt }
if ($record.owner -ne $OWNER_ID) {
  Write-ReaperLog 'postclaim-skip' @{ reason = 'not-ours' }
  Exit-Reaper 0
}
if ($record.state -ne 'dormant') {
  Write-ReaperLog 'postclaim-skip' @{ reason = 'state-changed'; state = $record.state }
  Exit-Reaper 0
}

# A heartbeat younger than the grace period means another owner is live.
$heartbeat = [datetime]::MinValue
if ($record.heartbeatAt) {
  try { $heartbeat = [datetime]::Parse($record.heartbeatAt, [Globalization.CultureInfo]::InvariantCulture).ToUniversalTime() } catch { }
}
$age = ((Get-Date).ToUniversalTime() - $heartbeat).TotalSeconds
if ($age -lt ($WaitSeconds - 2)) {
  Write-ReaperLog 'postclaim-skip' @{ reason = 'heartbeat-fresh'; ageSeconds = [math]::Round($age, 1) }
  Exit-Reaper 0
}

# --------------------------------------------------------- full identity check
# The identity is never "the PID alone", and every field is mandatory: a missing
# field is UNKNOWN, never a silent skip and never GONE.
if ([int]$record.schema -lt 2) {
  Set-CleanupPending 'unsupported-legacy-record'
}
if (-not $record.pid) {
  Set-CleanupPending 'no-recorded-pid'
}
# A malformed PID (e.g. a corrupted record with -1 or a string) is UNKNOWN, not a
# service that can be classified gone.
$parsedPid = 0
if (-not [int]::TryParse(([string]$record.pid), [ref]$parsedPid) -or $parsedPid -le 0) {
  Set-CleanupPending 'invalid-recorded-pid'
}
if (-not $record.processCreationTime) {
  Set-CleanupPending 'no-recorded-creation-time'
}
$parsedCreation = [datetime]::MinValue
if (-not [datetime]::TryParse(([string]$record.processCreationTime), [Globalization.CultureInfo]::InvariantCulture, [Globalization.DateTimeStyles]::RoundtripKind, [ref]$parsedCreation)) {
  # A malformed creation time cannot prove any process: keep the record/token.
  Set-CleanupPending 'creation-time-unparseable'
}
if (-not $record.executablePath) {
  Set-CleanupPending 'no-recorded-executable-path'
}
if (-not $record.serviceCommandLine) {
  Set-CleanupPending 'no-recorded-service-command-line'
}
if (-not $record.instanceDirectory) {
  Set-CleanupPending 'no-recorded-instance-directory'
}

try {
  $process = Get-CimProcess $record.pid
} catch {
  Set-CleanupPending 'probe-error'
}
if (-not $process) {
  # The schema-v2 PID is the service itself: a missing service process is a
  # proven-gone service. Tombstone it; the next activation deletes the record and
  # the launch token together.
  Set-InstanceRecordState 'stopped' 'process-gone' @{ stopVerified = $true; stopProof = @{ probe = 'process-missing' } } | Out-Null
  Write-ReaperLog 'stopped-proven-gone' @{ reason = 'process-gone' }
  Exit-Reaper 0
}

$liveCreationToken = Get-CreationToken $process.CreationDate.ToUniversalTime().ToString('o')
if ($liveCreationToken -ne (Get-CreationToken $record.processCreationTime)) {
  # A different process now owns this PID. Never touch it. The recorded service
  # process is provably gone, so the record becomes a tombstone.
  Set-InstanceRecordState 'stopped' 'pid-reused' @{ stopVerified = $true; stopProof = @{ probe = 'creation-time-mismatch' } } | Out-Null
  Write-ReaperLog 'stopped-proven-gone' @{ reason = 'pid-reused'; externalPid = $record.pid }
  Exit-Reaper 0
}

if (-not $process.ExecutablePath) {
  Set-CleanupPending 'executable-unknown'
}
$recordPath = Get-NormalizedPathText $record.executablePath
$processPath = Get-NormalizedPathText $process.ExecutablePath
if ($recordPath -ne $processPath) {
  # Same PID and creation time but a different executable cannot happen honestly;
  # fail closed and keep the record/token rather than killing on a contradiction.
  Set-CleanupPending 'executable-mismatch'
}

$liveCommandLine = [string]$process.CommandLine
if ($liveCommandLine -eq '') {
  Set-CleanupPending 'command-line-unknown'
}
if (-not (Test-CommandMentionsPath $liveCommandLine $record.instanceDirectory)) {
  Set-CleanupPending 'command-line-mismatch'
}

if (-not $script:claimAcquired) {
  # Defensive: the identity/state checks above must only ever run while the claim is
  # held. If it is not, nothing may be stopped.
  Write-ReaperLog 'claim-lost' @{}
  exit 0
}

# ------------------------------------------------------------------ verified stop
$killOutput = & taskkill /PID $record.pid /T /F 2>&1
$killExit = $LASTEXITCODE
Write-ReaperLog 'taskkill' @{
  pid = $record.pid
  exitCode = $killExit
  output = (@($killOutput) -join ' ').Trim()
}

# The kill exit code is not proof. Re-probe the recorded identity and only a
# proven-gone service may have its record tombstoned / cleaned.
$gone = $false
$probeUnknown = $false
for ($attempt = 0; $attempt -lt 40; $attempt++) {
  Start-Sleep -Milliseconds 250
  try {
    $current = Get-CimProcess $record.pid
  } catch {
    $probeUnknown = $true
    break
  }
  if (-not $current) { $gone = $true; break }
  if ((Get-CreationToken $current.CreationDate.ToUniversalTime().ToString('o')) -ne (Get-CreationToken $record.processCreationTime)) {
    # The PID now belongs to a different process: the original service is gone.
    $gone = $true
    break
  }
}

if ($gone) {
  $proof = @{
    taskkillExit = $killExit
    probe = 'process-missing-or-recycled'
    verifiedAt = (Get-Date).ToUniversalTime().ToString('o')
  }
  Set-InstanceRecordState 'stopped' 'process-gone' @{ stopVerified = $true; stopProof = $proof } | Out-Null
  Write-ReaperLog 'stopped-proven-gone' @{ reason = 'exit-confirmed'; taskkillExit = $killExit }
  Exit-Reaper 0
}

$pendingReason = $(if ($probeUnknown) { 'probe-error' } elseif ($killExit -ne 0) { 'taskkill-failed' } else { 'process-still-alive' })
$attempt = @{
  at = (Get-Date).ToUniversalTime().ToString('o')
  taskkillExit = $killExit
  probeUnknown = $probeUnknown
}
Set-InstanceRecordState 'cleanup-pending' $pendingReason @{ lastStopAttempt = $attempt } | Out-Null
Write-ReaperLog 'stop-unconfirmed' @{ reason = $pendingReason; taskkillExit = $killExit; probeUnknown = $probeUnknown }
Exit-Reaper 0

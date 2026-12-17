# Hold one SKILL Studio instance claim (a Windows named mutex) for the Extension
# Host, then release it.
#
# Node cannot create a Windows named mutex directly, so `src/instance/claim.ts`
# spawns this short-lived helper for exactly one acquisition. The kernel mutex is
# the cross-process primitive shared with the detached reaper
# (`resources/reap-instance.ps1`), which acquires the same name directly:
#
#   Local\skill-studio-instance-claim-<instanceId>
#
# Lifecycle:
#   1. wait up to -WaitSeconds for the mutex;
#   2. print `ACQUIRED` (or `ACQUIRED-ABANDONED` when the previous owner died and
#      Windows surfaced the abandoned mutex, which is a valid recovery) or
#      `TIMEOUT`;
#   3. block while the release marker file does not exist AND the parent Extension
#      Host process is still alive;
#   4. ReleaseMutex and exit.
#
# If the Extension Host crashes, the parent PID disappears and this helper exits,
# so the kernel abandons the mutex and the next contender recovers it. The helper
# is not a supervisor: it exists only for the duration of one critical section.
param(
  [Parameter(Mandatory = $true)][string]$Name,
  [Parameter(Mandatory = $true)][string]$ReleaseFile,
  [Parameter(Mandatory = $true)][int]$ParentPid,
  [int]$WaitSeconds = 15
)

$ErrorActionPreference = 'Stop'

$mutex = $null
$acquired = $false
$abandoned = $false
try {
  $mutex = New-Object System.Threading.Mutex($false, $Name)
  try {
    $acquired = $mutex.WaitOne([TimeSpan]::FromSeconds($WaitSeconds))
  } catch [System.Threading.AbandonedMutexException] {
    # The previous owner died without releasing: Windows grants this waiter the
    # mutex. This is the crash-recovery path, not an error.
    $acquired = $true
    $abandoned = $true
    [Console]::Out.WriteLine('ACQUIRED-ABANDONED')
    [Console]::Out.Flush()
  }
  if (-not $acquired) {
    [Console]::Out.WriteLine('TIMEOUT')
    [Console]::Out.Flush()
    if ($mutex) { $mutex.Dispose() }
    exit 3
  }
  if (-not $abandoned) {
    [Console]::Out.WriteLine('ACQUIRED')
    [Console]::Out.Flush()
  }
  while ($true) {
    if (Test-Path -LiteralPath $ReleaseFile) { break }
    $parent = Get-Process -Id $ParentPid -ErrorAction SilentlyContinue
    if (-not $parent) { break }
    Start-Sleep -Milliseconds 25
  }
} catch {
  [Console]::Out.WriteLine('ERROR')
  [Console]::Out.Flush()
  if ($mutex) {
    try { $mutex.Dispose() } catch { }
  }
  exit 4
} finally {
  if ($acquired -and $mutex) {
    try { $mutex.ReleaseMutex() } catch { }
  }
}
if ($mutex) {
  try { $mutex.Dispose() } catch { }
}
exit 0

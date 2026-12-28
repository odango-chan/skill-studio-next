# Hold the Windows Job Object that owns one shared-host supervisor tree.
#
# The supervisor and every DSH process it launches are assigned to this job with
# JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE. If the supervisor exits unexpectedly, this
# keeper's handle closes and Windows terminates the complete owned tree. The
# keeper is detached from VS Code, so an ordinary window close does not kill it;
# the supervisor's lease expiry performs the normal Host shutdown instead.
param(
  [Parameter(Mandatory = $true)][string]$NodeExecutable,
  [Parameter(Mandatory = $true)][string]$SupervisorScript,
  [Parameter(Mandatory = $true)][string]$ConfigFile,
  [Parameter(Mandatory = $true)][string]$WorkingDirectory,
  [Parameter(Mandatory = $true)][string]$LogFile,
  [string]$JobName = ""
)

$ErrorActionPreference = 'Stop'

function Write-KeeperLog([string]$Message) {
  try {
    $line = "$([DateTime]::UtcNow.ToString('o')) sharedHost.keeper $Message`n"
    [System.IO.File]::AppendAllText($LogFile, $line, [System.Text.Encoding]::UTF8)
  } catch {
    # Logging never changes ownership decisions.
  }
}

Add-Type @'
using System;
using System.Runtime.InteropServices;

public static class SsnSharedHostJob {
  [StructLayout(LayoutKind.Sequential)]
  public struct JOBOBJECT_BASIC_LIMIT_INFORMATION {
    public long PerProcessUserTimeLimit;
    public long PerJobUserTimeLimit;
    public uint LimitFlags;
    public UIntPtr MinimumWorkingSetSize;
    public UIntPtr MaximumWorkingSetSize;
    public uint ActiveProcessLimit;
    public UIntPtr Affinity;
    public uint PriorityClass;
    public uint SchedulingClass;
  }

  [StructLayout(LayoutKind.Sequential)]
  public struct IO_COUNTERS {
    public ulong ReadOperationCount;
    public ulong WriteOperationCount;
    public ulong OtherOperationCount;
    public ulong ReadTransferCount;
    public ulong WriteTransferCount;
    public ulong OtherTransferCount;
  }

  [StructLayout(LayoutKind.Sequential)]
  public struct JOBOBJECT_EXTENDED_LIMIT_INFORMATION {
    public JOBOBJECT_BASIC_LIMIT_INFORMATION BasicLimitInformation;
    public IO_COUNTERS IoInfo;
    public UIntPtr ProcessMemoryLimit;
    public UIntPtr JobMemoryLimit;
    public UIntPtr PeakProcessMemoryUsed;
    public UIntPtr PeakJobMemoryUsed;
  }

  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  public static extern IntPtr CreateJobObject(IntPtr lpJobAttributes, string lpName);

  [DllImport("kernel32.dll", SetLastError = true)]
  public static extern bool SetInformationJobObject(
    IntPtr hJob,
    int infoClass,
    IntPtr lpInfo,
    uint length
  );

  [DllImport("kernel32.dll", SetLastError = true)]
  public static extern bool AssignProcessToJobObject(IntPtr hJob, IntPtr hProcess);

  [DllImport("kernel32.dll", SetLastError = true)]
  public static extern bool CloseHandle(IntPtr hObject);
}
'@

$job = [IntPtr]::Zero
$infoPtr = [IntPtr]::Zero
$process = $null
try {
  $jobNameOrNull = if ([string]::IsNullOrEmpty($JobName)) { $null } else { $JobName }
  $job = [SsnSharedHostJob]::CreateJobObject([IntPtr]::Zero, $jobNameOrNull)
  if ($job -eq [IntPtr]::Zero) {
    throw "CreateJobObject failed: $([Runtime.InteropServices.Marshal]::GetLastWin32Error())"
  }
  $info = New-Object 'SsnSharedHostJob+JOBOBJECT_EXTENDED_LIMIT_INFORMATION'
  # JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
  $info.BasicLimitInformation.LimitFlags = 0x2000
  $size = [Runtime.InteropServices.Marshal]::SizeOf($info)
  $infoPtr = [Runtime.InteropServices.Marshal]::AllocHGlobal($size)
  [Runtime.InteropServices.Marshal]::StructureToPtr($info, $infoPtr, $false)
  if (-not [SsnSharedHostJob]::SetInformationJobObject($job, 9, $infoPtr, [uint32]$size)) {
    throw "SetInformationJobObject failed: $([Runtime.InteropServices.Marshal]::GetLastWin32Error())"
  }

  $psi = New-Object System.Diagnostics.ProcessStartInfo
  $psi.FileName = $NodeExecutable
  $psi.Arguments = '"' + $SupervisorScript.Replace('"', '\"') + '"'
  $psi.UseShellExecute = $false
  $psi.CreateNoWindow = $true
  $psi.WorkingDirectory = $WorkingDirectory
  $psi.EnvironmentVariables['ELECTRON_RUN_AS_NODE'] = '1'
  $psi.EnvironmentVariables['SSN_SHARED_HOST_CONFIG'] = $ConfigFile
  $process = New-Object System.Diagnostics.Process
  $process.StartInfo = $psi
  if (-not $process.Start()) {
    throw 'could not start the shared-host supervisor'
  }
  if (-not [SsnSharedHostJob]::AssignProcessToJobObject($job, $process.Handle)) {
    $code = [Runtime.InteropServices.Marshal]::GetLastWin32Error()
    try { $process.Kill() } catch { }
    throw "AssignProcessToJobObject failed: $code"
  }
  Write-KeeperLog "armed pid=$($process.Id) job=$job"
  $process.WaitForExit()
  Write-KeeperLog "supervisor-exit code=$($process.ExitCode)"
} catch {
  Write-KeeperLog "failed $($_.Exception.Message)"
  if ($null -ne $process -and -not $process.HasExited) {
    try { $process.Kill() } catch { }
  }
  exit 1
} finally {
  if ($infoPtr -ne [IntPtr]::Zero) {
    try { [Runtime.InteropServices.Marshal]::FreeHGlobal($infoPtr) } catch { }
  }
  if ($job -ne [IntPtr]::Zero) {
    # Closing the final job handle triggers KILL_ON_JOB_CLOSE for any remaining
    # owned descendant, even if the Node supervisor died abruptly.
    try { [SsnSharedHostJob]::CloseHandle($job) } catch { }
  }
}

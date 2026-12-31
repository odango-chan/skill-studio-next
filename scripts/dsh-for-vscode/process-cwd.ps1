# Read one Windows process's actual current directory (PEB -> ProcessParameters).
#
# Usage: powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File process-cwd.ps1 <pid>
# Output: one line `CWD=<path>` on success, `CWD=` (empty) when the process or its
# current directory cannot be read. Test-only helper: it is how the lifecycle and
# Extension Host suites verify the real DSH process working directory instead of
# trusting the WorkspaceBinding state machine alone.
param([Parameter(Mandatory = $true)][int]$TargetPid)

Add-Type @"
using System;
using System.Runtime.InteropServices;
public class SsnProcessCwd {
  [StructLayout(LayoutKind.Sequential)] public struct PROCESS_BASIC_INFORMATION {
    public IntPtr ExitStatus; public IntPtr PebBaseAddress; public IntPtr AffinityMask;
    public IntPtr BasePriority; public IntPtr UniqueProcessId; public IntPtr InheritedFromUniqueProcessId;
  }
  [DllImport("ntdll.dll")] public static extern int NtQueryInformationProcess(IntPtr h, int cls, ref PROCESS_BASIC_INFORMATION pbi, int len, out int ret);
  [DllImport("kernel32.dll")] public static extern IntPtr OpenProcess(int access, bool inherit, int pid);
  [DllImport("kernel32.dll")] public static extern bool ReadProcessMemory(IntPtr h, IntPtr addr, byte[] buf, int size, out IntPtr read);
  [DllImport("kernel32.dll")] public static extern bool CloseHandle(IntPtr h);
  public static string GetCwd(int pid) {
    IntPtr h = OpenProcess(0x0410, false, pid);
    if (h == IntPtr.Zero) return "";
    try {
      var pbi = new PROCESS_BASIC_INFORMATION(); int ret;
      if (NtQueryInformationProcess(h, 0, ref pbi, Marshal.SizeOf(pbi), out ret) != 0) return "";
      byte[] buf = new byte[8]; IntPtr read;
      if (!ReadProcessMemory(h, (IntPtr)(pbi.PebBaseAddress.ToInt64() + 0x20), buf, 8, out read)) return "";
      long pp = BitConverter.ToInt64(buf, 0);
      byte[] dirBuf = new byte[16];
      if (!ReadProcessMemory(h, (IntPtr)(pp + 0x38), dirBuf, 16, out read)) return "";
      int len = BitConverter.ToUInt16(dirBuf, 0);
      long buffer = BitConverter.ToInt64(dirBuf, 8);
      if (len <= 0 || len > 65534 || buffer == 0) return "";
      byte[] str = new byte[len];
      if (!ReadProcessMemory(h, (IntPtr)buffer, str, len, out read)) return "";
      return System.Text.Encoding.Unicode.GetString(str);
    } finally { CloseHandle(h); }
  }
}
"@

try {
  $cwd = [SsnProcessCwd]::GetCwd($TargetPid)
  if ($null -eq $cwd) { $cwd = "" }
  Write-Output ("CWD=" + $cwd.TrimEnd('\'))
} catch {
  Write-Output "CWD="
}

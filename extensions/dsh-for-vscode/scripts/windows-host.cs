// Windows-only child of Node. Built once for the VSIX, with no shell or
// runtime compilation. Keep policy, lease recovery and RPC in TypeScript.
// The helper owns only the Windows kernel operations unavailable in Node.
using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Management;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

internal static class WindowsHost
{
    [StructLayout(LayoutKind.Sequential)]
    private struct Limits
    {
        public long ProcessTime, JobTime;
        public uint Flags;
        public UIntPtr MinWorkingSet, MaxWorkingSet;
        public uint ActiveProcessLimit;
        public UIntPtr Affinity;
        public uint PriorityClass, SchedulingClass;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct ExtendedLimits
    {
        public Limits Basic;
        public ulong Reads, Writes, Other, ReadBytes, WriteBytes, OtherBytes;
        public UIntPtr ProcessMemory, JobMemory, PeakProcess, PeakJob;
    }

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern IntPtr CreateJobObject(IntPtr attributes, string name);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool SetInformationJobObject(IntPtr job, int kind, ref ExtendedLimits info, int size);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);

    private static int Keep(string executable, string script, string config)
    {
        // Put the keeper itself in the job BEFORE spawning. The child inherits
        // membership atomically, never the non-inheritable handle. Leave that
        // sole handle open until keeper exit. Even abrupt exit reaps the tree.
        var job = CreateJobObject(IntPtr.Zero, null);
        if (job == IntPtr.Zero) throw new Win32Exception();
        var info = new ExtendedLimits();
        info.Basic.Flags = 0x2000; // JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
        if (!SetInformationJobObject(job, 9, ref info, Marshal.SizeOf(info)))
            throw new Win32Exception();
        using (var self = Process.GetCurrentProcess())
        {
            if (!AssignProcessToJobObject(job, self.Handle)) throw new Win32Exception();
        }
        if (script.IndexOf('"') >= 0) throw new ArgumentException();
        var start = new ProcessStartInfo(executable, "\"" + script + "\"");
        start.UseShellExecute = false;
        start.CreateNoWindow = true;
        start.WorkingDirectory = Environment.CurrentDirectory;
        start.EnvironmentVariables["ELECTRON_RUN_AS_NODE"] = "1";
        start.EnvironmentVariables["SSN_SHARED_HOST_CONFIG"] = config;
        using (var child = Process.Start(start))
        {
            Console.Error.WriteLine("sharedHost.keeper armed pid=" + child.Id);
            child.WaitForExit();
            Console.Error.WriteLine("sharedHost.keeper exit code=" + child.ExitCode);
            return child.ExitCode;
        }
    }

    private static int Claim(string name, string release, int pid, int waitMs)
    {
        using (var parent = Process.GetProcessById(pid))
        using (var mutex = new Mutex(false, name))
        {
            // Pin the parent handle before waiting so PID reuse cannot prolong a claim.
            if (parent.WaitForExit(0)) return 1;
            string reply = "ACQUIRED";
            try
            {
                if (!mutex.WaitOne(waitMs)) { Console.WriteLine("TIMEOUT"); return 3; }
            }
            catch (AbandonedMutexException) { reply = "ACQUIRED-ABANDONED"; }
            try
            {
                Console.WriteLine(reply);
                Console.Out.Flush();
                while (!File.Exists(release) && !parent.WaitForExit(25)) { }
            }
            finally { mutex.ReleaseMutex(); }
        }
        return 0;
    }

    // Preserve the UTC CIM creation timestamp and exact path used by existing
    // records and the legacy reaper. A query failure must never mean "gone".
    private static bool Processes(int pid, string directory, bool command)
    {
        string query = "SELECT ProcessId,CreationDate,ExecutablePath,CommandLine FROM Win32_Process";
        if (pid > 0) query += " WHERE ProcessId=" + pid;
        bool found = false;
        using (var search = new ManagementObjectSearcher(query))
        using (var rows = search.Get())
        using (var self = Process.GetCurrentProcess())
        {
            foreach (ManagementObject row in rows)
            using (row)
            {
                int owner = Convert.ToInt32(row["ProcessId"]);
                string line = row["CommandLine"] as string;
                if (directory != null && (owner == self.Id || line == null ||
                    line.IndexOf(directory, StringComparison.OrdinalIgnoreCase) < 0)) continue;
                string created = ManagementDateTimeConverter.ToDateTime((string)row["CreationDate"])
                    .ToUniversalTime().ToString("o", CultureInfo.InvariantCulture);
                string exe = row["ExecutablePath"] as string;
                if (String.IsNullOrEmpty(exe) || (command && String.IsNullOrEmpty(line)))
                    throw new InvalidDataException();
                Console.WriteLine(command ? owner + "||" + created + "||" + exe + "||" + line
                                          : created + "|" + exe);
                found = true;
            }
        }
        return found;
    }

    [DllImport("iphlpapi.dll")]
    private static extern uint GetExtendedTcpTable(IntPtr table, ref int size, bool sort,
        int family, int tableClass, uint reserved);

    // TCP_TABLE_OWNER_PID_LISTENER. Require one owner across IPv4 and IPv6.
    // The family-specific offsets are from MIB_TCP{,6}ROW_OWNER_PID.
    private static int Listener(int port)
    {
        var owners = new HashSet<int>();
        foreach (int family in new int[] { 2, 23 })
        {
            bool ipv6 = family == 23;
            int stride = ipv6 ? 56 : 24;
            int size = 0;
            uint status = GetExtendedTcpTable(IntPtr.Zero, ref size, false, family, 3, 0);
            if (status != 122 || size < 4) throw new Win32Exception((int)status);
            for (int attempt = 0; attempt < 3; attempt++)
            {
                IntPtr table = Marshal.AllocHGlobal(size);
                try
                {
                    status = GetExtendedTcpTable(table, ref size, false, family, 3, 0);
                    if (status == 122) continue;
                    if (status != 0) throw new Win32Exception((int)status);
                    int count = Marshal.ReadInt32(table);
                    if (count < 0 || count > (size - 4) / stride) throw new InvalidDataException();
                    for (int i = 0; i < count; i++)
                    {
                        int row = 4 + stride * i;
                        int p = row + (ipv6 ? 20 : 8);
                        if (Marshal.ReadByte(table, p) * 256 + Marshal.ReadByte(table, p + 1) == port)
                            owners.Add(Marshal.ReadInt32(table, row + stride - 4));
                    }
                    break;
                }
                finally { Marshal.FreeHGlobal(table); }
            }
            if (status != 0) throw new Win32Exception((int)status);
        }
        if (owners.Count == 0) return 0;
        foreach (int owner in owners) if (owners.Count == 1 && owner > 0) return owner;
        throw new InvalidDataException();
    }

    public static int Main(string[] args)
    {
        try
        {
            // A detached keeper has no console. Only the request/response
            // helpers use stdout for a UTF-8 protocol.
            if (args[0] != "keep") Console.OutputEncoding = new UTF8Encoding(false);
            switch (args[0])
            {
                case "keep": return Keep(args[1], args[2], args[3]);
                case "claim": return Claim(args[1], args[2], Int32.Parse(args[3]), Int32.Parse(args[4]));
                case "scan": Processes(0, args[1], true); return 0;
                case "process":
                    int pid = Int32.Parse(args[1]);
                    if (pid <= 0) return 2;
                    if (!Processes(pid, null, args.Length > 2)) Console.WriteLine("MISSING");
                    return 0;
                case "listener":
                    int port = Int32.Parse(args[1]);
                    int owner = Listener(port);
                    if (owner == 0) Console.WriteLine("MISSING");
                    else if (!Processes(owner, null, true) || Listener(port) != owner) return 4;
                    return 0;
                default: return 2;
            }
        }
        catch (Exception error)
        {
            Console.Error.WriteLine("windows-host " + error.GetType().Name + " " + error.HResult);
            return 4;
        }
    }
}

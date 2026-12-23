/**
 * OS probes and the single process-tree kill primitive.
 *
 * Windows' `wmic` is removed from current builds and `tasklist` exposes no
 * creation time, so the probes use the PowerShell CIM API. Every probe keeps the
 * three outcomes distinct — process facts / `null` (definitely gone) /
 * `PROBE_FAILED` (the probe itself failed, therefore UNKNOWN) — because only
 * `null` may authorise cleanup and only complete facts may authorise a kill.
 */

import { execFile as nodeExecFile } from "node:child_process";
import fs from "node:fs";
import type {
  ListenerFacts,
  ListenerProbeAnswer,
  Platform,
  ProcessFacts,
  ProcessProbeAnswer,
} from "./contracts.js";
import { PROBE_FAILED } from "./contracts.js";

/** Injected `execFile` shape so unit tests never need the OS. */
export type ExecFileFn = (
  file: string,
  args: readonly string[],
  options: {
    windowsHide?: boolean;
    timeout?: number;
    maxBuffer?: number;
  },
  callback: (
    error: (Error & { code?: number | string | null }) | null,
    stdout: string | Buffer,
    stderr: string | Buffer,
  ) => void,
) => unknown;

export interface ProbeOptions {
  execFile?: ExecFileFn;
  timeoutMs?: number;
  platform?: Platform;
}

export interface CommandLineProbeOptions extends ProbeOptions {
  includeCommandLine?: boolean;
}

/**
 * Find live processes whose command line embeds one exact filesystem directory.
 *
 * This is the crash-window recovery probe for a Start that created an OS child
 * but died before the launcher/service identity reached the Registry. The unique
 * instance directory (embedded in the DSH `--patch` paths / DSH_HOME) is the
 * ownership fact; every returned process still has to be re-probed and verified
 * before any kill. A probe failure is returned as `PROBE_FAILED`, distinct from an
 * empty successful scan.
 */
export async function probeProcessesMentioningPath(
  directory: string,
  options: ProbeOptions = {},
): Promise<ProcessFacts[] | typeof PROBE_FAILED> {
  if (typeof directory !== "string" || directory.trim() === "") return [];
  const platform = options.platform ?? process.platform;
  if (platform === "win32") {
    const escapedDirectory = String(directory).replaceAll("'", "''");
    const script =
      PS_UTF8_STDOUT +
      "$ErrorActionPreference='Stop'; " +
      `$dir='${escapedDirectory}'; ` +
      "Get-CimInstance Win32_Process | " +
      "Where-Object { $_.CommandLine -and $_.CommandLine.IndexOf($dir,[System.StringComparison]::OrdinalIgnoreCase) -ge 0 } | " +
      "ForEach-Object { Write-Output ([string]$_.ProcessId+'||'+$_.CreationDate.ToUniversalTime().ToString('o')+'||'+$_.ExecutablePath+'||'+$_.CommandLine) }";
    const output = await runPowerShell(script, options, 4 * 1024 * 1024);
    if (output.error) return PROBE_FAILED;
    const facts: ProcessFacts[] = [];
    for (const line of output.stdout.split(/\r?\n/u)) {
      if (line.trim() === "") continue;
      const parts = line.split("||");
      const pid = Number.parseInt(parts[0] ?? "", 10);
      const creationTime = parts[1];
      const executablePath = parts[2];
      if (
        !Number.isInteger(pid) ||
        pid <= 0 ||
        creationTime === undefined ||
        executablePath === undefined
      ) {
        return PROBE_FAILED;
      }
      facts.push({
        pid,
        creationTime,
        executablePath,
        commandLine: parts.slice(3).join("||"),
      });
    }
    return facts;
  }
  try {
    const wanted = normalizePathText(directory);
    const entries = fs.readdirSync("/proc");
    const facts: ProcessFacts[] = [];
    for (const entry of entries) {
      if (!/^\d+$/u.test(entry)) continue;
      const pid = Number.parseInt(entry, 10);
      if (!Number.isInteger(pid) || pid <= 0) continue;
      try {
        const raw = fs.readFileSync(`/proc/${pid}/cmdline`);
        const commandLine = raw.toString("utf8").split("\u0000").join(" ").trim();
        if (commandLine === "") continue;
        if (!normalizePathText(commandLine).includes(wanted)) continue;
        const stat = fs.readFileSync(`/proc/${pid}/stat`, "utf8");
        const closing = stat.lastIndexOf(")");
        if (closing < 0) continue;
        const rest = stat
          .slice(closing + 2)
          .trim()
          .split(/\s+/u);
        const starttime = rest[19];
        if (!starttime) continue;
        let executablePath = "";
        try {
          executablePath = fs.readlinkSync(`/proc/${pid}/exe`);
        } catch {
          executablePath = "";
        }
        facts.push({
          pid,
          creationTime: `proc-start:${starttime}`,
          executablePath,
          commandLine,
        });
      } catch {}
    }
    return facts;
  } catch {
    return PROBE_FAILED;
  }
}

/**
 * Prefix for every PowerShell probe script.
 *
 * Windows PowerShell 5.1 encodes redirected stdout with the system ANSI/OEM code
 * page, while Node decodes it as UTF-8. A non-ASCII path or command line (for
 * example a CJK user profile under `%LOCALAPPDATA%`) would be mojibake, and every
 * identity comparison (listener ownership, command-line containment, executable
 * path) would fail on such machines. Forcing the probe's stdout to UTF-8 makes the
 * bytes and the decoder agree; it does not change any parsed field.
 */
const PS_UTF8_STDOUT = "[Console]::OutputEncoding=[System.Text.UTF8Encoding]::new($false); ";

export type ListenerProbeFn = (
  port: number,
  options?: ProbeOptions,
) => Promise<ListenerProbeAnswer>;

/** Type guard for the probe-failed sentinel (never `null`, which means GONE). */
export function isProbeFailed(value: unknown): value is typeof PROBE_FAILED {
  return Boolean(value && (value as { probeFailed?: unknown }).probeFailed === true);
}

function runPowerShell(
  script: string,
  options: ProbeOptions,
  maxBuffer: number,
): Promise<{ error: boolean; stdout: string }> {
  const execFile = options.execFile ?? (nodeExecFile as unknown as ExecFileFn);
  return new Promise((resolve) => {
    execFile(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-Command", script],
      { windowsHide: true, timeout: options.timeoutMs ?? 8000, maxBuffer },
      (error, stdout) => resolve({ error: Boolean(error), stdout: String(stdout ?? "") }),
    );
  });
}

/**
 * Read one Windows process's creation time and executable path.
 *
 * Three outcomes are distinct: a process object (identity facts), `null` (the PID
 * does not exist — GONE), and `PROBE_FAILED` (exec error, timeout or unparseable
 * output — UNKNOWN). Only `null` may lead to cleanup.
 *
 * `includeCommandLine` adds the command line, which is ownership evidence and
 * part of the schema-v2 stop identity; it stays opt-in because the minimal PID
 * identity needs only the three fields.
 */
export async function probeWindowsProcess(
  pid: number,
  options: CommandLineProbeOptions = {},
): Promise<ProcessProbeAnswer> {
  if (!Number.isInteger(pid) || pid <= 0) return null;
  if (options.platform && options.platform !== "win32") return null;
  const includeCommandLine = options.includeCommandLine === true;
  const fields = includeCommandLine
    ? "$p.CreationDate.ToUniversalTime().ToString('o')+'||'+$p.ExecutablePath+'||'+$p.CommandLine"
    : "$p.CreationDate.ToUniversalTime().ToString('o')+'|'+$p.ExecutablePath";
  const script =
    PS_UTF8_STDOUT +
    "$ErrorActionPreference='Stop'; " +
    `$p=Get-CimInstance Win32_Process -Filter 'ProcessId=${pid}'; ` +
    `if($p){ Write-Output (${fields}) } else { Write-Output 'MISSING' }`;
  const output = await runPowerShell(script, options, 64 * 1024);
  if (output.error) return PROBE_FAILED;
  const text = output.stdout.trim();
  if (text === "MISSING") return null;
  if (includeCommandLine) {
    const parts = text.split("||");
    const creationTime = parts[0];
    const executablePath = parts[1];
    if (creationTime === undefined || executablePath === undefined) return PROBE_FAILED;
    return {
      pid,
      creationTime,
      executablePath,
      commandLine: parts.slice(2).join("||"),
    };
  }
  const separator = text.lastIndexOf("|");
  if (separator < 0) return PROBE_FAILED;
  return { pid, creationTime: text.slice(0, separator), executablePath: text.slice(separator + 1) };
}

/**
 * Find the process that owns a loopback listening port.
 *
 * This is what makes the **service** identity recoverable. On Windows the
 * extension starts `dsh.cmd` through `cmd.exe`, so the `ChildProcess` handle is
 * the wrapper, not the Electron/Node process that actually serves DSH. The
 * wrapper can disappear while the server keeps serving; the listening socket
 * owner is the server itself, and its command line embeds the unique instance
 * directory (the `--patch` paths), so it is both the service PID and a
 * per-instance ownership fact.
 *
 * Outcomes: facts; `null` (nothing listens on that port — definitely no service);
 * `PROBE_FAILED` (the probe itself failed → UNKNOWN).
 */
export async function probeWindowsListener(
  port: number,
  options: ProbeOptions = {},
): Promise<ListenerProbeAnswer> {
  if (!Number.isInteger(port) || port <= 0) return null;
  if ((options.platform ?? process.platform) !== "win32") return null;
  const script =
    PS_UTF8_STDOUT +
    "$ErrorActionPreference='Stop'; " +
    // Prefer NetTCPIP, but fall back to netstat on Windows images where the
    // NetTCPIP module is unavailable or cannot enumerate listeners.
    "$owners=@(); $probeFailed=$false; " +
    "try { $owners=@(Get-NetTCPConnection -State Listen -LocalPort " + port + " -ErrorAction Stop | ForEach-Object { [int]$_.OwningProcess }) } catch { $owners=@() }; " +
    "if($owners.Count -eq 0) { try { " +
    '$rows=& "$env:SystemRoot\\System32\\netstat.exe" -ano -p tcp; ' +
    "foreach($row in $rows) { $parts=@($row.Trim() -split '\\s+'); " +
    "if($parts.Count -ge 5 -and $parts[0] -eq 'TCP' -and $parts[3] -eq 'LISTENING') { " +
    "$local=$parts[1]; $colon=$local.LastIndexOf(':'); " +
    "if($colon -ge 0 -and $local.Substring($colon+1) -eq '" + port + "') { $owners += [int]$parts[4] } } } " +
    "} catch { $probeFailed=$true } }; " +
    "$owners=@($owners | Sort-Object -Unique); $facts=@(); " +
    "foreach($ownerPid in $owners) { try { " +
    "$p=Get-CimInstance Win32_Process -Filter ('ProcessId='+$ownerPid) -ErrorAction Stop; " +
    "if($p) { $facts += ([string]$p.ProcessId+'||'+$p.CreationDate.ToUniversalTime().ToString('o')+'||'+$p.ExecutablePath+'||'+$p.CommandLine) } " +
    "else { $probeFailed=$true } } catch { $probeFailed=$true } }; " +
    "if($facts.Count -gt 0) { Write-Output $facts[0] } " +
    "elseif($probeFailed) { Write-Output 'PROBE_FAILED' } else { Write-Output 'MISSING' }";
  const output = await runPowerShell(script, options, 256 * 1024);
  if (output.error) return PROBE_FAILED;
  const text = output.stdout.trim();
  if (text === "PROBE_FAILED") return PROBE_FAILED;
  if (text === "MISSING") return null;
  const parts = text.split("||");
  const pid = Number.parseInt(parts[0] ?? "", 10);
  const creationTime = parts[1];
  const executablePath = parts[2];
  if (
    !Number.isInteger(pid) ||
    pid <= 0 ||
    creationTime === undefined ||
    executablePath === undefined
  ) {
    return PROBE_FAILED;
  }
  const facts: ListenerFacts = {
    pid,
    creationTime,
    executablePath,
    commandLine: parts.slice(3).join("||"),
  };
  return facts;
}

?/**
 * Whether a process with this PID is alive, as a tri-state answer.
 *
 * `true` proves a process owns the PID; `false` proves none does (so the owning
 * window is gone); `null` means the answer is unavailable and a caller must treat
 * liveness as unknown. A recycled PID can only produce a false `true` here (it
 * looks alive), which can delay cleanup but can never authorise a kill.
 */
export async function probeProcessAlive(
  pid: number,
  options: ProbeOptions = {},
): Promise<boolean | null> {
  if (!Number.isInteger(pid) || pid <= 0) return null;
  if ((options.platform ?? process.platform) !== "win32") return null;
  const script =
    PS_UTF8_STDOUT +
    "$ErrorActionPreference='Stop'; " +
    `$p=Get-CimInstance Win32_Process -Filter 'ProcessId=${pid}'; ` +
    "if($p){ Write-Output 'ALIVE' } else { Write-Output 'MISSING' }";
  const output = await runPowerShell(script, options, 64 * 1024);
  if (output.error) return null;
  const text = output.stdout.trim();
  if (text === "ALIVE") return true;
  if (text === "MISSING") return false;
  return null;
}

export interface KillResult {
  ok: boolean;
  exitCode: number | null;
  error?: string;
}

/**
 * Normalise a kill primitive answer into a {@link KillResult}.
 *
 * `ok` means only that the termination request was accepted by the OS. It is
 * **never** proof that the process (or its descendants) exited; callers must still
 * confirm the service is gone. An unrecognised or missing answer is a failed
 * request, not a success.
 */
export function normalizeKillResult(value: unknown): KillResult {
  if (value === false) return { ok: false, exitCode: null };
  if (value === true) return { ok: true, exitCode: 0 };
  if (typeof value === "object" && value !== null) {
    const record = value as { ok?: unknown; exitCode?: unknown; error?: unknown };
    const error = typeof record.error === "string" ? record.error : undefined;
    const withError = (result: KillResult): KillResult =>
      error === undefined ? result : { ...result, error };
    if (record.ok === false) {
      return withError({
        ok: false,
        exitCode: typeof record.exitCode === "number" ? record.exitCode : null,
      });
    }
    if (record.ok === true) {
      return withError({
        ok: true,
        exitCode: typeof record.exitCode === "number" ? record.exitCode : 0,
      });
    }
    if (typeof record.exitCode === "number") {
      return withError({ ok: record.exitCode === 0, exitCode: record.exitCode });
    }
    return withError({ ok: false, exitCode: null });
  }
  // Legacy test doubles returned a truthy non-object; keep accepting a plain
  // boolean success while refusing missing/undefined answers as unconfirmed.
  return { ok: false, exitCode: null, error: "unrecognized-kill-result" };
}

/**
 * Kill one process tree. This is the **only** taskkill call site in the
 * extension; policy (whether a kill is allowed at all) lives in the identity
 * module.
 *
 * The exit code is reported instead of collapsed into a boolean: `taskkill`
 * returning success is not proof that the service exited (the caller re-probes the
 * identity), and a non-zero exit code must keep the record/token.
 */
export async function killProcessTree(
  pid: number,
  options: ProbeOptions = {},
): Promise<KillResult> {
  if (!Number.isInteger(pid) || pid <= 0)
    return { ok: false, exitCode: null, error: "invalid-pid" };
  const execFile = options.execFile ?? (nodeExecFile as unknown as ExecFileFn);
  return await new Promise((resolve) => {
    execFile(
      "taskkill",
      ["/pid", String(pid), "/T", "/F"],
      { windowsHide: true, timeout: options.timeoutMs ?? 10_000 },
      (error, stdout, stderr) => {
        if (!error) {
          resolve({ ok: true, exitCode: 0 });
          return;
        }
        const numericCode = typeof error.code === "number" ? error.code : null;
        const detail = String(stderr || stdout || error.message || "")
          .trim()
          .slice(0, 500);
        resolve({
          ok: false,
          exitCode: numericCode,
          error: detail || String(error.message),
        });
      },
    );
  });
}

/** Normalise a filesystem path for command-line containment checks. */
export function normalizePathText(value: unknown): string {
  return String(value ?? "")
    .replaceAll("/", "\\")
    .replaceAll("\\\\", "\\")
    .toLowerCase();
}

/** Whether a command line embeds one exact filesystem directory (our instance home). */
export function commandLineMentionsPath(commandLine: unknown, directory: unknown): boolean {
  const text = normalizePathText(commandLine);
  const wanted = normalizePathText(directory);
  return wanted !== "" && text.includes(wanted);
}

/** Wrap a process probe so it also returns the live command line (schema-v2 stop). */
export function withCommandLine(
  probe: (pid: number, options?: CommandLineProbeOptions) => Promise<ProcessProbeAnswer>,
): (pid: number, options?: CommandLineProbeOptions) => Promise<ProcessProbeAnswer> {
  return (pid, options) => probe(pid, { ...options, includeCommandLine: true });
}
) { $owners += [int]$Matches[1] } } } catch { $probeFailed=$true } }; ` +
    "$owners=@($owners | Sort-Object -Unique); " +
    "foreach($ownerPid in $owners) { " +
    "  try { $p=Get-CimInstance Win32_Process -Filter ('ProcessId='+$ownerPid) -ErrorAction Stop; " +
    "    if($p) { Write-Output ([string]$p.ProcessId+'||'+$p.CreationDate.ToUniversalTime().ToString('o')+'||'+$p.ExecutablePath+'||'+$p.CommandLine); break } " +
    "  } catch { $probeFailed=$true } " +
    "}; " +
    "if($probeFailed) { Write-Output 'PROBE_FAILED' } elseif(-not $owners -or $owners.Count -eq 0) { Write-Output 'MISSING' }";
  const output = await runPowerShell(script, options, 256 * 1024);
  if (output.error) return PROBE_FAILED;
  const text = output.stdout.trim();
  if (text === "PROBE_FAILED") return PROBE_FAILED;
  if (text === "MISSING") return null;
  const parts = text.split("||");
  const pid = Number.parseInt(parts[0] ?? "", 10);
  const creationTime = parts[1];
  const executablePath = parts[2];
  if (
    !Number.isInteger(pid) ||
    pid <= 0 ||
    creationTime === undefined ||
    executablePath === undefined
  ) {
    return PROBE_FAILED;
  }
  const facts: ListenerFacts = {
    pid,
    creationTime,
    executablePath,
    commandLine: parts.slice(3).join("||"),
  };
  return facts;
}

/**
 * Whether a process with this PID is alive, as a tri-state answer.
 *
 * `true` proves a process owns the PID; `false` proves none does (so the owning
 * window is gone); `null` means the answer is unavailable and a caller must treat
 * liveness as unknown. A recycled PID can only produce a false `true` here (it
 * looks alive), which can delay cleanup but can never authorise a kill.
 */
export async function probeProcessAlive(
  pid: number,
  options: ProbeOptions = {},
): Promise<boolean | null> {
  if (!Number.isInteger(pid) || pid <= 0) return null;
  if ((options.platform ?? process.platform) !== "win32") return null;
  const script =
    PS_UTF8_STDOUT +
    "$ErrorActionPreference='Stop'; " +
    `$p=Get-CimInstance Win32_Process -Filter 'ProcessId=${pid}'; ` +
    "if($p){ Write-Output 'ALIVE' } else { Write-Output 'MISSING' }";
  const output = await runPowerShell(script, options, 64 * 1024);
  if (output.error) return null;
  const text = output.stdout.trim();
  if (text === "ALIVE") return true;
  if (text === "MISSING") return false;
  return null;
}

export interface KillResult {
  ok: boolean;
  exitCode: number | null;
  error?: string;
}

/**
 * Normalise a kill primitive answer into a {@link KillResult}.
 *
 * `ok` means only that the termination request was accepted by the OS. It is
 * **never** proof that the process (or its descendants) exited; callers must still
 * confirm the service is gone. An unrecognised or missing answer is a failed
 * request, not a success.
 */
export function normalizeKillResult(value: unknown): KillResult {
  if (value === false) return { ok: false, exitCode: null };
  if (value === true) return { ok: true, exitCode: 0 };
  if (typeof value === "object" && value !== null) {
    const record = value as { ok?: unknown; exitCode?: unknown; error?: unknown };
    const error = typeof record.error === "string" ? record.error : undefined;
    const withError = (result: KillResult): KillResult =>
      error === undefined ? result : { ...result, error };
    if (record.ok === false) {
      return withError({
        ok: false,
        exitCode: typeof record.exitCode === "number" ? record.exitCode : null,
      });
    }
    if (record.ok === true) {
      return withError({
        ok: true,
        exitCode: typeof record.exitCode === "number" ? record.exitCode : 0,
      });
    }
    if (typeof record.exitCode === "number") {
      return withError({ ok: record.exitCode === 0, exitCode: record.exitCode });
    }
    return withError({ ok: false, exitCode: null });
  }
  // Legacy test doubles returned a truthy non-object; keep accepting a plain
  // boolean success while refusing missing/undefined answers as unconfirmed.
  return { ok: false, exitCode: null, error: "unrecognized-kill-result" };
}

/**
 * Kill one process tree. This is the **only** taskkill call site in the
 * extension; policy (whether a kill is allowed at all) lives in the identity
 * module.
 *
 * The exit code is reported instead of collapsed into a boolean: `taskkill`
 * returning success is not proof that the service exited (the caller re-probes the
 * identity), and a non-zero exit code must keep the record/token.
 */
export async function killProcessTree(
  pid: number,
  options: ProbeOptions = {},
): Promise<KillResult> {
  if (!Number.isInteger(pid) || pid <= 0)
    return { ok: false, exitCode: null, error: "invalid-pid" };
  const execFile = options.execFile ?? (nodeExecFile as unknown as ExecFileFn);
  return await new Promise((resolve) => {
    execFile(
      "taskkill",
      ["/pid", String(pid), "/T", "/F"],
      { windowsHide: true, timeout: options.timeoutMs ?? 10_000 },
      (error, stdout, stderr) => {
        if (!error) {
          resolve({ ok: true, exitCode: 0 });
          return;
        }
        const numericCode = typeof error.code === "number" ? error.code : null;
        const detail = String(stderr || stdout || error.message || "")
          .trim()
          .slice(0, 500);
        resolve({
          ok: false,
          exitCode: numericCode,
          error: detail || String(error.message),
        });
      },
    );
  });
}

/** Normalise a filesystem path for command-line containment checks. */
export function normalizePathText(value: unknown): string {
  return String(value ?? "")
    .replaceAll("/", "\\")
    .replaceAll("\\\\", "\\")
    .toLowerCase();
}

/** Whether a command line embeds one exact filesystem directory (our instance home). */
export function commandLineMentionsPath(commandLine: unknown, directory: unknown): boolean {
  const text = normalizePathText(commandLine);
  const wanted = normalizePathText(directory);
  return wanted !== "" && text.includes(wanted);
}

/** Wrap a process probe so it also returns the live command line (schema-v2 stop). */
export function withCommandLine(
  probe: (pid: number, options?: CommandLineProbeOptions) => Promise<ProcessProbeAnswer>,
): (pid: number, options?: CommandLineProbeOptions) => Promise<ProcessProbeAnswer> {
  return (pid, options) => probe(pid, { ...options, includeCommandLine: true });
}

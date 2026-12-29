/**
 * OS probes and the single process-tree kill primitive.
 *
 * Windows' `wmic` is removed from current builds and `tasklist` exposes no
 * creation time. The Windows child reads CIM and the TCP owner table. Keep the
 * three outcomes distinct — process facts / `null` (definitely gone) /
 * `PROBE_FAILED` (the probe itself failed, therefore UNKNOWN) — because only
 * `null` may authorise cleanup and only complete facts may authorise a kill.
 */

import { execFile as nodeExecFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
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
    const output = await windowsQuery(["scan", directory], options, 4 * 1024 * 1024);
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
  if (platform !== "linux") return PROBE_FAILED;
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
        const live = await probeLinuxProcess(pid, { includeCommandLine: true });
        if (live && !isProbeFailed(live) && commandLineMentionsPath(live.commandLine, directory)) {
          facts.push(live);
        }
      } catch {}
    }
    return facts;
  } catch {
    return PROBE_FAILED;
  }
}

export type ListenerProbeFn = (
  port: number,
  options?: ProbeOptions,
) => Promise<ListenerProbeAnswer>;

/** Type guard for the probe-failed sentinel (never `null`, which means GONE). */
export function isProbeFailed(value: unknown): value is typeof PROBE_FAILED {
  return Boolean(value && (value as { probeFailed?: unknown }).probeFailed === true);
}

// Vitest runs from src/instance, while installed extensions run from
// dist/src/instance. Resolve the extension resource without consulting PATH.
const base = path.resolve(__dirname, "../..");
export const windowsHostPath = path.join(
  path.basename(base) === "dist" ? path.dirname(base) : base,
  "resources",
  "windows-host.exe",
);

function windowsQuery(
  args: string[],
  options: ProbeOptions,
  maxBuffer: number,
): Promise<{ error: boolean; stdout: string }> {
  const execFile = options.execFile ?? (nodeExecFile as unknown as ExecFileFn);
  return new Promise((resolve) => {
    execFile(
      windowsHostPath,
      args,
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
  if ((options.platform ?? process.platform) !== "win32" && !options.execFile) return PROBE_FAILED;
  const includeCommandLine = options.includeCommandLine === true;
  const args = ["process", String(pid)];
  if (includeCommandLine) args.push("command");
  const output = await windowsQuery(args, options, 64 * 1024);
  if (output.error) return PROBE_FAILED;
  const text = output.stdout.trim();
  if (text === "MISSING") return null;
  if (includeCommandLine) {
    const parts = text.split("||");
    const creationTime = parts[1];
    const executablePath = parts[2];
    if (parts[0] !== String(pid) || !creationTime || !executablePath || !parts[3]) {
      return PROBE_FAILED;
    }
    return {
      pid,
      creationTime,
      executablePath,
      commandLine: parts.slice(3).join("||"),
    };
  }
  const separator = text.lastIndexOf("|");
  if (separator < 1 || separator === text.length - 1) return PROBE_FAILED;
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
  if ((options.platform ?? process.platform) !== "win32") return PROBE_FAILED;
  const output = await windowsQuery(["listener", String(port)], options, 256 * 1024);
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
  if (options.platform && !["win32", "linux", "darwin"].includes(options.platform)) return null;
  // This probe answers only whether the previous Extension Host PID still
  // exists. A full CIM query is unnecessary here and costs hundreds of
  // milliseconds on Windows; process.kill(pid, 0) is the native existence check.
  // Full creation-time / executable / command-line identity remains in the
  // separate probes used before destructive Stop operations.
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ESRCH") return false;
    if (code === "EPERM") return true;
    return null;
  }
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
  const platform = options.platform ?? process.platform;
  if (platform === "darwin" || platform === "linux") {
    // The caller has already verified this exact service. Never signal a whole
    // process group here: it may contain the shared supervisor.
    try {
      process.kill(pid, "SIGTERM");
      return { ok: true, exitCode: 0 };
    } catch (error) {
      return { ok: false, exitCode: null, error: String(error) };
    }
  }
  if (platform !== "win32") return { ok: false, exitCode: null, error: "unsupported-platform" };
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

// A process is gone only on ESRCH. Missing procfs or denied access is UNKNOWN.
// Field 22 follows a parenthesized comm that can itself contain spaces and ")".
async function probeLinuxProcess(
  pid: number,
  options: CommandLineProbeOptions = {},
): Promise<ProcessProbeAnswer> {
  if (!Number.isSafeInteger(pid) || pid <= 0) return PROBE_FAILED;
  const dir = "/proc/" + pid;
  const start = () => {
    const stat = fs.readFileSync(path.join(dir, "stat"), "utf8");
    const end = stat.lastIndexOf(")");
    return end < 0 ? undefined : stat.slice(end + 2).split(/\s+/u)[19];
  };
  try {
    const token = start();
    if (!token || !/^\d+$/u.test(token)) return PROBE_FAILED;
    const executablePath = fs.readlinkSync(path.join(dir, "exe"));
    const commandLine = options.includeCommandLine
      ? fs.readFileSync(path.join(dir, "cmdline"), "utf8").replaceAll("\u0000", " ").trim()
      : undefined;
    if (token !== start() || commandLine === "") return PROBE_FAILED;
    return { pid, creationTime: "proc-start:" + token, executablePath, commandLine };
  } catch {
    return (await probeProcessAlive(pid)) === false ? null : PROBE_FAILED;
  }
}

// Keep unsupported platforms out of the Windows launch and cleanup paths.
// An unavailable listener probe cannot authorize cleanup.
export function platformProbes(platform: Platform = process.platform) {
  if (platform === "win32") {
    return { process: probeWindowsProcess, listener: probeWindowsListener };
  }
  if (platform === "darwin") {
    return { process: probeDarwinProcess, listener: probeDarwinListener };
  }
  if (platform === "linux") {
    return { process: probeLinuxProcess, listener: probeLinuxListener };
  }
  const unknown = async (): Promise<typeof PROBE_FAILED> => PROBE_FAILED;
  return { process: unknown, listener: unknown };
}

/** Keep ps dates stable across locales and time zones. */
async function posixRead(file: string, args: string[], options: ProbeOptions) {
  const exec = options.execFile ?? (nodeExecFile as unknown as ExecFileFn);
  const config = {
    timeout: options.timeoutMs ?? 8000,
    maxBuffer: 1024 * 1024,
    env: { ...process.env, LC_ALL: "en_US.UTF-8", TZ: "UTC" },
  };
  return await new Promise<{ text: string; code: number | string | null }>((resolve) => {
    exec(file, args, config, (error, stdout, stderr) => {
      const code = error ? (error.code ?? null) : 0;
      resolve({ text: String(stdout).trim(), code: String(stderr).trim() ? null : code });
    });
  });
}

export async function probeDarwinProcess(
  pid: number,
  options: CommandLineProbeOptions = {},
): Promise<ProcessProbeAnswer> {
  if (!Number.isSafeInteger(pid) || pid <= 0) return null;
  const read = (field: string) =>
    posixRead(
      "/bin/ps",
      ["-ww", "-p", String(pid), ...field.split(",").flatMap((name) => ["-o", name])],
      options,
    );
  const first = await read("lstart=,comm=");
  if (first.code !== 0 || !first.text) {
    try {
      process.kill(pid, 0);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ESRCH") return null;
    }
    return PROBE_FAILED;
  }
  const match = /^([A-Za-z]{3}\s+[A-Za-z]{3}\s+\d{1,2}\s+\d{2}:\d{2}:\d{2}\s+\d{4})\s+(.+)$/u.exec(
    first.text,
  );
  if (!match?.[1] || !match[2]) return PROBE_FAILED;
  const facts = { pid, creationTime: `darwin-start:${match[1]}`, executablePath: match[2] };
  if (!options.includeCommandLine) return facts;
  const args = await read("command=");
  const last = await read("lstart=,comm=");
  if (args.code !== 0 || !args.text || last.code !== 0 || first.text !== last.text)
    return PROBE_FAILED;
  return { ...facts, commandLine: args.text };
}

export async function probeDarwinListener(
  port: number,
  options: ProbeOptions = {},
): Promise<ListenerProbeAnswer> {
  return probePosixListener(port, options, "/usr/sbin/lsof", probeDarwinProcess);
}

async function probeLinuxListener(port: number, options: ProbeOptions = {}) {
  return probePosixListener(port, options, "/usr/bin/lsof", probeLinuxProcess);
}

async function probePosixListener(
  port: number,
  options: ProbeOptions,
  lsof: string,
  probe: typeof probeDarwinProcess,
): Promise<ListenerProbeAnswer> {
  if (!Number.isInteger(port) || port <= 0 || port > 65535) return PROBE_FAILED;
  const owners = () =>
    posixRead(
      lsof,
      ["-nP", "-w", "-a", `-iTCP:${port}`, "-sTCP:LISTEN", "-t"],
      options,
    );
  const first = await owners();
  if (first.code === 1 && !first.text) return null;
  if (first.code !== 0 || !/^[1-9]\d*$/u.test(first.text)) return PROBE_FAILED;
  const facts = await probe(Number(first.text), {
    ...options,
    includeCommandLine: true,
  });
  if (!facts || isProbeFailed(facts) || !facts.commandLine) return PROBE_FAILED;
  const last = await owners();
  if (last.code !== 0 || first.text !== last.text) return PROBE_FAILED;
  return { ...facts, commandLine: facts.commandLine };
}

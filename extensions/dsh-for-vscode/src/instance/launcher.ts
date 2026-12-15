/**
 * Local DSH launcher (Node extension host only).
 *
 * The extension starts its own DSH Web host so the user never has to open the DSH
 * Desktop app first, and it starts a **separate** host for every VS Code window.
 * Three rules drive the design, each established against the real installation:
 *
 *  1. **Only an instance this extension started is ever used.** A DSH the user runs
 *     (Desktop, `dsh web`, another app, another window) is never discovered,
 *     adopted, themed or stopped. See `identity.ts` for the ownership proof.
 *  2. **The instance is isolated by `DSH_HOME`.** Each instance gets its own home,
 *     so sessions, storages, plugins and logs cannot collide with the user's own
 *     DSH. The user's credential document and model configuration are supplied
 *     per-process through `--patch` overlays, read-only.
 *  3. **The launch URL is the credential.** `dsh web` prints exactly one line,
 *     `dsh web: http://127.0.0.1:<port>/?token=<token>`, and that `?token=` is
 *     redeemed for the signed browser-session cookie. The launcher parses that
 *     line and never scrapes logs, never guesses a port, and never assumes a flag
 *     that the installed CLI does not document.
 *
 * `dsh web --help` on the installed 0.2.2-rc.5 documents `--host`, `--no-open`,
 * `--port`, `--public-url`, `--trusted-host`, `--tls-cert` and `--tls-key`; the
 * launcher additionally passes `--host 127.0.0.1` so the listener can never be a
 * LAN interface, and `--patch` overlays for the user's credentials/model config.
 */

import type { ChildProcess } from "node:child_process";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { LogSink, Platform, ProcessProbeAnswer } from "./contracts.js";
import { INSTANCE_ENV, OWNER_ENV, OWNER_VALUE, PROBE_FAILED } from "./contracts.js";
import { isProbeFailed, killProcessTree, probeWindowsProcess } from "./probes.js";

/** The one line `dsh web` prints on a successful boot. */
export const LAUNCH_LINE = /^\s*dsh web:\s*(https?:\/\/\S+)\s*$/u;

/** How long to wait for the launch line after spawn. */
export const DEFAULT_TIMEOUT_MS = 45_000;

export interface LauncherCandidate {
  command: string;
  args: string[];
  label: string;
}

export interface LaunchOptions {
  patchPaths?: readonly string[];
  profile?: string;
  port?: number;
  fromDefaultProfile?: string | null;
  extraArgs?: readonly string[];
}

/**
 * Build the argument list for a DSH Web host this extension starts.
 *
 * Every flag used here is documented by `dsh --help` / `dsh web --help` on the
 * installed 0.2.2-rc.5:
 *
 *  - `--profile <name>`: a profile under `$DSH_HOME/profiles`.
 *  - `--from-default-profile <template>`: create that profile from a shipped
 *    template. Used only when the instance home has no profile yet.
 *  - `--patch <path>` (repeatable): a per-process user-layer overlay applied after
 *    the profile layer. This is how the user's own credential/model configuration
 *    is applied without writing anything into the DSH profile.
 *  - `--no-open`, `--port 0`: no browser, an OS-assigned port so instances never
 *    collide.
 */
export function buildDshWebArgs(options: LaunchOptions = {}): string[] {
  const profile =
    typeof options.profile === "string" && options.profile !== "" ? options.profile : "web";
  const port = Number.isInteger(options.port) ? (options.port as number) : 0;
  const args = ["--profile", profile];
  if (typeof options.fromDefaultProfile === "string" && options.fromDefaultProfile !== "") {
    args.push("--from-default-profile", options.fromDefaultProfile);
  }
  for (const patchPath of options.patchPaths ?? []) {
    if (typeof patchPath === "string" && patchPath !== "") args.push("--patch", patchPath);
  }
  // `--no-open` keeps the boot from stealing focus and opening a browser window;
  // `--host 127.0.0.1` pins the listener to loopback so the managed instance is
  // never reachable from the LAN; `--port 0` asks the OS for a free port so two
  // instances never collide.
  args.push("--host", "127.0.0.1", "--no-open", "--port", String(port));
  for (const extra of options.extraArgs ?? []) args.push(String(extra));
  return args;
}

/** Platform-correct path API: a win32 path must be parsed as win32 even on POSIX. */
function pathApiFor(platform: Platform): typeof path.win32 {
  return platform === "win32" ? path.win32 : path.posix;
}

export interface LauncherSearchOptions {
  platform?: Platform;
  env?: NodeJS.ProcessEnv;
  home?: string;
  exists?: (file: string) => boolean;
}

/**
 * Candidate DSH launchers, in preference order.
 *
 * The Desktop installation ships its own CLI launcher; a user-installed `dsh` on
 * PATH and an npm global install are checked after it. Every candidate is a real
 * file on disk, so a stale PATH entry cannot be spawned by mistake.
 */
export function dshLauncherCandidates(options: LauncherSearchOptions = {}): LauncherCandidate[] {
  const platform = options.platform ?? process.platform;
  const pathApi = pathApiFor(platform);
  const env = options.env ?? process.env;
  const home = options.home ?? os.homedir();
  const candidates: LauncherCandidate[] = [];

  const localAppData = env.LOCALAPPDATA ?? pathApi.join(home, "AppData", "Local");
  const programFiles = env.ProgramFiles ?? "C:\\Program Files";

  if (platform === "win32") {
    // The DSH Desktop installation ships the only launcher guaranteed to match the
    // installed version.
    const desktopCli = pathApi.join(
      localAppData,
      "Programs",
      "DeepSeek Harness",
      "resources",
      "runtime",
      "cli",
      "bin",
      "dsh.cmd",
    );
    candidates.push({ command: desktopCli, args: [], label: "dsh-desktop-cli" });
    candidates.push({ command: "dsh.cmd", args: [], label: "dsh-on-path" });
    candidates.push({ command: "dsh", args: [], label: "dsh-on-path" });
    const npmGlobal = pathApi.join(
      env.APPDATA ?? pathApi.join(home, "AppData", "Roaming"),
      "npm",
      "dsh.cmd",
    );
    candidates.push({ command: npmGlobal, args: [], label: "dsh-npm-global" });
  } else {
    candidates.push({ command: "dsh", args: [], label: "dsh-on-path" });
    candidates.push({
      command: pathApi.join(programFiles, "dsh", "dsh"),
      args: [],
      label: "dsh-program-files",
    });
  }

  return candidates;
}

/**
 * Resolve one candidate to an executable file.
 *
 * A bare command name is resolved through `PATH` (the only way `.cmd` shims are
 * found on Windows); an absolute path is checked directly so a missing Desktop
 * install is skipped instead of attempted.
 */
export function resolveLauncher(
  candidate: LauncherCandidate,
  options: LauncherSearchOptions = {},
): LauncherCandidate | null {
  const platform = options.platform ?? process.platform;
  const pathApi = pathApiFor(platform);
  const exists =
    options.exists ??
    ((file: string): boolean => {
      try {
        return fs.statSync(file).isFile();
      } catch {
        return false;
      }
    });
  if (pathApi.isAbsolute(candidate.command)) {
    return exists(candidate.command) ? candidate : null;
  }
  // A bare name is resolved by the shell at spawn time. Verify it is on PATH so the
  // reported failure names the real problem ("DSH is not installed") instead of an
  // ENOENT from `spawn`.
  const env = options.env ?? process.env;
  const pathValue = env.PATH ?? env.Path ?? "";
  const extensions =
    platform === "win32" ? (env.PATHEXT ?? ".COM;.EXE;.BAT;.CMD").split(";").filter(Boolean) : [""];
  const dirs = pathValue.split(pathApi.delimiter).filter(Boolean);
  for (const dir of dirs) {
    for (const extension of extensions) {
      const file = pathApi.join(
        dir,
        candidate.command +
          (extension !== "" && candidate.command.endsWith(extension.toLowerCase())
            ? ""
            : extension),
      );
      if (exists(file)) return { ...candidate, command: file };
    }
    const direct = pathApi.join(dir, candidate.command);
    if (exists(direct)) return { ...candidate, command: direct };
  }
  return null;
}

/** Find the first usable launcher, or null. */
export function findLauncher(options: LauncherSearchOptions = {}): LauncherCandidate | null {
  for (const candidate of dshLauncherCandidates(options)) {
    const resolved = resolveLauncher(candidate, options);
    if (resolved) return resolved;
  }
  return null;
}

/**
 * Resolve the optional `skillStudio.dshChat.autoStartCommand` override.
 *
 * The setting is contributed with `"scope": "machine"`, so a workspace cannot set
 * it through `.vscode/settings.json`. The workspace-trust gate is a second,
 * independent barrier: a machine/user setting still applies in a workspace that is
 * opened in Restricted Mode, and spawning an executable at the workspace's request
 * while the workspace is untrusted is exactly what the trust model forbids.
 * Restricted Mode therefore refuses the override with an actionable reason instead
 * of running it; the default launcher (a machine installation, not a workspace
 * file) is still resolved when no override is configured.
 */
export function resolveAutoStartCommand(
  options: { configured?: unknown; trusted?: boolean; platform?: Platform } = {},
): { command: string | null; source: "configured" | "default"; refusedReason: string | null } {
  const configured = typeof options.configured === "string" ? options.configured.trim() : "";
  if (configured === "") {
    return { command: null, source: "default", refusedReason: null };
  }
  if (options.trusted !== true) {
    return { command: null, source: "configured", refusedReason: "workspace-restricted" };
  }
  return { command: configured, source: "configured", refusedReason: null };
}

/** Parse the launch URL out of `dsh web` output. */
export function parseLaunchLine(text: string): { url: string; port: number; token: string } | null {
  for (const line of String(text).split(/\r?\n/u)) {
    const match = LAUNCH_LINE.exec(line);
    const matchedUrl = match?.[1];
    if (!matchedUrl) continue;
    let parsed: URL;
    try {
      parsed = new URL(matchedUrl);
    } catch {
      continue;
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") continue;
    const token = parsed.searchParams.get("token") ?? "";
    return {
      url: parsed.href,
      port: Number(parsed.port || (parsed.protocol === "https:" ? 443 : 80)),
      token,
    };
  }
  return null;
}

/**
 * Quote one argument for a Windows `cmd.exe` command line.
 *
 * `spawn` with `shell: false` cannot execute a `.cmd` shim, and `shell: true`
 * re-parses the whole command line — so the only safe route is to spawn
 * `cmd.exe /d /s /c` with a properly quoted line. Arguments here are a fixed short
 * list plus one user-controlled array, so the quoting is centralised and unit
 * tested.
 */
export function quoteForCmd(value: string): string {
  const text = String(value);
  if (text === "") return '""';
  if (!/[\s"&|<>^()%!]/u.test(text)) return text;
  return `"${text.replaceAll('"', '""')}"`;
}

/** Build the spawn parameters for one launcher invocation. */
export function buildSpawnArgs(
  launcher: LauncherCandidate,
  extraArgs: readonly string[] = [],
  options: { platform?: Platform } = {},
): { file: string; args: string[]; windowsVerbatimArguments: boolean } {
  const platform = options.platform ?? process.platform;
  const args = [...launcher.args, ...extraArgs];
  if (platform !== "win32") {
    return { file: launcher.command, args, windowsVerbatimArguments: false };
  }
  const isCmdShim = /\.(?:cmd|bat)$/iu.test(launcher.command);
  if (!isCmdShim) {
    return { file: launcher.command, args, windowsVerbatimArguments: false };
  }
  const comspec = process.env.ComSpec || process.env.COMSPEC || "cmd.exe";
  const commandLine = [quoteForCmd(launcher.command), ...args.map(quoteForCmd)].join(" ");
  return {
    file: comspec,
    // `/d` skips AutoRun, `/s` makes cmd strip exactly one leading and trailing
    // quote from the remainder — which is why the whole command line is wrapped
    // once more. Without that outer pair a quoted executable path with spaces is
    // split at the first space and the launch fails with "not recognized".
    args: ["/d", "/s", "/c", `"${commandLine}"`],
    windowsVerbatimArguments: true,
  };
}

/** Redact any launch/one-shot token that appears in captured child output. */
function redactLaunchToken(text: string): string {
  return text.replace(/([?&](?:token|__adapter)=)[^&\s"']+/giu, "$1<redacted>");
}

/** One hosted DSH child process and the state the extension tracks for it. */
export interface DshHostProcessOptions {
  spawnProcess?: typeof spawn;
  log?: LogSink;
  platform?: Platform;
  env?: NodeJS.ProcessEnv;
  now?: () => number;
  /** Process probe used to capture and re-verify the spawned child's identity. */
  probeProcess?: (
    pid: number,
    options?: { includeCommandLine?: boolean },
  ) => Promise<ProcessProbeAnswer>;
  /** Process-tree kill primitive (tests inject; default is the one taskkill site). */
  killProcess?: (pid: number) => Promise<unknown>;
}

export interface LaunchedHost {
  url: string;
  port: number;
  token: string;
  pid: number | null;
  launcher: string;
}

export interface StartHostOptions {
  launcher?: LauncherCandidate | null;
  args?: readonly string[];
  timeoutMs?: number;
  dshHome?: string | null;
  instanceId?: string | null;
  cwd?: string;
}

export class DshHostProcess {
  readonly ownerMarker: string;
  private readonly spawnProcess: typeof spawn;
  private readonly log: LogSink;
  private readonly platform: Platform;
  private readonly env: NodeJS.ProcessEnv;
  private readonly probeProcess: (
    pid: number,
    options?: { includeCommandLine?: boolean },
  ) => Promise<ProcessProbeAnswer>;
  private readonly killProcess: (pid: number) => Promise<unknown>;
  child: ChildProcess | null = null;
  launch: { url: string; port: number; token: string } | null = null;
  startedAt: string | null = null;
  dshHome: string | null = null;
  instanceId: string | null = null;
  /**
   * Identity of the exact wrapper process this instance spawned.
   *
   * A PID can be recycled while our `ChildProcess` handle has not delivered its
   * `exit` event yet, so the PID alone is not an ownership proof for a stop. The
   * creation time is captured once right after spawn and re-checked before any
   * process-tree kill.
   */
  private childIdentity: { pid: number; creationTime: string } | null = null;
  /** In-flight identity capture for the spawned child; `stop()` waits for it. */
  private identityCapture: Promise<void> | null = null;
  private stdout = "";
  private stderr = "";
  private exited: { code: number | null; signal: string | null; at: string } | null = null;

  constructor(options: DshHostProcessOptions = {}) {
    this.spawnProcess = options.spawnProcess ?? spawn;
    this.log = options.log ?? (() => {});
    this.platform = options.platform ?? process.platform;
    this.env = options.env ?? process.env;
    const now = options.now ?? (() => Date.now());
    this.probeProcess = options.probeProcess ?? probeWindowsProcess;
    this.killProcess = options.killProcess ?? killProcessTree;
    this.ownerMarker = `${OWNER_VALUE}:${process.pid}:${now().toString(36)}`;
  }

  /** True when this instance owns a live child. */
  get running(): boolean {
    return Boolean(this.child) && this.exited === null;
  }

  /**
   * Start a DSH Web host and resolve once it printed its launch URL.
   *
   * The child is bound to one instance home: `DSH_HOME` is overridden so its
   * sessions, storages, plugin tree and logs can never collide with the user's own
   * DSH, while the user's credential document and model configuration are supplied
   * read-only through loader overlays.
   */
  async start(options: StartHostOptions = {}): Promise<LaunchedHost> {
    if (this.running) throw new Error("a DSH host started by this extension is already running");
    const launcher = options.launcher ?? findLauncher({ platform: this.platform, env: this.env });
    if (!launcher) {
      throw new Error(
        "No DSH launcher was found. Install DSH Desktop, or put `dsh` on PATH, and retry.",
      );
    }
    const args = Array.isArray(options.args) && options.args.length > 0 ? [...options.args] : [];
    const timeoutMs = Number.isFinite(options.timeoutMs)
      ? (options.timeoutMs as number)
      : DEFAULT_TIMEOUT_MS;
    const spawnArgs = buildSpawnArgs(launcher, args, { platform: this.platform });

    this.stdout = "";
    this.stderr = "";
    this.exited = null;
    this.startedAt = new Date().toISOString();
    this.log("dshHost.spawn", { launcher: launcher.label, command: launcher.command, args });

    const childEnv: NodeJS.ProcessEnv = { ...this.env, [OWNER_ENV]: this.ownerMarker };
    if (typeof options.dshHome === "string" && options.dshHome !== "")
      childEnv.DSH_HOME = options.dshHome;
    if (typeof options.instanceId === "string" && options.instanceId !== "") {
      childEnv[INSTANCE_ENV] = options.instanceId;
    }
    let child: ChildProcess;
    try {
      child = this.spawnProcess(spawnArgs.file, spawnArgs.args, {
        cwd: typeof options.cwd === "string" && options.cwd !== "" ? options.cwd : os.homedir(),
        env: childEnv,
        windowsVerbatimArguments: spawnArgs.windowsVerbatimArguments,
        windowsHide: true,
        stdio: ["ignore", "pipe", "pipe"],
      }) as ChildProcess;
    } catch (error) {
      // A spawn failure is otherwise a bare "spawn EINVAL"; name the exact launch
      // shape so the user's diagnostic is actionable.
      const detail = {
        file: spawnArgs.file,
        args: spawnArgs.args.map((value) => String(value).slice(0, 300)),
        windowsVerbatimArguments: spawnArgs.windowsVerbatimArguments,
        cwd: options.cwd ?? os.homedir(),
        envKeys: Object.keys(childEnv).filter(
          (key) => key.startsWith("DSH_") || key === "PATH" || key === "ComSpec",
        ),
        message: error instanceof Error ? error.message : String(error),
        code: (error as { code?: unknown } | null)?.code ?? null,
      };
      this.log("dshHost.spawn-failed", detail);
      throw new Error(
        `could not start the DSH launcher: ${detail.message} ${JSON.stringify(detail)}`,
      );
    }
    this.child = child;
    this.dshHome = childEnv.DSH_HOME ?? null;
    this.instanceId = childEnv[INSTANCE_ENV] ?? null;
    this.childIdentity = null;
    this.identityCapture = null;

    return await new Promise<LaunchedHost>((resolve, reject) => {
      let settled = false;
      const finish = (error: Error | null, value?: LaunchedHost): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (error) {
          this.stop().catch(() => {});
          reject(error);
        } else if (value) {
          resolve(value);
        }
      };

      const timer = setTimeout(() => {
        finish(
          new Error(
            `DSH did not print a launch URL within ${timeoutMs} ms. ` +
              `Its output was: ${(this.stdout + this.stderr).trim().slice(-600) || "(empty)"}`,
          ),
        );
      }, timeoutMs);

      const onData = (chunk: Buffer | string): void => {
        this.stdout += chunk.toString();
        const parsed = parseLaunchLine(this.stdout);
        if (!parsed) return;
        this.launch = parsed;
        this.log("dshHost.launched", { port: parsed.port, pid: child.pid ?? null });
        finish(null, {
          url: parsed.url,
          port: parsed.port,
          token: parsed.token,
          pid: child.pid ?? null,
          launcher: launcher.label,
        });
      };

      child.stdout?.on("data", onData);
      child.stderr?.on("data", (chunk: Buffer | string) => {
        this.stderr += chunk.toString();
        this.log("dshHost.stderr", { text: chunk.toString().trim().slice(0, 400) });
      });
      child.on("error", (error: Error) => finish(error));
      child.on("exit", (code: number | null, signal: NodeJS.Signals | null) => {
        this.exited = { code, signal, at: new Date().toISOString() };
        this.log("dshHost.exit", { code, signal });
        if (!this.launch) {
          finish(
            new Error(
              `The DSH launcher exited with ${signal ? `signal ${signal}` : `code ${code}`} before printing a launch URL. ` +
                `Its output was: ${(this.stdout + this.stderr).trim().slice(-600) || "(empty)"}`,
            ),
          );
        }
      });
      // Capture the wrapper's creation time while it is certainly the process we
      // just spawned. Listeners are attached first so no exit event is missed, and
      // `stop()` awaits this capture before deciding whether a kill is allowed
      // (a recycled PID must never be killed).
      if (this.platform === "win32" && typeof child.pid === "number" && child.pid > 0) {
        const pid = child.pid;
        this.identityCapture = (async () => {
          try {
            const facts = await this.probeProcess(pid);
            if (facts !== null && !isProbeFailed(facts)) {
              this.childIdentity = { pid, creationTime: facts.creationTime };
            }
          } catch {
            this.childIdentity = null;
          }
        })();
      }
    });
  }

  /**
   * Stop the child this instance started.
   *
   * A child that already exited is not signalled again. On Windows the launcher is
   * a `cmd.exe` wrapper, so the process tree is stopped through the shared
   * process-tree kill helper; otherwise `SIGTERM` is sent. Only ever called for an
   * owned child, whose live `ChildProcess` handle is the identity.
   */
  async stop(options: { gracefulMs?: number } = {}): Promise<{ stopped: boolean; reason: string }> {
    const child = this.child;
    if (!child) return { stopped: false, reason: "never-started" };
    if (this.identityCapture) {
      try {
        await this.identityCapture;
      } catch {
        // identity stays unknown and the kill is refused below
      }
    }
    if (this.exited !== null) {
      this.child = null;
      this.childIdentity = null;
      return { stopped: false, reason: "already-exited" };
    }
    const gracefulMs = Number.isFinite(options.gracefulMs) ? (options.gracefulMs as number) : 4000;
    const pid = child.pid;
    this.log("dshHost.stop", { pid: pid ?? null });

    if (this.platform === "win32" && typeof pid === "number") {
      // Ownership re-check before the kill: the captured creation time proves the
      // PID still belongs to the exact wrapper this instance spawned. A reused PID
      // (or a failed probe) must never be killed through `taskkill /T`.
      let facts: ProcessProbeAnswer;
      try {
        facts = await this.probeProcess(pid);
      } catch {
        facts = PROBE_FAILED;
      }
      if (facts === null) {
        // The wrapper is already gone; treat the handle as exited.
        this.log("dshHost.stop.already-gone", { pid });
        this.child = null;
        this.launch = null;
        this.childIdentity = null;
        return { stopped: false, reason: "already-exited" };
      }
      if (isProbeFailed(facts)) {
        this.log("dshHost.stop.identity-unknown", { pid });
        return { stopped: false, reason: "identity-unknown" };
      }
      if (this.childIdentity === null || facts.creationTime !== this.childIdentity.creationTime) {
        this.log("dshHost.stop.identity-mismatch", { pid });
        return { stopped: false, reason: "identity-mismatch" };
      }
      // The shared process-tree helper keeps the one kill primitive in `probes.ts`.
      try {
        await this.killProcess(pid);
      } catch {
        // Wait for the exit event below; the caller decides from the final state.
      }
    } else {
      try {
        child.kill("SIGTERM");
      } catch {
        // the child may already be gone
      }
    }

    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, gracefulMs);
      child.once("exit", () => {
        clearTimeout(timer);
        resolve();
      });
    });
    if (this.exited === null) {
      try {
        child.kill("SIGKILL");
      } catch {
        // best effort
      }
      await new Promise<void>((resolve) => {
        if (this.exited !== null) {
          resolve();
          return;
        }
        const timer = setTimeout(resolve, 750);
        child.once("exit", () => {
          clearTimeout(timer);
          resolve();
        });
      });
    }
    if (this.exited === null) {
      // The child did not confirm its exit: keep the handle so a retry can act on
      // the same proven identity instead of reporting a stop that never happened.
      this.log("dshHost.stop.still-running", { pid: pid ?? null });
      return { stopped: false, reason: "still-running" };
    }
    this.child = null;
    this.launch = null;
    this.childIdentity = null;
    return { stopped: true, reason: "stopped" };
  }

  /** Diagnostics record for the extension's status output (never credentials). */
  snapshot(): Record<string, unknown> {
    return {
      running: this.running,
      pid: this.child?.pid ?? null,
      startedAt: this.startedAt,
      launchPort: this.launch?.port ?? null,
      dshHome: this.dshHome,
      instanceId: this.instanceId,
      ownerMarker: this.ownerMarker,
      childIdentity: this.childIdentity,
      exit: this.exited,
      lastStdout: redactLaunchToken(this.stdout.trim().slice(-800)),
      lastStderr: redactLaunchToken(this.stderr.trim().slice(-800)),
    };
  }
}

/**
 * Read the installed DSH version through the CLI, once per call site.
 *
 * `dsh` on Windows is a `.cmd` shim: `execFile` cannot start it without a shell and
 * throws EINVAL synchronously. Run it through the same documented launcher shape
 * the host itself uses.
 */
export async function detectDshVersion(
  launcher: LauncherCandidate,
  options: {
    spawnProcess?: typeof spawn;
    log?: LogSink;
    platform?: Platform;
    timeoutMs?: number;
  } = {},
): Promise<string | null> {
  const spawnProcess = options.spawnProcess ?? spawn;
  const log = options.log ?? (() => {});
  const platform = options.platform ?? process.platform;
  const spawnArgs = buildSpawnArgs(launcher, ["--version"], { platform });
  const text = await new Promise<string>((resolve) => {
    let stdout = "";
    let settled = false;
    const finish = (value: string): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(value);
    };
    let child: ChildProcess;
    try {
      child = spawnProcess(spawnArgs.file, spawnArgs.args, {
        windowsHide: true,
        windowsVerbatimArguments: spawnArgs.windowsVerbatimArguments,
        stdio: ["ignore", "pipe", "ignore"],
      }) as ChildProcess;
    } catch (error) {
      log("dsh.version.spawn-failed", { error: String(error) });
      resolve("");
      return;
    }
    child.stdout?.on("data", (chunk: Buffer | string) => {
      stdout += chunk.toString();
    });
    child.on("error", () => finish(""));
    child.on("exit", () => finish(stdout));
    const timer = setTimeout(
      () => {
        try {
          child.kill();
        } catch {
          // already gone
        }
        finish(stdout);
      },
      Number.isFinite(options.timeoutMs) ? (options.timeoutMs as number) : 15_000,
    );
  });
  const match = /(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)/u.exec(text);
  const version = match?.[1] ?? null;
  log("dsh.version.probed", { version, launcher: launcher.label });
  return version;
}

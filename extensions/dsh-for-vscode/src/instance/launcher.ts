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
 * `dsh web --help` on the installed 0.4.0-rc.1 documents `--host`, `--no-open`,
 * `--port`, `--public-url`, `--trusted-host`, `--tls-cert` and `--tls-key`; the
 * launcher additionally passes `--host 127.0.0.1` so the listener can never be a
 * LAN interface, and `--patch` overlays for the user's credentials/model config.
 */

import type { ChildProcess } from "node:child_process";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { ListenerProbeAnswer, LogSink, Platform, ProcessProbeAnswer } from "./contracts.js";
import { INSTANCE_ENV, OWNER_ENV, OWNER_VALUE, PROBE_FAILED } from "./contracts.js";
import type { ListenerProbeFn } from "./probes.js";
import {
  commandLineMentionsPath,
  isProbeFailed,
  killProcessTree,
  normalizeKillResult,
  platformProbes,
} from "./probes.js";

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
 * installed 0.4.0-rc.1:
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
 * Resolve the optional machine-scoped `skillStudio.dshChat.autoStartCommand`
 * override. The setting cannot be supplied by a workspace's `.vscode/settings.json`.
 */
export function resolveAutoStartCommand(
  options: { configured?: unknown; platform?: Platform } = {},
): { command: string | null; source: "configured" | "default"; refusedReason: null } {
  const configured = typeof options.configured === "string" ? options.configured.trim() : "";
  return configured === ""
    ? { command: null, source: "default", refusedReason: null }
    : { command: configured, source: "configured", refusedReason: null };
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

/**
 * Wait for a child to reach a settled state (or a timeout) without leaking
 * listeners.
 *
 * Node does not emit `exit` for every failed spawn: a spawn error may be followed
 * by `close` only. Waiting on `exit` alone can therefore block forever on a
 * process that never existed. The caller supplies the settled predicate so an
 * error after a successful spawn is never mistaken for "never started".
 */
function waitForChildSettled(
  child: ChildProcess,
  timeoutMs: number,
  isSettled: () => boolean,
): Promise<void> {
  if (isSettled()) return Promise.resolve();
  return new Promise<void>((resolve) => {
    let settled = false;
    let timer: NodeJS.Timeout | null = null;
    const onEvent = (): void => {
      if (isSettled()) finish();
    };
    const finish = (): void => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      child.removeListener("exit", onEvent);
      child.removeListener("close", onEvent);
      child.removeListener("error", onEvent);
      resolve();
    };
    timer = setTimeout(finish, timeoutMs);
    child.on("exit", onEvent);
    child.on("close", onEvent);
    child.on("error", onEvent);
  });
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
  /**
   * Listening-socket probe used to confirm that the DSH **service** actually
   * exited. The `ChildProcess` handle is only the launcher wrapper on Windows,
   * so wrapper exit alone is never proof that the service stopped.
   */
  probeListener?: ListenerProbeFn;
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
  /** Instance directory embedded in the service command line (ownership fact). */
  instanceDirectory?: string | null;
  cwd?: string;
  /**
   * Last cancellation checkpoint, called immediately before the OS child is
   * spawned. A Stop that durably marked the intent `stopping` must make this
   * throw so no child is created after the stop was requested.
   */
  beforeSpawn?: () => Promise<void> | void;
  /**
   * Called exactly once when the OS confirms the child was created. The manager
   * uses this to capture and persist the launcher identity immediately (before it
   * waits for the launch URL / service readiness), so a crash or a lost lifecycle
   * claim cannot leave an OS child that no coordinator can identify.
   */
  onLaunchedChild?: (info: { pid: number | null }) => void;
  /**
   * Fencing predicate for the internal failure-cleanup `stop()` that `start()`
   * runs when the launch line is never printed. A manager whose lifecycle fence
   * is gone must not have the launcher killed through this cleanup path; the
   * retained context stays reachable for the current lifecycle owner instead.
   */
  assertClaim?: () => boolean | Promise<boolean>;
}

/**
 * Outcome of stopping a launched host.
 *
 * `stopped` is true only when the launcher wrapper exited **and** the DSH service
 * was proven gone (no listener on the launch authority, or the verified service
 * process was killed and its listener disappeared). A successful `taskkill` exit
 * code alone never sets `stopped`.
 */
export interface HostStopResult {
  stopped: boolean;
  reason: string;
  pid: number | null;
  /** A termination request was sent (taskkill / child signal). */
  killRequested: boolean;
  /** The OS accepted the launch-wrapper termination request; null when not sent. */
  killOk: boolean | null;
  killExitCode: number | null;
  /** The launcher wrapper (cmd.exe shim) has exited. */
  wrapperExited: boolean;
  /** true = launch authority proven gone; false = a verified listener still serves; null = unknown. */
  serviceGone: boolean | null;
  /**
   * The OS never created the target process (spawn error + close with no `spawn`
   * event). This is independent proof that no service can exist; it is not a
   * successful stop of a started service and never authorises a kill.
   */
  neverStarted?: boolean;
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
  private readonly probeListener: ListenerProbeFn;
  private readonly killProcess: (pid: number) => Promise<unknown>;
  child: ChildProcess | null = null;
  launch: { url: string; port: number; token: string } | null = null;
  startedAt: string | null = null;
  dshHome: string | null = null;
  instanceId: string | null = null;
  /** Instance directory used to prove a listener belongs to this instance. */
  instanceDirectory: string | null = null;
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
  private stopPromise: Promise<HostStopResult> | null = null;
  private stdout = "";
  private stderr = "";
  private exited: { code: number | null; signal: string | null; at: string } | null = null;
  /**
   * ChildProcess spawn lifecycle. `not-spawned` is only set when a launch error
   * and `close` arrived without a `spawn` event, which proves the OS never created
   * the target. Any other unresolved state stays fail-closed.
   */
  private spawnResult: "pending" | "spawned" | "not-spawned" | "unknown" = "pending";
  private spawnError: Error | null = null;
  private childClosed = false;

  constructor(options: DshHostProcessOptions = {}) {
    this.spawnProcess = options.spawnProcess ?? spawn;
    this.log = options.log ?? (() => {});
    this.platform = options.platform ?? process.platform;
    this.env = options.env ?? process.env;
    const now = options.now ?? (() => Date.now());
    const probes = platformProbes(this.platform);
    this.probeProcess = options.probeProcess ?? probes.process;
    this.probeListener = options.probeListener ?? probes.listener;
    this.killProcess = options.killProcess ?? killProcessTree;
    this.ownerMarker = `${OWNER_VALUE}:${process.pid}:${now().toString(36)}`;
  }

  /** True when this instance owns a live child. */
  get running(): boolean {
    return Boolean(this.child) && this.spawnResult === "spawned" && this.exited === null;
  }

  /** Spawn error + close without a spawn event: the OS created no process. */
  private isNeverStarted(): boolean {
    return this.spawnResult === "not-spawned";
  }

  /**
   * Whether stop context (wrapper handle, launch authority, identity) is retained.
   *
   * A failed/unconfirmed stop keeps this context so a later stop can re-verify and
   * finish the cleanup. A caller must not start a second instance while it is true.
   */
  get retainsContext(): boolean {
    return this.child !== null || this.launch !== null || this.childIdentity !== null;
  }

  /**
   * Release the retained wrapper/launch context after an **independent** proof
   * that the DSH service is gone (for example the verified registry stop already
   * confirmed its exit). Never call this from a failed/unconfirmed stop: it would
   * make a still-running service unreachable and allow a duplicate start.
   */
  releaseStoppedContext(): void {
    this.child = null;
    this.launch = null;
    this.childIdentity = null;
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
    // `running` is the wrapper handle; `retainsContext` also covers a stop that
    // could not be confirmed (or a wrapper that exited while the service may still
    // serve). Starting another DSH while any of that remains is the duplicate
    // instance this lifecycle forbids.
    if (this.running || this.retainsContext) {
      throw new Error(
        "a DSH host started by this extension is already running or has an unconfirmed stop context",
      );
    }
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
    this.spawnResult = "pending";
    this.spawnError = null;
    this.childClosed = false;
    this.startedAt = new Date().toISOString();
    this.log("dshHost.spawn", { launcher: launcher.label, command: launcher.command, args });

    const childEnv: NodeJS.ProcessEnv = { ...this.env, [OWNER_ENV]: this.ownerMarker };
    if (typeof options.dshHome === "string" && options.dshHome !== "")
      childEnv.DSH_HOME = options.dshHome;
    if (typeof options.instanceId === "string" && options.instanceId !== "") {
      childEnv[INSTANCE_ENV] = options.instanceId;
    }
    if (typeof options.beforeSpawn === "function") {
      // This is the final pre-spawn fence. A Stop request that is not observed
      // here may still race the actual spawn, but the Stop path then waits on the
      // window claim and stops the spawned instance before returning; it is never
      // allowed to report "stopped" while a later old start can still spawn.
      await options.beforeSpawn();
    }
    let child: ChildProcess;
    try {
      child = this.spawnProcess(spawnArgs.file, spawnArgs.args, {
        cwd: typeof options.cwd === "string" && options.cwd !== "" ? options.cwd : os.homedir(),
        env: childEnv,
        windowsVerbatimArguments: spawnArgs.windowsVerbatimArguments,
        windowsHide: true,
        // The CLI treats stdin EOF as its supported bounded shutdown request.
        // Keep the pipe open for the host lifetime so a normal Stop can ask it to
        // quiesce before the identity-verified force tree termination is needed.
        stdio: ["pipe", "pipe", "pipe"],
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
    const pathApi = pathApiFor(this.platform);
    this.instanceDirectory =
      typeof options.instanceDirectory === "string" && options.instanceDirectory !== ""
        ? options.instanceDirectory
        : typeof options.dshHome === "string" && options.dshHome !== ""
          ? pathApi.dirname(options.dshHome)
          : null;
    this.childIdentity = null;
    this.identityCapture = null;

    return await new Promise<LaunchedHost>((resolve, reject) => {
      let settled = false;
      const finish = (error: Error | null, value?: LaunchedHost): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (error) {
          // Never ignore the stop result. A failed start must either prove the
          // wrapper/service gone or retain the context so a later stop can finish
          // and no second instance can be started.
          void this.stop({ assertClaim: options.assertClaim }).then(
            (stopResult) => {
              if (!stopResult.stopped && stopResult.neverStarted !== true) {
                this.log("dshHost.start.cleanup-unconfirmed", {
                  reason: stopResult.reason,
                  wrapperExited: stopResult.wrapperExited,
                  serviceGone: stopResult.serviceGone,
                  killRequested: stopResult.killRequested,
                });
              }
              reject(error);
            },
            (stopError: unknown) => {
              this.log("dshHost.start.cleanup-failed", { error: String(stopError) });
              reject(error);
            },
          );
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
      child.on("spawn", () => {
        this.spawnResult = "spawned";
        this.log("dshHost.spawned", { pid: child.pid ?? null });
        if (typeof options.onLaunchedChild === "function") {
          try {
            options.onLaunchedChild({ pid: child.pid ?? null });
          } catch (error) {
            // The manager owns the handoff; a callback failure must not make the
            // launcher lose its spawn event. The manager observes its own error.
            this.log("dshHost.spawned.handoff-callback-failed", { error: String(error) });
          }
        }
      });
      child.on("error", (error: Error) => {
        if (this.spawnError === null) this.spawnError = error;
        this.log("dshHost.error", {
          pid: child.pid ?? null,
          spawnResult: this.spawnResult,
          message: error.message,
          code: (error as { code?: unknown } | null)?.code ?? null,
        });
        // A start failure is completed by stop(); stop waits for the close/exit
        // evidence before deciding whether the process could ever have existed.
        finish(error);
      });
      child.on("exit", (code: number | null, signal: NodeJS.Signals | null) => {
        this.exited = { code, signal, at: new Date().toISOString() };
        // An exit without the explicit spawn event still proves a process existed;
        // it can never be classified as "never started".
        if (this.spawnResult === "pending") this.spawnResult = "unknown";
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
      child.on("close", (code: number | null, signal: NodeJS.Signals | null) => {
        this.childClosed = true;
        if (this.spawnResult === "pending") {
          // Node can emit error + close without exit for a failed spawn. Without
          // the spawn event this is the one combination that proves no process
          // was created; a close without an error remains unknown (fail-closed).
          this.spawnResult = this.spawnError !== null ? "not-spawned" : "unknown";
        }
        if (this.spawnResult === "spawned" && this.exited === null) {
          // After a successful spawn, close also means the process ended even if
          // the exit event is delayed or absent.
          this.exited = {
            code: code ?? null,
            signal: signal ?? null,
            at: new Date().toISOString(),
          };
          this.log("dshHost.exit", { code, signal, source: "close" });
        }
        this.log("dshHost.close", {
          code,
          signal,
          spawnResult: this.spawnResult,
          pid: child.pid ?? null,
        });
        if (!this.launch) {
          finish(
            new Error(
              `The DSH launcher closed with ${signal ? `signal ${signal}` : `code ${code}`} before printing a launch URL. ` +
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
   * Stop the child this instance started and prove the DSH service exited.
   *
   * The kill request is only one step. On Windows the `ChildProcess` handle is the
   * `cmd.exe`/`dsh.cmd` wrapper, so a successful `taskkill` exit code (or a wrapper
   * `exit` event) does **not** prove the service stopped; the launch authority is
   * re-probed and only "nothing listens on it" (or a verified service kill followed
   * by that observation) authorises `stopped: true`. A failed kill, a still-running
   * wrapper, or an unconfirmed service exit keeps the wrapper handle, launch
   * authority and identity context so a later stop can re-verify and finish.
   */
  async stop(
    options: {
      gracefulMs?: number;
      serviceConfirmMs?: number;
      /**
       * Optional fencing predicate supplied when the caller holds the instance
       * claim. Every destructive step (wrapper kill, service kill) re-checks it so
       * a lost claim stops any further kill; the retained context stays available
       * for a later coordinated stop.
       */
      assertClaim?: () => boolean | Promise<boolean>;
    } = {},
  ): Promise<HostStopResult> {
    if (this.stopPromise) return this.stopPromise;
    this.stopPromise = this.stopInner(options).finally(() => {
      this.stopPromise = null;
    });
    return this.stopPromise;
  }

  private async stopInner(options: {
    gracefulMs?: number;
    serviceConfirmMs?: number;
    assertClaim?: () => boolean | Promise<boolean>;
  }): Promise<HostStopResult> {
    const child = this.child;
    const pid = child?.pid ?? null;
    const wrapperAlreadyExited = this.exited !== null || this.childClosed || child === null;
    const claimHeldForStop = async (): Promise<boolean> => {
      if (typeof options.assertClaim !== "function") return true;
      try {
        return (await options.assertClaim()) === true;
      } catch {
        return false;
      }
    };
    const claimLostResult = (wrapperExited: boolean): HostStopResult => {
      this.log("dshHost.stop.claim-lost", { pid });
      return {
        stopped: false,
        reason: "claim-lost",
        pid,
        killRequested: false,
        killOk: null,
        killExitCode: null,
        wrapperExited,
        serviceGone: null,
      };
    };
    const unstarted: HostStopResult = {
      stopped: false,
      reason: "never-started",
      pid,
      killRequested: false,
      killOk: null,
      killExitCode: null,
      wrapperExited: wrapperAlreadyExited,
      serviceGone: null,
      neverStarted: true,
    };
    if (!child && !this.launch && !this.childIdentity) return unstarted;
    if (this.identityCapture) {
      try {
        await this.identityCapture;
      } catch {
        // identity stays unknown and the kill is refused below
      }
    }
    const releaseUnstarted = (): HostStopResult => {
      this.log("dshHost.stop.never-started", { pid });
      // No process was created: there is no wrapper or service identity left to
      // prove. Releasing the context is safe and allows the next start.
      this.releaseStoppedContext();
      return { ...unstarted, wrapperExited: true };
    };
    if (this.spawnResult === "not-spawned") return releaseUnstarted();
    const gracefulMs = Number.isFinite(options.gracefulMs) ? (options.gracefulMs as number) : 4000;
    const serviceConfirmMs = Number.isFinite(options.serviceConfirmMs)
      ? (options.serviceConfirmMs as number)
      : 3000;
    let killRequested = false;
    let killOk: boolean | null = null;
    let killExitCode: number | null = null;
    let wrapperGoneByProbe = false;

    if (
      Number.isFinite(options.gracefulMs) &&
      (options.gracefulMs as number) > 0 &&
      this.spawnResult === "spawned" &&
      this.exited === null &&
      child !== null
    ) {
      // DSH's CLI implements bounded shutdown on stdin EOF. Try that before any
      // force/taskkill path when the caller explicitly requested a graceful stop.
      // Existing callers that do not pass gracefulMs keep the exact old force-first
      // behaviour (failure cleanup must not wait for a broken startup).
      try {
        child.stdin?.end();
        this.log("dshHost.stop.graceful-eof", {
          pid: child.pid ?? null,
          gracefulMs: options.gracefulMs,
        });
      } catch (error) {
        this.log("dshHost.stop.graceful-eof-failed", {
          pid: child.pid ?? null,
          error: String(error),
        });
      }
      await waitForChildSettled(
        child,
        options.gracefulMs as number,
        () => this.exited !== null || this.childClosed || this.spawnResult !== "spawned",
      );
    }

    if (
      this.spawnResult === "spawned" &&
      this.platform === "win32" &&
      typeof pid === "number" &&
      pid > 0 &&
      this.exited === null
    ) {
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
        // The wrapper is already gone; its exit event may still be pending. The
        // service is confirmed separately below.
        wrapperGoneByProbe = true;
        this.log("dshHost.stop.already-gone", { pid });
      } else if (isProbeFailed(facts)) {
        this.log("dshHost.stop.identity-unknown", { pid });
        return {
          stopped: false,
          reason: "identity-unknown",
          pid,
          killRequested: false,
          killOk: null,
          killExitCode: null,
          wrapperExited: false,
          serviceGone: null,
        };
      } else if (
        this.childIdentity === null ||
        facts.creationTime !== this.childIdentity.creationTime
      ) {
        this.log("dshHost.stop.identity-mismatch", { pid });
        return {
          stopped: false,
          reason: "identity-mismatch",
          pid,
          killRequested: false,
          killOk: null,
          killExitCode: null,
          wrapperExited: false,
          serviceGone: null,
        };
      } else {
        if (!(await claimHeldForStop())) return claimLostResult(false);
        // The shared process-tree helper keeps the one kill primitive in `probes.ts`.
        killRequested = true;
        this.log("dshHost.stop", { pid });
        try {
          const kill = normalizeKillResult(await this.killProcess(pid));
          killOk = kill.ok;
          killExitCode = kill.exitCode;
          if (!kill.ok) {
            this.log("dshHost.stop.kill-failed", {
              pid,
              exitCode: kill.exitCode,
              error: kill.error ?? null,
            });
          }
        } catch (error) {
          killOk = false;
          this.log("dshHost.stop.kill-error", { pid, error: String(error) });
        }
      }
    } else if (
      this.spawnResult === "spawned" &&
      this.platform !== "win32" &&
      this.exited === null
    ) {
      if (!(await claimHeldForStop())) return claimLostResult(false);
      killRequested = true;
      try {
        child?.kill("SIGTERM");
      } catch {
        // the child may already be gone
      }
    }

    // Wait for the wrapper exit (or for a failed spawn to prove it never started)
    // whether or not the kill request was accepted: a failed taskkill is not proof,
    // but the wrapper may still exit on its own. `close` is also watched because a
    // failed spawn does not emit `exit`.
    if (this.exited === null && !wrapperGoneByProbe && child && !this.isNeverStarted()) {
      await waitForChildSettled(
        child,
        gracefulMs,
        () => this.exited !== null || this.childClosed || this.spawnResult === "not-spawned",
      );
    }
    if (this.isNeverStarted()) return releaseUnstarted();
    if (this.spawnResult !== "spawned") {
      // A spawn whose result cannot be established is never "gone": no PID is
      // killed and the context stays retained so a duplicate cannot start.
      const reason = this.spawnResult === "pending" ? "spawn-unconfirmed" : "spawn-outcome-unknown";
      this.log("dshHost.stop.spawn-unconfirmed", { pid, spawnResult: this.spawnResult });
      return {
        stopped: false,
        reason,
        pid,
        killRequested,
        killOk,
        killExitCode,
        wrapperExited: false,
        serviceGone: null,
      };
    }
    if (this.exited === null && !wrapperGoneByProbe) {
      if (!(await claimHeldForStop())) return claimLostResult(false);
      try {
        child?.kill("SIGKILL");
      } catch {
        // best effort
      }
      if (child) await waitForChildSettled(child, 750, () => this.exited !== null);
    }
    const wrapperExited = this.exited !== null || child === null || wrapperGoneByProbe;
    if (!wrapperExited) {
      // The wrapper itself did not exit: no service claim may be made. Keep the
      // handle every identity fact so a retry can act on the same proven identity.
      const reason = killRequested && killOk === false ? "kill-failed" : "still-running";
      this.log("dshHost.stop.still-running", { pid: pid ?? null, killOk, reason });
      return {
        stopped: false,
        reason,
        pid,
        killRequested,
        killOk,
        killExitCode,
        wrapperExited: false,
        serviceGone: null,
      };
    }

    // Wrapper exited. Prove the DSH service is gone: on Windows the wrapper is only
    // cmd.exe/dsh.cmd, so probe the launch authority; on POSIX the spawned child is
    // the service itself.
    let serviceGone: boolean | null;
    if (this.platform !== "win32") {
      serviceGone = true;
    } else {
      const confirmation = await this.confirmServiceGone({
        timeoutMs: serviceConfirmMs,
        assertClaim: options.assertClaim,
      });
      if (confirmation.claimLost) return claimLostResult(true);
      serviceGone = confirmation.gone;
    }
    if (serviceGone === true) {
      if (!(await claimHeldForStop())) return claimLostResult(true);
      this.child = null;
      this.launch = null;
      this.childIdentity = null;
      return {
        stopped: true,
        reason:
          (wrapperAlreadyExited || wrapperGoneByProbe) && !killRequested
            ? "already-exited"
            : "stopped",
        pid,
        killRequested,
        killOk,
        killExitCode,
        wrapperExited: true,
        serviceGone: true,
      };
    }
    // Unknown or still-listening: keep handle, launch authority and identity for a
    // later re-verified stop. This is NOT a cleanup success.
    const reason = serviceGone === false ? "service-still-running" : "service-unconfirmed";
    this.log("dshHost.stop.service-unconfirmed", {
      pid: pid ?? null,
      killOk,
      serviceGone,
    });
    return {
      stopped: false,
      reason,
      pid,
      killRequested,
      killOk,
      killExitCode,
      wrapperExited: true,
      serviceGone,
    };
  }

  /**
   * Prove no DSH service is listening on this instance's launch authority.
   *
   * Returns `{ gone: true }` when nothing listens, `{ gone: false }` when a verified
   * listener still serves, and `{ gone: null }` when the answer is unknown (probe
   * failure, no launch authority, or a listener that cannot be proven to belong to
   * this instance). `claimLost` reports that the caller's fencing predicate failed
   * before a further destructive step, so no later kill was attempted.
   *
   * A listener is only killed when its command line embeds this instance's unique
   * directory: an unverified process is never killed and is never mistaken for our
   * service having exited.
   */
  private async confirmServiceGone(options: {
    timeoutMs: number;
    assertClaim?: () => boolean | Promise<boolean>;
  }): Promise<{ gone: boolean | null; claimLost: boolean }> {
    const claimHeldForService = async (): Promise<boolean> => {
      if (typeof options.assertClaim !== "function") return true;
      try {
        return (await options.assertClaim()) === true;
      } catch {
        return false;
      }
    };
    const port = this.launch?.port ?? null;
    if (port === null || port <= 0) {
      this.log("dshHost.stop.service-unverified", { reason: "no-launch-port" });
      return { gone: null, claimLost: false };
    }
    const deadline = Date.now() + Math.max(0, options.timeoutMs);
    let killedListenerPid: number | null = null;
    let justKilled = false;
    for (;;) {
      if (!(await claimHeldForService())) {
        this.log("dshHost.stop.claim-lost", { port });
        return { gone: null, claimLost: true };
      }
      let listener: ListenerProbeAnswer;
      try {
        listener = await this.probeListener(port);
      } catch {
        listener = PROBE_FAILED;
      }
      if (isProbeFailed(listener)) {
        // A failed probe is UNKNOWN, never proof the service exited.
        this.log("dshHost.stop.service-probe-failed", { port });
        return { gone: null, claimLost: false };
      }
      if (listener === null) return { gone: true, claimLost: false };
      const instanceDirectory = this.instanceDirectory;
      const ours =
        typeof instanceDirectory === "string" &&
        instanceDirectory !== "" &&
        commandLineMentionsPath(listener.commandLine, instanceDirectory);
      if (!ours) {
        // Cannot prove this listener is ours: never kill it, never report success.
        this.log("dshHost.stop.service-listener-unverified", { port, pid: listener.pid });
        return { gone: null, claimLost: false };
      }
      if (killedListenerPid !== listener.pid) {
        if (!(await claimHeldForService())) {
          this.log("dshHost.stop.claim-lost", { port });
          return { gone: null, claimLost: true };
        }
        killedListenerPid = listener.pid;
        justKilled = true;
        this.log("dshHost.stop.service-kill", { pid: listener.pid, port });
        try {
          const kill = normalizeKillResult(await this.killProcess(listener.pid));
          if (!kill.ok) {
            this.log("dshHost.stop.service-kill-failed", {
              pid: listener.pid,
              exitCode: kill.exitCode,
              error: kill.error ?? null,
            });
          }
        } catch (error) {
          this.log("dshHost.stop.service-kill-error", {
            pid: listener.pid,
            error: String(error),
          });
        }
      }
      if (Date.now() >= deadline && !justKilled) {
        this.log("dshHost.stop.service-still-listening", { port, pid: listener.pid });
        return { gone: false, claimLost: false };
      }
      justKilled = false;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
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
      spawnResult: this.spawnResult,
      childClosed: this.childClosed,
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

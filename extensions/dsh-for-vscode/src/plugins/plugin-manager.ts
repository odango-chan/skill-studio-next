/**
 * Native DSH plugin lifecycle for the controlled extension instance (FD-C-01 / C4).
 *
 * The product rule this module enforces: **the extension may only manage plugins
 * inside its own managed instance's isolated DSH_HOME/profile.** The user's own DSH
 * (`~/.dsh`, or whatever `DSH_HOME` the user configured) is never installed into,
 * enabled, disabled or otherwise written — a caller that passes the user's home is
 * refused before any file or command is touched.
 *
 * Everything below reuses the mechanism that was verified end-to-end against the
 * installed DSH 0.4.0-rc.1 on this machine, not a re-implementation of it:
 *
 *  - the launcher is a Windows `.cmd` shim, so a command is spawned through the
 *    shared `buildSpawnArgs` (`instance/launcher.ts`) `cmd.exe /d /s /c` shape;
 *  - `dsh --profile <p> --from-default-profile web --dump-config` creates the
 *    profile from the shipped template without booting a host;
 *  - `dsh plugin --profile <p> add <absolute local path>` adds the dependency and
 *    selects the bundle in the profile manifest; `remove` undoes the dependency;
 *  - enable/disable is native profile selection, i.e. editing
 *    `<DSH_HOME>/profiles/<p>/package.json` `dsh.profile.bundles` (the dependency
 *    stays installed while disabled);
 *  - "loaded" is only ever proven by a real boot document: the served page's
 *    `globalThis["__DSH_BOOT__"]` JSON lists the client entries DSH loaded.
 *
 * This module is deliberately `vscode`-free and dependency-injected so the whole
 * state machine is unit-testable with a fake command runner and a temp directory,
 * while the real-process POC injects the real launcher.
 */

import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { MANAGED_PROFILE_TEMPLATE } from "../instance/contracts.js";
import { buildSpawnArgs } from "../instance/launcher.js";
import type { PluginResourceMode } from "./bundled-plugin-path.js";

/** Reason reported for every operation when the managed home is not isolated. */
export const REFUSAL_REASON = "refusing-to-manage-user-dsh-home";

/** Plugin lifecycle states observable from outside. */
export const PLUGIN_STATE = {
  NOT_INSTALLED: "not-installed",
  INSTALLING: "installing",
  INSTALLED: "installed",
  LOADED: "loaded",
  DISABLED: "disabled",
  FAILED: "failed",
  UNSUPPORTED_OPERATION: "UNSUPPORTED_OPERATION",
  PENDING_POC: "PENDING_POC",
} as const;

export type PluginState = (typeof PLUGIN_STATE)[keyof typeof PLUGIN_STATE];

/** One managed plugin: a real local bundle or an honestly reserved placeholder. */
export interface PluginDefinition {
  id: string;
  packageName: string;
  displayName: string;
  /** absolute path for a local bundle, null when not distributable yet */
  sourcePath: string | null;
  /** loader row id inserted by the bundle patch, when known */
  entryId?: string;
  /** reserved placeholder that must not be installed */
  placeholder?: boolean;
}

/** Complete, serialisable status of one managed plugin. */
export interface PluginStatus {
  id: string;
  packageName: string;
  displayName: string;
  state: PluginState;
  installed: boolean;
  bundleSelected: boolean;
  dependencySpec: string | null;
  loaderRowPresent: boolean | null;
  loadedInBoot: boolean | null;
  lastOperation: string | null;
  error: string | null;
  reason: string | null;
}

/** Captured result of one native DSH command. */
export interface CommandResult {
  code: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
}

/** Options for an injected command runner. */
export interface CommandRunOptions {
  cwd?: string;
  env: NodeJS.ProcessEnv;
  timeoutMs: number;
}

/** The controlled instance profile this manager owns. */
export interface PluginManagerOptions {
  /** the CONTROLLED instance home only */
  dshHome: string;
  /** e.g. "skillstudio" */
  profile: string;
  /** absolute path to dsh.cmd (callers pass findLauncher()?.command) */
  launcherCommand: string;
  /** the user's own DSH_HOME; refuse if equal to (or containing) dshHome */
  userDshHome: string;
  /** defaults to the two SKILL Studio B plugins */
  pluginDefinitions?: PluginDefinition[];
  /**
   * VS Code Extension Mode. Production (the default) must never scan a
   * development checkout for a plugin bundle; the real extension passes its
   * `ExtensionContext.extensionMode` here.
   */
  pluginSourceMode?: PluginResourceMode;
  /** injected in tests */
  runCommand?: (
    file: string,
    args: readonly string[],
    options: CommandRunOptions,
  ) => Promise<CommandResult>;
  now?: () => number;
  log?: (event: string, data?: Record<string, unknown>) => void;
  platform?: NodeJS.Platform;
  /** command timeout, default 180_000 */
  timeoutMs?: number;
}

/** Default command timeout for one native DSH invocation. */
export const DEFAULT_COMMAND_TIMEOUT_MS = 180_000;

/** Default id / package of the real, host-verified B plugin. */
export const DEFAULT_THEME_ID = "dsh-theme";
export const DEFAULT_THEME_PACKAGE = "@skill-studio-next/dsh-theme";
export const DEFAULT_THEME_ENTRY_ID = "skill-studio-theme";
/** Default id / package of the C3 workspace bridge bundle. */
export const DEFAULT_CA_MODE_ID = "ca-mode";
export const DEFAULT_CA_MODE_PACKAGE = "@skill-studio-next/ca-mode";
export const DEFAULT_CA_MODE_ENTRY_ID = "skill-studio-ca-mode";

/** One loader layer row parsed out of `--dump-config`. */
export interface LoaderRow {
  packageName: string;
  entryId: string | null;
}

interface RuntimeFacts {
  loaderRowPresent: boolean | null;
  loadedInBoot: boolean | null;
}

/** A loaded boot document, as parsed from the served HTML. */
interface BootDocument {
  entries: string[];
}

/** Narrow an unknown JSON value to an object record. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Read the dependency spec of one package from a profile manifest. */
function dependencySpecOf(manifest: Record<string, unknown>, packageName: string): string | null {
  const dependencies = manifest.dependencies;
  if (!isRecord(dependencies)) return null;
  const spec = dependencies[packageName];
  return typeof spec === "string" && spec !== "" ? spec : null;
}

/** Read `dsh.profile.bundles` as a string list, ignoring malformed entries. */
function bundlesOf(manifest: Record<string, unknown>): string[] {
  const dsh = manifest.dsh;
  if (!isRecord(dsh)) return [];
  const profile = dsh.profile;
  if (!isRecord(profile)) return [];
  const bundles = profile.bundles;
  if (!Array.isArray(bundles)) return [];
  return bundles.filter((entry): entry is string => typeof entry === "string");
}

/** Return a manifest copy whose `dsh.profile.bundles` is replaced. */
function withBundles(
  manifest: Record<string, unknown>,
  bundles: string[],
): Record<string, unknown> {
  const dsh = isRecord(manifest.dsh) ? manifest.dsh : {};
  const profile = isRecord(dsh.profile) ? dsh.profile : {};
  return { ...manifest, dsh: { ...dsh, profile: { ...profile, bundles } } };
}

/**
 * Return a manifest copy where the bundle is appended (enable) or removed (disable).
 *
 * Appending mirrors the native `dsh plugin add` behaviour (the bundle lands at the
 * end of the list); removing keeps the relative order of the other bundles.
 */
function withBundleSelection(
  manifest: Record<string, unknown>,
  packageName: string,
  selected: boolean,
): Record<string, unknown> {
  const bundles = bundlesOf(manifest).filter((name) => name !== packageName);
  if (selected) bundles.push(packageName);
  return withBundles(manifest, bundles);
}

/** Whether `child` is inside (or equal to) `ancestor`, normalised per platform. */
function isSameOrNested(child: string, ancestor: string, platform: NodeJS.Platform): boolean {
  const separator = platform === "win32" ? "\\" : "/";
  const normalize = (value: string): string => {
    const resolved = path.resolve(value);
    return platform === "win32" ? resolved.toLowerCase() : resolved;
  };
  const nested = normalize(child);
  const parent = normalize(ancestor);
  if (nested === parent) return true;
  const prefix = parent.endsWith(separator) ? parent : `${parent}${separator}`;
  return nested.startsWith(prefix);
}

/** Whether a profile name is one safe path segment under `<DSH_HOME>/profiles`. */
function isSafeProfileName(profile: string): boolean {
  return (
    profile !== "" && profile !== "." && profile !== ".." && /^[A-Za-z0-9._-]+$/u.test(profile)
  );
}

/** Whether a directory's manifest names the expected plugin package. */
function isBundleDirectory(directory: string, packageName: string): boolean {
  try {
    const raw = fs.readFileSync(path.join(directory, "package.json"), "utf8");
    const manifest: unknown = JSON.parse(raw);
    return isRecord(manifest) && manifest.name === packageName;
  } catch {
    return false;
  }
}

/**
 * Resolve the local `dsh-theme` bundle directory.
 *
 * Development mode: `SSN_DSH_THEME_PATH` wins when set (test/POC override),
 * otherwise the repository is discovered by walking up from the current working
 * directory, because the compiled extension can run with an arbitrary cwd inside
 * VS Code. Production mode never scans the environment or an adjacent checkout:
 * only an explicitly supplied installed-extension resources path is valid, so
 * this default resolver returns `null`. Absence is reported as `null` — the caller
 * then reports the bundle source as unavailable instead of pretending it exists.
 */
export function resolveDefaultThemeSourcePath(
  options: { env?: NodeJS.ProcessEnv; cwd?: string; mode?: PluginResourceMode } = {},
): string | null {
  if ((options.mode ?? "production") !== "development") return null;
  const env = options.env ?? process.env;
  const configured = env.SSN_DSH_THEME_PATH;
  if (typeof configured === "string" && configured.trim() !== "") {
    const resolved = path.resolve(configured.trim());
    return isBundleDirectory(resolved, DEFAULT_THEME_PACKAGE) ? resolved : null;
  }
  let directory = path.resolve(options.cwd ?? process.cwd());
  for (;;) {
    const candidate = path.join(directory, "dsh", "plugins", "dsh-theme");
    if (isBundleDirectory(candidate, DEFAULT_THEME_PACKAGE)) return candidate;
    const parent = path.dirname(directory);
    if (parent === directory) return null;
    directory = parent;
  }
}

/**
 * Resolve the local `ca-mode` workspace bridge bundle directory.
 *
 * The same development-only rule as the theme bundle applies: production must
 * pass the installed extension's own resources, never an adjacent checkout.
 */
export function resolveDefaultCaModeSourcePath(
  options: { env?: NodeJS.ProcessEnv; cwd?: string; mode?: PluginResourceMode } = {},
): string | null {
  if ((options.mode ?? "production") !== "development") return null;
  const env = options.env ?? process.env;
  const configured = env.SSN_CA_MODE_PATH;
  if (typeof configured === "string" && configured.trim() !== "") {
    const resolved = path.resolve(configured.trim());
    return isBundleDirectory(resolved, DEFAULT_CA_MODE_PACKAGE) ? resolved : null;
  }
  let directory = path.resolve(options.cwd ?? process.cwd());
  for (;;) {
    const candidate = path.join(directory, "dsh", "plugins", "ca-mode");
    if (isBundleDirectory(candidate, DEFAULT_CA_MODE_PACKAGE)) return candidate;
    const parent = path.dirname(directory);
    if (parent === directory) return null;
    directory = parent;
  }
}

/** The two SKILL Studio B plugin definitions (theme + CA Mode workspace bridge). */
export function defaultPluginDefinitions(
  options: { env?: NodeJS.ProcessEnv; cwd?: string; mode?: PluginResourceMode } = {},
): PluginDefinition[] {
  return [
    {
      id: DEFAULT_THEME_ID,
      packageName: DEFAULT_THEME_PACKAGE,
      displayName: "SKILL Studio Theme",
      sourcePath: resolveDefaultThemeSourcePath({
        env: options.env,
        cwd: options.cwd,
        mode: options.mode,
      }),
      entryId: DEFAULT_THEME_ENTRY_ID,
    },
    {
      id: DEFAULT_CA_MODE_ID,
      packageName: DEFAULT_CA_MODE_PACKAGE,
      displayName: "CA Mode",
      sourcePath: resolveDefaultCaModeSourcePath({
        env: options.env,
        cwd: options.cwd,
        mode: options.mode,
      }),
      entryId: DEFAULT_CA_MODE_ENTRY_ID,
    },
  ];
}

/**
 * Derive a plugin status from a profile manifest, without touching the filesystem.
 *
 * This is the pure half of `status()`: `installed` means the dependency is present,
 * `bundleSelected` means native profile selection includes it, and `loaderRowPresent`
 * / `loadedInBoot` stay `null` because neither can be read from the manifest.
 */
export function pluginStatusFromManifest(
  manifest: unknown,
  definition: PluginDefinition,
): PluginStatus {
  const record = isRecord(manifest) ? manifest : null;
  const dependencySpec = record ? dependencySpecOf(record, definition.packageName) : null;
  const installed = dependencySpec !== null;
  const bundleSelected = record ? bundlesOf(record).includes(definition.packageName) : false;
  const base: PluginStatus = {
    id: definition.id,
    packageName: definition.packageName,
    displayName: definition.displayName,
    state: PLUGIN_STATE.NOT_INSTALLED,
    installed,
    bundleSelected,
    dependencySpec,
    loaderRowPresent: null,
    loadedInBoot: null,
    lastOperation: null,
    error: null,
    reason: null,
  };
  if (definition.placeholder === true) {
    return {
      ...base,
      state: PLUGIN_STATE.PENDING_POC,
      reason: "reserved-placeholder-pending-poc",
    };
  }
  if (record === null) return { ...base, reason: "profile-missing" };
  if (!installed) return base;
  if (!bundleSelected) return { ...base, state: PLUGIN_STATE.DISABLED };
  return { ...base, state: PLUGIN_STATE.INSTALLED };
}

/**
 * Parse the loader rows out of a composed `dsh --dump-config` tree.
 *
 * DSH emits one layer per bundle (`# == <package>`) followed by rows such as
 * `- id: skill-studio-theme` / `name: '@skill-studio-next/dsh-theme'`. Only rows
 * with a package `name` are recorded; the layer comment is not trusted as proof.
 */
export function parseLoaderRows(dumpConfig: string): LoaderRow[] {
  const rows: LoaderRow[] = [];
  let currentId: string | null = null;
  for (const line of String(dumpConfig).split(/\r?\n/u)) {
    const row = /^-\s+id:\s*(.+?)\s*$/u.exec(line);
    if (row) {
      currentId = row[1] ?? null;
      continue;
    }
    const name = /^\s+name:\s*['"]?([^'"\s]+)['"]?\s*$/u.exec(line);
    if (name && currentId !== null) {
      rows.push({ packageName: name[1] ?? "", entryId: currentId });
      currentId = null;
    }
  }
  return rows;
}

/**
 * Decide whether a served page proves one plugin client entry was loaded.
 *
 * Returns `true` / `false` when the page carries a parseable
 * `globalThis["__DSH_BOOT__"]` (or `window.__DSH_BOOT__`) JSON document, and `null`
 * when it does not — never a guess. The entries are DSH's own client bundle list,
 * so an entry id equal to the package name is the host's own evidence that the
 * module was loaded (the same check TH-B-03 was verified against).
 */
export function isBootDocumentEntryLoaded(
  bootDocument: string | null,
  packageName: string,
): boolean | null {
  if (typeof bootDocument !== "string" || bootDocument === "") return null;
  const document = parseBootDocument(bootDocument);
  if (document === null) return null;
  return document.entries.includes(packageName);
}

/** Extract and parse the boot JSON from a served HTML document. */
function parseBootDocument(html: string): BootDocument | null {
  const marker = html.indexOf("__DSH_BOOT__");
  if (marker < 0) return null;
  const equals = html.indexOf("=", marker);
  if (equals < 0) return null;
  const start = html.indexOf("{", equals);
  if (start < 0) return null;
  const json = sliceBalancedJson(html, start);
  if (json === null) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return null;
  }
  if (!isRecord(parsed)) return null;
  const entries = parsed.entries;
  if (!Array.isArray(entries)) return null;
  return {
    entries: entries
      .filter(isRecord)
      .map((entry) => (typeof entry.id === "string" ? entry.id : ""))
      .filter((id) => id !== ""),
  };
}

/** Return the balanced `{...}` substring starting at `start`, skipping JSON strings. */
function sliceBalancedJson(text: string, start: number): string | null {
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let index = start; index < text.length; index += 1) {
    const character = text[index];
    if (inString) {
      if (escaped) escaped = false;
      else if (character === "\\") escaped = true;
      else if (character === '"') inString = false;
      continue;
    }
    if (character === '"') inString = true;
    else if (character === "{") depth += 1;
    else if (character === "}") {
      depth -= 1;
      if (depth === 0) return text.slice(start, index + 1);
    }
  }
  return null;
}

/**
 * Create the native DSH command runner used by the manager by default.
 *
 * The launcher on Windows is a `.cmd` shim, so every command is spawned through the
 * shared `buildSpawnArgs` `cmd.exe /d /s /c` shape (never `execFile`/`shell: true`),
 * with `windowsHide` and a hard timeout. Exported so the real-process POC can wrap
 * the identical runner to record the commands it observed.
 */
export function createDshCommandRunner(
  options: { platform?: NodeJS.Platform } = {},
): (
  file: string,
  args: readonly string[],
  runOptions: CommandRunOptions,
) => Promise<CommandResult> {
  const platform = options.platform ?? process.platform;
  return (file, args, runOptions) =>
    new Promise<CommandResult>((resolve) => {
      const spawnArgs = buildSpawnArgs(
        { command: file, args: [], label: "dsh-plugin-manager" },
        args,
        { platform },
      );
      let stdout = "";
      let stderr = "";
      let settled = false;
      let timedOut = false;
      let timer: NodeJS.Timeout | undefined;
      const finish = (code: number | null): void => {
        if (settled) return;
        settled = true;
        if (timer !== undefined) clearTimeout(timer);
        resolve({ code, stdout, stderr, timedOut });
      };
      let child: ReturnType<typeof spawn>;
      try {
        child = spawn(spawnArgs.file, spawnArgs.args, {
          cwd: runOptions.cwd,
          env: runOptions.env,
          windowsVerbatimArguments: spawnArgs.windowsVerbatimArguments,
          windowsHide: true,
          stdio: ["ignore", "pipe", "pipe"],
        });
      } catch (error) {
        resolve({
          code: null,
          stdout: "",
          stderr: error instanceof Error ? error.message : String(error),
          timedOut: false,
        });
        return;
      }
      timer = setTimeout(
        () => {
          timedOut = true;
          try {
            child.kill();
          } catch {
            // the child may already be gone
          }
          finish(null);
        },
        Math.max(1_000, runOptions.timeoutMs),
      );
      child.stdout?.on("data", (chunk: Buffer | string) => {
        stdout += chunk.toString();
      });
      child.stderr?.on("data", (chunk: Buffer | string) => {
        stderr += chunk.toString();
      });
      child.on("error", (error: Error) => {
        stderr += error.message;
        finish(null);
      });
      child.on("close", (code: number | null) => finish(code));
    });
}

/**
 * Native plugin lifecycle for one managed DSH instance profile.
 *
 * `installed` is a fact read from the profile manifest; `loaded` is only ever a
 * fact read from a booted host's boot document. The two are never conflated:
 * `loadedInBoot` starts `null` and only `verifyLoaded()` / a verified boot may set
 * it.
 */
export class PluginManager {
  private readonly dshHome: string;
  private readonly profile: string;
  private readonly launcherCommand: string;
  private readonly userDshHome: string;
  private readonly definitions: PluginDefinition[];
  private readonly runCommand: (
    file: string,
    args: readonly string[],
    options: CommandRunOptions,
  ) => Promise<CommandResult>;
  private readonly now: () => number;
  private readonly log: (event: string, data?: Record<string, unknown>) => void;
  private readonly platform: NodeJS.Platform;
  private readonly pluginSourceMode: PluginResourceMode;
  private readonly timeoutMs: number;
  private readonly refusalReason: string | null;
  private readonly runtime = new Map<string, RuntimeFacts>();
  private tempCounter = 0;

  constructor(options: PluginManagerOptions) {
    this.dshHome = path.resolve(options.dshHome);
    this.profile = options.profile;
    this.launcherCommand = options.launcherCommand;
    this.userDshHome = path.resolve(options.userDshHome);
    this.pluginSourceMode = options.pluginSourceMode ?? "production";
    this.definitions =
      options.pluginDefinitions !== undefined
        ? options.pluginDefinitions.map((definition) => ({ ...definition }))
        : defaultPluginDefinitions({ mode: this.pluginSourceMode });
    this.platform = options.platform ?? process.platform;
    this.now = options.now ?? (() => Date.now());
    this.log = options.log ?? (() => {});
    this.timeoutMs =
      typeof options.timeoutMs === "number" &&
      Number.isFinite(options.timeoutMs) &&
      options.timeoutMs > 0
        ? options.timeoutMs
        : DEFAULT_COMMAND_TIMEOUT_MS;
    this.runCommand = options.runCommand ?? createDshCommandRunner({ platform: this.platform });
    this.refusalReason = this.computeRefusalReason();
    if (this.refusalReason !== null) {
      // The refusal is not an exception: every operation reports FAILED instead, so
      // a caller can surface the reason in status/diagnostics without a crash, and
      // no operation can touch a file before the reason is checked.
      this.log("pluginManager.refused", { reason: this.refusalReason, profile: this.profile });
    }
  }

  /** `<DSH_HOME>/profiles/<profile>` of the controlled instance. */
  profileDirectory(): string {
    return path.join(this.dshHome, "profiles", this.profile);
  }

  /** The refusal reason, or null when the managed home is isolated. */
  refusal(): string | null {
    return this.refusalReason;
  }

  /** Read-only plugin status: manifest facts plus the last loader/boot evidence. */
  async status(): Promise<PluginStatus[]> {
    if (this.refusalReason !== null) {
      const reason = this.refusalReason;
      return this.definitions.map((definition) => ({
        ...pluginStatusFromManifest(null, definition),
        state: PLUGIN_STATE.FAILED,
        reason,
        error: reason,
      }));
    }
    const manifest = this.readManifest();
    return this.definitions.map((definition) => this.statusFor(definition, manifest));
  }

  /**
   * Bootstrap the managed profile from the shipped `web` template when absent.
   *
   * The bootstrap is `--dump-config`, i.e. a real profile creation without a boot;
   * when the profile already exists this is a pure read and no command runs.
   */
  async ensureProfile(): Promise<{ created: boolean; ok: boolean; error: string | null }> {
    if (this.refusalReason !== null) {
      return { created: false, ok: false, error: this.refusalReason };
    }
    const manifestPath = path.join(this.profileDirectory(), "package.json");
    if (fs.existsSync(manifestPath)) {
      this.log("pluginManager.profile.present", { profile: this.profile });
      return { created: false, ok: true, error: null };
    }
    this.log("pluginManager.profile.bootstrap", {
      profile: this.profile,
      template: MANAGED_PROFILE_TEMPLATE,
    });
    const result = await this.runDsh([
      "--profile",
      this.profile,
      "--from-default-profile",
      MANAGED_PROFILE_TEMPLATE,
      "--dump-config",
    ]);
    const created = result.code === 0 && fs.existsSync(manifestPath);
    if (created) this.applyLoaderRows(result.stdout);
    const error = created ? null : this.failureDetail(result);
    return { created, ok: created, error: created ? null : error };
  }

  /** Install one plugin natively (`dsh plugin add <sourcePath>`). */
  async install(pluginId: string): Promise<PluginStatus> {
    return await this.addOrUpgrade(pluginId, "install");
  }

  /** Upgrade one plugin by re-running the native local `add` (link refresh). */
  async upgrade(pluginId: string): Promise<PluginStatus> {
    return await this.addOrUpgrade(pluginId, "upgrade");
  }

  /** Remove one plugin's dependency and any stale bundle selection. */
  async uninstall(pluginId: string): Promise<PluginStatus> {
    if (this.refusalReason !== null) return this.refusalStatus(pluginId, "uninstall");
    const definition = this.definitionOrNull(pluginId);
    if (definition === null) return this.unsupportedStatus(pluginId, "uninstall");
    if (definition.placeholder === true) {
      return this.pendingPocStatus(definition, "uninstall", "reserved-placeholder-not-installable");
    }
    const profile = await this.ensureProfile();
    if (!profile.ok) {
      return this.failedStatus(
        definition,
        "uninstall",
        profile.error ?? "profile-bootstrap-failed",
      );
    }
    const manifest = this.readManifest();
    if (manifest === null) {
      return this.failedStatus(definition, "uninstall", "profile-manifest-unreadable");
    }
    if (dependencySpecOf(manifest, definition.packageName) === null) {
      // Nothing to uninstall; still clean a stale bundle selection defensively.
      const cleaned = withBundleSelection(manifest, definition.packageName, false);
      if (bundlesOf(manifest).includes(definition.packageName)) {
        this.writeManifest(cleaned);
        this.facts(definition.id).loadedInBoot = null;
        await this.refreshRuntimeFacts();
      }
      return this.statusFor(definition, this.readManifest(), "uninstall");
    }
    this.log("pluginManager.plugin.remove", {
      profile: this.profile,
      pluginId: definition.id,
    });
    const result = await this.runDsh([
      "plugin",
      "--profile",
      this.profile,
      "remove",
      definition.packageName,
    ]);
    if (result.code !== 0) {
      return this.failedStatus(definition, "uninstall", this.failureDetail(result));
    }
    const after = this.readManifest();
    if (after === null) {
      return this.failedStatus(definition, "uninstall", "profile-manifest-unreadable");
    }
    if (dependencySpecOf(after, definition.packageName) !== null) {
      return this.failedStatus(
        definition,
        "uninstall",
        "plugin remove exited 0 but the profile dependency is still present",
      );
    }
    // `dsh plugin remove` normally removes the bundle selection too; never trust
    // that passively — strip a stale entry so the profile stays bootable.
    const cleaned = withBundleSelection(after, definition.packageName, false);
    if (bundlesOf(after).includes(definition.packageName)) this.writeManifest(cleaned);
    this.facts(definition.id).loadedInBoot = null;
    await this.refreshRuntimeFacts();
    return this.statusFor(definition, this.readManifest(), "uninstall");
  }

  /** Enable one installed plugin by adding its bundle to native profile selection. */
  async enable(pluginId: string): Promise<PluginStatus> {
    return await this.toggleSelection(pluginId, true, "enable");
  }

  /** Disable one installed plugin by removing its bundle from profile selection. */
  async disable(pluginId: string): Promise<PluginStatus> {
    return await this.toggleSelection(pluginId, false, "disable");
  }

  /**
   * Verify at most one plugin's runtime load against a boot document.
   *
   * Returns `null` for an unknown id or a reserved placeholder (nothing to verify);
   * otherwise `loadedInBoot` becomes the host's own answer and `LOADED` is only
   * reported when the dependency and the bundle selection still agree.
   */
  async verifyLoaded(pluginId: string, bootDocument: string | null): Promise<PluginStatus | null> {
    if (this.refusalReason !== null) return this.refusalStatus(pluginId, "verify-loaded");
    const definition = this.definitionOrNull(pluginId);
    if (definition === null || definition.placeholder === true) return null;
    const loaded = isBootDocumentEntryLoaded(bootDocument, definition.packageName);
    const current = (await this.status()).find((entry) => entry.id === definition.id);
    if (current === undefined) return null;
    this.facts(definition.id).loadedInBoot = loaded;
    if (loaded === null) {
      return {
        ...current,
        loadedInBoot: null,
        lastOperation: "verify-loaded",
        reason: "boot-document-unparseable",
      };
    }
    const state =
      loaded && current.installed && current.bundleSelected
        ? PLUGIN_STATE.LOADED
        : current.state === PLUGIN_STATE.LOADED
          ? current.bundleSelected
            ? PLUGIN_STATE.INSTALLED
            : PLUGIN_STATE.DISABLED
          : current.state;
    return {
      ...current,
      state,
      loadedInBoot: loaded,
      lastOperation: "verify-loaded",
      error: null,
    };
  }

  /**
   * First-managed-instance policy: bootstrap the profile, install every real B
   * plugin, and report the reserved placeholder honestly.
   *
   * A single plugin failure never aborts the others and never throws; `chatUsable`
   * reflects only whether the managed profile itself could be bootstrapped, because
   * these plugins are additive to the DSH chat surface.
   */
  async ensureDefaultPlugins(options: { reuseLinks?: boolean } = {}): Promise<{
    statuses: PluginStatus[];
    chatUsable: boolean;
    summary: string;
  }> {
    if (this.refusalReason !== null) {
      const reason = this.refusalReason;
      return {
        statuses: this.definitions.map((definition) => ({
          ...pluginStatusFromManifest(null, definition),
          state: PLUGIN_STATE.FAILED,
          reason,
          error: reason,
          lastOperation: "ensure-default-plugins",
        })),
        chatUsable: false,
        summary: `refused: ${reason}`,
      };
    }
    const profile = await this.ensureProfile();
    const statuses: PluginStatus[] = [];
    const byId = new Map<string, PluginStatus>();
    for (const definition of this.definitions) {
      if (definition.placeholder === true) continue;
      let status: PluginStatus;
      try {
        if (!profile.ok) {
          status = this.failedStatus(
            definition,
            "ensure-default-plugins",
            profile.error ?? "profile-bootstrap-failed",
          );
        } else {
          const linked = options.reuseLinks ? this.currentLink(definition) : null;
          status = linked ?? (await this.addOrUpgrade(definition.id, "install", false));
        }
      } catch (error) {
        status = this.failedStatus(
          definition,
          "ensure-default-plugins",
          error instanceof Error ? error.message : String(error),
        );
      }
      byId.set(definition.id, status);
    }

    // Startup only needs the manifest-level install result. A composed
    // loader-tree dump is diagnostic and does not gate Chat; the running page's
    // DSH boot document is the authoritative proof of which client bundles loaded.
    // Avoid spawning extra DSH CLI processes here; explicit install/upgrade paths
    // still refresh runtime facts after their operation.
    for (const definition of this.definitions) {
      const installed = byId.get(definition.id);
      if (installed !== undefined) {
        statuses.push({ ...installed, lastOperation: "ensure-default-plugins" });
        continue;
      }
      if (definition.placeholder === true) {
        statuses.push(
          this.pendingPocStatus(
            definition,
            "ensure-default-plugins",
            "reserved-placeholder-pending-poc",
          ),
        );
        continue;
      }
      const current = (await this.status()).find((entry) => entry.id === definition.id);
      statuses.push(current ?? this.unsupportedStatus(definition.id, "ensure-default-plugins"));
    }
    const failed = statuses.filter((status) => status.state === PLUGIN_STATE.FAILED).length;
    const pending = statuses.filter((status) => status.state === PLUGIN_STATE.PENDING_POC).length;
    const summary = `profile ${profile.ok ? "ready" : "unavailable"}; ${
      statuses.length - failed - pending
    } installed; ${pending} pending-poc; ${failed} failed`;
    return { statuses, chatUsable: profile.ok, summary };
  }

  // Only startup may reuse a native link. Two redundant CLI installs cost
  // 4.8 s on a Windows restart. A new extension path, missing bundle or changed
  // selection must go through DSH again. Explicit install and upgrade always run.
  private currentLink(definition: PluginDefinition): PluginStatus | null {
    const source = definition.sourcePath;
    if (!source || !path.isAbsolute(source)) return null;
    const manifest = this.readManifest();
    if (!manifest || !bundlesOf(manifest).includes(definition.packageName)) return null;
    const spec = dependencySpecOf(manifest, definition.packageName);
    if (!spec?.startsWith("link:") || !spec.slice(5)) return null;
    const target = path.resolve(this.profileDirectory(), spec.slice(5));
    if (target !== path.resolve(source)) return null;
    if (!isBundleDirectory(source, definition.packageName)) return null;
    this.log("pluginManager.plugin.reused", { pluginId: definition.id });
    // Installation is confirmed here. Only the boot document can prove loading.
    return pluginStatusFromManifest(manifest, definition);
  }

  /** Install or upgrade by re-running the native local `add`. */
  private async addOrUpgrade(
    pluginId: string,
    operation: "install" | "upgrade",
    refreshRuntimeFacts = true,
  ): Promise<PluginStatus> {
    if (this.refusalReason !== null) return this.refusalStatus(pluginId, operation);
    const definition = this.definitionOrNull(pluginId);
    if (definition === null) return this.unsupportedStatus(pluginId, operation);
    if (definition.placeholder === true) {
      return this.pendingPocStatus(definition, operation, "reserved-placeholder-not-installable");
    }
    if (definition.sourcePath === null || definition.sourcePath.trim() === "") {
      if (this.pluginSourceMode === "production") {
        // An installed extension with no bundled resources must report the source
        // error. Falling back to an adjacent development checkout (or claiming
        // PENDING_POC success) would hide a broken installation.
        return {
          ...this.statusFor(definition, this.readManifest(), operation),
          state: PLUGIN_STATE.FAILED,
          error: `bundled-plugin-resources-missing: ${definition.id}`,
          reason: "bundled-plugin-resources-missing",
        };
      }
      // Development: a real plugin whose local bundle is not built yet is an
      // honest PENDING_POC, never a fabricated install.
      return this.pendingPocStatus(definition, operation, "source-path-unavailable");
    }
    const sourcePath = path.resolve(definition.sourcePath);
    if (!fs.existsSync(sourcePath)) {
      return this.failedStatus(definition, operation, `source-path-missing: ${definition.id}`);
    }
    const profile = await this.ensureProfile();
    if (!profile.ok) {
      return this.failedStatus(definition, operation, profile.error ?? "profile-bootstrap-failed");
    }
    this.log("pluginManager.plugin.add", {
      profile: this.profile,
      pluginId: definition.id,
      operation,
    });
    const result = await this.runDsh(["plugin", "--profile", this.profile, "add", sourcePath]);
    if (result.code !== 0) {
      return this.failedStatus(definition, operation, this.failureDetail(result));
    }
    const manifest = this.readManifest();
    if (manifest === null) {
      return this.failedStatus(definition, operation, "profile-manifest-unreadable");
    }
    if (dependencySpecOf(manifest, definition.packageName) === null) {
      return this.failedStatus(
        definition,
        operation,
        "plugin add exited 0 but the profile dependency is still missing",
      );
    }
    this.facts(definition.id).loadedInBoot = null;
    if (refreshRuntimeFacts) await this.refreshRuntimeFacts();
    return this.statusFor(definition, this.readManifest(), operation);
  }

  /** Enable/disable through native profile selection; the dependency stays installed. */
  private async toggleSelection(
    pluginId: string,
    selected: boolean,
    operation: "enable" | "disable",
  ): Promise<PluginStatus> {
    if (this.refusalReason !== null) return this.refusalStatus(pluginId, operation);
    const definition = this.definitionOrNull(pluginId);
    if (definition === null) return this.unsupportedStatus(pluginId, operation);
    if (definition.placeholder === true) {
      return this.pendingPocStatus(definition, operation, "reserved-placeholder-not-installable");
    }
    const profile = await this.ensureProfile();
    if (!profile.ok) {
      return this.failedStatus(definition, operation, profile.error ?? "profile-bootstrap-failed");
    }
    const manifest = this.readManifest();
    if (manifest === null) {
      return this.failedStatus(definition, operation, "profile-manifest-unreadable");
    }
    if (dependencySpecOf(manifest, definition.packageName) === null) {
      return {
        ...this.statusFor(definition, manifest, operation),
        reason: "not-installed",
      };
    }
    const alreadySelected = bundlesOf(manifest).includes(definition.packageName);
    if (alreadySelected === selected) {
      return this.statusFor(definition, manifest, operation);
    }
    this.log("pluginManager.plugin.select", {
      profile: this.profile,
      pluginId: definition.id,
      operation,
      selected,
    });
    this.writeManifest(withBundleSelection(manifest, definition.packageName, selected));
    this.facts(definition.id).loadedInBoot = null;
    await this.refreshRuntimeFacts();
    return this.statusFor(definition, this.readManifest(), operation);
  }

  /** Compute one status from a manifest plus the last runtime evidence. */
  private statusFor(
    definition: PluginDefinition,
    manifest: unknown,
    lastOperation: string | null = null,
  ): PluginStatus {
    const base = pluginStatusFromManifest(manifest, definition);
    if (definition.placeholder === true) {
      return { ...base, lastOperation };
    }
    let described = base;
    if (
      this.pluginSourceMode === "production" &&
      base.state === PLUGIN_STATE.NOT_INSTALLED &&
      (definition.sourcePath === null || definition.sourcePath.trim() === "")
    ) {
      described = {
        ...base,
        error: `bundled-plugin-resources-missing: ${definition.id}`,
        reason: "bundled-plugin-resources-missing",
      };
    }
    const facts = this.runtime.get(definition.id);
    const loaderRowPresent = facts?.loaderRowPresent ?? null;
    const loadedInBoot = facts?.loadedInBoot ?? null;
    const state =
      described.state === PLUGIN_STATE.INSTALLED && loadedInBoot === true
        ? PLUGIN_STATE.LOADED
        : described.state;
    return { ...described, state, loaderRowPresent, loadedInBoot, lastOperation };
  }

  /** Build a FAILED status while preserving the manifest facts already observed. */
  private failedStatus(
    definition: PluginDefinition,
    lastOperation: string,
    error: string,
  ): PluginStatus {
    const base = this.statusFor(definition, this.readManifest(), lastOperation);
    return {
      ...base,
      state: PLUGIN_STATE.FAILED,
      error,
      reason: base.reason ?? "operation-failed",
    };
  }

  /** Status for a reserved placeholder: never installed, never pretended. */
  private pendingPocStatus(
    definition: PluginDefinition,
    lastOperation: string,
    reason: string,
  ): PluginStatus {
    return {
      ...pluginStatusFromManifest(this.readManifest(), definition),
      state: PLUGIN_STATE.PENDING_POC,
      lastOperation,
      reason,
    };
  }

  /** Status for an unknown/invalid plugin id: the operation is unsupported. */
  private unsupportedStatus(pluginId: string, lastOperation: string): PluginStatus {
    return {
      id: pluginId,
      packageName: pluginId,
      displayName: pluginId,
      state: PLUGIN_STATE.UNSUPPORTED_OPERATION,
      installed: false,
      bundleSelected: false,
      dependencySpec: null,
      loaderRowPresent: null,
      loadedInBoot: null,
      lastOperation,
      error: null,
      reason: "unknown-plugin-id",
    };
  }

  /** Status for every operation attempted while the managed home is refused. */
  private refusalStatus(pluginId: string, lastOperation: string): PluginStatus {
    const definition = this.definitionOrNull(pluginId);
    const base =
      definition === null
        ? this.unsupportedStatus(pluginId, lastOperation)
        : pluginStatusFromManifest(null, definition);
    return {
      ...base,
      state: PLUGIN_STATE.FAILED,
      lastOperation,
      error: this.refusalReason,
      reason: this.refusalReason,
    };
  }

  /** Resolve one definition by id, or null. */
  private definitionOrNull(pluginId: string): PluginDefinition | null {
    return this.definitions.find((definition) => definition.id === pluginId) ?? null;
  }

  /** Whether the managed home is isolated from the user's own DSH home. */
  private computeRefusalReason(): string | null {
    if (!isSafeProfileName(this.profile)) return "invalid-profile-name";
    if (this.dshHome === "" || this.userDshHome === "") return REFUSAL_REASON;
    // Refuse in both containment directions: either the managed home *is* the
    // user's home / its ancestor, or it lives *inside* the user's DSH home tree.
    // Either way a profile path could resolve into the user's real DSH data.
    if (
      isSameOrNested(this.dshHome, this.userDshHome, this.platform) ||
      isSameOrNested(this.userDshHome, this.dshHome, this.platform)
    ) {
      return REFUSAL_REASON;
    }
    return null;
  }

  /** Read the managed profile manifest, or null when absent/unreadable. */
  private readManifest(): Record<string, unknown> | null {
    let text: string;
    try {
      text = fs.readFileSync(path.join(this.profileDirectory(), "package.json"), "utf8");
    } catch {
      return null;
    }
    try {
      const parsed: unknown = JSON.parse(text);
      return isRecord(parsed) ? parsed : null;
    } catch {
      return null;
    }
  }

  /** Write the profile manifest atomically, preserving 2-space JSON formatting. */
  private writeManifest(manifest: Record<string, unknown>): void {
    const directory = this.profileDirectory();
    fs.mkdirSync(directory, { recursive: true });
    const target = path.join(directory, "package.json");
    this.tempCounter += 1;
    const temporary = path.join(directory, `.package.json.${process.pid}.${this.tempCounter}.tmp`);
    fs.writeFileSync(temporary, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
    try {
      fs.renameSync(temporary, target);
    } catch (error) {
      try {
        fs.rmSync(temporary, { force: true });
      } catch {
        // best effort
      }
      throw error;
    }
  }

  /** Runtime evidence slot for one plugin id. */
  private facts(pluginId: string): RuntimeFacts {
    const existing = this.runtime.get(pluginId);
    if (existing !== undefined) return existing;
    const created: RuntimeFacts = { loaderRowPresent: null, loadedInBoot: null };
    this.runtime.set(pluginId, created);
    return created;
  }

  /** Record the loader rows of a composed tree for every known definition. */
  private applyLoaderRows(dumpConfig: string): void {
    const rows = parseLoaderRows(dumpConfig);
    for (const definition of this.definitions) {
      this.facts(definition.id).loaderRowPresent = rows.some(
        (row) => row.packageName === definition.packageName,
      );
    }
  }

  /** Re-read the composed loader tree so `loaderRowPresent` stays a real fact. */
  private async refreshRuntimeFacts(): Promise<void> {
    const result = await this.runDsh(["--profile", this.profile, "--dump-config"]);
    if (result.code !== 0) {
      for (const definition of this.definitions) {
        this.facts(definition.id).loaderRowPresent = null;
      }
      return;
    }
    this.applyLoaderRows(result.stdout);
  }

  /** Run one native DSH command against the managed home and log only its shape. */
  private async runDsh(args: readonly string[]): Promise<CommandResult> {
    if (this.refusalReason !== null) {
      return {
        code: null,
        stdout: "",
        stderr: REFUSAL_REASON,
        timedOut: false,
      };
    }
    fs.mkdirSync(this.dshHome, { recursive: true });
    const startedAt = this.now();
    const result = await this.runCommand(this.launcherCommand, args, {
      cwd: this.dshHome,
      env: { ...process.env, DSH_HOME: this.dshHome },
      timeoutMs: this.timeoutMs,
    });
    this.log("pluginManager.command", {
      profile: this.profile,
      operation: operationName(args),
      exitCode: result.code,
      timedOut: result.timedOut,
      durationMs: this.now() - startedAt,
    });
    return result;
  }

  /** A human-readable reason for a failed command (never a credential). */
  private failureDetail(result: CommandResult): string {
    const text = [result.stderr, result.stdout]
      .map((value) => value.replace(/\s+/gu, " ").trim())
      .filter((value) => value !== "")
      .join(" | ");
    const head = result.timedOut
      ? "command timed out"
      : `command exited with code ${result.code === null ? "null" : result.code}`;
    return text === "" ? head : `${head}: ${text.slice(0, 600)}`;
  }
}

/** Short operation label for logs (no paths, no arguments). */
function operationName(args: readonly string[]): string {
  if (args.includes("--from-default-profile")) return "profile-bootstrap";
  if (args.includes("--dump-config")) return "dump-config";
  if (args[0] === "plugin") return `plugin-${args[3] ?? "unknown"}`;
  return args[0] ?? "unknown";
}

/**
 * FD-C-01 / C4 installed-extension verification (RV-02).
 *
 * Runs inside a real VS Code Extension Host started by
 * `scripts/dsh-for-vscode/installed-plugin-acceptance.mjs`:
 *  - the C extension is loaded from an isolated `--extensions-dir` where the REAL
 *    `odango-chan.skill-studio-dsh` VSIX was installed with the VS Code CLI;
 *  - `extensionDevelopmentPath` is only the test driver (`tests/fixtures/installed-plugin-driver`),
 *    never the C repository extension;
 *  - the managed DSH is the pinned 0.4.0-rc.1 launcher, in an isolated profile.
 *
 * What this proves end to end:
 *  - the installed C extension ships its own `resources/b-plugins/dsh-theme`
 *    (exact allowlist, no src/test/evidence, no credentials);
 *  - its resolver selects the installed resources and never the development
 *    checkout on the same machine (repo `dsh/plugins/ca-mode` exists, yet resolving
 *    `ca-mode` from the installed extension selects its own shipped resources);
 *  - opening Chat starts the managed DSH, which auto-installs `dsh-theme` through
 *    the native PluginManager; the controlled profile's `link:` dependency points
 *    at the installed extension's own resources, and the served `__DSH_BOOT__`
 *    document lists the theme package -> LOADED;
 *  - uninstall through the native manager removes the dependency and the bundle
 *    selection and keeps Chat connected/usable;
 *  - an explicit reinstall through the native manager links the installed
 *    resources again and a managed DSH restart actually loads the plugin again;
 *  - a final uninstall leaves the controlled profile clean and Chat usable, and
 *    the managed DSH stops cleanly at the end.
 *
 * Evidence: extensions/dsh-for-vscode/evidence/installed-plugins.json (sanitized).
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import * as vscode from "vscode";

const EXTENSION_ID = "odango-chan.skill-studio-dsh";
const PLUGIN_ID = "dsh-theme";
const PLUGIN_PACKAGE = "@skill-studio-next/dsh-theme";
const MANAGED_PROFILE = "skillstudio";
const DRIVER_DIRECTORY_RELATIVE = "tests/fixtures/installed-plugin-driver";
const REQUIRED_FORBIDDEN_SEGMENTS = ["src", "test", "evidence"];

interface PluginStatusLike {
  id: string;
  packageName: string;
  displayName: string;
  state: string;
  installed: boolean;
  bundleSelected: boolean;
  dependencySpec: string | null;
  loaderRowPresent: boolean | null;
  loadedInBoot: boolean | null;
  lastOperation: string | null;
  error: string | null;
  reason: string | null;
}

interface InstanceDiagnosticsLike {
  instanceId: string | null;
  dshHome: string | null;
  pid: number | null;
  state: string | null;
  dshVersion?: string | null;
  dshCompatibility: { ok: boolean };
}

interface ViewDiagnosticsLike {
  connected: boolean;
  upstream: string | null;
  plugins?: PluginStatusLike[];
  instance: InstanceDiagnosticsLike;
}

interface DriverHooks {
  manager: {
    record: { instanceId: string; pid: number; dshHome: string } | null;
    registry: { list: () => Array<{ instanceId: string; pid: number; state: string }> };
    fetchBootDocument: () => Promise<string | null>;
  };
  diagnostics: () => Promise<ViewDiagnosticsLike>;
  plugins: () => Promise<PluginStatusLike[]>;
  installBPlugins: () => Promise<{
    statuses: PluginStatusLike[];
    chatUsable: boolean;
    summary: string;
    restartRequired: boolean;
  }>;
  managePlugin: (
    pluginId: string,
    action: "install" | "upgrade" | "enable" | "disable" | "uninstall",
  ) => Promise<{ status: PluginStatusLike; restartRequired: boolean }>;
  stop: (reason?: string) => Promise<unknown>;
}

interface BundledPluginPathModule {
  resolveBundledPluginPath: (
    extensionPath: string,
    name: string,
    mode?: "development" | "production",
  ) => string | null;
  bundledPluginCandidates: (
    extensionPath: string,
    name: string,
    mode?: "development" | "production",
  ) => string[];
}

interface PluginManagerModule {
  isBootDocumentEntryLoaded: (document: string | null, packageName: string) => boolean | null;
}

interface StepResult {
  name: string;
  status: "PASS" | "FAIL";
  detail?: unknown;
  error?: string;
}

interface EvidenceProvenance {
  command?: string | null;
  recordedAt?: string | null;
  source?: { commit?: string; branch?: string } | null;
  worktree?: unknown;
  artifacts?: unknown;
}

const results: StepResult[] = [];
const facts: Record<string, unknown> = {};

let hooks: DriverHooks;
let extensionPath = "";
let installedExtensionsDir = "";
let installedExtensionDirectory = "";
let installedPluginSource = "";
let repoRoot = "";
let repoExtensionPath = "";
let isolatedRoot = "";
let launcher = "";
let expectedDshVersion = "";
let expectedPluginFiles: string[] = [];
let installedRequire: NodeRequire;
let resolverModule: BundledPluginPathModule;
let installedPluginManager: PluginManagerModule;
let dshVersionObserved: string | null = null;
let stopped = false;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function requiredEnv(name: string): string {
  const value = process.env[name];
  assert.ok(typeof value === "string" && value !== "", `missing test environment: ${name}`);
  return value;
}

function parseEnvJson<T>(name: string, fallback: T): T {
  const raw = process.env[name];
  if (typeof raw !== "string" || raw === "") return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function sanitizeText(value: string): string {
  let text = value;
  // Windows may report the 8.3 short form (`C:\Users\Z00587~1\...`) while DSH
  // records the resolved long form; cover both, plus forward-slash variants.
  const variantsOf = (value: string): string[] => {
    const variants = new Set<string>();
    const add = (input: string): void => {
      if (input === "") return;
      variants.add(input);
      variants.add(input.replaceAll("\\", "/"));
    };
    add(value);
    try {
      add(fs.realpathSync.native(value));
    } catch {
      // path may already be gone; the literal form still covers it
    }
    return [...variants];
  };
  const replacements: Array<[string, string]> = [];
  const tokenize = (paths: string[], token: string): void => {
    for (const pathValue of paths) {
      for (const variant of variantsOf(pathValue)) replacements.push([variant, token]);
    }
  };
  // Longest/most specific paths first: repo, the installed extension, its
  // extensions directory, the isolated run, the temp root, then the user home.
  tokenize([repoRoot], "<repo>");
  tokenize([installedExtensionDirectory], "<installed-extension-dir>");
  tokenize([installedExtensionsDir], "<installed-extensions-dir>");
  tokenize([isolatedRoot], "<temp-run>");
  tokenize([os.tmpdir()], "<temp>");
  tokenize([os.homedir()], "<user-home>");
  for (const [needle, token] of replacements) {
    if (needle !== "") text = text.split(needle).join(token);
  }
  // DSH/pnpm may record the resolved long Windows temp path while the extension
  // host sees the 8.3 short form; collapse the long form explicitly.
  return text
    .replace(
      /[A-Za-z]:[/\\]Users[/\\][^/\\"]+[/\\]AppData[/\\]Local[/\\]Temp[/\\]ssn-installed-plugins-[A-Za-z0-9]+/gu,
      "<temp-run>",
    )
    .replace(/[A-Za-z]:[/\\]Users[/\\][^/\\"]+[/\\]AppData[/\\]Local[/\\]Temp/gu, "<temp>")
    .replace(/[A-Za-z]:\\Users\\[^\\"]+/gu, "<user-home>")
    .replace(/[A-Za-z]:\/Users\/[^/"]+/gu, "<user-home>")
    .replace(/ssn-installed-plugins-[A-Za-z0-9]+/gu, "<temp-run>");
}

function redactDeep(value: unknown): unknown {
  if (typeof value === "string") return sanitizeText(value);
  if (Array.isArray(value)) return value.map((entry) => redactDeep(entry));
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      out[key] = redactDeep(entry);
    }
    return out;
  }
  return value;
}

function canonicalPath(value: string): string {
  try {
    return fs.realpathSync.native(value);
  } catch {
    return path.resolve(value);
  }
}

function samePath(left: string, right: string): boolean {
  const first = canonicalPath(left);
  const second = canonicalPath(right);
  return process.platform === "win32"
    ? first.toLowerCase() === second.toLowerCase()
    : first === second;
}

function isInside(child: string, parent: string): boolean {
  const nested = canonicalPath(child);
  const ancestor = canonicalPath(parent);
  const [nestedNormalized, ancestorNormalized] =
    process.platform === "win32"
      ? [nested.toLowerCase(), ancestor.toLowerCase()]
      : [nested, ancestor];
  if (nestedNormalized === ancestorNormalized) return true;
  const withSeparator = ancestorNormalized.endsWith(path.sep)
    ? ancestorNormalized
    : `${ancestorNormalized}${path.sep}`;
  return nestedNormalized.startsWith(withSeparator);
}

function listFilesRelative(directory: string): string[] {
  const files: string[] = [];
  if (!fs.existsSync(directory)) return files;
  const walk = (current: string, prefix: string): void => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const relative = prefix === "" ? entry.name : `${prefix}/${entry.name}`;
      if (entry.isDirectory()) walk(path.join(current, entry.name), relative);
      else if (entry.isFile()) files.push(relative);
    }
  };
  walk(directory, "");
  return files.sort();
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isAlive(pid: number): boolean {
  if (pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function rawRequest(urlString: string): Promise<{ status: number; body: string }> {
  const url = new URL(urlString);
  return new Promise((resolve, reject) => {
    const request = http.request(
      {
        hostname: url.hostname,
        port: url.port || 80,
        path: `${url.pathname}${url.search}`,
        method: "GET",
        headers: { host: url.host },
      },
      (response) => {
        const chunks: Buffer[] = [];
        response.on("data", (chunk: Buffer) => chunks.push(chunk));
        response.on("end", () =>
          resolve({
            status: response.statusCode ?? 0,
            body: Buffer.concat(chunks).toString("utf8"),
          }),
        );
      },
    );
    request.setTimeout(30_000, () => request.destroy(new Error("request timed out")));
    request.on("error", reject);
    request.end();
  });
}

async function step(name: string, fn: () => Promise<unknown> | unknown): Promise<void> {
  try {
    const detail = await fn();
    results.push({ name, status: "PASS", detail: detail ?? null });
    console.log(`PASS  ${name}`);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    results.push({ name, status: "FAIL", error: message });
    console.error(`FAIL  ${name}: ${message}`);
  }
}

async function waitForDiagnostics(
  predicate: (diagnostics: ViewDiagnosticsLike) => boolean,
  label: string,
  timeoutMs = 90_000,
): Promise<ViewDiagnosticsLike> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const diagnostics = await hooks.diagnostics();
    if (predicate(diagnostics)) return diagnostics;
    if (Date.now() >= deadline) {
      throw new Error(
        `${label}: timed out after ${timeoutMs}ms (connected=${diagnostics.connected})`,
      );
    }
    await delay(500);
  }
}

async function waitForPlugin(
  predicate: (status: PluginStatusLike) => boolean,
  label: string,
  timeoutMs = 90_000,
): Promise<PluginStatusLike> {
  const deadline = Date.now() + timeoutMs;
  let last: PluginStatusLike | undefined;
  for (;;) {
    const statuses = await hooks.plugins();
    last = statuses.find((entry) => entry.id === PLUGIN_ID);
    if (last !== undefined && predicate(last)) return last;
    if (Date.now() >= deadline) {
      throw new Error(
        `${label}: timed out after ${timeoutMs}ms (state=${last?.state ?? "missing"} loadedInBoot=${String(last?.loadedInBoot)})`,
      );
    }
    await delay(500);
  }
}

interface ProfileState {
  profileDirectory: string;
  manifestPath: string;
  dependencySpec: string | null;
  resolvedSourcePath: string | null;
  bundleSelected: boolean;
}

function resolveLocalLink(spec: string, profileDirectory: string): string | null {
  if (!spec.startsWith("link:")) return null;
  const target = spec.slice("link:".length).trim();
  if (target === "") return null;
  return path.isAbsolute(target) ? path.resolve(target) : path.resolve(profileDirectory, target);
}

function readProfileState(): ProfileState {
  const record = hooks.manager.record;
  assert.ok(record, "no managed DSH instance record is present");
  const profileDirectory = path.join(record.dshHome, "profiles", MANAGED_PROFILE);
  const manifestPath = path.join(profileDirectory, "package.json");
  assert.ok(
    fs.existsSync(manifestPath),
    `the controlled profile manifest is missing: ${path.basename(manifestPath)}`,
  );
  const parsed: unknown = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  assert.ok(isRecord(parsed), "the controlled profile manifest is not a JSON object");
  const dependencies = isRecord(parsed.dependencies) ? parsed.dependencies : {};
  const rawSpec = dependencies[PLUGIN_PACKAGE];
  const dependencySpec = typeof rawSpec === "string" && rawSpec !== "" ? rawSpec : null;
  const dshSection = isRecord(parsed.dsh) ? parsed.dsh : {};
  const profileSection = isRecord(dshSection.profile) ? dshSection.profile : {};
  const bundles = Array.isArray(profileSection.bundles)
    ? profileSection.bundles.filter((entry): entry is string => typeof entry === "string")
    : [];
  return {
    profileDirectory,
    manifestPath,
    dependencySpec,
    resolvedSourcePath:
      dependencySpec === null ? null : resolveLocalLink(dependencySpec, profileDirectory),
    bundleSelected: bundles.includes(PLUGIN_PACKAGE),
  };
}

/** Assert the controlled profile links `dsh-theme` to the INSTALLED extension resources. */
function assertInstalledSourceLink(profile: ProfileState, label: string): string {
  assert.ok(
    profile.dependencySpec !== null,
    `${label}: the controlled profile has no ${PLUGIN_PACKAGE} dependency`,
  );
  assert.ok(
    profile.dependencySpec.startsWith("link:"),
    `${label}: the profile dependency is not a local link: ${profile.dependencySpec}`,
  );
  assert.ok(
    profile.resolvedSourcePath !== null,
    `${label}: the local link dependency could not be resolved`,
  );
  const sourcePath = profile.resolvedSourcePath;
  assert.ok(
    samePath(sourcePath, installedPluginSource),
    `${label}: the profile links ${sourcePath} instead of the installed resources ${installedPluginSource}`,
  );
  assert.ok(
    isInside(sourcePath, installedExtensionDirectory),
    `${label}: the linked plugin source is not inside the installed extension directory`,
  );
  assert.ok(
    !isInside(sourcePath, repoRoot),
    `${label}: the linked plugin source points into the development checkout`,
  );
  assert.ok(
    profile.bundleSelected,
    `${label}: the installed theme bundle is not selected in the controlled profile`,
  );
  return sourcePath;
}

function assertProfileHasNoTheme(profile: ProfileState, label: string): void {
  assert.equal(
    profile.dependencySpec,
    null,
    `${label}: the controlled profile still depends on ${PLUGIN_PACKAGE}`,
  );
  assert.equal(
    profile.bundleSelected,
    false,
    `${label}: the controlled profile still selects the theme bundle`,
  );
  assert.equal(
    profile.resolvedSourcePath,
    null,
    `${label}: an uninstalled theme link still resolves in the controlled profile`,
  );
}

function pluginSourceFacts(label: string, sourcePath: string): Record<string, unknown> {
  return {
    label,
    dependencySpec: `link:${sourcePath}`,
    resolvedSourcePath: sourcePath,
    packageName: PLUGIN_PACKAGE,
    insideInstalledExtension: isInside(sourcePath, installedExtensionDirectory),
    outsideRepository: !isInside(sourcePath, repoRoot),
    matchesInstalledResources: samePath(sourcePath, installedPluginSource),
  };
}

async function assertBootLoadsPlugin(
  label: string,
): Promise<{ bootDocumentBytes: number; bootEntriesIncludePlugin: boolean }> {
  const bootDocument = await hooks.manager.fetchBootDocument();
  assert.ok(
    bootDocument !== null && bootDocument !== "",
    `${label}: the managed DSH served no boot document`,
  );
  assert.ok(
    bootDocument.includes("__DSH_BOOT__"),
    `${label}: the served page has no __DSH_BOOT__ payload`,
  );
  const loaded = installedPluginManager.isBootDocumentEntryLoaded(bootDocument, PLUGIN_PACKAGE);
  assert.equal(
    loaded,
    true,
    `${label}: __DSH_BOOT__ entries do not include ${PLUGIN_PACKAGE} (got ${String(loaded)})`,
  );
  return { bootDocumentBytes: bootDocument.length, bootEntriesIncludePlugin: true };
}

async function assertChatUsable(
  label: string,
): Promise<{ httpStatus: number; bootPayload: boolean }> {
  const result = (await vscode.commands.executeCommand("skillStudio.openDshChat")) as {
    baseUrl?: string;
    error?: string;
    view?: ViewDiagnosticsLike;
  };
  assert.equal(result.error, undefined, `${label}: openDshChat failed: ${String(result.error)}`);
  assert.ok(result.baseUrl, `${label}: openDshChat returned no adapter URL`);
  assert.match(
    result.baseUrl,
    /^http:\/\/127\.0\.0\.1:\d+\//u,
    `${label}: the adapter URL is not loopback-only`,
  );
  const entry = await rawRequest(result.baseUrl);
  assert.equal(entry.status, 200, `${label}: adapter entry returned HTTP ${entry.status}`);
  assert.ok(entry.body.includes("__DSH_BOOT__"), `${label}: the adapter does not serve DSH Web UI`);
  const diagnostics = await hooks.diagnostics();
  assert.equal(diagnostics.connected, true, `${label}: the Chat is not connected`);
  return { httpStatus: entry.status, bootPayload: true };
}

export async function run(): Promise<void> {
  const startedAt = Date.now();
  repoRoot = requiredEnv("SSN_REPO_ROOT");
  repoExtensionPath = requiredEnv("SSN_REPO_EXTENSION_PATH");
  installedExtensionsDir = requiredEnv("SSN_INSTALLED_EXTENSIONS_DIR");
  installedExtensionDirectory = requiredEnv("SSN_INSTALLED_EXTENSION_DIR");
  isolatedRoot = requiredEnv("SSN_INSTALLED_ISOLATED");
  launcher = requiredEnv("SSN_DSH_LAUNCHER");
  expectedDshVersion = process.env.SSN_DSH_EXPECTED_VERSION ?? "0.4.0-rc.1";
  expectedPluginFiles = parseEnvJson<string[]>("SSN_INSTALLED_PLUGIN_FILES", []);
  const cVsix = parseEnvJson<Record<string, unknown> | null>("SSN_INSTALLED_VSIX", null);
  const evidenceOutput = requiredEnv("SSN_EVIDENCE_OUTPUT");
  const provenance = parseEnvJson<EvidenceProvenance>("SSN_EVIDENCE_META", {});

  const extension = vscode.extensions.getExtension(EXTENSION_ID);
  if (extension === undefined) {
    throw new Error(
      `installed extension ${EXTENSION_ID} is not discoverable in the Extension Host`,
    );
  }
  const extensionExports = (await extension.activate()) as { __testHooks?: DriverHooks };
  hooks = extensionExports.__testHooks as DriverHooks;
  if (hooks === undefined) {
    throw new Error("the installed extension did not expose its test hooks");
  }
  extensionPath = extension.extensionPath;
  installedPluginSource = path.join(extensionPath, "resources", "b-plugins", "dsh-theme");
  const installedCaModeSource = path.join(extensionPath, "resources", "b-plugins", "ca-mode");
  installedRequire = createRequire(path.join(extensionPath, "package.json"));
  resolverModule = installedRequire(
    path.join(extensionPath, "dist", "src", "plugins", "bundled-plugin-path.js"),
  ) as BundledPluginPathModule;
  installedPluginManager = installedRequire(
    path.join(extensionPath, "dist", "src", "plugins", "plugin-manager.js"),
  ) as PluginManagerModule;

  const configuration = vscode.workspace.getConfiguration("skillStudio.dshChat");
  await configuration.update("autoStartTimeoutMs", 120_000, vscode.ConfigurationTarget.Global);
  await configuration.update("autoStartCommand", launcher, vscode.ConfigurationTarget.Global);

  const repoDevFallback = path.join(repoRoot, "dsh", "plugins", "dsh-theme");
  const repoCaModeFallback = path.join(repoRoot, "dsh", "plugins", "ca-mode");

  let unexpectedFailure: unknown = null;
  let evidenceFailure: Error | null = null;
  let finalFailedCount = 0;
  try {
    await step(
      "INST.01 the installed C VSIX is active with its own complete bundled dsh-theme resources",
      async () => {
        const manifest = extension.packageJSON as Record<string, unknown>;
        assert.equal(extension.id.toLowerCase(), EXTENSION_ID, `extension id is ${extension.id}`);
        assert.equal(manifest.publisher, "odango-chan", "publisher is not odango-chan");
        assert.equal(manifest.name, "skill-studio-dsh", "extension name is not skill-studio-dsh");
        assert.ok(
          typeof manifest.version === "string" && manifest.version !== "",
          "installed manifest has no version",
        );
        assert.ok(
          samePath(extensionPath, installedExtensionDirectory),
          `the active extension is ${extensionPath}, expected the installed ${installedExtensionDirectory}`,
        );
        assert.ok(
          isInside(extensionPath, installedExtensionsDir),
          "the active extension is not inside the isolated --extensions-dir",
        );
        assert.ok(
          !isInside(extensionPath, repoRoot),
          "the active extension path is inside the development checkout",
        );
        assert.ok(
          !samePath(extensionPath, repoExtensionPath),
          "the active extension is the repository extension, not the installed VSIX",
        );

        // The development fallback that the resolver would try from the installed
        // location does not exist; the repo checkout copy does (so the repo run is
        // meaningfully a different source).
        const installedDevFallback = path.resolve(
          extensionPath,
          "..",
          "..",
          "dsh",
          "plugins",
          PLUGIN_ID,
        );
        assert.equal(
          fs.existsSync(installedDevFallback),
          false,
          "a development-checkout plugin exists beside the installed extension profile",
        );
        assert.ok(
          fs.existsSync(path.join(repoDevFallback, "package.json")),
          "the repository development plugin is missing from the checkout",
        );
        assert.ok(
          fs.existsSync(path.join(extensionPath, "dist", "src", "extension.js")),
          "the installed extension has no compiled entry point",
        );
        assert.ok(
          fs.existsSync(
            path.join(extensionPath, "dist", "src", "plugins", "bundled-plugin-path.js"),
          ),
          "the installed extension does not ship the bundled-plugin resolver",
        );

        assert.ok(
          fs.existsSync(path.join(installedPluginSource, "package.json")),
          "the installed extension ships no resources/b-plugins/dsh-theme",
        );
        const installedFiles = listFilesRelative(installedPluginSource);
        assert.ok(expectedPluginFiles.length > 0, "no expected VSIX plugin file list was provided");
        assert.deepEqual(
          installedFiles,
          [...expectedPluginFiles].sort(),
          "the installed plugin file list differs from the VSIX payload list",
        );
        for (const forbidden of REQUIRED_FORBIDDEN_SEGMENTS) {
          assert.ok(
            !installedFiles.some((file) => file.split("/").includes(forbidden)),
            `the installed bundled plugin ships forbidden ${forbidden}/ content`,
          );
        }
        const pluginManifest: unknown = JSON.parse(
          fs.readFileSync(path.join(installedPluginSource, "package.json"), "utf8"),
        );
        assert.ok(isRecord(pluginManifest), "the installed plugin manifest is not a JSON object");
        assert.equal(
          pluginManifest.name,
          PLUGIN_PACKAGE,
          `the installed plugin manifest names ${String(pluginManifest.name)}`,
        );

        facts.installedExtension = {
          id: EXTENSION_ID,
          version: manifest.version,
          installedVia:
            "real C VSIX installed with the VS Code CLI into an isolated --extensions-dir",
          extensionPath,
          extensionsDirectory: installedExtensionsDir,
          installedPluginSourcePath: installedPluginSource,
          installedPluginFiles: installedFiles,
          installedDevFallbackPresent: false,
          repoDevFallbackPresent: true,
          loadedFromInstalledDirectory: isInside(extensionPath, installedExtensionsDir),
          loadedFromDevelopmentCheckout: isInside(extensionPath, repoRoot),
        };
        return {
          extensionPath: extensionPath,
          pluginFiles: installedFiles.length,
          installedDevFallbackPresent: false,
        };
      },
    );

    await step(
      "INST.02 the installed extension's shipped resolver selects its own resources, never the repo",
      async () => {
        const resolved = resolverModule.resolveBundledPluginPath(
          extensionPath,
          PLUGIN_ID,
          "production",
        );
        assert.ok(resolved !== null, "the installed resolver returned null for dsh-theme");
        assert.ok(
          samePath(resolved, installedPluginSource),
          `the installed resolver returned ${resolved}, expected ${installedPluginSource}`,
        );
        assert.ok(
          isInside(resolved, installedExtensionDirectory),
          "the resolved plugin source is not inside the installed extension directory",
        );
        assert.ok(
          !isInside(resolved, repoRoot),
          "the resolved plugin source is inside the development checkout",
        );
        assert.ok(
          !samePath(resolved, repoDevFallback),
          "the installed resolver returned the repository dsh-theme path",
        );

        const candidates = resolverModule.bundledPluginCandidates(
          extensionPath,
          PLUGIN_ID,
          "production",
        );
        assert.equal(
          candidates.length,
          1,
          "production mode must have ONLY its own resources candidate",
        );
        assert.ok(
          samePath(candidates[0] ?? "", installedPluginSource),
          "the first resolver candidate is not the installed resources directory",
        );
        // Development mode is the only mode that may include the checkout
        // fallback candidate; the installed extension's adjacent checkout path
        // still does not exist, proving the production null below is not an
        // accident of a missing package.
        const developmentCandidates = resolverModule.bundledPluginCandidates(
          extensionPath,
          PLUGIN_ID,
          "development",
        );
        assert.equal(
          developmentCandidates.length,
          2,
          "development mode must have resources + dev fallback candidates",
        );
        assert.ok(
          samePath(developmentCandidates[0] ?? "", installedPluginSource),
          "the development resolver's first candidate is not the installed resources directory",
        );
        assert.equal(
          fs.existsSync(path.join(developmentCandidates[1] ?? "", "package.json")),
          false,
          "the installed extension's development fallback unexpectedly exists",
        );

        // The repo's dsh/plugins/ca-mode exists, and the installed extension also
        // ships its own ca-mode resources; production must pick the installed copy,
        // never the checkout.
        assert.ok(
          fs.existsSync(path.join(repoCaModeFallback, "package.json")),
          "the repository ca-mode bundle is missing from the checkout",
        );
        assert.ok(
          fs.existsSync(path.join(installedCaModeSource, "package.json")),
          "the installed extension ships no ca-mode resources",
        );
        const resolvedCaMode = resolverModule.resolveBundledPluginPath(
          extensionPath,
          "ca-mode",
          "production",
        );
        assert.ok(resolvedCaMode !== null, "the installed resolver returned null for ca-mode");
        assert.equal(
          samePath(resolvedCaMode, installedCaModeSource),
          true,
          "the installed resolver did not select its own ca-mode resources",
        );
        assert.equal(
          samePath(resolvedCaMode, repoCaModeFallback),
          false,
          "the installed resolver fell back to the development checkout for ca-mode",
        );
        assert.equal(
          resolverModule.resolveBundledPluginPath(extensionPath, "not-a-real-plugin", "production"),
          null,
          "the installed resolver resolved an unknown plugin",
        );

        // The installed entry point itself must load this shipped resolver module; the
        // profile link proof in INST.03/05 is the behaviour of the exact module above.
        const entrySource = fs.readFileSync(
          path.join(extensionPath, "dist", "src", "extension.js"),
          "utf8",
        );
        assert.ok(
          entrySource.includes("bundled-plugin-path") &&
            entrySource.includes("resolveBundledPluginPath"),
          "the installed extension entry point does not use the shipped bundled-plugin-path resolver",
        );

        facts.resolver = {
          sourcePath: resolved,
          candidates: candidates.map((candidate) => candidate),
          insideInstalledExtension: isInside(resolved, installedExtensionDirectory),
          outsideRepository: !isInside(resolved, repoRoot),
          matchesInstalledResources: samePath(resolved, installedPluginSource),
          entryUsesShippedResolver: true,
          repoCaModePresentInCheckout: true,
          caModeResolvedFromInstalledExtension: samePath(resolvedCaMode, installedCaModeSource),
          unknownPluginResolved: false,
        };
        return { resolved: "<installed-extension-dir>/resources/b-plugins/dsh-theme" };
      },
    );

    await step(
      "INST.03 opening Chat auto-installs dsh-theme from installed resources and DSH loads it",
      async () => {
        const result = (await vscode.commands.executeCommand("skillStudio.openDshChat")) as {
          baseUrl?: string;
          upstream?: string;
          error?: string;
          view?: ViewDiagnosticsLike;
        };
        assert.equal(result.error, undefined, `openDshChat failed: ${String(result.error)}`);
        assert.ok(result.baseUrl, "openDshChat returned no adapter base URL");
        assert.match(
          result.baseUrl,
          /^http:\/\/127\.0\.0\.1:\d+\//u,
          "the adapter URL is not loopback-only",
        );
        const diagnostics = await waitForDiagnostics(
          (value) => value.connected,
          "chat connect after open",
        );
        assert.equal(diagnostics.connected, true, "the Chat did not report a connection");
        assert.ok(diagnostics.instance.instanceId, "no managed instance was recorded");
        assert.ok(diagnostics.instance.dshHome, "no isolated DSH_HOME was recorded");
        assert.equal(
          isAlive(diagnostics.instance.pid ?? 0),
          true,
          "the managed DSH service process is not alive",
        );
        dshVersionObserved = diagnostics.instance.dshVersion ?? null;
        assert.equal(
          dshVersionObserved,
          expectedDshVersion,
          `the managed DSH version is ${String(dshVersionObserved)}, expected ${expectedDshVersion}`,
        );
        assert.equal(
          diagnostics.instance.dshCompatibility.ok,
          true,
          "the managed DSH series is not supported",
        );

        const theme = await waitForPlugin(
          (status) => status.state === "loaded" && status.loadedInBoot === true,
          "dsh-theme loaded after the first managed boot",
        );
        assert.equal(theme.installed, true, "dsh-theme is not installed in the controlled profile");
        assert.equal(
          theme.bundleSelected,
          true,
          "dsh-theme is not selected in the profile bundles",
        );
        assert.equal(theme.state, "loaded", `dsh-theme state is ${theme.state}`);
        assert.equal(theme.loadedInBoot, true, "dsh-theme was not in the boot entries");

        const boot = await assertBootLoadsPlugin("first managed boot");
        const profile = readProfileState();
        const sourcePath = assertInstalledSourceLink(profile, "first managed boot");
        const pluginFacts = pluginSourceFacts("first managed boot", sourcePath);
        facts.plugin = {
          firstBoot: {
            ...pluginFacts,
            instanceRunning: isAlive(diagnostics.instance.pid ?? 0),
            dshVersion: dshVersionObserved,
            state: theme.state,
            installed: theme.installed,
            bundleSelected: theme.bundleSelected,
            loaderRowPresent: theme.loaderRowPresent,
            loadedInBoot: theme.loadedInBoot,
            dependencySpec: profile.dependencySpec,
            ...boot,
          },
        };
        return {
          dshVersion: dshVersionObserved,
          state: theme.state,
          source: "<installed-extension-dir>/resources/b-plugins/dsh-theme",
        };
      },
    );

    await step(
      "INST.04 native uninstall removes dsh-theme from the controlled profile and Chat stays usable",
      async () => {
        const removed = await hooks.managePlugin(PLUGIN_ID, "uninstall");
        assert.equal(
          removed.status.state,
          "not-installed",
          `uninstall reported ${removed.status.state}`,
        );
        assert.equal(removed.status.installed, false, "the dependency survived uninstall");
        assert.equal(
          removed.status.bundleSelected,
          false,
          "the bundle selection survived uninstall",
        );
        assert.equal(
          removed.status.loaderRowPresent,
          false,
          "the loader tree still has the theme row",
        );
        assert.equal(
          removed.status.error,
          null,
          `uninstall reported an error: ${removed.status.error}`,
        );
        assert.equal(
          removed.restartRequired,
          true,
          "uninstalling a loaded plugin must report restartRequired",
        );

        const profile = readProfileState();
        assertProfileHasNoTheme(profile, "after uninstall");
        const statuses = await hooks.plugins();
        const theme = statuses.find((entry) => entry.id === PLUGIN_ID);
        assert.equal(theme?.state, "not-installed", `pluginStatus reported ${theme?.state}`);
        assert.equal(theme?.installed, false, "pluginStatus still reports the theme as installed");

        const chat = await assertChatUsable("after uninstall");

        facts.plugin = {
          ...(isRecord(facts.plugin) ? facts.plugin : {}),
          uninstall: {
            state: removed.status.state,
            installed: removed.status.installed,
            bundleSelected: removed.status.bundleSelected,
            loaderRowPresent: removed.status.loaderRowPresent,
            restartRequired: removed.restartRequired,
            dependencyRemovedFromProfile: profile.dependencySpec === null,
            bundleSelectionRemovedFromProfile: !profile.bundleSelected,
            chatUsable: chat.bootPayload,
          },
        };
        return { state: removed.status.state, chatHttpStatus: chat.httpStatus };
      },
    );

    await step(
      "INST.05 native reinstall links installed resources again and a DSH restart loads the plugin",
      async () => {
        const installed = await hooks.managePlugin(PLUGIN_ID, "install");
        assert.equal(installed.status.installed, true, "the dependency is missing after reinstall");
        assert.equal(installed.status.bundleSelected, true, "reinstall did not select the bundle");
        assert.ok(
          installed.status.state === "installed" || installed.status.state === "loaded",
          `reinstall reported ${installed.status.state}`,
        );
        const profileAfterInstall = readProfileState();
        const sourceAfterInstall = assertInstalledSourceLink(
          profileAfterInstall,
          "after reinstall",
        );
        assert.equal(
          installed.status.dependencySpec,
          profileAfterInstall.dependencySpec,
          "pluginStatus and the profile manifest disagree on the dependency spec",
        );

        // A fresh managed boot proves the reinstalled plugin is really loaded by DSH.
        const previousInstanceId = hooks.manager.record?.instanceId ?? "";
        const restart = (await vscode.commands.executeCommand("skillStudio.restartDsh")) as {
          baseUrl?: string;
          error?: string;
          view?: ViewDiagnosticsLike;
        };
        assert.equal(restart.error, undefined, `restartDsh failed: ${String(restart.error)}`);
        const diagnostics = await waitForDiagnostics(
          (value) => value.connected,
          "chat connect after restart",
        );
        assert.equal(diagnostics.connected, true, "the Chat is not connected after the restart");
        assert.ok(
          diagnostics.instance.instanceId,
          "the restarted managed instance was not recorded",
        );
        assert.notEqual(
          diagnostics.instance.instanceId,
          previousInstanceId,
          "restart did not create a new managed instance",
        );
        assert.equal(
          isAlive(diagnostics.instance.pid ?? 0),
          true,
          "the restarted managed DSH is not alive",
        );
        dshVersionObserved = diagnostics.instance.dshVersion ?? dshVersionObserved;
        assert.equal(
          dshVersionObserved,
          expectedDshVersion,
          `the restarted DSH version is ${String(dshVersionObserved)}, expected ${expectedDshVersion}`,
        );

        const theme = await waitForPlugin(
          (status) => status.state === "loaded" && status.loadedInBoot === true,
          "dsh-theme loaded after the managed DSH restart",
        );
        assert.equal(theme.installed, true, "dsh-theme is not installed after the restart");
        assert.equal(theme.bundleSelected, true, "dsh-theme is not selected after the restart");

        const boot = await assertBootLoadsPlugin("managed boot after reinstall + restart");
        const profileAfterRestart = readProfileState();
        const sourceAfterRestart = assertInstalledSourceLink(
          profileAfterRestart,
          "managed boot after reinstall + restart",
        );

        facts.plugin = {
          ...(isRecord(facts.plugin) ? facts.plugin : {}),
          reinstall: {
            ...pluginSourceFacts("after reinstall", sourceAfterInstall),
            state: installed.status.state,
            installed: installed.status.installed,
            bundleSelected: installed.status.bundleSelected,
            restartRequired: installed.restartRequired,
            dependencySpec: profileAfterInstall.dependencySpec,
          },
          restartBoot: {
            ...pluginSourceFacts("after reinstall + restart", sourceAfterRestart),
            restartCreatedNewInstance: true,
            instanceRunning: isAlive(diagnostics.instance.pid ?? 0),
            dshVersion: dshVersionObserved,
            state: theme.state,
            installed: theme.installed,
            bundleSelected: theme.bundleSelected,
            loadedInBoot: theme.loadedInBoot,
            dependencySpec: profileAfterRestart.dependencySpec,
            ...boot,
          },
        };
        return { state: theme.state, dshVersion: dshVersionObserved };
      },
    );

    await step(
      "INST.06 final native uninstall cleans the controlled profile and Chat still works",
      async () => {
        const removed = await hooks.managePlugin(PLUGIN_ID, "uninstall");
        assert.equal(
          removed.status.state,
          "not-installed",
          `uninstall reported ${removed.status.state}`,
        );
        assert.equal(
          removed.status.installed,
          false,
          "the dependency survived the final uninstall",
        );
        assert.equal(
          removed.status.bundleSelected,
          false,
          "the bundle selection survived the final uninstall",
        );
        assert.equal(
          removed.status.loaderRowPresent,
          false,
          "the loader tree still has the theme row after the final uninstall",
        );

        const profile = readProfileState();
        assertProfileHasNoTheme(profile, "after final uninstall");
        const statuses = await hooks.plugins();
        const theme = statuses.find((entry) => entry.id === PLUGIN_ID);
        assert.equal(theme?.state, "not-installed", `pluginStatus reported ${theme?.state}`);
        assert.equal(theme?.installed, false, "pluginStatus still reports the theme as installed");

        const chat = await assertChatUsable("after final uninstall");
        facts.plugin = {
          ...(isRecord(facts.plugin) ? facts.plugin : {}),
          finalUninstall: {
            state: removed.status.state,
            installed: removed.status.installed,
            bundleSelected: removed.status.bundleSelected,
            loaderRowPresent: removed.status.loaderRowPresent,
            restartRequired: removed.restartRequired,
            dependencyRemovedFromProfile: profile.dependencySpec === null,
            bundleSelectionRemovedFromProfile: !profile.bundleSelected,
            chatUsable: chat.bootPayload,
          },
        };
        return { state: removed.status.state, chatHttpStatus: chat.httpStatus };
      },
    );

    await step("INST.07 the managed DSH stops cleanly and leaves no instance record", async () => {
      const before = await hooks.diagnostics();
      const pid = before.instance.pid ?? 0;
      const stop = (await vscode.commands.executeCommand("skillStudio.stopDsh")) as {
        stopped: boolean;
        view?: ViewDiagnosticsLike;
      };
      assert.equal(stop.stopped, true, "stopDsh did not stop the managed instance");
      const deadline = Date.now() + 20_000;
      while (isAlive(pid) && Date.now() < deadline) await delay(200);
      assert.equal(isAlive(pid), false, "the managed DSH process survived the stop");
      const after = await hooks.diagnostics();
      assert.equal(after.connected, false, "the Chat still reports a connection after the stop");
      assert.equal(
        hooks.manager.registry.list().length,
        0,
        "the instance record survived the stop",
      );
      stopped = true;
      facts.stop = {
        stopped: true,
        processExited: true,
        connectedAfterStop: after.connected,
        registryRecordsAfterStop: hooks.manager.registry.list().length,
      };
      return { stopped: true };
    });
  } catch (error) {
    unexpectedFailure = error;
  } finally {
    if (!stopped) {
      await hooks.stop("installed-acceptance-cleanup").catch(() => undefined);
    }
    const failedCount = results.filter((entry) => entry.status === "FAIL").length;
    finalFailedCount = failedCount;
    const evidence = {
      schema: 1,
      kind: "installed-extension-plugin-acceptance",
      slice: "FD-C-01 / C4 installed-extension plugin resources (RV-02)",
      layer:
        "real installed C VSIX in an isolated VS Code profile + managed DSH 0.4.0-rc.1 + native PluginManager",
      at: new Date().toISOString(),
      command: provenance.command ?? "pnpm run test:extension-installed-plugins",
      recordedAt: provenance.recordedAt ?? null,
      source: provenance.source ?? null,
      worktree: provenance.worktree ?? null,
      artifacts: provenance.artifacts ?? [],
      environment: {
        vscode: vscode.version,
        platform: `${process.platform}-${process.arch}`,
        node: process.version,
        cExtensionLoadedVia:
          "installed C VSIX in the isolated --extensions-dir (extensionDevelopmentPath is the test driver only)",
        extensionDevelopmentPath: DRIVER_DIRECTORY_RELATIVE,
        isolatedProfile: "<temp-run>",
        dshVersion: dshVersionObserved,
        dshExpectedVersion: expectedDshVersion,
        dshSupportedSeries: ">=0.4.0-rc.1",
        launcher: launcher,
        pinnedLauncher: true,
        repoDevFallbackPresent: true,
      },
      cVsix,
      installedExtension: facts.installedExtension ?? null,
      resolver: facts.resolver ?? null,
      plugin: facts.plugin ?? null,
      stop: facts.stop ?? null,
      steps: redactDeep(results),
      summary: {
        total: results.length,
        passed: results.filter((entry) => entry.status === "PASS").length,
        failed: failedCount,
        status: failedCount === 0 ? "PASS" : "FAIL",
        ms: Date.now() - startedAt,
      },
    };
    const redacted = redactDeep(evidence) as typeof evidence;
    fs.mkdirSync(path.dirname(evidenceOutput), { recursive: true });
    const serialized = `${JSON.stringify(redacted, null, 2)}\n`;
    const leaks = [
      repoRoot,
      isolatedRoot,
      installedExtensionDirectory,
      os.homedir(),
      os.tmpdir(),
      repoExtensionPath,
    ].filter(
      (value) =>
        typeof value === "string" && value !== "" && value !== "/" && serialized.includes(value),
    );
    if (leaks.length > 0) {
      console.error("refusing to write evidence containing absolute local paths");
      evidenceFailure = new Error("installed-plugin evidence would leak absolute local paths");
    } else if (/token=|dsh-auth-|set-cookie/iu.test(serialized)) {
      console.error("refusing to write evidence containing a launch token or cookie");
      evidenceFailure = new Error("installed-plugin evidence would leak credential material");
    } else {
      fs.writeFileSync(evidenceOutput, serialized, "utf8");
    }
  }
  if (unexpectedFailure !== null) throw unexpectedFailure;
  if (evidenceFailure !== null) throw evidenceFailure;
  if (finalFailedCount > 0) {
    throw new Error(`${finalFailedCount} installed-extension step(s) failed`);
  }
}

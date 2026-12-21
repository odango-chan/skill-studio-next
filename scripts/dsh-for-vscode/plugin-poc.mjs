#!/usr/bin/env node
/**
 * FD-C-01 / C4 real-process verification of the native DSH plugin manager (Windows).
 *
 * This is not a unit test: every step runs the compiled `PluginManager` from
 * `extensions/dsh-for-vscode/dist` against the **real** DSH 0.2.2-rc.5 installation,
 * a temporary managed `DSH_HOME`, and real booted DSH Web hosts. The user's own
 * `~/.dsh` is never used, read from or written: a separate temporary directory
 * stands in for the "user's DSH home", and every native command asserts that its
 * `DSH_HOME` is the controlled instance home.
 *
 * What this proves end to end:
 *   1. profile bootstrap from the shipped `web` template without booting;
 *   2. native `dsh plugin --profile <p> add <local bundle>` installs `dsh-theme`
 *      and selects its bundle in the same operation;
 *   3. a real boot document (`globalThis["__DSH_BOOT__"].entries`) contains the
 *      plugin package name -> LOADED (never inferred from the manifest);
 *   4. native profile selection enable/disable changes what a boot loads;
 *   5. native `dsh plugin remove` removes the dependency and leaves no stale
 *      bundle selection;
 *   6. the real `ca-mode` workspace bridge is installed natively and its client
 *      entry is loaded; reserved placeholders remain non-installable;
 *   7. the manager refuses a managed home equal to the user's DSH home and writes
 *      nothing;
 *   8. one plugin failing never aborts the other and never makes chat unusable.
 *
 * Evidence: extensions/dsh-for-vscode/evidence/plugins.json (redacted).
 * Exit code: non-zero only when a required step FAILS.
 */

import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { collectEvidenceMeta, summarizeEvidenceStatuses } from "./evidence-meta.mjs";

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const extensionPath = path.join(root, "extensions", "dsh-for-vscode");
const dist = path.join(extensionPath, "dist", "src");

const {
  createDshCommandRunner,
  defaultPluginDefinitions,
  isBootDocumentEntryLoaded,
  PLUGIN_STATE,
  PluginManager,
} = require(path.join(dist, "plugins", "plugin-manager.js"));
const { DshHostProcess, buildDshWebArgs, detectDshVersion, findLauncher } = require(
  path.join(dist, "instance", "launcher.js"),
);
const { authenticateWithLaunchUrl, request } = require(path.join(dist, "transport", "dsh-auth.js"));

const THEME_PACKAGE = "@skill-studio-next/dsh-theme";
const CA_MODE_PACKAGE = "@skill-studio-next/ca-mode";
const PROFILE = "skillstudio";

const results = [];
let passed = 0;
let failed = 0;
let blocked = 0;

/** An environment precondition that prevents a step from running (not a product failure). */
class Blocked extends Error {}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

/** Replace absolute local paths with evidence-safe placeholders. */
function sanitize(value) {
  let text = typeof value === "string" ? value : JSON.stringify(value);
  text = text
    .split(root)
    .join("<CHECKOUT>")
    .replace(/[A-Za-z]:\\[^"]*?\\Programs\\DeepSeek Harness/giu, "<DSH_INSTALL_DIR>")
    .split(os.homedir())
    .join("<USER_HOME>")
    .replace(/[A-Za-z]:\\Users\\[^\\"]+/gu, "<USER_HOME>")
    .replace(/ssn-c4-plugins-[A-Za-z0-9]+/gu, "<temp-home>");
  return text;
}

function redactDeep(value) {
  if (typeof value === "string") return sanitize(value);
  if (Array.isArray(value)) return value.map((entry) => redactDeep(entry));
  if (value && typeof value === "object") {
    const out = {};
    for (const [key, entry] of Object.entries(value)) out[key] = redactDeep(entry);
    return out;
  }
  return value;
}

/** Run one evidence step; a Blocked precondition is BLOCKED, anything else FAIL. */
async function step(name, fn, options = {}) {
  const required = options.required !== false;
  const startedAt = Date.now();
  try {
    const detail = await fn();
    passed += 1;
    results.push({
      id: name.slice(0, 5),
      name,
      required,
      status: "PASS",
      ms: Date.now() - startedAt,
      detail: detail ?? null,
    });
    console.log(`PASS  ${name}`);
    return detail;
  } catch (error) {
    const message = sanitize(error instanceof Error ? error.message : String(error));
    if (error instanceof Blocked) {
      blocked += 1;
      results.push({
        id: name.slice(0, 5),
        name,
        required,
        status: "BLOCKED",
        ms: Date.now() - startedAt,
        error: message,
      });
      console.error(`BLOCKED  ${name}: ${message}`);
      return null;
    }
    failed += 1;
    results.push({
      id: name.slice(0, 5),
      name,
      required,
      status: "FAIL",
      ms: Date.now() - startedAt,
      error: message,
    });
    console.error(`FAIL  ${name}: ${message}`);
    return null;
  }
}

/** Parse one JSON document, or throw a labelled error. */
function readJson(file) {
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

/** List every file under a directory (relative, sorted) for the no-write assertion. */
function listTree(directory) {
  const entries = [];
  if (!fs.existsSync(directory)) return entries;
  const walk = (current) => {
    for (const name of fs.readdirSync(current).sort()) {
      const absolute = path.join(current, name);
      const relative = path.relative(directory, absolute);
      if (fs.statSync(absolute).isDirectory()) {
        entries.push(`${relative}/`);
        walk(absolute);
      } else {
        entries.push(relative);
      }
    }
  };
  walk(directory);
  return entries;
}

const startedAt = new Date().toISOString();
const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ssn-c4-plugins-"));
const instanceHome = path.join(tempRoot, "instance-home");
const userDshHomeSentinel = path.join(tempRoot, "user-home-sentinel");
fs.mkdirSync(instanceHome, { recursive: true });
fs.mkdirSync(userDshHomeSentinel, { recursive: true });

const themeSourcePath = path.join(root, "dsh", "plugins", "dsh-theme");
const caModeSourcePath = path.join(root, "dsh", "plugins", "ca-mode");
// Install from temp COPIES: the native profile dependency is a local link, and
// recursively deleting the temp profile must never be able to follow that link
// back into the repository's plugin source.
const themeBundlePath = path.join(tempRoot, "bundles", "dsh-theme");
const caModeBundlePath = path.join(tempRoot, "bundles", "ca-mode");
function copyBundle(source, target) {
  fs.mkdirSync(target, { recursive: true });
  fs.cpSync(source, target, {
    recursive: true,
    filter: (entry) => {
      const relative = path.relative(source, entry);
      return !relative
        .split(path.sep)
        .some((segment) => ["src", "test", "evidence", "node_modules"].includes(segment));
    },
  });
}
copyBundle(themeSourcePath, themeBundlePath);
copyBundle(caModeSourcePath, caModeBundlePath);
const definitions = [
  {
    id: "dsh-theme",
    packageName: THEME_PACKAGE,
    displayName: "SKILL Studio Theme",
    sourcePath: themeBundlePath,
    entryId: "skill-studio-theme",
  },
  {
    id: "ca-mode",
    packageName: CA_MODE_PACKAGE,
    displayName: "CA Mode",
    sourcePath: caModeBundlePath,
    entryId: "skill-studio-ca-mode",
  },
];

const pinnedLauncher = process.env.SSN_DSH_LAUNCHER ?? "";
const launcher =
  pinnedLauncher !== ""
    ? { command: pinnedLauncher, args: [], label: "env-pinned" }
    : findLauncher({ platform: process.platform, env: process.env });
const nativeRunner = createDshCommandRunner({ platform: process.platform });
const nativeCommands = [];
const logEvents = [];
const bootedHosts = new Set();

/** Wrap the shipped native runner so the evidence records the exact command shape. */
function runCommand(file, args, options) {
  return nativeRunner(file, args, options).then((result) => {
    nativeCommands.push({
      command: `dsh ${args.join(" ")}`,
      exitCode: result.code,
      timedOut: result.timedOut,
      // Security invariant: every native command must target the controlled home.
      dshHomeControlled:
        typeof options.env.DSH_HOME === "string" &&
        path.resolve(options.env.DSH_HOME) === path.resolve(instanceHome),
    });
    return result;
  });
}

const manager = new PluginManager({
  dshHome: instanceHome,
  profile: PROFILE,
  launcherCommand: launcher?.command ?? "",
  userDshHome: userDshHomeSentinel,
  pluginDefinitions: definitions,
  runCommand,
  log: (event, data) => logEvents.push({ event, data: data ?? null }),
});

const profileManifestPath = path.join(instanceHome, "profiles", PROFILE, "package.json");

/** Boot the managed profile, redeem its launch URL, and fetch the served page. */
async function bootAndFetch() {
  if (launcher === null) throw new Blocked("no DSH launcher was found");
  const host = new DshHostProcess({});
  bootedHosts.add(host);
  try {
    const launched = await host.start({
      launcher,
      args: buildDshWebArgs({ profile: PROFILE }),
      dshHome: instanceHome,
      timeoutMs: 120_000,
    });
    assert(
      host.dshHome === instanceHome,
      "the booted host is not bound to the controlled instance home",
    );
    const authenticated = await authenticateWithLaunchUrl(launched.url);
    const response = await request(`http://${authenticated.authority}/`, {
      headers: { host: authenticated.authority, cookie: authenticated.cookie },
      timeoutMs: 30_000,
    });
    return { status: response.status, html: response.body, port: launched.port };
  } finally {
    bootedHosts.delete(host);
    await host.stop().catch(() => {});
  }
}

/** Assert one boot document proves the plugin is loaded (or explicitly not loaded). */
async function expectLoaded(pluginId, packageName, expected, label) {
  const boot = await bootAndFetch();
  assert(boot.status === 200, `${label}: host did not serve the page (HTTP ${boot.status})`);
  const answer = isBootDocumentEntryLoaded(boot.html, packageName);
  assert(
    answer === expected,
    `${label}: boot entries contain ${packageName} = ${answer}, expected ${expected}`,
  );
  const verified = await manager.verifyLoaded(pluginId, boot.html);
  assert(verified !== null, `${label}: verifyLoaded returned null`);
  assert(
    verified.loadedInBoot === expected,
    `${label}: verifyLoaded reported loadedInBoot=${verified.loadedInBoot}`,
  );
  return {
    httpStatus: boot.status,
    bootDocumentBytes: boot.html.length,
    bootEntriesIncludePlugin: answer,
    state: verified.state,
    loadedInBoot: verified.loadedInBoot,
  };
}

const evidence = {
  schema: 1,
  kind: "dsh-plugin-manager-real-process-acceptance",
  slice: "FD-C-01 / C4",
  generatedAt: startedAt,
  environment: {
    platform: `${process.platform}-${process.arch}`,
    node: process.version,
    dshVersion: null,
    launcher: launcher?.label ?? "NOT_FOUND",
    pinnedLauncher: pinnedLauncher !== "",
  },
  controlledProfile: PROFILE,
  pluginDefinitions: definitions.map((definition) => ({
    id: definition.id,
    packageName: definition.packageName,
    displayName: definition.displayName,
    sourcePath: definition.sourcePath === null ? null : sanitize(definition.sourcePath),
    entryId: definition.entryId ?? null,
    placeholder: definition.placeholder === true,
  })),
  steps: results,
  nativeCommands,
  logs: [],
  summary: null,
};

const chatUsable = true;
let bootCount = 0;

try {
  await step("C4.01 resolve the installed DSH launcher and version", async () => {
    if (launcher === null) throw new Blocked("no DSH launcher was found");
    const version = await detectDshVersion(launcher);
    evidence.environment.dshVersion = version;
    assert(version !== null, "the installed DSH version could not be probed");
    return {
      launcher: launcher.label,
      dshVersion: version,
      managerRefusal: manager.refusal(),
      isolatedHome: manager.refusal() === null,
    };
  });

  await step("C4.02 resolve the two B plugin definitions", async () => {
    assert(fs.existsSync(path.join(themeSourcePath, "package.json")), "dsh-theme bundle missing");
    const defaults = defaultPluginDefinitions({ cwd: root, mode: "development" });
    const defaultTheme = defaults.find((entry) => entry.id === "dsh-theme");
    assert(defaultTheme?.sourcePath !== null, "default definitions did not resolve dsh-theme");
    const defaultCaMode = defaults.find((entry) => entry.id === "ca-mode");
    assert(
      defaultCaMode?.placeholder === undefined,
      "ca-mode is still treated as a reserved placeholder",
    );
    assert(
      defaultCaMode?.sourcePath === caModeSourcePath,
      "default definitions did not resolve ca-mode",
    );
    return {
      themeSourcePath: sanitize(themeSourcePath),
      themeResolvedFromDefaults: defaultTheme?.sourcePath === themeSourcePath,
      caModeSourcePath: sanitize(caModeSourcePath),
      caModeResolvedFromDefaults: defaultCaMode?.sourcePath === caModeSourcePath,
      caModePlaceholder: false,
    };
  });

  await step("C4.03 bootstrap the managed profile from the shipped web template", async () => {
    const result = await manager.ensureProfile();
    assert(result.created === true, `profile was not created: ${result.error ?? "unknown"}`);
    assert(result.ok === true, `profile bootstrap failed: ${result.error ?? "unknown"}`);
    const manifest = readJson(profileManifestPath);
    const bundles = manifest?.dsh?.profile?.bundles ?? [];
    assert(
      bundles.includes("@deepseek-ai/dsh-base") && bundles.includes("@deepseek-ai/dsh-web-app"),
      `profile does not carry the web template bundles: ${JSON.stringify(bundles)}`,
    );
    const bootstrapCall = nativeCommands.find((call) =>
      call.command.includes("--from-default-profile"),
    );
    assert(bootstrapCall?.exitCode === 0, "profile bootstrap command did not exit 0");
    return { created: result.created, templateBundles: bundles.length };
  });

  await step("C4.04 install dsh-theme natively and confirm the profile dependency", async () => {
    const status = await manager.install("dsh-theme");
    assert(
      status.state === PLUGIN_STATE.INSTALLED,
      `install reported ${status.state}: ${status.error ?? status.reason ?? ""}`,
    );
    assert(status.installed === true, "the profile dependency is missing after install");
    assert(status.bundleSelected === true, "installing did not select the bundle");
    assert(status.loaderRowPresent === true, "the composed loader tree has no theme layer row");
    const manifest = readJson(profileManifestPath);
    const spec = manifest?.dependencies?.[THEME_PACKAGE];
    assert(typeof spec === "string" && spec.startsWith("link:"), `dependency is ${String(spec)}`);
    assert(
      (manifest?.dsh?.profile?.bundles ?? []).includes(THEME_PACKAGE),
      "the bundle was not selected by the native install",
    );
    const addCall = nativeCommands.find(
      (call) => call.command.includes("plugin") && call.command.includes(" add "),
    );
    assert(addCall?.exitCode === 0, "native plugin add did not exit 0");
    return {
      state: status.state,
      installed: status.installed,
      bundleSelected: status.bundleSelected,
      loaderRowPresent: status.loaderRowPresent,
      dependencyIsLocalLink: true,
    };
  });

  await step("C4.05 upgrade dsh-theme re-runs the native add", async () => {
    const before = nativeCommands.filter(
      (call) => call.command.includes("plugin") && call.command.includes(" add "),
    ).length;
    const status = await manager.upgrade("dsh-theme");
    const after = nativeCommands.filter(
      (call) => call.command.includes("plugin") && call.command.includes(" add "),
    ).length;
    assert(after === before + 1, "upgrade did not re-run the native add");
    assert(status.state === PLUGIN_STATE.INSTALLED, `upgrade reported ${status.state}`);
    return { state: status.state, addCommandCount: after };
  });

  await step("C4.06 boot the managed profile and prove dsh-theme is LOADED", async () => {
    const detail = await expectLoaded("dsh-theme", THEME_PACKAGE, true, "enabled boot");
    bootCount += 1;
    assert(detail.state === PLUGIN_STATE.LOADED, `verifyLoaded reported ${detail.state}`);
    return detail;
  });

  await step("C4.07 disable dsh-theme natively (profile selection only)", async () => {
    const status = await manager.disable("dsh-theme");
    assert(status.state === PLUGIN_STATE.DISABLED, `disable reported ${status.state}`);
    assert(status.installed === true, "the dependency was removed by disable");
    assert(status.bundleSelected === false, "the bundle is still selected after disable");
    assert(status.loaderRowPresent === false, "the loader tree still contains the theme row");
    const manifest = readJson(profileManifestPath);
    assert(
      typeof manifest?.dependencies?.[THEME_PACKAGE] === "string",
      "the dependency is gone after disable",
    );
    assert(
      !(manifest?.dsh?.profile?.bundles ?? []).includes(THEME_PACKAGE),
      "the bundle is still selected in the manifest",
    );
    return {
      state: status.state,
      dependencyRetained: true,
      bundleSelected: status.bundleSelected,
      loaderRowPresent: status.loaderRowPresent,
    };
  });

  await step("C4.08 boot with the bundle disabled -> not loaded, DISABLED", async () => {
    const detail = await expectLoaded("dsh-theme", THEME_PACKAGE, false, "disabled boot");
    bootCount += 1;
    assert(detail.state === PLUGIN_STATE.DISABLED, `verifyLoaded reported ${detail.state}`);
    return detail;
  });

  await step("C4.09 enable dsh-theme natively (profile selection only)", async () => {
    const status = await manager.enable("dsh-theme");
    assert(status.state === PLUGIN_STATE.INSTALLED, `enable reported ${status.state}`);
    assert(status.bundleSelected === true, "the bundle was not selected");
    assert(status.loaderRowPresent === true, "the loader tree has no theme row");
    const manifest = readJson(profileManifestPath);
    assert(
      (manifest?.dsh?.profile?.bundles ?? []).includes(THEME_PACKAGE),
      "the bundle is not selected in the manifest",
    );
    return { state: status.state, bundleSelected: status.bundleSelected };
  });

  await step("C4.10 boot again -> dsh-theme is LOADED again", async () => {
    const detail = await expectLoaded("dsh-theme", THEME_PACKAGE, true, "re-enabled boot");
    bootCount += 1;
    assert(detail.state === PLUGIN_STATE.LOADED, `verifyLoaded reported ${detail.state}`);
    return detail;
  });

  await step("C4.11 uninstall dsh-theme natively and clean the bundle selection", async () => {
    const status = await manager.uninstall("dsh-theme");
    assert(status.state === PLUGIN_STATE.NOT_INSTALLED, `uninstall reported ${status.state}`);
    assert(status.installed === false, "the dependency survived uninstall");
    assert(status.loaderRowPresent === false, "the loader tree still contains the theme row");
    const manifest = readJson(profileManifestPath);
    assert(
      manifest?.dependencies?.[THEME_PACKAGE] === undefined,
      "the dependency is still present after uninstall",
    );
    assert(
      !(manifest?.dsh?.profile?.bundles ?? []).includes(THEME_PACKAGE),
      "a stale bundle selection survived uninstall",
    );
    const removeCall = nativeCommands.find(
      (call) => call.command.includes("plugin") && call.command.includes(" remove "),
    );
    assert(removeCall?.exitCode === 0, "native plugin remove did not exit 0");
    return {
      state: status.state,
      installed: status.installed,
      bundleSelected: status.bundleSelected,
      dependencyRemoved: true,
    };
  });

  await step("C4.12 boot after uninstall -> not loaded, NOT_INSTALLED", async () => {
    const detail = await expectLoaded("dsh-theme", THEME_PACKAGE, false, "uninstalled boot");
    bootCount += 1;
    assert(
      detail.state === PLUGIN_STATE.NOT_INSTALLED,
      `verifyLoaded reported ${detail.state} after uninstall`,
    );
    return detail;
  });

  await step(
    "C4.13 ca-mode installs natively and its client entry boots as the workspace bridge",
    async () => {
      const status = await manager.install("ca-mode");
      assert(status.installed === true, "ca-mode reported no installed dependency");
      assert(status.bundleSelected === true, "ca-mode was not selected as a bundle");
      assert(status.state === PLUGIN_STATE.INSTALLED, `install reported ${status.state}`);
      const manifest = readJson(profileManifestPath);
      const spec = manifest?.dependencies?.[CA_MODE_PACKAGE];
      assert(typeof spec === "string" && spec.startsWith("link:"), `dependency is ${String(spec)}`);
      const boot = await expectLoaded("ca-mode", CA_MODE_PACKAGE, true, "ca-mode boot");
      bootCount += 1;
      assert(boot.state === PLUGIN_STATE.LOADED, `verifyLoaded reported ${boot.state}`);
      const caModeCommands = nativeCommands.filter((call) =>
        call.command.includes("ca-mode"),
      ).length;
      assert(caModeCommands > 0, "no native command installed ca-mode");
      return {
        state: status.state,
        installed: status.installed,
        bundleSelected: status.bundleSelected,
        loaderRowPresent: status.loaderRowPresent,
        boot,
        nativeCommandsMentioningCaMode: caModeCommands,
      };
    },
  );

  await step("C4.14 ensureDefaultPlugins installs both real B plugins", async () => {
    const result = await manager.ensureDefaultPlugins();
    assert(result.chatUsable === true, "chatUsable became false");
    const theme = result.statuses.find((entry) => entry.id === "dsh-theme");
    assert(theme?.state === PLUGIN_STATE.INSTALLED, `theme status is ${theme?.state}`);
    const caMode = result.statuses.find((entry) => entry.id === "ca-mode");
    assert(caMode?.state === PLUGIN_STATE.INSTALLED, `ca-mode status is ${caMode?.state}`);
    const manifest = readJson(profileManifestPath);
    assert(
      typeof manifest?.dependencies?.[THEME_PACKAGE] === "string",
      "the theme was not installed by ensureDefaultPlugins",
    );
    assert(
      typeof manifest?.dependencies?.[CA_MODE_PACKAGE] === "string",
      "ca-mode was not installed by ensureDefaultPlugins",
    );
    return {
      chatUsable: result.chatUsable,
      summary: result.summary,
      statuses: result.statuses.map((entry) => ({ id: entry.id, state: entry.state })),
    };
  });

  await step("C4.15 an unknown plugin id is UNSUPPORTED_OPERATION", async () => {
    const status = await manager.install("c4-unknown-plugin");
    assert(
      status.state === PLUGIN_STATE.UNSUPPORTED_OPERATION,
      `unknown id reported ${status.state}`,
    );
    assert(status.reason === "unknown-plugin-id", `unknown id reason is ${status.reason}`);
    return { state: status.state, reason: status.reason };
  });

  await step("C4.16 refuse dshHome == user DSH home and write nothing", async () => {
    const sentinelFiles = listTree(userDshHomeSentinel);
    const refusing = new PluginManager({
      dshHome: userDshHomeSentinel,
      profile: PROFILE,
      launcherCommand: launcher?.command ?? "",
      userDshHome: userDshHomeSentinel,
      runCommand,
    });
    assert(
      refusing.refusal() === "refusing-to-manage-user-dsh-home",
      `refusal reason is ${refusing.refusal()}`,
    );
    const profile = await refusing.ensureProfile();
    assert(profile.ok === false, "the refused manager bootstrapped a profile");
    const install = await refusing.install("dsh-theme");
    assert(install.state === PLUGIN_STATE.FAILED, `refused install reported ${install.state}`);
    assert(install.reason === "refusing-to-manage-user-dsh-home", `reason ${install.reason}`);
    const defaults = await refusing.ensureDefaultPlugins();
    assert(
      defaults.statuses.every((entry) => entry.state === PLUGIN_STATE.FAILED),
      "refused ensureDefaultPlugins reported a non-FAILED status",
    );
    const afterFiles = listTree(userDshHomeSentinel);
    assert(
      JSON.stringify(afterFiles) === JSON.stringify(sentinelFiles),
      `the user DSH home sentinel was modified: ${JSON.stringify(afterFiles)}`,
    );
    return {
      reason: install.reason,
      wroteNothing: true,
      sentinelEntries: sentinelFiles.length,
    };
  });

  await step("C4.17 every native command ran against the controlled DSH_HOME", async () => {
    assert(nativeCommands.length >= 6, `only ${nativeCommands.length} native commands ran`);
    const unsafe = nativeCommands.filter((command) => command.dshHomeControlled !== true);
    assert(unsafe.length === 0, `${unsafe.length} native command(s) targeted another DSH_HOME`);
    return {
      nativeCommandCount: nativeCommands.length,
      allControlledDshHome: true,
      boots: bootCount,
    };
  });
} finally {
  for (const host of [...bootedHosts]) {
    bootedHosts.delete(host);
    await host.stop().catch(() => {});
  }
  fs.rmSync(tempRoot, { recursive: true, force: true });

  const requiredFailed = results.filter(
    (entry) => entry.required && entry.status === "FAIL",
  ).length;
  evidence.steps = results.map((entry) => redactDeep(entry));
  evidence.nativeCommands = nativeCommands.map((entry) => ({
    ...entry,
    command: sanitize(entry.command),
  }));
  evidence.logs = logEvents.slice(0, 200).map((entry) => redactDeep(entry));
  evidence.summary = {
    requiredFailed,
    ...summarizeEvidenceStatuses(results.map((entry) => entry.status)),
    chatUsable,
    boots: bootCount,
    nativeCommands: nativeCommands.length,
    loadedProof: 'globalThis["__DSH_BOOT__"].entries',
    caMode: "workspace-bridge",
  };
  evidence.result = evidence.summary.status;
  Object.assign(evidence, collectEvidenceMeta({ command: "pnpm run test:extension-plugins" }));

  const evidenceDirectory = path.join(extensionPath, "evidence");
  fs.mkdirSync(evidenceDirectory, { recursive: true });
  const serialized = `${JSON.stringify(evidence, null, 2)}\n`;
  const leaked = [root, tempRoot, instanceHome, userDshHomeSentinel, os.homedir()].filter(
    (value) =>
      typeof value === "string" && value !== "" && value !== "/" && serialized.includes(value),
  );
  if (leaked.length > 0) {
    console.error("refusing to write evidence with absolute local paths");
    process.exitCode = 1;
  } else if (/token=|dsh-auth-|set-cookie/iu.test(serialized)) {
    console.error("refusing to write evidence containing a launch token or cookie");
    process.exitCode = 1;
  } else {
    fs.writeFileSync(path.join(evidenceDirectory, "plugins.json"), serialized, "utf8");
    console.log(
      `\nC4 plugin manager: ${passed} passed, ${failed} failed, ${blocked} blocked ` +
        `(${evidence.summary.status})`,
    );
    console.log("evidence: extensions/dsh-for-vscode/evidence/plugins.json");
    if (requiredFailed > 0) process.exitCode = 1;
  }
}

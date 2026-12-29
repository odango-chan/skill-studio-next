import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { CommandResult, PluginDefinition } from "../../src/plugins/plugin-manager.js";
import {
  DEFAULT_CA_MODE_ID,
  DEFAULT_THEME_ID,
  DEFAULT_THEME_PACKAGE,
  defaultPluginDefinitions,
  isBootDocumentEntryLoaded,
  PLUGIN_STATE,
  PluginManager,
  parseLoaderRows,
  pluginStatusFromManifest,
} from "../../src/plugins/plugin-manager.js";

const THEME_BUNDLE = "@skill-studio-next/dsh-theme";
const CA_MODE_BUNDLE = "@skill-studio-next/ca-mode";

interface FakeCall {
  file: string;
  args: readonly string[];
  cwd: string | undefined;
  env: NodeJS.ProcessEnv;
}

/**
 * A fake native DSH CLI backed by the real temp profile manifest.
 *
 * It emulates only the four documented operations (`--from-default-profile`,
 * `--dump-config`, `plugin add`, `plugin remove`) against ordinary JSON files, so
 * the manager is exercised with no DSH installation and no child process.
 */
function fakeDsh(home: string, profile = "skillstudio") {
  const profileDir = path.join(home, "profiles", profile);
  const manifestPath = path.join(profileDir, "package.json");
  const state = {
    calls: [] as FakeCall[],
    failAdd: null as string | null,
    failRemove: null as string | null,
    failBootstrap: null as string | null,
    failDump: null as string | null,
    // Simulate a native remove that leaves a stale bundle selection behind.
    staleBundleOnRemove: false,
  };

  const read = (): Record<string, unknown> | null => {
    try {
      const parsed: unknown = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
      return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : null;
    } catch {
      return null;
    }
  };
  const write = (manifest: Record<string, unknown>): void => {
    fs.mkdirSync(profileDir, { recursive: true });
    fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
  };
  const result = (code: number, stdout = "", stderr = ""): CommandResult => ({
    code,
    stdout,
    stderr,
    timedOut: false,
  });
  const bundlesOf = (manifest: Record<string, unknown> | null): string[] => {
    const dsh = manifest && typeof manifest.dsh === "object" ? manifest.dsh : null;
    const profileValue =
      dsh && typeof (dsh as Record<string, unknown>).profile === "object"
        ? (dsh as Record<string, unknown>).profile
        : null;
    const bundles =
      profileValue && Array.isArray((profileValue as Record<string, unknown>).bundles)
        ? ((profileValue as Record<string, unknown>).bundles as unknown[])
        : [];
    return bundles.filter((entry): entry is string => typeof entry === "string");
  };
  const withBundles = (manifest: Record<string, unknown>, bundles: string[]) => {
    const dsh = typeof manifest.dsh === "object" && manifest.dsh !== null ? manifest.dsh : {};
    const profileValue =
      typeof (dsh as Record<string, unknown>).profile === "object" &&
      (dsh as Record<string, unknown>).profile !== null
        ? ((dsh as Record<string, unknown>).profile as Record<string, unknown>)
        : {};
    return {
      ...manifest,
      dsh: { ...(dsh as Record<string, unknown>), profile: { ...profileValue, bundles } },
    };
  };
  const packageNameOf = (bundleDirectory: string): string => {
    try {
      const manifest: unknown = JSON.parse(
        fs.readFileSync(path.join(bundleDirectory, "package.json"), "utf8"),
      );
      if (
        typeof manifest === "object" &&
        manifest !== null &&
        typeof (manifest as Record<string, unknown>).name === "string"
      ) {
        return (manifest as Record<string, unknown>).name as string;
      }
    } catch {
      // fall through to the known bundle name
    }
    return THEME_BUNDLE;
  };
  const composeDump = (manifest: Record<string, unknown> | null): string => {
    const lines: string[] = [];
    for (const bundle of bundlesOf(manifest)) {
      lines.push(`# == ${bundle}`);
      if (bundle === THEME_BUNDLE) {
        lines.push("- id: skill-studio-theme");
        lines.push(`  name: '${THEME_BUNDLE}'`);
      } else {
        lines.push("- id: composed");
        lines.push(`  name: '@deepseek-ai/dsh-llm'`);
      }
    }
    return lines.join("\n");
  };

  const runCommand = async (
    file: string,
    args: readonly string[],
    options: { cwd?: string; env: NodeJS.ProcessEnv; timeoutMs: number },
  ): Promise<CommandResult> => {
    state.calls.push({ file, args: [...args], cwd: options.cwd, env: options.env });
    if (args.includes("--from-default-profile")) {
      if (state.failBootstrap !== null) return result(1, "", state.failBootstrap);
      write({
        name: `dsh-profile-${profile}`,
        private: true,
        dependencies: {},
        dsh: {
          profile: {
            bundles: ["@deepseek-ai/dsh-base", "@deepseek-ai/dsh-web-app"],
          },
        },
      });
      return result(0, composeDump(read()));
    }
    if (args.includes("--dump-config")) {
      if (state.failDump !== null) return result(1, "", state.failDump);
      return result(0, composeDump(read()));
    }
    if (args[0] === "plugin" && args[3] === "add") {
      if (state.failAdd !== null) return result(1, "installer stdout", state.failAdd);
      const manifest = read() ?? {};
      const sourcePath = args[4] ?? "";
      const packageName = packageNameOf(sourcePath);
      const dependencies =
        typeof manifest.dependencies === "object" && manifest.dependencies !== null
          ? (manifest.dependencies as Record<string, string>)
          : {};
      const next = {
        ...manifest,
        dependencies: { ...dependencies, [packageName]: `link:${sourcePath}` },
      };
      const bundles = bundlesOf(next).filter((entry) => entry !== packageName);
      bundles.push(packageName);
      write(withBundles(next, bundles));
      return result(0, "Done");
    }
    if (args[0] === "plugin" && args[3] === "remove") {
      if (state.failRemove !== null) return result(1, "", state.failRemove);
      const manifest = read() ?? {};
      const packageName = args[4] ?? "";
      const dependencies =
        typeof manifest.dependencies === "object" && manifest.dependencies !== null
          ? { ...(manifest.dependencies as Record<string, string>) }
          : {};
      delete dependencies[packageName];
      const next = { ...manifest, dependencies };
      const bundles = state.staleBundleOnRemove
        ? bundlesOf(next)
        : bundlesOf(next).filter((entry) => entry !== packageName);
      write(withBundles(next, bundles));
      return result(0, "Done");
    }
    return result(0, "");
  };

  return { state, runCommand, read, write, profileDir, manifestPath };
}

const roots: string[] = [];

function tempRoot(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ssn-plugin-manager-"));
  roots.push(root);
  return root;
}

interface ManagerFixture {
  manager: PluginManager;
  home: string;
  userHome: string;
  bundleDir: string;
  fake: ReturnType<typeof fakeDsh>;
  logs: Array<{ event: string; data: Record<string, unknown> | undefined }>;
}

function createFixture(
  options: {
    root?: string;
    definitions?: PluginDefinition[] | ((bundleDir: string) => PluginDefinition[]);
    seedManifest?: (home: string, profileDir: string) => void;
    profile?: string;
    mode?: "development" | "production";
  } = {},
): ManagerFixture {
  const root = options.root ?? tempRoot();
  const home = path.join(root, "instance-home");
  const userHome = path.join(root, "user-home");
  const bundleDir = path.join(root, "bundles", "dsh-theme");
  const profile = options.profile ?? "skillstudio";
  fs.mkdirSync(home, { recursive: true });
  fs.mkdirSync(userHome, { recursive: true });
  fs.mkdirSync(bundleDir, { recursive: true });
  fs.writeFileSync(
    path.join(bundleDir, "package.json"),
    JSON.stringify({ name: THEME_BUNDLE, version: "0.1.0" }, null, 2),
    "utf8",
  );
  if (options.seedManifest) {
    const profileDir = path.join(home, "profiles", profile);
    fs.mkdirSync(profileDir, { recursive: true });
    options.seedManifest(home, profileDir);
  }
  const fake = fakeDsh(home, profile);
  const logs: ManagerFixture["logs"] = [];
  const definitions =
    typeof options.definitions === "function"
      ? options.definitions(bundleDir)
      : options.definitions;
  const manager = new PluginManager({
    dshHome: home,
    profile,
    launcherCommand: "C:\\fake\\dsh.cmd",
    userDshHome: userHome,
    pluginDefinitions: definitions,
    // The unit fixture exercises development-like plugin definitions by default;
    // production resource errors have their own explicit tests below.
    pluginSourceMode: options.mode ?? "development",
    runCommand: fake.runCommand,
    log: (event, data) => logs.push({ event, data }),
  });
  return { manager, home, userHome, bundleDir, fake, logs };
}

function seedInstalled(profileDir: string, selected = true): void {
  const manifest = {
    name: "dsh-profile-skillstudio",
    private: true,
    dependencies: { [THEME_BUNDLE]: "link:C:/bundle/dsh-theme" },
    dsh: {
      profile: {
        bundles: selected
          ? ["@deepseek-ai/dsh-base", "@deepseek-ai/dsh-web-app", THEME_BUNDLE]
          : ["@deepseek-ai/dsh-base", "@deepseek-ai/dsh-web-app"],
      },
    },
  };
  fs.writeFileSync(
    path.join(profileDir, "package.json"),
    `${JSON.stringify(manifest, null, 2)}\n`,
    "utf8",
  );
}

function seedProfile(profileDir: string): void {
  fs.writeFileSync(
    path.join(profileDir, "package.json"),
    `${JSON.stringify(
      {
        name: "dsh-profile-skillstudio",
        private: true,
        dependencies: {},
        dsh: { profile: { bundles: ["@deepseek-ai/dsh-base", "@deepseek-ai/dsh-web-app"] } },
      },
      null,
      2,
    )}\n`,
    "utf8",
  );
}

/** Read a profile manifest's dependency map without unsafe optional chaining. */
function manifestDependencies(manifest: Record<string, unknown> | null): Record<string, string> {
  return manifest !== null &&
    typeof manifest.dependencies === "object" &&
    manifest.dependencies !== null
    ? (manifest.dependencies as Record<string, string>)
    : {};
}

/** Read a profile manifest's bundle selection without unsafe optional chaining. */
function manifestBundles(manifest: Record<string, unknown> | null): string[] {
  const dsh =
    manifest !== null && typeof manifest.dsh === "object" && manifest.dsh !== null
      ? (manifest.dsh as Record<string, unknown>)
      : {};
  const profile =
    typeof dsh.profile === "object" && dsh.profile !== null
      ? (dsh.profile as Record<string, unknown>)
      : {};
  return Array.isArray(profile.bundles)
    ? profile.bundles.filter((entry): entry is string => typeof entry === "string")
    : [];
}

function bootDocument(packageNames: string[]): string {
  const boot = {
    rev: "abc123",
    entries: packageNames.map((name) => ({ id: name, url: `plugins/??${name}/client.js` })),
  };
  return `<html><body><script>globalThis["__DSH_BOOT__"] = ${JSON.stringify(boot)};</script></body></html>`;
}

function definition(sourcePath: string | null, overrides: Partial<PluginDefinition> = {}) {
  const base: PluginDefinition = {
    id: DEFAULT_THEME_ID,
    packageName: DEFAULT_THEME_PACKAGE,
    displayName: "SKILL Studio Theme",
    sourcePath,
    entryId: "skill-studio-theme",
  };
  return { ...base, ...overrides };
}

function caModeDefinition(): PluginDefinition {
  return {
    id: DEFAULT_CA_MODE_ID,
    packageName: CA_MODE_BUNDLE,
    displayName: "CA Mode",
    sourcePath: null,
    placeholder: true,
  };
}

beforeEach(() => {
  roots.length = 0;
});

afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

describe("PluginManager profile bootstrap", () => {
  it("bootstraps an absent profile from the shipped web template", async () => {
    const { manager, home, fake } = createFixture();
    expect(manager.profileDirectory()).toBe(path.join(home, "profiles", "skillstudio"));
    const result = await manager.ensureProfile();
    expect(result).toEqual({ created: true, ok: true, error: null });
    const call = fake.state.calls[0];
    expect(call?.args).toEqual([
      "--profile",
      "skillstudio",
      "--from-default-profile",
      "web",
      "--dump-config",
    ]);
    expect(call?.file).toBe("C:\\fake\\dsh.cmd");
    expect(call?.env.DSH_HOME).toBe(home);
    expect(call?.cwd).toBe(home);
    expect(fs.existsSync(path.join(home, "profiles", "skillstudio", "package.json"))).toBe(true);
  });

  it("is a no-op when the profile already exists", async () => {
    const { manager, fake } = createFixture({ seedManifest: (_home, dir) => seedProfile(dir) });
    const result = await manager.ensureProfile();
    expect(result).toEqual({ created: false, ok: true, error: null });
    expect(fake.state.calls).toHaveLength(0);
  });

  it("reports a bootstrap command failure without throwing", async () => {
    const { manager, fake } = createFixture();
    fake.state.failBootstrap = "template web is missing";
    const result = await manager.ensureProfile();
    expect(result.created).toBe(false);
    expect(result.ok).toBe(false);
    expect(result.error).toContain("template web is missing");
  });
});

describe("PluginManager install / upgrade", () => {
  it("runs exactly the native plugin add command for an absolute local bundle", async () => {
    const fixture = createFixture({
      seedManifest: (_home, dir) => seedProfile(dir),
      definitions: (bundleDir) => [definition(bundleDir)],
    });
    const status = await fixture.manager.install("dsh-theme");
    const add = fixture.fake.state.calls.find((call) => call.args[3] === "add");
    expect(add?.args).toEqual(["plugin", "--profile", "skillstudio", "add", expect.any(String)]);
    expect(add?.args[4]).toBe(fixture.bundleDir);
    expect(status.state).toBe(PLUGIN_STATE.INSTALLED);
    expect(status.installed).toBe(true);
    expect(status.bundleSelected).toBe(true);
    expect(status.dependencySpec).toBe(`link:${fixture.bundleDir}`);
    expect(status.loaderRowPresent).toBe(true);
    expect(status.loadedInBoot).toBeNull();
  });

  it("reports PENDING_POC for a real plugin whose bundle is not distributable", async () => {
    const fixture = createFixture({
      seedManifest: (_home, dir) => seedProfile(dir),
      definitions: [definition(null)],
    });
    const status = await fixture.manager.install("dsh-theme");
    expect(status.state).toBe(PLUGIN_STATE.PENDING_POC);
    expect(status.reason).toBe("source-path-unavailable");
    expect(fixture.fake.state.calls).toHaveLength(0);
  });

  it("reports FAILED when a declared source path does not exist", async () => {
    const fixture = createFixture({
      seedManifest: (_home, dir) => seedProfile(dir),
      definitions: [definition(path.join(tempRoot(), "missing", "dsh-theme"))],
    });
    const status = await fixture.manager.install("dsh-theme");
    expect(status.state).toBe(PLUGIN_STATE.FAILED);
    expect(status.error).toContain("source-path-missing");
  });

  it("reports the missing bundled resources as a source error in production mode (IR-03)", async () => {
    const fixture = createFixture({
      seedManifest: (_home, dir) => seedProfile(dir),
      definitions: [definition(null)],
      mode: "production",
    });
    const status = await fixture.manager.install("dsh-theme");
    expect(status.state).toBe(PLUGIN_STATE.FAILED);
    expect(status.error).toContain("bundled-plugin-resources-missing");
    expect(status.reason).toBe("bundled-plugin-resources-missing");
    expect(fixture.fake.state.calls).toHaveLength(0);
  });

  it("re-runs the native add for an upgrade", async () => {
    const fixture = createFixture({
      seedManifest: (_home, dir) => seedInstalled(dir),
      definitions: (bundleDir) => [definition(bundleDir)],
    });
    const status = await fixture.manager.upgrade("dsh-theme");
    const adds = fixture.fake.state.calls.filter((call) => call.args[3] === "add");
    expect(adds).toHaveLength(1);
    expect(adds[0]?.args[4]).toBe(fixture.bundleDir);
    expect(status.state).toBe(PLUGIN_STATE.INSTALLED);
    expect(status.lastOperation).toBe("upgrade");
  });

  it("keeps the observed manifest facts and records stderr when the command fails", async () => {
    const fixture = createFixture({
      seedManifest: (_home, dir) => seedInstalled(dir),
      definitions: (bundleDir) => [definition(bundleDir)],
    });
    fixture.fake.state.failAdd = "boom: pnpm could not link the bundle";
    const status = await fixture.manager.install("dsh-theme");
    expect(status.state).toBe(PLUGIN_STATE.FAILED);
    expect(status.installed).toBe(true);
    expect(status.bundleSelected).toBe(true);
    expect(status.error).toContain("boom");
    expect(status.lastOperation).toBe("install");
    expect(fixture.fake.read()?.dependencies).toEqual({
      [THEME_BUNDLE]: "link:C:/bundle/dsh-theme",
    });
  });
});

describe("PluginManager enable / disable / uninstall", () => {
  it("disables by removing the bundle selection but keeping the dependency", async () => {
    const fixture = createFixture({
      seedManifest: (_home, dir) => seedInstalled(dir),
      definitions: [definition(null)], // path unused by enable/disable
    });
    const status = await fixture.manager.disable("dsh-theme");
    const manifest = fixture.fake.read();
    expect(status.state).toBe(PLUGIN_STATE.DISABLED);
    expect(status.installed).toBe(true);
    expect(status.bundleSelected).toBe(false);
    expect(status.loaderRowPresent).toBe(false);
    expect(manifestDependencies(manifest)[THEME_BUNDLE]).toBe("link:C:/bundle/dsh-theme");
    expect(manifestBundles(manifest)).toEqual([
      "@deepseek-ai/dsh-base",
      "@deepseek-ai/dsh-web-app",
    ]);
  });

  it("enables by appending the bundle selection to an installed dependency", async () => {
    const fixture = createFixture({
      seedManifest: (_home, dir) => seedInstalled(dir, false),
      definitions: [definition(null)],
    });
    const status = await fixture.manager.enable("dsh-theme");
    const manifest = fixture.fake.read();
    expect(status.state).toBe(PLUGIN_STATE.INSTALLED);
    expect(status.bundleSelected).toBe(true);
    expect(status.loaderRowPresent).toBe(true);
    expect(manifestBundles(manifest)).toEqual([
      "@deepseek-ai/dsh-base",
      "@deepseek-ai/dsh-web-app",
      THEME_BUNDLE,
    ]);
  });

  it("uninstalls the dependency and cleans a stale bundle selection", async () => {
    const fixture = createFixture({
      seedManifest: (_home, dir) => seedInstalled(dir),
      definitions: [definition(null)],
    });
    fixture.fake.state.staleBundleOnRemove = true;
    const status = await fixture.manager.uninstall("dsh-theme");
    const manifest = fixture.fake.read();
    expect(status.state).toBe(PLUGIN_STATE.NOT_INSTALLED);
    expect(status.installed).toBe(false);
    expect(status.loaderRowPresent).toBe(false);
    expect(manifestDependencies(manifest)).toEqual({});
    expect(manifestBundles(manifest)).toEqual([
      "@deepseek-ai/dsh-base",
      "@deepseek-ai/dsh-web-app",
    ]);
    expect(fixture.fake.state.calls.some((call) => call.args[3] === "remove")).toBe(true);
  });

  it("reports a remove command failure and preserves the installed facts", async () => {
    const fixture = createFixture({
      seedManifest: (_home, dir) => seedInstalled(dir),
      definitions: [definition(null)],
    });
    fixture.fake.state.failRemove = "remove exploded";
    const status = await fixture.manager.uninstall("dsh-theme");
    expect(status.state).toBe(PLUGIN_STATE.FAILED);
    expect(status.installed).toBe(true);
    expect(status.error).toContain("remove exploded");
  });
});

describe("PluginManager status and runtime verification", () => {
  it("is read-only: no command, no file mutation, loaded is still unknown", async () => {
    const fixture = createFixture({ seedManifest: (_home, dir) => seedInstalled(dir) });
    const before = fs.readFileSync(fixture.fake.manifestPath, "utf8");
    const first = await fixture.manager.status();
    const second = await fixture.manager.status();
    expect(fixture.fake.state.calls).toHaveLength(0);
    expect(fs.readFileSync(fixture.fake.manifestPath, "utf8")).toBe(before);
    expect(first).toHaveLength(2);
    expect(second).toHaveLength(2);
    const theme = first.find((entry) => entry.id === "dsh-theme");
    expect(theme?.state).toBe(PLUGIN_STATE.INSTALLED);
    expect(theme?.loaderRowPresent).toBeNull();
    expect(theme?.loadedInBoot).toBeNull();
    const caMode = first.find((entry) => entry.id === "ca-mode");
    expect(caMode?.state).toBe(PLUGIN_STATE.NOT_INSTALLED);
  });

  it("reports NOT_INSTALLED from an absent profile without writing anything", async () => {
    const fixture = createFixture();
    const statuses = await fixture.manager.status();
    for (const status of statuses) {
      expect(status.installed).toBe(false);
      expect(status.bundleSelected).toBe(false);
    }
    expect(statuses.find((entry) => entry.id === "dsh-theme")?.reason).toBe("profile-missing");
    expect(fs.existsSync(path.join(fixture.home, "profiles"))).toBe(false);
  });

  it("promotes to LOADED only through a parsed boot document", async () => {
    const fixture = createFixture({
      seedManifest: (_home, dir) => seedInstalled(dir),
      definitions: [definition(null)],
    });
    const loaded = await fixture.manager.verifyLoaded("dsh-theme", bootDocument([THEME_BUNDLE]));
    expect(loaded?.state).toBe(PLUGIN_STATE.LOADED);
    expect(loaded?.loadedInBoot).toBe(true);
    const rechecked = (await fixture.manager.status()).find((entry) => entry.id === "dsh-theme");
    expect(rechecked?.state).toBe(PLUGIN_STATE.LOADED);
    const notLoaded = await fixture.manager.verifyLoaded("dsh-theme", bootDocument([]));
    expect(notLoaded?.state).toBe(PLUGIN_STATE.INSTALLED);
    expect(notLoaded?.loadedInBoot).toBe(false);
  });

  it("keeps loadedInBoot null when the boot document cannot be parsed", async () => {
    const fixture = createFixture({
      seedManifest: (_home, dir) => seedInstalled(dir),
      definitions: [definition(null)],
    });
    const unparseable = await fixture.manager.verifyLoaded(
      "dsh-theme",
      "<html>no boot here</html>",
    );
    expect(unparseable?.loadedInBoot).toBeNull();
    expect(unparseable?.reason).toBe("boot-document-unparseable");
    expect(unparseable?.state).toBe(PLUGIN_STATE.INSTALLED);
  });

  it("verifies DISABLED (not loaded) with the bundle removed", async () => {
    const fixture = createFixture({
      seedManifest: (_home, dir) => seedInstalled(dir, false),
      definitions: [definition(null)],
    });
    const status = await fixture.manager.verifyLoaded("dsh-theme", bootDocument([]));
    expect(status?.state).toBe(PLUGIN_STATE.DISABLED);
    expect(status?.loadedInBoot).toBe(false);
  });

  it("does not verify a placeholder definition", async () => {
    const fixture = createFixture({ definitions: [caModeDefinition()] });
    expect(
      await fixture.manager.verifyLoaded("ca-mode", bootDocument([CA_MODE_BUNDLE])),
    ).toBeNull();
  });
});

describe("PluginManager unsupported / placeholder / refusal", () => {
  it("returns UNSUPPORTED_OPERATION for an unknown plugin id", async () => {
    const fixture = createFixture({ seedManifest: (_home, dir) => seedProfile(dir) });
    const status = await fixture.manager.install("not-a-plugin");
    expect(status.state).toBe(PLUGIN_STATE.UNSUPPORTED_OPERATION);
    expect(status.reason).toBe("unknown-plugin-id");
    expect(fixture.fake.state.calls).toHaveLength(0);
  });

  it("installs the ca-mode workspace bridge natively", async () => {
    const fixture = createFixture({
      seedManifest: (_home, dir) => seedProfile(dir),
      definitions: defaultPluginDefinitions({ mode: "development" }),
    });
    const status = await fixture.manager.install(DEFAULT_CA_MODE_ID);
    expect(status.state).toBe(PLUGIN_STATE.INSTALLED);
    expect(status.installed).toBe(true);
    expect(status.bundleSelected).toBe(true);
    expect(status.reason).toBeNull();
    expect(fixture.fake.state.calls.some((call) => call.args[3] === "add")).toBe(true);
    const dependency = manifestDependencies(fixture.fake.read())[CA_MODE_BUNDLE];
    expect(typeof dependency).toBe("string");
    expect(dependency?.replaceAll("\\", "/")).toContain("dsh/plugins/ca-mode");
  });

  it("refuses a managed home equal to the user's DSH home, writing nothing", async () => {
    const root = tempRoot();
    const shared = path.join(root, "same-home");
    const fake = fakeDsh(shared);
    const manager = new PluginManager({
      dshHome: shared,
      profile: "skillstudio",
      launcherCommand: "C:\\fake\\dsh.cmd",
      userDshHome: shared,
      runCommand: fake.runCommand,
    });
    const statuses = await manager.status();
    expect(statuses.every((entry) => entry.state === PLUGIN_STATE.FAILED)).toBe(true);
    expect(statuses.every((entry) => entry.reason === "refusing-to-manage-user-dsh-home")).toBe(
      true,
    );
    const profile = await manager.ensureProfile();
    expect(profile.ok).toBe(false);
    expect(profile.error).toBe("refusing-to-manage-user-dsh-home");
    const installed = await manager.install("dsh-theme");
    expect(installed.state).toBe(PLUGIN_STATE.FAILED);
    const defaults = await manager.ensureDefaultPlugins();
    expect(defaults.chatUsable).toBe(false);
    expect(defaults.statuses.every((entry) => entry.state === PLUGIN_STATE.FAILED)).toBe(true);
    expect(fake.state.calls).toHaveLength(0);
    expect(fs.existsSync(shared)).toBe(false);
  });

  it("refuses a managed home that is an ancestor of the user's DSH home", async () => {
    const root = tempRoot();
    const fake = fakeDsh(root);
    const manager = new PluginManager({
      dshHome: root,
      profile: "skillstudio",
      launcherCommand: "C:\\fake\\dsh.cmd",
      userDshHome: path.join(root, "nested", ".dsh"),
      runCommand: fake.runCommand,
    });
    expect(manager.refusal()).toBe("refusing-to-manage-user-dsh-home");
    expect((await manager.ensureProfile()).ok).toBe(false);
    expect(fake.state.calls).toHaveLength(0);
    expect(fs.existsSync(path.join(root, "profiles"))).toBe(false);
  });

  it("refuses a managed home nested inside the user's DSH home", async () => {
    const root = tempRoot();
    const userHome = path.join(root, ".dsh");
    const fake = fakeDsh(userHome);
    const manager = new PluginManager({
      dshHome: path.join(userHome, "managed"),
      profile: "skillstudio",
      launcherCommand: "C:\\fake\\dsh.cmd",
      userDshHome: userHome,
      runCommand: fake.runCommand,
    });
    expect(manager.refusal()).toBe("refusing-to-manage-user-dsh-home");
    expect((await manager.ensureProfile()).ok).toBe(false);
    expect(fake.state.calls).toHaveLength(0);
  });
});

describe("PluginManager.ensureDefaultPlugins", () => {
  it("reuses current selected links only on startup and repairs a changed source", async () => {
    const fixture = createFixture({ definitions: (dir) => [definition(dir)] });
    const { manager, fake } = fixture;
    const start = () => manager.ensureDefaultPlugins({ reuseLinks: true });
    const adds = () => fake.state.calls.filter((call) => call.args[3] === "add");
    await start();
    expect(adds()).toHaveLength(1);
    const warm = await start();
    expect(adds()).toHaveLength(1);
    expect(warm.statuses[0]?.state).toBe(PLUGIN_STATE.INSTALLED);
    await manager.ensureDefaultPlugins();
    expect(adds()).toHaveLength(2);
    fake.write({ ...fake.read(), dependencies: { [THEME_BUNDLE]: "link:../old-extension" } });
    await start();
    expect(adds()).toHaveLength(3);
    fs.rmSync(fixture.bundleDir, { recursive: true });
    const missing = await start();
    expect(missing.statuses[0]?.state).toBe(PLUGIN_STATE.FAILED);
  });

  it("isolates a dsh-theme install failure from the ca-mode PENDING_POC report", async () => {
    const fixture = createFixture({
      seedManifest: (_home, dir) => seedProfile(dir),
      definitions: (bundleDir) => [definition(bundleDir), caModeDefinition()],
    });
    fixture.fake.state.failAdd = "theme installer exploded";
    const result = await fixture.manager.ensureDefaultPlugins();
    expect(result.chatUsable).toBe(true);
    const theme = result.statuses.find((entry) => entry.id === "dsh-theme");
    expect(theme?.state).toBe(PLUGIN_STATE.FAILED);
    expect(theme?.error).toContain("theme installer exploded");
    const caMode = result.statuses.find((entry) => entry.id === "ca-mode");
    expect(caMode?.state).toBe(PLUGIN_STATE.PENDING_POC);
    expect(result.summary).toContain("profile ready");
    expect(result.summary).toContain("1 failed");
  });

  it("installs the theme first and reports ca-mode as pending", async () => {
    const fixture = createFixture({
      seedManifest: (_home, dir) => seedProfile(dir),
      definitions: (bundleDir) => [definition(bundleDir), caModeDefinition()],
    });
    const result = await fixture.manager.ensureDefaultPlugins();
    expect(result.chatUsable).toBe(true);
    expect(result.statuses.map((entry) => entry.id)).toEqual(["dsh-theme", "ca-mode"]);
    expect(result.statuses[0]?.state).toBe(PLUGIN_STATE.INSTALLED);
    expect(result.statuses[1]?.state).toBe(PLUGIN_STATE.PENDING_POC);
    const adds = fixture.fake.state.calls.filter((call) => call.args[3] === "add");
    expect(adds).toHaveLength(1);
    expect(adds[0]?.args[4]).toBe(fixture.bundleDir);
  });

  it("bootstraps once and avoids diagnostic dump-config calls during default plugin installs", async () => {
    const fixture = createFixture({
      definitions: (bundleDir) => {
        const secondBundleDir = path.join(path.dirname(bundleDir), "second-plugin");
        fs.mkdirSync(secondBundleDir, { recursive: true });
        fs.writeFileSync(
          path.join(secondBundleDir, "package.json"),
          JSON.stringify({ name: "@test/second-plugin", version: "1.0.0" }),
          "utf8",
        );
        return [
          definition(bundleDir),
          definition(secondBundleDir, {
            id: "second-plugin",
            packageName: "@test/second-plugin",
            displayName: "Second Plugin",
            entryId: "second-plugin",
          }),
        ];
      },
    });

    const result = await fixture.manager.ensureDefaultPlugins();
    const adds = fixture.fake.state.calls.filter(
      (call) => call.args[0] === "plugin" && call.args[3] === "add",
    );
    const dumps = fixture.fake.state.calls.filter((call) => call.args.includes("--dump-config"));

    expect(result.chatUsable).toBe(true);
    expect(result.statuses.map((entry) => entry.state)).toEqual([
      PLUGIN_STATE.INSTALLED,
      PLUGIN_STATE.INSTALLED,
    ]);
    expect(adds).toHaveLength(2);
    // One dump is required to create the initial profile; per-plugin diagnostic
    // refreshes are deferred because the served DSH boot document proves loaded bundles.
    expect(dumps).toHaveLength(1);
    expect(dumps[0]?.args).toContain("--from-default-profile");
  });
});

describe("boot document and manifest helpers", () => {
  it("parses a real DSH boot document and detects a loaded entry", () => {
    const html = bootDocument([THEME_BUNDLE, "@deepseek-ai/dsh-web-app"]);
    expect(isBootDocumentEntryLoaded(html, THEME_BUNDLE)).toBe(true);
    expect(isBootDocumentEntryLoaded(html, CA_MODE_BUNDLE)).toBe(false);
  });

  it("returns null when no parseable boot document exists", () => {
    expect(isBootDocumentEntryLoaded(null, THEME_BUNDLE)).toBeNull();
    expect(isBootDocumentEntryLoaded("", THEME_BUNDLE)).toBeNull();
    expect(isBootDocumentEntryLoaded("<html><body>plain</body></html>", THEME_BUNDLE)).toBeNull();
    expect(
      isBootDocumentEntryLoaded(
        "<script>globalThis['__DSH_BOOT__'] = {broken;</script>",
        THEME_BUNDLE,
      ),
    ).toBeNull();
    expect(
      isBootDocumentEntryLoaded(
        '<script>globalThis["__DSH_BOOT__"] = {"rev":"x"};</script>',
        THEME_BUNDLE,
      ),
    ).toBeNull();
  });

  it("handles the window.__DSH_BOOT__ assignment shape", () => {
    const html = `<script>window.__DSH_BOOT__ = ${JSON.stringify({
      entries: [{ id: THEME_BUNDLE }],
    })};</script>`;
    expect(isBootDocumentEntryLoaded(html, THEME_BUNDLE)).toBe(true);
  });

  it("parses loader rows out of a composed dump-config tree", () => {
    const rows = parseLoaderRows(
      [
        "# == @deepseek-ai/dsh-base",
        "- id: llm",
        "  name: '@deepseek-ai/dsh-llm'",
        "# == @skill-studio-next/dsh-theme",
        "- id: skill-studio-theme",
        "  name: '@skill-studio-next/dsh-theme'",
      ].join("\n"),
    );
    expect(rows).toEqual([
      { packageName: "@deepseek-ai/dsh-llm", entryId: "llm" },
      { packageName: THEME_BUNDLE, entryId: "skill-studio-theme" },
    ]);
  });
});

describe("default definitions", () => {
  it("defines the real theme bundle and the real ca-mode workspace bridge", () => {
    const definitions = defaultPluginDefinitions({ mode: "development" });
    const theme = definitions.find((entry) => entry.id === DEFAULT_THEME_ID);
    expect(theme?.packageName).toBe(DEFAULT_THEME_PACKAGE);
    expect(theme?.entryId).toBe("skill-studio-theme");
    expect(theme?.placeholder).toBeUndefined();
    expect(theme?.sourcePath).not.toBeNull();
    expect(theme?.sourcePath?.endsWith(path.join("dsh", "plugins", "dsh-theme"))).toBe(true);
    expect(fs.existsSync(theme?.sourcePath ?? "")).toBe(true);
    const caMode = definitions.find((entry) => entry.id === DEFAULT_CA_MODE_ID);
    expect(caMode?.placeholder).toBeUndefined();
    expect(caMode?.sourcePath).not.toBeNull();
    expect(caMode?.sourcePath?.endsWith(path.join("dsh", "plugins", "ca-mode"))).toBe(true);
    expect(fs.existsSync(caMode?.sourcePath ?? "")).toBe(true);
    expect(caMode?.entryId).toBe("skill-studio-ca-mode");
    expect(caMode?.packageName).toBe(CA_MODE_BUNDLE);
  });

  it("honours the SSN_DSH_THEME_PATH override and ignores a missing bundle", () => {
    const root = tempRoot();
    const bundle = path.join(root, "custom-theme");
    fs.mkdirSync(bundle, { recursive: true });
    fs.writeFileSync(
      path.join(bundle, "package.json"),
      JSON.stringify({ name: THEME_BUNDLE }),
      "utf8",
    );
    const definitions = defaultPluginDefinitions({
      env: { SSN_DSH_THEME_PATH: bundle },
      cwd: root,
      mode: "development",
    });
    expect(definitions[0]?.sourcePath).toBe(path.resolve(bundle));
    const missing = defaultPluginDefinitions({
      env: { SSN_DSH_THEME_PATH: path.join(root, "nope") },
      cwd: root,
      mode: "development",
    });
    expect(missing[0]?.sourcePath).toBeNull();
  });

  it("never scans a development checkout or env override in production mode (IR-03)", () => {
    const root = tempRoot();
    const bundle = path.join(root, "custom-theme");
    fs.mkdirSync(bundle, { recursive: true });
    fs.writeFileSync(
      path.join(bundle, "package.json"),
      JSON.stringify({ name: THEME_BUNDLE }),
      "utf8",
    );
    for (const options of [
      { mode: "production" as const },
      { mode: "production" as const, env: { SSN_DSH_THEME_PATH: bundle }, cwd: root },
    ]) {
      const definitions = defaultPluginDefinitions(options);
      expect(definitions[0]?.sourcePath).toBeNull();
    }
  });

  it("derives status facts from a manifest without inventing loader facts", () => {
    const installed = pluginStatusFromManifest(
      {
        dependencies: { [THEME_BUNDLE]: "link:C:/bundle" },
        dsh: { profile: { bundles: [THEME_BUNDLE] } },
      },
      definition(null),
    );
    expect(installed.state).toBe(PLUGIN_STATE.INSTALLED);
    expect(installed.loaderRowPresent).toBeNull();
    expect(installed.loadedInBoot).toBeNull();
    const disabled = pluginStatusFromManifest(
      { dependencies: { [THEME_BUNDLE]: "link:C:/bundle" }, dsh: { profile: { bundles: [] } } },
      definition(null),
    );
    expect(disabled.state).toBe(PLUGIN_STATE.DISABLED);
    const missing = pluginStatusFromManifest(null, definition(null));
    expect(missing.state).toBe(PLUGIN_STATE.NOT_INSTALLED);
    expect(missing.reason).toBe("profile-missing");
    const malformed = pluginStatusFromManifest("not a manifest", definition(null));
    expect(malformed.state).toBe(PLUGIN_STATE.NOT_INSTALLED);
    expect(pluginStatusFromManifest({}, { ...definition(null), placeholder: true }).state).toBe(
      PLUGIN_STATE.PENDING_POC,
    );
  });
});

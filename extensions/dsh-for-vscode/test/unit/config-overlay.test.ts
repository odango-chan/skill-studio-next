import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  ensureManagedWorkspaceDirectory,
  findUserModelPatch,
  findUserModelPatches,
  instanceLayout,
  MANAGED_NEUTRAL_WORKSPACE,
  resolveUserDshHome,
  workspaceWorkingDirectory,
  writeCredentialsOverlay,
} from "../../src/instance/config-overlay.js";
import { tempDirectory } from "./helpers.js";

describe("config-overlay", () => {
  const roots: string[] = [];

  afterEach(() => {
    for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
  });

  it("lays out one instance directory and its isolated DSH home", () => {
    const layout = instanceLayout("C:\\storage", "abc");
    expect(layout).toEqual({
      directory: path.join("C:\\storage", "dsh-instances", "abc"),
      home: path.join("C:\\storage", "dsh-instances", "abc", "home"),
    });
  });

  it("honours DSH_HOME and falls back to ~/.dsh", () => {
    expect(resolveUserDshHome({ DSH_HOME: "D:\\custom" }, "C:\\Users\\u")).toBe("D:\\custom");
    expect(resolveUserDshHome({ DSH_HOME: "  " }, "C:\\Users\\u")).toBe(
      path.join("C:\\Users\\u", ".dsh"),
    );
    expect(resolveUserDshHome({}, "/home/u")).toBe(path.join("/home/u", ".dsh"));
  });

  it("writes a read-only credential reference and never copies credential content", () => {
    const userHome = path.join(tempDirectory(), ".dsh");
    roots.push(path.dirname(userHome));
    fs.mkdirSync(userHome, { recursive: true });
    fs.writeFileSync(
      path.join(userHome, ".credentials.yaml"),
      "apiKey: super-secret-value\n",
      "utf8",
    );
    const instanceDirectory = path.join(userHome, "instances", "one");
    const patchPath = writeCredentialsOverlay({ instanceDirectory, userDshHome: userHome });
    expect(patchPath).toBe(path.join(instanceDirectory, "credentials.patch.yml"));
    const patch = fs.readFileSync(patchPath ?? "", "utf8");
    expect(patch).toContain("- id: credentials");
    expect(patch).toContain("@deepseek-ai/dsh-credentials-local");
    expect(patch).toContain(JSON.stringify(path.join(userHome, ".credentials.yaml")));
    expect(patch).not.toContain("super-secret-value");
  });

  it("returns null when the user has no credential document", () => {
    const userHome = path.join(tempDirectory(), ".dsh");
    roots.push(path.dirname(userHome));
    fs.mkdirSync(userHome, { recursive: true });
    expect(
      writeCredentialsOverlay({
        instanceDirectory: path.join(userHome, "instances", "one"),
        userDshHome: userHome,
      }),
    ).toBeNull();
  });

  it("only references a user profile patch that selects a model provider", () => {
    const userHome = path.join(tempDirectory(), ".dsh");
    roots.push(path.dirname(userHome));
    const desktop = path.join(userHome, "profiles", "desktop");
    fs.mkdirSync(desktop, { recursive: true });
    fs.writeFileSync(path.join(desktop, "cordis.patch.yml"), "- id: unrelated\n", "utf8");
    expect(findUserModelPatch({ userDshHome: userHome })).toBeNull();
    fs.writeFileSync(
      path.join(desktop, "cordis.patch.yml"),
      "- id: llm-deepseek\n  config:\n    apiKeyEnv: DEEPSEEK_API_KEY\n",
      "utf8",
    );
    expect(findUserModelPatch({ userDshHome: userHome })).toBe(
      path.join(desktop, "cordis.patch.yml"),
    );
  });

  it("overlays the profile patch first and the DSH_HOME-level user patch last", () => {
    const userHome = path.join(tempDirectory(), ".dsh");
    roots.push(path.dirname(userHome));
    const desktop = path.join(userHome, "profiles", "desktop");
    fs.mkdirSync(desktop, { recursive: true });
    fs.writeFileSync(
      path.join(desktop, "cordis.patch.yml"),
      "- id: agent-default-model\n  config:\n    provider: opencode-go\n",
      "utf8",
    );
    fs.writeFileSync(
      path.join(userHome, "cordis.patch.yml"),
      "- id: llm-pi-ai\n  config:\n    providers:\n      opencode-go: {}\n",
      "utf8",
    );
    expect(findUserModelPatches({ userDshHome: userHome })).toEqual([
      path.join(desktop, "cordis.patch.yml"),
      path.join(userHome, "cordis.patch.yml"),
    ]);
  });

  it("skips a user-level patch that does not reference model configuration", () => {
    const userHome = path.join(tempDirectory(), ".dsh");
    roots.push(path.dirname(userHome));
    fs.mkdirSync(path.join(userHome, "profiles", "web"), { recursive: true });
    fs.writeFileSync(path.join(userHome, "cordis.patch.yml"), "- id: ui-settings\n", "utf8");
    fs.writeFileSync(
      path.join(userHome, "profiles", "web", "cordis.patch.yml"),
      "- id: llm-pi-ai\n",
      "utf8",
    );
    expect(findUserModelPatches({ userDshHome: userHome })).toEqual([
      path.join(userHome, "profiles", "web", "cordis.patch.yml"),
    ]);
  });

  it("follows the bound active root as the DSH cwd", () => {
    const plan = workspaceWorkingDirectory({
      activeRoot: "C:\\work",
      instanceDirectory: "C:\\storage\\dsh-instances\\one",
    });
    expect(plan).toEqual({ cwd: "C:\\work", source: "active-root", activeRoot: "C:\\work" });
  });

  it("uses a managed neutral directory (never home) when no root is bound", () => {
    const instanceDirectory = path.join("C:\\storage", "dsh-instances", "one");
    for (const activeRoot of [null, undefined, "", "  "]) {
      const plan = workspaceWorkingDirectory({ activeRoot, instanceDirectory });
      expect(plan).toEqual({
        cwd: path.join(instanceDirectory, MANAGED_NEUTRAL_WORKSPACE),
        source: "managed-neutral",
        activeRoot: null,
      });
      expect(plan.cwd).not.toBe("C:\\Users\\u");
      expect(plan.cwd).not.toContain(".dsh");
    }
    const directory = tempDirectory();
    roots.push(directory);
    const created = ensureManagedWorkspaceDirectory(directory);
    expect(created).toBe(path.join(directory, MANAGED_NEUTRAL_WORKSPACE));
    expect(fs.statSync(created).isDirectory()).toBe(true);
  });
});

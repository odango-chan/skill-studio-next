import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  findUserModelPatch,
  instanceLayout,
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

  it("runs the managed instance in the workspace folder, falling back to home", () => {
    expect(workspaceWorkingDirectory(["C:\\work"], "C:\\Users\\u")).toBe("C:\\work");
    expect(workspaceWorkingDirectory([], "C:\\Users\\u")).toBe("C:\\Users\\u");
    expect(workspaceWorkingDirectory(["  "], "/home/u")).toBe("/home/u");
  });
});

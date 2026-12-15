import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  bundledPluginCandidates,
  resolveBundledPluginPath,
} from "../../src/plugins/bundled-plugin-path.js";

const PLUGIN_NAME = "dsh-theme";

let root: string;

/** Create a minimal bundle directory whose `package.json` marks it as real. */
function createBundle(directory: string, name = PLUGIN_NAME): string {
  const bundle = path.join(directory, name);
  fs.mkdirSync(bundle, { recursive: true });
  fs.writeFileSync(
    path.join(bundle, "package.json"),
    `${JSON.stringify({ name: "@skill-studio-next/dsh-theme" }, null, 2)}\n`,
    "utf8",
  );
  return bundle;
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "ssn-bundled-plugin-path-"));
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

describe("bundledPluginCandidates", () => {
  it("prefers the extension's own shipped resources over the development checkout", () => {
    const extensionPath = path.join(root, "extensions", "dsh-for-vscode");
    expect(bundledPluginCandidates(extensionPath, PLUGIN_NAME)).toEqual([
      path.join(extensionPath, "resources", "b-plugins", PLUGIN_NAME),
      path.join(root, "dsh", "plugins", PLUGIN_NAME),
    ]);
  });
});

describe("resolveBundledPluginPath", () => {
  it("returns the shipped resources bundle when both resources and dev checkout exist", () => {
    const extensionPath = path.join(root, "extensions", "dsh-for-vscode");
    const shipped = createBundle(path.join(extensionPath, "resources", "b-plugins"));
    const dev = createBundle(path.join(root, "dsh", "plugins"));

    expect(resolveBundledPluginPath(extensionPath, PLUGIN_NAME)).toBe(shipped);
    expect(resolveBundledPluginPath(extensionPath, PLUGIN_NAME)).not.toBe(dev);
  });

  it("falls back to the development checkout only when resources are absent", () => {
    const extensionPath = path.join(root, "extensions", "dsh-for-vscode");
    const dev = createBundle(path.join(root, "dsh", "plugins"));
    expect(fs.existsSync(path.join(extensionPath, "resources", "b-plugins"))).toBe(false);

    expect(resolveBundledPluginPath(extensionPath, PLUGIN_NAME)).toBe(dev);
  });

  it("does not treat a resources directory without package.json as a bundle", () => {
    const extensionPath = path.join(root, "extensions", "dsh-for-vscode");
    fs.mkdirSync(path.join(extensionPath, "resources", "b-plugins", PLUGIN_NAME), {
      recursive: true,
    });
    const dev = createBundle(path.join(root, "dsh", "plugins"));

    expect(resolveBundledPluginPath(extensionPath, PLUGIN_NAME)).toBe(dev);
  });

  it("returns null when neither resources nor the development checkout contain the bundle", () => {
    const extensionPath = path.join(root, "extensions", "dsh-for-vscode");
    fs.mkdirSync(extensionPath, { recursive: true });

    expect(resolveBundledPluginPath(extensionPath, PLUGIN_NAME)).toBeNull();
  });

  it("resolves an installed extension to its own resources, not the repository", () => {
    // An installed C extension lives under <extensionsDir>/odango-chan.skill-studio-dsh-0.1.0.
    // Its dev fallback would be <extensionsDir>/../../dsh/plugins/dsh-theme; both exist
    // here so the test proves the installed extension's own resources win.
    const installedExtension = path.join(root, "extensions", "odango-chan.skill-studio-dsh-0.1.0");
    const installedResources = createBundle(
      path.join(installedExtension, "resources", "b-plugins"),
    );
    const repoLayout = createBundle(path.join(root, "dsh", "plugins"));

    const resolved = resolveBundledPluginPath(installedExtension, PLUGIN_NAME);

    expect(resolved).toBe(installedResources);
    expect(resolved?.startsWith(`${installedExtension}${path.sep}`)).toBe(true);
    expect(resolved).not.toBe(repoLayout);
    expect(resolved?.startsWith(`${root}${path.sep}dsh${path.sep}`)).toBe(false);
  });
});

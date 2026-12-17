import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  bundledPluginCandidates,
  resolveBundledPluginPath,
} from "../../src/plugins/bundled-plugin-path.js";

const PLUGINS = ["dsh-theme", "ca-mode"] as const;

let root: string;

/** Create a minimal bundle directory whose `package.json` marks it as real. */
function createBundle(directory: string, name: string): string {
  const bundle = path.join(directory, name);
  fs.mkdirSync(bundle, { recursive: true });
  fs.writeFileSync(
    path.join(bundle, "package.json"),
    `${JSON.stringify({ name: `@skill-studio-next/${name}` }, null, 2)}\n`,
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
  it("development mode: resources first, then the legitimate checkout", () => {
    const extensionPath = path.join(root, "extensions", "dsh-for-vscode");
    for (const name of PLUGINS) {
      expect(bundledPluginCandidates(extensionPath, name, "development")).toEqual([
        path.join(extensionPath, "resources", "b-plugins", name),
        path.join(root, "dsh", "plugins", name),
      ]);
    }
  });

  it("production mode: ONLY the extension's own resources", () => {
    const extensionPath = path.join(root, "extensions", "dsh-for-vscode");
    for (const name of PLUGINS) {
      expect(bundledPluginCandidates(extensionPath, name, "production")).toEqual([
        path.join(extensionPath, "resources", "b-plugins", name),
      ]);
    }
  });

  it("defaults to the strict production rule when no mode is passed", () => {
    const extensionPath = path.join(root, "extensions", "dsh-for-vscode");
    expect(bundledPluginCandidates(extensionPath, "dsh-theme")).toEqual([
      path.join(extensionPath, "resources", "b-plugins", "dsh-theme"),
    ]);
  });
});

describe("resolveBundledPluginPath", () => {
  it("development mode prefers the shipped resources when both locations exist", () => {
    const extensionPath = path.join(root, "extensions", "dsh-for-vscode");
    for (const name of PLUGINS) {
      const shipped = createBundle(path.join(extensionPath, "resources", "b-plugins"), name);
      const dev = createBundle(path.join(root, "dsh", "plugins"), name);
      expect(resolveBundledPluginPath(extensionPath, name, "development")).toBe(shipped);
      expect(resolveBundledPluginPath(extensionPath, name, "development")).not.toBe(dev);
    }
  });

  it("development mode allows the legitimate checkout fallback when resources are absent", () => {
    const extensionPath = path.join(root, "extensions", "dsh-for-vscode");
    for (const name of PLUGINS) {
      const dev = createBundle(path.join(root, "dsh", "plugins"), name);
      expect(fs.existsSync(path.join(extensionPath, "resources", "b-plugins"))).toBe(false);
      expect(resolveBundledPluginPath(extensionPath, name, "development")).toBe(dev);
    }
  });

  it("production mode resolves ONLY its own resources", () => {
    const extensionPath = path.join(root, "extensions", "dsh-for-vscode");
    for (const name of PLUGINS) {
      const shipped = createBundle(path.join(extensionPath, "resources", "b-plugins"), name);
      const dev = createBundle(path.join(root, "dsh", "plugins"), name);
      const resolved = resolveBundledPluginPath(extensionPath, name, "production");
      expect(resolved).toBe(shipped);
      expect(resolved).not.toBe(dev);
    }
  });

  it("production mode returns null when its resources are missing, even when the adjacent checkout has the bundle", () => {
    const extensionPath = path.join(root, "extensions", "dsh-for-vscode");
    for (const name of PLUGINS) {
      const dev = createBundle(path.join(root, "dsh", "plugins"), name);
      expect(resolveBundledPluginPath(extensionPath, name, "production")).toBeNull();
      expect(fs.existsSync(path.join(dev, "package.json"))).toBe(true);
    }
  });

  it("does not treat a resources directory without package.json as a bundle", () => {
    const extensionPath = path.join(root, "extensions", "dsh-for-vscode");
    for (const name of PLUGINS) {
      fs.mkdirSync(path.join(extensionPath, "resources", "b-plugins", name), {
        recursive: true,
      });
      const dev = createBundle(path.join(root, "dsh", "plugins"), name);
      expect(resolveBundledPluginPath(extensionPath, name, "development")).toBe(dev);
      expect(resolveBundledPluginPath(extensionPath, name, "production")).toBeNull();
    }
  });

  it("returns null in production when neither resources nor anything else is usable", () => {
    const extensionPath = path.join(root, "extensions", "dsh-for-vscode");
    fs.mkdirSync(extensionPath, { recursive: true });
    for (const name of PLUGINS) {
      expect(resolveBundledPluginPath(extensionPath, name, "production")).toBeNull();
    }
  });

  it("resolves an installed extension to its own resources, not the repository", () => {
    // An installed C extension lives under <extensionsDir>/odango-chan.skill-studio-dsh-0.1.0.
    // Its dev fallback would be <extensionsDir>/../../dsh/plugins/<name>; both exist
    // here so the test proves the production rule cannot reach the repository.
    const installedExtension = path.join(root, "extensions", "odango-chan.skill-studio-dsh-0.1.0");
    for (const name of PLUGINS) {
      const installedResources = createBundle(
        path.join(installedExtension, "resources", "b-plugins"),
        name,
      );
      const repoLayout = createBundle(path.join(root, "dsh", "plugins"), name);
      const resolved = resolveBundledPluginPath(installedExtension, name, "production");
      expect(resolved).toBe(installedResources);
      expect(resolved?.startsWith(`${installedExtension}${path.sep}`)).toBe(true);
      expect(resolved).not.toBe(repoLayout);
      expect(resolved?.startsWith(`${root}${path.sep}dsh${path.sep}`)).toBe(false);
    }
  });
});

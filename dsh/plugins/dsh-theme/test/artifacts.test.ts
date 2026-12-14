import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const packageDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function read(relative: string): string {
  return readFileSync(resolve(packageDir, relative), "utf8");
}

interface PackageManifest {
  name: string;
  version: string;
  private: boolean;
  type: string;
  exports: Record<string, string>;
  scripts?: Record<string, string>;
  dsh: {
    bundle: { patch: string };
    client: { platform: string; immediately?: boolean };
  };
}

const manifest = JSON.parse(read("package.json")) as PackageManifest;

describe("bundle manifest", () => {
  it("is a private ESM bundle with a Host and client face", () => {
    expect(manifest.name).toBe("@skill-studio-next/dsh-theme");
    expect(manifest.private).toBe(true);
    expect(manifest.type).toBe("module");
    expect(manifest.exports["."]).toBe("./lib/index.js");
    expect(manifest.exports["./client"]).toBe("./lib/client.js");
    expect(manifest.dsh.bundle.patch).toBe("./cordis.patch.yml");
    expect(manifest.dsh.client.platform).toBe("web");
    expect(manifest.dsh.client.immediately).toBe(true);
  });

  it("resolves its package-level build script inside the repository", () => {
    const command = manifest.scripts?.build ?? "";
    const match = /^node\s+(\S+)$/u.exec(command);
    expect(match).not.toBeNull();
    const repoRoot = resolve(packageDir, "../../..");
    const script = resolve(packageDir, match?.[1] ?? "");
    expect(script).toBe(resolve(repoRoot, "scripts/theme-plugin/build-theme-plugin.mjs"));
    expect(existsSync(script)).toBe(true);
  });

  it("points every exported runtime file at an existing artifact", () => {
    expect(existsSync(resolve(packageDir, manifest.exports["."] ?? ""))).toBe(true);
    expect(existsSync(resolve(packageDir, manifest.exports["./client"] ?? ""))).toBe(true);
    expect(existsSync(resolve(packageDir, manifest.dsh.bundle.patch))).toBe(true);
    expect(existsSync(resolve(packageDir, "icon.svg"))).toBe(true);
    expect(existsSync(resolve(packageDir, "locale/en.json"))).toBe(true);
    expect(existsSync(resolve(packageDir, "locale/zh.json"))).toBe(true);
  });

  it("inserts exactly one loader row that resolves to this package", () => {
    const patch = read("cordis.patch.yml");
    expect(patch).toContain("- insert:");
    expect(patch).toContain("id: skill-studio-theme");
    expect(patch).toContain(`name: "${manifest.name}"`);
  });

  it("declares localized display metadata and a detail document", () => {
    for (const locale of ["en", "zh"]) {
      const metadata = JSON.parse(read(`locale/${locale}.json`)) as {
        meta: { title: string; description: string; detail: string };
      };
      expect(metadata.meta.title.length).toBeGreaterThan(0);
      expect(metadata.meta.description.length).toBeGreaterThan(0);
      expect(existsSync(resolve(packageDir, metadata.meta.detail))).toBe(true);
    }
    const icon = read("icon.svg");
    expect(icon.startsWith("<svg")).toBe(true);
    expect(icon).not.toContain("<script");
  });
});

describe("built artifacts", () => {
  it("registers a lazy client factory whose id equals the package name", () => {
    const client = read("lib/client.js");
    expect(client.startsWith("// GENERATED FILE - do not edit.")).toBe(true);
    expect(client).toContain("window.__ModuleLoader__.load({");
    expect(client).toContain(`id: ${JSON.stringify(manifest.name)},`);
    expect(client).toContain("factory() {");
    expect(client).toContain("overrideTokens");
    expect(client).toContain('inject: ["theme"]');
    expect(client).toContain("@skill-studio-next/dsh-theme");
    // The standalone plugin must not call durable font setters.
    expect(client).not.toContain("setFontSize(");
    expect(client).not.toContain("setFontFamily(");
  });

  it("ships a Host half that exports the Cordis apply entry", () => {
    const host = read("lib/index.js");
    expect(host).toContain("export function apply()");
    expect(host).not.toContain("window.");
  });
});

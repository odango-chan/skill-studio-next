import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { classifyProductArea } from "../../scripts/foundation/layout.js";

describe("source ownership", () => {
  it("keeps VS Code extension, DSH plugin and integration boundaries distinct", () => {
    expect(classifyProductArea("extensions/theme-vscode/themes/green.json")).toBe("A");
    expect(classifyProductArea("extensions/package-explorer/src/extension.ts")).toBe("A");
    expect(classifyProductArea("dsh/plugins/dsh-theme/src/index.ts")).toBe("B");
    expect(classifyProductArea("extensions/dsh-for-vscode/src/theme/index.ts")).toBe("C");
    expect(classifyProductArea("packages/")).toBe("shared");
  });

  it("normalizes Windows paths and rejects unrelated paths", () => {
    expect(classifyProductArea("extensions\\dsh-for-vscode\\src\\bridge\\index.ts")).toBe("C");
    expect(classifyProductArea("./docs/governance/skills.md")).toBe("unknown");
  });

  it("reserves the planned products without pretending they are installable", () => {
    const products = [
      "extensions/package-explorer",
      "extensions/skill-python",
      "extensions/extension-pack",
      "dsh/plugins/ca-mode",
    ];
    for (const dir of products) {
      const pkg = JSON.parse(readFileSync(`${dir}/package.json`, "utf8")) as {
        private: boolean;
        main?: string;
        contributes?: unknown;
      };
      expect(pkg.private, dir).toBe(true);
      expect(pkg.main, dir).toBeUndefined();
      expect(pkg.contributes, dir).toBeUndefined();
    }
  });

  it("keeps the C VS Code integration a real extension without A/B contributions", () => {
    const pkg = JSON.parse(readFileSync("extensions/dsh-for-vscode/package.json", "utf8")) as {
      name: string;
      private: boolean;
      main?: string;
      capabilities?: { untrustedWorkspaces?: { supported?: boolean } };
      contributes?: {
        commands?: Array<{ command: string }>;
        configuration?: { properties?: Record<string, unknown> };
        themes?: unknown;
      };
    };
    expect(pkg.name).toBe("skill-studio-dsh");
    expect(pkg.private).toBe(true);
    expect(pkg.main).toBe("./dist/src/extension.js");
    expect(pkg.capabilities?.untrustedWorkspaces?.supported).toBe(true);
    const commands = (pkg.contributes?.commands ?? []).map((entry) => entry.command);
    expect(commands).toContain("skillStudio.startDsh");
    expect(commands).toContain("skillStudio.stopDsh");
    expect(commands).toContain("skillStudio.dshDiagnostics");
    // Configuration is C-owned; A themes and B plugin bundles stay in their own packages.
    expect(Object.keys(pkg.contributes?.configuration?.properties ?? {})).toContain(
      "skillStudio.dshChat.autoStartCommand",
    );
    expect(pkg.contributes?.themes).toBeUndefined();
  });

  it("keeps the B DSH theme plugin installable and self-contained", () => {
    const pkg = JSON.parse(readFileSync("dsh/plugins/dsh-theme/package.json", "utf8")) as {
      name: string;
      private: boolean;
      main?: string;
      contributes?: unknown;
      exports?: Record<string, string>;
      dsh?: { bundle?: { patch?: string }; client?: { platform?: string } };
    };
    expect(pkg.name).toBe("@skill-studio-next/dsh-theme");
    expect(pkg.private).toBe(true);
    expect(pkg.main).toBeUndefined();
    expect(pkg.contributes).toBeUndefined();
    expect(pkg.exports?.["."]).toBe("./lib/index.js");
    expect(pkg.exports?.["./client"]).toBe("./lib/client.js");
    expect(pkg.dsh?.bundle?.patch).toBe("./cordis.patch.yml");
    expect(pkg.dsh?.client?.platform).toBe("web");
  });

  it("keeps the A+C extension pack declarative and limited to those members", () => {
    const pkg = JSON.parse(readFileSync("extensions/extension-pack/package.json", "utf8")) as {
      name: string;
      private: boolean;
      main?: string;
      contributes?: unknown;
      activationEvents?: unknown;
      extensionPack?: string[];
    };
    expect(pkg.name).toBe("skill-studio-pack");
    expect(pkg.private).toBe(true);
    expect(pkg.main).toBeUndefined();
    expect(pkg.contributes).toBeUndefined();
    expect(pkg.activationEvents).toBeUndefined();
    expect(pkg.extensionPack).toEqual([
      "odango-chan.skill-studio-theme",
      "odango-chan.skill-studio-dsh",
    ]);
    // B plugins are managed by C in its controlled DSH profile, never by the pack.
    expect(
      pkg.extensionPack?.some((id) => id.includes("ca-mode") || id.includes("dsh-theme")),
    ).toBe(false);
  });

  it("keeps the A theme extension installable but declarative", () => {
    const pkg = JSON.parse(readFileSync("extensions/theme-vscode/package.json", "utf8")) as {
      name: string;
      private: boolean;
      main?: string;
      contributes?: { themes?: Array<{ label: string; uiTheme: string; path: string }> };
    };
    expect(pkg.name).toBe("skill-studio-theme");
    expect(pkg.private).toBe(true);
    expect(pkg.main).toBeUndefined();
    expect(pkg.contributes?.themes).toEqual([
      {
        label: "SKILL Studio Light",
        uiTheme: "vs",
        path: "./themes/skill-studio-light-color-theme.json",
      },
    ]);
  });
});

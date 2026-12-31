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

  it("keeps the A Package Explorer installable, standalone and read-only", () => {
    const pkg = JSON.parse(readFileSync("extensions/package-explorer/package.json", "utf8")) as {
      name: string;
      publisher: string;
      private: boolean;
      main?: string;
      extensionDependencies?: unknown;
      extensionPack?: unknown;
      contributes?: {
        commands?: Array<{ command: string }>;
        viewsContainers?: { activitybar?: Array<{ id: string; icon: string }> };
        views?: Record<string, Array<{ id: string; type?: string }>>;
        configuration?: { properties?: Record<string, unknown> };
      };
    };
    expect(pkg.name).toBe("skill-package-explorer");
    expect(pkg.publisher).toBe("odango-chan");
    expect(pkg.private).toBe(true);
    expect(pkg.main).toBe("./dist/src/extension.js");
    // A1 must never depend on A2 / B / C.
    expect(pkg.extensionDependencies).toBeUndefined();
    expect(pkg.extensionPack).toBeUndefined();
    expect(pkg.contributes?.viewsContainers?.activitybar).toEqual([
      {
        id: "skillPackageExplorer",
        title: "SKILL Packages",
        icon: "resources/package-explorer.svg",
      },
    ]);
    const views = pkg.contributes?.views?.skillPackageExplorer ?? [];
    expect(views.map((view) => view.id).sort()).toEqual([
      "skillPackageExplorer.dependencies",
      "skillPackageExplorer.skills",
    ]);
    expect(views.every((view) => view.type === "tree")).toBe(true);
    expect((pkg.contributes?.commands ?? []).map((command) => command.command).sort()).toEqual([
      "skillPackageExplorer.copyRelativePath",
      "skillPackageExplorer.inspectDependency",
      "skillPackageExplorer.inspectSkill",
      "skillPackageExplorer.open",
      "skillPackageExplorer.refresh",
      "skillPackageExplorer.reveal",
    ]);
    expect(Object.keys(pkg.contributes?.configuration?.properties ?? {}).sort()).toEqual([
      "connectionAgent.skillStudio.dependencies",
      "connectionAgent.skillStudio.dependencyLock",
      "connectionAgent.skillStudio.skillsRoot",
    ]);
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

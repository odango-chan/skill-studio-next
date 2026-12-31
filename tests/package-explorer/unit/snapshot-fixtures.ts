import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { readDependencies } from "../../../extensions/package-explorer/src/dependencies";
import type { ScannedDependencyReport } from "../../../extensions/package-explorer/src/types";

const UNIT_DIR = path.dirname(fileURLToPath(import.meta.url));

export const FIXTURE_WORKSPACES = path.join(UNIT_DIR, "..", "fixtures", "workspaces");

export interface FixtureStudioSettings {
  readonly skillsRoot: string | undefined;
  readonly dependencies: unknown;
  readonly dependencyLock: unknown;
}

export async function readFixtureSettings(name: string): Promise<FixtureStudioSettings> {
  const raw = await readFile(
    path.join(FIXTURE_WORKSPACES, name, ".vscode", "settings.json"),
    "utf8",
  );
  const parsed = JSON.parse(raw) as Record<string, unknown>;
  const skillsRoot = parsed["connectionAgent.skillStudio.skillsRoot"];
  return {
    skillsRoot: typeof skillsRoot === "string" ? skillsRoot : undefined,
    dependencies: parsed["connectionAgent.skillStudio.dependencies"] ?? [],
    dependencyLock: parsed["connectionAgent.skillStudio.dependencyLock"] ?? {
      version: "skillc.lock/v0.1",
      entries: [],
    },
  };
}

export async function readFixtureDependencies(
  name: string,
  projectPath = path.join(FIXTURE_WORKSPACES, name),
): Promise<ScannedDependencyReport> {
  const settings = await readFixtureSettings(name);
  return await readDependencies({
    projectPath,
    dependencies: settings.dependencies,
    dependencyLock: settings.dependencyLock,
  });
}

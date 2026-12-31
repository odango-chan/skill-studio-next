import { describe, expect, it } from "vitest";

import {
  findSnapshotTarget,
  isSnapshotStorePath,
  snapshotRootRelativePath,
} from "../../../extensions/package-explorer/src/snapshot-targets";
import type { ScannedDependencyReport } from "../../../extensions/package-explorer/src/types";
import { readFixtureDependencies } from "./snapshot-fixtures";

const GOLDEN_DIGEST = "sha256:2fe116aa838cfa3c6b5cd52fd4a535d7b4a15af28e2222bc0681b88c01f05e2f";
const CORRUPT_DIGEST = "sha256:da30e4a5d4340eb0cee9fe299aae815ca4967161d484471723ab69951b1e655e";

describe("snapshot-targets · exact READY paths", () => {
  it("locates only locked files, their parent directories and the READY root", async () => {
    const report = await readFixtureDependencies("root-h-dependencies");
    const root = snapshotRootRelativePath(GOLDEN_DIGEST);
    expect(root).toBe(`.skill-studio/dependencies/${GOLDEN_DIGEST.slice("sha256:".length)}`);

    const rootTarget = findSnapshotTarget(report, root);
    expect(rootTarget?.isDirectory).toBe(true);
    expect(rootTarget?.isSnapshotRoot).toBe(true);
    expect(rootTarget?.innerPath).toBe("");

    const directory = findSnapshotTarget(report, `${root}/schemas`);
    expect(directory?.isDirectory).toBe(true);
    expect(directory?.isSnapshotRoot).toBe(false);
    expect(directory?.innerPath).toBe("schemas");

    const file = findSnapshotTarget(report, `${root}/schemas/a.json`);
    expect(file?.isDirectory).toBe(false);
    expect(file?.innerPath).toBe("schemas/a.json");
    expect(file?.dependency.alias).toBe("ready-demo");
  });

  it("rejects unlisted files, non-READY digests and unsafe path forms", async () => {
    const report = await readFixtureDependencies("root-h-dependencies");
    const root = snapshotRootRelativePath(GOLDEN_DIGEST);
    const corruptRoot = snapshotRootRelativePath(CORRUPT_DIGEST);

    expect(findSnapshotTarget(report, `${root}/schemas/missing.json`)).toBeUndefined();
    expect(findSnapshotTarget(report, `${root}/schemas`)).toBeDefined();
    expect(findSnapshotTarget(report, `${corruptRoot}/schemas/a.json`)).toBeUndefined();
    expect(findSnapshotTarget(report, `${root}/../escape`)).toBeUndefined();
    expect(findSnapshotTarget(report, `${root}\\schemas/a.json`)).toBeUndefined();
    expect(findSnapshotTarget(report, `/${root}/schemas/a.json`)).toBeUndefined();
    expect(findSnapshotTarget(report, `${root}/schemas:stream`)).toBeUndefined();
    expect(findSnapshotTarget(report, `${root}/schemas//a.json`)).toBeUndefined();
  });

  it("does not accept BLOCKED or project-config-invalid reports", async () => {
    const orphan = await readFixtureDependencies("root-m-orphan-lock");
    expect(orphan.configInvalid).toBe(true);
    expect(
      findSnapshotTarget(
        orphan,
        `.skill-studio/dependencies/6c28901c03fe3616d685cfc7256b8e1a9eae0e16a08d5e1c9676caf1ae3fbe11/orphan.json`,
      ),
    ).toBeUndefined();

    const empty: ScannedDependencyReport = {
      projectPath: "/project",
      status: "BLOCKED",
      configInvalid: false,
      dependencies: [
        {
          alias: "blocked-demo",
          kind: "schema-bundle",
          source: null,
          status: "BLOCKED",
          snapshotDigest: "sha256:bfce0070f4eebe21473142a0c5434e8447d21fcfad1668317b9ed2d16376b8da",
          resolvedRevision: null,
          files: [],
          diagnostic: {
            code: "LOCKED_SNAPSHOT_MISSING",
            message: "missing snapshot",
          },
        },
      ],
      diagnostics: [],
    };
    expect(
      findSnapshotTarget(
        empty,
        `.skill-studio/dependencies/bfce0070f4eebe21473142a0c5434e8447d21fcfad1668317b9ed2d16376b8da`,
      ),
    ).toBeUndefined();
    expect(isSnapshotStorePath(".skill-studio/dependencies/a")).toBe(true);
    expect(isSnapshotStorePath(".skill-studio/other")).toBe(true);
    expect(isSnapshotStorePath("skills/alpha")).toBe(false);
  });
});

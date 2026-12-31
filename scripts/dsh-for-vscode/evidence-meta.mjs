/**
 * Evidence provenance collector shared by the FD-C-01 real-acceptance scripts.
 *
 * Every evidence file records the actual source commit, the built artifacts it was
 * produced from (sha256), the exact command, and the source-tree state at run time.
 * Evidence files themselves are excluded from the dirty check because they are the
 * output of the run (they are committed right after the run).
 *
 * No absolute local path is ever recorded: paths are repository-relative and
 * secrets/tokens are never part of this metadata.
 */

import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** Repository root, derived from this script's location (scripts/dsh-for-vscode/). */
export const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

// One aggregation implementation for every FD-C-01 evidence document (IR-05).
// The acceptance package scripts build the extension before running, so the
// compiled helper is available; test/host imports the same TypeScript source.
const require = createRequire(import.meta.url);
const evidenceStatus = require(
  path.join(repoRoot, "extensions", "dsh-for-vscode", "dist", "src", "evidence-status.js"),
);

/** Count step statuses and apply the PARTIAL/FAIL/PASS rule. */
export function summarizeEvidenceStatuses(statuses) {
  return evidenceStatus.summarizeEvidenceStatuses(statuses);
}

/** Count step objects (`{ status }`) or raw status strings with the same rule. */
export function summarizeEvidenceSteps(steps) {
  return evidenceStatus.summarizeEvidenceStatuses(
    (steps ?? []).map((entry) =>
      typeof entry === "string"
        ? entry
        : entry && typeof entry === "object"
          ? entry.status
          : "NOT_RUN",
    ),
  );
}

/** Paths that are run output, not source state. */
const EVIDENCE_PREFIX = "extensions/dsh-for-vscode/evidence/";
/** Default build artifacts covered by the hash manifest. */
export const DEFAULT_ARTIFACTS = ["extensions/dsh-for-vscode/dist"];

function git(args, options = {}) {
  try {
    const output = execFileSync("git", args, { cwd: repoRoot, encoding: "utf8" });
    return options.trim === false ? output : output.trim();
  } catch {
    return "";
  }
}

function sha256File(file) {
  return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
}

/** Recursively list regular files under a directory (stable order). */
function listFiles(directory) {
  const out = [];
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) out.push(...listFiles(absolute));
    else if (entry.isFile()) out.push(absolute);
  }
  return out.sort();
}

function artifactEntry(absolute) {
  return {
    path: path.relative(repoRoot, absolute).replaceAll("\\", "/"),
    sha256: sha256File(absolute),
    bytes: fs.statSync(absolute).size,
  };
}

/**
 * Collect provenance for one real-acceptance run.
 *
 * @param {{ command?: string, artifacts?: string[], extra?: Record<string, unknown> }} options
 */
export function collectEvidenceMeta(options = {}) {
  const commit = git(["rev-parse", "HEAD"]);
  const branch = git(["rev-parse", "--abbrev-ref", "HEAD"]);
  // Keep the leading status space: porcelain lines are `XY PATH` and stripping it
  // would shift the path by one character (making the evidence filter miss).
  const status = git(["status", "--porcelain"], { trim: false });
  const allDirty =
    status === ""
      ? []
      : status
          .split(/\r?\n/u)
          .map((line) => line.replace(/\s+$/u, ""))
          .filter(Boolean);
  const dirtySource = allDirty.filter((line) => {
    const raw = line.slice(3);
    const file = (raw.startsWith('"') ? raw.slice(1, -1) : raw).replaceAll("\\\\", "/");
    return !file.startsWith(EVIDENCE_PREFIX);
  });
  const artifacts = [];
  for (const entry of options.artifacts ?? DEFAULT_ARTIFACTS) {
    const absolute = path.join(repoRoot, entry);
    if (!fs.existsSync(absolute)) continue;
    if (fs.statSync(absolute).isDirectory()) {
      for (const file of listFiles(absolute)) artifacts.push(artifactEntry(file));
    } else {
      artifacts.push(artifactEntry(absolute));
    }
  }
  return {
    command: options.command ?? null,
    recordedAt: new Date().toISOString(),
    source: { commit, branch },
    worktree: {
      dirty: dirtySource.length > 0,
      dirtyFileCount: dirtySource.length,
      dirtyFiles: dirtySource.slice(0, 40),
      evidenceOutputsExcluded: true,
    },
    artifacts,
    ...(options.extra ?? {}),
  };
}

#!/usr/bin/env node
/**
 * Read-only inventory of a real DSH managed profile for the profile-cache POC.
 *
 * It never prints file contents, credentials, session data or absolute machine
 * paths. Symlinks/junctions are recorded but never traversed.
 *
 * Usage (PowerShell):
 *   node scripts/dsh-for-vscode/profile-layout-inspect.mjs \
 *     --dsh-home "$env:TEMP\\dsh-profile-poc\\source-home" \
 *     --profile skillstudio \
 *     --allowed-link-root "$env:LOCALAPPDATA\\Programs\\Microsoft VS Code\\resources\\app\\extensions"
 */

import fs from "node:fs";
import path from "node:path";

function parseArgs(argv) {
  const result = {};
  for (let index = 2; index < argv.length; index += 1) {
    const key = argv[index];
    if (!key.startsWith("--")) throw new Error(`unexpected argument: ${key}`);
    const value = argv[index + 1];
    if (typeof value !== "string" || value.startsWith("--")) {
      throw new Error(`missing value for ${key}`);
    }
    result[key.slice(2)] = value;
    index += 1;
  }
  return result;
}

function canonical(value) {
  try {
    return fs.realpathSync.native(value);
  } catch {
    return path.resolve(value);
  }
}

function sameOrInside(candidate, root) {
  const child = canonical(candidate);
  const parent = canonical(root);
  const normalize = (value) => (process.platform === "win32" ? value.toLowerCase() : value);
  const normalizedChild = normalize(child);
  const normalizedParent = normalize(parent);
  return (
    normalizedChild === normalizedParent ||
    normalizedChild.startsWith(
      normalizedParent.endsWith(path.sep) ? normalizedParent : normalizedParent + path.sep,
    )
  );
}

function safeRelative(value, root) {
  const relative = path.relative(root, value).split(path.sep).join("/");
  return relative === "" ? "." : relative;
}

function isExcluded(relative) {
  return relative
    .split("/")
    .some((part) =>
      /^(?:\.credentials(?:\.|$)|credentials\.ya?ml$|session(?:s)?$|tokens?$|identity\.patch\.yml$|credentials\.patch\.yml$|model\.patch\.yml$|cordis\.patch\.yml$)$/iu.test(
        part,
      ),
    );
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

function classifyTarget(target, dshHome, allowedRoot) {
  const exists = fs.existsSync(target);
  if (!exists) return { exists: false, targetClass: "missing" };
  if (sameOrInside(target, dshHome)) {
    return {
      exists: true,
      targetClass: "inside-dsh-home",
      relative: safeRelative(canonical(target), canonical(dshHome)),
    };
  }
  if (allowedRoot && sameOrInside(target, allowedRoot)) {
    return {
      exists: true,
      targetClass: "inside-allowed-resource-root",
      relative: safeRelative(canonical(target), canonical(allowedRoot)),
    };
  }
  return { exists: true, targetClass: "external" };
}

function inventory(root, dshHome, allowedRoot) {
  const entries = [];
  const symlinks = [];
  let fileCount = 0;
  let directoryCount = 0;
  let regularFileBytes = 0;

  function walk(directory) {
    let children;
    try {
      children = fs.readdirSync(directory, { withFileTypes: true });
    } catch {
      entries.push({ path: safeRelative(directory, root), type: "unreadable" });
      return;
    }
    children.sort((left, right) => left.name.localeCompare(right.name));
    for (const child of children) {
      const absolute = path.join(directory, child.name);
      const relative = safeRelative(absolute, root);
      if (isExcluded(relative)) {
        entries.push({ path: relative, type: "excluded-sensitive-name" });
        continue;
      }
      let stats;
      try {
        stats = fs.lstatSync(absolute);
      } catch {
        entries.push({ path: relative, type: "unreadable" });
        continue;
      }
      if (stats.isSymbolicLink()) {
        let rawTarget = "";
        let resolvedTarget = "";
        try {
          rawTarget = fs.readlinkSync(absolute);
          resolvedTarget = path.resolve(path.dirname(absolute), rawTarget);
        } catch {
          // A broken or inaccessible link remains visible in the inventory.
        }
        const target = resolvedTarget
          ? classifyTarget(resolvedTarget, dshHome, allowedRoot)
          : { exists: false, targetClass: "unreadable" };
        const item = { path: relative, type: "symlink-or-junction", ...target };
        entries.push(item);
        symlinks.push(item);
      } else if (stats.isDirectory()) {
        directoryCount += 1;
        entries.push({ path: relative, type: "directory" });
        walk(absolute);
      } else if (stats.isFile()) {
        fileCount += 1;
        regularFileBytes += stats.size;
        entries.push({ path: relative, type: "file", bytes: stats.size });
      } else {
        entries.push({ path: relative, type: "other" });
      }
    }
  }

  walk(root);
  return { entries, symlinks, fileCount, directoryCount, regularFileBytes };
}

const args = parseArgs(process.argv);
const dshHomeArg = args["dsh-home"];
if (!dshHomeArg) throw new Error("--dsh-home is required");
const dshHome = path.resolve(dshHomeArg);
const profileName = args.profile || "skillstudio";
const profileDirectory = path.join(dshHome, "profiles", profileName);
const manifestPath = path.join(profileDirectory, "package.json");
if (!fs.existsSync(manifestPath)) {
  throw new Error(`profile manifest not found for profile ${profileName}`);
}
const allowedRoot = args["allowed-link-root"] ? path.resolve(args["allowed-link-root"]) : null;
const manifest = readJson(manifestPath);
if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) {
  throw new Error("profile package.json is not a valid JSON object");
}

const dependencies =
  manifest.dependencies && typeof manifest.dependencies === "object" ? manifest.dependencies : {};
const linkDependencies = Object.entries(dependencies)
  .filter(([, value]) => typeof value === "string" && value.startsWith("link:"))
  .map(([name, value]) => {
    const rawTarget = value.slice("link:".length).trim();
    const resolved = path.isAbsolute(rawTarget)
      ? path.resolve(rawTarget)
      : path.resolve(profileDirectory, rawTarget);
    return {
      package: name,
      ...classifyTarget(resolved, dshHome, allowedRoot),
    };
  });

const profileInventory = inventory(profileDirectory, dshHome, allowedRoot);
const homeInventory = inventory(dshHome, dshHome, allowedRoot);
const output = {
  schema: 1,
  kind: "dsh-profile-layout-inventory",
  generatedAt: new Date().toISOString(),
  environment: { platform: process.platform, node: process.version },
  dshHome: "<dsh-home>",
  profile: profileName,
  manifest: {
    name: typeof manifest.name === "string" ? manifest.name : null,
    version: typeof manifest.version === "string" ? manifest.version : null,
    dependencyNames: Object.keys(dependencies).sort(),
    selectedBundles: Array.isArray(manifest.dsh?.profile?.bundles)
      ? manifest.dsh.profile.bundles.filter((entry) => typeof entry === "string").sort()
      : [],
    linkDependencies,
  },
  profileInventory: {
    fileCount: profileInventory.fileCount,
    directoryCount: profileInventory.directoryCount,
    regularFileBytes: profileInventory.regularFileBytes,
    symlinks: profileInventory.symlinks,
    entries: profileInventory.entries,
  },
  dshHomeInventory: {
    fileCount: homeInventory.fileCount,
    directoryCount: homeInventory.directoryCount,
    regularFileBytes: homeInventory.regularFileBytes,
    symlinks: homeInventory.symlinks,
    entries: homeInventory.entries,
  },
  exclusions: "credential, session, token and instance-overlay names are not inventoried",
};

const json = `${JSON.stringify(output, null, 2)}\n`;
if (args.output) {
  const outputPath = path.resolve(args.output);
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, json, { encoding: "utf8", flag: "wx" });
  process.stdout.write(`Wrote sanitized inventory: ${path.basename(outputPath)}\n`);
} else {
  process.stdout.write(json);
}

#!/usr/bin/env node
/**
 * Windows-only POC: copy a prepared isolated DSH_HOME, atomically publish it,
 * then boot DSH from the clone and verify both bundled plugins in __DSH_BOOT__.
 *
 * This accepts only the temporary source-home created by profile-cache-prepare.mjs.
 * It never reads or writes the user's own DSH_HOME and never prints launch tokens.
 */

import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  buildDshWebArgs,
  buildSpawnArgs,
  parseLaunchLine,
} from "../../extensions/dsh-for-vscode/dist/src/instance/launcher.js";

const PROFILE = "skillstudio";
const EXPECTED_DSH_VERSION = "0.2.2-rc.5";
const PACKAGES = ["@skill-studio-next/dsh-theme", "@skill-studio-next/ca-mode"];

function parseArgs(argv) {
  const result = {};
  for (let i = 2; i < argv.length; i += 1) {
    const key = argv[i];
    const value = argv[i + 1];
    if (!key?.startsWith("--") || !value || value.startsWith("--")) {
      throw new Error("expected --name value arguments");
    }
    result[key.slice(2)] = value;
    i += 1;
  }
  return result;
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

function isInside(candidate, parent) {
  const child = path.resolve(candidate).toLowerCase();
  const ancestor = path.resolve(parent).toLowerCase();
  return (
    child === ancestor ||
    child.startsWith(ancestor.endsWith(path.sep) ? ancestor : ancestor + path.sep)
  );
}

function getManifest(home) {
  const file = path.join(home, "profiles", PROFILE, "package.json");
  if (!fs.existsSync(file)) throw new Error("profile manifest is missing");
  const manifest = readJson(file);
  if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) {
    throw new Error("profile manifest is not a JSON object");
  }
  return manifest;
}

function validateProfile(home, extensionPath) {
  const manifest = getManifest(home);
  const deps =
    manifest.dependencies && typeof manifest.dependencies === "object" ? manifest.dependencies : {};
  const bundles = Array.isArray(manifest.dsh?.profile?.bundles) ? manifest.dsh.profile.bundles : [];
  const resourceRoot = path.join(extensionPath, "resources", "b-plugins");
  const result = [];
  for (const packageName of PACKAGES) {
    const spec = deps[packageName];
    if (typeof spec !== "string" || !spec.startsWith("link:")) {
      throw new Error(`native link dependency missing for ${packageName}`);
    }
    if (!bundles.includes(packageName)) {
      throw new Error(`plugin is not selected in profile: ${packageName}`);
    }
    const rawTarget = spec.slice(5).trim();
    const target = path.isAbsolute(rawTarget)
      ? path.resolve(rawTarget)
      : path.resolve(home, "profiles", PROFILE, rawTarget);
    const folder = packageName.endsWith("dsh-theme") ? "dsh-theme" : "ca-mode";
    const expected = path.join(resourceRoot, folder);
    if (!fs.existsSync(target) || !fs.existsSync(expected)) {
      throw new Error(`plugin link target does not exist for ${packageName}`);
    }
    if (
      fs.realpathSync.native(target).toLowerCase() !==
      fs.realpathSync.native(expected).toLowerCase()
    ) {
      throw new Error(
        `plugin link does not resolve to installed extension resource: ${packageName}`,
      );
    }
    const pluginManifest = readJson(path.join(target, "package.json"));
    if (pluginManifest.name !== packageName) {
      throw new Error(`plugin resource package identity mismatch: ${packageName}`);
    }
    result.push({
      packageName: packageName,
      selected: true,
      linkTargetExists: true,
      extensionResourceMatches: true,
      version: pluginManifest.version || null,
    });
  }
  return {
    packages: result,
    manifestName: manifest.name || null,
    manifestVersion: manifest.version || null,
  };
}

function walkLinks(rootPath) {
  const links = [];
  function walk(directory) {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const absolute = path.join(directory, entry.name);
      const stats = fs.lstatSync(absolute);
      if (stats.isSymbolicLink()) {
        const raw = fs.readlinkSync(absolute);
        links.push({
          relative: path.relative(rootPath, absolute),
          raw: raw,
          resolved: path.resolve(path.dirname(absolute), raw),
          absolute: path.isAbsolute(raw),
        });
      } else if (stats.isDirectory()) {
        walk(absolute);
      }
    }
  }
  walk(rootPath);
  return links;
}

function verifyCopiedLinks(sourceHome, cloneHome) {
  const links = walkLinks(sourceHome);
  const failures = [];
  for (const link of links) {
    const copied = path.join(cloneHome, link.relative);
    try {
      if (!fs.lstatSync(copied).isSymbolicLink()) {
        failures.push({ path: link.relative, reason: "copied-entry-not-link" });
        continue;
      }
    } catch {
      failures.push({ path: link.relative, reason: "link-missing" });
      continue;
    }
    const copiedTarget = path.resolve(path.dirname(copied), fs.readlinkSync(copied));
    if (!fs.existsSync(copiedTarget)) {
      failures.push({ path: link.relative, reason: "target-missing" });
      continue;
    }
    const expectedTarget = isInside(link.resolved, sourceHome)
      ? path.join(cloneHome, path.relative(sourceHome, link.resolved))
      : link.resolved;
    if (
      fs.realpathSync.native(copiedTarget).toLowerCase() !==
      fs.realpathSync.native(expectedTarget).toLowerCase()
    ) {
      failures.push({ path: link.relative, reason: "target-not-preserved" });
    }
  }
  if (failures.length) {
    throw new Error(`invalid copied links: ${JSON.stringify(failures.slice(0, 20))}`);
  }
  return { count: links.length, allTargetsExist: true };
}

function restoreCopiedLinks(sourceHome, cloneHome, links) {
  for (const link of links) {
    const copied = path.join(cloneHome, link.relative);
    const target = isInside(link.resolved, sourceHome)
      ? path.join(cloneHome, path.relative(sourceHome, link.resolved))
      : link.resolved;
    const targetStats = fs.statSync(target);
    fs.rmSync(copied, { recursive: true, force: true });
    fs.symlinkSync(target, copied, targetStats.isDirectory() ? "junction" : "file");
  }
}

function copyAtomic(sourceHome, stagingHome, cloneHome) {
  if (fs.existsSync(stagingHome) || fs.existsSync(cloneHome)) {
    throw new Error("staging or clone destination already exists; refusing overwrite");
  }
  const links = walkLinks(sourceHome);
  try {
    fs.cpSync(sourceHome, stagingHome, {
      recursive: true,
      dereference: true,
      preserveTimestamps: true,
      errorOnExist: true,
      force: false,
    });
    fs.renameSync(stagingHome, cloneHome);
    restoreCopiedLinks(sourceHome, cloneHome, links);
    if (!fs.existsSync(path.join(cloneHome, "profiles", PROFILE, "package.json"))) {
      throw new Error("atomic publish did not produce a complete profile");
    }
    return verifyCopiedLinks(sourceHome, cloneHome);
  } catch (error) {
    fs.rmSync(stagingHome, { recursive: true, force: true });
    fs.rmSync(cloneHome, { recursive: true, force: true });
    throw error;
  }
}

function bootEntriesFromHtml(html) {
  const marker = html.indexOf("__DSH_BOOT__");
  if (marker < 0) return null;
  const equals = html.indexOf("=", marker);
  const start = html.indexOf("{", equals);
  if (equals < 0 || start < 0) return null;
  let depth = 0;
  let quoted = false;
  let escaped = false;
  for (let i = start; i < html.length; i += 1) {
    const ch = html[i];
    if (quoted) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') quoted = false;
      continue;
    }
    if (ch === '"') quoted = true;
    else if (ch === "{") depth += 1;
    else if (ch === "}") {
      depth -= 1;
      if (depth === 0) {
        try {
          const parsed = JSON.parse(html.slice(start, i + 1));
          if (!Array.isArray(parsed.entries)) return null;
          return parsed.entries
            .filter((entry) => entry && typeof entry.id === "string")
            .map((entry) => entry.id);
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

function stopChild(child) {
  return new Promise((resolve) => {
    if (!child.pid) {
      resolve();
      return;
    }
    const killer = spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], {
      windowsHide: true,
      stdio: "ignore",
    });
    killer.once("close", () => resolve());
    killer.once("error", () => resolve());
    setTimeout(resolve, 5000).unref();
  });
}

async function bootAndVerify(launcher, cloneHome) {
  const args = buildDshWebArgs({ profile: PROFILE, port: 0 });
  const command = buildSpawnArgs({ command: launcher, args: [], label: "pinned-dsh" }, args, {
    platform: process.platform,
  });
  const child = spawn(command.file, command.args, {
    cwd: cloneHome,
    env: { ...process.env, DSH_HOME: cloneHome },
    windowsHide: true,
    windowsVerbatimArguments: command.windowsVerbatimArguments,
    stdio: ["ignore", "pipe", "pipe"],
  });
  let stdout = "";
  let stderr = "";
  let launch = null;
  let launchError = null;
  let settled = false;
  const started = Date.now();
  const timer = setTimeout(() => {
    if (!settled) {
      settled = true;
      launchError = new Error("DSH launch URL timeout (45 seconds)");
    }
  }, 45000);
  child.stdout.on("data", (chunk) => {
    stdout += chunk.toString();
    if (!settled) {
      launch = parseLaunchLine(stdout);
      if (launch) {
        settled = true;
        clearTimeout(timer);
      }
    }
  });
  child.stderr.on("data", (chunk) => {
    stderr += chunk.toString();
  });
  child.once("error", (error) => {
    if (!settled) {
      settled = true;
      launchError = error;
      clearTimeout(timer);
    }
  });
  child.once("close", (code) => {
    if (!settled) {
      settled = true;
      launchError = new Error(
        `DSH exited before launch URL (code ${String(code)}): ${stderr.slice(-1000)}`,
      );
      clearTimeout(timer);
    }
  });
  while (!settled) await new Promise((resolve) => setTimeout(resolve, 100));
  if (!launch) {
    await stopChild(child);
    throw launchError || new Error("DSH did not launch");
  }

  const launchedAt = Date.now();
  let lastError = null;
  const deadline = Date.now() + 30000;
  try {
    while (Date.now() < deadline) {
      try {
        let requestUrl = launch.url;
        let cookie = "";
        let response;
        for (let redirect = 0; redirect < 5; redirect += 1) {
          response = await fetch(requestUrl, {
            redirect: "manual",
            headers: launch.token
              ? { authorization: `Bearer ${launch.token}`, ...(cookie ? { cookie } : {}) }
              : cookie
                ? { cookie }
                : {},
            signal: AbortSignal.timeout(5000),
          });
          if (response.status < 300 || response.status >= 400) break;
          const location = response.headers.get("location");
          if (!location) break;
          const setCookies = response.headers.getSetCookie?.() ?? [];
          const receivedCookies = setCookies.map((value) => value.split(";", 1)[0]).filter(Boolean);
          if (receivedCookies.length)
            cookie = [cookie, ...receivedCookies].filter(Boolean).join("; ");
          requestUrl = new URL(location, requestUrl).href;
        }
        if (!response?.ok) throw new Error(`boot document HTTP ${response?.status ?? "unknown"}`);
        const html = await response.text();
        const entries = bootEntriesFromHtml(html);
        if (entries) {
          const missing = PACKAGES.filter((name) => !entries.includes(name));
          if (missing.length) {
            throw new Error(`boot document missing plugin entries: ${missing.join(", ")}`);
          }
          return {
            launchMs: launchedAt - started,
            bootDocumentMs: Date.now() - launchedAt,
            httpStatus: response.status,
            entryCount: entries.length,
            loadedPackages: PACKAGES,
          };
        }
        throw new Error("served HTML has no parseable __DSH_BOOT__");
      } catch (error) {
        lastError = error;
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
    }
    throw new Error(`boot document verification timed out: ${String(lastError || "unknown")}`);
  } finally {
    await stopChild(child);
  }
}

async function probeVersion(launcher, dshHome) {
  const command = buildSpawnArgs(
    { command: launcher, args: [], label: "pinned-dsh" },
    ["--version"],
    {
      platform: process.platform,
    },
  );
  const child = spawn(command.file, command.args, {
    cwd: dshHome,
    env: { ...process.env, DSH_HOME: dshHome },
    windowsHide: true,
    windowsVerbatimArguments: command.windowsVerbatimArguments,
    stdio: ["ignore", "pipe", "pipe"],
  });
  return await new Promise((resolve, reject) => {
    let output = "";
    child.stdout.on("data", (chunk) => {
      output += chunk.toString();
    });
    child.stderr.on("data", (chunk) => {
      output += chunk.toString();
    });
    child.once("error", reject);
    child.once("close", (code) => resolve({ code, output }));
  });
}

async function main() {
  if (process.platform !== "win32") throw new Error("Windows-only acceptance");
  const args = parseArgs(process.argv);
  if (!args["source-dsh-home"] || !args.launcher || !args["extension-path"]) {
    throw new Error("required: --source-dsh-home, --launcher, --extension-path");
  }
  const sourceHome = path.resolve(args["source-dsh-home"]);
  const launcher = path.resolve(args.launcher);
  const extensionPath = path.resolve(args["extension-path"]);
  if (!fs.existsSync(sourceHome) || !fs.existsSync(launcher) || !fs.existsSync(extensionPath)) {
    throw new Error("source DSH_HOME, launcher or extension path does not exist");
  }
  const runRoot = path.dirname(sourceHome);
  if (
    path.basename(sourceHome) !== "source-home" ||
    !path.basename(runRoot).startsWith("ssn-profile-cache-poc-") ||
    !isInside(
      sourceHome,
      process.env.SSN_POC_TEMP_ROOT ? path.resolve(process.env.SSN_POC_TEMP_ROOT) : os.tmpdir(),
    )
  ) {
    throw new Error("source must be the isolated source-home produced by profile-cache-prepare");
  }
  const extensionManifest = readJson(path.join(extensionPath, "package.json"));
  if (
    extensionManifest.publisher + "." + extensionManifest.name !==
    "odango-chan.skill-studio-dsh"
  ) {
    throw new Error("extension path is not the installed SKILL Studio DSH extension");
  }
  const version = await probeVersion(launcher, sourceHome);
  if (version.code !== 0 || !version.output.includes(EXPECTED_DSH_VERSION)) {
    throw new Error("pinned DSH version check failed");
  }

  const sourceValidation = validateProfile(sourceHome, extensionPath);
  // Measure the prepared source profile as the baseline using the same real DSH
  // launcher, boot-document probe, and plugin assertions as the cloned profile.
  const sourceColdBoot = await bootAndVerify(launcher, sourceHome);
  const sourceWarmBoot = await bootAndVerify(launcher, sourceHome);

  const cloneHome = path.join(runRoot, "clone-home");
  const stagingHome = path.join(runRoot, "clone-home.staging-" + randomUUID());
  const copyStarted = Date.now();
  const linkValidation = copyAtomic(sourceHome, stagingHome, cloneHome);
  const copyMs = Date.now() - copyStarted;
  const cloneValidation = validateProfile(cloneHome, extensionPath);
  const cloneColdBoot = await bootAndVerify(launcher, cloneHome);
  const cloneWarmBoot = await bootAndVerify(launcher, cloneHome);

  const evidence = {
    schema: 1,
    kind: "dsh-profile-cache-clone-acceptance",
    generatedAt: new Date().toISOString(),
    environment: {
      platform: process.platform,
      node: process.version,
      dshVersion: EXPECTED_DSH_VERSION,
      extensionVersion: extensionManifest.version || null,
    },
    profile: PROFILE,
    timings: {
      profileCopyMs: copyMs,
      sourceColdHostLaunchMs: sourceColdBoot.launchMs,
      sourceColdBootDocumentMs: sourceColdBoot.bootDocumentMs,
      sourceWarmHostLaunchMs: sourceWarmBoot.launchMs,
      sourceWarmBootDocumentMs: sourceWarmBoot.bootDocumentMs,
      cloneColdHostLaunchMs: cloneColdBoot.launchMs,
      cloneColdBootDocumentMs: cloneColdBoot.bootDocumentMs,
      cloneWarmHostLaunchMs: cloneWarmBoot.launchMs,
      cloneWarmBootDocumentMs: cloneWarmBoot.bootDocumentMs,
    },
    sourceValidation: sourceValidation,
    cloneValidation: cloneValidation,
    linkValidation: linkValidation,
    boot: {
      sourceCold: sourceColdBoot,
      sourceWarm: sourceWarmBoot,
      cloneCold: cloneColdBoot,
      cloneWarm: cloneWarmBoot,
    },
    paths: {
      sourceHome: "<temporary-poc-root>/source-home",
      cloneHome: "<temporary-poc-root>/clone-home",
    },
  };
  const evidencePath = path.join(runRoot, "profile-cache-clone-acceptance.json");
  fs.writeFileSync(evidencePath, `${JSON.stringify(evidence, null, 2)}\n`, "utf8");
  process.stdout.write(
    "PASS: cloned DSH_HOME booted and both bundled plugins appeared in __DSH_BOOT__.\n",
  );
  process.stdout.write(`Profile copy: ${copyMs} ms\n`);
  process.stdout.write(
    `Source cold launch: ${sourceColdBoot.launchMs} ms; warm launch: ${sourceWarmBoot.launchMs} ms\n`,
  );
  process.stdout.write(
    `Clone cold launch: ${cloneColdBoot.launchMs} ms; warm launch: ${cloneWarmBoot.launchMs} ms\n`,
  );
  process.stdout.write(
    `Boot document checks: source cold ${sourceColdBoot.bootDocumentMs} ms, source warm ${sourceWarmBoot.bootDocumentMs} ms, clone cold ${cloneColdBoot.bootDocumentMs} ms, clone warm ${cloneWarmBoot.bootDocumentMs} ms\n`,
  );
  process.stdout.write(`Sanitized evidence: ${evidencePath}\n`);
  process.stdout.write("Source and clone are retained under the isolated temporary POC root.\n");
}

main().catch((error) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});

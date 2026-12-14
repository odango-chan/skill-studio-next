#!/usr/bin/env node
// Packages the evidence-only capture driver extension used by
// scripts/theme-vscode/capture-evidence.ps1. This is not a product build step.
//
// CLI: node scripts/theme-vscode/package-capture-driver.mjs [--root <dir>] [--out <file>]

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { DEFAULT_ROOT, resolveVsceCli } from "./package-theme.mjs";

const DEFAULT_OUT = "artifacts/theme-vscode/theme-capture-driver-0.0.0.vsix";

function parseArgs(argv) {
  const options = { root: DEFAULT_ROOT, out: undefined };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    const value = argv[index + 1];
    if (arg !== "--root" && arg !== "--out") throw new Error(`unknown argument: ${arg}`);
    if (!value) throw new Error(`${arg} requires a value`);
    if (arg === "--root") options.root = path.resolve(value);
    if (arg === "--out") options.out = path.resolve(value);
    index += 1;
  }
  return options;
}

export function packageCaptureDriver(root = DEFAULT_ROOT, outFile = undefined) {
  const fixture = path.join(root, "tests", "fixtures", "theme-vscode-driver");
  const out = outFile ?? path.join(root, DEFAULT_OUT);
  if (!existsSync(path.join(fixture, "package.json"))) {
    throw new Error(`capture driver fixture is missing: ${fixture}`);
  }
  mkdirSync(path.dirname(out), { recursive: true });
  const result = spawnSync(
    process.execPath,
    [resolveVsceCli(), "package", "--out", out, "--no-dependencies", "--allow-missing-repository"],
    { cwd: fixture, encoding: "utf8", timeout: 180000 },
  );
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(
      `packaging the capture driver failed:\n${result.stderr ?? ""}${result.stdout ?? ""}`,
    );
  }
  if (!existsSync(out)) throw new Error("capture driver VSIX was not produced");
  return { ok: true, vsix: out, bytes: readFileSync(out).length };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  try {
    const options = parseArgs(process.argv.slice(2));
    console.log(JSON.stringify(packageCaptureDriver(options.root, options.out), null, 2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}

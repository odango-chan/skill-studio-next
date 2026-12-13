// Shared helpers for the Stage 0 governance tests (node:test, no dependencies).

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const TESTS_DIR = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(TESTS_DIR, '..', '..');
export const FIXTURES_DIR = path.join(TESTS_DIR, 'fixtures');
export const SCRIPTS_DIR = path.join(REPO_ROOT, 'scripts', 'governance');

export function fixturePath(checkDir, fixtureName) {
  return path.join(FIXTURES_DIR, checkDir, fixtureName);
}

export function scriptPath(scriptName) {
  return path.join(SCRIPTS_DIR, scriptName);
}

/** Spawn a check script and parse its --json output. */
export function runCheck(scriptName, root, extraArgs = []) {
  const result = spawnSync(process.execPath, [scriptPath(scriptName), '--root', root, '--json', ...extraArgs], {
    encoding: 'utf8',
  });
  let json = null;
  let parseError = null;
  if (result.stdout && result.stdout.trim() !== '') {
    try {
      json = JSON.parse(result.stdout);
    } catch (error) {
      parseError = error;
    }
  }
  return {
    status: result.status,
    signal: result.signal,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
    json,
    parseError,
  };
}

/** Spawn a check script with arbitrary arguments (used for CLI-contract tests). */
export function runRaw(scriptName, args) {
  const result = spawnSync(process.execPath, [scriptPath(scriptName), ...args], { encoding: 'utf8' });
  return {
    status: result.status,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
  };
}

/** Violation codes in report order. */
export function violationCodes(run) {
  return (run.json?.violations ?? []).map((violation) => violation.code);
}

/** Warning codes in report order. */
export function warningCodes(run) {
  return (run.json?.warnings ?? []).map((warning) => warning.code);
}

/** Recursively list regular files under dir (absolute paths, sorted). */
export function listFilesRecursive(dir) {
  const results = [];
  const visit = (current) => {
    const entries = fs.readdirSync(current, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1));
    for (const entry of entries) {
      const abs = path.join(current, entry.name);
      if (entry.isDirectory()) visit(abs);
      else if (entry.isFile()) results.push(abs);
    }
  };
  visit(dir);
  return results;
}

/**
 * Snapshot a tree as a Map of relative path -> { size, content }.
 * The governance fixtures are small text files, so content is read as UTF-8.
 */
export function snapshotTree(rootDir) {
  const snapshot = new Map();
  for (const abs of listFilesRecursive(rootDir)) {
    const rel = path.relative(rootDir, abs).split(path.sep).join('/');
    const stat = fs.statSync(abs);
    snapshot.set(rel, { size: stat.size, content: fs.readFileSync(abs, 'utf8') });
  }
  return snapshot;
}

/** Assert that a snapshot did not change (same entries, same content, same size). */
export function assertSnapshotsEqual(actual, expected, label) {
  const actualEntries = [...actual.entries()];
  const expectedEntries = [...expected.entries()];
  if (JSON.stringify(actualEntries) !== JSON.stringify(expectedEntries)) {
    throw new Error(`${label}: files changed during the check run (${expectedEntries.length} -> ${actualEntries.length} entries)`);
  }
}

#!/usr/bin/env node
/**
 * Redaction helpers for the committed DSH host-acceptance evidence.
 *
 * The repository is public, so `host-verification.json` and the surrounding
 * evidence must never contain the local account name, the DSH installation path
 * or the checkout path. `verify-host.mjs` runs every evidence value through
 * `createRedactor()` before writing the JSON and refuses to write a payload that
 * still contains a leak (fail closed). The `--check` mode re-audits the files
 * that are already committed, so a future edit or a stale artifact is caught in
 * CI without needing an installed DSH host.
 *
 * Pure module: no DSH, no browser, no repository-wide scan.
 */
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(scriptDir, "../..");

/** Placeholders used in the committed evidence. */
export const PLACEHOLDERS = Object.freeze({
  dshInstallDir: "<DSH_INSTALL_DIR>",
  checkout: "<CHECKOUT>",
  pluginDir: "<CHECKOUT>/dsh/plugins/dsh-theme",
  userHome: "<USER_HOME>",
  tempHome: "<TEMP_DSH_HOME>",
  accessToken: "<REDACTED_TOKEN>",
  user: "<USER>",
});

/** The committed evidence files the `--check` mode audits. */
const EVIDENCE_FILES = [
  "dsh/plugins/dsh-theme/evidence/host-verification.json",
  "dsh/plugins/dsh-theme/evidence/verification-log.md",
  "dsh/plugins/dsh-theme/evidence/migration-matrix.md",
];

/** Convert Windows separators to forward slashes for placeholder text. */
function toPosix(value) {
  return value.replaceAll("\\", "/");
}

/** Escape a string for use inside a regular expression. */
function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
}

/**
 * Build a redactor for one verification run.
 *
 * `context` may carry `dshInstallDir`, `repoRoot`, `pluginDir`, `dshHome`,
 * `userHome` and `username`; missing values fall back to the current process.
 * Two runs on the same machine may use different roots (the script path and the
 * DSH installation), so every root is registered explicitly.
 */
export function createRedactor(context = {}) {
  const replacements = [];
  const add = (value, placeholder) => {
    if (typeof value !== "string" || value.length === 0) return;
    const variants = new Set([value, toPosix(value), value.replaceAll("/", "\\")]);
    for (const variant of variants) replacements.push([variant, placeholder]);
  };
  add(context.pluginDir, PLACEHOLDERS.pluginDir);
  add(context.repoRoot ?? repoRoot, PLACEHOLDERS.checkout);
  add(context.dshInstallDir, PLACEHOLDERS.dshInstallDir);
  add(context.dshHome, PLACEHOLDERS.tempHome);
  const userHome = context.userHome ?? process.env.USERPROFILE ?? homedir();
  add(userHome, PLACEHOLDERS.userHome);
  // Longest first so a child path is replaced before its parent root.
  replacements.sort((left, right) => right[0].length - left[0].length);
  const username = typeof context.username === "string" ? context.username : "";
  const usernamePattern =
    username.length >= 4 ? new RegExp(`\\b${escapeRegExp(username)}\\b`, "gu") : null;

  /** Redact one evidence value (string, array, object or scalar) recursively. */
  return function redact(value) {
    if (typeof value === "string") {
      let text = value;
      for (const [needle, placeholder] of replacements) {
        text = text.split(needle).join(placeholder);
      }
      text = text.replace(/([?&]token=)[^&\s"']+/gu, `$1${PLACEHOLDERS.accessToken}`);
      // Fallback for any other user-profile path that was not registered above.
      text = text.replace(/[A-Za-z]:[\\/]+Users[\\/]+[^\\/\s"',;]+/gu, PLACEHOLDERS.userHome);
      text = text.replace(/\/home\/[^/\s"',;]+/gu, PLACEHOLDERS.userHome);
      text = text.replace(/\/Users\/[^/\s"',;]+/gu, PLACEHOLDERS.userHome);
      if (usernamePattern !== null) text = text.replace(usernamePattern, PLACEHOLDERS.user);
      return text;
    }
    if (Array.isArray(value)) return value.map(redact);
    if (value !== null && typeof value === "object") {
      const redacted = {};
      for (const [key, entry] of Object.entries(value)) redacted[key] = redact(entry);
      return redacted;
    }
    return value;
  };
}

/**
 * Find every leftover local-path leak in a text value.
 *
 * Returns a list of `{ reason, sample }` entries; an empty list means the text
 * is safe to publish. This is intentionally conservative: any user-profile path
 * (Windows or POSIX) and the registered roots count as leaks.
 */
export function findLeaks(text, context = {}) {
  const leaks = [];
  const inspect = (reason, pattern) => {
    for (const match of text.matchAll(pattern)) {
      leaks.push({ reason, sample: match[0] });
    }
  };
  const roots = [
    ["dshInstallDir", context.dshInstallDir],
    ["repoRoot", context.repoRoot ?? repoRoot],
    ["pluginDir", context.pluginDir],
    ["dshHome", context.dshHome],
    ["userHome", context.userHome ?? process.env.USERPROFILE ?? homedir()],
  ];
  for (const [label, root] of roots) {
    if (typeof root !== "string" || root.length < 4) continue;
    for (const variant of new Set([root, toPosix(root)])) {
      if (text.includes(variant)) leaks.push({ reason: `${label} path present`, sample: variant });
    }
  }
  if (typeof context.username === "string" && context.username.length >= 4) {
    inspect("username present", new RegExp(`\\b${escapeRegExp(context.username)}\\b`, "gu"));
  }
  inspect("user-profile path present", /[A-Za-z]:[\\/]+Users[\\/]+/gu);
  inspect("POSIX home path present", /(?:\/home\/|\/Users\/)(?!<)[^/\s"',;]+/gu);
  inspect("ASAR installation path present", /app\.asar/gu);
  inspect("access token present", /[?&]token=(?!<REDACTED_TOKEN>)[^&\s"']+/gu);
  return leaks;
}

/** Read every committed evidence file that must stay redacted. */
function readEvidenceFiles() {
  return EVIDENCE_FILES.map((relative) => ({
    relative,
    text: readFileSync(resolve(repoRoot, relative), "utf8"),
  }));
}

/** Audit the committed evidence and report the result; used by `--check`. */
function checkCommittedEvidence() {
  const context = {
    dshInstallDir: process.env.DSH_INSTALL_DIR,
    userHome: process.env.USERPROFILE,
    username: process.env.USERNAME ?? process.env.USER,
  };
  const files = readEvidenceFiles();
  let failures = 0;
  for (const file of files) {
    const leaks = findLeaks(file.text, context);
    if (leaks.length === 0) continue;
    failures += 1;
    process.stderr.write(`evidence leak in ${file.relative}:\n`);
    for (const leak of leaks.slice(0, 10)) {
      process.stderr.write(`  ${leak.reason}: ${leak.sample}\n`);
    }
  }
  const evidence = JSON.parse(files[0].text);
  const requiredChecks = [
    [
      "environment.dshInstallDir",
      () => evidence.environment?.dshInstallDir === PLACEHOLDERS.dshInstallDir,
    ],
    [
      "commands[install]",
      () => String(evidence.commands?.[0]?.command ?? "").includes(PLACEHOLDERS.pluginDir),
    ],
    [
      "checks[TH-B-01].actual",
      () => String(evidence.checks?.[0]?.actual ?? "").includes(`link:${PLACEHOLDERS.pluginDir}`),
    ],
  ];
  for (const [label, verify] of requiredChecks) {
    if (!verify()) {
      failures += 1;
      process.stderr.write(`evidence placeholder missing in ${EVIDENCE_FILES[0]}: ${label}\n`);
    }
  }
  if (failures > 0) {
    process.stderr.write(`evidence redaction: FAIL (${failures} problem(s))\n`);
    process.exitCode = 1;
    return;
  }
  process.stdout.write(
    `evidence redaction: OK (${files.length} files, placeholders intact, no local paths)\n`,
  );
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.includes("--check")) {
    checkCommittedEvidence();
  } else {
    process.stderr.write("usage: node scripts/theme-plugin/evidence-redaction.mjs --check\n");
    process.exitCode = 2;
  }
}

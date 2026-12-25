#!/usr/bin/env node
/**
 * Summarize Round-3 shared-Host "hot" startup scenarios from the product probe:
 *   - VS Code Reload
 *   - Open Folder
 *   - Reconnect to the already-running DSH
 *
 * Each run directory has evidence.json (harness timeline) and startup-a.jsonl
 * (product P01–P10 + C01 marks). Product marks are produced inside the
 * Extension Host / Webview / DSH client; harness triggers are only used to
 * bound the cycle, never to fill in a product timestamp.
 */
import fs from "node:fs";
import path from "node:path";

const root = process.argv[2] || path.join(process.cwd(), "artifacts/round3/perf-lifecycle");

const readJson = (file) => {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
};
const readMarks = (file) => {
  try {
    return fs
      .readFileSync(file, "utf8")
      .split(/\r?\n/u)
      .filter((line) => line.trim() !== "")
      .map((line) => JSON.parse(line));
  } catch {
    return [];
  }
};
const ms = (iso) => (typeof iso === "string" ? Date.parse(iso) : Number.NaN);

function firstAtOrAfter(marks, point, at) {
  return marks.find((mark) => mark.point === point && mark.at >= at) ?? null;
}

/**
 * Anchor chain for the reload/open-folder cycles: the shell is rendered twice
 * (before and after the adapter exists), so P04/P05 can interleave. We keep
 * those raw marks in the probe but use only the monotonic anchors here:
 * P01 -> P02 -> P03 -> P06 -> P07 -> P08 -> P09 -> P10 (plus the C01 boundary).
 */
function chain(marks, startAt, hasP01) {
  const picked = {};
  let cursor = startAt;
  if (hasP01) {
    const p01 = firstAtOrAfter(marks, "P01", startAt);
    if (p01 === null) return picked;
    picked.P01 = p01.at;
    cursor = p01.at;
  }
  for (const point of ["P02", "P03", "P06", "P07", "P08", "P09", "P10"]) {
    const hit = firstAtOrAfter(marks, point, cursor);
    if (hit === null) continue;
    picked[point] = hit.at;
    cursor = hit.at;
  }
  const p06 = picked.P06;
  if (p06 !== undefined) {
    const p04 = marks.filter((mark) => mark.point === "P04" && mark.at < p06);
    picked.P04 = p04.length > 0 ? p04[p04.length - 1].at : undefined;
    const p05 = marks.find(
      (mark) => mark.point === "P05" && mark.at >= (picked.P01 ?? startAt) && mark.at < p06,
    );
    picked.P05 = p05?.at;
  }
  return picked;
}

function metricsFor(chainMarks, c01At) {
  const m = {};
  const seg = (a, b) =>
    chainMarks[a] !== undefined && chainMarks[b] !== undefined
      ? chainMarks[b] - chainMarks[a]
      : null;
  m.productP01ToP02 = seg("P01", "P02");
  m.productP02ToP03 = seg("P02", "P03");
  m.productP03ToP06 = seg("P03", "P06");
  m.productP06ToP07 = seg("P06", "P07");
  m.productP07ToP08 = seg("P07", "P08");
  m.productP08ToP09 = seg("P08", "P09");
  m.productP09ToP10 = seg("P09", "P10");
  m.productP01ToP09 =
    chainMarks.P01 !== undefined && chainMarks.P09 !== undefined
      ? chainMarks.P09 - chainMarks.P01
      : null;
  m.productP01ToP10 =
    chainMarks.P01 !== undefined && chainMarks.P10 !== undefined
      ? chainMarks.P10 - chainMarks.P01
      : null;
  m.productP03ToP09 =
    chainMarks.P03 !== undefined && chainMarks.P09 !== undefined
      ? chainMarks.P09 - chainMarks.P03
      : null;
  m.productC01ToP09 = c01At === null ? null : chainMarks.P09 - c01At;
  m.productC01ToP10 = c01At === null ? null : chainMarks.P10 - c01At;
  return m;
}

function analyzeRun(dir) {
  const evidence = readJson(path.join(dir, "evidence.json"));
  if (!evidence) return null;
  const timeline = new Map();
  for (const event of evidence.timeline ?? []) {
    if (!timeline.has(event.event)) timeline.set(event.event, ms(event.at));
  }
  const marks = readMarks(path.join(dir, "startup-a.jsonl")).sort((a, b) => a.at - b.at);
  if (marks.length === 0) return null;

  const reloadTrigger = timeline.get("perf.reload.trigger");
  const openTrigger = timeline.get("perf.open-folder.trigger");
  const reconnectTrigger = timeline.get("perf.reconnect.trigger");
  const run = { dir: path.basename(dir), scenarios: {} };

  // Reload: first P01 after the reload trigger, before the Open Folder trigger.
  if (Number.isFinite(reloadTrigger)) {
    const p01 = firstAtOrAfter(marks, "P01", reloadTrigger);
    if (p01 !== null && p01.at < (openTrigger ?? Infinity)) {
      const ch = chain(marks, p01.at, true);
      const c01 = marks.find(
        (mark) => mark.point === "C01" && mark.at >= p01.at && mark.at <= (ch.P02 ?? Infinity),
      );
      const m = metricsFor(ch, c01?.at ?? null);
      m.harnessReloadTriggerToP09 = ch.P09 - reloadTrigger;
      m.harnessReloadTriggerToP10 = ch.P10 - reloadTrigger;
      run.scenarios.reload = m;
    }
  }

  // Open Folder: the P01 of the final Extension Host (the last P01 before the
  // P09 that follows the Open Folder trigger) through its P10.
  if (Number.isFinite(openTrigger)) {
    const end = Number.isFinite(reconnectTrigger) ? reconnectTrigger : Infinity;
    const p09 = firstAtOrAfter(marks, "P09", openTrigger);
    if (p09 !== null && p09.at < end) {
      const prior = marks.filter((mark) => mark.point === "P01" && mark.at <= p09.at);
      const p01 = prior[prior.length - 1];
      const ch = chain(marks, p01.at, true);
      const c01 = marks.find(
        (mark) => mark.point === "C01" && mark.at >= p01.at && mark.at <= (ch.P02 ?? Infinity),
      );
      const m = metricsFor(ch, c01?.at ?? null);
      m.harnessOpenFolderTriggerToP09 = ch.P09 - openTrigger;
      m.harnessOpenFolderTriggerToP10 = ch.P10 - openTrigger;
      m.productOpenFolderActivationToP09 = ch.P09 - p01.at;
      m.productOpenFolderActivationToP10 = ch.P10 - p01.at;
      run.scenarios.openFolder = m;
    }
  }

  // Reconnect: C01 after the reconnect trigger, then the chain from that point.
  if (Number.isFinite(reconnectTrigger)) {
    const c01 = firstAtOrAfter(marks, "C01", reconnectTrigger);
    if (c01 !== null) {
      const ch = chain(marks, c01.at, false);
      const m = metricsFor(ch, c01.at);
      m.harnessReconnectTriggerToP09 = ch.P09 - reconnectTrigger;
      m.harnessReconnectTriggerToP10 = ch.P10 - reconnectTrigger;
      run.scenarios.reconnect = m;
    }
  }
  return run;
}

function stats(values) {
  const clean = values.filter((v) => typeof v === "number" && Number.isFinite(v));
  if (clean.length === 0) return { n: 0, min: null, median: null, max: null, values: [] };
  const sorted = [...clean].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const median =
    sorted.length % 2 === 1 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
  return { n: clean.length, min: sorted[0], median, max: sorted[sorted.length - 1], values: clean };
}

const runDirs = fs
  .readdirSync(root, { withFileTypes: true })
  .filter((entry) => entry.isDirectory() && /^run-/u.test(entry.name))
  .map((entry) => path.join(root, entry.name))
  .sort();
const runs = runDirs.map(analyzeRun).filter(Boolean);
const summary = { root, runs: runs.length, scenarios: {} };
for (const scenario of ["reload", "openFolder", "reconnect"]) {
  const names = new Set();
  for (const run of runs) {
    for (const key of Object.keys(run.scenarios[scenario] ?? {})) names.add(key);
  }
  summary.scenarios[scenario] = {};
  for (const name of names) {
    summary.scenarios[scenario][name] = stats(runs.map((run) => run.scenarios[scenario]?.[name]));
  }
}
fs.writeFileSync(
  path.join(root, "summary.json"),
  `${JSON.stringify({ ...summary, raw: runs }, null, 2)}\n`,
  "utf8",
);
const lines = [`startup perf cycles — ${runs.length} runs`, "min / median / max (ms), n", ""];
for (const scenario of ["reload", "openFolder", "reconnect"]) {
  lines.push(scenario);
  for (const [name, value] of Object.entries(summary.scenarios[scenario])) {
    lines.push(
      `  ${name.padEnd(40)} ${String(value.min).padStart(6)} / ${String(value.median).padStart(6)} / ${String(value.max).padStart(6)}   n=${value.n}`,
    );
  }
  lines.push("");
}
fs.writeFileSync(path.join(root, "summary.txt"), `${lines.join("\n")}\n`, "utf8");
process.stdout.write(`${lines.join("\n")}\n`);

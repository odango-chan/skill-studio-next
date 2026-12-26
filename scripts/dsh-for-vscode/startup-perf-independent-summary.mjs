#!/usr/bin/env node
/**
 * Summarize independent-Host cold/warm startup probe runs.
 *
 * Each run-* directory has startup.jsonl from the product P01–P10 probe. The
 * first P01 cycle is the cold start (the extension starts its own DSH Host);
 * the second P01 cycle is the warm start after "Developer: Reload Window"
 * (the extension adopts the already-running Host; P02.detail.started === false).
 */
import fs from "node:fs";
import path from "node:path";

const root = process.argv[2] || path.join(process.cwd(), "artifacts/round3/perf-independent-warm");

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

function cycleFrom(marks, startIndex, endIndex) {
  const slice = marks.slice(startIndex, endIndex);
  const picked = {};
  for (const mark of slice) {
    if (picked[mark.point] === undefined) picked[mark.point] = mark;
  }
  const c01 = slice.find((mark) => mark.point === "C01");
  const out = {
    P01: picked.P01?.at,
    P02: picked.P02?.at,
    P03: picked.P03?.at,
    P06: picked.P06?.at,
    P07: picked.P07?.at,
    P08: picked.P08?.at,
    P09: picked.P09?.at,
    P10: picked.P10?.at,
    C01: c01?.at,
    p02Detail: picked.P02?.detail ?? null,
    P04Count: slice.filter((mark) => mark.point === "P04").length,
    P05Count: slice.filter((mark) => mark.point === "P05").length,
  };
  return out;
}

const metricsFor = (cycle) => {
  const seg = (a, b) =>
    cycle[a] !== undefined && cycle[b] !== undefined ? cycle[b] - cycle[a] : null;
  return {
    P01ToP02: seg("P01", "P02"),
    P02ToP03: seg("P02", "P03"),
    P03ToP06: seg("P03", "P06"),
    P06ToP07: seg("P06", "P07"),
    P07ToP08: seg("P07", "P08"),
    P08ToP09: seg("P08", "P09"),
    P09ToP10: seg("P09", "P10"),
    P01ToP09: seg("P01", "P09"),
    P01ToP10: seg("P01", "P10"),
    C01ToP09: seg("C01", "P09"),
    hostStarted: cycle.p02Detail?.started ?? null,
    hostInstanceId: cycle.p02Detail?.instanceId ?? null,
  };
};

function stats(values) {
  const clean = values.filter((v) => typeof v === "number" && Number.isFinite(v));
  if (clean.length === 0) return { n: 0, min: null, median: null, max: null, values: [] };
  const sorted = [...clean].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const median =
    sorted.length % 2 === 1 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
  return { n: clean.length, min: sorted[0], median, max: sorted[sorted.length - 1], values: clean };
}

const runs = fs
  .readdirSync(root, { withFileTypes: true })
  .filter((entry) => entry.isDirectory() && /^run-/u.test(entry.name))
  .map((entry) => entry.name)
  .sort()
  .map((name) => {
    const marks = readMarks(path.join(root, name, "startup.jsonl"));
    const starts = marks
      .map((mark, index) => (mark.point === "P01" ? index : -1))
      .filter((i) => i >= 0);
    if (starts.length < 2) return null;
    const cold = cycleFrom(marks, starts[0], starts[1]);
    const warm = cycleFrom(marks, starts[1], marks.length);
    return {
      run: name,
      cold: metricsFor(cold),
      warm: metricsFor(warm),
      warmAdopted: warm.p02Detail?.started === false,
    };
  })
  .filter(Boolean);

const summary = { root, runs: runs.length, cold: {}, warm: {} };
for (const phase of ["cold", "warm"]) {
  const names = new Set();
  for (const run of runs) for (const key of Object.keys(run[phase])) names.add(key);
  for (const name of names) {
    if (name === "hostStarted" || name === "hostInstanceId") continue;
    summary[phase][name] = stats(runs.map((run) => run[phase][name]));
  }
  summary[phase].warmAdoptedCount = runs.filter((run) => run.warmAdopted).length;
}
fs.writeFileSync(
  path.join(root, "summary.json"),
  `${JSON.stringify({ ...summary, raw: runs }, null, 2)}\n`,
  "utf8",
);
const lines = [
  `independent Host startup — ${runs.length} runs (cold + warm reload)`,
  "min / median / max (ms), n",
  "",
];
for (const phase of ["cold", "warm"]) {
  lines.push(phase);
  for (const [name, value] of Object.entries(summary[phase])) {
    if (typeof value !== "object") continue;
    lines.push(
      `  ${name.padEnd(16)} ${String(value.min).padStart(6)} / ${String(value.median).padStart(6)} / ${String(value.max).padStart(6)}   n=${value.n}`,
    );
  }
  lines.push(`  warmAdopted=${summary[phase].warmAdoptedCount}`);
  lines.push("");
}
fs.writeFileSync(path.join(root, "summary.txt"), `${lines.join("\n")}\n`, "utf8");
process.stdout.write(`${lines.join("\n")}\n`);

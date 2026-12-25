#!/usr/bin/env node
/**
 * Summarize Round-3 product-side startup probe runs (P01–P10) plus the
 * harness-observed timeline, and report min / median / max over the samples.
 *
 * Input: a directory containing run-* subdirectories. Each run has:
 *   evidence.json         (shared-host harness evidence with `timeline`)
 *   startup-a.jsonl       (product probe marks for window A)
 *   startup-b.jsonl       (product probe marks for window B)
 *
 * Product marks are wall-clock epoch ms produced inside the Extension Host,
 * Webview shell and framed DSH client. Harness events are recorded separately
 * and never enter the product segments.
 */
import fs from "node:fs";
import path from "node:path";

const root = process.argv[2] || path.join(process.cwd(), "artifacts/round3/perf-shared");
const outJson = path.join(root, "summary.json");
const outText = path.join(root, "summary.txt");

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}
function readMarks(file) {
  try {
    return fs
      .readFileSync(file, "utf8")
      .split(/\r?\n/u)
      .filter((line) => line.trim() !== "")
      .map((line) => JSON.parse(line));
  } catch {
    return [];
  }
}
const ms = (iso) => (typeof iso === "string" ? Date.parse(iso) : Number.NaN);
const diff = (a, b) => (Number.isFinite(a) && Number.isFinite(b) ? a - b : null);

function firstMark(marks, point) {
  return marks.find((mark) => mark.point === point) ?? null;
}

function analyzeRun(dir) {
  const evidence = readJson(path.join(dir, "evidence.json"));
  if (!evidence) return null;
  const timeline = new Map();
  for (const event of evidence.timeline ?? []) {
    if (!timeline.has(event.event)) timeline.set(event.event, ms(event.at));
  }
  const result = { dir: path.basename(dir), windows: {} };
  for (const label of ["a", "b"]) {
    const marks = readMarks(path.join(dir, `startup-${label}.jsonl`));
    const byPoint = {};
    for (const point of [
      "P01",
      "P02",
      "P03",
      "P04",
      "P05",
      "P06",
      "P07",
      "P08",
      "P09",
      "P10",
      "C01",
    ]) {
      byPoint[point] = firstMark(marks, point)?.at ?? null;
    }
    const t = (name) => timeline.get(`window.${label}.${name}`) ?? null;
    const p = byPoint;
    const metrics = {
      activationToHostAvailable: diff(p.P02, p.P01),
      hostAvailableToAdapterReady: diff(p.P03, p.P02),
      adapterReadyToWebviewHtmlReady: diff(p.P04, p.P03),
      webviewHtmlReadyToIframeNavStart: diff(p.P05, p.P04),
      iframeNavStartToClientBootstrap: diff(p.P06, p.P05),
      clientBootstrapToReactMounted: diff(p.P07, p.P06),
      reactMountedToComposerVisible: diff(p.P08, p.P07),
      composerVisibleToInteractive: diff(p.P09, p.P08),
      composerInteractiveToWorkspaceSessionReady: diff(p.P10, p.P09),
      productActivationToInteractive: diff(p.P09, p.P01),
      productActivationToReady: diff(p.P10, p.P01),
      productConnectRequestToInteractive: diff(p.P09, p.C01),
      productHostAvailableToInteractive: diff(p.P09, p.P02),
      harnessOpenChatToInteractive: diff(p.P09, t("open-chat-command")),
      harnessAdapterReadyToDshTarget: diff(t("dsh-target"), t("adapter-ready")),
      harnessDshTargetToWorkspacePrebound: diff(t("workspace-prebound"), t("dsh-target")),
      harnessSpawnToDraftTyped: diff(t("draft-typed"), t("spawned")),
      harnessWorkbenchReadyToOpenChat: diff(t("open-chat-command"), t("workbench-ready")),
      harnessOpenChatToAdapterReady: diff(t("adapter-ready"), t("open-chat-command")),
      harnessComposerVisibleToWorkspacePrebound: diff(
        t("workspace-prebound"),
        t("composer-visible"),
      ),
      amplificationAdapterToDshTarget:
        diff(t("dsh-target"), t("adapter-ready")) === null || diff(p.P06, p.P03) === null
          ? null
          : diff(t("dsh-target"), t("adapter-ready")) - diff(p.P06, p.P03),
      amplificationDshTargetToReady:
        diff(t("workspace-prebound"), t("dsh-target")) === null || diff(p.P10, p.P06) === null
          ? null
          : diff(t("workspace-prebound"), t("dsh-target")) - diff(p.P10, p.P06),
    };
    result.windows[label] = {
      marks: byPoint,
      harness: {
        spawned: t("spawned"),
        workbenchReady: t("workbench-ready"),
        openChatCommand: t("open-chat-command"),
        adapterReady: t("adapter-ready"),
        shellTarget: t("shell-target"),
        dshTarget: t("dsh-target"),
        composerVisible: t("composer-visible"),
        modalCheck: t("modal-check"),
        workspacePrebound: t("workspace-prebound"),
        draftTyped: t("draft-typed"),
      },
      metrics,
    };
  }
  return result;
}

function stats(values) {
  const clean = values.filter((v) => typeof v === "number" && Number.isFinite(v));
  if (clean.length === 0) return { n: 0, min: null, median: null, max: null, values: [] };
  const sorted = [...clean].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const median =
    sorted.length % 2 === 1 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
  return {
    n: clean.length,
    min: sorted[0],
    median,
    max: sorted[sorted.length - 1],
    values: clean,
  };
}

const runDirs = fs
  .readdirSync(root, { withFileTypes: true })
  .filter((entry) => entry.isDirectory() && /^run-/u.test(entry.name))
  .map((entry) => path.join(root, entry.name))
  .sort();

const runs = runDirs.map(analyzeRun).filter(Boolean);
const summary = { root, runs: runs.length, windows: {} };
for (const label of ["a", "b"]) {
  const metricNames = new Set();
  for (const run of runs)
    for (const key of Object.keys(run.windows[label].metrics)) metricNames.add(key);
  summary.windows[label] = {};
  for (const name of metricNames) {
    summary.windows[label][name] = stats(runs.map((run) => run.windows[label].metrics[name]));
  }
}

fs.writeFileSync(outJson, `${JSON.stringify({ ...summary, raw: runs }, null, 2)}\n`, "utf8");

const lines = [
  `startup perf summary — ${runs.length} runs`,
  "Each value: min / median / max (ms), n",
  "",
];
for (const label of ["a", "b"]) {
  lines.push(`window ${label}`);
  for (const [name, value] of Object.entries(summary.windows[label])) {
    lines.push(
      `  ${name.padEnd(42)} ${String(value.min).padStart(6)} / ${String(value.median).padStart(6)} / ${String(value.max).padStart(6)}   n=${value.n}`,
    );
  }
  lines.push("");
}
fs.writeFileSync(outText, `${lines.join("\n")}\n`, "utf8");
process.stdout.write(`${lines.join("\n")}\n`);

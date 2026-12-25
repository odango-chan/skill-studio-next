/**
 * Lightweight, opt-in startup timeline probe (P01–P10).
 *
 * Off by default: the probe is enabled only when the harness supplies
 * `SSN_STARTUP_PROBE_PATH` (a JSONL sink) or sets `SSN_STARTUP_PROBE=1`.
 * Disabled calls return immediately, so the production path pays one property
 * read per mark and never opens a file or starts a timer.
 *
 * Marks are wall-clock epoch milliseconds (`Date.now()`), which is comparable
 * across the Extension Host, the Webview shell and the framed DSH client on the
 * same machine. The harness records its own observation times separately; the
 * product timeline never contains CDP attach, polling, screenshot or focus wait
 * time.
 */

import fs from "node:fs";
import type { LogSink } from "../instance/contracts.js";

/** The ten product-side startup points. */
export const STARTUP_POINTS = Object.freeze({
  P01: "Extension Activation",
  P02: "DSH Host Available",
  P03: "Adapter Ready",
  P04: "Webview HTML Ready",
  P05: "iframe Navigation Start",
  P06: "DSH Client Bootstrap",
  P07: "React UI Mounted",
  P08: "Composer Visible",
  P09: "Composer Interactive",
  P10: "Workspace/Session Ready",
} as const);

export type StartupPoint = keyof typeof STARTUP_POINTS;

export type StartupMarkSource = "extension" | "webview" | "dsh-client" | "unknown";

export interface StartupMark {
  point: string;
  /** Epoch ms produced by the context that observed the state. */
  at: number;
  /** Epoch ms at which the Extension Host received the mark. */
  receivedAt: number;
  source: StartupMarkSource;
  pid: number;
  windowId: string | null;
  detail?: Record<string, unknown>;
}

export interface StartupProbe {
  readonly enabled: boolean;
  /** Record a point observed in the Extension Host itself. */
  mark(point: string, detail?: Record<string, unknown>): void;
  /** Record a point observed in the Webview shell or the framed DSH client. */
  markExternal(
    point: string,
    at: number,
    source: StartupMarkSource,
    detail?: Record<string, unknown>,
  ): void;
  /** In-memory view of the marks recorded by this Extension Host. */
  snapshot(): readonly StartupMark[];
}

export interface StartupProbeOptions {
  log: LogSink;
  windowId?: string | null;
  /** Explicit sink; defaults to `SSN_STARTUP_PROBE_PATH`. */
  sinkPath?: string | null;
  /** Explicit enable switch; defaults to sink-or-env presence. */
  enabled?: boolean;
}

export function createStartupProbe(options: StartupProbeOptions): StartupProbe {
  const sinkPath = (options.sinkPath ?? process.env.SSN_STARTUP_PROBE_PATH ?? "").trim();
  const enabled = options.enabled ?? (sinkPath !== "" || process.env.SSN_STARTUP_PROBE === "1");
  const windowId = options.windowId ?? null;
  const marks: StartupMark[] = [];
  let sinkFailureLogged = false;

  const append = (mark: StartupMark): void => {
    if (sinkPath === "") return;
    try {
      fs.appendFileSync(sinkPath, `${JSON.stringify(mark)}\n`, "utf8");
    } catch (error) {
      if (!sinkFailureLogged) {
        sinkFailureLogged = true;
        options.log("startup.probe.sink-failed", {
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
  };

  const record = (mark: StartupMark): void => {
    marks.push(mark);
    append(mark);
    options.log("startup.mark", {
      point: mark.point,
      at: mark.at,
      source: mark.source,
      ...(mark.detail === undefined ? {} : { detail: mark.detail }),
    });
  };

  if (!enabled) {
    return {
      enabled: false,
      mark: () => {},
      markExternal: () => {},
      snapshot: () => marks,
    };
  }

  return {
    enabled: true,
    mark(point: string, detail?: Record<string, unknown>): void {
      record({
        point,
        at: Date.now(),
        receivedAt: Date.now(),
        source: "extension",
        pid: process.pid,
        windowId,
        ...(detail === undefined ? {} : { detail }),
      });
    },
    markExternal(
      point: string,
      at: number,
      source: StartupMarkSource,
      detail?: Record<string, unknown>,
    ): void {
      const receivedAt = Date.now();
      record({
        point,
        at: Number.isFinite(at) ? at : receivedAt,
        receivedAt,
        source,
        pid: process.pid,
        windowId,
        ...(detail === undefined ? {} : { detail }),
      });
    },
    snapshot(): readonly StartupMark[] {
      return marks;
    },
  };
}

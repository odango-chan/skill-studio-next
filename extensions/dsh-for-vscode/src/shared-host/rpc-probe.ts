import { performance } from "node:perf_hooks";

function threadCpuUs(): number | null {
  try {
    const usage = (process as { threadCpuUsage?: () => NodeJS.CpuUsage }).threadCpuUsage?.();
    return usage ? usage.user + usage.system : null;
  } catch {
    return null;
  }
}

// Keep ordinary transport timestamps cheap. High-frequency loop sampling is
// opt-in, even for registration. A slow TCP connect is not slow RPC dispatch.
export const rpcDiagnostics = process.env.SSN_SHARED_HOST_RPC_DIAGNOSTICS === "1";

export function traceStartupRpc(method: string): boolean {
  return method === "register" || method === "ensure-window";
}

// Include the first and last partial timer intervals even if no tick ran.
// A pending timer gives a lower bound on lateness, not a completed sample.
export function startRpcProbe() {
  const start = performance.eventLoopUtilization();
  const cpu = threadCpuUs();
  const interval = 10;
  let last = performance.now();
  let maxMs: number | null = null;
  let ticks = 0;
  const timer = setInterval(() => {
    const now = performance.now();
    maxMs = Math.max(maxMs ?? 0, now - last - interval);
    last = now;
    ticks++;
  }, interval);
  timer.unref();
  const snapshot = () => {
    const pending = performance.now() - last - interval;
    const { active, idle } = performance.eventLoopUtilization(start);
    const current = threadCpuUs();
    return {
      ticks,
      maxMs: maxMs === null ? null : Math.round(maxMs),
      pendingMs: Math.max(0, Math.round(pending)),
      activeMs: Math.round(active),
      idleMs: Math.round(idle),
      threadCpuMs: cpu === null || current === null ? null : Math.round((current - cpu) / 1000),
    };
  };
  return { snapshot, disable: () => clearInterval(timer) };
}

export type RpcLoopTiming = ReturnType<ReturnType<typeof startRpcProbe>["snapshot"]>;

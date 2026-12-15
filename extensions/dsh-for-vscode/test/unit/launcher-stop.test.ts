/**
 * Launcher stop ownership tests (R1 / P1-01).
 *
 * The launcher owns a `ChildProcess` wrapper; on Windows the stop goes through
 * `taskkill /T` by PID. A raw PID is not an ownership proof once the wrapper has
 * exited (or is exiting) and the OS may have recycled it, so `stop()` must
 * re-verify the captured creation time before killing anything.
 */

import { describe, expect, it, vi } from "vitest";
import { PROBE_FAILED } from "../../src/instance/contracts.js";
import type { ProcessProbeAnswer } from "../../src/instance/contracts.js";
import { DshHostProcess } from "../../src/instance/launcher.js";
import { FakeChildProcess } from "./helpers.js";

const launcher = { command: "C:\\fake\\dsh.cmd", args: [], label: "fake" };

function makeHost(
  child: FakeChildProcess,
  probeProcess: (pid: number) => Promise<ProcessProbeAnswer>,
  killProcess?: (pid: number) => Promise<unknown>,
): DshHostProcess {
  return new DshHostProcess({
    platform: "win32",
    env: {},
    probeProcess,
    killProcess,
    spawnProcess: (() => {
      setImmediate(() => child.emitLaunch(54321));
      return child;
    }) as never,
  });
}

describe("DshHostProcess stop ownership", () => {
  it("refuses to kill a wrapper PID whose creation time changed", async () => {
    const child = new FakeChildProcess(4242);
    let probes = 0;
    const killProcess = vi.fn(async () => ({ ok: true, exitCode: 0 }));
    const host = makeHost(
      child,
      async (pid) => {
        probes += 1;
        return {
          pid,
          creationTime: probes === 1 ? "CT-A" : "CT-B",
          executablePath: "C:\\Windows\\cmd.exe",
        };
      },
      killProcess,
    );
    const launched = await host.start({ launcher, timeoutMs: 5000 });
    expect(launched.port).toBe(54321);

    const stopped = await host.stop({ gracefulMs: 10 });
    expect(stopped).toEqual({ stopped: false, reason: "identity-mismatch" });
    expect(killProcess).not.toHaveBeenCalled();
    expect(child.killed).toBe(false);
  });

  it("refuses to kill when the wrapper identity cannot be read", async () => {
    const child = new FakeChildProcess(4242);
    const killProcess = vi.fn(async () => ({ ok: true, exitCode: 0 }));
    const host = makeHost(child, async () => PROBE_FAILED, killProcess);
    await host.start({ launcher, timeoutMs: 5000 });

    const stopped = await host.stop({ gracefulMs: 10 });
    expect(stopped).toEqual({ stopped: false, reason: "identity-unknown" });
    expect(killProcess).not.toHaveBeenCalled();
    expect(child.killed).toBe(false);
  });

  it("kills the wrapper only after re-verifying the captured creation time", async () => {
    const child = new FakeChildProcess(4242);
    const killProcess = vi.fn(async () => {
      child.emitExit(0);
      return { ok: true, exitCode: 0 };
    });
    const host = makeHost(
      child,
      async (pid) => ({ pid, creationTime: "CT-A", executablePath: "C:\\Windows\\cmd.exe" }),
      killProcess,
    );
    await host.start({ launcher, timeoutMs: 5000 });

    const stopped = await host.stop({ gracefulMs: 50 });
    expect(stopped).toEqual({ stopped: true, reason: "stopped" });
    expect(killProcess).toHaveBeenCalledWith(4242);
  });

  it("treats a provably gone wrapper as already exited without killing anything", async () => {
    const child = new FakeChildProcess(4242);
    let probes = 0;
    const killProcess = vi.fn(async () => ({ ok: true, exitCode: 0 }));
    const host = makeHost(
      child,
      async (pid) => {
        probes += 1;
        if (probes === 1) {
          return { pid, creationTime: "CT-A", executablePath: "C:\\Windows\\cmd.exe" };
        }
        return null;
      },
      killProcess,
    );
    await host.start({ launcher, timeoutMs: 5000 });

    const stopped = await host.stop({ gracefulMs: 10 });
    expect(stopped).toEqual({ stopped: false, reason: "already-exited" });
    expect(killProcess).not.toHaveBeenCalled();
  });
});

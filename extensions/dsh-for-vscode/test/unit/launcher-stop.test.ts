/**
 * Launcher stop verification tests (R1 / P1-01 + RV-04).
 *
 * The launcher owns a `ChildProcess` wrapper; on Windows the stop goes through
 * `taskkill /T` by PID. Three separate facts must be established before `stop()`
 * may report success:
 *
 *  1. the wrapper PID is still the exact process this instance spawned
 *     (creation-time re-check);
 *  2. the wrapper handle actually exited;
 *  3. the DSH **service** is proven gone (no listener on the launch authority, or a
 *     listener whose command line embeds this instance directory was killed and
 *     disappeared).
 *
 * A successful `taskkill` exit code alone never proves any of (2) or (3).
 */

import { describe, expect, it, vi } from "vitest";
import type { ListenerFacts, ProcessProbeAnswer } from "../../src/instance/contracts.js";
import { PROBE_FAILED } from "../../src/instance/contracts.js";
import { DshHostProcess } from "../../src/instance/launcher.js";
import type { ListenerProbeFn } from "../../src/instance/probes.js";
import { FakeChildProcess } from "./helpers.js";

const launcher = { command: "C:\\fake\\dsh.cmd", args: [], label: "fake" };
const INSTANCE_DIR = "C:\\storage\\dsh-instances\\i1";

function listenerFacts(overrides: Partial<ListenerFacts> = {}): ListenerFacts {
  return {
    pid: 7777,
    creationTime: "CT-L",
    executablePath: "C:\\Program Files\\DeepSeek Harness\\dsh.exe",
    commandLine: `dsh --profile web --patch ${INSTANCE_DIR}\\credentials.patch.yml`,
    ...overrides,
  };
}

interface MakeHostOptions {
  probeProcess?: (pid: number) => Promise<ProcessProbeAnswer>;
  probeListener?: ListenerProbeFn;
  killProcess?: (pid: number) => Promise<unknown>;
  instanceDirectory?: string;
}

function makeHost(child: FakeChildProcess, options: MakeHostOptions = {}): DshHostProcess {
  return new DshHostProcess({
    platform: "win32",
    env: {},
    probeProcess:
      options.probeProcess ??
      (async (pid) => ({ pid, creationTime: "CT-A", executablePath: "C:\\Windows\\cmd.exe" })),
    probeListener: options.probeListener,
    killProcess: options.killProcess,
    spawnProcess: (() => {
      setImmediate(() => child.emitLaunch(54321));
      return child;
    }) as never,
  });
}

async function startHost(host: DshHostProcess, instanceDirectory = INSTANCE_DIR): Promise<void> {
  const started = await host.start({ launcher, timeoutMs: 5000, instanceDirectory });
  expect(started.port).toBe(54321);
}

describe("DshHostProcess stop ownership", () => {
  it("refuses to kill a wrapper PID whose creation time changed", async () => {
    const child = new FakeChildProcess(4242);
    let probes = 0;
    const killProcess = vi.fn(async () => ({ ok: true, exitCode: 0 }));
    const host = makeHost(child, {
      probeProcess: async (pid) => {
        probes += 1;
        return {
          pid,
          creationTime: probes === 1 ? "CT-A" : "CT-B",
          executablePath: "C:\\Windows\\cmd.exe",
        };
      },
      probeListener: async () => null,
      killProcess,
    });
    await startHost(host);

    const stopped = await host.stop({ gracefulMs: 10 });
    expect(stopped).toMatchObject({
      stopped: false,
      reason: "identity-mismatch",
      wrapperExited: false,
    });
    expect(killProcess).not.toHaveBeenCalled();
    expect(child.killed).toBe(false);
  });

  it("refuses to kill when the wrapper identity cannot be read", async () => {
    const child = new FakeChildProcess(4242);
    const killProcess = vi.fn(async () => ({ ok: true, exitCode: 0 }));
    const host = makeHost(child, {
      probeProcess: async () => PROBE_FAILED,
      probeListener: async () => null,
      killProcess,
    });
    await startHost(host);

    const stopped = await host.stop({ gracefulMs: 10 });
    expect(stopped).toMatchObject({
      stopped: false,
      reason: "identity-unknown",
      wrapperExited: false,
    });
    expect(killProcess).not.toHaveBeenCalled();
    expect(child.killed).toBe(false);
  });

  it("fences the wrapper stop behind the caller's claim predicate", async () => {
    const child = new FakeChildProcess(4242);
    const killProcess = vi.fn(async () => ({ ok: true, exitCode: 0 }));
    const host = makeHost(child, {
      killProcess,
      probeListener: async () => null,
    });
    await startHost(host);

    const stopped = await host.stop({ gracefulMs: 10, assertClaim: () => false });
    expect(stopped).toMatchObject({
      stopped: false,
      reason: "claim-lost",
      killRequested: false,
    });
    expect(killProcess).not.toHaveBeenCalled();
    expect(child.killed).toBe(false);
    expect(host.retainsContext).toBe(true);
  });

  it("stops before the service kill when the claim is lost after the wrapper kill", async () => {
    const child = new FakeChildProcess(4242);
    let claimHeld = true;
    const killProcess = vi.fn(async (pid: number) => {
      if (pid === 4242) {
        child.emitExit(0);
        claimHeld = false;
      }
      return { ok: true, exitCode: 0 };
    });
    const probeListener = vi.fn(async () => listenerFacts());
    const host = makeHost(child, { killProcess, probeListener });
    await startHost(host);

    const stopped = await host.stop({
      gracefulMs: 50,
      serviceConfirmMs: 20,
      assertClaim: () => claimHeld,
    });
    expect(stopped).toMatchObject({
      stopped: false,
      reason: "claim-lost",
      wrapperExited: true,
    });
    expect(killProcess).toHaveBeenCalledTimes(1);
    expect(killProcess).toHaveBeenCalledWith(4242);
    expect(probeListener).not.toHaveBeenCalled();
    expect(host.retainsContext).toBe(true);
  });
});

describe("DshHostProcess stop verifies the DSH service (RV-04)", () => {
  it("reports stopped only after wrapper exit AND a confirmed-gone service", async () => {
    const child = new FakeChildProcess(4242);
    const killProcess = vi.fn(async (pid: number) => {
      if (pid === 4242) child.emitExit(0);
      return { ok: true, exitCode: 0 };
    });
    const probeListener = vi.fn(async () => null);
    const host = makeHost(child, { killProcess, probeListener });
    await startHost(host);

    const stopped = await host.stop({ gracefulMs: 50, serviceConfirmMs: 20 });
    expect(stopped).toMatchObject({
      stopped: true,
      reason: "stopped",
      pid: 4242,
      killRequested: true,
      killOk: true,
      wrapperExited: true,
      serviceGone: true,
    });
    expect(killProcess).toHaveBeenCalledTimes(1);
    expect(killProcess).toHaveBeenCalledWith(4242);
    expect(probeListener).toHaveBeenCalledWith(54321);
  });

  it("does not report success when a verified service keeps listening after taskkill", async () => {
    const child = new FakeChildProcess(4242);
    const killProcess = vi.fn(async (pid: number) => {
      if (pid === 4242) child.emitExit(0);
      return { ok: true, exitCode: 0 };
    });
    // The listener stays alive: taskkill accepted the request but the service runs on.
    const host = makeHost(child, {
      killProcess,
      probeListener: async () => listenerFacts(),
    });
    await startHost(host);

    const stopped = await host.stop({ gracefulMs: 50, serviceConfirmMs: 0 });
    expect(stopped).toMatchObject({
      stopped: false,
      reason: "service-still-running",
      killRequested: true,
      killOk: true,
      wrapperExited: true,
      serviceGone: false,
    });
    // Wrapper first, then the verified service process.
    expect(killProcess).toHaveBeenNthCalledWith(1, 4242);
    expect(killProcess).toHaveBeenNthCalledWith(2, 7777);
    // Everything needed for a later re-verified stop is retained.
    expect(host.retainsContext).toBe(true);
    expect(host.launch).not.toBeNull();
  });

  it("does not report success when taskkill fails but the wrapper exits and the service runs on", async () => {
    const child = new FakeChildProcess(4242);
    const killProcess = vi.fn(async (pid: number) => {
      if (pid === 4242) child.emitExit(0);
      return { ok: false, exitCode: 1, error: "Access denied" };
    });
    const host = makeHost(child, {
      killProcess,
      probeListener: async () => listenerFacts(),
    });
    await startHost(host);

    const stopped = await host.stop({ gracefulMs: 50, serviceConfirmMs: 0 });
    expect(stopped).toMatchObject({
      stopped: false,
      reason: "service-still-running",
      killRequested: true,
      killOk: false,
      killExitCode: 1,
      wrapperExited: true,
      serviceGone: false,
    });
    expect(host.retainsContext).toBe(true);
  });

  it("keeps the context when taskkill fails and the wrapper never exits, then succeeds on retry", async () => {
    const child = new FakeChildProcess(4242);
    let killMode: "fail" | "ok" = "fail";
    const killProcess = vi.fn(async (pid: number) => {
      if (killMode === "fail") return { ok: false, exitCode: 1, error: "Access denied" };
      if (pid === 4242) child.emitExit(0);
      return { ok: true, exitCode: 0 };
    });
    const host = makeHost(child, {
      killProcess,
      probeListener: async () => null,
    });
    await startHost(host);

    const first = await host.stop({ gracefulMs: 10, serviceConfirmMs: 0 });
    expect(first).toMatchObject({
      stopped: false,
      reason: "kill-failed",
      killRequested: true,
      killOk: false,
      wrapperExited: false,
      serviceGone: null,
    });
    expect(host.retainsContext).toBe(true);

    killMode = "ok";
    const retried = await host.stop({ gracefulMs: 50, serviceConfirmMs: 0 });
    expect(retried).toMatchObject({
      stopped: true,
      reason: "stopped",
      killRequested: true,
      killOk: true,
      wrapperExited: true,
      serviceGone: true,
    });
    expect(host.retainsContext).toBe(false);
  });

  it("reports service-unconfirmed on a failed listener probe and succeeds on retry", async () => {
    const child = new FakeChildProcess(4242);
    const killProcess = vi.fn(async () => {
      child.emitExit(0);
      return { ok: true, exitCode: 0 };
    });
    const listener: ListenerFacts | null = null;
    let probeFailed = true;
    const host = makeHost(child, {
      killProcess,
      probeListener: async () => (probeFailed ? PROBE_FAILED : listener),
    });
    await startHost(host);

    const first = await host.stop({ gracefulMs: 50, serviceConfirmMs: 0 });
    expect(first).toMatchObject({
      stopped: false,
      reason: "service-unconfirmed",
      killRequested: true,
      killOk: true,
      wrapperExited: true,
      serviceGone: null,
    });
    expect(host.retainsContext).toBe(true);

    probeFailed = false;
    const retried = await host.stop({ gracefulMs: 50, serviceConfirmMs: 0 });
    expect(retried).toMatchObject({
      stopped: true,
      reason: "already-exited",
      killRequested: false,
      wrapperExited: true,
      serviceGone: true,
    });
    expect(host.retainsContext).toBe(false);
  });

  it("never kills an unverified listener and never treats it as our service exiting", async () => {
    const child = new FakeChildProcess(4242);
    const killProcess = vi.fn(async () => {
      child.emitExit(0);
      return { ok: true, exitCode: 0 };
    });
    const foreign = listenerFacts({
      commandLine: "dsh --profile web --patch C:\\some-other-install\\credentials.patch.yml",
    });
    const host = makeHost(child, {
      killProcess,
      probeListener: async () => foreign,
    });
    await startHost(host);

    const stopped = await host.stop({ gracefulMs: 50, serviceConfirmMs: 0 });
    expect(stopped).toMatchObject({
      stopped: false,
      reason: "service-unconfirmed",
      wrapperExited: true,
      serviceGone: null,
    });
    // Only the verified wrapper was killed; the foreign listener PID was not.
    expect(killProcess).toHaveBeenCalledTimes(1);
    expect(killProcess).toHaveBeenCalledWith(4242);
    expect(killProcess).not.toHaveBeenCalledWith(7777);
    expect(host.retainsContext).toBe(true);
  });

  it("treats a provably gone wrapper as already exited without killing anything", async () => {
    const child = new FakeChildProcess(4242);
    let probes = 0;
    const killProcess = vi.fn(async () => ({ ok: true, exitCode: 0 }));
    const host = makeHost(child, {
      probeProcess: async (pid) => {
        probes += 1;
        if (probes === 1) {
          return { pid, creationTime: "CT-A", executablePath: "C:\\Windows\\cmd.exe" };
        }
        return null;
      },
      probeListener: async () => null,
      killProcess,
    });
    await startHost(host);

    const stopped = await host.stop({ gracefulMs: 10, serviceConfirmMs: 0 });
    expect(stopped).toMatchObject({
      stopped: true,
      reason: "already-exited",
      killRequested: false,
      wrapperExited: true,
      serviceGone: true,
    });
    expect(killProcess).not.toHaveBeenCalled();
  });

  it("still verifies the service when the wrapper already exited at stop entry", async () => {
    const child = new FakeChildProcess(4242);
    let wrapperProbes = 0;
    const killProcess = vi.fn(async () => ({ ok: true, exitCode: 0 }));
    let listener: ListenerFacts | null = listenerFacts();
    const host = makeHost(child, {
      probeProcess: async (pid) => {
        wrapperProbes += 1;
        // Capture during start sees the wrapper; at stop it is provably gone.
        if (wrapperProbes === 1) {
          return { pid, creationTime: "CT-A", executablePath: "C:\\Windows\\cmd.exe" };
        }
        return null;
      },
      probeListener: async () => listener,
      killProcess,
    });
    await startHost(host);

    // Wrapper gone, but the service still serves on the launch authority: not stopped.
    const first = await host.stop({ gracefulMs: 10, serviceConfirmMs: 0 });
    expect(first).toMatchObject({
      stopped: false,
      reason: "service-still-running",
      killRequested: false,
      wrapperExited: true,
      serviceGone: false,
    });
    expect(killProcess).toHaveBeenCalledWith(7777);
    expect(host.retainsContext).toBe(true);

    // Retry: the verified listener is now gone, so the stop is confirmed.
    listener = null;
    const retried = await host.stop({ gracefulMs: 10, serviceConfirmMs: 0 });
    expect(retried).toMatchObject({
      stopped: true,
      reason: "already-exited",
      killRequested: false,
      wrapperExited: true,
      serviceGone: true,
    });
    expect(host.retainsContext).toBe(false);
  });
});

describe("DshHostProcess start failure context (IR-01)", () => {
  it("retains the stop context when the launcher exits before printing a launch URL", async () => {
    const child = new FakeChildProcess(4242);
    const killProcess = vi.fn(async () => ({ ok: true, exitCode: 0 }));
    const host = new DshHostProcess({
      platform: "win32",
      env: {},
      probeProcess: async (pid) => ({
        pid,
        creationTime: "CT-A",
        executablePath: "C:\\Windows\\cmd.exe",
      }),
      probeListener: async () => null,
      killProcess,
      spawnProcess: (() => {
        setImmediate(() => child.emitExit(1));
        return child;
      }) as never,
    });

    await expect(
      host.start({ launcher, timeoutMs: 5000, instanceDirectory: INSTANCE_DIR }),
    ).rejects.toThrow(/exited with code 1/);
    // Without a launch authority the service cannot be proven gone, so the
    // context must stay retained and no kill of an unknown service may happen.
    expect(host.retainsContext).toBe(true);
    expect(killProcess).not.toHaveBeenCalled();
    await expect(
      host.start({ launcher, timeoutMs: 100, instanceDirectory: INSTANCE_DIR }),
    ).rejects.toThrow(/unconfirmed stop context/);
  });
});

describe("DshHostProcess spawn lifecycle (IR-06)", () => {
  function spawnError(code: string, message: string): Error & { code?: string } {
    const error = new Error(message) as Error & { code?: string };
    error.code = code;
    return error;
  }

  it.each([
    ["ENOENT", "spawn ENOENT"],
    ["EACCES", "spawn EACCES"],
    ["EUNKNOWN", "spawn failed"],
  ])(
    "proves a never-started spawn (%s): releases context without waiting for exit or killing",
    async (code, message) => {
      const child = new FakeChildProcess(4242);
      const killProcess = vi.fn(async () => ({ ok: true, exitCode: 0 }));
      const probeListener = vi.fn(async () => null);
      const host = new DshHostProcess({
        platform: "win32",
        env: {},
        probeProcess: async (pid) => ({
          pid,
          creationTime: "CT-A",
          executablePath: "C:\\Windows\\cmd.exe",
        }),
        probeListener,
        killProcess,
        spawnProcess: (() => {
          setImmediate(() => child.emitSpawnFailure(spawnError(code, message)));
          return child;
        }) as never,
      });

      const startedAt = Date.now();
      await expect(
        host.start({ launcher, timeoutMs: 5000, instanceDirectory: INSTANCE_DIR }),
      ).rejects.toThrow(message);
      expect(Date.now() - startedAt).toBeLessThan(1500);
      expect(host.retainsContext).toBe(false);
      expect(host.snapshot().spawnResult).toBe("not-spawned");
      expect(killProcess).not.toHaveBeenCalled();
      expect(child.killed).toBe(false);
      expect(probeListener).not.toHaveBeenCalled();
    },
  );

  it("returns never-started for a synchronous failed spawn and allows the next start", async () => {
    let attempts = 0;
    const failed = new FakeChildProcess(4242);
    const launched = new FakeChildProcess(5555);
    const host = new DshHostProcess({
      platform: "win32",
      env: {},
      probeProcess: async (pid) => ({
        pid,
        creationTime: "CT-A",
        executablePath: "C:\\Windows\\cmd.exe",
      }),
      probeListener: async () => null,
      killProcess: vi.fn(async () => ({ ok: true, exitCode: 0 })),
      spawnProcess: (() => {
        attempts += 1;
        const child = attempts === 1 ? failed : launched;
        setImmediate(() => {
          if (attempts === 1) child.emitSpawnFailure(spawnError("ENOENT", "spawn ENOENT"));
          else child.emitLaunch(54322);
        });
        return child;
      }) as never,
    });

    await expect(
      host.start({ launcher, timeoutMs: 5000, instanceDirectory: INSTANCE_DIR }),
    ).rejects.toThrow("spawn ENOENT");
    expect(host.retainsContext).toBe(false);

    const started = await host.start({
      launcher,
      timeoutMs: 5000,
      instanceDirectory: INSTANCE_DIR,
    });
    expect(started.port).toBe(54322);
  });

  it("never treats a post-spawn error as never-started and still verifies the service", async () => {
    const child = new FakeChildProcess(4242);
    const probeListener = vi.fn(async () => PROBE_FAILED);
    const host = new DshHostProcess({
      platform: "win32",
      env: {},
      probeProcess: async (pid) => ({
        pid,
        creationTime: "CT-A",
        executablePath: "C:\\Windows\\cmd.exe",
      }),
      probeListener,
      killProcess: vi.fn(async () => ({ ok: true, exitCode: 0 })),
      spawnProcess: (() => {
        setImmediate(() => {
          child.emitLaunch(54321);
          child.emitError(spawnError("EIO", "post-spawn EIO"));
          child.emitExit(1);
        });
        return child;
      }) as never,
    });

    const started = await host.start({
      launcher,
      timeoutMs: 5000,
      instanceDirectory: INSTANCE_DIR,
    });
    expect(started.port).toBe(54321);
    await new Promise((resolve) => setImmediate(resolve));
    expect(host.snapshot().spawnResult).toBe("spawned");

    const stopped = await host.stop({ gracefulMs: 10, serviceConfirmMs: 0 });
    expect(stopped.reason).toBe("service-unconfirmed");
    expect(stopped.neverStarted).toBeUndefined();
    expect(probeListener).toHaveBeenCalledWith(54321);
    expect(host.retainsContext).toBe(true);
  });

  it("keeps the context and never kills when the spawn outcome cannot be determined", async () => {
    const child = new FakeChildProcess(0);
    const killProcess = vi.fn(async () => ({ ok: true, exitCode: 0 }));
    const host = new DshHostProcess({
      platform: "linux",
      env: {},
      probeProcess: async () => null,
      probeListener: async () => null,
      killProcess,
      spawnProcess: (() => {
        // An error without close/spawn cannot prove whether a process was created.
        setImmediate(() => child.emitError(spawnError("EIO", "spawn EIO")));
        return child;
      }) as never,
    });

    await expect(
      host.start({ launcher, timeoutMs: 5000, instanceDirectory: INSTANCE_DIR }),
    ).rejects.toThrow("spawn EIO");
    expect(host.snapshot().spawnResult).toBe("pending");
    expect(host.retainsContext).toBe(true);
    expect(killProcess).not.toHaveBeenCalled();
    expect(child.killed).toBe(false);
    await expect(
      host.start({ launcher, timeoutMs: 100, instanceDirectory: INSTANCE_DIR }),
    ).rejects.toThrow(/already running or has an unconfirmed stop context/);
  });

  it("settles promptly on a close-only child and keeps the outcome unknown (IR06-F01)", async () => {
    const child = new FakeChildProcess(4242);
    const killProcess = vi.fn(async () => ({ ok: true, exitCode: 0 }));
    const probeListener = vi.fn(async () => null);
    const host = new DshHostProcess({
      platform: "win32",
      env: {},
      probeProcess: async (pid) => ({
        pid,
        creationTime: "CT-A",
        executablePath: "C:\\Windows\\cmd.exe",
      }),
      probeListener,
      killProcess,
      spawnProcess: (() => {
        // Neither spawn, error nor exit: only close is emitted.
        setImmediate(() => child.emitClose(0, null));
        return child;
      }) as never,
    });

    const startedAt = Date.now();
    await expect(
      host.start({ launcher, timeoutMs: 5000, instanceDirectory: INSTANCE_DIR }),
    ).rejects.toThrow(/closed with code 0/);
    // Without close in the settled predicate this would wait gracefulMs (4 s).
    expect(Date.now() - startedAt).toBeLessThan(1500);
    expect(host.snapshot().spawnResult).toBe("unknown");
    expect(host.retainsContext).toBe(true);
    expect(killProcess).not.toHaveBeenCalled();
    expect(child.killed).toBe(false);
    expect(probeListener).not.toHaveBeenCalled();

    const stopped = await host.stop({ gracefulMs: 50 });
    expect(stopped).toMatchObject({
      stopped: false,
      reason: "spawn-outcome-unknown",
      killRequested: false,
      wrapperExited: false,
    });
    expect(stopped.neverStarted).toBeUndefined();
    expect(host.retainsContext).toBe(true);
    await expect(
      host.start({ launcher, timeoutMs: 100, instanceDirectory: INSTANCE_DIR }),
    ).rejects.toThrow(/already running or has an unconfirmed stop context/);
  });
});

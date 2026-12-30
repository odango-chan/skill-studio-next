import { once } from "node:events";
import { createServer } from "node:net";
import { describe, expect, it, vi } from "vitest";
import { PROBE_FAILED } from "../../src/instance/contracts.js";
import type { ExecFileFn } from "../../src/instance/probes.js";
import {
  platformProbes,
  probeProcessAlive,
  probeWindowsListener,
} from "../../src/instance/probes.js";

describe("platform probes", () => {
  it.runIf(process.platform === "linux")("reads Linux identity from procfs", async () => {
    const probe = platformProbes().process;
    const facts = await probe(process.pid, { includeCommandLine: true });
    expect(facts).toMatchObject({
      pid: process.pid,
      creationTime: expect.stringMatching(/^proc-start:\d+$/u),
      executablePath: expect.stringMatching(/.+/u),
      commandLine: expect.stringMatching(/.+/u),
    });
  });

  it("does not treat an unsupported platform as a missing process", async () => {
    const probes = platformProbes("aix");
    await expect(probes.process(process.pid)).resolves.toBe(PROBE_FAILED);
    await expect(probes.listener(4321)).resolves.toBe(PROBE_FAILED);
  });
});

describe("probeWindowsListener", () => {
  it("passes a port as data to the Windows helper and parses the service identity", async () => {
    let command = "";
    const execFile: ExecFileFn = (_file, args, _options, callback) => {
      command = args.join(" ");
      expect(_file).toMatch(/windows-host\.exe$/u);
      callback(
        null,
        "4321||2026-12-23T00:00:00.000Z||C:\\Program Files\\node.exe||node dsh --patch C:\\instance\\profile.yml",
        "",
      );
    };

    const result = await probeWindowsListener(43123, {
      platform: "win32",
      execFile,
    });

    expect(command).toBe("listener 43123");
    expect(result).toEqual({
      pid: 4321,
      creationTime: "2026-12-23T00:00:00.000Z",
      executablePath: "C:\\Program Files\\node.exe",
      commandLine: "node dsh --patch C:\\instance\\profile.yml",
    });
  });

  it("keeps a failed listener probe UNKNOWN rather than treating it as absent", async () => {
    const execFile: ExecFileFn = (_file, _args, _options, callback) => {
      callback(null, "PROBE_FAILED", "");
    };

    await expect(probeWindowsListener(43123, { platform: "win32", execFile })).resolves.toBe(
      PROBE_FAILED,
    );
  });

  it("treats a successful empty listener query as absent", async () => {
    const execFile: ExecFileFn = (_file, _args, _options, callback) => {
      callback(null, "MISSING", "");
    };

    await expect(probeWindowsListener(43123, { platform: "win32", execFile })).resolves.toBeNull();
  });

  it.runIf(process.platform === "win32")(
    "identifies the real process owning a loopback listener via the Windows TCP table",
    async () => {
      const server = createServer();
      try {
        server.listen(0, "127.0.0.1");
        await once(server, "listening");
        const address = server.address();
        if (!address || typeof address === "string") throw new Error("Missing TCP address");
        const result = await probeWindowsListener(address.port, {
          platform: "win32",
          timeoutMs: 20000,
        });
        expect(result).toMatchObject({
          pid: process.pid,
          creationTime: expect.stringMatching(/.+/),
          executablePath: expect.stringMatching(/.+/),
          commandLine: expect.stringMatching(/.+/),
        });
      } finally {
        server.close();
      }
    },
    30000,
  );
});

describe("probeProcessAlive", () => {
  it("uses the native PID existence check instead of starting PowerShell", async () => {
    const kill = vi.spyOn(process, "kill").mockReturnValue(true);
    try {
      await expect(probeProcessAlive(4321, { platform: "win32" })).resolves.toBe(true);
      expect(kill).toHaveBeenCalledWith(4321, 0);
    } finally {
      kill.mockRestore();
    }
  });

  it("preserves the tri-state result for missing, inaccessible and unknown PIDs", async () => {
    const kill = vi.spyOn(process, "kill");
    try {
      kill.mockImplementation(() => {
        throw Object.assign(new Error("missing"), { code: "ESRCH" });
      });
      await expect(probeProcessAlive(4321, { platform: "win32" })).resolves.toBe(false);

      kill.mockImplementation(() => {
        throw Object.assign(new Error("access denied"), { code: "EPERM" });
      });
      await expect(probeProcessAlive(4321, { platform: "win32" })).resolves.toBe(true);

      kill.mockImplementation(() => {
        throw Object.assign(new Error("probe failed"), { code: "EIO" });
      });
      await expect(probeProcessAlive(4321, { platform: "win32" })).resolves.toBeNull();
    } finally {
      kill.mockRestore();
    }
  });
});

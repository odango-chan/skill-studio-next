import { describe, expect, it, vi } from "vitest";
import type { ExecFileFn } from "../../src/instance/probes.js";
import { PROBE_FAILED } from "../../src/instance/contracts.js";
import { probeWindowsListener } from "../../src/instance/probes.js";

describe("probeWindowsListener", () => {
  it("uses the built-in netstat fallback and parses the listening service identity", async () => {
    let command = "";
    const execFile = vi.fn(((_file, args, _options, callback) => {
      command = args.join(" ");
      callback(null, "4321||2026-12-23T00:00:00.000Z||C:\\Program Files\\node.exe||node dsh --patch C:\\instance\\profile.yml", "");
    }) as unknown as ExecFileFn);

    const result = await probeWindowsListener(43123, {
      platform: "win32",
      execFile,
    });

    expect(command).toContain("Get-NetTCPConnection");
    expect(command).toContain("netstat.exe");
    expect(command).toContain("LISTENING");
    expect(result).toEqual({
      pid: 4321,
      creationTime: "2026-12-23T00:00:00.000Z",
      executablePath: "C:\\Program Files\\node.exe",
      commandLine: "node dsh --patch C:\\instance\\profile.yml",
    });
  });

  it("keeps a failed listener probe UNKNOWN rather than treating it as absent", async () => {
    const execFile = vi.fn(((_file, _args, _options, callback) => {
      callback(null, "PROBE_FAILED", "");
    }) as unknown as ExecFileFn);

    await expect(
      probeWindowsListener(43123, { platform: "win32", execFile }),
    ).resolves.toBe(PROBE_FAILED);
  });

  it("treats a successful empty listener query as absent", async () => {
    const execFile = vi.fn(((_file, _args, _options, callback) => {
      callback(null, "MISSING", "");
    }) as unknown as ExecFileFn);

    await expect(
      probeWindowsListener(43123, { platform: "win32", execFile }),
    ).resolves.toBeNull();
  });
});

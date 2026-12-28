import { afterEach, describe, expect, it, vi } from "vitest";
import { probeProcessAlive } from "../../src/instance/probes.js";

describe("probeProcessAlive", () => {
  afterEach(() => vi.restoreAllMocks());

  it("uses the native PID existence check instead of spawning PowerShell", async () => {
    const kill = vi.spyOn(process, "kill").mockReturnValue(true);
    await expect(probeProcessAlive(4321, { platform: "win32" })).resolves.toBe(true);
    expect(kill).toHaveBeenCalledWith(4321, 0);
  });

  it("preserves tri-state semantics for missing, inaccessible and unknown PIDs", async () => {
    const kill = vi.spyOn(process, "kill");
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
  });
});

/**
 * Round 3 RR3-F3: Registry owner and nested service identity validation.
 *
 * Every case is a parse-valid schema-2 record with one deliberate semantic
 * violation. The read path must reject it as corrupt, keep the file untouched and
 * never overwrite it; valid STARTING/RUNNING/STOPPING/CLEANUP_PENDING records must
 * still pass.
 */

import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { INSTANCE_STATE, OWNER_ID } from "../../src/instance/contracts.js";
import { validateInstanceRecord } from "../../src/instance/record-validation.js";
import { InstanceRegistry } from "../../src/instance/registry.js";
import { makeRecord, silentLog, tempDirectory } from "./helpers.js";

describe("Round 3 Registry identity validation (RR3-F3)", () => {
  const directories: string[] = [];

  afterEach(() => {
    for (const directory of directories.splice(0)) {
      fs.rmSync(directory, { recursive: true, force: true });
    }
  });

  function writeRecord(
    instanceId: string,
    mutate: (record: Record<string, unknown>) => void,
  ): { registry: InstanceRegistry; file: string; raw: Record<string, unknown> } {
    const base = tempDirectory("ssn-r3-registry-");
    directories.push(base);
    const directory = path.join(base, "dsh-instances");
    fs.mkdirSync(directory, { recursive: true });
    const registry = new InstanceRegistry({ directory, log: silentLog });
    const raw = makeRecord({ instanceId }) as unknown as Record<string, unknown>;
    mutate(raw);
    const file = registry.fileFor(instanceId);
    fs.writeFileSync(file, JSON.stringify(raw), "utf8");
    return { registry, file, raw };
  }

  function expectRejected(
    instanceId: string,
    mutate: (record: Record<string, unknown>) => void,
    reason: RegExp,
  ): void {
    const { registry, file } = writeRecord(instanceId, mutate);
    const before = fs.readFileSync(file, "utf8");
    const read = registry.read(instanceId);
    expect(read.status).toBe("corrupt");
    if (read.status === "corrupt") {
      expect(read.corruption.kind).toBe("invalid-record");
      expect(read.corruption.reason).toMatch(reason);
    }
    expect(registry.get(instanceId)).toBeNull();
    expect(registry.scan().records).toEqual([]);
    expect(registry.scan().corruptions).toHaveLength(1);
    // Corrupt records are never deleted or overwritten.
    expect(fs.readFileSync(file, "utf8")).toBe(before);
    expect(() => registry.save(makeRecord({ instanceId }))).toThrow(
      /refusing to overwrite unreadable instance record/u,
    );
    expect(fs.readFileSync(file, "utf8")).toBe(before);
  }

  it("R3-REG-01: rejects a non-empty owner that is not this extension", () => {
    expectRejected(
      "r3-wrong-owner",
      (record) => {
        record.owner = "another-extension.some-publisher";
      },
      /owner-mismatch/u,
    );
  });

  it("R3-REG-02: rejects an owner marker that does not belong to the recorded owner", () => {
    expectRejected(
      "r3-marker-other-owner",
      (record) => {
        record.ownerMarker = "other-owner:1:abc";
      },
      /owner-marker-invalid/u,
    );
    // A wrong owner together with a marker for this extension is still a mismatch,
    // never a foreign managed record to silently ignore.
    expectRejected(
      "r3-owner-marker-mismatch",
      (record) => {
        record.owner = "another-extension.some-publisher";
        record.ownerMarker = "skill-studio-vscode:1:abc";
      },
      /owner-mismatch/u,
    );
  });

  it("R3-REG-03: rejects service.pid differing from the top-level pid", () => {
    expectRejected(
      "r3-service-pid",
      (record) => {
        (record.service as Record<string, unknown>).pid = 9999;
      },
      /service-pid-mismatch/u,
    );
  });

  it("R3-REG-04: rejects service.creationTime differing from processCreationTime", () => {
    expectRejected(
      "r3-service-creation",
      (record) => {
        (record.service as Record<string, unknown>).creationTime = "2026-12-14T11:11:11.0000000Z";
      },
      /service-creation-time-mismatch/u,
    );
  });

  it("R3-REG-05: rejects service.executablePath differing from executablePath", () => {
    expectRejected(
      "r3-service-executable",
      (record) => {
        (record.service as Record<string, unknown>).executablePath = "C:\\other\\dsh.exe";
      },
      /service-executable-path-mismatch/u,
    );
  });

  it("R3-REG-06: rejects service.commandLine differing from serviceCommandLine", () => {
    expectRejected(
      "r3-service-command-line",
      (record) => {
        (record.service as Record<string, unknown>).commandLine =
          "dsh --profile other --patch C:\\other\\credentials.patch.yml";
      },
      /service-command-line-mismatch/u,
    );
  });

  it("R3-REG-07: rejects service.port differing from the top-level port", () => {
    expectRejected(
      "r3-service-port",
      (record) => {
        const service = record.service as Record<string, unknown>;
        service.port = 60000;
        service.authority = "127.0.0.1:60000";
      },
      /service-port-mismatch/u,
    );
  });

  it("R3-REG-08: rejects service.authority differing from the top-level authority", () => {
    expectRejected(
      "r3-service-authority",
      (record) => {
        const service = record.service as Record<string, unknown>;
        // Same port, different loopback address spelling: both fields are
        // internally valid, but they do not describe the same authority.
        service.authority = "[::1]:54321";
      },
      /service-authority-mismatch/u,
    );
  });

  it("accepts valid STARTING, RUNNING, STOPPING and CLEANUP_PENDING records", () => {
    for (const state of [
      INSTANCE_STATE.STARTING,
      INSTANCE_STATE.RUNNING,
      INSTANCE_STATE.STOPPING,
      INSTANCE_STATE.CLEANUP_PENDING,
    ]) {
      const record = makeRecord({ instanceId: `valid-${state}`, state });
      const result = validateInstanceRecord(record, { expectedInstanceId: `valid-${state}` });
      expect(result.ok, state).toBe(true);
      const { registry, file } = writeRecord(`read-${state}`, (raw) => {
        raw.state = state;
      });
      const read = registry.read(`read-${state}`);
      expect(read.status, state).toBe("ok");
      expect(fs.existsSync(file)).toBe(true);
    }
  });

  it("keeps a wrong-owner record isolated as corruption, not as a foreign managed record", () => {
    const { registry } = writeRecord("r3-foreign-owner", (record) => {
      record.owner = "another-extension";
    });
    const scan = registry.scan();
    expect(scan.records).toEqual([]);
    expect(scan.corruptions).toHaveLength(1);
    expect(scan.corruptions[0]?.fields?.owner).toBe("another-extension");
    expect(OWNER_ID).toBe("odango-chan.skill-studio-dsh");
  });
});

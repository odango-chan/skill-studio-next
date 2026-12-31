/**
 * Round 2 RR2-F4: parse-valid JSON is not automatically a valid Registry Record.
 * Every case below is valid JSON with an intentionally broken structure.
 */

import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { INSTANCE_STATE } from "../../src/instance/contracts.js";
import { validateInstanceRecord } from "../../src/instance/record-validation.js";
import { InstanceRegistry } from "../../src/instance/registry.js";
import { makeRecord, silentLog, tempDirectory } from "./helpers.js";

describe("Round 2 Registry structural validation (RR2-F4)", () => {
  const directories: string[] = [];

  afterEach(() => {
    for (const directory of directories.splice(0)) {
      fs.rmSync(directory, { recursive: true, force: true });
    }
  });

  function registryAndFile(instanceId = "record-under-test"): {
    registry: InstanceRegistry;
    file: string;
  } {
    const directory = path.join(tempDirectory("ssn-r2-registry-"), "dsh-instances");
    directories.push(path.dirname(directory));
    fs.mkdirSync(directory, { recursive: true });
    const registry = new InstanceRegistry({ directory, log: silentLog });
    return { registry, file: path.join(directory, `${instanceId}.json`) };
  }

  function writeRawJson(
    instanceId: string,
    mutate: (record: Record<string, unknown>) => void,
  ): { registry: InstanceRegistry; raw: Record<string, unknown> } {
    const { registry, file } = registryAndFile(instanceId);
    const raw = makeRecord({ instanceId }) as unknown as Record<string, unknown>;
    mutate(raw);
    fs.writeFileSync(file, JSON.stringify(raw), "utf8");
    return { registry, raw };
  }

  it("R2-REG-01: rejects schema-valid JSON missing required identity fields", () => {
    const cases: Array<[string, string]> = [
      ["owner", "owner-invalid"],
      ["windowId", "window-id-invalid"],
      ["workspaceKey", "workspace-key-invalid"],
      ["state", "state-invalid"],
    ];
    for (const [field, reason] of cases) {
      const { registry } = writeRawJson(`missing-${field}`, (record) => {
        delete record[field];
      });
      const scan = registry.scan();
      expect(scan.records, field).toEqual([]);
      expect(scan.corruptions, field).toHaveLength(1);
      expect(scan.corruptions[0], field).toMatchObject({
        kind: "invalid-record",
        instanceId: `missing-${field}`,
      });
      expect(scan.corruptions[0]?.reason, field).toContain(reason);
      expect(fs.existsSync(registry.fileFor(`missing-${field}`)), field).toBe(true);
    }
  });

  it("R2-REG-02: rejects wrong primitive types and illegal lifecycle states", () => {
    const typeCases: Array<[string, (record: Record<string, unknown>) => void, RegExp]> = [
      [
        "windowProcessId",
        (record) => (record.windowProcessId = "1111"),
        /window-process-id-invalid/u,
      ],
      ["pid", (record) => (record.pid = -1), /pid-invalid/u],
      [
        "workspaceFolders",
        (record) => (record.workspaceFolders = "not-an-array"),
        /workspace-folders-invalid/u,
      ],
      ["port", (record) => (record.port = 70_000), /port-invalid/u],
      ["state", (record) => (record.state = "paused"), /state-invalid/u],
      ["ownerMarker", (record) => (record.ownerMarker = "spoofed:1:abc"), /owner-marker-invalid/u],
      ["authority", (record) => (record.authority = "https://example.test"), /authority-invalid/u],
    ];
    for (const [name, mutate, reason] of typeCases) {
      const { registry } = writeRawJson(`type-${name}`, mutate);
      const read = registry.read(`type-${name}`);
      expect(read.status, name).toBe("corrupt");
      if (read.status === "corrupt") {
        expect(read.corruption.kind, name).toBe("invalid-record");
        expect(read.corruption.reason, name).toMatch(reason);
      }
    }
  });

  it("R2-REG-03: explicitly rejects the unsupported schema 1 and keeps the file", () => {
    const { registry } = writeRawJson("legacy-schema-one", (record) => {
      record.schema = 1;
    });
    const read = registry.read("legacy-schema-one");
    expect(read.status).toBe("corrupt");
    if (read.status === "corrupt") {
      expect(read.corruption.kind).toBe("unsupported-schema");
      expect(read.corruption.reason).toContain("unsupported-schema:1");
    }
    expect(fs.existsSync(registry.fileFor("legacy-schema-one"))).toBe(true);
    expect(registry.scan().corruptions).toHaveLength(1);
  });

  it("R2-REG-04: rejects an instanceId that does not match the file name", () => {
    const { registry } = writeRawJson("file-name", (record) => {
      record.instanceId = "different-id";
    });
    const read = registry.read("file-name");
    expect(read.status).toBe("corrupt");
    if (read.status === "corrupt") {
      expect(read.corruption.reason).toContain("record-instance-id-mismatch");
    }
  });

  it("R2-REG-05: requires full service identity for RUNNING but allows STARTING without it", () => {
    const { registry: missingIdentity } = writeRawJson("running-no-service", (record) => {
      record.state = INSTANCE_STATE.RUNNING;
      record.service = null;
      record.serviceCommandLine = null;
    });
    const bad = missingIdentity.read("running-no-service");
    expect(bad.status).toBe("corrupt");
    if (bad.status === "corrupt") {
      expect(bad.corruption.reason).toMatch(/state-requires/u);
    }

    const { registry: starting } = writeRawJson("starting-no-identity", (record) => {
      record.state = INSTANCE_STATE.STARTING;
      record.pid = 0;
      record.processCreationTime = null;
      record.executablePath = null;
      record.serviceCommandLine = null;
      record.instanceDirectory = null;
      record.service = null;
      record.authority = null;
      record.port = 0;
      record.launcherPid = null;
    });
    const ok = starting.read("starting-no-identity");
    expect(ok.status).toBe("ok");
    if (ok.status === "ok") {
      expect(ok.record.state).toBe(INSTANCE_STATE.STARTING);
      expect(ok.record.pid).toBe(0);
    }
  });

  it("R2-REG-06: rejects contradictions between state and identity/authority fields", () => {
    const { registry } = writeRawJson("contradictory-port", (record) => {
      record.port = 54399;
      // authority still names 54321
    });
    const read = registry.read("contradictory-port");
    expect(read.status).toBe("corrupt");
    if (read.status === "corrupt") {
      expect(read.corruption.reason).toContain("authority-port-mismatch");
    }

    const nullOwner = writeRawJson("null-owner", (record) => {
      record.owner = null;
    }).registry.read("null-owner");
    expect(nullOwner.status).toBe("corrupt");
    if (nullOwner.status === "corrupt") {
      expect(nullOwner.corruption.reason).toContain("owner-invalid");
    }
  });

  it("R2-REG-07: validator is total over unknown input and never returns a partial record", () => {
    for (const value of [null, 1, "text", [], {}, { schema: 2 }]) {
      const result = validateInstanceRecord(value);
      expect(result.ok).toBe(false);
    }
    const valid = validateInstanceRecord(makeRecord({ instanceId: "valid" }), {
      expectedInstanceId: "valid",
    });
    expect(valid.ok).toBe(true);
  });

  it("R2-REG-08: a structurally invalid record is still isolated per window and never overwritten", () => {
    const { registry } = writeRawJson("invalid-window-record", (record) => {
      record.owner = "";
    });
    const file = registry.fileFor("invalid-window-record");
    const before = fs.readFileSync(file, "utf8");
    expect(registry.get("invalid-window-record")).toBeNull();
    expect(registry.list()).toEqual([]);
    expect(() => registry.save(makeRecord({ instanceId: "invalid-window-record" }))).toThrow(
      /refusing to overwrite unreadable instance record/u,
    );
    expect(fs.readFileSync(file, "utf8")).toBe(before);
    expect(registry.scan().corruptions[0]?.fields).toMatchObject({
      instanceId: "invalid-window-record",
    });
  });
});

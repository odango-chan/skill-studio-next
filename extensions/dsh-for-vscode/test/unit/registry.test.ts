import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { InstanceRegistry } from "../../src/instance/registry.js";
import { makeRecord, silentLog, tempDirectory } from "./helpers.js";

describe("InstanceRegistry", () => {
  const directories: string[] = [];

  afterEach(() => {
    for (const directory of directories.splice(0)) {
      fs.rmSync(directory, { recursive: true, force: true });
    }
  });

  function newRegistry(): InstanceRegistry {
    const directory = path.join(tempDirectory(), "dsh-instances");
    directories.push(path.dirname(directory));
    return new InstanceRegistry({ directory, log: silentLog });
  }

  it("saves, reads and lists records newest first", () => {
    const registry = newRegistry();
    const older = makeRecord({ instanceId: "older", startedAt: "2026-12-14T10:00:00.000Z" });
    const newer = makeRecord({ instanceId: "newer", startedAt: "2026-12-14T11:00:00.000Z" });
    registry.save(older);
    registry.save(newer);
    expect(registry.get("older")).toEqual(older);
    expect(registry.list().map((record) => record.instanceId)).toEqual(["newer", "older"]);
    expect(registry.files()).toHaveLength(2);
  });

  it("refreshes the heartbeat and merges the patch", () => {
    const registry = newRegistry();
    registry.save(makeRecord({ instanceId: "one" }));
    const updated = registry.touch("one", { state: "dormant", cleanupReason: "test" });
    expect(updated?.state).toBe("dormant");
    expect(updated?.cleanupReason).toBe("test");
    expect(Number.isFinite(Date.parse(updated?.heartbeatAt ?? ""))).toBe(true);
  });

  it("touches nothing for a missing instance and removes records", () => {
    const registry = newRegistry();
    expect(registry.touch("missing")).toBeNull();
    expect(registry.remove("missing")).toBe(false);
    registry.save(makeRecord({ instanceId: "gone" }));
    expect(registry.remove("gone")).toBe(true);
    expect(registry.get("gone")).toBeNull();
  });

  it("ignores corrupt record files instead of failing the whole registry", () => {
    const registry = newRegistry();
    registry.ensure();
    fs.writeFileSync(path.join(registry.directory, "broken.json"), "{not json", "utf8");
    registry.save(makeRecord({ instanceId: "valid" }));
    expect(registry.list().map((record) => record.instanceId)).toEqual(["valid"]);
  });

  it("does not leave a partially written record behind", () => {
    const registry = newRegistry();
    registry.save(makeRecord({ instanceId: "atomic" }));
    const leftovers = fs.readdirSync(registry.directory).filter((name) => name.includes(".tmp"));
    expect(leftovers).toEqual([]);
  });
});

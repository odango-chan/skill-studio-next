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

  it("keeps a corrupt record, reports its location/id/reason and extracts safe ownership fields", () => {
    const registry = newRegistry();
    registry.ensure();
    const file = path.join(registry.directory, "broken.json");
    fs.writeFileSync(
      file,
      '{"schema":2,"instanceId":"broken","owner":"odango-chan.skill-studio-dsh","windowId":"window-a","windowProcessId":1111,"workspaceKey":"no-workspace","state":"running",',
      "utf8",
    );
    const scan = registry.scan();
    expect(scan.records).toEqual([]);
    expect(scan.corruptions).toHaveLength(1);
    expect(scan.corruptions[0]).toMatchObject({
      file,
      instanceId: "broken",
      kind: "parse-error",
      fields: {
        instanceId: "broken",
        owner: "odango-chan.skill-studio-dsh",
        windowId: "window-a",
        windowProcessId: 1111,
        workspaceKey: "no-workspace",
      },
    });
    expect(scan.corruptions[0]?.reason).toContain("json-parse-failed");
    // Neither scan nor list deletes or rewrites the corrupt file.
    registry.list();
    expect(fs.existsSync(file)).toBe(true);
  });

  it("refuses to overwrite a corrupt record instead of treating it as missing", () => {
    const registry = newRegistry();
    registry.ensure();
    const file = registry.fileFor("corrupt-target");
    fs.writeFileSync(file, '{"instanceId":"corrupt-target",', "utf8");
    const before = fs.readFileSync(file, "utf8");
    expect(() => registry.save(makeRecord({ instanceId: "corrupt-target" }))).toThrow(
      /refusing to overwrite unreadable instance record/u,
    );
    expect(fs.readFileSync(file, "utf8")).toBe(before);
  });

  it("distinguishes missing, corrupt and mismatched-name record reads", () => {
    const registry = newRegistry();
    expect(registry.read("missing")).toEqual({ status: "missing" });

    registry.ensure();
    fs.writeFileSync(path.join(registry.directory, "bad.json"), "{oops", "utf8");
    const corrupt = registry.read("bad");
    expect(corrupt.status).toBe("corrupt");
    if (corrupt.status === "corrupt") {
      expect(corrupt.corruption.file).toContain("bad.json");
      expect(corrupt.corruption.reason).toContain("json-parse-failed");
    }

    fs.writeFileSync(
      registry.fileFor("wrong-name"),
      JSON.stringify(makeRecord({ instanceId: "actual-id" })),
      "utf8",
    );
    const mismatch = registry.read("wrong-name");
    expect(mismatch.status).toBe("corrupt");
    if (mismatch.status === "corrupt") {
      expect(mismatch.corruption.reason).toContain("record-instance-id-mismatch");
    }
  });

  it("reports a registry directory read failure instead of returning an empty registry", () => {
    const directory = path.join(tempDirectory(), "dsh-instances");
    directories.push(path.dirname(directory));
    const denied = Object.assign(new Error("access denied"), { code: "EACCES" });
    const registry = new InstanceRegistry({
      directory,
      log: silentLog,
      fs: {
        mkdirSync: () => undefined,
        readdirSync: () => {
          throw denied;
        },
        readFileSync: () => "",
        writeFileSync: () => undefined,
        renameSync: () => undefined,
        rmSync: () => undefined,
      },
    });
    const scan = registry.scan();
    expect(scan.records).toEqual([]);
    expect(scan.corruptions).toHaveLength(1);
    expect(scan.corruptions[0]).toMatchObject({
      kind: "directory-error",
      instanceId: null,
      file: directory,
    });
    expect(scan.corruptions[0]?.reason).toContain("directory-read-failed");
  });

  it("does not leave a partially written record behind", () => {
    const registry = newRegistry();
    registry.save(makeRecord({ instanceId: "atomic" }));
    const leftovers = fs.readdirSync(registry.directory).filter((name) => name.includes(".tmp"));
    expect(leftovers).toEqual([]);
  });
});

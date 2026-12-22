import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { encodeSessionIdSegment, sessionStoreContains } from "../../src/instance/session-store.js";

const roots: string[] = [];

function tempHome(): string {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "ssn-session-store-"));
  roots.push(home);
  return home;
}

function writeSession(
  home: string,
  project: string,
  sessionDirectory: string,
  file = "session.v4.jsonl.zstd",
): void {
  const directory = path.join(home, "sessions", project, sessionDirectory);
  fs.mkdirSync(directory, { recursive: true });
  if (file !== "") fs.writeFileSync(path.join(directory, file), "fixture");
}

afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

describe("DSH Session store verification", () => {
  it("finds an existing Session directory and its encoded id", () => {
    const home = tempHome();
    writeSession(home, "--project--", "session-1234");
    writeSession(home, "--project--", encodeSessionIdSegment("session:colon"));
    expect(sessionStoreContains(home, "session-1234")).toEqual({
      exists: true,
      reason: "found-session-directory",
    });
    expect(sessionStoreContains(home, "session:colon")).toEqual({
      exists: true,
      reason: "found-session-directory",
    });
  });

  it("finds a Session nested under a parent Session directory", () => {
    const home = tempHome();
    writeSession(home, "--project--", path.join("session-parent", "session-child"));
    expect(sessionStoreContains(home, "session-child").exists).toBe(true);
  });

  it("recognises the legacy file-shaped Session layout", () => {
    const home = tempHome();
    const project = path.join(home, "sessions", "--project--");
    fs.mkdirSync(project, { recursive: true });
    fs.writeFileSync(path.join(project, "session-file.jsonl"), "fixture");
    expect(sessionStoreContains(home, "session-file")).toEqual({
      exists: true,
      reason: "found-session-log",
    });
  });

  it("reports a missing store, a missing Session and unsafe ids without guessing", () => {
    const home = tempHome();
    expect(sessionStoreContains(home, "session-missing")).toEqual({
      exists: false,
      reason: "session-store-missing",
    });
    fs.mkdirSync(path.join(home, "sessions"), { recursive: true });
    expect(sessionStoreContains(home, "session-missing")).toEqual({
      exists: false,
      reason: "session-not-found",
    });
    expect(sessionStoreContains(home, "../escape")).toEqual({
      exists: false,
      reason: "invalid-session-id",
    });
    expect(sessionStoreContains(home, "session with space")).toEqual({
      exists: false,
      reason: "invalid-session-id",
    });
    expect(sessionStoreContains("", "session-1")).toEqual({
      exists: false,
      reason: "missing-dsh-home",
    });
  });

  it("fails closed when its bounded directory scan is exhausted", () => {
    const home = tempHome();
    for (let index = 0; index < 5; index += 1) {
      fs.mkdirSync(path.join(home, "sessions", `project-${index}`), { recursive: true });
    }
    expect(sessionStoreContains(home, "session-not-there", { maxEntries: 2 })).toEqual({
      exists: false,
      reason: "session-store-scan-limit",
    });
  });
});

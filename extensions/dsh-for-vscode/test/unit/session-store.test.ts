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
      reason: "found-session-log-in-directory",
    });
    expect(sessionStoreContains(home, "session:colon")).toEqual({
      exists: true,
      reason: "found-session-log-in-directory",
    });
  });

  it("finds a Session nested under a parent Session directory", () => {
    const home = tempHome();
    writeSession(home, "--project--", path.join("session-parent", "session-child"));
    expect(sessionStoreContains(home, "session-child").exists).toBe(true);
  });

  it("rejects an empty Session directory", () => {
    const home = tempHome();
    writeSession(home, "--project--", "session-empty", "");
    expect(sessionStoreContains(home, "session-empty")).toEqual({
      exists: false,
      reason: "session-directory-empty",
    });
  });

  it("rejects a Session directory that has no canonical log", () => {
    const home = tempHome();
    writeSession(home, "--project--", "session-no-log", "");
    const directory = path.join(home, "sessions", "--project--", "session-no-log");
    fs.writeFileSync(path.join(directory, "notes.txt"), "not a session log");
    fs.writeFileSync(path.join(directory, "session.v4.jsonl.zstd.tmp"), "partial");
    expect(sessionStoreContains(home, "session-no-log")).toEqual({
      exists: false,
      reason: "session-log-missing",
    });
  });

  it("rejects an incomplete Session directory whose canonical log is not durable", () => {
    const home = tempHome();
    writeSession(home, "--project--", "session-zero-byte", "");
    fs.writeFileSync(
      path.join(home, "sessions", "--project--", "session-zero-byte", "session.v4.jsonl.zstd"),
      "",
    );
    expect(sessionStoreContains(home, "session-zero-byte")).toEqual({
      exists: false,
      reason: "session-directory-incomplete",
    });

    writeSession(home, "--project--", "session-log-is-a-directory", "");
    fs.mkdirSync(
      path.join(
        home,
        "sessions",
        "--project--",
        "session-log-is-a-directory",
        "session.v4.jsonl.zstd",
      ),
    );
    expect(sessionStoreContains(home, "session-log-is-a-directory")).toEqual({
      exists: false,
      reason: "session-directory-incomplete",
    });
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

  it("rejects empty and non-Session files in the legacy file-shaped layout", () => {
    const home = tempHome();
    const project = path.join(home, "sessions", "--project--");
    fs.mkdirSync(project, { recursive: true });

    fs.writeFileSync(path.join(project, "session-empty.jsonl"), "");
    fs.writeFileSync(path.join(project, "session-unrelated.jsonl.tmp"), "partial");
    fs.writeFileSync(path.join(project, "session-raw-empty"), "");

    expect(sessionStoreContains(home, "session-empty")).toEqual({
      exists: false,
      reason: "session-not-found",
    });
    expect(sessionStoreContains(home, "session-unrelated")).toEqual({
      exists: false,
      reason: "session-not-found",
    });
    expect(sessionStoreContains(home, "session-raw-empty")).toEqual({
      exists: false,
      reason: "session-not-found",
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

    const inner = tempHome();
    writeSession(inner, "--project--", "session-inner-limit");
    expect(sessionStoreContains(inner, "session-inner-limit", { maxEntries: 2 })).toEqual({
      exists: false,
      reason: "session-store-scan-limit",
    });
  });
});

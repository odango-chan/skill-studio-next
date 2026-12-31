import { realpathSync } from "node:fs";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import {
  classifyLinkTarget,
  isPathInside,
  openControlledRead,
  readPathKind,
  resolvePhysicalRoot,
  samePath,
  validateConfiguredRoot,
  verifyControlledDirectory,
  walkControlledPath,
} from "../../../extensions/package-explorer/src/paths";

const temporaryDirectories: string[] = [];

async function temporaryDirectory(prefix: string): Promise<string> {
  const directory = await mkdtemp(path.join(os.tmpdir(), prefix));
  temporaryDirectories.push(directory);
  return directory;
}

afterEach(async () => {
  while (temporaryDirectories.length > 0) {
    const directory = temporaryDirectories.pop();
    if (directory !== undefined) await rm(directory, { recursive: true, force: true });
  }
});

describe("validateConfiguredRoot", () => {
  it("accepts workspace-relative roots and normalizes separators", () => {
    expect(validateConfiguredRoot("skills")).toEqual({ ok: true, value: "skills" });
    expect(validateConfiguredRoot(".agents/skills")).toEqual({
      ok: true,
      value: ".agents/skills",
    });
    expect(validateConfiguredRoot("  skills  ")).toEqual({ ok: true, value: "skills" });
    expect(validateConfiguredRoot("skills\\nested")).toEqual({ ok: true, value: "skills/nested" });
  });

  it.each([
    ["", "empty"],
    ["   ", "empty"],
    ["/absolute/host", "absolute"],
    ["\\\\server\\share", "absolute"],
    ["C:/drive", "drive"],
    ["c:\\drive", "drive"],
    ["../escape", "."],
    ["skills/../escape", "."],
    ["./skills", "."],
    ["skills//nested", "empty path segments"],
    ["skills/", "empty path segments"],
    ["~/skills", "home-directory expansion"],
    ["skills/na:me", "invalid character"],
    ["skills/trailing.", "must not end with a space or dot"],
  ])("rejects %s (%s)", (value) => {
    const result = validateConfiguredRoot(value);
    expect(result.ok).toBe(false);
  });

  it("rejects non-string and over-long values", () => {
    expect(validateConfiguredRoot(undefined).ok).toBe(false);
    expect(validateConfiguredRoot(42).ok).toBe(false);
    expect(validateConfiguredRoot("a/".repeat(200)).ok).toBe(false);
  });
});

describe("isPathInside", () => {
  // The boundary helper must behave the same on Windows and POSIX, so the
  // fixtures use a platform-appropriate absolute root instead of a hard-coded
  // Windows path.
  const root = process.platform === "win32" ? "C:\\ws" : "/ws";
  const siblingPrefix = process.platform === "win32" ? "C:\\ws-evil" : "/ws-evil";

  it("accepts the root itself and descendants", () => {
    expect(isPathInside(root, root)).toBe(true);
    expect(isPathInside(root, path.join(root, "skills", "alpha"))).toBe(true);
  });

  it("rejects sibling prefixes instead of doing a string prefix test", () => {
    expect(isPathInside(root, path.join(siblingPrefix, "skills"))).toBe(false);
    expect(isPathInside(root, path.join(path.parse(root).root, "other", "ws"))).toBe(false);
    expect(isPathInside(path.join(root, "a"), root)).toBe(false);
  });
});

describe("readPathKind", () => {
  it("classifies file, directory, missing and link entries", async () => {
    const root = await temporaryDirectory("pkgx-paths-");
    await mkdir(path.join(root, "dir"), { recursive: true });
    await writeFile(path.join(root, "file.txt"), "content\n", "utf8");
    const linkPath = path.join(root, "dir-link");
    await symlink(path.join(root, "dir"), linkPath, "junction");

    expect(await readPathKind(path.join(root, "file.txt"))).toBe("file");
    expect(await readPathKind(path.join(root, "dir"))).toBe("directory");
    expect(await readPathKind(path.join(root, "absent"))).toBe("missing");
    expect(await readPathKind(linkPath)).toBe("link");
  });
});

describe("resolvePhysicalRoot", () => {
  it("resolves an existing directory and refuses a file or a missing path", async () => {
    const root = await temporaryDirectory("pkgx-root-");
    await writeFile(path.join(root, "file.txt"), "content\n", "utf8");
    expect(await resolvePhysicalRoot(root)).toBeDefined();
    expect(await resolvePhysicalRoot(path.join(root, "file.txt"))).toBeUndefined();
    expect(await resolvePhysicalRoot(path.join(root, "absent"))).toBeUndefined();
  });

  it("expands a Windows 8.3 short path to its canonical long form", async () => {
    // A workspace opened through a short path must still compare equal to the
    // long-form paths produced by a scan; the plain realpath keeps the short
    // name and would break every ownership check.
    const resolved = await resolvePhysicalRoot(os.tmpdir());
    expect(resolved).toBeDefined();
    expect(resolved).toBe(realpathSync.native(os.tmpdir()));
    if (os.tmpdir().includes("~")) {
      expect(resolved).not.toContain("~");
    }
  });
});

describe("classifyLinkTarget", () => {
  it("distinguishes internal, external and unverifiable links without following them", async () => {
    const root = await temporaryDirectory("pkgx-link-root-");
    const outside = await temporaryDirectory("pkgx-link-outside-");
    await mkdir(path.join(root, "inside"), { recursive: true });
    await writeFile(path.join(outside, "secret.txt"), "outside\n", "utf8");

    const internal = path.join(root, "internal-link");
    const external = path.join(root, "external-link");
    const broken = path.join(root, "broken-link");
    await symlink(path.join(root, "inside"), internal, "junction");
    await symlink(outside, external, "junction");
    await symlink(path.join(root, "does-not-exist"), broken, "junction");

    const physicalRoot = await resolvePhysicalRoot(root);
    expect(physicalRoot).toBeDefined();
    expect(await classifyLinkTarget(physicalRoot as string, internal)).toBe("internal");
    expect(await classifyLinkTarget(physicalRoot as string, external)).toBe("outside");
    expect(await classifyLinkTarget(physicalRoot as string, broken)).toBe("unverifiable");
  });
});

describe("walkControlledPath", () => {
  it("walks a real nested file and distinguishes allowed missing finals", async () => {
    const root = await temporaryDirectory("pkgx-walk-root-");
    await mkdir(path.join(root, "skills", "alpha"), { recursive: true });
    await writeFile(path.join(root, "skills", "alpha", "SKILL.md"), "---\nname: alpha\n---\n");

    expect(
      await walkControlledPath(root, ["skills", "alpha", "SKILL.md"], { expect: "file" }),
    ).toMatchObject({ ok: true, kind: "file" });
    expect(
      await walkControlledPath(root, ["skills", "alpha", "missing.md"], {
        expect: "file",
        allowMissingFinal: true,
      }),
    ).toMatchObject({ ok: true, kind: "missing" });
    expect(
      await walkControlledPath(root, ["skills", "alpha", "missing.md"], { expect: "file" }),
    ).toMatchObject({ ok: false, kind: "missing" });
  });

  it("rejects a final directory junction and an intermediate junction", async () => {
    const root = await temporaryDirectory("pkgx-walk-links-");
    await mkdir(path.join(root, "real", "alpha"), { recursive: true });
    await writeFile(path.join(root, "real", "alpha", "SKILL.md"), "---\nname: alpha\n---\n");
    await symlink(path.join(root, "real"), path.join(root, "alias"), "junction");

    expect(await walkControlledPath(root, ["alias"], { expect: "directory" })).toMatchObject({
      ok: false,
      kind: "link",
    });
    expect(
      await walkControlledPath(root, ["alias", "alpha", "SKILL.md"], { expect: "file" }),
    ).toMatchObject({ ok: false, kind: "link" });
  });

  it("rejects missing and non-directory intermediate components", async () => {
    const root = await temporaryDirectory("pkgx-walk-intermediate-");
    await writeFile(path.join(root, "file.txt"), "content\n", "utf8");

    expect(
      await walkControlledPath(root, ["missing", "child.txt"], { expect: "file" }),
    ).toMatchObject({ ok: false, kind: "missing" });
    expect(
      await walkControlledPath(root, ["file.txt", "child.txt"], { expect: "file" }),
    ).toMatchObject({ ok: false, kind: "file" });
  });

  it("rejects traversal, empty, separator and drive-like segments", async () => {
    const root = await temporaryDirectory("pkgx-walk-invalid-");
    for (const segments of [[".."], [""], ["a/b"], ["a\\b"], ["C:"], ["a\u0000b"]]) {
      expect(await walkControlledPath(root, segments, { expect: "any" })).toMatchObject({
        ok: false,
        kind: "invalid",
      });
    }
  });
});

describe("controlled open and directory identity (P2-03)", () => {
  it("opens a regular file and refuses a directory or a missing path", async () => {
    // Production passes canonical physical roots (folderPhysical / snapshot
    // store paths); match that so the identity check stays platform-stable.
    const root = realpathSync.native(await temporaryDirectory("pkgx-open-"));
    const file = path.join(root, "file.txt");
    const directory = path.join(root, "dir");
    await mkdir(directory, { recursive: true });
    await writeFile(file, "content\n", "utf8");

    const opened = await openControlledRead(file);
    expect(opened.ok).toBe(true);
    if (opened.ok) {
      expect(await opened.handle.readFile("utf8")).toBe("content\n");
      await opened.handle.close();
    }
    expect(await openControlledRead(directory)).toMatchObject({
      ok: false,
      reason: "unreadable",
    });
    expect(await openControlledRead(path.join(root, "absent"))).toMatchObject({
      ok: false,
      reason: "missing",
    });
  });

  it("refuses a file reached through a junction and verifies real directories", async () => {
    const root = realpathSync.native(await temporaryDirectory("pkgx-verify-"));
    await mkdir(path.join(root, "real"), { recursive: true });
    await writeFile(path.join(root, "real", "file.txt"), "x\n", "utf8");
    const link = path.join(root, "alias");
    await symlink(path.join(root, "real"), link, "junction");

    expect(await verifyControlledDirectory(path.join(root, "real"), root)).toBe(true);
    expect(await verifyControlledDirectory(link, root)).toBe(false);
    expect(await verifyControlledDirectory(path.join(root, "real", "file.txt"), root)).toBe(false);
    expect(samePath(root, `${root}${path.sep}`)).toBe(true);

    const opened = await openControlledRead(path.join(link, "file.txt"));
    expect(opened.ok).toBe(false);
    if (!opened.ok) expect(opened.reason).toBe("link");
  });
});

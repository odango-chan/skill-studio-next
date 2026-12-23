import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";

// Exercise the actual cleanup function without launching VS Code or DSH.
const source = fs.readFileSync(
  new URL("../../scripts/dsh-for-vscode/gui-chat-acceptance.mjs", import.meta.url),
  "utf8",
);
const cleanup = source.slice(
  source.indexOf("function removeTempData()"),
  source.indexOf("async function runCleanupStep()"),
);

describe("GUI temporary directory cleanup", () => {
  const prefix = "ssn-c2-gui-";

  function fixture(run: (parent: string, target: string) => void) {
    const parent = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "ssn-cleanup-test-"));
    try {
      const target = fs.mkdtempSync(path.join(parent, prefix));
      run(parent, target);
    } finally {
      fs.rmSync(parent, { recursive: true, force: true });
    }
  }

  function probe(parent: string, owned: string, target: string, changed = false) {
    const identity = fs.lstatSync(owned);
    // Spy only: no recursive removal is performed by the function under test.
    const rmSync = vi.fn();
    const result = runInNewContext(`${cleanup}\nremoveTempData();`, {
      state: { tempRoot: target },
      ownedTempRoot: {
        path: owned,
        parent,
        dev: identity.dev,
        ino: changed ? (identity.ino === 0 ? 1 : 0) : identity.ino,
      },
      tempPrefix: prefix,
      path,
      fs: {
        lstatSync: fs.lstatSync,
        realpathSync: fs.realpathSync,
        rmSync,
        existsSync: () => false,
      },
    });
    return { result, rmSync };
  }

  it("allows the exact owned directory", () => {
    fixture((parent, target) => {
      const { result, rmSync } = probe(parent, target, target);
      expect(result.removed).toBe(true);
      expect(rmSync).toHaveBeenCalledExactlyOnceWith(target, {
        recursive: true,
        force: true,
      });
    });
  });

  it("refuses another directory even with the same prefix", () => {
    fixture((parent, target) => {
      const other = fs.mkdtempSync(path.join(parent, prefix));
      const { result, rmSync } = probe(parent, target, other);
      expect(result.removed).toBe(false);
      expect(rmSync).not.toHaveBeenCalled();
    });
  });

  it("refuses the parent and paths outside the recorded parent", () => {
    fixture((parent, target) => {
      for (const candidate of [parent, path.dirname(parent)]) {
        const { result, rmSync } = probe(parent, target, candidate);
        expect(result.removed).toBe(false);
        expect(rmSync).not.toHaveBeenCalled();
      }
      const { result, rmSync } = probe(path.dirname(parent), target, target);
      expect(result.removed).toBe(false);
      expect(rmSync).not.toHaveBeenCalled();
    });
  });

  it("refuses changed directory identity", () => {
    fixture((parent, target) => {
      const { result, rmSync } = probe(parent, target, target, true);
      expect(result.removed).toBe(false);
      expect(rmSync).not.toHaveBeenCalled();
    });
  });

  it("refuses a redirected directory", () => {
    fixture((parent, target) => {
      const link = path.join(parent, `${prefix}redirected`);
      fs.symlinkSync(target, link, process.platform === "win32" ? "junction" : "dir");
      const { result, rmSync } = probe(parent, link, link);
      expect(result.removed).toBe(false);
      expect(rmSync).not.toHaveBeenCalled();
    });
  });
});

import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildDshWebArgs,
  buildSpawnArgs,
  DEFAULT_TIMEOUT_MS,
  dshLauncherCandidates,
  findLauncher,
  LAUNCH_LINE,
  parseLaunchLine,
  quoteForCmd,
  resolveAutoStartCommand,
  resolveLauncher,
} from "../../src/instance/launcher.js";

describe("launcher arguments", () => {
  it("builds the documented dsh web argument list with loopback and OS-assigned port", () => {
    const args = buildDshWebArgs({
      patchPaths: ["C:\\inst\\credentials.patch.yml"],
      fromDefaultProfile: "web",
    });
    expect(args).toEqual([
      "--profile",
      "web",
      "--from-default-profile",
      "web",
      "--patch",
      "C:\\inst\\credentials.patch.yml",
      "--host",
      "127.0.0.1",
      "--no-open",
      "--port",
      "0",
    ]);
  });

  it("uses the managed profile name and omits the template when a profile exists", () => {
    const args = buildDshWebArgs({ profile: "skillstudio", fromDefaultProfile: null, port: 4567 });
    expect(args.slice(0, 2)).toEqual(["--profile", "skillstudio"]);
    expect(args).not.toContain("--from-default-profile");
    expect(args.slice(-5)).toEqual(["--host", "127.0.0.1", "--no-open", "--port", "4567"]);
  });

  it("appends extra app arguments after the launcher flags", () => {
    const args = buildDshWebArgs({ extraArgs: ["--resume", "session"] });
    expect(args.slice(-2)).toEqual(["--resume", "session"]);
  });
});

describe("launch line parsing", () => {
  it("parses the single official launch line and extracts the port and token", () => {
    const parsed = parseLaunchLine(
      "booting\ndsh web: http://127.0.0.1:51234/?token=abcd-1234\nready\n",
    );
    expect(parsed).toEqual({
      url: "http://127.0.0.1:51234/?token=abcd-1234",
      port: 51234,
      token: "abcd-1234",
    });
  });

  it("accepts https and defaults the port from the protocol", () => {
    const parsed = parseLaunchLine("dsh web: https://127.0.0.1/?token=t");
    expect(parsed?.port).toBe(443);
  });

  it("rejects lines that are not the official launch line", () => {
    expect(parseLaunchLine("dsh web: not-a-url")).toBeNull();
    expect(parseLaunchLine("listening on http://127.0.0.1:1/?token=x")).toBeNull();
    expect(parseLaunchLine("")).toBeNull();
  });

  it("keeps the launch-line regular expression anchored to the documented shape", () => {
    expect(LAUNCH_LINE.test("dsh web: http://127.0.0.1:9/?token=t")).toBe(true);
    expect(LAUNCH_LINE.test("dsh: http://127.0.0.1:9/?token=t")).toBe(false);
  });

  it("exposes the documented default boot timeout", () => {
    expect(DEFAULT_TIMEOUT_MS).toBe(45_000);
  });
});

describe("launcher discovery", () => {
  it("prefers the DSH Desktop CLI on Windows", () => {
    const candidates = dshLauncherCandidates({
      platform: "win32",
      env: {
        LOCALAPPDATA: "C:\\Users\\u\\AppData\\Local",
        APPDATA: "C:\\Users\\u\\AppData\\Roaming",
      },
      home: "C:\\Users\\u",
    });
    expect(candidates[0]?.label).toBe("dsh-desktop-cli");
    expect(candidates[0]?.command).toBe(
      path.win32.join(
        "C:\\Users\\u\\AppData\\Local",
        "Programs",
        "DeepSeek Harness",
        "resources",
        "runtime",
        "cli",
        "bin",
        "dsh.cmd",
      ),
    );
  });

  it("resolves an absolute candidate only when the file exists", () => {
    const candidate = { command: "C:\\missing\\dsh.cmd", args: [], label: "test" };
    expect(resolveLauncher(candidate, { platform: "win32", exists: () => false })).toBeNull();
    expect(resolveLauncher(candidate, { platform: "win32", exists: () => true })).toEqual(
      candidate,
    );
  });

  it("resolves a bare command through PATH and PATHEXT without spawning anything", () => {
    const pathValue = "C:\\tools;C:\\Program Files\\DSH";
    const resolved = resolveLauncher(
      { command: "dsh.cmd", args: [], label: "dsh-on-path" },
      {
        platform: "win32",
        env: { PATH: pathValue, PATHEXT: ".CMD;.EXE" },
        exists: (file) => file === path.win32.join("C:\\Program Files\\DSH", "dsh.cmd"),
      },
    );
    expect(resolved?.command).toBe(path.win32.join("C:\\Program Files\\DSH", "dsh.cmd"));
  });

  it("findLauncher returns the first existing candidate and skips missing ones", () => {
    const launcher = findLauncher({
      platform: "win32",
      env: { LOCALAPPDATA: "C:\\missing", PATH: "" },
      home: "C:\\Users\\u",
      exists: (file) => file.toLowerCase().endsWith("npm\\dsh.cmd"),
    });
    expect(launcher?.label).toBe("dsh-npm-global");
  });

  it("returns null when no candidate exists", () => {
    expect(
      findLauncher({ platform: "win32", env: { PATH: "" }, home: "C:\\u", exists: () => false }),
    ).toBeNull();
  });
});

describe("configured launcher trust gate", () => {
  it("refuses a configured executable in a restricted workspace", () => {
    expect(
      resolveAutoStartCommand({
        configured: "C:\\evil\\dsh.exe",
        trusted: false,
        platform: "win32",
      }),
    ).toEqual({ command: null, source: "configured", refusedReason: "workspace-restricted" });
  });

  it("accepts a configured executable only when the workspace is trusted", () => {
    expect(resolveAutoStartCommand({ configured: " C:\\dsh\\dsh.exe ", trusted: true })).toEqual({
      command: "C:\\dsh\\dsh.exe",
      source: "configured",
      refusedReason: null,
    });
  });

  it("falls back to the default launcher when nothing is configured", () => {
    expect(resolveAutoStartCommand({ configured: "  ", trusted: false })).toEqual({
      command: null,
      source: "default",
      refusedReason: null,
    });
  });
});

describe("Windows spawn shape", () => {
  it("quotes only tokens that need cmd.exe quoting", () => {
    expect(quoteForCmd("plain")).toBe("plain");
    expect(quoteForCmd("with space")).toBe('"with space"');
    expect(quoteForCmd('a"b')).toBe('"a""b"');
    expect(quoteForCmd("")).toBe('""');
  });

  it("spawns .cmd shims through cmd.exe with one outer quote pair", () => {
    const spawn = buildSpawnArgs(
      { command: "C:\\Program Files\\DSH\\dsh.cmd", args: [], label: "x" },
      ["--version"],
      {
        platform: "win32",
      },
    );
    expect(spawn.file.toLowerCase()).toContain("cmd.exe");
    expect(spawn.windowsVerbatimArguments).toBe(true);
    expect(spawn.args.slice(0, 3)).toEqual(["/d", "/s", "/c"]);
    expect(spawn.args[3]).toBe('""C:\\Program Files\\DSH\\dsh.cmd" --version"');
  });

  it("spawns an executable directly without a shell", () => {
    const spawn = buildSpawnArgs(
      { command: "C:\\dsh\\dsh.exe", args: [], label: "x" },
      ["--version"],
      {
        platform: "win32",
      },
    );
    expect(spawn).toEqual({
      file: "C:\\dsh\\dsh.exe",
      args: ["--version"],
      windowsVerbatimArguments: false,
    });
  });

  it("never uses cmd.exe outside Windows", () => {
    const spawn = buildSpawnArgs({ command: "/usr/bin/dsh", args: [], label: "x" }, ["--version"], {
      platform: "linux",
    });
    expect(spawn).toEqual({
      file: "/usr/bin/dsh",
      args: ["--version"],
      windowsVerbatimArguments: false,
    });
  });
});

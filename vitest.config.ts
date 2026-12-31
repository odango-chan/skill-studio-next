import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: [
      "tests/foundation/**/*.test.ts",
      "dsh/plugins/dsh-theme/test/**/*.test.ts",
      "dsh/plugins/ca-mode/test/**/*.test.ts",
      "extensions/dsh-for-vscode/test/unit/**/*.test.ts",
      "tests/theme-sync/**/*.test.ts",
      "tests/package-explorer/unit/**/*.test.ts",
    ],
    environment: "node",
    // Some instance-manager tests deliberately exercise the real cross-process
    // instance claim, which spawns the Windows mutex helper as a child process.
    // Starting PowerShell on a cold CI runner can take several seconds, so the
    // default 5s per-test budget is not enough on windows-latest. Round 3 adds
    // launch-attempt handoff claims to the same tests, so 30s was again too tight
    // under parallel Windows load (the launch attempt now has a launcher, authority
    // and service handoff write). This only relaxes the deadline; a genuinely
    // hung test still fails.
    testTimeout: 120_000,
  },
});

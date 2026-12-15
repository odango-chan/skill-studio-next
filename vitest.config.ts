import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: [
      "tests/foundation/**/*.test.ts",
      "dsh/plugins/dsh-theme/test/**/*.test.ts",
      "extensions/dsh-for-vscode/test/unit/**/*.test.ts",
    ],
    environment: "node",
    // Some instance-manager tests deliberately exercise the real cross-process
    // instance claim, which spawns the Windows mutex helper as a child process.
    // Starting PowerShell on a cold CI runner can take several seconds, so the
    // default 5s per-test budget is not enough on windows-latest. This only
    // relaxes the deadline; a genuinely hung test still fails.
    testTimeout: 30_000,
  },
});

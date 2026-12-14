import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/foundation/**/*.test.ts", "dsh/plugins/dsh-theme/test/**/*.test.ts"],
    environment: "node",
  },
});

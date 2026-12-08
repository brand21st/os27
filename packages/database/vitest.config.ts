import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    globalSetup: ["test/global-setup.ts"],
    environment: "node",
    pool: "forks",
    hookTimeout: 120_000,
    testTimeout: 30_000,
    // All files share one database; run them one at a time.
    fileParallelism: false,
  },
});

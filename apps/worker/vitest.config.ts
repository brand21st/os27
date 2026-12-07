import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    environment: "node",
    pool: "forks",
    // Embedded Postgres with the real InsForge migrations (shared with packages/database), plus
    // a throwaway Redis.
    globalSetup: ["../../packages/database/test/global-setup.ts", "test/redis-setup.ts"],
    hookTimeout: 120_000,
    testTimeout: 30_000,
    fileParallelism: false,
  },
});

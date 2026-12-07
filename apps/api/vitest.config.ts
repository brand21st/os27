import swc from "unplugin-swc";
import { defineConfig } from "vitest/config";

// SWC (not esbuild) so Nest's dependency injection gets decorator metadata.
export default defineConfig({
  plugins: [swc.vite({ module: { type: "es6" } })],
  test: {
    include: ["test/**/*.test.ts"],
    environment: "node",
    pool: "forks",
    // Integration tests run against an embedded Postgres 15 with the real InsForge
    // migrations applied (shared with packages/database).
    globalSetup: ["../../packages/database/test/global-setup.ts"],
    hookTimeout: 120_000,
    testTimeout: 30_000,
    fileParallelism: false,
  },
});

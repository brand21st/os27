import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Unit tests for pure dashboard logic (no DOM).
export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL(".", import.meta.url)) } },
  test: {
    include: ["**/*.test.ts"],
    exclude: ["node_modules/**", ".next/**"],
    environment: "node",
  },
});

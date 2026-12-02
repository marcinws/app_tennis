import path from "node:path";
import { defineConfig } from "vitest/config";

// Standalone from astro.config.mjs. Tests run in node by default; the sync-queue integration tests
// switch to jsdom with a `// @vitest-environment jsdom` docblock and use the harness in src/test-support/.
export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "src"),
    },
  },
  test: {
    include: ["src/**/*.test.ts"],
    environment: "node",
  },
});

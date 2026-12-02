import { existsSync } from "node:fs";
import { defineConfig, devices } from "@playwright/test";

// Local secrets (E2E_USERNAME, E2E_PASSWORD) come from the gitignored .env.
// The preview (Cloudflare workerd) reads SUPABASE_URL / SUPABASE_KEY from .dev.vars.
// In CI the files are written by the job.
if (existsSync(".env")) process.loadEnvFile(".env");

// 4321 is Astro's default preview port (astro.config.mjs sets none; CI passes --port 4321).
// E2E_PORT overrides it when that port is taken on this machine.
const PORT = Number(process.env.E2E_PORT ?? 4321);
const baseURL = `http://localhost:${PORT}`;

export default defineConfig({
  testDir: "./tests/e2e",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: process.env.CI ? 1 : undefined,
  // CI prints each test to the job log and still writes the HTML report for the artifact.
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "html",
  use: {
    baseURL,
    // In CI the first failing attempt keeps its trace, so a flaky test that passes on retry still leaves evidence.
    trace: process.env.CI ? "retain-on-first-failure" : "on-first-retry",
    screenshot: "only-on-failure",
  },
  projects: [
    { name: "setup", testMatch: /.*\.setup\.ts/ },
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"], storageState: "playwright/.auth/user.json" },
      dependencies: ["setup"],
    },
  ],
  webServer: {
    // Production-like build + preview, on the port above.
    command: `npm run build && npm run preview -- --port ${PORT}`,
    url: baseURL,
    reuseExistingServer: !process.env.CI,
    timeout: 180_000,
    // Astro 7 moves `astro preview` into a background daemon when it detects an agent;
    // keep it in the foreground so Playwright owns the server.
    env: { ASTRO_PREVIEW_BACKGROUND: "1" },
  },
});

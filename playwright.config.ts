import { defineConfig, devices } from "@playwright/test";

const port = 3197;

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 2 : 0,
  reporter: "line",
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    trace: "on-first-retry",
    screenshot: "only-on-failure",
  },
  projects: [
    {
      name: "chromium",
      // Use the installed stable browser on managed Windows hosts, where
      // Playwright's per-sandbox browser cache can be ephemeral.
      use: { ...devices["Desktop Chrome"], channel: "chrome" },
    },
  ],
});

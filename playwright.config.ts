import { defineConfig, devices } from "@playwright/test";

// End-to-end tests run against the PRODUCTION build (`next build` then
// `next start`), never the dev server. Cache Components behave differently
// in production, and some errors only appear there.
//
// Port 3100 (not 3000) so a leftover `npm run dev` can never be tested by
// accident. `reuseExistingServer: false` makes Playwright fail loudly if the
// port is already taken, instead of silently testing whatever is running.
const PORT = 3100;
const baseURL = `http://localhost:${PORT}`;

export default defineConfig({
  testDir: "./e2e",
  // Playwright output stays out of git (see .gitignore).
  outputDir: "./test-results",

  fullyParallel: true,
  // Fail the run if someone leaves test.only in committed code on CI.
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",

  use: {
    baseURL,
    // Keep a trace only when a retry happens, to debug flaky CI failures.
    trace: "on-first-retry",
  },

  // Chromium is enough for now. Add Firefox and WebKit projects here later.
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],

  webServer: {
    command: `npm run build && npx next start --port ${PORT}`,
    url: baseURL,
    reuseExistingServer: false,
    // Covers the build step, not just server start-up.
    timeout: 180_000,
  },
});

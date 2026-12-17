import { existsSync } from "node:fs";
import path from "node:path";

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

// Locally, Playwright builds the app itself, so `npm run test:e2e` just works.
// CI builds once in its own step (so build failures show up on their own) and
// sets E2E_USE_EXISTING_BUILD=1, so the app is not built a second time.
// This is an explicit opt-in on purpose: it is NOT inferred from `CI`, so a
// local run can never silently skip the build.
const useExistingBuild = process.env.E2E_USE_EXISTING_BUILD === "1";
if (useExistingBuild && !existsSync(path.join(process.cwd(), ".next", "BUILD_ID"))) {
  throw new Error(
    "E2E_USE_EXISTING_BUILD=1 is set, but no production build was found in .next/. " +
      "Run `npm run build` first, or unset the variable to let Playwright build the app.",
  );
}
const startServer = `npx next start --port ${PORT}`;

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
    command: useExistingBuild ? startServer : `npm run build && ${startServer}`,
    url: baseURL,
    reuseExistingServer: false,
    // Covers the build step when Playwright runs it, not just server start-up.
    timeout: 180_000,
  },
});

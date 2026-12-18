import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { defineConfig, devices } from "@playwright/test";

// End-to-end tests run against the PRODUCTION build (`next build` then
// `next start`), never the dev server, and against the LOCAL Supabase stack
// (`npx supabase start` plus the committed seed). Nothing here can reach a
// hosted project: the helper below accepts loopback URLs only.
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

// The app and the test helpers both need the local stack's PUBLIC url and
// publishable key. Use what the environment provides (CI exports them);
// otherwise read them from `supabase status` (public values only).
function resolveSupabasePublicEnv(): Record<string, string> {
  let url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  let key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) {
    const out = execFileSync("node", ["scripts/local-supabase.mjs"], { encoding: "utf8" });
    for (const line of out.split("\n")) {
      const [name, ...rest] = line.split("=");
      if (name === "NEXT_PUBLIC_SUPABASE_URL") url = rest.join("=");
      if (name === "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY") key = rest.join("=");
    }
  }
  if (!url || !key) throw new Error("Local Supabase is not running. Start it with `npx supabase start`.");
  const host = new URL(url).hostname;
  if (!["127.0.0.1", "localhost", "[::1]"].includes(host)) {
    throw new Error(`E2E tests only run against the local Supabase stack, not ${host}.`);
  }
  return { NEXT_PUBLIC_SUPABASE_URL: url, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: key };
}

const supabaseEnv = resolveSupabasePublicEnv();
// Test helpers (e2e/support/db.ts) read the URL to refuse non-local hosts.
Object.assign(process.env, supabaseEnv);

const serverEnv: Record<string, string> = {
  ...supabaseEnv,
  // The demo buttons and password are public, synthetic, local-only values.
  DEMO_LOGIN_ENABLED: "true",
  DEMO_PASSWORD: "crystal-demo-2026",
};

// Specs that write data or create temporary logins. They run one at a time,
// after every read-only spec.
const MUTATING = /(review-lifecycle|employee-dashboard-states|employee-insights|manager-generation)\.spec\.ts/;

const startServer = `npx next start --port ${PORT}`;

export default defineConfig({
  testDir: "./e2e",
  // Playwright output stays out of git (see .gitignore).
  outputDir: "./test-results",
  globalSetup: "./e2e/support/global-setup.ts",
  globalTeardown: "./e2e/support/global-teardown.ts",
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
  //
  //  setup      signs the seeded accounts in once (real login form).
  //  read-only  specs that never change data. Run in parallel.
  //  mutating   specs that create or edit reviews. Run after read-only, one
  //             file at a time, on their own seeded employees.
  projects: [
    {
      name: "setup",
      testMatch: /auth\.setup\.ts/,
      use: { ...devices["Desktop Chrome"] },
    },
    {
      name: "read-only",
      testMatch: /.*\.spec\.ts/,
      testIgnore: MUTATING,
      dependencies: ["setup"],
      fullyParallel: true,
      use: { ...devices["Desktop Chrome"] },
    },
    {
      name: "mutating",
      testMatch: MUTATING,
      dependencies: ["read-only"],
      fullyParallel: false,
      workers: 1,
      use: { ...devices["Desktop Chrome"] },
    },
  ],
  webServer: {
    command: useExistingBuild ? startServer : `npm run build && ${startServer}`,
    url: `${baseURL}/login`,
    reuseExistingServer: false,
    env: serverEnv,
    // Covers the build step when Playwright runs it, not just server start-up.
    timeout: 180_000,
  },
});

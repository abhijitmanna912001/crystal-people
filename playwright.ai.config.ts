import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { defineConfig, devices } from "@playwright/test";

// END-TO-END TESTS FOR AI PERFORMANCE INSIGHTS: LOCAL, DOCKER-DEPENDENT.
//
// These run the whole feature in a real browser: Next.js (production build),
// the local Supabase stack, the generate-insight Edge Function in the real edge
// runtime, and a MOCKED OpenAI (a loopback server this suite starts). No real
// key, no network beyond this machine, only synthetic data.
//
// They are NOT part of `npm run test:e2e` and not run in CI, because they need
// things CI does not have. Before running:
//   1. npx supabase start                  (the local stack, seeded)
//   2. npm run functions:serve             (the Edge Function, in another terminal)
//   3. npm run build                       (a production build; reused here)
//   4. npm run test:e2e:ai
// The suite checks 1-3 first and says which one is missing.
//
// Differences from playwright.config.ts, on purpose:
//   * its own folder (e2e-ai/), output folder and port (3101), so the two never mix;
//   * ONE worker, files and tests in order: they share one database, one mock
//     OpenAI and the per-employee cooldown;
//   * the Next server is started by the global setup (not by `webServer`) so its
//     log is written to a file the tests can read, to prove nothing sensitive is logged.
const PORT = 3101;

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
    throw new Error(`These tests only run against the local Supabase stack, not ${host}.`);
  }
  return { NEXT_PUBLIC_SUPABASE_URL: url, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: key };
}
if (!existsSync(path.join(process.cwd(), ".next", "BUILD_ID"))) {
  throw new Error("No production build found in .next/. Run `npm run build` first.");
}
// The global setup, the helpers and the app all read these.
Object.assign(process.env, resolveSupabasePublicEnv(), { AI_E2E_PORT: String(PORT) });

export default defineConfig({
  testDir: "./e2e-ai",
  outputDir: "./test-results-ai",
  globalSetup: "./e2e-ai/support/global-setup.ts",
  forbidOnly: !!process.env.CI,
  retries: 0,
  workers: 1,
  fullyParallel: false,
  timeout: 120_000,
  expect: { timeout: 10_000 },
  reporter: [["list"]],
  use: { baseURL: `http://localhost:${PORT}`, trace: "retain-on-failure" },
  projects: [
    { name: "setup", testMatch: /auth\.setup\.ts/, use: { ...devices["Desktop Chrome"] } },
    { name: "ai", testIgnore: /auth\.setup\.ts/, dependencies: ["setup"], use: { ...devices["Desktop Chrome"] } },
  ],
});

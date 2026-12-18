import { defineConfig } from "vitest/config";

// Edge Function integration tests. LOCAL ONLY, and not part of CI: they need the
// local Supabase stack AND `npm run functions:serve` running (the function in the
// real edge runtime), and they start a mock OpenAI server on loopback. They use
// no real key and send nothing off this machine.
// Files run serially because they share one database.
export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    environment: "node",
    include: ["tests/functions/**/*.test.ts"],
    globalSetup: ["./tests/support/global-setup.ts"],
    fileParallelism: false,
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});

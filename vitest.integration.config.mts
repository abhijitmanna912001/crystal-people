import { defineConfig } from "vitest/config";

// Integration tests run against the LOCAL Supabase stack (`npx supabase start`
// + seed). They talk to PostgREST/GoTrue over HTTP and never need Next.js.
// Files run serially because they share one database.
export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    environment: "node",
    include: ["tests/integration/**/*.test.ts"],
    globalSetup: ["./tests/support/global-setup.ts"],
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});

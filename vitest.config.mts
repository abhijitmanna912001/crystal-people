import { fileURLToPath } from "node:url";

import { defineConfig } from "vitest/config";

// Vitest config for unit and component tests.
// Separate from next.config.ts on purpose: Vitest runs on Vite, not Next.
// Async Server Components and navigation are NOT testable here; those are
// covered later by Playwright against a running app.
export default defineConfig({
  resolve: {
    // Reuse the "@/*" -> "src/*" alias from tsconfig.json so tests import
    // modules exactly like the application does.
    tsconfigPaths: true,
    alias: {
      // The real `server-only` package throws outside a React Server Component,
      // which is where Vitest runs. Tests get an empty module instead. This is
      // test configuration only: Next.js still loads the real package.
      "server-only": fileURLToPath(new URL("./vitest.server-only-stub.ts", import.meta.url)),
    },
  },
  test: {
    // Simulated browser DOM for rendering React components.
    environment: "jsdom",
    // Runs before every test file (matchers and automatic cleanup).
    setupFiles: ["./vitest.setup.ts"],
    // Only look inside src/ and the Edge Function shared modules. Keeps .next/
    // and node_modules/ out of discovery. The shared modules (pure TypeScript,
    // no Deno or browser APIs) are tested here, in Node, with mocked OpenAI.
    include: ["src/**/*.{test,spec}.{ts,tsx}", "supabase/functions/**/*.test.ts"],
  },
});

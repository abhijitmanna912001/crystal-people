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
  },
  test: {
    // Simulated browser DOM for rendering React components.
    environment: "jsdom",
    // Runs before every test file (matchers and automatic cleanup).
    setupFiles: ["./vitest.setup.ts"],
    // Only look inside src/. Keeps .next/ and node_modules/ out of discovery.
    include: ["src/**/*.{test,spec}.{ts,tsx}"],
  },
});

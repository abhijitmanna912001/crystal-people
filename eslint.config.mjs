import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Playwright output (the HTML report ships the trace viewer's bundled
    // JavaScript after a failed run). Generated, git-ignored, never ours to lint.
    "playwright-report/**",
    "test-results/**",
    "test-results-ai/**",
  ]),
  // Application code must never import test support: the synthetic fixtures
  // (src/test/fixtures) would be bundled into the build and shown to users.
  // The app reads people and reviews from the database. Tests and src/test
  // itself may import them freely.
  {
    files: ["src/**/*.{ts,tsx}"],
    ignores: ["src/**/*.test.{ts,tsx}", "src/test/**"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["@/test", "@/test/*", "**/test/fixtures", "**/test/fixtures/*"],
              message:
                "Application code must not import test support or the synthetic fixtures. Read from the database through a queries module instead.",
            },
          ],
        },
      ],
    },
  },
]);

export default eslintConfig;

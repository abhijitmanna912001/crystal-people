// Adds DOM matchers such as toBeDisabled() and toHaveClass() to Vitest's
// expect, including their TypeScript types.
import "@testing-library/jest-dom/vitest";

import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";

// React Testing Library only unmounts rendered components between tests
// automatically when the test runner exposes global hooks. We keep Vitest's
// globals off (explicit imports, no hidden types), so register cleanup here.
afterEach(() => {
  cleanup();
});

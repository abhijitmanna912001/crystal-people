import type { TestProject } from "vitest/node";

import {
  EMPLOYEE_EMAIL,
  MANAGER_EMAIL,
  OTHER_EMPLOYEE_EMAIL,
  assertBaselineIntact,
  restoreReviewBaseline,
  signInForToken,
} from "./local-db";

declare module "vitest" {
  export interface ProvidedContext {
    tokens: { manager: string; employee: string; otherEmployee: string };
  }
}

/**
 * Signs in once for the whole run (the local auth rate limit is 30 sign-ins
 * per 5 minutes per IP) and starts from the seeded review baseline.
 */
export default async function setup(project: TestProject) {
  restoreReviewBaseline();
  assertBaselineIntact();
  project.provide("tokens", {
    manager: await signInForToken(MANAGER_EMAIL),
    employee: await signInForToken(EMPLOYEE_EMAIL),
    otherEmployee: await signInForToken(OTHER_EMPLOYEE_EMAIL),
  });
  return () => {
    restoreReviewBaseline();
  };
}

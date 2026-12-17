import { MOCK_EMPLOYEES, MOCK_MANAGER } from "@/features/employees/mock-data";

import type { AppRole } from "./nav-config";

export type DemoIdentity = {
  name: string;
  email: string;
  jobTitle: string;
};

/**
 * Static, synthetic identities for the demo shell. They come straight from the
 * synthetic data module, are not read from a session, and prove nothing about
 * who is using the app.
 */
export const DEMO_IDENTITIES: Readonly<Record<AppRole, DemoIdentity>> = {
  manager: MOCK_MANAGER,
  employee: MOCK_EMPLOYEES[0],
};

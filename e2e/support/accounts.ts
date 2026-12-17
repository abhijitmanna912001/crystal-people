import path from "node:path";

/** Seeded, synthetic demo logins (supabase/seed.sql). Public local-only values. */
export const DEMO_PASSWORD = "crystal-demo-2026";

export const ACCOUNTS = {
  manager: { email: "marcus.hale@example.com", name: "Marcus Hale" },
  employee: { email: "amara.okafor@example.com", name: "Amara Okafor", fixtureId: "emp-001" },
  otherEmployee: {
    email: "bastian.lindqvist@example.com",
    name: "Bastian Lindqvist",
    fixtureId: "emp-002",
  },
} as const;

export type AccountKey = keyof typeof ACCOUNTS;

const AUTH_DIR = path.join(process.cwd(), "playwright", ".auth");

/** Where auth.setup.ts stores each account's signed-in browser state (git-ignored). */
export function storageStatePath(account: AccountKey): string {
  return path.join(AUTH_DIR, `${account}.json`);
}

/** "emp-013" -> the employee's database uuid (seed.sql). */
export function employeeId(fixtureId: string): string {
  const n = Number(fixtureId.replace("emp-", ""));
  return `e0000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
}

export const MANAGER_ID = "a0000000-0000-4000-8000-000000000001";

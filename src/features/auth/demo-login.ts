import "server-only";

// Server-side configuration for the one-click demo accounts.
//
// SERVER ONLY. The demo password is read from the environment here and nowhere
// else. It has no NEXT_PUBLIC_ prefix, so Next.js never inlines it, and this
// module imports "server-only", so a Client Component that imports it fails the
// build. The password never reaches a browser.
//
// The demo accounts are the two synthetic people seeded by supabase/seed.sql.
// Their emails are public synthetic values; the PASSWORD is a public demo
// credential, set per environment (see .env.example and docs/supabase.md).
// Demo sign-in is OFF unless DEMO_LOGIN_ENABLED is exactly "true".

export const DEMO_ACCOUNTS = {
  manager: { email: "marcus.hale@example.com" },
  employee: { email: "amara.okafor@example.com" },
} as const;

export type DemoRole = keyof typeof DEMO_ACCOUNTS;

export function isDemoRole(value: unknown): value is DemoRole {
  return value === "manager" || value === "employee";
}

/** True only when DEMO_LOGIN_ENABLED is exactly "true". Read on every call. */
export function isDemoLoginEnabled(): boolean {
  return process.env.DEMO_LOGIN_ENABLED === "true";
}

/** The demo password, or `null` when it is not configured. Never log or return it. */
export function readDemoPassword(): string | null {
  const password = process.env.DEMO_PASSWORD;
  return password ? password : null;
}

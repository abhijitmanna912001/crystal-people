/**
 * Test-only access to the LOCAL Supabase stack (never hosted).
 *
 * - `LOCAL_SUPABASE_URL` / publishable key come from the NEXT_PUBLIC_* env
 *   (exported by `node scripts/local-supabase.mjs`) or are resolved from
 *   `supabase status` when unset.
 * - Privileged SQL is run through `docker exec ... psql` in the local DB
 *   container as the local `postgres` superuser. Nothing here can reach a
 *   hosted project, and every entry point refuses non-loopback URLs.
 */
import { execFileSync } from "node:child_process";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";

export const DEMO_PASSWORD = "crystal-demo-2026";
export const MANAGER_EMAIL = "marcus.hale@example.com";
export const EMPLOYEE_EMAIL = "amara.okafor@example.com"; // emp-001
export const OTHER_EMPLOYEE_EMAIL = "bastian.lindqvist@example.com"; // emp-002

export const MANAGER_ID = "a0000000-0000-4000-8000-000000000001";
export const baselineReviewFilter = "id::text not like 'd0000000-0000-4000-8000-%'";

export function employeeUuid(n: number): string {
  return `e0000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
}

const DB_CONTAINER = process.env.SUPABASE_DB_CONTAINER ?? "supabase_db_crystal-people";

function resolvePublicEnv(): { url: string; key: string } {
  let url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  let key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) {
    const out = execFileSync("node", ["scripts/local-supabase.mjs"], { encoding: "utf8" });
    for (const line of out.split("\n")) {
      if (line.startsWith("NEXT_PUBLIC_SUPABASE_URL=")) url = line.split("=").slice(1).join("=");
      if (line.startsWith("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=")) {
        key = line.split("=").slice(1).join("=");
      }
    }
  }
  if (!url || !key) throw new Error("Local Supabase is not running (run `npx supabase start`).");
  const host = new URL(url).hostname;
  if (!["127.0.0.1", "localhost", "[::1]"].includes(host)) {
    throw new Error(`Refusing to run integration tests against non-local host: ${host}`);
  }
  return { url, key };
}

const env = resolvePublicEnv();
export const SUPABASE_URL = env.url;
export const PUBLISHABLE_KEY = env.key;

/** Runs SQL as the local postgres superuser. Returns trimmed stdout. */
export function sql(statement: string): string {
  return execFileSync(
    "docker",
    ["exec", "-i", DB_CONTAINER, "psql", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-Atq"],
    { input: statement, encoding: "utf8" },
  ).trim();
}

/** Removes every review that is not part of the seed. */
export function restoreReviewBaseline(): void {
  sql(`delete from public.performance_reviews where ${baselineReviewFilter};`);
}

/** Restores seed values for reviews the tests may have edited. */
export function assertBaselineIntact(): void {
  const n = sql("select count(*) from public.performance_reviews;");
  if (n !== "164") throw new Error(`Expected the 164 seeded reviews, found ${n}. Run \`npm run db:reset\`.`);
}

export function newClient(): SupabaseClient {
  return createClient(SUPABASE_URL, PUBLISHABLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}

export async function signInForToken(email: string): Promise<string> {
  const client = newClient();
  const { data, error } = await client.auth.signInWithPassword({ email, password: DEMO_PASSWORD });
  if (error || !data.session) throw new Error(`Sign-in failed for ${email}: ${error?.message}`);
  return data.session.access_token;
}

/** A client that sends an already issued access token (no extra sign-in). */
export function clientWithToken(accessToken: string | null): SupabaseClient {
  return createClient(SUPABASE_URL, PUBLISHABLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: accessToken ? { headers: { Authorization: `Bearer ${accessToken}` } } : {},
  });
}

import "server-only";

import { redirect } from "next/navigation";
import { cache } from "react";

import { createClient } from "@/lib/supabase/server";
import type { Enums } from "@/types/database";

// Who is making this request, and what are they allowed to be?
//
//   Identity  comes from the session token, verified with getClaims() (it checks
//             the token's signature; it never just trusts the cookie).
//   Role      comes ONLY from the employees table, looked up by that verified
//             user id, with the user's own JWT so RLS applies. Nothing in the
//             token or in user metadata (app_metadata, user_metadata, a "role"
//             claim) is ever read as a role: a user can edit some of that, and
//             a stale token would keep an old role.
//
// The cached functions (getCurrentUser, getCurrentEmployee) are deduplicated per
// request by React.cache, which is scoped to one request on the server and is
// never shared between users. A Server Action that signs a user in or out must
// NOT use them afterwards in the same request: they could still return the
// answer from before the change. Such actions call `resolveCurrentEmployee`
// with their own client instead, which always asks again.

export type AppRole = Enums<"app_role">;

/** A verified signed-in user. Says nothing about roles. */
export type CurrentUser = {
  authUserId: string;
  email: string | null;
};

/** A signed-in user's employee record. `role` is the trusted database role. */
export type CurrentEmployee = {
  id: string;
  authUserId: string;
  name: string;
  email: string;
  jobTitle: string;
  role: AppRole;
};

/** Where each role lands after sign-in, and where a wrong-area visitor is sent. */
export function homePathForRole(role: AppRole): "/manager" | "/employee" {
  return role === "manager" ? "/manager" : "/employee";
}

function isAppRole(value: unknown): value is AppRole {
  return value === "manager" || value === "employee";
}

export type ServerClient = Awaited<ReturnType<typeof createClient>>;

async function readUser(supabase: ServerClient): Promise<CurrentUser | null> {
  try {
    const { data, error } = await supabase.auth.getClaims();
    if (error || !data) return null;
    const { sub, email } = data.claims;
    if (typeof sub !== "string" || sub.length === 0) return null;
    return { authUserId: sub, email: typeof email === "string" ? email : null };
  } catch {
    // The auth server could not be reached: nobody can be verified.
    return null;
  }
}

/**
 * The verified signed-in user, or `null` for an anonymous visitor, an invalid
 * or forged session, or a failed verification.
 */
export const getCurrentUser = cache(async (): Promise<CurrentUser | null> => {
  const supabase = await createClient();
  return readUser(supabase);
});

/**
 * Looks up the employee record for the user `supabase` is signed in as. NOT
 * cached: every call verifies the session and queries again, so it is the one to
 * use right after a sign-in or sign-out. Returns `null` when nobody is signed in
 * or the user has no employee record (such a user has no access to anything).
 * Throws when the database can not be read, so a failure is never mistaken for
 * "not an employee".
 */
export async function resolveCurrentEmployee(supabase: ServerClient): Promise<CurrentEmployee | null> {
  const user = await readUser(supabase);
  if (!user) return null;

  // Filtering on the verified user id is for correctness: a manager's RLS lets
  // them read every employee row, so without it this would return many rows.
  const { data, error } = await supabase
    .from("employees")
    .select("id, name, email, job_title, role")
    .eq("auth_user_id", user.authUserId)
    .maybeSingle();

  if (error) {
    // Only the code is logged: no query text, no user data.
    console.error(`Could not load the employee record (database error ${error.code}).`);
    throw new Error("Could not load the employee record.");
  }
  if (!data) return null;
  if (!isAppRole(data.role)) {
    console.error("The employee record has an unknown role.");
    throw new Error("The employee record has an unknown role.");
  }

  return {
    id: data.id,
    authUserId: user.authUserId,
    name: data.name,
    email: data.email,
    jobTitle: data.job_title,
    role: data.role,
  };
}

/**
 * The signed-in user's employee record for rendering, or `null` (see
 * `resolveCurrentEmployee`). Deduplicated per request.
 */
export const getCurrentEmployee = cache(async (): Promise<CurrentEmployee | null> => {
  const supabase = await createClient();
  return resolveCurrentEmployee(supabase);
});

/**
 * The signed-in user's employee record. Anyone else (anonymous, an invalid
 * session, or no employee record) is sent to /login.
 */
export async function requireEmployee(): Promise<CurrentEmployee> {
  const employee = await getCurrentEmployee();
  if (!employee) redirect("/login");
  return employee;
}

/**
 * Like `requireEmployee`, and the user's database role must be `role`.
 * A signed-in user with the other role is sent to their own area. This is a
 * navigation helper: the data behind a page is protected by RLS regardless.
 */
export async function requireRole(role: AppRole): Promise<CurrentEmployee> {
  const employee = await requireEmployee();
  if (employee.role !== role) redirect(homePathForRole(employee.role));
  return employee;
}

"use server";

// Sign-in, demo sign-in and sign-out.
//
// A Server Action is a public POST endpoint: anyone can call it with any
// arguments, whatever the UI looks like. So every action here
//   - treats its arguments as untrusted and checks what they really are;
//   - never takes a role from the caller: the role it acts on is read from the
//     employees table, after the credentials were accepted;
//   - uses the user-scoped Supabase client only (publishable key + the user's own
//     session), never a service-role key.
//
// None of the three needs a signed-in caller (signing in is how you become
// one, and signing out is harmless for anyone). Actions that DO need a user
// (Task 7) start with their own getCurrentEmployee() check.
//
// On success an action redirects, so only failures ever return. `redirect()`
// throws, which is why it is always called outside a try/catch.
//
// A "use server" file may only export async functions: helpers stay private
// and shared values live in ./auth-messages.

import { cookies } from "next/headers";
import { redirect } from "next/navigation";

import { homePathForRole, resolveCurrentEmployee, type AppRole } from "@/lib/auth/session";
import { hardenCookieOptions, isSupabaseAuthCookie } from "@/lib/supabase/cookies";
import { createClient } from "@/lib/supabase/server";

import {
  DEMO_UNAVAILABLE_MESSAGE,
  INVALID_CREDENTIALS_MESSAGE,
  INVALID_INPUT_MESSAGE,
  NO_ACCESS_MESSAGE,
  SERVICE_UNAVAILABLE_MESSAGE,
  TOO_MANY_ATTEMPTS_MESSAGE,
  failure,
  type AuthFailure,
} from "./auth-messages";
import { DEMO_ACCOUNTS, isDemoLoginEnabled, isDemoRole, readDemoPassword } from "./demo-login";
import { validateLogin } from "./validate-login";

// Generous upper bounds, only to refuse absurd payloads. Real emails are at most
// 254 characters; the password has no rule of ours beyond "not empty".
const MAX_EMAIL_LENGTH = 254;
const MAX_PASSWORD_LENGTH = 1024;

type ServerClient = Awaited<ReturnType<typeof createClient>>;
type Outcome = { ok: true; role: AppRole } | AuthFailure;

/**
 * Removes every Supabase session cookie. `auth.signOut()` normally does this,
 * but it returns early (keeping the cookies) when the Auth server can not be
 * reached, and a sign-out that leaves the user signed in is not acceptable.
 */
async function clearAuthCookies(): Promise<void> {
  const store = await cookies();
  for (const { name } of store.getAll()) {
    if (isSupabaseAuthCookie(name)) store.set(name, "", hardenCookieOptions({ maxAge: 0 }));
  }
}

/** Ends only THIS browser's session (scope "local"), then makes sure the cookies are gone. */
async function endSession(supabase: ServerClient | null): Promise<void> {
  try {
    await supabase?.auth.signOut({ scope: "local" });
  } catch {
    // The cookies are removed below either way.
  }
  await clearAuthCookies();
}

/**
 * Maps an Auth error to a message without revealing whether an account exists.
 * Any 4xx other than "slow down" (wrong password, unknown email, unconfirmed
 * email, ...) is the same generic message; anything else is a service problem.
 */
function messageForAuthError(error: { status?: number }): string {
  const status = error.status ?? 0;
  if (status === 429) return TOO_MANY_ATTEMPTS_MESSAGE;
  if (status >= 400 && status < 500) return INVALID_CREDENTIALS_MESSAGE;
  return SERVICE_UNAVAILABLE_MESSAGE;
}

/**
 * Signs in with email and password, then asks the DATABASE who the user is.
 *
 * It uses `resolveCurrentEmployee` with this action's own client, not the
 * cached getCurrentEmployee(): the cached helper may remember an answer from
 * before this sign-in. When `requiredRole` is given, the account must have
 * exactly that database role (the demo buttons use it), otherwise the new
 * session is ended again.
 */
async function authenticate(email: string, password: string, requiredRole?: AppRole): Promise<Outcome> {
  let supabase: ServerClient;
  try {
    supabase = await createClient();
  } catch (error) {
    // A configuration problem. The message names the variable, never a value.
    console.error(error instanceof Error ? error.message : "Supabase is not configured.");
    return failure(SERVICE_UNAVAILABLE_MESSAGE);
  }

  const { error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) {
    // Only the status and code are logged: never the email or the password.
    console.error(`Sign-in was refused (status ${error.status ?? "none"}, ${error.code ?? "no code"}).`);
    return failure(messageForAuthError(error));
  }

  let employee: Awaited<ReturnType<typeof resolveCurrentEmployee>>;
  try {
    employee = await resolveCurrentEmployee(supabase);
  } catch {
    // The database could not be read. Do not leave a half-finished sign-in behind.
    await endSession(supabase);
    return failure(SERVICE_UNAVAILABLE_MESSAGE);
  }

  // A valid login without an employee record has no access to anything. End the
  // session so nobody is left signed in as a user the app can not place.
  if (!employee) {
    await endSession(supabase);
    return failure(NO_ACCESS_MESSAGE);
  }
  if (requiredRole && employee.role !== requiredRole) {
    await endSession(supabase);
    return failure(DEMO_UNAVAILABLE_MESSAGE);
  }
  return { ok: true, role: employee.role };
}

/**
 * Signs in with the credentials typed into the login form.
 * Returns only on failure. On success it redirects to the user's own area, which
 * is decided by their employee record, not by anything the browser sent.
 */
export async function signIn(credentials: { email: string; password: string }): Promise<AuthFailure> {
  // Arguments arrive from the network: check their real types, whatever TypeScript says.
  const email = typeof credentials?.email === "string" ? credentials.email.trim() : "";
  const password = typeof credentials?.password === "string" ? credentials.password : "";

  const errors = validateLogin({ email, password });
  if (
    errors.email ||
    errors.password ||
    email.length > MAX_EMAIL_LENGTH ||
    password.length > MAX_PASSWORD_LENGTH
  ) {
    return failure(INVALID_INPUT_MESSAGE);
  }

  const outcome = await authenticate(email, password);
  if (!outcome.ok) return outcome;
  redirect(homePathForRole(outcome.role));
}

/**
 * One-click demo sign-in. Off unless DEMO_LOGIN_ENABLED is "true". `role` comes
 * from the browser, so it is only ever used to PICK one of two fixed accounts,
 * and the account is then required to really have that database role. The demo
 * password is read here, on the server, and never sent anywhere.
 */
export async function signInAsDemo(role: string): Promise<AuthFailure> {
  if (!isDemoLoginEnabled() || !isDemoRole(role)) return failure(DEMO_UNAVAILABLE_MESSAGE);

  const password = readDemoPassword();
  if (!password) {
    console.error("DEMO_LOGIN_ENABLED is true but DEMO_PASSWORD is not set.");
    return failure(DEMO_UNAVAILABLE_MESSAGE);
  }

  const outcome = await authenticate(DEMO_ACCOUNTS[role].email, password, role);
  if (!outcome.ok) {
    // "Incorrect email or password" would be a confusing thing to tell someone who typed neither.
    return failure(
      outcome.message === INVALID_CREDENTIALS_MESSAGE ? DEMO_UNAVAILABLE_MESSAGE : outcome.message,
    );
  }
  redirect(homePathForRole(outcome.role));
}

/** The form-action version of `signInAsDemo` (the demo buttons submit a plain form). */
export async function signInAsDemoFromForm(
  _previous: AuthFailure | null,
  formData: FormData,
): Promise<AuthFailure | null> {
  const role = formData.get("role");
  return signInAsDemo(typeof role === "string" ? role : "");
}

/** Ends this browser's session and returns to the login page. Safe to call when signed out. */
export async function signOut(): Promise<void> {
  let supabase: ServerClient | null = null;
  try {
    supabase = await createClient();
  } catch {
    // Not configured: there is nothing to revoke, but the cookies still go.
  }
  await endSession(supabase);
  redirect("/login");
}

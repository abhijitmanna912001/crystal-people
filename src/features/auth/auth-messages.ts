// What the sign-in Server Actions tell the browser. A plain module (no
// "use server", no "use client"), because a "use server" file may only export
// async functions, and both the actions and the client components need these.
//
// Wording rules:
//   - A wrong password and an unknown email give the SAME message, so the form
//     can not be used to find out which accounts exist.
//   - The two other failures (no access, service trouble) are only reached
//     after the credentials were accepted, or when the server itself is at fault.

/** What an action returns when sign-in did NOT happen. Success never returns: it redirects. */
export type AuthFailure = { ok: false; message: string };

export const INVALID_INPUT_MESSAGE = "Enter your email address and password.";
export const INVALID_CREDENTIALS_MESSAGE = "Incorrect email or password.";
export const TOO_MANY_ATTEMPTS_MESSAGE = "Too many attempts. Wait a moment, then try again.";
export const SERVICE_UNAVAILABLE_MESSAGE = "Sign-in is not available right now. Try again in a moment.";
export const NO_ACCESS_MESSAGE =
  "This account is not set up to use Crystal People. Ask your administrator for access.";
export const DEMO_UNAVAILABLE_MESSAGE = "Demo sign-in is not available.";

export function failure(message: string): AuthFailure {
  return { ok: false, message };
}

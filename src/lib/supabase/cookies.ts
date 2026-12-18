// Cookie attributes for the Supabase session cookies.
//
// `@supabase/ssr` writes auth cookies with `httpOnly: false` so that its
// browser client can read them. This app has no browser Supabase client: every
// Supabase call happens on the server. So the session cookies can be HttpOnly,
// which keeps a script injected into a page (XSS) from reading the tokens.
//
// If a browser Supabase client is ever added, this helper has to change.
//
// No `server-only` import: both `proxy.ts` and the server client use it.

import type { CookieOptions } from "@supabase/ssr";

/**
 * True for the cookies `@supabase/ssr` keeps the session in: "sb-<project>-auth-token",
 * its numbered chunks ("...auth-token.0", ".1") and the PKCE "...-code-verifier".
 * Used to make sure sign-out removes every one of them.
 */
export function isSupabaseAuthCookie(name: string): boolean {
  return /^sb-[^.]+-auth-token(?:\.\d+)?$/.test(name) || /^sb-[^.]+-auth-token-code-verifier$/.test(name);
}

/**
 * Returns the library's cookie options with the security attributes forced:
 * HttpOnly, SameSite=Lax, and Secure in production builds. Other attributes
 * (path, max age, and the zero max age the library uses to delete a cookie) are
 * kept as they are.
 *
 * `Secure` follows `NODE_ENV`, not the request, because the proxy and Server
 * Actions see requests differently. Browsers accept Secure cookies on
 * http://localhost, so `next start` on a developer machine still works.
 */
export function hardenCookieOptions(options: CookieOptions | undefined): CookieOptions {
  return {
    ...options,
    path: options?.path ?? "/",
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
  };
}

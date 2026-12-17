import "server-only";

import { createServerClient } from "@supabase/ssr";
import { io } from "next/cache";
import { cookies } from "next/headers";

import type { Database } from "@/types/database";

import { hardenCookieOptions } from "./cookies";
import { getSupabaseEnv } from "./env";

/**
 * A Supabase client for ONE request, acting as the signed-in user.
 *
 * - It uses the publishable key plus the user's own session cookies, so every
 *   query carries the user's JWT and Postgres RLS decides what is visible.
 *   There is no service-role or secret key anywhere in this app.
 * - Create a new client per request (call this inside the request, never at
 *   module level, never inside a shared cache). It reads this request's cookies.
 * - It does not refresh the session. Only `proxy.ts` refreshes tokens; doing it
 *   in two places can invalidate the refresh token and sign users out.
 *
 * Throws `SupabaseConfigError` when the environment is missing or unsafe.
 */
export async function createClient() {
  // cookies() FIRST. During `next build`, reading it is what tells Next.js that
  // this code is request-time and must not run while prerendering, so the build
  // never reaches the environment check below (CI builds without Supabase
  // settings).
  const cookieStore = await cookies();

  // io() SECOND. With partialPrefetching, cookies() can resolve while Next.js
  // prerenders a page for the browser to prefetch, and the Supabase client then
  // reads the clock (Date.now()) inside its auth calls, which a prerender
  // forbids. Awaiting io() stops every prerender here, so nothing after it, and
  // nothing the returned client does later, runs outside a real request.
  // On a real request it resolves immediately.
  await io();

  // At run time the order of these checks does not matter: a missing or unsafe
  // setting still throws here, on the request that needs it.
  const { url, publishableKey } = getSupabaseEnv();

  return createServerClient<Database>(url, publishableKey, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        // The cache headers the library offers as a second argument can not be
        // set from here, and Server Components can not write cookies at all.
        // `proxy.ts` is the one place that persists refreshed cookies and
        // applies those headers.
        try {
          for (const { name, value, options } of cookiesToSet) {
            cookieStore.set(name, value, hardenCookieOptions(options));
          }
        } catch {
          // Called from a Server Component: writing cookies is not allowed.
          // Safe to ignore because the proxy has already refreshed the session.
        }
      },
    },
  });
}

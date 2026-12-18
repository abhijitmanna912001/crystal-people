// Session refresh and the anonymous-user redirect, called from src/proxy.ts.
//
// This is the ONLY place that refreshes Supabase tokens. Server Components and
// Server Actions read the already-refreshed cookies. Refreshing in two places
// can use up a single-use refresh token and sign people out at random.
//
// The proxy is a UX layer, not the security boundary: it sends anonymous
// visitors to /login early. Authorization is decided by the queries, the
// Server Actions and Postgres RLS (see docs/folder-conventions.md). Roles are
// never read here, because they live in the employees table, not the token.

import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

import type { Database } from "@/types/database";

import { hardenCookieOptions } from "./cookies";
import { getSupabaseEnv, type SupabaseEnv } from "./env";

/** The two areas that need a signed-in user. Matched on the first path segment. */
const PROTECTED_AREAS = new Set(["manager", "employee"]);

/** The headers `@supabase/ssr` asks us to copy so a CDN never caches a session. */
const CACHE_HEADERS = ["cache-control", "expires", "pragma"] as const;

/**
 * True when `pathname` is inside /manager or /employee.
 *
 * It looks at the path the way the router will, not the way it was typed:
 * percent-escapes are decoded (so "/%6danager" is /manager), repeated and
 * trailing slashes are ignored, and case is ignored. An escape that can not be
 * decoded counts as protected, so a malformed path never slips through.
 */
export function isProtectedPath(pathname: string): boolean {
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return true;
  }
  const [first] = decoded.toLowerCase().split("/").filter(Boolean);
  return first !== undefined && PROTECTED_AREAS.has(first);
}

/** Copies the session cookies and cache headers from one response onto another. */
function copySessionState(from: NextResponse, to: NextResponse): NextResponse {
  for (const cookie of from.cookies.getAll()) to.cookies.set(cookie);
  for (const name of CACHE_HEADERS) {
    const value = from.headers.get(name);
    if (value) to.headers.set(name, value);
  }
  return to;
}

/**
 * Redirects to /login. The target is a fixed path: the query string is dropped
 * and no "next" or "redirect" parameter is added, so there is nothing for an
 * attacker to point at another site.
 *
 * 303 (not 307) so a Server Action POST that arrives without a session is
 * followed as a plain GET of the login page.
 */
function redirectToLogin(request: NextRequest, session: NextResponse): NextResponse {
  const url = request.nextUrl.clone();
  url.pathname = "/login";
  url.search = "";
  url.hash = "";
  return copySessionState(session, NextResponse.redirect(url, 303));
}

export async function updateSession(request: NextRequest): Promise<NextResponse> {
  const protectedPath = isProtectedPath(request.nextUrl.pathname);
  let supabaseResponse = NextResponse.next({ request });

  let env: SupabaseEnv;
  try {
    env = getSupabaseEnv();
  } catch (error) {
    // Fail closed: without configuration nobody can be verified, so the
    // protected areas stay shut. Public pages (such as /login) still render so
    // the problem is visible instead of the whole site returning an error.
    console.error(error instanceof Error ? error.message : "Supabase is not configured.");
    return protectedPath ? redirectToLogin(request, supabaseResponse) : supabaseResponse;
  }

  // A new client for every request. Never keep one in a module-level variable.
  const supabase = createServerClient<Database>(env.url, env.publishableKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet, headers) {
        // Hand the refreshed tokens to the Server Components that render next...
        for (const { name, value } of cookiesToSet) request.cookies.set(name, value);
        supabaseResponse = NextResponse.next({ request });
        // ...and to the browser.
        for (const { name, value, options } of cookiesToSet) {
          supabaseResponse.cookies.set(name, value, hardenCookieOptions(options));
        }
        for (const [name, value] of Object.entries(headers ?? {})) {
          supabaseResponse.headers.set(name, value);
        }
      },
    },
  });

  // Nothing may run between creating the client and this call. getClaims()
  // verifies the token's signature and refreshes it when it has expired.
  let authenticated = false;
  try {
    const { data, error } = await supabase.auth.getClaims();
    const subject = data?.claims?.sub;
    authenticated = !error && typeof subject === "string" && subject.length > 0;
  } catch {
    // The auth server could not be reached: treat the visitor as anonymous.
    authenticated = false;
  }

  if (!authenticated && protectedPath) {
    return redirectToLogin(request, supabaseResponse);
  }

  // Return the response the cookie writer built. An older one would not carry
  // the refreshed cookies and the user would be signed out on the next request.
  return supabaseResponse;
}

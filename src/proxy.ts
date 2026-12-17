import type { NextRequest } from "next/server";

import { updateSession } from "@/lib/supabase/proxy";

// Next.js 16 runs this file before every matched request (it replaces the old
// middleware.ts). It refreshes the Supabase session and sends anonymous
// visitors who ask for /manager or /employee to /login. It is a UX layer:
// authorization is enforced again in queries, Server Actions and Postgres RLS.
export async function proxy(request: NextRequest) {
  return updateSession(request);
}

// Matcher. The proxy runs on every route EXCEPT Next.js's own build assets,
// which hold no page content and never need a session:
//   - _next/static   compiled JavaScript and CSS
//   - _next/image    image optimisation
//   - favicon.ico
//
// Deliberately NOT excluded: file-extension patterns such as "*.png". A dynamic
// segment like /manager/employees/[employeeId] can end in ".png", so an
// extension exclusion would let a crafted URL skip the proxy. The public/
// folder is empty, so nothing is lost by running on everything else.
//
// A Server Action is a POST to the page that uses it, so a path excluded here
// would also skip the proxy for its actions. Nothing is excluded that has
// actions; each action still re-checks auth itself.
export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};

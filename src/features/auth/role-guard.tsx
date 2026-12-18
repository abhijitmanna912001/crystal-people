import type { ReactNode } from "react";

import { requireRole, type AppRole } from "@/lib/auth/session";

/**
 * Keeps a page's content from rendering for the wrong person. It checks the
 * signed-in user's DATABASE role (employees.role), never anything the browser
 * sent:
 *
 *   - not signed in, or no employee record  -> /login
 *   - signed in with the other role          -> that user's own area
 *
 * The content (`children`) is only produced after the check passes, so a
 * manager page's data is never rendered for an employee.
 *
 * This decides which screen is SHOWN. It is a navigation layer, not the data
 * boundary: every query and Server Action checks again, and Postgres RLS is what
 * actually limits the rows. Wrap it in <Suspense> inside a synchronous layout, as
 * the two route-group layouts do.
 */
export async function RoleGuard({ role, children }: { role: AppRole; children: ReactNode }) {
  await requireRole(role);
  return <>{children}</>;
}

import { InfoIcon } from "lucide-react";
import { redirect } from "next/navigation";

import { Button } from "@/components/ui/button";
import { getCurrentEmployee, getCurrentUser, homePathForRole, type CurrentEmployee } from "@/lib/auth/session";

import { signOut } from "./actions";

/**
 * For someone who is already signed in and opens the login page.
 *
 *   - Signed in WITH an employee record: go to their own area.
 *   - Signed in WITHOUT one: stay here and say so, with a way to sign out. They
 *     are never redirected, because /manager and /employee would send them
 *     straight back to /login and the two pages would bounce them forever.
 *   - Not signed in: render nothing and let the form show.
 *
 * Wrap in <Suspense>: it reads the session, so it can not be part of the static
 * shell.
 */
export async function SignedInGate() {
  const user = await getCurrentUser();
  if (!user) return null;

  let employee: CurrentEmployee | null = null;
  try {
    employee = await getCurrentEmployee();
  } catch {
    // The database is unavailable. The login page should still open.
    return null;
  }
  // Outside the try block: redirect() works by throwing.
  if (employee) redirect(homePathForRole(employee.role));

  return <NoAccessNotice email={user.email} />;
}

export function NoAccessNotice({ email }: { email: string | null }) {
  return (
    <div
      role="status"
      className="flex flex-col gap-3 rounded-lg bg-accent px-3 py-3 text-sm text-accent-foreground"
    >
      <p className="flex items-start gap-2">
        <InfoIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
        <span>
          {email ? `You are signed in as ${email}, but this` : "You are signed in, but this"} account is
          not set up to use Crystal People. Sign out to use a different account.
        </span>
      </p>
      <form action={signOut}>
        <Button type="submit" variant="outline" className="w-full border-input bg-card hover:bg-muted">
          Sign out
        </Button>
      </form>
    </div>
  );
}

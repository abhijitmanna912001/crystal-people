import { UserMenu } from "@/components/layout/user-menu";
import { getCurrentEmployee } from "@/lib/auth/session";

import { isDemoLoginEnabled } from "./demo-login";

/**
 * The header's user menu for the person who is actually signed in. A Server
 * Component that reads the session, so it sits behind <Suspense> in the layouts.
 * It passes the menu only what it displays: name, email, job title and role.
 *
 * Renders nothing when there is no employee record. The RoleGuard around the
 * page content is what sends such a visitor away.
 */
export async function CurrentUserMenu() {
  const employee = await getCurrentEmployee();
  if (!employee) return null;

  return (
    <UserMenu
      identity={{ name: employee.name, email: employee.email, jobTitle: employee.jobTitle }}
      currentRole={employee.role}
      demoSwitch={isDemoLoginEnabled()}
    />
  );
}

import { Suspense, type ReactNode } from "react";

import { AppShell } from "@/components/layout/app-shell";
import { UserMenuSkeleton } from "@/components/layout/user-menu-skeleton";
import { PageSkeleton } from "@/components/shared/page-skeleton";
import { CurrentUserMenu } from "@/features/auth/current-user-menu";
import { RoleGuard } from "@/features/auth/role-guard";

// Synchronous on purpose (see docs/folder-conventions.md): the shell stays in
// the static prerender, and the parts that depend on the signed-in user (the
// user menu and the RoleGuard) stream in behind <Suspense>. The page content is
// not produced until the guard has confirmed an employee.
// A route group adds no URL segment, so the generated LayoutProps type would be
// keyed "/" here; a plain children prop is clearer.
export default function EmployeeLayout({ children }: { children: ReactNode }) {
  return (
    <AppShell
      role="employee"
      userMenu={
        <Suspense fallback={<UserMenuSkeleton />}>
          <CurrentUserMenu />
        </Suspense>
      }
    >
      <Suspense fallback={<PageSkeleton />}>
        <RoleGuard role="employee">{children}</RoleGuard>
      </Suspense>
    </AppShell>
  );
}

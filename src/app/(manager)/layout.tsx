import { Suspense, type ReactNode } from "react";

import { AppShell } from "@/components/layout/app-shell";
import { UserMenuSkeleton } from "@/components/layout/user-menu-skeleton";
import { PageSkeleton } from "@/components/shared/page-skeleton";
import { CurrentUserMenu } from "@/features/auth/current-user-menu";
import { RoleGuard } from "@/features/auth/role-guard";

// Synchronous on purpose (see docs/folder-conventions.md): nothing here reads
// cookies, headers or params, so the shell stays in the static prerender. The
// two things that DO depend on the signed-in user stream in behind <Suspense>:
//   - the user menu, which shows who is signed in;
//   - the RoleGuard, which only lets a manager see the page. The page content
//     (children) is not produced until the guard has passed.
// A route group adds no URL segment, so the generated LayoutProps type would be
// keyed "/" here; a plain children prop is clearer.
export default function ManagerLayout({ children }: { children: ReactNode }) {
  return (
    <AppShell
      role="manager"
      userMenu={
        <Suspense fallback={<UserMenuSkeleton />}>
          <CurrentUserMenu />
        </Suspense>
      }
    >
      <Suspense fallback={<PageSkeleton />}>
        <RoleGuard role="manager">{children}</RoleGuard>
      </Suspense>
    </AppShell>
  );
}

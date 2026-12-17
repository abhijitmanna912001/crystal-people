import type { ReactNode } from "react";

import { DEMO_IDENTITIES } from "./demo-identities";
import { DesktopSidebar } from "./desktop-sidebar";
import { MobileNav } from "./mobile-nav";
import type { AppRole } from "./nav-config";
import { SampleDataBanner } from "./sample-data-banner";
import { UserMenu } from "./user-menu";

type AppShellProps = {
  role: AppRole;
  children: ReactNode;
};

/**
 * Shared shell for the manager and employee areas. Synchronous on purpose: it
 * reads no cookies, headers or params, so the shell stays part of the static
 * prerender. Identity is a fixed demo value, not a session.
 */
export function AppShell({ role, children }: AppShellProps) {
  return (
    <div className="flex min-h-full flex-1 flex-col">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-lg focus:bg-card focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:shadow-card"
      >
        Skip to main content
      </a>
      <SampleDataBanner />
      <header className="flex h-16 items-center gap-2 border-b bg-card px-4">
        <MobileNav role={role} />
        <span className="text-base font-semibold tracking-tight">Crystal People</span>
        <div className="ml-auto">
          <UserMenu identity={DEMO_IDENTITIES[role]} currentRole={role} />
        </div>
      </header>
      <div className="flex flex-1">
        <DesktopSidebar role={role} />
        <main id="main-content" tabIndex={-1} className="min-w-0 flex-1 p-4 md:p-8">
          {children}
        </main>
      </div>
    </div>
  );
}

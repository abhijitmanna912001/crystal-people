import type { ReactNode } from "react";

import { AppShell } from "@/components/layout/app-shell";
import { ReviewSessionProvider } from "@/features/reviews/review-session";

// Synchronous on purpose (see docs/folder-conventions.md). A route group adds
// no URL segment, so the generated LayoutProps type would be keyed "/" here;
// a plain children prop is clearer.
//
// The provider holds the demo's in-memory review changes. It starts empty on
// the server and in the browser, reads no request data, and lives as long as
// this layout stays mounted: navigating within the manager area keeps it,
// a reload or switching to the employee view resets it.
export default function ManagerLayout({ children }: { children: ReactNode }) {
  return (
    <AppShell role="manager">
      <ReviewSessionProvider>{children}</ReviewSessionProvider>
    </AppShell>
  );
}

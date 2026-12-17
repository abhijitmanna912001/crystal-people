import type { ReactNode } from "react";

import { AppShell } from "@/components/layout/app-shell";

// Synchronous on purpose (see docs/folder-conventions.md). A route group adds
// no URL segment, so the generated LayoutProps type would be keyed "/" here;
// a plain children prop is clearer.
export default function EmployeeLayout({ children }: { children: ReactNode }) {
  return <AppShell role="employee">{children}</AppShell>;
}

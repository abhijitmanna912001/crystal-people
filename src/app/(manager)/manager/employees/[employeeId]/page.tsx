import type { Metadata } from "next";
import { Suspense } from "react";

import { PageSkeleton } from "@/components/shared/page-skeleton";
import { EmployeeDetailSection } from "@/features/employees/employee-detail-section";

// A static title: reading the employee's name here would make the metadata
// depend on the database and the session. The name is the page heading.
export const metadata: Metadata = {
  title: "Employee",
};

// Generating an AI insight is a Server Action used on this page. It waits for
// the generate-insight Edge Function, which finishes all its provider work within
// 80 seconds of the request starting and answers within 100 at the latest (see
// _shared/generation-limits.ts). The action stops waiting at 110, so this page's
// Server Actions are allowed 120 (see the Next.js maxDuration docs: set on the
// page, it applies to every Server Action used here). generation-budget.test.ts
// fails if these numbers stop fitting together. Keep this a literal number:
// Next.js reads it statically.
export const maxDuration = 120;

// The ids are not known ahead of time any more (they are database rows), so
// there is no generateStaticParams. `params` and `searchParams` are passed down
// as promises and awaited inside the boundary, as docs/folder-conventions.md
// requires.
export default function EmployeePage({
  params,
  searchParams,
}: PageProps<"/manager/employees/[employeeId]">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <EmployeeDetailSection params={params} searchParams={searchParams} />
    </Suspense>
  );
}

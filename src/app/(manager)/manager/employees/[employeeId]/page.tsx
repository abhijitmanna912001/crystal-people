import type { Metadata } from "next";
import { Suspense } from "react";

import { PageSkeleton } from "@/components/shared/page-skeleton";
import { EmployeeDetailSection } from "@/features/employees/employee-detail-section";

// A static title: reading the employee's name here would make the metadata
// depend on the database and the session. The name is the page heading.
export const metadata: Metadata = {
  title: "Employee",
};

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

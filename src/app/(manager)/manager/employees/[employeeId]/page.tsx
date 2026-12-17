import { ArrowLeftIcon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { PageHeader } from "@/components/layout/page-header";
import { buttonVariants } from "@/components/ui/button";
import { EmployeeProfile } from "@/features/employees/employee-profile";
import { MOCK_EMPLOYEES, getEmployeeById } from "@/features/employees/mock-data";
import { EmployeeReviewsPanel } from "@/features/reviews/employee-reviews-panel";
import { getReviewsForEmployee } from "@/features/reviews/mock-data";
import { cn } from "@/lib/utils";

// The 20 synthetic ids are known ahead of time, so they are prerendered and
// `params` can be awaited directly (Cache Components, dynamic routes docs).
// An id outside this list is rendered on first request and returns a 404.
export function generateStaticParams() {
  return MOCK_EMPLOYEES.map((employee) => ({ employeeId: employee.id }));
}

export async function generateMetadata({
  params,
}: PageProps<"/manager/employees/[employeeId]">): Promise<Metadata> {
  const { employeeId } = await params;
  const employee = getEmployeeById(employeeId);
  return { title: employee ? employee.name : "Employee not found" };
}

// Server Component. The profile is rendered here; the review overview and
// history go to a Client Component that merges the session's demo changes,
// and it only receives the review data and the start month.
export default async function EmployeePage({
  params,
}: PageProps<"/manager/employees/[employeeId]">) {
  const { employeeId } = await params;
  const employee = getEmployeeById(employeeId);
  if (!employee) notFound();

  return (
    <div className="flex flex-col gap-6">
      <Link
        href="/manager"
        className={cn(buttonVariants({ variant: "ghost", size: "sm" }), "-ml-3 w-fit")}
      >
        <ArrowLeftIcon aria-hidden="true" />
        Back to overview
      </Link>
      <PageHeader
        title={employee.name}
        description={`${employee.jobTitle} · ${employee.department}`}
      />
      <EmployeeProfile employee={employee} />
      <EmployeeReviewsPanel
        employeeId={employee.id}
        startMonth={employee.startMonth}
        baseReviews={getReviewsForEmployee(employee.id)}
      />
    </div>
  );
}

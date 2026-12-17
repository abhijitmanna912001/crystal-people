import { ArrowLeftIcon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { PageHeader } from "@/components/layout/page-header";
import { buttonVariants } from "@/components/ui/button";
import { MOCK_EMPLOYEES, getEmployeeById } from "@/features/employees/mock-data";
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

// Placeholder. The individual review view arrives in the next checkpoint.
export default async function EmployeePlaceholderPage({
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
      <p className="text-sm text-muted-foreground">
        The review history for this employee arrives in the next checkpoint.
      </p>
    </div>
  );
}

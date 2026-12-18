import { ArrowLeftIcon } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import { PageHeader } from "@/components/layout/page-header";
import { buttonVariants } from "@/components/ui/button";
import { getEmployee } from "@/features/employees/queries";
import { InsightPanelSkeleton } from "@/features/insights/insight-panel";
import { ManagerInsightSection } from "@/features/insights/insight-panel-section";
import { EmployeeReviewsPanel } from "@/features/reviews/employee-reviews-panel";
import { getReviewWindow, getReviewsForEmployee } from "@/features/reviews/queries";
import { parseSavedParams } from "@/features/reviews/review-links";
import { cn } from "@/lib/utils";

import { EmployeeProfile } from "./employee-profile";

type EmployeeDetailSectionProps = {
  params: Promise<{ employeeId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

/**
 * One employee's page body, read for THIS request as the signed-in user. RLS
 * decides what exists for them: an unknown id, a malformed id and an employee
 * the caller may not see all end in the same not-found page. The profile is
 * rendered here; only the review data, the review period and the start month go
 * to the Client Component. Request-time only: wrap in <Suspense>.
 */
export async function EmployeeDetailSection({ params, searchParams }: EmployeeDetailSectionProps) {
  const { employeeId } = await params;
  const employee = await getEmployee(employeeId);
  if (!employee) notFound();

  const [reviews, window, query] = await Promise.all([
    getReviewsForEmployee(employee.id),
    getReviewWindow(),
    searchParams,
  ]);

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
        reviews={reviews}
        window={window}
        saved={parseSavedParams(query)}
      />
      {/* Below the review history. Its own boundary, so a slow or failing insight
          read never holds up or breaks the review history above it. */}
      <Suspense fallback={<InsightPanelSkeleton />}>
        <ManagerInsightSection employeeId={employee.id} reviews={reviews} />
      </Suspense>
    </div>
  );
}

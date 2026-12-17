import { ArrowLeftIcon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { buttonVariants } from "@/components/ui/button";
import { MOCK_EMPLOYEES, getEmployeeById } from "@/features/employees/mock-data";
import { getReviewsForEmployee } from "@/features/reviews/mock-data";
import { formatMonth } from "@/features/reviews/months";
import { ReviewForm } from "@/features/reviews/review-form";
import { getReviewableMonths, validateReviewMonth } from "@/features/reviews/review-rules";
import { cn } from "@/lib/utils";

type ReviewPageProps = PageProps<"/manager/employees/[employeeId]/review/[month]">;

// Every employee and reviewable month is known ahead of time, so these pages
// are prerendered and `params` can be awaited directly (Cache Components,
// dynamic routes docs). Anything else is rendered on first request and ends in
// not-found: unknown employee, malformed month, or a month outside the
// employee's review window. The employee page checks the same rules.
export function generateStaticParams() {
  return MOCK_EMPLOYEES.flatMap((employee) =>
    getReviewableMonths(employee).map((month) => ({ employeeId: employee.id, month })),
  );
}

export async function generateMetadata({ params }: ReviewPageProps): Promise<Metadata> {
  const { employeeId, month } = await params;
  const employee = getEmployeeById(employeeId);
  const check = employee ? validateReviewMonth(month, employee) : null;
  if (!employee || !check?.ok) return { title: "Review not found" };
  return { title: `${formatMonth(check.month)} review · ${employee.name}` };
}

// Server Component. It validates the employee and the month, then hands the
// form only what it needs: the ids, the name for the heading, the month and
// this month's synthetic review. The rest of the profile stays on the server.
export default async function ReviewPage({ params }: ReviewPageProps) {
  const { employeeId, month } = await params;
  const employee = getEmployeeById(employeeId);
  if (!employee) notFound();

  const check = validateReviewMonth(month, employee);
  if (!check.ok) notFound();

  const baseReview =
    getReviewsForEmployee(employee.id).find((review) => review.month === check.month) ?? null;

  return (
    <div className="flex flex-col gap-6">
      <Link
        href={`/manager/employees/${employee.id}`}
        className={cn(buttonVariants({ variant: "ghost", size: "sm" }), "-ml-3 w-fit")}
      >
        <ArrowLeftIcon aria-hidden="true" />
        Back to {employee.name}
      </Link>
      <ReviewForm
        employeeId={employee.id}
        employeeName={employee.name}
        month={check.month}
        baseReview={baseReview}
      />
    </div>
  );
}

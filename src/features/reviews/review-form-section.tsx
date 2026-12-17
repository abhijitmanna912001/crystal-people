import { ArrowLeftIcon } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";

import { buttonVariants } from "@/components/ui/button";
import { getEmployee } from "@/features/employees/queries";
import { getReview, getReviewWindow } from "@/features/reviews/queries";
import { ReviewForm } from "@/features/reviews/review-form";
import { employeeHref } from "@/features/reviews/review-links";
import { validateReviewMonth } from "@/features/reviews/review-rules";
import { cn } from "@/lib/utils";

type ReviewFormSectionProps = {
  params: Promise<{ employeeId: string; month: string }>;
};

/**
 * The create / edit page body. It validates the employee and the month against
 * the database (the employee's own review window), then hands the form only what
 * it needs: the ids, the name for the heading, the month and the review the
 * server found for it. Everything else about the employee stays on the server.
 * The Server Action checks all of this again when the form is saved.
 * Request-time only: wrap in <Suspense>.
 */
export async function ReviewFormSection({ params }: ReviewFormSectionProps) {
  const { employeeId, month } = await params;
  const employee = await getEmployee(employeeId);
  if (!employee) notFound();

  const window = await getReviewWindow();
  const check = validateReviewMonth(month, employee, window);
  if (!check.ok) notFound();

  const baseReview = await getReview(employee.id, check.month);

  return (
    <div className="flex flex-col gap-6">
      <Link
        href={employeeHref(employee.id)}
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

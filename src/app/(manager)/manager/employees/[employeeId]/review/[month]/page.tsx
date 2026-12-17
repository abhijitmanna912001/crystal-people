import type { Metadata } from "next";
import { Suspense } from "react";

import { PageSkeleton } from "@/components/shared/page-skeleton";
import { ReviewFormSection } from "@/features/reviews/review-form-section";

// A static title for the same reason as the employee page.
export const metadata: Metadata = {
  title: "Review",
};

// No generateStaticParams: the employees and their reviewable months come from
// the database for the signed-in manager, so the page renders per request. An
// unknown employee, a malformed id or month, or a month outside the employee's
// review period all end in not-found inside ReviewFormSection.
export default function ReviewPage({
  params,
}: PageProps<"/manager/employees/[employeeId]/review/[month]">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <ReviewFormSection params={params} />
    </Suspense>
  );
}

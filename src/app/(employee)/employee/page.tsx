import type { Metadata } from "next";
import { Suspense } from "react";

import { PageHeader } from "@/components/layout/page-header";
import { PageSkeleton } from "@/components/shared/page-skeleton";
import { MyInsightSkeleton } from "@/features/insights/my-insight-panel";
import { MyInsightSection } from "@/features/insights/my-insight-section";
import { MyPerformance } from "@/features/reviews/my-performance-section";

export const metadata: Metadata = {
  title: "My performance",
};

// Synchronous page. The header holds nothing personal, so it stays in the
// prerendered shell. Everything that reads the signed-in employee's reviews
// streams in behind <Suspense>, at request time, as that employee.
export default function EmployeePage() {
  return (
    <>
      <PageHeader
        title="My Performance"
        description="Your monthly scores, how you are doing on each criterion, and your manager's feedback."
      />
      <Suspense fallback={<PageSkeleton showHeader={false} />}>
        <MyPerformance />
      </Suspense>
      {/* Its own boundary: a slow or failing insight read never holds up or breaks the dashboard above. */}
      <div className="mt-6">
        <Suspense fallback={<MyInsightSkeleton />}>
          <MyInsightSection />
        </Suspense>
      </div>
    </>
  );
}

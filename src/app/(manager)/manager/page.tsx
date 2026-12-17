import type { Metadata } from "next";
import { Suspense } from "react";

import { PageHeader } from "@/components/layout/page-header";
import { PageSkeleton } from "@/components/shared/page-skeleton";
import { Badge } from "@/components/ui/badge";
import { ReviewPeriodBadge } from "@/features/reviews/review-period-badge";
import { TeamOverview } from "@/features/reviews/team-overview-section";

export const metadata: Metadata = {
  title: "Manager overview",
};

// Synchronous page. Everything that reads data (the review period and the team)
// is read at request time, as the signed-in manager, behind its own <Suspense>,
// so none of it is part of the prerendered page.
export default function ManagerPage() {
  return (
    <>
      <PageHeader
        title="Overview"
        description="Review status and performance for your team."
        actions={
          <Suspense
            fallback={
              <Badge variant="secondary" className="h-7 px-3 text-sm">
                Review period
              </Badge>
            }
          >
            <ReviewPeriodBadge />
          </Suspense>
        }
      />
      <Suspense fallback={<PageSkeleton showHeader={false} />}>
        <TeamOverview />
      </Suspense>
    </>
  );
}

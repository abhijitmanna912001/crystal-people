import { useId } from "react";

import { KpiCard } from "@/components/shared/kpi-card";
import { formatMonthShort } from "@/features/reviews/months";
import type { EmployeeOverview } from "@/features/reviews/review-history";

const NO_REVIEWS = "No reviews yet";

function averageText(value: number | null): string | null {
  return value === null ? null : value.toFixed(1);
}

/**
 * One employee's headline numbers. Averages are plain figures out of 5: the
 * project defines no score bands, so nothing is labelled good or bad. With no
 * reviews every average shows "—", never 0 or NaN.
 */
export function PerformanceOverview({ overview }: { overview: EmployeeOverview }) {
  const headingId = useId();
  const hasReviews = overview.reviewCount > 0;

  return (
    <section aria-labelledby={headingId}>
      <h2 id={headingId} className="sr-only">
        Performance overview
      </h2>
      <div className="grid grid-cols-2 gap-4 md:grid-cols-3">
        <KpiCard
          label="Overall average"
          value={averageText(overview.overall)}
          description={hasReviews ? "All scores, out of 5" : NO_REVIEWS}
        />
        <KpiCard
          label="Completed reviews"
          value={overview.reviewCount}
          description={`of ${overview.monthsInScope} ${overview.monthsInScope === 1 ? "month" : "months"}`}
        />
        <KpiCard
          label="Latest review"
          value={overview.latestMonth ? formatMonthShort(overview.latestMonth) : null}
          description={hasReviews ? "Most recent month reviewed" : NO_REVIEWS}
        />
        <KpiCard
          label="Output Quality"
          value={averageText(overview.outputQuality)}
          description={hasReviews ? "Average, out of 5" : NO_REVIEWS}
        />
        <KpiCard
          label="Attendance"
          value={averageText(overview.attendance)}
          description={hasReviews ? "Average, out of 5" : NO_REVIEWS}
        />
        <KpiCard
          label="Teamwork"
          value={averageText(overview.teamwork)}
          description={hasReviews ? "Average, out of 5" : NO_REVIEWS}
        />
      </div>
    </section>
  );
}

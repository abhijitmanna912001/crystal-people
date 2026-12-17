import { KpiCard } from "@/components/shared/kpi-card";
import { DEPARTMENTS, MOCK_EMPLOYEES } from "@/features/employees/mock-data";
import { MOCK_REFERENCE_MONTH, MOCK_REVIEWS } from "@/features/reviews/mock-data";
import { formatMonth } from "@/features/reviews/months";

import { CriterionSummary } from "./criterion-summary";
import { EmployeeTable } from "./employee-table";
import { buildTeamRows, computeTeamMetrics } from "./team-overview";

/**
 * The manager dashboard body. A Server Component that reads synthetic data
 * synchronously (no request APIs), so the page stays in the static prerender.
 * Later phases replace the data source, not this component's shape.
 */
export function TeamOverview() {
  const periodLabel = formatMonth(MOCK_REFERENCE_MONTH);
  const metrics = computeTeamMetrics(MOCK_EMPLOYEES, MOCK_REVIEWS, MOCK_REFERENCE_MONTH);
  // Plain serializable rows (no email, no feedback) for the client table.
  const rows = buildTeamRows(MOCK_EMPLOYEES, MOCK_REVIEWS, MOCK_REFERENCE_MONTH);

  return (
    <div className="mt-6 flex flex-col gap-6">
      <section aria-labelledby="team-metrics-heading">
        <h2 id="team-metrics-heading" className="sr-only">
          Team metrics for {periodLabel}
        </h2>
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          <KpiCard label="Total employees" value={metrics.total} description="On the team" />
          <KpiCard
            label="Reviews completed"
            value={metrics.completed}
            description={`${metrics.percentComplete}% of the team, ${periodLabel}`}
          />
          <KpiCard
            label="Reviews pending"
            value={metrics.pending}
            description={`No ${periodLabel} review yet`}
          />
          <KpiCard
            label={`Team average (${periodLabel})`}
            value={metrics.teamAverage === null ? null : metrics.teamAverage.toFixed(1)}
            description={
              metrics.teamAverage === null
                ? `No ${periodLabel} reviews yet`
                : `Out of 5, from ${metrics.periodReviewCount} ${metrics.periodReviewCount === 1 ? "review" : "reviews"}`
            }
          />
        </div>
      </section>

      <section aria-labelledby="criterion-summary-heading">
        <CriterionSummary
          headingId="criterion-summary-heading"
          averages={metrics.criterionAverages}
          periodLabel={periodLabel}
          reviewCount={metrics.periodReviewCount}
        />
      </section>

      <EmployeeTable rows={rows} departments={DEPARTMENTS} />
    </div>
  );
}

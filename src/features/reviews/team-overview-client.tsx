"use client";

import { useMemo } from "react";

import { KpiCard } from "@/components/shared/kpi-card";
import { formatMonth } from "@/features/reviews/months";
import type { MonthKey, Review } from "@/types/performance";

import { CriterionSummary } from "./criterion-summary";
import { EmployeeTable } from "./employee-table";
import { buildTeamRows, computeTeamMetrics, type TeamMember } from "./team-overview";

type TeamOverviewClientProps = {
  /** Only the fields the dashboard shows. No email, no start month. */
  members: readonly TeamMember[];
  /** Every review, without the feedback text (the dashboard never shows it). */
  reviews: readonly Review[];
  departments: readonly string[];
  /** The review period the metrics describe. */
  period: MonthKey;
};

/**
 * The manager dashboard body. A Client Component because the table filters and
 * sorts in the browser. It receives plain data read on the server for this
 * request (see TeamOverview); saving a review refreshes that data.
 */
export function TeamOverviewClient({
  members,
  reviews,
  departments,
  period,
}: TeamOverviewClientProps) {
  const periodLabel = formatMonth(period);

  const metrics = useMemo(() => computeTeamMetrics(members, reviews, period), [members, reviews, period]);
  const rows = useMemo(() => buildTeamRows(members, reviews, period), [members, reviews, period]);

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

      <EmployeeTable rows={rows} departments={departments} />
    </div>
  );
}

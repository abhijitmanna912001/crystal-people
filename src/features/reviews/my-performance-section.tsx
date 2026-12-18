import { getMyEmployee } from "@/features/employees/queries";
import { CriterionPerformance } from "@/features/reviews/criterion-performance";
import {
  buildCriterionPerformance,
  buildScoreHistory,
  overallChange,
} from "@/features/reviews/performance-history";
import { PerformanceOverview } from "@/features/reviews/performance-overview";
import { getMyReviews, getReviewWindow } from "@/features/reviews/queries";
import { buildEmployeeOverview, buildReviewTimeline } from "@/features/reviews/review-history";
import { getReviewableMonths } from "@/features/reviews/review-rules";
import { ReviewTimeline } from "@/features/reviews/review-timeline";
import { ScoreHistory } from "@/features/reviews/score-history";

const TIMELINE_HEADING_ID = "my-feedback-timeline-heading";

/**
 * The employee dashboard body: overview, score history, criterion performance
 * and the manager-feedback timeline, all for the SIGNED-IN employee only.
 *
 * It takes no id and no search parameter. Who is asking comes from the session
 * (see `getMyEmployee` and `getMyReviews`), and Postgres RLS limits the rows
 * independently. It reads the session, so it is request-time only: it must sit
 * behind <Suspense>, and none of its data is part of the prerendered page.
 *
 * Months without a review are shown as such, never as a zero score.
 */
export async function MyPerformance() {
  const [employee, reviews, window] = await Promise.all([
    getMyEmployee(),
    getMyReviews(),
    getReviewWindow(),
  ]);

  const timeline = buildReviewTimeline(employee, reviews, window);
  const history = buildScoreHistory(timeline);
  const monthsInScope = getReviewableMonths(employee, window).length;

  return (
    <div className="flex flex-col gap-6">
      <PerformanceOverview overview={buildEmployeeOverview(reviews, monthsInScope)} />
      <ScoreHistory points={history} change={overallChange(reviews)} />
      <CriterionPerformance criteria={buildCriterionPerformance(reviews, history)} />
      <section aria-labelledby={TIMELINE_HEADING_ID}>
        <h2 id={TIMELINE_HEADING_ID} className="mb-3 text-base font-semibold">
          Manager feedback timeline
        </h2>
        <ReviewTimeline audience="employee" entries={timeline} labelledBy={TIMELINE_HEADING_ID} />
      </section>
    </div>
  );
}

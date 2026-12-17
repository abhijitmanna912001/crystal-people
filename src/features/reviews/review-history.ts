// Pure view-model for one employee's review history and overview. No I/O, no
// clock. A month with no review is "pending" (the reference month) or
// "missing" (an earlier month in the window). Neither ever contributes a score.

import {
  DEFAULT_REVIEW_WINDOW,
  getReviewableMonths,
  sortReviewsNewestFirst,
  type ReviewWindowConfig,
} from "@/features/reviews/review-rules";
import { compareMonths } from "@/features/reviews/months";
import { criterionAverages, overallAverage } from "@/features/reviews/scoring";
import type { Criterion, Employee, MonthKey, Review } from "@/types/performance";

export type ReviewTimelineEntry =
  | { status: "reviewed"; month: MonthKey; review: Review }
  /** The reference month, with no review yet. */
  | { status: "pending"; month: MonthKey }
  /** A month before the reference month, inside the window, with no review. */
  | { status: "missing"; month: MonthKey };

export type ReviewTimelineStatus = ReviewTimelineEntry["status"];

/**
 * One entry per month, newest first: every reviewable month plus any review
 * that falls outside the window (none do in the demo data, but the function
 * does not hide them). Only this employee's reviews are used.
 */
export function buildReviewTimeline(
  employee: Pick<Employee, "id" | "startMonth">,
  reviews: readonly Review[],
  config: ReviewWindowConfig = DEFAULT_REVIEW_WINDOW,
): ReviewTimelineEntry[] {
  const own = new Map<MonthKey, Review>();
  for (const review of reviews) {
    if (review.employeeId === employee.id) own.set(review.month, review);
  }

  const months = new Set<MonthKey>(getReviewableMonths(employee, config));
  for (const month of own.keys()) months.add(month);

  return [...months]
    .sort((a, b) => compareMonths(b, a))
    .map((month): ReviewTimelineEntry => {
      const review = own.get(month);
      if (review) return { status: "reviewed", month, review };
      if (month === config.referenceMonth) return { status: "pending", month };
      return { status: "missing", month };
    });
}

export type EmployeeOverview = {
  /** Average of every score in every review, or `null` with no reviews. */
  overall: number | null;
  outputQuality: number | null;
  attendance: number | null;
  teamwork: number | null;
  /** Number of reviews. */
  reviewCount: number;
  /** Months in the employee's window (reviewed or not), for "N of M months". */
  monthsInScope: number;
  /** Month of the newest review, or `null` with no reviews. */
  latestMonth: MonthKey | null;
};

/** Averages and counts for one employee's reviews. `null`s (never NaN) when there are none. */
export function buildEmployeeOverview(
  reviews: readonly Review[],
  monthsInScope: number,
): EmployeeOverview {
  const byCriterion: Record<Criterion, number> | null = criterionAverages(reviews);
  const newest = sortReviewsNewestFirst(reviews)[0];

  return {
    overall: overallAverage(reviews),
    outputQuality: byCriterion?.outputQuality ?? null,
    attendance: byCriterion?.attendance ?? null,
    teamwork: byCriterion?.teamwork ?? null,
    reviewCount: reviews.length,
    monthsInScope,
    latestMonth: newest ? newest.month : null,
  };
}

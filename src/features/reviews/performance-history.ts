// Pure view-models for the employee's own dashboard: the month-by-month score
// history and the criterion-level summary. No I/O, no clock, no React.
//
// A month with no review is NEVER a zero. It is "missing" (an earlier month in
// the window) or "pending" (the current review period), carries `null` scores,
// and is skipped by every average and every comparison.
import { previousMonth } from "@/features/reviews/months";
import type { ReviewTimelineEntry, ReviewTimelineStatus } from "@/features/reviews/review-history";
import { criterionAverages, reviewAverage, roundToOneDecimal } from "@/features/reviews/scoring";
import {
  CRITERIA,
  type Criterion,
  type CriterionScores,
  type MonthKey,
  type Review,
} from "@/types/performance";

/** One month on the score-history chart. */
export type HistoryPoint = {
  month: MonthKey;
  status: ReviewTimelineStatus;
  /** Average of the review's three scores (one decimal), or `null` when there is no review. */
  overall: number | null;
  /** The review's scores, or `null` when there is no review. */
  scores: CriterionScores | null;
};

/**
 * The timeline (newest first, from `buildReviewTimeline`) as chart points,
 * OLDEST first. Every month of the window is present, reviewed or not.
 */
export function buildScoreHistory(timeline: readonly ReviewTimelineEntry[]): HistoryPoint[] {
  return [...timeline].reverse().map((entry): HistoryPoint => {
    if (entry.status === "reviewed") {
      return {
        month: entry.month,
        status: "reviewed",
        overall: reviewAverage(entry.review.scores),
        scores: entry.review.scores,
      };
    }
    return { month: entry.month, status: entry.status, overall: null, scores: null };
  });
}

/**
 * A change between two reviews, as a neutral signed number. Either a number
 * (compared with the previous CALENDAR month) or the reason there is none.
 */
export type Change =
  | { kind: "change"; value: number; against: MonthKey }
  /** The previous calendar month has no review, so nothing is compared across the gap. */
  | { kind: "no-comparison"; against: MonthKey }
  /** This is the first month of the history. */
  | { kind: "first" };

/** Change of one number from the previous calendar month to `month`. Never compares across a gap. */
function compareWithPreviousMonth(
  reviews: readonly Review[],
  month: MonthKey,
  read: (review: Review) => number,
): Change {
  const against = previousMonth(month);
  const current = reviews.find((review) => review.month === month);
  const previous = reviews.find((review) => review.month === against);
  if (!current) return { kind: "first" };
  if (!previous) {
    const hasEarlier = reviews.some((review) => review.month < month);
    return hasEarlier ? { kind: "no-comparison", against } : { kind: "first" };
  }
  return { kind: "change", value: roundToOneDecimal(read(current) - read(previous)), against };
}

/** The newest review, or `null`. Month keys sort correctly as text ("YYYY-MM"). */
function newestReview(reviews: readonly Review[]): Review | null {
  return reviews.reduce<Review | null>(
    (best, review) => (best === null || review.month > best.month ? review : best),
    null,
  );
}

export type CriterionPerformance = {
  criterion: Criterion;
  /** Average over every review, one decimal. `null` with no reviews. */
  average: number | null;
  /** The newest review's score and month, or `null`. */
  latest: { month: MonthKey; score: number } | null;
  /** Change of the newest score from the previous calendar month. `null` with no reviews. */
  change: Change | null;
  /** One cell per month of the window, oldest first. */
  months: ReadonlyArray<{ month: MonthKey; status: ReviewTimelineStatus; score: number | null }>;
};

/** Criterion-level summary of one employee's reviews and months. */
export function buildCriterionPerformance(
  reviews: readonly Review[],
  history: readonly HistoryPoint[],
): CriterionPerformance[] {
  const averages = criterionAverages(reviews);
  const newest = newestReview(reviews);
  return CRITERIA.map((criterion): CriterionPerformance => ({
    criterion,
    average: averages ? averages[criterion] : null,
    latest: newest ? { month: newest.month, score: newest.scores[criterion] } : null,
    change: newest ? compareWithPreviousMonth(reviews, newest.month, (r) => r.scores[criterion]) : null,
    months: history.map((point) => ({
      month: point.month,
      status: point.status,
      score: point.scores ? point.scores[criterion] : null,
    })),
  }));
}

/** Change of the overall review average for the newest review. `null` with no reviews. */
export function overallChange(reviews: readonly Review[]): { month: MonthKey; change: Change } | null {
  const newest = newestReview(reviews);
  if (!newest) return null;
  return {
    month: newest.month,
    // Unrounded means, so the difference is rounded once (as monthOverMonthChange does).
    change: compareWithPreviousMonth(
      reviews,
      newest.month,
      (r) => CRITERIA.reduce((total, criterion) => total + r.scores[criterion], 0) / CRITERIA.length,
    ),
  };
}

/** "+0.3", "-0.5" or "0.0". A plain, neutral figure: the project defines no good or bad. */
export function formatChange(value: number): string {
  if (value === 0) return "0.0";
  return `${value > 0 ? "+" : "-"}${Math.abs(value).toFixed(1)}`;
}

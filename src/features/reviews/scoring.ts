// Pure scoring helpers. Averages are rounded to one decimal. Empty input
// returns `null` (never NaN) so the UI can show an explicit empty state.

import { previousMonth } from "@/features/reviews/months";
import {
  CRITERIA,
  type Criterion,
  type CriterionScores,
  type MonthKey,
  type Review,
} from "@/types/performance";

/** Rounds to one decimal place. The epsilon avoids 1.005-style float drift. */
export function roundToOneDecimal(value: number): number {
  return Math.round((value + Number.EPSILON) * 10) / 10;
}

/** Mean of a list of numbers, rounded to one decimal. `null` when the list is empty. */
export function average(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sum = values.reduce((total, value) => total + value, 0);
  return roundToOneDecimal(sum / values.length);
}

function mean(values: readonly number[]): number {
  return values.reduce((total, value) => total + value, 0) / values.length;
}

/** Average of one review's three criterion scores, rounded to one decimal. */
export function reviewAverage(scores: CriterionScores): number {
  return roundToOneDecimal(mean(CRITERIA.map((criterion) => scores[criterion])));
}

/**
 * Average of each criterion across reviews, rounded to one decimal.
 * `null` when there are no reviews.
 */
export function criterionAverages(
  reviews: readonly Review[],
): Record<Criterion, number> | null {
  if (reviews.length === 0) return null;
  const result = {} as Record<Criterion, number>;
  for (const criterion of CRITERIA) {
    result[criterion] = roundToOneDecimal(
      mean(reviews.map((review) => review.scores[criterion])),
    );
  }
  return result;
}

/**
 * Average of every score in every review, rounded once at the end.
 * `null` when there are no reviews.
 */
export function overallAverage(reviews: readonly Review[]): number | null {
  if (reviews.length === 0) return null;
  const allScores = reviews.flatMap((review) =>
    CRITERIA.map((criterion) => review.scores[criterion]),
  );
  return roundToOneDecimal(mean(allScores));
}

/**
 * Change in review average from the previous calendar month to `month`.
 *
 * Pass the reviews of ONE employee. Returns `null` when either month has no
 * review. A gap in the history therefore gives `null` rather than a
 * comparison against an older review that is not "last month".
 * Positive means improvement.
 */
export function monthOverMonthChange(
  reviews: readonly Review[],
  month: MonthKey,
): number | null {
  const current = reviews.find((review) => review.month === month);
  const previous = reviews.find((review) => review.month === previousMonth(month));
  if (!current || !previous) return null;
  return roundToOneDecimal(
    mean(CRITERIA.map((criterion) => current.scores[criterion])) -
      mean(CRITERIA.map((criterion) => previous.scores[criterion])),
  );
}

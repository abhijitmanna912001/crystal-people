// Pure domain rules for monthly reviews: which months can be reviewed, and what a
// review's content is. No I/O, no clock, no module-level state.
//
// The review period is DATA, not a constant. It comes from the database
// (review_settings), and every function that depends on it takes it as a
// required argument. There is deliberately no default: a caller that forgot to
// pass it would silently use the wrong period, so the compiler refuses instead.

import { compareMonths, isMonthKey, monthRange } from "@/features/reviews/months";
import type { CriterionScores, Employee, MonthKey, Review } from "@/types/performance";

/** The months a manager can review: from `periodStart` through `referenceMonth`. */
export type ReviewWindowConfig = {
  /** First month of the review period. An employee who started later is limited to their start month. */
  periodStart: MonthKey;
  /** Last reviewable month, also the month shown as "Pending" when unreviewed. */
  referenceMonth: MonthKey;
};

type HasStartMonth = Pick<Employee, "startMonth">;

/** Inclusive first and last reviewable month for an employee. */
export type ReviewWindow = { start: MonthKey; end: MonthKey };

/**
 * From the later of the employee's start month and the period start, through
 * the reference month. `start` is after `end` when the employee has not
 * started yet, which makes the window empty.
 */
export function getReviewWindow(employee: HasStartMonth, config: ReviewWindowConfig): ReviewWindow {
  const start =
    compareMonths(employee.startMonth, config.periodStart) > 0
      ? employee.startMonth
      : config.periodStart;
  return { start, end: config.referenceMonth };
}

/** Every reviewable month for an employee, oldest first. Empty for an empty window. */
export function getReviewableMonths(employee: HasStartMonth, config: ReviewWindowConfig): MonthKey[] {
  const { start, end } = getReviewWindow(employee, config);
  return monthRange(start, end);
}

export type MonthValidation =
  | { ok: true; month: MonthKey }
  | { ok: false; reason: "invalid-format" | "before-window" | "after-window" };

/**
 * Checks untrusted month text (for example a URL segment). It must be a real
 * "YYYY-MM" month inside the employee's review window.
 */
export function validateReviewMonth(
  value: string,
  employee: HasStartMonth,
  config: ReviewWindowConfig,
): MonthValidation {
  if (!isMonthKey(value)) return { ok: false, reason: "invalid-format" };
  const { start, end } = getReviewWindow(employee, config);
  if (compareMonths(value, start) < 0) return { ok: false, reason: "before-window" };
  if (compareMonths(value, end) > 0) return { ok: false, reason: "after-window" };
  return { ok: true, month: value };
}

/** A new array, newest month first. Equal months keep their input order. */
export function sortReviewsNewestFirst(reviews: readonly Review[]): Review[] {
  return [...reviews].sort((a, b) => compareMonths(b.month, a.month));
}

/**
 * Validated content of a review: the scores and the feedback, nothing else.
 * Field validation lives in `validate-review.ts`.
 */
export type ReviewContent = {
  scores: CriterionScores;
  feedback: string;
};

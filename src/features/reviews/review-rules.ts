// Pure domain rules for monthly reviews: which months can be reviewed, how a
// review is created or updated, and how session changes merge with the base
// data. No I/O, no clock, no module-level state. Everything that depends on
// "today" or on the review period takes it as an argument, so tests and the
// future database layer can supply their own.

import { compareMonths, isMonthKey, monthRange } from "@/features/reviews/months";
import { MOCK_REFERENCE_MONTH, MOCK_REVIEW_PERIOD } from "@/features/reviews/review-period";
import type {
  CriterionScores,
  Employee,
  MonthKey,
  Review,
} from "@/types/performance";

/** The months a manager can review: from `periodStart` through `referenceMonth`. */
export type ReviewWindowConfig = {
  /** First month of the review period. An employee who started later is limited to their start month. */
  periodStart: MonthKey;
  /** Last reviewable month, also the month shown as "Pending" when unreviewed. */
  referenceMonth: MonthKey;
};

/** The demo's fixed window: January 2026 through December 2026. */
export const DEFAULT_REVIEW_WINDOW: ReviewWindowConfig = {
  periodStart: MOCK_REVIEW_PERIOD[0],
  referenceMonth: MOCK_REFERENCE_MONTH,
};

type HasStartMonth = Pick<Employee, "startMonth">;

/** Inclusive first and last reviewable month for an employee. */
export type ReviewWindow = { start: MonthKey; end: MonthKey };

/**
 * From the later of the employee's start month and the period start, through
 * the reference month. `start` is after `end` when the employee has not
 * started yet, which makes the window empty.
 */
export function getReviewWindow(
  employee: HasStartMonth,
  config: ReviewWindowConfig = DEFAULT_REVIEW_WINDOW,
): ReviewWindow {
  const start =
    compareMonths(employee.startMonth, config.periodStart) > 0
      ? employee.startMonth
      : config.periodStart;
  return { start, end: config.referenceMonth };
}

/** Every reviewable month for an employee, oldest first. Empty for an empty window. */
export function getReviewableMonths(
  employee: HasStartMonth,
  config: ReviewWindowConfig = DEFAULT_REVIEW_WINDOW,
): MonthKey[] {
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
  config: ReviewWindowConfig = DEFAULT_REVIEW_WINDOW,
): MonthValidation {
  if (!isMonthKey(value)) return { ok: false, reason: "invalid-format" };
  const { start, end } = getReviewWindow(employee, config);
  if (compareMonths(value, start) < 0) return { ok: false, reason: "before-window" };
  if (compareMonths(value, end) > 0) return { ok: false, reason: "after-window" };
  return { ok: true, month: value };
}

// ---- Identity and merging -------------------------------------------------

/** A review is identified by employee and month. At most one exists per pair. */
export function reviewKey(employeeId: string, month: MonthKey): string {
  return `${employeeId}:${month}`;
}

/** The id a newly created review gets. Same scheme as the synthetic data. */
export function newReviewId(employeeId: string, month: MonthKey): string {
  return `rev-${employeeId}-${month}`;
}

/**
 * Base reviews with session changes applied. A review in `overlay` replaces
 * the base review for the same employee and month, or is added when there is
 * none. Order: base reviews first (replaced in place), then added ones.
 */
export function mergeReviews(
  base: readonly Review[],
  overlay: readonly Review[],
): Review[] {
  const changes = new Map(overlay.map((review) => [reviewKey(review.employeeId, review.month), review]));
  const used = new Set<string>();

  const merged = base.map((review) => {
    const key = reviewKey(review.employeeId, review.month);
    const replacement = changes.get(key);
    if (!replacement) return review;
    used.add(key);
    return replacement;
  });

  for (const [key, review] of changes) {
    if (!used.has(key)) merged.push(review);
  }
  return merged;
}

/** A new array, newest month first. Equal months keep their input order. */
export function sortReviewsNewestFirst(reviews: readonly Review[]): Review[] {
  return [...reviews].sort((a, b) => compareMonths(b.month, a.month));
}

// ---- Create and update ----------------------------------------------------

/** Validated content of a review. Field validation lives in `validate-review.ts`. */
export type ReviewContent = {
  scores: CriterionScores;
  feedback: string;
};

export type CreateReviewInput = ReviewContent & {
  employeeId: string;
  month: MonthKey;
};

export type CreateReviewResult =
  | { ok: true; review: Review }
  | { ok: false; error: "duplicate"; existing: Review };

/**
 * Builds a new review. Fails with `duplicate` (and returns the existing
 * review) when `existing` already has one for this employee and month.
 * `existing` is the merged list the caller currently shows.
 */
export function createReview(
  existing: readonly Review[],
  input: CreateReviewInput,
): CreateReviewResult {
  const duplicate = existing.find(
    (review) => review.employeeId === input.employeeId && review.month === input.month,
  );
  if (duplicate) return { ok: false, error: "duplicate", existing: duplicate };

  return {
    ok: true,
    review: {
      id: newReviewId(input.employeeId, input.month),
      employeeId: input.employeeId,
      month: input.month,
      scores: { ...input.scores },
      feedback: input.feedback,
    },
  };
}

export type UpdateReviewResult =
  | { ok: true; review: Review }
  | { ok: false; error: "not-found" };

/**
 * Returns the review with new scores and feedback. The id, employee and month
 * never change, so an edit can not create a second review for the same month.
 * Fails with `not-found` when `reviewId` is not in `existing`.
 */
export function updateReview(
  existing: readonly Review[],
  reviewId: string,
  changes: ReviewContent,
): UpdateReviewResult {
  const current = existing.find((review) => review.id === reviewId);
  if (!current) return { ok: false, error: "not-found" };

  return {
    ok: true,
    review: { ...current, scores: { ...changes.scores }, feedback: changes.feedback },
  };
}

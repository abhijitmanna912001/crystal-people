// Pure mapping between database rows and the app's `Review` domain type, plus
// the exact column sets the app is allowed to write. No I/O, no Supabase client.
//
// Writes never include `reviewer_id`: the database derives it from the signed-in
// user (see the review_guards migration), so the app can not choose or forge it.

import { dateToMonthKey, monthKeyToDate } from "@/features/reviews/month-dates";
import type { ReviewContent, ReviewWindowConfig } from "@/features/reviews/review-rules";
import { parseScore } from "@/features/reviews/validate-review";
import type { Tables } from "@/types/database";
import type { MonthKey, Review, Score } from "@/types/performance";

/** The columns the app reads for a review. Queries select exactly these. */
export type ReviewRow = Pick<
  Tables<"performance_reviews">,
  | "id"
  | "employee_id"
  | "review_month"
  | "output_quality"
  | "attendance"
  | "teamwork"
  | "feedback"
>;

/**
 * The columns the dashboard reads: everything except the feedback text, which it
 * never shows. Selecting only these keeps the text out of the page's data.
 */
export type ReviewSummaryRow = Omit<ReviewRow, "feedback">;

/** Columns for a new review. No `reviewer_id`, `id` or timestamps: the database owns those. */
export type ReviewInsertColumns = {
  employee_id: string;
  review_month: string;
  output_quality: number;
  attendance: number;
  teamwork: number;
  feedback: string;
};

/** Columns an edit may change: the scores and the feedback, nothing else. */
export type ReviewUpdateColumns = Pick<
  ReviewInsertColumns,
  "output_quality" | "attendance" | "teamwork" | "feedback"
>;

function toScore(value: number, column: string): Score {
  const score = parseScore(String(value));
  if (score === null) {
    throw new RangeError(`${column} must be an integer from 1 to 5, got ${value}.`);
  }
  return score;
}

/** Converts a row to a `Review`. Throws `RangeError` for a corrupt month or score. */
export function toReview(row: ReviewRow): Review {
  return {
    id: row.id,
    employeeId: row.employee_id,
    month: dateToMonthKey(row.review_month),
    scores: {
      outputQuality: toScore(row.output_quality, "output_quality"),
      attendance: toScore(row.attendance, "attendance"),
      teamwork: toScore(row.teamwork, "teamwork"),
    },
    feedback: row.feedback,
  };
}

/**
 * A dashboard row as a `Review` with empty feedback. The empty string is
 * deliberate: the feedback was never read from the database.
 */
export function toReviewSummary(row: ReviewSummaryRow): Review {
  return toReview({ ...row, feedback: "" });
}

/** Columns for creating a review. `content` is already validated and trimmed. */
export function toReviewInsert(input: {
  employeeId: string;
  month: MonthKey;
  content: ReviewContent;
}): ReviewInsertColumns {
  return {
    employee_id: input.employeeId,
    review_month: monthKeyToDate(input.month),
    ...toReviewUpdate(input.content),
  };
}

/** Columns for editing a review. Identity columns are deliberately absent. */
export function toReviewUpdate(content: ReviewContent): ReviewUpdateColumns {
  return {
    output_quality: content.scores.outputQuality,
    attendance: content.scores.attendance,
    teamwork: content.scores.teamwork,
    feedback: content.feedback,
  };
}

/** The review window row, as the config `review-rules.ts` functions take. */
export function toReviewWindowConfig(
  row: Pick<Tables<"review_settings">, "period_start" | "reference_month">,
): ReviewWindowConfig {
  return {
    periodStart: dateToMonthKey(row.period_start),
    referenceMonth: dateToMonthKey(row.reference_month),
  };
}

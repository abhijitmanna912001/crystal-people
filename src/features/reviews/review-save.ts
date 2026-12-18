// What the review Server Action accepts and returns. A plain module (no
// "use server"), because a "use server" file may only export async functions
// and both the action and the form need these.

import { formatMonth } from "./months";
import type { SavedReview } from "./review-links";
import type { ReviewFormErrors, ReviewFormValues } from "./validate-review";

export type SaveReviewMode = "create" | "edit";

/**
 * What the browser sends. Everything here is untrusted and re-checked on the
 * server. Note what is NOT here: no reviewer, no role, no user id. Who is
 * saving, and whether they may, is read from the session on the server.
 */
export type SaveReviewInput = {
  mode: SaveReviewMode;
  employeeId: string;
  /** "YYYY-MM". */
  month: string;
  values: ReviewFormValues;
};

export type SaveReviewErrorKind =
  | "unauthenticated"
  | "forbidden"
  | "invalid-request"
  | "invalid"
  | "invalid-month"
  | "not-found"
  | "duplicate"
  | "unavailable";

/** A save that did not happen. A save that did happen redirects instead of returning. */
export type SaveReviewFailure = {
  ok: false;
  error: SaveReviewErrorKind;
  message: string;
  /** Present for `invalid`: the field-level messages from the shared validator. */
  fieldErrors?: ReviewFormErrors;
};

export const SAVE_MESSAGES: Readonly<Record<SaveReviewErrorKind, string>> = {
  unauthenticated: "Your session has ended. Sign in again to save this review.",
  forbidden: "Only a manager can create or edit reviews.",
  "invalid-request": "This review could not be read. Reload the page and try again.",
  invalid: "Fix the highlighted problems before saving.",
  "invalid-month": "That month is outside this employee's review period.",
  "not-found": "This employee or review could not be found. Go back and try again.",
  duplicate: "A review for this month already exists.",
  unavailable: "The review could not be saved right now. Try again in a moment.",
};

export function saveFailure(error: SaveReviewErrorKind, fieldErrors?: ReviewFormErrors): SaveReviewFailure {
  return { ok: false, error, message: SAVE_MESSAGES[error], ...(fieldErrors ? { fieldErrors } : {}) };
}

/** Headline for the confirmation shown on the employee page after a review is saved. */
export function savedHeadline({ mode, month }: SavedReview): string {
  return `Review for ${formatMonth(month)} ${mode === "created" ? "created" : "updated"}.`;
}

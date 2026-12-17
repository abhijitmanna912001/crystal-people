// Pure validation for the review form, in the style of
// features/auth/validate-login.ts. Scores arrive as strings (radio values), so
// "2.5", "abc" and "" are rejected here rather than coerced.

import type { ReviewContent } from "@/features/reviews/review-rules";
import {
  CRITERIA,
  CRITERION_LABELS,
  type Criterion,
  type CriterionScores,
  type Score,
} from "@/types/performance";

export const FEEDBACK_MAX_LENGTH = 1000;

export const FEEDBACK_REQUIRED = "Enter feedback for this review.";
export const FEEDBACK_TOO_LONG = `Feedback must be ${FEEDBACK_MAX_LENGTH.toLocaleString("en-US")} characters or fewer.`;

export function scoreInvalidMessage(criterion: Criterion): string {
  return `Choose a score from 1 to 5 for ${CRITERION_LABELS[criterion]}.`;
}

/** Raw form values. Scores are the selected radio value, or "" when none. */
export type ReviewFormValues = Record<Criterion, string> & { feedback: string };

export type ReviewFormField = Criterion | "feedback";

export type ReviewFormErrors = Partial<Record<ReviewFormField, string>>;

/** Display order of the fields, used to find the first invalid one. */
export const REVIEW_FIELD_ORDER: readonly ReviewFormField[] = [...CRITERIA, "feedback"];

const SCORE_PATTERN = /^[1-5]$/;

/** "1" to "5" becomes a `Score`. Anything else (including "2.5", " 3", "") is `null`. */
export function parseScore(value: string): Score | null {
  return SCORE_PATTERN.test(value) ? (Number(value) as Score) : null;
}

export function validateScore(criterion: Criterion, value: string): string | undefined {
  return parseScore(value) === null ? scoreInvalidMessage(criterion) : undefined;
}

/** Length is measured after trimming, because the trimmed text is what is saved. */
export function validateFeedback(feedback: string): string | undefined {
  const length = feedback.trim().length;
  if (length === 0) return FEEDBACK_REQUIRED;
  if (length > FEEDBACK_MAX_LENGTH) return FEEDBACK_TOO_LONG;
  return undefined;
}

/** The first field with an error, in display order, or `undefined`. */
export function firstInvalidField(errors: ReviewFormErrors): ReviewFormField | undefined {
  return REVIEW_FIELD_ORDER.find((field) => errors[field]);
}

export type ReviewValidation =
  | { ok: true; value: ReviewContent }
  | { ok: false; errors: ReviewFormErrors };

/** Pure. On success returns typed scores and trimmed feedback; otherwise only the fields with a problem. */
export function validateReview(values: ReviewFormValues): ReviewValidation {
  const errors: ReviewFormErrors = {};
  const scores: Partial<CriterionScores> = {};

  for (const criterion of CRITERIA) {
    const score = parseScore(values[criterion]);
    if (score === null) errors[criterion] = scoreInvalidMessage(criterion);
    else scores[criterion] = score;
  }
  const feedbackError = validateFeedback(values.feedback);
  if (feedbackError) errors.feedback = feedbackError;

  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return {
    ok: true,
    value: { scores: scores as CriterionScores, feedback: values.feedback.trim() },
  };
}

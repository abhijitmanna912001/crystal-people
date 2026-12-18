// Validation findings. An issue names WHAT is wrong and WHERE (a path such as
// "strengths[1].evidence[0]"), and never echoes the content itself. That keeps
// review text and model output out of logs, error responses and repair prompts.

export type IssueCode =
  // Shape
  | "not_an_object"
  | "missing_key"
  | "unexpected_key"
  | "wrong_type"
  | "too_few_items"
  | "too_many_items"
  | "empty_text"
  | "text_too_long"
  | "content_too_large"
  // Text rules
  | "control_characters"
  | "markup_not_allowed"
  | "url_not_allowed"
  | "email_not_allowed"
  | "numeric_rating_claim"
  // Evidence shape
  | "invalid_month"
  | "invalid_field"
  | "invalid_quote"
  // Evidence against the source reviews
  | "evidence_month_unknown"
  | "evidence_quote_required"
  | "evidence_quote_not_allowed"
  | "evidence_quote_too_short"
  | "evidence_quote_not_found"
  | "evidence_duplicate"
  // Manager edits
  | "evidence_changed";

export type Issue = { code: IssueCode; path: string };

/** Stops a hostile or broken input from producing an enormous issue list. */
export const MAX_ISSUES = 50;

export function issue(code: IssueCode, path: string): Issue {
  return { code, path };
}

/** The distinct codes, sorted. Safe to log or put in a repair prompt. */
export function issueCodes(issues: readonly Issue[]): IssueCode[] {
  return [...new Set(issues.map((i) => i.code))].sort();
}

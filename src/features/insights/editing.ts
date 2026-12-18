// What the edit, approve and reject Server Actions accept and return, and the
// words shown for each outcome. A plain module (no "use server"), because a
// "use server" file may only export async functions and both the actions and the
// editor need these. Same split as ./generation and features/reviews/review-save.
//
// Every message is fixed text written here. Nothing from the database, the
// shared validator's input or any exception is ever shown as it arrived.

// Types only from the shared modules: this file is also imported by the editor in
// the browser, and the shared validator and schema must not travel with it. The
// few numbers the editor needs are repeated in EDIT_LIMITS, and a test pins them
// to the shared LIMITS so they can not drift.
import type { InsightContent } from "@insight-shared/insight-schema.ts";
import type { Issue, IssueCode } from "@insight-shared/issues.ts";

/**
 * What the browser sends. Note what is NOT here: no status, no approver, no
 * timestamp, no employee id, no role, no token. The server decides the new
 * status from WHICH action was called, takes the approver from the session, and
 * the database stamps the time. `confirm` is a deliberate second step in the UI:
 * an approval or rejection that does not carry it is refused.
 */
export type SaveInsightInput = { insightId: string; content: unknown };
export type ApproveInsightInput = { insightId: string; content?: unknown; confirm: true };
export type RejectInsightInput = { insightId: string; confirm: true };

export type EditInsightErrorKind =
  | "unauthenticated"
  | "forbidden"
  | "invalid_request"
  | "not_confirmed"
  | "not_found"
  /** The insight is no longer a draft (already approved, rejected or replaced). */
  | "not_editable"
  /** The content failed the shared validator. `fieldErrors` says where. */
  | "invalid_content"
  /** An edit changed, added, removed or moved evidence. */
  | "evidence_changed"
  /** A review changed after the insight was generated. Approval is refused. */
  | "stale"
  /** The stored content can not be read as an insight. */
  | "unreadable"
  | "unavailable";

/** One problem in the edited content: where it is, and what to do about it. Never the content itself. */
export type FieldError = { path: string; message: string };

export type EditInsightFailure = {
  ok: false;
  error: EditInsightErrorKind;
  message: string;
  fieldErrors?: FieldError[];
};

export type EditInsightSuccess = { ok: true; message: string };
export type EditInsightResult = EditInsightSuccess | EditInsightFailure;

export const EDIT_MESSAGES: Readonly<Record<EditInsightErrorKind, string>> = {
  unauthenticated: "Your session has ended. Sign in again to continue.",
  forbidden: "Only a manager can edit, approve or reject an insight.",
  invalid_request: "This request could not be read. Reload the page and try again.",
  not_confirmed: "Confirm the action first.",
  not_found: "This insight could not be found. Reload the page.",
  not_editable: "This insight can no longer be changed. It has already been approved, rejected or replaced. Reload the page.",
  invalid_content: "Fix the highlighted problems before continuing.",
  evidence_changed: "The evidence behind each claim can not be changed. Reload the page to start again from the saved draft.",
  stale:
    "A review changed after this insight was generated, so it can not be approved. Generate a new insight from the current reviews.",
  unreadable: "The saved insight can not be read. It has not been changed.",
  unavailable: "That did not work right now. Try again in a moment.",
};

export const EDIT_SUCCESS = {
  saved: "Draft saved.",
  approved: "Approved. The employee can now see this insight.",
  rejected: "Rejected. The employee will never see this draft.",
} as const;

export function editFailure(error: EditInsightErrorKind, fieldErrors?: FieldError[]): EditInsightFailure {
  return { ok: false, error, message: EDIT_MESSAGES[error], ...(fieldErrors && fieldErrors.length > 0 ? { fieldErrors } : {}) };
}

// ---------------------------------------------------------------------------
// Validation findings, in words
// ---------------------------------------------------------------------------

const ISSUE_MESSAGES: Readonly<Record<IssueCode, string>> = {
  not_an_object: "This is not in the expected form. Reload the page.",
  missing_key: "Something is missing here. Reload the page.",
  unexpected_key: "This contains something that is not allowed. Reload the page.",
  wrong_type: "This is not in the expected form. Reload the page.",
  too_few_items: "There are too few items here.",
  too_many_items: "There are too many items here.",
  empty_text: "This can not be empty.",
  text_too_long: "This is too long.",
  content_too_large: "The whole insight is too long. Shorten it.",
  control_characters: "Remove hidden or control characters.",
  markup_not_allowed: "Use plain text only. Remove markup, brackets and formatting symbols.",
  url_not_allowed: "Remove web addresses and links.",
  email_not_allowed: "Remove email addresses.",
  numeric_rating_claim: "Do not state a score or rating as a number. Describe it in words instead.",
  invalid_month: "The evidence is not in the expected form. Reload the page.",
  invalid_field: "The evidence is not in the expected form. Reload the page.",
  invalid_quote: "The evidence is not in the expected form. Reload the page.",
  evidence_month_unknown: "The evidence is not in the expected form. Reload the page.",
  evidence_quote_required: "The evidence is not in the expected form. Reload the page.",
  evidence_quote_not_allowed: "The evidence is not in the expected form. Reload the page.",
  evidence_quote_too_short: "The evidence is not in the expected form. Reload the page.",
  evidence_quote_not_found: "The evidence is not in the expected form. Reload the page.",
  evidence_duplicate: "The evidence is not in the expected form. Reload the page.",
  evidence_changed: "The evidence can not be changed.",
};

/** The limits the editor shows and enforces on typing. The server's validator is what actually decides. */
export const EDIT_LIMITS = {
  summary: 700,
  title: 100,
  detail: 450,
  goal: 200,
  rationale: 350,
  successMeasure: 250,
  strengths: { minItems: 2, maxItems: 4 },
  improvementAreas: { minItems: 1, maxItems: 4 },
  nextMonthGoals: { minItems: 2, maxItems: 4 },
} as const;

const LIMIT_OF_FIELD: Readonly<Record<string, number>> = {
  summary: EDIT_LIMITS.summary,
  title: EDIT_LIMITS.title,
  detail: EDIT_LIMITS.detail,
  goal: EDIT_LIMITS.goal,
  rationale: EDIT_LIMITS.rationale,
  successMeasure: EDIT_LIMITS.successMeasure,
};

const SECTION_LIMITS: Readonly<Record<string, { minItems: number; maxItems: number }>> = {
  strengths: EDIT_LIMITS.strengths,
  improvementAreas: EDIT_LIMITS.improvementAreas,
  nextMonthGoals: EDIT_LIMITS.nextMonthGoals,
};

/** Turns the shared validator's findings into messages the editor can place next to a field. */
export function describeIssues(issues: readonly Issue[]): FieldError[] {
  const seen = new Set<string>();
  const out: FieldError[] = [];
  for (const { code, path } of issues) {
    let message = ISSUE_MESSAGES[code];
    const field = path.split(".").pop() ?? "";
    if (code === "text_too_long" && LIMIT_OF_FIELD[field] !== undefined) {
      message = `This is too long. The most allowed is ${LIMIT_OF_FIELD[field]} characters.`;
    }
    const section = SECTION_LIMITS[path];
    if (code === "too_few_items" && section) message = `Keep at least ${section.minItems}.`;
    if (code === "too_many_items" && section) message = `Keep at most ${section.maxItems}.`;
    const key = `${path}|${message}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ path, message });
  }
  return out;
}

/** Minimum item counts, so the editor can stop a manager removing the last allowed one. */
export function minimumItems(section: "strengths" | "improvementAreas" | "nextMonthGoals"): number {
  return EDIT_LIMITS[section].minItems;
}

export type { InsightContent };

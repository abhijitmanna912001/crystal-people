// Turns a stored insight and the manager's current reviews into exactly what the
// screen shows. Pure: no React, no I/O.
//
// Two jobs the screen must not do itself:
//   1. Validate. Content comes out of a jsonb column, so it is untrusted until the
//      SAME validator that checked the model's output has read it again. Content
//      that fails is not shown at all (the caller shows a plain notice).
//   2. Resolve evidence. Every evidence reference (a month and a field, plus the
//      words relied on for feedback) is looked up in the manager's CURRENT
//      reviews, so they can open the claim next to the original text or score.
//      If the review has changed since, the view says so rather than pretending
//      the quote still matches.
//
// Only strings that are displayed are returned; the client never receives more.

import { resolveEvidence } from "@insight-shared/evidence.ts";
import type { EvidenceRef, InsightContent, InsightField } from "@insight-shared/insight-schema.ts";
import { validateInsightContent } from "@insight-shared/insight-validate.ts";
import type { SourceReview } from "@insight-shared/source-snapshot.ts";
import { cleanText } from "@insight-shared/text.ts";

import { dateToMonthKey } from "@/features/reviews/month-dates";
import { formatMonth, formatMonthShort, isMonthKey } from "@/features/reviews/months";
import { reviewHref } from "@/features/reviews/review-links";
import type { MonthKey, Review } from "@/types/performance";

import type { Enums, Json } from "@/types/database";

/**
 * What the view needs from a stored insight. The manager's page passes a full
 * InsightRow (which is assignable to this). The employee's page passes a row that never carried an id of the
 * insight, of the employee or of anyone else (see my-insight-queries.ts).
 */
export type InsightSource = {
  id: string;
  status: Enums<"insight_status">;
  /** Untrusted until the shared validator has read it. */
  content: Json;
  sourceReviewCount: number;
  sourceFirstMonth: string;
  sourceLastMonth: string;
  staleAt: string | null;
  approvedAt: string | null;
  /**
   * The database says the reviews no longer match this insight although nothing
   * has marked it stale yet (see get_ai_insight_currency). Treated as stale.
   */
  sourceChanged?: boolean;
};

export const FIELD_LABELS: Readonly<Record<InsightField, string>> = {
  feedback: "Manager feedback",
  output_quality: "Output Quality",
  attendance: "Attendance",
  teamwork: "Teamwork",
};

/** What one evidence reference points at, as it stands in the manager's reviews now. */
export type EvidenceSource =
  /** The original feedback, split around the quoted words so the screen can highlight them. */
  | { kind: "feedback"; before: string; quote: string; after: string; found: boolean }
  /** The original score for one criterion that month. */
  | { kind: "score"; label: string; value: number }
  /** There is no review for that month any more. */
  | { kind: "missing" };

export type EvidenceView = {
  key: string;
  month: MonthKey;
  monthLabel: string;
  field: InsightField;
  fieldLabel: string;
  /** The manager's page for the original review, or `null` where there is none to open (the employee's view). */
  href: string | null;
  source: EvidenceSource;
  /** True when the review has changed since: the quoted words are no longer in it. */
  changed: boolean;
};

export type InsightItemView = { title: string; detail: string; evidence: EvidenceView[] };
export type InsightGoalView = { goal: string; rationale: string; successMeasure: string; evidence: EvidenceView[] };

export type InsightView = {
  id: string;
  status: Enums<"insight_status">;
  /** The reviews changed after this was generated. */
  stale: boolean;
  /** When it was approved ("December 18, 2026"), or `null`. */
  approvedOn: string | null;
  /** "March 2026 to December 2026", or a single month if both ends are the same. */
  period: string;
  reviewCount: number;
  summary: string;
  strengths: InsightItemView[];
  improvementAreas: InsightItemView[];
  nextMonthGoals: InsightGoalView[];
};

export type InsightViewProblem = "invalid_content" | "invalid_row";

function toSource(review: Review): SourceReview {
  return {
    month: review.month,
    output_quality: review.scores.outputQuality,
    attendance: review.scores.attendance,
    teamwork: review.scores.teamwork,
    feedback: review.feedback,
  };
}

function buildEvidence(ref: EvidenceRef, path: string, employeeId: string | null, sources: readonly SourceReview[]): EvidenceView | null {
  // The validator already checked the format; this keeps the type honest.
  if (!isMonthKey(ref.month)) return null;
  const month = ref.month;
  const base = {
    key: path,
    month,
    monthLabel: formatMonthShort(month),
    field: ref.field,
    fieldLabel: FIELD_LABELS[ref.field],
    href: employeeId === null ? null : reviewHref(employeeId, month),
  };

  const resolved = resolveEvidence(ref, sources);
  if (resolved === null) return { ...base, source: { kind: "missing" }, changed: false };

  if (resolved.kind === "score") {
    return { ...base, source: { kind: "score", label: FIELD_LABELS[resolved.field], value: resolved.value }, changed: false };
  }

  // Feedback. Both sides use the agreed cleaning, so the match is the same one the
  // Edge Function made when it accepted the quote.
  const text = cleanText(resolved.feedback);
  const quote = cleanText(resolved.quote);
  const at = quote.length > 0 ? text.indexOf(quote) : -1;
  if (at < 0) {
    return { ...base, source: { kind: "feedback", before: text, quote: "", after: "", found: false }, changed: true };
  }
  return {
    ...base,
    source: { kind: "feedback", before: text.slice(0, at), quote, after: text.slice(at + quote.length), found: true },
    changed: false,
  };
}

/** "December 18, 2026", in UTC so it reads the same for every viewer and on the server. */
function formatApprovalDate(timestamp: string): string | null {
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat("en-US", { dateStyle: "long", timeZone: "UTC" }).format(date);
}

function periodLabel(first: string, last: string): string | null {
  try {
    const from = dateToMonthKey(first);
    const to = dateToMonthKey(last);
    return from === to ? formatMonth(from) : `${formatMonth(from)} to ${formatMonth(to)}`;
  } catch {
    return null;
  }
}

/**
 * The view of one stored insight. `reviews` are this employee's current saved
 * reviews (any number; evidence is matched by month). Returns a problem, not a
 * partial view, when the stored content does not pass the shared validator.
 */
export function buildInsightView(
  row: InsightSource,
  /** The employee the insight is about, for the manager's links. `null` builds a view with no links at all. */
  employeeId: string | null,
  reviews: readonly Review[],
): { ok: true; view: InsightView; content: InsightContent } | { ok: false; problem: InsightViewProblem } {
  const checked = validateInsightContent(row.content);
  if (!checked.ok) return { ok: false, problem: "invalid_content" };
  const content: InsightContent = checked.value;

  const period = periodLabel(row.sourceFirstMonth, row.sourceLastMonth);
  if (period === null) return { ok: false, problem: "invalid_row" };

  const sources = reviews.map(toSource);
  const evidenceOf = (list: readonly EvidenceRef[], section: string, index: number): EvidenceView[] =>
    list.flatMap((ref, i) => {
      const view = buildEvidence(ref, `${section}-${index}-${i}`, employeeId, sources);
      return view ? [view] : [];
    });

  return {
    ok: true,
    // The validated, normalized content the view was built from. The editor starts
    // from this, and rebuilds every item's evidence from it, never from its own state.
    content,
    view: {
      id: row.id,
      status: row.status,
      stale: row.staleAt !== null || row.sourceChanged === true,
      approvedOn: row.approvedAt === null ? null : formatApprovalDate(row.approvedAt),
      period,
      reviewCount: row.sourceReviewCount,
      summary: content.summary,
      strengths: content.strengths.map((item, i) => ({ title: item.title, detail: item.detail, evidence: evidenceOf(item.evidence, "strengths", i) })),
      improvementAreas: content.improvementAreas.map((item, i) => ({
        title: item.title,
        detail: item.detail,
        evidence: evidenceOf(item.evidence, "improvementAreas", i),
      })),
      nextMonthGoals: content.nextMonthGoals.map((item, i) => ({
        goal: item.goal,
        rationale: item.rationale,
        successMeasure: item.successMeasure,
        evidence: evidenceOf(item.evidence, "nextMonthGoals", i),
      })),
    },
  };
}

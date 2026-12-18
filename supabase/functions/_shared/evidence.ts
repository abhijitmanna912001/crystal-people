// Evidence: how every generated claim is tied to the review it came from.
//
// A piece of evidence names a month and a field. For feedback it also carries
// the exact words relied on. This file does three things:
//   1. validateEvidenceAgainstSource: is each reference real? (generation time)
//   2. evidencePreserved: did a manager's edit leave the evidence alone?
//      This mirrors the database rule private.insight_evidence_preserved, which
//      is the one that is actually enforced.
//   3. resolveEvidence: what original text or score does a reference point at?
//      (so a manager can verify the claim next to the source review)

import {
  ITEM_SECTIONS,
  LIMITS,
  type EvidenceRef,
  type InsightContent,
  type InsightField,
} from "./insight-schema.ts";
import { issue, MAX_ISSUES, type Issue } from "./issues.ts";
import { eachEvidence } from "./insight-validate.ts";
import type { ReviewSnapshot, SourceReview } from "./source-snapshot.ts";
import { cleanText } from "./text.ts";

// ---------------------------------------------------------------------------
// 1. Against the source reviews
// ---------------------------------------------------------------------------

/**
 * Checks every evidence reference of validated content against the snapshot:
 *  - the month is one of the snapshot's months;
 *  - for `feedback`, a quote is REQUIRED, and after the agreed cleaning it must
 *    be a contiguous piece of that month's cleaned feedback. A quote shorter
 *    than LIMITS.quoteMin characters is too weak to count, unless it is the
 *    whole feedback;
 *  - for a score field, the quote must be null. The evidence is "this
 *    criterion, that month"; the score itself is shown from the source and is
 *    never restated as a generated claim;
 *  - the same reference is not repeated inside one item.
 * Every reference must pass, so one fabricated month or quote fails the whole
 * insight. Findings carry codes and paths only.
 */
export function validateEvidenceAgainstSource(content: InsightContent, snapshot: ReviewSnapshot): Issue[] {
  const byMonth = new Map<string, SourceReview>(snapshot.reviews.map((review) => [review.month, review]));
  const found: Issue[] = [];
  const add = (code: Issue["code"], path: string) => {
    if (found.length < MAX_ISSUES) found.push(issue(code, path));
  };

  for (const section of ITEM_SECTIONS) {
    content[section].forEach((item, itemIndex) => {
      const seen = new Set<string>();
      item.evidence.forEach((ref, refIndex) => {
        const path = `${section}[${itemIndex}].evidence[${refIndex}]`;
        const key = `${ref.month}|${ref.field}|${ref.quote ?? ""}`;
        if (seen.has(key)) add("evidence_duplicate", path);
        seen.add(key);

        const review = byMonth.get(ref.month);
        if (!review) {
          add("evidence_month_unknown", `${path}.month`);
          return;
        }

        if (ref.field === "feedback") {
          if (ref.quote === null) {
            add("evidence_quote_required", `${path}.quote`);
            return;
          }
          const quote = cleanText(ref.quote);
          const feedback = cleanText(review.feedback);
          if (quote.length < LIMITS.quoteMin && quote !== feedback) {
            add("evidence_quote_too_short", `${path}.quote`);
          } else if (!feedback.includes(quote)) {
            add("evidence_quote_not_found", `${path}.quote`);
          }
        } else if (ref.quote !== null) {
          add("evidence_quote_not_allowed", `${path}.quote`);
        }
      });
    });
  }
  return found;
}

// ---------------------------------------------------------------------------
// 2. Evidence is immutable under manager edits
// ---------------------------------------------------------------------------

function sameEvidence(a: readonly EvidenceRef[] | undefined, b: readonly EvidenceRef[] | undefined): boolean {
  if (a === undefined || b === undefined) return a === b;
  return (
    a.length === b.length &&
    a.every((ref, i) => ref.month === b[i].month && ref.field === b[i].field && ref.quote === b[i].quote)
  );
}

/**
 * True when `edited` keeps the evidence of `original` intact: in every section,
 * the edited items are a subsequence of the original items, matched on their
 * evidence, in order. So a manager can rewrite an item's text or delete an item,
 * but can not add, alter, drop or move evidence, swap it between items, or
 * duplicate an item. Mirrors the SQL function private.insight_evidence_preserved
 * (the version the database enforces); both run on the same test cases.
 */
export function evidencePreserved(original: InsightContent, edited: InsightContent): boolean {
  for (const section of ITEM_SECTIONS) {
    const before = original[section] as ReadonlyArray<{ evidence: EvidenceRef[] }>;
    const after = edited[section] as ReadonlyArray<{ evidence: EvidenceRef[] }>;
    let next = 0;
    for (const item of after) {
      let matched = false;
      while (next < before.length) {
        const candidate = before[next];
        next += 1;
        if (sameEvidence(candidate.evidence, item.evidence)) {
          matched = true;
          break;
        }
      }
      if (!matched) return false;
    }
  }
  return true;
}

// ---------------------------------------------------------------------------
// 3. What a reference points at
// ---------------------------------------------------------------------------

export type ResolvedEvidence =
  | { kind: "feedback"; month: string; quote: string; feedback: string }
  | { kind: "score"; month: string; field: Exclude<InsightField, "feedback">; value: number };

/**
 * The original text or score a reference points at, for showing next to the
 * claim. Null when the month is not in the source (the reference is stale).
 * `feedback` is the complete original review text, with the quote left for the
 * UI to highlight.
 */
export function resolveEvidence(ref: EvidenceRef, reviews: readonly SourceReview[]): ResolvedEvidence | null {
  const review = reviews.find((r) => r.month === ref.month);
  if (!review) return null;
  if (ref.field === "feedback") {
    return { kind: "feedback", month: ref.month, quote: ref.quote ?? "", feedback: review.feedback };
  }
  return { kind: "score", month: ref.month, field: ref.field, value: review[ref.field] };
}

/** Every distinct month the content cites, oldest first. */
export function citedMonths(content: InsightContent): string[] {
  const months = new Set<string>();
  eachEvidence(content, (ref) => months.add(ref.month));
  return [...months].sort();
}

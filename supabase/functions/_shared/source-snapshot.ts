// The source reviews an insight is built from, as returned by the database
// function public.get_review_snapshot:
//   { "hash": "v1:..." | null, "reviews": [ {month, output_quality, attendance, teamwork, feedback}, ... ] }
// oldest month first, at most the latest 12.
//
// The hash is computed in SQL ONLY (private.review_source_hash). It is carried
// here as an opaque string and handed back to create_ai_insight_draft, which
// re-checks it. Nothing in TypeScript re-computes it, so the two can not drift.

import { MAX_SOURCE_REVIEWS, MIN_SOURCE_REVIEWS, MONTH_REGEX } from "./insight-schema.ts";
import { err, ok, type Result } from "./result.ts";

export type SourceReview = {
  month: string;
  output_quality: number;
  attendance: number;
  teamwork: number;
  feedback: string;
};

export type ReviewSnapshot = {
  /** "v1:" plus 64 hex characters. */
  hash: string;
  reviews: SourceReview[];
};

export type SnapshotProblem = "invalid_snapshot" | "insufficient_history";

const HASH_REGEX = /^v1:[0-9a-f]{64}$/;
const REVIEW_KEYS = ["month", "output_quality", "attendance", "teamwork", "feedback"] as const;
/** The database caps feedback at 1000 characters; this is a looser sanity bound. */
const MAX_FEEDBACK_CHARS = 2000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isScore(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 5;
}

/**
 * Checks what the database really returned, because TypeScript types do not
 * exist at run time. A snapshot with fewer than two reviews (or no hash) is not
 * malformed; it is `insufficient_history`.
 */
export function parseReviewSnapshot(raw: unknown): Result<ReviewSnapshot, SnapshotProblem> {
  if (!isRecord(raw)) return err("invalid_snapshot");
  const { hash, reviews } = raw;
  if (hash !== null && (typeof hash !== "string" || !HASH_REGEX.test(hash))) return err("invalid_snapshot");
  if (!Array.isArray(reviews) || reviews.length > MAX_SOURCE_REVIEWS) return err("invalid_snapshot");

  const parsed: SourceReview[] = [];
  let previousMonth = "";
  for (const entry of reviews) {
    if (!isRecord(entry)) return err("invalid_snapshot");
    const keys = Object.keys(entry);
    if (keys.length !== REVIEW_KEYS.length || !REVIEW_KEYS.every((key) => keys.includes(key))) {
      return err("invalid_snapshot");
    }
    const { month, output_quality, attendance, teamwork, feedback } = entry;
    if (typeof month !== "string" || !MONTH_REGEX.test(month)) return err("invalid_snapshot");
    // Oldest first, and one review per month.
    if (month <= previousMonth) return err("invalid_snapshot");
    previousMonth = month;
    if (!isScore(output_quality) || !isScore(attendance) || !isScore(teamwork)) return err("invalid_snapshot");
    if (typeof feedback !== "string" || feedback.length === 0 || feedback.length > MAX_FEEDBACK_CHARS) {
      return err("invalid_snapshot");
    }
    parsed.push({ month, output_quality, attendance, teamwork, feedback });
  }

  if (hash === null || parsed.length < MIN_SOURCE_REVIEWS) return err("insufficient_history");
  return ok({ hash, reviews: parsed });
}

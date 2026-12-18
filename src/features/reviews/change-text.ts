import { formatMonth } from "@/features/reviews/months";
import { formatChange, type Change } from "@/features/reviews/performance-history";

/**
 * Plain-language text for a change. Neutral on purpose: it states the number
 * and the month it is measured against, with no "good" or "bad" wording, since
 * the project defines no score bands. A gap gets its own sentence, so a missing
 * month is never read as a score.
 */
export function formatChangeText(change: Change, what: string): string {
  switch (change.kind) {
    case "change":
      return `${formatChange(change.value)} in ${what} compared with ${formatMonth(change.against)}.`;
    case "no-comparison":
      return `No comparison: ${formatMonth(change.against)} has no review.`;
    case "first":
      return "This is the first review, so there is nothing to compare with.";
  }
}

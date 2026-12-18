// What the employee's page may show of an insight. Pure: no React, no I/O.
//
// It builds the same view the manager sees (validated again with the shared
// validator, evidence resolved against the employee's own current reviews), with
// no links, and then applies the employee's own rules. Anything doubtful is
// treated as "not shared", never shown with a warning:
//   * not approved, or marked stale;
//   * content that does not pass the shared validator;
//   * evidence that does not match the current reviews (a review is gone, or the
//     quoted words are no longer in it). The database already hides an insight
//     whose source changed; this is the same rule checked once more.
import type { Review } from "@/types/performance";
import { buildInsightView, type InsightSource, type InsightView } from "./insight-view";

export type MyInsightView = InsightView & { status: "approved"; approvedOn: string | null };

function allEvidence(view: InsightView) {
  return [...view.strengths, ...view.improvementAreas, ...view.nextMonthGoals].flatMap((item) => item.evidence);
}

export function buildMyInsightView(row: InsightSource, reviews: readonly Review[]): MyInsightView | null {
  if (row.status !== "approved" || row.staleAt !== null) return null;
  // `null` employee: no link to a manager page is ever built.
  const built = buildInsightView(row, null, reviews);
  if (!built.ok) return null;
  for (const evidence of allEvidence(built.view)) {
    if (evidence.changed || evidence.source.kind === "missing") return null;
  }
  return { ...built.view, status: "approved" };
}

import { describe, expect, it } from "vitest";
import { REVIEWS, validContent } from "@insight-shared/testing/fixtures.ts";
import type { Review } from "@/types/performance";
import type { InsightSource } from "./insight-view";
import { buildMyInsightView } from "./my-insight-view";

const EMPLOYEE_ID = "e0000000-0000-4000-8000-000000000001";

function reviews(change?: (list: Review[]) => void): Review[] {
  const list = REVIEWS.map((review, index) => ({
    id: `d0000000-0000-4000-8000-00000000000${index}`,
    employeeId: EMPLOYEE_ID,
    month: review.month as Review["month"],
    scores: { outputQuality: review.output_quality, attendance: review.attendance, teamwork: review.teamwork },
    feedback: review.feedback,
  })) as Review[];
  change?.(list);
  return list;
}
function row(overrides: Partial<InsightSource> = {}): InsightSource {
  return {
    id: "my-insight",
    status: "approved",
    content: validContent() as unknown as InsightSource["content"],
    sourceReviewCount: 4,
    sourceFirstMonth: "2026-01-01",
    sourceLastMonth: "2026-04-01",
    staleAt: null,
    approvedAt: "2026-12-18T12:00:00+00:00",
    ...overrides,
  };
}

describe("an approved, current insight", () => {
  it("builds the view with the approval date and period", () => {
    const view = buildMyInsightView(row(), reviews());
    expect(view).not.toBeNull();
    expect(view).toMatchObject({ status: "approved", approvedOn: "December 18, 2026", reviewCount: 4, period: "January 2026 to April 2026" });
    expect(view!.summary).toBe(validContent().summary);
    expect(view!.strengths).toHaveLength(2);
    expect(view!.improvementAreas).toHaveLength(1);
    expect(view!.nextMonthGoals).toHaveLength(2);
  });
  it("has no link to a manager page anywhere, and no employee id", () => {
    const view = buildMyInsightView(row(), reviews())!;
    expect(JSON.stringify(view)).not.toContain(EMPLOYEE_ID);
    expect(JSON.stringify(view)).not.toContain("/manager");
    for (const item of [...view.strengths, ...view.improvementAreas, ...view.nextMonthGoals]) {
      for (const evidence of item.evidence) expect(evidence.href).toBeNull();
    }
  });
  it("resolves feedback evidence to the original words, marked", () => {
    const view = buildMyInsightView(row(), reviews())!;
    const first = view.strengths[0].evidence[0];
    expect(first).toMatchObject({ monthLabel: "Jan 2026", field: "feedback", fieldLabel: "Manager feedback", changed: false });
    expect(first.source).toMatchObject({ kind: "feedback", quote: "documented every step clearly", found: true });
    if (first.source.kind !== "feedback") throw new Error("expected feedback");
    expect(first.source.before + first.source.quote + first.source.after).toBe(REVIEWS[0].feedback);
  });
  it("resolves score evidence to the original score", () => {
    const view = buildMyInsightView(row(), reviews())!;
    const score = view.nextMonthGoals[1].evidence.find((e) => e.field === "attendance")!;
    expect(score).toMatchObject({ monthLabel: "Apr 2026", fieldLabel: "Attendance", source: { kind: "score", label: "Attendance", value: 5 } });
    const quality = view.improvementAreas[0].evidence;
    expect(quality.every((e) => e.source.kind === "feedback")).toBe(true);
  });
  it("uses a fixed label for the page id, never a database id", () => {
    expect(buildMyInsightView(row(), reviews())!.id).toBe("my-insight");
  });
});

describe("an insight that must not be shown", () => {
  it.each(["draft", "rejected", "superseded"] as const)("a %s insight", (status) => {
    expect(buildMyInsightView(row({ status }), reviews())).toBeNull();
  });
  it("a stale insight", () => {
    expect(buildMyInsightView(row({ staleAt: "2026-12-19T00:00:00+00:00" }), reviews())).toBeNull();
  });
  it("content that fails the shared validator", () => {
    expect(buildMyInsightView(row({ content: { summary: "She scored 5/5" } as InsightSource["content"] }), reviews())).toBeNull();
  });
  it("an unreadable period", () => {
    expect(buildMyInsightView(row({ sourceFirstMonth: "not a date" }), reviews())).toBeNull();
  });
  it("evidence whose review text changed", () => {
    const changed = reviews((list) => (list[0].feedback = "Completely different feedback now."));
    expect(buildMyInsightView(row(), changed)).toBeNull();
  });
  it("evidence whose review is gone", () => {
    expect(buildMyInsightView(row(), reviews((list) => void list.shift()))).toBeNull();
  });
  it("no reviews at all", () => {
    expect(buildMyInsightView(row(), [])).toBeNull();
  });
});

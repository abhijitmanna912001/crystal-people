import { describe, expect, it } from "vitest";

import {
  buildCriterionPerformance,
  buildScoreHistory,
  formatChange,
  overallChange,
} from "@/features/reviews/performance-history";
import { buildReviewTimeline } from "@/features/reviews/review-history";
import type { MonthKey, Review } from "@/types/performance";

const WINDOW = { periodStart: "2026-01" as MonthKey, referenceMonth: "2026-12" as MonthKey };
const EMPLOYEE = { id: "e1", startMonth: "2026-01" as MonthKey };

function review(month: MonthKey, o: 1 | 2 | 3 | 4 | 5, a: 1 | 2 | 3 | 4 | 5, t: 1 | 2 | 3 | 4 | 5): Review {
  return {
    id: `r-${month}`,
    employeeId: "e1",
    month,
    scores: { outputQuality: o, attendance: a, teamwork: t },
    feedback: `Feedback ${month}`,
  };
}

// January, then a gap (Feb, Mar), April to October reviewed, a gap (Nov), December reviewed.
const REVIEWS: Review[] = [
  review("2026-01", 3, 3, 3),
  ...(["2026-04", "2026-05", "2026-06", "2026-07", "2026-08", "2026-09", "2026-10"] as MonthKey[]).map((m) =>
    review(m, 4, 4, 4),
  ),
  review("2026-12", 5, 3, 4),
];

describe("buildScoreHistory", () => {
  const history = buildScoreHistory(buildReviewTimeline(EMPLOYEE, REVIEWS, WINDOW));

  it("lists every month of the window, oldest first", () => {
    expect(history).toHaveLength(12);
    expect(history[0].month).toBe("2026-01");
    expect(history[11].month).toBe("2026-12");
  });

  it("gives a missing month no score at all (null, never 0)", () => {
    const february = history.find((p) => p.month === "2026-02");
    expect(february).toEqual({ month: "2026-02", status: "missing", overall: null, scores: null });
    expect(history.filter((p) => p.status === "missing").map((p) => p.month)).toEqual([
      "2026-02",
      "2026-03",
      "2026-11",
    ]);
    expect(history.some((p) => p.overall === 0)).toBe(false);
  });

  it("marks the reference month as pending when it has no review", () => {
    const pending = buildScoreHistory(buildReviewTimeline(EMPLOYEE, REVIEWS.slice(0, -1), WINDOW));
    expect(pending.at(-1)).toMatchObject({ month: "2026-12", status: "pending", overall: null });
  });

  it("averages a reviewed month's three scores", () => {
    expect(history.at(-1)?.overall).toBe(4); // (5 + 3 + 4) / 3
  });

  it("is empty-safe: no reviews gives only months without scores", () => {
    const none = buildScoreHistory(buildReviewTimeline(EMPLOYEE, [], WINDOW));
    expect(none).toHaveLength(12);
    expect(none.every((p) => p.overall === null)).toBe(true);
  });
});

describe("buildCriterionPerformance", () => {
  const history = buildScoreHistory(buildReviewTimeline(EMPLOYEE, REVIEWS, WINDOW));
  const result = buildCriterionPerformance(REVIEWS, history);

  it("has one entry per criterion, in the standard order", () => {
    expect(result.map((r) => r.criterion)).toEqual(["outputQuality", "attendance", "teamwork"]);
  });

  it("averages only the reviews that exist", () => {
    // Output Quality: 3 + 7 x 4 + 5 = 36 over 9 reviews.
    expect(result[0].average).toBe(4);
    // Attendance: 3 + 28 + 3 = 34 over 9.
    expect(result[1].average).toBe(3.8);
  });

  it("reports the newest score and its month", () => {
    expect(result[0].latest).toEqual({ month: "2026-12", score: 5 });
  });

  it("does not compare across a gap: November has no review, so December has no comparison", () => {
    expect(result[0].change).toEqual({ kind: "no-comparison", against: "2026-11" });
  });

  it("compares with the previous calendar month when it was reviewed", () => {
    const withNovember = [...REVIEWS, review("2026-11", 4, 4, 4)];
    const h = buildScoreHistory(buildReviewTimeline(EMPLOYEE, withNovember, WINDOW));
    const r = buildCriterionPerformance(withNovember, h);
    expect(r[0].change).toEqual({ kind: "change", value: 1, against: "2026-11" });
    expect(r[1].change).toEqual({ kind: "change", value: -1, against: "2026-11" });
    expect(r[2].change).toEqual({ kind: "change", value: 0, against: "2026-11" });
  });

  it("has a cell per month, with null for months without a review", () => {
    const cells = result[0].months;
    expect(cells).toHaveLength(12);
    expect(cells[1]).toEqual({ month: "2026-02", status: "missing", score: null });
    expect(cells[0]).toEqual({ month: "2026-01", status: "reviewed", score: 3 });
  });

  it("the first review has nothing to compare with", () => {
    const only = [review("2026-06", 3, 3, 3)];
    const r = buildCriterionPerformance(only, buildScoreHistory(buildReviewTimeline(EMPLOYEE, only, WINDOW)));
    expect(r[0].change).toEqual({ kind: "first" });
  });

  it("returns nulls, never NaN, with no reviews", () => {
    const r = buildCriterionPerformance([], buildScoreHistory(buildReviewTimeline(EMPLOYEE, [], WINDOW)));
    for (const entry of r) {
      expect(entry.average).toBeNull();
      expect(entry.latest).toBeNull();
      expect(entry.change).toBeNull();
    }
  });
});

describe("overallChange", () => {
  it("is null with no reviews", () => {
    expect(overallChange([])).toBeNull();
  });

  it("compares the newest review with the previous calendar month only", () => {
    expect(overallChange(REVIEWS)).toEqual({ month: "2026-12", change: { kind: "no-comparison", against: "2026-11" } });
    const result = overallChange([review("2026-10", 3, 3, 3), review("2026-11", 4, 4, 4)]);
    expect(result).toEqual({ month: "2026-11", change: { kind: "change", value: 1, against: "2026-10" } });
  });

  it("does not depend on the order the reviews arrive in", () => {
    const shuffled = [...REVIEWS].reverse();
    expect(overallChange(shuffled)?.month).toBe("2026-12");
  });
});

describe("formatChange", () => {
  it("shows a plain signed figure", () => {
    expect(formatChange(0.3)).toBe("+0.3");
    expect(formatChange(-0.5)).toBe("-0.5");
    expect(formatChange(0)).toBe("0.0");
    expect(formatChange(-0)).toBe("0.0");
  });
});

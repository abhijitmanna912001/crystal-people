import { describe, expect, it } from "vitest";

import {
  average,
  criterionAverages,
  monthOverMonthChange,
  overallAverage,
  reviewAverage,
  roundToOneDecimal,
} from "@/features/reviews/scoring";
import type { CriterionScores, MonthKey, Review, Score } from "@/types/performance";

function review(month: MonthKey, o: Score, a: Score, t: Score): Review {
  const scores: CriterionScores = { outputQuality: o, attendance: a, teamwork: t };
  return { id: `rev-test-${month}`, employeeId: "emp-test", month, scores, feedback: "Test." };
}

describe("roundToOneDecimal", () => {
  it("rounds half up to one decimal", () => {
    expect(roundToOneDecimal(3.25)).toBe(3.3);
    expect(roundToOneDecimal(3.24)).toBe(3.2);
    expect(roundToOneDecimal(4)).toBe(4);
  });
});

describe("average", () => {
  it("averages and rounds to one decimal", () => {
    expect(average([4, 4, 5])).toBe(4.3);
    expect(average([1, 2])).toBe(1.5);
    expect(average([3])).toBe(3);
  });

  it("returns null for empty input, never NaN", () => {
    expect(average([])).toBeNull();
  });
});

describe("reviewAverage", () => {
  it("averages the three criteria", () => {
    expect(reviewAverage({ outputQuality: 5, attendance: 4, teamwork: 3 })).toBe(4);
    expect(reviewAverage({ outputQuality: 5, attendance: 5, teamwork: 4 })).toBe(4.7);
    expect(reviewAverage({ outputQuality: 1, attendance: 1, teamwork: 2 })).toBe(1.3);
  });
});

describe("criterionAverages", () => {
  it("averages each criterion across reviews", () => {
    const result = criterionAverages([
      review("2025-04", 5, 3, 4),
      review("2025-05", 4, 4, 2),
      review("2025-06", 3, 5, 3),
    ]);
    expect(result).toEqual({ outputQuality: 4, attendance: 4, teamwork: 3 });
  });

  it("rounds to one decimal", () => {
    const result = criterionAverages([review("2025-05", 5, 1, 1), review("2025-06", 4, 1, 1)]);
    expect(result?.outputQuality).toBe(4.5);
    const three = criterionAverages([
      review("2025-04", 5, 1, 1),
      review("2025-05", 5, 1, 1),
      review("2025-06", 4, 1, 1),
    ]);
    expect(three?.outputQuality).toBe(4.7);
  });

  it("returns null when there are no reviews", () => {
    expect(criterionAverages([])).toBeNull();
  });
});

describe("overallAverage", () => {
  it("averages every score", () => {
    expect(overallAverage([review("2025-05", 5, 5, 5), review("2025-06", 3, 3, 3)])).toBe(4);
    expect(overallAverage([review("2025-06", 4, 4, 5)])).toBe(4.3);
  });

  it("returns null when there are no reviews", () => {
    expect(overallAverage([])).toBeNull();
  });
});

describe("monthOverMonthChange", () => {
  const reviews = [review("2025-04", 3, 3, 3), review("2025-05", 4, 4, 4), review("2025-06", 4, 4, 3)];

  it("is positive for improvement and negative for decline", () => {
    expect(monthOverMonthChange(reviews, "2025-05")).toBe(1);
    expect(monthOverMonthChange(reviews, "2025-06")).toBe(-0.3);
  });

  it("is zero when nothing changed", () => {
    expect(
      monthOverMonthChange([review("2025-05", 3, 3, 3), review("2025-06", 3, 3, 3)], "2025-06"),
    ).toBe(0);
  });

  it("returns null for the first review (no previous month)", () => {
    expect(monthOverMonthChange(reviews, "2025-04")).toBeNull();
  });

  it("returns null when the previous month is missing, even if an older review exists", () => {
    const withGap = [review("2025-03", 2, 2, 2), review("2025-05", 4, 4, 4)];
    expect(monthOverMonthChange(withGap, "2025-05")).toBeNull();
  });

  it("returns null when the requested month has no review", () => {
    expect(monthOverMonthChange(reviews, "2025-07")).toBeNull();
    expect(monthOverMonthChange([], "2025-06")).toBeNull();
  });

  it("works across a year boundary", () => {
    const yearEnd = [review("2024-12", 2, 2, 2), review("2025-01", 3, 3, 3)];
    expect(monthOverMonthChange(yearEnd, "2025-01")).toBe(1);
  });
});

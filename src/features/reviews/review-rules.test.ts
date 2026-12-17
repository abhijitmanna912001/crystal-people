import { describe, expect, it } from "vitest";

import { MOCK_EMPLOYEES, getEmployeeById } from "@/features/employees/mock-data";
import { MOCK_REVIEWS, getReviewsForEmployee } from "@/features/reviews/mock-data";
import type { CriterionScores, MonthKey, Review } from "@/types/performance";

import {
  DEFAULT_REVIEW_WINDOW,
  createReview,
  getReviewWindow,
  getReviewableMonths,
  mergeReviews,
  newReviewId,
  reviewKey,
  sortReviewsNewestFirst,
  updateReview,
  validateReviewMonth,
} from "./review-rules";

function employee(id: string) {
  const found = getEmployeeById(id);
  if (!found) throw new Error(`Missing synthetic employee ${id}`);
  return found;
}

const SCORES = { outputQuality: 4, attendance: 3, teamwork: 5 } as const;

function review(overrides: Partial<Review> = {}): Review {
  return {
    id: "rev-emp-001-2026-05",
    employeeId: "emp-001",
    month: "2026-05",
    scores: { ...SCORES },
    feedback: "Original feedback.",
    ...overrides,
  };
}

describe("review window", () => {
  it("starts at January 2026 for employees who started earlier", () => {
    expect(getReviewWindow(employee("emp-001"))).toEqual({ start: "2026-01", end: "2026-12" });
    expect(getReviewWindow(employee("emp-016"))).toEqual({ start: "2026-01", end: "2026-12" });
  });

  it("starts at the employee's start month when it is later than January 2026", () => {
    expect(getReviewWindow(employee("emp-007"))).toEqual({ start: "2026-04", end: "2026-12" });
    expect(getReviewWindow(employee("emp-013"))).toEqual({ start: "2026-12", end: "2026-12" });
  });

  it("lists reviewable months oldest first", () => {
    const months = getReviewableMonths(employee("emp-001"));
    expect(months).toHaveLength(12);
    expect(months[0]).toBe("2026-01");
    expect(months[11]).toBe("2026-12");
    expect(getReviewableMonths(employee("emp-013"))).toEqual(["2026-12"]);
    expect(getReviewableMonths(employee("emp-020"))).toHaveLength(6);
  });

  it("is empty when the employee starts after the reference month", () => {
    expect(getReviewableMonths({ startMonth: "2027-01" })).toEqual([]);
  });

  it("accepts an injected period start and reference month", () => {
    const config = { periodStart: "2025-01", referenceMonth: "2025-03" } as const;
    expect(getReviewableMonths({ startMonth: "2024-06" }, config)).toEqual([
      "2025-01",
      "2025-02",
      "2025-03",
    ]);
    expect(getReviewableMonths({ startMonth: "2025-02" }, config)).toEqual(["2025-02", "2025-03"]);
  });

  it("matches the dashboard's fixed demo window", () => {
    expect(DEFAULT_REVIEW_WINDOW).toEqual({ periodStart: "2026-01", referenceMonth: "2026-12" });
  });

  it("covers every month that has a synthetic review", () => {
    for (const emp of MOCK_EMPLOYEES) {
      const months = new Set<MonthKey>(getReviewableMonths(emp));
      for (const item of getReviewsForEmployee(emp.id)) {
        expect(months.has(item.month), `${emp.id} ${item.month}`).toBe(true);
      }
    }
  });
});

describe("validateReviewMonth", () => {
  const emp = employee("emp-007"); // window 2026-04 to 2026-12

  it("accepts the first and last month of the window", () => {
    expect(validateReviewMonth("2026-04", emp)).toEqual({ ok: true, month: "2026-04" });
    expect(validateReviewMonth("2026-12", emp)).toEqual({ ok: true, month: "2026-12" });
  });

  it.each(["2026-13", "2026-00", "26-01", "", "2026-1", "2026-01-01", "abc", " 2026-05", "2026/05"])(
    "rejects the malformed value %j",
    (value) => {
      expect(validateReviewMonth(value, emp)).toEqual({ ok: false, reason: "invalid-format" });
    },
  );

  it("rejects a month before the employee's window", () => {
    expect(validateReviewMonth("2026-03", emp)).toEqual({ ok: false, reason: "before-window" });
    expect(validateReviewMonth("2025-12", employee("emp-001"))).toEqual({
      ok: false,
      reason: "before-window",
    });
  });

  it("rejects a month after December 2026", () => {
    expect(validateReviewMonth("2027-01", emp)).toEqual({ ok: false, reason: "after-window" });
  });

  it("uses an injected window", () => {
    const config = { periodStart: "2025-01", referenceMonth: "2025-03" } as const;
    const earlier = { startMonth: "2024-06" } as const;
    expect(validateReviewMonth("2025-02", earlier, config)).toEqual({ ok: true, month: "2025-02" });
    expect(validateReviewMonth("2026-04", earlier, config)).toEqual({ ok: false, reason: "after-window" });
    // emp-007 started after this injected window ended, so nothing is reviewable.
    expect(validateReviewMonth("2025-02", emp, config)).toEqual({ ok: false, reason: "before-window" });
  });
});

describe("keys and ids", () => {
  it("builds a key from employee and month", () => {
    expect(reviewKey("emp-001", "2026-05")).toBe("emp-001:2026-05");
  });

  it("uses the same id scheme as the synthetic data", () => {
    expect(newReviewId("emp-001", "2026-05")).toBe("rev-emp-001-2026-05");
    for (const item of MOCK_REVIEWS) {
      expect(item.id).toBe(newReviewId(item.employeeId, item.month));
    }
  });
});

describe("mergeReviews", () => {
  it("returns the base reviews when the overlay is empty", () => {
    expect(mergeReviews(MOCK_REVIEWS, [])).toEqual(MOCK_REVIEWS);
  });

  it("replaces a base review for the same employee and month, keeping the count", () => {
    const edited = review({ feedback: "Edited.", scores: { outputQuality: 1, attendance: 1, teamwork: 1 } });
    const base = [review(), review({ id: "rev-emp-001-2026-06", month: "2026-06" })];

    const merged = mergeReviews(base, [edited]);

    expect(merged).toHaveLength(2);
    expect(merged[0]).toEqual(edited);
    expect(merged[1]).toEqual(base[1]);
  });

  it("adds a review that has no base review", () => {
    const added = review({ id: "rev-emp-013-2026-12", employeeId: "emp-013", month: "2026-12" });
    const merged = mergeReviews(MOCK_REVIEWS, [added]);

    expect(merged).toHaveLength(MOCK_REVIEWS.length + 1);
    expect(merged.at(-1)).toEqual(added);
  });

  it("does not match the same month of a different employee", () => {
    const other = review({ id: "rev-emp-002-2026-05", employeeId: "emp-002" });
    expect(mergeReviews([review()], [other])).toHaveLength(2);
  });

  it("does not change its inputs", () => {
    const base = [review()];
    const overlay = [review({ feedback: "Edited." })];
    mergeReviews(base, overlay);
    expect(base[0].feedback).toBe("Original feedback.");
  });
});

describe("sortReviewsNewestFirst", () => {
  it("orders by month, newest first, across year boundaries", () => {
    const sorted = sortReviewsNewestFirst([
      review({ id: "a", month: "2025-12" }),
      review({ id: "b", month: "2026-02" }),
      review({ id: "c", month: "2026-01" }),
    ]);
    expect(sorted.map((item) => item.month)).toEqual(["2026-02", "2026-01", "2025-12"]);
  });

  it("returns a new array and handles an empty list", () => {
    const input = [review({ month: "2026-01" }), review({ id: "b", month: "2026-02" })];
    const sorted = sortReviewsNewestFirst(input);
    expect(sorted).not.toBe(input);
    expect(input[0].month).toBe("2026-01");
    expect(sortReviewsNewestFirst([])).toEqual([]);
  });

  it("sorts a real employee's history newest first", () => {
    const months = sortReviewsNewestFirst(getReviewsForEmployee("emp-017")).map((item) => item.month);
    expect(months[0]).toBe("2026-12");
    expect(months).toEqual([...months].sort().reverse());
  });
});

describe("createReview", () => {
  const input = {
    employeeId: "emp-013",
    month: "2026-12",
    scores: SCORES,
    feedback: "First review.",
  } as const;

  it("creates a review with a deterministic id", () => {
    const result = createReview(MOCK_REVIEWS, input);

    expect(result).toEqual({
      ok: true,
      review: {
        id: "rev-emp-013-2026-12",
        employeeId: "emp-013",
        month: "2026-12",
        scores: SCORES,
        feedback: "First review.",
      },
    });
  });

  it("creates the same review every time", () => {
    expect(createReview(MOCK_REVIEWS, input)).toEqual(createReview(MOCK_REVIEWS, input));
  });

  it("rejects a duplicate employee and month with a typed error and the existing review", () => {
    const existing = getReviewsForEmployee("emp-019").find((item) => item.month === "2026-11");
    if (!existing) throw new Error("Missing emp-019 November review");

    const result = createReview(MOCK_REVIEWS, { ...input, employeeId: "emp-019", month: "2026-11" });

    expect(result).toEqual({ ok: false, error: "duplicate", existing });
  });

  it("allows the same month for a different employee and another month for the same employee", () => {
    expect(createReview([review()], { ...input, employeeId: "emp-002", month: "2026-05" }).ok).toBe(true);
    expect(createReview([review()], { ...input, employeeId: "emp-001", month: "2026-06" }).ok).toBe(true);
  });

  it("rejects a second create after the first was merged", () => {
    const first = createReview(MOCK_REVIEWS, input);
    if (!first.ok) throw new Error("Expected the first create to succeed");

    const second = createReview(mergeReviews(MOCK_REVIEWS, [first.review]), input);

    expect(second).toMatchObject({ ok: false, error: "duplicate" });
  });

  it("copies the scores so later changes to the input do not leak in", () => {
    const scores: CriterionScores = { ...SCORES };
    const result = createReview([], { ...input, scores });
    scores.outputQuality = 1;
    expect(result.ok && result.review.scores.outputQuality).toBe(4);
  });
});

describe("updateReview", () => {
  const changes = {
    scores: { outputQuality: 2, attendance: 2, teamwork: 2 },
    feedback: "Updated feedback.",
  } as const;

  it("changes scores and feedback and keeps id, employee and month", () => {
    const original = review();
    const result = updateReview([original], original.id, changes);

    expect(result).toEqual({
      ok: true,
      review: { ...original, scores: changes.scores, feedback: "Updated feedback." },
    });
    expect(result.ok && result.review.id).toBe(original.id);
    expect(result.ok && result.review.employeeId).toBe("emp-001");
    expect(result.ok && result.review.month).toBe("2026-05");
  });

  it("never changes the number of reviews once merged", () => {
    const original = getReviewsForEmployee("emp-001")[0];
    const result = updateReview(MOCK_REVIEWS, original.id, changes);
    if (!result.ok) throw new Error("Expected the update to succeed");

    const merged = mergeReviews(MOCK_REVIEWS, [result.review]);

    expect(merged).toHaveLength(MOCK_REVIEWS.length);
    expect(
      merged.filter((item) => item.employeeId === original.employeeId && item.month === original.month),
    ).toHaveLength(1);
  });

  it("returns a typed error for a review that does not exist", () => {
    expect(updateReview([review()], "rev-missing", changes)).toEqual({ ok: false, error: "not-found" });
    expect(updateReview([], "rev-emp-001-2026-05", changes)).toEqual({ ok: false, error: "not-found" });
  });

  it("does not change the original review", () => {
    const original = review();
    updateReview([original], original.id, changes);
    expect(original.feedback).toBe("Original feedback.");
    expect(original.scores).toEqual(SCORES);
  });
});

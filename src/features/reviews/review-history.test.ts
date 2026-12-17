import { describe, expect, it } from "vitest";

import { MOCK_EMPLOYEES, getEmployeeById } from "@/test/fixtures/employees";
import { MOCK_REVIEWS, MOCK_REVIEW_WINDOW, getReviewsForEmployee } from "@/test/fixtures/reviews";
import type { MonthKey, Review } from "@/types/performance";

import {
  buildEmployeeOverview,
  buildReviewTimeline,
  type ReviewTimelineEntry,
  type ReviewTimelineStatus,
} from "./review-history";
import { getReviewableMonths } from "./review-rules";

// The review period is data from the database; the fixtures' 2026 window stands in for it.
const WINDOW = MOCK_REVIEW_WINDOW;

function employee(id: string) {
  const found = getEmployeeById(id);
  if (!found) throw new Error(`Missing synthetic employee ${id}`);
  return found;
}

function timelineFor(id: string) {
  return buildReviewTimeline(employee(id), getReviewsForEmployee(id), WINDOW);
}

function monthsWith(entries: readonly ReviewTimelineEntry[], status: ReviewTimelineStatus): MonthKey[] {
  return entries.filter((entry) => entry.status === status).map((entry) => entry.month);
}

describe("buildReviewTimeline", () => {
  it("has one entry per reviewable month, newest first", () => {
    const entries = timelineFor("emp-001");

    expect(entries).toHaveLength(12);
    expect(entries.map((entry) => entry.month)).toEqual([...getReviewableMonths(employee("emp-001"), WINDOW)].reverse());
    expect(entries.every((entry) => entry.status === "reviewed")).toBe(true);
  });

  it("carries the review on reviewed entries", () => {
    const [newest] = timelineFor("emp-001");
    expect(newest).toMatchObject({ status: "reviewed", month: "2026-12" });
    expect(newest.status === "reviewed" && newest.review.employeeId).toBe("emp-001");
  });

  it("shows a single pending entry for a new joiner with no reviews (emp-013, emp-014)", () => {
    for (const id of ["emp-013", "emp-014"]) {
      expect(timelineFor(id)).toEqual([{ status: "pending", month: "2026-12" }]);
    }
  });

  it("marks December as pending, not missing, when a long history lacks it (emp-019)", () => {
    const entries = timelineFor("emp-019");

    expect(entries).toHaveLength(12);
    expect(entries[0]).toEqual({ status: "pending", month: "2026-12" });
    expect(monthsWith(entries, "missing")).toEqual([]);
    expect(monthsWith(entries, "reviewed")).toHaveLength(11);
  });

  it("marks gaps in the middle as missing (emp-017: Feb, Mar and Nov)", () => {
    const entries = timelineFor("emp-017");

    expect(monthsWith(entries, "missing")).toEqual(["2026-11", "2026-03", "2026-02"]);
    expect(monthsWith(entries, "pending")).toEqual([]);
    expect(monthsWith(entries, "reviewed")).toHaveLength(9);
  });

  it("marks the other gaps from the dataset as missing (emp-015, emp-018, emp-020)", () => {
    expect(monthsWith(timelineFor("emp-015"), "missing")).toEqual(["2026-07", "2026-04"]);
    expect(monthsWith(timelineFor("emp-020"), "missing")).toEqual(["2026-09"]);
  });

  it("includes leading months before the first review as missing (emp-016: Jan and Feb)", () => {
    const entries = timelineFor("emp-016");

    expect(monthsWith(entries, "missing")).toEqual(["2026-09", "2026-06", "2026-02", "2026-01"]);
    expect(entries).toHaveLength(12);
  });

  it("includes leading months before the first review as missing (emp-018: Jan to Apr)", () => {
    const entries = timelineFor("emp-018");

    expect(monthsWith(entries, "missing")).toEqual([
      "2026-07",
      "2026-04",
      "2026-03",
      "2026-02",
      "2026-01",
    ]);
    expect(entries).toHaveLength(12);
  });

  it("has no missing months for employees whose history starts at their start month", () => {
    for (const id of ["emp-007", "emp-008", "emp-009", "emp-010", "emp-011", "emp-012"]) {
      expect(monthsWith(timelineFor(id), "missing"), id).toEqual([]);
    }
  });

  it("never lists a month twice and never has a missing entry on or after the reference month", () => {
    for (const emp of MOCK_EMPLOYEES) {
      const entries = buildReviewTimeline(emp, getReviewsForEmployee(emp.id), WINDOW);
      const months = entries.map((entry) => entry.month);
      expect(new Set(months).size, emp.id).toBe(months.length);
      expect(monthsWith(entries, "missing")).not.toContain("2026-12");
    }
  });

  it("ignores reviews that belong to another employee", () => {
    const entries = buildReviewTimeline(employee("emp-013"), MOCK_REVIEWS, WINDOW);
    expect(entries).toEqual([{ status: "pending", month: "2026-12" }]);
  });

  it("turns pending into reviewed once the review exists", () => {
    // What the page gets after the server reads the freshly saved review.
    const created: Review = {
      id: "new-review-1",
      employeeId: "emp-013",
      month: "2026-12",
      scores: { outputQuality: 3, attendance: 3, teamwork: 3 },
      feedback: "First review.",
    };

    const entries = buildReviewTimeline(employee("emp-013"), [...MOCK_REVIEWS, created], WINDOW);

    expect(entries).toEqual([{ status: "reviewed", month: "2026-12", review: created }]);
  });

  it("turns missing into reviewed without changing other entries", () => {
    const before = timelineFor("emp-017");
    const created: Review = {
      id: "new-review-2",
      employeeId: "emp-017",
      month: "2026-02",
      scores: { outputQuality: 2, attendance: 2, teamwork: 2 },
      feedback: "Late review.",
    };

    const after = buildReviewTimeline(employee("emp-017"), [...MOCK_REVIEWS, created], WINDOW);

    expect(monthsWith(after, "missing")).toEqual(["2026-11", "2026-03"]);
    expect(after).toHaveLength(before.length);
  });

  it("still lists a review that falls outside the window", () => {
    const outside: Review = {
      id: "rev-emp-013-2026-06",
      employeeId: "emp-013",
      month: "2026-06",
      scores: { outputQuality: 3, attendance: 3, teamwork: 3 },
      feedback: "Before the start month.",
    };

    const entries = buildReviewTimeline(employee("emp-013"), [outside], WINDOW);

    expect(entries.map((entry) => [entry.month, entry.status])).toEqual([
      ["2026-12", "pending"],
      ["2026-06", "reviewed"],
    ]);
  });

  it("uses an injected reference month for pending", () => {
    const config = { periodStart: "2025-01", referenceMonth: "2025-03" } as const;
    const entries = buildReviewTimeline({ id: "emp-x", startMonth: "2024-01" }, [], config);

    expect(entries).toEqual([
      { status: "pending", month: "2025-03" },
      { status: "missing", month: "2025-02" },
      { status: "missing", month: "2025-01" },
    ]);
  });

  it("is empty for an employee who has not started and has no reviews", () => {
    expect(buildReviewTimeline({ id: "emp-x", startMonth: "2027-01" }, [], WINDOW)).toEqual([]);
  });
});

describe("buildEmployeeOverview", () => {
  it("returns nulls and zero counts, never NaN, for an empty history", () => {
    const overview = buildEmployeeOverview([], 1);

    expect(overview).toEqual({
      overall: null,
      outputQuality: null,
      attendance: null,
      teamwork: null,
      reviewCount: 0,
      monthsInScope: 1,
      latestMonth: null,
    });
  });

  it("averages every review with the existing scoring helpers", () => {
    const reviews: Review[] = [
      { id: "a", employeeId: "emp-x", month: "2026-01", scores: { outputQuality: 5, attendance: 3, teamwork: 4 }, feedback: "a" },
      { id: "b", employeeId: "emp-x", month: "2026-03", scores: { outputQuality: 3, attendance: 4, teamwork: 4 }, feedback: "b" },
    ];

    expect(buildEmployeeOverview(reviews, 12)).toEqual({
      overall: 3.8, // 23 / 6 = 3.83
      outputQuality: 4,
      attendance: 3.5,
      teamwork: 4,
      reviewCount: 2,
      monthsInScope: 12,
      latestMonth: "2026-03",
    });
  });

  it("does not count missing months as zero scores", () => {
    const entries = timelineFor("emp-017");
    const reviews = getReviewsForEmployee("emp-017");
    const overview = buildEmployeeOverview(reviews, entries.length);

    expect(overview.reviewCount).toBe(9);
    expect(overview.monthsInScope).toBe(12);
    // Averaging three zero-score months in would pull this below 3.
    expect(overview.overall).toBeGreaterThan(3);
  });

  it("reports the latest month regardless of input order", () => {
    const reviews = getReviewsForEmployee("emp-019");
    expect(buildEmployeeOverview([...reviews].reverse(), 12).latestMonth).toBe("2026-11");
    expect(buildEmployeeOverview(reviews, 12).latestMonth).toBe("2026-11");
  });

  it("reflects an edited review immediately", () => {
    const reviews = getReviewsForEmployee("emp-012");
    const before = buildEmployeeOverview(reviews, 4);
    const edited = reviews.map((review) =>
      review.month === "2026-12"
        ? { ...review, scores: { outputQuality: 5, attendance: 5, teamwork: 5 } as const }
        : review,
    );

    const after = buildEmployeeOverview(edited, 4);

    expect(after.reviewCount).toBe(before.reviewCount);
    expect(after.overall).toBeGreaterThan(before.overall ?? 0);
  });
});

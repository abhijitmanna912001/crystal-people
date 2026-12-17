import { describe, expect, it } from "vitest";

import {
  DEPARTMENTS,
  MOCK_EMPLOYEES,
  MOCK_MANAGER,
  SYNTHETIC_DATA_NOTICE,
  getEmployeeById,
} from "@/features/employees/mock-data";
import {
  MOCK_REFERENCE_MONTH,
  MOCK_REVIEWS,
  MOCK_REVIEW_PERIOD,
  getReviewsForEmployee,
} from "@/features/reviews/mock-data";
import { compareMonths, isMonthKey, monthRange } from "@/features/reviews/months";
import { CRITERIA } from "@/types/performance";

function monthsFor(employeeId: string) {
  return getReviewsForEmployee(employeeId).map((review) => review.month);
}

/** Months missing between an employee's first and last review. */
function missingMonths(employeeId: string) {
  const months = monthsFor(employeeId);
  if (months.length === 0) return [];
  return monthRange(months[0], months[months.length - 1]).filter(
    (month) => !months.includes(month),
  );
}

describe("synthetic employees", () => {
  it("has exactly 20 employees with unique ids", () => {
    expect(MOCK_EMPLOYEES).toHaveLength(20);
    expect(new Set(MOCK_EMPLOYEES.map((e) => e.id)).size).toBe(20);
  });

  it("uses emp-NNN ids", () => {
    for (const employee of MOCK_EMPLOYEES) {
      expect(employee.id).toMatch(/^emp-\d{3}$/);
    }
  });

  it("uses only example.com email addresses, all unique", () => {
    for (const employee of [...MOCK_EMPLOYEES, MOCK_MANAGER]) {
      expect(employee.email).toMatch(/^[a-z]+\.[a-z]+@example\.com$/);
    }
    expect(new Set(MOCK_EMPLOYEES.map((e) => e.email)).size).toBe(20);
  });

  it("has unique, non-empty names", () => {
    const names = MOCK_EMPLOYEES.map((e) => e.name);
    expect(new Set(names).size).toBe(20);
    expect(names.every((name) => name.trim().length > 0)).toBe(true);
  });

  it("spans 4 to 5 departments, all from the department list", () => {
    const used = new Set(MOCK_EMPLOYEES.map((e) => e.department));
    expect(used.size).toBeGreaterThanOrEqual(4);
    expect(used.size).toBeLessThanOrEqual(5);
    for (const department of used) {
      expect(DEPARTMENTS as readonly string[]).toContain(department);
    }
  });

  it("has valid start months, none after the reference month", () => {
    for (const employee of MOCK_EMPLOYEES) {
      expect(isMonthKey(employee.startMonth)).toBe(true);
      expect(compareMonths(employee.startMonth, MOCK_REFERENCE_MONTH)).toBeLessThanOrEqual(0);
    }
  });

  it("keeps the manager separate from the employees", () => {
    expect(MOCK_EMPLOYEES.some((e) => e.id === MOCK_MANAGER.id)).toBe(false);
    expect(MOCK_MANAGER.id).toBe("mgr-001");
  });

  it("looks employees up by id", () => {
    expect(getEmployeeById("emp-001")?.name).toBe("Amara Okafor");
    expect(getEmployeeById("emp-999")).toBeUndefined();
  });

  it("carries a non-empty synthetic data notice", () => {
    expect(SYNTHETIC_DATA_NOTICE.trim().length).toBeGreaterThan(0);
    expect(SYNTHETIC_DATA_NOTICE).toMatch(/synthetic/i);
  });
});

describe("reference month", () => {
  it("is December 2026 and the review period is the 12 months ending there", () => {
    expect(MOCK_REFERENCE_MONTH).toBe("2026-12");
    expect(MOCK_REVIEW_PERIOD).toHaveLength(12);
    expect(MOCK_REVIEW_PERIOD[0]).toBe("2026-01");
    expect(MOCK_REVIEW_PERIOD[11]).toBe(MOCK_REFERENCE_MONTH);
  });
});

describe("synthetic reviews", () => {
  it("has unique review ids", () => {
    expect(new Set(MOCK_REVIEWS.map((r) => r.id)).size).toBe(MOCK_REVIEWS.length);
  });

  it("has no duplicate employee and month pairs", () => {
    const pairs = MOCK_REVIEWS.map((r) => `${r.employeeId}|${r.month}`);
    expect(new Set(pairs).size).toBe(pairs.length);
  });

  it("references only existing employees", () => {
    const ids = new Set(MOCK_EMPLOYEES.map((e) => e.id));
    for (const review of MOCK_REVIEWS) {
      expect(ids.has(review.employeeId)).toBe(true);
    }
  });

  it("scores every criterion with an integer from 1 to 5", () => {
    for (const review of MOCK_REVIEWS) {
      expect(Object.keys(review.scores).sort()).toEqual([...CRITERIA].sort());
      for (const criterion of CRITERIA) {
        const score = review.scores[criterion];
        expect(Number.isInteger(score)).toBe(true);
        expect(score).toBeGreaterThanOrEqual(1);
        expect(score).toBeLessThanOrEqual(5);
      }
    }
  });

  it("uses valid months no later than the reference month", () => {
    for (const review of MOCK_REVIEWS) {
      expect(isMonthKey(review.month)).toBe(true);
      expect(compareMonths(review.month, MOCK_REFERENCE_MONTH)).toBeLessThanOrEqual(0);
    }
  });

  it("has no review before the employee's start month", () => {
    for (const review of MOCK_REVIEWS) {
      const employee = getEmployeeById(review.employeeId);
      expect(employee, review.employeeId).toBeDefined();
      expect(compareMonths(review.month, employee!.startMonth)).toBeGreaterThanOrEqual(0);
    }
  });

  it("has non-empty feedback in varied lengths", () => {
    const lengths = MOCK_REVIEWS.map((r) => r.feedback.trim().length);
    expect(lengths.every((length) => length > 0)).toBe(true);
    expect(Math.min(...lengths)).toBeLessThan(40);
    expect(Math.max(...lengths)).toBeGreaterThan(150);
  });

  it("uses neutral feedback with no judgment of performance", () => {
    // The project defines no score rubric, so synthetic text must not imply one.
    const judgmentWords =
      /\b(excellent|outstanding|great|good|strong|weak|poor|bad|difficult|acceptable|reliable|improv\w*|declin\w*|below|above|exceed\w*|expectations?|rework|slipped|praised|absences?|late)\b/i;
    for (const review of MOCK_REVIEWS) {
      expect(review.feedback, review.id).not.toMatch(judgmentWords);
    }
  });

  it("uses several distinct feedback texts, not one repeated string", () => {
    const distinct = new Set(MOCK_REVIEWS.map((r) => r.feedback));
    expect(distinct.size).toBeGreaterThanOrEqual(10);
  });

  it("builds the same data on every import (deterministic)", () => {
    expect(getReviewsForEmployee("emp-001")[0]).toEqual(getReviewsForEmployee("emp-001")[0]);
    expect(MOCK_REVIEWS.length).toBeGreaterThan(100);
  });

  it("returns an employee's reviews oldest first", () => {
    for (const employee of MOCK_EMPLOYEES) {
      const months = monthsFor(employee.id);
      expect(months).toEqual([...months].sort(compareMonths));
    }
  });
});

describe("history patterns", () => {
  const withReviews = MOCK_EMPLOYEES.filter((e) => monthsFor(e.id).length > 0);

  it("has at least 2 employees with no reviews", () => {
    const none = MOCK_EMPLOYEES.filter((e) => monthsFor(e.id).length === 0);
    expect(none.map((e) => e.id)).toEqual(["emp-013", "emp-014"]);
    expect(getReviewsForEmployee("emp-013")).toEqual([]);
  });

  it("has 6 employees with a full 12-month history", () => {
    const full = withReviews.filter(
      (e) => monthsFor(e.id).length === 12 && missingMonths(e.id).length === 0,
    );
    expect(full.map((e) => e.id)).toEqual([
      "emp-001",
      "emp-002",
      "emp-003",
      "emp-004",
      "emp-005",
      "emp-006",
    ]);
    for (const employee of full) {
      expect(monthsFor(employee.id)).toEqual(MOCK_REVIEW_PERIOD);
    }
  });

  it("has at least 3 employees with gaps in the middle", () => {
    const gapped = withReviews.filter((e) => missingMonths(e.id).length > 0);
    expect(gapped.length).toBeGreaterThanOrEqual(3);
  });

  it("has partial histories starting at the join month", () => {
    const partial = ["emp-007", "emp-008", "emp-009", "emp-010", "emp-011", "emp-012"];
    for (const id of partial) {
      const employee = getEmployeeById(id)!;
      const months = monthsFor(id);
      expect(months[0]).toBe(employee.startMonth);
      expect(months[months.length - 1]).toBe(MOCK_REFERENCE_MONTH);
      expect(missingMonths(id)).toEqual([]);
    }
  });

  it("has an employee whose latest review is still pending (not a gap)", () => {
    const months = monthsFor("emp-019");
    expect(months).not.toContain(MOCK_REFERENCE_MONTH);
    expect(months[months.length - 1]).toBe("2026-11");
    expect(missingMonths("emp-019")).toEqual([]);
  });

  it("covers rising, falling and volatile score trajectories", () => {
    const averages = (id: string) =>
      getReviewsForEmployee(id).map(
        (r) => (r.scores.outputQuality + r.scores.attendance + r.scores.teamwork) / 3,
      );
    const first = (v: number[]) => v.slice(0, 3).reduce((a, b) => a + b) / 3;
    const last = (v: number[]) => v.slice(-3).reduce((a, b) => a + b) / 3;

    expect(last(averages("emp-001"))).toBeGreaterThan(first(averages("emp-001")) + 1);
    expect(last(averages("emp-002"))).toBeLessThan(first(averages("emp-002")) - 1);

    const volatile = averages("emp-004");
    const swings = volatile.slice(1).map((v, i) => Math.abs(v - volatile[i]));
    expect(Math.max(...swings)).toBeGreaterThanOrEqual(1.5);
  });
});

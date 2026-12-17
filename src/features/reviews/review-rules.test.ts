import { describe, expect, it } from "vitest";

import { MOCK_EMPLOYEES, getEmployeeById } from "@/test/fixtures/employees";
import { MOCK_REVIEW_WINDOW, getReviewsForEmployee } from "@/test/fixtures/reviews";
import type { MonthKey, Review } from "@/types/performance";

import {
  getReviewWindow,
  getReviewableMonths,
  sortReviewsNewestFirst,
  validateReviewMonth,
} from "./review-rules";

// The review period is data from the database, so every call passes it. The
// fixtures' January to December 2026 window stands in for what the app reads.
const WINDOW = MOCK_REVIEW_WINDOW;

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
    expect(getReviewWindow(employee("emp-001"), WINDOW)).toEqual({ start: "2026-01", end: "2026-12" });
    expect(getReviewWindow(employee("emp-016"), WINDOW)).toEqual({ start: "2026-01", end: "2026-12" });
  });

  it("starts at the employee's start month when it is later than the period start", () => {
    expect(getReviewWindow(employee("emp-007"), WINDOW)).toEqual({ start: "2026-04", end: "2026-12" });
    expect(getReviewWindow(employee("emp-013"), WINDOW)).toEqual({ start: "2026-12", end: "2026-12" });
  });

  it("lists reviewable months oldest first", () => {
    const months = getReviewableMonths(employee("emp-001"), WINDOW);
    expect(months).toHaveLength(12);
    expect(months[0]).toBe("2026-01");
    expect(months[11]).toBe("2026-12");
    expect(getReviewableMonths(employee("emp-013"), WINDOW)).toEqual(["2026-12"]);
    expect(getReviewableMonths(employee("emp-020"), WINDOW)).toHaveLength(6);
  });

  it("is empty when the employee starts after the reference month", () => {
    expect(getReviewableMonths({ startMonth: "2027-01" }, WINDOW)).toEqual([]);
  });

  it("follows whatever period it is given, not a built-in one", () => {
    const config = { periodStart: "2025-01", referenceMonth: "2025-03" } as const;
    expect(getReviewableMonths({ startMonth: "2024-06" }, config)).toEqual([
      "2025-01",
      "2025-02",
      "2025-03",
    ]);
    expect(getReviewableMonths({ startMonth: "2025-02" }, config)).toEqual(["2025-02", "2025-03"]);
  });

  it("covers every month that has a synthetic review", () => {
    for (const emp of MOCK_EMPLOYEES) {
      const months = new Set<MonthKey>(getReviewableMonths(emp, WINDOW));
      for (const item of getReviewsForEmployee(emp.id)) {
        expect(months.has(item.month), `${emp.id} ${item.month}`).toBe(true);
      }
    }
  });
});

describe("validateReviewMonth", () => {
  const emp = employee("emp-007"); // window 2026-04 to 2026-12

  it("accepts the first and last month of the window", () => {
    expect(validateReviewMonth("2026-04", emp, WINDOW)).toEqual({ ok: true, month: "2026-04" });
    expect(validateReviewMonth("2026-12", emp, WINDOW)).toEqual({ ok: true, month: "2026-12" });
  });

  it.each(["2026-13", "2026-00", "26-01", "", "2026-1", "2026-01-01", "abc", " 2026-05", "2026/05"])(
    "rejects the malformed value %j",
    (value) => {
      expect(validateReviewMonth(value, emp, WINDOW)).toEqual({ ok: false, reason: "invalid-format" });
    },
  );

  it("rejects a month before the employee's window", () => {
    expect(validateReviewMonth("2026-03", emp, WINDOW)).toEqual({ ok: false, reason: "before-window" });
    expect(validateReviewMonth("2025-12", employee("emp-001"), WINDOW)).toEqual({
      ok: false,
      reason: "before-window",
    });
  });

  it("rejects a month after the reference month", () => {
    expect(validateReviewMonth("2027-01", emp, WINDOW)).toEqual({ ok: false, reason: "after-window" });
  });

  it("uses the window it is given", () => {
    const config = { periodStart: "2025-01", referenceMonth: "2025-03" } as const;
    const earlier = { startMonth: "2024-06" } as const;
    expect(validateReviewMonth("2025-02", earlier, config)).toEqual({ ok: true, month: "2025-02" });
    expect(validateReviewMonth("2026-04", earlier, config)).toEqual({ ok: false, reason: "after-window" });
    // emp-007 started after this window ended, so nothing is reviewable.
    expect(validateReviewMonth("2025-02", emp, config)).toEqual({ ok: false, reason: "before-window" });
  });
});

describe("the window is required (no built-in 2026 default)", () => {
  it("is a compile-time error to leave it out", () => {
    // @ts-expect-error The window is a required argument: there is no default period.
    const call = () => getReviewableMonths(employee("emp-001"));
    // At run time an undefined window fails loudly instead of silently using a year.
    expect(call).toThrow();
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

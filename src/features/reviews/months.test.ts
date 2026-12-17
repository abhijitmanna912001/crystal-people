import { describe, expect, it } from "vitest";

import {
  compareMonths,
  formatMonth,
  formatMonthShort,
  isMonthKey,
  monthRange,
  monthsBetween,
  nextMonth,
  parseMonthKey,
  previousMonth,
  sortMonths,
  toMonthKey,
} from "@/features/reviews/months";

describe("isMonthKey / parseMonthKey", () => {
  it.each(["2025-06", "2025-01", "2025-12", "0001-01"])("accepts %s", (value) => {
    expect(isMonthKey(value)).toBe(true);
    expect(parseMonthKey(value)).not.toBeNull();
  });

  it.each([
    "2025-13",
    "2025-00",
    "2025-6",
    "25-06",
    "2025-06-01",
    " 2025-06",
    "2025/06",
    "June 2025",
    "",
    "garbage",
  ])("rejects %j", (value) => {
    expect(isMonthKey(value)).toBe(false);
    expect(parseMonthKey(value)).toBeNull();
  });

  it("splits a key into numbers", () => {
    expect(parseMonthKey("2025-06")).toEqual({ year: 2025, month: 6 });
  });
});

describe("toMonthKey", () => {
  it("pads the month and year", () => {
    expect(toMonthKey(2025, 6)).toBe("2025-06");
    expect(toMonthKey(7, 12)).toBe("0007-12");
  });

  it.each([
    [2025, 0],
    [2025, 13],
    [2025, 1.5],
    [-1, 5],
    [10000, 5],
  ])("throws for year %d month %d", (year, month) => {
    expect(() => toMonthKey(year, month)).toThrow(RangeError);
  });
});

describe("formatMonth", () => {
  it("formats the long form", () => {
    expect(formatMonth("2025-06")).toBe("June 2025");
    expect(formatMonth("2024-12")).toBe("December 2024");
    expect(formatMonth("2025-01")).toBe("January 2025");
  });

  it("formats the short form", () => {
    expect(formatMonthShort("2025-06")).toBe("Jun 2025");
  });

  it("throws for an invalid key", () => {
    expect(() => formatMonth("2025-13" as never)).toThrow(RangeError);
  });
});

describe("previousMonth / nextMonth", () => {
  it("moves within a year", () => {
    expect(previousMonth("2025-06")).toBe("2025-05");
    expect(nextMonth("2025-06")).toBe("2025-07");
  });

  it("crosses year boundaries", () => {
    expect(previousMonth("2025-01")).toBe("2024-12");
    expect(nextMonth("2024-12")).toBe("2025-01");
  });

  it("is reversible", () => {
    expect(nextMonth(previousMonth("2025-03"))).toBe("2025-03");
  });
});

describe("compareMonths / sortMonths", () => {
  it("orders by time, not by text length", () => {
    expect(compareMonths("2024-12", "2025-01")).toBeLessThan(0);
    expect(compareMonths("2025-01", "2024-12")).toBeGreaterThan(0);
    expect(compareMonths("2025-06", "2025-06")).toBe(0);
  });

  it("sorts oldest first without changing the input", () => {
    const input = ["2025-03", "2024-11", "2025-01", "2024-12"] as const;
    expect(sortMonths(input)).toEqual(["2024-11", "2024-12", "2025-01", "2025-03"]);
    expect(input).toEqual(["2025-03", "2024-11", "2025-01", "2024-12"]);
  });
});

describe("monthsBetween", () => {
  it("counts signed months", () => {
    expect(monthsBetween("2025-01", "2025-06")).toBe(5);
    expect(monthsBetween("2025-06", "2025-01")).toBe(-5);
    expect(monthsBetween("2024-11", "2025-02")).toBe(3);
    expect(monthsBetween("2025-06", "2025-06")).toBe(0);
  });
});

describe("monthRange", () => {
  it("includes both ends", () => {
    expect(monthRange("2025-01", "2025-03")).toEqual(["2025-01", "2025-02", "2025-03"]);
  });

  it("crosses a year boundary", () => {
    expect(monthRange("2024-11", "2025-02")).toEqual([
      "2024-11",
      "2024-12",
      "2025-01",
      "2025-02",
    ]);
  });

  it("returns one month when start equals end", () => {
    expect(monthRange("2025-06", "2025-06")).toEqual(["2025-06"]);
  });

  it("returns an empty list when start is after end", () => {
    expect(monthRange("2025-06", "2025-01")).toEqual([]);
  });
});

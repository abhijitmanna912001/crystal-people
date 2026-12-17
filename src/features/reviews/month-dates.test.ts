import { describe, expect, it } from "vitest";

import { dateToMonthKey, monthKeyToDate } from "./month-dates";

describe("monthKeyToDate", () => {
  it("adds the first day of the month", () => {
    expect(monthKeyToDate("2026-03")).toBe("2026-03-01");
    expect(monthKeyToDate("2026-12")).toBe("2026-12-01");
  });

  it.each(["", "2026", "2026-3", "2026-13", "2026-00", "2026-03-01", "bad", " 2026-03"])(
    "rejects %j",
    (value) => {
      expect(() => monthKeyToDate(value)).toThrow(RangeError);
    },
  );
});

describe("dateToMonthKey", () => {
  it("drops the first day of the month", () => {
    expect(dateToMonthKey("2026-03-01")).toBe("2026-03");
    expect(dateToMonthKey("2024-12-01")).toBe("2024-12");
  });

  it.each([
    "",
    "2026-03",
    "2026-03-15",
    "2026-13-01",
    "2026-00-01",
    "2026-3-01",
    "2026-03-01T00:00:00Z",
    "2026-03-01 ",
  ])("rejects %j", (value) => {
    expect(() => dateToMonthKey(value)).toThrow(RangeError);
  });

  it("round-trips with monthKeyToDate", () => {
    for (const month of ["2024-02", "2026-01", "2026-12"] as const) {
      expect(dateToMonthKey(monthKeyToDate(month))).toBe(month);
    }
  });
});

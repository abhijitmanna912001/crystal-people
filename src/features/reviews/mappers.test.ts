import { describe, expect, it } from "vitest";

import {
  toReview,
  toReviewInsert,
  toReviewSummary,
  toReviewUpdate,
  toReviewWindowConfig,
  type ReviewRow,
} from "./mappers";

const EMPLOYEE_ID = "00000000-0000-4000-8000-000000000001";

const ROW: ReviewRow = {
  id: "00000000-0000-4000-8000-0000000000f1",
  employee_id: EMPLOYEE_ID,
  review_month: "2026-03-01",
  output_quality: 3,
  attendance: 4,
  teamwork: 5,
  feedback: "Sample feedback for the month.",
};

const CONTENT = {
  scores: { outputQuality: 2, attendance: 5, teamwork: 1 },
  feedback: "Covered this month's priorities.",
} as const;

describe("toReview", () => {
  it("maps a row to the Review type", () => {
    expect(toReview(ROW)).toEqual({
      id: "00000000-0000-4000-8000-0000000000f1",
      employeeId: EMPLOYEE_ID,
      month: "2026-03",
      scores: { outputQuality: 3, attendance: 4, teamwork: 5 },
      feedback: "Sample feedback for the month.",
    });
  });

  it.each([0, 6, 2.5, -1, Number.NaN])("throws for a score of %s", (bad) => {
    expect(() => toReview({ ...ROW, attendance: bad })).toThrow(RangeError);
  });

  it("throws for a review month that is not first-of-month", () => {
    expect(() => toReview({ ...ROW, review_month: "2026-03-09" })).toThrow(RangeError);
  });
});

describe("toReviewSummary (dashboard rows, read without feedback)", () => {
  const { feedback: _unused, ...summaryRow } = ROW;
  void _unused;

  it("maps the row and sets empty feedback, because none was read", () => {
    expect(toReviewSummary(summaryRow)).toEqual({
      id: ROW.id,
      employeeId: EMPLOYEE_ID,
      month: "2026-03",
      scores: { outputQuality: 3, attendance: 4, teamwork: 5 },
      feedback: "",
    });
  });

  it("still rejects a corrupt score", () => {
    expect(() => toReviewSummary({ ...summaryRow, teamwork: 9 })).toThrow(RangeError);
  });
});

describe("toReviewInsert", () => {
  const insert = toReviewInsert({ employeeId: EMPLOYEE_ID, month: "2026-03", content: CONTENT });

  it("builds the columns for a new review", () => {
    expect(insert).toEqual({
      employee_id: EMPLOYEE_ID,
      review_month: "2026-03-01",
      output_quality: 2,
      attendance: 5,
      teamwork: 1,
      feedback: "Covered this month's priorities.",
    });
  });

  it("never includes reviewer_id or database-owned columns", () => {
    for (const column of ["reviewer_id", "id", "created_at", "updated_at"]) {
      expect(insert).not.toHaveProperty(column);
    }
  });

  it("rejects a month that is not a month key", () => {
    expect(() =>
      toReviewInsert({ employeeId: EMPLOYEE_ID, month: "2026-13", content: CONTENT }),
    ).toThrow(RangeError);
  });
});

describe("toReviewUpdate", () => {
  it("contains only the scores and the feedback", () => {
    expect(toReviewUpdate(CONTENT)).toEqual({
      output_quality: 2,
      attendance: 5,
      teamwork: 1,
      feedback: "Covered this month's priorities.",
    });
  });
});

describe("toReviewWindowConfig", () => {
  it("maps the settings row to the review window config", () => {
    expect(
      toReviewWindowConfig({ period_start: "2026-01-01", reference_month: "2026-12-01" }),
    ).toEqual({ periodStart: "2026-01", referenceMonth: "2026-12" });
  });

  it("throws for dates that are not first of month", () => {
    expect(() =>
      toReviewWindowConfig({ period_start: "2026-01-02", reference_month: "2026-12-01" }),
    ).toThrow(RangeError);
  });
});

describe("round trip", () => {
  it("a review survives insert columns and back", () => {
    const columns = toReviewInsert({ employeeId: EMPLOYEE_ID, month: "2026-07", content: CONTENT });
    const review = toReview({ id: ROW.id, ...columns });
    expect(review).toMatchObject({
      employeeId: EMPLOYEE_ID,
      month: "2026-07",
      scores: CONTENT.scores,
      feedback: CONTENT.feedback,
    });
  });
});

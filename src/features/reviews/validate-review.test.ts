import { describe, expect, it } from "vitest";

import {
  FEEDBACK_MAX_LENGTH,
  FEEDBACK_REQUIRED,
  FEEDBACK_TOO_LONG,
  firstInvalidField,
  parseScore,
  scoreInvalidMessage,
  validateFeedback,
  validateReview,
  validateScore,
  type ReviewFormValues,
} from "./validate-review";

const VALID: ReviewFormValues = {
  outputQuality: "4",
  attendance: "3",
  teamwork: "5",
  feedback: "Solid month.",
};

describe("parseScore", () => {
  it.each(["1", "2", "3", "4", "5"])("accepts %j", (value) => {
    expect(parseScore(value)).toBe(Number(value));
  });

  it.each(["0", "6", "2.5", "", "abc", " 3", "3 ", "-1", "01", "1e0", "NaN", "٣"])(
    "rejects %j",
    (value) => {
      expect(parseScore(value)).toBeNull();
    },
  );
});

describe("validateScore", () => {
  it("returns the criterion-specific message for an invalid value", () => {
    expect(validateScore("outputQuality", "")).toBe("Choose a score from 1 to 5 for Output Quality.");
    expect(validateScore("attendance", "6")).toBe("Choose a score from 1 to 5 for Attendance.");
    expect(validateScore("teamwork", "2.5")).toBe("Choose a score from 1 to 5 for Teamwork.");
    expect(scoreInvalidMessage("teamwork")).toBe("Choose a score from 1 to 5 for Teamwork.");
  });

  it("returns nothing for a valid value", () => {
    expect(validateScore("teamwork", "5")).toBeUndefined();
  });
});

describe("validateFeedback", () => {
  it("has the documented messages and limit", () => {
    expect(FEEDBACK_MAX_LENGTH).toBe(1000);
    expect(FEEDBACK_REQUIRED).toBe("Enter feedback for this review.");
    expect(FEEDBACK_TOO_LONG).toBe("Feedback must be 1,000 characters or fewer.");
  });

  it.each(["", "   ", "\n\t  \n"])("requires non-empty feedback (%j)", (value) => {
    expect(validateFeedback(value)).toBe(FEEDBACK_REQUIRED);
  });

  it("accepts exactly 1,000 characters and rejects 1,001", () => {
    expect(validateFeedback("a".repeat(1000))).toBeUndefined();
    expect(validateFeedback("a".repeat(1001))).toBe(FEEDBACK_TOO_LONG);
  });

  it("measures length after trimming", () => {
    expect(validateFeedback(`  ${"a".repeat(1000)}  `)).toBeUndefined();
    expect(validateFeedback(`  ${"a".repeat(1001)}  `)).toBe(FEEDBACK_TOO_LONG);
  });

  it("accepts a single character", () => {
    expect(validateFeedback("x")).toBeUndefined();
  });
});

describe("validateReview", () => {
  it("returns typed scores and trimmed feedback for valid input", () => {
    expect(validateReview({ ...VALID, feedback: "  Solid month.  \n" })).toEqual({
      ok: true,
      value: {
        scores: { outputQuality: 4, attendance: 3, teamwork: 5 },
        feedback: "Solid month.",
      },
    });
  });

  it("reports every problem at once, only for the fields that have one", () => {
    const result = validateReview({ outputQuality: "", attendance: "3", teamwork: "9", feedback: "  " });

    expect(result).toEqual({
      ok: false,
      errors: {
        outputQuality: "Choose a score from 1 to 5 for Output Quality.",
        teamwork: "Choose a score from 1 to 5 for Teamwork.",
        feedback: FEEDBACK_REQUIRED,
      },
    });
  });

  it("rejects a fractional or out-of-range score", () => {
    for (const bad of ["0", "6", "2.5", "abc", ""]) {
      expect(validateReview({ ...VALID, attendance: bad }).ok, bad).toBe(false);
    }
  });

  it("rejects over-long feedback", () => {
    expect(validateReview({ ...VALID, feedback: "a".repeat(1001) })).toEqual({
      ok: false,
      errors: { feedback: FEEDBACK_TOO_LONG },
    });
    expect(validateReview({ ...VALID, feedback: "a".repeat(1000) }).ok).toBe(true);
  });
});

describe("firstInvalidField", () => {
  it("returns the first field in display order", () => {
    expect(firstInvalidField({ feedback: "x", teamwork: "x" })).toBe("teamwork");
    expect(firstInvalidField({ feedback: "x", outputQuality: "x" })).toBe("outputQuality");
    expect(firstInvalidField({ feedback: "x" })).toBe("feedback");
  });

  it("returns undefined when there are no errors", () => {
    expect(firstInvalidField({})).toBeUndefined();
  });
});

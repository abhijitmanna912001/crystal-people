// @vitest-environment node
import { describe, expect, it } from "vitest";

import { parseReviewSnapshot } from "./source-snapshot.ts";
import { rawSnapshot, REVIEWS, SNAPSHOT_HASH } from "./testing/fixtures.ts";

function problem(raw: unknown): string | null {
  const result = parseReviewSnapshot(raw);
  return result.ok ? null : result.error;
}

describe("parseReviewSnapshot", () => {
  it("accepts what get_review_snapshot returns", () => {
    const result = parseReviewSnapshot(rawSnapshot());
    expect(result.ok && result.value.hash).toBe(SNAPSHOT_HASH);
    expect(result.ok && result.value.reviews).toEqual(REVIEWS);
  });

  it("accepts exactly two reviews, the minimum", () => {
    expect(parseReviewSnapshot(rawSnapshot(REVIEWS.slice(0, 2))).ok).toBe(true);
  });

  it("accepts twelve reviews, the most the database returns", () => {
    const twelve = Array.from({ length: 12 }, (_, i) => ({
      ...REVIEWS[0],
      month: `2025-${String(i + 1).padStart(2, "0")}`,
    }));
    expect(parseReviewSnapshot(rawSnapshot(twelve)).ok).toBe(true);
  });

  describe("not enough history", () => {
    it("one review", () => {
      expect(problem(rawSnapshot(REVIEWS.slice(0, 1)))).toBe("insufficient_history");
    });

    it("no reviews and a null hash, as the database returns for an employee with none", () => {
      expect(problem({ hash: null, reviews: [] })).toBe("insufficient_history");
    });

    it("a null hash with reviews present", () => {
      expect(problem({ hash: null, reviews: REVIEWS })).toBe("insufficient_history");
    });
  });

  describe("malformed", () => {
    it.each([
      ["null", null],
      ["a string", "x"],
      ["an array", []],
      ["no reviews key", { hash: SNAPSHOT_HASH }],
      ["reviews not a list", { hash: SNAPSHOT_HASH, reviews: {} }],
      ["a hash that is a number", { hash: 5, reviews: REVIEWS }],
      ["a hash with the wrong prefix", { hash: `v2:${"a".repeat(64)}`, reviews: REVIEWS }],
      ["a hash that is too short", { hash: `v1:${"a".repeat(63)}`, reviews: REVIEWS }],
      ["an uppercase hash", { hash: `v1:${"A".repeat(64)}`, reviews: REVIEWS }],
    ])("%s", (_name, raw) => {
      expect(problem(raw)).toBe("invalid_snapshot");
    });

    it("more than twelve reviews", () => {
      const many = Array.from({ length: 13 }, (_, i) => ({ ...REVIEWS[0], month: `2025-${String(i + 1).padStart(2, "0")}` }));
      expect(problem(rawSnapshot(many))).toBe("invalid_snapshot");
    });

    it.each([
      ["a month in the wrong format", { month: "2026-1" }],
      ["a month that does not exist", { month: "2026-13" }],
      ["a score of 0", { output_quality: 0 }],
      ["a score of 6", { attendance: 6 }],
      ["a fractional score", { teamwork: 3.5 }],
      ["a score that is text", { teamwork: "3" }],
      ["empty feedback", { feedback: "" }],
      ["feedback that is not text", { feedback: 7 }],
      ["feedback that is far too long", { feedback: "x".repeat(2001) }],
    ])("a review with %s", (_name, change) => {
      const raw = rawSnapshot();
      raw.reviews[0] = { ...(raw.reviews[0] as object), ...change };
      expect(problem(raw)).toBe("invalid_snapshot");
    });

    it("rejects an extra key on a review, so a name or email can never ride along", () => {
      const raw = rawSnapshot();
      raw.reviews[0] = { ...(raw.reviews[0] as object), employee_name: "Someone" };
      expect(problem(raw)).toBe("invalid_snapshot");
      const email = rawSnapshot();
      email.reviews[1] = { ...(email.reviews[1] as object), email: "someone@example.invalid" };
      expect(problem(email)).toBe("invalid_snapshot");
    });

    it("rejects a review with a missing key", () => {
      const raw = rawSnapshot();
      const { feedback: _feedback, ...rest } = raw.reviews[0] as Record<string, unknown>;
      void _feedback;
      raw.reviews[0] = rest;
      expect(problem(raw)).toBe("invalid_snapshot");
    });

    it("rejects a review that is not an object", () => {
      const raw = rawSnapshot();
      raw.reviews[0] = "2026-01";
      expect(problem(raw)).toBe("invalid_snapshot");
    });

    it("rejects months out of order or repeated (the hash assumes oldest first, one per month)", () => {
      const reversed = rawSnapshot([...REVIEWS].reverse());
      expect(problem(reversed)).toBe("invalid_snapshot");
      const repeated = rawSnapshot([REVIEWS[0], REVIEWS[0]]);
      expect(problem(repeated)).toBe("invalid_snapshot");
    });
  });
});

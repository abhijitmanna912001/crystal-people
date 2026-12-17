import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { Review } from "@/types/performance";

import { ReviewSessionProvider, useReviewSession } from "./review-session";

function wrapper({ children }: { children: ReactNode }) {
  return <ReviewSessionProvider>{children}</ReviewSessionProvider>;
}

function setup() {
  return renderHook(() => useReviewSession(), { wrapper });
}

function review(overrides: Partial<Review> = {}): Review {
  return {
    id: "rev-emp-013-2026-12",
    employeeId: "emp-013",
    month: "2026-12",
    scores: { outputQuality: 3, attendance: 4, teamwork: 5 },
    feedback: "First review.",
    ...overrides,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("ReviewSessionProvider", () => {
  it("starts empty, so the first render matches the server", () => {
    const { result } = setup();

    expect(result.current.overlayReviews).toEqual([]);
    expect(result.current.changeCount).toBe(0);
    expect(result.current.lastSaved).toBeNull();
  });

  it("adds a saved review and records what was saved", () => {
    const { result } = setup();

    act(() => result.current.saveReview(review(), "created"));

    expect(result.current.overlayReviews).toEqual([review()]);
    expect(result.current.changeCount).toBe(1);
    expect(result.current.lastSaved).toEqual({
      employeeId: "emp-013",
      month: "2026-12",
      mode: "created",
    });
  });

  it("replaces the session's review for the same employee and month instead of adding a second", () => {
    const { result } = setup();

    act(() => result.current.saveReview(review(), "created"));
    act(() =>
      result.current.saveReview(review({ feedback: "Edited.", scores: { outputQuality: 1, attendance: 1, teamwork: 1 } }), "edited"),
    );

    expect(result.current.changeCount).toBe(1);
    expect(result.current.overlayReviews[0]).toMatchObject({
      id: "rev-emp-013-2026-12",
      feedback: "Edited.",
    });
    expect(result.current.lastSaved?.mode).toBe("edited");
  });

  it("keeps separate months and separate employees apart", () => {
    const { result } = setup();

    act(() => result.current.saveReview(review(), "created"));
    act(() => result.current.saveReview(review({ id: "rev-emp-013-2026-11", month: "2026-11" }), "created"));
    act(() => result.current.saveReview(review({ id: "rev-emp-014-2026-12", employeeId: "emp-014" }), "created"));

    expect(result.current.changeCount).toBe(3);
  });

  it("clears only the saved notice with clearLastSaved", () => {
    const { result } = setup();
    act(() => result.current.saveReview(review(), "created"));

    act(() => result.current.clearLastSaved());

    expect(result.current.lastSaved).toBeNull();
    expect(result.current.changeCount).toBe(1);
  });

  it("drops every change and the saved notice on reset", () => {
    const { result } = setup();
    act(() => result.current.saveReview(review(), "created"));
    act(() => result.current.saveReview(review({ id: "rev-emp-014-2026-12", employeeId: "emp-014" }), "created"));

    act(() => result.current.resetDemoChanges());

    expect(result.current.overlayReviews).toEqual([]);
    expect(result.current.changeCount).toBe(0);
    expect(result.current.lastSaved).toBeNull();
  });

  it("keeps the same review list between renders when nothing changed", () => {
    const { result, rerender } = setup();
    act(() => result.current.saveReview(review(), "created"));
    const before = result.current.overlayReviews;

    rerender();

    expect(result.current.overlayReviews).toBe(before);
  });
});

describe("useReviewSession", () => {
  it("throws outside the provider", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(() => renderHook(() => useReviewSession())).toThrow(/ReviewSessionProvider/);
  });
});

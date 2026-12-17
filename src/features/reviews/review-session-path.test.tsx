import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const route = vi.hoisted(() => ({ path: "/manager/employees/emp-013/review/2026-12" }));
vi.mock("next/navigation", () => ({ usePathname: () => route.path }));

import type { Review } from "@/types/performance";

import { ReviewSessionProvider, useReviewSession } from "./review-session";

function wrapper({ children }: { children: ReactNode }) {
  return <ReviewSessionProvider>{children}</ReviewSessionProvider>;
}

const review: Review = {
  id: "rev-emp-013-2026-12",
  employeeId: "emp-013",
  month: "2026-12",
  scores: { outputQuality: 3, attendance: 4, teamwork: 5 },
  feedback: "First review.",
};

function setup() {
  return renderHook(() => useReviewSession(), { wrapper });
}

function goTo(path: string, rerender: () => void) {
  route.path = path;
  rerender();
}

beforeEach(() => {
  route.path = "/manager/employees/emp-013/review/2026-12";
});

// The saved message is for the employee page that follows a save. Next.js keeps
// pages mounted but hidden, so the provider (which is never hidden) clears it
// when the path moves anywhere else.
describe("ReviewSessionProvider and the saved message", () => {
  it("keeps the message while the form hands over to the employee page", () => {
    const { result, rerender } = setup();
    act(() => result.current.saveReview(review, "created"));
    expect(result.current.lastSaved).not.toBeNull();

    goTo("/manager/employees/emp-013", rerender);

    expect(result.current.lastSaved).toEqual({ employeeId: "emp-013", month: "2026-12", mode: "created" });
  });

  it("clears the message when the manager leaves the employee page, but keeps the changes", () => {
    const { result, rerender } = setup();
    act(() => result.current.saveReview(review, "created"));
    goTo("/manager/employees/emp-013", rerender);

    goTo("/manager", rerender);

    expect(result.current.lastSaved).toBeNull();
    expect(result.current.changeCount).toBe(1);
  });

  it("does not bring the message back when the page is visited again", () => {
    const { result, rerender } = setup();
    act(() => result.current.saveReview(review, "created"));
    goTo("/manager/employees/emp-013", rerender);
    goTo("/manager", rerender);

    goTo("/manager/employees/emp-013", rerender);

    expect(result.current.lastSaved).toBeNull();
  });

  it("clears the message when the manager opens the form again or another employee", () => {
    const first = setup();
    act(() => first.result.current.saveReview(review, "created"));
    goTo("/manager/employees/emp-013", first.rerender);
    goTo("/manager/employees/emp-013/review/2026-12", first.rerender);
    expect(first.result.current.lastSaved).toBeNull();

    route.path = "/manager/employees/emp-013/review/2026-12";
    const second = setup();
    act(() => second.result.current.saveReview(review, "created"));
    goTo("/manager/employees/emp-014", second.rerender);
    expect(second.result.current.lastSaved).toBeNull();
  });

  it("does not touch the message when the path has not changed", () => {
    const { result, rerender } = setup();
    act(() => result.current.saveReview(review, "created"));

    rerender();
    rerender();

    expect(result.current.lastSaved).not.toBeNull();
  });
});

// The demo notices promise that changes last "until you reload or leave the
// manager area". Next.js may keep the manager layout mounted but hidden after
// you leave, so the provider enforces the promise by watching the path.
describe("ReviewSessionProvider and leaving the manager area", () => {
  it.each(["/employee", "/login", "/"])("discards every change when the path becomes %s", (outside) => {
    const { result, rerender } = setup();
    act(() => result.current.saveReview(review, "created"));
    goTo("/manager", rerender);
    expect(result.current.changeCount).toBe(1);

    goTo(outside, rerender);

    expect(result.current.changeCount).toBe(0);
    expect(result.current.overlayReviews).toEqual([]);
    expect(result.current.lastSaved).toBeNull();
  });

  it("does not bring the changes back when the manager returns", () => {
    const { result, rerender } = setup();
    act(() => result.current.saveReview(review, "created"));
    goTo("/employee", rerender);

    goTo("/manager", rerender);

    expect(result.current.changeCount).toBe(0);
  });

  it("keeps the changes while the manager moves between manager pages", () => {
    const { result, rerender } = setup();
    act(() => result.current.saveReview(review, "created"));

    for (const path of ["/manager/employees/emp-013", "/manager", "/manager/employees/emp-001", "/manager/employees/emp-001/review/2026-12"]) {
      goTo(path, rerender);
    }

    expect(result.current.changeCount).toBe(1);
  });

  it("does not mistake a path that merely starts with /manager for the manager area", () => {
    const { result, rerender } = setup();
    act(() => result.current.saveReview(review, "created"));

    goTo("/managers", rerender);

    expect(result.current.changeCount).toBe(0);
  });
});


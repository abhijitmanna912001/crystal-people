// @vitest-environment node
//
// The employee dashboard body is an async Server Component, so it is called
// directly and the element it returns is inspected. (The real wiring is covered
// by the Playwright specs against the local stack.)
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getMyEmployee: vi.fn(),
  getMyReviews: vi.fn(),
  getReviewWindow: vi.fn(),
}));

vi.mock("@/features/employees/queries", () => ({ getMyEmployee: mocks.getMyEmployee }));
vi.mock("@/features/reviews/queries", () => ({
  getMyReviews: mocks.getMyReviews,
  getReviewWindow: mocks.getReviewWindow,
}));

import { CriterionPerformance } from "@/features/reviews/criterion-performance";
import { MyPerformance } from "@/features/reviews/my-performance-section";
import { PerformanceOverview } from "@/features/reviews/performance-overview";
import { ReviewTimeline } from "@/features/reviews/review-timeline";
import { ScoreHistory } from "@/features/reviews/score-history";
import type { Review } from "@/types/performance";

const ID = "e0000000-0000-4000-8000-000000000017";
const WINDOW = { periodStart: "2026-01" as const, referenceMonth: "2026-12" as const };
const EMPLOYEE = {
  id: ID,
  name: "Quentin Dubois",
  email: "quentin.dubois@example.com",
  department: "Finance",
  jobTitle: "Analyst",
  startMonth: "2026-01" as const,
};
const review = (month: Review["month"], score: 3 | 4): Review => ({
  id: `r-${month}`,
  employeeId: ID,
  month,
  scores: { outputQuality: score, attendance: score, teamwork: score },
  feedback: `Feedback for ${month}`,
});

/** Every element of one component type anywhere in a returned tree. */
function findAll(node: ReactNode, type: unknown, found: ReactElement<Record<string, unknown>>[] = []) {
  if (Array.isArray(node)) node.forEach((child) => findAll(child, type, found));
  else if (isValidElement<Record<string, unknown>>(node)) {
    if (node.type === type) found.push(node);
    findAll(node.props.children as ReactNode, type, found);
  }
  return found;
}

beforeEach(() => {
  for (const mock of Object.values(mocks)) mock.mockReset();
  mocks.getMyEmployee.mockResolvedValue(EMPLOYEE);
  mocks.getReviewWindow.mockResolvedValue(WINDOW);
  mocks.getMyReviews.mockResolvedValue([review("2026-01", 3), review("2026-04", 4), review("2026-12", 4)]);
});

describe("MyPerformance", () => {
  it("renders the four parts from what the three queries returned", async () => {
    const tree = await MyPerformance();

    for (const part of [PerformanceOverview, ScoreHistory, CriterionPerformance, ReviewTimeline]) {
      expect(findAll(tree, part), part.name).toHaveLength(1);
    }
  });

  it("takes no id from anywhere: the queries are called without arguments", async () => {
    await MyPerformance();

    expect(mocks.getMyEmployee).toHaveBeenCalledWith();
    expect(mocks.getMyReviews).toHaveBeenCalledWith();
    expect(MyPerformance.length).toBe(0);
  });

  it("passes the employee's own view of the timeline: read-only, every month of the window", async () => {
    const tree = await MyPerformance();
    const [timeline] = findAll(tree, ReviewTimeline);

    expect(timeline.props.audience).toBe("employee");
    expect(timeline.props.employeeId).toBeUndefined();
    const entries = timeline.props.entries as Array<{ status: string }>;
    expect(entries).toHaveLength(12);
    expect(entries.filter((e) => e.status === "reviewed")).toHaveLength(3);
    expect(entries.filter((e) => e.status === "missing")).toHaveLength(9);
  });

  it("gives the chart every month, with no score for a month without a review", async () => {
    const tree = await MyPerformance();
    const [chart] = findAll(tree, ScoreHistory);
    const points = chart.props.points as Array<{ month: string; overall: number | null }>;

    expect(points).toHaveLength(12);
    expect(points.filter((p) => p.overall === null)).toHaveLength(9);
    expect(points.some((p) => p.overall === 0)).toBe(false);
  });

  it("counts the months in scope from the employee's own start month", async () => {
    mocks.getMyEmployee.mockResolvedValue({ ...EMPLOYEE, startMonth: "2026-04" });
    const tree = await MyPerformance();
    const [overview] = findAll(tree, PerformanceOverview);

    expect((overview.props.overview as { monthsInScope: number }).monthsInScope).toBe(9);
  });

  it("works for an employee with no reviews at all", async () => {
    mocks.getMyReviews.mockResolvedValue([]);
    const tree = await MyPerformance();
    const [overview] = findAll(tree, PerformanceOverview);

    expect(overview.props.overview).toMatchObject({ reviewCount: 0, overall: null });
    expect(findAll(tree, ReviewTimeline)).toHaveLength(1);
  });

  it("fails closed when a query redirects (a manager or a visitor): nothing is rendered", async () => {
    mocks.getMyReviews.mockRejectedValue(new Error("NEXT_REDIRECT:/manager"));
    await expect(MyPerformance()).rejects.toThrow("NEXT_REDIRECT:/manager");
  });

  it("fails rather than show a partly loaded dashboard", async () => {
    mocks.getReviewWindow.mockRejectedValue(new Error("Could not load the review period."));
    await expect(MyPerformance()).rejects.toThrow("Could not load the review period.");
  });
});

// @vitest-environment node
//
// The async Server Components that read the database for a page. They are plain
// async functions, so they are called directly and the element they return is
// inspected. (Rendering async components is not possible in a unit test; the
// real wiring is covered by the live check against the local stack.)
import type { ReactElement } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  listTeamMembers: vi.fn(),
  getEmployee: vi.fn(),
  listTeamReviews: vi.fn(),
  getReviewWindow: vi.fn(),
  getReviewsForEmployee: vi.fn(),
  getReview: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));
vi.mock("next/link", () => import("@/test/next-link-mock"));
vi.mock("@/features/employees/queries", () => ({
  listTeamMembers: mocks.listTeamMembers,
  getEmployee: mocks.getEmployee,
}));
vi.mock("@/features/reviews/queries", () => ({
  listTeamReviews: mocks.listTeamReviews,
  getReviewWindow: mocks.getReviewWindow,
  getReviewsForEmployee: mocks.getReviewsForEmployee,
  getReview: mocks.getReview,
}));

import { EmployeeDetailSection } from "@/features/employees/employee-detail-section";
import { EmployeeReviewsPanel } from "@/features/reviews/employee-reviews-panel";
import { ReviewForm } from "@/features/reviews/review-form";
import { ReviewFormSection } from "@/features/reviews/review-form-section";
import { ReviewPeriodBadge } from "@/features/reviews/review-period-badge";
import { TeamOverview } from "@/features/reviews/team-overview-section";
import { TeamOverviewClient } from "@/features/reviews/team-overview-client";
import type { Review } from "@/types/performance";

const ID = "e0000000-0000-4000-8000-000000000013";
const WINDOW = { periodStart: "2026-01" as const, referenceMonth: "2026-12" as const };
const EMPLOYEE = {
  id: ID,
  name: "Mateo Silva",
  email: "mateo.silva@example.com",
  department: "Design",
  jobTitle: "Visual Designer",
  startMonth: "2026-07" as const,
};
const REVIEW: Review = {
  id: "r1",
  employeeId: ID,
  month: "2026-12",
  scores: { outputQuality: 4, attendance: 3, teamwork: 5 },
  feedback: "Good month.",
};

/** Finds the first element of a given component type anywhere in a returned tree. */
function findElement(node: unknown, type: unknown): ReactElement<Record<string, unknown>> | null {
  if (!node || typeof node !== "object") return null;
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findElement(child, type);
      if (found) return found;
    }
    return null;
  }
  const element = node as ReactElement<{ children?: unknown }>;
  if (element.type === type) return element as ReactElement<Record<string, unknown>>;
  return findElement(element.props?.children, type);
}

beforeEach(() => {
  for (const mock of Object.values(mocks)) mock.mockReset();
  mocks.getEmployee.mockResolvedValue(EMPLOYEE);
  mocks.getReviewWindow.mockResolvedValue(WINDOW);
  mocks.getReviewsForEmployee.mockResolvedValue([REVIEW]);
  mocks.getReview.mockResolvedValue(REVIEW);
  mocks.listTeamMembers.mockResolvedValue([
    { id: ID, name: "Mateo Silva", jobTitle: "Visual Designer", department: "Design" },
    { id: "e0000000-0000-4000-8000-000000000001", name: "Amara Okafor", jobTitle: "Senior Engineer", department: "Engineering" },
  ]);
  mocks.listTeamReviews.mockResolvedValue([{ ...REVIEW, feedback: "" }]);
});

describe("TeamOverview (the dashboard body)", () => {
  it("reads the team, the reviews and the period, and hands them to the client component", async () => {
    const element = (await TeamOverview()) as ReactElement<Record<string, unknown>>;

    expect(element.type).toBe(TeamOverviewClient);
    expect(element.props.members).toHaveLength(2);
    expect(element.props.reviews).toEqual([{ ...REVIEW, feedback: "" }]);
    expect(element.props.period).toBe("2026-12");
  });

  it("builds the department filter from the data it read", async () => {
    const element = (await TeamOverview()) as ReactElement<Record<string, unknown>>;

    expect(element.props.departments).toEqual(["Design", "Engineering"]);
  });

  it("sends the browser no email, no start month and no feedback text", async () => {
    const element = (await TeamOverview()) as ReactElement<{ members: object[]; reviews: { feedback: string }[] }>;

    expect(JSON.stringify(element.props.members)).not.toMatch(/@|startMonth|email/);
    for (const review of element.props.reviews) expect(review.feedback).toBe("");
  });

  it("shows nothing and fails closed when a query redirects (not a manager, not signed in)", async () => {
    mocks.listTeamMembers.mockRejectedValue(new Error("NEXT_REDIRECT:/employee"));

    await expect(TeamOverview()).rejects.toThrow("NEXT_REDIRECT:/employee");
  });

  it("fails rather than show a partly loaded dashboard", async () => {
    mocks.listTeamReviews.mockRejectedValue(new Error("Could not load the reviews."));

    await expect(TeamOverview()).rejects.toThrow("Could not load the reviews.");
  });
});

describe("ReviewPeriodBadge", () => {
  it("shows the reference month from the database", async () => {
    const element = (await ReviewPeriodBadge()) as ReactElement<{ children: unknown[] }>;

    expect(element.props.children.join("")).toContain("December 2026");
  });

  it("follows the database when the period changes", async () => {
    mocks.getReviewWindow.mockResolvedValue({ periodStart: "2026-01", referenceMonth: "2026-06" });

    const element = (await ReviewPeriodBadge()) as ReactElement<{ children: unknown[] }>;

    expect(element.props.children.join("")).toContain("June 2026");
  });
});

describe("EmployeeDetailSection", () => {
  const params = (employeeId: string) => Promise.resolve({ employeeId });
  const query = (value: Record<string, string | string[] | undefined> = {}) => Promise.resolve(value);

  it("renders the profile and passes the panel only reviews, the period and the start month", async () => {
    const tree = await EmployeeDetailSection({ params: params(ID), searchParams: query() });
    const panel = findElement(tree, EmployeeReviewsPanel);

    expect(panel).not.toBeNull();
    expect(panel!.props).toMatchObject({
      employeeId: ID,
      startMonth: "2026-07",
      reviews: [REVIEW],
      window: WINDOW,
      saved: null,
    });
    // The profile (with the email) stays on the server.
    expect(JSON.stringify(panel!.props)).not.toContain("mateo.silva@example.com");
  });

  it("looks the employee up by the id in the URL, then reads their reviews by the id the database returned", async () => {
    await EmployeeDetailSection({ params: params(ID), searchParams: query() });

    expect(mocks.getEmployee).toHaveBeenCalledWith(ID);
    expect(mocks.getReviewsForEmployee).toHaveBeenCalledWith(ID);
  });

  it("is not-found, and reads no reviews, for an employee the caller can not see", async () => {
    mocks.getEmployee.mockResolvedValue(null);

    await expect(EmployeeDetailSection({ params: params(ID), searchParams: query() })).rejects.toThrow("NEXT_NOT_FOUND");

    expect(mocks.getReviewsForEmployee).not.toHaveBeenCalled();
  });

  it("is not-found for a malformed id (the query answers null)", async () => {
    mocks.getEmployee.mockResolvedValue(null);

    await expect(EmployeeDetailSection({ params: params("emp-013"), searchParams: query() })).rejects.toThrow("NEXT_NOT_FOUND");
  });

  it("passes a valid confirmation from the URL to the panel", async () => {
    const tree = await EmployeeDetailSection({
      params: params(ID),
      searchParams: query({ saved: "created", month: "2026-12" }),
    });

    expect(findElement(tree, EmployeeReviewsPanel)!.props.saved).toEqual({ mode: "created", month: "2026-12" });
  });

  it.each([
    { saved: "<script>", month: "2026-12" },
    { saved: "created", month: "nope" },
    { saved: "created" },
  ])("ignores a forged confirmation %j", async (forged) => {
    const tree = await EmployeeDetailSection({ params: params(ID), searchParams: query(forged) });

    expect(findElement(tree, EmployeeReviewsPanel)!.props.saved).toBeNull();
  });
});

describe("ReviewFormSection", () => {
  const params = (employeeId: string, month: string) => Promise.resolve({ employeeId, month });

  it("hands the form the ids, the name, the month and the review the server found", async () => {
    const tree = await ReviewFormSection({ params: params(ID, "2026-12") });
    const form = findElement(tree, ReviewForm);

    expect(form!.props).toEqual({
      employeeId: ID,
      employeeName: "Mateo Silva",
      month: "2026-12",
      baseReview: REVIEW,
    });
    expect(JSON.stringify(form!.props)).not.toContain("@");
  });

  it("passes null when there is no review yet (create mode)", async () => {
    mocks.getReview.mockResolvedValue(null);

    const tree = await ReviewFormSection({ params: params(ID, "2026-12") });

    expect(findElement(tree, ReviewForm)!.props.baseReview).toBeNull();
  });

  it("is not-found for an employee the caller can not see, and reads no review", async () => {
    mocks.getEmployee.mockResolvedValue(null);

    await expect(ReviewFormSection({ params: params(ID, "2026-12") })).rejects.toThrow("NEXT_NOT_FOUND");

    expect(mocks.getReview).not.toHaveBeenCalled();
  });

  it.each([
    ["a month that is not a month", "bad-month"],
    ["an impossible month", "2026-13"],
    ["a month after the review period", "2027-01"],
    ["a month before the review period", "2025-12"],
    ["a month before the employee started", "2026-06"],
  ])("is not-found for %s, and reads no review", async (_name, month) => {
    await expect(ReviewFormSection({ params: params(ID, month) })).rejects.toThrow("NEXT_NOT_FOUND");

    expect(mocks.getReview).not.toHaveBeenCalled();
  });

  it("uses the review period from the database", async () => {
    mocks.getReviewWindow.mockResolvedValue({ periodStart: "2026-01", referenceMonth: "2026-09" });

    await expect(ReviewFormSection({ params: params(ID, "2026-10") })).rejects.toThrow("NEXT_NOT_FOUND");
    await expect(ReviewFormSection({ params: params(ID, "2026-09") })).resolves.toBeDefined();
  });
});

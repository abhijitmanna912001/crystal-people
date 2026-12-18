// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requireRole: vi.fn(),
  requireEmployee: vi.fn(),
  createClient: vi.fn(),
  from: vi.fn(),
  select: vi.fn(),
  eq: vi.fn(),
  order: vi.fn(),
  limit: vi.fn(),
  maybeSingle: vi.fn(),
}));

vi.mock("@/lib/auth/session", () => ({
  requireRole: mocks.requireRole,
  requireEmployee: mocks.requireEmployee,
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: mocks.createClient }));

import { getMyReviews, getReview, getReviewWindow, getReviewsForEmployee, listTeamReviews } from "./queries";

const ID = "e0000000-0000-4000-8000-000000000013";
const FULL_ROW = {
  id: "d0000000-0000-4000-8000-000013202612",
  employee_id: ID,
  review_month: "2026-12-01",
  output_quality: 4,
  attendance: 3,
  teamwork: 5,
  feedback: "Good month.",
};

beforeEach(() => {
  for (const mock of Object.values(mocks)) mock.mockReset();
  mocks.requireRole.mockResolvedValue({ role: "manager" });
  mocks.requireEmployee.mockResolvedValue({ role: "manager" });
  const chain = { eq: mocks.eq, order: mocks.order, limit: mocks.limit, maybeSingle: mocks.maybeSingle };
  mocks.eq.mockReturnValue(chain);
  mocks.order.mockReturnValue(chain);
  mocks.limit.mockResolvedValue({ data: [], error: null });
  mocks.maybeSingle.mockResolvedValue({ data: null, error: null });
  mocks.select.mockReturnValue(chain);
  mocks.from.mockReturnValue({ select: mocks.select });
  mocks.createClient.mockResolvedValue({ from: mocks.from });
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("getReviewWindow", () => {
  it("requires a signed-in employee record and reads the single settings row", async () => {
    mocks.maybeSingle.mockResolvedValue({ data: { period_start: "2026-01-01", reference_month: "2026-12-01" }, error: null });

    await expect(getReviewWindow()).resolves.toEqual({ periodStart: "2026-01", referenceMonth: "2026-12" });

    expect(mocks.requireEmployee).toHaveBeenCalled();
    expect(mocks.from).toHaveBeenCalledWith("review_settings");
    expect(mocks.select).toHaveBeenCalledWith("period_start, reference_month");
  });

  it("reads nothing for someone who is not signed in", async () => {
    mocks.requireEmployee.mockRejectedValue(new Error("NEXT_REDIRECT:/login"));

    await expect(getReviewWindow()).rejects.toThrow("NEXT_REDIRECT:/login");

    expect(mocks.createClient).not.toHaveBeenCalled();
  });

  it("throws, instead of guessing a period, when the settings are missing", async () => {
    await expect(getReviewWindow()).rejects.toThrow("The review period is not configured.");
  });

  it("throws a generic error when the database fails", async () => {
    mocks.maybeSingle.mockResolvedValue({ data: null, error: { code: "XX000", message: "SECRET" } });

    await expect(getReviewWindow()).rejects.toThrow("Could not load the review period.");
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain("SECRET");
  });
});

describe("listTeamReviews (the dashboard)", () => {
  it("requires the manager role, and reads nothing for anyone else", async () => {
    mocks.requireRole.mockRejectedValue(new Error("NEXT_REDIRECT:/employee"));

    await expect(listTeamReviews()).rejects.toThrow("NEXT_REDIRECT:/employee");

    expect(mocks.requireRole).toHaveBeenCalledWith("manager");
    expect(mocks.createClient).not.toHaveBeenCalled();
  });

  it("does NOT read the feedback text", async () => {
    await listTeamReviews();

    const columns = mocks.select.mock.calls[0][0] as string;
    expect(columns).toBe("id, employee_id, review_month, output_quality, attendance, teamwork");
    expect(columns).not.toContain("feedback");
  });

  it("returns reviews with empty feedback, in a stable order", async () => {
    const { feedback: _omitted, ...summary } = FULL_ROW;
    void _omitted;
    mocks.limit.mockResolvedValue({ data: [summary], error: null });

    const reviews = await listTeamReviews();

    expect(reviews).toEqual([
      {
        id: FULL_ROW.id,
        employeeId: ID,
        month: "2026-12",
        scores: { outputQuality: 4, attendance: 3, teamwork: 5 },
        feedback: "",
      },
    ]);
    expect(mocks.order).toHaveBeenCalledWith("employee_id");
    expect(mocks.order).toHaveBeenCalledWith("review_month");
  });

  it("refuses to show a dashboard that may be missing rows (the API caps a response at 1,000)", async () => {
    const { feedback: _omitted, ...summary } = FULL_ROW;
    void _omitted;
    mocks.limit.mockResolvedValue({ data: Array.from({ length: 1000 }, () => summary), error: null });

    await expect(listTeamReviews()).rejects.toThrow("too many reviews");
  });

  it("throws a generic error when the database fails", async () => {
    mocks.limit.mockResolvedValue({ data: null, error: { code: "57014", message: "SECRET" } });

    await expect(listTeamReviews()).rejects.toThrow("Could not load the reviews.");
  });
});

describe("getReviewsForEmployee", () => {
  it("requires a signed-in employee record, then lets RLS decide what that user may see", async () => {
    mocks.requireEmployee.mockResolvedValue({ role: "employee" }); // an employee, asking for someone's reviews
    mocks.order.mockResolvedValue({ data: [], error: null });

    await expect(getReviewsForEmployee(ID)).resolves.toEqual([]);

    expect(mocks.requireEmployee).toHaveBeenCalled();
    expect(mocks.eq).toHaveBeenCalledWith("employee_id", ID);
  });

  it("reads the full review, feedback included, oldest month first", async () => {
    mocks.order.mockResolvedValue({ data: [FULL_ROW], error: null });

    const reviews = await getReviewsForEmployee(ID);

    expect(mocks.select).toHaveBeenCalledWith(
      "id, employee_id, review_month, output_quality, attendance, teamwork, feedback",
    );
    expect(mocks.order).toHaveBeenCalledWith("review_month");
    expect(reviews[0]).toMatchObject({ month: "2026-12", feedback: "Good month." });
  });

  it("returns nothing, without a query, for a malformed id", async () => {
    await expect(getReviewsForEmployee("emp-013")).resolves.toEqual([]);

    expect(mocks.createClient).not.toHaveBeenCalled();
  });

  it("reads nothing for someone who is not signed in", async () => {
    mocks.requireEmployee.mockRejectedValue(new Error("NEXT_REDIRECT:/login"));

    await expect(getReviewsForEmployee(ID)).rejects.toThrow("NEXT_REDIRECT:/login");

    expect(mocks.createClient).not.toHaveBeenCalled();
  });
});

describe("getReview", () => {
  it("reads one review by employee and first-of-month date", async () => {
    mocks.maybeSingle.mockResolvedValue({ data: FULL_ROW, error: null });

    await expect(getReview(ID, "2026-12")).resolves.toMatchObject({ month: "2026-12", feedback: "Good month." });

    expect(mocks.eq).toHaveBeenCalledWith("employee_id", ID);
    expect(mocks.eq).toHaveBeenCalledWith("review_month", "2026-12-01");
  });

  it("returns null when there is none, or RLS hides it", async () => {
    await expect(getReview(ID, "2026-12")).resolves.toBeNull();
  });

  it.each([
    ["a malformed employee id", "emp-013", "2026-12"],
    ["a malformed month", ID, "2026-13"],
    ["a month with a day", ID, "2026-12-01"],
  ])("returns null without querying for %s", async (_name, id, month) => {
    await expect(getReview(id, month as never)).resolves.toBeNull();

    expect(mocks.createClient).not.toHaveBeenCalled();
  });
});

describe("getMyReviews", () => {
  const ME = "e0000000-0000-4000-8000-000000000001";

  it("requires the employee role and reads only the session's own id, never one passed in", async () => {
    mocks.requireRole.mockResolvedValue({ id: ME, role: "employee" });
    mocks.limit.mockResolvedValue({ data: [FULL_ROW], error: null });

    const reviews = await getMyReviews();

    expect(mocks.requireRole).toHaveBeenCalledWith("employee");
    expect(mocks.from).toHaveBeenCalledWith("performance_reviews");
    expect(mocks.eq).toHaveBeenCalledWith("employee_id", ME);
    expect(mocks.order).toHaveBeenCalledWith("review_month");
    expect(reviews).toHaveLength(1);
    expect(reviews[0]).toMatchObject({ month: "2026-12", feedback: "Good month." });
    expect(getMyReviews.length).toBe(0); // takes no argument at all
  });

  it("asks for exactly the columns the dashboard shows", async () => {
    mocks.requireRole.mockResolvedValue({ id: ME, role: "employee" });
    await getMyReviews();
    expect(mocks.select).toHaveBeenCalledWith("id, employee_id, review_month, output_quality, attendance, teamwork, feedback");
  });

  it("reads nothing for anyone who is not an employee (a manager, or nobody)", async () => {
    mocks.requireRole.mockRejectedValue(new Error("NEXT_REDIRECT:/manager"));
    await expect(getMyReviews()).rejects.toThrow("NEXT_REDIRECT:/manager");
    expect(mocks.createClient).not.toHaveBeenCalled();
  });

  it("returns an empty list for an employee with no reviews", async () => {
    mocks.requireRole.mockResolvedValue({ id: ME, role: "employee" });
    await expect(getMyReviews()).resolves.toEqual([]);
  });

  it("throws a generic error, without the database message, when the read fails", async () => {
    mocks.requireRole.mockResolvedValue({ id: ME, role: "employee" });
    mocks.limit.mockResolvedValue({ data: null, error: { code: "XX000", message: "SECRET detail" } });
    await expect(getMyReviews()).rejects.toThrow("Could not load your reviews.");
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain("SECRET");
  });
});

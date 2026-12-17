// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getCurrentEmployee: vi.fn(),
  getEmployee: vi.fn(),
  getReviewWindow: vi.fn(),
  createClient: vi.fn(),
  from: vi.fn(),
  insert: vi.fn(),
  update: vi.fn(),
  eq: vi.fn(),
  select: vi.fn(),
  revalidatePath: vi.fn(),
  order: [] as string[],
}));

vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("next/navigation", async () => {
  const actual = await vi.importActual<typeof import("next/navigation")>("next/navigation");
  return {
    ...actual,
    // The real redirect() throws Next.js's redirect error. The tests want to read the target.
    redirect: (path: string) => {
      throw new Error(`NEXT_REDIRECT:${path}`);
    },
  };
});
vi.mock("@/lib/supabase/server", () => ({ createClient: mocks.createClient }));
vi.mock("@/lib/auth/session", () => ({ getCurrentEmployee: mocks.getCurrentEmployee }));
vi.mock("@/features/employees/queries", () => ({ getEmployee: mocks.getEmployee }));
vi.mock("./queries", () => ({ getReviewWindow: mocks.getReviewWindow }));

import { saveReview } from "./actions";
import { SAVE_MESSAGES, saveFailure, type SaveReviewInput } from "./review-save";

const MANAGER = {
  id: "a0000000-0000-4000-8000-000000000001",
  authUserId: "f0000000-0000-4000-8000-000000000001",
  name: "Marcus Hale",
  email: "marcus.hale@example.com",
  jobTitle: "Head of Operations",
  role: "manager" as const,
};
const EMPLOYEE_ACTOR = { ...MANAGER, id: "e0000000-0000-4000-8000-000000000002", role: "employee" as const };
const EMPLOYEE_ID = "e0000000-0000-4000-8000-000000000013";
const REVIEWEE = {
  id: EMPLOYEE_ID,
  name: "Mateo Silva",
  email: "mateo.silva@example.com",
  department: "Design",
  jobTitle: "Visual Designer",
  startMonth: "2026-07" as const,
};
const WINDOW = { periodStart: "2026-01" as const, referenceMonth: "2026-12" as const };

const VALID: SaveReviewInput = {
  mode: "create",
  employeeId: EMPLOYEE_ID,
  month: "2026-12",
  values: { outputQuality: "4", attendance: "3", teamwork: "5", feedback: "  Good month.  " },
};
const input = (overrides: Partial<SaveReviewInput> = {}): SaveReviewInput => ({ ...VALID, ...overrides });

/** Nothing may be written, read from the writing path, or refreshed. */
function expectNothingWritten() {
  expect(mocks.insert).not.toHaveBeenCalled();
  expect(mocks.update).not.toHaveBeenCalled();
  expect(mocks.revalidatePath).not.toHaveBeenCalled();
}

beforeEach(() => {
  for (const mock of Object.values(mocks)) if (typeof mock !== "object" || "mockReset" in mock) (mock as ReturnType<typeof vi.fn>).mockReset();
  mocks.order.length = 0;
  mocks.getCurrentEmployee.mockResolvedValue(MANAGER);
  mocks.getEmployee.mockResolvedValue(REVIEWEE);
  mocks.getReviewWindow.mockResolvedValue(WINDOW);
  mocks.insert.mockResolvedValue({ error: null });
  // update().eq().eq().select() resolves with the matched rows
  mocks.select.mockResolvedValue({ data: [{ id: "review-1" }], error: null });
  mocks.eq.mockReturnValue({ eq: mocks.eq, select: mocks.select });
  mocks.update.mockReturnValue({ eq: mocks.eq });
  mocks.from.mockReturnValue({ insert: mocks.insert, update: mocks.update });
  mocks.createClient.mockResolvedValue({ from: mocks.from });
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("saveReview: who may save (authentication and authorization)", () => {
  it("refuses an anonymous caller before reading anything they sent", async () => {
    mocks.getCurrentEmployee.mockResolvedValue(null);

    await expect(saveReview(input())).resolves.toEqual(saveFailure("unauthenticated"));

    expect(mocks.getEmployee).not.toHaveBeenCalled();
    expect(mocks.createClient).not.toHaveBeenCalled();
    expectNothingWritten();
  });

  it("refuses a signed-in employee, even for their own review", async () => {
    mocks.getCurrentEmployee.mockResolvedValue(EMPLOYEE_ACTOR);

    await expect(saveReview(input({ employeeId: EMPLOYEE_ACTOR.id }))).resolves.toEqual(saveFailure("forbidden"));

    expect(mocks.createClient).not.toHaveBeenCalled();
    expectNothingWritten();
  });

  it("refuses without validating the input first, so an outsider learns nothing about the rules", async () => {
    mocks.getCurrentEmployee.mockResolvedValue(EMPLOYEE_ACTOR);

    // Garbage that would fail validation if it were looked at.
    await expect(saveReview({ nonsense: true } as never)).resolves.toEqual(saveFailure("forbidden"));
  });

  it("takes the role from the database lookup, not from anything in the input", async () => {
    mocks.getCurrentEmployee.mockResolvedValue(EMPLOYEE_ACTOR);
    const forged = { ...VALID, role: "manager", isManager: true, user: { role: "manager" }, actor: MANAGER };

    await expect(saveReview(forged as never)).resolves.toEqual(saveFailure("forbidden"));

    expectNothingWritten();
  });

  it("looks the caller up exactly once, before any database work", async () => {
    await saveReview(input()).catch(() => {});

    expect(mocks.getCurrentEmployee).toHaveBeenCalledTimes(1);
    const [authOrder] = mocks.getCurrentEmployee.mock.invocationCallOrder;
    const [clientOrder] = mocks.createClient.mock.invocationCallOrder;
    expect(authOrder).toBeLessThan(clientOrder);
  });

  it("reports a service problem, and writes nothing, when the caller can not be looked up", async () => {
    mocks.getCurrentEmployee.mockRejectedValue(new Error("Could not load the employee record."));

    await expect(saveReview(input())).resolves.toEqual(saveFailure("unavailable"));

    expectNothingWritten();
  });
});

describe("saveReview: what is being saved (input checks)", () => {
  it.each([
    ["a missing argument", undefined],
    ["null", null],
    ["a string", "create"],
    ["an array", [VALID]],
    ["an unknown mode", { ...VALID, mode: "delete" }],
    ["an empty mode", { ...VALID, mode: "" }],
    ["a numeric mode", { ...VALID, mode: 1 }],
    ["an employee id that is not a uuid", { ...VALID, employeeId: "emp-013" }],
    ["an SQL-looking employee id", { ...VALID, employeeId: "x'; drop table employees; --" }],
    ["an employee id of the wrong type", { ...VALID, employeeId: 13 }],
    ["a malformed month", { ...VALID, month: "2026-13" }],
    ["a month with a day", { ...VALID, month: "2026-12-01" }],
    ["a month of the wrong type", { ...VALID, month: 202612 }],
    ["missing values", { ...VALID, values: undefined }],
    ["null values", { ...VALID, values: null }],
    ["a missing score", { ...VALID, values: { ...VALID.values, teamwork: undefined } }],
    ["a numeric score", { ...VALID, values: { ...VALID.values, teamwork: 5 } }],
    ["a missing feedback", { ...VALID, values: { ...VALID.values, feedback: undefined } }],
    ["array feedback", { ...VALID, values: { ...VALID.values, feedback: ["text"] } }],
  ])("rejects %s without touching the database", async (_name, bad) => {
    await expect(saveReview(bad as never)).resolves.toEqual(saveFailure("invalid-request"));

    expect(mocks.getEmployee).not.toHaveBeenCalled();
    expect(mocks.createClient).not.toHaveBeenCalled();
    expectNothingWritten();
  });

  it.each([
    ["a score of 0", { outputQuality: "0" }, "outputQuality"],
    ["a score of 6", { attendance: "6" }, "attendance"],
    ["a fractional score", { teamwork: "2.5" }, "teamwork"],
    ["a non-numeric score", { teamwork: "abc" }, "teamwork"],
    ["a padded score", { outputQuality: " 3" }, "outputQuality"],
    ["an empty score", { attendance: "" }, "attendance"],
    ["blank feedback", { feedback: "   \n " }, "feedback"],
    ["feedback over 1,000 characters", { feedback: "a".repeat(1001) }, "feedback"],
  ])("rejects %s with the same field message as the form, writing nothing", async (_name, change, field) => {
    const result = await saveReview(input({ values: { ...VALID.values, ...change } }));

    expect(result).toMatchObject({ ok: false, error: "invalid" });
    if (!result.ok) expect(Object.keys(result.fieldErrors ?? {})).toEqual([field]);
    expect(mocks.createClient).not.toHaveBeenCalled();
    expectNothingWritten();
  });

  it("reports every invalid field at once", async () => {
    const result = await saveReview(input({ values: { outputQuality: "", attendance: "9", teamwork: "x", feedback: "" } }));

    expect(result).toMatchObject({ ok: false, error: "invalid" });
    if (!result.ok) expect(Object.keys(result.fieldErrors ?? {}).sort()).toEqual(["attendance", "feedback", "outputQuality", "teamwork"]);
  });

  it("accepts feedback of exactly 1,000 characters", async () => {
    await expect(saveReview(input({ values: { ...VALID.values, feedback: "a".repeat(1000) } }))).rejects.toThrow("NEXT_REDIRECT");
  });

  it("ignores extra fields instead of passing them on", async () => {
    const extra = { ...VALID, values: { ...VALID.values, reviewer_id: MANAGER.id, id: "x", employee_id: "y" }, reviewerId: MANAGER.id };

    await expect(saveReview(extra as never)).rejects.toThrow("NEXT_REDIRECT");

    const row = mocks.insert.mock.calls[0][0];
    expect(Object.keys(row).sort()).toEqual(
      ["attendance", "employee_id", "feedback", "output_quality", "review_month", "teamwork"],
    );
  });
});

describe("saveReview: the employee and the review window", () => {
  it("reports not-found for an employee the caller can not see (RLS and 'no such employee' look alike)", async () => {
    mocks.getEmployee.mockResolvedValue(null);

    await expect(saveReview(input())).resolves.toEqual(saveFailure("not-found"));

    expectNothingWritten();
  });

  it.each([
    ["before the review period", "2025-12"],
    ["after the reference month", "2027-01"],
    ["before the employee's start month", "2026-06"],
  ])("rejects a month %s", async (_name, month) => {
    await expect(saveReview(input({ month }))).resolves.toEqual(saveFailure("invalid-month"));

    expectNothingWritten();
  });

  it.each([
    ["the employee's start month", "2026-07"],
    ["the reference month", "2026-12"],
  ])("accepts %s", async (_name, month) => {
    await expect(saveReview(input({ month }))).rejects.toThrow("NEXT_REDIRECT");
  });

  it("uses the review period from the database, not a constant", async () => {
    mocks.getReviewWindow.mockResolvedValue({ periodStart: "2026-01", referenceMonth: "2026-09" });

    await expect(saveReview(input({ month: "2026-10" }))).resolves.toEqual(saveFailure("invalid-month"));
  });

  it("reports a service problem when the employee or period can not be read", async () => {
    mocks.getReviewWindow.mockRejectedValue(new Error("Could not load the review period."));

    await expect(saveReview(input())).resolves.toEqual(saveFailure("unavailable"));

    expectNothingWritten();
  });
});

describe("saveReview: creating", () => {
  it("inserts exactly the six content columns, through the user's own client, with trimmed feedback", async () => {
    await expect(saveReview(input())).rejects.toThrow("NEXT_REDIRECT");

    expect(mocks.from).toHaveBeenCalledWith("performance_reviews");
    expect(mocks.insert).toHaveBeenCalledTimes(1);
    expect(mocks.insert).toHaveBeenCalledWith({
      employee_id: EMPLOYEE_ID,
      review_month: "2026-12-01",
      output_quality: 4,
      attendance: 3,
      teamwork: 5,
      feedback: "Good month.",
    });
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("never sends a reviewer: the database derives it from the signed-in user", async () => {
    await expect(saveReview(input())).rejects.toThrow("NEXT_REDIRECT");

    const row = mocks.insert.mock.calls[0][0];
    for (const column of ["reviewer_id", "id", "created_at", "updated_at"]) {
      expect(row).not.toHaveProperty(column);
    }
    expect(JSON.stringify(row)).not.toContain(MANAGER.id);
  });

  it("takes the employee id from the database record it just looked up", async () => {
    mocks.getEmployee.mockResolvedValue({ ...REVIEWEE, id: "e0000000-0000-4000-8000-0000000000aa" });

    await expect(saveReview(input())).rejects.toThrow("NEXT_REDIRECT");

    expect(mocks.insert.mock.calls[0][0].employee_id).toBe("e0000000-0000-4000-8000-0000000000aa");
  });

  it("reports a duplicate when that month already has a review (unique violation)", async () => {
    mocks.insert.mockResolvedValue({ error: { code: "23505", message: "detail" } });

    await expect(saveReview(input())).resolves.toEqual(saveFailure("duplicate"));

    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });
});

describe("saveReview: editing", () => {
  const edit = (overrides: Partial<SaveReviewInput> = {}) => input({ mode: "edit", ...overrides });

  it("updates only the scores and feedback, for that employee and month, as the user", async () => {
    await expect(saveReview(edit())).rejects.toThrow("NEXT_REDIRECT");

    expect(mocks.update).toHaveBeenCalledTimes(1);
    expect(mocks.update).toHaveBeenCalledWith({
      output_quality: 4,
      attendance: 3,
      teamwork: 5,
      feedback: "Good month.",
    });
    expect(mocks.eq).toHaveBeenCalledWith("employee_id", EMPLOYEE_ID);
    expect(mocks.eq).toHaveBeenCalledWith("review_month", "2026-12-01");
    expect(mocks.insert).not.toHaveBeenCalled();
  });

  it("can not move a review: employee and month are filters, never part of the change", async () => {
    await expect(saveReview(edit())).rejects.toThrow("NEXT_REDIRECT");

    const change = mocks.update.mock.calls[0][0];
    for (const column of ["employee_id", "review_month", "reviewer_id", "id", "created_at", "updated_at"]) {
      expect(change).not.toHaveProperty(column);
    }
  });

  it("reports not-found when no review matched (nothing is created by an edit)", async () => {
    mocks.select.mockResolvedValue({ data: [], error: null });

    await expect(saveReview(edit())).resolves.toEqual(saveFailure("not-found"));

    expect(mocks.insert).not.toHaveBeenCalled();
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });
});

describe("saveReview: database errors", () => {
  it.each([
    ["23514", "invalid-month"], // check violation or the review-window trigger
    ["23503", "invalid-month"], // foreign key
    ["42501", "forbidden"], // row-level security: the database refused
    ["57014", "unavailable"], // statement timeout
    ["XX000", "unavailable"],
    [undefined, "unavailable"],
  ] as const)("maps database code %s to %s, and refreshes nothing", async (code, kind) => {
    mocks.insert.mockResolvedValue({ error: { code, message: "SECRET detail with a value" } });

    const result = await saveReview(input());

    expect(result).toEqual(saveFailure(kind));
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });

  it("maps errors on an edit the same way", async () => {
    mocks.select.mockResolvedValue({ data: null, error: { code: "42501", message: "x" } });

    await expect(saveReview(input({ mode: "edit" }))).resolves.toEqual(saveFailure("forbidden"));
  });

  it("never returns or logs the database's own message", async () => {
    mocks.insert.mockResolvedValue({ error: { code: "XX000", message: "SECRET detail with a value" } });

    const result = await saveReview(input());

    expect(JSON.stringify(result)).not.toContain("SECRET");
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain("SECRET");
  });

  it("reports a service problem when the request throws", async () => {
    mocks.insert.mockRejectedValue(new Error("connection reset"));

    await expect(saveReview(input())).resolves.toEqual(saveFailure("unavailable"));
  });

  it("reports a service problem when the client can not be created", async () => {
    mocks.createClient.mockRejectedValue(new Error("not configured"));

    await expect(saveReview(input())).resolves.toEqual(saveFailure("unavailable"));
  });

  it("never rewrites a framework control-flow error (a redirect) into a failure message", async () => {
    // unstable_rethrow must let these through; here the real function is exercised.
    const { unstable_rethrow } = await import("next/navigation");
    const control = Object.assign(new Error("NEXT_REDIRECT"), { digest: "NEXT_REDIRECT;push;/login;307;" });
    mocks.createClient.mockRejectedValue(control);

    await expect(saveReview(input())).rejects.toBe(control);
    expect(typeof unstable_rethrow).toBe("function");
  });
});

describe("saveReview: data freshness after a successful save", () => {
  it("refreshes the dashboard, the employee page, the review form route and the employee's own dashboard", async () => {
    await expect(saveReview(input())).rejects.toThrow("NEXT_REDIRECT");

    expect(mocks.revalidatePath).toHaveBeenCalledWith("/manager");
    expect(mocks.revalidatePath).toHaveBeenCalledWith(`/manager/employees/${EMPLOYEE_ID}`);
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/manager/employees/[employeeId]/review/[month]", "page");
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/employee");
    expect(mocks.revalidatePath).toHaveBeenCalledTimes(4);
  });

  it("refreshes only after the write succeeded, and before redirecting", async () => {
    mocks.insert.mockImplementation(async () => {
      mocks.order.push("write");
      return { error: null };
    });
    mocks.revalidatePath.mockImplementation(() => mocks.order.push("revalidate"));

    await expect(saveReview(input())).rejects.toThrow("NEXT_REDIRECT");

    expect(mocks.order).toEqual(["write", "revalidate", "revalidate", "revalidate", "revalidate"]);
  });

  it.each([
    ["create", "created"],
    ["edit", "edited"],
  ] as const)("redirects a %s to the employee page with a confirmation (%s)", async (mode, word) => {
    await expect(saveReview(input({ mode }))).rejects.toThrow(
      `NEXT_REDIRECT:/manager/employees/${EMPLOYEE_ID}?saved=${word}&month=2026-12`,
    );
  });

  it("puts no review content in the URL", async () => {
    let target = "";
    await saveReview(input()).catch((error: Error) => (target = error.message));

    expect(target).not.toContain("Good month");
    expect(target).not.toMatch(/outputQuality|score|feedback|reviewer/i);
  });
});

describe("saveReview: messages", () => {
  it("has a message for every kind of failure, and none mention internals", () => {
    for (const message of Object.values(SAVE_MESSAGES)) {
      expect(message.length).toBeGreaterThan(10);
      expect(message).not.toMatch(/sql|postgres|supabase|rls|policy|trigger|stack/i);
    }
  });
});

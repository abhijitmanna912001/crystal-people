// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requireRole: vi.fn(),
  createClient: vi.fn(),
  from: vi.fn(),
  select: vi.fn(),
  eq: vi.fn(),
  is: vi.fn(),
  order: vi.fn(),
  limit: vi.fn(),
  maybeSingle: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth/session", () => ({ requireRole: mocks.requireRole }));
vi.mock("@/lib/supabase/server", () => ({ createClient: mocks.createClient }));

const ME = "e0000000-0000-4000-8000-000000000001";
const ROW = {
  content: { summary: "s" },
  source_review_count: 12,
  source_first_month: "2026-01-01",
  source_last_month: "2026-12-01",
  stale_at: null,
  approved_at: "2026-12-18T12:00:00+00:00",
};

// React's cache() remembers a no-argument call, so each test loads a fresh copy of the module.
async function load() {
  vi.resetModules();
  return (await import("./my-insight-queries")).getMyApprovedInsight;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireRole.mockResolvedValue({ id: ME, role: "employee" });
  const chain = { select: mocks.select, eq: mocks.eq, is: mocks.is, order: mocks.order, limit: mocks.limit, maybeSingle: mocks.maybeSingle };
  for (const fn of [mocks.select, mocks.eq, mocks.is, mocks.order, mocks.limit]) fn.mockReturnValue(chain);
  mocks.from.mockReturnValue(chain);
  mocks.createClient.mockResolvedValue({ from: mocks.from });
  mocks.maybeSingle.mockResolvedValue({ data: ROW, error: null });
});

describe("getMyApprovedInsight", () => {
  it("takes no argument and requires the employee role before it reads", async () => {
    const get = await load();
    expect(get.length).toBe(0);
    mocks.requireRole.mockRejectedValue(new Error("NEXT_REDIRECT:/manager"));
    await expect(get()).rejects.toThrow("NEXT_REDIRECT");
    expect(mocks.requireRole).toHaveBeenCalledWith("employee");
    expect(mocks.createClient).not.toHaveBeenCalled();
    expect(mocks.from).not.toHaveBeenCalled();
  });
  it("asks only for the signed-in employee's approved, not stale insight", async () => {
    await (await load())();
    expect(mocks.from).toHaveBeenCalledWith("ai_insights");
    expect(mocks.eq).toHaveBeenCalledWith("employee_id", ME);
    expect(mocks.eq).toHaveBeenCalledWith("status", "approved");
    expect(mocks.is).toHaveBeenCalledWith("stale_at", null);
    expect(mocks.order).toHaveBeenCalledWith("approved_at", { ascending: false });
    expect(mocks.limit).toHaveBeenCalledWith(1);
  });
  it("selects no id and nothing that identifies a person or a run", async () => {
    await (await load())();
    const columns = (mocks.select.mock.calls[0][0] as string).split(",").map((c) => c.trim());
    expect(columns).toEqual(["content", "source_review_count", "source_first_month", "source_last_month", "stale_at", "approved_at"]);
  });
  it("maps the row, with a fixed label instead of a database id", async () => {
    expect(await (await load())()).toEqual({
      id: "my-insight",
      status: "approved",
      content: { summary: "s" },
      sourceReviewCount: 12,
      sourceFirstMonth: "2026-01-01",
      sourceLastMonth: "2026-12-01",
      staleAt: null,
      approvedAt: ROW.approved_at,
    });
  });
  it("returns null when none is shared", async () => {
    mocks.maybeSingle.mockResolvedValue({ data: null, error: null });
    expect(await (await load())()).toBeNull();
  });
  it("throws a safe error when the read fails", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    mocks.maybeSingle.mockResolvedValue({ data: null, error: { code: "42501", message: "SECRET-DETAIL", details: "row data" } });
    const error = await (await load())().catch((e: unknown) => e);
    expect(String(error)).not.toContain("SECRET-DETAIL");
    expect(JSON.stringify(consoleError.mock.calls)).not.toContain("SECRET-DETAIL");
    consoleError.mockRestore();
  });
});

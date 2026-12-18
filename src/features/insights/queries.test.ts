// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requireRole: vi.fn(),
  createClient: vi.fn(),
  from: vi.fn(),
  select: vi.fn(),
  eq: vi.fn(),
  neq: vi.fn(),
  order: vi.fn(),
  limit: vi.fn(),
  maybeSingle: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth/session", () => ({ requireRole: mocks.requireRole }));
vi.mock("@/lib/supabase/server", () => ({ createClient: mocks.createClient }));

import { getLatestInsight } from "./queries";

const EMPLOYEE_ID = "e0000000-0000-4000-8000-000000000001";
const ROW = {
  id: "66666666-6666-4666-8666-666666666666",
  employee_id: "e0000000-0000-4000-8000-000000000001",
  status: "draft",
  content: { summary: "s" },
  source_review_count: 12,
  source_first_month: "2026-01-01",
  source_last_month: "2026-12-01",
  stale_at: null,
  approved_at: null,
  created_at: "2026-12-18T12:00:00+00:00",
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireRole.mockResolvedValue({ id: "m", role: "manager" });
  const chain = { select: mocks.select, eq: mocks.eq, neq: mocks.neq, order: mocks.order, limit: mocks.limit, maybeSingle: mocks.maybeSingle };
  for (const fn of [mocks.select, mocks.eq, mocks.neq, mocks.order, mocks.limit]) fn.mockReturnValue(chain);
  mocks.from.mockReturnValue(chain);
  mocks.createClient.mockResolvedValue({ from: mocks.from });
  mocks.maybeSingle.mockResolvedValue({ data: ROW, error: null });
});

// React's cache() only de-duplicates inside one request, so each call here gets a fresh id.
let counter = 0;
const freshId = () => `e0000000-0000-4000-8000-${String(++counter).padStart(12, "0")}`;

describe("getLatestInsight", () => {
  it("requires the manager role before it reads anything", async () => {
    mocks.requireRole.mockRejectedValue(new Error("NEXT_REDIRECT:/employee"));
    await expect(getLatestInsight(freshId())).rejects.toThrow("NEXT_REDIRECT");
    expect(mocks.requireRole).toHaveBeenCalledWith("manager");
    expect(mocks.createClient).not.toHaveBeenCalled();
    expect(mocks.from).not.toHaveBeenCalled();
  });

  it("reads one employee's newest insight that is not superseded, as the signed-in user", async () => {
    const id = freshId();
    await getLatestInsight(id);
    expect(mocks.from).toHaveBeenCalledWith("ai_insights");
    expect(mocks.eq).toHaveBeenCalledWith("employee_id", id);
    expect(mocks.neq).toHaveBeenCalledWith("status", "superseded");
    expect(mocks.order).toHaveBeenCalledWith("created_at", { ascending: false });
    expect(mocks.limit).toHaveBeenCalledWith(1);
  });

  it("selects the insight columns and nothing that identifies a person", async () => {
    await getLatestInsight(freshId());
    const columns = mocks.select.mock.calls[0][0] as string;
    expect(columns).toBe(
      "id, employee_id, status, content, source_review_count, source_first_month, source_last_month, stale_at, approved_at, created_at",
    );
    // The database does not let anyone read these two through the table, so asking would only fail.
    for (const never of ["created_by", "approved_by", "generation_id", "source_review_hash"]) expect(columns).not.toContain(never);
  });

  it("maps the row", async () => {
    expect(await getLatestInsight(freshId())).toEqual({
      id: ROW.id,
      employeeId: ROW.employee_id,
      status: "draft",
      content: { summary: "s" },
      sourceReviewCount: 12,
      sourceFirstMonth: "2026-01-01",
      sourceLastMonth: "2026-12-01",
      staleAt: null,
      approvedAt: null,
      createdAt: ROW.created_at,
    });
  });

  it("returns null when there is no insight", async () => {
    mocks.maybeSingle.mockResolvedValue({ data: null, error: null });
    expect(await getLatestInsight(freshId())).toBeNull();
  });

  it("returns null for an id that is not a UUID, without querying", async () => {
    expect(await getLatestInsight("not-a-uuid")).toBeNull();
    expect(await getLatestInsight(`${EMPLOYEE_ID}' or 1=1`)).toBeNull();
    expect(mocks.createClient).not.toHaveBeenCalled();
  });

  it("throws a safe error, logging only the database code, when the read fails", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    mocks.maybeSingle.mockResolvedValue({ data: null, error: { code: "42501", message: "SECRET-DETAIL", details: "row data" } });
    await expect(getLatestInsight(freshId())).rejects.toThrow("Could not load the AI insight.");
    const logged = JSON.stringify(consoleError.mock.calls);
    expect(logged).toContain("42501");
    expect(logged).not.toContain("SECRET-DETAIL");
    consoleError.mockRestore();
  });
});

// ---------------------------------------------------------------------------
// Task 8: generation status and currency
// ---------------------------------------------------------------------------
describe("getGenerationStatus and getInsightCurrency", () => {
  const rpc = vi.fn();
  const STATUS = {
    server_now: "2026-12-18T12:00:00+00:00",
    last_started_at: "2026-12-18T11:59:30+00:00",
    last_status: "failed",
    last_error_code: "http_5xx",
    last_input_tokens: 900,
    last_output_tokens: 700,
    last_latency_ms: 4200,
    last_provider_requests: 3,
    running_since: null,
    attempts_24h: 4,
    input_tokens_24h: "12000",
    output_tokens_24h: "3400",
    provider_requests_24h: "7",
    failed_24h: 1,
  };
  async function load() {
    vi.resetModules();
    return import("./queries");
  }
  beforeEach(() => {
    rpc.mockReset();
    mocks.createClient.mockResolvedValue({ from: mocks.from, rpc });
  });
  it("getGenerationStatus requires the manager role before it reads, and refuses a non-UUID without a query", async () => {
    const { getGenerationStatus } = await load();
    mocks.requireRole.mockRejectedValue(new Error("NEXT_REDIRECT:/employee"));
    await expect(getGenerationStatus("e0000000-0000-4000-8000-000000000001")).rejects.toThrow("NEXT_REDIRECT");
    expect(mocks.createClient).not.toHaveBeenCalled();
    mocks.requireRole.mockResolvedValue({ id: "m", role: "manager" });
    expect(await getGenerationStatus("not-a-uuid")).toBeNull();
    expect(rpc).not.toHaveBeenCalled();
  });
  it("getGenerationStatus calls the database function and maps the row (bigints become numbers)", async () => {
    const { getGenerationStatus } = await load();
    rpc.mockResolvedValue({ data: [STATUS], error: null });
    expect(await getGenerationStatus("e0000000-0000-4000-8000-000000000001")).toEqual({
      serverNow: STATUS.server_now,
      lastStartedAt: STATUS.last_started_at,
      lastStatus: "failed",
      lastErrorCode: "http_5xx",
      lastInputTokens: 900,
      lastOutputTokens: 700,
      lastLatencyMs: 4200,
      lastProviderRequests: 3,
      runningSince: null,
      attempts24h: 4,
      inputTokens24h: 12000,
      outputTokens24h: 3400,
      providerRequests24h: 7,
      failed24h: 1,
    });
    expect(rpc).toHaveBeenCalledWith("get_ai_generation_status", { p_employee_id: "e0000000-0000-4000-8000-000000000001" });
  });
  it("getGenerationStatus returns null when the database returns no row (not a manager)", async () => {
    const { getGenerationStatus } = await load();
    rpc.mockResolvedValue({ data: [], error: null });
    expect(await getGenerationStatus("e0000000-0000-4000-8000-000000000001")).toBeNull();
  });
  it("getGenerationStatus throws a safe error", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { getGenerationStatus } = await load();
    rpc.mockResolvedValue({ data: null, error: { code: "XX000", message: "SECRET-DETAIL" } });
    const error = await getGenerationStatus("e0000000-0000-4000-8000-000000000001").catch((e: unknown) => e);
    expect(String(error)).not.toContain("SECRET-DETAIL");
    expect(JSON.stringify(consoleError.mock.calls)).not.toContain("SECRET-DETAIL");
    consoleError.mockRestore();
  });
  it("getInsightCurrency asks the database, as a manager, and passes the answer through", async () => {
    const { getInsightCurrency } = await load();
    rpc.mockResolvedValue({ data: false, error: null });
    expect(await getInsightCurrency("66666666-6666-4666-8666-666666666666")).toBe(false);
    expect(rpc).toHaveBeenCalledWith("get_ai_insight_currency", { p_insight_id: "66666666-6666-4666-8666-666666666666" });
    rpc.mockResolvedValue({ data: null, error: null });
    expect(await getInsightCurrency("66666666-6666-4666-8666-666666666667")).toBeNull();
  });
  it("getInsightCurrency refuses a non-UUID without a query and requires the manager role", async () => {
    const { getInsightCurrency } = await load();
    expect(await getInsightCurrency("nope")).toBeNull();
    expect(rpc).not.toHaveBeenCalled();
    mocks.requireRole.mockRejectedValue(new Error("NEXT_REDIRECT:/employee"));
    await expect(getInsightCurrency("66666666-6666-4666-8666-666666666668")).rejects.toThrow("NEXT_REDIRECT");
  });
});

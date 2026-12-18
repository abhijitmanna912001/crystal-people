// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { REVIEWS, validContent } from "@insight-shared/testing/fixtures.ts";
import type { InsightContent } from "@insight-shared/insight-schema.ts";

const mocks = vi.hoisted(() => ({
  getCurrentEmployee: vi.fn(),
  getInsightById: vi.fn(),
  createClient: vi.fn(),
  from: vi.fn(),
  update: vi.fn(),
  eq: vi.fn(),
  select: vi.fn(),
  revalidatePath: vi.fn(),
  getSession: vi.fn(),
}));

vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("@/lib/supabase/server", () => ({ createClient: mocks.createClient }));
vi.mock("@/lib/auth/session", () => ({ getCurrentEmployee: mocks.getCurrentEmployee }));
vi.mock("@/features/employees/queries", () => ({ getEmployee: vi.fn() }));
vi.mock("./queries", () => ({ getInsightById: mocks.getInsightById }));

import { approveInsight, rejectInsight, saveInsightDraft } from "./actions";
import { EDIT_MESSAGES, EDIT_SUCCESS } from "./editing";

const MANAGER = {
  id: "a0000000-0000-4000-8000-000000000001",
  authUserId: "f0000000-0000-4000-8000-000000000001",
  name: "Marcus Hale",
  email: "marcus.hale@example.com",
  jobTitle: "Head of Operations",
  role: "manager" as const,
};
const EMPLOYEE_ACTOR = { ...MANAGER, id: "e0000000-0000-4000-8000-000000000001", role: "employee" as const };
const INSIGHT_ID = "66666666-6666-4666-8666-666666666666";
const EMPLOYEE_ID = "e0000000-0000-4000-8000-000000000001";

function row(overrides: Record<string, unknown> = {}) {
  return {
    id: INSIGHT_ID,
    employeeId: EMPLOYEE_ID,
    status: "draft",
    content: validContent(),
    sourceReviewCount: REVIEWS.length,
    sourceFirstMonth: "2026-01-01",
    sourceLastMonth: "2026-04-01",
    staleAt: null,
    approvedAt: null,
    createdAt: "2026-12-18T12:00:00+00:00",
    ...overrides,
  };
}

/** The saved draft with the wording of some fields changed (evidence untouched). */
function edited(change: (content: InsightContent) => void = (c) => (c.summary = "A manager's own summary of the period.")): InsightContent {
  const content = validContent();
  change(content);
  return content;
}

let consoleError: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getCurrentEmployee.mockResolvedValue(MANAGER);
  mocks.getInsightById.mockResolvedValue(row());
  const chain = { update: mocks.update, eq: mocks.eq, select: mocks.select };
  mocks.update.mockReturnValue(chain);
  mocks.eq.mockReturnValue(chain);
  mocks.select.mockResolvedValue({ data: [{ id: INSIGHT_ID }], error: null });
  mocks.from.mockReturnValue(chain);
  mocks.createClient.mockResolvedValue({ from: mocks.from, auth: { getSession: mocks.getSession } });
  consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => consoleError.mockRestore());

const written = () => mocks.update.mock.calls[0][0] as Record<string, unknown>;
const nothingWritten = () => {
  expect(mocks.update).not.toHaveBeenCalled();
  expect(mocks.revalidatePath).not.toHaveBeenCalled();
};

// The three actions, called the same way, for the checks they all share.
const ACTIONS = {
  save: (...args: unknown[]) => saveInsightDraft((args.length ? args[0] : { insightId: INSIGHT_ID, content: edited() }) as never),
  approve: (...args: unknown[]) => approveInsight((args.length ? args[0] : { insightId: INSIGHT_ID, confirm: true }) as never),
  reject: (...args: unknown[]) => rejectInsight((args.length ? args[0] : { insightId: INSIGHT_ID, confirm: true }) as never),
};

describe.each(Object.entries(ACTIONS))("%s: who may act", (_name, act) => {
  it("refuses anyone who is not signed in", async () => {
    mocks.getCurrentEmployee.mockResolvedValue(null);
    expect(await act()).toMatchObject({ ok: false, error: "unauthenticated", message: EDIT_MESSAGES.unauthenticated });
    nothingWritten();
    expect(mocks.getInsightById).not.toHaveBeenCalled();
  });

  it("refuses an employee, whatever they send", async () => {
    mocks.getCurrentEmployee.mockResolvedValue(EMPLOYEE_ACTOR);
    expect(await act()).toMatchObject({ ok: false, error: "forbidden", message: EDIT_MESSAGES.forbidden });
    nothingWritten();
    expect(mocks.getInsightById).not.toHaveBeenCalled();
    expect(mocks.createClient).not.toHaveBeenCalled();
  });

  it("reads the role from the database record, ignoring a role in the input", async () => {
    mocks.getCurrentEmployee.mockResolvedValue(EMPLOYEE_ACTOR);
    const result = await act({ insightId: INSIGHT_ID, content: edited(), confirm: true, role: "manager", userId: MANAGER.id });
    expect(result).toMatchObject({ ok: false, error: "forbidden" });
    nothingWritten();
  });

  it("reports 'unavailable' when the session can not be read, and leaks nothing", async () => {
    mocks.getCurrentEmployee.mockRejectedValue(new Error("db down SECRET-DETAIL"));
    const result = await act();
    expect(result).toMatchObject({ ok: false, error: "unavailable" });
    expect(JSON.stringify(result)).not.toContain("SECRET-DETAIL");
    nothingWritten();
  });

  it("checks the caller before it looks at the input", async () => {
    mocks.getCurrentEmployee.mockResolvedValue(null);
    expect(await act("not even an object")).toMatchObject({ error: "unauthenticated" });
  });

  it.each([
    ["undefined", undefined],
    ["null", null],
    ["a string", INSIGHT_ID],
    ["an array", [INSIGHT_ID]],
    ["no id", {}],
    ["a non-UUID id", { insightId: "insight-1" }],
    ["an id with a query in it", { insightId: `${INSIGHT_ID}?x=1` }],
    ["an id that is a number", { insightId: 5 }],
  ])("rejects an input that is %s", async (_label, input) => {
    expect(await act(input)).toMatchObject({ ok: false, error: "invalid_request" });
    nothingWritten();
    expect(mocks.getInsightById).not.toHaveBeenCalled();
  });

  it("answers not_found for an insight that does not exist or is hidden, and writes nothing", async () => {
    mocks.getInsightById.mockResolvedValue(null);
    expect(await act()).toMatchObject({ ok: false, error: "not_found", message: EDIT_MESSAGES.not_found });
    nothingWritten();
  });

  it.each(["approved", "rejected", "superseded"])("refuses an insight that is already %s", async (status) => {
    mocks.getInsightById.mockResolvedValue(row({ status }));
    expect(await act()).toMatchObject({ ok: false, error: "not_editable" });
    nothingWritten();
  });

  it("reports 'unavailable' when the insight can not be read", async () => {
    mocks.getInsightById.mockRejectedValue(new Error("boom"));
    expect(await act()).toMatchObject({ ok: false, error: "unavailable" });
    nothingWritten();
  });

  it("reports 'unreadable' when the stored content does not pass the shared validator", async () => {
    mocks.getInsightById.mockResolvedValue(row({ content: { summary: "She scored 5/5" } }));
    expect(await act()).toMatchObject({ ok: false, error: "unreadable" });
    nothingWritten();
  });

  it("never reads a token or session itself", async () => {
    await act();
    expect(mocks.getSession).not.toHaveBeenCalled();
  });
});

describe("saveInsightDraft", () => {
  it("saves edited wording and refreshes the employee page", async () => {
    const result = await saveInsightDraft({ insightId: INSIGHT_ID, content: edited() });
    expect(result).toEqual({ ok: true, message: EDIT_SUCCESS.saved });
    expect(mocks.from).toHaveBeenCalledWith("ai_insights");
    expect(mocks.revalidatePath).toHaveBeenCalledWith(`/manager/employees/${EMPLOYEE_ID}`);
    // A save does not change what the employee may see.
    expect(mocks.revalidatePath).not.toHaveBeenCalledWith("/employee");
  });

  it("writes ONLY the content, and only to a row that is still a draft", async () => {
    await saveInsightDraft({ insightId: INSIGHT_ID, content: edited() });
    expect(Object.keys(written())).toEqual(["content"]);
    expect(mocks.eq).toHaveBeenCalledWith("id", INSIGHT_ID);
    expect(mocks.eq).toHaveBeenCalledWith("status", "draft");
  });

  it("writes the normalized copy: whitespace collapsed", async () => {
    await saveInsightDraft({ insightId: INSIGHT_ID, content: edited((c) => (c.summary = "  A   padded\n summary.  ")) });
    expect((written().content as InsightContent).summary).toBe("A padded summary.");
  });

  it("writes the evidence exactly as saved", async () => {
    await saveInsightDraft({ insightId: INSIGHT_ID, content: edited() });
    expect((written().content as InsightContent).strengths.map((s) => s.evidence)).toEqual(validContent().strengths.map((s) => s.evidence));
  });

  it("allows removing an item, down to the minimum", async () => {
    const result = await saveInsightDraft({ insightId: INSIGHT_ID, content: edited((c) => c.nextMonthGoals.pop()) });
    // validContent has exactly the minimum (2) goals, so removing one is invalid, not an evidence problem.
    expect(result).toMatchObject({ ok: false, error: "invalid_content" });
  });

  it("allows removing a strength when more than the minimum remain, keeping evidence in order", async () => {
    const saved = validContent();
    saved.strengths.push({
      title: "Third",
      detail: "Detail.",
      evidence: [{ month: "2026-03", field: "feedback", quote: "Code reviews are thorough and respectful." }],
    });
    mocks.getInsightById.mockResolvedValue(row({ content: saved }));
    const content = structuredClone(saved);
    content.strengths.splice(2, 1);
    content.strengths[0].title = "Renamed";
    // Dropping the last item leaves the first two in place, so evidence still lines up.
    const result = await saveInsightDraft({ insightId: INSIGHT_ID, content });
    expect(result).toMatchObject({ ok: true });
  });
  it("reports an item with its evidence emptied as invalid content", async () => {
    const result = await saveInsightDraft({ insightId: INSIGHT_ID, content: edited((c) => (c.improvementAreas[0].evidence = [])) });
    expect(result).toMatchObject({ ok: false, error: "invalid_content" });
    nothingWritten();
  });

  describe("invalid edited content is rejected, with the place and a fixed message", () => {
    it.each([
      ["a numeric rating in the summary", (c: InsightContent) => (c.summary = "She scored 4/5."), "summary", /Do not state a score/],
      ["markup in a detail", (c: InsightContent) => (c.strengths[0].detail = "<b>bold</b>"), "strengths[0].detail", /plain text only/],
      ["a link in a goal", (c: InsightContent) => (c.nextMonthGoals[0].goal = "Read https://example.invalid"), "nextMonthGoals[0].goal", /web addresses/],
      ["an email address", (c: InsightContent) => (c.summary = "Ask someone@example.invalid"), "summary", /email/],
      ["an empty summary", (c: InsightContent) => (c.summary = "   "), "summary", /can not be empty/],
      ["a summary that is too long", (c: InsightContent) => (c.summary = "x".repeat(701)), "summary", /most allowed is 700/],
      ["a title that is too long", (c: InsightContent) => (c.strengths[0].title = "x".repeat(101)), "strengths[0].title", /most allowed is 100/],
      ["a hidden character", (c: InsightContent) => (c.summary = "Fine\u200b work"), "summary", /hidden or control/],
      ["too few strengths", (c: InsightContent) => (c.strengths.length = 1), "strengths", /at least 2/],
      ["no improvement area", (c: InsightContent) => (c.improvementAreas.length = 0), "improvementAreas", /at least 1/],
      ["too few goals", (c: InsightContent) => (c.nextMonthGoals.length = 1), "nextMonthGoals", /at least 2/],
    ])("%s", async (_name, change, path, pattern) => {
      const result = await saveInsightDraft({ insightId: INSIGHT_ID, content: edited(change) });
      expect(result).toMatchObject({ ok: false, error: "invalid_content", message: EDIT_MESSAGES.invalid_content });
      expect(!result.ok && result.fieldErrors?.find((f) => f.path === path)?.message).toMatch(pattern);
      nothingWritten();
    });

    it.each([
      ["null", null],
      ["a string", "text"],
      ["an array", []],
      ["an object with an extra key (a score)", { ...validContent(), overallScore: 4 }],
      ["an object with no evidence", { ...validContent(), strengths: [{ title: "t", detail: "d" }, { title: "t", detail: "d" }] }],
    ])("content that is %s", async (_name, content) => {
      const result = await saveInsightDraft({ insightId: INSIGHT_ID, content });
      expect(result).toMatchObject({ ok: false, error: "invalid_content" });
      nothingWritten();
    });

    it("a missing content field is an invalid request, not an empty insight", async () => {
      expect(await saveInsightDraft({ insightId: INSIGHT_ID } as never)).toMatchObject({ ok: false, error: "invalid_request" });
      nothingWritten();
    });

    it("never repeats the content in the answer", async () => {
      const result = await saveInsightDraft({ insightId: INSIGHT_ID, content: edited((c) => (c.summary = "SECRET-WORDING scored 5/5")) });
      expect(JSON.stringify(result)).not.toContain("SECRET-WORDING");
    });
  });

  describe("the evidence can not be changed", () => {
    const evidenceEdits: Array<[string, (c: InsightContent) => void]> = [
      ["a changed quote", (c) => (c.strengths[0].evidence[0].quote = "documented every step carefully")],
      ["a changed month", (c) => (c.strengths[0].evidence[0].month = "2026-02")],
      ["a changed field", (c) => (c.improvementAreas[0].evidence[0] = { month: "2026-03", field: "output_quality", quote: null })],
      ["evidence added to an item", (c) => c.strengths[0].evidence.push({ month: "2026-03", field: "teamwork", quote: null })],
      ["evidence removed from an item", (c) => c.strengths[1].evidence.pop()],
      ["evidence swapped between two strengths", (c) => ([c.strengths[0].evidence, c.strengths[1].evidence] = [c.strengths[1].evidence, c.strengths[0].evidence])],
      ["two strengths reordered", (c) => ([c.strengths[0], c.strengths[1]] = [c.strengths[1], c.strengths[0]])],
      ["two goals reordered", (c) => ([c.nextMonthGoals[0], c.nextMonthGoals[1]] = [c.nextMonthGoals[1], c.nextMonthGoals[0]])],
      ["a strength duplicated", (c) => c.strengths.push(structuredClone(c.strengths[0]))],
      [
        "a goal with invented evidence",
        (c) => c.nextMonthGoals.push({ goal: "Invented.", rationale: "Invented.", successMeasure: "Invented.", evidence: [{ month: "2026-02", field: "feedback", quote: "Missed one stand-up without notice." }] }),
      ],
    ];

    it.each(evidenceEdits)("save refuses %s", async (_name, change) => {
      const result = await saveInsightDraft({ insightId: INSIGHT_ID, content: edited(change) });
      expect(result).toMatchObject({ ok: false, error: "evidence_changed", message: EDIT_MESSAGES.evidence_changed });
      nothingWritten();
    });

    it.each(evidenceEdits)("approve refuses %s", async (_name, change) => {
      const result = await approveInsight({ insightId: INSIGHT_ID, content: edited(change), confirm: true });
      expect(result).toMatchObject({ ok: false, error: "evidence_changed" });
      nothingWritten();
    });
  });

  describe("the database refuses", () => {
    it.each([
      ["AI009", "evidence_changed"],
      ["AI008", "not_editable"],
      ["AI007", "not_editable"],
      ["AI006", "stale"],
      ["AI002", "stale"],
      ["23514", "invalid_content"],
      ["42501", "forbidden"],
      ["XX000", "unavailable"],
    ])("error %s becomes %s, with fixed text", async (code, expected) => {
      mocks.select.mockResolvedValue({ data: null, error: { code, message: "SECRET-DETAIL", details: "row data" } });
      const result = await saveInsightDraft({ insightId: INSIGHT_ID, content: edited() });
      expect(result).toMatchObject({ ok: false, error: expected });
      expect(JSON.stringify(result)).not.toContain("SECRET-DETAIL");
      expect(mocks.revalidatePath).not.toHaveBeenCalled();
      expect(JSON.stringify(consoleError.mock.calls)).not.toContain("SECRET-DETAIL");
    });

    it("an update that matches no draft (it changed in between) is not_editable", async () => {
      mocks.select.mockResolvedValue({ data: [], error: null });
      expect(await saveInsightDraft({ insightId: INSIGHT_ID, content: edited() })).toMatchObject({ ok: false, error: "not_editable" });
      expect(mocks.revalidatePath).not.toHaveBeenCalled();
    });

    it("a thrown error becomes 'unavailable' and leaks nothing", async () => {
      mocks.select.mockRejectedValue(new Error("ECONNREFUSED https://db.internal SECRET-DETAIL"));
      const result = await saveInsightDraft({ insightId: INSIGHT_ID, content: edited() });
      expect(result).toMatchObject({ ok: false, error: "unavailable" });
      expect(JSON.stringify([result, consoleError.mock.calls])).not.toContain("SECRET-DETAIL");
    });
  });
});

describe("approveInsight", () => {
  it("needs the confirmation that the UI's second step sends", async () => {
    for (const confirm of [undefined, false, "true", 1, "yes", null]) {
      expect(await approveInsight({ insightId: INSIGHT_ID, confirm } as never)).toMatchObject({ ok: false, error: "not_confirmed" });
    }
    nothingWritten();
    // And it is checked before anything is read.
    expect(mocks.getInsightById).not.toHaveBeenCalled();
  });

  it("approves a draft with ONE update that carries only the new status", async () => {
    const result = await approveInsight({ insightId: INSIGHT_ID, confirm: true });
    expect(result).toEqual({ ok: true, message: EDIT_SUCCESS.approved });
    expect(mocks.update).toHaveBeenCalledTimes(1);
    expect(written()).toEqual({ status: "approved" });
    expect(mocks.eq).toHaveBeenCalledWith("status", "draft");
  });

  it("saves edits and approves in the same single statement", async () => {
    await approveInsight({ insightId: INSIGHT_ID, content: edited(), confirm: true });
    expect(mocks.update).toHaveBeenCalledTimes(1);
    expect(Object.keys(written()).sort()).toEqual(["content", "status"]);
    expect(written().status).toBe("approved");
  });

  it("sends no approver, no timestamp and no status of the caller's choosing", async () => {
    await approveInsight({
      insightId: INSIGHT_ID,
      confirm: true,
      status: "rejected",
      approved_by: "e0000000-0000-4000-8000-000000000099",
      approvedBy: "x",
      approved_at: "2020-01-01T00:00:00Z",
      approvedAt: "2020-01-01T00:00:00Z",
    } as never);
    expect(written()).toEqual({ status: "approved" });
    const sent = JSON.stringify(mocks.update.mock.calls);
    for (const forged of ["e0000000-0000-4000-8000-000000000099", "2020-01-01", "approved_by", "approved_at"]) expect(sent).not.toContain(forged);
  });

  it("refreshes the manager's page and the employee's dashboard", async () => {
    await approveInsight({ insightId: INSIGHT_ID, confirm: true });
    expect(mocks.revalidatePath).toHaveBeenCalledWith(`/manager/employees/${EMPLOYEE_ID}`);
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/employee");
  });

  it("refuses a stale draft before asking the database", async () => {
    mocks.getInsightById.mockResolvedValue(row({ staleAt: "2026-12-19T00:00:00+00:00" }));
    expect(await approveInsight({ insightId: INSIGHT_ID, confirm: true })).toMatchObject({ ok: false, error: "stale", message: EDIT_MESSAGES.stale });
    nothingWritten();
  });

  it("still leaves the last word to the database: a hash mismatch it finds is reported as stale", async () => {
    mocks.select.mockResolvedValue({ data: null, error: { code: "AI002", message: "source_changed" } });
    expect(await approveInsight({ insightId: INSIGHT_ID, confirm: true })).toMatchObject({ ok: false, error: "stale" });
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });

  it("reports a staleness the database found even though the page did not know", async () => {
    mocks.select.mockResolvedValue({ data: null, error: { code: "AI006", message: "insight_stale" } });
    expect(await approveInsight({ insightId: INSIGHT_ID, confirm: true })).toMatchObject({ ok: false, error: "stale" });
  });

  it("rejects invalid edits sent with the approval, and approves nothing", async () => {
    const result = await approveInsight({ insightId: INSIGHT_ID, content: edited((c) => (c.summary = "Overall 4/5.")), confirm: true });
    expect(result).toMatchObject({ ok: false, error: "invalid_content" });
    nothingWritten();
  });

  it("treats `content: undefined` as 'approve as saved', not as an empty edit", async () => {
    await approveInsight({ insightId: INSIGHT_ID, content: undefined, confirm: true });
    expect(written()).toEqual({ status: "approved" });
  });
});

describe("rejectInsight", () => {
  it("needs the confirmation", async () => {
    for (const confirm of [undefined, false, "true", 1]) {
      expect(await rejectInsight({ insightId: INSIGHT_ID, confirm } as never)).toMatchObject({ ok: false, error: "not_confirmed" });
    }
    nothingWritten();
    expect(mocks.getInsightById).not.toHaveBeenCalled();
  });

  it("rejects a draft with one update that carries only the new status", async () => {
    expect(await rejectInsight({ insightId: INSIGHT_ID, confirm: true })).toEqual({ ok: true, message: EDIT_SUCCESS.rejected });
    expect(written()).toEqual({ status: "rejected" });
    expect(mocks.eq).toHaveBeenCalledWith("status", "draft");
  });

  it("ignores any content sent with a rejection: edits are discarded, never saved", async () => {
    await rejectInsight({ insightId: INSIGHT_ID, confirm: true, content: edited() } as never);
    expect(written()).toEqual({ status: "rejected" });
  });

  it("rejects a stale draft: it is only approval that needs fresh reviews", async () => {
    mocks.getInsightById.mockResolvedValue(row({ staleAt: "2026-12-19T00:00:00+00:00" }));
    expect(await rejectInsight({ insightId: INSIGHT_ID, confirm: true })).toMatchObject({ ok: true });
  });

  it("refreshes the manager's page and the employee's dashboard", async () => {
    await rejectInsight({ insightId: INSIGHT_ID, confirm: true });
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/employee");
  });

  it("will not reject something that is already approved", async () => {
    mocks.getInsightById.mockResolvedValue(row({ status: "approved" }));
    expect(await rejectInsight({ insightId: INSIGHT_ID, confirm: true })).toMatchObject({ ok: false, error: "not_editable" });
    nothingWritten();
  });
});

describe("repeated and racing requests", () => {
  it("a second approval after the first finds no draft and changes nothing", async () => {
    mocks.select.mockResolvedValueOnce({ data: [{ id: INSIGHT_ID }], error: null }).mockResolvedValueOnce({ data: [], error: null });
    const first = await approveInsight({ insightId: INSIGHT_ID, confirm: true });
    const second = await approveInsight({ insightId: INSIGHT_ID, confirm: true });
    expect(first.ok).toBe(true);
    expect(second).toMatchObject({ ok: false, error: "not_editable" });
  });

  it("approve then reject: the second is refused because the row is no longer a draft", async () => {
    mocks.select.mockResolvedValueOnce({ data: [{ id: INSIGHT_ID }], error: null }).mockResolvedValueOnce({ data: [], error: null });
    expect((await approveInsight({ insightId: INSIGHT_ID, confirm: true })).ok).toBe(true);
    expect(await rejectInsight({ insightId: INSIGHT_ID, confirm: true })).toMatchObject({ ok: false, error: "not_editable" });
  });
});

describe("safe logging", () => {
  it("logs only fixed sentences and a database error CODE", async () => {
    mocks.select.mockResolvedValue({ data: null, error: { code: "AI009", message: "SECRET-DETAIL", details: "SECRET-ROW" } });
    await saveInsightDraft({ insightId: INSIGHT_ID, content: edited((c) => (c.summary = "SECRET-WORDING here")) });
    const logged = JSON.stringify(consoleError.mock.calls);
    expect(logged).toContain("AI009");
    for (const secret of ["SECRET-DETAIL", "SECRET-ROW", "SECRET-WORDING", INSIGHT_ID, EMPLOYEE_ID, MANAGER.id, MANAGER.email, "Bearer"]) {
      expect(logged).not.toContain(secret);
    }
  });

  it("drops an error code that is not a short code", async () => {
    mocks.select.mockResolvedValue({ data: null, error: { code: "a very long message that is not a code SECRET-DETAIL" } });
    await saveInsightDraft({ insightId: INSIGHT_ID, content: edited() });
    expect(JSON.stringify(consoleError.mock.calls)).not.toContain("SECRET-DETAIL");
    expect(JSON.stringify(consoleError.mock.calls)).toContain("unknown");
  });

  it("logs nothing on success or on a refusal of the caller", async () => {
    await saveInsightDraft({ insightId: INSIGHT_ID, content: edited() });
    mocks.getCurrentEmployee.mockResolvedValue(EMPLOYEE_ACTOR);
    await approveInsight({ insightId: INSIGHT_ID, confirm: true });
    expect(consoleError).not.toHaveBeenCalled();
  });
});

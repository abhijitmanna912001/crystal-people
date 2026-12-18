// Edit, approve and reject, through the same user-scoped API path the Server
// Actions use (PostgREST with a real user token). The database is the last
// word, so these tests look at the stored rows with SQL, not only at replies.
// Synthetic data only. Reviews are restored by the global setup and between tests.
import { afterAll, beforeEach, describe, expect, inject, it } from "vitest";
import { MANAGER_ID, clientWithToken, employeeUuid, restoreReviewBaseline, sql } from "../support/local-db";
import { baseContent, clearInsights, seedDraft } from "../support/insights";

const tokens = inject("tokens");
const manager = clientWithToken(tokens.manager);
const employee = clientWithToken(tokens.employee); // Amara, emp-001
const otherEmployee = clientWithToken(tokens.otherEmployee);
const AMARA = employeeUuid(1);
const SVEN = employeeUuid(19); // 11 reviews, none for 2026-12

type Content = ReturnType<typeof baseContent>;

beforeEach(() => {
  restoreReviewBaseline();
  clearInsights();
});
afterAll(() => {
  restoreReviewBaseline();
  clearInsights();
});

const stored = (id: string) => {
  const [status, approvedBy, approvedAt, staleAt] = sql(
    `select status, coalesce(approved_by::text, ''), coalesce(extract(epoch from approved_at)::text, ''), coalesce(stale_at::text, '') from public.ai_insights where id = '${id}';`,
  ).split("|");
  return { status, approvedBy, approvedAt, staleAt };
};
const storedContent = (id: string) => JSON.parse(sql(`select content from public.ai_insights where id = '${id}';`));
const statusOf = (id: string) => stored(id).status;
const generated = (id: string) =>
  sql(`select generated_content from public.ai_insight_generations where id = (select generation_id from public.ai_insights where id = '${id}');`);
const edited = (change: (c: Content) => void) => {
  const c = baseContent();
  change(c);
  return c;
};

describe("a manager edits and saves a draft", () => {
  it("saves new wording, leaves the evidence alone, and keeps the model's original output untouched", async () => {
    const id = seedDraft(AMARA, MANAGER_ID);
    const original = generated(id);
    const next = edited((c) => {
      c.summary = "Edited by the manager.";
      c.strengths[0].title = "Edited title";
    });
    const { data, error } = await manager.from("ai_insights").update({ content: next }).eq("id", id).eq("status", "draft").select("id");
    expect(error).toBeNull();
    expect(data).toHaveLength(1);
    expect(storedContent(id).summary).toBe("Edited by the manager.");
    expect(storedContent(id).strengths[0].evidence).toEqual(baseContent().strengths[0].evidence);
    expect(statusOf(id)).toBe("draft");
    // The generation record still holds exactly what the model returned.
    expect(generated(id)).toBe(original);
    expect(JSON.parse(original).summary).toBe(baseContent().summary);
  });
  it("lets a manager remove an item (the evidence goes with it)", async () => {
    const id = seedDraft(AMARA, MANAGER_ID);
    const next = edited((c) => void c.strengths.pop());
    const { error } = await manager.from("ai_insights").update({ content: next }).eq("id", id);
    expect(error).toBeNull();
    expect(storedContent(id).strengths).toHaveLength(baseContent().strengths.length - 1);
  });
});

describe("an employee can not edit, approve or reject", () => {
  it("changes nothing on a draft (it is invisible to them)", async () => {
    const id = seedDraft(AMARA, MANAGER_ID);
    const before = storedContent(id);
    for (const patch of [{ content: edited((c) => (c.summary = "Hacked.")) }, { status: "approved" }, { status: "rejected" }]) {
      const { data } = await employee.from("ai_insights").update(patch).eq("id", id).select("id");
      expect(data ?? []).toEqual([]);
    }
    expect(statusOf(id)).toBe("draft");
    expect(storedContent(id)).toEqual(before);
    expect(stored(id).approvedBy).toBe("");
  });
  it("can not change an insight that is already approved either", async () => {
    const id = seedDraft(AMARA, MANAGER_ID);
    expect((await manager.from("ai_insights").update({ status: "approved" }).eq("id", id)).error).toBeNull();
    for (const patch of [{ content: edited((c) => (c.summary = "Hacked.")) }, { status: "rejected" }, { status: "draft" }]) {
      const { data } = await employee.from("ai_insights").update(patch).eq("id", id).select("id");
      expect(data ?? []).toEqual([]);
    }
    expect(statusOf(id)).toBe("approved");
    expect(storedContent(id).summary).toBe(baseContent().summary);
  });
  it("can not create or delete an insight", async () => {
    const id = seedDraft(AMARA, MANAGER_ID);
    expect((await employee.from("ai_insights").insert({ employee_id: AMARA, status: "approved" })).error).not.toBeNull();
    await employee.from("ai_insights").delete().eq("id", id);
    expect(statusOf(id)).toBe("draft");
  });
  it("another employee sees nothing of it", async () => {
    const id = seedDraft(AMARA, MANAGER_ID);
    expect((await manager.from("ai_insights").update({ status: "approved" }).eq("id", id)).error).toBeNull();
    const { data } = await otherEmployee.from("ai_insights").select("id").eq("id", id);
    expect(data).toEqual([]);
  });
});

describe("evidence can not be changed while editing", () => {
  const changes: Array<[string, (c: Content) => void]> = [
    ["a changed quote", (c) => (c.strengths[0].evidence[0] = { ...c.strengths[0].evidence[0], quote: "something else entirely" })],
    ["a changed month", (c) => (c.strengths[0].evidence[0] = { ...c.strengths[0].evidence[0], month: "2026-02" })],
    ["evidence added", (c) => void c.strengths[0].evidence.push({ month: "2026-03", field: "teamwork", quote: null })],
    ["evidence removed", (c) => void c.strengths[1].evidence.pop()],
    ["items reordered", (c) => void ([c.strengths[0], c.strengths[1]] = [c.strengths[1], c.strengths[0]])],
    ["evidence swapped between items", (c) => void ([c.strengths[0].evidence, c.strengths[1].evidence] = [c.strengths[1].evidence, c.strengths[0].evidence])],
  ];
  it.each(changes)("a save with %s is refused (AI009) and nothing is stored", async (_name, change) => {
    const id = seedDraft(AMARA, MANAGER_ID);
    const { error } = await manager.from("ai_insights").update({ content: edited(change) }).eq("id", id);
    expect(error?.code).toBe("AI009");
    expect(storedContent(id)).toEqual(baseContent());
  });
  it.each(changes)("an approval carrying %s is refused (AI009), and the draft stays a draft", async (_name, change) => {
    const id = seedDraft(AMARA, MANAGER_ID);
    const { error } = await manager.from("ai_insights").update({ content: edited(change), status: "approved" }).eq("id", id);
    expect(error?.code).toBe("AI009");
    expect(statusOf(id)).toBe("draft");
    expect(storedContent(id)).toEqual(baseContent());
  });
});

describe("invalid content is refused by the database", () => {
  it.each([
    ["a missing section", (c: Record<string, unknown>) => void delete c.summary],
    ["an extra key", (c: Record<string, unknown>) => void (c.score = 5)],
    ["a summary that is not text", (c: Record<string, unknown>) => void (c.summary = 5)],
    ["strengths that are not a list", (c: Record<string, unknown>) => void (c.strengths = "none")],
    ["content that is too large", (c: Record<string, unknown>) => void (c.summary = "x".repeat(21_000))],
  ])("%s (23514)", async (_name, change) => {
    const id = seedDraft(AMARA, MANAGER_ID);
    const bad = baseContent() as unknown as Record<string, unknown>;
    change(bad);
    const { error } = await manager.from("ai_insights").update({ content: bad }).eq("id", id);
    // The shape check (23514) or the evidence rule (AI009) refuses it: either way nothing is stored.
    expect(error?.code === "23514" || error?.code === "AI009").toBe(true);
    expect(storedContent(id)).toEqual(baseContent());
  });
});

describe("approval", () => {
  it("stamps the approving manager and a time taken by the database", async () => {
    const id = seedDraft(AMARA, MANAGER_ID);
    const before = Date.now();
    const { data, error } = await manager.from("ai_insights").update({ status: "approved" }).eq("id", id).eq("status", "draft").select("id");
    expect(error).toBeNull();
    expect(data).toHaveLength(1);
    const row = stored(id);
    expect(row.status).toBe("approved");
    expect(row.approvedBy).toBe(MANAGER_ID);
    expect(Math.abs(Number(row.approvedAt) * 1000 - before)).toBeLessThan(60_000);
  });
  it("never accepts an approver or time from the request", async () => {
    const id = seedDraft(AMARA, MANAGER_ID);
    for (const forged of [{ approved_by: AMARA }, { approved_at: "2020-01-01T00:00:00Z" }, { created_by: AMARA }, { stale_at: null }]) {
      const { error } = await manager.from("ai_insights").update({ status: "approved", ...forged }).eq("id", id);
      expect(error, JSON.stringify(forged)).not.toBeNull();
    }
    expect(statusOf(id)).toBe("draft");
    expect(stored(id).approvedBy).toBe("");
  });
  it("can save the manager's last edits in the same step", async () => {
    const id = seedDraft(AMARA, MANAGER_ID);
    const { error } = await manager.from("ai_insights").update({ content: edited((c) => (c.summary = "Final wording.")), status: "approved" }).eq("id", id);
    expect(error).toBeNull();
    expect(storedContent(id).summary).toBe("Final wording.");
    expect(statusOf(id)).toBe("approved");
  });
  it("makes the insight read-only afterwards", async () => {
    const id = seedDraft(AMARA, MANAGER_ID);
    await manager.from("ai_insights").update({ status: "approved" }).eq("id", id);
    expect((await manager.from("ai_insights").update({ content: edited((c) => (c.summary = "Late edit.")) }).eq("id", id)).error?.code).toBe("AI008");
    expect((await manager.from("ai_insights").update({ status: "rejected" }).eq("id", id)).error?.code).toBe("AI007");
    expect((await manager.from("ai_insights").update({ status: "draft" }).eq("id", id)).error?.code).toBe("AI007");
    expect(storedContent(id).summary).toBe(baseContent().summary);
    expect(statusOf(id)).toBe("approved");
  });
  it("is refused (AI006) when a review changed after generation, and the draft stays a draft", async () => {
    const id = seedDraft(SVEN, MANAGER_ID);
    const review = await manager.from("performance_reviews").insert({
      employee_id: SVEN,
      review_month: "2026-12-01",
      output_quality: 4,
      attendance: 4,
      teamwork: 4,
      feedback: "A review written after the insight.",
    });
    expect(review.error).toBeNull();
    expect(stored(id).staleAt).not.toBe("");
    const { error } = await manager.from("ai_insights").update({ status: "approved" }).eq("id", id);
    expect(error?.code).toBe("AI006");
    expect(statusOf(id)).toBe("draft");
    expect(stored(id).approvedBy).toBe("");
  });
  it("is refused (AI002) when the reviews differ from the hash even if no stale mark was set", async () => {
    const id = seedDraft(SVEN, MANAGER_ID);
    // Change the source behind the staleness trigger's back, as the table owner.
    sql(`
      alter table public.performance_reviews disable trigger user;
      insert into public.performance_reviews (employee_id, review_month, output_quality, attendance, teamwork, feedback, reviewer_id)
        values ('${SVEN}', '2026-12-01', 3, 3, 3, 'Added without the trigger.', '${MANAGER_ID}');
      alter table public.performance_reviews enable trigger user;
    `);
    expect(stored(id).staleAt).toBe("");
    const { error } = await manager.from("ai_insights").update({ status: "approved" }).eq("id", id);
    expect(error?.code).toBe("AI002");
    expect(statusOf(id)).toBe("draft");
  });
  it("supersedes the previous approved insight, leaving exactly one approved", async () => {
    const first = seedDraft(AMARA, MANAGER_ID);
    expect((await manager.from("ai_insights").update({ status: "approved" }).eq("id", first)).error).toBeNull();
    expect((await employee.from("ai_insights").select("id").eq("status", "approved")).data).toEqual([{ id: first }]);
    const second = seedDraft(AMARA, MANAGER_ID, edited((c) => (c.summary = "A newer summary.")));
    // Until the new draft is approved, the first stays approved and visible.
    expect(statusOf(first)).toBe("approved");
    expect((await manager.from("ai_insights").update({ status: "approved" }).eq("id", second)).error).toBeNull();
    expect(statusOf(first)).toBe("superseded");
    expect(statusOf(second)).toBe("approved");
    expect(sql(`select count(*) from public.ai_insights where employee_id = '${AMARA}' and status = 'approved';`)).toBe("1");
    const seen = await employee.from("ai_insights").select("id");
    expect(seen.data?.map((r) => r.id)).toEqual([second]);
  });
});

describe("rejection", () => {
  it("is never visible to the employee, and records no approver", async () => {
    const id = seedDraft(AMARA, MANAGER_ID);
    expect((await manager.from("ai_insights").update({ status: "rejected" }).eq("id", id).eq("status", "draft")).error).toBeNull();
    expect(statusOf(id)).toBe("rejected");
    expect(stored(id).approvedBy).toBe("");
    expect((await employee.from("ai_insights").select("id").eq("id", id)).data).toEqual([]);
    expect((await employee.from("ai_insights").select("id")).data).toEqual([]);
    // The manager still sees it as history.
    expect((await manager.from("ai_insights").select("id, status").eq("id", id)).data).toEqual([{ id, status: "rejected" }]);
  });
  it("leaves an earlier approved insight visible", async () => {
    const approved = seedDraft(AMARA, MANAGER_ID);
    await manager.from("ai_insights").update({ status: "approved" }).eq("id", approved);
    const draft = seedDraft(AMARA, MANAGER_ID, edited((c) => (c.summary = "Newer.")));
    await manager.from("ai_insights").update({ status: "rejected" }).eq("id", draft);
    expect((await employee.from("ai_insights").select("id")).data).toEqual([{ id: approved }]);
  });
  it("is final: a rejected draft can not be approved or edited", async () => {
    const id = seedDraft(AMARA, MANAGER_ID);
    await manager.from("ai_insights").update({ status: "rejected" }).eq("id", id);
    expect((await manager.from("ai_insights").update({ status: "approved" }).eq("id", id)).error?.code).toBe("AI007");
    expect((await manager.from("ai_insights").update({ content: edited((c) => (c.summary = "x")) }).eq("id", id)).error?.code).toBe("AI008");
  });
});

describe("who created and approved an insight stays hidden", () => {
  it.each(["created_by", "approved_by", "*"])("%s can not be selected by an employee or a manager through the table", async (column) => {
    const id = seedDraft(AMARA, MANAGER_ID);
    await manager.from("ai_insights").update({ status: "approved" }).eq("id", id);
    for (const client of [employee, manager]) {
      const { error } = await client.from("ai_insights").select(column).eq("id", id);
      expect(error?.code).toBe("42501");
    }
  });
  it("filtering or ordering on them is refused too", async () => {
    seedDraft(AMARA, MANAGER_ID);
    expect((await employee.from("ai_insights").select("id").order("approved_by")).error?.code).toBe("42501");
    expect((await manager.from("ai_insights").select("id").eq("created_by", MANAGER_ID)).error?.code).toBe("42501");
  });
  it("gives a manager the names, and an employee nothing", async () => {
    const id = seedDraft(AMARA, MANAGER_ID);
    await manager.from("ai_insights").update({ status: "approved" }).eq("id", id);
    const asManager = await manager.rpc("get_ai_insight_provenance", { p_insight_id: id });
    expect(asManager.error).toBeNull();
    expect(asManager.data).toEqual([{ created_by_name: "Marcus Hale", approved_by_name: "Marcus Hale" }]);
    const asEmployee = await employee.rpc("get_ai_insight_provenance", { p_insight_id: id });
    expect(asEmployee.data ?? []).toEqual([]);
  });
  it("does not let an employee read generation records", async () => {
    seedDraft(AMARA, MANAGER_ID);
    const { data, error } = await employee.from("ai_insight_generations").select("id");
    expect(error?.code === "42501" || (data ?? []).length === 0).toBe(true);
  });
});

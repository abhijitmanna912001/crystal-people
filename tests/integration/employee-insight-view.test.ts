// What an EMPLOYEE can read of AI insights, through the same user-scoped API
// path the employee page uses (their own token, Row Level Security underneath).
// Synthetic data only. Insights are created the way the Edge Function creates
// them and approved by the seeded manager through the API.
import { afterAll, beforeEach, describe, expect, inject, it } from "vitest";
import { MANAGER_ID, clientWithToken, employeeUuid, restoreReviewBaseline, sql } from "../support/local-db";
import { baseContent, clearInsights, seedDraft } from "../support/insights";

const tokens = inject("tokens");
const manager = clientWithToken(tokens.manager);
const amara = clientWithToken(tokens.employee); // emp-001
const bastian = clientWithToken(tokens.otherEmployee); // emp-002
const AMARA = employeeUuid(1);
const BASTIAN = employeeUuid(2);

// Exactly the columns the employee page asks for (src/features/insights/my-insight-queries.ts).
const PAGE_COLUMNS = "content, source_review_count, source_first_month, source_last_month, stale_at, approved_at";
const mine = (client: typeof amara) => client.from("ai_insights").select(PAGE_COLUMNS);

beforeEach(() => {
  restoreReviewBaseline();
  clearInsights();
});
afterAll(() => {
  restoreReviewBaseline();
  clearInsights();
});

async function approve(id: string) {
  const { error } = await manager.from("ai_insights").update({ status: "approved" }).eq("id", id);
  expect(error).toBeNull();
}
const reviewOf = (employee: string, month: string) =>
  sql(`select id || '|' || feedback || '|' || updated_at::text from public.performance_reviews where employee_id = '${employee}' and review_month = '${month}';`).split("|");
/** Changes a review the way the application does (as the manager), and returns how to put the row back exactly. */
async function changeReview(employee: string, month: string) {
  const [id, feedback, updatedAt] = reviewOf(employee, month);
  const { error } = await manager.from("performance_reviews").update({ feedback: `${feedback} (changed)` }).eq("id", id);
  expect(error).toBeNull();
  return () =>
    sql(`
      set session_replication_role = replica;
      update public.performance_reviews set feedback = $r$${feedback}$r$, updated_at = '${updatedAt}' where id = '${id}';
      set session_replication_role = origin;
    `);
}

describe("the employee's own approved insight", () => {
  it("is visible, with the content and approval date and nothing else", async () => {
    const id = seedDraft(AMARA, MANAGER_ID);
    await approve(id);
    const { data, error } = await mine(amara).eq("employee_id", AMARA).eq("status", "approved").is("stale_at", null);
    expect(error).toBeNull();
    expect(data).toHaveLength(1);
    expect(Object.keys(data![0]).sort()).toEqual(["approved_at", "content", "source_first_month", "source_last_month", "source_review_count", "stale_at"]);
    expect((data![0].content as { summary: string }).summary).toBe(baseContent().summary);
    expect(data![0].approved_at).not.toBeNull();
  });
  it("shows the approved version, which carries the manager's edits", async () => {
    const id = seedDraft(AMARA, MANAGER_ID);
    const content = baseContent();
    content.summary = "The manager's own wording.";
    expect((await manager.from("ai_insights").update({ content, status: "approved" }).eq("id", id)).error).toBeNull();
    const { data } = await mine(amara);
    expect((data![0].content as { summary: string }).summary).toBe("The manager's own wording.");
  });
});

describe("another employee's insight", () => {
  it("is invisible, both ways round, even when asked for by employee id or insight id", async () => {
    const a = seedDraft(AMARA, MANAGER_ID);
    const b = seedDraft(BASTIAN, MANAGER_ID);
    await approve(a);
    await approve(b);
    expect((await mine(amara).eq("employee_id", BASTIAN)).data).toEqual([]);
    expect((await mine(bastian).eq("employee_id", AMARA)).data).toEqual([]);
    expect((await amara.from("ai_insights").select("id").eq("id", b)).data).toEqual([]);
    expect((await bastian.from("ai_insights").select("id").eq("id", a)).data).toEqual([]);
    expect((await amara.from("ai_insights").select("id, employee_id")).data).toEqual([{ id: a, employee_id: AMARA }]);
    expect((await bastian.from("ai_insights").select("id, employee_id")).data).toEqual([{ id: b, employee_id: BASTIAN }]);
  });
});

describe("insights that are not approved, or no longer current", () => {
  it("a draft is invisible", async () => {
    seedDraft(AMARA, MANAGER_ID);
    expect((await mine(amara)).data).toEqual([]);
  });
  it("a rejected insight is invisible", async () => {
    const id = seedDraft(AMARA, MANAGER_ID);
    expect((await manager.from("ai_insights").update({ status: "rejected" }).eq("id", id)).error).toBeNull();
    expect((await mine(amara)).data).toEqual([]);
  });
  it("a superseded insight is invisible, and only its replacement shows", async () => {
    const first = seedDraft(AMARA, MANAGER_ID);
    await approve(first);
    const content = baseContent();
    content.summary = "The newer insight.";
    const second = seedDraft(AMARA, MANAGER_ID, content);
    await approve(second);
    expect(sql(`select status from public.ai_insights where id = '${first}';`)).toBe("superseded");
    const { data } = await mine(amara);
    expect(data).toHaveLength(1);
    expect((data![0].content as { summary: string }).summary).toBe("The newer insight.");
    expect((await amara.from("ai_insights").select("id").eq("id", first)).data).toEqual([]);
  });
  it("a draft waiting to replace an approved insight does not hide or change it", async () => {
    const approved = seedDraft(AMARA, MANAGER_ID);
    await approve(approved);
    seedDraft(AMARA, MANAGER_ID, { ...baseContent(), summary: "A draft nobody approved." });
    const { data } = await mine(amara);
    expect(data).toHaveLength(1);
    expect((data![0].content as { summary: string }).summary).toBe(baseContent().summary);
  });
  it("an approved insight disappears when a review changes, and does not come back when the review is put back", async () => {
    const id = seedDraft(AMARA, MANAGER_ID);
    await approve(id);
    expect((await mine(amara)).data).toHaveLength(1);
    const restore = await changeReview(AMARA, "2026-06-01");
    try {
      expect(sql(`select stale_at is not null from public.ai_insights where id = '${id}';`)).toBe("t");
      expect((await mine(amara)).data).toEqual([]);
    } finally {
      restore();
    }
    // The stale mark is permanent: undoing the edit does not make an old approval current again.
    expect((await mine(amara)).data).toEqual([]);
    // The manager still has it, marked stale.
    expect((await manager.from("ai_insights").select("id, stale_at").eq("id", id)).data?.[0].stale_at).not.toBeNull();
  });
  it("an approved insight is invisible when its source hash no longer matches, even if nothing marked it stale", async () => {
    const id = seedDraft(AMARA, MANAGER_ID);
    await approve(id);
    expect((await mine(amara)).data).toHaveLength(1);
    const [reviewId, feedback, updatedAt] = reviewOf(AMARA, "2026-03-01");
    // Change a review behind the staleness trigger's back, as the table owner.
    sql(`
      set session_replication_role = replica;
      update public.performance_reviews set feedback = feedback || ' (tampered)' where id = '${reviewId}';
      set session_replication_role = origin;
    `);
    try {
      expect(sql(`select stale_at is null from public.ai_insights where id = '${id}';`)).toBe("t");
      expect((await mine(amara)).data).toEqual([]);
      expect((await amara.from("ai_insights").select("id").eq("id", id)).data).toEqual([]);
    } finally {
      sql(`
        set session_replication_role = replica;
        update public.performance_reviews set feedback = $r$${feedback}$r$, updated_at = '${updatedAt}' where id = '${reviewId}';
        set session_replication_role = origin;
      `);
    }
    // With the review back as it was, the same hash matches again, so it is visible again.
    expect((await mine(amara)).data).toHaveLength(1);
  });
});

describe("what an employee can not reach", () => {
  it("can not read who created or approved it, or use the manager's provenance function", async () => {
    const id = seedDraft(AMARA, MANAGER_ID);
    await approve(id);
    for (const column of ["created_by", "approved_by", "generation_id", "source_review_hash", "*"]) {
      const { error } = await amara.from("ai_insights").select(column).eq("id", id);
      expect(error?.code, column).toBe("42501");
    }
    const provenance = await amara.rpc("get_ai_insight_provenance", { p_insight_id: id });
    expect(provenance.data ?? []).toEqual([]);
  });
  it("can not read generation records or call the function that creates drafts", async () => {
    const id = seedDraft(AMARA, MANAGER_ID);
    await approve(id);
    const runs = await amara.from("ai_insight_generations").select("id, generated_content");
    expect(runs.error?.code === "42501" || (runs.data ?? []).length === 0).toBe(true);
    const create = await amara.rpc("create_ai_insight_draft", {
      p_generation_id: "00000000-0000-4000-8000-000000000000",
      p_content: baseContent(),
      p_source_hash: `v1:${"0".repeat(64)}`,
      p_model: "m",
      p_prompt_version: "p",
      p_schema_version: "s",
      p_input_tokens: 1,
      p_output_tokens: 1,
      p_latency_ms: 1,
    });
    expect(create.error).not.toBeNull();
  });
  it("can not edit, approve, reject, insert or delete", async () => {
    const approved = seedDraft(AMARA, MANAGER_ID);
    await approve(approved);
    const draft = seedDraft(AMARA, MANAGER_ID, { ...baseContent(), summary: "Draft." });
    for (const patch of [{ status: "rejected" }, { status: "approved" }, { content: { ...baseContent(), summary: "Changed." } }]) {
      for (const id of [approved, draft]) {
        const { data } = await amara.from("ai_insights").update(patch).eq("id", id).select("id");
        expect(data ?? []).toEqual([]);
      }
    }
    expect((await amara.from("ai_insights").insert({ employee_id: AMARA, status: "approved" })).error).not.toBeNull();
    await amara.from("ai_insights").delete().eq("id", approved);
    expect(sql(`select status from public.ai_insights where id = '${approved}';`)).toBe("approved");
    expect(sql(`select status from public.ai_insights where id = '${draft}';`)).toBe("draft");
  });
  it("sees nothing without a token", async () => {
    const id = seedDraft(AMARA, MANAGER_ID);
    await approve(id);
    const anon = clientWithToken(null);
    const { data, error } = await anon.from("ai_insights").select("id");
    expect(error !== null || (data ?? []).length === 0).toBe(true);
  });
});

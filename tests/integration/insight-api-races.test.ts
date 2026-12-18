// Races through the real API, as the application makes them: independent HTTP
// requests with the manager's token, landing on the database at the same moment.
// They complement insight-concurrency.test.ts, which holds one connection open
// to force a precise interleaving. Both are kept: this one checks the outcome
// from the outside; that one proves the database waits for the right lock.
import { afterAll, beforeEach, describe, expect, inject, it } from "vitest";
import { MANAGER_ID, clientWithToken, employeeUuid, restoreReviewBaseline, sql } from "../support/local-db";
import { baseContent, clearInsights, seedDraft } from "../support/insights";

const tokens = inject("tokens");
const SVEN = employeeUuid(19); // no review for 2026-12
const AMARA = employeeUuid(1);
const managers = () => [clientWithToken(tokens.manager), clientWithToken(tokens.manager), clientWithToken(tokens.manager)];

beforeEach(() => {
  restoreReviewBaseline();
  clearInsights();
});
afterAll(() => {
  restoreReviewBaseline();
  clearInsights();
});
const row = (id: string) => sql(`select status || '|' || coalesce(approved_by::text, '') || '|' || (stale_at is not null) from public.ai_insights where id = '${id}';`).split("|");

describe("concurrent approvals of one draft", () => {
  it.each([2, 3])("%i simultaneous approvals: exactly one wins, the approver is stamped once, nothing is lost", async (n) => {
    const id = seedDraft(AMARA, MANAGER_ID);
    const results = await Promise.all(
      managers()
        .slice(0, n)
        .map((client) => client.from("ai_insights").update({ status: "approved" }).eq("id", id).eq("status", "draft").select("id")),
    );
    const winners = results.filter((r) => !r.error && (r.data ?? []).length === 1);
    expect(winners).toHaveLength(1);
    // The others either matched no row (it was no longer a draft) or were refused as an illegal move: none changed anything.
    for (const loser of results.filter((r) => !winners.includes(r))) expect(loser.error === null || ["AI007", "AI008"].includes(loser.error.code)).toBe(true);
    expect(row(id)).toEqual(["approved", MANAGER_ID, "false"]);
    expect(Number(sql(`select count(*) from public.ai_insights where employee_id = '${AMARA}' and status = 'approved';`))).toBe(1);
  });

  it("an approval and a rejection at the same moment: one of them wins, never both", async () => {
    const id = seedDraft(AMARA, MANAGER_ID);
    const [a, b] = managers();
    const [approve, reject] = await Promise.all([
      a.from("ai_insights").update({ status: "approved" }).eq("id", id).eq("status", "draft").select("id"),
      b.from("ai_insights").update({ status: "rejected" }).eq("id", id).eq("status", "draft").select("id"),
    ]);
    const won = [approve, reject].filter((r) => !r.error && (r.data ?? []).length === 1);
    expect(won).toHaveLength(1);
    const [status, approver] = row(id);
    expect(["approved", "rejected"]).toContain(status);
    expect(status === "approved" ? approver : "").toBe(status === "approved" ? MANAGER_ID : "");
    expect(status === "rejected" ? approver : "").toBe("");
  });

  it("two new drafts approved together for the same employee leave exactly one approved insight", async () => {
    const first = seedDraft(AMARA, MANAGER_ID);
    expect((await clientWithToken(tokens.manager).from("ai_insights").update({ status: "approved" }).eq("id", first)).error).toBeNull();
    const second = seedDraft(AMARA, MANAGER_ID, { ...baseContent(), summary: "The newer one." });
    const [a, b] = managers();
    await Promise.all([
      a.from("ai_insights").update({ status: "approved" }).eq("id", second).eq("status", "draft"),
      b.from("ai_insights").update({ status: "approved" }).eq("id", second).eq("status", "draft"),
    ]);
    expect(row(first)[0]).toBe("superseded");
    expect(row(second)[0]).toBe("approved");
    expect(Number(sql(`select count(*) from public.ai_insights where employee_id = '${AMARA}' and status = 'approved';`))).toBe(1);
  });
});

describe("an approval racing a review change", () => {
  it.each([1, 2, 3, 4, 5, 6])("run %i: the insight is never approved over reviews it was not made from", async () => {
    sql("delete from public.performance_reviews where id::text not like 'd0000000-0000-4000-8000-%'; delete from public.ai_insights; delete from public.ai_insight_generations;");
    const id = seedDraft(SVEN, MANAGER_ID);
    const [a, b] = managers();
    const [approval, review] = await Promise.all([
      a.from("ai_insights").update({ status: "approved" }).eq("id", id).eq("status", "draft").select("id"),
      b.from("performance_reviews").insert({ employee_id: SVEN, review_month: "2026-12-01", output_quality: 4, attendance: 4, teamwork: 4, feedback: "Written while the approval was in flight." }),
    ]);
    expect(review.error).toBeNull();
    const [status, , stale] = row(id);
    if (status === "approved") {
      // The approval got in first: the review change then made it stale, so the employee can not see it.
      expect(approval.error).toBeNull();
      expect(stale).toBe("true");
    } else {
      // The review change got in first: the approval was refused as stale and nothing was approved.
      expect(status).toBe("draft");
      expect(approval.error?.code).toBe("AI006");
      expect(stale).toBe("true");
    }
    // Either way the employee-facing rule holds: nothing about this employee is visible as approved and current.
    expect(Number(sql(`select count(*) from public.ai_insights where employee_id = '${SVEN}' and status = 'approved' and stale_at is null;`))).toBe(0);
  });
});

// Review writes through the same user-scoped API path the Server Action uses.
// Each test cleans up the rows it created; the seed rows are never modified.
import { afterAll, beforeEach, describe, expect, inject, it } from "vitest";

import {
  MANAGER_ID,
  clientWithToken,
  employeeUuid,
  restoreReviewBaseline,
  sql,
} from "../support/local-db";

const tokens = inject("tokens");
const manager = clientWithToken(tokens.manager);
const employee = clientWithToken(tokens.employee);

// emp-013 has no December 2026 review in the seed, so it is free to create.
const TARGET = employeeUuid(13);
const base = {
  employee_id: TARGET,
  review_month: "2026-12-01",
  output_quality: 4,
  attendance: 3,
  teamwork: 5,
  feedback: "Integration test feedback.",
};

beforeEach(() => restoreReviewBaseline());
afterAll(() => restoreReviewBaseline());

describe("creating reviews", () => {
  it("creates a review and derives the reviewer from the session", async () => {
    // A client-supplied reviewer_id is not an insertable column at all.
    const forged = await manager
      .from("performance_reviews")
      .insert({ ...base, reviewer_id: employeeUuid(1) });
    expect(forged.error).not.toBeNull();

    const { data, error } = await manager.from("performance_reviews").insert(base).select().single();
    expect(error).toBeNull();
    expect(data?.reviewer_id).toBe(MANAGER_ID);
    expect(data?.output_quality).toBe(4);
  });

  it("refuses a duplicate review for the same employee and month (23505)", async () => {
    expect((await manager.from("performance_reviews").insert(base)).error).toBeNull();
    const second = await manager.from("performance_reviews").insert({ ...base, feedback: "Second." });
    expect(second.error?.code).toBe("23505");
    expect(sql(`select count(*) from public.performance_reviews where employee_id = '${TARGET}' and review_month = '2026-12-01';`)).toBe("1");
  });

  it.each([0, 6, -1])("rejects a score of %i", async (score) => {
    for (const column of ["output_quality", "attendance", "teamwork"] as const) {
      const { error } = await manager.from("performance_reviews").insert({ ...base, [column]: score });
      expect(error?.code).toBe("23514");
    }
  });

  it("rejects fractional and non-numeric scores", async () => {
    expect((await manager.from("performance_reviews").insert({ ...base, teamwork: 2.5 })).error).not.toBeNull();
    expect((await manager.from("performance_reviews").insert({ ...base, teamwork: "x" })).error).not.toBeNull();
  });

  it.each([["empty", ""], ["whitespace only", " \t\n "], ["too long", "x".repeat(1001)]])(
    "rejects %s feedback",
    async (_label, feedback) => {
      const { error } = await manager.from("performance_reviews").insert({ ...base, feedback });
      expect(error?.code).toBe("23514");
    },
  );

  it("accepts feedback of exactly 1000 characters", async () => {
    const { error } = await manager
      .from("performance_reviews")
      .insert({ ...base, feedback: "x".repeat(1000) });
    expect(error).toBeNull();
  });

  it.each([
    ["before the period", "2025-12-01"],
    ["after the reference month", "2027-01-01"],
    ["before the employee started (emp-013 starts later)", "2026-01-01"],
  ])("rejects a month %s", async (_label, month) => {
    const { error } = await manager
      .from("performance_reviews")
      .insert({ ...base, review_month: month });
    expect(error?.code).toBe("23514");
  });

  it("rejects a month that is not the first of the month", async () => {
    const { error } = await manager
      .from("performance_reviews")
      .insert({ ...base, review_month: "2026-12-15" });
    expect(error?.code).toBe("23514");
  });

  it("rejects reviewing the manager and unknown employees", async () => {
    const self = await manager.from("performance_reviews").insert({ ...base, employee_id: MANAGER_ID });
    expect(self.error).not.toBeNull();
    const ghost = await manager
      .from("performance_reviews")
      .insert({ ...base, employee_id: "e0000000-0000-4000-8000-0000000000ff" });
    expect(ghost.error).not.toBeNull();
  });

  it("an employee can not create one", async () => {
    const { error } = await employee.from("performance_reviews").insert(base);
    expect(error).not.toBeNull();
    expect(sql("select count(*) from public.performance_reviews;")).toBe("164");
  });
});

describe("editing reviews", () => {
  it("updates scores and feedback and advances updated_at", async () => {
    const created = await manager.from("performance_reviews").insert(base).select().single();
    expect(created.error).toBeNull();
    const id = created.data?.id as string;

    const { data, error } = await manager
      .from("performance_reviews")
      .update({ output_quality: 2, attendance: 2, teamwork: 2, feedback: "Edited." })
      .eq("id", id)
      .select()
      .single();
    expect(error).toBeNull();
    expect(data).toMatchObject({ output_quality: 2, attendance: 2, teamwork: 2, feedback: "Edited." });
    // Ordering, not wall-clock timing: the trigger stamps clock_timestamp().
    expect(new Date(data?.updated_at).getTime()).toBeGreaterThan(new Date(created.data?.updated_at).getTime());
    expect(data?.created_at).toBe(created.data?.created_at);
  });

  it("will not change the employee, month, reviewer or id", async () => {
    const created = await manager.from("performance_reviews").insert(base).select().single();
    const id = created.data?.id as string;
    for (const change of [
      { employee_id: employeeUuid(14) },
      { review_month: "2026-11-01" },
      { reviewer_id: employeeUuid(1) },
      { id: "d0000000-0000-4000-8000-ffffffffffff" },
    ]) {
      const { error } = await manager.from("performance_reviews").update(change).eq("id", id);
      expect(error).not.toBeNull();
    }
    expect(
      sql(`select employee_id || '|' || review_month || '|' || reviewer_id from public.performance_reviews where id = '${id}';`),
    ).toBe(`${TARGET}|2026-12-01|${MANAGER_ID}`);
  });

  it("applies validation on edit too", async () => {
    const created = await manager.from("performance_reviews").insert(base).select().single();
    const id = created.data?.id as string;
    expect((await manager.from("performance_reviews").update({ teamwork: 9 }).eq("id", id)).error?.code).toBe("23514");
    expect((await manager.from("performance_reviews").update({ feedback: "  " }).eq("id", id)).error?.code).toBe("23514");
  });

  it("an employee can not edit it", async () => {
    // The employee can read their own seeded review but not change it.
    const { data } = await employee
      .from("performance_reviews")
      .update({ feedback: "tampered" })
      .eq("employee_id", employeeUuid(1))
      .select("id");
    expect(data ?? []).toEqual([]);
    expect(sql("select count(*) from public.performance_reviews where feedback = 'tampered';")).toBe("0");
  });
});

describe("data freshness", () => {
  it("a new review is visible to the very next read (no stale API cache)", async () => {
    const before = await manager
      .from("performance_reviews")
      .select("id", { count: "exact", head: true })
      .eq("employee_id", TARGET);
    await manager.from("performance_reviews").insert(base);
    const after = await manager
      .from("performance_reviews")
      .select("id", { count: "exact", head: true })
      .eq("employee_id", TARGET);
    expect(after.count).toBe((before.count ?? 0) + 1);
  });
});

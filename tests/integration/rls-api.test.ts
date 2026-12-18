// Row Level Security as seen by a real client over PostgREST: the same path
// the app uses. Complements the pgTAP tests (which test the SQL directly).
import { afterAll, describe, expect, inject, it } from "vitest";

import {
  EMPLOYEE_EMAIL,
  PUBLISHABLE_KEY,
  SUPABASE_URL,
  clientWithToken,
  employeeUuid,
  restoreReviewBaseline,
  signInForToken,
  sql,
} from "../support/local-db";

const tokens = inject("tokens");
const anon = clientWithToken(null);
const employee = clientWithToken(tokens.employee); // emp-001
const manager = clientWithToken(tokens.manager);

afterAll(() => restoreReviewBaseline());

describe("anonymous visitor", () => {
  it.each(["employees", "performance_reviews", "review_settings"])(
    "can not read %s",
    async (table) => {
      const { data, error } = await anon.from(table).select("*");
      // Table privileges are revoked from anon, so PostgREST refuses outright.
      expect(data ?? []).toHaveLength(0);
      expect(error?.code).toBe("42501");
    },
  );

  it("can not insert a review", async () => {
    const { error } = await anon.from("performance_reviews").insert({
      employee_id: employeeUuid(1),
      review_month: "2026-12-01",
      output_quality: 3,
      attendance: 3,
      teamwork: 3,
      feedback: "anon",
    });
    expect(error).not.toBeNull();
  });
});

describe("employee (emp-001)", () => {
  it("sees only their own 12 reviews", async () => {
    const { data, error } = await employee.from("performance_reviews").select("employee_id");
    expect(error).toBeNull();
    expect(data).toHaveLength(12);
    expect(new Set(data?.map((r) => r.employee_id))).toEqual(new Set([employeeUuid(1)]));
  });

  it("gets nothing when asking for another employee's reviews by id", async () => {
    const { data, error } = await employee
      .from("performance_reviews")
      .select("id")
      .eq("employee_id", employeeUuid(2));
    expect(error).toBeNull();
    expect(data).toEqual([]);
  });

  it("sees only their own employee row, not the manager or peers", async () => {
    const { data, error } = await employee.from("employees").select("id");
    expect(error).toBeNull();
    expect(data).toEqual([{ id: employeeUuid(1) }]);
  });

  it("can read the review window", async () => {
    const { data, error } = await employee.from("review_settings").select("period_start,reference_month");
    expect(error).toBeNull();
    expect(data).toEqual([{ period_start: "2026-01-01", reference_month: "2026-12-01" }]);
  });

  it("can not create a review, for anyone", async () => {
    for (const target of [1, 13]) {
      const { error } = await employee.from("performance_reviews").insert({
        employee_id: employeeUuid(target),
        review_month: "2026-12-01",
        output_quality: 5,
        attendance: 5,
        teamwork: 5,
        feedback: "self-review attempt",
      });
      expect(error).not.toBeNull();
    }
    expect(sql(`select count(*) from public.performance_reviews where feedback = 'self-review attempt';`)).toBe("0");
  });

  it("can not edit their own review (update affects nothing or is refused)", async () => {
    const { data } = await employee
      .from("performance_reviews")
      .update({ feedback: "tampered" })
      .eq("employee_id", employeeUuid(1))
      .select("id");
    expect(data ?? []).toEqual([]);
    expect(sql(`select count(*) from public.performance_reviews where feedback = 'tampered';`)).toBe("0");
  });

  it("can not delete reviews", async () => {
    await employee.from("performance_reviews").delete().eq("employee_id", employeeUuid(1));
    expect(sql("select count(*) from public.performance_reviews;")).toBe("164");
  });

  it("can not promote themselves by updating employees.role", async () => {
    await employee.from("employees").update({ role: "manager" }).eq("id", employeeUuid(1));
    expect(sql(`select role from public.employees where id = '${employeeUuid(1)}';`)).toBe("employee");
  });

  it("can not see the private schema", async () => {
    const { error } = await employee.schema("private" as never).from("anything").select("*");
    expect(error?.code).toBe("PGRST106");
  });
});

describe("manager", () => {
  it("sees all 21 employees and all 164 reviews", async () => {
    const employees = await manager.from("employees").select("id", { count: "exact", head: true });
    const reviews = await manager.from("performance_reviews").select("id", { count: "exact", head: true });
    expect(employees.count).toBe(21);
    expect(reviews.count).toBe(164);
  });

  it("can not delete reviews or employees", async () => {
    await manager.from("performance_reviews").delete().eq("employee_id", employeeUuid(1));
    await manager.from("employees").delete().eq("id", employeeUuid(1));
    expect(sql("select count(*) from public.performance_reviews;")).toBe("164");
    expect(sql("select count(*) from public.employees;")).toBe("21");
  });

  it("can not change review_settings", async () => {
    await manager.from("review_settings").update({ reference_month: "2027-01-01" }).eq("id", true);
    expect(sql("select reference_month from public.review_settings;")).toBe("2026-12-01");
  });
});

describe("role escalation through user-editable metadata", () => {
  it("user_metadata.role = manager grants nothing, even in a freshly issued token", async () => {
    // Users may edit their own user_metadata through the Auth API, so it must
    // never be trusted for authorization. Write it, then sign in again so the
    // new token really carries the forged value.
    const res = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        apikey: PUBLISHABLE_KEY,
        Authorization: `Bearer ${tokens.employee}`,
      },
      body: JSON.stringify({ data: { role: "manager" } }),
    });
    try {
      expect(res.status).toBeLessThan(500);
      const forged = await signInForToken(EMPLOYEE_EMAIL);
      const claims = JSON.parse(Buffer.from(forged.split(".")[1], "base64url").toString());
      expect(claims.user_metadata?.role).toBe("manager");

      const client = clientWithToken(forged);
      const { count } = await client
        .from("performance_reviews")
        .select("id", { count: "exact", head: true });
      expect(count).toBe(12);
      const insert = await client.from("performance_reviews").insert({
        employee_id: employeeUuid(13),
        review_month: "2026-12-01",
        output_quality: 5,
        attendance: 5,
        teamwork: 5,
        feedback: "metadata escalation",
      });
      expect(insert.error).not.toBeNull();
    } finally {
      sql(
        `update auth.users set raw_user_meta_data = raw_user_meta_data - 'role' where email = '${EMPLOYEE_EMAIL}';`,
      );
    }
  });
});

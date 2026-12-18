// The seeded database must match the typed fixtures it was generated from,
// and contain only synthetic, example.com data.
import { describe, expect, inject, it } from "vitest";

import { dateToMonthKey } from "@/features/reviews/month-dates";
import { MOCK_EMPLOYEES, MOCK_MANAGER } from "@/test/fixtures/employees";
import { MOCK_REVIEWS } from "@/test/fixtures/reviews";

import { MANAGER_ID, clientWithToken, employeeUuid } from "../support/local-db";

const manager = clientWithToken(inject("tokens").manager);

/** "emp-013" -> e0000000-0000-4000-8000-000000000013 */
function dbEmployeeId(fixtureId: string): string {
  return employeeUuid(Number(fixtureId.replace("emp-", "")));
}

describe("seed vs fixtures", () => {
  it("has the same employees (all example.com)", async () => {
    const { data, error } = await manager
      .from("employees")
      .select("id,name,email,department,job_title,start_month,role")
      .eq("role", "employee");
    expect(error).toBeNull();
    const rows = (data ?? []).map((r) => ({
      id: r.id,
      name: r.name,
      email: r.email,
      department: r.department,
      jobTitle: r.job_title,
      startMonth: dateToMonthKey(r.start_month),
    }));
    const expected = MOCK_EMPLOYEES.map((e) => ({
      id: dbEmployeeId(e.id),
      name: e.name,
      email: e.email,
      department: e.department,
      jobTitle: e.jobTitle,
      startMonth: e.startMonth,
    }));
    const byId = (a: { id: string }, b: { id: string }) => a.id.localeCompare(b.id);
    expect(rows.sort(byId)).toEqual(expected.sort(byId));
    for (const row of rows) expect(row.email).toMatch(/@example\.com$/);
  });

  it("has the same manager", async () => {
    const { data } = await manager
      .from("employees")
      .select("id,name,email,job_title")
      .eq("id", MANAGER_ID);
    expect(data).toEqual([
      {
        id: MANAGER_ID,
        name: MOCK_MANAGER.name,
        email: MOCK_MANAGER.email,
        job_title: MOCK_MANAGER.jobTitle,
      },
    ]);
  });

  it("has the same reviews (scores, month and feedback)", async () => {
    const { data, error } = await manager
      .from("performance_reviews")
      .select("employee_id,review_month,output_quality,attendance,teamwork,feedback,reviewer_id")
      .range(0, 999);
    expect(error).toBeNull();
    const key = (employeeId: string, month: string) => `${employeeId}|${month}`;
    const actual = new Map(
      (data ?? []).map((r) => [
        key(r.employee_id, dateToMonthKey(r.review_month)),
        {
          scores: {
            outputQuality: r.output_quality,
            attendance: r.attendance,
            teamwork: r.teamwork,
          },
          feedback: r.feedback,
          reviewer: r.reviewer_id,
        },
      ]),
    );
    expect(actual.size).toBe(MOCK_REVIEWS.length);
    for (const review of MOCK_REVIEWS) {
      expect(actual.get(key(dbEmployeeId(review.employeeId), review.month))).toEqual({
        scores: review.scores,
        feedback: review.feedback,
        reviewer: MANAGER_ID,
      });
    }
  });
});
